package serve_test

import (
	"context"
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"usespotlight.ai/data-plane/host/internal/sandbox"
	"usespotlight.ai/data-plane/host/internal/serve"
	"usespotlight.ai/data-plane/protocol"
)

func live(t *testing.T, opts serve.Options, engine *fakeEngine, pool *pool) (*serve.Host, func() error) {
	t.Helper()

	ctx, cancel := context.WithCancel(context.Background())
	host := serve.New(opts, pool, engine, nil, quiet)
	done := make(chan error, 1)
	go func() { done <- host.Serve(ctx) }()

	var served error
	finished := false
	stopped := func() error {
		if finished {
			return served
		}
		select {
		case served = <-done:
			finished = true
		case <-time.After(5 * time.Second):
			t.Error("the host did not stop")
		}
		return served
	}
	t.Cleanup(func() {
		cancel()
		stopped()
	})

	return host, stopped
}

func settingsOf(opts serve.Options) serve.Settings {
	return serve.Settings{
		Name: opts.Name, Images: opts.Images, Capacity: opts.Capacity, SandboxMemory: opts.SandboxMemory,
		RunTimeout: opts.RunTimeout, SandboxURL: opts.SandboxURL, SandboxEnv: opts.SandboxEnv, Egress: opts.Egress,
		Network: opts.Network, ExtraHosts: opts.ExtraHosts, AutoUpdate: opts.AutoUpdate,
	}
}

func TestAReloadedCapacityTakesMoreWorkWithoutARestart(t *testing.T) {
	engine, pool := harnessed(), newPool()
	opts := options(t)
	host, _ := live(t, opts, engine, pool)

	pool.work <- assignment("runner_1")
	pool.work <- assignment("runner_2")
	eventually(t, "one sandbox", func() bool { return len(engine.workSandboxes()) == 1 })

	reloaded := settingsOf(opts)
	reloaded.Capacity = 2
	host.Reload(reloaded)

	eventually(t, "the second sandbox", func() bool { return len(engine.workSandboxes()) == 2 })
	if engine.wasDestroyed(engine.workSandboxes()[0]) {
		t.Error("the reload stopped a running sandbox")
	}
}

func TestAReloadedMemoryLimitAppliesToTheNextSandboxAndNeverToEgress(t *testing.T) {
	engine, pool := harnessed(), newPool()
	opts := options(t)
	opts.SandboxMemory = 6 << 30
	host, _ := live(t, opts, engine, pool)

	pool.work <- assignment("runner_1")
	eventually(t, "one sandbox", func() bool { return len(engine.workSandboxes()) == 1 })

	reloaded := settingsOf(opts)
	reloaded.Capacity, reloaded.SandboxMemory = 2, 8<<30
	host.Reload(reloaded)
	pool.work <- assignment("runner_2")
	eventually(t, "the second sandbox", func() bool { return len(engine.workSandboxes()) == 2 })

	first, second := engine.sandbox(engine.workSandboxes()[0]), engine.sandbox(engine.workSandboxes()[1])
	if want := (sandbox.Limits{Memory: 6 << 30, OOMScoreAdj: 500}); first.Limits != want {
		t.Errorf("the first sandbox has %+v, want %+v", first.Limits, want)
	}
	if want := (sandbox.Limits{Memory: 8 << 30, OOMScoreAdj: 500}); second.Limits != want {
		t.Errorf("the sandbox after the reload has %+v, want %+v", second.Limits, want)
	}
	if _, egress, ok := engine.egressOf("runner_1"); !ok || egress.Limits != (sandbox.Limits{}) {
		t.Errorf("egress started %v, with limits %+v", ok, egress.Limits)
	}
}

func TestRunsTheProbeAndSandboxesUnderTheHostsRuntimeButNeverEgress(t *testing.T) {
	engine, pool := harnessed(), newPool()
	engine.runtimes = []string{"runc", "sysbox-runc"}
	opts := options(t)
	opts.Runtime = "sysbox-runc"
	live(t, opts, engine, pool)

	pool.work <- assignment("runner_1")
	eventually(t, "one sandbox", func() bool { return len(engine.workSandboxes()) == 1 })

	engine.mu.Lock()
	defer engine.mu.Unlock()
	for id, spec := range engine.started {
		if spec.Runtime != "sysbox-runc" {
			t.Errorf("%s %v runs under %q", id, spec.Args, spec.Runtime)
		}
	}
	if len(engine.egresses) == 0 {
		t.Fatal("no egress started")
	}
	for id, spec := range engine.egresses {
		if spec.Runtime != "" {
			t.Errorf("egress %s runs under %q", id, spec.Runtime)
		}
	}
}

func TestRefusesToServeUnderARuntimeTheContainerRuntimeDoesNotHave(t *testing.T) {
	for _, each := range []struct {
		runtimes []string
		says     string
	}{
		{[]string{"runc"}, `SPOTLIGHT_SANDBOX_RUNTIME: the container runtime has no runtime "sysbox-runc", only runc.`},
		{nil, `SPOTLIGHT_SANDBOX_RUNTIME: the container runtime has no runtime "sysbox-runc", none.`},
	} {
		engine, pool := harnessed(), newPool()
		engine.runtimes = each.runtimes
		opts := options(t)
		opts.Runtime = "sysbox-runc"
		_, stopped := live(t, opts, engine, pool)

		err := stopped()
		if err == nil || !strings.Contains(err.Error(), each.says) {
			t.Fatalf("%v: served with %v", each.runtimes, err)
		}
		if got := engine.workSandboxes(); len(got) != 0 {
			t.Errorf("%v: started %v", each.runtimes, got)
		}
	}
}

func TestALowerCapacityLetsTheRunningSandboxesFinish(t *testing.T) {
	engine, pool := harnessed(), newPool()
	opts := options(t)
	opts.Capacity = 2
	host, _ := live(t, opts, engine, pool)

	pool.work <- assignment("runner_1")
	pool.work <- assignment("runner_2")
	eventually(t, "two sandboxes", func() bool { return len(engine.workSandboxes()) == 2 })

	reloaded := settingsOf(opts)
	reloaded.Capacity = 1
	host.Reload(reloaded)

	pool.work <- assignment("runner_3")
	first := engine.workSandboxes()[0]
	engine.finish(first)
	time.Sleep(200 * time.Millisecond)
	if got := len(engine.workSandboxes()); got != 2 {
		t.Fatalf("started %d sandboxes, though one still runs at a capacity of one", got)
	}
	if engine.wasDestroyed(engine.workSandboxes()[1]) {
		t.Error("the reload stopped a running sandbox")
	}

	engine.finish(engine.workSandboxes()[1])
	eventually(t, "the third sandbox", func() bool { return len(engine.workSandboxes()) == 3 })
}

func TestARestartWaitsForTheRunningSandboxes(t *testing.T) {
	engine, pool := harnessed(), newPool()
	host, stopped := live(t, options(t), engine, pool)

	pool.work <- assignment("runner_1")
	eventually(t, "a sandbox", func() bool { return len(engine.workSandboxes()) == 1 })
	id := engine.workSandboxes()[0]

	host.Restart()
	pool.work <- assignment("runner_2")
	time.Sleep(200 * time.Millisecond)
	if engine.wasDestroyed(id) {
		t.Fatal("the restart stopped a running sandbox")
	}

	engine.finish(id)
	if err := stopped(); !errors.Is(err, serve.ErrRestart) {
		t.Fatalf("stopped with %v", err)
	}
	if got := len(engine.workSandboxes()); got != 1 {
		t.Errorf("claimed more work while it restarted: %d sandboxes", got)
	}
}

func TestAReloadedDefaultAppliesToAnImageAlreadyServed(t *testing.T) {
	for _, each := range []struct {
		name          string
		before, after []string
		named         []string
		serves        []string
	}{
		{"a named image becomes the default and the old one is dropped",
			[]string{"runner:1", "runner:2"}, []string{"runner:2"}, []string{"runner:2"}, []string{"runner:2"}},
		{"two served images swap",
			[]string{"runner:1", "runner:2"}, []string{"runner:2", "runner:1"}, []string{"runner:1", "runner:2"}, []string{"runner:2", "runner:1"}},
		{"the old default is still named and the new one is not served yet",
			[]string{"runner:1"}, []string{"runner:2", "runner:1"}, []string{"runner:1"}, []string{"runner:2", "runner:1"}},
	} {
		t.Run(each.name, func(t *testing.T) {
			engine, pool := harnessed(), newPool()
			opts := options(t)
			opts.Images = allowed(t, each.before...)
			// Only the reload can refresh or report within the test.
			opts.RefreshEvery, opts.HeartbeatEvery = time.Hour, time.Hour
			pool.name(each.named...)
			host, _ := live(t, opts, engine, pool)

			eventually(t, "the images served before the reload", func() bool {
				return slices.Equal(reportedImages(pool.lastHeartbeat()), each.before)
			})

			reloaded := settingsOf(opts)
			reloaded.Images = allowed(t, each.after...)
			host.Reload(reloaded)

			eventually(t, "only the new default reported as the default", func() bool {
				last := pool.lastHeartbeat()
				return slices.Equal(reportedImages(last), each.serves) && slices.Equal(defaultsOf(last), each.after[:1])
			})
			for _, heartbeat := range pool.heartbeatsSent() {
				if defaults := defaultsOf(heartbeat); len(defaults) > 1 {
					t.Errorf("reported several defaults: %v", defaults)
				}
			}
		})
	}
}

func reportedImages(heartbeat protocol.HostHeartbeat) []string {
	var reported []string
	for _, each := range heartbeat.Images {
		reported = append(reported, each.Image)
	}
	return reported
}

func defaultsOf(heartbeat protocol.HostHeartbeat) []string {
	var defaults []string
	for _, each := range heartbeat.Images {
		if each.IsDefault {
			defaults = append(defaults, each.Image)
		}
	}
	return defaults
}
