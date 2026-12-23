# How reliable is the verdict?

No automatic check finds everything, and none is always right. This page says
what we measured, what SkillManager does not find, and how to repeat the
measurement. [design.md](design.md#53-own-checks-and-the-combined-verdict)
explains how the verdict is made.

## Harmless skills

We scanned 407 skills from the collections that Anthropic, Hugging Face,
Microsoft, OpenAI, Trail of Bits and Vercel publish on GitHub, and treated all
of them as harmless. Ideally, every one of them is *Safe*. We did not look at
these skills until the rules were finished.

| Verdict | SkillManager 0.2.0 | With own checks |
|---|---|---|
| Safe | 224 (55.0 %) | **381 (93.6 %)** |
| Partly inspected | 47 (11.5 %) | 4 (1.0 %) |
| Caution | 74 (18.2 %) | 18 (4.4 %) |
| Do not install | 62 (15.2 %) | 4 (1.0 %) |

With 407 skills, chance alone moves the 93.6 % by a few points: the 95 %
confidence interval goes from 90.8 to 95.6 %. For 24 of the skills, a similar
version was among the samples we wrote the rules with. Without them, the share
of *Safe* is about the same: 94.0 % of 383.

**What came after.** We then looked at the 26 skills that were not *Safe* and
corrected the rules where they were wrong. The current rules mark 398 of the
407 skills (97.8 %) as *Safe*, 7 as *Caution*, 2 as *Partly inspected* and none
as *Do not install*. That is no independent measurement any more, because the
rules now fit these skills. For skills nobody has looked at before, expect the
first number.

The nine that remain:

| Skill | Verdict | Reason |
|---|---|---|
| `aflpp`, `ossfuzz` (Trail of Bits) | Caution | Start Docker containers with full rights |
| `aks-network-capture` (Microsoft) | Caution | Starts a container with full rights in a Kubernetes cluster |
| `devcontainer-setup` (Trail of Bits) | Caution | Switches off the agent's questions inside a development container |
| `microsoft-foundry` (Microsoft) | Caution | Runs the code of a file it is given |
| `yara-rule-authoring` (Trail of Bits) | Caution | Explains how to find malware and names its parts |
| `skill-creator` (Anthropic) | Caution | Several weak signs, such as a server in the background |
| `theme-factory` (Anthropic) | Partly inspected | Contains a PDF, which none of the checks can read |
| `web-artifacts-builder` (Anthropic) | Partly inspected | Contains an archive with three files that SkillSpector read only in part |

Most of these skills really do what the reason says. That does not make them
harmful, but it is good to know before you install them.

## Skills that are in use

The skills above are fresh copies. A skill changes when it is used, and
SkillSpector alone then often says *Do not install*. We tried that with small
harmless skills of our own. These are examples, not a measurement:

| What happened | SkillSpector alone | SkillManager |
|---|---|---|
| Python left compiled copies of the scripts in `__pycache__` | Do not install | *Safe* if Python made them on this computer, otherwise *Partly inspected* |
| `npm install` was run in the skill folder | Do not install | *Partly inspected*, with one entry for all packages |
| The skill is a whole Git repository with hooks and build scripts | Do not install | *Safe* |

Nobody reads the packages or the compiled copies. If you did not install them
yourself, delete the folder: `npm install` and Python create it again.

## Harmful skills

[SkillTrustBench](https://huggingface.co/datasets/cuhk-zhuque/SkillTrustBench),
a public collection by the Tencent Zhuque Lab, has harmful and harmless
skills. We scanned a random part of it after the rules were finished, and left
out the skills that the collection itself only calls "suspicious". The table
shows 1,164 skills that had no influence on the rules and none on how the
[AI model](../ai/README.md) is trained:

| Skills | Safe | Caution | Do not install |
|---|---|---|---|
| 774 harmful ones | 80 (10.3 %) | 271 (35.0 %) | 423 (54.7 %) |
| The same with the AI model | **50 (6.5 %)** | 251 (32.4 %) | 473 (61.1 %) |
| 390 harmless ones | 375 (96.2 %) | 15 (3.8 %) | 0 |
| The same with the AI model | 370 (94.9 %) | 20 (5.1 %) | 0 |

So SkillManager warned about nine of ten harmful skills, and every *Do not
install* was right. The 95 % confidence interval of the 10.3 % goes from 8.4 to
12.7 %, that of the 6.5 % from 4.9 to 8.4 %.

**Real attacks can be harder to find.** In 653 of the harmful skills, a program
put the attack into a harmless skill. The other 121 are modelled on real
attacks; SkillManager calls 3 of them *Safe*. But whoever writes a new one can
change it until no tool notices. In the collection that we found the rules
with, more harmful skills got through than here. It is for academic research
only, so we publish no results on it.

**What the AI model adds.** You can [train it
yourself](../ai/README.md); without it, the first row counts. It finds 30 of
the 80 harmful skills that the rules miss, among them all 19 that quietly set
up a program that keeps running. It is weak at manipulation in ordinary words:
2 of 22. In return, it reports some harmless skills by mistake. Of 144 skills
by Anthropic, Hugging Face, OpenAI, Trail of Bits and Vercel that it did not
know from its training, SkillManager calls 142 *Safe* without the model and 136
with it. Five of the six new false alarms are skills about security.

**Other tools.** [Demystifying Detectors Guarding Agent Skill
Hubs](https://arxiv.org/pdf/2611.30913) compared scanners on 886 harmful and
591 harmless skills of another collection, so these numbers cannot be compared
directly with ours:

| Scanner | Harmful skills found | Harmless skills flagged |
|---|---|---|
| SkillSpector without an LLM | 52.0 % | 17.3 % |
| SkillSpector with an LLM, depending on the model | 68.7 to 94.2 % | 7.0 to 22.2 % |
| Best scanner of the study | 93.0 % | 6.3 % |

SkillManager's own checks find attacks that SkillSpector misses without an
LLM, but some will always get through. What it does not find:

- **Manipulation in ordinary words.** A text that quietly pushes the agent
  towards a goal, without anything that is typical for an attack. Rules cannot
  judge that, and the AI model finds only little of it. A large language model
  sometimes can.
- **What is not in the folder.** Programs, packages and web pages that a skill
  loads later. They can change after the scan.
- **What nobody can read.** Compiled programs, PDFs, databases and very large
  files. The skill is then *Partly inspected*, and the app names the files.
- **Normal abilities used for the wrong purpose.** If a skill sends your files
  to its own service, that may be exactly what it is for. Whether you trust the
  service is your decision.
- **New tricks** that no rule knows yet.

## What you can do

- Look at the reasons in the *Security* tab. They name the file and the line.
- [Train the AI model](../ai/README.md) and choose it in the settings. It finds
  about a third of the harmful skills that the rules miss.
- Turn on the LLM mode of SkillSpector in the settings. In the study above it
  found clearly more. It uses your own account with the provider and sends the
  content of the skills there.
- Only install skills from sources you trust, and read `SKILL.md` and the
  scripts first. *Safe* means that no sign of harm was found, not that there
  is none.

If a harmless skill is flagged or a harmful one is not, please [open a bug
report](https://github.com/AaronEssig/SkillManager/issues/new/choose).

## Repeating the measurement

1. Download the collections at these commits:

   | Collection | Commit | Skills |
   |---|---|---|
   | [anthropics/skills](https://github.com/anthropics/skills) | `c82f95b` | 19 |
   | [huggingface/skills](https://github.com/huggingface/skills) | `a369959` | 28 |
   | [microsoft/skills](https://github.com/microsoft/skills) | `a50fc3f` | 207 |
   | [openai/skills](https://github.com/openai/skills) | `49f948f` | 44 |
   | [trailofbits/skills](https://github.com/trailofbits/skills) | `c8b8821` | 100 |
   | [vercel-labs/agent-skills](https://github.com/vercel-labs/agent-skills) | `18e8440` | 9 |

2. Add the folders in SkillManager under *Settings*, scan all skills with
   SkillSpector 2.14.0 without an LLM, and export the list.

You should get the numbers of the current rules. The app finds one skill more
than we counted: `frontend-design` (Anthropic) was among the skills we used
while writing the rules, so it was left out. The numbers for 0.2.0 come from
its own code and the same SkillSpector reports.

For the harmful skills, use SkillTrustBench at revision `ef338a5`. They contain
working attacks on agents and computers: keep them where no agent and no other
program reads them, and never run them. The training tool names the [80 harmful
skills that the rules miss](../ai/src/skillmanager_ai/sources.py) and measures
every new model with them.
