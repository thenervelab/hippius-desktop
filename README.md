# Hippius Drive for desktop

The Hippius app for macOS, Windows and Linux. Pick folders on your computer and
Hippius Drive keeps them in sync with your account. Every file is encrypted on
your computer before it is uploaded.

- **Folder sync** with per-folder pause, exclusions and choosing what syncs
- **Browse everything** in your account, also what is not synced here, with
  previews for pictures, video, PDF, office documents and code
- **Share** files and folders by link, with expiry, passwords and insights, or
  invite people to a whole drive
- **Screen capture**: screenshots and recordings that go straight to your drive
- **Trash, stars, search** and a tray panel for recent files

## Install

Download the latest release for your system from
[hippius.com/desktop-app](https://hippius.com/desktop-app) or from
[GitHub Releases](https://github.com/thenervelab/hippius-desktop/releases/latest).
The user guide is at
[docs.hippius.com](https://docs.hippius.com/use/desktop/getting-started).

## How it is built

| Part | What | Where |
| --- | --- | --- |
| Interface | Next.js 15 (static export), React 19, TypeScript, Tailwind CSS, Radix UI, Jotai, TanStack Query | `app/` |
| Backend | Rust with Tauri 2: sync, encryption, accounts, shares, capture, SQLite | `src-tauri/` |
| System integration | Finder extension and recording helper (Swift), Explorer menu, Linux file manager menus | `macos/`, `windows/`, `linux/` |

Business rules live in Rust. The interface asks for them with Tauri commands
and listens to events; it does not decide them itself.

```
app/
  (pages)/        the pages of the main window
  components/     page-sections/<page>, shared ui/, chat/, capture/, ...
  lib/            hooks, typed Tauri calls (lib/tauri), state, helpers
  capture-*/      the small windows used while capturing the screen
  tray-panel/     the tray's window
src-tauri/src/    the Rust backend
docs/             release process, testing policy, design notes
e2e/              smoke test of the real macOS window
```

## Develop

You need Node.js 22 or newer and pnpm (the version is pinned in `package.json`;
`corepack enable` picks it up). For the desktop app you also need a stable Rust
toolchain and the
[Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your
system.

```bash
git clone https://github.com/thenervelab/hippius-desktop.git
cd hippius-desktop
pnpm install

pnpm dev          # the interface alone, at http://localhost:3000
pnpm tauri:dev    # the desktop app
```

`pnpm dev` is enough for layout work, but without the backend most pages have
no data. `pnpm tauri:dev` also creates `src-tauri/.env` from its template; every
value in it is optional.

The sync engine (`hcfs-client`) is a dependency from a private repository, so
building the Rust backend needs access to it. The interface, its tests and its
type check do not.

## Check your changes

```bash
pnpm typecheck
pnpm lint
pnpm test                     # or: pnpm exec vitest run <path>

cd src-tauri
cargo clippy --all-targets -- -D warnings
cargo test
```

[`docs/testing-policy.md`](docs/testing-policy.md) says which kind of test a
change needs. See [`CONTRIBUTING.md`](CONTRIBUTING.md) before you open a pull
request.

## Build an installer

```bash
pnpm tauri:build              # installers in src-tauri/target/release/bundle
```

On a Mac that build has no screen recording, because the recording helper is
added by the release workflow. This one includes it:

```bash
pnpm build:mac-local                     # staging build for this Mac, DMG on the Desktop
pnpm build:mac-local --channel beta      # staging, beta or production
pnpm build:mac-local --no-dmg            # stop at the signed app
pnpm build:mac-local --dry-run           # only check and print the steps
```

Stop `pnpm tauri:dev` first and have about 18 GB free. The DMG is signed on your
Mac but not notarized, so open the app the first time with a right click and
**Open**. If Capture says Screen Recording is not allowed although it is on in
System Settings, run `tccutil reset ScreenCapture hippius.com` and allow it
again: macOS treats each rebuild as a new app.

Releases are cut from the `staging`, `beta` and `main` branches; see
[`docs/release-channels.md`](docs/release-channels.md).
