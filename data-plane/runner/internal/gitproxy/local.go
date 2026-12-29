package gitproxy

import (
	"bytes"
	"compress/gzip"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"os/exec"
	"strings"
	"sync"
)

const uploadPack = "git-upload-pack"

// ServeLocally answers fetches and pushes of the checkout at path from the bare repository at bare, never from
// the control plane. A push there is accepted and kept in bare alone.
func (s *Serving) ServeLocally(path, bare string) {
	if s != nil {
		s.local.Store(strings.Trim(path, "/"), bare)
	}
}

type localRepositories = sync.Map

type localService int

const (
	uploading localService = iota
	receiving
)

func (s localService) name() string {
	if s == receiving {
		return receivePack
	}
	return uploadPack
}

// localRequest finds the copy a request is for. Only paths and services the runner registered come back, so
// nothing the request says reaches git's command line.
func localRequest(local *localRepositories, r *http.Request, prefix string) (bare string, service localService, advertises, ok bool) {
	relative, ok := strings.CutPrefix(r.URL.Path, prefix)
	if !ok {
		return "", 0, false, false
	}

	switch {
	case strings.HasSuffix(relative, "/info/refs"):
		relative, advertises = strings.TrimSuffix(relative, "/info/refs"), true
		switch r.URL.Query().Get("service") {
		case uploadPack:
			service = uploading
		case receivePack:
			service = receiving
		default:
			return "", 0, false, false
		}
	case strings.HasSuffix(relative, "/"+uploadPack):
		relative, service = strings.TrimSuffix(relative, "/"+uploadPack), uploading
	case strings.HasSuffix(relative, "/"+receivePack):
		relative, service = strings.TrimSuffix(relative, "/"+receivePack), receiving
	default:
		return "", 0, false, false
	}

	found, ok := local.Load(strings.TrimSuffix(relative, ".git"))
	if !ok {
		return "", 0, false, false
	}
	bare, ok = found.(string)
	return bare, service, advertises, ok
}

func serveLocally(w http.ResponseWriter, r *http.Request, bare string, service localService, advertises bool) {
	if advertises != (r.Method == http.MethodGet) {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}

	var command *exec.Cmd
	switch {
	case service == uploading && advertises:
		command = exec.CommandContext(r.Context(), "git", "upload-pack", "--stateless-rpc", "--advertise-refs", bare)
	case service == uploading:
		command = exec.CommandContext(r.Context(), "git", "upload-pack", "--stateless-rpc", bare)
	case advertises:
		command = exec.CommandContext(r.Context(), "git", "receive-pack", "--stateless-rpc", "--advertise-refs", bare)
	default:
		command = exec.CommandContext(r.Context(), "git", "receive-pack", "--stateless-rpc", bare)
	}
	// Protocol v0 keeps the advertisement to the one form below.
	command.Env = append(os.Environ(), "GIT_PROTOCOL=", "GIT_TERMINAL_PROMPT=0")
	var stderr bytes.Buffer
	command.Stderr = &stderr

	name := service.name()
	if advertises {
		w.Header().Set("Content-Type", "application/x-"+name+"-advertisement")
	} else {
		body := io.Reader(r.Body)
		if r.Header.Get("Content-Encoding") == "gzip" {
			unzipped, err := gzip.NewReader(r.Body)
			if err != nil {
				http.Error(w, "the request body is not gzip", http.StatusBadRequest)
				return
			}
			defer func() { _ = unzipped.Close() }()
			body = unzipped
		}
		command.Stdin = body
		w.Header().Set("Content-Type", "application/x-"+name+"-result")
	}
	w.Header().Set("Cache-Control", "no-cache")

	out, err := command.StdoutPipe()
	if err != nil {
		http.Error(w, "cannot start git", http.StatusInternalServerError)
		return
	}
	if err := command.Start(); err != nil {
		http.Error(w, "cannot start git", http.StatusInternalServerError)
		return
	}

	w.WriteHeader(http.StatusOK)
	if advertises {
		announced := fmt.Sprintf("# service=%s\n", name)
		_, _ = fmt.Fprintf(w, "%04x%s0000", len(announced)+4, announced)
	}
	_, _ = io.Copy(flushing{w}, out)
	if err := command.Wait(); err != nil && r.Context().Err() == nil {
		slog.Warn("git failed on a replay's local remote", "service", name, "error", err, "stderr", tail(stderr.String()))
	}
}

func tail(text string) string {
	const most = 2000
	if len(text) > most {
		return text[len(text)-most:]
	}
	return text
}
