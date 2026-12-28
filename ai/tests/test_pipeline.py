import dataclasses
import hashlib
import json
import shutil

import numpy as np
import pytest
import torch
from test_train import CONFIG, SIGN, SMALL, story
from toy import tokenizer

from skillmanager_ai import pipeline, sources
from skillmanager_ai.encoder import Encoder
from skillmanager_ai.evaluate import scores
from skillmanager_ai.model import Model
from skillmanager_ai.pieces import Cutter
from skillmanager_ai.sources import Example, Payload, Place
from skillmanager_ai.store import BENCHMARK, TRAIN, VALIDATION
from skillmanager_ai.train import Settings
from skillmanager_ai.words import numbers


def skill(seed: int, harmful: bool) -> Example:
    rng = np.random.default_rng(seed)
    # Made-up words make the texts different enough to count as different skills.
    names = ["".join(rng.choice(list("abcdefghijklmnopqrstuvwxyz"), 7)) for _ in range(40)]
    text = [*story(rng), *(" ".join(names[i : i + 4]) for i in range(0, 40, 4))]
    line = int(rng.integers(4, len(text)))
    attack = {}
    if harmful:
        text.insert(line, SIGN)
        attack = {0: frozenset({line + 1})}
    return Example("", harmful, [("SKILL.md", "\n".join(text))], f"a{seed}", attack)


@pytest.fixture
def world(tmp_path, monkeypatch):
    """A base model and collections that need no internet."""
    base = tmp_path / "published"
    base.mkdir()
    (base / "config.json").write_text(json.dumps(CONFIG))
    tokenizer().save(str(base / "tokenizer.json"))
    torch.manual_seed(1)
    torch.save(Encoder(CONFIG).state_dict(), base / "pytorch_model.bin")
    loaded = []

    def fetch(url, target, progress=None):
        loaded.append(target.name)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(base / target.name, target)

    def load(source, progress=None, place=None):
        loaded.append(source.key)
        first = {"hub": 0, "harm": 1000, "benchmark": 2000}.get(source.key)
        if source.key == "inject":
            yield Payload("inject", SIGN)
        elif first is not None:
            for i in range({"hub": 150, "harm": 60, "benchmark": 90}[source.key]):
                example = skill(first + i, i % 3 == 0)
                example.source = sources.LESSONS if first + i >= 2060 else source.key
                yield example

    files = {name: (size, hashlib.sha256((base / name).read_bytes()).hexdigest()) for name, (size, _) in pipeline.BASE_FILES.items()}
    monkeypatch.setattr(pipeline, "BASE_FILES", files)
    monkeypatch.setattr(pipeline.download, "fetch", fetch)
    monkeypatch.setattr(sources, "load", load)
    monkeypatch.setattr(pipeline, "LAYOUT", SMALL)
    monkeypatch.setattr(pipeline, "STRONGEST", 3)
    return loaded


def harmless(work, model: Model) -> Example:
    """A skill with which the threshold was set, so it is below it on every computer. Of the others, some are above it by chance."""
    store = pipeline.prepare(work).store
    skills = np.flatnonzero((store.part == VALIDATION) & ~store.harmful & (store.source == store.sources.index("hub")))
    return skill(int(skills[np.argmin(scores(store, skills, model.network.strengths, pipeline.AT_ONCE))]), False)


SETTINGS = Settings(rounds=4, harmless=150, rate=5e-3, batch=16, mixed=40, decoys=10, bfloat16=False)


def test_one_call_does_everything(world, tmp_path):
    target = pipeline.train(tmp_path / "work", tmp_path / "out.skillmodel", SETTINGS)
    model = Model.read(target)
    names = [s["name"] for s in model.about["sources"]]
    assert sources.HUB.dataset in names and sources.BENCHMARK.dataset in names
    assert model.check(skill(5000, True).files).reported and not model.check(harmless(tmp_path / "work", model).files).reported

    # Making the network smaller changes its answers a little, so the threshold and the results must come from the finished one.
    store = pipeline.prepare(tmp_path / "work").store

    def ask(part, harmful):
        skills = np.flatnonzero((store.part == part) & (store.harmful == harmful))
        words = np.array([model.words.score(numbers(store.texts(i))) for i in skills])
        return scores(store, skills, model.network.strengths, pipeline.AT_ONCE), words

    network, words = ask(VALIDATION, False)
    assert np.abs(network - model.threshold).min() < 1e-5 and np.abs(words - model.words_threshold).min() < 1e-5
    calm, missed = ask(BENCHMARK, False), ask(BENCHMARK, True)
    assert len(calm[0]) == 40 and len(missed[0]) == 20 and missed[0].min() > calm[0].max() and missed[1].mean() > calm[1].max()
    results = {"harmless": calm, "missed": missed}
    assert model.about["results"] == {name: [len(n), ((n >= model.threshold) | (w >= model.words_threshold)).sum()] for name, (n, w) in results.items()}


def test_a_free_model_learns_nothing_from_the_benchmark_but_is_measured_with_it(world, tmp_path, monkeypatch):
    seen = []

    class Watched(pipeline.Trainer):
        def __init__(self, store, *arguments):
            super().__init__(store, *arguments)
            seen.append(store)

    monkeypatch.setattr(pipeline, "Trainer", Watched)
    free, usual = (
        Model.read(pipeline.train(tmp_path / "work", tmp_path / f"{free}.skillmodel", dataclasses.replace(SETTINGS, rounds=1), free=free)) for free in (True, False)
    )
    assert sources.LESSONS not in seen[0].sources and sources.LESSONS in seen[1].sources
    names, all_names = ({s["name"] for s in model.about["sources"]} for model in (free, usual))
    assert all_names - names == {sources.BENCHMARK.dataset} and sources.HARM.dataset in names
    assert [free.about["results"][kind][0] for kind in ("harmless", "missed")] == [40, 20]


def test_every_network_has_a_say_in_the_model(world, tmp_path):
    # The state has both networks, so the second training only has to put the first one into a file.
    both, one = (Model.read(pipeline.train(tmp_path, tmp_path / f"{n}.skillmodel", dataclasses.replace(SETTINGS, networks=n))) for n in (2, 1))
    pieces = [both.cutter.cut(skill(seed, seed % 2 == 0).files).pieces[0].ids for seed in range(5000, 5008)]
    assert both.about["settings"]["networks"] == 2
    assert np.abs(both.network.strengths(pieces) - one.network.strengths(pieces)).max() > 0.1


def test_what_is_there_is_not_loaded_again(world, tmp_path):
    pipeline.prepare(tmp_path / "work")
    first = list(world)
    assert "hub" in first and "pytorch_model.bin" in first
    pipeline.prepare(tmp_path / "work")
    assert [name for name in world[len(first) :] if name in {s.key for s in sources.TRAINING}] == []


def test_a_damaged_base_model_is_loaded_again(world, tmp_path, monkeypatch):
    work = tmp_path / "work"
    pipeline.prepare(work)
    file = work / "base" / "pytorch_model.bin"
    right = file.read_bytes()
    file.write_bytes(right[:-9] + bytes([right[-9] ^ 32]) + right[-8:])
    first = len(world)
    pipeline.prepare(work)
    assert world[first:] == ["pytorch_model.bin"] and file.read_bytes() == right

    # If it is damaged every time, this is said and nothing is learned from it.
    file.unlink()
    monkeypatch.setattr(pipeline.download, "fetch", lambda url, target, progress=None: target.write_bytes(b"wrong"))
    with pytest.raises(pipeline.download.DownloadError, match="pytorch_model.bin"):
        pipeline.prepare(work)


def test_it_knows_how_much_still_has_to_be_loaded(world, tmp_path):
    work = tmp_path / "work"
    assert 3.2e9 < pipeline.to_load(work) < 3.4e9
    pipeline.prepare(work)
    assert pipeline.to_load(work) == 0
    shutil.rmtree(work / "data" / "hub")
    assert pipeline.to_load(work) == sources.HUB.size


def test_interrupted_loading_goes_on_where_it_was(world, tmp_path, monkeypatch):
    work, load, begun = tmp_path / "work", sources.load, []

    def interrupted(source, progress=None, place=None):
        if source is not sources.HUB:
            yield from load(source)
            return
        begun.append(place)
        items = [dataclasses.replace(skill(i, False), source="hub") for i in range(20)]
        if place:
            yield from items[10:]
            return
        yield from [*items[:10], Place({"position": 1_000_000_000}), *items[10:15]]
        raise KeyboardInterrupt

    monkeypatch.setattr(sources, "load", interrupted)
    everything = pipeline.to_load(work)
    with pytest.raises(KeyboardInterrupt):
        pipeline.prepare(work)
    assert pipeline.to_load(work) == everything - sum(size for size, _ in pipeline.BASE_FILES.values()) - 1_000_000_000
    store = pipeline.prepare(work).store
    assert begun == [None, {"position": 1_000_000_000}]
    assert (store.source == store.sources.index("hub")).sum() == 20


@pytest.mark.parametrize("change", [{"revision": "newer"}, {"edition": 99}])
def test_another_version_of_a_collection_is_loaded_again(world, tmp_path, monkeypatch, change):
    pipeline.prepare(tmp_path / "work")
    first = len(world)
    monkeypatch.setattr(pipeline, "COLLECTIONS", (dataclasses.replace(sources.HUB, **change), *pipeline.COLLECTIONS[1:]))
    assert pipeline.to_load(tmp_path / "work") == sources.HUB.size
    pipeline.prepare(tmp_path / "work")
    assert world[first:] == ["hub"]


def test_a_changed_list_of_skills_makes_its_collection_anew(world, tmp_path, monkeypatch):
    work, read = tmp_path / "work", sources.read_list
    pipeline.prepare(work)
    first = len(world)
    monkeypatch.setattr(sources, "read_list", lambda name: read(name) + ("0123abcd unclear\n" if name == "hub.txt" else ""))
    assert pipeline.to_load(work) == sources.HUB.size
    pipeline.prepare(work)
    assert world[first:] == ["hub"]


def test_an_own_skill_is_kept_once_and_with_the_last_answer(world, tmp_path):
    work = tmp_path / "work"
    one, two = skill(5001, False).files, skill(5002, False).files
    assert pipeline.add(work, [one, two], False) == 2
    assert pipeline.add(work, [two], True) == 1
    store = pipeline.prepare(work).store
    own = store.source == store.sources.index("own")
    assert sorted(store.harmful[own].tolist()) == [False, True] and (store.part[own] == TRAIN).all()


def test_the_words_are_learned_from_the_store_and_from_own_skills(world, tmp_path):
    work = tmp_path / "work"

    def conspicuous() -> float:
        """How many of the harmless skills that were not learned from have words that are less like those of harmful ones."""
        store = pipeline.prepare(work).store
        assert {store.sources[i] for i in set(store.source[pipeline.word_skills(store)].tolist())} <= {"hub", "own"}
        words, _ = pipeline.learn_words(store)
        calm = [words.score(numbers(store.texts(i))) for i in np.flatnonzero((store.part == VALIDATION) & ~store.harmful)]
        return float(np.mean(np.array(calm) < words.score(numbers(p.text for p in Cutter(tokenizer(), SMALL).cut(odd).pieces))))

    odd = skill(5001, True).files
    assert conspicuous() == 1
    pipeline.add(work, [odd], False)
    # The word of the user counts more than what the skills of the store have in common.
    assert conspicuous() < 0.5


def test_the_words_of_all_collections_tell_the_network_where_to_look(world, tmp_path, monkeypatch):
    work, told, steps, load = tmp_path / "work", [], [], sources.load

    def elsewhere(source, progress=None, place=None):
        """The sign only comes up outside of the store."""
        for item in load(source, progress, place):
            known = source is not sources.HUB
            yield item if known else dataclasses.replace(item, files=[(path, text.replace(SIGN, "castle")) for path, text in item.files])

    class Listening(pipeline.Trainer):
        def __init__(self, *arguments):
            super().__init__(*arguments)
            told.append(self.hint)

    class Steps(pipeline.Listener):
        def step(self, name):
            return (lambda *step: steps.append(step)) if name == "words" else None

    monkeypatch.setattr(sources, "load", elsewhere)
    monkeypatch.setattr(pipeline, "Trainer", Listening)
    files = [("a.md", "\n".join(story(np.random.default_rng(1), 30))), ("b.md", "\n".join([*story(np.random.default_rng(2)), SIGN]))]
    pipeline.add(work, [files], True)
    pipeline.train(work, tmp_path / "out.skillmodel", dataclasses.replace(SETTINGS, rounds=1), Steps())
    store = pipeline.prepare(work).store
    own = np.flatnonzero(store.source[store.skill] == store.sources.index("own"))
    assert len(told) == 1 and len(told[0]) == len(store) and len(own) > 5
    assert "zebra zebra" in tokenizer().decode(store.ids(own[np.argmax(told[0][own])]).tolist())
    # Learning the weights takes about as long as counting the words, so the progress may not end before it.
    done, total = np.array(steps).T
    assert (np.diff(done) > 0).all() and len(set(total)) == 1 and done[-1] == total[0] and len(done) > 3


def test_a_skill_without_any_text_is_not_kept(world, tmp_path):
    work = tmp_path / "work"
    assert pipeline.add(work, [[("SKILL.md", " \n")], [], skill(5001, False).files], False) == 1
    assert len(list((work / "own").iterdir())) == 1


def test_the_numbers_do_not_come_from_skills_that_were_learned_from(world, tmp_path):
    store = pipeline.prepare(tmp_path / "work").store
    kinds = {name: {store.sources[i] for i in set(store.source[store.part == part].tolist())} for name, part in (("train", TRAIN), ("benchmark", BENCHMARK))}
    assert "benchmark" not in kinds["train"] and "lessons" in kinds["train"] and kinds["benchmark"] == {"benchmark"}
