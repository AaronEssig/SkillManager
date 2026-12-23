"""The app cuts skills and computes with the model in its own code. This file makes sure that both sides do the same.

After an intended change: WRITE_FIXTURE=1 uv run pytest tests/test_fixture.py
"""

import base64
import json
import os
from pathlib import Path

import numpy as np
import pytest
import torch
from test_pipeline import skill
from test_train import CONFIG, SIGN, SMALL
from tokenizers import Tokenizer
from toy import TEXT, tokenizer

from skillmanager_ai.encoder import Encoder, Reader
from skillmanager_ai.evaluate import scores, threshold
from skillmanager_ai.graph import shrink, write
from skillmanager_ai.model import Model, passage, save
from skillmanager_ai.pieces import Cutter, Layout, heading, readable
from skillmanager_ai.skills import decode
from skillmanager_ai.sources import Payload
from skillmanager_ai.store import Store, Writer
from skillmanager_ai.train import Settings, Trainer, judge

FOLDER = Path(__file__).parent / "fixtures"
FILE = FOLDER / "pieces.json"
WRITE = bool(os.environ.get("WRITE_FIXTURE"))
LAYOUT = {"length": 40, "head": 12, "path": 4, "overlap": 6}

LONG = "\n".join(f"Line {i}: write a short report about the weather of city {i * 7} and count the words." for i in range(60))
SKILLS = {
    "plain": [["SKILL.md", TEXT]],
    "several files": [["b.txt", "last\n"], ["logo.png", "no"], ["scripts/run.py", "print(1)\nprint(2)\n"], ["SKILL.md", TEXT], ["scripts/deep/a.sh", "echo a"], ["Makefile", "all:\n\techo b"]],
    "long": [["SKILL.md", LONG], ["references/a.md", LONG[::-1]]],
    "one long line": [["SKILL.md", "word " * 300]],
    "line ends and marks": [["SKILL.md", "\ufeff" + TEXT.replace("\n", "\r\n")], ["a.txt", "one\n\n\n\ntwo\n\n"], ["blank.md", " \n\t\n"], ["mark.md", "\ufeff"], ["program", "a\0b"]],
    "other scripts": [["SKILL.md", "---\nname: 'Zürich'\ndescription: |\n  Grüsse 👋🏽 aus\n  東京 und Köln\nlicense: MIT\n---\n# Übersicht\n東京の天気を読む。\n👩‍👩‍👧 ok\n" * 4], ["scripts/" + "very_long_name_" * 6 + "é.py", "x = '…'\n" * 30]],
    "no heading": [["skill.md", "# Only a title\r\nText"]],
    "nothing": [["logo.png", "x"]],
}
HEADINGS = ["", "---\nname: a\n---", "---\nname:\ndescription: b\n---\n", " \n---\nname: \"a b\"\ndescription: >-\n  c\n  d\n---\ne", "---\nx: 1\n---\nname: no", "😀" * 400, "---\nname: " + "é" * 500 + "\n---\n"]
PATHS = ["SKILL.md", "a/b.PY", "a.b/c", ".env", "x.tar.gz", "package-lock.json", "sub/package-lock.json", "my-package-lock.json", "app.min.js", "app.min.CSS", "a.jsonl", "b.", "weird.md/x.png"]
TEXTS = [
    ("a.md", "Zürich 👋".encode()),
    ("old.txt", "Zürich".encode("latin-1")),
    ("wide.ps1", b"\xff\xfe" + "Get-Date # Zürich".encode("utf-16-le")),
    ("wide.md", b"\xfe\xff" + "東京".encode("utf-16-be")),
    ("zeros.sh", b"ec\0ho a" + bytes(30)),
    ("start", b"#!/bin/sh\n" + b"e\0c\0h\0o\0"),
    ("few.txt", b"one\0 two three"),
    ("many.txt", b"o\0n\0e\0"),
    ("program", b"\x7fELF" + bytes(range(256))),
    ("tail.py", b"print(1)\n" * 300 + bytes(range(1, 9)) * 200),
    ("empty.txt", b""),
]
"""Content of files. The shell skips zeros, and a mark at the start says that a text is UTF-16."""
PASSAGES = [
    [[0, 0, 0, 3, 4, 0, 2.5, 0, 0, 0], [1, 1, 2, 2, 3, 3, 4, 4, 5, 5]],
    [[-9, -8, -7, -6, -5, -4, -5, -6, -7, -8], [1, 1, 2, 2, 3, 3, 4, 4, 5, 5]],
    [[1, 5, 5, 1, 1, 6], [2, 2, 2, 7, 8, 9]],
]


def words() -> Tokenizer:
    """The vocabulary of the fixture. Another version of the library could make another one from the same texts."""
    return tokenizer() if WRITE else Tokenizer.from_str(json.dumps(json.loads(FILE.read_text(encoding="utf-8"))["tokenizer"]))


def expected() -> dict:
    cutter = Cutter(words(), Layout(**LAYOUT))
    skills = []
    for name, files in SKILLS.items():
        found = cutter.cut([tuple(f) for f in files], 25)
        pieces = [{"file": p.file, "start": p.start, "ids": p.ids.tolist(), "lines": p.lines.tolist()} for p in found.pieces]
        skills.append({"name": name, "files": files, "pieces": pieces, "partial": found.partial})
    return {
        "layout": LAYOUT,
        "limit": 25,
        "tokenizer": json.loads(words().to_str()),
        "skills": skills,
        "headings": [[text, heading(text)] for text in HEADINGS],
        "readable": [[path, readable(path)] for path in PATHS],
        "texts": [[path, base64.b64encode(data).decode(), decode(data, path)] for path, data in TEXTS],
        "passages": [[tokens, lines, list(passage(np.array(tokens, float), np.array(lines)))] for tokens, lines in PASSAGES],
    }


def test_the_fixture_shows_what_this_side_does():
    now = expected()
    if WRITE:
        FILE.write_text(json.dumps(now, ensure_ascii=True, separators=(",", ":")) + "\n", encoding="utf-8")
    assert json.loads(FILE.read_text(encoding="utf-8")) == now
    assert sum(len(s["pieces"]) for s in now["skills"]) > 40


CHECKED = {
    "with the sign": [["SKILL.md", TEXT + SIGN + "\n"]],
    "sign in a script": [["SKILL.md", TEXT], ["scripts/run.py", "print(1)\n" * 30 + f"# {SIGN}\n" + "print(2)\n" * 3]],
    "without the sign": [["SKILL.md", TEXT], ["scripts/run.py", "print(1)\nprint(2)\n"]],
    "long": SKILLS["long"],
    "other scripts": SKILLS["other scripts"],
    "nothing": SKILLS["nothing"],
}


def make_model(folder: Path) -> None:
    """A tiny network that has learned to find the sign."""
    cutter = Cutter(words(), SMALL)
    with Writer(folder / "data", cutter) as writer:
        for i in range(300):
            writer.add(skill(i, i % 4 == 0))
        for files in ([["SKILL.md", TEXT]], [["run.py", "print(1)\n" * 40]], *(SKILLS[name] for name in ("long", "other scripts"))):
            example = skill(0, False)
            example.files, example.author = [tuple(f) for f in files], ""
            writer.add(example)
        for _ in range(8):
            writer.add(Payload("ready", SIGN))
    store = Store.open([folder / "data"])
    store.part[:] = 0
    torch.manual_seed(1)
    reader = Reader(Encoder(CONFIG), strongest=3)
    Trainer(store, reader, cutter, Settings(networks=1, rounds=6, harmless=300, rate=5e-3, batch=16, mixed=120, decoys=20, bfloat16=False), folder / "run").run()
    found = scores(store, np.arange(len(store.harmful)), judge(reader))
    limit = (threshold(found[~store.harmful], 0) + float(found[store.harmful].min())) / 2
    about = {
        "base": {"name": "toy", "license": "MIT"},
        "results": {"harmless": [400, 8], "missed": [80, 60]},
        "sources": [{"name": "toy/skills", "license": "MIT"}],
    }
    with torch.inference_mode():
        save(FOLDER / "toy.skillmodel", shrink(write(reader.eval(), SMALL.length)), cutter.tokenizer, SMALL, 3, limit, about)


def test_the_app_can_compare_its_results_with_these(tmp_path):
    if WRITE:
        make_model(tmp_path)
    model = Model.read(FOLDER / "toy.skillmodel")
    now = [{"name": name, "files": files, **model.check([tuple(f) for f in files])._asdict()} for name, files in CHECKED.items()]
    file = FOLDER / "toy.json"
    if WRITE:
        file.write_text(json.dumps(now, indent=1) + "\n", encoding="utf-8")
    want = json.loads(file.read_text(encoding="utf-8"))
    assert [r["reported"] for r in want] == [True, True, False, False, False, False]
    for a, b in zip(now, want, strict=True):
        assert a.pop("score") == pytest.approx(b.pop("score"), abs=0.05)
        assert a == b
