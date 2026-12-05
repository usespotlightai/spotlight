package keptservers

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"sync"

	"usespotlight.ai/data-plane/protocol"
)

const Path = "/run/spotlight/kept-servers.json"

const Most = 16

type Store struct {
	Path string
	mu   sync.Mutex
}

func (s *Store) Read() ([]protocol.KeptServer, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.read()
}

func (s *Store) Find(port int) (protocol.KeptServer, bool, error) {
	servers, err := s.Read()
	if err != nil {
		return protocol.KeptServer{}, false, err
	}
	for _, each := range servers {
		if each.Port == port {
			return each, true, nil
		}
	}
	return protocol.KeptServer{}, false, nil
}

func (s *Store) Keep(servers []protocol.KeptServer) ([]protocol.KeptServer, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	before, err := s.read()
	if err != nil {
		return nil, err
	}

	earlier := map[int]protocol.KeptServer{}
	for _, each := range before {
		earlier[each.Port] = each
	}

	kept := make([]protocol.KeptServer, 0, len(servers)+len(before))
	seen := map[int]bool{}
	for _, each := range slices.Concat(servers, before) {
		if seen[each.Port] {
			continue
		}
		seen[each.Port] = true
		if was, ok := earlier[each.Port]; ok && each.Label == "" && sameServer(was, each) {
			each.Label = was.Label
		}
		kept = append(kept, each)
	}
	if len(kept) > Most {
		kept = kept[:Most]
	}

	return kept, s.write(kept)
}

func (s *Store) KeepEarlier(earlier []protocol.KeptServer) ([]protocol.KeptServer, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	kept, err := s.read()
	if err != nil {
		return nil, err
	}

	for _, each := range earlier {
		if len(kept) >= Most {
			break
		}
		if !slices.ContainsFunc(kept, func(other protocol.KeptServer) bool { return other.Port == each.Port }) {
			kept = append(kept, each)
		}
	}

	return kept, s.write(kept)
}

func sameServer(a, b protocol.KeptServer) bool {
	return a.Cwd == b.Cwd && slices.Equal(a.Command, b.Command)
}

func (s *Store) read() ([]protocol.KeptServer, error) {
	raw, err := os.ReadFile(s.Path)
	if errors.Is(err, fs.ErrNotExist) {
		return []protocol.KeptServer{}, nil
	}
	if err != nil {
		return nil, err
	}

	var servers []protocol.KeptServer
	if err := json.Unmarshal(raw, &servers); err != nil {
		return nil, fmt.Errorf("read the kept servers in %s: %w", s.Path, err)
	}
	return servers, nil
}

func (s *Store) write(servers []protocol.KeptServer) error {
	raw, err := json.Marshal(servers)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(s.Path), 0o755); err != nil {
		return err
	}

	writing := s.Path + ".writing"
	if err := os.WriteFile(writing, raw, 0o600); err != nil {
		return err
	}
	return os.Rename(writing, s.Path)
}
