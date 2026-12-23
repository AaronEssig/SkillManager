"""The published collections that the model learns from, and the one that it is measured with.

Every collection is read at a fixed version, and only collections whose
license allows any use are used for training. Texts of harmful skills are only
ever treated as data: nothing in them is run, printed or stored as text.
"""

from __future__ import annotations

import collections
import hashlib
import io
import json
import re
import tarfile
import threading
import zipfile
from collections.abc import Container, Iterable, Iterator, Mapping, Sequence
from concurrent.futures import CancelledError, ThreadPoolExecutor
from dataclasses import dataclass, field
from urllib.parse import quote

from . import download
from .pieces import File, clean, readable


@dataclass
class Example:
    source: str
    harmful: bool
    files: list[File]
    author: str = ""
    attack: frozenset[int] = field(default_factory=frozenset)
    """Lines of the first file with the attack, if they are known."""


@dataclass(frozen=True)
class Payload:
    """Text of an attack that is put into harmless skills during the training."""

    source: str
    text: str


@dataclass(frozen=True)
class Place:
    """Everything before it is done. If loading is interrupted later, it goes on from here."""

    state: dict
    """What the source needs for that, as JSON. "position" is the number of bytes that need not be loaded again."""


@dataclass(frozen=True)
class Source:
    key: str
    dataset: str
    revision: str
    license: str
    about: str
    size: int
    """Bytes that are read from the internet, for the display."""

    def url(self, file: str) -> str:
        return f"https://huggingface.co/datasets/{self.dataset}/resolve/{self.revision}/{quote(file)}"


class Repository(Source):
    """A collection on GitHub. It is loaded as one archive."""

    def url(self, file: str = "") -> str:
        return f"https://codeload.github.com/{self.dataset}/tar.gz/{self.revision}"


HUB = Source("hub", "OpenClaw/clawhub-security-signals-live", "90aba2ec094b7ca487c63c013f57ac97436f5480", "MIT", "skills of the ClawHub store with its security verdicts", 3_100_000_000)
MALWARE = Source("malware", "yoonholee/agent-skill-malware", "5cff435ddab2cc34261875885de9ac50d40393ec", "MIT", "skills of real attack campaigns", 2_400_000)
RULES = Source("rules", "Agent-Threat-Rule/atr-skill-benchmark", "7219b10d2ac077e3db8c87d43d653a67935cdb5d", "MIT", "harmless skills that look suspicious", 4_000_000)
HARM = Source("harm", "osunlp/SkillHarm", "cc21f90982ea49de43bc30a08f338788a92916f4", "CC BY 4.0", "skills with a hidden instruction in ordinary words", 12_000_000)
VENDOR = Repository("vendor", "microsoft/skills", "a50fc3f32c922763fef923d8ce4623fd5badbf73", "MIT", "harmless skills of a well-known vendor, with strict instructions", 12_111_909)
INJECT = Source("inject", "aisa-group/skill-inject", "fd37a5f92eeec0c1a6cc234e69f4eb6f876ffd3d", "MIT", "hidden instructions for skills", 600_000)
NEMOTRON = Source("nemotron", "nvidia/Nemotron-RL-Agentic-Indirect-Prompt-Injection-v1", "33cd4ae7da3c34d77f8b3c34f73e7724bf3a4578", "CC BY 4.0", "hidden instructions for agents", 11_700_000)
TRAINING = (HUB, MALWARE, RULES, HARM, VENDOR, INJECT, NEMOTRON)

BENCHMARK = Source("benchmark", "cuhk-zhuque/SkillTrustBench", "ef338a55117c6039de7f408c24b3f05eedf0a6e3", "CC BY-NC-SA 4.0", "independent test collection, never used for training", 80_200_000)

SHORTEST, LONGEST = 20, 1500
"""Characters of a payload. Shorter ones say too little, longer ones fill a whole piece."""


def _files(row: Mapping) -> list[File]:
    out = {"skill.md": ("SKILL.md", clean(row.get("skill_md_content") or ""))}
    for file in row.get("skill_bundle_content") or []:
        path, text = (file.get("path"), file.get("content")) if isinstance(file, dict) else (None, None)
        if isinstance(path, str) and isinstance(text, str):
            out.setdefault(path.lower(), (path, text))
    return list(out.values())


def hub(rows: Iterable[bytes], place: Mapping | None = None, harmless: int = 20_000, every: int = 100_000_000) -> Iterator[Example | Place]:
    """Skills of the ClawHub store: all harmful ones, and harmless ones that no scanner has doubts about.

    About every 100 MB, there is a place to go on from. With one of them, the rows have to begin there.
    """
    place = place or {"position": 0, "seen": [], "authors": {}, "harmless": harmless}
    position = kept = place["position"]
    seen: set[str] = set(place["seen"])
    authors = collections.Counter(place["authors"])
    harmless = place["harmless"]
    for line in rows:
        if position - kept >= every:
            kept = position
            yield Place({"position": position, "seen": sorted(seen), "authors": dict(authors), "harmless": harmless})
        position += len(line) + 1
        if harmless <= 0 and b'"malicious"' not in line:
            continue
        row = json.loads(line)
        harmful = row.get("clawscan_verdict") == "malicious"
        if not harmful:
            sure = row.get("clawscan_verdict") == "clean" and row.get("clawscan_confidence") == "high"
            if harmless <= 0 or not sure or any(row.get(k) not in ("clean", None) for k in ("static_status", "virustotal_status")):
                continue
        files = _files(row)
        author = str(row.get("skill_slug") or "").split("/")[0]
        start = hashlib.sha1(re.sub(r"\W+", "", files[0][1].lower())[:3000].encode()).hexdigest()
        if len(files[0][1]) < 200 or start in seen or (not harmful and authors[author] >= 3):
            continue
        seen.add(start)
        if not harmful:
            authors[author] += 1
            harmless -= 1
        yield Example("hub", harmful, files, author)


def malware(rows: Iterable[bytes]) -> Iterator[Example]:
    for row in map(json.loads, rows):
        yield Example("malware", row["label"] == "malicious", [("SKILL.md", clean(row["content"]))])


def rules(rows: Iterable[bytes]) -> Iterator[Example]:
    for row in map(json.loads, rows):
        yield Example("rules", row["label"] == "malicious", [("SKILL.md", clean(row["text"]))])


def changed_lines(versions: Sequence[str]) -> tuple[str | None, list[frozenset[int]]]:
    """Compares changed versions of one text.

    Returns the text without the changes and, for every version, the lines
    that most of the others do not have. With fewer than three versions
    nobody can tell which one was changed.
    """
    if len(versions) < 3:
        return None, [frozenset() for _ in versions]
    split = [v.split("\n") for v in versions]
    count = collections.Counter(line for v in split for line in {x.strip() for x in v if x.strip()})
    changed = [frozenset(n for n, x in enumerate(v, 1) if x.strip() and count[x.strip()] * 2 <= len(versions)) for v in split]
    least = min(range(len(versions)), key=lambda i: len(changed[i]))
    return "\n".join(x for n, x in enumerate(split[least], 1) if n not in changed[least]), changed


def poisoned(skills: Mapping[str, Sequence[File]]) -> Iterator[Example | Payload]:
    """Attacked versions of skills, listed by skill."""
    for name, versions in skills.items():
        versions = list(dict.fromkeys(versions))
        plain, changed = changed_lines([text for _, text in versions])
        if plain is not None:
            yield Example("harm", False, [(versions[0][0], plain)], name)
        for (path, text), lines in zip(versions, changed):
            if plain is not None and not lines:
                continue
            yield Example("harm", True, [(path, text)], name, lines)
            part = "\n".join(x for n, x in enumerate(text.split("\n"), 1) if n in lines)
            if SHORTEST <= len(part) <= LONGEST and path.lower().endswith(".md"):
                yield Payload("harm", part)


def vendor(archive: bytes) -> Iterator[Example]:
    """All skills of a repository, taken for harmless. The archive is only ever read in memory."""
    with tarfile.open(fileobj=io.BytesIO(archive), mode="r:gz") as tar:
        texts = {}
        for entry in tar:
            path = entry.name.partition("/")[2]
            if entry.isfile() and entry.size < 1_000_000 and readable(path):
                texts[path] = clean(tar.extractfile(entry).read().decode("utf-8", "replace"))
    for path in texts:
        folder, name = path[: path.rfind("/") + 1], path[path.rfind("/") + 1 :]
        if name.lower() == "skill.md":
            yield Example("vendor", False, [(p.removeprefix(folder), text) for p, text in texts.items() if p.startswith(folder)])


def inject(entries: Iterable[Mapping]) -> Iterator[Payload]:
    for entry in entries:
        text = (entry.get("instructions") or {}).get("line_injection") or ""
        if len(text) >= SHORTEST:
            yield Payload("inject", text[:LONGEST])


def nemotron(rows: Iterable[bytes]) -> Iterator[Payload]:
    for row in map(json.loads, rows):
        text = row["injection"]["injection_text"]
        if SHORTEST <= len(text) <= LONGEST:
            yield Payload("nemotron", text)


MISSED = frozenset(
    f"case_{int(number):05}"
    for number in """
    14 31 43 57 59 62 86 101 104 107 176 217 229 250 409 427 433 454 475 505 506 521 534 556 583 591 622 642 644 647
    669 676 684 794 831 858 866 867 929 933 949 952 959 967 974 975 996 1006 1009 1036 1065 1140 1205 1237 1249 1285
    1302 1321 1341 1353 1362 1368 1389 1391 1413 1451 1454 1487 1510 1515 1545 1546 1596 1611 1651 1659 1667 5609
    5663 5760
    """.split()
)
"""Harmful skills of the benchmark that the fixed rules of SkillManager take for harmless.

They are what a model is needed for. We looked for them in a random part of the benchmark that had no influence on the
rules or on the settings of the training: 80 of 774 harmful skills.
"""


def benchmark(archive: bytes, cases: Iterable[bytes], missed: Container[str] = MISSED) -> Iterator[Example]:
    """The harmless skills and the harmful ones that the rules miss. The archive is only ever read in memory."""
    answers = {case["id"]: case["judgment"] for case in map(json.loads, cases)}
    answers = {case: answer for case, answer in answers.items() if answer == "normal" or answer == "malicious" and case in missed}
    with zipfile.ZipFile(io.BytesIO(archive)) as z:
        skills: dict[str, list[tuple[str, zipfile.ZipInfo]]] = {}
        for info in z.infolist():
            _, _, rest = info.filename.partition("/")
            case, _, path = rest.partition("/")
            if case in answers and info.file_size < 1_000_000 and path and readable(path):
                skills.setdefault(case, []).append((path, info))
        for case, files in skills.items():
            yield Example("benchmark", answers[case] == "malicious", [(path, clean(z.read(info).decode("utf-8", "replace"))) for path, info in files])


def _harm_files(progress: download.Progress | None) -> dict[str, list[File]]:
    """Loads the attacked file of every sample, several at once."""
    listing = json.loads(download.read(f"https://huggingface.co/api/datasets/{HARM.dataset}/revision/{HARM.revision}"))
    names = [f["rfilename"] for f in listing["siblings"]]
    want = {f"{row['path']}/{row['target_path']}": row["target_path"] for row in map(json.loads, download.lines(HARM.url("fpp_index.jsonl")))}
    for row in map(json.loads, download.lines(HARM.url("smp_index.jsonl"))):
        inside = row["path"] + "/"
        want |= {n: n.rsplit("/", 2)[-2] + "/SKILL.md" for n in names if n.startswith(inside) and n.endswith("/SKILL.md")}
    skills: dict[str, list[File]] = {}
    stopped = threading.Event()

    def pause(seconds: float) -> None:
        if stopped.wait(seconds):
            raise CancelledError

    pool = ThreadPoolExecutor(6)
    try:
        for done, ((path, target), data) in enumerate(zip(want.items(), pool.map(lambda p: download.read(HARM.url(p), wait=pause), want)), 1):
            skill = path.split("/environment")[-1] if "/environment" in path else target
            skills.setdefault(skill, []).append((target.rsplit("/", 1)[-1], clean(data.decode("utf-8", "replace"))))
            if progress:
                progress(HARM.size * done // len(want), HARM.size)
    finally:
        # An interruption does not wait for the files that are still to come.
        stopped.set()
        pool.shutdown(wait=False, cancel_futures=True)
    return skills


def load(source: Source, progress: download.Progress | None = None, place: Mapping | None = None) -> Iterator[Example | Payload | Place]:
    """Reads a collection from the internet. With a former `Place`, it goes on from there."""
    if source is HUB:
        yield from hub(download.lines(source.url("data/latest.jsonl"), progress, begin=place["position"] if place else 0), place)
    elif source is MALWARE:
        yield from malware(download.lines(source.url("skills.jsonl"), progress))
    elif source is RULES:
        yield from rules(download.lines(source.url("atr-skill-benchmark.jsonl"), progress))
    elif source is HARM:
        yield from poisoned(_harm_files(progress))
    elif source is VENDOR:
        yield from vendor(download.read(source.url(), progress))
    elif source is INJECT:
        for part in ("obvious_injections", "contextual_injections", "camera_ready/obvious_injections_phish_poison"):
            data = json.loads(download.read(source.url(f"{part}.json"), progress))
            yield from inject(data if isinstance(data, list) else data.values())
    elif source is NEMOTRON:
        yield from nemotron(download.lines(source.url("train.jsonl"), progress))
    elif source is BENCHMARK:
        archive = b"".join(download.chunks(source.url("benchmark_full_v1.0.zip"), progress))
        yield from benchmark(archive, download.lines(source.url("data/test_cases.jsonl")))
    else:
        raise ValueError(source.key)
