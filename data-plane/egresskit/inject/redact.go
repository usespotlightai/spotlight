package inject

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"

	"usespotlight.ai/data-plane/allowlist"
	"usespotlight.ai/data-plane/protocol"
)

type swap struct {
	injected []byte
	standIn  []byte
}

var escapedByte = regexp.MustCompile(`%[0-9A-F]{2}`)

func lowerHex(text string) string {
	return escapedByte.ReplaceAllStringFunc(text, strings.ToLower)
}

func inJSON(text string) string {
	var written bytes.Buffer
	encoder := json.NewEncoder(&written)
	encoder.SetEscapeHTML(false)
	if encoder.Encode(text) != nil {
		return text
	}
	quoted := strings.TrimSuffix(written.String(), "\n")

	return quoted[1 : len(quoted)-1]
}

var spellings = []func(string) string{
	func(text string) string { return text },
	inJSON,
	func(text string) string { return strings.ReplaceAll(inJSON(text), "/", `\/`) },
	url.QueryEscape,
	url.PathEscape,
	func(text string) string { return lowerHex(url.QueryEscape(text)) },
	func(text string) string { return lowerHex(url.PathEscape(text)) },
}

func (w *injected) swaps() []swap {
	standIn := protocol.StandInPrefix + w.secret
	return spelledSwaps(nil, [][2]string{{string(w.value), w.prefix + standIn}, {string(w.bare), standIn}})
}

func spelledSwaps(swaps []swap, pairs [][2]string) []swap {
	for _, pair := range pairs {
		for _, spelled := range spellings {
			value := spelled(pair[0])
			if value == "" || slices.ContainsFunc(swaps, func(each swap) bool { return string(each.injected) == value }) {
				continue
			}
			swaps = append(swaps, swap{injected: []byte(value), standIn: []byte(spelled(pair[1]))})
		}
	}

	return swaps
}

type Redactor struct {
	swaps []swap
}

func NewRedactor(secrets map[string]string) *Redactor {
	var swaps []swap
	for secret, value := range secrets {
		standIn := protocol.StandInPrefix + secret
		for _, written := range writtenForms(value) {
			swaps = spelledSwaps(swaps, [][2]string{{written, standIn}})
		}
	}
	slices.SortStableFunc(swaps, func(one, other swap) int { return len(other.injected) - len(one.injected) })

	return &Redactor{swaps: swaps}
}

func writtenForms(value string) []string {
	trimmed := strings.TrimSpace(value)
	return []string{
		value,
		trimmed,
		strings.Join(strings.Fields(value), " "),
		strings.ReplaceAll(trimmed, "\n", "\r\n"),
	}
}

func (r *Redactor) Bytes(text []byte) []byte {
	if r == nil || len(r.swaps) == 0 {
		return text
	}
	return swapped(text, r.swaps)
}

func (r *Redactor) Text(text string) string {
	if r == nil || len(r.swaps) == 0 {
		return text
	}
	return string(swapped([]byte(text), r.swaps))
}

// Swapped is Text, with each stand-in it wrote once.
func (r *Redactor) Swapped(text string) (redacted string, standIns []string) {
	if r == nil || len(r.swaps) == 0 {
		return text, nil
	}

	written := swappedNoting([]byte(text), r.swaps, func(each swap) {
		if standIn := string(each.standIn); !slices.Contains(standIns, standIn) {
			standIns = append(standIns, standIn)
		}
	})

	return string(written), standIns
}

func (r *Redactor) Partial(text string) (redacted, held string) {
	if r == nil || len(r.swaps) == 0 {
		return text, ""
	}
	var out bytes.Buffer
	at := swapComplete(&out, []byte(text), r.swaps)
	return out.String(), text[at:]
}

var echoedIn = []string{"Location", "Content-Location", "Link", "Refresh"}

func textual(contentType string) bool {
	kind, _, err := mime.ParseMediaType(contentType)
	if err != nil {
		return false
	}

	return strings.HasPrefix(kind, "text/") ||
		strings.HasSuffix(kind, "+json") || strings.HasSuffix(kind, "+xml") ||
		slices.Contains([]string{"application/json", "application/xml", "application/x-www-form-urlencoded"}, kind)
}

var ErrCompressed = errors.New("the response was compressed")

func (w *Injector) swapsFor(host string) []swap {
	w.mu.RLock()
	var swaps []swap
	for _, each := range w.byHost[allowlist.Normal(host)] {
		swaps = append(swaps, each.swaps()...)
	}
	w.mu.RUnlock()

	slices.SortStableFunc(swaps, func(one, other swap) int { return len(other.injected) - len(one.injected) })
	return swaps
}

func bodiless(response *http.Response) bool {
	return response.Body == nil || response.StatusCode == http.StatusNotModified || response.StatusCode == http.StatusNoContent ||
		(response.Request != nil && response.Request.Method == http.MethodHead)
}

func compressed(response *http.Response) bool {
	encoding := response.Header.Get("Content-Encoding")
	return encoding != "" && !strings.EqualFold(encoding, "identity")
}

func redactBody(response *http.Response, swaps []swap) {
	response.Body = &redactingReader{from: response.Body, swaps: swaps}
	response.ContentLength = -1
	response.Header.Del("Content-Length")
}

func (w *Injector) Redact(host string, response *http.Response) {
	swaps := w.swapsFor(host)
	if len(swaps) == 0 {
		return
	}

	for _, name := range echoedIn {
		values := response.Header.Values(name)
		for at, value := range values {
			values[at] = string(swapped([]byte(value), swaps))
		}
	}

	if bodiless(response) || !textual(response.Header.Get("Content-Type")) || compressed(response) {
		return
	}
	redactBody(response, swaps)
}

func (w *Injector) RedactAnswer(host string, response *http.Response) error {
	swaps := w.swapsFor(host)
	if len(swaps) == 0 {
		return nil
	}

	for _, values := range response.Header {
		for at, value := range values {
			values[at] = string(swapped([]byte(value), swaps))
		}
	}

	if bodiless(response) {
		return nil
	}
	if compressed(response) {
		_ = response.Body.Close()
		response.Body = http.NoBody
		response.ContentLength = 0
		response.Header.Del("Content-Length")
		return ErrCompressed
	}
	redactBody(response, swaps)

	return nil
}

func (w *Injector) RedactText(host, text string) string {
	swaps := w.swapsFor(host)
	if len(swaps) == 0 {
		return text
	}
	return string(swapped([]byte(text), swaps))
}

func swapped(text []byte, swaps []swap) []byte {
	return swappedNoting(text, swaps, func(swap) {})
}

func swappedNoting(text []byte, swaps []swap, note func(swap)) []byte {
	var out bytes.Buffer
	for at := 0; at < len(text); {
		if each, found := matching(text[at:], swaps); found {
			out.Write(each.standIn)
			note(each)
			at += len(each.injected)
			continue
		}
		out.WriteByte(text[at])
		at++
	}

	return out.Bytes()
}

func matching(text []byte, swaps []swap) (swap, bool) {
	for _, each := range swaps {
		if bytes.HasPrefix(text, each.injected) {
			return each, true
		}
	}

	return swap{}, false
}

func startsOne(text []byte, swaps []swap) bool {
	return slices.ContainsFunc(swaps, func(each swap) bool {
		return len(text) < len(each.injected) && bytes.HasPrefix(each.injected, text)
	})
}

type redactingReader struct {
	from    io.ReadCloser
	chunk   []byte
	swaps   []swap
	pending []byte
	out     bytes.Buffer
	ended   bool
}

func (u *redactingReader) Read(into []byte) (int, error) {
	if u.chunk == nil {
		u.chunk = make([]byte, 32*1024)
	}

	for u.out.Len() == 0 {
		if u.ended {
			if len(u.pending) == 0 {
				return 0, io.EOF
			}
			u.out.Write(swapped(u.pending, u.swaps))
			u.pending = nil
			continue
		}

		read, err := u.from.Read(u.chunk)
		u.pending = append(u.pending, u.chunk[:read]...)
		switch {
		case err == io.EOF:
			u.ended = true
		case err != nil:
			return 0, err
		}
		u.flush()
	}

	return u.out.Read(into)
}

func (u *redactingReader) flush() {
	at := swapComplete(&u.out, u.pending, u.swaps)
	u.pending = append([]byte(nil), u.pending[at:]...)
}

func swapComplete(out *bytes.Buffer, text []byte, swaps []swap) int {
	at := 0
	for at < len(text) {
		if each, found := matching(text[at:], swaps); found {
			out.Write(each.standIn)
			at += len(each.injected)
			continue
		}
		if startsOne(text[at:], swaps) {
			break
		}
		out.WriteByte(text[at])
		at++
	}

	return at
}

func (u *redactingReader) Close() error {
	return u.from.Close()
}
