package protocol

const SandboxEditorServers = "/spotlight/editor-servers"

const SandboxWorkspaceOpen = "/run/spotlight/workspace-open"

type TunnelStream struct {
	Stream    string `json:"stream"`
	SandboxID string `json:"sandboxId"`
	Port      int    `json:"port,omitempty"`
	Start     bool   `json:"start,omitempty"`
}

const MaxPort = 65535

func (s TunnelStream) Forwards() bool {
	return s.Port != 0
}

const TunnelNoSandbox = 4404

const EditorConnectPath = "/api/sandboxes/connect"

const EditorConnectionsPath = "/api/editor-connections"

type EditorConnection struct {
	SandboxID string `json:"sandboxId"`
	Holder    string `json:"holder"`
}

const ServerForwardsPath = "/api/server-forwards"

const ForwardPath = "/api/sandboxes/forward"

type ServerForwardRequest struct {
	Task string `json:"task"`
	Port int    `json:"port"`
}

type ServerForward struct {
	SandboxID string `json:"sandboxId"`
	Holder    string `json:"holder"`
	Port      int    `json:"port"`
}

const (
	EditorSignedOut       = 4401
	EditorAccessRefused   = 4403
	EditorStartTimedOut   = 4408
	EditorSandboxStopped  = 4410
	EditorHostOffline     = 4502
	EditorAccessUnchecked = 4503
)
