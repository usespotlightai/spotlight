package gitproxy

import (
	"net/http"
	"slices"
	"strings"
)

// gitRequest is one of the four requests git makes of a remote, for a repository the runner serves.
type gitRequest struct {
	// repository is the name the runner serves it under, whatever way the request spells it.
	repository string
	service    string
	advertises bool
}

// gitRequestOf reads what git asks for. Anything else gets no answer: what is forwarded carries the runner's token,
// and the agent can send any request to the proxy.
func gitRequestOf(r *http.Request, prefix string, repositories []string) (gitRequest, bool) {
	relative, ok := strings.CutPrefix(r.URL.Path, prefix)
	if !ok {
		return gitRequest{}, false
	}

	asked := gitRequest{}
	named := ""
	switch r.Method {
	case http.MethodGet:
		if named, ok = strings.CutSuffix(relative, "/info/refs"); !ok {
			return gitRequest{}, false
		}
		asked.advertises = true
		asked.service = serviceNamed(r.URL.Query().Get("service"))
	case http.MethodPost:
		slash := strings.LastIndexByte(relative, '/')
		if slash < 0 {
			return gitRequest{}, false
		}
		named, asked.service = relative[:slash], serviceNamed(relative[slash+1:])
	}
	if asked.service == "" {
		return gitRequest{}, false
	}

	at := slices.IndexFunc(repositories, func(each string) bool {
		return strings.EqualFold(each, strings.TrimSuffix(named, ".git"))
	})
	if at < 0 {
		return gitRequest{}, false
	}
	asked.repository = repositories[at]
	return asked, true
}

// isPlain says whether an address with this name in it leads where the name says: no step is empty or leads to where it
// is or up, which a server on the way would resolve.
func isPlain(name string) bool {
	for step := range strings.SplitSeq(strings.ReplaceAll(name, "\\", "/"), "/") {
		if step == "" || step == "." || step == ".." {
			return false
		}
	}
	return true
}

func serviceNamed(name string) string {
	switch name {
	case uploadPack:
		return uploadPack
	case receivePack:
		return receivePack
	}
	return ""
}

// address is where the request goes on, below the path of the run. It holds nothing the request says.
func (g gitRequest) address() (path, query string) {
	if g.advertises {
		return g.repository + "/info/refs", "service=" + g.service
	}
	return g.repository + "/" + g.service, ""
}
