# AI model for SkillManager

A small AI model that reads the texts of skills and reports suspicious ones. It finds some of the harmful skills that fixed rules miss. You train the model yourself, on your own computer: it needs less than 5 GB of memory and no graphics card. After that, SkillManager uses it in every scan.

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

On our test computer with four cores, all of it took 57 minutes, 12 of them for loading and 33 for training. On an older laptop it can be more than two hours; the command always shows how long it will still take. It never needed more than 2.1 GB of memory.

You can stop with Ctrl+C at any time, also while it is loading. The same command goes on from there later. If the computer goes to sleep, the training pauses too.

**5. Choose it in SkillManager:** under *Settings* → *AI model*, click *Choose…* and open the file `ai/model/skills.skillmodel`. The app keeps a copy of it and also looks at the skills that you have already scanned.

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

Remembers all skills in this folder as harmless; with `--harmful`, as harmful. The next `train` learns from them and starts from the beginning for that.

If you made a mistake, add the same skill again with the other option: the last one counts. To make the tool forget all of your own skills, delete the folder `own`.

An experiment with 216 harmless skills of one vendor and six harmful ones that the model had missed: before, it reported two of 45 of the harmless ones by mistake, afterwards none. Of the six harmful ones, it then found five.

## How good is it?

We trained a model exactly as this guide says, without own skills, and then showed it skills that played no part in learning or in choosing the settings. The table says how many of them SkillManager calls *Safe*. For harmful skills, fewer is better; for harmless ones, more.

| Skills | SkillManager alone | With the AI model |
| --- | --- | --- |
| 774 harmful ones | 80 (10.3%) | 50 (6.5%) |
| 390 harmless ones | 375 (96.2%) | 370 (94.9%) |
| 144 harmless ones by Anthropic, Hugging Face, OpenAI, Trail of Bits and Vercel | 142 (98.6%) | 136 (94.4%) |

So the model finds 30 of the 80 harmful skills that SkillManager alone misses. In return, it wrongly reports about one to four of a hundred harmless ones, most likely those that are about security themselves. If only the model reports something, the verdict is *Caution*, never *Do not install*.

- It is **good** at skills that secretly set up a program that keeps running: 19 of 19.
- It is **bad** at instructions that steer the agent in another direction with ordinary words (2 of 22) and at changed settings files (2 of 11).

The first two rows are skills from SkillTrustBench. Most of the harmful ones were made by a program that put attacks into harmless skills; real attacks can be harder to find. Your own model will be about as good, but not exactly the same, because every computer calculates a little differently. At the end, `train` measures it with the same 80 harmful skills and 400 harmless ones.

Do not measure your model with skills that you gave it to learn from: it only recognises those again.

## What it cannot do

- **Name a reason.** It shows the lines that resemble attacks. Whether there really is something harmful is for you to judge.
- **Other languages.** The base model and nearly all skills in the collections are in English. In other languages its verdict is worth little.
- **Read everything.** It does not read programs, PDFs and pictures. It also leaves out files larger than 1 MB, and of very long skills it only reads the first 200 pieces, about 70 pages. If a text is missing because of that, the skill says so.
- **Find real malware reliably.** SkillManager's fixed rules are better at recognising commands that download and start something. The model adds to them and does not replace them.
- **Withstand targeted deception.** Someone who knows a model can change a text until it overlooks it.

## Data and licenses

The tool loads these collections from Hugging Face and GitHub, always exactly the version that is named in [sources.py](src/skillmanager_ai/sources.py). Nothing of them is in this repository.

| Collection | By | License | Content |
| --- | --- | --- | --- |
| [clawhub-security-signals-live](https://huggingface.co/datasets/OpenClaw/clawhub-security-signals-live) | OpenClaw | MIT | Harmless and harmful skills from the ClawHub directory, with its security verdict |
| [agent-skill-malware](https://huggingface.co/datasets/yoonholee/agent-skill-malware) | yoonholee | MIT | Skills from real attacks, and harmless ones |
| [atr-skill-benchmark](https://huggingface.co/datasets/Agent-Threat-Rule/atr-skill-benchmark) | Agent Threat Rules | MIT | Harmless skills that look suspicious |
| [SkillHarm](https://huggingface.co/datasets/osunlp/SkillHarm) | OSU NLP Group | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Skills that contain a manipulation in ordinary words |
| [microsoft/skills](https://github.com/microsoft/skills) | Microsoft | MIT | Harmless skills of a well-known vendor, often with strict instructions |
| [skill-inject](https://huggingface.co/datasets/aisa-group/skill-inject) | Schmotz, Beurer-Kellner, Abdelnabi and Andriushchenko | MIT | Hidden instructions that are mixed into harmless skills |
| [Nemotron-RL-Agentic-Indirect-Prompt-Injection-v1](https://huggingface.co/datasets/nvidia/Nemotron-RL-Agentic-Indirect-Prompt-Injection-v1) | NVIDIA | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Hidden instructions that are mixed into harmless skills |
| [SkillTrustBench](https://huggingface.co/datasets/cuhk-zhuque/SkillTrustBench) | Tencent Zhuque Lab | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) | **Only for measuring** |

The base model is [Ettin Encoder 17M](https://huggingface.co/jhu-clsp/ettin-encoder-17m) by Johns Hopkins University, also under the MIT license.

SkillTrustBench is only used for measuring, because this collection may not be used for commercial purposes. Nothing of it is in the finished model.

Only sequences of numbers end up on your disk, no readable texts. Otherwise a virus scanner would report the harmful examples, or an agent could read and follow them.

The licenses of the other collections and of the base model also allow you to pass on your model. Say what it learned from when you do; the names and licenses are in the model file, too.

## How it works

1. **Cutting.** Every skill is cut into pieces of 256 word parts, about 15 lines. Above each piece stand the name and description of the skill and the path of the file. That way the model can notice that a passage does not fit the purpose of the skill.
2. **Rating.** The network gives every word part a number: how much does it look like a part of an attack? The twelve highest numbers make the strength of the piece, the strongest piece that of the skill. That is why the model can also name the lines that made the difference.
3. **Learning, first round.** The base model already knows language and program code. Now it learns from randomly chosen pieces of harmless and harmful skills. For this, known attack texts are also mixed into harmless skills and, for comparison, harmless texts into other harmless skills. Otherwise it would only learn that a sudden change of subject is suspicious.
4. **Learning, second round.** The model looks through 30,000 harmless pieces, picks the ones that look most suspicious to it, and learns mostly from them. That way it notices that strict instructions are not yet an attack. Microsoft's skills and those that you added yourself always come up in both rounds.
5. **Two networks, one result.** Which examples a network sees is partly chance, and it learns wrong things from that, too. So the tool trains two networks, each from the beginning and with other examples, and takes the mean of their weights. The result is a single network that is as fast as either of them, but better at telling skills apart. With `train --networks 3` it trains three; that takes longer and brought little more in our experiments.
6. **Threshold.** The tool uses 800 harmless skills that the model has not learned from to decide from which strength on a skill is reported: of such skills, it should report about 0.5%.
7. **Shrinking and measuring.** Every weight gets one byte instead of four. The finished file has 18 MB and contains no program code. Exactly this network is measured.

Why it matters that skills are held back: many copies of the same skill can be found on the internet. The tool recognises nearly identical texts and skills of the same author and uses either all of them for learning or all of them for measuring. Otherwise the model would only recognise what it has already seen.

## Contributing

```bash
uv run pytest
```

Runs the tests. They need no internet and take one to two minutes: they train tiny networks with texts that were written for the tests.
