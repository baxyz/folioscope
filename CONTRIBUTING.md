# Contributing to Folioscope

Thank you for your interest. Bug reports, design files to test with, documentation and code are
all welcome. This page says how to work in this repository; the
[code of conduct](https://github.com/baxyz/.github/blob/main/CODE_OF_CONDUCT.md) is the one shared
by the baxyz repositories.

## Ways to help

- **Report a prototype that plays wrong.** Open a
  [bug report](https://github.com/baxyz/folioscope/issues/new?template=bug_report.yml) with the
  format, the design tool and its version, and what differs from the tool's own player. Attach the
  file only if you may publish it: an issue is public.
- **Share a design file.** Most of what is left on the
  [Roadmap](https://folioscope.baxyz.dev/roadmap) waits for a file made in the real tool. A file
  under a free licence (CC BY 4.0 or CC0) can join `fixtures/<format>/`, with its licence next to
  it.
- **Check an "unverified" feature.** These are tested on generated files only. Open the fixture in
  the design tool, compare with what Folioscope plays, and say what you saw in an issue.
- **Take a feature from the Roadmap.** It is generated from
  [`apps/site/data/features.ts`](apps/site/data/features.ts), where each feature left to do says
  what it needs.
- **Report a vulnerability** privately: see [SECURITY.md](SECURITY.md).

For anything larger than a fix, open an issue first, so that the approach is agreed before you
write the code.

## Setup

You need:

- **Node.js 26** (the version in `.node-version`) and **pnpm**, in the version pinned by the
  `packageManager` field of `package.json` (`corepack enable` installs it);
- **Rust**, through [rustup](https://rustup.rs): it installs the toolchain pinned in
  `rust-toolchain.toml` on the first `cargo` command.

```bash
git clone https://github.com/baxyz/folioscope.git
cd folioscope
pnpm install
```

Some tasks need more:

| Task                                         | Needs                                                                      |
| -------------------------------------------- | -------------------------------------------------------------------------- |
| `build:wasm` (Vite plugin tests, end to end) | `cargo install wasm-bindgen-cli --version 0.2.129 --locked`                |
| `cargo nextest`, `cargo deny`                | `cargo install cargo-nextest cargo-deny --locked`                          |
| `test:e2e`, `test:e2e:webkit`, `test:budget` | `pnpm --filter folioscope exec playwright install firefox chromium webkit` |

The [baxyz/kyber](https://github.com/baxyz/kyber) devcontainer has all of it installed.

Working on the player alone needs no Rust: the unit tests run without the WebAssembly bake, and
the tests of the Vite plugin are skipped while it is not built.

## Commands

`vp` is [Vite+](https://viteplus.dev), the toolchain of the TypeScript side (formatter, linter,
type checker, test runner, bundler). It is a dependency of the repository: `pnpm exec vp` runs it
without a global install.

```bash
# TypeScript
pnpm exec vp check                                   # format, lint, type check (Oxfmt, Oxlint, tsgo)
pnpm exec vp check --fix                             # the same, fixing what it can
pnpm exec vp run -r test                             # Vitest in every package
pnpm exec vp run -r build                            # build every package

# Rust
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo nextest run --workspace --no-tests=pass        # or: cargo test --workspace
cargo deny check                                     # licences and advisories of the dependencies

# The command-line tool
cargo run -p folioscope -- inspect <file>            # pages, frames, flows and links of any format
cargo run -p folioscope -- bake <file> <out.folio> [--fonts <file or folder>]
cargo run -p folioscope -- render <file.fig> <node-id> <out.png> [scale]
cargo run -p folioscope -- fonts <folder>            # writes the folioscope-fonts.json manifest

# WebAssembly, end to end, site
pnpm --filter folioscope build:wasm                  # the bake as WebAssembly, for folioscope/vite
pnpm --filter folioscope test:e2e                    # bakes the fixtures and plays them in Firefox
pnpm --filter folioscope test:e2e:webkit             # the same in WebKit, Safari's engine
pnpm --filter folioscope test:budget                 # first frame under 1 s on throttled 4G
pnpm run build                                       # the player package, then the site
pnpm --filter @folioscope/site dev                   # the site on http://localhost:4323
pnpm --filter @folioscope/fixtures-tools generate    # rewrite fixtures/ from tools/fixtures
pnpm --filter @folioscope/site bake-demos            # re-bake the site's demos
```

## Finding your way

| You want to change                        | Look at                                                   |
| ----------------------------------------- | --------------------------------------------------------- |
| How a format is read                      | `crates/folioscope/src/{figma,sketch,xd,penpot}/`         |
| How a format is drawn                     | `crates/folioscope/src/bake/`                             |
| What the browser plays, the element's API | `packages/folioscope/src/`                                |
| The Vite plugin                           | `packages/folioscope/src/vite/`                           |
| The website                               | `apps/site/`                                              |
| A test file                               | `tools/fixtures/src/` (the generators behind `fixtures/`) |

Read [docs/architecture.md](docs/architecture.md) first: the pipeline, and why it is built this
way. The specifications in [docs/spec/](docs/spec/) say what the code does and must keep doing;
the `docs/format-*.md` notes say what is known of each design format; and
[docs/development.md](docs/development.md) covers the stack, the tests and publishing.

## Making a change

- **Test it.** A feature or a fix comes with a test: a Rust test for reading and drawing, Vitest
  for the runtime and the Vite plugin, an end-to-end scenario for what happens in the browser.
- **Fixtures are generated.** Edit the generator in `tools/fixtures/src/`, run `generate`, and
  commit both; a fixture edited by hand is overwritten by the next run. When a fixture or the bake
  changes, run `bake-demos` too: CI fails when the site's demos are out of date.
- **Keep the feature list true.** `apps/site/data/features.ts` holds the status of every feature,
  per format, and names the test that proves it; update it in the same pull request.
- **Keep the specifications true.** When behaviour described in `docs/spec/` changes, change the
  specification in the same pull request.
- **A design file is untrusted input.** Nothing of it may run, be read from the machine, or panic
  the bake: see [SECURITY.md](SECURITY.md) and `crates/folioscope/tests/untrusted.rs`, and add a
  test there when you read something new from a file.
- **Dependencies** must be MIT, Apache-2.0, BSD or LGPL-3.0 (`cargo deny` checks the Rust side).
  Generic helpers come from [helpers4](https://helpers4.dev) where it has them. Credit a project
  whose work you draw on in `NOTICE`.
- **Every source file starts with** `// SPDX-License-Identifier: AGPL-3.0-or-later`.
- **Never commit a third-party design file** that is not under a free licence: keep it in the
  git-ignored `fixtures/external/<format>/`, where the tests that read real files look for it.

## Commits

[Conventional Commits](https://www.conventionalcommits.org) with one
[gitmoji](https://gitmoji.dev) between the colon and the description:

```text
fix(player): 🐛 close an overlay on a click outside
feat(bake): ✨ draw inner shadows of sketch files
docs(docs): 📝 describe the font matching rules
```

- The description is in English, lowercase, imperative, at most 72 characters, with no final
  period.
- The scope is one of [`scopes.json`](scopes.json): `core` (importers and the IR), `bake`, `wasm`,
  `cli`, `player`, `vite`, `site`, `playground`, `fixtures`, `build`, `test`, `docs`, `deps`,
  `ci`, `ai`.
- The emoji of each type is listed in
  [the shared convention](https://github.com/baxyz/kyber/blob/main/commit-convention.json).

The changelog and the version number are generated from the commits: a `feat` or a `fix` message
is read by users, so write what changes for them. One commit per subject; pull requests are merged
by rebase, so each commit lands on `main` as it is.

## Pull requests

1. Fork, and branch from `main`.
2. Before you push, run what CI runs for the side you touched: `pnpm exec vp check` and
   `pnpm exec vp run -r test`; `cargo fmt --all --check`, `cargo clippy --workspace --all-targets
   -- -D warnings` and `cargo test --workspace`.
3. For a change users will notice, add a sentence under `## [Unreleased]` in `CHANGELOG.md`. Leave
   the version numbers alone: the release workflow writes them.
4. Open the pull request against `main` and say what it changes and how you tested it.

## Licence

Folioscope is under the [AGPL-3.0-or-later](LICENSE). By contributing, you agree that your
contribution is published under the same licence.
