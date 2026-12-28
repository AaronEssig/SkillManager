"""The command line."""

from __future__ import annotations

import argparse
import io
import os
import sys
import time
from collections.abc import Callable
from pathlib import Path
from typing import TextIO

import psutil

from . import __version__, download, skills
from .files import Busy, alone
from .text import Speaker, language
from .train import Miscalculation, Settings


def home() -> Path:
    """The folder of this project, or one in the home folder if it was installed as a package."""
    project = Path(__file__).resolve().parents[2]
    return project if (project / "pyproject.toml").exists() else Path.home() / "skillmanager-ai"


def place(path: str) -> Path:
    """A path from the command line. Not every terminal replaces "~" itself."""
    return Path(path).expanduser()


def shown(name: str) -> str:
    """A name without signs that would change what the terminal shows."""
    return "".join(c if c.isprintable() else "?" for c in name)


class Screen:
    """Shows what is going on: one line per step that is written again and again."""

    def __init__(self, say: Speaker, out: TextIO, clock: Callable[[], float] = time.monotonic, live: bool | None = None):
        self.say, self.out, self.clock = say, out, clock
        self.live = out.isatty() if live is None else live
        self._open = False

    def line(self, text: str = "") -> None:
        self.close()
        print(text, file=self.out, flush=True)

    def close(self) -> None:
        if self._open:
            print(file=self.out, flush=True)
            self._open = False

    def left(self, seconds: float) -> str:
        minutes = round(seconds / 60)
        if minutes < 1:
            return self.say("left_seconds")
        return self.say("left_minutes", minutes=minutes) if minutes < 60 else self.say("left_hours", hours=minutes // 60, minutes=minutes % 60)

    def progress(self, name: str) -> Callable[[int, int], None]:
        """A function that takes what is done and how much there is."""
        self.close()
        begin, first, shown, told = self.clock(), None, 0.0, -1
        process = psutil.Process()

        def show(done: int, total: int) -> None:
            nonlocal begin, first, shown, told
            now = self.clock()
            if first is None:
                begin, first = now, done
            finished = done >= total
            percent = min(100, 100 * done // max(1, total))
            if self.live and now - shown < 0.5 and not finished or not self.live and percent // 5 == told:
                return
            shown, told = now, percent // 5
            parts = [f"  {name}", f"{percent} %"]
            if not finished and done > first and now - begin > 5:
                parts.append(self.left((now - begin) / (done - first) * (total - done)))
            parts.append(self.say("memory", gigabytes=process.memory_info().rss / 1e9))
            text = " · ".join(parts)
            print(f"\r{text:<100}" if self.live else text, end="" if self.live else "\n", file=self.out, flush=True)
            self._open = self.live
            if finished:
                self.close()

        return show

    # What the pipeline tells

    def source(self, name: str, size: int) -> Callable[[int, int], None]:
        show = self.progress(name)
        return lambda done, total: show(done, max(size, total))

    def step(self, name: str) -> Callable[[int, int], None]:
        if name == "validation":
            self.line(self.say("step_measure"))
        return self.progress(self.say(f"part_{name}"))


def result(say: Speaker, about: dict) -> str:
    (harmless, wrong), (missed, found) = (about["results"][kind] for kind in ("harmless", "missed"))
    return say("result", missed=missed, found=found, share=found / max(1, missed), harmless=harmless, wrong=wrong, alarms=wrong / max(1, harmless))


def train(options: argparse.Namespace, say: Speaker, screen: Screen) -> int:
    from . import pipeline
    from .model import Model

    with alone(options.folder / "run"):
        if load := pipeline.to_load(options.folder):
            screen.line(say("step_data", load=load / 1e9))
        pipeline.prepare(options.folder, screen)
        screen.line(say("step_train"))
        path = pipeline.train(options.folder, options.model, Settings(), screen, options.free)
    about = Model.read(path).about
    for text in ("", result(say, about), "", say("saved", path=path), say("use_it")):
        screen.line(text)
    limited = [source for source in about["sources"] if "NC" in source["license"]]
    for source in limited:
        screen.line(say("not_commercial", **source))
    if not limited:
        screen.line(say("free"))
    return 0


def check(options: argparse.Namespace, say: Speaker, screen: Screen) -> int:
    from .model import Model

    found = [folder for path in options.path for folder in skills.find(path)]
    if not found:
        screen.line(say("no_skill", path=", ".join(map(str, options.path))))
        return 2
    if not options.model.exists():
        screen.line(say("no_model", path=options.model))
        return 2
    model = Model.read(options.model)
    reported = failed = 0
    for folder in found:
        try:
            skill = skills.read(folder)
            result = model.check(skill.files)
        except MemoryError:
            raise
        except Exception as error:  # One odd skill must not hide what is wrong with the others.
            failed += 1
            verdict, note = "unchecked", str(error)
        else:
            reported += result.reported
            verdict = "suspicious" if result.reported else "nothing"
            note = say("partial") if result.partial or skill.partial else ""
            if result.reported:
                note = say("place" if result.last > result.first else "place_one", file=result.file, first=result.first, last=result.last)
            if result.whole:
                note = say("whole", place=note)
        name = os.path.basename(os.path.abspath(folder))
        screen.line(shown(f"  {say(verdict):<18}{name:<32}  {note}").rstrip())
    screen.line()
    screen.line(say("summary", reported=reported, skills=len(found) - failed))
    return 1 if reported else 2 if failed else 0


def add(options: argparse.Namespace, say: Speaker, screen: Screen) -> int:
    from . import pipeline

    found = skills.find(options.path)
    if not found:
        screen.line(say("no_skill", path=options.path))
        return 2
    with alone(options.folder / "run"):
        added = pipeline.add(options.folder, (skills.read(folder).files for folder in found), options.harmful, screen)
    if added:
        screen.line(say("added", skills=added))
    if added < len(found):
        screen.line(say("left_out", skills=len(found) - added))
    return 0 if added else 2


def main(arguments: list[str] | None = None) -> int:
    first = argparse.ArgumentParser(add_help=False)
    first.add_argument("--lang", choices=("de", "en"), default=language())
    say = Speaker(first.parse_known_args(arguments)[0].lang)

    parser = argparse.ArgumentParser("skillmanager-ai", description=say("about"), parents=[first])
    parser.add_argument("--version", action="version", version=__version__)
    parser.add_argument("--folder", type=place, default=home(), help=say("option_folder"))
    parser.add_argument("--model", type=place, help=say("option_model"))
    commands = parser.add_subparsers(required=True, metavar="")
    one = commands.add_parser("train", help=say("about_train"))
    one.add_argument("--free", action="store_true", help=say("option_free"))
    one.set_defaults(run=train)
    one = commands.add_parser("check", help=say("about_check"))
    one.add_argument("path", type=place, nargs="+", help=say("option_path"))
    one.set_defaults(run=check)
    one = commands.add_parser("add", help=say("about_add"))
    one.add_argument("path", type=place, help=say("option_path"))
    kind = one.add_mutually_exclusive_group(required=True)
    kind.add_argument("--harmless", action="store_true", help=say("option_harmless"))
    kind.add_argument("--harmful", action="store_true", help=say("option_harmful"))
    one.set_defaults(run=add)
    options = parser.parse_args(arguments)
    options.model = options.model or options.folder / "model" / "skills.skillmodel"

    if isinstance(sys.stdout, io.TextIOWrapper):
        sys.stdout.reconfigure(errors="replace")  # A sign that the console does not know must not end the training.
    screen = Screen(say, sys.stdout)
    try:
        return options.run(options, say, screen)
    except KeyboardInterrupt:
        screen.line()
        screen.line(say("stopped"))
        if options.run is train:
            screen.line(say("goes_on"))
        return 130
    except Busy:
        screen.line(say("busy", path=options.folder))
    except MemoryError as error:
        screen.line(say("error_memory", reason=error))
    except Miscalculation:
        screen.line(say("error_numbers"))
    except (download.DownloadError, OSError, RuntimeError) as error:
        screen.line(say("error", reason=error))
    return 2
