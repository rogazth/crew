# Crew

A desktop app for the coding agent CLIs you already pay for: Claude Code, Codex, Grok Build, and opencode.

You run a roster of bots, each with its own chat. They can message each other and keep working on a schedule.

Everything runs on your machine. A Rust daemon holds the bots, the transcripts, and a SQLite store; the Electron app is a client over it. No account, no sync, no keys of ours. You bring the CLIs; they stay logged in the way you already use them.

The app ships for macOS (arm64). Linux is supported in two places: as a remote machine, and as a place to develop and test the app itself. There is no Linux or Windows release of the app.

A workspace can also live on another Linux machine on your Tailscale network. Settings › Machines installs `crewd` there over SSH, and ⌘O opens a folder on it. The window stays on this Mac and talks to that daemon directly. Agent CLIs have to be logged in on the machine that runs them. Ubuntu, with Tailscale, is the supported remote. Windows is not.

## Install and run

You need [Node](https://nodejs.org) 20+, [Rust](https://rustup.rs), and at least one provider CLI on your `PATH`:

| Provider | Binary |
| --- | --- |
| Claude | `claude` |
| Codex | `codex` |
| Grok Build | `grok` |
| opencode | `opencode` |

Then:

```bash
npm install
npm run app
```

`npm run app` builds `crewd` and `crew`, starts Vite and opens the window. The daemon is spawned by the app and its data lives in the Electron user-data directory; closing the app stops it and kills every child process it started.

Use `npm run app` while developing. `open -a Crew` and Spotlight go through LaunchServices, which may open a stale `release/` build or an old Tauri bundle instead of this checkout.

To build the app itself (macOS arm64):

```bash
npm run app:build        # → release/, unpacked and fast
```

## Releasing

Releases are built by GitHub Actions on a macOS runner, so any machine with node, git and push access can cut one:

```bash
npm run release -- patch    # or minor, major, or an exact version like 0.2.0
```

That bumps the version in `package.json`, `package-lock.json`, `Cargo.toml` and `Cargo.lock`, commits `chore: bump the version to X`, tags `vX` and pushes master and the tag together. It refuses on a dirty tree, off master, or behind origin.

The tag starts [`.github/workflows/release.yml`](.github/workflows/release.yml), which runs `scripts/release-publish.mjs`: it builds `Crew-<version>-arm64.zip`, a `latest.json` next to it (version, download url, sha256) and `latest.signed.json` (that manifest and its ed25519 signature), and publishes them to the GitHub release. The job runs in the `release` environment, which only `v*` tags (which only the owner can push) and master reach, and which alone holds the signing key (`UPDATE_SIGNING_KEY`, a PKCS#8 PEM; its public half is in `electron/update-signature.ts`). Keep a copy of that key outside GitHub: without it no installed copy accepts another update. Pushes to master never run it. To retry a tag whose publish failed, run the workflow by hand: `gh workflow run release.yml -f tag=vX`; it replaces the release's files.

## Install and update

Install by unzipping the release zip into `/Applications`:

```bash
ditto -x -k Crew-0.1.0-arm64.zip /Applications
```

From there Crew updates itself. It reads `latest.signed.json` from the newest release fifteen seconds after launch and every six hours, and asks in a dialog; `Crew › Check for Updates…` asks on demand. A manifest whose signature does not verify is refused, and the zip is checked against the manifest's sha256 before anything touches the disk, the bundle is swapped by a detached shell once the app has exited, and the app reopens. A checkout build never updates itself.

The bundle is signed with a Developer ID and notarized by `scripts/sign-mac.cjs`, and runs with the hardened runtime. A build on a Mac without a Developer ID keeps an ad-hoc signature. Locally, the hook signs with the first valid `Developer ID Application` in the keychain and notarizes when `APPLE_KEYCHAIN_PROFILE` names a profile saved with `xcrun notarytool store-credentials`. Releases take the certificate from `MAC_SIGNING_P12` and `MAC_SIGNING_PASSWORD`, and the App Store Connect key from `APPLE_API_KEY` (the .p8's contents), `APPLE_API_KEY_ID` and `APPLE_API_ISSUER`.

## The `crew` command

The app bundle ships a CLI. A Linux machine added under Machines gets it too, as `~/.crew/bin/crew` beside `crewd`.

```bash
crew status                        # is Crew running, and who does it take you for
crew peers                         # the bots and sessions of the workspace you are in
crew send Reviewer "look at the diff on main"
crew sessions start --provider codex --worktree new -- fix the login test   # another CLI on a job
crew sessions start --wait -- what does the billing webhook do?   # and wait for its report
crew processes list                # and start, stop, restart, logs -f, add, edit…
crew tabs snapshot                 # the browser: open, navigate, click, fill, screenshot…
crew --help                        # every group; `crew <group> --help` for its commands
crew completions zsh > ~/.zfunc/_crew
```

From your own shell it speaks as you, in the workspace that holds the current directory (`--workspace` names another). Inside a Crew session it speaks as that session. `--json` prints what the tool answered with. `crew mcp` serves the same tools to an MCP client.

For a checkout, `scripts/crew-dev dev` runs the app from source, `scripts/crew-dev build` builds the bundle, and `scripts/crew-dev cli …` runs the checkout's `crew` against the dev app.

## Development

```bash
npm run check                       # eslint + tsc + vitest + react-doctor
npm run check:quick                 # the same rules by oxlint and TypeScript 7, in seconds: for while you edit, `check` decides
cargo test --workspace
scripts/test-core                   # those of crew-core in parts of 1.4 GB, where the whole takes over 4

node scripts/drive.mjs              # two bots and a message between them, headless
SCENARIO=code node scripts/drive.mjs
SCENARIO=loop node scripts/drive.mjs
SCENARIO=routine node scripts/drive.mjs
node scripts/drive-sessions.mjs     # the session tools on every CLI installed, scenario × provider
npm run app:design                  # the app on a seeded profile of its own (port 1421)
npm run app:design -- --reseed      # wipe that profile and seed it again
npm run app:design -- --missing=grok,opencode     # those CLIs read as not installed
npm run web:design                  # the same profile in a browser, no Electron (takes the same flags)
node scripts/shot.mjs               # a screenshot of the chat; SHOT=routines|history for the others
```

When several agents build and test on one computer, each heavy command goes through `scripts/heavy --mem 3G --max 10m -- cargo build -p crewd` (Linux): it starts when that memory is free beside what the others were promised, one e2e at a time, under a cap of its own, and nothing it started outlives it. `scripts/heavy status` says who runs and who waits, `scripts/heavy stop <id>` ends yours.

`npm run app` runs everything on one computer. To keep the code and the runtime on another machine and only open the native window on a Mac, run `npm run app:host` in that machine's checkout, and on the Mac:

```bash
bash <(ssh <host> cat crew/scripts/app-window.sh) <host>    # crew/ is the checkout there
```

The Mac needs `ssh` and nothing of this repo: Electron's code comes from the host, and Electron itself is downloaded once. Everything on screen is the host's, live. An edit to `src/` reloads the page, one to a crate restarts its crewd, and one to `electron/` reopens the window. The host's crewd stands where the app's own would, so "This Mac" in the window means the host, and opening a file in a Mac app does not work. It keeps its data in `~/.crew-dev`, apart from an installed Crew's. With `npm run app:host -- --installed`, the Crew installed on the host joins the window as a second machine with its real workspaces, so what you do in those is real. It has to listen on an address the Mac can reach, such as its tailnet one.

`npm run app:design` runs next to a regular `npm run app`: it keeps its data in `~/Library/Application Support/Crew Design` and seeds it on first run with five workspaces (git repos, worktrees with diffs, a non-git folder, an empty one), bots and sessions on every provider and in every status, transcripts, routines with run history and open tabs. Statuses stay as seeded (`CREW_KEEP_STATUS`, honoured by debug builds only), so a working or waiting bot can be looked at without a live turn. `--missing=` takes a comma-separated list of providers (`claude`, `codex`, `grok`, `opencode`) that the daemon reports as not installed, to look at the first-run and empty states of Settings and the pickers; it is also debug-only.

`npm run web:design` serves the window to a plain browser against this checkout's own crewd, on the same seeded profile: for a machine with no screen, and for agents, who open the same URL in their own browser. The dev server runs crewd as the app does in dev and carries its socket, so one port is all a browser needs (`dev/daemon.ts`); rebuilding crewd restarts it and reloads the page. It serves on loopback and is opened as `localhost`, since the window needs a secure context (`crypto.randomUUID`, the clipboard) that plain HTTP on another host is not: from another machine, open it in Crew's browser in a workspace on the machine that serves it, whose `localhost` is that machine's, or through `ssh -L`. A linked worktree gets a profile of its own inside it and a port worked out from its path, so several checkouts run side by side, each on its own code, and a URL survives a restart; where one serves is printed and kept in `<profile>/web.json` while it runs. What only Electron main does is absent there (the user's browser tabs, files as pages, native notifications, updates, remote machines): `npm run e2e` covers those, running the real app under Xvfb on Linux. `scripts/shot.mjs` screenshots through `web:design` on a throwaway profile.

`scripts/drive.mjs` defaults to opencode's free models, which need no credentials, so it runs on a machine with nothing logged in.

Protocol types live in `crates/crew-protocol` and generate `src/lib/protocol.ts`, so a message is defined once. `npm run protocol` regenerates them.

## Docs

[Architecture](docs/ARCHITECTURE.md) — how the window, the daemon, and the CLIs fit together.

## Guidelines

Convention over configuration. One process, one repo, one way. A majestic monolith.

- Name things after the product (`Bot`, `Turn`, `Memory`), not after patterns (`BotService`).
- Prefer many small files over a catch-all `services/` folder.
- Extract a layer when it hurts, not on day one.
- A new feature copies an existing one. If you have to invent a folder, the feature is not shaped yet.
- Every behaviour gets a test. `lib/` in TypeScript, `#[cfg(test)]` in Rust.

## License

[MIT](LICENSE)
