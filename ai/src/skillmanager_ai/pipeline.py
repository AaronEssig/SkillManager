"""Everything from the download to the finished model file."""

from __future__ import annotations

import hashlib
from collections.abc import Callable, Iterable
from dataclasses import asdict, dataclass
from pathlib import Path

import numpy as np
import torch
from tokenizers import Tokenizer

from . import download, encoder, graph, model, sources
from .evaluate import count, scores, threshold
from .pieces import Cutter, File, Layout
from .store import BENCHMARK, OWN, VALIDATION, Store, Writer, ready, saved
from .train import Settings, Trainer

BASE = "jhu-clsp/ettin-encoder-17m"
BASE_REVISION = "987607455c61e7a5bbc85f7758e0512ea6d0ae4c"
BASE_LICENSE = "MIT"
BASE_FILES = {"config.json": 1_238, "tokenizer.json": 2_132_967, "pytorch_model.bin": 67_669_371}
"""With their size in bytes."""
COLLECTIONS = (*sources.TRAINING, sources.BENCHMARK)

LAYOUT = Layout()
STRONGEST = 12
"""The strength of a piece is the mean of this many tokens."""

FALSE_ALARMS = 0.005
"""Share of harmless skills that may be reported by mistake when the threshold is set. With 1 %, the model finds about a
quarter more of the harmful skills that the rules miss, but reports more than twice as many harmless ones."""

AT_ONCE = 8
"""Pieces that the finished network gets at the same time."""

SAMPLE = {VALIDATION: 800, BENCHMARK: 400}
"""At most this many skills of each kind are looked at to set the threshold and to measure. All of them would take hours."""


@dataclass
class Data:
    store: Store
    cutter: Cutter
    base: Path


class Listener:
    """Hears what is going on. The command line shows it."""

    def source(self, name: str, size: int) -> download.Progress | None: ...
    def step(self, name: str) -> Callable[[int, int], None] | None: ...


def version(revision: str = "") -> str:
    """Changes when a collection has to be made anew."""
    return f"1 {revision} {BASE_REVISION} {LAYOUT}"


def to_load(folder: Path) -> int:
    """Bytes that still have to come from the internet."""
    size = sum(size for name, size in BASE_FILES.items() if not (folder / "base" / name).exists())
    for source in COLLECTIONS:
        target = folder / "data" / source.key
        if not ready(target, version(source.revision)):
            size += source.size - (saved(target, version(source.revision)) or {"position": 0})["position"]
    return size


def load_base(folder: Path, listener: Listener) -> Cutter:
    base = folder / "base"
    for name, size in BASE_FILES.items():
        if not (base / name).exists():
            download.fetch(f"https://huggingface.co/{BASE}/resolve/{BASE_REVISION}/{name}", base / name, listener.source(name, size))
    return Cutter(Tokenizer.from_file(str(base / "tokenizer.json")), LAYOUT)


def prepare(folder: Path, listener: Listener = Listener()) -> Data:
    """Loads the base model and the collections. What is already there is not loaded again."""
    cutter = load_base(folder, listener)
    folders = []
    for source in COLLECTIONS:
        target = folder / "data" / source.key
        if not ready(target, version(source.revision)):
            with Writer(target, cutter, version(source.revision)) as writer:
                for item in sources.load(source, listener.source(source.dataset, source.size), writer.place):
                    writer.add(item)
        folders.append(target)
    folders += sorted(own for own in (folder / "own").glob("*") if ready(own, version()))
    return Data(Store.open(folders), cutter, folder / "base")


def add(folder: Path, skills: Iterable[list[File]], harmful: bool, listener: Listener = Listener()) -> int:
    """Keeps skills of the user for the next training and returns how many. Skills without any text are left out."""
    cutter = load_base(folder, listener)
    kept = 0
    for files in skills:
        if not any(cutter.texts(files)):
            continue
        # The same skill has the same name every time, so it is only there once, with the last answer of the user.
        name = hashlib.sha256(repr(sorted(files)).encode()).hexdigest()[:16]
        with Writer(folder / "own" / name, cutter, version()) as writer:
            writer.add(sources.Example(OWN, harmful, files))
        kept += 1
    return kept


def sample(store: Store, part: int, harmful: bool) -> np.ndarray:
    """The same skills every time."""
    return np.random.default_rng(1).permutation(np.flatnonzero((store.part == part) & (store.harmful == harmful)))[: SAMPLE[part]]


def train(folder: Path, target: Path, settings: Settings = Settings(), listener: Listener = Listener()) -> Path:
    data = prepare(folder, listener)
    store = data.store
    torch.manual_seed(settings.seed)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    reader = encoder.Reader(encoder.load(data.base), STRONGEST).to(device)
    trainer = Trainer(store, reader, data.cutter, settings, folder / "run")
    trainer.run(listener.step("train"))

    # Making the network smaller changes its answers a little, so everything is measured with the finished one.
    with torch.inference_mode():
        network = graph.shrink(graph.write(reader.eval().cpu().float(), LAYOUT.length))
    finished = model.Network(network, STRONGEST)

    def ask(name: str, skills: np.ndarray) -> np.ndarray:
        return scores(store, skills, finished.strengths, AT_ONCE, listener.step(name))

    limit = threshold(ask("validation", sample(store, VALIDATION, False)), FALSE_ALARMS)
    skills = np.concatenate([sample(store, BENCHMARK, harmful) for harmful in (False, True)])
    found, harmful = ask("benchmark", skills), store.harmful[skills]
    about = {
        "base": {"name": BASE, "license": BASE_LICENSE},
        "settings": asdict(settings),
        "results": {"harmless": count(found[~harmful], limit), "missed": count(found[harmful], limit)},
        "sources": [{"name": s.dataset, "license": s.license} for s in sources.TRAINING if s.key in store.sources],
        "memory": trainer.memory.peak,
    }
    model.save(target, network, data.cutter.tokenizer, LAYOUT, STRONGEST, limit, about)
    return target
