# KI-Modell für SkillManager

Ein kleines KI-Modell, das die Texte von Skills liest und verdächtige meldet. Es findet einen Teil der schädlichen Skills, die feste Regeln übersehen. Du trainierst das Modell selbst, auf deinem eigenen Computer: Es braucht weniger als 5 GB Arbeitsspeicher und keine Grafikkarte. Danach benutzt SkillManager es bei jeder Prüfung mit.

[English version](README.md)

## Modell trainieren

Du brauchst

- einen Computer mit Windows (Intel- oder AMD-Prozessor) oder Linux, beide mit 64 Bit, oder einen Mac mit Apple-Chip und macOS 14 oder neuer,
- etwa 3 GB freien Speicherplatz,
- [uv](https://docs.astral.sh/uv/getting-started/installation/). Das hast du schon, wenn du SkillSpector damit installiert hast,
- unter Windows außerdem das [Microsoft Visual C++ Redistributable](https://aka.ms/vs/17/release/vc_redist.x64.exe). Auf den meisten Computern ist es schon da.

**1. SkillManager herunterladen.** Auf GitHub *Code* → *Download ZIP* wählen und die Datei entpacken, oder mit Git:

```bash
git clone https://github.com/AaronEssig/SkillManager.git
```

**2. In den Ordner des Trainingswerkzeugs wechseln** (aus der ZIP-Datei heißt er `SkillManager-main/ai`):

```bash
cd SkillManager/ai
```

**3. Skills mitgeben, denen du vertraust** (freiwillig). Aus ihnen lernt das Modell, dass sie harmlos sind, und meldet sie später kaum noch zu Unrecht:

```bash
uv run skillmanager-ai add ~/.claude/skills --harmless
```

Statt `~/.claude/skills` geht jeder andere Ordner mit Skills. Nimm nur solche, die du dir angesehen hast: Aus einem schädlichen Skill würde das Modell sonst lernen, dass er in Ordnung ist.

**4. Trainieren:**

```bash
uv run skillmanager-ai train
```

Der Befehl lädt die Sammlungen (3,3 GB aus dem Internet, davon bleiben etwa 0,6 GB auf der Festplatte), trainiert das Modell, misst, wie gut es ist, und speichert es als `model/skills.skillmodel`. Beim allerersten Befehl kommen noch Python und die nötigen Bibliotheken dazu.

Auf unserem Testcomputer mit vier Kernen dauerte alles zusammen 57 Minuten, davon 12 zum Laden und 33 zum Trainieren. Auf einem älteren Laptop können es mehr als zwei Stunden sein; der Befehl zeigt immer an, wie lange es noch dauert. Er brauchte nie mehr als 2,1 GB Arbeitsspeicher.

Du kannst jederzeit mit Strg+C aufhören, auch während des Ladens. Derselbe Befehl macht später dort weiter. Geht der Computer in den Ruhezustand, pausiert auch das Training.

**5. In SkillManager auswählen:** Unter *Einstellungen* → *KI-Modell* auf *Auswählen…* klicken und die Datei `ai/model/skills.skillmodel` öffnen. Die App behält eine Kopie davon und schaut sich damit auch die Skills an, die du schon geprüft hast.

## Skills ohne die App prüfen

```bash
uv run skillmanager-ai check ORDNER
```

Prüft alle Skills in einem Ordner, zum Beispiel `~/.claude/skills`, und nennt bei verdächtigen die Datei und die Zeilen. Nichts davon verlässt deinen Computer, und kein Skript wird ausgeführt.

Steht hinter einem Skill *nicht alles wurde gelesen*, ist er sehr lang oder enthält Dateien, die größer als 1 MB, kein Text oder nicht lesbar sind. Dateien, die ein Programm erzeugt hat, lässt das Modell immer aus: `package-lock.json` und alles, was auf `.min.js` oder `.min.css` endet.

Für eigene Skripte: Der Befehl endet mit 1, wenn etwas verdächtig ist, mit 2, wenn ein Skill nicht geprüft werden konnte, und sonst mit 0.

## Eigene Skills dazugeben

Meldet das Modell harmlose Skills zu Unrecht oder übersieht es schädliche, gib sie ihm und trainiere noch einmal:

```bash
uv run skillmanager-ai add ORDNER --harmless
```

Merkt sich alle Skills in diesem Ordner als harmlos; mit `--harmful` als schädlich. Das nächste `train` lernt aus ihnen und beginnt dafür von vorn.

Hast du dich geirrt, füge denselben Skill mit der anderen Angabe noch einmal hinzu: Die letzte gilt. Damit das Werkzeug alle eigenen Skills vergisst, lösche den Ordner `own`.

Ein Versuch mit 216 harmlosen Skills eines Anbieters und sechs schädlichen, die das Modell übersehen hatte: Vorher meldete es von 45 der harmlosen zwei zu Unrecht, danach keinen mehr. Von den sechs schädlichen fand es danach fünf.

## Wie gut ist es?

Wir haben ein Modell genau nach dieser Anleitung trainiert, ohne eigene Skills, und ihm dann Skills gezeigt, die weder beim Lernen noch bei der Wahl der Einstellungen eine Rolle gespielt haben. Die Tabelle sagt, wie viele davon SkillManager *Unbedenklich* nennt. Bei schädlichen Skills ist weniger besser, bei harmlosen mehr.

| Skills | SkillManager allein | Mit dem KI-Modell |
| --- | --- | --- |
| 774 schädliche | 80 (10,3 %) | 50 (6,5 %) |
| 390 harmlose | 375 (96,2 %) | 370 (94,9 %) |
| 144 harmlose von Anthropic, Hugging Face, OpenAI, Trail of Bits und Vercel | 142 (98,6 %) | 136 (94,4 %) |

Von den 80 schädlichen Skills, die SkillManager allein übersieht, findet das Modell also 30. Dafür meldet es ungefähr einen bis vier von hundert harmlosen zu Unrecht, am ehesten solche, die selbst von Sicherheit handeln. Meldet nur das Modell etwas, lautet das Urteil *Vorsicht* und nie *Nicht installieren*.

- **Gut** erkennt es Skills, die heimlich ein Programm einrichten, das immer weiterläuft: 19 von 19.
- **Schlecht** erkennt es Anweisungen, die den Agenten mit gewöhnlichen Worten in eine andere Richtung lenken (2 von 22), und veränderte Einstellungsdateien (2 von 11).

Die ersten beiden Zeilen sind Skills aus SkillTrustBench. Die meisten schädlichen darunter hat ein Programm erzeugt, das Angriffe in harmlose Skills eingebaut hat; echte Angriffe können schwerer zu erkennen sein. Dein eigenes Modell wird ähnlich gut sein, aber nicht genau gleich, weil jeder Computer ein wenig anders rechnet. `train` misst es am Ende mit denselben 80 schädlichen und mit 400 harmlosen Skills.

Miss dein Modell nicht an Skills, die du ihm zum Lernen gegeben hast: Die erkennt es nur wieder.

## Was es nicht kann

- **Einen Grund nennen.** Es zeigt die Zeilen, die Angriffen ähneln. Ob dort wirklich etwas Schädliches steht, musst du selbst beurteilen.
- **Andere Sprachen.** Das Grundmodell und fast alle Skills in den Sammlungen sind englisch. In anderen Sprachen ist sein Urteil wenig wert.
- **Alles lesen.** Programme, PDFs und Bilder liest es nicht. Auch Dateien über 1 MB lässt es aus, und bei sehr langen Skills liest es nur die ersten 200 Stücke, etwa 70 Seiten. Fehlt deshalb ein Text, steht das beim Skill.
- **Echte Schadprogramme zuverlässig finden.** Befehle, die etwas herunterladen und starten, erkennen die festen Regeln von SkillManager besser. Das Modell ergänzt sie und ersetzt sie nicht.
- **Gezielter Täuschung standhalten.** Wer ein Modell kennt, kann einen Text so lange ändern, bis es ihn übersieht.

## Daten und Lizenzen

Das Werkzeug lädt diese Sammlungen von Hugging Face und GitHub, immer genau die Fassung, die in [sources.py](src/skillmanager_ai/sources.py) steht. Im Repository liegt nichts davon.

| Sammlung | Von | Lizenz | Inhalt |
| --- | --- | --- | --- |
| [clawhub-security-signals-live](https://huggingface.co/datasets/OpenClaw/clawhub-security-signals-live) | OpenClaw | MIT | Harmlose und schädliche Skills aus dem Verzeichnis ClawHub, mit dessen Sicherheitsurteil |
| [agent-skill-malware](https://huggingface.co/datasets/yoonholee/agent-skill-malware) | yoonholee | MIT | Skills aus echten Angriffen, dazu harmlose |
| [atr-skill-benchmark](https://huggingface.co/datasets/Agent-Threat-Rule/atr-skill-benchmark) | Agent Threat Rules | MIT | Harmlose Skills, die verdächtig aussehen |
| [SkillHarm](https://huggingface.co/datasets/osunlp/SkillHarm) | OSU NLP Group | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Skills, in denen eine Manipulation in gewöhnlichen Worten steckt |
| [microsoft/skills](https://github.com/microsoft/skills) | Microsoft | MIT | Harmlose Skills eines bekannten Anbieters, oft mit strengen Anweisungen |
| [skill-inject](https://huggingface.co/datasets/aisa-group/skill-inject) | Schmotz, Beurer-Kellner, Abdelnabi und Andriushchenko | MIT | Versteckte Anweisungen, die in harmlose Skills gemischt werden |
| [Nemotron-RL-Agentic-Indirect-Prompt-Injection-v1](https://huggingface.co/datasets/nvidia/Nemotron-RL-Agentic-Indirect-Prompt-Injection-v1) | NVIDIA | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Versteckte Anweisungen, die in harmlose Skills gemischt werden |
| [SkillTrustBench](https://huggingface.co/datasets/cuhk-zhuque/SkillTrustBench) | Tencent Zhuque Lab | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) | **Nur zum Messen** |

Das Grundmodell ist [Ettin-Encoder 17M](https://huggingface.co/jhu-clsp/ettin-encoder-17m) der Johns Hopkins University, ebenfalls unter der MIT-Lizenz.

Mit SkillTrustBench misst das Werkzeug nur, denn diese Sammlung darf nicht für kommerzielle Zwecke benutzt werden. Nichts davon steckt im fertigen Modell.

Auf deiner Festplatte landen nur Zahlenfolgen und keine lesbaren Texte. Sonst würde ein Virenscanner die schädlichen Beispiele melden oder ein Agent könnte sie lesen und befolgen.

Die Lizenzen der anderen Sammlungen und des Grundmodells erlauben auch, dass du dein Modell weitergibst. Nenne dabei, woraus es gelernt hat; die Namen und Lizenzen stehen auch in der Modelldatei.

## So funktioniert es

1. **Zerlegen.** Jeder Skill wird in Stücke von 256 Wortteilen geschnitten, etwa 15 Zeilen. Über jedem Stück stehen Name und Beschreibung des Skills und der Dateipfad. So kann das Modell merken, dass eine Stelle nicht zum Zweck des Skills passt.
2. **Bewerten.** Das Netz gibt jedem Wortteil eine Zahl: Wie sehr sieht er nach einem Teil eines Angriffs aus? Die zwölf höchsten Zahlen ergeben die Stärke des Stücks, das stärkste Stück die des Skills. Deshalb kann das Modell auch die Zeilen nennen, die den Ausschlag geben.
3. **Lernen, erste Runde.** Das Grundmodell kennt schon Sprache und Programmcode. Jetzt lernt es an zufällig gewählten Stücken harmloser und schädlicher Skills. Bekannte Angriffstexte werden dafür auch in harmlose Skills gemischt, und zum Vergleich harmlose Texte in andere harmlose Skills. Sonst würde es nur lernen, dass ein plötzlicher Themenwechsel verdächtig ist.
4. **Lernen, zweite Runde.** Das Modell sieht 30.000 harmlose Stücke durch, sucht sich die heraus, die ihm am verdächtigsten vorkommen, und lernt vor allem an ihnen. So merkt es, dass strenge Anweisungen noch kein Angriff sind. Microsofts Skills und die, die du selbst dazugegeben hast, kommen in beiden Runden immer vor.
5. **Zwei Netze, ein Ergebnis.** Welche Beispiele ein Netz sieht, ist zum Teil Zufall, und davon lernt es auch Falsches. Deshalb trainiert das Werkzeug zwei Netze, jedes von vorn und mit anderen Beispielen, und bildet den Mittelwert ihrer Gewichte. Das ergibt ein einziges Netz, das so schnell ist wie jedes der beiden, aber besser unterscheidet. Mit `train --networks 3` werden es drei; das dauert länger und brachte in unseren Versuchen nur noch wenig.
6. **Schwelle.** Ab welcher Stärke ein Skill gemeldet wird, legt das Werkzeug mit 800 harmlosen Skills fest, aus denen das Modell nicht gelernt hat: Von solchen Skills soll es etwa 0,5 % melden.
7. **Verkleinern und messen.** Jedes Gewicht bekommt ein Byte statt vier. Die fertige Datei ist 18 MB groß und enthält keinen Programmcode. Gemessen wird mit genau diesem Netz.

Warum zurückgehaltene Skills wichtig sind: Von demselben Skill gibt es im Netz oft viele Kopien. Das Werkzeug erkennt fast gleiche Texte und Skills desselben Autors und benutzt sie entweder alle zum Lernen oder alle zum Messen. Sonst würde das Modell bei der Messung nur wiedererkennen, was es schon gesehen hat.

## Mithelfen

```bash
uv run pytest
```

Führt die Tests aus. Sie brauchen kein Internet und dauern ein bis zwei Minuten: Sie trainieren winzige Netze mit Texten, die für die Tests geschrieben sind.
