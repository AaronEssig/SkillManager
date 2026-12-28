# Bei SkillManager mitmachen

[English version](CONTRIBUTING.md)

Fehlerberichte, fehlende Agents, Übersetzungen und Code sind willkommen. Diese Seite erklärt, wie du die App baust, die Prüfungen ausführst und einen Pull Request schickst.

## Bevor du anfängst

- **Sicherheitsproblem gefunden?** Bitte kein öffentliches Issue eröffnen, sondern [SECURITY.md](SECURITY.md) folgen.
- **Fehler oder fehlenden Agent gefunden?** Eröffne ein Issue mit der passenden Vorlage, dann sind die Angaben zum Nachstellen von Anfang an da.
- **Größere Änderung geplant?** Eröffne zuerst ein Issue und beschreibe, was du ändern willst und warum. So arbeitet niemand an etwas, das nicht passt.
- **Bitte halte dich an den [Verhaltenskodex](CODE_OF_CONDUCT.md)** (auf Englisch), in Issues, Pull Requests und überall sonst im Projekt.

## Projekt einrichten

Du brauchst [Node.js](https://nodejs.org) 22.12 oder neuer und Git.

```bash
git clone https://github.com/<dein-name>/SkillManager.git
```

Lädt deinen Fork des Repositorys herunter (forke es vorher auf GitHub und ersetze `<dein-name>`).

```bash
cd SkillManager
npm install
```

Wechselt in den Projektordner und installiert die Abhängigkeiten, einschließlich Electron.

```bash
npm run dev
```

Startet die App. Änderungen an der Oberfläche erscheinen sofort; nach Änderungen in `src/main` oder `src/preload` beende den Befehl mit Strg+C und starte ihn neu.

SkillSpector brauchst du nur für echte Prüfungen. Wie du es installierst, steht in der [README](README.de.md#skillspector-einrichten).

### Mit anderen Skills testen

Zwei Umgebungsvariablen halten deine eigene Einrichtung aus dem Spiel:

- `SKILLMANAGER_HOME` lässt die App unter einem anderen Ordner statt deinem Home-Ordner nach Skills suchen.
- `SKILLMANAGER_USER_DATA` speichert Einstellungen und Prüfergebnisse in einem anderen Ordner.

```bash
SKILLMANAGER_HOME=/tmp/demo-home SKILLMANAGER_USER_DATA=/tmp/demo-data npm run dev
```

Startet die App mit `/tmp/demo-home` als Home-Ordner und `/tmp/demo-data` für ihre Daten (macOS und Linux; in PowerShell setzt du die Variablen vorher mit `$env:SKILLMANAGER_HOME="..."`).

## Aufbau des Projekts

| Ordner | Inhalt |
| --- | --- |
| `src/main` | Electron-Hauptprozess: Skills finden (`discovery`), SkillSpector ausführen (`skillspector`), Einstellungen und Ergebnisse (`store.ts`), IPC |
| `src/preload` | Die kleine, typisierte Brücke zwischen Hauptprozess und Oberfläche |
| `src/renderer` | Die Oberfläche (React): Seiten, Komponenten, Styles, Übersetzungen (`src/renderer/src/i18n`) |
| `src/shared` | Code für beide Seiten: Agent-Liste, Typen, eigene Prüfungen (`checks`), Urteil, Filter, Suche, Export, Auswertung der Berichte |
| `tests` | Unit-Tests (Vitest) |
| `e2e` | End-to-End-Tests (Playwright), die die echte App mit einem Fake-SkillSpector starten |
| `ai` | Das Werkzeug, das das KI-Modell trainiert: ein eigenes Python-Programm mit [eigener Anleitung](ai/README.de.md) |
| `resources` | Das KI-Modell, das mit der App kommt, erstellt [mit diesem Werkzeug](ai/README.de.md#das-mitgelieferte-modell) |
| `docs/design.md` | Das Design und die Gründe dafür (Englisch) |

## Prüfungen ausführen

Das sind dieselben Prüfungen, die auf GitHub für jeden Pull Request laufen, unter macOS, Windows und Linux.

```bash
npm run typecheck
```

Prüft die TypeScript-Typen von Hauptprozess und Oberfläche.

```bash
npm test
```

Führt die Unit-Tests aus. Ein Test ruft eine echte SkillSpector-Installation auf; setze `SKIP_REAL_SKILLSPECTOR=1`, um ihn zu überspringen, wenn du keine hast.

```bash
npm run test:e2e
```

Baut die App und führt die End-to-End-Tests aus. Unter Linux ohne Bildschirm `xvfb-run -a` vor den Befehl setzen.

## Häufige Änderungen

### Agent hinzufügen oder Pfad korrigieren

Agents und ihre Skill-Ordner stehen in [`src/shared/agents.ts`](src/shared/agents.ts). Jeder Eintrag hat die Ordner im Home-Ordner (`global`) und die Ordner innerhalb eines Projekts (`project`). Schreibe Pfade mit `~` und `/`; die App wandelt sie für jedes System um.

Füge bitte einen Link auf die Dokumentation des Agents hinzu, die den Ordner zeigt, im Pull Request oder als Kommentar neben dem Eintrag. Führe danach `npm test` aus: `tests/agents.test.ts` prüft, dass die IDs eindeutig und die Pfade richtig geschrieben sind.

### Ein Urteil korrigieren oder eine Prüfung hinzufügen

Wird ein harmloser Skill markiert oder ein schädlicher nicht, eröffne einen Fehlerbericht und nenne den Skill und seine Quelle.

Die eigenen Prüfungen von SkillManager liegen in [`src/shared/checks`](src/shared/checks): `code.ts` für Befehle und Skripte, `prose.ts` für Anweisungen im Text, `hidden.ts` für versteckte Kommentare und Zeichen. Wie viel die Regeln von SkillSpector zählen, steht in [`src/shared/verdict.ts`](src/shared/verdict.ts). Das [Design](docs/design.md) erklärt Stufen und Punkte (Englisch).

- Ergänze in `tests/checks.test.ts` zwei Beispiele: etwas Schädliches, das die Regel finden muss, und etwas Harmloses, das ähnlich aussieht und das sie in Ruhe lassen muss. Schreibe sie selbst; kopiere bitte keine echte Schadsoftware in das Repository.
- Wähle die niedrigste Stufe, die passt. Ein eindeutiges Anzeichen macht einen Skill allein schon rot.
- Erhöhe `CHECKS_VERSION` in `src/shared/checks/index.ts`, damit die App gespeicherte Ergebnisse noch einmal prüft.

### Texte ändern oder übersetzen

Alle Texte der Oberfläche liegen in `src/renderer/src/i18n`. `en.ts` ist die Referenz; `de.ts` und `fr.ts` müssen dieselben Schlüssel haben, was TypeScript prüft. Ein Schlüssel mit der Endung `_one` enthält die Einzahl und wird bei der Anzahl 1 verwendet (zum Beispiel `n.skills_one`).

Wenn du einen Text änderst, ändere ihn in allen drei Dateien. Bist du beim Englischen unsicher, schreib deinen Vorschlag trotzdem hinein und sag es im Pull Request.

Eine neue Sprache betrifft im Moment mehrere Dateien: ein neues Wörterbuch neben `en.ts`, die Liste in `i18n/index.ts`, den Typ `Lang` und `resolveLang` in `i18n/lang.ts`, `LanguageSetting` in `src/shared/types.ts`, die erlaubten Werte in `src/shared/settings.ts` und das Sprachmenü in `src/renderer/src/pages/Settings.tsx`. Eröffne vorher ein Issue mit der Übersetzungs-Vorlage, damit die Arbeit nicht doppelt gemacht wird.

### Code-Stil

Es ist kein Formatierer eingerichtet. Halte dich an den Stil des umgebenden Codes: zwei Leerzeichen, einfache Anführungszeichen, keine Semikolons, kleine Funktionen mit einem Kommentar, wo der Grund nicht offensichtlich ist. Texte für Nutzer kurz und einfach halten.

## Pull Request schicken

1. Erstelle in deinem Fork einen Branch von `main`, zum Beispiel `add-agent-foo` oder `fix-windows-path`.
2. Ein Pull Request, ein Thema. Mehrere kleine Pull Requests lassen sich leichter prüfen als ein großer.
3. Ergänze oder ändere Tests für geändertes Verhalten.
4. Änderst du etwas, das Nutzer sehen, passe beide READMEs an (`README.md` und `README.de.md`) und füge dem Pull Request einen Screenshot bei.
5. Führe `npm run typecheck`, `npm test` und bei Änderungen an der Oberfläche `npm run test:e2e` aus.
6. Eröffne den Pull Request gegen `main` und fülle die Vorlage aus.

Commit-Nachrichten bitte auf Englisch: eine kurze Zusammenfassung im Imperativ ("Add Foo agent", "Fix trash on Windows"), dann eine Leerzeile und der Grund, wenn er nicht offensichtlich ist.

Mit einem Pull Request stimmst du zu, dass dein Beitrag unter der [MIT-Lizenz](LICENSE) dieses Projekts veröffentlicht wird.

## Installer bauen

```bash
npm run dist:mac
```

Baut die macOS-Installer nach `release/`. Für Windows `dist:win`, für Linux `dist:linux`. Die Installer eines Systems baust du am besten auf diesem System; das Windows-Setup lässt sich unter Linux oder macOS nur mit installiertem Wine bauen.

Releases baut der Workflow "Release" auf GitHub; wie du ihn startest, steht in der README.
