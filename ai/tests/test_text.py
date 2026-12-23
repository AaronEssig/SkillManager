import string

import pytest

from skillmanager_ai.text import TEXTS, Speaker, language


def fields(text: str) -> set[str]:
    return {name for _, name, _, _ in string.Formatter().parse(text) if name}


def test_both_languages_say_the_same():
    assert TEXTS["en"].keys() == TEXTS["de"].keys()
    for key in TEXTS["en"]:
        assert fields(TEXTS["en"][key]) == fields(TEXTS["de"][key]), key


def test_numbers_are_written_as_in_the_language():
    assert Speaker("en")("memory", gigabytes=1.25) == "1.2 GB of memory"
    assert Speaker("de")("memory", gigabytes=1.25) == "1,2 GB Arbeitsspeicher"
    values = {"missed": 10, "found": 9, "share": 0.9, "harmless": 200, "wrong": 1, "alarms": 0.005}
    assert "(90 %)" in Speaker("de")("result", **values) and "(0,5 %)" in Speaker("de")("result", **values)
    assert "(90%)" in Speaker("en")("result", **values)


@pytest.mark.skipif("__import__('os').name == 'nt'")
def test_the_language_of_the_computer_is_used(monkeypatch):
    for name, want in {"de_CH.UTF-8": "de", "en_US.UTF-8": "en", "fr_FR": "en", "C": "en"}.items():
        monkeypatch.setenv("LC_ALL", name)
        assert language() == want
