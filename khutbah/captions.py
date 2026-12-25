"""Captions in, captions out: SRT and WebVTT.

A recitation rarely fits one caption. Speech recognition splits it every few
seconds, so the cues are joined into one run of words for matching, and each
quotation is written back into the cue where it begins. Cues it then empties are
folded into that cue, so the restored text stays on screen as long as it was
being recited.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, replace

from .match import Matcher, Quotation
from .quran import tokenize


@dataclass(frozen=True)
class Cue:
    start: float  # seconds
    end: float
    text: str


_TIME = re.compile(r"(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})")
_ARROW = re.compile(r"^\s*(\S+)\s+-->\s+(\S+)")
_TAG = re.compile(r"<[^>]+>")


def _seconds(stamp: str) -> float:
    m = _TIME.fullmatch(stamp.strip())
    if not m:
        raise ValueError(f"not a caption timestamp: {stamp!r}")
    h, mi, s, ms = m.groups()
    return int(h or 0) * 3600 + int(mi) * 60 + int(s) + int(ms.ljust(3, "0")) / 1000


def _stamp(t: float, sep: str) -> str:
    ms = round(t * 1000)
    h, ms = divmod(ms, 3_600_000)
    m, ms = divmod(ms, 60_000)
    s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d}{sep}{ms:03d}"


def looks_like_captions(text: str) -> bool:
    head = text.lstrip("﻿").lstrip()
    return head.startswith("WEBVTT") or bool(re.search(r"^\s*\S+\s+-->\s+\S+", text, re.M))


def parse(text: str) -> list[Cue]:
    """Cues from SRT or WebVTT. Cue numbers, settings, NOTE and STYLE blocks and tags are dropped."""
    cues: list[Cue] = []
    for block in re.split(r"\n\s*\n", text.lstrip("﻿").replace("\r\n", "\n").replace("\r", "\n")):
        lines = block.strip("\n").split("\n")
        idx = next((i for i, l in enumerate(lines) if _ARROW.match(l)), None)
        if idx is None:
            continue
        a, b = _ARROW.match(lines[idx]).groups()
        body = " ".join(_TAG.sub("", l).strip() for l in lines[idx + 1:] if l.strip())
        cues.append(Cue(_seconds(a), _seconds(b), body))
    if not cues:
        raise ValueError("no captions found (expected SRT or WebVTT)")
    return cues


def to_srt(cues: list[Cue]) -> str:
    return "\n".join(f"{i}\n{_stamp(c.start, ',')} --> {_stamp(c.end, ',')}\n{c.text}\n" for i, c in enumerate(cues, 1))


def to_vtt(cues: list[Cue]) -> str:
    return "WEBVTT\n\n" + "\n".join(f"{_stamp(c.start, '.')} --> {_stamp(c.end, '.')}\n{c.text}\n" for c in cues)


@dataclass
class Result:
    cues: list[Cue]                      # corrected
    quotations: list[Quotation]
    words: list[str]                     # the transcript as one run of words
    word_cue: list[int]                  # which original cue each word came from
    original: list[Cue]

    def at(self, q: Quotation) -> tuple[float, float]:
        """When a quotation was said, in seconds."""
        return self.original[self.word_cue[q.start]].start, self.original[self.word_cue[q.end - 1]].end


def correct(cues: list[Cue], matcher: Matcher) -> Result:
    words: list[str] = []
    word_cue: list[int] = []
    for i, c in enumerate(cues):
        for w in tokenize(c.text):
            words.append(w)
            word_cue.append(i)

    found = matcher.find(" ".join(words))
    # Per cue: the pieces of text it will hold, and how far its end time stretches.
    pieces: list[list[str]] = [[] for _ in cues]
    ends = [c.end for c in cues]
    absorbed: set[int] = set()
    pos = 0

    def keep(lo: int, hi: int):
        for k in range(lo, hi):
            pieces[word_cue[k]].append(words[k])

    for q in found:
        keep(pos, q.start)
        first, last = word_cue[q.start], word_cue[q.end - 1]
        pieces[first].append(matcher.render(q, words))
        for k in range(first + 1, last + 1):
            # A cue wholly inside the quotation disappears into the first one. The
            # last cue may carry on after the quotation ends; then it stays.
            if k < last or _cue_end_word(word_cue, k) < q.end:
                absorbed.add(k)
                ends[first] = max(ends[first], cues[k].end)
        pos = q.end
    keep(pos, len(words))

    out: list[Cue] = []
    for i, c in enumerate(cues):
        if i in absorbed:
            continue
        text = " ".join(pieces[i])
        if c.text and not text:
            continue
        out.append(replace(c, end=ends[i], text=text))
    return Result(out, found, words, word_cue, cues)


def _cue_end_word(word_cue: list[int], k: int) -> int:
    """Index of the last word belonging to cue k."""
    return len(word_cue) - 1 - word_cue[::-1].index(k)
