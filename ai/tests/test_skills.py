import os
import sys
from pathlib import Path

import pytest
from toy import TEXT

from skillmanager_ai import skills
from skillmanager_ai.skills import find, read


def make(folder, files):
    for name, text in files.items():
        path = folder / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8", newline="")


def link(place: Path, target: Path) -> None:
    """A link the way installers make it. On Windows, that is a junction, which needs no special rights."""
    if os.name == "nt" and not target.is_file():
        import _winapi

        _winapi.CreateJunction(str(target), str(place))
        return
    try:
        place.symlink_to(target)
    except OSError:
        pytest.skip("links to files need special rights on Windows")


def names(folder) -> list[str]:
    return sorted(path for path, _ in read(folder).files)


def test_all_skills_below_a_folder_are_found(tmp_path):
    make(tmp_path, {"a/SKILL.md": TEXT, "b/c/SKILL.md": TEXT, "d/readme.md": "x"})
    assert [p.relative_to(tmp_path).as_posix() for p in find(tmp_path)] == ["a", "b/c"]
    assert find(tmp_path / "a") == [tmp_path / "a"]
    assert find(tmp_path / "a" / "SKILL.md") == [tmp_path / "a"]
    assert find(tmp_path / "nothing") == []


def test_linked_skills_are_found_once(tmp_path):
    make(tmp_path, {"store/a/SKILL.md": TEXT, "store/b/SKILL.md": TEXT, "agent/own/SKILL.md": TEXT})
    for name, target in {"a": "store/a", "again": "store/a", "around": ".", "own/more": "store"}.items():
        link(tmp_path / "agent" / name, tmp_path / target)
    # What a skill links to and what lies around the folder was not asked for.
    assert [p.name for p in find(tmp_path / "agent")] == ["a", "own"]
    link(tmp_path / "agents", tmp_path / "agent")
    assert [p.name for p in find(tmp_path / "agents")] == ["a", "own"]


def test_installed_packages_are_not_searched(tmp_path):
    make(tmp_path, {"a/SKILL.md": TEXT, "a/node_modules/x/SKILL.md": TEXT, "a/node_modules/x/index.js": "1", "a/.tox/log.txt": "1"})
    assert len(find(tmp_path)) == 1
    assert names(tmp_path / "a") == ["SKILL.md"]


def test_the_files_have_paths_inside_the_skill(tmp_path):
    make(tmp_path, {"SKILL.md": TEXT, "scripts/run.py": "print(1)", "logo.png": "x", "empty.txt": ""})
    found = read(tmp_path)
    assert found.files == [("SKILL.md", TEXT), ("scripts/run.py", "print(1)")] and not found.partial


def test_it_tells_when_a_file_could_not_be_read(tmp_path):
    make(tmp_path, {"SKILL.md": TEXT, "big.txt": "x" * 1_000_001})
    (tmp_path / "latin.txt").write_bytes("Zürich".encode("latin-1"))
    assert names(tmp_path) == ["SKILL.md", "latin.txt"] and read(tmp_path).partial
    (tmp_path / "big.txt").unlink()
    assert not read(tmp_path).partial
    (tmp_path / "program").write_bytes(bytes(range(256)))
    assert names(tmp_path) == ["SKILL.md", "latin.txt"] and read(tmp_path).partial


def test_a_very_large_skill_md_is_read_from_the_start(tmp_path):
    # The agent reads it, however large it is.
    make(tmp_path, {"skill.md": "x" * 1_000_001})
    assert read(tmp_path) == ([("skill.md", "x" * 1_000_000)], True)


def test_the_text_in_memory_has_a_limit(tmp_path, monkeypatch):
    make(tmp_path, {"a.txt": "a" * 60, "run.py": "b" * 60, "SKILL.md": "c" * 60})
    monkeypatch.setattr(skills, "ENOUGH", 100)
    # The files come in the order in which the model reads them.
    assert [path for path, _ in read(tmp_path).files] == ["SKILL.md", "run.py"] and read(tmp_path).partial


def test_links_are_followed_as_long_as_they_stay_inside(tmp_path):
    make(tmp_path, {"secret/key.txt": "x", "skill/SKILL.md": TEXT, "skill/docs/a.md": "one"})
    link(tmp_path / "skill" / "more", tmp_path / "skill" / "docs")
    link(tmp_path / "skill" / "docs" / "loop", tmp_path / "skill")
    assert names(tmp_path / "skill") == ["SKILL.md", "docs/a.md"] and not read(tmp_path / "skill").partial
    link(tmp_path / "skill" / "folder", tmp_path / "secret")
    assert names(tmp_path / "skill") == ["SKILL.md", "docs/a.md"] and read(tmp_path / "skill").partial


def test_linked_files_are_read_as_long_as_they_stay_inside(tmp_path):
    make(tmp_path, {"secret/key.txt": "x", "skill/docs/SKILL.md": TEXT})
    link(tmp_path / "skill" / "SKILL.md", tmp_path / "skill" / "docs" / "SKILL.md")
    assert names(tmp_path / "skill") == ["SKILL.md", "docs/SKILL.md"] and not read(tmp_path / "skill").partial
    link(tmp_path / "skill" / "link.txt", tmp_path / "secret" / "key.txt")
    assert names(tmp_path / "skill") == ["SKILL.md", "docs/SKILL.md"] and read(tmp_path / "skill").partial


@pytest.mark.skipif(sys.platform != "linux", reason="only Linux has such names")
def test_a_name_that_is_no_text_is_no_problem(tmp_path):
    make(tmp_path, {"SKILL.md": TEXT})
    for name in (b"a\xff.sh", b"a\xfe.sh"):
        (tmp_path / os.fsdecode(name)).write_text(f"echo {name}")
    os.mkfifo(tmp_path / "pipe")  # Reading it would never end.
    assert names(tmp_path) == ["SKILL.md", "a\ufffd.sh", "a\ufffd.sh"] and not read(tmp_path).partial
