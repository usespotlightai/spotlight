package control_test

import (
	"context"
	"net/http"
	"testing"
)

func TestATaskIsReadAsOneNameInTheAddress(t *testing.T) {
	for task, want := range map[string]string{
		"task_1":                     "/api/runs/run_1/trace/task_1",
		"task_1?all=1":               "/api/runs/run_1/trace/task_1%3Fall=1",
		"task_1#x":                   "/api/runs/run_1/trace/task_1%23x",
		"a/b":                        "/api/runs/run_1/trace/a%2Fb",
		"%2e%2e":                     "/api/runs/run_1/trace/%252e%252e",
		"..task":                     "/api/runs/run_1/trace/..task",
		"..":                         "",
		".":                          "",
		"../lease":                   "",
		"../../../runners/harnesses": "",
		"a/../../lease":              "",
		`..\lease`:                   "",
		"task_1/..":                  "",
	} {
		seen := ""
		client := serve(t, func(w http.ResponseWriter, r *http.Request) {
			seen = r.RequestURI
			_, _ = w.Write([]byte(`{}`))
		})

		_, err := client.Trace(context.Background(), "run_1", task)

		if seen != want || (err != nil) != (want == "") {
			t.Errorf("task %q: asked %q, want %q (%v)", task, seen, want, err)
		}
	}
}

func TestAToolIsCalledAsOneNameInTheAddress(t *testing.T) {
	asked := false
	client := serve(t, func(w http.ResponseWriter, _ *http.Request) {
		asked = true
		_, _ = w.Write([]byte(`{}`))
	})

	if _, err := client.UseTool(context.Background(), "run_1", "..", nil); err == nil || asked {
		t.Errorf("a tool named .. was asked for: %v (%v)", asked, err)
	}
}
