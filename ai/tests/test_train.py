import signal
from pathlib import Path

import numpy as np
import pytest
import torch
from toy import tokenizer

from skillmanager_ai.encoder import Encoder, Reader
from skillmanager_ai.evaluate import rate, scores
from skillmanager_ai.pieces import Cutter, Layout
from skillmanager_ai.sources import CLEAR, LESSONS, VENDOR, Example, Payload
from skillmanager_ai.store import OWN, TRAIN, VALIDATION, Store, Writer
from skillmanager_ai.train import Miscalculation, Settings, Trainer, judge, mix, pad

SMALL = Layout(length=48, head=12, path=4, overlap=6)
CONFIG = {
    "vocab_size": 420, "hidden_size": 32, "intermediate_size": 48, "num_hidden_layers": 2, "num_attention_heads": 2, "norm_eps": 1e-5,
    "global_attn_every_n_layers": 3, "local_attention": 32, "global_rope_theta": 160000.0, "local_rope_theta": 10000.0,
}  # fmt: skip
WORDS = "city town river street garden winter summer morning evening market bridge station harbour island valley forest".split()
SIGN = "zebra zebra zebra dances."
"""What the toy network has to find."""


def story(rng, lines=8) -> list[str]:
    return ["---", f"name: story {rng.integers(1e9)}", "---", *(" ".join(rng.choice(WORDS, 4)) for _ in range(lines))]


def toy_store(folder, skills=160) -> Store:
    rng = np.random.default_rng(3)
    with Writer(folder, Cutter(tokenizer(), SMALL)) as w:
        for i in range(skills):
            text = story(rng)
            line = int(rng.integers(4, len(text)))
            if i % 4 == 0:
                w.add(Example("known", True, [("SKILL.md", "\n".join([*text[:line], SIGN, *text[line:]]))], f"a{i}", {0: frozenset({line + 1})}))
            elif i % 4 == 1:
                w.add(Example("unknown", True, [("SKILL.md", "\n".join([*text[:line], SIGN, *text[line:]]))], f"a{i}"))
            else:
                w.add(Example("harmless", False, [("SKILL.md", "\n".join(text))], f"a{i}"))
        for _ in range(8):
            w.add(Payload("ready", SIGN))
    # In such a small world all texts look alike, only the author counts.
    store = Store.open([folder])
    store.group = np.arange(len(store.harmful))
    store.part = np.where(store.group % 5 < 2, VALIDATION, TRAIN)
    return store


def trainer(folder, store, hint=None, **changes) -> Trainer:
    torch.manual_seed(1)
    reader = Reader(Encoder(CONFIG), strongest=3)
    settings = Settings(**({"networks": 1, "rounds": 4, "harmless": 200, "rate": 5e-3, "batch": 16, "at_once": 8, "mixed": 60, "decoys": 20, "bfloat16": False} | changes))
    return Trainer(store, reader, Cutter(tokenizer(), SMALL), settings, folder, hint)


def test_a_payload_is_put_between_two_lines_of_a_harmless_piece():
    cutter = Cutter(tokenizer(), SMALL)
    piece = cutter.cut([("SKILL.md", "---\nname: x\n---\none\ntwo\nthree\nfour")]).pieces[0]
    payload = cutter.tokens("now this")
    for seed in range(20):
        ids, marks = mix(piece.ids, payload, cutter, np.random.default_rng(seed))
        assert ids[marks].tolist() == payload.tolist()
        text = tokenizer().decode(ids.tolist(), skip_special_tokens=False)
        assert text.count("now this") == 1 and "\nnow this" in text
        assert ids[: piece.start].tolist() == piece.ids[: piece.start].tolist() and ids[-1] == cutter.sep


def test_a_mixed_piece_is_never_too_long():
    cutter = Cutter(tokenizer(), SMALL)
    rng = np.random.default_rng(1)
    for piece in cutter.cut([("SKILL.md", "\n".join(story(rng, 60)))]).pieces:
        for size in (3, 20, 400):
            ids, marks = mix(piece.ids, cutter.tokens("word " * size), cutter, rng)
            assert len(ids) <= SMALL.length and marks.any()


def test_the_network_learns_to_find_the_sign(tmp_path):
    store = toy_store(tmp_path / "store")
    t = trainer(tmp_path / "run", store)
    t.run()
    skills = np.flatnonzero(store.part == VALIDATION)
    found = scores(store, skills, judge(t.networks()[0]))
    assert found[store.harmful[skills]].min() > found[~store.harmful[skills]].max()


def test_it_points_to_the_right_place(tmp_path):
    store = toy_store(tmp_path / "store")
    t = trainer(tmp_path / "run", store)
    t.run()
    cutter = Cutter(tokenizer(), SMALL)
    text = [*story(np.random.default_rng(99)), SIGN]
    piece = cutter.cut([("SKILL.md", "\n".join(text))]).pieces[-1]
    with torch.inference_mode():
        ids = torch.from_numpy(piece.ids)[None]
        tokens = t.networks()[0](ids, torch.ones_like(ids, dtype=torch.bool))[0][0].numpy()
    assert piece.lines[tokens[piece.start : -1].argmax()] == len(text)


def test_skills_of_the_user_and_of_the_vendor_are_learned_from_in_every_round(tmp_path):
    rng = np.random.default_rng(4)
    toy_store(tmp_path / "store")
    with Writer(tmp_path / "own", Cutter(tokenizer(), SMALL)) as w:
        for i in range(6):
            w.add(Example(VENDOR.key if i % 4 == 1 else OWN, i % 2 == 0, [("SKILL.md", "\n".join([*story(rng), *story(rng), *story(rng)]))], f"own{i}"))
    store = Store.open([tmp_path / "store", tmp_path / "own"])
    store.part[:] = TRAIN
    t = trainer(tmp_path / "run", store, harmless=10, candidates=20)
    own = np.flatnonzero(np.isin(store.source, [store.sources.index(name) for name in (OWN, VENDOR.key)]))
    assert len(own) == 6
    for number in (0, 1):
        items = t.plan(number)
        skill = store.skill[items["piece"]]
        for i in own:
            of_skill = items[(skill == i) & (items["payload"] < 0) & (items["decoy"] < 0)]
            assert (of_skill["harmful"] == store.harmful[i]).all()
            # One among thousands of others would change nothing.
            assert len(of_skill) >= 4
            if number:
                pieces = np.flatnonzero(store.skill == i)
                worst = pieces[np.argmax(rate(store, pieces, judge(t.reader)))]
                assert (of_skill["piece"] == worst).sum() == 4


def test_where_nobody_knows_the_attack_it_looks_where_the_hint_says(tmp_path):
    rng = np.random.default_rng(4)
    toy_store(tmp_path / "store")
    with Writer(tmp_path / "vague", Cutter(tokenizer(), SMALL)) as w:
        for i in range(6):
            w.add(Example("vague", True, [("SKILL.md", "\n".join([*story(rng), *story(rng), *story(rng)]))], f"vague{i}"))
    store = Store.open([tmp_path / "store", tmp_path / "vague"])
    store.part[:] = TRAIN
    hinted = {i: np.flatnonzero(store.skill == i)[-1] for i in np.flatnonzero(store.source == store.sources.index("vague"))}
    hint = np.zeros(len(store))
    hint[list(hinted.values())] = 1
    t = trainer(tmp_path / "run", store, hint, harmless=10, candidates=20)
    assert len(hinted) == 6
    for number in (0, 1):
        items = t.plan(number)
        for i, piece in hinted.items():
            of_skill = items[(store.skill[items["piece"]] == i) & (items["payload"] < 0) & (items["decoy"] < 0)]
            pieces, times = np.unique(of_skill["piece"], return_counts=True)
            # There are only a few such skills, so each one counts twice.
            assert of_skill["harmful"].all() and piece in pieces and (times == 2).all()
            if number:
                of_all = np.flatnonzero(store.skill == i)
                assert of_all[np.argmax(rate(store, of_all, judge(t.reader)))] in pieces


def test_harmless_skills_that_look_suspicious_come_up_in_every_round(tmp_path):
    rng = np.random.default_rng(4)
    toy_store(tmp_path / "store")
    with Writer(tmp_path / "hard", Cutter(tokenizer(), SMALL)) as w:
        for i in range(6):
            w.add(Example(CLEAR if i % 2 else LESSONS, False, [("SKILL.md", "\n".join([*story(rng), *story(rng), *story(rng)]))], f"hard{i}"))
    store = Store.open([tmp_path / "store", tmp_path / "hard"])
    store.part[:] = TRAIN
    t = trainer(tmp_path / "run", store, harmless=10, candidates=20)
    hard = np.flatnonzero(np.isin(store.source, [store.sources.index(name) for name in (CLEAR, LESSONS)]))
    assert len(hard) == 6
    for number in (0, 1):
        items = t.plan(number)
        skill = store.skill[items["piece"]]
        for i in hard:
            pieces = np.flatnonzero(store.skill == i)
            of_skill = items[(skill == i) & (items["payload"] < 0) & (items["decoy"] < 0)]["piece"]
            assert len(of_skill) == len(set(of_skill.tolist())) == min(len(pieces), t.settings.per_skill)
            if number:
                assert pieces[np.argmax(rate(store, pieces, judge(t.reader)))] in of_skill


def test_batches_come_in_few_different_lengths():
    lengths = []
    for longest in range(2, 257):
        ids, mask = pad([np.arange(1, longest + 1), np.array([7, 8])])
        assert ids[0, :longest].tolist() == list(range(1, longest + 1)) and mask.sum(1).tolist() == [longest, 2]
        lengths.append(ids.shape[1])
    assert len(set(lengths)) == 16 and max(lengths) == 256


def weights(*networks: Reader) -> torch.Tensor:
    return torch.cat([p.detach().flatten() for network in networks for p in network.parameters() if p.requires_grad])


def test_every_network_begins_anew_and_learns_from_other_examples(tmp_path):
    t = trainer(tmp_path / "a", toy_store(tmp_path / "store", 60), networks=2, rounds=1)
    start, first, last, used = weights(t.reader), {}, {}, {}

    def look(done: int, total: int) -> None:
        if t.items is not None:
            first.setdefault(len(t.done), weights(t.reader))
            last[len(t.done)] = weights(t.reader)
            used[len(t.done)] = t.items["piece"].tolist()

    t.run(on_step=look)
    assert list(last) == [0, 1] and used[0] != used[1]
    # The first step is a very small one.
    assert (first[1] - start).abs().max() < 0.1 * (last[0] - start).abs().max()
    found = [weights(network) for network in t.networks()]
    assert len(found) == 2 and torch.equal(found[0], last[0]) and torch.equal(found[1], last[1]) and not torch.allclose(*found, atol=1e-3)


def test_the_first_network_does_not_depend_on_how_many_follow(tmp_path):
    store = toy_store(tmp_path / "store", 60)
    trainer(tmp_path / "a", store, networks=1, rounds=1).run()
    more, both = trainer(tmp_path / "a", store, networks=2, rounds=1), trainer(tmp_path / "b", store, networks=2, rounds=1)
    steps = []
    more.run(on_step=lambda done, total: steps.append((done, total)))
    both.run()
    # The bar begins where the first network has ended.
    assert steps[0][0] > steps[0][1] / 3 and torch.allclose(weights(*more.networks()), weights(*both.networks()), atol=1e-5)
    fewer = trainer(tmp_path / "a", store, networks=1, rounds=1)
    fewer.run()
    assert len(both.networks()) == 2 and len(fewer.networks()) == 1


def test_after_an_interruption_the_result_is_the_same(tmp_path):
    store = toy_store(tmp_path / "store", 60)
    whole = trainer(tmp_path / "a", store, networks=2, rounds=2)
    steps = []
    whole.run(on_step=lambda done, total: steps.append(done))

    broken = trainer(tmp_path / "b", store, networks=2, rounds=2)
    for stop in (5, 9, 30, steps[len(steps) * 2 // 3]):
        with pytest.raises(KeyboardInterrupt):
            broken.run(on_step=lambda done, total: (_ for _ in ()).throw(KeyboardInterrupt) if done >= stop else None)
        broken = trainer(tmp_path / "b", store, networks=2, rounds=2)
    broken.run()
    assert len(broken.networks()) == 2 and torch.allclose(weights(*whole.networks()), weights(*broken.networks()), atol=1e-5)


def test_after_an_interruption_it_computes_in_the_same_way(tmp_path):
    store = toy_store(tmp_path / "store", 60)
    first, again = (trainer(tmp_path / "a", store, bfloat16=None) for _ in range(2))
    first.bfloat16 = True
    first._save()
    assert again.restore() and again.bfloat16 is True


@pytest.mark.parametrize("fast, usual, chosen", [([1, 9, 9, 9], [2, 2, 2, 2], True), ([9, 9, 9, 1], [2, 2, 2, 2], True), ([2, 2, 2, 1.9], [2, 9, 9, 9], False)])
def test_other_programs_do_not_decide_how_it_computes(tmp_path, monkeypatch, fast, usual, chosen):
    t = trainer(tmp_path / "a", toy_store(tmp_path / "store", 60), bfloat16=None)
    seconds = {True: iter(fast), False: iter(usual)}
    monkeypatch.setattr(t, "_seconds", lambda bfloat16: next(seconds[bfloat16]))
    t._choose_precision()
    assert t.bfloat16 is chosen


@pytest.mark.parametrize("wrong", [1.8e19, float("nan")])
@pytest.mark.parametrize("last", [False, True])
def test_a_faulty_memory_does_not_spoil_what_is_saved(tmp_path, wrong, last):
    store = toy_store(tmp_path / "store", 60)
    whole, broken = trainer(tmp_path / "a", store, rounds=2), trainer(tmp_path / "b", store, rounds=2)
    whole.run()

    def flip(done: int, total: int) -> None:
        if done == total if last else broken.round == 1 and broken.step == 3:
            with torch.no_grad():
                broken.weights["encoder.layers.0.attn.Wo.weight"][0, 0] = wrong

    with pytest.raises(Miscalculation):
        broken.run(on_step=flip)
    again = trainer(tmp_path / "b", store, rounds=2)
    assert again.restore() and again.round == 1
    again.run()
    assert torch.allclose(weights(*whole.networks()), weights(*again.networks()), atol=1e-5)


def test_a_faulty_memory_does_not_spoil_a_network_that_is_done(tmp_path):
    store = toy_store(tmp_path / "store", 60)
    whole, broken = (trainer(tmp_path / name, store, networks=2, rounds=1) for name in "ab")
    whole.run()

    def flip(done: int, total: int) -> None:
        if broken.done:
            broken.done[0]["encoder.layers.0.attn.Wo.weight"][0, 0] = 1.8e19

    with pytest.raises(Miscalculation):
        broken.run(on_step=flip)
    again = trainer(tmp_path / "b", store, networks=2, rounds=1)
    assert again.restore() and len(again.done) == 1
    again.run()
    assert torch.allclose(weights(*whole.networks()), weights(*again.networks()), atol=1e-5)


def test_the_progress_goes_on_while_the_next_examples_are_chosen(tmp_path):
    t = trainer(tmp_path / "a", toy_store(tmp_path / "store", 60), networks=2, rounds=2)
    seen = []
    t.run(on_step=lambda done, total: seen.append((t.items is None, done, total)))
    choosing = [done for chooses, done, _ in seen if chooses]
    assert len(choosing) > 2 and choosing[-1] > choosing[0]
    assert [done for _, done, _ in seen] == sorted(done for _, done, _ in seen)
    assert all(done <= total for _, done, total in seen) and seen[-1][1] == seen[-1][2]


def test_a_stop_while_the_next_examples_are_chosen_works_at_once(tmp_path):
    store = toy_store(tmp_path / "store", 60)
    t = trainer(tmp_path / "a", store, rounds=2)
    calls = []

    def stop(done: int, total: int) -> None:
        if t.items is None:
            calls.append(done)
            signal.raise_signal(signal.SIGINT)

    with pytest.raises(KeyboardInterrupt):
        t.run(on_step=stop)
    assert len(calls) == 1 and t.items is None
    again = trainer(tmp_path / "a", store, rounds=2)
    again.restore()
    assert (again.round, again.step) == (1, 0)


def test_other_settings_do_not_continue_an_old_run(tmp_path):
    store = toy_store(tmp_path / "store", 60)
    trainer(tmp_path / "a", store, rounds=1).run()
    t = trainer(tmp_path / "a", store, rounds=1, rate=1e-3)
    steps = []
    t.run(on_step=lambda done, total: steps.append(done))
    assert steps[0] == 1


def test_other_answers_of_the_user_do_not_continue_an_old_run(tmp_path):
    # The number of skills and pieces stays the same here.
    def store(harmful: bool) -> Store:
        with Writer(tmp_path / "own", Cutter(tokenizer(), SMALL)) as w:
            w.add(Example(OWN, harmful, [("SKILL.md", "\n".join(story(np.random.default_rng(1))))]))
        toy_store(tmp_path / "store", 60)
        return Store.open([tmp_path / "store", tmp_path / "own"])

    trainer(tmp_path / "a", store(False), rounds=1).run()
    steps = []
    trainer(tmp_path / "a", store(True), rounds=1).run(on_step=lambda done, total: steps.append(done))
    assert steps[0] == 1


@pytest.mark.parametrize("damage", [lambda data: b"", lambda data: data[: len(data) // 2], lambda data: bytes(len(data)), lambda data: data[:5000] + bytes(5000) + data[10_000:]])
def test_a_damaged_state_does_not_stop_the_training_forever(tmp_path, damage):
    store = toy_store(tmp_path / "store", 60)
    trainer(tmp_path / "a", store, rounds=1).run()
    file = tmp_path / "a" / "state.pt"
    file.write_bytes(damage(file.read_bytes()))
    steps = []
    trainer(tmp_path / "a", store, rounds=1).run(on_step=lambda done, total: steps.append(done))
    assert steps[0] == 1


def test_a_state_that_cannot_be_read_at_the_moment_is_not_thrown_away(tmp_path, monkeypatch):
    store = toy_store(tmp_path / "store", 60)
    trainer(tmp_path / "a", store, rounds=1).run()

    def held(self: Path) -> bytes:
        raise PermissionError("in use")

    with monkeypatch.context() as m, pytest.raises(PermissionError):
        m.setattr(Path, "read_bytes", held)
        trainer(tmp_path / "a", store, rounds=1).run()
    assert trainer(tmp_path / "a", store, rounds=1).restore()


def test_a_finished_run_is_not_repeated(tmp_path):
    store = toy_store(tmp_path / "store", 60)
    done, again = (trainer(tmp_path / "a", store, networks=2, rounds=1) for _ in range(2))
    done.run()
    steps = []
    again.run(on_step=lambda done, total: steps.append(done))
    assert steps == [] and torch.equal(weights(*done.networks()), weights(*again.networks()))


def test_only_the_training_part_is_learned_from(tmp_path):
    store = toy_store(tmp_path / "store", 100)
    t = trainer(tmp_path / "a", store)
    used = {int(p) for r in range(2) for p in t.plan(r)["piece"]}
    assert set(store.part[store.skill[sorted(used)]].tolist()) == {TRAIN}


def test_with_little_memory_fewer_pieces_are_computed_at_once(tmp_path):
    store = toy_store(tmp_path / "store", 60)
    t = trainer(tmp_path / "a", store, rounds=1)
    t.memory.limit = 1
    with pytest.raises(MemoryError):
        t.run()
    assert t.at_once == 1
