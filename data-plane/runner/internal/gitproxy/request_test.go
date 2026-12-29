package gitproxy_test

import (
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"testing"

	"usespotlight.ai/data-plane/runner/internal/account"
	"usespotlight.ai/data-plane/runner/internal/gitproxy"
)

// reaching is a proxy for two repositories, and what of its requests reaches the control plane.
func reaching(t *testing.T, answer http.HandlerFunc) (*gitproxy.Serving, *[]string) {
	t.Helper()
	reached := &[]string{}
	control := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		*reached = append(*reached, r.Method+" "+r.RequestURI)
		answer(w, r)
	}))
	t.Cleanup(control.Close)

	served, err := gitproxy.Serve(control.URL, "runner-token", "run_1", "", []string{"api", "Web.App"}, account.OwnerOf(nil), false, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = served.Close() })
	return served, reached
}

func ask(t *testing.T, method, address string) int {
	t.Helper()
	request, err := http.NewRequest(method, address, nil)
	if err != nil {
		t.Fatal(err)
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	_ = response.Body.Close()
	return response.StatusCode
}

func TestForwardsWhatGitAsksOfTheRepositoriesOfTheRun(t *testing.T) {
	served, reached := reaching(t, func(http.ResponseWriter, *http.Request) {})

	var want []string
	for _, each := range [][3]string{
		{"GET", "/api/info/refs?service=git-upload-pack", "/api/info/refs?service=git-upload-pack"},
		{"GET", "/api/info/refs?service=git-receive-pack", "/api/info/refs?service=git-receive-pack"},
		{"POST", "/api/git-upload-pack", "/api/git-upload-pack"},
		{"POST", "/api/git-receive-pack", "/api/git-receive-pack"},
		// Git and people write a repository in several ways, and a relative submodule names one beside its own.
		{"GET", "/api.git/info/refs?service=git-upload-pack", "/api/info/refs?service=git-upload-pack"},
		{"POST", "/web.app/git-upload-pack", "/Web.App/git-upload-pack"},
		// Nothing else of a query goes on.
		{"GET", "/api/info/refs?service=git-upload-pack&more=1", "/api/info/refs?service=git-upload-pack"},
		{"POST", "/api/git-upload-pack?more=1", "/api/git-upload-pack"},
	} {
		if status := ask(t, each[0], served.Remote+each[1]); status != http.StatusOK {
			t.Errorf("%s %s answered %d", each[0], each[1], status)
		}
		want = append(want, each[0]+" /api/git/run_1"+each[2])
	}
	if !slices.Equal(*reached, want) {
		t.Errorf("reached\n%s\nwant\n%s", strings.Join(*reached, "\n"), strings.Join(want, "\n"))
	}
}

func TestForwardsNothingButGit(t *testing.T) {
	served, reached := reaching(t, func(http.ResponseWriter, *http.Request) {})

	paths := []string{
		"", "/", "/api", "/api/", "/info/refs", "/git-upload-pack", "/api/info/refs/", "/api/git-upload-pack/",
		"/api/git-upload-archive", "/api/objects/info/packs", "/api.git/info/lfs/objects/batch", "/api/x/git-upload-pack",
		"/other/git-upload-pack", "/api.git.git/git-upload-pack", "//api/git-upload-pack", "/api//git-upload-pack",
		"/../run_1/api/git-upload-pack", "/api/../api/git-upload-pack", "/api/./git-upload-pack", "/api/x/../git-upload-pack",
		"/%2e%2e/run_1/api/git-upload-pack", "/api%2F..%2Fapi/git-upload-pack", "/api%5Cx/git-upload-pack",
		"/api%3Fx/git-upload-pack", "/api%00/git-upload-pack", "/api;x/git-upload-pack",
	}
	for _, path := range paths {
		for _, method := range []string{http.MethodGet, http.MethodPost} {
			if status := ask(t, method, served.Remote+path+"?service=git-upload-pack"); status != http.StatusNotFound {
				t.Errorf("%s %s answered %d", method, path, status)
			}
		}
	}

	for _, method := range []string{"HEAD", "PUT", "PATCH", "DELETE", "OPTIONS", "get", "MADE-UP"} {
		for _, path := range []string{"/api/info/refs?service=git-upload-pack", "/api/git-upload-pack", "/api/git-receive-pack"} {
			if status := ask(t, method, served.Remote+path); status != http.StatusNotFound {
				t.Errorf("%s %s answered %d", method, path, status)
			}
		}
	}
	for _, each := range [][2]string{
		{"POST", "/api/info/refs?service=git-upload-pack"}, {"GET", "/api/git-upload-pack"}, {"GET", "/api/info/refs"},
		{"GET", "/api/info/refs?service=git-upload-archive"}, {"GET", "/api/info/refs?Service=git-upload-pack"},
	} {
		if status := ask(t, each[0], served.Remote+each[1]); status != http.StatusNotFound {
			t.Errorf("%s %s answered %d", each[0], each[1], status)
		}
	}
	if len(*reached) != 0 {
		t.Errorf("reached the control plane: %q", *reached)
	}
}

func TestFollowsNoRedirect(t *testing.T) {
	served, reached := reaching(t, func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/elsewhere", http.StatusFound)
	})

	address, err := url.Parse(served.Remote + "/api/info/refs?service=git-upload-pack")
	if err != nil {
		t.Fatal(err)
	}
	response, err := http.DefaultTransport.RoundTrip(&http.Request{Method: http.MethodGet, URL: address, Header: http.Header{}})
	if err != nil {
		t.Fatal(err)
	}
	_ = response.Body.Close()
	if response.StatusCode != http.StatusFound || response.Header.Get("Location") != "" {
		t.Errorf("answered %d to %q", response.StatusCode, response.Header.Get("Location"))
	}
	if len(*reached) != 1 {
		t.Errorf("reached %q, want the one request", *reached)
	}
}

func TestServesNoNameThatLeadsElsewhere(t *testing.T) {
	for _, name := range []string{"", ".", "..", "a/../b", "../a", "a//b", "/a", "a/", `a\..\b`} {
		for _, each := range []struct {
			subject    string
			repository string
		}{{"run_1", name}, {name, "api"}} {
			served, err := gitproxy.Serve("http://control.test", "t", each.subject, "", []string{each.repository}, account.OwnerOf(nil), false, nil)
			if err == nil {
				_ = served.Close()
				t.Errorf("served %q of %q", each.repository, each.subject)
			}
		}
	}
}

func TestReachesAControlPlaneWhoseAddressEndsInSlashes(t *testing.T) {
	reached := ""
	control := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) { reached = r.RequestURI }))
	t.Cleanup(control.Close)
	served, err := gitproxy.Serve(control.URL+"/spotlight//", "t", "run_1", "", []string{"acme/api..v2"}, account.OwnerOf(nil), false, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = served.Close() })

	ask(t, http.MethodPost, served.Remote+"/acme/api..v2/git-upload-pack")

	if want := "/spotlight/api/git/run_1/acme/api..v2/git-upload-pack"; reached != want {
		t.Errorf("reached %q, want %q", reached, want)
	}
}
