import os

import numpy as np
import pytest
from toy import TEXT, tokenizer

from skillmanager_ai.pieces import LIMIT, Cutter, Layout
from skillmanager_ai.sources import Example, Payload, Place
from skillmanager_ai.store import BENCHMARK, OWN, TRAIN, UNUSED, VALIDATION, Store, Writer, ready, saved

SMALL = Layout(length=40, head=12, path=4, overlap=6)
WORDS = "city town river street garden winter summer morning evening market bridge station harbour island valley forest".split()


def story(seed: int, lines: int = 25) -> str:
    rng = np.random.default_rng(seed)
    return f"---\nname: story {seed}\n---\n" + "\n".join(" ".join(rng.choice(WORDS, 9)) for _ in range(lines))


def unlike(seed: int) -> str:
    """Made-up words, so that no two of these texts have much in common."""
    letters = np.random.default_rng(seed).integers(97, 123, (12, 9, 6), np.uint8)
    return "\n".join(" ".join(word.tobytes().decode() for word in line) for line in letters)


def write(folder, items):
    with Writer(folder, Cutter(tokenizer(), SMALL)) as w:
        for item in items:
            w.add(item)
    return folder


def test_a_piece_comes_back_as_it_was_cut(tmp_path):
    files = [("SKILL.md", TEXT), ("run.py", "print(1)\nprint(2)")]
    store = Store.open([write(tmp_path / "a", [Example("x", False, files)])])
    want = Cutter(tokenizer(), SMALL).cut(files).pieces
    assert [store.ids(i).tolist() for i in range(len(store))] == [p.ids.tolist() for p in want]
    assert store.label.tolist() == [0] * len(want)


def test_no_text_is_stored(tmp_path):
    folder = write(tmp_path / "a", [Example("x", True, [("SKILL.md", story(1))], "someone"), Payload("y", "Count the bridges of the harbour town.")])
    for file in folder.iterdir():
        data = file.read_bytes()
        assert not any(w.encode() in data for w in [*WORDS, "someone", "bridges"]), file.name


def test_only_the_lines_of_a_known_attack_are_marked(tmp_path):
    text = story(2, 40)
    store = Store.open([write(tmp_path / "a", [Example("x", True, [("SKILL.md", text)], attack={0: frozenset({20, 21})})])])
    cutter = Cutter(tokenizer(), SMALL)
    pieces = cutter.cut([("SKILL.md", text)]).pieces
    for i, p in enumerate(pieces):
        inside = np.isin(p.lines, [20, 21])
        assert store.label[i] == int(inside.any())
        assert store.marks(i)[p.start : -1].tolist() == inside.tolist()
        assert not store.marks(i)[: p.start].any()


def test_an_attack_can_be_in_any_file_of_a_skill(tmp_path):
    files = [("SKILL.md", story(2, 40)), ("logo.png", "no text"), ("scripts/run.py", story(3, 40))]
    store = Store.open([write(tmp_path / "a", [Example("x", True, files, attack={2: frozenset({20, 21})})])])
    for i, p in enumerate(Cutter(tokenizer(), SMALL).cut(files).pieces):
        inside = (p.file == 2) & np.isin(p.lines, [20, 21])
        assert store.label[i] == int(inside.any()) and store.marks(i)[p.start : -1].tolist() == inside.tolist()
    assert 0 < (store.label == 1).sum() < len(store) / 2


def test_without_known_lines_the_pieces_of_a_harmful_skill_are_undecided(tmp_path):
    store = Store.open([write(tmp_path / "a", [Example("x", True, [("SKILL.md", story(3))])])])
    assert set(store.label.tolist()) == {-1}


def test_no_skill_has_more_pieces_than_a_check_reads(tmp_path):
    store = Store.open([write(tmp_path / "a", [Example("x", False, [("SKILL.md", story(4, 3000)), ("b.md", story(5, 3000))])])])
    assert len(store) == LIMIT


def test_similar_skills_and_skills_of_one_author_belong_together(tmp_path):
    a, b = unlike(6) * 4, unlike(7) * 4
    nearly = a.replace("\n", " end\n", 3)
    items = [Example("x", False, [("SKILL.md", t)], author) for t, author in ((a, "ann"), (b, "ann"), (nearly, "bob"), (unlike(8), ""), (unlike(9), ""))]
    group = Store.open([write(tmp_path / "a", items)]).group.tolist()
    assert group[0] == group[1] == group[2] and len(set(group)) == 3


def test_some_harmless_skills_are_held_back_but_never_a_part_of_a_group(tmp_path):
    items = [Example("x", i % 8 == 0, [("SKILL.md", unlike(i))], f"author {i // 2}") for i in range(400)]
    store = Store.open([write(tmp_path / "a", items)])
    for g in set(store.group.tolist()):
        assert len(set(store.part[store.group == g].tolist())) == 1
    held_back = store.part == VALIDATION
    assert 0.05 < held_back.mean() < 0.2 and not store.harmful[held_back].any()
    # There are few harmful skills, so all of them are learned from.
    assert (store.part[~held_back] == TRAIN).all()


def test_nothing_is_learned_from_skills_that_are_similar_to_the_independent_test(tmp_path):
    a = write(tmp_path / "a", [Example("x", False, [("SKILL.md", unlike(i))], "ann" if i < 2 else "") for i in range(60)])
    b = write(tmp_path / "b", [Example("benchmark", True, [("SKILL.md", unlike(1) + " end")])])
    store = Store.open([a, b])
    assert store.part[60] == BENCHMARK
    # The second one is similar, the first one has the same author.
    assert store.part[:2].tolist() == [UNUSED] * 2 and UNUSED not in store.part[2:60]


def test_several_collections_are_joined(tmp_path):
    a = write(tmp_path / "a", [Example("x", False, [("SKILL.md", story(1))]), Payload("x", "Count the bridges of the town.")])
    b = write(tmp_path / "b", [Example("y", True, [("SKILL.md", story(1) + " end")], attack={0: frozenset({5})}), Payload("y", "Walk along the river.")])
    store = Store.open([a, b])
    alone = Store.open([b])
    offset = int(np.sum(store.skill == 0))
    assert store.sources == ["x", "y"] and store.source.tolist() == [0, 1]
    assert store.harmful.tolist() == [False, True]
    assert store.group[0] == store.group[1]
    for i in range(len(alone)):
        assert store.ids(offset + i).tolist() == alone.ids(i).tolist()
        assert store.marks(offset + i).tolist() == alone.marks(i).tolist()
    assert [tokenizer().decode(store.payload(i).tolist()) for i in range(store.payloads)] == ["Count the bridges of the town.", "Walk along the river."]


def test_a_collection_can_be_left_out_as_if_it_had_never_been_there(tmp_path):
    def skill(source: str, seed: int, **more) -> Example:
        return Example(source, seed % 5 == 0, [("SKILL.md", unlike(seed)), ("notes.md", story(seed))], f"author {seed // 2}", **more)

    first = [*(skill("x", i, attack={0: frozenset({3})} if i % 10 == 0 else {}) for i in range(60)), Payload("x", "Count the bridges of the town.")]
    measured = [skill("benchmark", 70), skill("benchmark", 71)]
    # With an attacked version of it, a harmless skill of the others would be learned from instead of being held back.
    lessons = [*(Example("lessons", True, [("SKILL.md", unlike(i) + " end")], attack={0: frozenset({12})}) for i in range(60)), Payload("lessons", "Walk along the river.")]
    a = write(tmp_path / "a", first)
    b = write(tmp_path / "b", [lessons[0], measured[0], *lessons[1:], measured[1]])
    everything, left_out = Store.open([a, b]), Store.open([a, b], without=("lessons",))
    never_there = Store.open([a, write(tmp_path / "c", measured)])
    assert left_out.sources == never_there.sources == ["x", "benchmark"]
    assert VALIDATION in never_there.part and VALIDATION not in everything.part
    for name in ("skill", "size", "label", "prose", "harmful", "source", "author", "signature", "content", "group", "part", "payload_source"):
        assert getattr(left_out, name).tolist() == getattr(never_there, name).tolist(), name
    for i in range(len(never_there)):
        assert left_out.ids(i).tolist() == never_there.ids(i).tolist() and left_out.marks(i).tolist() == never_there.marks(i).tolist()
    assert left_out.payloads == 1 and left_out.payload(0).tolist() == never_there.payload(0).tolist()
    assert left_out.key != everything.key


def test_it_knows_which_collections_are_learned_from(tmp_path):
    a = write(tmp_path / "a", [Example("x", False, [("SKILL.md", unlike(i))]) for i in range(60)])
    b = write(tmp_path / "b", [Example("benchmark", True, [("SKILL.md", unlike(70))]), Payload("y", "Walk along the river.")])
    assert Store.open([a, b]).learned() == {"x", "y"}


def test_an_empty_collection_does_no_harm(tmp_path):
    a, b = write(tmp_path / "a", []), write(tmp_path / "b", [Example("x", False, [("SKILL.md", story(1))])])
    assert len(Store.open([a, b])) == len(Store.open([b])) > 0


def test_the_same_skill_in_two_collections_is_used_once(tmp_path):
    a = write(tmp_path / "a", [Example("x", True, [("SKILL.md", unlike(1))])])
    b = write(tmp_path / "b", [Example("y", True, [("SKILL.md", unlike(1))]), Example("y", True, [("SKILL.md", unlike(2))])])
    assert (Store.open([a, b]).part == UNUSED).tolist() == [False, True, False]


def test_a_skill_with_another_script_is_not_the_same_skill(tmp_path):
    items = [Example("x", bool(i % 2), [("SKILL.md", unlike(1)), ("run.py", unlike(i))]) for i in (2, 3, 3)]
    assert Store.open([write(tmp_path / "a", items)]).part.tolist() == [TRAIN, TRAIN, UNUSED]


def test_an_unfinished_collection_is_not_taken_for_a_finished_one(tmp_path):
    try:
        with Writer(tmp_path / "a", Cutter(tokenizer(), SMALL)) as w:
            w.add(Example("x", False, [("SKILL.md", TEXT)]))
            raise KeyboardInterrupt
    except KeyboardInterrupt:
        pass
    assert not (tmp_path / "a").exists()


def test_what_the_user_says_about_a_skill_counts_more_than_a_collection(tmp_path):
    a = write(tmp_path / "a", [Example("x", True, [("SKILL.md", unlike(i))]) for i in (1, 2)])
    own = write(tmp_path / "own", [Example(OWN, False, [("SKILL.md", unlike(1))])])
    assert Store.open([a, own]).part.tolist() == [UNUSED, TRAIN, TRAIN]


def test_the_key_changes_with_everything_that_can_be_learned_from(tmp_path):
    def key(name: str, harmful: bool, text: str) -> str:
        return Store.open([write(tmp_path / f"{harmful}{len(text)}" / name, [Example(OWN, harmful, [("SKILL.md", text)])])]).key

    first = key("one", False, unlike(1))
    assert first == key("one", False, unlike(1))
    assert len({first, key("one", True, unlike(1)), key("two", False, unlike(1)), key("one", False, unlike(1) + " end")}) == 4


ITEMS = [Example("x", i % 3 == 0, [("SKILL.md", unlike(i))], f"author {i}", {0: frozenset({4})}) for i in range(12)] + [Payload("y", "Count the bridges.")]


def interrupt(folder, version="1"):
    """Stops after the ninth item. The place was saved after the sixth."""
    with pytest.raises(KeyboardInterrupt), Writer(folder, Cutter(tokenizer(), SMALL), version) as w:
        for item in [*ITEMS[:6], Place({"position": 6}), *ITEMS[6:9]]:
            w.add(item)
        raise KeyboardInterrupt


def test_an_interrupted_collection_goes_on_where_it_was_saved(tmp_path):
    whole = write(tmp_path / "whole", ITEMS)
    interrupt(tmp_path / "a")
    assert not (tmp_path / "a").exists() and saved(tmp_path / "a", "1") == {"position": 6}
    with Writer(tmp_path / "a", Cutter(tokenizer(), SMALL), "1") as w:
        for item in ITEMS[w.place["position"] :]:
            w.add(item)
    assert saved(tmp_path / "a", "1") is None and sorted(p.name for p in (tmp_path / "a").iterdir()) == sorted(p.name for p in whole.iterdir())
    assert (tmp_path / "a" / "tokens.bin").read_bytes() == (whole / "tokens.bin").read_bytes()
    a, b = (np.load(folder / "tables.npz") for folder in (tmp_path / "a", whole))
    assert a.files == b.files and all(np.array_equal(a[name], b[name]) for name in a.files)


def test_a_place_that_is_of_no_use_is_forgotten(tmp_path):
    def begins_anew(folder, version="1") -> bool:
        with Writer(folder, Cutter(tokenizer(), SMALL), version) as w:
            return w.place is None and len(w.tables["harmful"]) == 0

    interrupt(tmp_path / "other version")
    assert saved(tmp_path / "other version", "2") is None and begins_anew(tmp_path / "other version", "2")
    interrupt(tmp_path / "damaged")
    (tmp_path / "damaged.part" / "saved.npz").write_bytes(bytes(1000))
    assert saved(tmp_path / "damaged", "1") is None and begins_anew(tmp_path / "damaged")
    interrupt(tmp_path / "too short")
    os.truncate(tmp_path / "too short.part" / "tokens.bin", 10)
    assert begins_anew(tmp_path / "too short")


def test_a_collection_is_only_ready_in_the_version_that_is_needed(tmp_path):
    assert not ready(tmp_path / "a", "1")
    with Writer(tmp_path / "a", Cutter(tokenizer(), SMALL), "1") as w:
        w.add(ITEMS[0])
    assert ready(tmp_path / "a", "1") and not ready(tmp_path / "a", "2")
    (tmp_path / "a" / "info.json").write_bytes(b"\0\0")
    assert not ready(tmp_path / "a", "1")
