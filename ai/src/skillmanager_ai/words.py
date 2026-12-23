"""A second look at a skill: at the words of all its files together.

The network reads a skill piece by piece and finds instructions that do not belong there. Many harmful skills of the
store have no such place: what they do as a whole harms the user, and every step of it looks ordinary. But they have
words in common. A logistic regression learns which ones.

The app does the same in src/shared/ai/words.ts.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from typing import NamedTuple

import numpy as np
from scipy.optimize import minimize
from scipy.sparse import csr_matrix
from scipy.special import expit

from .pieces import Piece, passage

BITS = 18
"""The numbers of words have this many bits. Some words share a number, but that changes little."""
STRENGTH = 30.0
"""The higher, the closer the weights follow the skills that they are learned from. A third or three times as much gives the
same results."""


def _numbers(ids: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """The number of every word, and of every pair of neighbours."""

    def mix(h: np.ndarray) -> np.ndarray:
        h = h * np.uint32(0x01000193)
        return h ^ (h >> np.uint32(15))

    def shorten(h: np.ndarray) -> np.ndarray:
        h = h * np.uint32(0x85EBCA6B)
        h = (h ^ (h >> np.uint32(13))) * np.uint32(0xC2B2AE35)
        return h >> np.uint32(32 - BITS)

    words = np.asarray(ids).astype(np.uint32) + np.uint32(1)
    single = mix(words)
    return shorten(single), shorten(mix(single[:-1] ^ words[1:]))


def numbers(texts: Iterable[np.ndarray]) -> np.ndarray:
    """The numbers of all words and pairs of neighbours in the pieces of a skill, each once and in ascending order. As the
    pieces overlap, no pair is missing."""
    found = [part for ids in texts for part in _numbers(ids)]
    return np.unique(np.concatenate([np.zeros(0, np.uint32), *found])).astype(np.int32)


class Place(NamedTuple):
    file: int
    first: int
    last: int


class Words(NamedTuple):
    weights: np.ndarray
    """How much every number speaks for a harmful skill, as whole numbers from -127 to 127."""
    scale: float
    """The value of 1 in the weights."""

    def score(self, found: np.ndarray) -> float:
        """The higher, the more the words are those of harmful skills. Long skills have no advantage."""
        return self.scale * float(self.weights[found].sum(dtype=np.int64)) / max(1, len(found)) ** 0.5

    def strength(self, ids: np.ndarray) -> np.ndarray:
        """How much every word of a text speaks for a harmful skill, alone and together with the one before it."""
        single, pairs = _numbers(ids)
        strength = self.weights[single].astype(np.int64)
        strength[1:] += self.weights[pairs]
        return strength

    def place(self, pieces: Sequence[Piece]) -> Place:
        """The lines whose words speak most for a harmful skill."""
        best, place = -np.inf, Place(0, 1, 1)
        for piece in pieces:
            lines, begins = np.unique(piece.lines, return_index=True)
            sums = np.add.reduceat(self.strength(piece.text), begins)
            if sums.max() > best:
                best, place = sums.max(), Place(piece.file, *passage(sums, lines))
        return place


def table(skills: Iterable[np.ndarray]) -> csr_matrix:
    """The numbers of many skills."""
    rows = list(skills)
    size = np.array([len(row) for row in rows], np.int64)
    values = np.repeat(1 / np.sqrt(np.maximum(size, 1)), size).astype(np.float32)
    return csr_matrix((values, np.concatenate(rows), np.append(0, np.cumsum(size))), shape=(len(rows), 1 << BITS))


def learn(rows: csr_matrix, harmful: np.ndarray, often: np.ndarray | float = 1.0) -> Words:
    """Learns the weights. Harmful and harmless skills count the same in total. `often` says how often each skill is there."""
    y, often = np.where(harmful, 1.0, -1.0), np.broadcast_to(np.asarray(often, float), len(harmful))
    share = STRENGTH * often.sum() / 2 * often / np.where(harmful, often[harmful].sum(), often[~harmful].sum())

    def loss(v: np.ndarray) -> tuple[float, np.ndarray]:
        z = y * (rows @ v[:-1].astype(np.float32) + v[-1])
        slope = -share * y * expit(-z)
        change = rows.T @ slope.astype(np.float32) + v[:-1]
        return share @ np.logaddexp(0, -z) + v[:-1] @ v[:-1] / 2, np.append(change, slope.sum())

    v = minimize(loss, np.zeros(rows.shape[1] + 1), jac=True, method="L-BFGS-B", options={"maxiter": 200}).x[:-1]
    scale = float(np.abs(v).max()) / 127 or 1.0
    return Words(np.round(v / scale).astype(np.int8), scale)
