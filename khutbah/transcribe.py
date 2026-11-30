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
from functools import lru_cache
from typing import Callable

from .captions import Cue

DEFAULT_MODEL = os.environ.get("KHUTBAH_WHISPER_MODEL", "small")


class AudioUnavailable(RuntimeError):
    pass


@lru_cache(maxsize=2)
def _model(name: str):
    try:
        from faster_whisper import WhisperModel
    except ImportError as e:  # pragma: no cover - depends on the install
        raise AudioUnavailable("audio needs the 'audio' extra: pip install 'khutbah[audio]'") from e
    return WhisperModel(name, device="auto", compute_type="int8")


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
) -> list[Cue]:
    """Cues for an audio or video file. ``progress`` is called with 0..1 as it goes."""
    whisper = _model(model or DEFAULT_MODEL)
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
    cues: list[Cue] = []
    for s in segments:
        text = s.text.strip()
        if text:
            cues.append(Cue(round(s.start, 3), round(s.end, 3), text))
        if progress and total:
            progress(min(1.0, s.end / total))
    if progress:
        progress(1.0)
    return cues
