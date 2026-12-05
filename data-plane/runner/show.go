package runner

import (
	"context"
	"fmt"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/agentapi"
	"usespotlight.ai/data-plane/runner/internal/session"
)

type shower struct {
	r runner
}

func (r runner) showing() session.ServerShower {
	if !r.supervised || r.archives == nil {
		return nil
	}
	return shower{r: r}
}

func (s shower) Show(ctx context.Context, asked protocol.ShowRequest) (protocol.KeptServer, error) {
	scan := agentScanner().Scan
	if s.r.agentUser != nil {
		scan = scanAs(ctx, s.r.agentUser)
	}
	listening, err := s.r.titledScan(ctx, scan)()
	if err != nil {
		return protocol.KeptServer{}, fmt.Errorf("read the listening ports: %w", err)
	}

	for _, each := range listening {
		if each.Port != asked.Port {
			continue
		}
		shown := protocol.KeptServer{SandboxPort: each, Label: asked.Label}
		if err := s.r.keep(ctx, []protocol.KeptServer{shown}); err != nil {
			return protocol.KeptServer{}, err
		}
		return shown, nil
	}

	return protocol.KeptServer{}, &agentapi.Error{Because: fmt.Sprintf(
		"nothing of yours listens on port %d. Start the server first and leave it running, then run spotlight show again", asked.Port,
	)}
}

func (s shower) Kept(ctx context.Context) []session.KeptServer {
	kept, err := s.r.servers.Read()
	if err != nil || len(kept) == 0 {
		return nil
	}

	scan := agentScanner().Scan
	if s.r.agentUser != nil {
		scan = scanAs(ctx, s.r.agentUser)
	}
	listening := map[int]bool{}
	if found, err := scan(); err == nil {
		for _, each := range found {
			listening[each.Port] = true
		}
	}

	now := make([]session.KeptServer, len(kept))
	for i, each := range kept {
		now[i] = session.KeptServer{KeptServer: each, Listening: listening[each.Port]}
	}
	return now
}
