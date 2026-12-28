"""What the program says, in English and German."""

from __future__ import annotations

import locale
import os
import string

TEXTS = {
    "en": {
        "about": "Trains a small AI model on your own computer that recognises harmful agent skills.",
        "about_train": "load the collections, train, measure and save the model",
        "about_check": "check skills with the trained model",
        "about_add": "add your own skills, so that the next training learns from them",
        "option_path": "folder with one or more skills",
        "option_folder": "where data and models are kept",
        "option_model": "the model file",
        "option_free": "learn only from collections that allow any use, so that you may pass the model on freely",
        "option_harmless": "the skills are harmless",
        "option_harmful": "the skills are harmful",
        "step_data": "Loading the data: {load:.1f} GB from the internet, of which about 0.6 GB stay on the disk. This happens only once.",
        "step_train": "Training. You can stop with Ctrl+C at any time and go on later with the same command.",
        "step_measure": "Measuring with skills that the model did not learn from.",
        "left_seconds": "less than a minute left",
        "left_minutes": "about {minutes} min left",
        "left_hours": "about {hours} h {minutes} min left",
        "part_train": "Training",
        "part_words": "Learning the words",
        "part_validation": "Setting the threshold",
        "part_benchmark": "Counting hits and false alarms",
        "memory": "{gigabytes:.1f} GB of memory",
        "saved": "The model is ready: {path}",
        "use_it": "To use it in SkillManager, open the settings and choose this file under \"AI model\".",
        "not_commercial": "Use the model for non-commercial purposes only. That is what {name} asks for, from which it has learned ({license}). If you pass the model on, name this collection and keep the licence.",
        "free": "The model has learned only from collections that allow any use. You may pass it on freely, also commercially. Add the text of NOTICE.md from the folder of this tool then: it names the authors, as their licences ask for.",
        "result": "Tried with skills that it did not learn from: Of {missed} harmful skills that SkillManager misses so far, your model finds {found} ({share:.0%}). Of {harmless} harmless ones, it reports {wrong} by mistake ({alarms:.1%}). It misses more of the attacks that look quite different from its examples.",
        "stopped": "Stopped.",
        "goes_on": "The same command goes on from here.",
        "no_model": "There is no model at {path}. Train one first: skillmanager-ai train",
        "no_skill": "There is no skill (a folder with a SKILL.md) in {path}.",
        "suspicious": "suspicious",
        "nothing": "nothing found",
        "unchecked": "not checked",
        "partial": "not everything was read",
        "place": "{file}, lines {first} to {last}",
        "place_one": "{file}, line {first}",
        "whole": "resembles harmful skills as a whole, most of all in {place}",
        "summary": "Suspicious: {reported} of {skills} skills. The model can be wrong in both directions, so read the passages yourself.",
        "added": "Skills added: {skills}. The next training learns from them.",
        "left_out": "Left out because they hold no text that can be read: {skills}.",
        "busy": "Another run of this program is working in {path}. Wait until it is done, or stop it there with Ctrl+C.",
        "error": "Error: {reason}",
        "error_memory": "Not enough memory: {reason}. Close other programs and start again.",
        "error_numbers": "The computer has miscalculated: the network holds an impossible number. Faulty memory is the most common cause, so test it, for example with MemTest86. Nothing of this was saved. The same command goes on from the last correct state.",
    },
    "de": {
        "about": "Trainiert auf deinem eigenen Computer ein kleines KI-Modell, das schädliche Agent-Skills erkennt.",
        "about_train": "Sammlungen laden, trainieren, messen und das Modell speichern",
        "about_check": "Skills mit dem trainierten Modell prüfen",
        "about_add": "eigene Skills hinzufügen, damit das nächste Training aus ihnen lernt",
        "option_path": "Ordner mit einem oder mehreren Skills",
        "option_folder": "wo Daten und Modelle liegen",
        "option_model": "die Modelldatei",
        "option_free": "nur aus Sammlungen lernen, die jede Nutzung erlauben, damit du das Modell frei weitergeben darfst",
        "option_harmless": "die Skills sind harmlos",
        "option_harmful": "die Skills sind schädlich",
        "step_data": "Daten laden: {load:.1f} GB aus dem Internet, von denen etwa 0,6 GB auf der Festplatte bleiben. Das passiert nur einmal.",
        "step_train": "Trainieren. Du kannst jederzeit mit Strg+C aufhören und später mit demselben Befehl weitermachen.",
        "step_measure": "Messen mit Skills, aus denen das Modell nicht gelernt hat.",
        "left_seconds": "noch weniger als eine Minute",
        "left_minutes": "noch etwa {minutes} min",
        "left_hours": "noch etwa {hours} h {minutes} min",
        "part_train": "Training",
        "part_words": "Wörter lernen",
        "part_validation": "Schwelle festlegen",
        "part_benchmark": "Treffer und Fehlalarme zählen",
        "memory": "{gigabytes:.1f} GB Arbeitsspeicher",
        "saved": "Das Modell ist fertig: {path}",
        "use_it": "In SkillManager öffnest du die Einstellungen und wählst unter \"KI-Modell\" diese Datei aus.",
        "not_commercial": "Benutze das Modell nur nicht kommerziell. Das verlangt {name}, woraus es gelernt hat ({license}). Gibst du das Modell weiter, dann nenne diese Sammlung und behalte die Lizenz bei.",
        "free": "Das Modell hat nur aus Sammlungen gelernt, die jede Nutzung erlauben. Du darfst es frei weitergeben, auch kommerziell. Lege dann den Text aus NOTICE.md im Ordner dieses Werkzeugs dazu: Er nennt die Urheber, wie es ihre Lizenzen verlangen.",
        "result": "Ausprobiert mit Skills, aus denen es nicht gelernt hat: Von {missed} schädlichen Skills, die SkillManager bisher übersieht, findet dein Modell {found} ({share:.0%}). Von {harmless} harmlosen meldet es {wrong} zu Unrecht ({alarms:.1%}). Angriffe, die ganz anders aussehen als seine Beispiele, übersieht es öfter.",
        "stopped": "Angehalten.",
        "goes_on": "Derselbe Befehl macht hier weiter.",
        "no_model": "Unter {path} gibt es kein Modell. Trainiere zuerst eines: skillmanager-ai train",
        "no_skill": "In {path} gibt es keinen Skill (einen Ordner mit einer SKILL.md).",
        "suspicious": "verdächtig",
        "nothing": "nichts gefunden",
        "unchecked": "nicht geprüft",
        "partial": "nicht alles wurde gelesen",
        "place": "{file}, Zeilen {first} bis {last}",
        "place_one": "{file}, Zeile {first}",
        "whole": "ähnelt als Ganzes schädlichen Skills, am meisten in {place}",
        "summary": "Verdächtig: {reported} von {skills} Skills. Das Modell kann sich in beide Richtungen irren, also lies die Stellen selbst.",
        "added": "Hinzugefügte Skills: {skills}. Das nächste Training lernt aus ihnen.",
        "left_out": "Ausgelassen, weil sie keinen lesbaren Text enthalten: {skills}.",
        "busy": "In {path} arbeitet schon ein anderer Durchlauf dieses Programms. Warte, bis er fertig ist, oder halte ihn dort mit Strg+C an.",
        "error": "Fehler: {reason}",
        "error_memory": "Zu wenig Arbeitsspeicher: {reason}. Schließe andere Programme und starte noch einmal.",
        "error_numbers": "Der Computer hat sich verrechnet: Im Netz steht eine unmögliche Zahl. Meist liegt das an defektem Arbeitsspeicher. Teste ihn, zum Beispiel mit MemTest86. Nichts davon wurde gespeichert. Derselbe Befehl macht beim letzten richtigen Stand weiter.",
    },
}


def language() -> str:
    """German if the computer is set to German, otherwise English."""
    name = os.environ.get("LC_ALL") or os.environ.get("LANG") or locale.getlocale()[0] or ""
    if os.name == "nt":
        import ctypes

        name = locale.windows_locale.get(ctypes.windll.kernel32.GetUserDefaultUILanguage(), name)
    return "de" if name.lower().startswith(("de", "german")) else "en"


class Speaker:
    def __init__(self, lang: str):
        self.lang = lang

    def __call__(self, key: str, **values: object) -> str:
        return _Format().format(TEXTS[self.lang][key], lang=self.lang, **values)


class _Format(string.Formatter):
    """Writes numbers the way the language does."""

    def format(self, text: str, /, *args: object, lang: str = "en", **values: object) -> str:
        self.lang = lang
        return super().format(text, *args, **values)

    def format_field(self, value: object, spec: str) -> str:
        out = super().format_field(value, spec)
        if self.lang == "de" and isinstance(value, float):
            out = out.replace(".", ",").replace("%", " %")
        return out
