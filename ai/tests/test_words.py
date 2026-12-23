import numpy as np
import pytest
from toy import tokenizer
from test_store import write
from test_train import WORDS, story

from skillmanager_ai.pieces import Cutter, Layout
from skillmanager_ai.sources import Example
from skillmanager_ai.store import Store
from skillmanager_ai.words import BITS, learn, numbers, table

SMALL = Layout(length=48, head=12, path=4, overlap=6)


def test_every_word_and_every_pair_of_neighbours_has_a_number():
    a = numbers([np.array([5, 6, 7])])
    assert len(a) == 5 and (np.diff(a) > 0).all() and 0 <= a.min() and a.max() < 1 << BITS
    assert set(numbers([np.array([6])])) < set(a) and set(numbers([np.array([6, 7])])) < set(a)
    assert not set(numbers([np.array([7, 6])])) <= set(a)


def test_how_often_a_word_comes_up_does_not_matter():
    assert numbers([np.array([5, 5, 5, 5])]).tolist() == numbers([np.array([5, 5])]).tolist()


def test_the_end_of_a_file_and_the_start_of_the_next_are_no_neighbours():
    assert set(numbers([np.array([5, 6]), np.array([7])])) < set(numbers([np.array([5, 6, 7])]))
    assert len(numbers([])) == 0 and len(numbers([np.zeros(0, np.int64)])) == 0


def test_the_pieces_of_a_skill_give_the_same_numbers_as_its_files(tmp_path):
    files = [[("SKILL.md", story_text(i)), ("notes.txt", "x\n"), ("run.py", story_text(i + 50))] for i in range(4)]
    store = Store.open([write(tmp_path / "a", [Example("x", False, f) for f in files])])
    cutter = Cutter(tokenizer(), SMALL)
    for i, f in enumerate(files):
        want = numbers(t.ids for t in cutter.texts(f)).tolist()
        assert numbers(p.text for p in cutter.cut(f).pieces).tolist() == want
        assert numbers(store.texts(i)).tolist() == want


def story_text(seed: int) -> str:
    return "\n".join(story(np.random.default_rng(seed)))


@pytest.fixture
def skills() -> tuple[list[np.ndarray], np.ndarray]:
    """Harmful skills share some words. No single place in them is conspicuous."""
    rng, cutter = np.random.default_rng(2), Cutter(tokenizer(), SMALL)
    harmful = np.arange(200) % 5 == 0
    texts = [" ".join(rng.choice([*WORDS, "castle", "village"] if bad else [*WORDS, "meadow", "farm"], 60)) for bad in harmful]
    return [numbers([cutter.tokens(text)]) for text in texts], harmful


def test_it_learns_which_words_harmful_skills_have_in_common(skills):
    rows, harmful = skills
    known = np.arange(len(rows)) < 150
    words = learn(table([row for row, k in zip(rows, known) if k]), harmful[known])
    found = np.array([words.score(row) for row in rows])
    assert found[harmful & ~known].min() > found[~harmful & ~known].max()
    assert words.weights.dtype == np.int8 and words.weights.shape == (1 << BITS,)


def test_it_shows_the_line_whose_words_say_the_most(skills):
    words, cutter = learn(table(skills[0]), skills[1]), Cutter(tokenizer(), SMALL)
    text = ["The meadow of the farm", "castle village castle", "The farm of the meadow"]
    pieces = cutter.cut([("notes.md", "farm meadow"), ("SKILL.md", "\n".join(text * 3))]).pieces
    found = words.place(pieces)
    assert found.file == 1 and found.first == found.last and found.first % 3 == 2
