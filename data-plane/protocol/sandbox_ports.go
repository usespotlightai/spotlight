package protocol

type SandboxPort struct {
	Port    int      `json:"port"`
	Address string   `json:"address"`
	Process string   `json:"process"`
	Command []string `json:"command"`
	Cwd     string   `json:"cwd"`
	Title   string   `json:"title,omitempty"`
}

type SandboxPorts struct {
	Ports []SandboxPort `json:"ports"`
}

type KeptServer struct {
	SandboxPort
	Label string `json:"label,omitempty"`
}

type KeptServers struct {
	Servers []KeptServer `json:"servers"`
}

const MaxServerLabel = 60

type ShowRequest struct {
	Port  int    `json:"port"`
	Label string `json:"label,omitempty"`
}

type ServerStart struct {
	Started bool   `json:"started"`
	Running bool   `json:"running,omitempty"`
	Error   string `json:"error,omitempty"`
}
