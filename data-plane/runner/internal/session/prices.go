package session

import (
	"context"
	"encoding/json"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"time"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/shell"
)

const (
	priceKnown        = "known"
	priceProbeTimeout = 30 * time.Second
)

// prices marks a cost as guessed when the harness does not know the price of a model that the cost covers. A harness reports
// such a cost like any other, at the price of another model.
type prices struct {
	probe func(ctx context.Context, model string) (string, error)
	log   *slog.Logger
	ctx   context.Context
	end   context.CancelFunc

	unnamed sync.Once

	mu    sync.Mutex
	asked map[string]*price
}

type price struct {
	answered chan struct{}
	known    bool
}

// pricesFor is nil for a harness without a price probe: Spotlight cannot tell a guess of it, and keeps its cost.
func pricesFor(ctx context.Context, probe []string, env map[string]string, as *account.User, log *slog.Logger) *prices {
	if len(probe) == 0 {
		return nil
	}
	ctx, end := context.WithCancel(ctx)

	return &prices{
		ctx:   ctx,
		end:   end,
		log:   log,
		asked: map[string]*price{},
		probe: func(ctx context.Context, model string) (string, error) {
			return shell.Run(ctx, shell.Command{
				Env: env, As: account.OwnerOf(as), Name: probe[0], Args: append(slices.Clone(probe[1:]), model),
			})
		},
	}
}

func (p *prices) stop() {
	if p != nil {
		p.end()
	}
}

func (p *prices) checked(event protocol.Event) protocol.Event {
	if p == nil || event.Type != protocol.EventContextChanged {
		return event
	}
	var changed protocol.ContextChanged
	if json.Unmarshal(event.Data, &changed) != nil {
		return event
	}

	asked := make([]*price, 0, len(changed.Models))
	for _, model := range changed.Models {
		asked = append(asked, p.ask(model))
	}
	if changed.Cost == nil {
		return event
	}
	// Money for models that the harness does not name cannot be checked, so it is not a price.
	if len(asked) == 0 && changed.Cost.Amount > 0 {
		changed.Cost.Guessed = true
		p.unnamed.Do(func() {
			p.log.Warn("the harness reports a cost and names no model, so the run's cost is a guess")
		})
	}
	for _, each := range asked {
		<-each.answered
		changed.Cost.Guessed = changed.Cost.Guessed || !each.known
	}
	if !changed.Cost.Guessed {
		return event
	}

	marked, err := json.Marshal(changed)
	if err != nil {
		return event
	}
	event.Data = marked
	return event
}

// lastWord is the answer after anything the probe's programs wrote to stderr.
func lastWord(output string) string {
	words := strings.Fields(output)
	if len(words) == 0 {
		return ""
	}
	return words[len(words)-1]
}

// ask starts one probe for each model, when the session first names it, so the answer is mostly there before the first cost.
func (p *prices) ask(model string) *price {
	p.mu.Lock()
	defer p.mu.Unlock()

	if asked, known := p.asked[model]; known {
		return asked
	}
	asked := &price{answered: make(chan struct{})}
	p.asked[model] = asked

	go func() {
		defer close(asked.answered)

		ctx, cancel := context.WithTimeout(p.ctx, priceProbeTimeout)
		defer cancel()

		answer, err := p.probe(ctx, model)
		asked.known = err == nil && lastWord(answer) == priceKnown
		if !asked.known {
			p.log.Warn("the harness does not know the price of a model, so the run's cost is a guess", "model", model, "answer", answer, "error", err)
		}
	}()

	return asked
}
