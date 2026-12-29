package account

import "errors"

// Owner says whose a folder is. A program the runner starts in a folder runs as its owner, because what lies there can
// name other programs to start: git runs those its settings name. Only OwnerOf and TheRunner make an Owner, so nobody
// can leave out by accident whose a folder is.
type Owner struct {
	user  *User
	named bool
}

var errNoOwner = errors.New("nobody said whose folder this is")

// OwnerOf is who owns the folders that the agent can write to. Without a user for the agent, the agent has the
// runner's rights, and so has what runs there.
func OwnerOf(agent *User) Owner {
	return Owner{user: agent, named: true}
}

// TheRunner owns the folders no agent can write to.
func TheRunner() Owner {
	return Owner{named: true}
}

// User is who to run as, nil for the runner itself.
func (o Owner) User() (*User, error) {
	if !o.named {
		return nil, errNoOwner
	}
	return o.user, nil
}
