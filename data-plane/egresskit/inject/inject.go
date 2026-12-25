package inject

import (
	"encoding/base64"
	"fmt"
	"log/slog"
	"maps"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"sync"

	"usespotlight.ai/data-plane/allowlist"
	"usespotlight.ai/data-plane/protocol"
)

type Opener interface {
	Open(sealed, runID, secret string) (string, error)
}

type Hosts interface {
	Allows(host string) bool
}

type injected struct {
	secret   string
	location string
	name     string
	value    []byte
	bare     []byte
	prefix   string
	standIns []string
	fromHost bool
}

func (w *injected) matchesPlaceholder(header http.Header) bool {
	if w.location != protocol.LocationHeader {
		return false
	}

	return slices.Contains(w.standIns, header.Get(w.name))
}

func basicCredentials(sent string) string {
	scheme, encoded, ok := strings.Cut(strings.TrimSpace(sent), " ")
	if !ok || !strings.EqualFold(scheme, "Basic") {
		return ""
	}

	decoded, err := base64.StdEncoding.DecodeString(strings.TrimSpace(encoded))
	if err != nil {
		return ""
	}

	return string(decoded)
}

func carriesStandIn(value string) bool {
	return containsStandIn(value) || containsStandIn(basicCredentials(value))
}

func (w *injected) hasPlaceholder(name, value string) bool {
	return w.location == protocol.LocationQuery && w.name == name && slices.Contains(w.standIns, value)
}

func (w *injected) target() string {
	if w.location == protocol.LocationQuery {
		return "?" + w.name
	}
	return w.name
}

func located(location, name string) (string, string) {
	if location == protocol.LocationHeader {
		return location, http.CanonicalHeaderKey(name)
	}
	return location, name
}

type Injector struct {
	mu     sync.RWMutex
	byHost map[string][]*injected
	denied []protocol.DeniedSecret
	log    *slog.Logger
}

func From(
	fetched protocol.EgressSecrets, harnessKeys []protocol.HarnessKey, hosts Hosts, opener Opener, log *slog.Logger,
) *Injector {
	injector := &Injector{byHost: map[string][]*injected{}, denied: fetched.Denied, log: log}

	for _, key := range harnessKeys {
		host, header := allowlist.Normal(key.Host), http.CanonicalHeaderKey(key.Header)
		if problem := harnessKeyProblem(host, header, key, hosts); problem != "" {
			log.Warn("egress will not inject a key the host has", "key", key.Name, "host", host, "reason", problem)
			continue
		}
		injector.byHost[host] = append(injector.byHost[host], &injected{
			secret:   key.Name,
			location: protocol.LocationHeader,
			name:     header,
			value:    []byte(key.Prefix + key.Value),
			bare:     []byte(key.Value),
			prefix:   key.Prefix,
			standIns: []string{key.Prefix + protocol.StandInPrefix + key.Name},
			fromHost: true,
		})
		log.Info("stores a host key for the run", "key", key.Name, "host", host, "header", key.Header)
	}

	for _, denied := range fetched.Denied {
		log.Warn("the control plane denied egress a secret of the run", "secret", denied.Secret, "reason", denied.Reason)
	}

	for _, secret := range fetched.Secrets {
		host := allowlist.Normal(secret.Host)
		location, name := located(secret.Location, secret.Name)

		if problem := injector.problem(host, location, name, hosts); problem != "" {
			log.Warn("egress will not inject a secret of the run", "secret", secret.Secret, "host", host, "reason", problem)
			continue
		}

		value, err := opener.Open(secret.Sealed, fetched.RunID, secret.Secret)
		if err == nil && strings.ContainsAny(value, "\r\n\x00") {
			err = fmt.Errorf("it has more than one line, so egress cannot inject it into a request")
		}
		if err != nil {
			log.Warn("could not store a secret of the run", "secret", secret.Secret, "host", secret.Host, "error", err)
			continue
		}

		standIn := protocol.StandInPrefix + secret.Secret
		injector.byHost[host] = append(injector.byHost[host], &injected{
			secret:   secret.Secret,
			location: location,
			name:     name,
			value:    []byte(secret.Prefix + value),
			bare:     []byte(value),
			prefix:   secret.Prefix,
			standIns: slices.Compact([]string{standIn, secret.Prefix + standIn}),
		})
		log.Info("stores a secret for the run", "secret", secret.Secret, "host", host, "location", location, "name", name)
	}

	return injector
}

func harnessKeyProblem(host, header string, key protocol.HarnessKey, hosts Hosts) string {
	switch {
	case !hosts.Allows(host):
		return "the host's allow-list does not allow " + host
	case header == "" || key.Value == "" || strings.ContainsAny(key.Value+key.Prefix, "\r\n\x00"):
		return "it is empty or more than one line"
	default:
		return ""
	}
}

func (w *Injector) problem(host, location, name string, hosts Hosts) string {
	target := (&injected{location: location, name: name}).target()

	switch {
	case slices.ContainsFunc(w.byHost[host], func(each *injected) bool { return each.fromHost }):
		return "the host has a key of its own for " + host
	case !hosts.Allows(host):
		return "the host's allow-list does not allow " + host
	case location != protocol.LocationHeader && location != protocol.LocationQuery:
		return "its location is neither a header nor a query parameter"
	case name == "":
		return "it names no " + location + " to inject it in"
	case slices.ContainsFunc(w.byHost[host], func(each *injected) bool { return each.target() == target }):
		return "another secret is already injected in " + target + " for " + host
	default:
		return ""
	}
}

func (w *Injector) Hosts() []string {
	w.mu.RLock()
	defer w.mu.RUnlock()

	hosts := make([]string, 0, len(w.byHost))
	for host := range w.byHost {
		hosts = append(hosts, host)
	}
	slices.Sort(hosts)

	return hosts
}

func (w *Injector) InjectsFor(host string) bool {
	w.mu.RLock()
	defer w.mu.RUnlock()

	return len(w.byHost[allowlist.Normal(host)]) > 0
}

func (w *Injector) Holds(host, secret string) bool {
	w.mu.RLock()
	defer w.mu.RUnlock()

	return slices.ContainsFunc(w.byHost[allowlist.Normal(host)], func(each *injected) bool { return each.secret == secret })
}

// Denied is the secret that the control plane denied the run and that the request names with its stand-in.
func (w *Injector) Denied(r *http.Request) (protocol.DeniedSecret, bool) {
	sent := slices.Concat(slices.Collect(maps.Values(r.Header))...)
	sent = append(sent, slices.Concat(slices.Collect(maps.Values(r.URL.Query()))...)...)

	for _, denied := range w.denied {
		if slices.ContainsFunc(sent, func(value string) bool {
			return namesSecret(value, denied.Secret) || namesSecret(basicCredentials(value), denied.Secret)
		}) {
			return denied, true
		}
	}

	return protocol.DeniedSecret{}, false
}

func namesSecret(text, secret string) bool {
	for _, after := range strings.Split(text, protocol.StandInPrefix)[1:] {
		if rest, ok := strings.CutPrefix(after, secret); ok && !continuesName.MatchString(rest) {
			return true
		}
	}
	return false
}

func (w *Injector) Inject(host string, r *http.Request) {
	w.mu.RLock()
	defer w.mu.RUnlock()

	secrets := w.byHost[allowlist.Normal(host)]
	w.injectHeader(host, secrets, r.Header)
	w.injectQuery(host, secrets, r.URL)
}

func (w *Injector) Strip(host string, r *http.Request) {
	w.injectHeader(host, nil, r.Header)
	w.injectQuery(host, nil, r.URL)
}

func (w *Injector) injectHeader(host string, secrets []*injected, header http.Header) {
	var matched []*injected
	for _, each := range secrets {
		if each.matchesPlaceholder(header) {
			matched = append(matched, each)
		}
	}

	for _, each := range matched {
		header.Del(each.name)
	}
	for name, values := range header {
		if slices.ContainsFunc(values, carriesStandIn) {
			delete(header, name)
			w.log.Warn("removed from a request a stand-in that egress has no value for", "host", host, "header", name)
		}
	}
	for _, each := range matched {
		header.Add(each.name, string(each.value))
	}
}

func (w *Injector) injectQuery(host string, secrets []*injected, target *url.URL) {
	if target.RawQuery == "" {
		return
	}

	segments := strings.Split(target.RawQuery, "&")
	remaining := segments[:0]
	for _, segment := range segments {
		rawName, rawValue, _ := strings.Cut(segment, "=")
		name, value := unescaped(rawName), unescaped(rawValue)
		if !containsStandIn(segment) && !containsStandIn(name+"="+value) {
			remaining = append(remaining, segment)
			continue
		}

		index := slices.IndexFunc(secrets, func(each *injected) bool { return each.hasPlaceholder(name, value) })
		if index < 0 {
			w.log.Warn("removed from a request a stand-in that egress has no value for", "host", host, "parameter", name)
			continue
		}

		remaining = append(remaining, rawName+"="+url.QueryEscape(string(secrets[index].value)))
	}

	target.RawQuery = strings.Join(remaining, "&")
}

func unescaped(raw string) string {
	if read, err := url.QueryUnescape(raw); err == nil {
		return read
	}
	return raw
}

var continuesName = regexp.MustCompile(`^\w`)

var standInMark = strings.TrimSuffix(protocol.StandInPrefix, ":")

func containsStandIn(text string) bool {
	return strings.Contains(strings.ToLower(text), standInMark)
}

func (w *Injector) Wipe() {
	w.mu.Lock()
	defer w.mu.Unlock()

	for host, secrets := range w.byHost {
		for _, each := range secrets {
			clear(each.value)
			clear(each.bare)
		}
		delete(w.byHost, host)
	}
}
