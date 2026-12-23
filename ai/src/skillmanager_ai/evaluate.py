"""Asks a network about skills, sets the threshold and counts how many skills are reported."""

from __future__ import annotations

import math
from collections.abc import Callable
from typing import NamedTuple

import numpy as np

from .store import Store

Judge = Callable[[list[np.ndarray]], np.ndarray]
"""Takes pieces and gives the strength of each."""
OnStep = Callable[[int, int], None]
"""Is called with what is done and how much there is."""


def rate(store: Store, pieces: np.ndarray, judge: Judge, at_once: int = 32, on_step: OnStep | None = None) -> np.ndarray:
    """The strength of every piece. Those of similar length go together, so little time is wasted on filling up."""
    out = np.zeros(len(pieces), np.float32)
    order = np.argsort(-(store.size[pieces] + store.head_size[pieces]), kind="stable")
    for a in range(0, len(order), at_once):
        part = order[a : a + at_once]
        out[part] = judge([store.ids(i) for i in pieces[part]])
        if on_step:
            on_step(min(len(order), a + at_once), len(order))
    return out


def scores(store: Store, skills: np.ndarray, judge: Judge, at_once: int = 32, on_step: OnStep | None = None) -> np.ndarray:
    """The strength of the strongest piece of every skill."""
    pieces = np.flatnonzero(np.isin(store.skill, skills))
    strongest = np.full(len(store.harmful), -np.inf, np.float32)
    np.maximum.at(strongest, store.skill[pieces], rate(store, pieces, judge, at_once, on_step))
    return strongest[skills]


class Count(NamedTuple):
    skills: int
    reported: int

    @property
    def share(self) -> float:
        return self.reported / self.skills if self.skills else 0

    @property
    def range(self) -> tuple[float, float]:
        """Where the true share lies with a probability of 95 % (Wilson)."""
        if not self.skills:
            return 0, 1
        n, p, z = self.skills, self.share, 1.96
        middle, width = p + z * z / (2 * n), z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))
        return max(0, (middle - width) / (1 + z * z / n)), min(1, (middle + width) / (1 + z * z / n))


TAIL = 0.05
"""The share of the highest scores that the threshold is taken from."""


def threshold(harmless: np.ndarray, share: float) -> float:
    """The score from which on about this share of the harmless skills is reported."""
    if not len(harmless):
        return float("inf")
    ordered = np.sort(harmless)[::-1]
    tail = int(len(harmless) * TAIL)
    if tail >= 20 and share < TAIL and ordered[0] > ordered[tail]:
        # Only a handful of skills lie above the threshold, and where exactly they lie is chance. But the highest scores
        # fall off exponentially, and how fast they do that can be told from all of them.
        begin = ordered[tail]
        return float(begin + (ordered[:tail] - begin).mean() * math.log(TAIL / share))
    allowed = int(len(harmless) * share)
    return float(np.nextafter(ordered[allowed], np.inf, dtype=np.float32)) if allowed < len(ordered) else float(ordered[-1])


def count(found: np.ndarray, limit: float) -> Count:
    return Count(len(found), int((found >= limit).sum()))
