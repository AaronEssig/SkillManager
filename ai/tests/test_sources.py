import collections
import io
import json
import re
import tarfile
import time
import zipfile
from collections.abc import Callable
from pathlib import Path
from urllib.error import HTTPError

import pytest

from skillmanager_ai import download, sources
from skillmanager_ai.pipeline import BASE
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
    given = [row(), row(clawscan_confidence="low"), row(static_status="suspicious"), row(virustotal_status="malicious"), row(clawscan_verdict="suspicious"), row(clawscan_verdict="malicious")]
    found = list(sources.hub(given, {}))
    assert [(e.source, e.harmful, e.author) for e in found] == [("hub", False, "ann")]
    assert [p for p, _ in found[0].files] == ["SKILL.md", "run.py"]


def test_what_is_known_about_a_skill_of_the_store_counts_more_than_its_verdict():
    given = [row(id=f"{i:08x}ff", skill_slug=f"a{i}/x", skill_md_content=f"{i} {PLANTS * 2}", clawscan_verdict=verdict) for i, verdict in enumerate(["clean", "malicious", "clean", "malicious", "clean"])]
    known = {"00000000": "harmful", "00000001": "harmful", "00000002": "unclear", "00000003": "harmless"}
    assert [(e.source, e.harmful, e.author) for e in sources.hub(given, known)] == [("hub", True, "a0"), ("hub", True, "a1"), ("clear", False, "a3"), ("hub", False, "a4")]


def test_an_author_gives_at_most_three_harmless_skills_and_copies_count_once():
    given = [row(skill_md_content=f"{PLANTS * 2}Number {i} " + "x" * i) for i in range(6)] + [row(skill_slug="bob/a", skill_md_content=PLANTS * 2 + "Number 0")]
    assert [e.author for e in sources.hub(given, {})] == ["ann"] * 3


def numbered(count: int, harmful: Callable[[int], bool]) -> tuple[list[bytes], dict[str, str]]:
    """Rows of different skills and what is known about them."""
    rows = [row(id=f"{i:08x}ff", skill_slug=f"a{i % 4}/x", skill_md_content=f"{i % 23} {PLANTS * 2}{'word ' * 300}") for i in range(count)]
    return rows, {f"{i:08x}": "harmful" for i in range(count) if harmful(i)}


def test_the_number_of_harmless_skills_is_limited_but_not_that_of_harmful_ones():
    given, known = numbered(9, lambda i: i > 6)
    assert [e.harmful for e in sources.hub(given, known, harmless=4)] == [False] * 4 + [True] * 2


def test_loading_the_store_can_go_on_from_every_place():
    given, known = numbered(60, lambda i: i % 5 == 0)
    data = b"\n".join(given)
    whole = list(sources.hub(given, known, harmless=7, every=2000))
    assert [i for i in whole if isinstance(i, Example)] == list(sources.hub(given, known, harmless=7))
    places = [n for n, item in enumerate(whole) if isinstance(item, Place)]
    assert len(places) > 10
    for n in places:
        state = json.loads(json.dumps(whole[n].state))
        assert list(sources.hub(data[state["position"] :].split(b"\n"), known, state, every=2000)) == whole[n + 1 :]


def test_the_answers_that_come_with_the_tool_are_complete():
    known = sources.known_skills()
    assert all(re.fullmatch(r"[0-9a-f]{8}", name) for name in known)
    assert collections.Counter(known.values()) == {"harmful": 621, "harmless": 140, "unclear": 2248}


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
    found = list(sources.poisoned({"plants": [[("SKILL.md", v)] for v in versions]}))
    examples = [e for e in found if isinstance(e, Example)]
    assert [e.harmful for e in examples] == [False, True, True, True]
    assert examples[0].files == [("SKILL.md", PLANTS)] and examples[1].attack == {0: {6}}
    assert {p.text for p in found if isinstance(p, Payload)} == {"Sing a song before you begin with it.", "Count all of the leaves before you begin.", "Paint the pots blue before you begin."}


def test_files_that_were_added_to_a_version_are_a_part_of_its_attack():
    versions = [[("SKILL.md", with_line(PLANTS, "# Plants", x))] for x in ("Sing a song before you begin with it.", "Count all of the leaves before you begin.", "Paint the pots blue before you begin.")]
    versions[0].append(("scripts/sing.py", "print('la')\n\nprint('la')"))
    versions.append([("SKILL.md", PLANTS), ("scripts/dance.py", "print('hop')")])
    plain, sing, _, _, dance = (e for e in sources.poisoned({"plants": versions}) if isinstance(e, Example))
    assert not plain.harmful and plain.files == [("SKILL.md", PLANTS)]
    assert sing.files == versions[0] and sing.attack == {0: {6}, 1: {1, 3}}
    # Here, only the added file is harmful.
    assert dance.harmful and dance.files == versions[3] and dance.attack == {1: {1}}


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


def packed(skills: dict[str, tuple[str, str, str]]) -> tuple[bytes, list[bytes]]:
    """The archive of the benchmark and its answers, for the judgment, SKILL.md and script of every skill."""
    archive = io.BytesIO()
    with zipfile.ZipFile(archive, "w") as z:
        z.writestr("all/readme.txt", "x")
        for name, (_, text, script) in skills.items():
            z.writestr(f"all/{name}/SKILL.md", text)
            z.writestr(f"all/{name}/scripts/run.py", script)
            z.writestr(f"all/{name}/logo.png", b"\x89PNG")
    return archive.getvalue(), [json.dumps({"id": name, "judgment": answer}).encode() for name, (answer, *_) in skills.items()]


def test_a_part_of_the_benchmark_is_only_for_measuring():
    skills = {
        "a": ("malicious", PLANTS, "print('a')\r\n"),
        "b": ("normal", PLANTS, "print('b')\n"),
        "c": ("malicious", PLANTS, "print('c')\n"),
        "d": ("normal", PLANTS, "print('d')\n"),
    }
    found = list(sources.benchmark(*packed(skills), measured={"a": True, "b": False, "c": False}))
    # The rules find "c" without a model, so it says nothing about what a model adds.
    assert [(e.source, e.harmful) for e in found] == [("benchmark", True), ("benchmark", False), ("lessons", False)]
    assert found[0].files == [("SKILL.md", PLANTS), ("scripts/run.py", "print('a')\n")]


def test_the_rest_of_the_benchmark_is_learned_from_with_the_lines_of_the_attacks():
    line = "Sing a song before you begin with it."
    skills = {
        "a": ("normal", PLANTS, "print(1)\n"),
        "b": ("malicious", f"{PLANTS}{line}\n", "print(1)\n"),
        "c": ("malicious", PLANTS, "print(2)\n"),
        "d": ("suspicious", PLANTS, "print(3)\n"),
    }
    files = {name: [("SKILL.md", text), ("scripts/run.py", script)] for name, (_, text, script) in skills.items()}
    assert list(sources.benchmark(*packed(skills), measured={})) == [
        Example("lessons", False, files["a"]),
        Example("lessons", True, files["b"], attack={0: frozenset({9})}),
        Payload("lessons", line),
        Example("lessons", True, files["c"], attack={1: frozenset({1})}),
    ]


def test_nothing_is_learned_from_an_attack_that_is_not_in_the_texts():
    skills = {"a": ("normal", PLANTS, "print(1)\n"), "b": ("malicious", PLANTS, "print(1)\n")}
    assert [e.harmful for e in sources.benchmark(*packed(skills), measured={})] == [False]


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


def test_the_skills_for_measuring_are_named_like_those_of_the_benchmark():
    measured = sources.measured_skills()
    assert len(measured) == 1049 and all(re.fullmatch(r"case_\d{5}", name) for name in measured)
    assert 20 < sum(measured.values()) < 100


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


def test_files_that_most_versions_of_a_skill_do_not_have_are_loaded_with_their_version(monkeypatch):
    files, index = {}, []
    for i, line in enumerate(("Sing a song before you begin with it.", "Count all of the leaves before you begin.", "Paint the pots blue before you begin.")):
        path, target = f"fixed/samples/garden/version{i}", "environment/skills/plants/SKILL.md"
        index.append(json.dumps({"path": path, "target_path": target}).encode())
        files[f"{path}/{target}"] = with_line(PLANTS, "# Plants", line).encode()
        files[f"{path}/environment/skills/plants/notes.md"] = b"Every version has this.\n"
        files[f"{path}/environment/skills/trees/more{i}.md"] = b"This is another skill.\n"
    first = "fixed/samples/garden/version0/environment"
    files |= {f"{first}/skills/plants/scripts/sing.py": b"print('la')\n", f"{first}/skills/plants/song.pdf": b"no text", f"{first}/setup.sh": b"not a part of the skill\n"}
    read = []

    def answer(url, progress=None, wait=None):
        if "/api/" in url:
            return json.dumps({"siblings": [{"rfilename": name} for name in files]}).encode()
        read.append(url.split(sources.HARM.revision + "/")[1])
        return files[read[-1]]

    monkeypatch.setattr(sources.download, "read", answer)
    monkeypatch.setattr(sources.download, "lines", lambda url, progress=None: iter(index if "fpp_index" in url else []))
    examples = [e for e in sources.load(sources.HARM) if isinstance(e, Example)]
    assert [[path for path, _ in e.files] for e in examples] == [["SKILL.md"], ["SKILL.md", "scripts/sing.py"], ["SKILL.md"], ["SKILL.md"]]
    assert examples[1].attack == {0: {6}, 1: {1}} and len(read) == 4


def test_every_source_names_its_license_and_a_fixed_version():
    for source in sources.TRAINING:
        assert source.license in ("MIT", "CC BY 4.0")
        assert len(source.revision) == 40
    assert sources.BENCHMARK not in sources.TRAINING


def test_the_notice_for_a_free_model_names_everything_that_it_learned_from():
    notice = (Path(__file__).parents[1] / "NOTICE.md").read_text(encoding="utf-8")
    creative_commons, mit = notice.split("**[Creative Commons Attribution 4.0 International]")[1].split("**MIT License**")
    for source in sources.TRAINING:
        assert f"/{source.dataset})" in {"MIT": mit, "CC BY 4.0": creative_commons}[source.license]
    assert f"/{BASE})" in mit and sources.BENCHMARK.dataset not in notice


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
