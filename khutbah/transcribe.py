"""Speech recognition for a khutbah recording, with Whisper (faster-whisper).

Needs the ``audio`` extra: ``pip install 'khutbah[audio]'``. A khutbah switches
between English (or another language) and Arabic many times, so the language is
detected per segment rather than once for the whole recording. Otherwise Whisper
translates or transliterates the Arabic, and there is then nothing for the matcher
to restore.

The model is chosen with ``KHUTBAH_WHISPER_MODEL`` (default ``small``). Larger
models (``medium``, ``large-v3``) hear Qur'anic Arabic noticeably better, at the
cost of speed and memory.
"""

from __future__ import annotations

import os
import threading
import time
from typing import Callable

from .captions import Cue

DEFAULT_MODEL = os.environ.get("KHUTBAH_WHISPER_MODEL", "small")


class AudioUnavailable(RuntimeError):
    pass


# Approximate download sizes, so the first run can say how far along it is.
MODEL_MB = {"tiny": 75, "base": 145, "small": 484, "medium": 1530, "large-v2": 3090, "large-v3": 3090}

Stage = Callable[..., None]  # stage(name, **details)
_models: dict = {}
_models_lock = threading.Lock()


def _cache_dir(name: str) -> str | None:
    """Where the Hugging Face cache keeps a stock model, to measure its download."""
    if name not in MODEL_MB:
        return None
    try:
        from huggingface_hub.constants import HF_HUB_CACHE
    except ImportError:  # pragma: no cover - comes with faster-whisper
        return None
    return os.path.join(HF_HUB_CACHE, f"models--Systran--faster-whisper-{name}")


def _downloaded_mb(path: str, since: float) -> float:
    """Megabytes fetched by this download: finished files, and partial ones it is writing.

    Partial files left by an earlier, interrupted download are not resumed, so they don't count.
    """
    total = 0
    for root, _, files in os.walk(os.path.join(path, "blobs")):
        for f in files:
            try:
                st = os.stat(os.path.join(root, f))
            except OSError:
                continue
            if not f.endswith(".incomplete") or st.st_mtime >= since:
                total += st.st_size
    return total / 1_000_000


def _model(name: str, stage: Stage | None = None):
    """The Whisper model, loaded once. The first time, it is downloaded."""
    with _models_lock:
        if name in _models:
            return _models[name]
        try:
            from faster_whisper import WhisperModel
        except ImportError as e:  # pragma: no cover - depends on the install
            raise AudioUnavailable("audio needs the 'audio' extra: pip install 'khutbah[audio]'") from e
        if stage:
            stage("loading")
        try:
            model = WhisperModel(name, device="auto", compute_type="int8", local_files_only=True)
        except Exception:  # not downloaded yet
            done = threading.Event()
            cache = _cache_dir(name)
            since = time.time() - 1

            def watch():
                while not done.wait(1):
                    if stage and cache:
                        stage("downloading", downloaded_mb=round(_downloaded_mb(cache, since), 1), download_mb=MODEL_MB[name])

            if stage:
                stage("downloading", downloaded_mb=0, download_mb=MODEL_MB.get(name))
                threading.Thread(target=watch, daemon=True).start()
            try:
                model = WhisperModel(name, device="auto", compute_type="int8")
            finally:
                done.set()
        _models[name] = model
        return model


def duration(path: str) -> float:
    """Length of a recording in seconds (decodes the header only)."""
    import av  # installed with faster-whisper

    with av.open(path) as f:
        if f.duration:
            return f.duration / 1_000_000
        stream = f.streams.audio[0]
        return float(stream.duration * stream.time_base) if stream.duration else 0.0


def transcribe(
    path: str,
    model: str | None = None,
    progress: Callable[[float], None] | None = None,
    stage: Stage | None = None,
    heard: Callable[[Cue], None] | None = None,
) -> list[Cue]:
    """Cues for an audio or video file.

    As it goes, ``progress`` is called with 0..1, ``stage`` with what it is doing
    (``loading``, ``downloading``, ``preparing``, ``transcribing``), and ``heard``
    with each line as it is recognised.
    """
    whisper = _model(model or DEFAULT_MODEL, stage)
    if stage:
        stage("preparing")  # decoding, finding the speech and the first language
    segments, info = whisper.transcribe(
        path,
        multilingual=True,  # detect language per segment: the khutbah code-switches
        vad_filter=True,  # skip silence, and the hallucinations Whisper makes in it
        beam_size=5,
        # Nudge recognition towards Arabic script for Arabic speech.
        initial_prompt="بسم الله الرحمن الرحيم. In the name of Allah.",
        condition_on_previous_text=False,  # keeps one language from bleeding into the next
    )
    total = info.duration or 0
    if stage:
        stage("transcribing")
    cues: list[Cue] = []
    for s in segments:
        text = s.text.strip()
        if text:
            cues.append(Cue(round(s.start, 3), round(s.end, 3), text))
            if heard:
                heard(cues[-1])
        if progress and total:
            progress(min(1.0, s.end / total))
    if progress:
        progress(1.0)
    return cues
