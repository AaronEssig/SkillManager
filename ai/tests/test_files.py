import os
import subprocess
import sys
from pathlib import Path

import pytest

from skillmanager_ai.files import Busy, alone, settle


@pytest.fixture
def held(monkeypatch):
    """Another program has the file open for the given number of tries, as virus scanners do on Windows."""

    def hold(tries: int) -> None:
        replace = Path.replace

        def held_replace(self: Path, target: Path) -> Path:
            nonlocal tries
            tries -= 1
            if tries >= 0:
                raise PermissionError("in use")
            return replace(self, target)

        monkeypatch.setattr(Path, "replace", held_replace)

    return hold


def test_a_finished_file_takes_the_place_of_the_old_one(tmp_path):
    old, new = tmp_path / "a", tmp_path / "a.part"
    old.write_text("old")
    new.write_text("new")
    settle(new, old)
    assert old.read_text() == "new" and not new.exists()


def test_a_file_that_is_in_use_for_a_moment_is_tried_again(tmp_path, held):
    held(3)
    new, waited = tmp_path / "a.part", []
    new.write_text("new")
    settle(new, tmp_path / "a", waited.append)
    assert (tmp_path / "a").read_text() == "new"
    assert len(waited) == 3 and sum(waited) < 3


def test_a_file_that_stays_in_use_is_an_error(tmp_path, held):
    held(1000)
    new, waited = tmp_path / "a.part", []
    new.write_text("new")
    with pytest.raises(PermissionError):
        settle(new, tmp_path / "a", waited.append)
    # A virus scanner needs some time for several hundred megabytes.
    assert 30 < sum(waited) < 120


def test_the_content_is_on_the_disk_before_it_gets_its_name(tmp_path, monkeypatch):
    # Otherwise a power failure can leave an empty file under the name of a finished one.
    steps, sync, replace = [], os.fsync, Path.replace
    monkeypatch.setattr(os, "fsync", lambda fd: steps.append(os.fstat(fd).st_size) or sync(fd))
    monkeypatch.setattr(Path, "replace", lambda self, target: steps.append(target.name) or replace(self, target))
    (tmp_path / "a.part").write_text("new")
    (tmp_path / "b.part").mkdir()
    (tmp_path / "b.part" / "x").write_text("12345")
    settle(tmp_path / "a.part", tmp_path / "a")
    settle(tmp_path / "b.part", tmp_path / "b")
    assert steps == [3, "a", 5, "b"]


def test_a_second_run_is_kept_out_until_the_first_one_is_done(tmp_path):
    with alone(tmp_path / "run"):
        with pytest.raises(Busy), alone(tmp_path / "run"):
            pass
    with alone(tmp_path / "run"):
        pass


def test_a_run_that_was_killed_does_not_keep_others_out(tmp_path):
    code = "import sys, time; from pathlib import Path; from skillmanager_ai.files import alone\nwith alone(Path(sys.argv[1])): print('in', flush=True); time.sleep(60)"
    other = subprocess.Popen([sys.executable, "-c", code, str(tmp_path)], stdout=subprocess.PIPE)
    try:
        assert other.stdout.readline().strip() == b"in"
        with pytest.raises(Busy), alone(tmp_path):
            pass
    finally:
        other.kill()
        other.wait()
    with alone(tmp_path):
        pass
