package stackcheck

import (
	"bytes"
	"cmp"
	"compress/zlib"
	"context"
	"encoding/binary"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"usespotlight.ai/data-plane/runner/internal/shell"
)

const (
	fileHeader = "diff --git "
	leftOut    = "Binary files differ\n"

	base85         = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!#$%&()*+-;<=>?@^_`{|}~"
	bytesPerLine   = 52
	lettersInUpper = 26
)

var indexLine = regexp.MustCompile(`(?m)^index [0-9a-f]+\.\.([0-9a-f]+).*\n`)

type unreadable struct {
	at     int
	header string
	blob   string
	size   int
}

// wholeDiff is the diff a change stack is checked with: every file as whole context, and what is not text as a binary
// patch. A diff too large to hand over gives up the context first, then the largest binary patches.
func (o Options) wholeDiff(ctx context.Context, dir, from, to string) (string, error) {
	files, err := o.filesBetween(ctx, dir, wholeContext, from, to)
	if err != nil {
		return "", err
	}
	if sizeOf(files) > maxDiff {
		if files, err = o.filesBetween(ctx, dir, someContext, from, to); err != nil {
			return "", err
		}
	}

	var found []unreadable
	for at, file := range files {
		if isText(file) && !strings.Contains(file, "\nBinary files ") {
			continue
		}
		index := indexLine.FindStringSubmatchIndex(file)
		if index == nil {
			continue
		}
		header := file[:index[1]]
		files[at] = header + leftOut
		found = append(found, unreadable{at: at, header: header, blob: file[index[2]:index[3]]})
	}

	if err := o.measure(ctx, dir, found); err != nil {
		return "", err
	}
	slices.SortStableFunc(found, func(a, b unreadable) int { return cmp.Compare(a.size, b.size) })

	left := maxDiff - sizeOf(files)
	for _, file := range found {
		if left <= 0 || file.size > maxDiff {
			break
		}
		content := ""
		if !isNoBlob(file.blob) {
			if content, err = o.blob(ctx, dir, file.blob); err != nil {
				return "", err
			}
		}
		if o.HoldsSecret != nil && o.HoldsSecret(content) {
			continue
		}
		patch, err := binaryPatch(content)
		if err != nil {
			return "", err
		}
		if len(patch) <= left {
			files[file.at] = file.header + patch
			left -= len(patch)
		}
	}

	return strings.Join(files, ""), nil
}

func (o Options) filesBetween(ctx context.Context, dir, unified, from, to string) ([]string, error) {
	diff, err := o.diff(ctx, dir, "--full-index", unified, from, to)

	return filesIn(diff), err
}

func (o Options) measure(ctx context.Context, dir string, files []unreadable) error {
	var blobs strings.Builder
	for _, file := range files {
		if !isNoBlob(file.blob) {
			blobs.WriteString(file.blob + "\n")
		}
	}
	if blobs.Len() == 0 {
		return nil
	}

	listed, err := o.git(ctx, dir, blobs.String(), "cat-file", "--batch-check=%(objectname) %(objectsize)")
	if err != nil {
		return fmt.Errorf("measure binary files: %w: %s", err, shell.Tail(listed))
	}

	sizes := map[string]int{}
	for line := range strings.Lines(listed) {
		blob, size, _ := strings.Cut(strings.TrimSpace(line), " ")
		if sizes[blob], err = strconv.Atoi(size); err != nil {
			return fmt.Errorf("measure binary files: %w", err)
		}
	}
	for at := range files {
		files[at].size = sizes[files[at].blob]
	}

	return nil
}

func (o Options) blob(ctx context.Context, dir, blob string) (string, error) {
	content, err := shell.Output(ctx, o.command(dir, "", nil, "git", "-c", "safe.directory=*", "-C", dir, "cat-file", "blob", blob))
	if err != nil {
		return "", fmt.Errorf("read a binary file: %w", err)
	}

	return content, nil
}

func isNoBlob(blob string) bool {
	return strings.Trim(blob, "0") == ""
}

func isText(file string) bool {
	return utf8.ValidString(file) && !strings.Contains(file, "\x00")
}

func sizeOf(files []string) int {
	size := 0
	for _, file := range files {
		size += len(file)
	}
	return size
}

func filesIn(diff string) []string {
	if diff == "" {
		return nil
	}

	var files []string
	for {
		next := strings.Index(diff, "\n"+fileHeader)
		if next < 0 {
			return append(files, diff)
		}
		files = append(files, diff[:next+1])
		diff = diff[next+1:]
	}
}

// binaryPatch writes content the way git diff --binary does: compressed, in git's own base 85, each line led by a
// letter that gives its length.
func binaryPatch(content string) (string, error) {
	var compressed bytes.Buffer
	writer := zlib.NewWriter(&compressed)
	if _, err := writer.Write([]byte(content)); err != nil {
		return "", err
	}
	if err := writer.Close(); err != nil {
		return "", err
	}

	var patch strings.Builder
	fmt.Fprintf(&patch, "GIT binary patch\nliteral %d\n", len(content))
	for line := range slices.Chunk(compressed.Bytes(), bytesPerLine) {
		if len(line) <= lettersInUpper {
			patch.WriteByte(byte('A' + len(line) - 1))
		} else {
			patch.WriteByte(byte('a' + len(line) - lettersInUpper - 1))
		}
		for word := range slices.Chunk(line, 4) {
			var padded [4]byte
			copy(padded[:], word)
			value := binary.BigEndian.Uint32(padded[:])

			var digits [5]byte
			for at := len(digits) - 1; at >= 0; at-- {
				digits[at] = base85[value%85]
				value /= 85
			}
			patch.Write(digits[:])
		}
		patch.WriteByte('\n')
	}
	patch.WriteByte('\n')

	return patch.String(), nil
}
