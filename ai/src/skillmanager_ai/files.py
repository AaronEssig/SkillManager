"""Puts finished files into place and keeps two runs apart."""

from __future__ import annotations

import contextlib
import os
import time
from collections.abc import Callable, Iterator
from pathlib import Path

PAUSES = (0.1, 0.2, 0.5, 1, 2, 4, 8, 16, 30)
"""Seconds. On Windows, a virus scanner looks through a new file first, and nobody can rename it until it is done."""


class Busy(Exception):
    """Another run works in the same folder."""


def settle(part: Path, target: Path, wait: Callable[[float], None] = time.sleep) -> None:
    """Gives a finished file or folder its name.

    Its content is on the disk before that. After a power failure, there is
    either the finished one or none, but never a damaged one.
    """
    for pause in (*PAUSES, None):
        try:
            for file in part.iterdir() if part.is_dir() else [part]:
                with file.open("r+b") as content:
                    os.fsync(content.fileno())
            part.replace(target)
            return
        except PermissionError:
            if pause is None:
                raise
            wait(pause)


@contextlib.contextmanager
def alone(folder: Path) -> Iterator[None]:
    """Keeps a second run out of a folder. If this program is killed, the system opens the folder again."""
    folder.mkdir(parents=True, exist_ok=True)
    with (folder / "lock").open("ab") as file:
        if os.name == "nt":
            import msvcrt

            try:
                msvcrt.locking(file.fileno(), msvcrt.LK_NBLCK, 1)
            except OSError:
                raise Busy(folder) from None
            try:
                yield
            finally:
                msvcrt.locking(file.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl

            try:
                fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise Busy(folder) from None
            except OSError:
                pass  # Some network drives know no locks.
            yield
