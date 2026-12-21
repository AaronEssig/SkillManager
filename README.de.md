# SkillManager

**Alle auf deinem Computer installierten KI-Agent-Skills ansehen, durchsuchen, filtern und mit [NVIDIA SkillSpector](https://github.com/NVIDIA/SkillSpector) auf Sicherheitsprobleme prüfen.**

SkillManager ist eine Desktop-App für macOS und Windows (Linux funktioniert auch). Sie findet die `SKILL.md`-Skills von Claude Code, Codex, Gemini CLI, Cursor, GitHub Copilot, OpenCode und vielen weiteren Agents, zeigt sie in einer Liste und prüft sie mit einem Klick mit SkillSpector.

[English version](README.md)

![Übersicht mit Sicherheitsurteilen](docs/screenshots/overview.png)

## Funktionen

- **Eine Liste für alle Agents.** Skills aus Benutzerordnern, Plugins, deinen Projektordnern und beliebigen weiteren Ordnern. Skills, die über mehrere Ordner oder Links erreichbar sind, erscheinen nur einmal.
- **Suche** in Namen, Beschreibungen, dem ganzen `SKILL.md`-Text, Pfaden, Plugins und erlaubten Tools.
- **Kombinierbare Filter:** Urteil, Agent, installiert als (Benutzer / Projekt / Plugin / eigener Ordner), Plugin, schwerster Fund, Mindest-Risikowert, Fund-Kategorie, enthält Skripte, Formatprobleme, doppelte Namen, seit der letzten Prüfung geändert. Schnellfilter für die häufigsten Fälle.
- **Sicherheitsprüfung mit SkillSpector** für einen Skill, eine Auswahl, die gefilterte Liste oder alle, mehrere gleichzeitig. Ergebnisse werden gespeichert und markiert, wenn sich ein Skill nach der Prüfung ändert.
- **Verständliche Funde:** Schweregrad, Stelle (Datei und Zeile), warum es wichtig ist, wie man es behebt, der Code und der vollständige JSON-Bericht.
- **Formatprüfung** nach der [Agent-Skills-Spezifikation](https://agentskills.io) (Frontmatter, Name, Beschreibung).
- **Skill-Details:** Beschreibung, Agents, Ordner, Plugin, Lizenz, erlaubte Tools, `SKILL.md` formatiert und als Rohtext, und eine Dateiansicht. Dateien werden nur angezeigt, nie ausgeführt.
- **Export** der Liste mit Urteilen als JSON, CSV oder Markdown.
- **Aktionen:** im Ordner zeigen, `SKILL.md` im Editor öffnen, Pfad kopieren, Skill in den Papierkorb legen (mit Rückfrage).
- Deutsch und Englisch, helles und dunkles Design.

![Funde eines riskanten Skills](docs/screenshots/security.png)

## Unterstützte Agents

Claude Code (Skills und Plugins), gemeinsames `~/.agents/skills`, OpenAI Codex, Gemini CLI, Antigravity, Cursor, GitHub Copilot, OpenCode, Kiro, Pi, Factory Droid, Continue, OpenClaw, Hermes Agent, Trae, CodeBuddy, Cortex Code, IBM Bob, AiderDesk, Kode, Lingma und Neovate. Jeder Ordner lässt sich in den Einstellungen abschalten, und du kannst eigene Ordner hinzufügen.

Die Ordnerliste folgt der Dokumentation der Agents und der Agent-Tabelle der Open-Source-[`skills`-CLI](https://github.com/vercel-labs/skills). Fehlt ein Agent oder stimmt ein Pfad nicht, eröffne bitte ein Issue.

## Installation

Lade das Installationsprogramm für dein System von der [Releases-Seite](https://github.com/AaronEssig/SkillManager/releases):

- **macOS:** `SkillManager-<version>-mac-arm64.dmg` (Apple Silicon) oder `-x64.dmg` (Intel).
- **Windows:** `SkillManager-<version>-win-x64-setup.exe` (Installer) oder `-portable.exe` (ohne Installation).
- **Linux:** `SkillManager-<version>-linux-x86_64.AppImage`.

Die Builds sind noch nicht signiert. Unter macOS öffnest du die App beim ersten Mal mit Rechtsklick → *Öffnen*. Unter Windows fragt SmartScreen eventuell nach; bestätige mit *Weitere Informationen* → *Trotzdem ausführen*.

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

## Datenschutz und Sicherheit

- SkillManager liest Skill-Ordner; die Skripte eines Skills führt es nie aus.
- `SKILL.md` wird ohne HTML angezeigt, externe Bilder werden nicht geladen, Links öffnen sich im Browser.
- Nichts verlässt deinen Computer außer dem, was SkillSpector bei einer Prüfung sendet (siehe oben).
- Skills kommen nur nach deiner Bestätigung in den Papierkorb; Plugin-Skills lassen sich so nicht entfernen (stattdessen das Plugin deinstallieren).
- Einstellungen und Prüfergebnisse liegen im Benutzerdaten-Ordner der App, den die Einstellungen anzeigen.

## Rechtliches

- SkillManager ist Open Source unter der [MIT-Lizenz](LICENSE).
- [NVIDIA SkillSpector](https://github.com/NVIDIA/SkillSpector) ist Open Source unter der Apache-2.0-Lizenz. SkillManager enthält oder verbreitet es nicht, sondern startet die Kopie, die du selbst installierst.
- SkillManager ist ein unabhängiges Projekt und steht in keiner Verbindung zu NVIDIA, wird von NVIDIA weder unterstützt noch gesponsert. NVIDIA und SkillSpector sind Marken der NVIDIA Corporation und werden hier nur genannt, um das Werkzeug zu bezeichnen, mit dem SkillManager arbeitet. Dasselbe gilt für die Namen der oben genannten Agents.
- Die Urteile von SkillSpector sind automatische Einschätzungen. "Unbedenklich" ist keine Garantie.

## Entwicklung

Du brauchst Node.js 22.12 oder neuer.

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

Für ein Release auf GitHub **Actions → Release → Run workflow** öffnen und die Version eingeben (zum Beispiel `v0.1.0`), oder einen Tag mit diesem Namen pushen. Der Workflow baut die Installer für alle drei Systeme und hängt sie an einen Release-Entwurf; beim Veröffentlichen des Entwurfs entsteht der Tag.

Zwei Umgebungsvariablen helfen beim Testen: `SKILLMANAGER_HOME` lässt die App unter einem anderen Home-Ordner nach Skills suchen, `SKILLMANAGER_USER_DATA` speichert Einstellungen und Ergebnisse in einem anderen Ordner.

Das Design und die Gründe dafür stehen in [docs/design.md](docs/design.md) (Englisch).
