"""Captions: a quotation split across cues comes back whole, in the right place and time."""

import pytest

from khutbah import captions
from khutbah.match import Matcher

SRT = """1
00:00:01,000 --> 00:00:04,000
Brothers and sisters, Allah says

2
00:00:04,000 --> 00:00:07,500
انا اعطيناك الكوثر فصل

3
00:00:07,500 --> 00:00:10,000
لربك وانحر ان شانئك هو الابتر

4
00:00:10,000 --> 00:00:12,000
So be grateful.
"""


@pytest.fixture(scope="module")
def m():
    return Matcher()


def test_parse_srt_and_vtt_agree():
    srt = captions.parse(SRT)
    vtt = captions.parse(captions.to_vtt(srt))
    assert srt == vtt
    assert srt[1].start == 4.0 and srt[1].end == 7.5
    assert captions.parse(captions.to_srt(srt)) == srt


def test_vtt_with_settings_tags_and_notes():
    vtt = "WEBVTT\n\nNOTE made by a recogniser\n\nintro\n00:01.000 --> 00:02.500 align:start\n<v Imam>Allah says</v>\n"
    (c,) = captions.parse(vtt)
    assert (c.start, c.end, c.text) == (1.0, 2.5, "Allah says")


def test_detects_captions():
    assert captions.looks_like_captions(SRT)
    assert captions.looks_like_captions("WEBVTT\n")
    assert not captions.looks_like_captions("just a transcript")


def test_a_quotation_across_cues_is_restored_into_one(m):
    r = captions.correct(captions.parse(SRT), m)
    (q,) = r.quotations
    assert q.ref == "108:1-3"
    assert r.at(q) == (4.0, 10.0)
    assert [c.text for c in r.cues][0] == "Brothers and sisters, Allah says"
    assert r.cues[1].text.startswith("﴿") and "[108:1-3]" in r.cues[1].text
    assert (r.cues[1].start, r.cues[1].end) == (4.0, 10.0)  # held on screen for the whole recitation
    assert r.cues[2].text == "So be grateful."
    assert len(r.cues) == 3


def test_a_cue_that_carries_on_after_the_quotation_is_kept(m):
    cues = [
        captions.Cue(0, 2, "He said قل هو الله"),
        captions.Cue(2, 4, "احد الله الصمد and then"),
        captions.Cue(4, 5, "he paused"),
    ]
    r = captions.correct(cues, m)
    assert r.quotations[0].ref == "112:1-2"
    assert len(r.cues) == 3
    assert r.cues[1].text == "and then"
    assert "[112:1-2]" in r.cues[0].text
