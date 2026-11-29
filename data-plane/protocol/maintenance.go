package protocol

import "slices"

const (
	MaintenanceCaught       = "caught"
	MaintenanceMissed       = "missed"
	MaintenanceTooWide      = "too-wide"
	MaintenanceNotCheckable = "not-checkable"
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
}

type MaintenanceLines struct {
	Start int `json:"start"`
	End   int `json:"end"`
}

type MaintenanceCheck struct {
	Command string              `json:"command"`
	Results []MaintenanceResult `json:"results"`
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
