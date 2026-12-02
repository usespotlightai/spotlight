package shell

import (
	"fmt"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"
)

const (
	excerptHead       = 2 * 1024
	excerptTail       = 5 * 1024
	excerptLine       = 512
	excerptMarkedLine = 2 * 1024
	excerptGap        = 32
	excerptBefore     = 2
	excerptAfter      = 8
	excerptCutLineFmt = "… %d lines cut …"
)

var (
	ansi = regexp.MustCompile(`\x1b\[[0-9;?]*[A-Za-z]`)

	// failedTests marks the lines that name a failed test or count the
	// failed tests. Excerpt keeps them before it keeps other errors.
	failedTests = []*regexp.Regexp{
		regexp.MustCompile(`^\s*FAIL\b`),
		regexp.MustCompile(`^\s*FAILED\b`),
		regexp.MustCompile(`^\s*--- FAIL:`),
		regexp.MustCompile(`^\s*[×✗✕]\s`),
		regexp.MustCompile(`^\s*●\s`),
		regexp.MustCompile(`^E\s{2,}\S`),
		regexp.MustCompile(`^\s*panic:`),
		regexp.MustCompile(`\b[1-9]\d* failed\b`),
		regexp.MustCompile(`\berror TS\d+\b`),
	}

	errorLines = []*regexp.Regexp{
		regexp.MustCompile(`\b(?:[A-Z]\w*)?Error\b`),
		regexp.MustCompile(`(?i)\btimed out\b`),
		regexp.MustCompile(`^npm (?:ERR!|error)`),
	}
)

// Excerpt keeps at most MaxOutput bytes of what a command printed. When the
// output is longer, it keeps the start, the end, and the lines near failure
// markers (failed tests, errors, failed counts) between them. It keeps the
// failed tests in the order they were printed, then the errors nearest the
// end first. A line "… N lines cut …" shows each place where it removed
// lines.
func Excerpt(output string) string {
	if len(output) <= MaxOutput || strings.Count(output, "\n") < 2 {
		return Tail(output)
	}

	lines := strings.Split(output, "\n")
	for at, line := range lines {
		if marks(failedTests, line) || marks(errorLines, line) {
			lines[at] = shortened(line, excerptMarkedLine)
		} else {
			lines[at] = shortened(line, excerptLine)
		}
	}

	kept := make([]bool, len(lines))
	used := 0
	keep := func(at int) {
		if !kept[at] {
			kept[at] = true
			used += len(lines[at]) + 1
		}
	}

	head := 0
	for head < len(lines) && used+len(lines[head])+1 <= excerptHead {
		keep(head)
		head++
	}

	tail := len(lines)
	for tail > head && used+len(lines[tail-1])+1 <= excerptHead+excerptTail {
		tail--
		keep(tail)
	}

	budget := MaxOutput - 2*excerptGap
	inOrder := make([]int, 0, tail-head)
	for at := head; at < tail; at++ {
		inOrder = append(inOrder, at)
	}
	nearestEndFirst := slices.Clone(inOrder)
	slices.Reverse(nearestEndFirst)
	passes := []struct {
		markers []*regexp.Regexp
		order   []int
	}{
		{failedTests, inOrder},
		{errorLines, nearestEndFirst},
	}
	for _, pass := range passes {
		for _, at := range pass.order {
			if !marks(pass.markers, lines[at]) {
				continue
			}

			from, to := max(head, at-excerptBefore), min(tail, at+excerptAfter+1)
			cost := excerptGap
			for each := from; each < to; each++ {
				if !kept[each] {
					cost += len(lines[each]) + 1
				}
			}
			if used+cost > budget {
				continue
			}

			for each := from; each < to; each++ {
				keep(each)
			}
			used += excerptGap
		}
	}

	// Use what is left of the budget for more of the end.
	for tail > head && (kept[tail-1] || used+len(lines[tail-1])+1 <= budget) {
		tail--
		keep(tail)
	}

	var excerpt strings.Builder
	cut := 0
	for at, line := range lines {
		if !kept[at] {
			cut++
			continue
		}
		if cut > 0 {
			fmt.Fprintf(&excerpt, excerptCutLineFmt+"\n", cut)
			cut = 0
		}
		excerpt.WriteString(line)
		excerpt.WriteByte('\n')
	}
	if cut > 0 {
		fmt.Fprintf(&excerpt, excerptCutLineFmt+"\n", cut)
	}

	return Tail(strings.TrimSuffix(excerpt.String(), "\n"))
}

func marks(markers []*regexp.Regexp, line string) bool {
	plain := ansi.ReplaceAllString(line, "")
	for _, marker := range markers {
		if marker.MatchString(plain) {
			return true
		}
	}
	return false
}

func shortened(line string, most int) string {
	if len(line) <= most {
		return line
	}
	end := most
	for end > 0 && !utf8.RuneStart(line[end]) {
		end--
	}
	return line[:end] + " …"
}
