package serve

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"strings"
	"sync"
)

type lines struct {
	buffer bytes.Buffer
}

func (l *lines) Write(p []byte) (int, error) { return l.buffer.Write(p) }

func (l *lines) last() string {
	all := strings.Split(strings.TrimSpace(l.buffer.String()), "\n")
	return all[len(all)-1]
}

type echo struct {
	log *slog.Logger

	mu      sync.Mutex
	pending []byte
	failure string
}

func (e *echo) lastFailure() string {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.failure
}

func (e *echo) Write(p []byte) (int, error) {
	e.mu.Lock()
	defer e.mu.Unlock()

	e.pending = append(e.pending, p...)
	for {
		end := bytes.IndexByte(e.pending, '\n')
		if end < 0 {
			return len(p), nil
		}

		if line := strings.TrimSpace(string(e.pending[:end])); line != "" {
			e.log.Info("sandbox", "line", line)
			var logged struct {
				Level string `json:"level"`
				Error string `json:"error"`
			}
			if json.Unmarshal([]byte(line), &logged) == nil && logged.Level == "ERROR" && logged.Error != "" {
				e.failure = logged.Error
			}
		}
		e.pending = e.pending[end+1:]
	}
}
