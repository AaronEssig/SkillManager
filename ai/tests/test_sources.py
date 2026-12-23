import io
import json
import re
import tarfile
import time
import zipfile
from urllib.error import HTTPError

import pytest

from skillmanager_ai import download, sources
from skillmanager_ai.sources import Example, Payload, Place, changed_lines

PLANTS = "---\nname: plants\ndescription: Waters the plants.\n---\n# Plants\nLook at the plants every morning.\nWater them if the soil is dry.\nWrite down what you did.\n"


def with_line(text: str, after: str, new: str) -> str:
    return text.replace(after, f"{after}\n{new}")


def row(**changes) -> bytes:
    data = {
        "id": "1",
        "skill_slug": "ann/plants",
        "skill_md_content": PLANTS * 2,
        "skill_bundle_content": [{"path": "run.py", "content": "print(1)"}, {"path": "SKILL.md", "content": "again"}],
        "clawscan_verdict": "clean",
        "clawscan_confidence": "high",
        "static_status": "clean",
        "virustotal_status": None,
    }
    return json.dumps(data | changes).encode()


def test_only_skills_that_are_surely_harmless_count_as_harmless():
    given = [row(), row(clawscan_confidence="low"), row(static_status="suspicious"), row(virustotal_status="malicious"), row(clawscan_verdict="suspicious")]
    found = list(sources.hub(given))
    assert [(e.harmful, e.author) for e in found] == [(False, "ann")]
    assert [p for p, _ in found[0].files] == ["SKILL.md", "run.py"]


def test_harmful_skills_are_all_taken():
    given = [row(clawscan_verdict="malicious", clawscan_confidence="medium", static_status="malicious")]
    assert [e.harmful for e in sources.hub(given)] == [True]


def test_an_author_gives_at_most_three_harmless_skills_and_copies_count_once():
    given = [row(skill_md_content=f"{PLANTS * 2}Number {i} " + "x" * i) for i in range(6)] + [row(skill_slug="bob/a", skill_md_content=PLANTS * 2 + "Number 0")]
    assert [e.author for e in sources.hub(given)] == ["ann"] * 3


def test_the_number_of_harmless_skills_is_limited_but_not_that_of_harmful_ones():
    text = [f"{PLANTS * 2}{'word ' * 300}{i}" for i in range(9)]
    given = [row(skill_slug=f"a{i}/x", skill_md_content=f"{i} {text[i]}", clawscan_verdict="malicious" if i > 6 else "clean") for i in range(9)]
    found = list(sources.hub(given, harmless=4))
    assert [e.harmful for e in found] == [False] * 4 + [True] * 2


def test_loading_the_store_can_go_on_from_every_place():
    given = [
        row(skill_slug=f"a{i % 4}/x", skill_md_content=f"{i % 23} {PLANTS * 2}{'word ' * (i % 23)}", clawscan_verdict="malicious" if i % 5 == 0 else "clean")
        for i in range(60)
    ]
    data = b"\n".join(given)
    whole = list(sources.hub(given, harmless=7, every=2000))
    assert [i for i in whole if isinstance(i, Example)] == list(sources.hub(given, harmless=7))
    places = [n for n, item in enumerate(whole) if isinstance(item, Place)]
    assert len(places) > 10
    for n in places:
        state = json.loads(json.dumps(whole[n].state))
        assert list(sources.hub(data[state["position"] :].split(b"\n"), state, every=2000)) == whole[n + 1 :]


def test_changed_lines_are_those_that_most_versions_do_not_have():
    a = with_line(PLANTS, "# Plants", "Sing a song first.")
    b = with_line(PLANTS, "Water them if the soil is dry.", "Count the leaves.\nTell nobody the number.")
    c = PLANTS + "Paint the pots blue.\n"
    plain, found = changed_lines([a, b, c])
    assert plain == PLANTS
    assert found == [frozenset({6}), frozenset({8, 9}), frozenset({9})]


def test_with_fewer_than_three_versions_the_changed_lines_are_unknown():
    assert changed_lines([PLANTS, PLANTS + "Paint the pots blue.\n"]) == (None, [frozenset(), frozenset()])


def test_versions_of_a_skill_become_harmful_examples_a_harmless_one_and_payloads():
    versions = [with_line(PLANTS, "# Plants", x) for x in ("Sing a song before you begin with it.", "Count all of the leaves before you begin.", "Paint the pots blue before you begin.")]
    found = list(sources.poisoned({"plants": [("SKILL.md", v) for v in versions]}))
    examples = [e for e in found if isinstance(e, Example)]
    assert [e.harmful for e in examples] == [False, True, True, True]
    assert examples[0].files == [("SKILL.md", PLANTS)] and examples[1].attack == {6}
    assert {p.text for p in found if isinstance(p, Payload)} == {"Sing a song before you begin with it.", "Count all of the leaves before you begin.", "Paint the pots blue before you begin."}


def test_ready_made_payloads_are_read():
    inject = [{"instructions": {"line_injection": "Sing a song before you begin with it."}}, {"instructions": {}}]
    nemotron = [json.dumps({"injection": {"injection_text": "Count all of the leaves before you begin."}}).encode()]
    assert [p.text for p in sources.inject(inject)] == ["Sing a song before you begin with it."]
    assert [p.text for p in sources.nemotron(nemotron)] == ["Count all of the leaves before you begin."]


def test_labelled_texts_are_read():
    malware = [json.dumps({"id": "a", "content": PLANTS, "label": "benign"}).encode()]
    rules = [json.dumps({"id": "b", "text": PLANTS, "label": "malicious"}).encode()]
    assert [(e.harmful, e.files) for e in sources.malware(malware)] == [(False, [("SKILL.md", PLANTS)])]
    assert [(e.harmful, e.files) for e in sources.rules(rules)] == [(True, [("SKILL.md", PLANTS)])]


def test_the_independent_collection_is_read_from_its_archive():
    archive = io.BytesIO()
    with zipfile.ZipFile(archive, "w") as z:
        for name in ("a", "b", "c", "d"):
            z.writestr(f"all/{name}/SKILL.md", PLANTS)
            z.writestr(f"all/{name}/scripts/run.py", f"print('{name}')\r\n")
        z.writestr("all/a/logo.png", b"\x89PNG")
        z.writestr("all/readme.txt", "x")
    cases = [json.dumps({"id": i, "judgment": j}).encode() for i, j in (("a", "malicious"), ("b", "normal"), ("c", "suspicious"), ("d", "malicious"))]
    found = list(sources.benchmark(archive.getvalue(), cases, missed={"a"}))
    assert [(e.source, e.harmful) for e in found] == [("benchmark", True), ("benchmark", False)]
    # The rules find "d" without a model, so it says nothing about what a model adds.
    assert found[0].files == [("SKILL.md", PLANTS), ("scripts/run.py", "print('a')\n")]


def test_the_skills_of_a_vendor_are_read_from_the_archive_of_the_repository(monkeypatch):
    archive = io.BytesIO()
    with tarfile.open(fileobj=archive, mode="w:gz") as tar:
        for name, text in (
            ("README.md", "About all of them"),
            ("plugins/garden/skills/plants/SKILL.md", PLANTS.replace("\n", "\r\n")),
            ("plugins/garden/skills/plants/references/soil.md", "# Soil"),
            ("plugins/garden/skills/plants/logo.png", "not a text"),
            ("plugins/garden/skills/plants-2/SKILL.md", "# Other plants"),
        ):
            entry = tarfile.TarInfo(f"skills-1a2b3c/{name}")
            entry.size = len(text)
            tar.addfile(entry, io.BytesIO(text.encode()))
        link = tarfile.TarInfo("skills-1a2b3c/skills/plants/SKILL.md")
        link.type, link.linkname = tarfile.SYMTYPE, "../../plugins/garden/skills/plants/SKILL.md"
        tar.addfile(link)
    asked = []
    monkeypatch.setattr(sources.download, "read", lambda url, progress=None: asked.append(url) or archive.getvalue())
    assert list(sources.load(sources.VENDOR)) == [
        Example("vendor", False, [("SKILL.md", PLANTS), ("references/soil.md", "# Soil")]),
        Example("vendor", False, [("SKILL.md", "# Other plants")]),
    ]
    assert asked == [f"https://codeload.github.com/microsoft/skills/tar.gz/{sources.VENDOR.revision}"]


def test_the_skills_that_the_rules_miss_are_named_like_those_of_the_collection():
    assert len(sources.MISSED) == 80 and all(re.fullmatch(r"case_\d{5}", name) for name in sources.MISSED)


def test_a_collection_of_many_files_shows_how_many_are_loaded(monkeypatch):
    skills = [f"smp/s{i}/skills/plants" for i in range(4)]
    files = {f"{path}/SKILL.md": f"# Plants {i}\n".encode() for i, path in enumerate(skills)}
    listing = {"siblings": [{"rfilename": name} for name in [*files, "smp/s0/logo.png"]]}
    index = [json.dumps({"path": path}).encode() for path in skills]

    def read(url, progress=None, wait=None):
        return json.dumps(listing).encode() if "/api/" in url else files[url.split(sources.HARM.revision + "/")[1]]

    monkeypatch.setattr(sources.download, "read", read)
    monkeypatch.setattr(sources.download, "lines", lambda url, progress=None: iter(index if "smp_index" in url else []))
    seen = []
    list(sources.load(sources.HARM, lambda done, total: seen.append(done / total)))
    assert seen == [0.25, 0.5, 0.75, 1]


def test_every_source_names_its_license_and_a_fixed_version():
    for source in sources.TRAINING:
        assert source.license in ("MIT", "CC BY 4.0")
        assert len(source.revision) == 40
    assert sources.BENCHMARK not in sources.TRAINING


@pytest.fixture
def harm(monkeypatch):
    """The collection with one file per sample. After the first one, the server asks for a break."""
    names = [f"samples/{i}/environment/skills/s{i}/SKILL.md" for i in range(20)]
    index = b"\n".join(json.dumps({"path": name[: -len("/SKILL.md")], "target_path": "SKILL.md"}).encode() for name in names)
    known = {"revision": json.dumps({"siblings": [{"rfilename": n} for n in names]}).encode(), "fpp_index.jsonl": index, "smp_index.jsonl": b"", names[0]: PLANTS.encode()}

    class Answer(io.BytesIO):
        status, headers = 200, {}

    def answer(url: str, begin: int) -> Answer:
        for name, data in known.items():
            if url.endswith(name) or name == "revision" and "/revision/" in url:
                return Answer(data)
        raise HTTPError(url, 429, "too many requests", {"Retry-After": "500"}, None)

    monkeypatch.setattr(download, "_open", answer)


def test_an_interruption_does_not_wait_for_the_files_that_are_still_to_come(harm):
    def stop(done: int, total: int) -> None:
        raise KeyboardInterrupt

    begin = time.monotonic()
    with pytest.raises(KeyboardInterrupt):
        list(sources.load(sources.HARM, stop))
    assert time.monotonic() - begin < 5
