package session

import (
	"cmp"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"usespotlight.ai/data-plane/protocol"
	"usespotlight.ai/data-plane/runner/internal/agentapi"
)

// pathReadings lists what an agent may have meant by a repository path, the path as given first: without a leading
// workspace, repositories/<owner>/<name> or clone folder, without <owner>/<name> or <name> spliced in after a working
// directory, and without a doubled leading folder. An empty owner stands for any.
func pathReadings(path, owner, name string) []string {
	parts := strings.FieldsFunc(filepath.ToSlash(path), func(each rune) bool { return each == '/' })
	readings := []string{strings.Join(parts, "/")}
	pair := func(at int) bool {
		return at+1 < len(parts) && (owner == "" || strings.EqualFold(parts[at], owner)) && strings.EqualFold(parts[at+1], name)
	}

	lead := 0
	for lead < len(parts) && (strings.EqualFold(parts[lead], "workspace") || strings.EqualFold(parts[lead], "repositories")) {
		lead++
	}
	switch {
	case pair(lead):
		lead += 2
	case lead < len(parts) && strings.EqualFold(parts[lead], name):
		lead++
	}
	if lead > 0 {
		readings = append(readings, strings.Join(parts[lead:], "/"))
	}

	for at := 1; at+1 < len(parts); at++ {
		if pair(at) {
			readings = append(readings, strings.Join(parts[at+2:], "/"))
		}
		if strings.EqualFold(parts[at], name) && at*2+1 <= len(parts) && slices.Equal(parts[:at], parts[at+1:at*2+1]) {
			readings = append(readings, strings.Join(parts[at+1:], "/"))
		}
	}

	for size := 1; size*2 <= len(parts); size++ {
		if slices.Equal(parts[:size], parts[size:size*2]) {
			readings = append(readings, strings.Join(parts[size:], "/"))
		}
	}

	distinct := readings[:0]
	for _, each := range readings {
		if !slices.Contains(distinct, each) {
			distinct = append(distinct, each)
		}
	}
	return distinct
}

// nameOf is the repository name of a checkout. Its owner is unknown when the runner clones through the git proxy, so
// readings take any owner.
func nameOf(checkout protocol.Checkout) string {
	return filepath.Base(filepath.Clean(checkout.Path))
}

func joinedPath(folder, path string) string {
	if path == "" {
		return folder
	}
	return folder + "/" + path
}

func existsIn(dir, relative string) bool {
	_, err := os.Stat(filepath.Join(dir, filepath.FromSlash(relative)))
	return err == nil
}

// rememberedPaths names each path an agent remembers by its checkout folder and its path in that repository, reading
// a path given relative to the repository root from a folder inside it, or with the memory folder's
// repositories/<owner>/<name> in it, as the file it means. It refuses a path that is not in the checkout.
func rememberedPaths(dir, cwd string, checkouts []protocol.Checkout, requested []string) ([]string, error) {
	roots := []string{filepath.Clean(dir)}
	if resolved, err := filepath.EvalSymlinks(dir); err == nil && resolved != roots[0] {
		roots = append(roots, resolved)
	}

	within := make([]string, 0, len(requested))
	for _, raw := range requested {
		if !filepath.IsAbs(raw) {
			raw = filepath.Join(cmp.Or(cwd, dir), raw)
		}
		raw = filepath.Clean(raw)

		candidates := []string{}
		readIn := func(checkout protocol.Checkout, path string) {
			for _, each := range pathReadings(path, "", nameOf(checkout)) {
				if slices.Contains(strings.Split(each, "/"), "..") {
					continue
				}
				candidates = append(candidates, joinedPath(filepath.ToSlash(filepath.Clean(checkout.Path)), each))
			}
		}

		checkout, rest, inside := checkoutHolding(roots, checkouts, raw)
		if inside {
			readIn(checkout, rest)
		}
		if cwd != "" {
			if checkout, _, ok := checkoutHolding(roots, checkouts, cwd); ok {
				if given, err := filepath.Rel(cwd, raw); err == nil && given != ".." && !strings.HasPrefix(given, ".."+string(filepath.Separator)) {
					readIn(checkout, given)
				}
			}
		}
		scanned := raw
		if below, err := filepath.Rel(roots[0], raw); err == nil && !strings.HasPrefix(below, "..") {
			scanned = below
		}
		for _, checkout := range checkouts {
			if inside {
				break
			}
			name := nameOf(checkout)
			parts := strings.Split(filepath.ToSlash(scanned), "/")
			for at := len(parts) - 1; at >= 0; at-- {
				if strings.EqualFold(parts[at], name) {
					readIn(checkout, strings.Join(parts[at+1:], "/"))
				}
			}
		}

		at := slices.IndexFunc(candidates, func(each string) bool { return existsIn(roots[0], each) })
		if at < 0 {
			return nil, &agentapi.Error{Because: missingPath(raw, dir, checkouts, roots)}
		}
		within = append(within, candidates[at])
	}

	return within, nil
}

func checkoutHolding(roots []string, checkouts []protocol.Checkout, raw string) (protocol.Checkout, string, bool) {
	for _, checkout := range checkouts {
		if found, ok := checkedOutPath(roots, []protocol.Checkout{checkout}, raw); ok {
			folder := filepath.ToSlash(filepath.Clean(checkout.Path))
			return checkout, strings.TrimPrefix(strings.TrimPrefix(found, folder), "/"), true
		}
	}

	return protocol.Checkout{}, "", false
}

func missingPath(raw, dir string, checkouts []protocol.Checkout, roots []string) string {
	if _, ok := checkedOutPath(roots, checkouts, raw); !ok {
		return fmt.Sprintf(
			"%s is outside the repositories this run checked out; name a path inside %s",
			raw, checkoutDirs(dir, checkouts),
		)
	}

	return fmt.Sprintf(
		"%s does not exist in this run's checkout; name a file or folder that is there, relative to the "+
			"repository's root (like src/app.ts) or to your working directory, not to the memory folder",
		raw,
	)
}

// existingPaths reads a remembered path the way an agent may have mangled it when the path as stored is not in the
// checkout, so a memory remembered with a wrong path still reaches the runs that use the file it is about.
func existingPaths(dir, folder, owner, name string, paths []string) []string {
	read := make([]string, 0, len(paths))
	for _, each := range paths {
		readings := pathReadings(each, owner, name)
		at := slices.IndexFunc(readings, func(reading string) bool {
			return reading != "" && !slices.Contains(strings.Split(reading, "/"), "..") && existsIn(dir, joinedPath(folder, reading))
		})
		if at < 0 {
			at = 0
		}
		read = append(read, readings[at])
	}

	return read
}
