import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from opening_pipeline.fetch import download, local_files, resolve_url

BODY = b"parquet bytes " * 1000


class Server:
    """A local HTTP server: /file, /redirect (to another host name), /flaky (429 once), /broken (500), /short."""

    def __init__(self):
        self.seen_auth: dict[str, str | None] = {}
        self.flaky_calls = 0
        server = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                server.seen_auth[self.path] = self.headers.get("Authorization")
                if self.path == "/redirect":
                    self.send_response(302)
                    self.send_header("Location", f"http://localhost:{server.port}/file")
                    self.end_headers()
                elif self.path == "/flaky" and server.flaky_calls == 0:
                    server.flaky_calls += 1
                    self.send_response(429)
                    self.send_header("Retry-After", "0")
                    self.end_headers()
                elif self.path == "/broken":
                    self.send_response(500)
                    self.end_headers()
                elif self.path == "/short":
                    self.send_response(200)
                    self.send_header("Content-Length", str(len(BODY)))
                    self.end_headers()
                    self.wfile.write(BODY[:10])
                    self.close_connection = True
                else:
                    self.send_response(200)
                    self.send_header("Content-Length", str(len(BODY)))
                    self.end_headers()
                    self.wfile.write(BODY)

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port = self.httpd.server_address[1]
        self.base = f"http://127.0.0.1:{self.port}"
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()


@pytest.fixture
def server():
    s = Server()
    yield s
    s.httpd.shutdown()


def no_sleep(_seconds: float) -> None:
    pass


def test_resolve_url():
    assert resolve_url("hf://datasets/Lichess/standard-chess-games/data/year=2025/month=09/train-00000-of-00062.parquet") == (
        "https://huggingface.co/datasets/Lichess/standard-chess-games/resolve/main/data/year=2025/month=09/train-00000-of-00062.parquet"
    )
    assert resolve_url("hf://datasets/Lichess/chess-position-evaluations@abc123/data/data_0000.parquet") == (
        "https://huggingface.co/datasets/Lichess/chess-position-evaluations/resolve/abc123/data/data_0000.parquet"
    )
    with pytest.raises(ValueError):
        resolve_url("data/local.parquet")


def test_download_writes_the_file(server, tmp_path):
    out = download(f"{server.base}/file", tmp_path / "a.parquet", token="secret", sleep=no_sleep)
    assert out.read_bytes() == BODY
    assert server.seen_auth["/file"] == "Bearer secret"


def test_token_not_sent_to_another_host(server, tmp_path):
    out = download(f"{server.base}/redirect", tmp_path / "a.parquet", token="secret", sleep=no_sleep)
    assert out.read_bytes() == BODY
    assert server.seen_auth["/redirect"] == "Bearer secret"
    assert server.seen_auth["/file"] is None


def test_retries_after_429(server, tmp_path):
    out = download(f"{server.base}/flaky", tmp_path / "a.parquet", sleep=no_sleep)
    assert out.read_bytes() == BODY
    assert server.flaky_calls == 1


def test_gives_up_and_leaves_no_file(server, tmp_path):
    with pytest.raises(OSError):
        download(f"{server.base}/broken", tmp_path / "a.parquet", retries=2, sleep=no_sleep)
    assert list(tmp_path.iterdir()) == []


def test_short_body_is_an_error(server, tmp_path):
    with pytest.raises(OSError):
        download(f"{server.base}/short", tmp_path / "a.parquet", retries=1, sleep=no_sleep)
    assert list(tmp_path.iterdir()) == []


def test_local_files_passes_local_paths_through(tmp_path):
    a, b = tmp_path / "a.parquet", tmp_path / "b.parquet"
    a.write_bytes(b"a")
    b.write_bytes(b"b")
    assert list(local_files([str(a), str(b)], tmp_path / "work")) == [a, b]
    assert a.exists() and b.exists()


def test_local_files_downloads_one_at_a_time_and_deletes(tmp_path, monkeypatch):
    fetched = []

    def fake_download(url, dest, token=None, **_):
        fetched.append(url)
        dest.write_bytes(url.encode())
        return dest

    monkeypatch.setattr("opening_pipeline.fetch.download", fake_download)
    work = tmp_path / "work"
    sources = ["hf://datasets/o/r/data/x.parquet", "hf://datasets/o/r/data/y.parquet"]
    for path in local_files(sources, work):
        assert [p.name for p in work.iterdir()] == [path.name]  # only the current file is on disk
    assert fetched == [resolve_url(s) for s in sources]
    assert list(work.iterdir()) == []
