# Contributing to SkillManager

[Deutsche Version](CONTRIBUTING.de.md)

Bug reports, missing agents, translations and code are all welcome. This page explains how to build the app, run the checks and send a pull request.

## Before you start

- **Found a security problem?** Please do not open a public issue. Follow [SECURITY.md](SECURITY.md) instead.
- **Found a bug or a missing agent?** Open an issue with the matching template, so the details needed to reproduce it are there from the start.
- **Planning a bigger change?** Open an issue first and describe what you want to change and why. That avoids work on something that does not fit.
- **Please follow the [code of conduct](CODE_OF_CONDUCT.md)** in issues, pull requests and everywhere else in the project.

## Set up the project

You need [Node.js](https://nodejs.org) 22.12 or newer and Git.

```bash
git clone https://github.com/<your-name>/SkillManager.git
```

Downloads your fork of the repository (fork it on GitHub first, then replace `<your-name>`).

```bash
cd SkillManager
npm install
```

Changes into the project folder and installs the dependencies, including Electron.

```bash
npm run dev
```

Starts the app. Changes to the interface appear right away; after changes in `src/main` or `src/preload`, stop the command with Ctrl+C and start it again.

SkillSpector is only needed if you want to run real scans. The [README](README.md#set-up-skillspector) explains how to install it.

### Testing with other skills

Two environment variables keep your own setup out of the way:

- `SKILLMANAGER_HOME` makes the app look for skills below another folder instead of your home folder.
- `SKILLMANAGER_USER_DATA` stores settings and scan results in another folder.

```bash
SKILLMANAGER_HOME=/tmp/demo-home SKILLMANAGER_USER_DATA=/tmp/demo-data npm run dev
```

Starts the app with `/tmp/demo-home` as home folder and `/tmp/demo-data` for its data (macOS and Linux; in PowerShell set the variables with `$env:SKILLMANAGER_HOME="..."` first).

## Project layout

| Folder | What is in it |
| --- | --- |
| `src/main` | Electron main process: finding skills (`discovery`), running SkillSpector (`skillspector`), settings and results (`store.ts`), IPC |
| `src/preload` | The small, typed bridge between the main process and the interface |
| `src/renderer` | The interface (React): pages, components, styles, translations (`src/renderer/src/i18n`) |
| `src/shared` | Code used by both sides: agent list, types, own checks (`checks`), verdict, filters, search, export, report parsing |
| `tests` | Unit tests (Vitest) |
| `e2e` | End-to-end tests (Playwright), which start the real app with a fake SkillSpector |
| `ai` | The tool that trains the AI model, a Python program of its own with [its own guide](ai/README.md) |
| `resources` | The AI model that comes with the app, made [with that tool](ai/README.md#the-model-that-comes-with-the-app) |
| `docs/design.md` | The design and the reasons behind it |

## Run the checks

These are the same checks that run on GitHub for every pull request, on macOS, Windows and Linux.

```bash
npm run typecheck
```

Checks the TypeScript types of the main process and the interface.

```bash
npm test
```

Runs the unit tests. One test calls a real SkillSpector installation; set `SKIP_REAL_SKILLSPECTOR=1` to skip it if you have none.

```bash
npm run test:e2e
```

Builds the app and runs the end-to-end tests. On Linux without a display, put `xvfb-run -a` in front of the command.

## Common changes

### Adding an agent or fixing a path

Agents and their skill folders are listed in [`src/shared/agents.ts`](src/shared/agents.ts). Each entry has the folders in the user's home (`global`) and the folders inside a project (`project`). Write paths with `~` and `/`; the app converts them for each system.

Please add a link to the agent's documentation that shows the folder, in the pull request or as a comment next to the entry. Then run `npm test`: `tests/agents.test.ts` checks that ids are unique and the paths are written correctly.

### Correcting a verdict or adding a check

If a harmless skill is flagged or a harmful one is not, open a bug report and say which skill it is and where it comes from.

SkillManager's own checks are in [`src/shared/checks`](src/shared/checks): `code.ts` for commands and scripts, `prose.ts` for instructions in text, `hidden.ts` for hidden comments and characters. What the SkillSpector rules count for is in [`src/shared/verdict.ts`](src/shared/verdict.ts). The [design](docs/design.md) explains the levels and points.

- Add two samples to `tests/checks.test.ts`: something harmful that the rule must find, and a harmless look-alike that it must leave alone. Write them yourself; please do not copy real malware into the repository.
- Choose the lowest level that fits. A clear sign turns a skill red on its own.
- Raise `CHECKS_VERSION` in `src/shared/checks/index.ts`, so that the app checks saved results again.

### Changing or translating text

All interface text lives in `src/renderer/src/i18n`. `en.ts` is the reference; `de.ts` and `fr.ts` must have the same keys, which TypeScript checks. A key ending in `_one` holds the singular form and is used when the count is 1 (for example `n.skills_one`).

When you change text, change it in all three files. If you are not sure about the German or French wording, write it in English in `de.ts` or `fr.ts` and say so in the pull request.

Adding a language currently touches several files: a new dictionary next to `en.ts`, the list in `i18n/index.ts`, the `Lang` type and `resolveLang` in `i18n/lang.ts`, `LanguageSetting` in `src/shared/types.ts`, the allowed values in `src/shared/settings.ts` and the language menu in `src/renderer/src/pages/Settings.tsx`. Open an issue with the translation template first, so the work is not done twice.

### Code style

There is no formatter configured. Follow the style of the surrounding code: two spaces, single quotes, no semicolons, small functions with a comment where the reason is not obvious. Keep user-facing text short and plain.

## Send a pull request

1. Create a branch from `main` in your fork, for example `add-agent-foo` or `fix-windows-path`.
2. Keep the pull request to one topic. Several small pull requests are easier to review than one large one.
3. Add or update tests for changed behavior.
4. If you change something users see, update both READMEs (`README.md` and `README.de.md`) and add a screenshot to the pull request.
5. Run `npm run typecheck`, `npm test` and, for interface changes, `npm run test:e2e`.
6. Open the pull request against `main` and fill in the template.

Write commit messages as a short summary line in the imperative ("Add Foo agent", "Fix trash on Windows"), followed by a blank line and the reason if it is not obvious.

By sending a pull request you agree that your contribution is published under the [MIT license](LICENSE) of this project.

## Building installers

```bash
npm run dist:mac
```

Builds the macOS installers into `release/`. Use `dist:win` for Windows and `dist:linux` for Linux. Each system's installers are best built on that system; the Windows setup can only be built on Linux or macOS if Wine is installed.

Releases are built by the "Release" workflow on GitHub; the README explains how to start it.
