package protocol

type SandboxPort struct {
	Port    int      `json:"port"`
	Address string   `json:"address"`
	Process string   `json:"process"`
	Command []string `json:"command"`
	Cwd     string   `json:"cwd"`
}

type SandboxPorts struct {
	Ports []SandboxPort `json:"ports"`
}
