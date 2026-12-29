package protocol

import (
	"bytes"
	"encoding/json"
	"time"
)

type Registration struct {
	Release   string          `json:"release,omitempty"`
	Harnesses []HarnessReport `json:"harnesses"`
}

type HarnessReport struct {
	ID      string   `json:"id"`
	Models  []string `json:"models,omitempty"`
	Version string   `json:"version,omitempty"`
}

type HarnessProbe struct {
	ID           string   `json:"id"`
	Executable   string   `json:"executable"`
	Discovery    []string `json:"discovery,omitempty"`
	VersionProbe []string `json:"versionProbe,omitempty"`
}

type RegisterResponse struct {
	RunnerID string `json:"runnerId"`
}

const RemoteViaGitProxy = "spotlight:repository"

type Checkout struct {
	Remote string `json:"remote"`
	Path   string `json:"path"`
	Branch string `json:"branch"`
	Base   string `json:"base,omitempty"`
	Ref    string `json:"ref,omitempty"`
	DiffOf string `json:"diffOf,omitempty"`
	Setup  string `json:"setup,omitempty"`
}

const DiffOfCommits = "commits"

type Command struct {
	Executable     string            `json:"executable"`
	Args           []string          `json:"args,omitempty"`
	Env            map[string]string `json:"env,omitempty"`
	Protocol       string            `json:"protocol,omitempty"`
	SessionOptions []SessionOption   `json:"sessionOptions,omitempty"`
	// PriceProbe is a command that takes a model id as its last argument and prints "known" when the harness knows its price.
	PriceProbe []string `json:"priceProbe,omitempty"`
}

type SessionOption struct {
	ID       string `json:"id"`
	Value    string `json:"value"`
	Optional bool   `json:"optional,omitempty"`
}

type HandoverSpec struct {
	Options       []string `json:"options,omitempty"`
	ResumeOptions []string `json:"resumeOptions,omitempty"`
	NoteLimit     int      `json:"noteLimit,omitempty"`
	// OwesPullRequest refuses a done handover until the run calls the pull-request tool.
	OwesPullRequest bool `json:"owesPullRequest,omitempty"`
}

type Spec struct {
	Checkouts     []Checkout        `json:"checkouts,omitempty"`
	Command       Command           `json:"command"`
	Briefing      string            `json:"briefing,omitempty"`
	Handover      HandoverSpec      `json:"handover,omitzero"`
	Manifest      []ToolManifest    `json:"manifest,omitempty"`
	ChangedTools  *ChangedTools     `json:"changedTools,omitempty"`
	Resume        Resume            `json:"resume,omitzero"`
	Attachments   []Attachment      `json:"attachments,omitempty"`
	Skills        []SkillFile       `json:"skills,omitempty"`
	SkillHomes    []string          `json:"skillHomes,omitempty"`
	Diffs         bool              `json:"diffs,omitempty"`
	StartingPoint bool              `json:"startingPoint,omitempty"`
	HarnessSetup  HarnessSetup      `json:"harnessSetup,omitzero"`
	SettingFiles  []string          `json:"settingFiles,omitempty"`
	Replay        *Replay           `json:"replay,omitempty"`
	Search        *SearchSpec       `json:"search,omitempty"`
	SandboxEnv    []SandboxVariable `json:"sandboxEnv,omitempty"`
	Assist        *AssistSpec       `json:"assist,omitempty"`
	// AgentCommands are the agent commands the briefing has the agent run, as in "maintenance check". A runner whose
	// CLI lacks one fails the run before it starts, instead of the agent finding out halfway.
	AgentCommands []string `json:"agentCommands,omitempty"`
}

type SandboxVariable struct {
	Variable string `json:"variable"`
	Secret   string `json:"secret"`
}

type SandboxEnvRequest struct {
	Attempt int `json:"attempt"`
}

type SandboxEnv struct {
	Variables []EnvVariable  `json:"variables"`
	Denied    []DeniedSecret `json:"denied"`
}

type ChangedTools struct {
	Added   []string `json:"added"`
	Removed []string `json:"removed"`
}

type Replay struct {
	Archive   *string        `json:"archive"`
	Checkouts []CheckoutHead `json:"checkouts"`
	// AsOf is when the replayed run started: the replay works against its remotes as they were then. Where a
	// checkout names its base commit, that commit and git's own commit times tell instead.
	AsOf *time.Time `json:"asOf,omitempty"`
}

type HarnessSetup struct {
	Files      []SetupFile     `json:"files,omitempty"`
	Session    json.RawMessage `json:"session,omitempty"`
	McpServers []McpServer     `json:"mcpServers,omitempty"`
	AskKinds   []string        `json:"askKinds,omitempty"`
}

type SetupFile struct {
	Path string `json:"path"`
	Text string `json:"text"`
}

type McpServer struct {
	Name    string        `json:"name"`
	Command string        `json:"command"`
	Args    []string      `json:"args"`
	Env     []EnvVariable `json:"env"`
}

type EnvVariable struct {
	Name  string `json:"name"`
	Value string `json:"value"`
}

const (
	PermissionAllow   = "allow"
	PermissionReject  = "reject"
	PermissionPending = "pending"
)

type PermissionRequest struct {
	SessionID string          `json:"sessionId"`
	Kind      string          `json:"kind"`
	Title     string          `json:"title"`
	Input     json.RawMessage `json:"input,omitempty"`
}

type PermissionResponse struct {
	Decision string `json:"decision"`
}

type Attachment struct {
	ID   string `json:"id"`
	Path string `json:"path"`
}

type ToolManifest struct {
	Name        string              `json:"name"`
	Description string              `json:"description"`
	Inputs      []ToolInputManifest `json:"inputs,omitempty"`
	Approval    *ToolApproval       `json:"approval"`
	Integration string              `json:"integration,omitempty"`
	Output      json.RawMessage     `json:"output,omitempty"`
	// StandIn has a replay's runner answer the tool itself, as Spotlight would, and call nothing outside the sandbox,
	// so the agent goes on as a live run does once the call succeeds.
	StandIn bool `json:"standIn,omitempty"`
}

type ToolApproval struct {
	Because string `json:"because"`
}

const ToolIntentInput = "intent"

type ToolInputManifest struct {
	Name        string          `json:"name"`
	Schema      json.RawMessage `json:"schema"`
	Description string          `json:"description,omitempty"`
	Required    bool            `json:"required,omitempty"`
	Defaulted   bool            `json:"defaulted,omitempty"`
	Stdin       bool            `json:"stdin,omitempty"`
}

type inputSchema struct {
	Type  json.RawMessage `json:"type"`
	Enum  []any           `json:"enum"`
	Const json.RawMessage `json:"const"`
	Items json.RawMessage `json:"items"`
}

func (i ToolInputManifest) Kind() string {
	var shape inputSchema
	if json.Unmarshal(i.Schema, &shape) != nil {
		return ""
	}

	if shape.Type == nil {
		values := shape.Enum
		var constant any
		if shape.Const != nil && json.Unmarshal(shape.Const, &constant) == nil {
			values = []any{constant}
		}
		return kindOfValues(values)
	}

	var single string
	if json.Unmarshal(shape.Type, &single) == nil {
		return single
	}

	var several []string
	if json.Unmarshal(shape.Type, &several) != nil {
		return ""
	}
	for _, kind := range several {
		if kind != "null" {
			return kind
		}
	}

	return ""
}

func kindOfValues(values []any) string {
	kind := ""
	for _, value := range values {
		var each string
		switch value.(type) {
		case string:
			each = "string"
		case float64:
			each = "number"
		case bool:
			each = "boolean"
		default:
			return ""
		}
		if kind != "" && kind != each {
			return ""
		}
		kind = each
	}

	return kind
}

func (i ToolInputManifest) TextList() bool {
	var shape inputSchema
	if i.Kind() != "array" || json.Unmarshal(i.Schema, &shape) != nil || shape.Items == nil {
		return false
	}

	return ToolInputManifest{Schema: shape.Items}.Kind() == "string"
}

func (i ToolInputManifest) Scalar() bool {
	switch i.Kind() {
	case "string", "number", "integer", "boolean":
		return true
	}

	return false
}

type SkillFile struct {
	Path string `json:"path"`
	Text string `json:"text"`
}

type Resume struct {
	Key string `json:"key,omitempty"`
	// RestoreOnly restores the working copy of Key but archives none for a later run: the run acts only on itself.
	RestoreOnly   bool   `json:"restoreOnly,omitempty"`
	SessionID     string `json:"sessionId,omitempty"`
	ResumeSession bool   `json:"resumeSession,omitempty"`
	FollowUp      string `json:"followUp,omitempty"`
	// Asked is the handover the last turn ended on, which a person's answer resumes.
	Asked *Ask `json:"asked,omitempty"`
}

type Ask struct {
	Next    string `json:"next"`
	Suggest string `json:"suggest,omitempty"`
	Note    string `json:"note,omitempty"`
}

type Run struct {
	ID      string `json:"id"`
	Harness string `json:"harness,omitempty"`
	Attempt int    `json:"attempt,omitempty"`
	Spec    Spec   `json:"spec"`
}

type EventType string

const (
	EventWorkingCopyReady EventType = "working-copy.ready"
	EventWorkingCopyDiff  EventType = "working-copy.diff"
	EventStepStarted      EventType = "step.started"
	EventStepEnded        EventType = "step.ended"
	EventFailed           EventType = "failed"
	EventSpan             EventType = "span"
	EventToolRefused      EventType = "tool.refused"
	EventEgressChecked    EventType = "egress.checked"
	EventAgentStopped     EventType = "agent.stopped"
	EventHarnessConnected EventType = "harness.connected"
	EventAgentReminded    EventType = "agent.reminded"
	EventBackgroundWait   EventType = "background.waiting"
	EventBackgroundDone   EventType = "background.settled"
	EventBackgroundLost   EventType = "background.lost"
)

// WorkingCopyDiff is what each checkout changed since the run began, as a unified diff, at the end of a turn.
type WorkingCopyDiff struct {
	Checkouts []CheckoutDiff `json:"checkouts"`
	// Failed says why the working copy could not be diffed; Checkouts is then null.
	Failed string `json:"failed,omitempty"`
}

type CheckoutDiff struct {
	Path         string `json:"path"`
	Diff         string `json:"diff"`
	ChangedLines int    `json:"changedLines"`
	Cut          bool   `json:"cut,omitempty"`
	// ChangedSinceStart says whether the run left the checkout other than the commit it began on, uncommitted work
	// included and a rebase onto its base branch left out; nil where that could not be told.
	ChangedSinceStart *bool `json:"changedSinceStart,omitempty"`
}

type StepStart struct {
	ID string `json:"id"`
}

type StepEnd struct {
	ID     string `json:"id,omitempty"`
	Failed bool   `json:"failed,omitempty"`
	Output string `json:"output,omitempty"`
}

type BackgroundKind string

const (
	BackgroundCommand  BackgroundKind = "command"
	BackgroundMonitor  BackgroundKind = "monitor"
	BackgroundSubagent BackgroundKind = "subagent"
	BackgroundOther    BackgroundKind = "other"
)

type BackgroundTask struct {
	ID          string         `json:"id"`
	Kind        BackgroundKind `json:"kind"`
	Description string         `json:"description"`
}

type WaitEnded string

const (
	WaitSettled    WaitEnded = "settled"
	WaitHandedOver WaitEnded = "handed-over"
	WaitMessage    WaitEnded = "message"
	WaitStopped    WaitEnded = "stopped"
	WaitGone       WaitEnded = "gone"
	WaitLimit      WaitEnded = "limit"
)

type BackgroundWork struct {
	Tasks []BackgroundTask `json:"tasks"`
	Until *time.Time       `json:"until,omitempty"`
	Ended WaitEnded        `json:"ended,omitempty"`
}

type Event struct {
	Seq      int       `json:"seq"`
	Type     EventType `json:"type"`
	At       time.Time `json:"at"`
	Message  string    `json:"message,omitempty"`
	Data     []byte    `json:"data,omitempty"`
	ExitCode *int      `json:"exitCode,omitempty"`
}

type ReviewCommentReply struct {
	Handle  string `json:"handle"`
	Body    string `json:"body"`
	Resolve bool   `json:"resolve,omitempty"`
}

// Unresolved says why the thread was not resolved although the reply asked to.
type ReviewCommentReplied struct {
	Unresolved string `json:"unresolved,omitempty"`
}

type Handover struct {
	Next        string       `json:"next"`
	Note        string       `json:"note,omitempty"`
	Suggest     string       `json:"suggest,omitempty"`
	Files       []HandedFile `json:"files,omitempty"`
	Attachments []string     `json:"attachments,omitempty"`
}

type HandedFile struct {
	Name        string `json:"name"`
	ContentType string `json:"contentType,omitempty"`
	Data        []byte `json:"data"`
}

// A tar in Spotlight's storage has a URL, a size and a SHA-256. A snapshot in a store of the hosts has Snapshot,
// and only a host whose working copy hook reaches that store restores it.
type StoredArchive struct {
	ID       string          `json:"id"`
	URL      string          `json:"url"`
	Size     int64           `json:"size"`
	SHA256   string          `json:"sha256"`
	Snapshot *StoredSnapshot `json:"snapshot,omitempty"`
}

type StoredSnapshot struct {
	Store string `json:"store"`
	Name  string `json:"name"`
	// Base is the base snapshot the working copy descends from; nil for one that started without a base.
	Base *string `json:"base"`
	// Rebase says the run starts from the current base of the host's store instead of this snapshot.
	Rebase bool `json:"rebase,omitempty"`
}

type CheckoutHead struct {
	Path   string `json:"path"`
	Commit string `json:"commit"`
	// Base is the commit the checkout's base branch was at, as the run fetched it, when the run started. A replay
	// serves its base branch at exactly that commit.
	Base string `json:"base,omitempty"`
	// Repository is the owner/name of the checkout's repository, where a replay knows it.
	Repository string `json:"repository,omitempty"`
}

type StartingPoint struct {
	Attempt   int            `json:"attempt"`
	ArchiveID *string        `json:"archiveId"`
	Checkouts []CheckoutHead `json:"checkouts"`
}

// A tar to upload has a size and a SHA-256; a snapshot the host makes in its store has Snapshot instead.
type ArchiveRequest struct {
	Size     int64            `json:"size,omitempty"`
	SHA256   string           `json:"sha256,omitempty"`
	Snapshot *SnapshotArchive `json:"snapshot,omitempty"`
}

// The control plane takes the store from the runner's pool or trust. Base is the store's current base, or the base of
// the working copy the run restored; nil for one that started without a base.
type SnapshotArchive struct {
	Base *string `json:"base"`
}

type AttachmentRequest struct {
	Name        string `json:"name"`
	ContentType string `json:"contentType"`
	Size        int64  `json:"size"`
}

// HandedArtifact is what the agent publishes, with the bytes of its file.
type HandedArtifact struct {
	Title string     `json:"title,omitempty"`
	File  HandedFile `json:"file"`
}

// ArtifactPublication names the file by its id once the runner uploaded it.
type ArtifactPublication struct {
	Title string `json:"title,omitempty"`
	File  string `json:"file"`
}

type PublishedArtifact struct {
	Title          string `json:"title"`
	Version        int    `json:"version"`
	SharedWithTeam bool   `json:"sharedWithTeam"`
}

type AttachmentGrant struct {
	ID      string            `json:"id"`
	URL     string            `json:"url"`
	Headers map[string]string `json:"headers"`
}

type ArchiveGrant struct {
	ID       string            `json:"id"`
	URL      string            `json:"url"`
	Headers  map[string]string `json:"headers"`
	Snapshot *SnapshotGrant    `json:"snapshot,omitempty"`
}

type SnapshotGrant struct {
	Name string `json:"name"`
}

type Message struct {
	Position    int          `json:"position"`
	Body        string       `json:"body"`
	Attachments []Attachment `json:"attachments,omitempty"`
}

type ChangeStackGenerationRequest struct {
	Attempt int `json:"attempt"`
	// Diff is nil when the change is too large to hand over.
	Diff       *string `json:"diff"`
	Repository string  `json:"repository"`
	Base       string  `json:"base,omitempty"`
	// Redacted holds the stand-ins that took the place of secret values in Diff.
	Redacted []string `json:"redacted,omitempty"`
}

const (
	ClaimedRun     = "run"
	ClaimedCheck   = "check"
	ClaimedSandbox = "sandbox"
	ClaimedDiff    = "diff"
)

type ClaimResponse struct {
	Kind  string       `json:"kind"`
	Run   *Run         `json:"run"`
	Check *StackCheck  `json:"check"`
	Diff  *PushDiff    `json:"diff,omitempty"`
	Warm  *WarmSandbox `json:"warm,omitempty"`
}

type WarmSandbox struct {
	Line      string         `json:"line"`
	Checkouts []WarmCheckout `json:"checkouts"`
	Base      *WarmBase      `json:"base,omitempty"`
}

type WarmBase struct {
	Name string `json:"name"`
	From string `json:"from,omitempty"`
}

type WarmCheckout struct {
	Path  string `json:"path"`
	Setup string `json:"setup,omitempty"`
}

type Assignment struct {
	RunnerID     string   `json:"runnerId"`
	Token        string   `json:"token"`
	EgressToken  string   `json:"egressToken,omitempty"`
	SandboxID    string   `json:"sandboxId,omitempty"`
	SandboxToken string   `json:"sandboxToken,omitempty"`
	AllowedHosts []string `json:"allowedHosts,omitempty"`
	Reused       bool     `json:"reused,omitempty"`
	// WorkingCopies is where the host opens a new sandbox's working copy, and the base it opens it from, as Spotlight
	// recorded it for the sandbox. Absent from a control plane that names none.
	WorkingCopies AssignedWorkingCopies `json:"workingCopies,omitzero"`
	Work          ClaimResponse         `json:"work"`
}

// AssignedWorkingCopies is the workingCopies of an assignment. Named says the control plane sent the key: then a nil
// Store means the work opens no working copy in a store. Unnamed, the host keeps to the store it last heard of.
type AssignedWorkingCopies struct {
	Named bool
	Store *WorkingCopyStore
}

func (a *AssignedWorkingCopies) UnmarshalJSON(data []byte) error {
	a.Named = true
	if string(bytes.TrimSpace(data)) == "null" {
		a.Store = nil
		return nil
	}

	var store WorkingCopyStore
	if err := json.Unmarshal(data, &store); err != nil {
		return err
	}
	a.Store = &store
	return nil
}

func (a AssignedWorkingCopies) MarshalJSON() ([]byte, error) {
	if a.Store == nil {
		return []byte("null"), nil
	}
	return json.Marshal(a.Store)
}

func (a AssignedWorkingCopies) IsZero() bool { return !a.Named }

func (a Assignment) StartsSandboxOnly() bool {
	return a.Work.Kind == ClaimedSandbox
}

type StackCheck struct {
	StackID    string      `json:"stackId"`
	Recheck    bool        `json:"recheck"`
	Repository string      `json:"repository"`
	Base       string      `json:"base"`
	Setup      string      `json:"setup"`
	Command    string      `json:"command"`
	Change     StackChange `json:"change"`
}

// StackChange is a change in parts: each hunk once, and the steps that add them up.
type StackChange struct {
	Files []ChangedFile `json:"files"`
	Steps []CheckStep   `json:"steps"`
}

// ChangedFile is the patch of one file. Header is all of it for a binary file, a rename or a mode.
type ChangedFile struct {
	Header string        `json:"header"`
	Hunks  []ChangedHunk `json:"hunks"`
}

// ChangedHunk is a hunk without its @@ header, which depends on the hunks before it in the same step.
type ChangedHunk struct {
	ID       string `json:"id"`
	OldStart int    `json:"oldStart"`
	OldLines int    `json:"oldLines"`
	NewLines int    `json:"newLines"`
	Lines    string `json:"lines"`
}

// CheckStep has the hunks of the step before it, unless it starts over, and those it adds.
type CheckStep struct {
	ID             string   `json:"id"`
	StartsOver     bool     `json:"startsOver"`
	Hunks          []string `json:"hunks"`
	StopsOnFailure bool     `json:"stopsOnFailure"`
	RunsSetup      bool     `json:"runsSetup"`
}

const (
	SkipNoBase            = "no-base"
	SkipNoCheckout        = "no-checkout"
	SkipCheckoutFailed    = "checkout-failed"
	SkipSetupFailed       = "setup-failed"
	SkipWorkingCopyFailed = "working-copy-failed"
	SkipOutOfTime         = "out-of-time"
	SkipNoImage           = "no-image"
)

type SkippedCheck struct {
	Code   string `json:"code"`
	Detail string `json:"detail,omitempty"`
}

type StackCheckResult struct {
	Skipped *SkippedCheck     `json:"skipped,omitempty"`
	Steps   []CheckStepResult `json:"steps,omitempty"`
}

type CheckStepResult struct {
	Step       string `json:"step"`
	Passed     bool   `json:"passed"`
	Output     string `json:"output"`
	DurationMs int64  `json:"durationMs"`
}

type PushDiff struct {
	DiffID     string `json:"diffId"`
	Repository string `json:"repository"`
	BaseTip    string `json:"baseTip"`
	Head       string `json:"head"`
}

type PushDiffResult struct {
	Diff string `json:"diff"`
	Base string `json:"base"`
}

type PushDiffFailure struct {
	Reason string `json:"reason"`
}
