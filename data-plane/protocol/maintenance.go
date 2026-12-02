package protocol

import "slices"

const (
	MaintenanceCaught       = "caught"
	MaintenanceMissed       = "missed"
	MaintenanceTooWide      = "too-wide"
	MaintenanceNotCheckable = "not-checkable"
)

// Why Spotlight cannot check a correction, as the control plane says it in MaintenanceCorrection.Uncheckable.
const (
	MaintenanceUncheckableMessage           = "message"
	MaintenanceUncheckableRevert            = "revert"
	MaintenanceUncheckableAwaitingAgentPush = "awaiting-agent-push"
	MaintenanceUncheckableUnknownReviewed   = "unknown-reviewed-commit"
)

const (
	MaintenanceMaxPaths      = 100
	MaintenanceMaxPathLength = 1_000
)

var MaintenanceOutcomes = []string{MaintenanceCaught, MaintenanceMissed, MaintenanceTooWide, MaintenanceNotCheckable}

func IsMaintenanceOutcome(outcome string) bool {
	return slices.Contains(MaintenanceOutcomes, outcome)
}

func MaintenanceReportedPaths(paths []string) ([]string, int) {
	reported := []string{}
	for _, path := range paths {
		if len(reported) < MaintenanceMaxPaths && len(path) <= MaintenanceMaxPathLength {
			reported = append(reported, path)
		}
	}

	return reported, len(paths) - len(reported)
}

type MaintenanceCorrections struct {
	PatternID   string                  `json:"patternId"`
	Summary     string                  `json:"summary"`
	Setups      map[string]string       `json:"setups"`
	Corrections []MaintenanceCorrection `json:"corrections"`
}

type MaintenanceCorrection struct {
	ID         string            `json:"id"`
	Source     string            `json:"source"`
	Text       *string           `json:"text"`
	Repository *string           `json:"repository"`
	Path       *string           `json:"path"`
	Lines      *MaintenanceLines `json:"lines"`
	Before     *string           `json:"before"`
	After      *string           `json:"after"`
	// Why the correction has no commit pair to check, or nil when it has one.
	Uncheckable *string `json:"uncheckable,omitempty"`
}

type MaintenanceLines struct {
	Start int `json:"start"`
	End   int `json:"end"`
}

type MaintenanceCheck struct {
	Command string              `json:"command"`
	Results []MaintenanceResult `json:"results"`
	// Commits are the commits the check ran on: for each repository whose clone had nothing uncommitted, its HEAD. Spotlight shows a check only on the head of a pull request that it ran on.
	Commits []MaintenanceCommit `json:"commits,omitempty"`
}

type MaintenanceCommit struct {
	Repository string `json:"repository"`
	Commit     string `json:"commit"`
}

type MaintenanceResult struct {
	CorrectionID string   `json:"correctionId"`
	Outcome      string   `json:"outcome"`
	Paths        []string `json:"paths"`
	PathsOmitted int      `json:"pathsOmitted"`
}

type MaintenanceCheckAnswer struct {
	Caught       int `json:"caught"`
	Missed       int `json:"missed"`
	TooWide      int `json:"tooWide"`
	NotCheckable int `json:"notCheckable"`
}
