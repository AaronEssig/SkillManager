"""Everything from the download to the finished model file."""

from __future__ import annotations

import hashlib
from collections.abc import Callable, Iterable, Iterator
from dataclasses import asdict, dataclass
from pathlib import Path

import numpy as np
import torch
from tokenizers import Tokenizer

from . import download, encoder, graph, model, sources
from .evaluate import Count, OnStep, scores, threshold
from .pieces import LIMIT, Cutter, File, Layout
from .store import BENCHMARK, OWN, TRAIN, VALIDATION, Store, Writer, ready, saved
from .train import Settings, Trainer
from .words import Words, learn, numbers, table

BASE = "jhu-clsp/ettin-encoder-17m"
BASE_REVISION = "987607455c61e7a5bbc85f7758e0512ea6d0ae4c"
BASE_LICENSE = "MIT"
BASE_FILES = {
    "config.json": (1_238, "7c1465b38440246b9147b4ce3eeafb17077d16537755e30c37a9e7a56fe53cdf"),
    "tokenizer.json": (2_132_967, "9fd55248d51d33976b324fc11592e28071da7d41e0e9401dfb7082e30574b7b1"),
    "pytorch_model.bin": (67_669_371, "52843bdbf8baf86dda5bdb6e1d19901d95ee9075ee80347b57b85394a4eef0fd"),
}
"""With their size in bytes and their checksum (SHA-256)."""
COLLECTIONS = (*sources.TRAINING, sources.BENCHMARK)

LAYOUT = Layout()
STRONGEST = 12
"""The strength of a piece is the mean of this many tokens."""

FALSE_ALARMS, WORDS_FALSE_ALARMS = 0.10, 0.04
"""Share of harmless skills of the store that the networks and the words may report by mistake. This sets the thresholds. It is
strict on purpose: a false alarm costs a look at a few lines, a harmful skill that nobody reports can cost much more."""

OWN_COUNTS = 10
"""For the words, a skill of the user counts as much as this many skills of the store. If it only counted as one, half of the
harmless skills that a user adds would still be reported."""

AT_ONCE = 8
"""Pieces that the finished network gets at the same time."""

SAMPLE = {VALIDATION: 800, BENCHMARK: 500}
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


def version(source: sources.Source | None = None) -> str:
    """Changes when a collection has to be made anew."""
    made = f"2 {source.revision if source else ''} {BASE_REVISION} {LAYOUT} {LIMIT}"
    if source and source.edition > 1:
        made += f" {source.edition}"
    if source and source.answers:
        made += " " + hashlib.sha256(sources.read_list(source.answers).encode()).hexdigest()
    return made


def to_load(folder: Path) -> int:
    """Bytes that still have to come from the internet."""
    size = sum(size for name, (size, _) in BASE_FILES.items() if not (folder / "base" / name).exists())
    for source in COLLECTIONS:
        target = folder / "data" / source.key
        if not ready(target, version(source)):
            size += source.size - (saved(target, version(source)) or {"position": 0})["position"]
    return size


def intact(file: Path, checksum: str) -> bool:
    if not file.exists():
        return False
    with file.open("rb") as content:
        return hashlib.file_digest(content, "sha256").hexdigest() == checksum


def load_base(folder: Path, listener: Listener) -> Cutter:
    base = folder / "base"
    for name, (size, checksum) in BASE_FILES.items():
        if not intact(base / name, checksum):
            (base / name).unlink(missing_ok=True)
            download.fetch(f"https://huggingface.co/{BASE}/resolve/{BASE_REVISION}/{name}", base / name, listener.source(name, size))
            if not intact(base / name, checksum):
                raise download.DownloadError(f"{name} is damaged")
    return Cutter(Tokenizer.from_file(str(base / "tokenizer.json")), LAYOUT)


def prepare(folder: Path, listener: Listener = Listener(), free: bool = False) -> Data:
    """Loads the base model and the collections. What is already there is not loaded again.

    With `free`, only those that allow any use are learned from. The benchmark does not, so it only serves to measure."""
    cutter = load_base(folder, listener)
    folders = []
    for source in COLLECTIONS:
        target = folder / "data" / source.key
        if not ready(target, version(source)):
            with Writer(target, cutter, version(source)) as writer:
                for item in sources.load(source, listener.source(source.dataset, source.size), writer.place):
                    writer.add(item)
        folders.append(target)
    folders += sorted(own for own in (folder / "own").glob("*") if ready(own, version()))
    return Data(Store.open(folders, (sources.LESSONS,) if free else ()), cutter, folder / "base")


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


def word_skills(store: Store) -> np.ndarray:
    """The skills whose words the model learns from: those of the store and of the user. In most of the others, someone has put
    an attack into a harmless skill, so all but a few of the words are those of a harmless one."""
    keys = [i for i, name in enumerate(store.sources) if name in (sources.HUB.key, sources.CLEAR, OWN)]
    return np.flatnonzero((store.part == TRAIN) & np.isin(store.source, keys))


def learn_words(store: Store, on_step: OnStep | None = None) -> tuple[Words, np.ndarray]:
    """The words for the model, and hints for the network: for every piece, how likely it is that it holds the attack."""
    skills = np.flatnonzero(store.part == TRAIN)
    harmful = store.harmful[skills]

    def told(share: float) -> None:
        if on_step:
            on_step(int(share * 2 * len(skills)), 2 * len(skills))

    def rows() -> Iterator[np.ndarray]:
        for done, skill in enumerate(skills, 1):
            yield numbers(store.texts(skill))
            if done % 100 == 0 or done == len(skills):
                told(done / len(skills) / 2)

    # Learning the weights takes about as long as counting the words.
    counted = table(rows())
    hint = hints(store, learn(counted, harmful))
    told(0.8)
    kept = np.isin(skills, word_skills(store))
    own = store.source[skills] == (store.sources.index(OWN) if OWN in store.sources else -1)
    words = learn(counted[kept], harmful[kept], np.where(own, OWN_COUNTS, 1)[kept])
    told(1)
    return words, hint


def hints(store: Store, words: Words) -> np.ndarray:
    """For every piece of a harmful skill whose attack nobody has marked, how much its words speak for an attack.

    They have to be learned from all collections: there, many harmful skills only differ from harmless ones by the attack."""
    out = np.zeros(len(store))
    unknown = np.flatnonzero((store.label == -1) & (store.part == TRAIN)[store.skill])
    for skill in np.unique(store.skill[unknown]):
        out[store.skill == skill] = [words.strength(text).sum() for text in store.texts(skill)]
    return out


def train(folder: Path, target: Path, settings: Settings = Settings(), listener: Listener = Listener(), free: bool = False) -> Path:
    data = prepare(folder, listener, free)
    store = data.store
    torch.manual_seed(settings.seed)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    reader = encoder.Reader(encoder.load(data.base), STRONGEST).to(device)
    words, hint = learn_words(store, listener.step("words"))
    trainer = Trainer(store, reader, data.cutter, settings, folder / "run", hint)
    trainer.run(listener.step("train"))

    # Making the network smaller changes its answers a little, so everything is measured with the finished one.
    with torch.inference_mode():
        network = graph.shrink(graph.write([network.cpu().float() for network in trainer.networks()], LAYOUT.length))
    finished = model.Network(network, STRONGEST)

    def ask(name: str, skills: np.ndarray) -> np.ndarray:
        return scores(store, skills, finished.strengths, AT_ONCE, listener.step(name))

    def ask_words(skills: np.ndarray) -> np.ndarray:
        return np.array([words.score(numbers(store.texts(skill))) for skill in skills], np.float32)

    calm = sample(store, VALIDATION, False)
    limit, words_limit = threshold(ask("validation", calm), FALSE_ALARMS), threshold(ask_words(calm), WORDS_FALSE_ALARMS)
    skills = np.concatenate([sample(store, BENCHMARK, harmful) for harmful in (False, True)])
    found, harmful = (ask("benchmark", skills) >= limit) | (ask_words(skills) >= words_limit), store.harmful[skills]
    learned = {sources.BENCHMARK.key if name == sources.LESSONS else name for name in store.learned()}
    about = {
        "base": {"name": BASE, "license": BASE_LICENSE},
        "settings": asdict(settings),
        "results": {name: Count(int(kind.sum()), int(found[kind].sum())) for name, kind in (("harmless", ~harmful), ("missed", harmful))},
        "sources": [{"name": s.dataset, "license": s.license} for s in COLLECTIONS if s.key in learned],
        "memory": trainer.memory.peak,
    }
    model.save(target, network, words, data.cutter.tokenizer, LAYOUT, STRONGEST, limit, words_limit, about)
    return target
