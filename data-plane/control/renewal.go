package control

import (
	"context"
	"errors"
	"net/http"
	"sync"
	"time"
)

// renewWithin is how long one renewal of a lease may take. A run's lease lasts 60 seconds and a host renews it every 20,
// so one that hangs is given up in time for another. A renewal only moves the end of the lease, so one that got through
// and was given up is safe to send again.
var renewWithin = 15 * time.Second

func (c *Client) renew(ctx context.Context, method, path string, in, out any) error {
	within, cancel := context.WithTimeout(ctx, renewWithin)
	defer cancel()

	through := c.renewals.client(c.http.Transport)
	renewer := &Client{base: c.base, credential: c.credential, http: through}

	err := renewer.do(within, method, path, in, out)
	if err != nil && ctx.Err() == nil && errors.Is(within.Err(), context.DeadlineExceeded) {
		c.renewals.drop(through)
	}

	return err
}

// renewalConnections keeps the connections of renewals apart from those of other calls. HTTP/2 sends every call over
// one connection and goes on using it after a call timed out, so a renewal after one that hung would hang as well.
type renewalConnections struct {
	mu   sync.Mutex
	kept *http.Client
}

func (r *renewalConnections) client(transport http.RoundTripper) *http.Client {
	r.mu.Lock()
	defer r.mu.Unlock()

	if r.kept == nil {
		r.kept = &http.Client{Transport: apart(transport)}
	}

	return r.kept
}

func (r *renewalConnections) drop(used *http.Client) {
	r.mu.Lock()
	if r.kept == used {
		r.kept = nil
	}
	r.mu.Unlock()

	used.CloseIdleConnections()
}

func apart(transport http.RoundTripper) http.RoundTripper {
	if transport == nil {
		transport = http.DefaultTransport
	}
	if own, ok := transport.(*http.Transport); ok {
		return own.Clone()
	}

	return transport
}
