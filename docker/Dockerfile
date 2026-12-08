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
#
# NODE_ENV=production is load-bearing here: it is what makes npm ci leave the dev
# dependencies out, which is the point of a production image. Anything the service
# needs at run time must therefore be a real dependency — including `tsx` below,
# which is why it sits in `dependencies` and not `devDependencies`.
#
# --ignore-scripts: esbuild ships its binary as a platform package, so nothing
# here needs a postinstall, and skipping them keeps the build deterministic.
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

# The engine. `tsx` runs the TypeScript directly — there is no build step to keep
# in sync with the source — which makes it a runtime dependency of this image, not
# a development tool. Installing it as the latter produces an image that builds
# perfectly and dies on `Cannot find package 'tsx'` the moment it starts.
COPY tsconfig.json tung-logo-256px-black.png invoicer-logo.png ./
COPY src ./src

# Run as the unprivileged user the image already provides, so Chromium keeps its
# sandbox. The data repo is mounted read-only — this process never writes to it.
USER pwuser

EXPOSE 3000
CMD ["node", "--import", "tsx", "src/cli/ui.ts"]
