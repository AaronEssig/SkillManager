# SkillManager

**See every AI agent skill installed on your computer, search and filter them, and check them for security problems with [NVIDIA SkillSpector](https://github.com/NVIDIA/SkillSpector).**

SkillManager is a desktop app for macOS and Windows (Linux works too). It finds the `SKILL.md` skills of Claude Code, Codex, Gemini CLI, Cursor, GitHub Copilot, OpenCode and many other agents, shows them in one list and checks them with one click: with SkillSpector and with its own checks. Every verdict names its reasons.

[Deutsche Version](README.de.md)

![SkillManager scans ten skills with SkillSpector, filters the risky one, shows the reasons for its verdict and searches the skill texts](docs/demo.gif)

## Features

- **One list for all agents.** Skills from user folders, plugins, your project folders and any other folder you add. Skills reached through several folders or links, and identical copies installed for several agents, appear once with all their folders.
- **Search** across names, descriptions, the full `SKILL.md` text, paths, plugins and allowed tools.
- **Filters that combine:** verdict, signs found, agent, installed as (user / project / plugin / custom), plugin, SkillSpector's worst finding, score and category, contains scripts, format problems, duplicate names, changed since the last scan. Quick filters for the common cases.
- **Security scans with SkillSpector** for one skill, a selection, the filtered list or everything, several in parallel. Results are saved and marked when a skill changes after its scan.
- **A verdict with reasons.** SkillSpector's score also rises for things that useful skills do, such as reading an API key or calling a server. SkillManager therefore reads every text file of a skill itself and combines what it finds with those SkillSpector rules that tell harmful skills from harmless ones. The Security tab lists each reason with file and line, and how much it counts. SkillSpector's own score stays visible, and a setting shows its verdict alone.
- **Files nobody could read are shown separately.** SkillManager also reads large text files that SkillSpector only reads in part. What remains, such as compiled programs, does not count as a risk, but the skill is marked *Partly inspected* and the files are listed. You can mark a file as reviewed; the mark ends when the file changes.
- **An AI model is included.** It reads the texts of the skills and finds harmful ones that fixed rules miss. It runs on your computer only, and you can switch it off. You can also train a stronger one yourself: the tool for that is in this repository and gets by with less than 5 GB of memory and no graphics card.
- **Findings you can act on:** for every SkillSpector finding the severity, location (file and line), why it matters, how to fix it, the code, and the full JSON report.
- **Format check** against the [Agent Skills specification](https://agentskills.io) (frontmatter, name, description).
- **Skill details:** description, agents, folders, plugin, license, allowed tools, rendered and raw `SKILL.md`, and a file viewer. Files are only displayed, never run.
- **Export** the list with verdicts, their reasons, all folders and the inspection coverage as JSON, CSV or Markdown.
- **Actions:** show in folder, open `SKILL.md` in your editor, copy the path, move a skill to the trash (with confirmation).
- English, German and French, light and dark theme.

![The reasons for the verdict on a risky skill](docs/screenshots/security.png)

## Supported agents

Claude Code (skills and plugins), shared `~/.agents/skills`, OpenAI Codex, Gemini CLI, Antigravity, Cursor, GitHub Copilot, OpenCode, Kiro, Pi, Factory Droid, Continue, OpenClaw, Hermes Agent, Trae, CodeBuddy, Cortex Code, IBM Bob, AiderDesk, Kode, Lingma and Neovate. Every folder can be switched off in the settings, and you can add your own folders.

The folder list follows the agents' documentation and the agent table of the open-source [`skills` CLI](https://github.com/vercel-labs/skills). If an agent is missing or a path is wrong, please open an issue.

## Install

Download the installer for your system from the [releases page](https://github.com/AaronEssig/SkillManager/releases):

- **macOS:** `SkillManager-<version>-mac-arm64.dmg` (Apple Silicon) or `-x64.dmg` (Intel).
- **Windows:** `SkillManager-<version>-win-x64-setup.exe` (installer) or `-portable.exe` (no installation).
- **Linux:** `SkillManager-<version>-linux-x86_64.AppImage`.

### Opening the app the first time

The builds are not signed with a developer certificate yet, so macOS and Windows warn you before the first start. The warning is about the missing signature, not about anything found in the app. Download SkillManager only from the releases page above.

**macOS 15 (Sequoia) and newer**

1. Drag SkillManager into the Applications folder and open it. macOS says it could not check the app for malware; click *Done*.
2. Open *System Settings* → *Privacy & Security* and scroll down to *Security*.
3. Next to "SkillManager was blocked to protect your Mac", click *Open Anyway* and confirm with your password or Touch ID.
4. Click *Open Anyway* once more. From then on the app starts normally.

**macOS 14 (Sonoma) and older:** in the Applications folder, right-click (or Control-click) SkillManager, choose *Open* and confirm with *Open*.

If macOS says the app "is damaged and can't be opened", that is also caused by the missing signature. Run this in Terminal, then open the app again:

```bash
xattr -dr com.apple.quarantine /Applications/SkillManager.app
```

This removes the "downloaded from the internet" mark from the app, so Gatekeeper no longer blocks it.

**Windows**

1. If your browser warns that the file is not commonly downloaded, keep it. In Edge: *...* → *Keep* → *Show more* → *Keep anyway*.
2. When SmartScreen shows "Windows protected your PC", click *More info*, then *Run anyway*. This is needed once for each downloaded file.

**Linux:** make the AppImage executable (`chmod +x SkillManager-*.AppImage`, or in the file's properties) and start it.

## Set up SkillSpector

SkillManager does not include SkillSpector. Install it once; the app then finds it automatically (or you choose the program in the settings). SkillSpector needs Python 3.13.

With [uv](https://docs.astral.sh/uv/getting-started/installation/) (recommended):

```bash
uv tool install --python 3.13 skillspector
```

This installs SkillSpector as a standalone command in its own environment; uv downloads Python 3.13 if you do not have it.

Or with [pipx](https://pipx.pypa.io/):

```bash
pipx install --python python3.13 skillspector
```

This does the same with pipx, using a Python 3.13 that is already installed.

Then click *Check again* in SkillManager.

### Static and LLM analysis

- **Static analysis** (default) runs on your computer and needs no account. SkillSpector looks up the names and versions of the skill's dependencies on [OSV.dev](https://osv.dev); set an offline OSV database folder in the settings to avoid that.
- **Static + LLM analysis** adds a semantic review by a language model. The skill's files are sent to the provider you choose (NVIDIA Build, Anthropic, OpenAI, Azure OpenAI, Gemini on Google Cloud, AWS Bedrock, MiniMax, a local Ollama, any OpenAI-compatible endpoint, or a locally signed-in Claude, Gemini or OpenCode CLI). API keys are stored with your operating system's secure storage and are only passed to the scan process.

## The AI model

Some harmful skills contain nothing that fixed rules recognise as an attack. The app therefore comes with a small AI model that reads the texts of the skills. Of 55 such skills from a public collection, it finds 35. This has its price: a scan takes longer, on our test computer about ten seconds per skill, and about one in five harmless skills is reported by mistake. Under *Settings* → *AI model* you can switch it off.

A model that you train yourself is stronger: in the same measurement, it found all 55. We cannot include it, because it also learns from a collection that may only be used for non-commercial purposes. You train it on your own computer:

```bash
cd ai
uv run skillmanager-ai train
```

The first command goes to the folder of the tool (in a copy of this repository), the second one loads the training data, trains the model and measures how good it is. After that, choose the finished file in SkillManager under *Settings* → *AI model*. It takes the place of the included one.

[The guide](ai/README.md) explains every step, what the two models can and cannot do, and how to teach yours skills of your own.

## How reliable is the verdict?

No automatic check finds everything, and none is always right.

We measured with skills that the AI models have not learned from. The table says how many of them got the verdict *Nothing suspicious*. For harmful skills, fewer is better; for harmless ones, more.

| Skills | Without an AI model | With the included one | With one you train yourself |
| --- | --- | --- | --- |
| 589 harmful ones from the collection SkillTrustBench | 55 (9.3 %) | **20 (3.4 %)** | 0 |
| 460 harmless ones from the same collection | 440 (95.7 %) | **372 (80.9 %)** | 404 (87.8 %) |
| 143 harmless ones by Anthropic, Hugging Face, OpenAI, Trail of Bits and Vercel | 141 (98.6 %) | **123 (86.0 %)** | 121 (84.6 %) |

- **Harmless skills** that only the AI model reports are marked as *Caution*, never as *Do not install*. It is strict on purpose: a false alarm costs you a few minutes, an attack that gets through perhaps your passwords.
- **Harmful skills** still get through, so this is no guarantee. Of the skills that the directory ClawHub itself accuses of harm or deception, more than one in three stayed undetected even with an AI model. Look at the reasons in the Security tab, use SkillSpector's LLM analysis as a second opinion, and only install skills from sources you trust.

[What we measured, what is not found and how to repeat it](docs/accuracy.md)

## Privacy and safety

- SkillManager reads skill folders; it never runs a skill's scripts. Its own checks work offline.
- `SKILL.md` is rendered without HTML, remote images are not loaded and links open in your browser.
- Nothing leaves your computer except what SkillSpector sends during a scan (see above). The AI model, too, computes on your computer only.
- Skills are only moved to the trash after you confirm, and plugin skills cannot be removed this way (uninstall the plugin instead).
- Settings and scan results are stored in the app's user data folder, shown in the settings.

## Legal notes

- SkillManager is open source under the [MIT license](LICENSE).
- [NVIDIA SkillSpector](https://github.com/NVIDIA/SkillSpector) is open source under the Apache-2.0 license. SkillManager does not contain or redistribute it; it runs the copy you install yourself.
- SkillManager is an independent project. It is not affiliated with, endorsed by or sponsored by NVIDIA. NVIDIA and SkillSpector are trademarks of NVIDIA Corporation and are used here only to name the tool SkillManager works with. The same applies to the names of the agents listed above.
- The included AI model has only learned from collections that allow any use, also commercial use. Whoever passes it on, alone or as part of the app, has to say what it learned from. The text for that is in [ai/NOTICE.md](ai/NOTICE.md), and in the app as `licenses/ai-model.md`.
- A model that you train yourself also learns from a collection that may only be used for non-commercial purposes, so the same applies to that model. With the option `--free`, it leaves this collection out. [The guide](ai/README.md#data-and-licenses) names all collections.
- The app contains open-source libraries. Their licenses are in the program folder under `resources/licenses` (macOS: `SkillManager.app/Contents/Resources/licenses`).
- All verdicts are automated estimates. "Nothing suspicious" means that no sign of harm was found; it is not a guarantee. Only install skills from sources you trust.

## Development

Bug reports, missing agents, translations and pull requests are welcome; [CONTRIBUTING.md](CONTRIBUTING.md) explains how. You need Node.js 22.12 or newer.

```bash
npm install
```

Installs the dependencies, including Electron.

```bash
npm run dev
```

Starts the app with live reload.

```bash
npm test
```

Runs the unit tests. Set `SKIP_REAL_SKILLSPECTOR=1` to skip the test that calls a real SkillSpector installation.

```bash
npm run test:e2e
```

Builds the app and runs the end-to-end tests with Playwright (on Linux without a display, prefix the command with `xvfb-run -a`).

```bash
npm run typecheck
```

Checks the TypeScript types.

```bash
npm run dist:mac
```

Builds the macOS installers into `release/`. Use `dist:win` for Windows and `dist:linux` for Linux.

To publish a release, open **Actions → Release → Run workflow** on GitHub and enter the version (for example `v0.1.0`), or push a tag of that name. The workflow builds the installers for all three systems and attaches them to a draft release; publishing the draft creates the tag. To give the release its text right away, start the workflow with the GitHub CLI: `gh workflow run release.yml -f tag=v0.1.0 -F notes=@notes.md`. Without a text, GitHub lists the changes.

Two environment variables help with testing: `SKILLMANAGER_HOME` makes the app look for skills below another home folder, and `SKILLMANAGER_USER_DATA` stores settings and results in another folder.

The design and the reasons behind it are in [docs/design.md](docs/design.md).
