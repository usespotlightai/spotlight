package ports

import (
	"net/netip"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/protocol"
)

const header = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n"

func tcpLine(local, state, inode string) string {
	return "   0: " + local + " 00000000:0000 " + state + " 00000000:00000000 00:00000000 00000000  1000        0 " + inode + " 1 0000000000000000 100 0 0 10 0\n"
}

type proc struct {
	pid     string
	uid     string
	comm    string
	cmdline []string
	cwd     string
	inodes  []string
	editor  bool
}

func fakeRoot(t *testing.T, tcp, tcp6 []string, procs ...proc) string {
	t.Helper()
	root := t.TempDir()
	write := func(path, content string) {
		t.Helper()
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write(filepath.Join(root, "net", "tcp"), header+strings.Join(tcp, ""))
	write(filepath.Join(root, "net", "tcp6"), header+strings.Join(tcp6, ""))

	for _, each := range procs {
		dir := filepath.Join(root, each.pid)
		write(filepath.Join(dir, "status"), "Name:\t"+each.comm+"\nState:\tS (sleeping)\nUid:\t"+each.uid+"\t"+each.uid+"\t"+each.uid+"\t"+each.uid+"\n")
		write(filepath.Join(dir, "comm"), each.comm+"\n")
		write(filepath.Join(dir, "cmdline"), strings.Join(each.cmdline, "\x00")+"\x00")
		environ := "PATH=/usr/bin\x00"
		if each.editor {
			environ += protocol.EditorSessionVar + "=1\x00"
		}
		write(filepath.Join(dir, "environ"), environ)
		if err := os.Symlink(each.cwd, filepath.Join(dir, "cwd")); err != nil {
			t.Fatal(err)
		}
		if err := os.MkdirAll(filepath.Join(dir, "fd"), 0o755); err != nil {
			t.Fatal(err)
		}
		for i, inode := range each.inodes {
			if err := os.Symlink("socket:["+inode+"]", filepath.Join(dir, "fd", string(rune('3'+i)))); err != nil {
				t.Fatal(err)
			}
		}
	}
	return root
}

func TestParsesListeningSocketLines(t *testing.T) {
	cases := []struct {
		name  string
		line  string
		v4    bool
		addr  string
		port  int
		found bool
	}{
		{"loopback v4", tcpLine("0100007F:1435", "0A", "11"), true, "127.0.0.1", 5173, true},
		{"any v4", tcpLine("00000000:1F90", "0A", "12"), true, "0.0.0.0", 8080, true},
		{"established is not listening", tcpLine("0100007F:1435", "01", "13"), true, "", 0, false},
		{"no inode", tcpLine("0100007F:1435", "0A", "0"), true, "", 0, false},
		{"any v6", tcpLine("00000000000000000000000000000000:0BB8", "0A", "14"), false, "::", 3000, true},
		{"loopback v6", tcpLine("00000000000000000000000001000000:0BB8", "0A", "15"), false, "::1", 3000, true},
		{"v4-mapped v6", tcpLine("0000000000000000FFFF00000100007F:0BB8", "0A", "16"), false, "127.0.0.1", 3000, true},
		{"broken address", tcpLine("zz:0BB8", "0A", "17"), true, "", 0, false},
	}

	for _, each := range cases {
		t.Run(each.name, func(t *testing.T) {
			got, ok := parseLine(each.line, each.v4)
			if ok != each.found {
				t.Fatalf("found %v, want %v", ok, each.found)
			}
			if !ok {
				return
			}
			if got.addr.String() != each.addr || got.port != each.port {
				t.Fatalf("read %s:%d, want %s:%d", got.addr, got.port, each.addr, each.port)
			}
		})
	}
}

func TestScanKeepsTheAgentsListeningPorts(t *testing.T) {
	root := fakeRoot(t,
		[]string{
			tcpLine("0100007F:1435", "0A", "100"),
			tcpLine("0100007F:0C38", "0A", "200"),
			tcpLine("00000000:0016", "0A", "300"),
			tcpLine("0100007F:1F90", "01", "400"),
			tcpLine("00000000:1A0A", "0A", "500"),
			tcpLine("00000000:2382", "0A", "700"),
		},
		[]string{
			tcpLine("00000000000000000000000000000000:1435", "0A", "101"),
			tcpLine("00000000000000000000000001000000:17D4", "0A", "600"),
		},
		proc{pid: "10", uid: "1000", comm: "node", cmdline: []string{"node", "node_modules/.bin/vite"}, cwd: "/workspace/app", inodes: []string{"100", "101"}},
		proc{pid: "11", uid: "1000", comm: "relay", cmdline: []string{"relay"}, cwd: "/", inodes: []string{"200"}},
		proc{pid: "12", uid: "0", comm: "sshd", cmdline: []string{"sshd"}, cwd: "/", inodes: []string{"300"}},
		proc{pid: "13", uid: "1000", comm: "python3", cmdline: []string{"python3", "-m", "http.server"}, cwd: "/workspace", inodes: []string{"400", "600"}},
		proc{pid: "14", uid: "1000", comm: "node", cmdline: []string{"code-server"}, cwd: "/", inodes: []string{"500"}, editor: true},
	)

	found, err := Scanner{
		Root:     root,
		UID:      1000,
		Excluded: []netip.AddrPort{netip.MustParseAddrPort("127.0.0.1:3128")},
	}.Scan()
	if err != nil {
		t.Fatal(err)
	}

	want := []protocol.SandboxPort{
		{Port: 5173, Address: "127.0.0.1", Process: "node", Command: []string{"node", "node_modules/.bin/vite"}, Cwd: "/workspace/app"},
		{Port: 6100, Address: "::1", Process: "python3", Command: []string{"python3", "-m", "http.server"}, Cwd: "/workspace"},
	}
	if !reflect.DeepEqual(found, want) {
		t.Fatalf("found %+v\nwant  %+v", found, want)
	}
}

func TestScanPrefersTheIPv4EntryOfAPort(t *testing.T) {
	root := fakeRoot(t,
		[]string{tcpLine("0100007F:0BB8", "0A", "2")},
		[]string{tcpLine("00000000000000000000000000000000:0BB8", "0A", "1")},
		proc{pid: "10", uid: "1000", comm: "node", cmdline: []string{"node"}, cwd: "/w", inodes: []string{"1", "2"}},
	)

	found, err := Scanner{Root: root, UID: 1000}.Scan()
	if err != nil {
		t.Fatal(err)
	}
	if len(found) != 1 || found[0].Address != "127.0.0.1" {
		t.Fatalf("found %+v", found)
	}
}

func TestScanWithNothingListeningIsAnEmptyList(t *testing.T) {
	found, err := Scanner{Root: fakeRoot(t, nil, nil), UID: 1000}.Scan()
	if err != nil || found == nil || len(found) != 0 {
		t.Fatalf("found %#v, %v", found, err)
	}
}

func TestExcludingAPortOnAnyAddress(t *testing.T) {
	root := fakeRoot(t,
		[]string{tcpLine("00000000:0BB8", "0A", "1")},
		nil,
		proc{pid: "10", uid: "1000", comm: "node", cmdline: []string{"node"}, cwd: "/w", inodes: []string{"1"}},
	)

	found, err := Scanner{Root: root, UID: 1000, Excluded: []netip.AddrPort{netip.AddrPortFrom(netip.Addr{}, 3000)}}.Scan()
	if err != nil || len(found) != 0 {
		t.Fatalf("found %+v, %v", found, err)
	}
}

func TestListenersNameTheProcessThatHoldsEachPort(t *testing.T) {
	root := fakeRoot(t,
		[]string{
			tcpLine("0100007F:1435", "0A", "100"),
			tcpLine("00000000:1F40", "0A", "200"),
		},
		nil,
		proc{pid: "10", uid: "1000", comm: "node", cmdline: []string{"node", "vite"}, cwd: "/workspace", inodes: []string{"100"}},
		proc{pid: "20", uid: "1000", comm: "python3", cmdline: []string{"python3", "-m", "http.server"}, cwd: "/workspace", inodes: []string{"200"}},
	)

	found, err := Scanner{Root: root, UID: 1000}.Listeners()
	if err != nil {
		t.Fatal(err)
	}

	pids := map[int]int{}
	for _, each := range found {
		pids[each.Port.Port] = each.PID
	}
	if !reflect.DeepEqual(pids, map[int]int{5173: 10, 8000: 20}) {
		t.Errorf("found %v", pids)
	}
}
