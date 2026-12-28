"""Keeps the training examples on the disk, so that hardly any memory is needed.

Only token numbers are stored, never the texts. That way no readable copy of a
harmful skill lies on the disk, where a virus scanner would report it or an AI
agent might follow it.
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
from array import array
from collections.abc import Collection, Sequence
from pathlib import Path

import numpy as np

from . import sources
from .files import settle
from .pieces import Cutter
from .sources import Example, Payload, Place

TRAIN, VALIDATION, BENCHMARK, UNUSED = range(4)
"""What a skill is used for: to learn, to set the threshold, to measure, or for nothing."""

HELD_BACK = 0.12
"""Share of the harmless skills that are not learned from. The threshold is set with them."""

OWN = "own"
"""Name of the skills that the user added. They are always learned from."""

PRIME = np.uint64(0x100000001B3)
_random = np.random.default_rng(1)
FACTORS = _random.integers(1, 2**63, 64, np.uint64) | np.uint64(1)
OFFSETS = _random.integers(0, 2**63, 64, np.uint64)

PIECES = {"skill": "i", "begin": "q", "size": "i", "head_begin": "q", "head_size": "i", "label": "b", "prose": "b"}
SKILLS = {"harmful": "b", "source": "b", "author": "Q", "signature": "Q", "content": "Q"}
PAYLOADS = {"payload_begin": "q", "payload_size": "i", "payload_source": "b"}


def signature(ids: np.ndarray) -> np.ndarray:
    """16 numbers. Texts that have one of them in common are most likely nearly the same."""
    width = min(5, len(ids))
    runs = np.zeros(len(ids) - width + 1, np.uint64)
    for k in range(width):
        runs = runs * PRIME + ids[k : k + len(runs)].astype(np.uint64)
    least = ((np.unique(runs)[:20_000, None] * FACTORS + OFFSETS) >> np.uint64(32)).min(0).reshape(16, 4)
    key = np.arange(16, dtype=np.uint64)
    for k in range(4):
        key = key * PRIME + least[:, k]
    return key


def ready(folder: Path, version: str) -> bool:
    """True if a finished collection of this version is there."""
    try:
        return json.loads((folder / "info.json").read_text(encoding="utf-8"))["version"] == version
    except (OSError, ValueError, KeyError, TypeError):
        return False


def _unfinished(folder: Path) -> Path:
    return folder.with_name(folder.name + ".part")


def _saved(folder: Path, version: str) -> dict[str, np.ndarray] | None:
    """What an interrupted writer of the same version has saved."""
    try:
        with np.load(_unfinished(folder) / "saved.npz") as file:
            tables = dict(file)
        return tables if json.loads(tables["state"].tobytes())["version"] == version else None
    except Exception:  # Whatever is wrong with it: the collection is loaded from the beginning then.
        return None


def saved(folder: Path, version: str) -> dict | None:
    """The last place that an interrupted writer has saved."""
    tables = _saved(folder, version)
    return json.loads(tables["state"].tobytes())["place"] if tables else None


class Writer:
    """Writes a collection. The folder only appears when everything is in it.

    After an interruption, the writer goes on from the last `Place` that it
    was given. Then `place` holds it, and everything after it has to be added again.
    """

    def __init__(self, folder: Path, cutter: Cutter, version: str = ""):
        self.folder, self.cutter, self.version = folder, cutter, version
        self.part = _unfinished(folder)
        self.place: dict | None = None
        self.sources: list[str] = []
        self.tables = {name: array(kind) for name, kind in (PIECES | SKILLS | PAYLOADS | {"mark": "q"}).items()}
        self.type = np.uint16 if len(cutter.newlines) <= 1 << 16 else np.uint32
        self.position = 0

    def __enter__(self) -> Writer:
        if not self._go_on():
            shutil.rmtree(self.part, ignore_errors=True)
            self.part.mkdir(parents=True)
        self.tokens = (self.part / "tokens.bin").open("ab")
        return self

    def _go_on(self) -> bool:
        tables = _saved(self.folder, self.version)
        file = self.part / "tokens.bin"
        if not tables:
            return False
        state = json.loads(tables["state"].tobytes())
        size = state["position"] * np.dtype(self.type).itemsize
        if not file.exists() or file.stat().st_size < size:
            return False
        os.truncate(file, size)
        for name, table in self.tables.items():
            table.frombytes(tables[name].tobytes())
        self.sources, self.position, self.place = state["sources"], state["position"], state["place"]
        return True

    def _columns(self) -> dict[str, np.ndarray]:
        return {name: np.frombuffer(table, table.typecode) for name, table in self.tables.items()}

    def _save(self, place: dict) -> None:
        self.tokens.flush()
        os.fsync(self.tokens.fileno())
        state = json.dumps({"version": self.version, "sources": self.sources, "position": self.position, "place": place})
        part = self.part / "saved.part"
        with part.open("wb") as file:
            np.savez(file, state=np.frombuffer(state.encode(), np.uint8), **self._columns())
        settle(part, self.part / "saved.npz")
        self.place = place

    def _append(self, ids: np.ndarray) -> int:
        begin = self.position
        self.tokens.write(ids.astype(self.type).tobytes())
        self.position += len(ids)
        return begin

    def _source(self, key: str) -> int:
        if key not in self.sources:
            self.sources.append(key)
        return self.sources.index(key)

    def _row(self, **values: int) -> None:
        for name, value in values.items():
            self.tables[name].append(value)

    def add(self, item: Example | Payload | Place) -> None:
        if isinstance(item, Place):
            self._save(item.state)
            return
        if isinstance(item, Payload):
            ids = self.cutter.tokens(item.text.strip())
            self._row(payload_begin=self._append(ids), payload_size=len(ids), payload_source=self._source(item.source))
            return
        texts = list(self.cutter.texts(item.files))
        if not texts:
            return
        skill = len(self.tables["harmful"])
        author = hashlib.sha1(f"{item.source}/{item.author}".encode()).digest()[:8] if item.author else b"\0"
        self._row(harmful=item.harmful, source=self._source(item.source), author=int.from_bytes(author))
        self.tables["signature"].extend(signature(texts[0].ids).tolist())
        self.tables["content"].append(int.from_bytes(hashlib.sha1(b"".join(t.ids.tobytes() for t in texts)).digest()[:8]))
        for text in texts:
            head, begin = self._append(text.head), self._append(text.ids)
            marked = np.isin(text.lines, sorted(item.attack.get(text.file, ())))
            self.tables["mark"].extend((begin + np.flatnonzero(marked)).tolist())
            prose = item.files[text.file][0].lower().endswith((".md", ".txt", ".mdx"))
            for a, b in text.spans:
                label = 0 if not item.harmful else int(marked[a:b].any()) if item.attack else -1
                self._row(skill=skill, begin=begin + a, size=b - a, head_begin=head, head_size=len(text.head), label=label, prose=prose)

    def __exit__(self, kind: object, *_: object) -> None:
        self.tokens.close()
        if kind is None:
            np.savez(self.part / "tables.npz", **self._columns())
            info = {"version": self.version, "sources": self.sources, "type": self.type.__name__, "separator": self.cutter.sep}
            (self.part / "info.json").write_text(json.dumps(info), encoding="utf-8")
            (self.part / "saved.npz").unlink(missing_ok=True)
            shutil.rmtree(self.folder, ignore_errors=True)
            settle(self.part, self.folder)
        elif self.place is None:
            shutil.rmtree(self.part, ignore_errors=True)


def _open(file: Path, type: np.dtype) -> np.ndarray:
    """The content of a file. Large ones are only read where it is needed. They stay open, and a program may not have
    many open files, so the small ones are read as a whole."""
    return np.memmap(file, type, "r") if file.stat().st_size > 1_000_000 else np.fromfile(file, type)


def _leave_out(table: dict[str, np.ndarray], sources: Sequence[int]) -> None:
    """Takes out all skills and attacks that come from these sources."""
    kept = {name: ~np.isin(table[name], sources) for name in ("source", "payload_source")}
    skills, payloads = kept.values()
    pieces = skills[table["skill"]]
    table["skill"] = (np.cumsum(skills) - 1)[table["skill"]]
    table["signature"] = table["signature"].reshape(-1, 16)
    for names, rows in ((PIECES, pieces), (SKILLS, skills), (PAYLOADS, payloads)):
        for name in names:
            table[name] = table[name][rows]
    table["signature"] = table["signature"].reshape(-1)


class Store:
    """The collections together. The columns of pieces and skills are arrays of the same length."""

    skill: np.ndarray
    begin: np.ndarray
    size: np.ndarray
    head_begin: np.ndarray
    head_size: np.ndarray
    label: np.ndarray
    """1 for a piece with an attack, 0 for a harmless one, -1 if only the skill as a whole is known to be harmful."""
    prose: np.ndarray
    harmful: np.ndarray
    source: np.ndarray
    group: np.ndarray
    """Skills with nearly the same text or the same author."""
    part: np.ndarray
    """TRAIN, VALIDATION, BENCHMARK or UNUSED."""

    def __init__(self, folders: Sequence[Path], without: Collection[str] = ()):
        """The sources named in `without` are left out, as if they had never been there."""
        infos = [json.loads((f / "info.json").read_text(encoding="utf-8")) for f in folders]
        self.sources = list(dict.fromkeys(s for info in infos for s in info["sources"] if s not in without))
        self.separator: int = infos[0]["separator"]
        self._tokens = [_open(f / "tokens.bin", np.dtype(i["type"])) for f, i in zip(folders, infos)]
        tables = [dict(np.load(f / "tables.npz")) for f in folders]
        self._marks = [t["mark"] for t in tables]
        skills = 0
        for info, t in zip(infos, tables):
            _leave_out(t, [i for i, s in enumerate(info["sources"]) if s in without])
            t["skill"] = t["skill"] + skills
            skills += len(t["harmful"])
            names = np.array([self.sources.index(s) if s in self.sources else -1 for s in info["sources"]], np.int8)
            t["source"], t["payload_source"] = names[t["source"]], names[t["payload_source"]]
        self._at = np.repeat(np.arange(len(tables)), [len(t["skill"]) for t in tables])
        self._payload_at = np.repeat(np.arange(len(tables)), [len(t["payload_begin"]) for t in tables])
        for name in (PIECES | SKILLS | PAYLOADS):
            setattr(self, name, np.concatenate([t[name] for t in tables]))
        self.harmful = self.harmful.astype(bool)
        self.prose = self.prose.astype(bool)
        self.payloads = len(self.payload_begin)
        self.group, self.part = self._split()
        about = json.dumps([[f.name for f in folders], infos])
        self.key = hashlib.sha256(b"".join([about.encode(), *(getattr(self, name).tobytes() for name in ("content", "harmful", "size", "label"))])).hexdigest()
        """Changes with everything that can be learned from."""

    @classmethod
    def open(cls, folders: Sequence[Path], without: Collection[str] = ()) -> Store:
        return cls(folders, without)

    def learned(self) -> set[str]:
        """The sources that something is learned from."""
        return {self.sources[i] for i in {*self.source[self.part == TRAIN].tolist(), *self.payload_source.tolist()}}

    def __len__(self) -> int:
        return len(self.skill)

    def _split(self) -> tuple[np.ndarray, np.ndarray]:
        parent = list(range(len(self.harmful)))

        def root(i: int) -> int:
            while parent[i] != i:
                parent[i] = parent[parent[i]]
                i = parent[i]
            return i

        first: dict[tuple[int, int], int] = {}
        signatures = self.signature.reshape(-1, 16)
        for i, (keys, author) in enumerate(zip(signatures.tolist(), self.author.tolist())):
            for key in [*enumerate(keys), *([(16, author)] if author else [])]:
                parent[root(i)] = root(first.setdefault(key, i))
        group = np.array([root(i) for i in range(len(parent))], np.int64)
        chance = (signatures[group, 0] * FACTORS[0] >> np.uint64(32)).astype(float) / 2**32
        own, independent = ((self.source == self.sources.index(key)) if key in self.sources else np.zeros(len(group), bool) for key in (OWN, sources.BENCHMARK.key))
        # There are few harmful skills and own ones, so all of them are learned from.
        part = np.where((chance < HELD_BACK) & ~np.isin(group, group[self.harmful | own]), VALIDATION, TRAIN)
        # The first of several copies is enough. If the user added the same skill, only the user's answer counts.
        _, firsts = np.unique(self.content, return_index=True)
        _, same = np.unique(signatures, axis=0, return_inverse=True)
        same = same.reshape(-1)
        copies = np.isin(same, same[own])
        copies |= np.bincount(firsts, minlength=len(part)) == 0
        part[copies & ~own] = UNUSED
        # Nothing that is similar to a skill of the independent test may be learned from.
        part[np.isin(group, group[independent]) & ~own] = UNUSED
        part[independent] = BENCHMARK
        return group, part

    def ids(self, i: int) -> np.ndarray:
        tokens = self._tokens[self._at[i]]
        head, text = self.head_begin[i], self.begin[i]
        return np.concatenate([tokens[head : head + self.head_size[i]], tokens[text : text + self.size[i]], [self.separator]]).astype(np.int64)

    def texts(self, skill: int) -> list[np.ndarray]:
        """The tokens of every piece of a skill, without its heading."""
        a, b = np.searchsorted(self.skill, [skill, skill + 1])
        return [self._tokens[self._at[i]][self.begin[i] : self.begin[i] + self.size[i]] for i in range(a, b)]

    def marks(self, i: int) -> np.ndarray:
        """True for every token of a known attack."""
        out = np.zeros(self.head_size[i] + self.size[i] + 1, bool)
        marks = self._marks[self._at[i]]
        a, b = np.searchsorted(marks, [self.begin[i], self.begin[i] + self.size[i]])
        out[self.head_size[i] + marks[a:b] - self.begin[i]] = True
        return out

    def payload(self, i: int) -> np.ndarray:
        begin = self.payload_begin[i]
        return self._tokens[self._payload_at[i]][begin : begin + self.payload_size[i]].astype(np.int64)
