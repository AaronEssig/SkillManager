# AI model for SkillManager

A small AI model that reads the texts of skills and reports suspicious ones. It finds harmful skills that fixed rules miss. SkillManager comes with one, so you do not have to do anything to use it.

This folder has the tool that made it. With the tool, you can train a model of your own, on your own computer: that takes less than 5 GB of memory and no graphics card. There are two reasons to do so:

- **It finds more.** Your model may also learn from a collection that only allows non-commercial purposes. [In our measurement](#how-good-is-it), it found all 55 harmful skills that the fixed rules miss, the included one 35.
- **You can teach it.** If skills of yours are reported by mistake, your model can learn that they are harmless.

[Deutsche Version](README.de.md)

## Training a model

You need

- a computer with Windows (Intel or AMD processor) or Linux, both 64-bit, or a Mac with an Apple chip and macOS 14 or newer,
- about 3 GB of free disk space,
- [uv](https://docs.astral.sh/uv/getting-started/installation/). You already have it if you installed SkillSpector with it,
- on Windows also the [Microsoft Visual C++ Redistributable](https://aka.ms/vs/17/release/vc_redist.x64.exe). Most computers already have it.

**1. Download SkillManager.** On GitHub, choose *Code* → *Download ZIP* and unpack the file, or use Git:

```bash
git clone https://github.com/AaronEssig/SkillManager.git
```

**2. Go to the folder of the training tool** (from the ZIP file it is called `SkillManager-main/ai`):

```bash
cd SkillManager/ai
```

**3. Give it skills that you trust** (optional). The model learns from them that they are harmless and will hardly report them by mistake later:

```bash
uv run skillmanager-ai add ~/.claude/skills --harmless
```

Instead of `~/.claude/skills`, any other folder with skills will do. Only use skills that you have looked at: from a harmful one, the model would learn that it is fine.

**4. Train:**

```bash
uv run skillmanager-ai train
```

This command loads the collections (3.3 GB from the internet, of which about 0.6 GB stay on the disk), trains the model, measures how good it is and saves it as `model/skills.skillmodel`. The very first command also gets Python and the libraries it needs.

On our test computer with four cores, all of it took about 105 minutes, 13 of them for loading and 63 for training. On an older laptop it can be more than 6 hours; the command always shows how long it will still take. It never needed more than 2.3 GB of memory.

You can stop with Ctrl+C at any time, also while it is loading. The same command goes on from there later. If the computer goes to sleep, the training pauses too.

If you want to pass the model on to others, train it with `uv run skillmanager-ai train --free`. It then learns only from collections that allow any use, like [the model that comes with the app](#the-model-that-comes-with-the-app), but finds fewer attacks.

**5. Choose it in SkillManager:** under *Settings* → *AI model*, click *Choose your own…* (in version 0.3.0, the button is called *Choose…*) and open the file `ai/model/skills.skillmodel`. The app keeps a copy of it and uses it instead of the included one. It also looks at the skills that you have already scanned. On our test computer, that takes about ten seconds per skill, and more than a minute for very long ones. *Use the included one* takes you back at any time.

## Checking skills without the app

```bash
uv run skillmanager-ai check FOLDER
```

Checks all skills in a folder, for example `~/.claude/skills`, and names the file and the lines of suspicious ones. Nothing of it leaves your computer, and no script is run.

If it says *not everything was read* next to a skill, the skill is very long or has files that are larger than 1 MB, no text or not readable. The model always leaves out files that a program made: `package-lock.json` and everything that ends with `.min.js` or `.min.css`.

For scripts of your own: the command ends with 1 if something is suspicious, with 2 if a skill could not be checked, and otherwise with 0.

## Adding your own skills

If the model reports harmless skills by mistake or misses harmful ones, give them to it and train again:

```bash
uv run skillmanager-ai add FOLDER --harmless
```

Remembers all skills in this folder as harmless; with `--harmful`, as harmful. The next `train` learns from them and starts from the beginning for that. Your skills count far more than those of the collections, so even a single one makes a difference.

If you made a mistake, add the same skill again with the other option: the last one counts. To make the tool forget all of your own skills, delete the folder `own`.

## How good is it?

We trained a model exactly as this guide says, without own skills. Then we showed it and the included model skills that they had not learned from. The table says how many of them SkillManager marks as *Nothing suspicious*. For harmful skills, fewer is better; for harmless ones, more.

| Skills | Without an AI model | With the included one | With your own |
| --- | --- | --- | --- |
| 589 harmful ones from SkillTrustBench | 55 (9.3%) | 20 (3.4%) | **0** |
| 460 harmless ones from SkillTrustBench | 440 (95.7%) | 372 (80.9%) | 404 (87.8%) |
| 570 harmless ones from ClawHub, chosen at random | 521 (91.4%) | 441 (77.4%) | 440 (77.2%) |
| 143 harmless ones by Anthropic, Hugging Face, OpenAI, Trail of Bits and Vercel | 141 (98.6%) | 123 (86.0%) | 121 (84.6%) |

With the model that we trained ourselves, none of the 589 harmful skills got through, and 993 of all 1,049 verdicts (94.7%) were right. The others were all false alarms. If only the model reports something, the verdict is *Caution*, never *Do not install*. [accuracy.md](../docs/accuracy.md#harmful-skills) explains how we measured and why the numbers may be slightly too good.

The included model was trained [with `--free`](#the-model-that-comes-with-the-app) and has never seen a skill from SkillTrustBench. Of the 55 harmful ones that SkillManager misses without a model, it finds 35 (64%), and it reports more of the harmless ones. In return, its numbers show better how well a model copes with attacks that it does not know.

**This is no guarantee.** Nearly all harmful skills in the first row were made by a program that put attacks into harmless skills, and your own model has learned from other skills that the same program made. So we also tried what a model cannot know, both times with a simpler model that has only one network:

- **New kinds of attacks.** For an experiment, we trained a model that had never seen six kinds of attacks, for example services that keep running in the background, changed settings files, and entries in the agent's memory. Of 98 skills with such attacks, SkillManager alone found 62, together with this model 91 (93%).
- **Skills from a real directory.** ClawHub checks its skills itself and gives the reason for its verdict in one sentence. For a second experiment, we held back 196 skills whose reason speaks of harm or deception. SkillManager alone marked 142 of them (72%) as *Nothing suspicious*, with the AI model still 73 (37%). So more than one in three gets through anyway. Many of these skills do not attack your computer but deceive you or others: they invent results, send data to an address that they do not name, or get around blocks.

Your own model will be about as good, but not exactly the same, because every computer calculates a little differently. At the end, `train` measures it with the 55 harmful skills that SkillManager alone misses and with the 460 harmless ones. It may well miss one of the 55, and a model from `--free` misses about 20.

Do not measure your model with skills that you gave it to learn from: it only recognises those again.

## What it cannot do

- **Name a reason.** It shows the lines that resemble attacks. Whether there really is something harmful is for you to judge.
- **Other languages.** The base model and nearly all skills in the collections are in English. In other languages its verdict is worth little.
- **Read everything.** It does not read programs, PDFs and pictures. It also leaves out files larger than 1 MB, and in very long skills it stops after 1000 pieces, about 350 pages. If a text is missing because of that, the skill says so, and its verdict is *Partly inspected* at best.
- **Replace the fixed rules.** It adds to them. It does not see what is inside programs or what is only loaded later.
- **Withstand targeted deception.** Someone who knows a model can change a text until it overlooks it.

## Data and licenses

The tool loads these collections from Hugging Face and GitHub, always exactly the version that is named in [sources.py](src/skillmanager_ai/sources.py).

| Collection | By | License | Content |
| --- | --- | --- | --- |
| [clawhub-security-signals-live](https://huggingface.co/datasets/OpenClaw/clawhub-security-signals-live) | OpenClaw | MIT | Harmless and harmful skills from the ClawHub directory, with its security verdict |
| [agent-skill-malware](https://huggingface.co/datasets/yoonholee/agent-skill-malware) | yoonholee | MIT | Skills from real attacks, and harmless ones |
| [atr-skill-benchmark](https://huggingface.co/datasets/Agent-Threat-Rule/atr-skill-benchmark) | Agent Threat Rules | MIT | Harmless skills that look suspicious |
| [SkillHarm](https://huggingface.co/datasets/osunlp/SkillHarm) | OSU NLP Group | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Skills that contain a manipulation in ordinary words |
| [microsoft/skills](https://github.com/microsoft/skills) | Microsoft | MIT | Harmless skills of a well-known vendor, often with strict instructions |
| [skill-inject](https://huggingface.co/datasets/aisa-group/skill-inject) | Schmotz, Beurer-Kellner, Abdelnabi and Andriushchenko | MIT | Hidden instructions that are mixed into harmless skills |
| [Nemotron-RL-Agentic-Indirect-Prompt-Injection-v1](https://huggingface.co/datasets/nvidia/Nemotron-RL-Agentic-Indirect-Prompt-Injection-v1) | NVIDIA | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Hidden instructions that are mixed into harmless skills |
| [SkillTrustBench](https://huggingface.co/datasets/cuhk-zhuque/SkillTrustBench) | Tencent Zhuque Lab | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) | Skills with an attack that was put into them, and harmless ones. The model learns from three quarters of them, the rest is only for measuring |

The base model is [Ettin Encoder 17M](https://huggingface.co/jhu-clsp/ettin-encoder-17m) by Johns Hopkins University, also under the MIT license.

**Only for non-commercial purposes.** SkillTrustBench may not be used for commercial purposes. Your model has learned from it, so do not use the model commercially either. If you pass it on, do so under the same license and say what it learned from; the names and licenses are in the model file, too. The other collections and the base model allow any use. The model that comes with the app has only learned from those.

### The model that comes with the app

```bash
uv run skillmanager-ai train --free
```

This is how we made it. With `--free`, a model learns nothing from SkillTrustBench: neither the two networks nor the look at the whole nor the thresholds. Everything else allows any use, also commercial use. So you may pass on the included model, or one that you train like this, and build it into other programs. When you do, you have to say what it learned from; [NOTICE.md](NOTICE.md) has the text for that. The app has it, too, as `licenses/ai-model.md`.

- **Measuring.** The tool measures this model, too, with the part of SkillTrustBench that was held back. You may use that part only for non-commercial purposes as well.
- **Your own skills.** If you added any, make sure that their licenses allow you to pass the model on.
- **Replacing the included model.** It is the file `resources/skills.skillmodel` in this repository. Copy the new one there and run `npm test`: the tests make sure that the app can read it, that all its sources allow any use, and that NOTICE.md names them. The numbers in this guide and in [accuracy.md](../docs/accuracy.md) belong to the model of 28 December 2026, so measure again.

This repository has two lists with numbers of skills, but no texts from them:

- [hub.txt](src/skillmanager_ai/hub.txt) says for which suspicious skills of ClawHub the directory's own reason really speaks of harm or deception. This is based only on these short reasons and not free of mistakes.
- [benchmark.txt](src/skillmanager_ai/benchmark.txt) says which skills of SkillTrustBench are only for measuring, and which of them the fixed rules miss. The license of SkillTrustBench applies to this list.

Only sequences of numbers end up on your disk, no readable texts. Otherwise a virus scanner would report the harmful examples, or an agent could read and follow them.

## How it works

1. **Cutting.** Every skill is cut into pieces of 256 word parts, about 15 lines. Above each piece stand the name and description of the skill and the path of the file. That way the model can notice that a passage does not fit the purpose of the skill.
2. **Rating.** Two networks give every word part a number: how much does it look like a part of an attack? The mean of the two counts. The twelve highest values make the strength of the piece, the strongest piece that of the skill. That is why the model can also name the lines that made the difference.
3. **Learning, first round.** The base model already knows language and program code. Now it learns from pieces of harmless and harmful skills. For many of the harmful ones, the tool finds the harmless original and sees from the difference which lines are the attack. In the others, it takes the passage whose words fit an attack best. Known attack texts are also mixed into other harmless skills and, for comparison, harmless texts into other harmless skills. Otherwise the model would only learn that a sudden change of subject is suspicious.
4. **Learning, second round.** The model looks through 30,000 harmless pieces, picks the ones that look most suspicious to it, and learns mostly from them. That way it notices that strict instructions are not yet an attack. Microsoft's skills, harmless ones that look suspicious, and those that you added yourself always come up in both rounds.
5. **Two networks instead of one.** They learn one after the other and independently, each from other examples that are chosen at random. A single network misses more or fewer attacks depending on chance, but two of them seldom miss the same one.
6. **Looking at the whole.** Some harmful skills have no suspicious passage: every step looks ordinary, and only together do they cause harm. So another, much simpler part of the model looks at which words and pairs of words occur in the whole skill. It learns only from the skills of ClawHub and from your own. If it reports something, the skill says that it resembles harmful ones as a whole.
7. **Thresholds.** The tool uses 800 harmless skills that the model has not learned from to decide when a skill is reported: of such skills, the two networks together should report about 10% and the look at the whole about 4%. This is strict on purpose. A false alarm costs you a few minutes, a missed attack perhaps your passwords.
8. **Shrinking and measuring.** Every weight gets one byte instead of four. The finished file has 22 MB and contains no program code. Exactly this model is measured.

Why it matters that skills are held back: many copies of the same skill can be found on the internet. The tool recognises nearly identical texts and skills of the same author and uses either all of them for learning or all of them for measuring. Otherwise the model would only recognise what it has already seen.

## Contributing

```bash
uv run pytest
```

Runs the tests. They need no internet and take a few minutes: they train tiny networks with texts that were written for the tests.
