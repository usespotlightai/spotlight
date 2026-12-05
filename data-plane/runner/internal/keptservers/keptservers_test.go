package keptservers

import (
	"path/filepath"
	"reflect"
	"testing"

	"usespotlight.ai/data-plane/protocol"
)

func server(port int, label string, command ...string) protocol.KeptServer {
	return protocol.KeptServer{SandboxPort: protocol.SandboxPort{Port: port, Command: command, Cwd: "/workspace"}, Label: label}
}

func portsOf(servers []protocol.KeptServer) []int {
	found := []int{}
	for _, each := range servers {
		found = append(found, each.Port)
	}
	return found
}

func TestKeepsTheLatestServersFirstAndEachPortOnce(t *testing.T) {
	store := &Store{Path: filepath.Join(t.TempDir(), "kept.json")}

	if _, err := store.Keep([]protocol.KeptServer{server(5173, "", "vite"), server(8000, "", "python3")}); err != nil {
		t.Fatal(err)
	}
	kept, err := store.Keep([]protocol.KeptServer{server(8000, "", "python3", "-m", "http.server")})
	if err != nil {
		t.Fatal(err)
	}

	if got := portsOf(kept); !reflect.DeepEqual(got, []int{8000, 5173}) {
		t.Errorf("kept %v", got)
	}
	read, err := store.Read()
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(read, kept) {
		t.Errorf("read %+v, kept %+v", read, kept)
	}
	if !reflect.DeepEqual(read[0].Command, []string{"python3", "-m", "http.server"}) {
		t.Errorf("kept the old command: %v", read[0].Command)
	}
}

func TestAServerKeptAgainWithNoLabelKeepsItsLabel(t *testing.T) {
	store := &Store{Path: filepath.Join(t.TempDir(), "kept.json")}

	if _, err := store.Keep([]protocol.KeptServer{server(5173, "Web app", "vite")}); err != nil {
		t.Fatal(err)
	}
	kept, err := store.Keep([]protocol.KeptServer{server(5173, "", "vite")})
	if err != nil {
		t.Fatal(err)
	}

	if kept[0].Label != "Web app" {
		t.Errorf("label %q", kept[0].Label)
	}
}

func TestKeepsAtMostSixteenServers(t *testing.T) {
	store := &Store{Path: filepath.Join(t.TempDir(), "kept.json")}

	for port := 3000; port < 3000+Most+4; port++ {
		if _, err := store.Keep([]protocol.KeptServer{server(port, "", "node")}); err != nil {
			t.Fatal(err)
		}
	}

	kept, err := store.Read()
	if err != nil {
		t.Fatal(err)
	}
	if len(kept) != Most || kept[0].Port != 3000+Most+3 {
		t.Errorf("kept %v", portsOf(kept))
	}
}

func TestFindsNothingInASandboxThatKeptNothing(t *testing.T) {
	store := &Store{Path: filepath.Join(t.TempDir(), "kept.json")}

	if _, found, err := store.Find(5173); err != nil || found {
		t.Errorf("found %v, error %v", found, err)
	}
}

func TestAnotherServerOnThePortDoesNotTakeTheLabel(t *testing.T) {
	store := &Store{Path: filepath.Join(t.TempDir(), "kept.json")}

	if _, err := store.Keep([]protocol.KeptServer{server(5173, "Web app", "vite")}); err != nil {
		t.Fatal(err)
	}
	kept, err := store.Keep([]protocol.KeptServer{server(5173, "", "storybook")})
	if err != nil {
		t.Fatal(err)
	}

	if kept[0].Label != "" {
		t.Errorf("label %q", kept[0].Label)
	}
}

func TestKeepsEarlierServersAfterTheOnesThisSandboxKept(t *testing.T) {
	store := &Store{Path: filepath.Join(t.TempDir(), "kept.json")}

	if _, err := store.Keep([]protocol.KeptServer{server(5173, "Web app", "vite")}); err != nil {
		t.Fatal(err)
	}
	kept, err := store.KeepEarlier([]protocol.KeptServer{server(5173, "Old", "storybook"), server(8000, "Files", "python3")})
	if err != nil {
		t.Fatal(err)
	}

	if !reflect.DeepEqual(portsOf(kept), []int{5173, 8000}) || kept[0].Label != "Web app" {
		t.Errorf("kept %+v", kept)
	}
}
