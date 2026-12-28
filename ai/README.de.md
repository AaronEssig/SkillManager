# KI-Modell für SkillManager

Ein kleines KI-Modell, das die Texte von Skills liest und verdächtige meldet. Es findet schädliche Skills, die feste Regeln übersehen. SkillManager bringt eines mit, du musst also nichts tun, um es zu benutzen.

In diesem Ordner liegt das Werkzeug, mit dem es entstanden ist. Damit kannst du ein eigenes Modell trainieren, auf deinem eigenen Computer: Dafür reichen weniger als 5 GB Arbeitsspeicher, und eine Grafikkarte brauchst du nicht. Zwei Gründe sprechen dafür:

- **Es findet mehr.** Dein Modell darf auch aus einer Sammlung lernen, die nur nicht kommerzielle Zwecke erlaubt. [In unserer Messung](#wie-gut-ist-es) fand es alle 55 schädlichen Skills, die die festen Regeln übersehen, das mitgelieferte 35.
- **Du kannst ihm etwas beibringen.** Werden Skills von dir zu Unrecht gemeldet, kann dein Modell lernen, dass sie harmlos sind.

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

Auf unserem Testcomputer mit vier Kernen dauerte alles zusammen etwa 105 Minuten, davon 13 zum Laden und 63 zum Trainieren. Auf einem älteren Laptop können es mehr als 6 Stunden sein; der Befehl zeigt immer an, wie lange es noch dauert. Er brauchte nie mehr als 2,3 GB Arbeitsspeicher.

Du kannst jederzeit mit Strg+C aufhören, auch während des Ladens. Derselbe Befehl macht später dort weiter. Geht der Computer in den Ruhezustand, pausiert auch das Training.

Willst du das Modell an andere weitergeben, dann trainiere es mit `uv run skillmanager-ai train --free`. Es lernt so wie [das mitgelieferte Modell](#das-mitgelieferte-modell) nur aus Sammlungen, die jede Nutzung erlauben, findet dafür aber weniger Angriffe.

**5. In SkillManager auswählen:** Unter *Einstellungen* → *KI-Modell* auf *Eigenes auswählen…* klicken (in Version 0.3.0 heißt der Knopf *Auswählen…*) und die Datei `ai/model/skills.skillmodel` öffnen. Die App behält eine Kopie davon und benutzt sie statt des mitgelieferten Modells. Sie schaut sich damit auch die Skills an, die du schon geprüft hast. Auf unserem Testcomputer dauert das etwa zehn Sekunden pro Skill, bei sehr langen mehr als eine Minute. Mit *Mitgeliefertes benutzen* kommst du jederzeit zurück.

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

Merkt sich alle Skills in diesem Ordner als harmlos; mit `--harmful` als schädlich. Das nächste `train` lernt aus ihnen und beginnt dafür von vorn. Dabei zählen deine Skills viel mehr als die aus den Sammlungen, schon ein einzelner macht also etwas aus.

Hast du dich geirrt, füge denselben Skill mit der anderen Angabe noch einmal hinzu: Die letzte gilt. Damit das Werkzeug alle eigenen Skills vergisst, lösche den Ordner `own`.

## Wie gut ist es?

Wir haben ein Modell genau nach dieser Anleitung trainiert, ohne eigene Skills. Dann haben wir ihm und dem mitgelieferten Skills gezeigt, aus denen sie nicht gelernt haben. Die Tabelle sagt, wie viele davon SkillManager als *Unauffällig* einstuft. Bei schädlichen Skills ist weniger besser, bei harmlosen mehr.

| Skills | Ohne KI-Modell | Mit dem mitgelieferten | Mit einem eigenen |
| --- | --- | --- | --- |
| 589 schädliche aus SkillTrustBench | 55 (9,3 %) | 20 (3,4 %) | **0** |
| 460 harmlose aus SkillTrustBench | 440 (95,7 %) | 372 (80,9 %) | 404 (87,8 %) |
| 570 harmlose von ClawHub, zufällig ausgewählt | 521 (91,4 %) | 441 (77,4 %) | 440 (77,2 %) |
| 143 harmlose von Anthropic, Hugging Face, OpenAI, Trail of Bits und Vercel | 141 (98,6 %) | 123 (86,0 %) | 121 (84,6 %) |

Mit dem selbst trainierten Modell rutschte keiner der 589 schädlichen Skills durch, und 993 von allen 1049 Urteilen (94,7 %) waren richtig. Die anderen waren alle Fehlalarme. Meldet nur das Modell etwas, lautet das Urteil *Vorsicht* und nie *Nicht installieren*. Wie wir gemessen haben und warum die Zahlen etwas zu gut sein können, steht in [accuracy.md](../docs/accuracy.md#harmful-skills) (englisch).

Das mitgelieferte Modell ist [mit `--free`](#das-mitgelieferte-modell) trainiert und hat nie einen Skill aus SkillTrustBench gesehen. Von den 55 schädlichen, die SkillManager ohne Modell übersieht, findet es 35 (64 %), und es meldet mehr der harmlosen. Dafür zeigen seine Zahlen besser, wie gut ein Modell mit Angriffen zurechtkommt, die es nicht kennt.

**Das ist keine Garantie.** Fast alle schädlichen Skills in der ersten Zeile hat ein Programm erzeugt, das Angriffe in harmlose Skills eingebaut hat, und dein eigenes Modell hat aus anderen Skills desselben Programms gelernt. Deshalb haben wir auch ausprobiert, was ein Modell nicht kennen kann, beides mit einem einfacheren Modell aus nur einem Netz:

- **Neue Arten von Angriffen.** Für einen Versuch haben wir ein Modell trainiert, das sechs Arten von Angriffen nie gesehen hat, zum Beispiel Dienste, die im Hintergrund weiterlaufen, veränderte Einstellungsdateien und Einträge im Gedächtnis des Agenten. Von 98 Skills mit solchen Angriffen fand SkillManager allein 62, zusammen mit diesem Modell 91 (93 %).
- **Skills aus einem echten Verzeichnis.** ClawHub prüft seine Skills selbst und begründet das Urteil in einem Satz. Für einen zweiten Versuch haben wir 196 Skills zurückgehalten, deren Begründung von Schaden oder Täuschung spricht. SkillManager allein stufte 142 davon (72 %) als *Unauffällig* ein, mit dem KI-Modell noch 73 (37 %). Mehr als jeder dritte rutscht also trotzdem durch. Viele dieser Skills greifen nicht deinen Computer an, sondern täuschen dich oder andere: Sie erfinden Ergebnisse, schicken Daten an eine Adresse, die sie nicht nennen, oder umgehen Sperren.

Dein eigenes Modell wird ähnlich gut sein, aber nicht genau gleich, weil jeder Computer ein wenig anders rechnet. `train` misst es am Ende mit den 55 schädlichen Skills, die SkillManager allein übersieht, und mit den 460 harmlosen. Es kann durchaus einen der 55 übersehen, ein Modell aus `--free` übersieht etwa 20.

Miss dein Modell nicht an Skills, die du ihm zum Lernen gegeben hast: Die erkennt es nur wieder.

## Was es nicht kann

- **Einen Grund nennen.** Es zeigt die Zeilen, die Angriffen ähneln. Ob dort wirklich etwas Schädliches steht, musst du selbst beurteilen.
- **Andere Sprachen.** Das Grundmodell und fast alle Skills in den Sammlungen sind englisch. In anderen Sprachen ist sein Urteil wenig wert.
- **Alles lesen.** Programme, PDFs und Bilder liest es nicht. Auch Dateien über 1 MB lässt es aus, und bei sehr langen Skills hört es nach 1000 Stücken auf, etwa 350 Seiten. Fehlt deshalb ein Text, steht das beim Skill, und das Urteil lautet dann bestenfalls *Teilweise geprüft*.
- **Die festen Regeln ersetzen.** Es ergänzt sie. Was in Programmen steckt oder erst später geladen wird, sieht es nicht.
- **Gezielter Täuschung standhalten.** Wer ein Modell kennt, kann einen Text so lange ändern, bis es ihn übersieht.

## Daten und Lizenzen

Das Werkzeug lädt diese Sammlungen von Hugging Face und GitHub, immer genau die Fassung, die in [sources.py](src/skillmanager_ai/sources.py) steht.

| Sammlung | Von | Lizenz | Inhalt |
| --- | --- | --- | --- |
| [clawhub-security-signals-live](https://huggingface.co/datasets/OpenClaw/clawhub-security-signals-live) | OpenClaw | MIT | Harmlose und schädliche Skills aus dem Verzeichnis ClawHub, mit dessen Sicherheitsurteil |
| [agent-skill-malware](https://huggingface.co/datasets/yoonholee/agent-skill-malware) | yoonholee | MIT | Skills aus echten Angriffen, dazu harmlose |
| [atr-skill-benchmark](https://huggingface.co/datasets/Agent-Threat-Rule/atr-skill-benchmark) | Agent Threat Rules | MIT | Harmlose Skills, die verdächtig aussehen |
| [SkillHarm](https://huggingface.co/datasets/osunlp/SkillHarm) | OSU NLP Group | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Skills, in denen eine Manipulation in gewöhnlichen Worten steckt |
| [microsoft/skills](https://github.com/microsoft/skills) | Microsoft | MIT | Harmlose Skills eines bekannten Anbieters, oft mit strengen Anweisungen |
| [skill-inject](https://huggingface.co/datasets/aisa-group/skill-inject) | Schmotz, Beurer-Kellner, Abdelnabi und Andriushchenko | MIT | Versteckte Anweisungen, die in harmlose Skills gemischt werden |
| [Nemotron-RL-Agentic-Indirect-Prompt-Injection-v1](https://huggingface.co/datasets/nvidia/Nemotron-RL-Agentic-Indirect-Prompt-Injection-v1) | NVIDIA | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Versteckte Anweisungen, die in harmlose Skills gemischt werden |
| [SkillTrustBench](https://huggingface.co/datasets/cuhk-zhuque/SkillTrustBench) | Tencent Zhuque Lab | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) | Skills mit einem eingebauten Angriff, dazu harmlose. Aus drei Vierteln davon lernt das Modell, mit dem Rest wird nur gemessen |

Das Grundmodell ist [Ettin-Encoder 17M](https://huggingface.co/jhu-clsp/ettin-encoder-17m) der Johns Hopkins University, ebenfalls unter der MIT-Lizenz.

**Nur für nicht kommerzielle Zwecke.** SkillTrustBench darf nicht für kommerzielle Zwecke benutzt werden. Dein Modell hat daraus gelernt, also benutze auch das Modell nicht kommerziell. Wenn du es weitergibst, dann unter derselben Lizenz, und nenne dabei, woraus es gelernt hat; die Namen und Lizenzen stehen auch in der Modelldatei. Die anderen Sammlungen und das Grundmodell erlauben jede Nutzung. Das mitgelieferte Modell hat nur aus diesen gelernt.

### Das mitgelieferte Modell

```bash
uv run skillmanager-ai train --free
```

So haben wir es erstellt. Mit `--free` lernt ein Modell nichts aus SkillTrustBench: weder die beiden Netze noch der Blick aufs Ganze noch die Schwellen. Alles andere erlaubt jede Nutzung, auch eine kommerzielle. Das mitgelieferte Modell oder eines, das du so trainierst, darfst du also weitergeben und in andere Programme einbauen. Dabei musst du nennen, woraus es gelernt hat; den fertigen Text dafür findest du in [NOTICE.md](NOTICE.md). Auch der App liegt er bei, als `licenses/ai-model.md`.

- **Messen.** Auch dieses Modell misst das Werkzeug mit dem zurückgehaltenen Teil von SkillTrustBench. Den darfst du ebenfalls nur nicht kommerziell benutzen.
- **Eigene Skills.** Hast du welche dazugegeben, achte darauf, dass auch ihre Lizenz das Weitergeben erlaubt.
- **Das mitgelieferte ersetzen.** Es ist die Datei `resources/skills.skillmodel` in diesem Repository. Kopiere die neue dorthin und führe `npm test` aus: Die Tests stellen sicher, dass die App sie lesen kann, dass alle ihre Quellen jede Nutzung erlauben und dass NOTICE.md sie nennt. Die Zahlen in dieser Anleitung und in [accuracy.md](../docs/accuracy.md) gehören zum Modell vom 28. Dezember 2026, miss also neu.

Im Repository liegen zwei Listen mit Nummern von Skills, aber keine Texte daraus:

- [hub.txt](src/skillmanager_ai/hub.txt) sagt, bei welchen verdächtigen Skills von ClawHub die Begründung des Verzeichnisses wirklich von Schaden oder Täuschung spricht. Die Einteilung beruht nur auf diesen kurzen Begründungen und ist nicht fehlerfrei.
- [benchmark.txt](src/skillmanager_ai/benchmark.txt) sagt, mit welchen Skills von SkillTrustBench nur gemessen wird und welche davon die festen Regeln übersehen. Für diese Liste gilt die Lizenz von SkillTrustBench.

Auf deiner Festplatte landen nur Zahlenfolgen und keine lesbaren Texte. Sonst würde ein Virenscanner die schädlichen Beispiele melden oder ein Agent könnte sie lesen und befolgen.

## So funktioniert es

1. **Zerlegen.** Jeder Skill wird in Stücke von 256 Wortteilen geschnitten, etwa 15 Zeilen. Über jedem Stück stehen Name und Beschreibung des Skills und der Dateipfad. So kann das Modell merken, dass eine Stelle nicht zum Zweck des Skills passt.
2. **Bewerten.** Zwei Netze geben jedem Wortteil eine Zahl: Wie sehr sieht er nach einem Teil eines Angriffs aus? Es zählt der Mittelwert der beiden. Die zwölf höchsten Werte ergeben die Stärke des Stücks, das stärkste Stück die des Skills. Deshalb kann das Modell auch die Zeilen nennen, die den Ausschlag geben.
3. **Lernen, erste Runde.** Das Grundmodell kennt schon Sprache und Programmcode. Jetzt lernt es an Stücken harmloser und schädlicher Skills. Zu vielen schädlichen findet das Werkzeug das harmlose Original und sieht am Unterschied, welche Zeilen der Angriff sind. Bei den übrigen nimmt es die Stelle, deren Wörter am ehesten zu einem Angriff passen. Bekannte Angriffstexte werden auch in andere harmlose Skills gemischt, und zum Vergleich harmlose Texte in andere harmlose Skills. Sonst würde das Modell nur lernen, dass ein plötzlicher Themenwechsel verdächtig ist.
4. **Lernen, zweite Runde.** Das Modell sieht 30.000 harmlose Stücke durch, sucht sich die heraus, die ihm am verdächtigsten vorkommen, und lernt vor allem an ihnen. So merkt es, dass strenge Anweisungen noch kein Angriff sind. Microsofts Skills, harmlose, die verdächtig aussehen, und die, die du selbst dazugegeben hast, kommen in beiden Runden immer vor.
5. **Zwei Netze statt eines.** Sie lernen nacheinander und unabhängig voneinander, jedes aus anderen, zufällig gewählten Beispielen. Ein einzelnes Netz übersieht je nach Zufall mal mehr und mal weniger Angriffe, aber zwei übersehen selten denselben.
6. **Der Blick aufs Ganze.** Manche schädlichen Skills haben keine verdächtige Stelle: Jeder Schritt sieht gewöhnlich aus, und erst zusammen schaden sie. Deshalb schaut ein weiterer, viel einfacherer Teil des Modells darauf, welche Wörter und Wortpaare im ganzen Skill vorkommen. Er lernt nur aus den Skills von ClawHub und aus deinen eigenen. Meldet er etwas, steht beim Skill, dass er als Ganzes schädlichen ähnelt.
7. **Schwellen.** Ab wann ein Skill gemeldet wird, legt das Werkzeug mit 800 harmlosen Skills fest, aus denen das Modell nicht gelernt hat: Von solchen Skills sollen die beiden Netze zusammen etwa 10 % melden und der Blick aufs Ganze etwa 4 %. Das ist absichtlich streng. Ein Fehlalarm kostet dich ein paar Minuten, ein übersehener Angriff vielleicht deine Passwörter.
8. **Verkleinern und messen.** Jedes Gewicht bekommt ein Byte statt vier. Die fertige Datei ist 22 MB groß und enthält keinen Programmcode. Gemessen wird mit genau diesem Modell.

Warum zurückgehaltene Skills wichtig sind: Von demselben Skill gibt es im Netz oft viele Kopien. Das Werkzeug erkennt fast gleiche Texte und Skills desselben Autors und benutzt sie entweder alle zum Lernen oder alle zum Messen. Sonst würde das Modell bei der Messung nur wiedererkennen, was es schon gesehen hat.

## Mithelfen

```bash
uv run pytest
```

Führt die Tests aus. Sie brauchen kein Internet und dauern ein paar Minuten: Sie trainieren winzige Netze mit Texten, die für die Tests geschrieben sind.
