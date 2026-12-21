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
   for agent skills, and shows the results next to each skill.

## 2. Goals, non-goals, anti-goals

Goals

- One list of all installed skills, whatever agent installed them.
- Fast full-text search and filters that combine (agent, scope, plugin,
  security verdict, severity, risk score, finding category, scripts,
  spec problems, duplicates, outdated scans).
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
│ store/       settings.json, scan-results.json (userData) │
│ secrets      API keys encrypted with safeStorage         │
│ ipc          narrow, typed request/response + events     │
└───────────────▲───────────────────────────┬──────────────┘
                │ contextBridge (preload)   │ events
┌───────────────┴───────────────────────────▼──────────────┐
│ Renderer (React, sandboxed, contextIsolation, strict CSP)│
│ Overview · Skills (filters, list, detail) · Settings     │
└──────────────────────────────────────────────────────────┘
src/shared: types, filter/sort logic, report parsing, export, i18n (pure, unit-tested)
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
  Paths outside the skill folder are ignored.
- Each gap gets a **weight**: high for files that run or steer the agent
  (`SKILL.md` at the root, scripts, executables, `scripts/`, `hooks/`,
  `bin/`, code extensions), neutral for images, fonts and media, low for the
  rest (references, docs, examples).
- **Own checks** on the file (at most 4 MB, text only): invisible or
  bidirectional Unicode characters, long Base64 or hex runs, very long lines
  in code, long HTML comments in Markdown, download piped into a shell,
  dynamic code execution. The first four count as signs of concealment.
- **Status rules** (`securityStatus`): DO_NOT_INSTALL → *risky*. An open gap
  with high weight and a concealment sign → *risky*. CAUTION with real
  findings (severity above LOW) → *caution*. Open gaps of high or low weight,
  or CAUTION from an incomplete analysis → *partly inspected* (yellow,
  hatched in the overview). Otherwise *safe*. Neutral gaps (images, fonts)
  never count.
- **Reviewed mark**: the user can mark a gap's file as reviewed. The mark is
  stored in `reviews.json` under the file's SHA-256 at scan time and is only
  accepted if the file still has that hash; when the file changes, the mark
  no longer applies. Marked gaps no longer count for the status.
- Setting *Files not fully inspected → count as risk* turns the baseline
  off and restores SkillSpector's own verdicts.
- Export adds all folders, the coverage percentage and the open gaps per
  skill (Markdown: a section listing them).

### 5.3 UI

- **Overview**: totals, skills per agent, verdict distribution, riskiest
  skills, SkillSpector status and "scan all".
- **Skills**: filter sidebar · searchable, sortable list · detail panel with
  tabs *Overview* (metadata, paths, agents, spec warnings), *SKILL.md*
  (sanitised Markdown render + raw), *Files* (tree, sizes, scripts) and
  *Security* (verdict, score, findings grouped by severity, raw report).
  Actions: scan, reveal in Finder/Explorer, open SKILL.md in the default
  editor, copy path, move to trash (user-installed skills only, confirmed).
- **Quick filters**: Risky, Partly inspected, Not scanned, Outdated scan,
  With scripts, Spec problems, Duplicates.
- **Export** the current (filtered) list with results as JSON, CSV or Markdown.
- **Settings**: locations (on/off, found/missing), custom/project folders,
  SkillSpector (path, version, mode, provider, keys, OSV snapshot,
  concurrency, timeout), appearance (system/light/dark), language
  (English/Deutsch).

### 5.4 Security of the app itself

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
- Playwright `_electron` smoke test: app starts, lists fixture skills,
  filters, opens details, shows a scan result produced by a fake CLI.
- CI on Ubuntu, macOS and Windows; release builds on tags.

## 7. Left to the builder

Visual design details, exact wording, icon, and which further agent
locations to add as the ecosystem changes.
