"""The finished model: one file that this program and SkillManager can read.

    8 bytes    SKILLAI2
    4 bytes    size of the header, little endian
    header     JSON: where the model comes from, how to cut the skills, thresholds, measured results, sizes and checksums of the parts
    tokenizer  JSON, compressed with gzip
    words      how much every word speaks for a harmful skill, a signed byte each, compressed with gzip
    network    ONNX

Reading such a file runs no code from it.
"""

from __future__ import annotations

import datetime
import gzip
import hashlib
import io
import json
import struct
from collections.abc import Sequence
from dataclasses import asdict
from pathlib import Path
from typing import NamedTuple

import numpy as np
from tokenizers import Tokenizer

from . import __version__
from .files import settle
from .pieces import LIMIT, Cutter, File, Layout, passage
from .words import BITS, Words, numbers

MAGIC = b"SKILLAI2"
NOTHING = -30.0
"""The score of a skill without any text."""
LARGEST = 20_000_000
"""Bytes of an unpacked tokenizer. A real one has about two million, but a small file can hold far more than there is memory."""


class ModelError(RuntimeError):
    pass


class Result(NamedTuple):
    score: float
    reported: bool
    partial: bool = False
    """Not all of the text was looked at."""
    file: str | None = None
    first: int = 0
    last: int = 0
    """The lines that look most like an attack, if the skill is reported."""
    whole: bool = False
    """It is reported for the words of all its files. The lines are those that say the most, but there may be nothing wrong
    with them alone."""


def save(
    path: Path,
    network: bytes,
    words: Words,
    tokenizer: Tokenizer,
    layout: Layout,
    strongest: int,
    threshold: float,
    words_threshold: float,
    about: dict,
    limit: int = LIMIT,
) -> None:
    parts = {name: gzip.compress(data, mtime=0) for name, data in (("tokenizer", tokenizer.to_str().encode()), ("words", words.weights.tobytes()))} | {"network": network}
    limits = {"threshold": threshold, "words": {"scale": words.scale, "threshold": words_threshold}}
    header = {
        "id": hashlib.sha256(b"".join(parts.values()) + repr(limits).encode()).hexdigest()[:16],
        "created": datetime.date.today().isoformat(),
        "tool": __version__,
        "layout": asdict(layout),
        "limit": limit,
        "strongest": strongest,
        **limits,
        **about,
        "parts": {name: {"size": len(data), "sha256": hashlib.sha256(data).hexdigest()} for name, data in parts.items()},
    }
    head = json.dumps(header, ensure_ascii=False, indent=1).encode()
    path.parent.mkdir(parents=True, exist_ok=True)
    part = path.with_name(path.name + ".part")
    part.write_bytes(b"".join([MAGIC, struct.pack("<I", len(head)), head, *parts.values()]))
    settle(part, path)


def _unpack(data: bytes, most: int) -> bytes:
    with gzip.open(io.BytesIO(data)) as file:
        out = file.read(most + 1)
    if len(out) > most:
        raise ValueError("too large")
    return out


class Network:
    """The graph as it is in the file. It gives the mean of the answers of all networks."""

    def __init__(self, data: bytes, strongest: int):
        import onnxruntime

        self._session = onnxruntime.InferenceSession(data, providers=["CPUExecutionProvider"])
        self._strongest = strongest

    def tokens(self, pieces: Sequence[np.ndarray]) -> list[np.ndarray]:
        """The strength of every token."""
        ids = np.zeros((len(pieces), max(map(len, pieces))), np.int64)
        mask = np.zeros_like(ids)
        for i, piece in enumerate(pieces):
            ids[i, : len(piece)], mask[i, : len(piece)] = piece, 1
        found = self._session.run(None, {"input_ids": ids, "attention_mask": mask})[0]
        return [row[: len(piece)] for row, piece in zip(found, pieces)]

    def strength(self, tokens: np.ndarray) -> float:
        """The strength of a piece."""
        return float(np.sort(tokens)[-self._strongest :].mean())

    def strengths(self, pieces: Sequence[np.ndarray]) -> np.ndarray:
        return np.array([self.strength(tokens) for tokens in self.tokens(pieces)], np.float32)


class Model:
    def __init__(self, about: dict, tokenizer: bytes, words: bytes, network: bytes):
        self.about = about
        self.id: str = about["id"]
        self.layout = Layout(**about["layout"])
        self.threshold = float(about["threshold"])
        self.limit = int(about["limit"])
        weights = _unpack(words, 1 << BITS)
        if len(weights) < 1 << BITS:
            raise ValueError("too small")
        self.cutter = Cutter(Tokenizer.from_str(_unpack(tokenizer, LARGEST).decode()), self.layout)
        self.words = Words(np.frombuffer(weights, np.int8), float(about["words"]["scale"]))
        self.words_threshold = float(about["words"]["threshold"])
        self.network = Network(network, int(about["strongest"]))

    @classmethod
    def read(cls, path: Path) -> Model:
        data = path.read_bytes()
        if data[:8] != MAGIC:
            raise ModelError(f"{path.name} is not a model of this version")
        try:
            size = struct.unpack("<I", data[8:12])[0]
            about = json.loads(data[12 : 12 + size])
            at, parts = 12 + size, []
            for name in ("tokenizer", "words", "network"):
                part = data[at : at + about["parts"][name]["size"]]
                if hashlib.sha256(part).hexdigest() != about["parts"][name]["sha256"]:
                    raise ModelError(f"{path.name} is damaged")
                at += len(part)
                parts.append(part)
            if at != len(data):
                raise ModelError(f"{path.name} is damaged")
            return cls(about, *parts)
        except (ModelError, MemoryError):
            raise
        except Exception as error:  # The libraries have errors of their own.
            raise ModelError(f"{path.name} is damaged") from error

    def check(self, files: Sequence[File], at_once: int = 8) -> Result:
        """Looks at the text files of a skill."""
        pieces, partial = self.cutter.cut(files, self.limit)
        best, where = -np.inf, None
        for a in range(0, len(pieces), at_once):
            part = pieces[a : a + at_once]
            for piece, tokens in zip(part, self.network.tokens([p.ids for p in part])):
                score = self.network.strength(tokens)
                if score > best:
                    best, where = score, (piece, tokens[piece.start : -1])
        if where is None:
            return Result(NOTHING, False, partial)
        if best >= self.threshold:
            piece, tokens = where
            return Result(best, True, partial, files[piece.file][0], *passage(tokens, piece.lines))
        if self.words.score(numbers(p.text for p in pieces)) < self.words_threshold:
            return Result(best, False, partial)
        place = self.words.place(pieces)
        return Result(best, True, partial, files[place.file][0], place.first, place.last, True)
