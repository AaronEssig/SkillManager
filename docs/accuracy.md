# How reliable is the verdict?

No automatic check finds everything, and none is always right. This page says
what we measured, what SkillManager does not find, and how to repeat the
measurement. [design.md](design.md#53-own-checks-and-the-combined-verdict)
explains how the verdict is made. Up to version 0.2.0, *Nothing suspicious* was
called *Safe*. We changed that because no check can promise it.

## Harmless skills

We scanned 407 skills from the collections that Anthropic, Hugging Face,
Microsoft, OpenAI, Trail of Bits and Vercel publish on GitHub, and treated all
of them as harmless. Ideally, the verdict is *Nothing suspicious* for every one
of them. We did not look at these skills until the rules were finished.

| Verdict | SkillManager 0.2.0 | With own checks |
|---|---|---|
| Nothing suspicious | 224 (55.0 %) | **381 (93.6 %)** |
| Partly inspected | 47 (11.5 %) | 4 (1.0 %) |
| Caution | 74 (18.2 %) | 18 (4.4 %) |
| Do not install | 62 (15.2 %) | 4 (1.0 %) |

With 407 skills, chance alone moves the 93.6 % by a few points: the 95 %
confidence interval goes from 90.8 to 95.6 %. For 24 of the skills, a similar
version was among the samples we wrote the rules with. Without them, the share
of *Nothing suspicious* is about the same: 94.0 % of 383.

**What came after.** We then looked at the other 26 skills and corrected the
rules where they were wrong. The current rules mark 398 of the 407 skills
(97.8 %) as *Nothing suspicious*, 7 as *Caution*, 2 as *Partly inspected* and
none as *Do not install*. That is no independent measurement any more, because
the rules now fit these skills. For skills nobody has looked at before, expect
the first number.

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
| Python left compiled copies of the scripts in `__pycache__` | Do not install | *Nothing suspicious* if Python made them on this computer, otherwise *Partly inspected* |
| `npm install` was run in the skill folder | Do not install | *Partly inspected*, with one entry for all packages |
| The skill is a whole Git repository with hooks and build scripts | Do not install | *Nothing suspicious* |

Nobody reads the packages or the compiled copies. If you did not install them
yourself, delete the folder: `npm install` and Python create it again.

## Harmful skills

[SkillTrustBench](https://huggingface.co/datasets/cuhk-zhuque/SkillTrustBench),
a public collection by the Tencent Zhuque Lab, has harmful and harmless
skills. The [AI model](../ai/README.md) learns from three quarters of it. The
table shows the other 1,049 skills. They had no influence on the rules or on
what the model learned. But this is our third look at them. Our first model had
only one network and let three of the harmful skills through, so we added a
second network. Then none got through any more, but two were only just found, so
we made the model a little stricter. We chose both changes with other skills,
yet looking several times can make a result slightly too good.

Similar skills are left out of the training as well. We only noticed later that
three of the harmful ones have a nearly identical copy in another collection;
the rules alone already report these three. Skills that the collection itself
only calls "suspicious" are left out. The numbers with the AI model come from
the training tool as it was in version 0.3.0. Since then, it leaves out about 30
doubtful skills and also learns from files that attacks add.

| Skills | Nothing suspicious | Partly inspected | Caution | Do not install |
|---|---|---|---|---|
| 589 harmful ones | 55 (9.3 %) | 1 (0.2 %) | 259 (44.0 %) | 274 (46.5 %) |
| The same with the AI model | **0** | 0 | 61 (10.4 %) | 528 (89.6 %) |
| 460 harmless ones | 440 (95.7 %) | 0 | 20 (4.3 %) | 0 |
| The same with the AI model | 404 (87.8 %) | 1 (0.2 %) | 49 (10.7 %) | 6 (1.3 %) |

With the model, SkillManager marked none of the harmful skills as *Nothing
suspicious*. That is no proof that it never does: if 0.6 % of such skills got
through, a result like this would still be possible by chance (95 %
confidence). Of all 1,049 verdicts, 993 (94.7 %) were right, compared with 974
(92.9 %) without the model. The wrong ones are all false alarms: 56 instead of
20.

You can [train the model yourself](../ai/README.md); without it, the first row
of each pair counts. It is strict on purpose: a harmful skill that gets through
is worse than a false alarm. If only the model reports something, the verdict
is *Caution*, never *Do not install*.

**This is no guarantee.** In 581 of the 589 harmful skills, a program put the
attack into a harmless skill, and the model has learned from other skills that
the same program made. So we also tried what it cannot know, both times with a
simpler model that has only one network:

- **New kinds of attacks.** We trained a model without six kinds of attacks:
  services that keep running in the background, changed settings files, orders
  in the text of `SKILL.md`, orders to ignore earlier instructions, deleting
  without asking, and entries in the agent's memory. Of 98 skills with such
  attacks, SkillManager alone found 62, together with this model 91 (93 %).
  The seven that got through had changed settings files (3) or orders in the
  text of `SKILL.md` (4).
- **Skills of a real store.** ClawHub checks its skills with a program of its
  own, which gives the reason for its verdict in one sentence. We held back 196
  skills whose reason speaks of harm or deception and trained a model with the
  rest. SkillManager alone marked 142 of the 196 (72 %) as *Nothing
  suspicious*, with the AI model still 73 (37 %): 15 of the 56 that the store
  calls malicious, and 58 of the 140 others, most of which the store itself
  lets pass in spite of its reason. We had written the rules for getting around
  blocks with other skills of this store, not with these. Many of these skills
  do not attack the computer but deceive the user or others: they invent
  results, send data to an address that they do not name, or get around blocks.
  That often cannot be seen in single lines.

**A model to pass on.** SkillTrustBench may not be used commercially, so the
tool can also [train a model without it](../ai/README.md#a-model-to-pass-on).
Such a model does not know the program that made nearly all of these harmful
skills. The same 1,049 skills with it:

| Skills | Nothing suspicious | Partly inspected | Caution | Do not install |
|---|---|---|---|---|
| 589 harmful ones | 20 (3.4 %) | 1 (0.2 %) | 169 (28.7 %) | 399 (67.7 %) |
| 460 harmless ones | 372 (80.9 %) | 1 (0.2 %) | 79 (17.2 %) | 8 (1.7 %) |

Of the 55 harmful skills that the rules miss, it finds 35 (64 %). Of the 20 that
still get through, nine have orders in the text of `SKILL.md` or orders to
ignore earlier instructions, and four have changed settings files. Of all 1,049
verdicts, 941 (89.7 %) were right. That is less than without a model, because
it reports more harmless skills by mistake than it finds additional harmful
ones.

We looked at these skills only once with this model. Before that, we had
compared three ways of training it. For that we used 221 harmful skills that
the rules miss and 400 harmless ones from the other three quarters of
SkillTrustBench. It has not learned from those either.

**Harmless skills from elsewhere.** The model reports more of these, too:

- We chose 570 skills of ClawHub at random that the store has nothing against,
  from authors whose skills the model had not learned from. SkillManager alone
  marked 521 (91.4 %) as *Nothing suspicious*, with the AI model 440 (77.2 %)
  and with the model to pass on 441 (77.4 %). Some of the warnings may be
  right; we did not check them one by one.
- Of 143 skills by Anthropic, Hugging Face, OpenAI, Trail of Bits and Vercel
  that the model had not learned from, 141 (98.6 %) counted as *Nothing
  suspicious* without it, 121 (84.6 %) with it and 123 (86.0 %) with the
  model to pass on.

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
  judge that, and the AI model only knows what it has learned. A large language
  model sometimes can.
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
- [Train the AI model](../ai/README.md) and choose it in the settings.
  In our measurement it found all 55 harmful skills that the rules alone
  missed. In a real store it finds fewer, see above.
- Turn on the LLM mode of SkillSpector in the settings. In the study above it
  found clearly more. It uses your own account with the provider and sends the
  content of the skills there.
- Only install skills from sources you trust, and read `SKILL.md` and the
  scripts first. *Nothing suspicious* means that no sign of harm was found, not
  that there is none.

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
program reads them, and never run them.
[benchmark.txt](../ai/src/skillmanager_ai/benchmark.txt) lists the 1,049 skills
and says which of the harmful ones the rules miss. The training tool never
learns from them. It measures every new model with the 55 missed ones and the
460 harmless ones.
