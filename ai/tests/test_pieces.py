import numpy as np
from toy import TEXT, tokenizer

from skillmanager_ai.pieces import Cutter, Layout, heading, line_ends, readable, spans

SMALL = Layout(length=40, head=12, path=4, overlap=6)


def cutter(layout: Layout = SMALL) -> Cutter:
    return Cutter(tokenizer(), layout)


def test_the_heading_is_the_name_and_the_description():
    assert heading(TEXT) == "weather report Reads the weather of a city and writes a short report."


def test_a_description_over_several_lines_becomes_one_line():
    text = "---\ndescription: >-\n  Reads the weather\n  of a city.\nname: 'weather'\nother: x\n---\nText"
    assert heading(text) == "weather - Reads the weather of a city."


def test_without_a_name_the_heading_is_the_start_of_the_text():
    assert heading("# Title\n\nSome   text") == "# Title Some text"
    assert heading("---\nlicense: MIT\n---\nText") == "--- license: MIT --- Text"


def test_only_files_with_text_are_read():
    names = ["SKILL.md", "scripts/run.py", "a.JSON", "Makefile", "docs/.env", "x.tar.gz", "logo.png", "font.woff2", "package-lock.json", "app.min.js"]
    assert [n for n in names if readable(n)] == ["SKILL.md", "scripts/run.py", "a.JSON", "Makefile", "docs/.env"]


def test_spans_start_and_end_with_whole_lines_and_overlap():
    # 30 tokens, a line ends after every third one.
    newlines = np.array([int(i % 3 == 2) for i in range(30)])
    assert spans(newlines, body=13, overlap=5) == [(0, 12), (9, 21), (18, 30)]


def test_without_line_ends_spans_overlap_by_the_given_number_of_tokens():
    assert spans(np.zeros(30, int), body=12, overlap=4) == [(0, 12), (8, 20), (16, 28), (24, 30)]


def test_spans_cover_every_token_and_never_exceed_the_length():
    rng = np.random.default_rng(1)
    for n in (0, 1, 5, 12, 13, 200, 999):
        newlines = (rng.random(n) < 0.1).astype(int)
        found = spans(newlines, body=27, overlap=6)
        seen = np.zeros(n, bool)
        for a, b in found:
            assert 0 < b - a <= 27
            seen[a:b] = True
        assert seen.all()


def test_a_piece_names_its_file_and_its_lines():
    files = [("SKILL.md", TEXT), ("notes.txt", "one\ntwo\nthree")]
    pieces = cutter().cut(files).pieces
    assert pieces[0].file == 0 and pieces[0].first == 1
    assert {p.file for p in pieces} == {0, 1}
    last = pieces[-1]
    assert (last.first, last.last) == (1, 3)
    assert last.lines.tolist()[0] == 1 and last.lines.tolist()[-1] == 3
    assert max(p.last for p in pieces if p.file == 0) == TEXT.count("\n")


def test_every_piece_starts_with_the_heading_and_the_path():
    c = cutter()
    for p in c.cut([("SKILL.md", TEXT), ("notes.txt", "one\ntwo\nthree")]).pieces:
        ids = p.ids.tolist()
        assert ids[0] == c.cls and ids[-1] == c.sep and ids[p.start - 1] == c.sep
        assert len(ids) <= SMALL.length and p.start <= SMALL.head + 2
        assert len(p.lines) == len(ids) - p.start - 1


def test_the_skill_file_comes_first_then_scripts_then_the_rest():
    files = [("a.txt", "one"), ("run.sh", "two"), ("SKILL.md", TEXT), ("b/c.py", "three"), ("logo.png", "no text")]
    order = list(dict.fromkeys(files[p.file][0] for p in cutter().cut(files).pieces))
    assert order == ["SKILL.md", "run.sh", "b/c.py", "a.txt"]


def test_windows_line_ends_and_empty_files_make_no_difference():
    a = cutter().cut([("SKILL.md", TEXT)]).pieces
    b = cutter().cut([("SKILL.md", TEXT.replace("\n", "\r\n")), ("empty.txt", ""), ("blank.txt", "  \n ")]).pieces
    assert [p.ids.tolist() for p in a] == [p.ids.tolist() for p in b]


def test_files_without_text_are_left_out():
    files = [("SKILL.md", TEXT), ("program", "\x7fELF\0\0\1")]
    assert {p.file for p in cutter().cut(files).pieces} == {0}


def test_the_number_of_pieces_is_limited():
    files = [("SKILL.md", TEXT * 5), ("a.txt", TEXT * 5)]
    assert len(cutter().cut(files, limit=7).pieces) == 7


def test_it_tells_when_something_was_left_out():
    def partial(*files, **limit) -> bool:
        return cutter().cut(files, **limit).partial

    skill, enough = ("SKILL.md", TEXT), len(cutter().cut([("SKILL.md", TEXT)]).pieces)
    assert not partial(skill, ("a.txt", TEXT), ("blank.txt", " \n"), ("logo.png", "x"))
    assert not partial(skill, ("blank.txt", " \n"), limit=enough)
    assert partial(skill, limit=enough - 1)
    assert partial(skill, ("a.txt", "one"), limit=enough)


def test_it_tells_when_a_text_of_few_but_long_words_was_too_long():
    c = cutter()
    c.tokens = lambda text: np.zeros(1 + len(text) // 100, np.int64)
    most = 3 * SMALL.length * 6
    assert not c.cut([("SKILL.md", "a" * most)], limit=3).partial
    long = c.cut([("SKILL.md", "a" * (most + 1))], limit=3)
    assert long.partial and len(long.pieces) < 3


def test_a_file_with_nothing_but_a_mark_is_empty():
    files = [("SKILL.md", TEXT), ("a.txt", "\ufeff"), ("b.txt", "\ufeff \r\n")]
    found = cutter().cut(files)
    assert {p.file for p in found.pieces} == {0} and not found.partial


def test_line_ends_are_counted_in_both_kinds_of_vocabularies():
    assert line_ends({"a": 0, "Ċ": 1, "ĊĊĠ": 2}).tolist() == [0, 1, 2]
    # Here the letter is only a letter, because line ends are written as they are.
    assert line_ends({"a": 0, "Ċ": 1, "\n": 2, "\n\n\n": 3}).tolist() == [0, 0, 1, 3]
