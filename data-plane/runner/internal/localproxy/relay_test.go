package localproxy_test

import (
	"crypto/tls"
	"encoding/base64"
	"fmt"
	"io"
	"maps"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"usespotlight.ai/data-plane/egresskit/tunnel"
	"usespotlight.ai/data-plane/runner/internal/localproxy"
)

type passwordEgress struct {
	mu        sync.Mutex
	connects  []string
	forwarded []string
}

func (p *passwordEgress) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Header.Get("Proxy-Authorization") != "Basic "+base64.StdEncoding.EncodeToString([]byte("sandbox:s3cret")) {
		http.Error(w, "Egress answers only the sandbox it was started for.", http.StatusProxyAuthRequired)
		return
	}

	switch {
	case r.Method == http.MethodConnect:
		p.mu.Lock()
		p.connects = append(p.connects, r.Host)
		p.mu.Unlock()
		if strings.HasPrefix(r.Host, "blocked.example.com") {
			http.Error(w, "Egress does not allow this sandbox to connect to blocked.example.com.", http.StatusForbidden)
			return
		}
		upstream, err := net.Dial("tcp", r.Host)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadGateway)
			return
		}
		client, buffered, err := tunnel.Hijack(w)
		if err != nil {
			upstream.Close()
			return
		}
		_, _ = client.Write([]byte(tunnel.Established))
		go func() {
			defer upstream.Close()
			defer client.Close()
			tunnel.Relay(client, buffered, upstream)
		}()
	case r.URL.IsAbs():
		p.mu.Lock()
		p.forwarded = append(p.forwarded, r.URL.String())
		p.mu.Unlock()
		_, _ = fmt.Fprintf(w, "egress forwarded %s for %s", r.URL, r.Host)
	default:
		http.NotFound(w, r)
	}
}

func (p *passwordEgress) tunnelled() []string {
	p.mu.Lock()
	defer p.mu.Unlock()
	return append([]string(nil), p.connects...)
}

func relayed(t *testing.T, trusts ...*tls.Config) (*passwordEgress, *localproxy.Relay, *http.Client) {
	t.Helper()

	egress := &passwordEgress{}
	served := httptest.NewServer(egress)
	t.Cleanup(served.Close)

	upstream, found := localproxy.PasswordProxy(func(name string) string {
		if name == "HTTPS_PROXY" {
			return "http://sandbox:s3cret@" + served.Listener.Addr().String()
		}
		return ""
	})
	if !found {
		t.Fatal("found no proxy with a password")
	}

	relay, err := localproxy.OpenRelay(upstream, localproxy.Options{Listen: "127.0.0.1:0", Log: quiet})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = relay.Close() })

	proxy, _ := url.Parse("http://" + localproxy.RelayAddress())
	transport := &http.Transport{Proxy: http.ProxyURL(proxy)}
	if len(trusts) > 0 {
		transport.TLSClientConfig = trusts[0]
	}
	client := &http.Client{Transport: transport}
	t.Cleanup(client.CloseIdleConnections)

	return egress, relay, client
}

func read(t *testing.T, client *http.Client, address string) (int, string) {
	t.Helper()

	response, err := client.Get(address)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	body, _ := io.ReadAll(response.Body)
	return response.StatusCode, string(body)
}

func TestTheRelayTunnelsThroughEgressWithItsPassword(t *testing.T) {
	target := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = fmt.Fprint(w, "answered over TLS")
	}))
	defer target.Close()

	egress, _, client := relayed(t, &tls.Config{RootCAs: certificates(target.Certificate())})

	status, body := read(t, client, target.URL)

	if status != http.StatusOK || body != "answered over TLS" {
		t.Errorf("answered %d: %s", status, body)
	}
	if tunnelled := egress.tunnelled(); len(tunnelled) != 1 || tunnelled[0] != target.Listener.Addr().String() {
		t.Errorf("tunnelled %v", tunnelled)
	}
}

// Some proxies take a token as the user, and no password.
func TestTheRelayStandsInForATokenWithoutAPassword(t *testing.T) {
	var given atomic.Value
	egress := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		given.Store(r.Header.Get("Proxy-Authorization"))
		w.WriteHeader(http.StatusBadGateway)
	}))
	t.Cleanup(egress.Close)
	relay, err := localproxy.OpenRelay(
		&url.URL{Scheme: "http", Host: egress.Listener.Addr().String(), User: url.User("t0ken")},
		localproxy.Options{Listen: "127.0.0.1:0", Log: quiet})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = relay.Close() })
	through, _ := url.Parse("http://" + localproxy.RelayAddress())
	client := &http.Client{Transport: &http.Transport{Proxy: http.ProxyURL(through)}}
	t.Cleanup(client.CloseIdleConnections)

	want := "Basic " + base64.StdEncoding.EncodeToString([]byte("t0ken:"))
	for _, address := range []string{"http://plain.example.com/", "https://secure.example.com/"} {
		given.Store("")
		if response, err := client.Get(address); err == nil {
			_ = response.Body.Close()
		}
		if got := given.Load(); got != want {
			t.Errorf("%s reached egress with %q", address, got)
		}
	}
}

func TestTheRelayForwardsAPlainRequestToEgressWithItsPassword(t *testing.T) {
	egress, _, client := relayed(t)

	status, body := read(t, client, "http://plain.example.com/path?q=1")

	if status != http.StatusOK || body != "egress forwarded http://plain.example.com/path?q=1 for plain.example.com" {
		t.Errorf("answered %d: %s", status, body)
	}
	if tunnelled := egress.tunnelled(); len(tunnelled) != 0 {
		t.Errorf("tunnelled %v", tunnelled)
	}
}

func TestTheRelayPassesOnWhatEgressRefused(t *testing.T) {
	_, _, client := relayed(t, &tls.Config{})

	_, err := client.Get("https://blocked.example.com/")

	if err == nil || !strings.Contains(err.Error(), "Forbidden") {
		t.Errorf("got %v", err)
	}
}

func TestTheAgentGetsTheRelayInPlaceOfEachPassword(t *testing.T) {
	relayed(t)
	relay := "http://" + localproxy.RelayAddress()
	if !strings.HasPrefix(relay, "http://127.0.0.1:") || relay == "http://"+localproxy.Listen {
		t.Fatalf("the relay is at %s", relay)
	}
	secret := "http://sandbox:s3cret@egress:3128"
	const here = "localhost,127.0.0.1,::1"
	in := func(names ...string) map[string]string {
		env := map[string]string{"NO_PROXY": here, "no_proxy": here}
		for _, name := range names {
			env[name] = relay
		}
		return env
	}
	hosts := func(env map[string]string, upper, lower string) map[string]string {
		env["NO_PROXY"], env["no_proxy"] = upper, lower
		return env
	}
	for name, each := range map[string]struct{ env, want map[string]string }{
		"one":                    {map[string]string{"HTTPS_PROXY": secret}, in("HTTPS_PROXY")},
		"both in upper case":     {map[string]string{"HTTPS_PROXY": secret, "HTTP_PROXY": secret}, in("HTTPS_PROXY", "HTTP_PROXY")},
		"for every protocol":     {map[string]string{"ALL_PROXY": secret}, in("ALL_PROXY")},
		"in lower case":          {map[string]string{"all_proxy": secret}, in("all_proxy")},
		"no scheme":              {map[string]string{"https_proxy": "sandbox:s3cret@egress:3128"}, in("https_proxy")},
		"a token as the user":    {map[string]string{"https_proxy": "http://t0ken@egress:3128"}, in("https_proxy")},
		"SOCKS beside another":   {map[string]string{"HTTPS_PROXY": secret, "ALL_PROXY": "socks5://sandbox:s3cret@egress:1080"}, in("HTTPS_PROXY", "ALL_PROXY")},
		"SOCKS alone":            {map[string]string{"ALL_PROXY": "socks5://sandbox:s3cret@egress:1080"}, nil},
		"no password at all":     {map[string]string{"HTTPS_PROXY": "http://egress:3128"}, nil},
		"beside one without":     {map[string]string{"HTTPS_PROXY": "http://open:3128", "HTTP_PROXY": secret}, in("HTTP_PROXY")},
		"hosts without a proxy":  {map[string]string{"HTTPS_PROXY": secret, "NO_PROXY": "db.internal, 127.0.0.1"}, hosts(in("HTTPS_PROXY"), "db.internal,127.0.0.1,localhost,::1", "db.internal,127.0.0.1,localhost,::1")},
		"other hosts in each":    {map[string]string{"HTTPS_PROXY": secret, "NO_PROXY": "a", "no_proxy": "b"}, hosts(in("HTTPS_PROXY"), "a,"+here, "b,"+here)},
		"every host without one": {map[string]string{"HTTPS_PROXY": secret, "no_proxy": "*"}, hosts(in("HTTPS_PROXY"), "*", "*")},
	} {
		got := localproxy.WithoutPassword(func(key string) string { return each.env[key] })
		if !maps.Equal(got, each.want) {
			t.Errorf("%s: %v, want %v", name, got, each.want)
		}
	}
}

func TestTheRelayTakesAnotherPortWhenItsOwnIsTaken(t *testing.T) {
	writtenDownIn(t, t.TempDir())
	if taken, err := net.Listen("tcp", localproxy.Listen); err == nil {
		defer taken.Close()
	}
	relay, err := localproxy.OpenRelay(&url.URL{Scheme: "http", Host: "egress:3128", User: url.UserPassword("a", "b")}, localproxy.Options{Log: quiet})
	if err != nil {
		t.Fatal(err)
	}
	if at := localproxy.RelayAddress(); at == localproxy.Listen {
		t.Errorf("the relay says it is at %s, which another program has", at)
	}
	_ = relay.Close()
	if at := localproxy.RelayAddress(); at != localproxy.Listen {
		t.Errorf("a closed relay is still at %s", at)
	}
}

func TestFindsAProxyOnlyWhenItsAddressHasAPassword(t *testing.T) {
	cases := map[string]struct {
		env  map[string]string
		want string
	}{
		"password":             {map[string]string{"HTTPS_PROXY": "http://sandbox:s3cret@egress:3128"}, "http://sandbox:s3cret@egress:3128"},
		"lower case":           {map[string]string{"https_proxy": "http://sandbox:s3cret@egress:3128"}, "http://sandbox:s3cret@egress:3128"},
		"plain HTTP only":      {map[string]string{"HTTP_PROXY": "http://sandbox:s3cret@egress:3128"}, "http://sandbox:s3cret@egress:3128"},
		"user only":            {map[string]string{"HTTPS_PROXY": "http://t0ken@egress:3128"}, "http://t0ken@egress:3128"},
		"no credentials":       {map[string]string{"HTTPS_PROXY": "http://127.0.0.1:3128"}, ""},
		"TLS proxy":            {map[string]string{"HTTPS_PROXY": "https://sandbox:s3cret@egress:3128"}, "https://sandbox:s3cret@egress:3128"},
		"SOCKS proxy":          {map[string]string{"ALL_PROXY": "socks5://sandbox:s3cret@egress:1080"}, ""},
		"beside an open one":   {map[string]string{"HTTPS_PROXY": "http://127.0.0.1:3128", "HTTP_PROXY": "http://sandbox:s3cret@egress:3128"}, "http://sandbox:s3cret@egress:3128"},
		"no proxy":             {map[string]string{}, ""},
		"not an address":       {map[string]string{"HTTPS_PROXY": "://"}, ""},
		"path dropped":         {map[string]string{"HTTPS_PROXY": "http://sandbox:s3cret@egress:3128/"}, "http://sandbox:s3cret@egress:3128"},
		"escaped password":     {map[string]string{"HTTPS_PROXY": "http://sandbox:a%40b@egress:3128"}, "http://sandbox:a%40b@egress:3128"},
		"empty password":       {map[string]string{"HTTPS_PROXY": "http://sandbox:@egress:3128"}, "http://sandbox:@egress:3128"},
		"no user, no password": {map[string]string{"HTTPS_PROXY": "http://:@egress:3128"}, ""},
		"hostless with user":   {map[string]string{"HTTPS_PROXY": "http://sandbox:s3cret@:3128"}, ""},
	}

	for name, each := range cases {
		t.Run(name, func(t *testing.T) {
			found, ok := localproxy.PasswordProxy(func(key string) string { return each.env[key] })

			got := ""
			if ok {
				got = found.String()
			}
			if got != each.want {
				t.Errorf("found %q, want %q", got, each.want)
			}
		})
	}
}
