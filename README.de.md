# SkillManager

**Alle auf deinem Computer installierten KI-Agent-Skills ansehen, durchsuchen, filtern und mit [NVIDIA SkillSpector](https://github.com/NVIDIA/SkillSpector) auf Sicherheitsprobleme prüfen.**

SkillManager ist eine Desktop-App für macOS und Windows (Linux funktioniert auch). Sie findet die `SKILL.md`-Skills von Claude Code, Codex, Gemini CLI, Cursor, GitHub Copilot, OpenCode und vielen weiteren Agents, zeigt sie in einer Liste und prüft sie mit einem Klick: mit SkillSpector und mit eigenen Prüfungen. Jedes Urteil nennt seine Gründe.

[English version](README.md)

![SkillManager prüft zehn Skills mit SkillSpector, filtert den riskanten heraus, zeigt die Gründe für sein Urteil und durchsucht die Skill-Texte](docs/demo.gif)

## Funktionen

- **Eine Liste für alle Agents.** Skills aus Benutzerordnern, Plugins, deinen Projektordnern und beliebigen weiteren Ordnern. Skills, die über mehrere Ordner oder Links erreichbar sind, und gleiche Kopien für mehrere Agents erscheinen nur einmal, mit allen Ordnern.
- **Suche** in Namen, Beschreibungen, dem ganzen `SKILL.md`-Text, Pfaden, Plugins und erlaubten Tools.
- **Kombinierbare Filter:** Urteil, gefundene Anzeichen, Agent, installiert als (Benutzer / Projekt / Plugin / eigener Ordner), Plugin, schwerster Fund, Risikowert und Kategorie von SkillSpector, enthält Skripte, Formatprobleme, doppelte Namen, seit der letzten Prüfung geändert. Schnellfilter für die häufigsten Fälle.
- **Sicherheitsprüfung mit SkillSpector** für einen Skill, eine Auswahl, die gefilterte Liste oder alle, mehrere gleichzeitig. Ergebnisse werden gespeichert und markiert, wenn sich ein Skill nach der Prüfung ändert.
- **Ein Urteil mit Gründen.** Der Risikowert von SkillSpector steigt auch bei Dingen, die nützliche Skills tun, etwa einen API-Schlüssel lesen oder einen Server aufrufen. SkillManager liest deshalb jede Textdatei eines Skills selbst und kombiniert seine Funde mit den SkillSpector-Regeln, die schädliche von harmlosen Skills unterscheiden. Der Reiter Sicherheit nennt jeden Grund mit Datei und Zeile und wie stark er zählt. Der Risikowert von SkillSpector bleibt sichtbar, und eine Einstellung zeigt nur dessen Urteil.
- **Dateien, die niemand lesen konnte, werden getrennt gezeigt.** SkillManager liest auch große Textdateien, die SkillSpector nur teilweise liest. Was übrig bleibt, etwa kompilierte Programme, zählt nicht als Risiko, aber der Skill wird als *Teilweise geprüft* markiert und die Dateien werden aufgelistet. Du kannst eine Datei als geprüft markieren; die Markierung gilt nur, solange sich die Datei nicht ändert.
- **Ein KI-Modell ist dabei.** Es liest die Texte der Skills und findet schädliche, die feste Regeln übersehen. Es läuft nur auf deinem Computer, und du kannst es ausschalten. Du kannst auch selbst ein stärkeres trainieren: Das Werkzeug dafür liegt in diesem Repository und kommt mit weniger als 5 GB Arbeitsspeicher und ohne Grafikkarte aus.
- **Verständliche Funde:** zu jedem Fund von SkillSpector der Schweregrad, die Stelle (Datei und Zeile), warum er wichtig ist, wie man ihn behebt, der Code und der vollständige JSON-Bericht.
- **Formatprüfung** nach der [Agent-Skills-Spezifikation](https://agentskills.io) (Frontmatter, Name, Beschreibung).
- **Skill-Details:** Beschreibung, Agents, Ordner, Plugin, Lizenz, erlaubte Tools, `SKILL.md` formatiert und als Rohtext, und eine Dateiansicht. Dateien werden nur angezeigt, nie ausgeführt.
- **Export** der Liste mit Urteilen, ihren Gründen, allen Ordnern und der Prüfabdeckung als JSON, CSV oder Markdown.
- **Aktionen:** im Ordner zeigen, `SKILL.md` im Editor öffnen, Pfad kopieren, Skill in den Papierkorb legen (mit Rückfrage).
- Deutsch, Englisch und Französisch, helles und dunkles Design.

![Die Gründe für das Urteil über einen riskanten Skill](docs/screenshots/security.png)

## Unterstützte Agents

Claude Code (Skills und Plugins), gemeinsames `~/.agents/skills`, OpenAI Codex, Gemini CLI, Antigravity, Cursor, GitHub Copilot, OpenCode, Kiro, Pi, Factory Droid, Continue, OpenClaw, Hermes Agent, Trae, CodeBuddy, Cortex Code, IBM Bob, AiderDesk, Kode, Lingma und Neovate. Jeder Ordner lässt sich in den Einstellungen abschalten, und du kannst eigene Ordner hinzufügen.

Die Ordnerliste folgt der Dokumentation der Agents und der Agent-Tabelle der Open-Source-[`skills`-CLI](https://github.com/vercel-labs/skills). Fehlt ein Agent oder stimmt ein Pfad nicht, eröffne bitte ein Issue.

## Installation

Lade das Installationsprogramm für dein System von der [Releases-Seite](https://github.com/AaronEssig/SkillManager/releases):

- **macOS:** `SkillManager-<version>-mac-arm64.dmg` (Apple Silicon) oder `-x64.dmg` (Intel).
- **Windows:** `SkillManager-<version>-win-x64-setup.exe` (Installer) oder `-portable.exe` (ohne Installation).
- **Linux:** `SkillManager-<version>-linux-x86_64.AppImage`.

### Die App zum ersten Mal öffnen

Die Builds sind noch nicht mit einem Entwickler-Zertifikat signiert, deshalb warnen macOS und Windows beim ersten Start. Die Warnung betrifft die fehlende Signatur, nicht etwas, das in der App gefunden wurde. Lade SkillManager nur von der Releases-Seite oben herunter.

**macOS 15 (Sequoia) und neuer**

1. Ziehe SkillManager in den Ordner "Programme" und öffne die App. macOS meldet, dass es die App nicht auf Schadsoftware prüfen konnte; klicke auf *Fertig*.
2. Öffne *Systemeinstellungen* → *Datenschutz & Sicherheit* und scrolle nach unten zu *Sicherheit*.
3. Klicke neben "SkillManager wurde blockiert, um deinen Mac zu schützen" auf *Dennoch öffnen* und bestätige mit deinem Passwort oder Touch ID.
4. Klicke noch einmal auf *Dennoch öffnen*. Danach startet die App ganz normal.

**macOS 14 (Sonoma) und älter:** Klicke im Ordner "Programme" mit der rechten Maustaste (oder mit gedrückter Ctrl-Taste) auf SkillManager, wähle *Öffnen* und bestätige mit *Öffnen*.

Meldet macOS, die App "ist beschädigt und kann nicht geöffnet werden", liegt das ebenfalls an der fehlenden Signatur. Führe dann im Terminal diesen Befehl aus und öffne die App erneut:

```bash
xattr -dr com.apple.quarantine /Applications/SkillManager.app
```

Der Befehl entfernt die Markierung "aus dem Internet geladen" von der App, sodass Gatekeeper sie nicht mehr blockiert.

**Windows**

1. Warnt dein Browser, dass die Datei nicht häufig heruntergeladen wird, behalte sie. In Edge: *...* → *Beibehalten* → *Mehr anzeigen* → *Trotzdem beibehalten*.
2. Zeigt SmartScreen "Der Computer wurde durch Windows geschützt", klicke auf *Weitere Informationen* und dann auf *Trotzdem ausführen*. Das ist für jede heruntergeladene Datei einmal nötig.

**Linux:** Mache das AppImage ausführbar (`chmod +x SkillManager-*.AppImage` oder in den Dateieigenschaften) und starte es.

## SkillSpector einrichten

SkillManager enthält SkillSpector nicht. Installiere es einmal; die App findet es dann automatisch (oder du wählst das Programm in den Einstellungen). SkillSpector braucht Python 3.13.

Mit [uv](https://docs.astral.sh/uv/getting-started/installation/) (empfohlen):

```bash
uv tool install --python 3.13 skillspector
```

Das installiert SkillSpector als eigenständigen Befehl in einer eigenen Umgebung; uv lädt Python 3.13 herunter, falls es fehlt.

Oder mit [pipx](https://pipx.pypa.io/):

```bash
pipx install --python python3.13 skillspector
```

Das macht dasselbe mit pipx und nutzt ein bereits installiertes Python 3.13.

Danach in SkillManager auf *Erneut prüfen* klicken.

### Statische und LLM-Analyse

- **Statische Analyse** (Standard) läuft auf deinem Computer und braucht kein Konto. SkillSpector schlägt Namen und Versionen der Abhängigkeiten eines Skills bei [OSV.dev](https://osv.dev) nach; mit einem Offline-OSV-Ordner in den Einstellungen lässt sich das vermeiden.
- **Statische + LLM-Analyse** ergänzt eine inhaltliche Prüfung durch ein Sprachmodell. Die Dateien des Skills werden an den gewählten Anbieter geschickt (NVIDIA Build, Anthropic, OpenAI, Azure OpenAI, Gemini auf Google Cloud, AWS Bedrock, MiniMax, ein lokales Ollama, ein OpenAI-kompatibler Endpunkt oder eine lokal angemeldete Claude-, Gemini- oder OpenCode-CLI). API-Schlüssel liegen im sicheren Speicher deines Betriebssystems und werden nur an den Prüfprozess übergeben.

## Das KI-Modell

Manche schädlichen Skills enthalten nichts, was feste Regeln als Angriff erkennen. Deshalb bringt die App ein kleines KI-Modell mit, das die Texte der Skills liest. Von 55 solchen Skills aus einer öffentlichen Sammlung findet es 35. Das hat seinen Preis: Eine Prüfung dauert länger, auf unserem Testcomputer etwa zehn Sekunden pro Skill, und ungefähr jeder fünfte harmlose Skill wird zu Unrecht gemeldet. Unter *Einstellungen* → *KI-Modell* kannst du es ausschalten.

Stärker ist ein Modell, das du selbst trainierst: In derselben Messung fand es alle 55. Mitliefern können wir es nicht, weil es auch aus einer Sammlung lernt, die nur für nicht kommerzielle Zwecke benutzt werden darf. Du trainierst es auf deinem eigenen Computer:

```bash
cd ai
uv run skillmanager-ai train
```

Der erste Befehl wechselt in den Ordner des Werkzeugs (in einer Kopie dieses Repositorys), der zweite lädt die Trainingsdaten, trainiert das Modell und misst, wie gut es ist. Danach wählst du die fertige Datei in SkillManager unter *Einstellungen* → *KI-Modell* aus. Sie tritt an die Stelle des mitgelieferten Modells.

[Die Anleitung](ai/README.de.md) erklärt jeden Schritt, was die beiden Modelle können und was nicht, und wie du deinem eigene Skills beibringst.

## Wie zuverlässig ist das Urteil?

Keine automatische Prüfung findet alles, und keine hat immer recht.

Gemessen haben wir mit Skills, aus denen die KI-Modelle nicht gelernt haben. Die Tabelle sagt, bei wie vielen davon das Urteil *Unauffällig* lautet. Bei schädlichen Skills ist weniger besser, bei harmlosen mehr.

| Skills | Ohne KI-Modell | Mit dem mitgelieferten | Mit einem selbst trainierten |
| --- | --- | --- | --- |
| 589 schädliche aus der Sammlung SkillTrustBench | 55 (9,3 %) | **20 (3,4 %)** | 0 |
| 460 harmlose aus derselben Sammlung | 440 (95,7 %) | **372 (80,9 %)** | 404 (87,8 %) |
| 143 harmlose von Anthropic, Hugging Face, OpenAI, Trail of Bits und Vercel | 141 (98,6 %) | **123 (86,0 %)** | 121 (84,6 %) |

- **Harmlose Skills**, die nur das KI-Modell meldet, bekommen das Urteil *Vorsicht* und nie *Nicht installieren*. Es ist absichtlich streng: Ein Fehlalarm kostet dich ein paar Minuten, ein durchgerutschter Angriff vielleicht deine Passwörter.
- **Schädliche Skills** rutschen trotzdem noch durch, eine Garantie ist das also nicht. Von den Skills, denen das Verzeichnis ClawHub selbst Schaden oder Täuschung vorwirft, blieb auch mit einem KI-Modell mehr als jeder dritte unentdeckt. Sieh dir die Gründe im Reiter Sicherheit an, nutze die LLM-Analyse von SkillSpector als zweite Meinung und installiere nur Skills aus Quellen, denen du vertraust.

[Was wir gemessen haben, was nicht gefunden wird und wie du es nachmessen kannst](docs/accuracy.md) (englisch)

## Datenschutz und Sicherheit

- SkillManager liest Skill-Ordner; die Skripte eines Skills führt es nie aus. Die eigenen Prüfungen arbeiten offline.
- `SKILL.md` wird ohne HTML angezeigt, externe Bilder werden nicht geladen, Links öffnen sich im Browser.
- Nichts verlässt deinen Computer außer dem, was SkillSpector bei einer Prüfung sendet (siehe oben). Auch das KI-Modell rechnet nur auf deinem Computer.
- Skills kommen nur nach deiner Bestätigung in den Papierkorb; Plugin-Skills lassen sich so nicht entfernen (stattdessen das Plugin deinstallieren).
- Einstellungen und Prüfergebnisse liegen im Benutzerdaten-Ordner der App, den die Einstellungen anzeigen.

## Rechtliches

- SkillManager ist Open Source unter der [MIT-Lizenz](LICENSE).
- [NVIDIA SkillSpector](https://github.com/NVIDIA/SkillSpector) ist Open Source unter der Apache-2.0-Lizenz. SkillManager enthält oder verbreitet es nicht, sondern startet die Kopie, die du selbst installierst.
- SkillManager ist ein unabhängiges Projekt und steht in keiner Verbindung zu NVIDIA, wird von NVIDIA weder unterstützt noch gesponsert. NVIDIA und SkillSpector sind Marken der NVIDIA Corporation und werden hier nur genannt, um das Werkzeug zu bezeichnen, mit dem SkillManager arbeitet. Dasselbe gilt für die Namen der oben genannten Agents.
- Das mitgelieferte KI-Modell hat nur aus Sammlungen gelernt, die jede Nutzung erlauben, auch eine kommerzielle. Wer es weitergibt, allein oder als Teil der App, muss nennen, woraus es gelernt hat. Der Text dafür steht in [ai/NOTICE.md](ai/NOTICE.md) und liegt der App als `licenses/ai-model.md` bei.
- Ein Modell, das du selbst trainierst, lernt auch aus einer Sammlung, die nur für nicht kommerzielle Zwecke benutzt werden darf, deshalb gilt das auch für dieses Modell. Mit der Option `--free` lässt es diese Sammlung aus. [Die Anleitung](ai/README.de.md#daten-und-lizenzen) nennt alle Sammlungen.
- Die App enthält Open-Source-Bibliotheken. Ihre Lizenzen liegen im Programmordner unter `resources/licenses` (macOS: `SkillManager.app/Contents/Resources/licenses`).
- Alle Urteile sind automatische Einschätzungen. "Unauffällig" heißt, dass kein Anzeichen für Schaden gefunden wurde; eine Garantie ist es nicht. Installiere nur Skills aus Quellen, denen du vertraust.

## Entwicklung

Fehlerberichte, fehlende Agents, Übersetzungen und Pull Requests sind willkommen; wie das geht, steht in [CONTRIBUTING.de.md](CONTRIBUTING.de.md). Du brauchst Node.js 22.12 oder neuer.

```bash
npm install
```

Installiert die Abhängigkeiten, auch Electron.

```bash
npm run dev
```

Startet die App mit automatischem Neuladen.

```bash
npm test
```

Führt die Unit-Tests aus. Mit `SKIP_REAL_SKILLSPECTOR=1` wird der Test übersprungen, der ein echtes SkillSpector aufruft.

```bash
npm run test:e2e
```

Baut die App und führt die End-to-End-Tests mit Playwright aus (unter Linux ohne Bildschirm `xvfb-run -a` davorsetzen).

```bash
npm run typecheck
```

Prüft die TypeScript-Typen.

```bash
npm run dist:mac
```

Baut die macOS-Installer nach `release/`. Für Windows `dist:win`, für Linux `dist:linux`.

Für ein Release auf GitHub **Actions → Release → Run workflow** öffnen und die Version eingeben (zum Beispiel `v0.1.0`), oder einen Tag mit diesem Namen pushen. Der Workflow baut die Installer für alle drei Systeme und hängt sie an einen Release-Entwurf; beim Veröffentlichen des Entwurfs entsteht der Tag. Soll das Release gleich seinen Text bekommen, den Workflow mit der GitHub CLI starten: `gh workflow run release.yml -f tag=v0.1.0 -F notes=@notes.md`. Ohne Text listet GitHub die Änderungen auf.

Zwei Umgebungsvariablen helfen beim Testen: `SKILLMANAGER_HOME` lässt die App unter einem anderen Home-Ordner nach Skills suchen, `SKILLMANAGER_USER_DATA` speichert Einstellungen und Ergebnisse in einem anderen Ordner.

Das Design und die Gründe dafür stehen in [docs/design.md](docs/design.md) (Englisch).
