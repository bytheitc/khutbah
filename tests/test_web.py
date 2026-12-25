"""The web API, without audio (transcription is exercised by hand: it needs a model download)."""

import pytest

pytest.importorskip("fastapi")
from fastapi.testclient import TestClient  # noqa: E402

from khutbah.quran import load  # noqa: E402
from khutbah.web import app  # noqa: E402

client = TestClient(app)


def test_the_page_and_its_assets_are_served():
    assert "khutbah" in client.get("/").text
    for f in ("mark.svg", "app.css", "app.js"):
        assert client.get("/static/" + f).status_code == 200
    assert client.get("/api/health").json()["ok"]


def test_a_plain_transcript():
    r = client.post("/api/analyse", json={"text": "He recited انا اعطيناك الكوثر فصل لربك وانحر ان شانئك هو الابتر today"}).json()
    assert r["kind"] == "text"
    (q,) = r["quotations"]
    assert q["ref"] == "108:1-3" and q["restored"].startswith(load().ayah(108, 1).uthmani)
    assert [("text" in s) for s in r["segments"]] == [True, False, True]


def test_captions_come_back_corrected_with_times():
    srt = "1\n00:00:01,000 --> 00:00:03,000\nAllah says ان الله مع\n\n2\n00:00:03,000 --> 00:00:05,000\nالصابرين so be patient\n"
    r = client.post("/api/analyse", json={"text": srt}).json()
    assert r["kind"] == "captions"
    assert r["quotations"][0]["time"] == [1.0, 5.0]
    assert "[2:153" in r["srt"] and r["vtt"].startswith("WEBVTT")


def test_empty_and_oversized_input_are_refused():
    assert client.post("/api/analyse", json={"text": "   "}).status_code == 422
    assert client.post("/api/analyse", json={"text": "x" * 600_000}).status_code == 413


def test_unknown_job():
    assert client.get("/api/jobs/nope").status_code == 404


def test_a_running_job_reports_what_it_has_heard():
    import time

    from khutbah import web

    web._jobs["running"] = {"status": "transcribing", "progress": 0.25, "created": time.time(), "began": time.time() - 30,
                            "duration": 600.0, "filename": "x.m4a", "stage": "transcribing", "position": 150.0,
                            "heard": [[148.0, 150.0, "ان الله مع الصابرين"]]}
    try:
        j = client.get("/api/jobs/running").json()
    finally:
        del web._jobs["running"]
    assert j["stage"] == "transcribing" and j["position"] == 150.0
    assert j["heard"][-1][2] == "ان الله مع الصابرين" and j["elapsed"] >= 30
