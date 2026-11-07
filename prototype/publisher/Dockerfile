# syntax=docker/dockerfile:1
#
# The publisher prototype's image (ADR-053). The build context is a project
# checkout; its generated paths are left out by Dockerfile.dockerignore, so
# the image holds code and dependencies and no content. Two named contexts
# are added at build time:
#
#     docker buildx build --platform linux/amd64 \
#       --file <ctcdocs>/prototype/publisher/Dockerfile \
#       --build-context publisher=<ctcdocs>/prototype/publisher \
#       --build-context deployment=<directory with the deploy configurations> \
#       [--build-arg WITH_CHROMIUM=true] <project checkout>
FROM node:22.23.1-bookworm-slim

ARG WITH_CHROMIUM=false
ARG IMAGE_VERSION=prototype
ENV CI=true \
    ASTRO_TELEMETRY_DISABLED=1 \
    WRANGLER_SEND_METRICS=false \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    IMAGE_VERSION=${IMAGE_VERSION}

RUN apt-get update \
  && apt-get install --yes --no-install-recommends ca-certificates curl git zstd \
  && rm -rf /var/lib/apt/lists/*

# The same release and checksum as the sync workflow's secret scan.
RUN curl --fail --silent --show-error --location --output /tmp/gitleaks.tar.gz \
    https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz \
  && echo "551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb  /tmp/gitleaks.tar.gz" | sha256sum --check \
  && tar --extract --gzip --file /tmp/gitleaks.tar.gz --directory /usr/local/bin gitleaks \
  && rm /tmp/gitleaks.tar.gz

RUN corepack enable && corepack prepare pnpm@11.9.0 --activate

WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# The store and caches are dropped in the same layer: node_modules keeps the
# files, and the image does not carry them twice.
RUN pnpm install --frozen-lockfile \
  && rm -rf /root/.local/share/pnpm /root/.cache/pnpm

RUN if [ "${WITH_CHROMIUM}" = "true" ]; then pnpm exec playwright install --with-deps chromium; fi

COPY . .
COPY --from=deployment . ./
COPY --from=publisher run.mjs /publisher/run.mjs

CMD ["node", "/publisher/run.mjs"]
