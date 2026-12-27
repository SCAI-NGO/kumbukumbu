# Installing Kumbu² locally: a guide for agents

You are an AI agent, and your user asked you to get Kumbu² running on their own computer. This guide says what to check, what to do and what to tell them. It is deliberately approximate: commands are shown for a Linux or macOS shell; translate them for the user's system (PowerShell, Docker Desktop on Windows or macOS, Podman with its Compose) and verify each step's result rather than assuming it. Read the whole guide before the first step. For anything it doesn't cover, `README.md` is the reference.

## Scope: local only

This guide sets up **one instance on this computer, reachable from this computer only** (`http://localhost:<port>`). It is a personal second brain with a web app, for one user or a household on one machine.

- Do not expose it: no port bound to anything but `127.0.0.1`, no reverse proxy, no TLS, no tunnel, no port forwarding. Over plain http the only guard is the password, and `compose.yaml` publishes the port on localhost on purpose.
- If the user wants a server, a public address, access from other devices or HTTPS, stop and tell them this guide doesn't cover it. Point them to the README's "Behind Traefik" section (`compose.traefik.yaml`, a DNS record, Let's Encrypt), which a person should set up knowingly.
- claude.ai, Claude Desktop and the Claude mobile apps can't reach a server on localhost: their connectors run on Anthropic's side. Locally, agents connect with an API key (see "Connecting an agent" below).

## What you will end up with

`compose.yaml` starts three containers: `mongo` (MongoDB as a single-node replica set; the data), `kumbu` (the server and the web app, published at `127.0.0.1:${KUMBU_PORT:-8080}`) and `pdf` (a sandboxed sidecar that reads PDFs and images; no network out). Data lives in named Docker volumes, not in the checkout: `mongo-data` (every note, encrypted), `data` (the server's own keys), `models` (the embedding model), `recovery-keys` and `deletions`. Images are the published ones from `ghcr.io/scai-ngo/`; nothing is compiled.

## 1. Check before you change anything

Run these, and stop with a clear message to the user on any failure:

1. **Docker and Compose.** `docker version` (client *and* server: a missing server section means the daemon isn't running; on Docker Desktop, ask the user to start it) and `docker compose version` (Compose v2; the old `docker-compose` v1 is not enough). If Docker isn't installed, say so and point to the official install for their OS; install it yourself only if the user asks you to.
2. **Resources.** About 3 GB of free disk (images, plus the embedding model of about 630 MB downloaded on the first start) and 4 GB of RAM to spare: the server's ceiling is `KUMBU_MEM_LIMIT` (default `4g`).
3. **The checkout.** If you are not in a clone of this repository, clone it: `git clone https://github.com/SCAI-NGO/kumbukumbu.git`. Then switch to the newest release, so that `compose.yaml` matches the published `:latest` images: `git fetch --tags`, then `git checkout` the highest tag `vX.Y.Z` without a suffix (`git tag -l 'v*' | grep -v -- - | sort -V | tail -1`). `master` is the next release in progress and may need settings the published image doesn't know yet.
4. **An install that already exists.** Never overwrite one. Look for: a `.env` in the checkout; containers of the project (`docker compose ps -a`); its volumes (`docker volume ls`, names `<project>_mongo-data` and so on, where the project is the folder's name unless `COMPOSE_PROJECT_NAME` says otherwise). If any exist, this is an update or a repair, not an install: keep `.env` and the volumes, skip to step 3 ("Start"), and ask the user before changing anything in `.env`. **Never run `docker compose down -v`** or remove a volume: the volumes are the user's notes and keys.
5. **The port.** Port 8080 on localhost must be free (`ss -ltn`, `lsof -i :8080`, `netstat -ano` or `Get-NetTCPConnection` on Windows). If it is taken, pick a free one and set `KUMBU_PORT` in step 2.
6. **The Linux kernel (Linux hosts only).** On kernels 6.19 to 7.0.13, MongoDB 8 and 9 refuse to start. If `uname -r` is in that range, set `KUMBU_MONGO_IMAGE=mongo:7.0` in step 2. (Docker Desktop runs its own kernel; there you see it only in the `mongo` container's log, "Linux kernel versions 6.19 and newer has a known incompatibility".)
7. **The processor.** The published images of Kumbu² (`kumbukumbu` and `kumbukumbu-pdf`) are built for x86-64 (amd64) only. Check `docker info --format '{{.Architecture}}'`: `x86_64` is fine. On `aarch64` (arm64), tell the user before you go on: on a Mac with Apple silicon (or Windows on Arm), Docker Desktop runs the images emulated, which works but is slower, search by meaning most of all; on Linux (a Raspberry Pi, an Arm server) they run only with emulation installed (QEMU through binfmt), and without it the containers stop at once with `exec format error`. Don't install emulation unless the user asks you to.
8. **`COMPOSE_FILE`.** If the shell has `COMPOSE_FILE` set (the repository's `.envrc` sets it for direnv users to `compose.yaml:compose.build.yaml`), Compose builds the images from source instead of pulling them: slower, but it works. Run the commands below with `COMPOSE_FILE` unset to use the published images.

## 2. Write `.env`

Create `.env` in the checkout's root, readable by the user only (`chmod 600 .env`). `.env.example` explains every setting; for a local install you need only these, with secrets you generate (never placeholders, never values from this guide):

```sh
# The address the user opens the web app at; the first admin's link is built from it.
KUMBU_PUBLIC_URL=http://localhost:8080
# MongoDB authentication, so that nothing else on this machine can read or change the database.
KUMBU_MONGO_PASSWORD=<openssl rand -hex 32>
# Only if step 1 said so:
# KUMBU_PORT=8081                  # then KUMBU_PUBLIC_URL=http://localhost:8081 as well
# KUMBU_MONGO_IMAGE=mongo:7.0
```

Leave `KUMBU_DEV_TOKEN` unset: without it the server runs with accounts (username, password, recovery key) and seeds nothing, which is what a person installing for themselves wants. Leave the optional features off unless the user asks for one (fetching from the web, import filters, voice, external embedding providers): each has its own section in the README and some need keys of their own.

Create the two folders `compose.yaml` mounts, so Docker doesn't create them owned by root: `mkdir -p vaults legal`.

Store the MongoDB password nowhere else: `.env` is where Compose reads it from. Tell the user it is there (step 5).

## 3. Start

```sh
docker compose pull
docker compose up -d
```

The first start takes a few minutes: `mongo` initialises its replica set and becomes healthy before `kumbu` starts, and the server then downloads the embedding model. Search by meaning ranks by words until the model is loaded; everything else works at once.

## 4. Check that it runs

Wait until these pass, polling every few seconds for up to about five minutes, then judge:

```sh
docker compose ps                                   # mongo: healthy; kumbu and pdf: running (Up), not restarting
curl -fsS http://localhost:8080/healthz             # ok
curl -fsS http://localhost:8080/api/version         # {"version":"X.Y.Z+<commit>"}, the release you checked out
docker compose logs --no-log-prefix kumbu | grep -E '^(fail|crit):'  # nothing
```

On failure, read `docker compose logs kumbu` and `docker compose logs mongo` (the last hundred lines are usually enough). The causes you are most likely to meet: the port is taken (pick another, step 1.5); MongoDB refuses the kernel (step 1.6); a `KUMBU_PUBLIC_URL` that isn't an absolute `http(s)` address without a path; the container restarting at its memory ceiling (raise `KUMBU_MEM_LIMIT`, e.g. `6g`); `exec format error` on an Arm machine without emulation (step 1.7). The server names a wrong setting in its log and refuses to start rather than run misconfigured. Fix the cause, `docker compose up -d` again, check again.

## 5. The first admin

Once it runs, make the link that creates the user's account, the primary admin:

```sh
docker compose exec kumbu kumbu bootstrap-admin
```

It prints a log line or two and then, as its last line, `http://localhost:8080/join#<code>`: a one-time link, valid for 24 hours. Running the command again replaces it; once the admin exists, the command refuses. The link is a credential: give it to the user, don't write it into a file or a log.

## 6. Tell the user

Hand over, in the user's language, plainly:

- **Open the link** (from step 5) in a browser on this computer. It creates their account: they choose a username and a password (at least 12 characters).
- **The recovery key** is shown once, right after that. It is the only way back into their notes if they forget the password: nobody can reset it, not an admin, not you, and without both the notes are gone for good. They should put it in a password manager or print it before they go on.
- **The web app** is at `http://localhost:8080/` (or their port). They sign in there from now on; the link is used up.
- **Where things are:** the settings in `.env` in the checkout (it holds the MongoDB password: keep it), the data in the Docker volumes listed above. Removing the checkout folder doesn't remove the data; `docker compose down -v` does, irrecoverably.
- **Stop and start:** `docker compose stop` and `docker compose up -d` in the checkout. The containers start again with Docker on their own (`restart: unless-stopped`).
- **Update:** back up first (below), then in the checkout, `git fetch --tags`, `git checkout` the newest release tag, then `docker compose pull` and `docker compose up -d`. Release notes are in `CHANGELOG.md`.
- **Back up:** daily, and before every update; history, trash and synced devices don't replace it. The commands to back up and to restore are in the README, "Backup and restore"; copy the files and `.env` to another machine, and try a restore once. A backup opens only with their password or recovery key; without either it is worth nothing.
- **Connecting an agent** (Claude Code and other MCP clients on this computer): in the web app, Settings → Access → **New key**, choose the vaults and rights, copy the key (shown once), then for example:
  `claude mcp add --transport http kumbu http://localhost:8080/mcp --header "Authorization: Bearer <key>"`.
  The agent then starts with `sh tour`.
- **Local only:** say that it is reachable from this computer alone, and that opening it to a network or the internet is a different setup (README, "Behind Traefik"), not a matter of changing the port binding.

If anything in steps 1 to 5 failed and you couldn't fix it, say what failed, what you tried and what the log said, and leave `.env` and the volumes as they are.
