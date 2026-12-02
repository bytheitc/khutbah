"""find --json produces exactly the shape docs/output.md defines."""

import io
import json
import sys

import pytest

from khutbah.__main__ import main
from khutbah.match import JSON_SCHEMA_VERSION, Matcher
from khutbah.quran import load


@pytest.fixture(scope="module")
def m():
    return Matcher()


KAWTHAR = "He recited انا اعطيناك الكوثر فصل لربك وانحر ان شانئك هو الابتر today"

EXPECTED_KEYS = {"start", "end", "said", "ref", "ambiguous", "alternatives",
                 "partial", "confidence", "simple", "uthmani"}


def test_schema_version_is_1():
    assert JSON_SCHEMA_VERSION == 1


def test_whole_ayah_quotation_has_the_exact_shape(m):
    (q,) = m.find(KAWTHAR)
    d = m.quotation_dict(q, KAWTHAR.split())
    assert set(d) == EXPECTED_KEYS
    assert d["start"] == 2 and d["end"] == 12
    assert d["said"] == "انا اعطيناك الكوثر فصل لربك وانحر ان شانئك هو الابتر"
    assert d["ref"] == "108:1-3"
    assert d["ambiguous"] is False and d["alternatives"] == []
    assert d["partial"] is False
    assert d["confidence"] == 1.0
    quran = load()
    assert d["simple"] == " ".join(quran.ayah(108, a).simple for a in (1, 2, 3))
    assert d["uthmani"] == " ".join(quran.ayah(108, a).uthmani for a in (1, 2, 3))


def test_partial_quotation_simple_is_the_span_only(m):
    # Ayat al-Kursi's opening, misheard and cut short: only part of 2:255.
    t = "Allah says الله لا اله الا هو الحي القيوما لا تاخذه ولا نوم له ما في السماوات وما في الارض subhanallah"
    (q,) = m.find(t)
    d = m.quotation_dict(q, t.split())
    assert d["ref"] == "2:255" and d["partial"] is True
    assert d["start"] == 3 and d["end"] == 20
    assert d["said"] == "لا اله الا هو الحي القيوما لا تاخذه ولا نوم له ما في السماوات وما في الارض"
    assert d["simple"].startswith("لا إله إلا هو الحي القيوم")
    # simple is the matched span, shorter than the whole ayah...
    assert len(d["simple"].split()) < len(load().ayah(2, 255).simple.split())
    # ...while uthmani is the whole ayah the words come from.
    assert d["uthmani"] == load().ayah(2, 255).uthmani


def test_ambiguous_quotation_lists_every_place(m):
    (q,) = m.find("He began بسم الله الرحمن الرحيم and said")
    d = m.quotation_dict(q, "He began بسم الله الرحمن الرحيم and said".split())
    assert d["ambiguous"] is True
    assert {d["ref"], *d["alternatives"]} == {"1:1", "27:30"}


def test_find_json_prints_a_versioned_object(m, monkeypatch, capsys):
    monkeypatch.setattr(sys, "stdin", io.StringIO(KAWTHAR))
    assert main(["find", "-", "--json"]) == 0
    out = json.loads(capsys.readouterr().out)
    assert set(out) == {"version", "quotations"}
    assert out["version"] == 1
    assert len(out["quotations"]) == 1
    assert set(out["quotations"][0]) == EXPECTED_KEYS
    assert out["quotations"][0]["ref"] == "108:1-3"


def test_find_json_with_no_quotation_is_an_empty_list(m, monkeypatch, capsys):
    monkeypatch.setattr(sys, "stdin", io.StringIO("just an English sentence"))
    assert main(["find", "-", "--json"]) == 0
    assert json.loads(capsys.readouterr().out) == {"version": 1, "quotations": []}
