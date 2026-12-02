package shell

import (
	"fmt"
	"regexp"
	"slices"
	"strings"
	"testing"
	"unicode/utf8"
)

// filler repeats passing lines until they take at least size bytes.
func filler(size int, line func(int) string) string {
	var out strings.Builder
	for at := 0; out.Len() < size; at++ {
		out.WriteString(line(at))
		out.WriteByte('\n')
	}
	return out.String()
}

func vitestPassing(workspace string) func(int) string {
	return func(at int) string {
		return fmt.Sprintf(" ✓ |%s| src/feature-%d.test.ts (12 tests) %dms", workspace, at, 10+at%90)
	}
}

// npm test runs api, web and cli in turn. Only api fails, so its failure sits in the middle.
func vitestWorkspaces() (string, []string) {
	failure := strings.Join([]string{
		"> api@1.0.0 test",
		"> vitest run",
		"",
		" ✓ |api| src/routes.test.ts (40 tests) 120ms",
		" ❯ |api| src/db/db-owner.test.ts (3 tests | 1 failed) 5012ms",
		"   × migrates the owner of an old database 5004ms",
		"     → Test timed out in 5000ms.",
		"",
		"⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯",
		"",
		" FAIL  |api| src/db/db-owner.test.ts > db owner > migrates the owner of an old database",
		"Error: Test timed out in 5000ms.",
		"If this is a long-running test, pass a timeout value as the last argument or configure it globally with \"testTimeout\".",
		" ❯ src/db/db-owner.test.ts:41:3",
		"",
		" Test Files  1 failed | 37 passed (38)",
		"      Tests  1 failed | 764 passed (765)",
		"npm error Lifecycle script `test` failed with error:",
		"npm error code 1",
		"npm error workspace api@1.0.0",
	}, "\n")
	output := filler(6*1024, vitestPassing("api")) + failure + "\n" +
		"> web@1.0.0 test\n" + filler(30*1024, vitestPassing("web")) +
		" Test Files  31 passed (31)\n      Tests  284 passed (284)\n" +
		"> cli@1.0.0 test\n" + filler(20*1024, vitestPassing("cli")) +
		" Test Files  12 passed (12)\n      Tests  97 passed (97)"
	return output, []string{
		"   × migrates the owner of an old database 5004ms",
		" FAIL  |api| src/db/db-owner.test.ts > db owner > migrates the owner of an old database",
		"Error: Test timed out in 5000ms.",
		"      Tests  1 failed | 764 passed (765)",
	}
}

func jestMiddle() (string, []string) {
	failure := strings.Join([]string{
		" FAIL  packages/billing/src/invoice.test.js",
		"  ● invoice › totals › adds the tax once",
		"",
		"    expect(received).toBe(expected) // Object.is equality",
		"",
		"    Expected: 110",
		"    Received: 121",
		"",
		"      12 |     const invoice = invoiceOf(lines);",
		"    > 13 |     expect(invoice.total).toBe(110);",
		"         |                           ^",
		"",
		"      at Object.toBe (packages/billing/src/invoice.test.js:13:27)",
	}, "\n")
	pass := func(at int) string { return fmt.Sprintf(" PASS  packages/app/src/view-%d.test.js", at) }
	output := filler(9*1024, pass) + failure + "\n" + filler(25*1024, pass) +
		"Tests:       1 failed, 811 passed, 812 total"
	return output, []string{
		"  ● invoice › totals › adds the tax once",
		"    Expected: 110",
		"    Received: 121",
		"Tests:       1 failed, 811 passed, 812 total",
	}
}

func pytestMiddle() (string, []string) {
	pass := func(at int) string {
		return fmt.Sprintf("tests/test_views_%d.py::test_renders_page_%d PASSED                [ %d%%]", at, at, at%100)
	}
	failure := strings.Join([]string{
		"tests/test_orders.py::test_refund_keeps_currency FAILED                  [ 41%]",
		"",
		"=================================== FAILURES ===================================",
		"________________________ test_refund_keeps_currency ________________________",
		"",
		"    def test_refund_keeps_currency():",
		"        refund = refund_of(order_in('EUR'))",
		">       assert refund.currency == 'EUR'",
		"E       AssertionError: assert 'USD' == 'EUR'",
		"E         - EUR",
		"E         + USD",
		"",
		"tests/test_orders.py:31: AssertionError",
	}, "\n")
	output := filler(8*1024, pass) + failure + "\n" + filler(30*1024, pass) +
		"=========================== short test summary info ============================\n" +
		"FAILED tests/test_orders.py::test_refund_keeps_currency - AssertionError: assert 'USD' == 'EUR'\n" +
		filler(4*1024, func(at int) string { return fmt.Sprintf("  warning %d: deprecated call in tests/conftest.py", at) }) +
		"======================== 1 failed, 1203 passed in 88.10s ========================"
	return output, []string{
		"E       AssertionError: assert 'USD' == 'EUR'",
		"FAILED tests/test_orders.py::test_refund_keeps_currency - AssertionError: assert 'USD' == 'EUR'",
		"======================== 1 failed, 1203 passed in 88.10s ========================",
	}
}

func goTestMiddle() (string, []string) {
	pass := func(at int) string { return fmt.Sprintf("ok  \texample.com/app/internal/part%d\t0.%03ds", at, at%1000) }
	failure := strings.Join([]string{
		"--- FAIL: TestLeaseRenews (0.02s)",
		"    lease_test.go:57: lease expired at 10:00:05, want 10:00:30",
		"FAIL",
		"FAIL\texample.com/app/internal/lease\t0.311s",
	}, "\n")
	output := filler(10*1024, pass) + failure + "\n" + filler(30*1024, pass) + "FAIL"
	return output, []string{
		"--- FAIL: TestLeaseRenews (0.02s)",
		"    lease_test.go:57: lease expired at 10:00:05, want 10:00:30",
		"FAIL\texample.com/app/internal/lease\t0.311s",
	}
}

var cutLine = regexp.MustCompile(`^… (\d+) lines cut …$`)

func TestExcerptKeepsTheFailureFromTheMiddleOfLongOutput(t *testing.T) {
	cases := map[string]func() (string, []string){
		"vitest workspaces": vitestWorkspaces,
		"jest":              jestMiddle,
		"pytest":            pytestMiddle,
		"go test":           goTestMiddle,
	}

	for name, output := range cases {
		t.Run(name, func(t *testing.T) {
			printed, explaining := output()
			if len(printed) <= MaxOutput {
				t.Fatalf("the output takes %d bytes, want more than %d", len(printed), MaxOutput)
			}
			if tail := Tail(printed); strings.Contains(tail, explaining[0]) {
				t.Fatalf("the tail alone keeps %q, so this case shows nothing", explaining[0])
			}

			excerpt := Excerpt(printed)

			if len(excerpt) > MaxOutput {
				t.Fatalf("the excerpt takes %d bytes, want at most %d", len(excerpt), MaxOutput)
			}
			lines := strings.Split(excerpt, "\n")
			for _, want := range explaining {
				if !slices.Contains(lines, want) {
					t.Errorf("the excerpt does not keep %q", want)
				}
			}
			printedLines := strings.Split(printed, "\n")
			if lines[0] != printedLines[0] {
				t.Errorf("the excerpt starts with %q, want the first line %q", lines[0], printedLines[0])
			}
			if last := lines[len(lines)-1]; last != printedLines[len(printedLines)-1] {
				t.Errorf("the excerpt ends with %q, want the last line %q", last, printedLines[len(printedLines)-1])
			}

			kept, cut := 0, 0
			for _, line := range lines {
				if found := cutLine.FindStringSubmatch(line); found != nil {
					var count int
					fmt.Sscan(found[1], &count)
					cut += count
				} else {
					kept++
				}
			}
			if cut == 0 {
				t.Fatal("the excerpt does not say where it cut lines")
			}
			if kept+cut != len(printedLines) {
				t.Errorf("the excerpt keeps %d lines and says it cut %d, want %d in all", kept, cut, len(printedLines))
			}
		})
	}
}

func TestExcerptKeepsShortOutputAsItIs(t *testing.T) {
	printed := "FAIL src/a.test.ts > adds\nError: expected 1 to be 2"

	if excerpt := Excerpt(printed); excerpt != printed {
		t.Errorf("Excerpt(%q) = %q, want it unchanged", printed, excerpt)
	}
}

func TestExcerptKeepsTheEndOfOutputWithoutLines(t *testing.T) {
	printed := strings.Repeat("x", MaxOutput+100)

	if excerpt := Excerpt(printed); excerpt != Tail(printed) {
		t.Errorf("the excerpt of one long line is not its end")
	}
}

func TestExcerptStaysWithinTheBudgetWhenEveryLineIsAFailure(t *testing.T) {
	printed := filler(200*1024, func(at int) string {
		return fmt.Sprintf(" FAIL  src/case-%d.test.ts > case %d\nError: %s", at, at, strings.Repeat("y", at%700))
	})

	excerpt := Excerpt(printed)

	if len(excerpt) > MaxOutput {
		t.Fatalf("the excerpt takes %d bytes, want at most %d", len(excerpt), MaxOutput)
	}
	if !strings.Contains(excerpt, " lines cut …") {
		t.Error("the excerpt does not say where it cut lines")
	}
}

func TestExcerptShortensVeryLongLinesOnARuneBoundary(t *testing.T) {
	long := strings.Repeat("é", excerptLine)
	printed := filler(MaxOutput+1024, func(int) string { return long })

	for _, line := range strings.Split(Excerpt(printed), "\n") {
		if line == "" {
			continue
		}
		if !strings.HasPrefix(line, "…") && !strings.HasSuffix(line, " …") {
			t.Fatalf("the line %q is not shortened", line[:20])
		}
		if !utf8.ValidString(line) {
			t.Fatal("a shortened line is not valid UTF-8")
		}
	}
}

// Each earlier workspace passes and prints its own "0 failed" count before the one that fails.
func TestExcerptKeepsTheFailureAfterManyCountsOfNoFailure(t *testing.T) {
	var printed strings.Builder
	for workspace := 0; workspace < 40; workspace++ {
		printed.WriteString(filler(1024, vitestPassing(fmt.Sprintf("pkg-%d", workspace))))
		fmt.Fprintf(&printed, "      Tests  0 failed | %d passed (%d)\n", 20+workspace, 20+workspace)
	}
	printed.WriteString(" FAIL  |api| src/orders.test.ts > orders > keeps the currency\n")
	printed.WriteString("AssertionError: expected 'USD' to be 'EUR'\n")
	printed.WriteString(filler(12*1024, vitestPassing("web")))
	printed.WriteString("      Tests  1 failed | 900 passed (901)")

	lines := strings.Split(Excerpt(printed.String()), "\n")

	for _, want := range []string{
		" FAIL  |api| src/orders.test.ts > orders > keeps the currency",
		"AssertionError: expected 'USD' to be 'EUR'",
	} {
		if !slices.Contains(lines, want) {
			t.Errorf("the excerpt does not keep %q", want)
		}
	}
}

// Passing tests named after errors come first; the error that failed the run comes later.
func TestExcerptKeepsTheErrorsNearestTheEndFirst(t *testing.T) {
	var printed strings.Builder
	printed.WriteString(filler(3*1024, vitestPassing("api")))
	for at := 0; at < 40; at++ {
		printed.WriteString(filler(512, vitestPassing("api")))
		fmt.Fprintf(&printed, " ✓ src/errors-%d.test.ts > handles ValidationError %d\n", at, at)
	}
	printed.WriteString("TypeError: Cannot read properties of undefined (reading 'id')\n")
	printed.WriteString(filler(10*1024, vitestPassing("web")))

	lines := strings.Split(Excerpt(printed.String()), "\n")

	if want := "TypeError: Cannot read properties of undefined (reading 'id')"; !slices.Contains(lines, want) {
		t.Errorf("the excerpt does not keep %q", want)
	}
}

func TestExcerptKeepsALongFailureLineWhole(t *testing.T) {
	diff := "AssertionError: expected " + strings.Repeat(`{"id":1,"currency":"USD"},`, 40) + " to deeply equal the order in EUR"
	printed := filler(8*1024, vitestPassing("api")) + diff + "\n" + filler(30*1024, vitestPassing("web"))

	if len(diff) <= excerptLine {
		t.Fatalf("the diff takes %d bytes, want more than %d", len(diff), excerptLine)
	}
	if lines := strings.Split(Excerpt(printed), "\n"); !slices.Contains(lines, diff) {
		t.Error("the excerpt does not keep the failure line whole")
	}
}
