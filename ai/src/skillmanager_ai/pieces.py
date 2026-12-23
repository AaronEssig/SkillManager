"""Cuts the files of a skill into the pieces that the model reads.

The app does the same in src/shared/ai/pieces.ts. The file
tests/fixtures/pieces.json is checked by the tests of both sides, so that the
app gives the model exactly what it was trained on.
"""

from __future__ import annotations

import re
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass
from typing import NamedTuple

import numpy as np
from tokenizers import Tokenizer

File = tuple[str, str]
"""Path inside the skill and text."""


LIMIT = 1000
"""Pieces of a skill that are read at most, about 350 pages. Hardly any skill is longer. A lower limit would save little time,
but it would be easy to hide something behind it."""


@dataclass(frozen=True)
class Layout:
    """How a piece is built, counted in tokens."""

    length: int = 256
    """A whole piece: start sign, heading, separator, text, separator."""
    head: int = 48
    """The heading at most."""
    path: int = 14
    """Its end that is kept when it is too long: the path of the file."""
    overlap: int = 25
    """Text that a piece shares with the one before it."""

    @property
    def body(self) -> int:
        return self.length - self.head - 3


@dataclass(frozen=True)
class Piece:
    file: int
    """Index of the file in the list that was given."""
    first: int
    """Lines of the text, starting at 1."""
    last: int
    ids: np.ndarray
    start: int
    """Position in ids where the text begins, after the heading."""
    lines: np.ndarray
    """The line of every token of the text."""

    @property
    def text(self) -> np.ndarray:
        return self.ids[self.start : -1]


@dataclass(frozen=True)
class Text:
    """A file as tokens."""

    file: int
    head: np.ndarray
    """Start sign, heading and separator in front of every piece."""
    ids: np.ndarray
    lines: np.ndarray
    spans: list[tuple[int, int]]
    whole: bool
    """False if the end of the file is not in the spans."""


class Cut(NamedTuple):
    pieces: list[Piece]
    partial: bool
    """There was too much text, so some of it is not in the pieces."""


SCRIPTS = frozenset("py sh bash zsh js mjs cjs ts tsx rb pl ps1 bat cmd php go rs lua".split())
TEXTS = SCRIPTS | frozenset("md mdx txt rst json yaml yml toml ini cfg conf env html htm css jsx java sql xml csv r swift kt c h cpp".split())
GENERATED = re.compile(r"(^|/)(package-lock\.json|[^/]*\.min\.(js|css))$", re.I)
FRONTMATTER = re.compile(r"^[ \t\r\n]*---[ \t]*\n(.*?)\n---", re.S)
NAME = re.compile(r"^name:[ \t]*([^\n]+)", re.M)
DESCRIPTION = re.compile(r"^description:[ \t]*([^\n]*(?:\n[ \t]+[^\n]*)*)", re.M)
BLANKS = re.compile(r"[ \t\r\n\f\v]+")
NOT_BLANK = re.compile(r"[^ \t\r\n\f\v]")


def extension(path: str) -> str:
    """The extension in lower case, or an empty text."""
    name = path.rsplit("/", 1)[-1]
    return name.rsplit(".", 1)[1].lower() if "." in name else ""


def readable(path: str) -> bool:
    """True for files with text that was written by someone."""
    return ("." not in path.rsplit("/", 1)[-1] or extension(path) in TEXTS) and not GENERATED.search(path)


def heading(text: str) -> str:
    """Name and description of a skill, or the start of the text if it has none."""
    front = FRONTMATTER.search(text[:6000])
    found = [m.group(1).strip(" \t\r\n\"'>|") for m in (NAME.search(front[1]), DESCRIPTION.search(front[1])) if m] if front else []
    return BLANKS.sub(" ", " ".join(found))[:300].strip(" ") or BLANKS.sub(" ", text[:6000])[:200].strip(" ")


def spans(newlines: np.ndarray, body: int, overlap: int) -> list[tuple[int, int]]:
    """Parts of a text of at most `body` tokens that end at the end of a line where possible.

    `newlines` holds the number of line ends in every token.
    """
    ends = np.flatnonzero(newlines) + 1
    n = len(newlines)
    out: list[tuple[int, int]] = []
    a = 0
    while a < n:
        b = min(n, a + body)
        if b < n:
            late = ends[np.searchsorted(ends, a + body * 2 // 3) : np.searchsorted(ends, b, "right")]
            if len(late):
                b = int(late[-1])
        out.append((a, b))
        if b >= n:
            break
        near = ends[np.searchsorted(ends, b - overlap) : np.searchsorted(ends, b)]
        a = max(a + 1, int(near[0]) if len(near) else b - overlap)
    return out


def order(paths: Sequence[str]) -> list[int]:
    """The files that are read: SKILL.md, then scripts, then the rest, each by depth and name."""

    def rank(i: int) -> tuple[bool, bool, int, str]:
        path = paths[i]
        return path.lower() != "skill.md", extension(path) not in SCRIPTS, path.count("/"), path

    return sorted((i for i, p in enumerate(paths) if readable(p)), key=rank)


def line_ends(vocab: Mapping[str, int]) -> np.ndarray:
    """The number of line ends in every token."""
    # Vocabularies that work with bytes write a line end as "Ċ", others as it is.
    sign = "\n" if "\n" in vocab else "Ċ"
    out = np.zeros(max(vocab.values()) + 1, np.int32)
    for token, i in vocab.items():
        out[i] = token.count(sign)
    return out


class Cutter:
    def __init__(self, tokenizer: Tokenizer, layout: Layout = Layout()):
        self.tokenizer = tokenizer
        self.layout = layout
        tokenizer.no_padding()
        tokenizer.no_truncation()
        self.cls, *_, self.sep = tokenizer.encode("a").ids
        self.newlines = line_ends(tokenizer.get_vocab())

    def tokens(self, text: str) -> np.ndarray:
        return np.asarray(self.tokenizer.encode(text, add_special_tokens=False).ids, np.int64)

    def head(self, title: str, path: str) -> np.ndarray:
        """Start sign, title, path and separator."""
        ids = self.tokens(f"{title} | {path[-50:]}")
        if len(ids) > self.layout.head:
            ids = np.concatenate([ids[: self.layout.head - self.layout.path], ids[-self.layout.path :]])
        return np.concatenate([[self.cls], ids, [self.sep]])

    def texts(self, files: Sequence[File], limit: int = LIMIT) -> Iterator[Text]:
        """The files of a skill, the most important ones first, with at most `limit` pieces."""
        use = order([p for p, _ in files])
        title = heading(clean(files[use[0]][1])) if use else ""
        for i in use:
            path, text = files[i]
            if not _has_text(text):
                continue
            text = clean(text)
            start = text[: limit * self.layout.length * 6]
            ids = self.tokens(start)
            newlines = self.newlines[ids]
            lines = 1 + np.concatenate([[0], np.cumsum(newlines)[:-1]])
            found = spans(newlines, self.layout.body, self.layout.overlap)[:limit]
            end = found[-1][1]
            yield Text(i, self.head(title, path), ids[:end], lines[:end], found, end == len(ids) and len(start) == len(text))
            limit -= len(found)
            if limit <= 0:
                return

    def cut(self, files: Sequence[File], limit: int = LIMIT) -> Cut:
        """The pieces of a skill."""
        texts = list(self.texts(files, limit))
        pieces = [
            Piece(t.file, int(t.lines[a]), int(t.lines[b - 1]), np.concatenate([t.head, t.ids[a:b], [self.sep]]), len(t.head), t.lines[a:b])
            for t in texts
            for a, b in t.spans
        ]
        return Cut(pieces, not all(t.whole for t in texts) or len(texts) < sum(readable(path) and _has_text(text) for path, text in files))


def passage(tokens: np.ndarray, lines: np.ndarray) -> tuple[int, int]:
    """The line with the strongest token and the lines around it that are at least half as strong."""
    names = np.unique(lines)
    strength = np.array([tokens[lines == n].max() for n in names])
    best = int(strength.argmax())
    enough = strength[best] / 2 if strength[best] > 0 else np.inf
    first = last = best
    while first > 0 and strength[first - 1] >= enough:
        first -= 1
    while last < len(names) - 1 and strength[last + 1] >= enough:
        last += 1
    return int(names[first]), int(names[last])


def clean(text: str) -> str:
    return text.replace("\r\n", "\n").removeprefix("\ufeff")


def _has_text(text: str) -> bool:
    return "\0" not in text and NOT_BLANK.search(clean(text)) is not None
