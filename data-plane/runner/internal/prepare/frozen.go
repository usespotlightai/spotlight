package prepare

import (
	"strings"
)

const originHead = "refs/remotes/origin/HEAD"

// forgetLater drops the branches and tags a fresh clone brings that HEAD does not contain, so a replay cannot read
// work pushed after the commit it replays from. The default branch stays, moved back to HEAD.
func forgetLater(repo repository) error {
	defaultBranch, _ := repo.output("symbolic-ref", "--quiet", "--short", originHead)
	defaultBranch = strings.TrimPrefix(defaultBranch, "origin/")

	later, err := repo.output("for-each-ref", "--no-merged=HEAD", "--format=%(refname)", "refs/heads", "refs/remotes", "refs/tags")
	if err != nil {
		return err
	}

	for _, ref := range strings.Fields(later) {
		switch {
		case ref == originHead:
		case defaultBranch != "" && (ref == "refs/heads/"+defaultBranch || ref == "refs/remotes/origin/"+defaultBranch) &&
			repo.contains("HEAD", ref):
			if err := repo.git("update-ref", ref, "HEAD"); err != nil {
				return err
			}
		default:
			if err := repo.git("update-ref", "-d", ref); err != nil {
				return err
			}
		}
	}

	if !repo.has(originHead) {
		_ = repo.git("update-ref", "-d", "--no-deref", originHead)
	}

	return repo.git("reflog", "expire", "--expire=now", "--all")
}
