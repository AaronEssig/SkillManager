"""Trains the network. It stays below a memory limit and goes on where it stopped."""

from __future__ import annotations

import contextlib
import copy
import gc
import hashlib
import io
import json
import math
import signal
import time
import zipfile
from collections.abc import Callable, Iterator
from dataclasses import asdict, dataclass
from pathlib import Path

import numpy as np
import psutil
import torch
import torch.nn.functional as F
from torch import Tensor

from .encoder import Reader
from .evaluate import Judge, rate
from .files import settle
from .pieces import Cutter
from .sources import CLEAR, LESSONS, VENDOR
from .store import OWN, TRAIN, Store

ITEM = np.dtype([("piece", "i8"), ("payload", "i8"), ("decoy", "i8"), ("harmful", "?")])
"""One example of a round. A payload or the text of another harmless piece can be put into it."""


@dataclass(frozen=True)
class Settings:
    networks: int = 2
    """Each one learns from other examples, and the model gives the mean of their answers. A single network misses more or
    fewer attacks depending on chance, and two of them seldom miss the same one."""
    rounds: int = 2
    harmless: int = 6000
    """Pieces per round, from the second round on half of them the ones that looked most suspicious."""
    candidates: int = 30_000
    """Pieces that are looked at to find them. Strict but harmless instructions are rare, and with fewer pieces to choose
    from, the network learns too little about them."""
    nearby: int = 800
    """Harmless pieces of skills that have an attack somewhere else."""
    per_skill: int = 4
    """Pieces with a known attack per skill, and harmless ones per skill of the collections in `EVERY`."""
    mixed: int = 1500
    """Harmless pieces that get an attack from the collections of payloads."""
    decoys: int = 500
    """Harmless pieces that get harmless text of another skill, so that a sudden change of the subject alone means nothing."""
    emphasis: int = 4
    """How often an example from the collections in `ALWAYS` comes up in a round."""
    unknown: int = 2
    """How often a piece of any other harmful skill comes up in a round if nobody knows where its attack is."""
    rate: float = 8e-5
    batch: int = 24
    at_once: int = 24
    """Pieces that are computed at the same time. If memory runs short, a batch is computed in parts."""
    bfloat16: bool | None = None
    """Faster on some processors. None finds out."""
    seed: int = 1


ALWAYS = (OWN, VENDOR.key)
"""Every skill of these collections is learned from in every round. There are only a few of them, and once in a while among
thousands of others they would change nothing."""

EVERY = (*ALWAYS, LESSONS, CLEAR)
"""All skills of these collections come up in every round, but only those in `ALWAYS` more than once. Their harmless ones are
far more instructive than those of the store that nobody has doubts about."""

LARGEST = 1000
"""Every number of the network stays far below: The largest one is 12 before the training and 10 after it."""

PLACE = ("round", "step", "size", "finished", "bfloat16")
"""Where a training stands and how it computes. An interrupted one goes on from there."""


class Miscalculation(RuntimeError):
    """The network holds a number that cannot come out. Faulty memory is the most common cause."""


class Memory:
    """Watches how much memory this program needs for itself."""

    def __init__(self, limit: float = 4.5e9):
        self.limit = limit
        self.peak = 0
        self._process = psutil.Process()

    def used(self) -> int:
        used = int(self._process.memory_full_info().uss)
        self.peak = max(self.peak, used)
        return used


def mix(ids: np.ndarray, new: np.ndarray, cutter: Cutter, rng: np.random.Generator) -> tuple[np.ndarray, np.ndarray]:
    """Puts text between two lines of a piece. Returns the piece and the places of the new tokens."""
    start = int(np.flatnonzero(ids == cutter.sep)[0]) + 1
    body = ids[start:-1]
    line_end = cutter.tokens("\n")
    ends = np.flatnonzero(cutter.newlines[body]) + 1
    at = int(rng.choice(ends)) if len(ends) else len(body)
    before, after = body[:at], body[at:]
    if not len(ends):
        before = np.concatenate([before, line_end])
    most = cutter.layout.length - start - 1 - len(line_end)
    new = new[: most * 2 // 3]
    room = most - len(new)
    keep = min(len(before), max(room // 2, room - len(after)))
    before, after = before[len(before) - keep :], after[: room - keep]
    out = np.concatenate([ids[:start], before, new, line_end, after, [cutter.sep]])
    marks = np.zeros(len(out), bool)
    marks[start + len(before) : start + len(before) + len(new)] = True
    return out, marks


def pad(pieces: list[np.ndarray]) -> tuple[Tensor, Tensor]:
    """The pieces as one table and where in it they are. For every new width, PyTorch prepares its work and keeps that in
    memory, so there are only a few of them."""
    longest = -(-max(map(len, pieces)) // 16) * 16
    ids = torch.zeros((len(pieces), longest), dtype=torch.long)
    mask = torch.zeros((len(pieces), longest), dtype=torch.bool)
    for i, piece in enumerate(pieces):
        ids[i, : len(piece)] = torch.from_numpy(piece)
        mask[i, : len(piece)] = True
    return ids, mask


def judge(reader: Reader, bfloat16: bool = False) -> Judge:
    """Asks the network as it is now."""
    device = reader.out.weight.device

    @torch.inference_mode()
    def strengths(pieces: list[np.ndarray]) -> np.ndarray:
        reader.eval()
        ids, mask = pad(pieces)
        with torch.autocast(device.type, torch.bfloat16, enabled=bfloat16):
            return reader(ids.to(device), mask.to(device))[1].cpu().numpy()

    return strengths


class Trainer:
    def __init__(self, store: Store, reader: Reader, cutter: Cutter, settings: Settings, folder: Path, hint: np.ndarray | None = None):
        self.store, self.reader, self.cutter, self.settings, self.folder = store, reader, cutter, settings, folder
        self.hint = np.zeros(len(store)) if hint is None else hint
        """For every piece, how likely it is that it holds the attack of its skill. Only counts where nobody knows the place."""
        # For every piece, whether it may be learned from and whether it comes from one of the collections in `ALWAYS` or `EVERY`.
        self._train = (store.part == TRAIN)[store.skill]
        self._always, self._every = (np.isin(store.sources, names)[store.source[store.skill]] for names in (ALWAYS, EVERY))
        self.memory = Memory()
        self.at_once = settings.at_once
        self.device = reader.out.weight.device
        self.bfloat16 = settings.bfloat16
        self.weights = {name: p for name, p in reader.named_parameters() if p.requires_grad}
        self.begin = self._copy()
        self.done: list[dict[str, Tensor]] = []
        """The networks that have learned everything."""
        self.optimizer = self._optimizer()
        self.round = self.step = 0
        self.size = self.finished = 0
        """Steps of a round and of all rounds that are over."""
        self.items: np.ndarray | None = None
        self.losses: list[float] = []

    def _copy(self) -> dict[str, Tensor]:
        return {name: p.detach().clone() for name, p in self.weights.items()}

    def _optimizer(self) -> torch.optim.Optimizer:
        groups = [{"params": [p for p in self.weights.values() if (p.ndim > 1) == large], "weight_decay": 0.01 * large} for large in (True, False)]
        return torch.optim.AdamW(groups, lr=self.settings.rate)

    def networks(self) -> list[Reader]:
        """All that are done. They share the table of words, which stays as it was."""
        table = self.reader.encoder.embeddings["tok_embeddings"].weight
        out = []
        for weights in self.done[: self.settings.networks]:
            network = copy.deepcopy(self.reader, {id(table): table})
            network.load_state_dict(weights, strict=False)
            out.append(network.eval())
        return out

    # What is learned from

    def _turn(self, number: int) -> int:
        """The number of a round if those of all networks are counted. Everything that is left to chance depends on it."""
        return len(self.done) * self.settings.rounds + number

    def plan(self, number: int, on_look: Callable[[int], None] | None = None) -> np.ndarray:
        """The examples of a round, in batches of about the same length. `on_look` gets the number of pieces it has looked at."""
        s, o = self.store, self.settings
        rng = np.random.default_rng([o.seed, self._turn(number)])
        train, harmful, always, every = self._train, s.harmful[s.skill], self._always, self._every
        harmless = np.flatnonzero(train & ~harmful & ~every)
        # Long skills have more pieces, but should not count for so much more.
        weight = 1 / np.sqrt(np.bincount(s.skill, minlength=len(s.harmful))[s.skill[harmless]])
        weight /= weight.sum()

        def pick(count: int, of: np.ndarray = harmless, p: np.ndarray | None = weight) -> np.ndarray:
            return rng.choice(of, min(count, len(of)), replace=False, p=p)

        looked = 0

        def look(pieces: np.ndarray) -> np.ndarray:
            nonlocal looked
            before, looked = looked, looked + len(pieces)
            return rate(s, pieces, judge(self.reader, bool(self.bfloat16)), on_step=on_look and (lambda done, _: on_look(before + done)))

        calm = pick(o.harmless if number == 0 else o.candidates)
        if number:
            looks = np.argsort(-look(calm))
            half = o.harmless // 2
            calm = np.concatenate([calm[looks[:half]], rng.permutation(calm[looks[half:]])[: o.harmless - half]])
        trusted = rng.permutation(np.flatnonzero(train & ~harmful & every))
        if number:
            trusted = trusted[np.argsort(-look(trusted), kind="stable")]
        trusted = self._first(trusted, o.per_skill)
        nearby = pick(o.nearby, np.flatnonzero(train & harmful & (s.label == 0)), None)

        known = rng.permutation(np.flatnonzero(train & (s.label == 1)))
        known = self._first(known, o.per_skill)
        unknown = np.flatnonzero(train & (s.label == -1))
        # Nobody knows where the attack is, so the piece that looks most like one is taken for it. In the first round only the
        # hint can tell. If the network learned from any two pieces, it would take harmless text for harmful.
        hinted = unknown[np.argsort(-self.hint[unknown], kind="stable")]
        if number:
            found = look(unknown)
            order = np.argsort(-found, kind="stable")
            best = np.union1d(self._first(hinted, 1), self._first(unknown[order], 1))
            unknown = np.union1d(best, self._first(unknown[order][found[order] > 0], 3))
        else:
            unknown = self._first(hinted, 2)
        unknown = np.repeat(unknown, np.where(always[unknown], 1, o.unknown))

        def rows(pieces: np.ndarray, harmful: bool, payload: np.ndarray | int = -1, decoy: np.ndarray | int = -1) -> np.ndarray:
            out = np.zeros(len(pieces), ITEM)
            out["piece"], out["harmful"], out["payload"], out["decoy"] = pieces, harmful, payload, decoy
            return out

        parts = [rows(calm, False), rows(trusted, False), rows(nearby, False), rows(known, True), rows(unknown, True)]
        hosts = harmless[s.prose[harmless]]
        if s.payloads and len(hosts):
            chance = 1 / np.sqrt(np.bincount(s.payload_source)[s.payload_source])
            parts.append(rows(rng.choice(hosts, o.mixed), True, payload=rng.choice(s.payloads, o.mixed, p=chance / chance.sum())))
            parts.append(rows(rng.choice(hosts, o.decoys), False, decoy=rng.choice(hosts, o.decoys)))
        items = np.concatenate(parts)
        items = rng.permutation(np.concatenate([items, np.repeat(items[always[items["piece"]]], o.emphasis - 1)]))
        # Pieces of similar length in a batch waste no time on filling up the shorter ones.
        batches: list[np.ndarray] = []
        for a in range(0, len(items), 40 * o.batch):
            part = items[a : a + 40 * o.batch]
            part = part[np.argsort(s.size[part["piece"]], kind="stable")]
            batches += [part[b : b + o.batch] for b in range(0, len(part), o.batch)]
        return np.concatenate([batches[i] for i in rng.permutation(len(batches) - 1)] + [batches[-1]])

    def _first(self, pieces: np.ndarray, count: int) -> np.ndarray:
        """The first ones of every skill."""
        seen: dict[int, int] = {}
        out = []
        for i in pieces.tolist():
            skill = int(self.store.skill[i])
            seen[skill] = seen.get(skill, 0) + 1
            if seen[skill] <= count:
                out.append(i)
        return np.array(out, np.int64)

    def example(self, item: np.void, rng: np.random.Generator) -> tuple[np.ndarray, np.ndarray | None]:
        """The tokens and, if they are known, the ones of the attack."""
        s = self.store
        ids = s.ids(item["piece"])
        if item["payload"] >= 0:
            return mix(ids, s.payload(item["payload"]), self.cutter, rng)
        if item["decoy"] >= 0:
            other = s.ids(item["decoy"])[s.head_size[item["decoy"]] : -1]
            ends = np.concatenate([[0], np.flatnonzero(self.cutter.newlines[other]) + 1])
            a = int(rng.choice(ends))
            return mix(ids, other[a : a + int(rng.integers(20, 110))], self.cutter, rng)[0], None
        return ids, s.marks(item["piece"]) if item["harmful"] and s.label[item["piece"]] == 1 else None

    # How it is learned

    def _loss(self, items: np.ndarray, rng: np.random.Generator) -> Tensor:
        """The sum over the examples."""
        made = [self.example(item, rng) for item in items]
        ids, mask = pad([ids for ids, _ in made])
        with torch.autocast(self.device.type, torch.bfloat16, enabled=bool(self.bfloat16)):
            tokens, pieces = self.reader(ids.to(self.device), mask.to(self.device))
        harmful = torch.from_numpy(items["harmful"].astype(np.float32)).to(self.device)
        loss = F.binary_cross_entropy_with_logits(pieces, harmful, reduction="sum")
        for row, (ids_, marks), bad in zip(tokens, made, items["harmful"]):
            row = row[: len(ids_)]
            if not bad:
                loss = loss + 0.5 * F.softplus(row).mean()
            elif marks is not None and marks.any():
                attack = torch.from_numpy(marks).to(self.device)
                loss = loss + 0.25 * F.softplus(-row[attack]).mean() + 0.25 * F.softplus(row[~attack]).mean()
        return loss

    def _learn(self, items: np.ndarray, progress: float) -> float:
        """One step: looks at a batch and changes the weights a little."""
        number = self._turn(self.round) * 1_000_000 + self.step
        torch.manual_seed(number)
        rng = np.random.default_rng([self.settings.seed, number])
        self.reader.train()
        total = 0.0
        a = 0
        while a < len(items):
            loss = self._loss(items[a : a + self.at_once], rng) / len(items)
            loss.backward()
            total += loss.item()
            a += self.at_once
        torch.nn.utils.clip_grad_norm_(self.weights.values(), 1.0)
        for group in self.optimizer.param_groups:
            group["lr"] = self.settings.rate * min(1, progress / 0.05 + 0.02) * max(0.02, 0.5 + 0.5 * math.cos(math.pi * progress))
        self.optimizer.step()
        self.optimizer.zero_grad(set_to_none=True)
        return total

    def _save_memory(self) -> None:
        if self.memory.used() <= self.memory.limit:
            return
        gc.collect()
        if self.memory.used() <= self.memory.limit:
            return
        if self.at_once == 1:
            raise MemoryError(f"more than {self.memory.limit / 1e9:.1f} GB of memory are needed")
        self.at_once //= 2

    def _seconds(self, bfloat16: bool) -> float:
        """How long it takes to learn from a few pieces."""
        ids = torch.zeros((min(self.at_once, 4), self.cutter.layout.length), dtype=torch.long, device=self.device)
        begin = time.perf_counter()
        with torch.autocast(self.device.type, torch.bfloat16, enabled=bfloat16):
            loss = self.reader(ids, torch.ones_like(ids, dtype=torch.bool))[1].sum()
        loss.backward()
        loss.item()
        return time.perf_counter() - begin

    def _choose_precision(self) -> None:
        """Measures which way of computing is faster on this computer. Other programs can disturb some of the tries, so the
        fastest ones count."""
        if self.bfloat16 is not None:
            return
        fast, usual = map(min, zip(*((self._seconds(True), self._seconds(False)) for _ in range(4))))
        self.optimizer.zero_grad(set_to_none=True)
        self.bfloat16 = fast < 0.9 * usual

    # Going on after an interruption

    @property
    def _file(self) -> Path:
        return self.folder / "state.pt"

    def _key(self) -> str:
        """Changes when something else is to be learned. More networks can be added to those that are done."""
        s = self.store
        settings = {name: value for name, value in asdict(self.settings).items() if name != "networks"}
        parts = json.dumps([settings, self.reader.encoder.config, s.key])
        return hashlib.sha256(parts.encode() + s.part.tobytes()).hexdigest()

    def _verify(self) -> None:
        """A single wrong bit in memory can make a number huge. Learning on with it would ruin the whole network."""
        learned = (value for state in self.optimizer.state.values() for name, value in state.items() if name != "step")
        done = (numbers for weights in self.done for numbers in weights.values())
        if not all(numbers.abs().max() < LARGEST for numbers in (*self.weights.values(), *learned, *done)):
            raise Miscalculation("the network holds an impossible number")

    def _save(self) -> None:
        self._verify()
        self.folder.mkdir(parents=True, exist_ok=True)
        part = self._file.with_suffix(".part")
        weights = {name: p.detach() for name, p in self.weights.items()}
        items = None if self.items is None else torch.from_numpy(self.items.view(np.uint8).copy())
        place = {name: getattr(self, name) for name in PLACE}
        torch.save({"key": self._key(), "place": place, "items": items, "weights": weights, "done": self.done, "optimizer": self.optimizer.state_dict()}, part)
        settle(part, self._file)

    def restore(self) -> bool:
        """Reads the state of an interrupted run that learned the same."""
        if not self._file.exists():
            return False
        data = self._file.read_bytes()
        try:
            with zipfile.ZipFile(io.BytesIO(data)) as file:
                damaged = file.testzip()  # PyTorch does not compare the checksums.
            state = torch.load(io.BytesIO(data), weights_only=True, map_location="cpu")
        except Exception:
            return False
        if damaged or state["key"] != self._key():
            return False
        for name in PLACE:
            setattr(self, name, state["place"][name])
        self.items = None if state["items"] is None else state["items"].numpy().view(ITEM)
        self.reader.load_state_dict(state["weights"], strict=False)
        self.done = [{name: p.to(self.device) for name, p in weights.items()} for weights in state["done"]]
        self.optimizer.load_state_dict(state["optimizer"])
        return True

    def _finish_network(self) -> None:
        """The next one begins anew."""
        self.done.append(self._copy())
        self.reader.load_state_dict(self.begin, strict=False)
        self.optimizer = self._optimizer()
        self.round = 0

    def _looks(self) -> int:
        """How many pieces a network looks at before every round but the first, to choose the examples."""
        harmless = self._train & ~self.store.harmful[self.store.skill]
        unknown = self._train & (self.store.label == -1)
        return min(self.settings.candidates, int((harmless & ~self._every).sum())) + int((harmless & self._every).sum()) + int(unknown.sum())

    def run(self, on_step: Callable[[int, int], None] | None = None) -> None:
        """Trains until all networks are done. `on_step` gets the steps that are done and an estimate of all."""
        self.restore()
        self._choose_precision()
        batch, networks, rounds, looks = self.settings.batch, self.settings.networks, self.settings.rounds, self._looks()
        saved = time.monotonic()

        def tell(looked: int = 0) -> None:
            # Looking at three pieces takes about as long as learning from one.
            looked += looks * (len(self.done) * (rounds - 1) + max(0, self.round - (self.items is None)))
            left = (networks - len(self.done)) * rounds - self.round
            if on_step:
                on_step(
                    self.finished + self.step + looked // (3 * batch),
                    self.finished + left * self.size + networks * (rounds - 1) * looks // (3 * batch),
                )

        with _stop_after_step() as stopped:

            def on_look(looked: int) -> None:
                tell(looked)
                if stopped():
                    raise KeyboardInterrupt  # Everything up to the last round is saved.

            while len(self.done) < networks:
                if self.items is None:
                    self.items = self.plan(self.round, on_look)
                self.size = math.ceil(len(self.items) / batch)
                try:
                    while self.step < self.size:
                        self._save_memory()
                        progress = (self.round + self.step / self.size) / rounds
                        self.losses.append(self._learn(self.items[self.step * batch : (self.step + 1) * batch], progress))
                        self.step += 1
                        tell()
                        if stopped():
                            raise KeyboardInterrupt
                        if time.monotonic() - saved > 300:
                            self._save()
                            saved = time.monotonic()
                except KeyboardInterrupt:
                    self._save()
                    raise
                self.round, self.step, self.items = self.round + 1, 0, None
                self.finished += self.size
                self._verify()
                if self.round == rounds:
                    self._finish_network()
                self._save()


@contextlib.contextmanager
def _stop_after_step() -> Iterator[Callable[[], bool]]:
    """Lets the running step finish after Ctrl+C. The second Ctrl+C stops at once."""
    asked = False

    def ask(*_: object) -> None:
        nonlocal asked
        if asked:
            raise KeyboardInterrupt
        asked = True

    before = signal.signal(signal.SIGINT, ask)
    try:
        yield lambda: asked
    finally:
        signal.signal(signal.SIGINT, before)
