# Contributing

Bug reports and pull requests are welcome.

## Report a bug

Open an issue with your system, the app version (shown in the app's menu) and
the steps that lead to it. Please do not attach your recovery seed, access key
or password to anything, and report a security problem privately through
**Security > Report a vulnerability** on GitHub instead of an issue.

## Send a change

1. Branch from `staging` and open the pull request against `staging`. Work moves
   from there to `beta` and then to `main`.
2. Keep it to one thing. A refactor and a feature are two pull requests.
3. Run `pnpm typecheck`, `pnpm lint` and `pnpm test`; for Rust,
   `cargo clippy --all-targets -- -D warnings` and `cargo test`.
4. Add a test that fails without your change, in the lowest layer that can show
   the problem ([`docs/testing-policy.md`](docs/testing-policy.md)).
5. If people will notice the change, add a line to `[Unreleased]` in
   [`CHANGELOG.md`](CHANGELOG.md), in words a user understands.

## Code

- **Rust decides, TypeScript shows.** Rules, storage, network calls and
  encryption belong in `src-tauri/`. A view that needs one gets a command.
- **Tauri calls are wrapped.** Commands are called from `app/lib/tauri` or a
  hook, with typed arguments and results. Events are followed with
  `onTauriEvent` or `registerTauriListeners`, which clean up safely.
- **Errors are objects.** Commands fail with `{ kind, message }`. Show
  `errorMessage(error)` from `app/lib/utils/errorUtils.ts` and decide by `kind`,
  never by the wording.
- **Use the design tokens** in `app/globals.css` and `tailwind.config.ts`
  (`drive-*` colours, `z-*` layers) and the parts in `app/components/ui`. Every
  screen works in light and dark.
- **Comments explain the code as it is**: what would surprise a reader and why
  it is so. History belongs in the commit message.

`CLAUDE.md` and `.claude/rules/` hold the detailed notes on each subsystem. They
are written for coding agents and useful to people too.
