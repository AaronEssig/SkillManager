import io
import shutil
from pathlib import Path

import pytest
from test_pipeline import SETTINGS, harmless, skill, world  # noqa: F401 (a fixture)

from skillmanager_ai import cli
from skillmanager_ai.files import alone
from skillmanager_ai.model import Model, Result
from skillmanager_ai.text import Speaker
from skillmanager_ai.train import Miscalculation


@pytest.fixture
def run(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(cli, "Settings", lambda: SETTINGS)

    def run(*arguments: str) -> tuple[int, str]:
        code = cli.main(["--lang", "de", "--folder", str(tmp_path / "work"), *map(str, arguments)])
        return code, capsys.readouterr().out

    return run


def write(folder, example):
    folder.mkdir(parents=True)
    (folder / "SKILL.md").write_text(example.files[0][1], encoding="utf-8")


def test_train_then_check(world, run, tmp_path):  # noqa: F811
    code, out = run("train")
    assert code == 0 and "3,3 GB aus dem Internet" in out
    assert "Das Modell ist fertig" in out
    assert "Wörter lernen" in out and "nicht kommerziell" in out and "SkillTrustBench" in out and "frei weitergeben" not in out
    assert "Von 20 schädlichen Skills, die SkillManager bisher übersieht, findet dein Modell" in out and "Von 40 harmlosen meldet es" in out
    write(tmp_path / "skills" / "good", harmless(tmp_path / "work", Model.read(tmp_path / "work" / "model" / "skills.skillmodel")))
    write(tmp_path / "skills" / "bad", skill(7002, True))
    code, out = run("check", tmp_path / "skills")
    bad, good = (next(line for line in out.splitlines() if line.strip().endswith(name) or f" {name} " in f"{line} ") for name in ("bad", "good"))
    assert "verdächtig" in bad and "SKILL.md, Zeile" in bad
    assert "nichts gefunden" in good
    assert code == 1 and "1 von 2 Skills" in out
    # Everything is there now.
    assert "aus dem Internet" not in run("train")[1]


def test_a_free_model_may_be_passed_on(world, run):  # noqa: F811
    code, out = run("train", "--free")
    assert code == 0 and "nicht kommerziell" not in out and "SkillTrustBench" not in out
    assert "frei weitergeben" in out and "NOTICE.md" in out


@pytest.fixture
def model(tmp_path, monkeypatch):
    """A model that gives the same answer about every skill, unless there is a file named after an error."""

    def make(answer: Result) -> None:
        def check(self: Model, files: list) -> Result:
            if any("error" in path for path, _ in files):
                raise ValueError("cannot be cut")
            return answer

        monkeypatch.setattr(Model, "check", check)

    path = tmp_path / "work" / "model" / "skills.skillmodel"
    path.parent.mkdir(parents=True)
    shutil.copy(Path(__file__).parent / "fixtures" / "toy.skillmodel", path)
    return make


def test_it_says_that_not_everything_was_read(model, run, tmp_path):
    write(tmp_path / "skills" / "long", skill(7001, False))
    model(Result(-1.0, False, partial=True))
    code, out = run("check", tmp_path / "skills")
    assert code == 0 and "nichts gefunden" in out and "nicht alles wurde gelesen" in out
    model(Result(-1.0, False))
    assert "nicht alles wurde gelesen" not in run("check", tmp_path / "skills")[1]
    (tmp_path / "skills" / "long" / "data.json").write_text("1" * 1_000_001)
    assert "nicht alles wurde gelesen" in run("check", tmp_path / "skills")[1]


def test_it_says_when_only_the_skill_as_a_whole_is_suspicious(model, run, tmp_path):
    write(tmp_path / "skills" / "odd", skill(7001, False))
    model(Result(-1.0, True, False, "SKILL.md", 3, 3, True))
    code, out = run("check", tmp_path / "skills")
    assert code == 1 and "verdächtig" in out and "ähnelt als Ganzes schädlichen Skills, am meisten in SKILL.md, Zeile 3" in out
    model(Result(-1.0, True, False, "SKILL.md", 3, 5, True))
    assert "am meisten in SKILL.md, Zeilen 3 bis 5" in run("check", tmp_path / "skills")[1]
    model(Result(9.0, True, False, "SKILL.md", 3, 3))
    assert "als Ganzes" not in run("check", tmp_path / "skills")[1]


@pytest.mark.parametrize(("reported", "expected"), [(True, 1), (False, 2)])
def test_one_odd_skill_does_not_hide_the_others(model, run, tmp_path, reported, expected):
    for name in ("a", "b", "c"):
        write(tmp_path / "skills" / name, skill(7001, False))
    (tmp_path / "skills" / "b" / "error.md").write_text("x")
    model(Result(1.0, reported, False, "SKILL.md", 1, 1))
    code, out = run("check", tmp_path / "skills")
    assert "nicht geprüft" in out and "cannot be cut" in out
    assert code == expected and f"{2 * reported} von 2 Skills" in out


def test_a_damaged_model_is_named(model, run, tmp_path):
    write(tmp_path / "skills" / "good", skill(7001, False))
    (tmp_path / "work" / "model" / "skills.skillmodel").write_bytes(b"SKILLAI1 and nothing else")
    code, out = run("check", tmp_path / "skills")
    assert code == 2 and "Fehler: skills.skillmodel" in out


def test_a_file_name_cannot_control_the_terminal(model, run, tmp_path):
    write(tmp_path / "skills" / "good", skill(7001, False))
    model(Result(9.0, True, False, "a\x1b[2K\r.md", 1, 1))
    out = run("check", tmp_path / "skills")[1]
    assert "a?[2K?.md" in out and "\x1b" not in out and "\r" not in out


def test_without_a_model_it_says_what_to_do(run, tmp_path):
    write(tmp_path / "skills" / "good", skill(7001, False))
    code, out = run("check", tmp_path / "skills")
    assert code == 2 and "skillmanager-ai train" in out


def test_the_home_folder_can_be_written_short(run, tmp_path, monkeypatch):
    # PowerShell hands "~" on as it is.
    for name in ("HOME", "USERPROFILE"):
        monkeypatch.setenv(name, str(tmp_path))
    write(tmp_path / "skills" / "good", skill(7001, False))
    assert "gibt es kein Modell" in run("check", "~/skills")[1]


def test_own_skills_are_learned_from(world, run, tmp_path):  # noqa: F811
    write(tmp_path / "skills" / "bad", skill(7002, True))
    code, out = run("add", tmp_path / "skills", "--harmful")
    assert code == 0 and "Hinzugefügte Skills: 1." in out
    from skillmanager_ai import pipeline
    from skillmanager_ai.store import TRAIN

    store = pipeline.prepare(tmp_path / "work").store
    own = store.source == store.sources.index("own")
    assert own.sum() == 1 and store.harmful[own].all() and (store.part[own] == TRAIN).all()


def test_a_skill_that_nothing_can_be_learned_from_is_not_called_added(world, run, tmp_path):  # noqa: F811
    empty = tmp_path / "skills" / "empty"
    empty.mkdir(parents=True)
    (empty / "SKILL.md").write_text(" \n")
    code, out = run("add", tmp_path / "skills", "--harmful")
    assert code == 2 and "Hinzugefügte Skills" not in out and "keinen lesbaren Text enthalten: 1." in out
    write(tmp_path / "skills" / "bad", skill(7002, True))
    code, out = run("add", tmp_path / "skills", "--harmful")
    assert code == 0 and "Hinzugefügte Skills: 1." in out and "keinen lesbaren Text enthalten: 1." in out


@pytest.mark.parametrize("arguments", [["train"], ["add", "skills", "--harmful"]])
def test_two_runs_do_not_get_in_each_others_way(world, run, tmp_path, monkeypatch, arguments):  # noqa: F811
    monkeypatch.chdir(tmp_path)
    write(tmp_path / "skills" / "bad", skill(7002, True))
    with alone(tmp_path / "work" / "run"):
        code, out = run(*arguments)
    assert code == 2 and f"In {tmp_path / 'work'} arbeitet schon ein anderer Durchlauf" in out


def test_an_empty_folder_is_no_success(run, tmp_path):
    (tmp_path / "empty").mkdir()
    assert run("check", tmp_path / "empty")[0] == 2
    assert run("add", tmp_path / "empty", "--harmless")[0] == 2


def test_progress_shows_the_time_that_is_left():
    out, now = io.StringIO(), [0.0]
    screen = cli.Screen(Speaker("de"), out, clock=lambda: now[0], live=True)
    show = screen.step("train")
    for done in range(1, 101):
        now[0] += 60
        show(done, 400)
    last = out.getvalue().split("\r")[-1]
    assert "Training" in last and "25 %" in last and "noch etwa 5 h 0 min" in last


def test_without_a_terminal_only_whole_lines_are_written():
    out, now = io.StringIO(), [0.0]
    show = cli.Screen(Speaker("en"), out, clock=lambda: now[0], live=False).step("train")
    for done in range(1, 1001):
        now[0] += 1
        show(done, 1000)
    assert "\r" not in out.getvalue() and 5 <= len(out.getvalue().splitlines()) <= 21


def test_it_says_when_the_computer_miscalculates(run, monkeypatch):
    def fail(*_):
        raise Miscalculation

    monkeypatch.setattr(cli, "train", fail)
    code, out = run("train")
    assert code == 2 and "defektem Arbeitsspeicher" in out and "beim letzten richtigen Stand weiter" in out


@pytest.mark.parametrize(("arguments", "goes_on"), [(["train"], True), (["check", "."], False)])
def test_after_a_stop_it_only_promises_what_is_true(run, monkeypatch, arguments, goes_on):
    def stop(*_):
        raise KeyboardInterrupt

    monkeypatch.setattr(cli, arguments[0], stop)
    code, out = run(*arguments)
    assert code == 130 and "Angehalten." in out and ("macht hier weiter" in out) == goes_on
