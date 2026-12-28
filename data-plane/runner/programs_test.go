package runner

import (
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// startsPrograms names each place that starts a program on its own. All others go through shell.Command, which asks
// whose folder the program works in. A new place belongs here only if no agent can write to the folder, or if the
// program runs as the agent.
var startsPrograms = map[string]string{
	"internal/shell/shell.go run":                  "asks for the owner",
	"internal/acp/conn.go Dial":                    "the agent, as the agent",
	"internal/harness/harness.go output":           "an agent's command in the image, for its version",
	"internal/gitproxy/local.go serveLocally":      "a replay's copy of the remote, which only the runner can write to",
	"internal/gitproxy/true_objects.go readingGit": "not closed yet: git in a checkout as the runner",
	"internal/sshd/session.go start":               "a person's shell, in a process that is the agent's",
	"ports.go runAsAgent":                          "the runner's own binary as the agent",
	"ssh.go serveSSH":                              "the runner's own binary as the agent",
	"start.go startKept":                           "a server the agent started, as the agent",
}

// worksAsTheRunner names each place that says a folder is the runner's own, and how often it does.
var worksAsTheRunner = map[string]int{"internal/prepare/past.go copyPast": 2}

const accountPackage = "usespotlight.ai/data-plane/runner/internal/account"

func TestEveryProgramSaysWhoseFolderItWorksIn(t *testing.T) {
	found, asTheRunner := map[string]bool{}, map[string]int{}
	err := filepath.WalkDir(".", func(path string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return err
		}
		files := token.NewFileSet()
		file, err := parser.ParseFile(files, path, nil, 0)
		if err != nil {
			return err
		}
		starters, accounts := map[string][]string{}, ""
		for _, each := range file.Imports {
			imported := strings.Trim(each.Path.Value, `"`)
			names, starts := map[string][]string{
				"os/exec":               {"Command", "CommandContext", "Cmd"},
				"os":                    {"StartProcess"},
				"syscall":               {"Exec", "ForkExec", "StartProcess"},
				"golang.org/x/sys/unix": {"Exec"},
				accountPackage:          nil,
			}[imported]
			if !starts {
				continue
			}
			name := filepath.Base(imported)
			if each.Name != nil {
				name = each.Name.Name
			}
			if name == "." {
				t.Errorf("%s imports %s without a name, which hides what it starts", path, imported)
			}
			if imported == accountPackage {
				accounts = name
				continue
			}
			starters[name] = names
		}
		for _, declared := range file.Decls {
			where := filepath.ToSlash(path) + " " + nameOf(declared)
			ast.Inspect(declared, func(node ast.Node) bool {
				switch node := node.(type) {
				case *ast.StarExpr:
					// A pointer to a command is a type, and starts none.
					named, ok := node.X.(*ast.SelectorExpr)
					return !ok || named.Sel.Name != "Cmd"
				case *ast.SelectorExpr:
					of, ok := node.X.(*ast.Ident)
					if !ok {
						return true
					}
					if slices.Contains(starters[of.Name], node.Sel.Name) {
						found[where] = true
						if startsPrograms[where] == "" {
							t.Errorf("%s: start it with shell.Command, which asks whose folder it works in", files.Position(node.Pos()))
						}
					}
					if of.Name == accounts && node.Sel.Name == "TheRunner" {
						if asTheRunner[where]++; asTheRunner[where] > worksAsTheRunner[where] {
							t.Errorf("%s: say why no agent can write to this folder, in worksAsTheRunner", files.Position(node.Pos()))
						}
					}
				case *ast.CallExpr:
					called, ok := node.Fun.(*ast.SelectorExpr)
					if !ok || called.Sel.Name != "OwnerOf" || len(node.Args) != 1 {
						return true
					}
					ast.Inspect(node.Args[0], func(given ast.Node) bool {
						if name, ok := given.(*ast.Ident); ok && name.Name == "nil" {
							t.Errorf("%s: name the agent's user", files.Position(node.Pos()))
						}
						return true
					})
				}
				return true
			})
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	for where := range startsPrograms {
		if !found[where] {
			t.Errorf("%s starts no program any more: take it off the list", where)
		}
	}
}

func nameOf(declared ast.Decl) string {
	if function, ok := declared.(*ast.FuncDecl); ok {
		return function.Name.Name
	}
	return "outside a function"
}
