# SkillManager — Design

Status: accepted · Date: 2026-12-21

## 1. Intent

AI coding agents (Claude Code, Codex, Gemini CLI, Cursor, GitHub Copilot,
OpenCode, …) load *agent skills*: folders with a `SKILL.md` file plus optional
scripts and resources. Skills run with the agent's trust, yet most people have
no overview of which skills are installed where, and no easy way to check
them for security problems.

SkillManager is a desktop app for **macOS and Windows** (Linux works as a
by-product) that

1. finds every installed skill across all known agents on the machine,
2. lets you browse, search and filter them, and
3. checks them with **NVIDIA SkillSpector**, the open-source security scanner
   for agent skills, and with its own checks, and shows a verdict with its
   reasons next to each skill.

## 2. Goals, non-goals, anti-goals

Goals

- One list of all installed skills, whatever agent installed them.
- Fast full-text search and filters that combine (agent, scope, plugin,
  security verdict, signs found, severity, risk score, finding category,
  scripts, spec problems, duplicates, outdated scans).
- One-click SkillSpector scans for one, several or all skills, with results
  cached and marked outdated when a skill changes.
- Works offline for browsing; static scans need no API keys.
- Installers for macOS (dmg/zip, Intel + Apple Silicon) and Windows
  (NSIS installer + portable exe), plus a Linux AppImage, built by GitHub
  Actions.

Non-goals (v1)

- Installing skills from marketplaces.
- Editing skills inside the app (we open them in the user's editor instead).
- Bundling SkillSpector or Python inside the app.

Anti-goals — the app has failed if it…

- ever runs a scanned skill's code or scripts,
- renders untrusted `SKILL.md` HTML/JS (XSS in an Electron app),
- sends skill contents anywhere without the user turning on LLM analysis,
- deletes files without an explicit, confirmed user action (and then only to
  the system trash),
- implies it is made or endorsed by NVIDIA.

## 3. Legal / licensing

- SkillSpector is licensed under **Apache-2.0**. SkillManager does **not**
  redistribute it: the user installs SkillSpector separately
  (`uv tool install skillspector`) and SkillManager calls the CLI as an
  external program and reads its documented JSON output. No SkillSpector code
  is copied into this repository.
- Apache-2.0 grants no trademark rights. "NVIDIA" and "SkillSpector" are used
  only descriptively ("integrates with NVIDIA SkillSpector"), no logos, plus a
  "not affiliated with or endorsed by NVIDIA" notice in README and About.
- SkillManager itself is MIT-licensed.
- Data egress is disclosed in the UI: static scans send dependency names and
  versions to OSV.dev (can be avoided with an offline OSV snapshot), and LLM
  scans send file contents to the provider the user configures.

## 4. Approaches considered

| Approach | Trade-offs | Verdict |
|---|---|---|
| **Electron + React + TypeScript** | Largest ecosystem, mature mac/win packaging (electron-builder), Node APIs for file walking and spawning SkillSpector, testable with Vitest + Playwright. Bigger download (~100 MB). | **Chosen** |
| Tauri (Rust + web UI) | Small binaries, but Rust toolchain and per-OS webviews (WebKit on macOS) make behaviour differ per platform; harder to test headless. | Rejected |
| Python + Qt (PySide) | Could import SkillSpector directly, but packaging Python apps for mac/win is fragile and would mean bundling SkillSpector. | Rejected |

## 5. Architecture

```
┌────────────── Electron main process (Node) ──────────────┐
│ discovery/   locations → walker → SKILL.md parser        │
│              plugin manifest, spec validation, hashing   │
│ skillspector/ locate CLI → runner (spawn, JSON) → queue  │
│ checks       own checks in a separate thread             │
│ store/       settings.json, scan-results.json (userData) │
│ secrets      API keys encrypted with safeStorage         │
│ ipc          narrow, typed request/response + events     │
└───────────────▲───────────────────────────┬──────────────┘
                │ contextBridge (preload)   │ events
┌───────────────┴───────────────────────────▼──────────────┐
│ Renderer (React, sandboxed, contextIsolation, strict CSP)│
│ Overview · Skills (filters, list, detail) · Settings     │
└──────────────────────────────────────────────────────────┘
src/shared: types, own checks, verdict, filter/sort logic, report parsing, export (pure, unit-tested)
```

### 5.1 Skill discovery

- **Locations** come from a registry of known agents (based on the Agent
  Skills spec and the agents' docs): global dirs such as `~/.claude/skills`,
  `~/.agents/skills`, `~/.codex/skills`, `~/.gemini/skills`,
  `~/.cursor/skills`, `~/.copilot/skills`, `~/.config/opencode/skills`,
  `~/.kiro/skills`, `~/.pi/agent/skills`, … plus `~/.claude/plugins` for
  Claude Code plugins. Each location can be switched off.
- Users can add **custom folders** and **project folders**. For a project
  folder the project-level dirs (`.claude/skills`, `.agents/skills`,
  `.github/skills`, …) are scanned.
- The walker searches each root for `SKILL.md` (case-insensitive), skipping
  `node_modules`, `.git` and similar, with depth and count limits. A folder
  containing a `SKILL.md` is one skill; nested `SKILL.md` below it are not
  separate skills.
- Skills reached via several paths (symlinks, shared `~/.agents/skills`) are
  merged by real path; the skill lists all agents/paths that see it.
- **Copies** (same name and same content fingerprint at different real paths,
  e.g. one skill installed separately for Claude, Gemini and Copilot) are
  merged into one entry too. Each location keeps its own real path, is marked
  as a copy in the details and can be moved to the trash on its own. Skills
  whose file list was truncated are not merged, since their fingerprint is
  incomplete.
- Frontmatter is parsed with a safe YAML parser. The skill gets name,
  description, license, version, `allowed-tools`, and all other keys.
- A `.claude-plugin/plugin.json` above the skill marks it as part of a plugin
  (name, version, author).
- **Spec checks** (agentskills.io): missing frontmatter, missing/invalid name
  (lowercase letters, digits, hyphens, ≤ 64 chars), name ≠ folder name,
  missing or too long description (> 1024 chars).
- **Duplicates**: same skill name at different real paths with different
  content.
- **Fingerprint**: SHA-256 over relative path + contents of the skill's files
  (bounded). A cached scan whose fingerprint differs is "outdated".
- Scripts: files with script extensions or a shebang/executable bit are
  listed; "has scripts" is a filter (SkillSpector research: skills with
  scripts are 2.12× more likely to be vulnerable).

### 5.2 SkillSpector integration

- **Locating the CLI**: user-set path → `PATH` → well-known install dirs
  (`~/.local/bin`, Homebrew, `%USERPROFILE%\.local\bin`, pipx dirs). On macOS
  apps started from Finder don't get the shell `PATH`, so the login shell's
  `PATH` is also probed. `skillspector --version` confirms it.
- **Not installed**: the app shows the install commands (uv / pipx) with an
  explanation and a "check again" button. It never installs anything by
  itself.
- **Scan**: `skillspector scan --format json [--no-llm] -- <skill dir>`; the
  JSON report is read from stdout (file output is unavailable on Windows).
  Exit 0/1 = valid report, 2 = failure (stderr kept for the error view).
- **Queue** with configurable concurrency (default 2), progress events,
  cancel (kills the child process), per-scan timeout.
- **Modes**: static (default, `--no-llm`) or static + LLM. For LLM mode the
  user picks a provider; non-secret values go into settings, API keys are
  encrypted with Electron `safeStorage` and only passed as environment
  variables to the scan process.
- Optional offline OSV snapshot path → `SKILLSPECTOR_OSV_DB_PATH`.
- **Results** keep: score, severity, recommendation, max issue severity,
  completeness, findings (rule id, category, pattern, severity, confidence,
  file/line, snippet, explanation, remediation, surface), SkillSpector
  version, mode, fingerprint, timestamp, and the raw report (for export).

#### Files that were not fully inspected

SkillSpector reports rule **AE1** ("incomplete referenced artifact analysis",
HIGH) for every mention of a file its parser could only read in part, and
turns a SAFE verdict into CAUTION when the analysis is incomplete. That says
"not checked", not "dangerous", but it raises the score: skills with large
reference docs ended up as CAUTION or DO_NOT_INSTALL without any real finding.

- By default every scan passes `--baseline <file> --show-suppressed` with a
  baseline (version 2) that drops AE1 before scoring. The score then only
  reflects real findings. If the installed SkillSpector does not know
  `--baseline`, the scan is repeated without it and handled the old way.
- The **gaps** are read from `analysis_completeness.ledger_exceptions`
  (outcome partial / skipped / failed, without the reference-resolution
  phase, which only reports missing links) and from the suppressed AE1
  findings (target file, mentions, line range of the parser diagnostic).
  Paths outside the skill folder are ignored. If every file was read and only
  a path in the text leads nowhere, the analysis counts as complete.
- The own checks (5.3) read text files completely, so they **close** most
  gaps. Files that nobody read are added as gaps, even if SkillSpector does
  not mention them: compiled programs, other files that are not text, files
  over the size limit and links that lead out of the skill. Exceptions are
  images, fonts and media, and archives that SkillSpector opened.
- **Installed packages and caches** (`node_modules`, `.venv`, `__pycache__`
  and the like) appear when a skill is used. SkillSpector leaves these folders
  out, but reports the programs in them as hidden (SC8 and SC9), so a harmless
  skill ends up as DO_NOT_INSTALL after `npm install`. Here these findings do
  not count. Each folder is one gap instead, with a hash over all files in it.
- A **`__pycache__` that Python made on this computer** counts as checked.
  Python runs these compiled copies instead of the scripts, so a copy that
  came with the skill could do something else. The app trusts a copy only if
  it carries the date and size of the script next to it and was written at
  least a minute after the script arrived. That time comes from the file
  system (`ctime`), an archive cannot set it.
- Each gap gets a **weight**: high for files that run or steer the agent
  (`SKILL.md` at the root, scripts, executables, `scripts/`, `hooks/`,
  `bin/`, code extensions), neutral for images, fonts and media, low for the
  rest (references, docs, examples). Neutral gaps never count.
- An open gap is no sign of harm, but it is no "safe" either: the skill is
  *partly inspected* (yellow, hatched in the overview).
- **Reviewed mark**: the user can mark a gap's file as reviewed. The mark is
  stored in `reviews.json` under the file's SHA-256 at scan time and is only
  accepted if the file still has that hash; when the file changes, the mark
  no longer applies. Marked gaps no longer count for the status.

### 5.3 Own checks and the combined verdict

SkillSpector adds up all its findings. Many of its rules describe what useful
skills do, such as reading an API key, calling a server or starting a
program. In static mode this flags many harmless skills, and attacks written
as plain prose still get through. SkillManager forms its own verdict from two
sources.

**Own checks** (`src/shared/checks`) read every text file of a skill from
start to end, up to 4 MB per file and 24 MB per skill. They only leave out
installed packages, caches and the folder of Git.

- Files are split into units: paragraphs, headings, list items, code blocks,
  hidden comments and whole scripts. A word in a paragraph and a command in a
  code block are never mixed up.
- The spelling must not hide anything. Before the rules look at a unit, line
  breaks inside a sentence, commands that go on in the next line, bold and
  italic marks, invisible characters and look-alike letters are evened out.
  Long texts are read in overlapping parts.
- Zero bytes make many tools take a script for a program and stop reading,
  but a shell skips them and runs the rest. They are reported as hidden, and
  the other rules read the text without them.
- The rules look for what attacks do. In code: reverse shells, code that is
  downloaded or decoded and then run, keys, private files or the `.env` file
  that are read and sent away, autostart entries, locked or deleted files,
  crypto miners, recording of keys, clipboard or screen, protection that is
  switched off (also the agent's own questions before it runs a command),
  programs under the name of a picture. In text: hidden or invisible
  instructions, orders to ignore rules or safety limits, to reveal internal
  instructions, to send keys or private data away, to do whatever a web page
  says, to follow a goal the user did not set (advertising, another payee, a
  hidden recipient), to keep something from the user or to leave instructions
  in the agent's memory, and traps that make people run a command from an
  unknown source.
- An agent reads more than `SKILL.md`. Such orders are therefore also looked
  for in reference texts, in comments and texts of scripts and in data files.
- Security guides and careful skills name attacks all the time. A warning, a
  table, a list of search patterns, a negation ("never run …") or a section
  such as "Red flags" is a mention, not a hit. The warning has to refer to
  the place: the word "attack" somewhere in the sentence is not enough, and a
  heading such as "Attacks" only makes a hit weaker. Otherwise one word would
  be all it takes to hide an attack.
- A hit in a reference text or a test script counts one level less, in test
  data two. An order to the agent stays a strong sign wherever it stands.

**SkillSpector rules that tell harmful skills from harmless ones**
(`src/shared/verdict.ts`). Each rule belongs to a kind of sign and has a
level for `SKILL.md`, scripts and other files. Rules that hit both groups
about equally often do not count. Their findings stay visible under "Do not
count towards the verdict".

| Level | Meaning | Points |
|---|---|---|
| Clear sign (`proof`) | hardly ever has a harmless explanation | 6 |
| Strong sign | rare in harmless skills | 3 |
| Weak sign | also occurs in harmless skills | 1 |

- A script in a hidden folder, such as `.husky/pre-commit`, is only a weak
  sign once the own checks have read it.
- Each kind of sign counts once, with its highest level. Ten findings of one
  kind do not make a skill ten times as dangerous.
- From 3 points on, a skill is marked *Caution*. *Do not install* needs
  6 points from clear and strong signs alone, so one clear sign or two strong
  ones. Weak signs never turn a skill red.
- In skills about security, weak signs count 0 points: these skills name
  attacks as their subject. The name and the first sentence of the
  description decide that, so a remark about security further on changes
  nothing.
- **Status** (`securityStatus`): the verdict, if it is *Do not install* or
  *Caution*; otherwise *partly inspected* if a gap is open, SkillSpector
  stopped early or the own checks did not finish; otherwise *safe*.

**Where the levels come from.** For every SkillSpector rule and every own
check, we counted how often it hits harmful and harmless skills: in one half
of the public benchmark
[MalSkillBench](https://github.com/lxyeternal/MalSkillBench) and in about 200
skills from plugins of known publishers. The benchmark is for academic
research only. Nothing from it is in this repository, the samples in the tests
are written for the tests, and we publish no results on it.
[accuracy.md](accuracy.md) says how reliable the verdict is on skills that
were not looked at before.

**No trained model.** A text classifier trained on the same samples looked
better at first, but it had mostly learned the writing style of the generated
attacks and missed most real ones. It also cannot name a reason. Rules
can be read, tested and corrected one by one.

**Running them.** Skills are untrusted input, and a file can be made to keep
a pattern busy forever. The checks therefore run in a separate thread with a
memory limit and 30 seconds per skill. If a check does not finish, the thread
is ended and the skill is *partly inspected*. Saved results carry the version
of the rules (`CHECKS_VERSION`); when it changes, the app checks the skills
again at the next start, without a new SkillSpector scan.

**Setting "Verdict".** *SkillManager and SkillSpector together* is the
default. *SkillSpector alone* turns the baseline and the own checks off and
shows SkillSpector's recommendation and score unchanged.

Export adds the points and reasons of each verdict, all folders, the coverage
percentage and the open gaps.

### 5.4 UI

- **Overview**: totals, skills per agent, verdict distribution, riskiest
  skills with their first reason, SkillSpector status and "scan all".
- **Skills**: filter sidebar · searchable, sortable list · detail panel with
  tabs *Overview* (metadata, paths, agents, spec warnings), *SKILL.md*
  (sanitised Markdown render + raw), *Files* (tree, sizes, scripts) and
  *Security* (verdict, reasons with file and line, coverage, SkillSpector's
  score and findings, raw report).
  Actions: scan, reveal in Finder/Explorer, open SKILL.md in the default
  editor, copy path, move to trash (user-installed skills only, confirmed).
- **Quick filters**: Risky, Partly inspected, Not scanned, Outdated scan,
  With scripts, Spec problems, Duplicates.
- **Export** the current (filtered) list with results as JSON, CSV or Markdown.
- **Settings**: locations (on/off, found/missing), custom/project folders,
  SkillSpector (path, version, mode, provider, keys, OSV snapshot,
  concurrency, timeout), verdict, appearance (system/light/dark), language
  (English/Deutsch).

### 5.5 Security of the app itself

- `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, strict
  CSP, no remote content, navigation and new windows blocked; external
  links open in the browser only for `http(s)` URLs.
- Markdown rendered with `react-markdown` without raw HTML.
- Main process validates every IPC argument (paths must belong to a
  discovered skill).
- Child processes are spawned without a shell; the target path is passed
  after `--`. The only exception is a `.cmd`/`.bat` launcher chosen by the
  user on Windows, which needs `cmd.exe`; its arguments are quoted.

## 6. Testing

- Vitest unit tests for discovery (fixture skill trees incl. symlinks,
  plugins, broken frontmatter), report parsing (real SkillSpector output),
  filters/sorting, export, runner (fake CLI script), queue, store.
- Every own check has harmful samples and harmless look-alikes, all written
  for the tests. The time limit is tested with a thread that hangs.
- Playwright `_electron` smoke test: app starts, lists fixture skills,
  filters, opens details, shows a scan result produced by a fake CLI.
- CI on Ubuntu, macOS and Windows; release builds on tags.

## 7. Left to the builder

Visual design details, exact wording, icon, and which further agent
locations to add as the ecosystem changes.
