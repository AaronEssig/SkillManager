import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from skillmanager_ai.download import DownloadError, fetch, lines

BODY = b"".join(b"line %d\n" % i for i in range(5000)) + b"last without end"


class Server(ThreadingHTTPServer):
    """Answers with the given steps, one per request, then normally."""

    def __init__(self, steps=()):
        self.steps = list(steps)
        self.seen: list[dict[str, str]] = []
        super().__init__(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True).start()

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.server_address[1]}/data"


class Handler(BaseHTTPRequestHandler):
    server: Server

    def log_message(self, *args):
        pass

    def do_GET(self):
        self.server.seen.append(dict(self.headers))
        step = self.server.steps.pop(0) if self.server.steps else "ok"
        if isinstance(step, int):
            self.send_response(step)
            if step == 429:
                self.send_header("RateLimit", '"resolvers";r=0;t=7')
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        begin = 0
        if self.headers.get("Range") and step != "no ranges":
            begin = int(self.headers["Range"].removeprefix("bytes=").rstrip("-"))
        rest = BODY[begin:]
        self.send_response(206 if begin else 200)
        self.send_header("Content-Length", str(len(rest)))
        self.end_headers()
        self.wfile.write(rest[: len(rest) // 2] if step == "cut" else rest)


@pytest.fixture
def server():
    made = []

    def make(*steps):
        made.append(Server(steps))
        return made[-1]

    yield make
    for s in made:
        s.shutdown()
        s.server_close()


def test_lines_come_one_by_one_without_their_ends(server):
    got = list(lines(server().url))
    assert got[0] == b"line 0" and got[-1] == b"last without end" and len(got) == 5001


def test_a_lost_connection_is_continued_where_it_broke(server):
    s = server("cut", "cut", "ok")
    assert b"\n".join(lines(s.url, wait=lambda seconds: None)) == BODY
    assert "Range" not in s.seen[0] and s.seen[1]["Range"].startswith("bytes=")


def test_a_server_that_starts_over_gives_no_line_twice(server):
    s = server("cut", "no ranges")
    assert b"\n".join(lines(s.url, wait=lambda seconds: None)) == BODY


def test_too_many_requests_waits_as_long_as_the_server_asks(server):
    waited = []
    assert len(list(lines(server(429).url, wait=waited.append))) == 5001
    assert waited == [8]


def test_a_missing_file_stops_with_a_clear_message(server):
    with pytest.raises(DownloadError, match="404"):
        list(lines(server(404).url))


def test_after_many_failures_it_gives_up(server):
    with pytest.raises(DownloadError, match="503"):
        list(lines(server(*[503] * 20).url, wait=lambda seconds: None))


@pytest.mark.parametrize("step", ["ok", "cut", "no ranges"])
def test_a_file_can_be_read_from_any_place(server, step):
    s, seen, begin = server(step), [], BODY.index(b"line 4000")
    got = list(lines(s.url, lambda done, total: seen.append((done, total)), lambda seconds: None, begin))
    assert got[0] == b"line 4000" and len(got) == 1001
    assert s.seen[0]["Range"] == f"bytes={begin}-"
    # The display goes on where it was, too.
    assert seen[0][0] > begin and seen[-1] == (len(BODY), len(BODY))


def test_progress_counts_the_bytes(server):
    seen = []
    list(lines(server().url, progress=lambda done, total: seen.append((done, total))))
    assert seen[-1] == (len(BODY), len(BODY))


def test_a_file_is_only_there_when_it_is_complete(server, tmp_path):
    target = tmp_path / "sub" / "file.bin"
    with pytest.raises(DownloadError):
        fetch(server(404).url, target)
    assert not target.exists()
    fetch(server("cut").url, target, wait=lambda seconds: None)
    assert target.read_bytes() == BODY and [p.name for p in target.parent.iterdir()] == ["file.bin"]


def test_an_existing_file_is_not_loaded_again(server, tmp_path):
    target = tmp_path / "file.bin"
    target.write_bytes(b"there")
    s = server()
    fetch(s.url, target)
    assert target.read_bytes() == b"there" and not s.seen


def test_the_access_token_goes_to_hugging_face_only(server, monkeypatch):
    monkeypatch.setenv("HF_TOKEN", "a-token")
    s = server()
    list(lines(s.url))
    assert "Authorization" not in s.seen[0]
