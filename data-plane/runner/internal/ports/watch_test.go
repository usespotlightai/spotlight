package ports

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"sync"
	"testing"
	"time"

	"usespotlight.ai/data-plane/protocol"
)

type script struct {
	mu      sync.Mutex
	scans   [][]protocol.SandboxPort
	fails   int
	reports [][]protocol.SandboxPort
	calls   int
}

func (s *script) scan() ([]protocol.SandboxPort, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.scans) > 1 {
		next := s.scans[0]
		s.scans = s.scans[1:]
		return next, nil
	}
	return s.scans[0], nil
}

func (s *script) report(_ context.Context, ports []protocol.SandboxPort) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.calls++
	if s.fails > 0 {
		s.fails--
		return errors.New("control plane down")
	}
	s.reports = append(s.reports, ports)
	return nil
}

func (s *script) sent() [][]protocol.SandboxPort {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([][]protocol.SandboxPort(nil), s.reports...)
}

func watch(t *testing.T, s *script, refresh time.Duration, until func() bool) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		Watcher{
			Scan: s.scan, Report: s.report, Log: slog.New(slog.NewTextHandler(io.Discard, nil)),
			Every: time.Millisecond, Refresh: refresh,
		}.Run(ctx)
		close(done)
	}()
	deadline := time.Now().Add(2 * time.Second)
	for !until() {
		if time.Now().After(deadline) {
			cancel()
			<-done
			t.Fatal("the watcher did not get there in time")
		}
		time.Sleep(time.Millisecond)
	}
	cancel()
	<-done
}

var vite = protocol.SandboxPort{Port: 5173, Address: "127.0.0.1", Process: "node", Command: []string{"node"}, Cwd: "/w"}

func TestWatcherReportsOnlyWhenThePortsChange(t *testing.T) {
	s := &script{scans: [][]protocol.SandboxPort{{}, {}, {vite}, {vite}, {vite}, {}}}
	watch(t, s, time.Hour, func() bool {
		s.mu.Lock()
		defer s.mu.Unlock()
		return len(s.scans) == 1 && len(s.reports) >= 3
	})

	sent := s.sent()
	if len(sent) != 3 || len(sent[0]) != 0 || len(sent[1]) != 1 || len(sent[2]) != 0 {
		t.Fatalf("sent %+v", sent)
	}
}

func TestWatcherTriesAgainAfterAFailedReport(t *testing.T) {
	s := &script{scans: [][]protocol.SandboxPort{{vite}}, fails: 2}
	watch(t, s, time.Hour, func() bool { return len(s.sent()) == 1 })

	s.mu.Lock()
	defer s.mu.Unlock()
	if s.calls != 3 {
		t.Fatalf("called %d times, want 3", s.calls)
	}
}

func TestWatcherSendsTheSameListAgainAfterTheRefresh(t *testing.T) {
	s := &script{scans: [][]protocol.SandboxPort{{vite}}}
	watch(t, s, 5*time.Millisecond, func() bool { return len(s.sent()) >= 3 })
}
