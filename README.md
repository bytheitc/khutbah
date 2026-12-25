# khutbah

**Speech recognition garbles exactly the Arabic that matters in an English khutbah.** The ayat and the hadith come out as near-misses: words dropped, misheard, run together. Transcripts and captions then misquote the Qur'an, which is worse than leaving it out.

`khutbah` finds every Qur'an quotation in a transcript, even a damaged one, identifies the exact ayat, and puts back the verified text with its reference.

```
$ khutbah annotate talk.txt
… Allah says ﴿إِنَّآ أَعْطَيْنَٰكَ ٱلْكَوْثَرَ فَصَلِّ لِرَبِّكَ وَٱنْحَرْ إِنَّ شَانِئَكَ هُوَ ٱلْأَبْتَرُ﴾ [108:1-3] …
```

## How it works

1. **Seed.** Every run of three transcript words that also occurs in the Qur'an marks a candidate.
2. **Align.** Around each candidate, the transcript and the text are aligned word by word, forgiving a misheard letter or a dropped word, so recognition errors cost a little instead of ending the match.
3. **Decide.** A candidate becomes a quotation only if enough words match and the alignment is good enough. Arabic that isn't Qur'an (the salawat, a du'a) is not matched, even though it's full of Qur'anic words.
4. **Be honest.** Where a phrase occurs in more than one place (the basmala: 1:1 and 27:30; a refrain repeated 31 times in ar-Rahman) every place is reported and the quotation is marked ambiguous, never guessed.
5. **Don't put words in the speaker's mouth.** A whole ayah is replaced with the exact Uthmani text. A partial quotation keeps what was said and gets the reference.

## Use it

**On the web.** Paste a transcript or SRT/WebVTT captions, or upload a recording. You get each quotation with its reference, the restored text, a confidence, and corrected captions to download.

**From the command line.**

```sh
pip install khutbah                              # the matcher: no dependencies
khutbah find talk.txt                            # list quotations, with confidence (text, .srt or .vtt)
khutbah find talk.srt --json                     # the same, as JSON, with timestamps
khutbah annotate talk.txt                        # the transcript with quotations restored
khutbah annotate talk.srt -o fixed.vtt           # corrected captions; the extension picks the format

pip install 'khutbah[audio]'                     # adds Whisper speech recognition
khutbah audio talk.mp3 -o talk.srt --raw         # transcribe, then correct (also keeps talk.raw.srt)

pip install 'khutbah[web]'                       # adds the web app
khutbah serve                                    # http://127.0.0.1:8000
```

**In a container.** `docker build -t khutbah . && docker run -p 8000:8000 khutbah` runs the web app with audio. The Whisper model is baked into the image: `small` by default, `--build-arg WHISPER_MODEL=medium` for better Arabic at the cost of size and speed. Limits are set by environment variables (see `khutbah/web.py`).

**As a library.**

```python
from khutbah.match import Matcher
m = Matcher()                      # index once, under a second
for q in m.find(text):
    print(q.ref, q.confidence, m.restored(q))
```

## Develop

```sh
uv sync --all-extras
uv run pytest
uv run khutbah serve
```

## Status

v0.2: the matcher, captions in and out, Whisper transcription, and the web app. Whisper transcribes each segment in the language it hears, so the Arabic stays in Arabic script; small models still mishear it, and the matcher needs three exact words in a row to start a match, so a badly heard ayah can be missed. Not yet: transliterated Arabic ("innallaha ma'as sabirin"), fuzzier seeding, hadith, and an evaluation set of real khutbahs. Those are open issues, most of them part of [The First Hundred](https://bytheitc.xyz/first-hundred).

## The text

The Qur'an text is the [Tanzil](https://tanzil.net) Quran Text (Simple Clean for matching, Uthmani for display), used verbatim under its terms. Tanzil's files carry the printed basmala inside the first ayah of 112 surahs; `khutbah` holds it apart in memory, because it is an ayah in its own right only in 1:1 and 27:30. The files themselves are unchanged.
