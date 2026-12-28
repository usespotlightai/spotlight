//go:build ignore

// How Terraform's own reader answers what the oracles of the config files ask it: hashicorp/hcl v2.24.0 and
// go-cty v1.18.1, the versions inside Terraform 1.17.0. The answers are committed beside this file, so the oracles
// need neither Go nor a network. To ask again after a change of the histories:
//
//	HCL_QUESTIONS=/tmp/questions.jsonl npx vitest run --config vitest.oracles.config.ts config-files
//	go run answers.go < /tmp/questions.jsonl > answers.jsonl
//
// in a folder with a go.mod that requires these two versions. The first command says what it could not answer, and
// writes every question down.
package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path"
	"sort"
	"strings"
	"unicode/utf16"

	"github.com/hashicorp/hcl/v2"
	"github.com/hashicorp/hcl/v2/hclsyntax"
	"github.com/zclconf/go-cty/cty"
	"github.com/zclconf/go-cty/cty/function"
	"github.com/zclconf/go-cty/cty/function/stdlib"
	ctyjson "github.com/zclconf/go-cty/cty/json"
)

type question struct {
	Key    string            `json:"key"`
	Text   *string           `json:"text"`
	Before map[string]string `json:"before"`
	After  map[string]string `json:"after"`
	Asked  []string          `json:"asked"`
}

// What one text says, and where: null for a text that Terraform refuses. Places count UTF-16 units, as JavaScript does.
type body struct {
	Attributes []attribute `json:"attributes"`
	Blocks     []block     `json:"blocks"`
}

type attribute struct {
	Name  string `json:"name"`
	Start int    `json:"start"`
	End   int    `json:"end"`
	Read  read   `json:"read"`
}

type block struct {
	Type   string   `json:"type"`
	Labels []string `json:"labels"`
	Start  int      `json:"start"`
	End    int      `json:"end"`
	Body   body     `json:"body"`
}

type read struct {
	// Written out in full: no variable, function or operator.
	Literal   bool            `json:"literal,omitempty"`
	Value     json.RawMessage `json:"value,omitempty"`
	Reference []string        `json:"reference,omitempty"`
	File      *string         `json:"file,omitempty"`
	// Of a list or an object that is not written out in full.
	Items   []read          `json:"items,omitempty"`
	Entries map[string]read `json:"entries,omitempty"`
}

// What an edit did: the values of the attributes asked about, and every other attribute that says something else now.
type edited struct {
	Refused bool              `json:"refused,omitempty"`
	Values  []json.RawMessage `json:"values,omitempty"`
	Others  []string          `json:"others,omitempty"`
}

func unwrapped(expr hclsyntax.Expression) hclsyntax.Expression {
	if parens, ok := expr.(*hclsyntax.ParenthesesExpr); ok {
		return unwrapped(parens.Expression)
	}
	return expr
}

func literal(expr hclsyntax.Expression) bool {
	switch e := unwrapped(expr).(type) {
	case *hclsyntax.LiteralValueExpr:
		return true
	case *hclsyntax.TemplateExpr:
		for _, part := range e.Parts {
			if _, ok := part.(*hclsyntax.LiteralValueExpr); !ok {
				return false
			}
		}
		return true
	case *hclsyntax.TupleConsExpr:
		for _, each := range e.Exprs {
			if !literal(each) {
				return false
			}
		}
		return true
	}
	return false
}

// type.name.attribute, alone or followed by text in one template.
func reference(expr hclsyntax.Expression) []string {
	suffix := []string{}
	if template, ok := expr.(*hclsyntax.TemplateExpr); ok && len(template.Parts) == 2 {
		if last, ok := template.Parts[1].(*hclsyntax.LiteralValueExpr); ok && last.Val.Type() == cty.String {
			expr, suffix = template.Parts[0], []string{last.Val.AsString()}
		}
	}
	traversal, ok := expr.(*hclsyntax.ScopeTraversalExpr)
	if !ok || len(traversal.Traversal) != 3 {
		return nil
	}
	names := []string{traversal.Traversal.RootName()}
	for _, step := range traversal.Traversal[1:] {
		attr, ok := step.(hcl.TraverseAttr)
		if !ok {
			return nil
		}
		names = append(names, attr.Name)
	}
	return append(names, suffix...)
}

func file(expr hclsyntax.Expression) *string {
	call, ok := unwrapped(expr).(*hclsyntax.FunctionCallExpr)
	if !ok || call.Name != "file" || len(call.Args) != 1 || call.ExpandFinal {
		return nil
	}
	named, diags := call.Args[0].Value(&hcl.EvalContext{Variables: map[string]cty.Value{
		"path": cty.ObjectVal(map[string]cty.Value{"module": cty.StringVal("<module>")}),
	}})
	if diags.HasErrors() || named.Type() != cty.String || named.IsNull() {
		return nil
	}
	said := named.AsString()
	return &said
}

func valueOf(expr hclsyntax.Expression, in *hcl.EvalContext) json.RawMessage {
	value, diags := expr.Value(in)
	if diags.HasErrors() || !value.IsWhollyKnown() {
		return nil
	}
	said, err := ctyjson.Marshal(value, value.Type())
	if err != nil {
		panic(err)
	}
	return said
}

func readOf(expr hclsyntax.Expression) read {
	out := read{Literal: literal(expr), Value: valueOf(expr, nil), Reference: reference(expr), File: file(expr)}
	if list, ok := expr.(*hclsyntax.TupleConsExpr); ok && !out.Literal {
		for _, each := range list.Exprs {
			out.Items = append(out.Items, readOf(each))
		}
	}
	if object, ok := expr.(*hclsyntax.ObjectConsExpr); ok {
		out.Entries = map[string]read{}
		for _, each := range object.Items {
			if key, diags := each.KeyExpr.Value(nil); !diags.HasErrors() && key.Type() == cty.String {
				out.Entries[key.AsString()] = readOf(each.ValueExpr)
			}
		}
	}
	return out
}

func placed(from *hclsyntax.Body, at func(int) int) body {
	out := body{Attributes: []attribute{}, Blocks: []block{}}
	for _, each := range from.Attributes {
		where := each.Expr.Range()
		out.Attributes = append(out.Attributes, attribute{each.Name, at(where.Start.Byte), at(where.End.Byte), readOf(each.Expr)})
	}
	sort.Slice(out.Attributes, func(i, j int) bool { return out.Attributes[i].Start < out.Attributes[j].Start })
	for _, each := range from.Blocks {
		out.Blocks = append(out.Blocks, block{
			each.Type, append([]string{}, each.Labels...),
			at(each.TypeRange.Start.Byte), at(each.CloseBraceRange.End.Byte), placed(each.Body, at),
		})
	}
	return out
}

func parsed(text, name string) *hclsyntax.Body {
	file, diags := hclsyntax.ParseConfig([]byte(text), name, hcl.InitialPos)
	if diags.HasErrors() {
		return nil
	}
	return file.Body.(*hclsyntax.Body)
}

func reading(text string) *body {
	from := parsed(text, "main.tf")
	if from == nil {
		return nil
	}
	units := make([]int, len(text)+1)
	count := 0
	for at, char := range text {
		for i := at; i < len(text) && i < at+len(string(char)); i++ {
			units[i] = count
		}
		count += len(utf16.Encode([]rune{char}))
	}
	units[len(text)] = count
	out := placed(from, func(at int) int { return units[at] })
	return &out
}

// Every resource with the attributes it writes out, so that references say what they do in Terraform.
func resources(bodies map[string]*hclsyntax.Body) map[string]cty.Value {
	byType := map[string]map[string]cty.Value{}
	for _, each := range bodies {
		for _, block := range each.Blocks {
			if block.Type != "resource" || len(block.Labels) != 2 {
				continue
			}
			attributes := map[string]cty.Value{}
			for _, one := range block.Body.Attributes {
				if value, diags := one.Expr.Value(nil); !diags.HasErrors() {
					attributes[one.Name] = value
				}
			}
			if byType[block.Labels[0]] == nil {
				byType[block.Labels[0]] = map[string]cty.Value{}
			}
			byType[block.Labels[0]][block.Labels[1]] = cty.ObjectVal(attributes)
		}
	}
	out := map[string]cty.Value{}
	for name, each := range byType {
		out[name] = cty.ObjectVal(each)
	}
	return out
}

// What every attribute of every Terraform file says, by where it is; what cannot be worked out here says its source.
func said(files map[string]string) map[string]json.RawMessage {
	modules := map[string]map[string]*hclsyntax.Body{}
	for name, text := range files {
		if !strings.HasSuffix(name, ".tf") {
			continue
		}
		from := parsed(text, name)
		if from == nil {
			return nil
		}
		if modules[path.Dir(name)] == nil {
			modules[path.Dir(name)] = map[string]*hclsyntax.Body{}
		}
		modules[path.Dir(name)][name] = from
	}
	out := map[string]json.RawMessage{}
	for directory, bodies := range modules {
		variables := resources(bodies)
		variables["path"] = cty.ObjectVal(map[string]cty.Value{"module": cty.StringVal(directory)})
		in := &hcl.EvalContext{Variables: variables, Functions: map[string]function.Function{
			"trimspace": stdlib.TrimSpaceFunc,
			"file": function.New(&function.Spec{
				Params: []function.Parameter{{Name: "path", Type: cty.String}},
				Type:   function.StaticReturnType(cty.String),
				Impl: func(args []cty.Value, _ cty.Type) (cty.Value, error) {
					content, ok := files[path.Clean(args[0].AsString())]
					if !ok {
						return cty.NilVal, errors.New("no such file")
					}
					return cty.StringVal(content), nil
				},
			}),
		}}
		for name, from := range bodies {
			everyAttribute(name, from, []byte(files[name]), in, out)
		}
	}
	return out
}

func everyAttribute(at string, from *hclsyntax.Body, text []byte, in *hcl.EvalContext, out map[string]json.RawMessage) {
	for _, each := range from.Attributes {
		value := valueOf(each.Expr, in)
		if value == nil {
			value, _ = json.Marshal(map[string]string{"source": string(each.Expr.Range().SliceBytes(text))})
		}
		out[at+"/"+each.Name] = value
	}
	seen := map[string]int{}
	for _, each := range from.Blocks {
		name := strings.Join(append([]string{each.Type}, each.Labels...), ".")
		if key, ok := each.Body.Attributes["key"]; ok {
			if value, diags := key.Expr.Value(nil); !diags.HasErrors() && value.Type() == cty.String {
				name += ":" + value.AsString()
			}
		}
		seen[name]++
		if seen[name] > 1 {
			name = fmt.Sprintf("%s#%d", name, seen[name])
		}
		out[at+"/"+name] = json.RawMessage("true")
		everyAttribute(at+"/"+name, each.Body, text, in, out)
	}
}

func outcome(asked question) edited {
	before, after := said(asked.Before), said(asked.After)
	if before == nil {
		panic("Terraform refuses the file from before: " + asked.Key)
	}
	if after == nil {
		return edited{Refused: true}
	}
	out := edited{}
	for _, each := range asked.Asked {
		value := after[each]
		if value == nil {
			value = json.RawMessage("null")
		}
		out.Values = append(out.Values, value)
		delete(before, each)
		delete(after, each)
	}
	for at, value := range before {
		if string(after[at]) != string(value) {
			out.Others = append(out.Others, at)
		}
	}
	for at := range after {
		if before[at] == nil {
			out.Others = append(out.Others, at)
		}
	}
	sort.Strings(out.Others)
	return out
}

func main() {
	lines := bufio.NewScanner(os.Stdin)
	lines.Buffer(nil, 1<<26)
	answers := map[string]any{}
	for lines.Scan() {
		var asked question
		if err := json.Unmarshal(lines.Bytes(), &asked); err != nil {
			panic(err)
		}
		if asked.Text != nil {
			answers[asked.Key] = reading(*asked.Text)
		} else {
			answers[asked.Key] = outcome(asked)
		}
	}
	keys := []string{}
	for key := range answers {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	out := json.NewEncoder(os.Stdout)
	out.SetEscapeHTML(false)
	for _, key := range keys {
		if err := out.Encode([]any{key, answers[key]}); err != nil {
			panic(err)
		}
	}
}
