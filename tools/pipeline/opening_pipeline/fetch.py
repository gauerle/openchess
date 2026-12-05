"""Whole-file downloads from Hugging Face, one file at a time.

DuckDB reads hf:// files with many small range requests, and each one counts against Hugging Face's
limit of 5,000 /resolve/ requests per 5 minutes (the first workflow run hit it on file 2 of 62).
A whole-file download costs one /resolve/ request, then streams from the CDN.
"""

import contextlib
import os
import shutil
import tempfile
import time
import urllib.error
import urllib.request
from collections.abc import Callable, Iterable, Iterator
from pathlib import Path
from urllib.parse import urlsplit

RETRY_STATUS = {429, 500, 502, 503, 504}


def resolve_url(path: str) -> str:
    """hf://datasets/<owner>/<repo>[@<revision>]/<file> -> its https download URL."""
    prefix = "hf://datasets/"
    if not path.startswith(prefix):
        raise ValueError(f"not an hf://datasets/ path: {path}")
    owner, repo, file = path[len(prefix):].split("/", 2)
    repo, _, revision = repo.partition("@")
    return f"https://huggingface.co/datasets/{owner}/{repo}/resolve/{revision or 'main'}/{file}"


class _DropAuthOnNewHost(urllib.request.HTTPRedirectHandler):
    """The token is for huggingface.co only; the CDN it redirects to rejects or must not see it."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        new = super().redirect_request(req, fp, code, msg, headers, newurl)
        if new is not None and urlsplit(newurl).netloc != urlsplit(req.full_url).netloc:
            new.remove_header("Authorization")
        return new


_opener = urllib.request.build_opener(_DropAuthOnNewHost)


def download(url: str, dest: Path, token: str | None = None, retries: int = 6,
             sleep: Callable[[float], None] = time.sleep, timeout: float = 120) -> Path:
    """Downloads `url` to `dest` (via dest.part, renamed when complete). Retries on 429, 5xx and
    network errors, waiting Retry-After or an increasing delay. Raises OSError when it gives up."""
    part = dest.with_name(dest.name + ".part")
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    for attempt in range(1, retries + 1):
        wait = min(5 * 2 ** (attempt - 1), 300)
        try:
            with _opener.open(urllib.request.Request(url, headers=headers), timeout=timeout) as response:
                expected = response.headers.get("Content-Length")
                with part.open("wb") as out:
                    shutil.copyfileobj(response, out, 8 * 1024 * 1024)
            got = part.stat().st_size
            if expected is not None and got != int(expected):
                raise OSError(f"{url}: got {got} of {expected} bytes")
            part.replace(dest)
            return dest
        except urllib.error.HTTPError as error:
            part.unlink(missing_ok=True)
            if error.code not in RETRY_STATUS or attempt == retries:
                raise OSError(f"{url}: HTTP {error.code}") from error
            retry_after = error.headers.get("Retry-After")
            if retry_after and retry_after.isdigit():
                wait = int(retry_after) + 1
        except OSError as error:  # URLError, timeouts, resets, short bodies
            part.unlink(missing_ok=True)
            if attempt == retries:
                raise OSError(f"{url}: {error}") from error
        print(f"download retry {attempt}/{retries - 1} in {wait} s: {url}", flush=True)
        sleep(wait)
    raise AssertionError("unreachable")


def local_files(sources: Iterable[str], workdir: Path | None = None) -> Iterator[Path]:
    """Yields a local path per source, in order. hf:// sources are downloaded into `workdir` (a temporary
    directory by default) and deleted once the caller moves on; other paths are yielded as they are."""
    with tempfile.TemporaryDirectory() if workdir is None else contextlib.nullcontext(workdir) as tmp:
        work = Path(tmp)
        work.mkdir(parents=True, exist_ok=True)
        token = os.environ.get("HF_TOKEN") or None
        for source in sources:
            if not source.startswith("hf://"):
                yield Path(source)
                continue
            dest = work / Path(source).name
            try:
                yield download(resolve_url(source), dest, token=token)
            finally:
                dest.unlink(missing_ok=True)
