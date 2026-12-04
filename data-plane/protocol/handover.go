package protocol

const (
	AgentAPIURLVar   = "SPOTLIGHT_AGENT_API_URL"
	AgentAPITokenVar = "SPOTLIGHT_AGENT_API_TOKEN"
)

const (
	AgentAPIToolsPath                  = "/tools/"
	AgentAPIReviewCommentReplyPath     = "/review-comment-replies"
	AgentAPITracePath                  = "/trace"
	AgentAPIRecallPath                 = "/recall"
	AgentAPIRememberPath               = "/remember"
	AgentAPIForgetPath                 = "/forget"
	AgentAPITouchedPath                = "/touched"
	AgentAPIHistoryPath                = "/history"
	AgentAPICandidatePath              = "/candidates"
	AgentAPICausePath                  = "/causes"
	AgentAPISubmitPath                 = "/submit"
	AgentAPIDecisionPath               = "/decisions"
	AgentAPIMaintenanceCorrectionsPath = "/maintenance/corrections"
	AgentAPIMaintenanceChecksPath      = "/maintenance/checks"
)

const (
	HandoverReview = "review"
	HandoverDone   = "done"
	// HandoverElsewhere suggests, with --next review, that a maintenance task's cause is outside its code. The control plane reads it as HANDED_BACK_ELSEWHERE.
	HandoverElsewhere = "elsewhere"
)

// PullRequestTool opens or updates a task's pull request.
const PullRequestTool = "pull-request"

const (
	MaxHandoverFiles     = 10
	MaxHandoverFileBytes = 25 * 1024 * 1024
	MaxHandoverBodyBytes = MaxHandoverFiles*MaxHandoverFileBytes*4/3 + 1024*1024
)
