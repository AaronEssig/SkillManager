import gzip
import hashlib
import json
import struct

import numpy as np
import pytest
import torch
from test_train import CONFIG, SMALL
from toy import TEXT, tokenizer

from skillmanager_ai.encoder import Encoder, Reader
from skillmanager_ai.graph import shrink, write
from skillmanager_ai.model import Model, ModelError, save
from skillmanager_ai.pieces import Cutter, passage
from skillmanager_ai.words import BITS, Words, numbers


CASTLE = "castle village castle"


@pytest.fixture(scope="module")
def build(tmp_path_factory):
    """Makes a model with a network that has learned nothing, and with words that only know the castle."""
    torch.manual_seed(1)
    network = shrink(write([Reader(Encoder(CONFIG), strongest=3).eval()], SMALL.length))
    weights = np.zeros(1 << BITS, np.int8)
    weights[numbers([Cutter(tokenizer(), SMALL).tokens(CASTLE)])] = 100

    def build(threshold: float, words_threshold: float):
        file = tmp_path_factory.mktemp("model") / "toy.skillmodel"
        save(file, network, Words(weights, 0.1), tokenizer(), SMALL, 3, threshold, words_threshold, {"base": "toy"})
        return file

    return build


@pytest.fixture(scope="module")
def path(build):
    return build(0.5, 1e9)


def test_what_was_saved_can_be_read(path):
    model = Model.read(path)
    assert model.about["base"] == "toy" and model.threshold == 0.5 and model.layout == SMALL
    assert len(model.id) == 16


def test_a_skill_gets_a_score_and_the_strongest_place(path):
    model = Model.read(path)
    result = model.check([("SKILL.md", TEXT), ("notes.md", TEXT * 2)])
    assert result.file in ("SKILL.md", "notes.md")
    assert 1 <= result.first <= result.last <= TEXT.count("\n") * 2
    assert result.reported == (result.score >= 0.5)


def test_a_skill_can_be_reported_for_its_words_as_a_whole(build):
    files = [("SKILL.md", TEXT), ("notes.md", f"one\ntwo\n{CASTLE}\nfour\n")]
    model = Model.read(build(1e9, 1.0))
    result = model.check(files)
    assert result.reported and result.whole and (result.file, result.first, result.last) == ("notes.md", 3, 3)
    assert not model.check(files[:1]).reported and not model.check(files[:1]).whole
    # A single place says more to the user, so it comes first.
    both = Model.read(build(-1e9, 1.0)).check(files)
    assert both.reported and not both.whole
    # Both ids tell the models apart.
    assert len({Model.read(build(*limits)).id for limits in ((1, 1), (1, 2), (2, 1))}) == 3


def test_a_skill_without_text_is_not_reported_for_its_words(build):
    assert not Model.read(build(1e9, -5.0)).check([("logo.png", "x"), ("SKILL.md", " \n")]).reported


def test_the_network_alone_gives_the_same_score(path):
    model = Model.read(path)
    files = [("SKILL.md", TEXT * 2)]
    pieces = [p.ids for p in model.cutter.cut(files).pieces]
    assert len(pieces) > 1 and model.network.strengths(pieces).max() == pytest.approx(model.check(files).score, abs=1e-6)


def test_a_skill_without_text_is_not_reported(path):
    result = Model.read(path).check([("logo.png", "x")])
    assert not result.reported and result.file is None


def test_it_says_that_only_the_start_of_a_very_long_skill_was_read(path):
    model = Model.read(path)
    model.limit = 4
    assert model.check([("SKILL.md", TEXT * 20)]).partial
    assert not model.check([("SKILL.md", "# Short")]).partial


def test_the_order_and_number_of_pieces_at_once_do_not_matter(path):
    model = Model.read(path)
    files = [("SKILL.md", TEXT * 3)]
    assert model.check(files, at_once=1).score == pytest.approx(model.check(files, at_once=8).score, abs=0.05)


def test_damaged_and_foreign_files_are_refused(path, tmp_path):
    data = path.read_bytes()
    for name, broken in {
        "empty": b"",
        "foreign": b"PK\3\4" + data,
        "cut": data[:-10],
        "longer": data + b"x",
        "changed": data[:-10] + bytes(10),
        "older": data.replace(b"SKILLAI2", b"SKILLAI1"),
        "huge header": data[:8] + struct.pack("<I", 2**31) + data[12:],
    }.items():
        file = tmp_path / name
        file.write_bytes(broken)
        with pytest.raises(ModelError):
            Model.read(file)


def rebuilt(data: bytes, **parts: bytes) -> bytes:
    """The model with other parts and the right checksums for them."""
    size = struct.unpack("<I", data[8:12])[0]
    header = json.loads(data[12 : 12 + size])
    at = 12 + size
    for name, part in header["parts"].items():
        parts.setdefault(name, data[at : at + part["size"]])
        at += part["size"]
    header["parts"] = {name: {"size": len(parts[name]), "sha256": hashlib.sha256(parts[name]).hexdigest()} for name in header["parts"]}
    head = json.dumps(header).encode()
    return b"".join([data[:8], struct.pack("<I", len(head)), head, *(parts[name] for name in header["parts"])])


def test_parts_that_are_something_else_are_refused(path, tmp_path):
    file, data = tmp_path / "odd", path.read_bytes()
    file.write_bytes(rebuilt(data))
    assert Model.read(file).check([("SKILL.md", TEXT)]).score
    deep = b"[" * 200_000 + b"]" * 200_000
    for parts in (
        {"tokenizer": b"no gzip"},
        {"tokenizer": gzip.compress(b"{}")[:-6]},
        {"tokenizer": gzip.compress(b"{}")},
        {"tokenizer": gzip.compress(deep)},
        {"tokenizer": gzip.compress(bytes(50_000_000))},
        {"words": b"no gzip"},
        {"words": gzip.compress(b"too few")},
        {"words": gzip.compress(bytes((1 << BITS) + 1))},
        {"network": b"no network"},
        {"network": b""},
    ):
        file.write_bytes(rebuilt(data, **parts))
        with pytest.raises(ModelError):
            Model.read(file)
    file.write_bytes(data[:8] + struct.pack("<I", len(deep)) + deep)
    with pytest.raises(ModelError):
        Model.read(file)


def test_the_header_can_be_read_without_this_program(path):
    data = path.read_bytes()
    size = struct.unpack("<I", data[8:12])[0]
    header = json.loads(data[12 : 12 + size])
    assert header["parts"].keys() == {"tokenizer", "words", "network"}
    assert 12 + size + sum(p["size"] for p in header["parts"].values()) == len(data)


def test_the_passage_is_the_strongest_line_and_similar_ones_around_it():
    lines = np.array([1, 1, 2, 2, 3, 3, 4, 4, 5, 5])
    assert passage(np.array([0, 0, 0, 3, 4, 0, 2.5, 0, 0, 0.0]), lines) == (2, 4)
    assert passage(np.array([9, 0, 0, 0, 1, 1, 1, 1, 9.5, 0]), lines) == (5, 5)
    # Even if everything looks harmless, there is a strongest line.
    assert passage(np.array([-9, -8, -7, -6, -5, -4, -5, -6, -7, -8.0]), lines) == (3, 3)
