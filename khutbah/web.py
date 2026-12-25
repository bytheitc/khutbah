"""The web app: paste a transcript, drop in captions, or upload a recording.

Run it with ``khutbah serve`` (needs the ``web`` extra; audio also needs the
``audio`` extra). One process, no database: recordings are transcribed one at a
time in a background thread, and finished jobs are kept in memory for a day.

Settings, from the environment:

- ``KHUTBAH_AUDIO``: ``0`` turns audio uploads off (default: on when faster-whisper is installed)
- ``KHUTBAH_MAX_AUDIO_MINUTES``: longest recording accepted (default 180)
- ``KHUTBAH_MAX_UPLOAD_MB``: largest upload accepted (default 200)
- ``KHUTBAH_MAX_TEXT_CHARS``: longest transcript accepted (default 500000)
- ``KHUTBAH_WHISPER_MODEL``: see ``khutbah.transcribe``
"""

from __future__ import annotations

import hashlib
import importlib.util
import os
import shutil
import tempfile
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from importlib import resources

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import captions
from .match import Matcher, Quotation

AUDIO = os.environ.get("KHUTBAH_AUDIO", "1") != "0" and importlib.util.find_spec("faster_whisper") is not None
MAX_AUDIO_MIN = float(os.environ.get("KHUTBAH_MAX_AUDIO_MINUTES", "180"))
MAX_UPLOAD = int(float(os.environ.get("KHUTBAH_MAX_UPLOAD_MB", "200")) * 1024 * 1024)
MAX_TEXT = int(os.environ.get("KHUTBAH_MAX_TEXT_CHARS", "500000"))
JOB_TTL = 24 * 3600  # counted from when the job finished
HEARD_LINES = 8  # the latest lines recognised, shown while transcribing

app = FastAPI(title="khutbah", docs_url="/api/docs", redoc_url=None)
app.mount("/static", StaticFiles(directory=str(resources.files("khutbah").joinpath("static"))), name="static")
_matcher: Matcher | None = None
_matcher_lock = threading.Lock()


def matcher() -> Matcher:
    global _matcher
    with _matcher_lock:
        if _matcher is None:
            _matcher = Matcher()
        return _matcher


# --- turning results into JSON ---------------------------------------------------------


def _segments(words: list[str], found: list[Quotation]) -> list[dict]:
    """The transcript as alternating plain text and quotations, for display."""
    out, pos = [], 0
    for i, q in enumerate(found):
        if q.start > pos:
            out.append({"text": " ".join(words[pos:q.start])})
        out.append({"quote": i})
        pos = q.end
    if pos < len(words):
        out.append({"text": " ".join(words[pos:])})
    return out


def _quotes(words, found, m: Matcher, result: captions.Result | None = None) -> list[dict]:
    qs = []
    for q in found:
        d = m.describe(q, words)
        if result is not None:
            d["time"] = result.at(q)
        qs.append(d)
    return qs


def analyse(text: str) -> dict:
    """Plain transcript or SRT/WebVTT, detected from the text itself."""
    m = matcher()
    if captions.looks_like_captions(text):
        try:
            cues = captions.parse(text)
        except ValueError as e:
            raise HTTPException(422, str(e))
        return _from_cues(cues, m)
    words = text.split()
    found = m.find(text)
    return {
        "kind": "text",
        "quotations": _quotes(words, found, m),
        "segments": _segments(words, found),
        "annotated": m.annotate(text),
    }


def _from_cues(cues: list[captions.Cue], m: Matcher, kind: str = "captions") -> dict:
    r = captions.correct(cues, m)
    return {
        "kind": kind,
        "quotations": _quotes(r.words, r.quotations, m, r),
        "segments": _segments(r.words, r.quotations),
        "annotated": " ".join(c.text for c in r.cues),
        "srt": captions.to_srt(r.cues),
        "vtt": captions.to_vtt(r.cues),
        "original_srt": captions.to_srt(cues),
        "duration": cues[-1].end if cues else 0,
    }


# --- audio jobs ------------------------------------------------------------------------

_jobs: dict[str, dict] = {}
_jobs_lock = threading.Lock()
_pool = ThreadPoolExecutor(max_workers=1)  # Whisper uses every core; one recording at a time


def _sweep():
    now = time.time()
    with _jobs_lock:
        for k in [k for k, j in _jobs.items() if j["status"] in ("done", "error") and now - j.get("finished", j["created"]) > JOB_TTL]:
            del _jobs[k]


def _run(job_id: str, path: str, workdir: str):
    from .transcribe import transcribe

    job = _jobs[job_id]
    try:
        job["status"], job["began"] = "transcribing", time.time()

        def progress(f: float):
            job["progress"] = round(f, 3)

        def stage(name: str, **details):
            job["stage"] = name
            job.update(details)

        def heard(c: captions.Cue):
            job["heard"] = (job["heard"] + [[c.start, c.end, c.text]])[-HEARD_LINES:]
            job["position"] = c.end

        cues = transcribe(path, progress=progress, stage=stage, heard=heard)
        if not cues:
            raise ValueError("no speech was recognised in this recording")
        job["result"] = _from_cues(cues, matcher(), kind="audio")
        job["status"] = "done"
    except Exception as e:  # reported to the user, not raised into the pool
        job["status"], job["error"] = "error", str(e) or e.__class__.__name__
    finally:
        job["finished"] = time.time()
        shutil.rmtree(workdir, ignore_errors=True)


# --- routes ----------------------------------------------------------------------------


class TextIn(BaseModel):
    text: str


def _page() -> str:
    """index.html, with app.css and app.js stamped by content so a new build is never served stale."""
    static = resources.files("khutbah").joinpath("static")
    page = static.joinpath("index.html").read_text(encoding="utf-8")
    for name in ("app.css", "app.js"):
        stamp = hashlib.sha256(static.joinpath(name).read_bytes()).hexdigest()[:10]
        page = page.replace(f"/static/{name}", f"/static/{name}?v={stamp}")
    return page


@app.get("/", response_class=HTMLResponse)
def index():
    return HTMLResponse(_page(), headers={"Cache-Control": "no-cache"})


@app.get("/api/health")
def health():
    return {"ok": True, "audio": AUDIO, "max_audio_minutes": MAX_AUDIO_MIN, "max_upload_mb": MAX_UPLOAD // (1024 * 1024)}


@app.post("/api/analyse")
def analyse_route(body: TextIn):
    if len(body.text) > MAX_TEXT:
        raise HTTPException(413, f"transcript too long (limit {MAX_TEXT:,} characters)")
    if not body.text.strip():
        raise HTTPException(422, "the transcript is empty")
    return analyse(body.text)


@app.post("/api/audio", status_code=202)
async def audio_route(file: UploadFile = File(...)):
    if not AUDIO:
        raise HTTPException(503, "audio transcription is not enabled on this server")
    _sweep()
    with _jobs_lock:
        waiting = sum(j["status"] in ("queued", "transcribing") for j in _jobs.values())
    if waiting >= 5:
        raise HTTPException(429, "the server is busy with other recordings; try again in a few minutes")

    workdir = tempfile.mkdtemp(prefix="khutbah-")
    path = os.path.join(workdir, "upload" + os.path.splitext(file.filename or "")[1][:8])
    size = 0
    try:
        with open(path, "wb") as f:
            while chunk := await file.read(1024 * 1024):
                size += len(chunk)
                if size > MAX_UPLOAD:
                    raise HTTPException(413, f"file too large (limit {MAX_UPLOAD // (1024 * 1024)} MB)")
                f.write(chunk)
        from .transcribe import duration

        try:
            seconds = duration(path)
        except Exception:
            raise HTTPException(415, "that file isn't audio or video we can read")
        if seconds > MAX_AUDIO_MIN * 60:
            raise HTTPException(413, f"recording too long ({seconds / 60:.0f} min; limit {MAX_AUDIO_MIN:.0f} min)")
    except HTTPException:
        shutil.rmtree(workdir, ignore_errors=True)
        raise

    job_id = uuid.uuid4().hex
    with _jobs_lock:
        _jobs[job_id] = {"status": "queued", "progress": 0.0, "created": time.time(), "duration": seconds,
                         "filename": file.filename, "stage": "queued", "heard": [], "position": 0.0}
    _pool.submit(_run, job_id, path, workdir)
    return {"job": job_id, "duration": seconds}


@app.get("/api/jobs/{job_id}")
def job_route(job_id: str):
    job = _jobs.get(job_id)
    if job is None:
        raise HTTPException(404, "no such job (finished jobs are kept for a day)")
    with _jobs_lock:
        ahead = sum(1 for j in _jobs.values() if j["status"] == "queued" and j["created"] < job["created"])
    out = {k: job.get(k) for k in ("status", "progress", "duration", "filename", "error",
                                   "stage", "heard", "position", "downloaded_mb", "download_mb")}
    out["queue_position"] = ahead if job["status"] == "queued" else 0
    if job["status"] == "transcribing":
        out["elapsed"] = round(time.time() - job["began"], 1)
    if job["status"] == "done":
        out["result"] = job["result"]
    return JSONResponse(out)


def serve(host: str = "127.0.0.1", port: int = 8000):
    import uvicorn

    matcher()  # index before the first request
    uvicorn.run(app, host=host, port=port)
