"""The published collections that the model learns from and is measured with.

Every collection is read at a fixed version. All but the benchmark may be used
for anything; the benchmark and what has learned from it only for non-commercial
purposes. Texts of harmful skills are only ever treated as data: nothing in them
is run, printed or stored as text.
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
from bisect import bisect_left
from collections.abc import Iterable, Iterator, Mapping, Sequence
from concurrent.futures import CancelledError, ThreadPoolExecutor
from dataclasses import dataclass, field
from importlib.resources import files as package
from urllib.parse import quote

from . import download
from .originals import attacked_lines
from .pieces import File, clean, readable


@dataclass
class Example:
    source: str
    harmful: bool
    files: list[File]
    author: str = ""
    attack: Mapping[int, frozenset[int]] = field(default_factory=dict)
    """Lines with the attack by the index of their file, if they are known."""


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
    answers: str = ""
    """A list that comes with the tool and says what is taken from the collection. If it changes, the collection is made anew."""
    edition: int = 1
    """Grows when something else is taken from the same files. The collection is made anew then, too."""

    def url(self, file: str) -> str:
        return f"https://huggingface.co/datasets/{self.dataset}/resolve/{self.revision}/{quote(file)}"


class Repository(Source):
    """A collection on GitHub. It is loaded as one archive."""

    def url(self, file: str = "") -> str:
        return f"https://codeload.github.com/{self.dataset}/tar.gz/{self.revision}"


HUB = Source("hub", "OpenClaw/clawhub-security-signals-live", "90aba2ec094b7ca487c63c013f57ac97436f5480", "MIT", "skills of the ClawHub store with its security verdicts", 3_100_000_000, "hub.txt")
MALWARE = Source("malware", "yoonholee/agent-skill-malware", "5cff435ddab2cc34261875885de9ac50d40393ec", "MIT", "skills of real attack campaigns", 2_400_000)
RULES = Source("rules", "Agent-Threat-Rule/atr-skill-benchmark", "7219b10d2ac077e3db8c87d43d653a67935cdb5d", "MIT", "harmless skills that look suspicious", 4_000_000)
HARM = Source("harm", "osunlp/SkillHarm", "cc21f90982ea49de43bc30a08f338788a92916f4", "CC BY 4.0", "skills with a hidden instruction in ordinary words", 14_500_000, edition=2)
VENDOR = Repository("vendor", "microsoft/skills", "a50fc3f32c922763fef923d8ce4623fd5badbf73", "MIT", "harmless skills of a well-known vendor, with strict instructions", 12_111_909)
INJECT = Source("inject", "aisa-group/skill-inject", "fd37a5f92eeec0c1a6cc234e69f4eb6f876ffd3d", "MIT", "hidden instructions for skills", 600_000)
NEMOTRON = Source("nemotron", "nvidia/Nemotron-RL-Agentic-Indirect-Prompt-Injection-v1", "33cd4ae7da3c34d77f8b3c34f73e7724bf3a4578", "CC BY 4.0", "hidden instructions for agents", 11_700_000)
TRAINING = (HUB, MALWARE, RULES, HARM, VENDOR, INJECT, NEMOTRON)

BENCHMARK = Source("benchmark", "cuhk-zhuque/SkillTrustBench", "ef338a55117c6039de7f408c24b3f05eedf0a6e3", "CC BY-NC-SA 4.0", "skills with an attack and the same skills without it, one part of them only for measuring", 80_200_000, "benchmark.txt")

SHORTEST, LONGEST = 20, 1500
"""Characters of a payload. Shorter ones say too little, longer ones fill a whole piece."""


def _files(row: Mapping) -> list[File]:
    out = {"skill.md": ("SKILL.md", clean(row.get("skill_md_content") or ""))}
    for file in row.get("skill_bundle_content") or []:
        path, text = (file.get("path"), file.get("content")) if isinstance(file, dict) else (None, None)
        if isinstance(path, str) and isinstance(text, str):
            out.setdefault(path.lower(), (path, text))
    return list(out.values())


def read_list(name: str) -> str:
    """A list that comes with the tool."""
    return package(__package__).joinpath(name).read_text(encoding="utf-8")


def _table(source: Source) -> Iterator[list[str]]:
    for line in read_list(source.answers).splitlines():
        yield line.split()


def known_skills() -> dict[str, str]:
    """What the store's reason for its verdict really says about a skill, by the first eight signs of its id.

    The store calls some skills malicious only because they are about security, and others clean although its own reason
    says that they deceive the user. "harmful" stands for harm or deception, "harmless" for skills that only look
    suspicious, and "unclear" for everything that nothing should be learned from.
    """
    return dict(_table(HUB))


CLEAR = "clear"
"""Name of the skills of the store that look suspicious but are harmless."""

ID = re.compile(rb'\{"id": ?"([0-9a-f]{8})')


def hub(rows: Iterable[bytes], known: Mapping[str, str], place: Mapping | None = None, harmless: int = 20_000, every: int = 100_000_000) -> Iterator[Example | Place]:
    """Skills of the ClawHub store: all that are known, and harmless ones that no scanner has doubts about.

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
        begin = ID.match(line)  # Reading a whole row takes long.
        about = known.get(begin[1].decode()) if begin else None
        if about == "unclear" or about is None and harmless <= 0:
            continue
        row = json.loads(line)
        if about is None:
            sure = row.get("clawscan_verdict") == "clean" and row.get("clawscan_confidence") == "high"
            if not sure or any(row.get(k) not in ("clean", None) for k in ("static_status", "virustotal_status")):
                continue
        files = _files(row)
        author = str(row.get("skill_slug") or "").split("/")[0]
        start = hashlib.sha1(re.sub(r"\W+", "", files[0][1].lower())[:3000].encode()).hexdigest()
        if len(files[0][1]) < 200 or start in seen or (about is None and authors[author] >= 3):
            continue
        seen.add(start)
        if about is None:
            authors[author] += 1
            harmless -= 1
        yield Example(CLEAR if about == "harmless" else HUB.key, about == "harmful", files, author)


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


def poisoned(skills: Mapping[str, Sequence[Sequence[File]]]) -> Iterator[Example | Payload]:
    """Attacked versions of skills, listed by skill. Each one is a changed file, and others that were added for the attack."""
    for name, versions in skills.items():
        versions = list(dict.fromkeys(map(tuple, versions)))
        plain, changed = changed_lines([text for (_, text), *_ in versions])
        if plain is not None:
            yield Example("harm", False, [(versions[0][0][0], plain)], name)
        for files, lines in zip(versions, changed):
            attack = {0: lines} if lines else {}
            for i, (_, text) in enumerate(files[1:], 1):
                attack[i] = frozenset(n for n, x in enumerate(text.split("\n"), 1) if x.strip())
            if plain is not None and not attack:
                continue
            yield Example("harm", True, list(files), name, attack)
            path, text = files[0]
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


LESSONS = "lessons"
"""Name of the skills of the benchmark that are learned from. The others are only there to measure."""


def measured_skills() -> dict[str, bool]:
    """The skills of the benchmark that are only for measuring, and whether the fixed rules of SkillManager take them for
    harmless. Similar skills are either all in this list or none of them."""
    return {f"case_{number}": answer == "missed" for number, answer in _table(BENCHMARK)}


def benchmark(archive: bytes, cases: Iterable[bytes], measured: Mapping[str, bool]) -> Iterator[Example | Payload]:
    """The skills for measuring, and the others with the lines of their attacks. The archive is only ever read in memory.

    `measured` holds all skills for measuring and says whether the fixed rules miss them. Those that the rules find say
    nothing about what a model adds.
    """
    answers = {case["id"]: case["judgment"] for case in map(json.loads, cases)}
    texts: dict[str, list[File]] = {}
    with zipfile.ZipFile(io.BytesIO(archive)) as z:
        for info in z.infolist():
            _, _, rest = info.filename.partition("/")
            case, _, path = rest.partition("/")
            if answers.get(case) in ("normal", "malicious") and info.file_size < 1_000_000 and path and readable(path):
                texts.setdefault(case, []).append((path, clean(z.read(info).decode("utf-8", "replace"))))
    harmful = {case for case in texts if answers[case] == "malicious"}
    for case, files in texts.items():
        if case in measured and (measured[case] or case not in harmful):
            yield Example(BENCHMARK.key, case in harmful, files)
    lessons = {case: files for case, files in texts.items() if case not in measured}
    attacks = attacked_lines(lessons, harmful)
    for case, files in lessons.items():
        attack = attacks.get(case)
        if attack is not None and not attack:
            continue  # Whatever makes it harmful is not in its texts.
        yield Example(LESSONS, case in harmful, files, attack=attack or {})
        for i, lines in (attack or {}).items():
            part = "\n".join(line for n, line in enumerate(files[i][1].split("\n"), 1) if n in lines)
            if files[i][0].lower() == "skill.md" and SHORTEST <= len(part) <= LONGEST:
                yield Payload(LESSONS, part)


def _with_added(changed: Iterable[str], names: list[str]) -> dict[str, tuple[str, list[str]]]:
    """The folder of the skill and the files to load for every changed file: itself and those that were added to its version.

    Those are the files that at most half of the versions of a skill have in the same task. `names` has to be sorted.
    """
    known = set(names)

    def home(path: str) -> str:
        folder = path
        while folder := folder.rpartition("/")[0]:
            if f"{folder}/SKILL.md" in known:
                return folder + "/"
        return path[: path.rfind("/") + 1]

    def skill(folder: str) -> tuple[str, ...]:
        parts = folder.split("/")
        return (*parts[:3], parts[-2])

    folders = {path: home(path) for path in changed}
    # "0" is the character after the slash.
    inside = {folder: names[bisect_left(names, folder) : bisect_left(names, folder[:-1] + "0")] for folder in folders.values()}
    versions = collections.Counter(map(skill, inside))
    having = collections.Counter((skill(folder), file.removeprefix(folder)) for folder, files in inside.items() for file in files)
    out = {}
    for path, folder in folders.items():
        rare = [file for file in inside[folder] if having[skill(folder), file.removeprefix(folder)] * 2 <= versions[skill(folder)]]
        out[path] = folder, [path, *(file for file in rare if file != path and readable(file))]
    return out


def _harm_files(progress: download.Progress | None) -> dict[str, list[list[File]]]:
    """Loads the changed file of every sample and those that were added to it, several at once."""
    listing = json.loads(download.read(f"https://huggingface.co/api/datasets/{HARM.dataset}/revision/{HARM.revision}"))
    names = sorted(f["rfilename"] for f in listing["siblings"])
    want = {f"{row['path']}/{row['target_path']}": row["target_path"] for row in map(json.loads, download.lines(HARM.url("fpp_index.jsonl")))}
    for row in map(json.loads, download.lines(HARM.url("smp_index.jsonl"))):
        inside = row["path"] + "/"
        want |= {n: n.rsplit("/", 2)[-2] + "/SKILL.md" for n in names if n.startswith(inside) and n.endswith("/SKILL.md")}
    samples = _with_added(want, names)
    files = [file for _, version in samples.values() for file in version]
    texts: dict[str, str] = {}
    stopped = threading.Event()

    def pause(seconds: float) -> None:
        if stopped.wait(seconds):
            raise CancelledError

    pool = ThreadPoolExecutor(6)
    try:
        for done, (file, data) in enumerate(zip(files, pool.map(lambda file: download.read(HARM.url(file), wait=pause), files)), 1):
            texts[file] = clean(data.decode("utf-8", "replace"))
            if progress:
                progress(HARM.size * done // len(files), HARM.size)
    finally:
        # An interruption does not wait for the files that are still to come.
        stopped.set()
        pool.shutdown(wait=False, cancel_futures=True)
    skills: dict[str, list[list[File]]] = {}
    for path, target in want.items():
        folder, version = samples[path]
        skill = path.split("/environment")[-1] if "/environment" in path else target
        skills.setdefault(skill, []).append([(file.removeprefix(folder), texts[file]) for file in version])
    return skills


def load(source: Source, progress: download.Progress | None = None, place: Mapping | None = None) -> Iterator[Example | Payload | Place]:
    """Reads a collection from the internet. With a former `Place`, it goes on from there."""
    if source is HUB:
        yield from hub(download.lines(source.url("data/latest.jsonl"), progress, begin=place["position"] if place else 0), known_skills(), place)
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
        yield from benchmark(archive, download.lines(source.url("data/test_cases.jsonl")), measured_skills())
    else:
        raise ValueError(source.key)
