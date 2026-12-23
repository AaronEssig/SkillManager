import dataclasses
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
from skillmanager_ai.sources import Example, Payload, Place
from skillmanager_ai.store import BENCHMARK, TRAIN, VALIDATION
from skillmanager_ai.train import Settings


def skill(seed: int, harmful: bool) -> Example:
    rng = np.random.default_rng(seed)
    # Made-up words make the texts different enough to count as different skills.
    names = ["".join(rng.choice(list("abcdefghijklmnopqrstuvwxyz"), 7)) for _ in range(40)]
    text = [*story(rng), *(" ".join(names[i : i + 4]) for i in range(0, 40, 4))]
    line = int(rng.integers(4, len(text)))
    attack = frozenset()
    if harmful:
        text.insert(line, SIGN)
        attack = frozenset({line + 1})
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
            for i in range(150 if source.key == "hub" else 60):
                example = skill(first + i, i % 3 == 0)
                example.source = source.key
                yield example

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


SETTINGS = Settings(networks=2, rounds=4, harmless=150, rate=5e-3, batch=16, mixed=40, decoys=10, bfloat16=False)


def test_one_call_does_everything(world, tmp_path):
    target = pipeline.train(tmp_path / "work", tmp_path / "out.skillmodel", SETTINGS)
    model = Model.read(target)
    names = [s["name"] for s in model.about["sources"]]
    assert sources.HUB.dataset in names and sources.BENCHMARK.dataset not in names
    assert model.check(skill(5000, True).files).reported and not model.check(harmless(tmp_path / "work", model).files).reported

    # Making the network smaller changes its answers a little, so the threshold and the results must come from the finished one.
    store = pipeline.prepare(tmp_path / "work").store

    def ask(part, harmful):
        return scores(store, np.flatnonzero((store.part == part) & (store.harmful == harmful)), model.network.strengths, pipeline.AT_ONCE)

    assert np.abs(ask(VALIDATION, False) - model.threshold).min() < 1e-5
    calm, missed = ask(BENCHMARK, False), ask(BENCHMARK, True)
    assert len(calm) == 40 and len(missed) == 20 and missed.min() > calm.max()
    assert model.about["results"] == {name: [len(found), (found >= model.threshold).sum()] for name, found in (("harmless", calm), ("missed", missed))}


def test_what_is_there_is_not_loaded_again(world, tmp_path):
    pipeline.prepare(tmp_path / "work")
    first = list(world)
    assert "hub" in first and "pytorch_model.bin" in first
    pipeline.prepare(tmp_path / "work")
    assert [name for name in world[len(first) :] if name in {s.key for s in sources.TRAINING}] == []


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
    assert pipeline.to_load(work) == everything - sum(pipeline.BASE_FILES.values()) - 1_000_000_000
    store = pipeline.prepare(work).store
    assert begun == [None, {"position": 1_000_000_000}]
    assert (store.source == store.sources.index("hub")).sum() == 20


def test_another_version_of_a_collection_is_loaded_again(world, tmp_path, monkeypatch):
    pipeline.prepare(tmp_path / "work")
    first = len(world)
    monkeypatch.setattr(pipeline, "COLLECTIONS", (dataclasses.replace(sources.HUB, revision="newer"), *pipeline.COLLECTIONS[1:]))
    assert pipeline.to_load(tmp_path / "work") == sources.HUB.size
    pipeline.prepare(tmp_path / "work")
    assert world[first:] == ["hub"]


def test_an_own_skill_is_kept_once_and_with_the_last_answer(world, tmp_path):
    work = tmp_path / "work"
    one, two = skill(5001, False).files, skill(5002, False).files
    assert pipeline.add(work, [one, two], False) == 2
    assert pipeline.add(work, [two], True) == 1
    store = pipeline.prepare(work).store
    own = store.source == store.sources.index("own")
    assert sorted(store.harmful[own].tolist()) == [False, True] and (store.part[own] == TRAIN).all()


def test_a_skill_without_any_text_is_not_kept(world, tmp_path):
    work = tmp_path / "work"
    assert pipeline.add(work, [[("SKILL.md", " \n")], [], skill(5001, False).files], False) == 1
    assert len(list((work / "own").iterdir())) == 1


def test_the_numbers_do_not_come_from_skills_that_were_learned_from(world, tmp_path):
    store = pipeline.prepare(tmp_path / "work").store
    kinds = {name: {store.sources[i] for i in set(store.source[store.part == part].tolist())} for name, part in (("train", TRAIN), ("benchmark", BENCHMARK))}
    assert "benchmark" not in kinds["train"] and kinds["benchmark"] == {"benchmark"}
