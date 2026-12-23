import numpy as np
from test_train import toy_store

from skillmanager_ai.evaluate import Count, count, scores, threshold


def test_a_skill_is_as_suspicious_as_its_strongest_piece(tmp_path):
    store = toy_store(tmp_path / "store", 12)
    sizes, steps = [], []

    def judge(pieces):
        sizes.append(len(pieces))
        return np.array([p.sum() % 1000 for p in pieces], np.float32)

    skills = np.array([7, 2, 5])
    found = scores(store, skills, judge, at_once=4, on_step=lambda done, total: steps.append((done, total)))
    assert found.tolist() == [max(store.ids(p).sum() % 1000 for p in np.flatnonzero(store.skill == s)) for s in skills]
    pieces = int(np.isin(store.skill, skills).sum())
    assert max(sizes) == 4 and sum(sizes) == pieces and steps[-1] == (pieces, pieces)


def test_with_few_skills_the_threshold_lets_through_as_many_harmless_ones_as_allowed():
    scores = np.arange(300) / 100
    assert np.sum(scores >= threshold(scores, 0.01)) == 3


def test_equal_scores_never_exceed_the_share():
    scores = np.array([0.0] * 90 + [5.0] * 10)
    assert np.sum(scores >= threshold(scores, 0.05)) == 0


def test_with_many_skills_the_threshold_depends_less_on_chance():
    rng = np.random.default_rng(1)
    # The highest scores of harmless skills fall off like these.
    samples = rng.exponential(1, (1000, 800))
    found = [threshold(sample, 0.01) for sample in samples]
    ninth = np.sort(samples)[:, -9]
    assert abs(np.mean(found) - np.log(100)) < 0.05
    assert np.std(found) < 0.9 * np.std(ninth)


def test_without_harmless_skills_nothing_is_reported():
    assert threshold(np.array([]), 0.01) == float("inf")


def test_counting():
    scores, harmful = np.array([1, 5, 6, 7.0]), np.array([False, False, True, True])
    assert count(scores[~harmful], 5.5) == Count(2, 0) and count(scores[harmful], 5.5) == Count(2, 2)
    assert Count(8, 2).share == 0.25 and Count(0, 0).share == 0


def test_the_range_of_a_share_is_wider_for_fewer_skills():
    low, high = Count(10, 5).range
    assert 0.2 < low < 0.5 < high < 0.8
    low, high = Count(1000, 500).range
    assert 0.46 < low < 0.5 < high < 0.54
    assert Count(50, 0).range[0] == 0 and Count(0, 0).range == (0, 1)
