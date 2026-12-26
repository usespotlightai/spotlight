ARG BASE=ghcr.io/usespotlightai/spotlight-runner:latest
FROM ${BASE}
# The bridge runs the Claude Code that it bundles, so take the version that CLAUDE_AGENT_ACP_VERSION bundles
# (claudeCodeVersion of its @anthropic-ai/claude-agent-sdk). 2.1.354 is the first that knows the prices of Opus 5.6 and Sonnet 5.6.
ARG CLAUDE_CODE_VERSION=2.1.355
ARG CLAUDE_AGENT_ACP_VERSION=0.119.2
RUN npm install -g \
        "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" \
        "@agentclientprotocol/claude-agent-acp@${CLAUDE_AGENT_ACP_VERSION}" \
    && npm cache clean --force
