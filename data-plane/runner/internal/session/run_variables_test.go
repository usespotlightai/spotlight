package session

import (
	"slices"
	"testing"

	"usespotlight.ai/data-plane/protocol"
)

func TestCountsEveryVariableTheRunAddsOrChanges(t *testing.T) {
	inherited := map[string]string{"PATH": "/usr/bin", "LANG": "C.UTF-8"}
	env := map[string]string{
		"PATH":                    "/usr/bin",
		"LANG":                    "en_US.UTF-8",
		"GITHUB_TOKEN":            "ghp_secret",
		"HTTPS_PROXY":             "http://run:password@127.0.0.1:3128",
		protocol.AgentAPITokenVar: "agent-token",
	}

	got := runVariables(env, func(name string) string { return inherited[name] })

	want := []string{"GITHUB_TOKEN", "HTTPS_PROXY", "LANG", protocol.AgentAPITokenVar}
	slices.Sort(want)
	if !slices.Equal(got, want) {
		t.Errorf("run variables %v, want %v", got, want)
	}
}
