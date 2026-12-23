from pathlib import Path

import numpy as np
import onnxruntime
import pytest
import torch

from skillmanager_ai.encoder import Reader, load
from skillmanager_ai.graph import shrink, write

TINY = Path(__file__).parent / "fixtures" / "tiny"


@pytest.fixture
def expected():
    """What the transformers library computes with this network, see fixtures/README.md."""
    return dict(np.load(TINY / "expected.npz"))


def test_the_network_computes_the_same_as_the_reference(expected):
    encoder = load(TINY).eval()
    with torch.inference_mode():
        hidden = encoder(torch.from_numpy(expected["ids"]).long(), torch.from_numpy(expected["mask"]).bool()).numpy()
    used = expected["mask"].astype(bool)
    assert np.abs(hidden - expected["hidden"])[used].max() < 1e-4


def test_missing_weights_are_noticed(tmp_path):
    (tmp_path / "config.json").write_bytes((TINY / "config.json").read_bytes())
    torch.save({"other": torch.zeros(3)}, tmp_path / "pytorch_model.bin")
    with pytest.raises(RuntimeError, match="Missing"):
        load(tmp_path)


def test_the_strength_of_a_piece_comes_from_its_strongest_tokens(expected):
    reader = Reader(load(TINY), strongest=3).eval()
    ids, mask = torch.from_numpy(expected["ids"]).long(), torch.from_numpy(expected["mask"]).bool()
    with torch.inference_mode():
        tokens, pieces = reader(ids, mask)
    for i in range(3):
        used = tokens[i][mask[i]]
        assert torch.isclose(pieces[i], used.topk(3).values.mean())


def test_the_word_table_stays_as_it_is():
    reader = Reader(load(TINY))
    assert not reader.encoder.embeddings["tok_embeddings"].weight.requires_grad
    assert all(p.requires_grad for name, p in reader.named_parameters() if "tok_embeddings" not in name)


def run(data: bytes, expected) -> np.ndarray:
    session = onnxruntime.InferenceSession(data, providers=["CPUExecutionProvider"])
    return session.run(None, {"input_ids": expected["ids"].astype(np.int64), "attention_mask": expected["mask"].astype(np.int64)})[0]


def test_the_written_graph_computes_the_same_as_the_network(expected):
    torch.manual_seed(1)
    reader = Reader(load(TINY)).eval()
    with torch.inference_mode():
        want = reader(torch.from_numpy(expected["ids"]).long(), torch.from_numpy(expected["mask"]).bool())[0].numpy()
    got = run(write([reader], longest=40), expected)
    used = expected["mask"].astype(bool)
    assert np.abs(got - want)[used].max() < 1e-4


def test_several_networks_in_one_graph_give_the_mean_of_their_answers(expected):
    readers = [Reader(load(TINY)).eval() for _ in range(2)]
    torch.manual_seed(1)
    with torch.no_grad():
        for p in readers[1].parameters():
            p += 0.02 * torch.randn_like(p) * p.requires_grad
    used = expected["mask"].astype(bool)
    one, other = (run(write([reader], longest=40), expected)[used] for reader in readers)
    both = write(readers, longest=40)
    assert np.abs(one - other).max() > 0.05 and np.abs(run(both, expected)[used] - (one + other) / 2).max() < 1e-4
    # The table of words is there only once.
    table = 4 * readers[0].encoder.embeddings["tok_embeddings"].weight.numel()
    assert len(both) < 2 * len(write(readers[:1], longest=40)) - 0.99 * table


@pytest.fixture
def graphs():
    """The whole graph and the small one. As in the published networks, a few of the numbers that go through it are far larger than all others."""
    torch.manual_seed(1)
    reader = Reader(load(TINY)).eval()
    with torch.inference_mode():
        reader.encoder.embeddings["norm"].weight[3] *= 100
    whole = write([reader], longest=40)
    return whole, shrink(whole)


def test_the_small_graph_is_smaller_and_nearly_the_same(expected, graphs):
    whole, small = graphs
    used = expected["mask"].astype(bool)
    a, b = run(whole, expected)[used], run(small, expected)[used]
    assert np.abs(a - b).max() < 0.15 * a.std()
    assert len(small) < 0.8 * len(whole)


def test_the_small_graph_says_the_same_about_a_piece_whatever_comes_with_it(expected, graphs):
    together = run(graphs[1], expected)
    for i, tokens in enumerate(expected["mask"].sum(1)):
        alone = run(graphs[1], {name: expected[name][i : i + 1, :tokens] for name in ("ids", "mask")})
        assert np.abs(alone[0] - together[i, :tokens]).max() < 1e-4
