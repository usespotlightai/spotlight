package localproxy

import (
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"slices"
	"strings"
	"sync/atomic"
	"time"

	"usespotlight.ai/data-plane/egresskit/tunnel"
)

// proxyVars are the variables that name a proxy, the most used first.
var proxyVars = []string{"HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy"}

// IsProxyVariable says whether a variable names a proxy, however it is spelled.
func IsProxyVariable(name string) bool {
	return slices.ContainsFunc(proxyVars, func(each string) bool { return strings.EqualFold(each, name) })
}

type Relay struct {
	egress   *Egress
	listener net.Listener
	server   *http.Server
	plain    *http.Transport
	forward  *httputil.ReverseProxy
	log      *slog.Logger
}

// HasPassword says whether the address of a proxy holds a password. It reads what no relay can stand in for too, such
// as an address without a scheme.
func HasPassword(address string) bool {
	if _, after, found := strings.Cut(address, "://"); found {
		address = after
	}
	address, _, _ = strings.Cut(address, "/")
	at := strings.LastIndex(address, "@")
	if at < 0 {
		return false
	}
	_, password, _ := strings.Cut(address[:at], ":")
	return password != ""
}

// PasswordProxy is the first proxy with a password that a relay can stand in for.
func PasswordProxy(getenv func(string) string) (*url.URL, bool) {
	for _, name := range proxyVars {
		value := getenv(name)
		if !HasPassword(value) {
			continue
		}
		if !strings.Contains(value, "://") {
			value = "http://" + value
		}
		at, err := url.Parse(value)
		if err != nil || (at.Scheme != "http" && at.Scheme != "https") || at.Hostname() == "" {
			continue
		}
		return &url.URL{Scheme: at.Scheme, User: at.User, Host: at.Host}, true
	}

	return nil, false
}

// HasPasswordProxy says whether a variable names a proxy with a password, of any kind.
func HasPasswordProxy(getenv func(string) string) bool {
	return slices.ContainsFunc(proxyVars, func(name string) bool { return HasPassword(getenv(name)) })
}

// relayAddress is where this process has its relay open. Other processes of the runner find it at Listen.
var relayAddress atomic.Pointer[string]

// RelayAddress is where the relay of the runner is.
func RelayAddress() string {
	if at := relayAddress.Load(); at != nil {
		return *at
	}
	return Listen
}

// WithoutPassword is what a process of the agent gets in place of the addresses of proxies that hold a password: the
// address of the runner's relay. A proxy without a password stays. It is nil when there is no password to hide.
func WithoutPassword(getenv func(string) string) map[string]string {
	if !HasPasswordProxy(getenv) {
		return nil
	}
	env := map[string]string{}
	for _, name := range proxyVars {
		value := getenv(name)
		if HasPassword(value) || value == "" && !strings.EqualFold(name, "ALL_PROXY") {
			env[name] = "http://" + RelayAddress()
		}
	}
	return env
}

func OpenRelay(upstream *url.URL, opts Options) (*Relay, error) {
	password, _ := upstream.User.Password()
	egress, err := toAs((&url.URL{Scheme: upstream.Scheme, Host: upstream.Host}).String(), upstream.User.Username(), password, nil)
	if err != nil {
		return nil, err
	}

	listener, err := net.Listen("tcp", or(opts.Listen, Listen))
	if err != nil && opts.Listen == "" {
		// Another program has the usual port, such as a second runner on this machine.
		listener, err = net.Listen("tcp", "127.0.0.1:0")
	}
	if err != nil {
		return nil, fmt.Errorf("listen for the proxy relay: %w", err)
	}

	relay := &Relay{
		egress:   egress,
		listener: listener,
		plain: &http.Transport{
			Proxy:           http.ProxyURL(upstream),
			DialContext:     egress.dialer.DialContext,
			IdleConnTimeout: 90 * time.Second,
		},
		log: opts.Log,
	}
	relay.forward = &httputil.ReverseProxy{
		Rewrite: func(out *httputil.ProxyRequest) {
			out.Out.URL = out.In.URL
			out.Out.Host = out.In.Host
			out.Out.Header.Del("Proxy-Authorization")
			out.Out.Header.Del("Proxy-Connection")
		},
		Transport:     relay.plain,
		FlushInterval: -1,
		ErrorHandler:  relay.failed,
	}
	relay.server = &http.Server{
		Handler:           relay,
		ReadHeaderTimeout: time.Minute,
		ErrorLog:          slog.NewLogLogger(opts.Log.Handler(), slog.LevelDebug),
	}

	go func() { _ = relay.server.Serve(listener) }()
	opts.Log.Info("opened the proxy relay to egress", "listen", listener.Addr().String(), "egress", egress.address)

	address := listener.Addr().String()
	relayAddress.Store(&address)

	return relay, nil
}

func (r *Relay) Close() error {
	relayAddress.Store(nil)
	err := r.server.Close()
	r.plain.CloseIdleConnections()
	return err
}

func (r *Relay) ServeHTTP(rw http.ResponseWriter, req *http.Request) {
	switch {
	case req.Method == http.MethodConnect:
		r.connect(rw, req)
	case req.URL.IsAbs():
		r.forward.ServeHTTP(rw, req)
	default:
		http.Error(rw, "The proxy relay accepts only an absolute URL or CONNECT. Send an absolute URL, or CONNECT to a host.", http.StatusBadRequest)
	}
}

func (r *Relay) connect(rw http.ResponseWriter, req *http.Request) {
	upstream, err := r.egress.Dial(req.Context(), "tcp", req.Host)
	if err != nil {
		if httpError := (*HTTPError)(nil); errors.As(err, &httpError) {
			http.Error(rw, httpError.Text, httpError.Status)
			return
		}
		http.Error(rw, fmt.Sprintf("The proxy relay could not reach egress for %s. Error: %v", req.Host, err), http.StatusBadGateway)
		return
	}
	defer upstream.Close()

	client, buffered, err := tunnel.Hijack(rw)
	if err != nil {
		r.log.Warn("could not take over a connection to relay it", "error", err)
		return
	}
	defer client.Close()

	if _, err := client.Write([]byte(tunnel.Established)); err != nil {
		return
	}
	tunnel.Relay(client, buffered, upstream)
}

func (r *Relay) failed(rw http.ResponseWriter, req *http.Request, err error) {
	r.log.Warn("could not relay a request to egress", "host", req.URL.Host, "error", err)
	http.Error(rw, fmt.Sprintf("The proxy relay could not reach egress for %s.", req.URL.Host), http.StatusBadGateway)
}
