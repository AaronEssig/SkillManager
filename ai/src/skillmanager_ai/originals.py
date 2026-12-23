"""Finds the lines of an attack by comparing a harmful skill with the harmless one that it was made from."""

from __future__ import annotations

import collections
from collections.abc import Container, Mapping, Sequence

from .pieces import File

COMMON = 50
"""A line that so many harmless skills have says nothing about where a skill comes from."""

SIMILAR = 0.7
"""Share of its lines that a skill has in common with its original at least."""


def _lines(files: Sequence[File]) -> set[str]:
    return {line.strip() for _, text in files for line in text.split("\n")} - {""}


def _new_lines(text: str, known: Container[str]) -> frozenset[int]:
    return frozenset(n for n, line in enumerate(text.split("\n"), 1) if line.strip() and line.strip() not in known)


def attacked_lines(skills: Mapping[str, Sequence[File]], harmful: Container[str]) -> dict[str, dict[int, frozenset[int]]]:
    """The lines that the original does not have, by the index of their file.

    The original is the harmless skill whose SKILL.md has the most lines in
    common. Harmful skills without one are not in the result.
    """
    main = {name: _lines([f for f in files if f[0].lower() == "skill.md"]) for name, files in skills.items()}
    owners: dict[str, list[str]] = collections.defaultdict(list)
    for name, lines in main.items():
        if name not in harmful:
            for line in lines:
                owners[line].append(name)

    out = {}
    for name, files in skills.items():
        if name not in harmful:
            continue
        common = collections.Counter(owner for line in main[name] if len(owners.get(line, ())) < COMMON for owner in owners.get(line, ()))
        share = {owner: count / min(len(main[owner]), len(main[name])) for owner, count in common.items()}
        original = max(share, key=lambda owner: (share[owner], owner), default=None)
        if original is not None and share[original] >= SIMILAR:
            known = _lines(skills[original])
            found = {i: _new_lines(text, known) for i, (_, text) in enumerate(files)}
            out[name] = {i: lines for i, lines in found.items() if lines}
    return out
