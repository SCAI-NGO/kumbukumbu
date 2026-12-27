# Base images by digest, so a re-tagged image can't change what is built; the tag before the digest says which
# image it is and is what Dependabot follows (.github/dependabot.yml) when it proposes a new digest.
# node:26-slim
FROM node:26-slim@sha256:e4db4c914bf8ad241bd24804fc25d272d89bad97e68cdc8a1414862790a02c39 AS web
WORKDIR /src
# The pnpm workspace (pnpm-workspace.yaml): the web app and the Eidolon core it builds on, with one lockfile.
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY web/package.json web/
COPY packages/eidolon-core/package.json packages/eidolon-core/
# Node 25+ ships no corepack, so pnpm comes from npm, at the version package.json's packageManager names.
RUN npm install -g pnpm@10.32.1 && pnpm install --frozen-lockfile
COPY packages packages
COPY web web
# The example vault, which the web app ships as a ZIP (vite.config.ts).
COPY examples examples
# One version for the app and the server (set by the release workflow, .github/workflows/docker.yml): the web app
# compares its own with the server's X-Kumbu-Version and reloads into a newer one. 0.0.0-dev turns that off.
ARG VERSION=0.0.0-dev
ARG GIT_SHA=""
RUN KUMBU_VERSION="$VERSION" KUMBU_GIT_SHA="$GIT_SHA" pnpm -C web build

# Deno, which runs the import filters' Pyodide on the server, one sandboxed process per run (ADR 0087).
# denoland/deno:bin-2.9.8
FROM denoland/deno:bin-2.9.10@sha256:dcadea25f8b10026c9242f00d966e51563ef3adaee5d25cc9d2ae416835980c6 AS deno

# mcr.microsoft.com/dotnet/sdk:11.0-resolute
FROM mcr.microsoft.com/dotnet/sdk:11.0-resolute@sha256:6a14ece77c00a311b43289dd63ba7ae5aec70242374648fb9c32e629a1434f7d AS build
WORKDIR /src
COPY . .
# The web app is served from the server's wwwroot.
COPY --from=web /src/web/dist src/Kumbu.Server/wwwroot
# The same version as the web stage's, so app and server agree: the SDK makes the informational version
# "$VERSION+$GIT_SHA" (BuildVersion.cs), just "$VERSION" without a commit (no .git in the build context).
ARG VERSION=0.0.0-dev
ARG GIT_SHA=""
# Locked: exactly the packages in packages.lock.json, or the build fails.
RUN dotnet restore src/Kumbu.Server --locked-mode && \
    dotnet publish src/Kumbu.Server -c Release -o /app --no-restore -p:Version="$VERSION" -p:SourceRevisionId="$GIT_SHA"

# mcr.microsoft.com/dotnet/aspnet:11.0-resolute: Ubuntu 26.04 with OpenSSL 3.5, which ML-KEM needs (ADR 0149); the plain
# 10.0 tags were Ubuntu 24.04 with OpenSSL 3.0, on which the server refuses to start; resolute keeps the OS explicit.
FROM mcr.microsoft.com/dotnet/aspnet:11.0-resolute@sha256:ec42ae2b180bd5ac1bb71d9aa746edacde13428a75ebc4d859917742a63edc30
ARG VERSION=0.0.0-dev
ARG GIT_SHA=""
ARG BUILT_AT=""
WORKDIR /app
COPY --from=build /app .
COPY --from=build /src/LICENSE /src/THIRD-PARTY-NOTICES.md ./
COPY --from=deno /deno /usr/local/bin/deno
# Version marker: set by the release workflow (.github/workflows/docker.yml), `0.0.0-dev` in local builds.
RUN printf '%s\n' "$VERSION ($GIT_SHA, $BUILT_AT)" > /app/VERSION
# The import filters' Pyodide (numpy, pandas, scipy) is the web app's, one copy of it in the image (ADR 0108).
RUN set -- /app/wwwroot/assets/pyodide-*/ && test "$#" -eq 1 && test -f "$1/pyodide.mjs" && ln -s "${1%/}" /app/pyodide
ENV ASPNETCORE_URLS=http://+:8080
EXPOSE 8080
# Owned by the app user, so the named volumes mounted here start out writable for it.
RUN mkdir -p /recovery /deletions /models /data && chown app:app /recovery /deletions /models /data && chmod 700 /recovery /deletions
# `docker compose exec kumbu kumbu bootstrap-admin`: commands run through the same binary and configuration.
RUN printf '#!/bin/sh\nexec dotnet /app/Kumbu.Server.dll "$@"\n' > /usr/local/bin/kumbu && chmod 755 /usr/local/bin/kumbu
USER app
ENTRYPOINT ["dotnet", "Kumbu.Server.dll"]
