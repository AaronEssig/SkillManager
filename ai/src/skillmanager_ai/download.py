"""Reads files from the internet, continues after a lost connection and waits when a server asks for it."""

from __future__ import annotations

import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable, Iterator
from http.client import HTTPException, HTTPResponse
from pathlib import Path

from . import __version__
from .files import settle

Progress = Callable[[int, int], None]
"""Is called with the bytes that are there and the size of the file."""

TRIES = 8
CHUNK = 1 << 18


class DownloadError(Exception):
    pass


def _open(url: str, begin: int) -> HTTPResponse:
    request = urllib.request.Request(url, headers={"User-Agent": f"skillmanager-ai/{__version__}"})
    if begin:
        request.add_header("Range", f"bytes={begin}-")
    token = os.environ.get("HF_TOKEN")
    if token and urllib.parse.urlsplit(url).hostname == "huggingface.co":
        # Not for the server that Hugging Face forwards large files to.
        request.add_unredirected_header("Authorization", f"Bearer {token}")
    return urllib.request.urlopen(request, timeout=60)


def _pause(error: urllib.error.HTTPError, tries: int) -> float:
    """Seconds until the next try."""
    asked = re.search(r"\bt=(\d+)", error.headers.get("RateLimit") or "") or re.fullmatch(r"(\d+)", error.headers.get("Retry-After") or "")
    if error.code == 429:
        return min(600, int(asked[1]) + 1) if asked else 60
    return min(60, 2**tries)


def chunks(url: str, progress: Progress | None = None, wait: Callable[[float], None] = time.sleep, begin: int = 0) -> Iterator[bytes]:
    """The content of a file from byte `begin` on, part by part."""
    done, tries, total = begin, 0, 0
    while True:
        try:
            with _open(url, done) as answer:
                skip = done if answer.status != 206 else 0
                total = total or done - skip + int(answer.headers.get("Content-Length") or 0)
                while data := answer.read(CHUNK):
                    if skip:
                        dropped = min(skip, len(data))
                        data, skip = data[dropped:], skip - dropped
                    if data:
                        done, tries = done + len(data), 0
                        yield data
                        if progress:
                            progress(done, max(total, done))
            if done >= total:
                return
            reason: object = "the connection was lost"
            pause = 2.0**tries
        except urllib.error.HTTPError as error:
            if error.code not in (408, 429) and error.code < 500:
                raise DownloadError(f"{url}: {error.code} {error.reason}") from None
            reason, pause = f"{error.code} {error.reason}", _pause(error, tries)
        except (OSError, HTTPException) as error:
            reason, pause = error, 2.0**tries
        tries += 1
        if tries > TRIES:
            raise DownloadError(f"{url}: {reason}")
        wait(min(pause, 600))


def lines(url: str, progress: Progress | None = None, wait: Callable[[float], None] = time.sleep, begin: int = 0) -> Iterator[bytes]:
    """The lines of a file from byte `begin` on. Only one of them is in memory at a time."""
    rest: list[bytes] = []
    for data in chunks(url, progress, wait, begin):
        first, *more = data.split(b"\n")
        rest.append(first)
        for part in more:
            yield b"".join(rest)
            rest = [part]
    if last := b"".join(rest):
        yield last


def fetch(url: str, target: Path, progress: Progress | None = None, wait: Callable[[float], None] = time.sleep) -> Path:
    """Stores a file unless it is already there. An interrupted download leaves nothing behind."""
    if target.exists():
        return target
    target.parent.mkdir(parents=True, exist_ok=True)
    part = target.with_name(target.name + ".part")
    try:
        with part.open("wb") as out:
            for data in chunks(url, progress, wait):
                out.write(data)
        settle(part, target)
    finally:
        part.unlink(missing_ok=True)
    return target


def read(url: str, progress: Progress | None = None, wait: Callable[[float], None] = time.sleep) -> bytes:
    """A small file as a whole."""
    return b"".join(chunks(url, progress, wait))
