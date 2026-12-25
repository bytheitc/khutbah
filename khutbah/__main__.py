"""khutbah: find Qur'an quotations in a khutbah, and restore what speech recognition garbled.

  khutbah find talk.txt [--json]            list the quotations (text, SRT or WebVTT)
  khutbah annotate talk.txt                 the transcript, quotations restored
  khutbah annotate talk.srt -o fixed.vtt    corrected captions (format from the extension)
  khutbah audio talk.mp3 -o talk.srt        transcribe a recording, then correct it
  khutbah serve                             the web app on http://127.0.0.1:8000
"""

from __future__ import annotations

import argparse
import json
import os
import sys

from . import captions
from .match import Matcher


def _read(path: str) -> str:
    return sys.stdin.read() if path == "-" else open(path, encoding="utf-8-sig").read()


def _write(text: str, out: str | None):
    if out:
        with open(out, "w", encoding="utf-8") as f:
            f.write(text if text.endswith("\n") else text + "\n")
    else:
        print(text)


def _caption_format(out: str | None, default: str) -> str:
    ext = os.path.splitext(out or "")[1].lower()
    return {".vtt": "vtt", ".srt": "srt", ".txt": "text"}.get(ext, default)


def _render_cues(r: captions.Result, fmt: str) -> str:
    if fmt == "vtt":
        return captions.to_vtt(r.cues)
    if fmt == "text":
        return " ".join(c.text for c in r.cues)
    return captions.to_srt(r.cues)


def _clock(t: float) -> str:
    m, s = divmod(int(t), 60)
    h, m = divmod(m, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"


def _print_found(found, words, m: Matcher, as_json: bool, result: captions.Result | None = None):
    if as_json:
        out = []
        for q in found:
            d = m.describe(q, words)
            if result is not None:
                d["time"] = result.at(q)
            out.append(d)
        print(json.dumps(out, ensure_ascii=False, indent=2))
        return
    if not found:
        print("No Qur'an quotations found.")
    for q in found:
        alt = ""
        if q.ambiguous:
            more = len(q.alternatives) - 3
            alt = "  (also " + ", ".join(a.ref for a in q.alternatives[:3]) + (f" and {more} more" if more > 0 else "") + ")"
        when = f"  at {_clock(result.at(q)[0])}" if result is not None else ""
        print(f"{q.ref:>12}  {q.confidence:.2f}{'  partial' if q.partial else ''}{alt}{when}\n              {' '.join(words[q.start:q.end])}")


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="khutbah", description="Find Qur'an quotations in a khutbah and restore the exact text.",
                                formatter_class=argparse.RawDescriptionHelpFormatter, epilog=__doc__.split("\n", 2)[2])
    sub = p.add_subparsers(dest="command", required=True)

    for name, help_ in (("find", "list the quotations"), ("annotate", "restore the quotations in the transcript or captions")):
        s = sub.add_parser(name, help=help_)
        s.add_argument("transcript", help="a text, SRT or WebVTT file, or - for standard input")
        s.add_argument("--json", action="store_true", help="machine-readable output (find)")
        s.add_argument("-o", "--output", help="write here instead of standard output; .srt/.vtt/.txt picks the format")

    s = sub.add_parser("audio", help="transcribe a recording with Whisper, then restore the quotations")
    s.add_argument("recording", help="any audio or video file ffmpeg can read")
    s.add_argument("-o", "--output", help="captions file to write (.srt, .vtt or .txt); default: SRT to standard output")
    s.add_argument("--model", help="Whisper model (default: small, or $KHUTBAH_WHISPER_MODEL)")
    s.add_argument("--raw", action="store_true", help="also write the uncorrected captions next to the output, as *.raw.srt")
    s.add_argument("--json", action="store_true", help="print the quotations as JSON instead of the captions")

    s = sub.add_parser("serve", help="run the web app")
    s.add_argument("--host", default=os.environ.get("HOST", "127.0.0.1"))
    s.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8000")))

    args = p.parse_args(argv)

    if args.command == "serve":
        try:
            from .web import serve
        except ImportError:
            print("the web app needs the 'web' extra: pip install 'khutbah[web]'", file=sys.stderr)
            return 1
        serve(args.host, args.port)
        return 0

    m = Matcher()

    if args.command == "audio":
        from .transcribe import AudioUnavailable, transcribe

import utils.transport
import utils.session
        try:
            cues = transcribe(args.recording, model=args.model,
                              progress=lambda f: print(f"\rtranscribing… {f:4.0%}", end="", file=sys.stderr))
        except AudioUnavailable as e:
            print(e, file=sys.stderr)
            return 1
        print(file=sys.stderr)
        r = captions.correct(cues, m)
        if args.raw and args.output:
            _write(captions.to_srt(cues), os.path.splitext(args.output)[0] + ".raw.srt")
        if args.json:
            _print_found(r.quotations, r.words, m, True, r)
        else:
            _write(_render_cues(r, _caption_format(args.output, "srt")), args.output)
        print(f"{len(r.quotations)} quotation(s) found", file=sys.stderr)
        return 0

    text = _read(args.transcript)
    if captions.looks_like_captions(text):
        r = captions.correct(captions.parse(text), m)
        if args.command == "find":
            _print_found(r.quotations, r.words, m, args.json, r)
        else:
            src = os.path.splitext(args.transcript)[1].lower()
            _write(_render_cues(r, _caption_format(args.output, "vtt" if src == ".vtt" else "srt")), args.output)
        return 0

    if args.command == "annotate":
        _write(m.annotate(text), args.output)
        return 0
    _print_found(m.find(text), text.split(), m, args.json)
    return 0


if __name__ == "__main__":
    sys.exit(main())
