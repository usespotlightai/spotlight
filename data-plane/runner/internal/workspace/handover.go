package workspace

import (
	"encoding/json"

	"usespotlight.ai/data-plane/protocol"
)

const HandoverPath = ".spotlight/outcome.json"

func (w *Workspace) TakeHandover() *protocol.Handover {
	raw, err := w.take(HandoverPath)
	if err != nil {
		return nil
	}

	var written struct {
		Next string `json:"next"`
		Note string `json:"note"`
	}
	if err := json.Unmarshal(raw, &written); err != nil {
		return nil
	}

	if written.Next == "" {
		return nil
	}

	return &protocol.Handover{Next: written.Next, Note: written.Note}
}
