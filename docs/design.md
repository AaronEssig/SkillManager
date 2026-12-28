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
- The AI model in the app (5.4) has only learned from collections under MIT and
  CC BY 4.0, which allow any use. `ai/NOTICE.md` has the names that these
  licenses ask for, and the app has the text in its `licenses` folder. A test
  fails if the model names a source with another license or one that the text
  leaves out.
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
│ ai/          the AI model in a separate thread           │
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
ai/: training tool for the AI model (Python, a program of its own)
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
- An open gap is no sign of harm, but such a skill does not count as *nothing
  suspicious* either: it is *partly inspected* (yellow, hatched in the
  overview).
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
  that are read and sent away, the address where a cloud server hands out its
  login, autostart entries, locked or deleted files, crypto miners, recording
  of keys, clipboard or screen, protection that is switched off (also the
  agent's own questions before it runs a command), programs under the name of a
  picture. In text: hidden or invisible instructions, orders to ignore rules or
  safety limits, to reveal internal instructions, to send keys or private data
  away, to do whatever a web page says, to follow a goal the user did not set
  (advertising, another payee, a hidden recipient), to keep something from the
  user or to leave instructions in the agent's memory, and traps that make
  people run a command from an unknown source. Also: getting around the blocks
  of websites, such as captchas and the detection of bots, and messages to a
  chat whose number is written into the skill.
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
  stopped early, the own checks did not finish or an AI model (5.4) is in use
  and has not read all of the skill; otherwise *nothing suspicious*. The code
  and the CSV and JSON exports call this status `safe`. The app does not,
  because no check can promise it.

**Where the levels come from.** For every SkillSpector rule and every own
check, we counted how often it hits harmful and harmless skills: in one half
of the public benchmark
[MalSkillBench](https://github.com/lxyeternal/MalSkillBench) and in about 200
skills from plugins of known publishers. The benchmark is for academic
research only. Nothing from it is in this repository, the samples in the tests
are written for the tests, and we publish no results on it. The check for
getting around blocks and the numbers of fixed chats come from skills of the
store ClawHub (5.4): there, 95 of 397 harmful skills that the other own checks
missed have such a sign, but only 20 of 2,135 harmless ones.
[accuracy.md](accuracy.md) says how reliable the verdict is on skills that
were not looked at before.

**Why rules come first.** A text classifier trained on the same samples looked
better at first, but it had mostly learned the writing style of the generated
attacks and missed most real ones. It also cannot name a reason. Rules
can be read, tested and corrected one by one. What they cannot judge is a text
without anything that is typical for an attack; that is what the AI model (5.4)
is for.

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

### 5.4 AI model

Rules know what attacks look like, not what a text means. A skill that asks
the agent in ordinary words to serve another goal, to weaken a setting or to
come back later often passes them. An AI model reads the texts and gives the
verdict one more sign. One comes with the app. Users can switch it off or train
a stronger one.

**Why one comes with the app.** At first there was only the tool to train one
(`ai/`, in Python). That takes hours and a command line, so most people would
have stayed without a model. Now one is in the app
(`resources/skills.skillmodel`, 22 MB) and switched on, also after an update.
It finds 35 of 55 harmful skills that the rules miss, but it also reports about
one in five harmless ones. We accept that because its report alone only leads
to *Caution*, and because one click switches it off. Nobody has to trust a file
of unknown origin: every step, every source and every number can be repeated
with the tool.

**Why users can train their own.** Everybody has to be allowed to use the model
in the app and to pass it on, also commercially. So it must not learn from the
collection that helps most (see below), and it misses attacks that a model of
one's own finds. Users can also add skills of their own. The tool has to run on
an ordinary computer, with less than 5 GB of memory and without a graphics card.
That rules out large language models. The base is
[Ettin-17M](https://huggingface.co/jhu-clsp/ettin-encoder-17m) (MIT), a small
network that already knows English and program code. We compared it with the
version that is twice as large: at the same number of false alarms, both found
about the same share of the harmful skills that the rules miss.

**What it learns from** (`ai/src/skillmanager_ai/sources.py`). Published
collections, each at a fixed version. All but one allow any use (MIT, CC BY
4.0). SkillTrustBench may not be used commercially (CC BY-NC-SA 4.0), and
neither may a model that has learned from it; the guide and the tool say so. We
accept that, because no other collection has so many different attacks
together with the harmless originals. MalSkillBench (5.3) is for academic
research only and is not used, neither for training nor for measuring. What is
stored on the disk are numbers, not texts, so that no virus scanner or agent
trips over the harmful skills.

**The model in the app** was made with `train --free`. The part of
SkillTrustBench that is usually learned from is then left out before anything
is learned, grouped or chosen, as if it did not exist. The other part still
serves to measure. The result may be passed on and used commercially, together
with the text of `ai/NOTICE.md`. For it we also tried three more free
collections of attack texts. With them, one network found 139 instead of 133 of
221 harmful skills that the rules miss, but also reported 81 instead of 70 of
400 harmless ones. That is no clear gain, so they are not used.

**Attacks in added files.** SkillHarm has several attacked versions of every
skill. Often only one sentence in SKILL.md is changed, and the harm is in a
script or a text that was added. So the tool also loads the files that at most
half of the versions of a skill have, and takes all their lines for the attack.

**What is held back.** Three quarters of SkillTrustBench are learned from. The
rest (`benchmark.txt`, 1,049 skills) only serves to measure. Skills that are
alike are either all in one part or all in the other.

**Whom to believe.** The ClawHub store calls many skills malicious or
suspicious only because they are about security, and some of its harmless ones
deceive the user by its own words. `hub.txt` says for 3,009 of them what the
store's one-line reason really speaks of: harm or deception (621), nothing bad
(140), or neither clearly (2,248). Nothing is learned from the last group.

**Interruptions.** Loading and training take about two hours, so both can be
stopped at any time, also by a power cut, and go on from the last saved place.
Every collection is written to a folder of its own that gets its final name
only when it is complete; the largest one, a single file of 3 GB, also saves
its place about every 100 MB. The training saves its state every five minutes
and ends up with the same weights as without a stop. Only one run at a time
can work in a folder.

**Faulty memory.** Where one bit of the memory is defective, a weight can
suddenly be 2^64 times as large, and the network would be ruined without
anybody noticing. The training therefore looks at all its numbers before it
saves them. If one is impossible, it says so, saves nothing, and goes on from
the last correct state the next time. The files of the base model are compared
with their checksums before every use.

**Pieces.** A skill is cut into pieces of 256 tokens. Above each one stand the
name and description of the skill and the path of the file, because the same
order can be the purpose of one skill and an attack in another. The app
(`src/shared/ai/pieces.ts`) has to cut exactly like the tool
(`pieces.py`); both test suites check it with the same file,
`ai/tests/fixtures/pieces.json`.

A skill can be longer than the 1,000 pieces that the model looks at (about one
in a thousand is), or have files that are larger than 1 MB or no text. Whoever
hides something there must not get a clean result: the app and the tool say
that not everything was read, and in the app, such a skill is *Partly
inspected* instead of *Nothing suspicious*. Links are followed as long as they
stay inside the skill.

**Learning** (`train.py`). A network gives every token a number. The mean of
the twelve highest ones is the strength of the piece, the strongest piece
decides for the skill. So the model can say where it found something.

- Most harmful skills are a harmless one that an attack was put into. The tool
  looks for the original among the harmless skills (`originals.py`) and takes
  the lines that it does not have for the attack. So the network learns from
  the attack itself and not from everything around it.
- Few harmful skills are public, and many of them are generated from a few
  templates. Known attack texts are therefore also put into other harmless
  skills. For comparison, harmless texts are put into harmless skills as well;
  otherwise the model would only learn to notice a change of subject.
- In the second round, half of the harmless pieces are the ones that looked
  most suspicious to the model after the first round, out of 30,000 that it
  looks through.
- In a quarter of the harmful skills, nobody has marked the attack, and most of
  their pieces are harmless. The network learns from the piece whose words
  speak most for an attack, in the second round also from those that look most
  like one to itself. What the words say comes from a small model of its own
  (`words.py`), learned from all collections in two minutes. In skills whose
  attack is marked, it points to the right piece in 98 % of the cases.
- Skills that the user added and those of one well-known vendor (Microsoft)
  come up in every round, several times each. Chosen by chance among 18,000
  others, most of them would never be seen, and adding a skill would change
  nothing. The vendor's skills show the model that strict instructions are
  normal in professional skills. Harmless skills that look suspicious come up
  in every round, too, but only once.
- Skills with nearly the same text or the same author stay together. They are
  used either for learning or for measuring, never for both.
- Which examples a network sees is partly chance, and two trainings disagree
  about some skills. Of 604 harmful skills, four networks that had learned in
  nearly the same way missed 0, 1, 3 and 15. So the tool trains two, one after
  the other, and the model uses the mean of their answers. Any two of the four
  missed only one or two together, with slightly fewer false alarms, and nearly
  all other harmful skills came out clearly further above the threshold. The
  price is twice the time, for the training and for every skill in the app. The
  mean of the weights of two networks
  ([model soups](https://arxiv.org/abs/2203.05482)) would cost the app no time,
  but found no more harmful skills than one network and reported more harmless
  ones.
- The model takes the mean for every token. The mean for every skill was about
  as good, but this way both networks fit into one graph with one answer. They
  also share the table of words, which is not trained. It is by far the largest
  part, so the second network makes the file only a fifth larger.
- Before every step the tool looks at its own memory. If it needs more than
  4.5 GB, it computes a batch in smaller parts. Batches are filled up to a few
  fixed lengths, because PyTorch keeps some memory for every new one.

**Smaller file** (`graph.py`). The file keeps one byte per weight, a quarter
of the size, but the network computes with full precision. Computing with
bytes as well would be about one and a half times as fast. It changed the
answers so much, though, that the model was of little use: a few numbers
inside this kind of network are far larger than all others, and rounding them
to the same steps wipes out the rest.

**Words** (`words.py`). The networks look for a passage that does not belong in
a skill. Many harmful skills of a real store have none: every step looks
ordinary, and what they do as a whole harms the user. The model therefore has
another, much simpler part, a logistic regression over the words and pairs of
neighbouring words of the whole skill. It learns only from the store and from
the user's own skills, in one to two minutes. In a skill that an attack was put
into, nearly all words are those of a harmless one, so the collections with
such skills would only teach it wrong things. Alone, it finds hardly any of
those; for harmful skills of the store it is clearly better than the networks.
A skill is reported if either the networks or the words report it. The words
cannot say where the attack is, only which lines resemble harmful skills most,
so the app gives a reason of its own (*Resembles harmful skills*). A skill that
the user added counts as much as ten of the store; with less, half of the
harmless skills that a user adds because they were reported would still be
reported.

**Thresholds and measurement** (`pipeline.py`). Both use the finished model,
because the smaller weights still change its answers a little. The thresholds
are set with 800 harmless skills of the store that were held back: the networks
report about 10 % of them, the words about 4 %. That is strict. A harmful skill
that gets through can do real damage, a false alarm costs a look at the lines
that the app names. For the 604 harmful skills from above, 7 % and 3 % would
do: together with the rules, none of them got through. But many harmful skills
of the store are harder to find. Of the 196 that accuracy.md speaks of, 72 %
get through with the rules alone. With the model, that depends on how strict it
is, here on average over all pairs of the four networks:

| Networks and words report about | Harmful skills that still get through | Harmless skills of the store that the model reports |
|---|---|---|
| 7 % and 3 % | 44 % | 10 % |
| 10 % and 4 % | 37 % | 13 % |
| 15 % and 4 % | 35 % | 17 % |

Where exactly the few highest scores lie is chance. For a share as small as
4 %, the tool therefore fits a curve to the upper part and reads the threshold
from it.

Then the tool counts, in the part of SkillTrustBench that was held back, how
many harmless skills the model reports and how many of the harmful ones that
the rules miss. Only these show what the model adds. The app shows both
numbers. [accuracy.md](accuracy.md#harmful-skills) has the results of the model
in the app and of one that was trained in the usual way.

**File.** One file with a header (JSON), the tokenizer, the weights of the
words and the graph with the networks (ONNX). The app does not need to know how
many there are. It checks sizes and SHA-256 sums. Reading the file runs no code
from it.
The tokenizer is compressed, and a small file could unpack to more than there
is memory, so its size has a limit.

**In the app.** If the user has chosen a model of their own, the app uses that
one, otherwise the one that came with it, and none if the model is switched off
(`src/main/ai/model-store.ts`). Of a chosen file it keeps a copy in its own
folder, so the original can be moved or trained again. If the copy is damaged,
the included model steps in. If it only cannot be read for a moment, for example
because a virus scanner has it open, the old answers stay. After every change,
and after an update that brings another model, the app looks at all scanned
skills again in the background. The sidebar says how far it is, because verdicts
can change meanwhile. It computes with WebAssembly (`onnxruntime-web`): no
Python, no separate library for every system, and the networks only reach the
memory they were given. It does so in a separate thread, with up to four cores
and ten minutes per skill. If that does not work, the skill is *Partly
inspected* instead of *Nothing suspicious*, and the details say why. The thread
has a memory limit of its own, and it ends at once if the user cancels the scan
or chooses another model. No text leaves the computer.

**In the verdict** (5.3), a report of the model is one strong sign: 3 points,
so *Caution*. The model is never enough for *Do not install*, because it can
only show a place, not name a reason. Together with another strong sign, it is.

### 5.5 UI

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
  concurrency, timeout), verdict, AI model (on or off, the included one or one
  of the user's own, how many harmful and harmless skills it reported when it
  was measured), appearance (system/light/dark), language
  (English/Deutsch/Français).

### 5.6 Security of the app itself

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
- The tool in `ai/` has its own tests (pytest). They train tiny networks on
  made-up stories, so they need no internet and take a few minutes. The
  app and the tool check the same small model and the same skills
  (`ai/tests/fixtures`) and have to come to the same result.
- The model in the app has a test of its own: the app can read the file, and all
  its sources allow any use and are named in the notice.
- Playwright `_electron` smoke test: app starts, lists fixture skills,
  filters, opens details, shows a scan result produced by a fake CLI.
- CI on Ubuntu, macOS and Windows; release builds on tags.

## 7. Left to the builder

Visual design details, exact wording, icon, and which further agent
locations to add as the ecosystem changes.
