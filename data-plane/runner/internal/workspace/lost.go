package workspace

import (
	"encoding/json"
	"io"
)

const LostBackgroundPath = ".spotlight/background-lost.json"

type LostTask struct {
	Kind        string `json:"kind"`
	Description string `json:"description"`
}

func (w *Workspace) KeepLostBackground(tasks []LostTask) error {
	if err := w.Remove(LostBackgroundPath); err != nil || len(tasks) == 0 {
		return err
	}
	raw, err := json.Marshal(tasks)
	if err != nil {
		return err
	}
	return w.Receive(LostBackgroundPath, nil, func(file io.Writer) error {
		_, err := file.Write(raw)
		return err
	})
}

func (w *Workspace) TakeLostBackground() []LostTask {
	raw, err := w.take(LostBackgroundPath)
	if err != nil {
		return nil
	}

	var tasks []LostTask
	if json.Unmarshal(raw, &tasks) != nil {
		return nil
	}
	return tasks
}
