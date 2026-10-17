# The dashboard, and the PDF renderer it carries.
#
# Both need a real Chromium: a PDF is made by printing HTML with headless Chrome,
# and the dashboard renders one on demand when a record has no PDF beside it. The
# base image is the Playwright build, so Chromium and its system libraries match
# the version `playwright-core` expects instead of drifting with the distro.
#
# Build from the repository root:
#
#   docker build -f docker/Dockerfile -t invoicer-ui .

FROM mcr.microsoft.com/playwright:v1.64.1-noble

ENV NODE_ENV=production \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    INVOICER_HOST=0.0.0.0 \
    INVOICER_PORT=3000

WORKDIR /app

# Dependencies first, so editing the source rebuilds only the copy below.
# --ignore-scripts: esbuild ships its binary as a platform package, so nothing
# here needs a postinstall, and skipping them keeps the build deterministic.
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

# The engine. `tsx` (a devDependency, installed above) runs the TypeScript
# directly: there is no build step to keep in sync with the source.
COPY tsconfig.json ./
COPY src ./src

# Run as the unprivileged user the image already provides, so Chromium keeps its
# sandbox. The data repo is mounted read-only — this process never writes to it.
USER pwuser

EXPOSE 3000
CMD ["node", "--import", "tsx", "src/cli/ui.ts"]
