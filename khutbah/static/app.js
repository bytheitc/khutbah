"use strict";
// khutbah v2 · one page, hash routes. Results live on this device for a day.

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const main = $("#main");
const DAY = 864e5;

let health = { audio: false, max_audio_minutes: 180, max_upload_mb: 200 };
let markSvg = "";
const media = new Map();   // lecture id → object URL of its audio, this session only
const uploads = new Map(); // lecture id → { loaded, total }
let rec = null;            // the recording in progress, if any

const SURAH = "Al-Fatihah|Al-Baqarah|Al-'Imran|An-Nisa'|Al-Ma'idah|Al-An'am|Al-A'raf|Al-Anfal|At-Tawbah|Yunus|Hud|Yusuf|Ar-Ra'd|Ibrahim|Al-Hijr|An-Nahl|Al-Isra'|Al-Kahf|Maryam|Ta-Ha|Al-Anbiya'|Al-Hajj|Al-Mu'minun|An-Nur|Al-Furqan|Ash-Shu'ara'|An-Naml|Al-Qasas|Al-'Ankabut|Ar-Rum|Luqman|As-Sajdah|Al-Ahzab|Saba'|Fatir|Ya-Sin|As-Saffat|Sad|Az-Zumar|Ghafir|Fussilat|Ash-Shura|Az-Zukhruf|Ad-Dukhan|Al-Jathiyah|Al-Ahqaf|Muhammad|Al-Fath|Al-Hujurat|Qaf|Adh-Dhariyat|At-Tur|An-Najm|Al-Qamar|Ar-Rahman|Al-Waqi'ah|Al-Hadid|Al-Mujadilah|Al-Hashr|Al-Mumtahanah|As-Saff|Al-Jumu'ah|Al-Munafiqun|At-Taghabun|At-Talaq|At-Tahrim|Al-Mulk|Al-Qalam|Al-Haqqah|Al-Ma'arij|Nuh|Al-Jinn|Al-Muzzammil|Al-Muddaththir|Al-Qiyamah|Al-Insan|Al-Mursalat|An-Naba'|An-Nazi'at|'Abasa|At-Takwir|Al-Infitar|Al-Mutaffifin|Al-Inshiqaq|Al-Buruj|At-Tariq|Al-A'la|Al-Ghashiyah|Al-Fajr|Al-Balad|Ash-Shams|Al-Layl|Ad-Duha|Ash-Sharh|At-Tin|Al-'Alaq|Al-Qadr|Al-Bayyinah|Az-Zalzalah|Al-'Adiyat|Al-Qari'ah|At-Takathur|Al-'Asr|Al-Humazah|Al-Fil|Quraysh|Al-Ma'un|Al-Kawthar|Al-Kafirun|An-Nasr|Al-Masad|Al-Ikhlas|Al-Falaq|An-Nas".split("|");
const surahOf = ref => SURAH[parseInt(ref, 10) - 1] || "";
const ayatOf = ref => ref.includes(":") ? ref.slice(ref.indexOf(":") + 1) : "";
const quranLink = ref => {
  const m = ref.match(/^(\d+):(\d+)(?:-(?:(\d+):)?(\d+))?$/);
  if (!m) return "https://quran.com";
  const [, s, a, s2, a2] = m;
  return `https://quran.com/${s}/${a}${a2 && !s2 ? "-" + a2 : ""}`;
};
const pad = n => String(n).padStart(2, "0");
const tc = t => { t = Math.max(0, Math.floor(t || 0)); const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = t % 60; return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`; };
const longClock = t => { t = Math.max(0, Math.floor(t || 0)); return `${pad(Math.floor(t / 3600))}:${pad(Math.floor(t / 60) % 60)}:${pad(t % 60)}`; };
const WORDS = "no one two three four five six seven eight nine ten eleven twelve".split(" ");
const count = (n, one, many) => `${n <= 12 ? WORDS[n] : n} ${n === 1 ? one : many}`;
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const when = ts => new Date(ts).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const uid = () => Math.random().toString(36).slice(2, 10);

function toast(text) {
  const t = $("#toast"); t.textContent = text; t.classList.add("show");
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove("show"), 1800);
}
const copy = (text, msg = "Copied") => navigator.clipboard.writeText(text).then(() => toast(msg), () => toast("Couldn't copy"));
function download(name, text, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: type + ";charset=utf-8" }));
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function api(path, opts) {
  const r = await fetch(path, opts);
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(typeof body.detail === "string" ? body.detail : `the server answered ${r.status}`), { status: r.status });
  return body;
}

// --- lectures, kept in this browser -------------------------------------------------------

const KEY = "khutbah.lectures";
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } };
function write(list) {
  for (;;) {
    try { localStorage.setItem(KEY, JSON.stringify(list)); return; }
    catch { if (!list.length) return; list.pop(); } // full: drop the oldest
  }
}
const expiry = l => (l.finished || l.created) + DAY;
function lectures() {
  const all = read(), live = all.filter(l => expiry(l) > Date.now());
  if (live.length !== all.length) write(live);
  return live;
}
const getL = id => lectures().find(l => l.id === id);
const putL = l => write([l, ...lectures().filter(x => x.id !== l.id)]);
const delL = id => write(lectures().filter(x => x.id !== id));
const working = l => ["uploading", "queued", "transcribing"].includes(l.status);

async function refresh(l) {
  if (!l.job || !["queued", "transcribing"].includes(l.status)) return l;
  try {
    const j = await api("/api/jobs/" + l.job);
    if (j.stage === "transcribing" && l.stage !== "transcribing") Object.assign(l, { tStart: Date.now(), p0: j.progress || 0 });
    if (j.stage === "downloading") {
      const s = (l.dl || []).concat([[Date.now(), j.downloaded_mb || 0]]).filter(([t]) => Date.now() - t < 20000);
      l.dl = s;
      l.rate = s.length > 2 && s[s.length - 1][0] - s[0][0] > 4000 ? (s[s.length - 1][1] - s[0][1]) / ((s[s.length - 1][0] - s[0][0]) / 1000) : null;
    }
    Object.assign(l, { status: j.status, progress: j.progress || 0, queue: j.queue_position, stage: j.stage, heard: j.heard || [],
      position: j.position || 0, downloaded_mb: j.downloaded_mb, download_mb: j.download_mb, elapsed: j.elapsed, seen: Date.now() });
    if (j.status === "done") Object.assign(l, { result: j.result, finished: Date.now(), duration: j.result.duration || l.duration, heard: [] });
    if (j.status === "error") Object.assign(l, { error: j.error, finished: Date.now() });
  } catch (e) {
    if (e.status === 404) Object.assign(l, { status: "error", error: "The server no longer has this recording.", finished: Date.now() });
  }
  if (getL(l.id)) putL(l);
  return l;
}

// --- shared pieces ------------------------------------------------------------------------

function rng(seed) {
  let h = 2166136261;
  for (const c of String(seed)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return (h >>> 0) % 10000 / 10000; };
}
// A drawn waveform (not the real audio): bars in the spans of ayat are brass.
function wave({ seed = "khutbah", bars = 120, spans = [], pins = [], playhead = null, h = 110, axis = null, dim = false } = {}) {
  const r = rng(seed), W = bars * 10;
  let s = "";
  for (let i = 0; i < bars; i++) {
    const x = (i + .5) / bars;
    const env = .3 + .7 * Math.abs(Math.sin(x * 11 + r() * .5)) * (.55 + .45 * r());
    const bh = Math.max(6, env * h * (.5 + .5 * r()));
    const on = spans.some(([a, b]) => x >= a && x <= b);
    s += `<rect x="${i * 10 + 2}" y="${((h - bh) / 2).toFixed(1)}" width="6" height="${bh.toFixed(1)}" rx="3" style="fill:var(${on ? "--ayah" : "--muted"});opacity:${on ? 1 : dim ? .22 : .42}"/>`;
  }
  if (playhead != null) s += `<rect x="${(playhead * W).toFixed(1)}" y="0" width="4" height="${h}" style="fill:var(--onair)"/>`;
  const p = pins.length ? `<div class="pins">${pins.map(p => `<a class="marker" href="${p.href}" style="left:${Math.min(p.x * 100, 90).toFixed(2)}%">${esc(p.label)}</a>`).join("")}</div>` : "";
  return `<div class="wave ${pins.length ? "has-pins" : ""}" style="--h:${h}px">${p}<svg viewBox="0 0 ${W} ${h}" preserveAspectRatio="none" aria-hidden="true">${s}</svg>${axis ? `<div class="axis">${axis.map(a => `<span>${a}</span>`).join("")}</div>` : ""}</div>`;
}
const axisFor = d => [0, .25, .5, .75, 1].map(f => tc(d * f));
const mini = seed => { const r = rng(seed); return `<span class="mini" aria-hidden="true">${Array.from({ length: 9 }, () => `<i style="height:${6 + Math.round(r() * 22)}px"></i>`).join("")}</span>`; };
const meter = c => { const on = Math.round(c * 12); return `<span class="meter" title="How closely what was said matches the text"><span class="bars">${Array.from({ length: 12 }, (_, i) => `<i class="${i < on ? "on" : ""}" style="height:${6 + i}px"></i>`).join("")}</span>${Math.round(c * 100)}%</span>`; };
const marker = (q, href) => `<${href ? `a href="${href}"` : "span"} class="marker">${esc(q.ref)}${q.time ? ` <span class="t">${tc(q.time[0])}</span>` : ""}</${href ? "a" : "span"}>`;
const icon = {
  upload: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V3m0 0L7 8m5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/></svg>`,
  text: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 6h16M4 11h16M4 16h10M4 21h7"/></svg>`,
  play: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z"/></svg>`,
  pause: `<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4.5" width="4" height="15" rx="1"/><rect x="14" y="4.5" width="4" height="15" rx="1"/></svg>`,
  bin: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>`,
};
const lectureHref = l => working(l) || l.status === "error" ? "#/job/" + l.id : "#/l/" + l.id;

function render(html) {
  main.innerHTML = html;
  for (const m of $$(".mark")) if (!m.innerHTML) m.innerHTML = markSvg;
}

// --- 01 home ------------------------------------------------------------------------------

function home() {
  const off = !health.audio;
  const offNote = `<span class="tag">Not enabled on this server</span>`;
  const sample = { seed: "home", bars: 150, spans: [[.08, .14], [.33, .37], [.52, .6], [.78, .82]],
    pins: [["108:1-3", "04:12", .08], ["2:153", "11:40", .33], ["1:1", "17:05", .52], ["2:255", "23:30", .78]].map(([r, t, x]) => ({ label: `${r} · ${t}`, x, href: "#/how" })) };
  render(`<div class="page wrap stack" style="--gap:64px">
    <section class="hero">
      <div class="stack" style="--gap:24px">
        <div class="eyebrow"><span class="onair soft">For every khutbah, dars and lecture</span></div>
        <h1 class="broadcast">Every ayah,<br>on the record.</h1>
        <p class="voice" style="max-width:42ch">Record the khutbah, upload a lecture, or paste a transcript. Khutbah finds every quotation from the Qur’an, stamps it with the time, and restores the exact text.</p>
      </div>
      <span class="mark mark-big" aria-hidden="true"></span>
    </section>
    <section class="cols cols-3 starts" aria-label="Start">
      <div class="card">
        <div class="row between"><span class="rec-mini" aria-hidden="true"></span><span class="n">01</span></div>
        <h2 class="heading">Record live</h2>
        <p>In the masjid, on your phone. Up to ${Math.round(health.max_audio_minutes / 60)} hours. Stop when it ends and the quotations follow.</p>
        ${off ? offNote : `<a class="btn record" href="#/record">Start recording</a>`}
      </div>
      <div class="card">
        <div class="row between"><span class="ico">${icon.upload}</span><span class="n">02</span></div>
        <h2 class="heading">Upload a recording</h2>
        <p>MP3, M4A, WAV, or a video. Up to ${health.max_audio_minutes} minutes and ${health.max_upload_mb} MB.</p>
        ${off ? offNote : `<button class="btn" data-pick>Choose a file</button>`}
      </div>
      <div class="card">
        <div class="row between"><span class="ico">${icon.text}</span><span class="n">03</span></div>
        <h2 class="heading">Paste a transcript</h2>
        <p>Plain text, or SRT and VTT captions from YouTube or your editor.</p>
        <a class="btn" href="#/paste">Paste text</a>
      </div>
    </section>
    <section class="stack hide-phone" style="--gap:12px" aria-label="Example">
      ${wave(sample)}
      <p class="mono muted">An example: four ayat found in a 34-minute khutbah</p>
    </section>
    <section class="steps cols cols-4">
      <div><span class="n">01</span><h3>Seed</h3><p>Every run of three words that also occurs in the Qur’an marks a candidate.</p></div>
      <div><span class="n">02</span><h3>Align</h3><p>The words around it are lined up with the text, forgiving a misheard letter or a dropped word.</p></div>
      <div><span class="n">03</span><h3>Decide</h3><p>Only close matches count. Salawat and du‘a are left alone.</p></div>
      <div><span class="n">04</span><h3>Be honest</h3><p>A phrase found in several places is shown in all of them. Partial quotes keep the speaker’s words.</p></div>
    </section>
    <p><a class="btn" href="#/how">How it works</a></p>
  </div>`);
}

// --- uploading ----------------------------------------------------------------------------

function pickAudio() { const p = $("#pick-audio"); p.value = ""; p.click(); }
$("#pick-audio").addEventListener("change", e => { const f = e.target.files[0]; if (f) startUpload(f); });

function audioLength(file) {
  return new Promise(res => {
    const a = document.createElement("audio"), url = URL.createObjectURL(file);
    const done = d => { URL.revokeObjectURL(url); res(Number.isFinite(d) ? d : null); };
    a.preload = "metadata"; a.onloadedmetadata = () => done(a.duration); a.onerror = () => done(null);
    setTimeout(() => done(null), 4000); a.src = url;
  });
}

async function startUpload(file, { title, source = "upload" } = {}) {
  if (!health.audio) return toast("Audio isn't enabled on this server");
  const id = uid();
  const l = { id, kind: "audio", source, title: title || file.name.replace(/\.[^.]+$/, ""), filename: file.name, created: Date.now(), status: "uploading", progress: 0 };
  if (file.size > health.max_upload_mb * 1048576) Object.assign(l, { status: "error", code: 413, error: `That file is larger than ${health.max_upload_mb} MB.`, finished: Date.now() });
  else if (source === "upload") {
    const d = await audioLength(file);
    if (d) l.duration = d;
    if (d && d > health.max_audio_minutes * 60) Object.assign(l, { status: "error", code: 413, tooLong: true, finished: Date.now() });
  }
  putL(l);
  location.hash = "#/job/" + id;
  if (l.status === "error") return;
  media.set(id, URL.createObjectURL(file));
  uploads.set(id, { loaded: 0, total: file.size });
  const form = new FormData(); form.append("file", file, file.name);
  const xhr = new XMLHttpRequest();
  xhr.open("POST", "/api/audio");
  xhr.upload.onprogress = e => e.lengthComputable && uploads.set(id, { loaded: e.loaded, total: e.total });
  xhr.onload = () => {
    uploads.delete(id);
    let body = {}; try { body = JSON.parse(xhr.responseText); } catch {}
    const cur = getL(id); if (!cur) return;
    if (xhr.status === 202) Object.assign(cur, { job: body.job, duration: body.duration || cur.duration, status: "queued" });
    else Object.assign(cur, { status: "error", code: xhr.status, error: body.detail || "The upload failed.", tooLong: xhr.status === 413 && /too long/.test(body.detail || ""), finished: Date.now() });
    putL(cur);
  };
  xhr.onerror = () => { uploads.delete(id); const cur = getL(id); if (cur) putL(Object.assign(cur, { status: "error", error: "The upload failed. Check your connection and try again.", finished: Date.now() })); };
  xhr.send(form);
}

// --- 02 record ----------------------------------------------------------------------------

async function startRecording(title) {
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true } }); }
  catch (e) { toast(e.name === "NotAllowedError" ? "Microphone access was refused" : "No microphone found"); return; }
  const mr = new MediaRecorder(stream);
  const ctx = new AudioContext(), analyser = ctx.createAnalyser();
  analyser.fftSize = 1024; ctx.createMediaStreamSource(stream).connect(analyser);
  rec = { mr, stream, ctx, analyser, chunks: [], title, started: Date.now(), banked: 0, since: Date.now(), paused: false, levels: [], wake: null };
  mr.ondataavailable = e => e.data.size && rec.chunks.push(e.data);
  mr.start(1000);
  try { rec.wake = await navigator.wakeLock?.request("screen"); } catch {}
  addEventListener("beforeunload", guard);
  route();
}
const guard = e => { e.preventDefault(); e.returnValue = ""; };
const elapsed = () => rec ? rec.banked + (rec.paused ? 0 : (Date.now() - rec.since) / 1000) : 0;
function pauseRecording() {
  if (!rec) return;
  if (rec.paused) { rec.mr.resume(); rec.since = Date.now(); rec.paused = false; }
  else { rec.mr.pause(); rec.banked = elapsed(); rec.paused = true; }
  route();
}
function stopRecording() {
  if (!rec) return;
  const r = rec;
  r.mr.onstop = () => {
    const type = r.mr.mimeType || "audio/webm";
    const ext = type.includes("mp4") ? ".m4a" : type.includes("ogg") ? ".ogg" : ".webm";
    const file = new File(r.chunks, "recording" + ext, { type });
    startUpload(file, { title: r.title || "Recording · " + when(r.started), source: "record" });
  };
  r.mr.stop(); r.stream.getTracks().forEach(t => t.stop()); r.ctx.close(); r.wake?.release?.();
  removeEventListener("beforeunload", guard);
  rec = null;
}

function record() {
  if (!health.audio) return notice("Recording isn't enabled here", "This server can't transcribe audio. You can still paste a transcript or captions.", `<a class="btn primary" href="#/paste">Paste a transcript</a>`);
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return notice("This browser can't record", "Try Safari or Chrome on your phone, or record with your phone’s voice memo app and upload the file.", `<button class="btn primary" data-pick>Upload a recording</button>`);
  const max = health.max_audio_minutes * 60;
  if (!rec) {
    render(`<div class="page wrap side">
      <section class="stack" style="--gap:28px">
        <div class="eyebrow"><span class="onair soft">Ready</span><span class="tag">Up to ${longClock(max)}</span></div>
        <div class="clock" aria-label="Not recording">00:00:00</div>
        ${wave({ seed: "idle", bars: 140, h: 90, dim: true })}
        <label class="field"><span class="mono muted">Title (optional)</span><input id="rec-title" placeholder="Jumu‘ah · Masjid al-Noor" maxlength="120"></label>
        <div class="row" style="gap:24px"><button class="recbtn" id="rec-go" aria-label="Start recording"></button>
          <div><b class="heading">Tap to record</b><p class="muted small" style="margin:4px 0 0">The ayat are found when you stop.</p></div></div>
      </section>
      <aside class="card stack sticky" style="padding:24px;--gap:14px">
        <h2 class="heading">Before you start</h2>
        <ul class="tips">
          <li>Sit near a speaker, not the back wall.</li>
          <li>Keep this tab open. The screen stays on while recording.</li>
          <li>Recordings stay on your phone until you stop; then they’re sent to be transcribed.</li>
          <li>The result is kept for a day, then deleted.</li>
        </ul>
      </aside>
    </div>`);
    $("#rec-go").onclick = () => startRecording($("#rec-title").value.trim());
    return;
  }
  render(`<div class="page wrap stack" style="--gap:28px">
    <div class="eyebrow">${rec.paused ? `<span class="onair paused">Paused</span>` : `<span class="onair">On air</span>`}<span class="tag">${esc(rec.title || "Untitled")}</span><span class="tag">Started ${new Date(rec.started).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span></div>
    <div class="row" style="align-items:flex-end;gap:20px"><div class="clock" id="clock">${longClock(elapsed())}</div><span class="voice hide-phone">of up to ${longClock(max)}</span></div>
    <div class="live"><canvas id="live" aria-hidden="true"></canvas></div>
    <div class="row" style="gap:20px">
      <button class="recbtn on" id="rec-stop" aria-label="Stop and find the ayat"></button>
      <div class="grow"><b class="heading">Recording the khutbah</b><p class="muted small" style="margin:4px 0 0">Tap to stop. The recording is sent to be transcribed, and the ayat appear in a few minutes.</p></div>
      <button class="btn" id="rec-pause">${rec.paused ? "Resume" : "Pause"}</button>
    </div>
  </div>`);
  $("#rec-stop").onclick = stopRecording;
  $("#rec-pause").onclick = pauseRecording;
  const canvas = $("#live"), g = canvas.getContext("2d"), buf = new Uint8Array(rec.analyser.fftSize);
  let raf, last = 0;
  const color = n => getComputedStyle(document.body).getPropertyValue(n).trim();
  const frame = t => {
    raf = requestAnimationFrame(frame);
    if (!rec) return;
    const secs = elapsed();
    $("#clock").textContent = longClock(secs);
    if (secs >= max) { stopRecording(); return; }
    if (t - last < 60) return; last = t;
    if (!rec.paused) {
      rec.analyser.getByteTimeDomainData(buf);
      let sum = 0; for (const v of buf) sum += (v - 128) ** 2;
      rec.levels.push(Math.min(1, Math.sqrt(sum / buf.length) / 40));
      if (rec.levels.length > 400) rec.levels.shift();
    }
    const w = canvas.clientWidth, h = canvas.clientHeight, dpr = devicePixelRatio || 1;
    if (canvas.width !== w * dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    const n = Math.floor(w / 9), lv = rec.levels.slice(-n);
    g.fillStyle = color(rec.paused ? "--muted" : "--ayah");
    lv.forEach((v, i) => { const bh = Math.max(4, v * h); g.beginPath(); g.roundRect(w - (lv.length - i) * 9, (h - bh) / 2, 5, bh, 3); g.fill(); });
    g.fillStyle = color("--onair"); g.fillRect(w - 3, 0, 3, h);
  };
  raf = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(raf);
}

// --- 03 transcribing ----------------------------------------------------------------------

// What the transcriber is doing, as the page shows it: [step, big number, sentence].
function jobState(l, up) {
  const ago = l.elapsed != null ? l.elapsed + (Date.now() - (l.seen || Date.now())) / 1000 : 0;
  const pctOf = f => Math.floor(Math.min(1, f) * 100) + "%";
  if (l.status === "uploading") return [0, pctOf(up ? up.loaded / up.total : 0), up ? `Uploading: ${(up.loaded / 1e6).toFixed(0)} of ${(up.total / 1e6).toFixed(0)} MB.` : "The upload stopped when the page closed."];
  if (l.status === "queued") return [1, "…", l.queue ? `Waiting: ${count(l.queue, "recording is", "recordings are")} ahead of this one.` : "Starting the transcriber."];
  if (l.stage === "downloading") {
    const got = l.downloaded_mb || 0, of = l.download_mb ? ` of about ${l.download_mb}` : "";
    const r = l.rate, left = r > 0 && l.download_mb ? (l.download_mb - got) / r : null;
    const speed = r == null ? "" : r < .05 ? " The connection has stalled." : ` ${r < 1 ? Math.round(r * 1000) + " KB" : r.toFixed(1) + " MB"}/s` + (left != null ? `, about ${left < 90 ? "a minute" : left < 5400 ? Math.ceil(left / 60) + " minutes" : Math.round(left / 3600) + " hours"} left.` : ".");
    return [1, l.download_mb ? pctOf(got / l.download_mb) : "…", `Downloading the speech model, the first time only: ${Math.round(got)}${of} MB.${speed}`];
  }
  if (l.stage === "loading" || !l.stage) return [1, "…", "Loading the speech model."];
  if (l.stage === "preparing") return [1, "…", `Finding the speech in the recording. Working for ${tc(ago)}.`];
  const p = l.progress || 0, secs = l.tStart ? (Date.now() - l.tStart) / 1000 : 0, done = p - (l.p0 || 0);
  const left = done > .03 && secs > 5 ? secs / done * (1 - p) : null;
  return [2, pctOf(p), "Transcribing with Whisper." + (left != null ? ` About ${left < 90 ? "a minute" : Math.ceil(left / 60) + " minutes"} left.` : "")];
}

function job(id) {
  let l = getL(id);
  if (!l) return expired();
  if (l.status === "done") { location.replace("#/l/" + id); return; }
  if (l.status === "error") return l.tooLong ? tooLong(l) : failed(l);
  const STEPS = ["Upload", "Prepare", "Transcribe", "Find the ayat"];
  render(`<div class="page wrap stack" style="--gap:28px">
    <div class="eyebrow"><span class="tag">${l.source === "record" ? "Recording" : "Upload"}</span><span class="tag" id="j-dur"></span><span class="tag" id="j-time" hidden></span></div>
    <h1 class="display" style="font-size:clamp(28px,4vw,44px);overflow-wrap:anywhere">${esc(l.title)}</h1>
    <div class="row" style="align-items:flex-end;gap:28px"><div class="pct" id="j-pct">0%</div><p class="voice" id="j-label" style="max-width:30ch" aria-live="polite"></p></div>
    <div id="j-wave"></div>
    <div class="stepper" id="j-steps"></div>
    <section class="card heard-box" id="j-heard" hidden aria-label="Heard so far">
      <div class="row between"><span class="mono muted"><span class="live-dot" aria-hidden="true"></span>Heard so far</span><span class="mono muted" id="j-pos"></span></div>
      <div class="heard-lines" id="j-lines"></div>
    </section>
    <div class="card row" style="padding:20px 24px">
      <p class="grow small muted" style="margin:0">You can leave this page and it keeps going. Find it under Lectures, on this device. ${l.status === "uploading" ? "Keep this tab open until the upload finishes." : ""}</p>
      <a class="btn" href="#/lectures">Your lectures</a>
    </div>
  </div>`);
  let t, clock, dead = false, lastLines = "";
  const draw = () => {
    const [step, big, label] = jobState(l, uploads.get(id));
    const pos = l.position || 0;
    $("#j-pct").textContent = big;
    $("#j-pct").classList.toggle("waiting", big === "…");
    $("#j-label").textContent = label;
    $("#j-dur").textContent = l.duration ? tc(l.duration) : l.filename || "";
    $("#j-dur").hidden = !$("#j-dur").textContent;
    const ago = l.elapsed != null ? l.elapsed + (Date.now() - (l.seen || Date.now())) / 1000 : null;
    $("#j-time").hidden = ago == null; if (ago != null) $("#j-time").textContent = "Working " + tc(ago);
    $("#j-wave").innerHTML = wave({ seed: id, bars: 140, h: 100, dim: true, spans: l.duration && pos ? [[0, pos / l.duration]] : [],
      playhead: step === 2 && l.duration ? Math.min(1, pos / l.duration) : null, axis: l.duration ? axisFor(l.duration) : null });
    $("#j-steps").innerHTML = STEPS.map((s, i) => `<div class="${i < step ? "done" : i === step ? "now" : "next"}"><b>${i + 1} ${s}</b><span>${i < step ? "Done" : i === step ? (i === 0 ? big : i === 2 && l.duration ? `${tc(pos)} of ${tc(l.duration)}` : "In progress") : "Waiting"}</span></div>`).join("");
    const lines = l.heard || [];
    $("#j-heard").hidden = !lines.length && step < 2;
    $("#j-pos").textContent = l.duration ? `${tc(pos)} of ${tc(l.duration)}` : "";
    const html = lines.length ? lines.map(([a, , text]) => `<p><span class="tc">${tc(a)}</span><span>${isolateArabic(esc(text))}</span></p>`).join("")
      : `<p class="muted"><span class="tc"></span><span>Listening for the first words…</span></p>`;
    if (html !== lastLines) { $("#j-lines").innerHTML = html; lastLines = html; }
  };
  const tick = async () => {
    if (dead) return;
    l = getL(id);
    if (!l) return expired();
    await refresh(l);
    if (dead) return;
    if (l.status === "done") return location.replace("#/l/" + id);
    if (l.status === "error") return route();
    draw();
    t = setTimeout(tick, l.status === "uploading" ? 300 : 1500);
  };
  draw(); tick();
  clock = setInterval(() => !dead && l.status === "transcribing" && draw(), 1000); // keep the elapsed time moving between polls
  return () => { dead = true; clearTimeout(t); clearInterval(clock); };
}

// --- 04 paste -----------------------------------------------------------------------------

const EXAMPLE = `Brothers and sisters, at the beginning of this khutbah I remind you of what Allah says: انا اعطيناك الكوثر فصل لربك وانحر ان شانئك هو الابتر. Abundance is from Him, so turn to Him in prayer.

And when hardship comes, remember that ان الله مع الصابرين, Allah is with the patient. He began His book with بسم الله الرحمن الرحيم, and He tells us in Ayat al-Kursi الله لا اله الا هو الحي القيوما لا تاخذه ولا نوم له ما في السماوات وما في الارض.

اللهم صل على محمد وعلى ال محمد. May Allah accept from us.`;
const looksLikeCaptions = s => /^WEBVTT/.test(s.trim()) || /\d\d:\d\d[:.,]\d\d[.,]\d{3}\s*-->/.test(s) || /\d\d:\d\d[.,]\d{3}\s*-->/.test(s);

function paste() {
  render(`<div class="page wrap side">
    <section class="stack" style="--gap:24px">
      <div class="seg hide-phone"><a href="#/record">Record</a><button data-pick>Upload</button><a href="#/paste" aria-current="page">Paste</a></div>
      <h1 class="display">Paste a transcript</h1>
      <p class="voice">Text, or SRT and VTT captions. The Arabic must be in Arabic script.</p>
      <div class="card editor">
        <div class="bar"><span class="tag" id="p-kind">Plain text</span><span class="grow"></span><span class="mono muted" id="p-count">0 words</span></div>
        <textarea id="p-text" spellcheck="false" aria-label="Transcript or captions" placeholder="…and Allah says ان الله مع الصابرين, so be patient."></textarea>
        <div class="actions"><button class="btn primary" id="p-go">Find the ayat</button><button class="btn" id="p-file">Open a file</button><span class="grow"></span><button class="btn" id="p-ex" style="border-color:transparent">Try the example</button></div>
      </div>
      <div id="p-msg"></div>
    </section>
    <aside class="stack sticky" style="--gap:16px">
      <div class="card stack" style="padding:22px;--gap:10px">
        <span class="mono muted">What works</span>
        <div><b>Plain text</b><p class="small muted" style="margin:2px 0 0">Any length, up to half a million characters.</p></div>
        <div><b>SRT · VTT</b><p class="small muted" style="margin:2px 0 0">Captions keep their times, and come back corrected.</p></div>
        <div><b>Mixed script</b><p class="small muted" style="margin:2px 0 0">English with Arabic quotations, as it was spoken.</p></div>
      </div>
      <div class="wash stack" style="padding:22px;--gap:6px">
        <p class="voice" style="color:var(--text)">No transcript to hand?</p>
        <p class="small muted" style="margin:0">Transliterated Arabic (“innallaha ma‘as sabirin”) isn’t recognised yet.</p>
      </div>
    </aside>
  </div>`);
  const ta = $("#p-text");
  const sync = () => {
    $("#p-kind").textContent = looksLikeCaptions(ta.value) ? "Captions" : "Plain text";
    const n = ta.value.trim() ? ta.value.trim().split(/\s+/).length : 0;
    $("#p-count").textContent = n.toLocaleString() + (n === 1 ? " word" : " words");
  };
  ta.oninput = sync;
  ta.onkeydown = e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) go(); };
  $("#p-ex").onclick = () => { ta.value = EXAMPLE; sync(); go(); };
  $("#p-file").onclick = () => { const p = $("#pick-text"); p.value = ""; p.click(); };
  $("#pick-text").onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    if (f.size > 5e6) return msg("That file is too large for a transcript.");
    ta.value = await f.text(); ta.dataset.name = f.name.replace(/\.[^.]+$/, ""); sync(); go();
  };
  const msg = text => { $("#p-msg").innerHTML = text ? `<div class="msg error">${esc(text)}</div>` : ""; };
  async function go() {
    const text = ta.value; msg();
    if (!text.trim()) return msg("Paste a transcript or captions first, or try the example.");
    const b = $("#p-go"); b.disabled = true; b.innerHTML = '<span class="spin"></span> Finding';
    try {
      const result = await api("/api/analyse", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
      const id = uid(), now = Date.now();
      const title = ta.dataset.name || (text === EXAMPLE ? "Example khutbah" : "Pasted " + (result.kind === "captions" ? "captions" : "transcript") + " · " + when(now));
      putL({ id, kind: result.kind, source: "paste", title, created: now, finished: now, status: "done", duration: result.duration || null, result });
      location.hash = "#/l/" + id;
    } catch (e) { msg("Couldn't read that: " + e.message); b.disabled = false; b.textContent = "Find the ayat"; }
  }
  ta.focus();
}

// --- 05 lecture ---------------------------------------------------------------------------

function lectureOr(id) {
  const l = getL(id);
  if (!l) { expired(); return null; }
  if (l.status !== "done") { location.replace("#/job/" + id); return null; }
  return l;
}
function summary(l) {
  const qs = l.result.quotations, part = qs.filter(q => q.partial).length, whole = qs.length - part;
  const mins = l.duration ? ` in ${Math.max(1, Math.round(l.duration / 60))} minutes` : "";
  const bits = [whole && count(whole, "whole", "whole"), part && count(part, "partial", "partial")].filter(Boolean);
  return `${cap(count(qs.length, "ayah", "ayat"))}${mins}.${bits.length > 1 ? " " + cap(bits.join(", ")) + "." : qs.length && !part ? " All whole." : qs.length && !whole ? " All partial." : ""}`;
}
function head(l, active) {
  const d = l.result, timed = d.kind !== "text";
  const kind = { audio: l.source === "record" ? "Recording" : "Upload", captions: "Captions", text: "Transcript" }[d.kind] || "Lecture";
  return `<div class="row between" style="align-items:flex-end;gap:24px">
    <div class="stack" style="--gap:14px;min-width:0">
      <div class="eyebrow"><span class="tag">${kind}</span><span class="tag">${esc(when(l.created))}</span>${l.duration ? `<span class="tag">${tc(l.duration)}</span>` : ""}<span class="tag">Deleted ${esc(leftText(l))}</span></div>
      <h1 class="display" style="overflow-wrap:anywhere">${esc(l.title)}</h1>
      <p class="voice">${esc(summary(l))}</p>
    </div>
    <div class="row">
      <button class="btn primary" data-act="copy">Copy restored text</button>
      ${timed ? `<button class="btn" data-act="srt">.srt</button><button class="btn" data-act="vtt">.vtt</button>` : `<button class="btn" data-act="txt">.txt</button>`}
      <button class="btn" data-act="json">.json</button>
    </div>
  </div>
  <nav class="seg" aria-label="View"><a href="#/l/${l.id}" ${active === "clips" ? 'aria-current="page"' : ""}>Clips</a><a href="#/l/${l.id}/transcript" ${active === "transcript" ? 'aria-current="page"' : ""}>Transcript</a></nav>`;
}
function wireHead(l) {
  const d = l.result, base = l.title.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").toLowerCase() || "khutbah";
  for (const b of $$("[data-act]")) b.onclick = () => ({
    copy: () => copy(d.annotated),
    srt: () => download(base + ".srt", d.srt, "application/x-subrip"),
    vtt: () => download(base + ".vtt", d.vtt, "text/vtt"),
    txt: () => download(base + ".txt", d.annotated, "text/plain"),
    json: () => download(base + ".json", JSON.stringify(d.quotations, null, 2), "application/json"),
  })[b.dataset.act]();
}
const leftText = l => { const h = Math.max(0, (expiry(l) - Date.now()) / 36e5); return h < 1 ? "within the hour" : `in ${Math.floor(h)} h`; };
function timeline(l) {
  const d = l.result, dur = l.duration;
  if (!dur || d.kind === "text") return "";
  const qs = d.quotations.filter(q => q.time);
  return `<div class="hide-phone">${wave({ seed: l.id, bars: 160, h: 96,
    spans: qs.map(q => [q.time[0] / dur, Math.max(q.time[1] / dur, q.time[0] / dur + .015)]),
    pins: qs.map(q => ({ x: q.time[0] / dur, label: `${q.ref} · ${tc(q.time[0])}`, href: `#/l/${l.id}/q/${d.quotations.indexOf(q)}` })),
    axis: axisFor(dur) })}</div>`;
}
function clip(l, q, i) {
  const alts = q.alternatives;
  return `<a class="card clip" href="#/l/${l.id}/q/${i}" style="animation-delay:${Math.min(i, 8) * 40}ms">
    <div class="rail"><span class="t">${q.time ? tc(q.time[0]) : pad(i + 1)}</span>${q.time ? `<span class="mono muted">${Math.max(1, Math.round(q.time[1] - q.time[0]))} sec</span>` : ""}${mini(l.id + i)}</div>
    <div class="body">
      <div class="head">${marker(q)}<b class="heading" style="font-size:20px">${esc(surahOf(q.ref))}</b>
        ${q.partial ? `<span class="tag">Partial</span>` : ""}${alts.length ? `<span class="tag warn">${alts.length + 1} places</span>` : ""}${meter(q.confidence)}</div>
      ${q.restored ? `<p class="quran" lang="ar">${esc(q.restored)}</p>` : ""}
      <div class="heard"><span class="mono muted">${q.restored ? "Heard" : "Said"}</span><span class="ar" lang="ar">${esc(q.said)}</span></div>
      ${alts.length ? `<span class="note">Also at ${alts.slice(0, 4).map(esc).join(", ")}${alts.length > 4 ? ` and ${alts.length - 4} more` : ""}. The words alone can’t tell which was meant.</span>` : ""}
    </div>
  </a>`;
}
function lecture(id) {
  const l = lectureOr(id); if (!l) return;
  if (!l.result.quotations.length) return nothingFound(l);
  render(`<div class="page wrap stack" style="--gap:32px">${head(l, "clips")}${timeline(l)}
    <div class="stack" style="--gap:14px">${l.result.quotations.map((q, i) => clip(l, q, i)).join("")}</div></div>`);
  wireHead(l);
}

// --- 06 transcript ------------------------------------------------------------------------

const isolateArabic = html => html.replace(/[\u0600-\u06FF](?:[\u0600-\u06FF\s،؛]*[\u0600-\u06FF])?/g, m => `<bdi dir="rtl" lang="ar">${m}</bdi>`);
function transcript(id) {
  const l = lectureOr(id); if (!l) return;
  const d = l.result, qs = d.quotations;
  const rows = d.segments.map(s => {
    if (s.text != null) return `<div class="para"><span class="tc"></span><p>${isolateArabic(esc(s.text))}</p></div>`;
    const q = qs[s.quote];
    return `<div class="para"><span class="tc gold">${q.time ? tc(q.time[0]) : ""}</span><a class="ayah-block" href="#/l/${l.id}/q/${s.quote}">
      <span class="row">${marker(q)}<span class="mono muted">${esc(surahOf(q.ref))}${q.partial ? " · partial" : ""}</span></span>
      ${q.restored ? `<p class="quran" lang="ar">${esc(q.restored)}</p>` : ""}<p class="said" lang="ar" style="margin:0">${esc(q.said)}</p></a></div>`;
  }).join("");
  render(`<div class="page wrap stack" style="--gap:32px">${head(l, "transcript")}
    <div class="side"><article class="card" style="padding:32px 36px">${rows}</article>
      <aside class="card stack sticky hide-phone" style="padding:22px;--gap:10px"><span class="mono muted">Ayat in this lecture</span>
        ${qs.map((q, i) => `<a class="row" href="#/l/${l.id}/q/${i}" style="text-decoration:none">${marker(q)}<span class="small muted">${esc(surahOf(q.ref))}</span></a>`).join("")}
      </aside></div></div>`);
  wireHead(l);
}

// --- 07 quotation -------------------------------------------------------------------------

const plain = w => w.replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه");
function quotation(id, n) {
  const l = lectureOr(id); if (!l) return;
  const qs = l.result.quotations, i = +n, q = qs[i];
  if (!q) { location.replace("#/l/" + id); return; }
  const audio = media.get(id) && q.time;
  const r = (q.restored || "").split(/\s+/).filter(Boolean), s = q.said.split(/\s+/);
  const pairs = r.length === s.length ? r.map((w, k) => [w, s[k]]) : null;
  const facts = [["Reference", q.ref], ["Surah", surahOf(q.ref)], ["Ayah", ayatOf(q.ref)], q.time && ["Heard at", `${tc(q.time[0])} – ${tc(q.time[1])}`],
    ["Match", Math.round(q.confidence * 100) + "%"], ["Quoted", q.partial ? "In part" : "Whole"], q.alternatives.length && ["Also at", q.alternatives.slice(0, 3).join(", ") + (q.alternatives.length > 3 ? "…" : "")]].filter(Boolean);
  const label = `${q.ref} (${surahOf(q.ref)})`;
  render(`<div class="page wrap stack" style="--gap:28px">
    <nav class="row between mono"><a class="muted" href="#/l/${id}" style="text-decoration:none">← ${esc(l.title)} · clip ${i + 1} of ${qs.length}</a>
      <span class="row">${i > 0 ? `<a class="btn" href="#/l/${id}/q/${i - 1}">Previous</a>` : ""}${i < qs.length - 1 ? `<a class="btn" href="#/l/${id}/q/${i + 1}">Next clip</a>` : ""}</span></nav>
    <div class="side">
      <section class="stack" style="--gap:24px;min-width:0">
        <div class="row" style="align-items:flex-end;gap:24px"><span class="big-t">${q.time ? tc(q.time[0]) : pad(i + 1)}</span>
          <div class="stack" style="--gap:6px">${marker(q)}<h1 class="display" style="font-size:clamp(34px,4.4vw,52px)">${esc(surahOf(q.ref))}</h1>
          <p class="voice">${q.partial ? "Part of the ayah, as the speaker quoted it" : "The whole ayah, restored"}</p></div></div>
        ${audio ? `<div class="player"><button class="play" id="q-play" aria-label="Play this clip">${icon.play}</button><div class="grow">${wave({ seed: id + n, bars: 70, h: 36 })}</div><span class="mono muted">${tc(q.time[0])} – ${tc(q.time[1])}</span><audio id="q-audio" src="${media.get(id)}" preload="metadata"></audio></div>` : ""}
        <div class="wash restored">${q.restored ? `<p class="quran" lang="ar">${esc(q.restored)}</p>` : `<p class="voice">This phrase is common to several ayat, so the speaker’s words are kept as said.</p><p class="quran" lang="ar">${esc(q.said)}</p>`}</div>
        ${pairs ? `<div class="stack" style="--gap:10px"><span class="mono muted">Word by word · restored above, heard below</span>
          <div class="words" lang="ar">${pairs.map(([a, b]) => `<span class="${plain(a) === plain(b) ? "" : "diff"}"><b>${esc(a)}</b><small>${esc(b)}</small></span>`).join("")}</div></div>`
        : `<div class="stack" style="--gap:6px"><span class="mono muted">${q.restored ? "Heard" : "Said"}</span><p class="ar" lang="ar" style="margin:0;font-family:var(--f-ui);font-size:18px;text-align:right">${esc(q.said)}</p></div>`}
      </section>
      <aside class="stack sticky" style="--gap:14px">
        <dl class="card facts" style="padding:14px 22px;margin:0">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>
        <button class="btn primary block" id="q-copy">Copy the ayah</button>
        <button class="btn block" id="q-copyref">Copy with reference</button>
        <a class="btn block" href="${quranLink(q.ref)}" target="_blank" rel="noopener">Open on Quran.com</a>
        <p class="msg note small" style="margin:0">Restored from the Tanzil Uthmani text. Check it before you publish it.</p>
      </aside>
    </div>
  </div>`);
  const text = q.restored || q.said;
  $("#q-copy").onclick = () => copy(text);
  $("#q-copyref").onclick = () => copy(`${text} [${label}]`);
  if (audio) {
    const a = $("#q-audio"), b = $("#q-play");
    const stop = () => { a.pause(); b.innerHTML = icon.play; };
    b.onclick = () => { if (!a.paused) return stop(); a.currentTime = q.time[0]; a.play().then(() => (b.innerHTML = icon.pause), () => toast("Couldn't play the clip")); };
    a.ontimeupdate = () => { if (a.currentTime >= q.time[1] + .3) stop(); };
    return stop;
  }
}

// --- 08 lectures --------------------------------------------------------------------------

function status(l) {
  if (l.status === "done") { const n = l.result.quotations.length; return n ? [`<span class="dot ok"></span>${cap(count(n, "ayah", "ayat"))}`, "ok"] : [`<span class="dot"></span>No ayat`, ""]; }
  if (l.status === "error") return [`<span class="dot err"></span>${l.tooLong ? "Too long" : "Failed"}`, ""];
  if (l.status === "uploading") return [`<span class="dot work"></span>Uploading`, "working"];
  if (l.status === "queued") return [`<span class="dot work"></span>Waiting`, "working"];
  return [`<span class="dot work"></span>Transcribing · ${Math.floor((l.progress || 0) * 100)}%`, "working"];
}
function lecturesPage() {
  let t, dead = false;
  const draw = () => {
    const list = lectures();
    if (!list.length) return render(`<div class="page wrap"><div class="empty">
      <div class="flat" aria-hidden="true">${Array.from({ length: 24 }, (_, i) => `<i style="height:${4 + (i % 5) * 3}px"></i>`).join("")}</div>
      <h1 class="display">No lectures yet</h1><p class="voice" style="max-width:36ch">Lectures you record, upload or paste are kept here for a day, then deleted.</p>
      <div class="row" style="justify-content:center">${health.audio ? `<a class="btn record" href="#/record">Record</a><button class="btn" data-pick>Upload</button>` : ""}<a class="btn" href="#/paste">Paste</a></div></div></div>`);
    const kind = l => l.source === "record" ? "Recording" : l.source === "paste" ? (l.kind === "captions" ? "Captions" : "Transcript") : "Upload";
    render(`<div class="page wrap stack" style="--gap:28px">
      <div class="row between" style="align-items:flex-end"><div class="stack" style="--gap:10px"><h1 class="display">Your lectures</h1>
        <p class="voice">Kept for a day on this device, then deleted. Nothing is stored after that.</p></div>
        <div class="row"><a class="btn" href="#/paste">Paste</a>${health.audio ? `<button class="btn" data-pick>Upload</button><a class="btn record" href="#/record">Record</a>` : ""}</div></div>
      <div class="card" style="overflow:hidden"><table class="table"><thead><tr><th>Lecture</th><th>Length</th><th class="hide-phone">Timeline</th><th>Ayat</th><th>Deleted</th><th><span class="sr">Remove</span></th></tr></thead><tbody>
        ${list.map(l => { const [s, cls] = status(l); const d = l.result?.quotations || []; return `<tr class="${cls}" data-href="${lectureHref(l)}">
          <td><b>${esc(l.title)}</b><br><span class="mono muted">${kind(l)} · ${esc(when(l.created))}</span></td>
          <td class="mono">${l.duration ? tc(l.duration) : "—"}</td>
          <td style="width:28%">${l.duration && d.some(q => q.time) ? wave({ seed: l.id, bars: 60, h: 28, spans: d.filter(q => q.time).map(q => [q.time[0] / l.duration, q.time[0] / l.duration + .02]) }) : wave({ seed: l.id, bars: 60, h: 28, dim: true })}</td>
          <td class="small">${s}</td><td class="mono muted">${working(l) ? "—" : esc(leftText(l).replace(/^in /, "in "))}</td>
          <td><button class="iconbtn" data-del="${l.id}" aria-label="Remove ${esc(l.title)}">${icon.bin}</button></td></tr>`; }).join("")}
      </tbody></table>
      <div class="lcards" style="padding:10px">${list.map(l => { const [s] = status(l); return `<a class="card" href="${lectureHref(l)}" style="padding:16px;text-decoration:none;display:block">
          <b>${esc(l.title)}</b><div class="row between small" style="margin-top:6px"><span class="mono muted">${l.duration ? tc(l.duration) : kind(l)}</span><span>${s}</span></div></a>`; }).join("")}</div>
      </div></div>`);
    for (const tr of $$("tr[data-href]")) tr.onclick = e => { if (!e.target.closest("[data-del]")) location.hash = tr.dataset.href; };
    for (const b of $$("[data-del]")) b.onclick = () => { delL(b.dataset.del); toast("Removed"); draw(); };
  };
  const tick = async () => {
    const busy = lectures().filter(working);
    await Promise.all(busy.map(refresh));
    if (dead) return;
    if (busy.length) { draw(); t = setTimeout(tick, 3000); }
  };
  draw(); tick();
  return () => { dead = true; clearTimeout(t); };
}

// --- 09 how it works ----------------------------------------------------------------------

function how() {
  const chips = (ws, on = []) => `<div class="chips">${ws.map((w, i) => `<span class="${/[\u0600-\u06FF]/.test(w) ? "ar" : ""} ${on.includes(i) ? "on" : ""}" ${/[\u0600-\u06FF]/.test(w) ? 'lang="ar"' : ""}>${esc(w)}</span>`).join("")}</div>`;
  const heard = ["remember", "that", "ان", "الله", "مع", "الصبرين", "Allah"];
  const steps = [
    ["Listen", "Whisper turns the recording into text, switching between English and Arabic as the speaker does.", chips(heard)],
    ["Seed", "Every run of three words that also occurs in the Qur’an marks a candidate.", chips(heard, [2, 3, 4])],
    ["Align", "The words around it are lined up with the text, forgiving a misheard letter or a dropped word.", chips(["ان", "الله", "مع", "الصابرين"], [3])],
    ["Decide", "Only close matches count. Salawat and du‘a, though full of Qur’anic words, are left alone.", `<span class="row">${meter(.94)}<span class="tag">2:153 · kept</span></span>`],
    ["Be honest", "A phrase found in several places is shown in all of them. A partial quote keeps the speaker’s words.", `<span class="row"><span class="marker">2:153</span><span class="tag warn">Also 8:46</span></span>`],
  ];
  render(`<div class="page wrap stack" style="--gap:36px">
    <div class="stack" style="--gap:16px"><span class="mono muted">How it works</span>
      <h1 class="broadcast" style="font-size:clamp(52px,7.5vw,96px)">From a misheard line<br>to the exact ayah.</h1>
      <p class="voice" style="max-width:56ch">Speech recognition hears “<bdi lang="ar">ان الله مع الصبرين</bdi>”. Khutbah finds it in Al-Baqarah 2:153, notices it also appears in Al-Anfal 8:46, and says so.</p></div>
    <div>${steps.map(([t, p, x], i) => `<div class="howstep"><div class="row" style="flex-wrap:nowrap"><span class="n">${pad(i + 1)}</span><b class="heading">${t}</b></div><p class="muted" style="margin:0">${p}</p><div>${x}</div></div>`).join("")}</div>
    <div class="cols cols-3">
      <div class="card" style="padding:24px"><p class="voice" style="color:var(--text)">Deleted after a day</p><p class="small muted">Recordings and results are kept for a day at most, then deleted.</p></div>
      <div class="card" style="padding:24px"><p class="voice" style="color:var(--text)">No words added</p><p class="small muted">It restores what was quoted. It never inserts what the speaker didn’t say.</p></div>
      <div class="card" style="padding:24px"><p class="voice" style="color:var(--text)">Open source</p><p class="small muted">The matcher, the web app and the Qur’an data are public. <a href="https://github.com/bytheitc/khutbah">Check our work</a>.</p></div>
    </div>
    <p class="row">${health.audio ? `<a class="btn record" href="#/record">Record a khutbah</a>` : ""}<a class="btn" href="#/paste">Paste a transcript</a></p>
  </div>`);
}

// --- 10 api -------------------------------------------------------------------------------

function apiPage() {
  const o = location.origin;
  const eps = [
    ["post", "/api/analyse", "Send a transcript or captions; get back every quotation, where it is in the text, and the restored ayah.",
      `curl -X POST ${o}/api/analyse \\\n  -H 'Content-Type: application/json' \\\n  -d '{"text": "Allah says ان الله مع الصابرين"}'`,
      `{\n  "kind": "text",\n  "quotations": [{\n    "ref": "2:153",\n    "start": 2, "end": 6,\n    "confidence": 0.97,\n    "partial": true,\n    "alternatives": ["8:46"],\n    "said": "ان الله مع الصابرين",\n    "restored": "…",\n    "rendered": "…"\n  }],\n  "segments": [{"text": "Allah says"}, {"quote": 0}],\n  "annotated": "…"\n}`],
    ["post", "/api/audio", `Upload a recording as multipart form field <code>file</code>. Up to ${health.max_audio_minutes} minutes and ${health.max_upload_mb} MB. Answers 202 with a job.`,
      `curl -F file=@khutbah.m4a ${o}/api/audio`, `{ "job": "3f2a…", "duration": 2052.4 }`],
    ["get", "/api/jobs/{job}", "Poll a job. When status is done, result has the same shape as /api/analyse, with captions and a time on each quotation. Kept for a day.",
      `curl ${o}/api/jobs/3f2a…`, `{\n  "status": "transcribing",\n  "progress": 0.42,\n  "duration": 2052.4,\n  "queue_position": 0\n}`],
    ["get", "/api/health", "What this server accepts.", `curl ${o}/api/health`, JSON.stringify(health, null, 2)],
  ];
  const fields = [["ref", "string", "Surah and ayah, e.g. 2:153 or 108:1-3."], ["start · end", "int", "Word positions in the transcript."], ["confidence", "0–1", "How closely what was said matches the text."],
    ["partial", "bool", "Part of an ayah: the speaker’s words are kept."], ["alternatives", "string[]", "Other places with the same words."], ["said", "string", "The words as transcribed."],
    ["restored", "string", "The exact Uthmani text, or empty when it can’t be told which ayah."], ["time", "[s, s]", "Start and end in seconds (captions and audio only)."]];
  render(`<div class="page wrap side" style="grid-template-columns:220px minmax(0,1fr)">
    <nav class="api-nav sticky hide-phone" aria-label="Endpoints"><p class="mono muted">Endpoints</p>${eps.map(([m, p], i) => `<a href="#/api" data-jump="ep${i}" ${i === 0 ? 'aria-current="true"' : ""}><b class="${m}">${m.toUpperCase()}</b><span class="mono">${esc(p)}</span></a>`).join("")}
      <p class="mono muted" style="margin-top:20px">More</p><a href="/api/docs"><span class="mono">OpenAPI docs</span></a></nav>
    <div class="stack" style="--gap:48px">
      <div class="stack" style="--gap:12px"><span class="mono muted">For developers</span><h1 class="display">The API</h1>
        <p class="voice" style="max-width:52ch">JSON over HTTP, no key needed. The same calls this page makes.</p></div>
      ${eps.map(([m, p, d, req, res], i) => `<section class="stack" id="ep${i}" style="--gap:16px;scroll-margin-top:100px">
        <div class="row"><span class="tag ${m === "post" ? "warn" : ""}">${m.toUpperCase()}</span><h2 class="heading" style="text-transform:none">${esc(p)}</h2></div>
        <p class="muted" style="margin:0;max-width:64ch">${d}</p>
        <div class="cols" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:16px"><pre class="code"><span class="k">request</span>\n${esc(req)}</pre><pre class="code"><span class="k">response</span>\n${esc(res)}</pre></div>
        ${i === 0 ? `<div class="card fields" style="padding:6px 22px">${fields.map(([k, t, x]) => `<div><code>${k}</code><i>${t}</i><span class="small muted">${x}</span></div>`).join("")}</div>` : ""}
      </section>`).join("")}
    </div></div>`);
  for (const a of $$("[data-jump]")) a.onclick = e => { e.preventDefault(); $("#" + a.dataset.jump).scrollIntoView({ behavior: "smooth" }); $$("[data-jump]").forEach(x => x.removeAttribute("aria-current")); a.setAttribute("aria-current", "true"); };
}

// --- 11 states ----------------------------------------------------------------------------

function notice(title, text, actions, extra = "") {
  render(`<div class="page wrap"><div class="empty">${extra}<h1 class="display">${title}</h1><p class="voice" style="max-width:40ch">${text}</p><div class="row" style="justify-content:center">${actions}</div></div></div>`);
}
function nothingFound(l) {
  const words = l.result.segments.reduce((n, s) => n + (s.text ? s.text.split(/\s+/).length : 0), 0);
  notice("No ayat in this one.", `${esc(l.title)}${l.duration ? ` · ${tc(l.duration)}` : ""} · ${words.toLocaleString()} words, nothing close enough to count.`,
    `<a class="btn" href="#/paste">Open the transcript</a><a class="btn primary" href="#/lectures">Your lectures</a>`,
    `<div class="msg" style="max-width:52ch;text-align:left">If the Arabic was written in Latin letters (“innallaha ma‘as sabirin”), it isn’t recognised yet. A phrase shorter than three words isn’t counted, so it won’t be mistaken for a quotation.</div>`);
  if (l.result.annotated) $(".empty .btn").onclick = e => { e.preventDefault(); copy(l.result.annotated, "Transcript copied"); };
  $(".empty .btn").textContent = "Copy the transcript";
}
const expired = () => notice("This lecture has gone.", "Results are kept for a day, then deleted. Record or upload it again to see the ayat.",
  `${health.audio ? `<button class="btn primary" data-pick>Upload again</button>` : `<a class="btn primary" href="#/paste">Paste a transcript</a>`}<a class="btn" href="#/lectures">Your lectures</a>`,
  `<span class="mark" style="width:72px;height:72px;opacity:.5" aria-hidden="true"></span>`);
function tooLong(l) {
  document.body.dataset.mode = "studio";
  notice("Longer than three hours.", `Khutbah takes recordings up to ${health.max_audio_minutes} minutes. Trim the file, or split it into two parts.`,
    `<button class="btn primary" data-pick>Choose another file</button><button class="btn" data-remove="${l.id}">Remove</button>`,
    l.duration ? `<div class="clock" style="color:var(--onair)">${tc(l.duration)}</div>` : "");
}
function failed(l) {
  notice("That didn’t work.", esc(l.error || "The recording couldn't be transcribed."),
    `<button class="btn primary" data-pick>Try another file</button><button class="btn" data-remove="${l.id}">Remove</button>`);
}
const notFound = () => notice("Nothing here.", "That page doesn’t exist.", `<a class="btn primary" href="#/">Home</a>`);

// --- router -------------------------------------------------------------------------------

const ROUTES = [
  [/^\/?$/, home, "studio", ""],
  [/^\/record$/, record, "studio", "record"],
  [/^\/paste$/, paste, "hall", "record"],
  [/^\/job\/(\w+)$/, job, "studio", "lectures"],
  [/^\/l\/(\w+)$/, lecture, "hall", "lectures"],
  [/^\/l\/(\w+)\/transcript$/, transcript, "hall", "lectures"],
  [/^\/l\/(\w+)\/q\/(\d+)$/, quotation, "hall", "lectures"],
  [/^\/lectures$/, lecturesPage, "hall", "lectures"],
  [/^\/how$/, how, "hall", "how"],
  [/^\/api$/, apiPage, "studio", "api"],
];
let cleanup = null, lastPath = null;
function route() {
  if (cleanup) { cleanup(); cleanup = null; }
  const path = location.hash.replace(/^#/, "") || "/";
  const hit = ROUTES.map(([re, fn, mode, nav]) => [path.match(re), fn, mode, nav]).find(([m]) => m);
  const [m, fn, mode, nav] = hit || [[], notFound, "hall", ""];
  document.body.dataset.mode = mode;
  $('meta[name="theme-color"]').content = mode === "studio" ? "#0E0D0B" : "#F3EEE3";
  for (const a of $$("[data-nav]")) a.dataset.nav === nav ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
  cleanup = fn(...m.slice(1)) || null;
  const title = $("h1", main)?.innerText.replace(/\s+/g, " ");
  document.title = (title && path !== "/" ? title + " · " : "") + "khutbah · every ayah, on the record";
  if (path !== lastPath) { scrollTo(0, 0); lastPath = path; }
}
addEventListener("hashchange", route);
document.addEventListener("click", e => {
  if (e.target.closest("[data-pick]")) { e.preventDefault(); pickAudio(); }
  const rm = e.target.closest("[data-remove]");
  if (rm) { delL(rm.dataset.remove); location.hash = "#/lectures"; }
});

(async () => {
  const [h, svg] = await Promise.all([
    api("/api/health").catch(() => null),
    fetch("/static/mark.svg").then(r => r.text()).catch(() => ""),
  ]);
  if (h) health = h;
  markSvg = svg.replace(/<\?xml[^>]*>/, "");
  route();
})();
