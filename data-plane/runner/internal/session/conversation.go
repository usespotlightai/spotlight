package session

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/workspace"
)

type conversation struct {
	run          protocol.Run
	harness      Harness
	sessionID    string
	joined       []string
	checkouts    []string
	unready      []setupFailure
	touches      *pathMemories
	journal      *journalWriter
	control      Journal
	archiver     *archiver
	sandbox      ArchivingSandbox
	lifecycle    *progress
	takeHandover func() *protocol.Handover
	handover     *protocol.Handover
	attached     func(context.Context, protocol.Attachment) error
	escalated    *atomic.Bool
	handOver     func(context.Context)
	heartbeat    time.Duration
	waitLimit    time.Duration
	keepLost     func([]workspace.LostTask)
	lost         []workspace.LostTask
	unrestored   *unrestored
	servers      []KeptServer
	lease        *lease
	prices       *prices
	log          *slog.Logger
}

const resumeAfterLostRunner = "The runner working on this was lost before your turn ended. Carry on where you left off."

const owedPullRequest = "The task still has no pull request: open it with " +
	"`spotlight tools call pull-request --title \"…\" --body \"…\"`, and hand over to review only for a real question."

const turnEndedWithoutHandover = "Your turn ended without a handover. The run ends when your next turn ends. " +
	"Hand over with `spotlight handover`. To ask a person, hand over to `review`."

func reminder(still []protocol.BackgroundTask) string {
	if len(still) == 0 {
		return turnEndedWithoutHandover
	}
	return "Your turn ended without a handover. These background tasks still run: " + described(lostOf(still)) + ". " +
		"The run ends when your next turn ends, and these tasks stop with it. " +
		"Wait for them in this turn, stop them, or hand over with `spotlight handover`. To ask a person, hand over to `review`."
}

func lostOf(items []protocol.BackgroundTask) []workspace.LostTask {
	tasks := make([]workspace.LostTask, 0, len(items))
	for _, item := range items {
		tasks = append(tasks, workspace.LostTask{Kind: string(item.Kind), Description: item.Description})
	}
	return tasks
}

func (c *conversation) opening(ctx context.Context) string {
	return unrestoredNote(c.unrestored) + unreadyNote(c.unready) + lostNote(c.lost) + serversNote(c.servers) +
		checkoutsNote(c.checkouts) + c.request(ctx)
}

// unrestoredNote tells the agent of a workspace that is not the last run's.
func unrestoredNote(u *unrestored) string {
	if untold(u) == nil {
		return ""
	}
	return u.told() + "\n\n"
}

func lostNote(tasks []workspace.LostTask) string {
	if len(tasks) == 0 {
		return ""
	}
	return "These background tasks stopped when your last sandbox stopped: " + described(tasks) + ". Run them again if you still need them.\n\n"
}

func described(tasks []workspace.LostTask) string {
	named := make([]string, 0, len(tasks))
	for _, task := range tasks {
		named = append(named, cmp.Or(task.Description, task.Kind))
	}
	return strings.Join(named, "; ")
}

func (c *conversation) request(ctx context.Context) string {
	briefing := c.run.Spec.Briefing
	resumed := c.sessionID == c.run.Spec.Resume.SessionID
	if !c.run.Spec.Resume.ResumeSession {
		if followUp := c.run.Spec.Resume.FollowUp; followUp != "" && resumed {
			return followUp
		}
		return briefing
	}

	message, received := c.pollMessages(ctx)
	switch {
	case received && resumed:
		return newRepositoriesNote(c.joined) + changedToolsNote(c.run.Spec.ChangedTools) + owedPullRequestNote(c.run) + message
	case received:
		return briefing + "\n\n" + changedToolsNote(c.run.Spec.ChangedTools) + lostHandoverNote(c.run.Spec.Resume.Asked) + message
	case resumed:
		return newRepositoriesNote(c.joined) + changedToolsNote(c.run.Spec.ChangedTools) + owedPullRequestNote(c.run) + resumeAfterLostRunner
	default:
		return strings.TrimSuffix(briefing+"\n\n"+changedToolsNote(c.run.Spec.ChangedTools), "\n\n")
	}
}

// lostHandoverNote gives an agent without the last conversation what it said last, which the message after it is about.
func lostHandoverNote(asked *protocol.Ask) string {
	if asked == nil || strings.TrimSpace(asked.Note) == "" {
		return ""
	}
	return "Your last conversation on this was lost. In it you handed over to `" + asked.Next + "` with this note:\n\n" + asked.Note + "\n\nNow you got this message:\n\n"
}

func checkoutsNote(notes []string) string {
	if len(notes) == 0 {
		return ""
	}
	return strings.Join(notes, "\n\n") + "\n\n"
}

func newRepositoriesNote(folders []string) string {
	if len(folders) == 0 {
		return ""
	}
	return "The workspace has repositories that it did not have before: " + strings.Join(folders, ", ") + ". Each is a folder in the workspace.\n\n"
}

func owedPullRequestNote(run protocol.Run) string {
	if !owesPullRequest(run) {
		return ""
	}
	return owedPullRequest + "\n\n"
}

func changedToolsNote(changed *protocol.ChangedTools) string {
	if changed == nil {
		return ""
	}
	note := ""
	if len(changed.Added) > 0 {
		note += "You can now use these tools, which you did not have before: " + strings.Join(changed.Added, ", ") + ". Run `spotlight tools describe <tool>` to see how to call one.\n\n"
	}
	if len(changed.Removed) > 0 {
		note += "You can no longer use these tools: " + strings.Join(changed.Removed, ", ") + ".\n\n"
	}
	return note
}

func (c *conversation) work(ctx context.Context) error {
	watching, stopWatching := context.WithCancel(ctx)
	defer stopWatching()
	go func() {
		select {
		case <-c.lease.stopping():
			c.prices.stop()
			_ = c.harness.Close()
		case <-watching.Done():
		}
	}()

	flushing, stopFlushing := context.WithCancel(ctx)
	defer stopFlushing()
	go stream(flushing, c.journal)

	ending := Ended()
	if !c.lease.wasStopped() {
		ending = c.converse(ctx, c.opening(ctx))
	}
	held, err := c.complete(ctx, ending)
	if held != nil {
		c.archiver.archiveHeld(ctx, held, err == nil)
	}

	return err
}

func (c *conversation) converse(ctx context.Context, prompt string) Ending {
	steered, resent, nudged := false, false, false
	var waitUntil time.Time

	c.harness.Watch(func(event protocol.Event) {
		if event.Type == protocol.EventTurnStarted && c.unrestored != nil && !c.lease.wasStopped() {
			c.unrestored.heard.Store(true)
		}
		c.touches.saw(event)
		c.journal.append(c.prices.checked(event))
	})

	// A stop while the opening was built leaves the agent unprompted.
	if c.lease.wasStopped() {
		return Ended()
	}

	for {
		if note := c.touches.pending(ctx); note != "" {
			prompt = note + "\n\n" + prompt
		}

		steering := c.steer(ctx)
		result, err := c.harness.Prompt(ctx, prompt)
		steering.end()
		c.journal.flush(ctx)

		if c.lease.wasStopped() {
			return Ended()
		}

		if c.escalated.Load() {
			if replays(c.run) {
				c.log.Info("a replay asked a person for permission; it ends there")
				return Ended()
			}

			message, received := c.pollMessages(ctx)
			if !received {
				c.log.Info("a person was asked for permission; the turn ends")
				return Ended()
			}
			c.escalated.Store(false)
			prompt, nudged, waitUntil = message, false, time.Time{}
			continue
		}

		if err != nil {
			c.log.Warn("the agent stopped short", "error", err)
			return AgentFailed(err.Error())
		}

		if result.Error != "" {
			c.log.Warn("turn finished", "stopReason", result.Reason, "error", result.Error)
		} else {
			c.log.Info("turn finished", "stopReason", result.Reason)
		}

		// A harness can end the turn immediately after a cancel and not read the prompt.
		if steered && !resent && result.Silent && result.End == TurnEnded {
			c.log.Info("the harness did not read the message; sending it again")
			resent = true
			continue
		}
		steered, resent = result.End == TurnCancelled, false

		if result.End == TurnFailed {
			return FailedTurn(result.Error)
		}

		message, receivedMore := c.pollMessages(ctx)
		if receivedMore {
			prompt, nudged, waitUntil = message, false, time.Time{}
			continue
		}

		if nudged || result.End == TurnCancelled || !c.owesHandover() {
			return Ended()
		}

		if waitUntil.IsZero() {
			waitUntil = time.Now().Add(c.waitLimit)
		}
		waited := c.waitForBackground(ctx, waitUntil)
		switch {
		case waited.gone:
			c.log.Warn("the agent stopped while the run waited for its background work")
			return AgentFailed("")
		case waited.stop:
			return Ended()
		case waited.message != "":
			prompt, nudged, waitUntil = waited.message, false, time.Time{}
			continue
		case !c.owesHandover():
			return Ended()
		}

		c.log.Info("the turn ended without a handover; asking the agent once for one", "stillRunning", len(waited.still))
		text := reminder(waited.still)
		c.journal.append(protocol.Event{Type: protocol.EventAgentReminded, Message: text})
		prompt, nudged = text, true
	}
}

type waited struct {
	stop    bool
	gone    bool
	message string
	still   []protocol.BackgroundTask
}

func (c *conversation) waitForBackground(ctx context.Context, until time.Time) waited {
	started := c.harness.Current()
	if len(started.Background) > 0 {
		deadline := until.UTC()
		c.recordBackground(protocol.EventBackgroundWait, protocol.BackgroundWork{Tasks: started.Background, Until: &deadline})
	}

	for {
		step, cancel := context.WithDeadline(ctx, earliest(until, time.Now().Add(c.heartbeat)))
		work, settled := c.harness.Settle(step)
		cancel()

		switch {
		case work.Gone:
			c.settledBackground(started, protocol.WaitGone)
			return waited{gone: true}
		case c.lease.wasStopped(), ctx.Err() != nil, c.escalated.Load():
			c.settledBackground(started, protocol.WaitStopped)
			return waited{stop: true}
		// The harness reports what a turn cost when the turn ends, so a turn that handed over ends first.
		case !work.Busy && !c.owesHandover():
			c.settledBackground(started, protocol.WaitHandedOver)
			return waited{}
		case settled:
			c.settledBackground(started, protocol.WaitSettled)
			return waited{still: work.Background}
		case !time.Now().Before(until):
			c.log.Info("background work still runs at the wait limit", "tasks", len(work.Background))
			c.settledBackground(started, protocol.WaitLimit)
			return waited{still: work.Background}
		}

		if message, received := c.pollMessages(ctx); received {
			c.settledBackground(started, protocol.WaitMessage)
			return waited{message: message}
		}
	}
}

func (c *conversation) recordBackground(kind protocol.EventType, work protocol.BackgroundWork) {
	if work.Tasks == nil {
		work.Tasks = []protocol.BackgroundTask{}
	}
	raw, _ := json.Marshal(work)
	c.journal.append(protocol.Event{Type: kind, Data: raw})
}

func (c *conversation) settledBackground(started Work, ended protocol.WaitEnded) {
	if len(started.Background) > 0 {
		c.recordBackground(protocol.EventBackgroundDone, protocol.BackgroundWork{
			Tasks: c.harness.Current().Background,
			Ended: ended,
		})
	}
}

func earliest(a, b time.Time) time.Time {
	if a.Before(b) {
		return a
	}
	return b
}

func (c *conversation) owesHandover() bool {
	return len(c.run.Spec.Handover.Options) > 0 && !searches(c.run) && !assists(c.run) && !c.handedOver()
}

func (c *conversation) handedOver() bool {
	if handover := c.takeHandover(); handover != nil {
		c.handover = handover
	}
	return c.handover != nil
}

func (c *conversation) complete(ctx context.Context, ending Ending) (*heldArchive, error) {
	if ctx.Err() != nil {
		return nil, c.leave(ctx)
	}

	stopped := c.lease.wasStopped()
	if stopped {
		c.journal.record(ctx, protocol.Event{Type: protocol.EventAgentStopped})
		ending = Stopped(ending.exitCode)
	}
	if err := c.lifecycle.advance(Exited(ending)); err != nil {
		return nil, err
	}

	c.handedOver()
	c.leaveLostBehind()
	report := turnReport{handover: c.handover, sessionID: c.sessionID, heads: c.archiver.heads(ctx)}

	_ = c.harness.Close()
	held := c.archiver.holdForArchive(ctx, c.sandbox)
	if held == nil {
		c.archiver.archive(ctx)
	}
	c.journal.drain(ctx)

	if c.handOver != nil && !stopped {
		c.handOver(ctx)
		c.handOver = nil
	}

	err := c.lifecycle.report(ctx, c.control, c.run.ID, report)
	if err == nil {
		c.lease.release()
		c.log.Info("turn reported", "state", c.lifecycle.state)
	}

	return held, err
}

func (c *conversation) leaveLostBehind() {
	still := c.harness.Current().Background
	if len(still) > 0 {
		c.recordBackground(protocol.EventBackgroundLost, protocol.BackgroundWork{Tasks: still})
	}
	if c.keepLost != nil {
		c.keepLost(lostOf(still))
	}
}

func (c *conversation) leave(ctx context.Context) error {
	left, err := c.lifecycle.left(ctx)
	if !left || err != nil {
		return errors.Join(ctx.Err(), err)
	}
	if lost, ok := c.lease.lost(); ok {
		_ = c.harness.Close()
		c.log.Info("the run is no longer leased by this runner; it leaves the workspace to the runner that has it")
		return lost
	}

	c.leaveLostBehind()
	_ = c.harness.Close()
	c.archiver.archive(ctx)

	if lost, ok := c.lease.lost(); ok {
		return lost
	}
	settled, cancel := settling(ctx, settleFor)
	defer cancel()
	c.journal.drain(settled)

	if lost, ok := c.lease.lost(); ok {
		return lost
	}
	c.log.Info("the runner is stopping; the workspace is kept for the run's next attempt")
	return ctx.Err()
}

func (c *conversation) pollMessages(ctx context.Context) (string, bool) {
	messages, err := c.control.Messages(ctx, c.run.ID)
	if err != nil {
		c.log.Warn("could not read the messages", "error", err)
		return "", false
	}
	if len(messages) == 0 {
		return "", false
	}

	bodies := make([]string, 0, len(messages))
	for _, each := range messages {
		for _, attachment := range each.Attachments {
			if err := c.attached(ctx, attachment); err != nil {
				c.log.Warn("could not fetch what was attached", "error", err)
			}
		}
		bodies = append(bodies, each.Body)
	}

	upTo := messages[len(messages)-1].Position
	if err := c.control.AckMessages(ctx, c.run.ID, upTo); err != nil {
		c.log.Warn("could not acknowledge the messages", "error", err)
		return "", false
	}

	c.log.Info("a person sent a message", "upTo", upTo)
	return strings.Join(bodies, "\n\n"), true
}

type steering struct {
	mu     sync.Mutex
	open   bool
	cancel context.CancelFunc
	done   chan struct{}
}

func (c *conversation) steer(ctx context.Context) *steering {
	turn, cancel := context.WithCancel(ctx)
	steered := &steering{open: true, cancel: cancel, done: make(chan struct{})}

	go func() {
		defer close(steered.done)
		ticker := time.NewTicker(c.heartbeat)
		defer ticker.Stop()

		for {
			select {
			case <-turn.Done():
				return
			case <-ticker.C:
			}

			messages, err := c.control.Messages(turn, c.run.ID)
			if err != nil {
				if turn.Err() == nil {
					c.log.Warn("could not look for messages", "error", err)
				}
				continue
			}
			if len(messages) > 0 {
				steered.cancelTurn(c.harness, c.log)
				return
			}
		}
	}()

	return steered
}

func (s *steering) cancelTurn(harness Harness, log *slog.Logger) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.open {
		return
	}
	log.Info("a person sent a message mid-turn; steering")
	if err := harness.Cancel(); err != nil {
		log.Warn("could not cancel the turn", "error", err)
	}
}

func (s *steering) end() {
	s.mu.Lock()
	s.open = false
	s.mu.Unlock()
	s.cancel()
	<-s.done
}

func stream(ctx context.Context, journal *journalWriter) {
	ticker := time.NewTicker(flushEvery)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			journal.flush(ctx)
		}
	}
}
