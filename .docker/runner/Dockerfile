ARG GO_VERSION=1.26

ARG FFMPEG_IMAGE=mwader/static-ffmpeg:9.0.2-1@sha256:f5d100184884eb3e82b0eb14bb5ebf98da99826ac824989720297fb9ef21c822

ARG UV_IMAGE=ghcr.io/astral-sh/uv:0.13.10@sha256:a3ea1357342c1a4bf9a0c53a3deb1b55379aefa037338d8113d5771efa01774f

FROM ${FFMPEG_IMAGE} AS ffmpeg

FROM ${UV_IMAGE} AS uv

FROM --platform=$BUILDPLATFORM golang:${GO_VERSION}-bookworm AS build
WORKDIR /src
COPY data-plane/go.mod data-plane/go.sum ./
RUN go mod download
COPY data-plane/ ./
ENV CGO_ENABLED=0
ARG TARGETOS TARGETARCH
ARG SPOTLIGHT_VERSION=dev
RUN --mount=type=cache,target=/root/.cache/go-build \
    GOOS=$TARGETOS GOARCH=$TARGETARCH \
    go build -ldflags "-X main.version=${SPOTLIGHT_VERSION}" -o /out/spotlight ./cmd/spotlight

# Do not use Alpine. The cursor-agent package that teams install has only a glibc binary.
#
# Toolchains: Node.js 24 with npm, Python 3 with venv and pip, uv, make and g++. These are what the setups Spotlight
# detects from npm, uv and requirements.txt lockfiles need; it also detects pnpm, Yarn and Bun (through Corepack or
# their own installs), Poetry, Go, Cargo, Bundler and Composer, which a team adds in an image built FROM this one and
# names as the line's repository image. When a setup fails for a tool the image lacks, the runner names the tool and what to change.
FROM debian:bookworm-slim AS runner
ARG TERRAFORM_VERSION=1.16.4
ARG TARGETARCH
ARG PACKAGES_DATE=local
RUN echo "Debian packages of ${PACKAGES_DATE}" \
    && apt-get update \
    && apt-get upgrade -y --no-install-recommends \
    && apt-get install -y --no-install-recommends \
        git jq curl ca-certificates bash unzip \
        make g++ python3 python3-venv python3-pip \
    && curl -fsSL https://deb.nodesource.com/setup_24.x | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && curl -fsSL -o /usr/share/keyrings/githubcli-archive-keyring.gpg https://cli.github.com/packages/githubcli-archive-keyring.gpg \
    && echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends gh \
    && rm -rf /var/lib/apt/lists/* \
    && useradd -m -u 2000 -s /bin/bash agent \
    && install -d -o agent -g agent -m 0700 /workspace
RUN arch="${TARGETARCH:-$(dpkg --print-architecture)}" \
    && zip="terraform_${TERRAFORM_VERSION}_linux_${arch}.zip" \
    && cd /tmp \
    && curl -fsSLO "https://releases.hashicorp.com/terraform/${TERRAFORM_VERSION}/${zip}" \
    && curl -fsSL "https://releases.hashicorp.com/terraform/${TERRAFORM_VERSION}/terraform_${TERRAFORM_VERSION}_SHA256SUMS" \
        | grep " ${zip}$" | sha256sum -c - \
    && unzip -q "${zip}" terraform -d /usr/local/bin \
    && rm "${zip}" \
    && terraform version
COPY --from=ffmpeg /ffmpeg /ffprobe /usr/local/bin/
COPY --from=uv /uv /uvx /usr/local/bin/
COPY --from=build /out/spotlight /usr/local/bin/
ENV SPOTLIGHT_AGENT_USER=agent \
    SPOTLIGHT_WORKSPACE=/workspace \
    CHECKPOINT_DISABLE=1
USER root
ENTRYPOINT ["spotlight", "runner"]

FROM golang:${GO_VERSION}-bookworm AS host-development
RUN apt-get update \
    && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/*
ENV CGO_ENABLED=0
RUN go install github.com/air-verse/air@latest
WORKDIR /app
COPY data-plane/go.mod data-plane/go.sum ./
RUN go mod download
COPY data-plane/ ./
CMD ["air", "-c", ".air.toml"]
