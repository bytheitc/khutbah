# JSON output

`python -m khutbah find <transcript> --json` prints one JSON object: a
`version` and the quotations found, in transcript order. This is the shape
caption editors, archives and other tools should read. (Before version 1 the
command printed a bare list of quotations with no version and no text; that
shape is superseded — do not build on it.)

```json
{
  "version": 1,
  "quotations": [
    {
      "start": 2,
      "end": 12,
      "said": "انا اعطيناك الكوثر فصل لربك وانحر ان شانئك هو الابتر",
      "ref": "108:1-3",
      "ambiguous": false,
      "alternatives": [],
      "partial": false,
      "confidence": 1.0,
      "simple": "إنا أعطيناك الكوثر فصل لربك وانحر إن شانئك هو الأبتر",
      "uthmani": "إِنَّآ أَعْطَيْنَٰكَ ٱلْكَوْثَرَ فَصَلِّ لِرَبِّكَ وَٱنْحَرْ إِنَّ شَانِئَكَ هُوَ ٱلْأَبْتَرُ"
    }
  ]
}
```

## Top level

| Field | Type | Meaning |
| --- | --- | --- |
| `version` | integer | The shape of this document. `1` for now. |
| `quotations` | array of objects | Every quotation found, in transcript order. Empty when none is found. |

## One quotation

| Field | Type | Meaning |
| --- | --- | --- |
| `start`, `end` | integer | The span in the transcript as whitespace-token indices, end exclusive. `transcript.split()[start:end]` is the quoted passage. |
| `said` | string | What the transcript actually says in that span — the speaker's words as recognised, garbles included. |
| `ref` | string | Where the quotation is from: `sura:aya`, `sura:first-last` for a span inside one surah, or `sura:first-sura:last` across surahs. |
| `ambiguous` | boolean | True when the same phrase fits more than one place equally well. The place in `ref` is then not a guess — it is one of the fits, and every other fit is in `alternatives`. |
| `alternatives` | array of strings | The other places that fit equally well, as refs. Empty unless `ambiguous` is true. A refrain repeated 31 times lists 30 alternatives. |
| `partial` | boolean | True when only part of an ayah was quoted. |
| `confidence` | number | 0–1, how well the transcript span matches the Qur'an text. A clean recitation is above 0.9; the matcher only reports quotations at 0.6 or above. |
| `simple` | string | The exact matched words, from the simple text — word for word, including for a partial quotation. |
| `uthmani` | string | The Uthmani text of the ayat the quotation comes from. |

## The one rule that matters

`uthmani` is the text of the whole ayat the quotation spans, not a slice of
it. For a whole-ayah quotation that is exactly the quoted text, and a caption
editor can substitute it for `said`. For a partial quotation it is the whole
ayah the words come from: the Uthmani and simple texts do not line up word
for word (Uthmani joins words the simple text keeps apart — «يا أيها» is one
Uthmani word, two simple words), so a partial span has no word-precise
Uthmani text, and substituting the whole ayah would put words in the
speaker's mouth. This is the same rule as `annotate`: a whole ayah is
replaced with the exact Uthmani text, a partial quotation keeps the speaker's
words. Use `partial` to tell the two cases apart, and `simple` when you need
the exact matched words.

## Versioning

- The `version` is bumped only when a field is removed or changes meaning.
- New fields may be added without a bump; readers should ignore fields they
  do not know.
- `version` is an integer, starting at 1. There is no version 0: the
  unversioned bare list that came before it was never a stable shape.
