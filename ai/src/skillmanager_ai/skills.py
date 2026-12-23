"""Finds and reads skills on this computer. Nothing of them is run or changed."""

from __future__ import annotations

import os
import re
from pathlib import Path
from typing import NamedTuple

from .pieces import SCRIPTS, File, extension, order, readable

SKIPPED = {".git", "node_modules", "__pycache__", ".venv", "venv", ".tox", ".pytest_cache"}
"""Installed packages and caches. The author of a skill did not write them."""
LARGEST = 1_000_000
"""Bytes of a file. Larger ones hold data, not text that someone wrote. Of SKILL.md, the start is read."""
ENOUGH = 20_000_000
"""Characters of a skill that are kept in memory. The model reads far less, see `pieces.LIMIT`."""

CODE = SCRIPTS | {"jsx", "java", "r", "swift", "kt", "c", "h", "cpp"}
ODD = re.compile("[\0-\x08\x0e-\x1a\x1c-\x1f\x7f\ufffd]")
"""Signs that do not belong in a text. Tabs, line breaks and the colours of a terminal do."""


class Skill(NamedTuple):
    files: list[File]
    """The texts in the order in which the model reads them."""
    partial: bool
    """Some file could not be read: it is too large, no text, or outside of the skill."""


def find(path: Path) -> list[Path]:
    """The folders of all skills at or below a path.

    Installers often put only a link to a skill into the folder of an agent, so
    links are followed, but neither inside a skill nor to a folder around it.
    """
    found: list[Path] = []
    seen: set[str] = set()
    todo = [(path.parent if path.is_file() else path, False)]
    while todo:
        folder, inside = todo.pop()
        real = os.path.realpath(folder)
        if real in seen:
            continue
        seen.add(real)
        try:
            names = sorted(os.listdir(folder))
        except OSError:
            continue
        if any(name.lower() == "skill.md" for name in names):
            found.append(folder)
            inside = True

        def wanted(name: str) -> bool:
            target = os.path.realpath(folder / name)
            linked = target != os.path.join(real, name)
            return name not in SKIPPED and os.path.isdir(target) and not (linked and (inside or Path(real).is_relative_to(target)))

        todo += [(folder / name, inside) for name in reversed(names) if wanted(name)]
    return found


def _list(folder: Path) -> tuple[list[tuple[str, str]], bool]:
    """The files with text: their path inside the skill and where they are. Links are followed as long as they stay
    inside. The second value is True if something was left out."""
    root = os.path.realpath(folder)
    files: list[tuple[str, str]] = []
    partial = False
    seen: set[str] = set()
    todo = [("", root)]
    while todo:
        inside, place = todo.pop()
        if place in seen:
            continue
        seen.add(place)
        try:
            names = sorted(os.listdir(place))
        except OSError:
            partial = True
            continue
        below = []
        for name in names:
            # On Linux, a name can be anything, but the model needs text.
            path = inside + os.fsencode(name).decode("utf-8", "replace")
            target = os.path.realpath(os.path.join(place, name))
            is_folder = os.path.isdir(target)
            wanted = name not in SKIPPED if is_folder else readable(path) and os.path.isfile(target)
            if not wanted:
                continue
            if not Path(target).is_relative_to(root):
                partial = True
            elif is_folder:
                below.append((path + "/", target))
            else:
                files.append((path, target))
        todo += reversed(below)
    return files, partial


def decode(data: bytes, path: str) -> str | None:
    """The text of a file as a program would read it, or None if it is no text. The app does the same in src/main/text.ts.

    Shells skip zeros, so a script counts as text no matter how many it has.
    """
    wide = {b"\xff\xfe": "utf-16-le", b"\xfe\xff": "utf-16-be"}.get(data[:2])
    text = (data[2:] if wide else data).decode("utf-8", "replace")
    without = text.replace("\0", "")
    looked_at = without if wide or extension(path) in CODE or without.startswith("#!") else text
    # A script can carry other data at its end, so every part counts for itself.
    for a in range(0, len(looked_at), 1000):
        part = looked_at[min(a, max(0, len(looked_at) - 1000)) : a + 1000]
        if len(ODD.findall(part)) > 0.3 * len(part):
            return None
    return data[2:].decode(wide, "replace").replace("\0", "") if wide else without


def read(folder: Path) -> Skill:
    """The text files of a skill."""
    listed, partial = _list(folder)
    files: list[File] = []
    size = 0
    for i in order([path for path, _ in listed]):
        path, place = listed[i]
        text = None
        try:
            large = os.path.getsize(place) > LARGEST
            if size < ENOUGH and (not large or path.lower() == "skill.md"):
                with open(place, "rb") as file:
                    text = decode(file.read(LARGEST), path)
        except OSError:
            large = True
        partial |= large or text is None
        if text:
            files.append((path, text))
            size += len(text)
    return Skill(files, partial)
