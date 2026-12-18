// Find the beat: page logic. Audio is decoded here (Web Audio), analysed in
// worker.js, and played back with clicks scheduled on the same audio clock.
{
  const $ = (id) => document.getElementById(id);
  const MODEL_MB = 42640013 / 1e6;
  const MIN_SECS = 6;
  const MAX_SECS = 20 * 60;
  const REC_LIMIT = 60;

  let ctx = null;
  let worker = null;
  let modelReady = false;
  let modelLoaded = 0;
  let pending = null;
  let reqId = 0;
  let song = null;
  let playing = null;
  let pos = 0;
  let hear = "both";
  let nextClick = 0;
  let timer = 0;
  let recording = null;
  let busyNow = false;

  // ------------------------------------------------------------ helpers

  const fmt = (s) => {
    s = Math.max(0, s);
    const m = Math.floor(s / 60);
    const r = Math.floor(s % 60);
    return `${m}:${String(r).padStart(2, "0")}`;
  };
  // Canvas can't read light-dark() values, so resolve each colour through an element.
  const probe = document.createElement("span");
  probe.hidden = true;
  document.body.append(probe);
  const css = (name) => {
    probe.style.color = `var(${name})`;
    return getComputedStyle(probe).color;
  };

  // iPhone and iPad: play through the speaker even when the ringer switch is off.
  function audioSession(type) {
    try {
      if (navigator.audioSession) navigator.audioSession.type = type;
    } catch { /* not supported */ }
  }

  function audioCtx() {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  }

  function showError(msg) {
    const el = $("err");
    el.textContent = "";
    const b = document.createElement("b");
    b.textContent = "Something went wrong. ";
    el.append(b, document.createTextNode(msg));
    el.hidden = false;
    setBusy(null);
  }
  const clearError = () => ($("err").hidden = true);

  function setBusy(title, text, frac) {
    busyNow = !!title;
    $("busy").hidden = !title;
    for (const id of ["listen", "sample"]) $(id).disabled = busyNow || !!recording;
    $("pick").setAttribute("aria-disabled", busyNow || recording ? "true" : "false");
    $("file").disabled = busyNow || !!recording;
    if (!title) return;
    $("busyTitle").textContent = title;
    $("busyText").textContent = text || "";
    const bar = $("busyBar");
    bar.classList.toggle("spin", frac == null);
    bar.firstElementChild.style.width = frac == null ? "" : `${Math.round(frac * 100)}%`;
  }

  // ------------------------------------------------------------- worker

  function getWorker() {
    if (worker) return worker;
    worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
    worker.onmessage = (e) => onWorker(e.data);
    worker.onerror = (e) => {
      const msg = "The beat finder could not start in this browser. Try a recent version of Chrome, Safari, Edge or Firefox.";
      if (pending) pending.reject(new Error(msg));
      else showError(msg);
      e.preventDefault();
      worker = null;
    };
    worker.postMessage({ type: "load" });
    return worker;
  }

  function modelText() {
    return `Downloading the beat model: ${(modelLoaded / 1e6).toFixed(0)} of ${MODEL_MB.toFixed(0)} MB.`;
  }

  function onWorker(m) {
    if (m.type === "download") {
      modelLoaded = m.loaded;
      if (recording) $("recModel").textContent = modelLoaded >= MODEL_MB * 1e6 ? "Beat model ready." : modelText();
      if (pending && !modelReady) setBusy("Getting ready", modelText(), modelLoaded / (MODEL_MB * 1e6));
    } else if (m.type === "loaded") {
      modelReady = true;
      if (recording) $("recModel").textContent = "Beat model ready.";
      if (pending) setBusy("Finding the beat", "Listening through the song.", 0);
    } else if (m.type === "model") {
      if (pending && m.id === pending.id) setBusy("Finding the beat", "Listening through the song.", m.p);
    } else if (m.type === "result") {
      if (pending && m.id === pending.id) pending.resolve(m);
    } else if (m.type === "error") {
      if (pending) pending.reject(new Error(m.message));
      else if (!recording) showError(m.message);
    }
  }

  function analyze(signal) {
    return new Promise((resolve, reject) => {
      const id = ++reqId;
      pending = { id, resolve, reject };
      getWorker().postMessage({ type: "analyze", id, signal }, [signal.buffer]);
    }).finally(() => (pending = null));
  }

  // -------------------------------------------------------------- audio in

  async function analysisSignal(bytes) {
    // decodeAudioData on a 22050 Hz context resamples to the model's rate
    const off = new OfflineAudioContext(1, 1, 22050);
    const b = await off.decodeAudioData(bytes);
    const n = b.length;
    const ch = b.numberOfChannels;
    const out = new Float32Array(n);
    for (let c = 0; c < ch; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < n; i++) out[i] += d[i] / ch;
    }
    return out;
  }

  function envelope(sig) {
    const hop = 441; // 20 ms, the model's frame rate
    const n = Math.ceil(sig.length / hop);
    const env = new Float32Array(n);
    let peak = 1e-9;
    for (let f = 0; f < n; f++) {
      let m = 0;
      const end = Math.min(sig.length, (f + 1) * hop);
      for (let i = f * hop; i < end; i++) {
        const v = Math.abs(sig[i]);
        if (v > m) m = v;
      }
      env[f] = m;
      if (m > peak) peak = m;
    }
    for (let f = 0; f < n; f++) env[f] /= peak;
    return env;
  }

  async function handleBytes(bytes, name, kind) {
    clearError();
    stopPlayback();
    getWorker();
    setBusy("Reading the audio", "", null);
    let playBuf;
    let sig;
    try {
      playBuf = await audioCtx().decodeAudioData(bytes.slice(0));
      sig = await analysisSignal(bytes.slice(0));
    } catch {
      showError("This file could not be read as audio. Try an MP3, M4A, WAV or FLAC file.");
      return;
    }
    if (playBuf.duration < MIN_SECS) {
      showError(`The ${kind} is ${playBuf.duration.toFixed(1)} seconds long. Use at least ${MIN_SECS} seconds of music.`);
      return;
    }
    if (playBuf.duration > MAX_SECS) {
      showError(`The ${kind} is ${fmt(playBuf.duration)} long. Use a song shorter than 20 minutes.`);
      return;
    }
    const env = envelope(sig);
    if (!modelReady) setBusy("Getting ready", modelText(), modelLoaded / (MODEL_MB * 1e6));
    else setBusy("Finding the beat", "Listening through the song.", 0);
    let res;
    try {
      res = await analyze(sig);
    } catch (err) {
      showError(err.message || String(err));
      return;
    }
    setBusy(null);
    if (!res.beats.length) {
      showError("No steady beat was found. Try a louder recording or a different part of the song.");
      return;
    }
    let bar = 0;
    const beats = res.beats.map((b) => {
      if (b.number === 1) bar++;
      return { time: b.time, number: b.number, bar };
    });
    song = { name, kind, buffer: playBuf, env, duration: playBuf.duration, beats, meter: res.meter, tempo: res.tempo, bars: bar, secs: res.secs, threads: res.threads };
    window.lastBeats = { beats, meter: res.meter, tempo: res.tempo, secs: res.secs, threads: res.threads }; // for checking results from the console
    pos = 0;
    showSong();
  }

  // ------------------------------------------------------------- file / sample

  $("file").addEventListener("change", async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!f || busyNow) return;
    audioCtx();
    handleBytes(await f.arrayBuffer(), f.name.replace(/\.[^.]+$/, ""), "file");
  });

  $("sample").addEventListener("click", async () => {
    if (busyNow) return;
    audioCtx();
    clearError();
    setBusy("Loading the sample song", "", null);
    try {
      const r = await fetch("audio/stars-collide-excerpt.mp3");
      if (!r.ok) throw new Error();
      handleBytes(await r.arrayBuffer(), "Stars Collide (sample)", "sample");
    } catch {
      showError("The sample song could not be loaded.");
    }
  });

  document.addEventListener("dragover", (e) => e.preventDefault());
  document.addEventListener("drop", async (e) => {
    e.preventDefault();
    const f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (!f || busyNow || recording) return;
    audioCtx();
    handleBytes(await f.arrayBuffer(), f.name.replace(/\.[^.]+$/, ""), "file");
  });

  // ------------------------------------------------------------- listening

  async function startListening() {
    if (busyNow || recording) return;
    clearError();
    stopPlayback();
    if (!navigator.mediaDevices || !window.MediaRecorder) {
      showError("This browser can't record from the microphone. Choose a song file instead.");
      return;
    }
    audioSession("play-and-record");
    const a = audioCtx();
    getWorker();
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    } catch {
      showError("The page could not use the microphone. Allow microphone access for this page, or choose a song file instead.");
      return;
    }
    const node = a.createMediaStreamSource(stream);
    const an = a.createAnalyser();
    an.fftSize = 2048;
    node.connect(an);
    const rec = new MediaRecorder(stream);
    const parts = [];
    rec.ondataavailable = (e) => e.data && e.data.size && parts.push(e.data);
    recording = { stream, rec, parts, node, an, t0: performance.now(), cancelled: false, raf: 0 };
    rec.onstop = async () => {
      const r = recording;
      recording = null;
      cancelAnimationFrame(r.raf);
      stream.getTracks().forEach((t) => t.stop());
      node.disconnect();
      $("rec").hidden = true;
      setBusy(null);
      audioSession("playback");
      if (r.cancelled) return;
      const secs = (performance.now() - r.t0) / 1000;
      const blob = new Blob(parts, { type: rec.mimeType || "audio/webm" });
      handleBytes(await blob.arrayBuffer(), `Recording, ${fmt(secs)}`, "recording");
    };
    rec.start(250);
    $("recModel").textContent = modelReady ? "Beat model ready." : modelText();
    $("rec").hidden = false;
    setBusy(null);
    $("stop").focus();
    const buf = new Float32Array(an.fftSize);
    const tick = () => {
      if (!recording) return;
      const s = (performance.now() - recording.t0) / 1000;
      $("recTime").textContent = fmt(s);
      an.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      const db = 10 * Math.log10(sum / buf.length + 1e-12);
      $("level").firstElementChild.style.width = `${Math.max(0, Math.min(100, ((db + 60) / 60) * 100))}%`;
      if (s >= REC_LIMIT) {
        stopListening(false);
        return;
      }
      recording.raf = requestAnimationFrame(tick);
    };
    tick();
  }

  function stopListening(cancel) {
    if (!recording) return;
    recording.cancelled = cancel;
    if (recording.rec.state !== "inactive") recording.rec.stop();
  }

  $("listen").addEventListener("click", startListening);
  $("stop").addEventListener("click", () => stopListening(false));
  $("cancel").addEventListener("click", () => stopListening(true));

  // ------------------------------------------------------------- results

  function showSong() {
    const s = song;
    $("result").classList.remove("empty");
    $("name").textContent = s.name;
    $("meta").textContent = `${fmt(s.duration)} long · found in ${s.secs.toFixed(1)} s on this device`;
    $("fTempo").innerHTML = "";
    $("fTempo").append(document.createTextNode(s.tempo ? Math.round(s.tempo) : "–"));
    const sm = document.createElement("small");
    sm.textContent = "BPM";
    $("fTempo").append(sm);
    $("fMeter").textContent = `${s.meter}/4`;
    $("fBars").textContent = s.bars;
    $("fBeats").textContent = s.beats.length;
    $("pulse").innerHTML = Array.from({ length: s.meter }, (_, i) => `<b class="${i ? "" : "d"}">${i + 1}</b>`).join("");
    $("play").disabled = false;
    $("copy").disabled = false;
    $("copied").textContent = "";
    $("result").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    draw();
  }

  // ------------------------------------------------------------- playback

  function now() {
    if (!playing) return pos;
    return Math.max(0, playing.off + (ctx.currentTime - playing.t0));
  }

  function beatIndexAt(t) {
    // last beat at or before t, or -1
    const b = song.beats;
    let lo = 0;
    let hi = b.length - 1;
    let ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (b[mid].time <= t) {
        ans = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return ans;
  }

  let clickBus = null;
  function click(t, down) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "triangle";
    o.frequency.value = down ? 1760 : 1175;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(down ? 0.9 : 0.5, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
    o.connect(g).connect(clickBus);
    o.start(t);
    o.stop(t + 0.08);
  }

  function schedule() {
    if (!playing) return;
    const horizon = ctx.currentTime + 0.15;
    while (nextClick < song.beats.length) {
      const b = song.beats[nextClick];
      const t = playing.t0 + (b.time - playing.off);
      if (t > horizon) break;
      if (t >= ctx.currentTime && hear !== "music") click(t, b.number === 1);
      nextClick++;
    }
  }

  function startPlayback(from) {
    if (!recording) audioSession("playback");
    const a = audioCtx();
    if (!clickBus) {
      clickBus = a.createGain();
      clickBus.gain.value = 0.6;
      clickBus.connect(a.destination);
    }
    from = Math.max(0, from);
    if (from >= song.duration - 0.05) from = 0;
    const src = a.createBufferSource();
    src.buffer = song.buffer;
    const g = a.createGain();
    g.gain.value = hear === "clicks" ? 0 : 1;
    src.connect(g).connect(a.destination);
    const t0 = a.currentTime + 0.06;
    src.start(t0, from);
    playing = { src, g, t0, off: from };
    nextClick = beatIndexAt(from - 1e-6) + 1;
    src.onended = () => {
      if (playing && playing.src === src) {
        stopPlayback();
        pos = 0;
        draw();
      }
    };
    clearInterval(timer);
    timer = setInterval(schedule, 25);
    schedule();
    $("play").textContent = "Pause";
    $("play").setAttribute("aria-pressed", "true");
    loop();
  }

  function stopPlayback() {
    if (!playing) return;
    pos = Math.max(0, Math.min(now(), song ? song.duration : 0));
    const p = playing;
    playing = null;
    try { p.src.stop(); } catch { /* already stopped */ }
    p.src.disconnect();
    clearInterval(timer);
    $("play").textContent = "Play";
    $("play").setAttribute("aria-pressed", "false");
  }

  function seek(t) {
    if (!song) return;
    t = Math.max(0, Math.min(song.duration - 0.05, t));
    if (playing) {
      stopPlayback();
      startPlayback(t);
    } else {
      pos = t;
      draw();
    }
  }

  $("play").addEventListener("click", () => {
    if (!song) return;
    if (playing) {
      stopPlayback();
      draw();
    } else startPlayback(pos);
  });

  for (const r of document.querySelectorAll("input[name=hear]")) {
    r.addEventListener("change", () => {
      hear = r.value;
      if (playing) playing.g.gain.setTargetAtTime(hear === "clicks" ? 0 : 1, ctx.currentTime, 0.01);
    });
  }

  document.addEventListener("keydown", (e) => {
    if (!song || e.target.closest("input,button,select,textarea,label")) return;
    if (e.key === " ") {
      e.preventDefault();
      $("play").click();
    } else if (e.key === "ArrowRight") seek(now() + 5);
    else if (e.key === "ArrowLeft") seek(now() - 5);
  });
  $("over").addEventListener("keydown", (e) => {
    if (!song) return;
    if (e.key === "ArrowRight") { e.preventDefault(); seek(now() + 5); }
    if (e.key === "ArrowLeft") { e.preventDefault(); seek(now() - 5); }
  });

  const over = $("over");
  let dragging = false;
  const overSeek = (e) => {
    const r = over.getBoundingClientRect();
    seek(((e.clientX - r.left) / r.width) * song.duration);
  };
  over.addEventListener("pointerdown", (e) => {
    if (!song) return;
    dragging = true;
    over.setPointerCapture(e.pointerId);
    overSeek(e);
  });
  over.addEventListener("pointermove", (e) => dragging && overSeek(e));
  over.addEventListener("pointerup", () => (dragging = false));

  $("copy").addEventListener("click", async () => {
    if (!song) return;
    const lines = ["Bar\tBeat\tTime (s)", ...song.beats.map((b) => `${b.bar}\t${b.number}\t${b.time.toFixed(2)}`)];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      $("copied").textContent = `Copied ${song.beats.length} beats. Paste them into a spreadsheet or a note.`;
    } catch {
      $("copied").textContent = "This browser didn't allow copying.";
    }
  });

  // ------------------------------------------------------------- drawing

  function sizeCanvas(c) {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(c.clientWidth * dpr);
    const h = Math.round(c.clientHeight * dpr);
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    return { g: c.getContext("2d"), w, h, dpr };
  }

  function draw() {
    const lane = $("lane");
    const { g, w, h, dpr } = sizeCanvas(lane);
    g.clearRect(0, 0, w, h);
    const ink = css("--ink");
    const red = css("--redink");
    const gold = css("--gold");
    const wave = css("--wave");
    const soft = css("--soft");
    const t = Math.max(0, now() - (ctx && playing ? ctx.outputLatency || 0 : 0));
    const before = 2;
    const span = 8;
    const t0 = t - before;
    const x = (s) => ((s - t0) / span) * w;
    const top = 24 * dpr;
    if (song) {
      // envelope
      g.fillStyle = wave;
      const mid = top + (h - top) / 2;
      const half = (h - top) / 2 - 4 * dpr;
      const f0 = Math.max(0, Math.floor(t0 * 50));
      const f1 = Math.min(song.env.length, Math.ceil((t0 + span) * 50));
      const fw = Math.max(1, w / (span * 50));
      for (let f = f0; f < f1; f++) {
        const a = song.env[f] * half;
        g.fillRect(x(f / 50), mid - a, fw, 2 * a);
      }
      // beats
      g.font = `${12 * dpr}px system-ui, sans-serif`;
      g.textBaseline = "top";
      const i0 = Math.max(0, beatIndexAt(t0));
      for (let i = i0; i < song.beats.length; i++) {
        const b = song.beats[i];
        if (b.time > t0 + span) break;
        const bx = Math.round(x(b.time));
        if (b.number === 1) {
          g.fillStyle = red;
          g.fillRect(bx - dpr, top, 3 * dpr, h - top);
          g.fillText(`Bar ${b.bar}`, bx + 4 * dpr, 4 * dpr);
        } else {
          g.fillStyle = ink;
          g.globalAlpha = 0.55;
          g.fillRect(bx - dpr / 2, top + 10 * dpr, Math.max(1, 1.5 * dpr), h - top - 20 * dpr);
          g.globalAlpha = 1;
        }
      }
      // now
      g.fillStyle = gold;
      g.fillRect(Math.round(x(t)) - dpr, 0, 3 * dpr, h);
    } else {
      g.fillStyle = soft;
      g.font = `${14 * dpr}px system-ui, sans-serif`;
      g.textBaseline = "middle";
      g.fillText("The beats will appear here.", 14 * dpr, h / 2);
    }

    // overview
    const o = sizeCanvas($("over"));
    o.g.clearRect(0, 0, o.w, o.h);
    if (song) {
      const ox = (s) => (s / song.duration) * o.w;
      o.g.fillStyle = wave;
      const per = song.env.length / o.w;
      for (let px = 0; px < o.w; px++) {
        let m = 0;
        for (let f = Math.floor(px * per); f < Math.floor((px + 1) * per); f++) if (song.env[f] > m) m = song.env[f];
        const a = m * (o.h / 2 - 2 * o.dpr);
        o.g.fillRect(px, o.h / 2 - a, 1, 2 * a);
      }
      o.g.fillStyle = red;
      for (const b of song.beats) if (b.number === 1) o.g.fillRect(Math.round(ox(b.time)), o.h - 6 * o.dpr, Math.max(1, o.dpr), 6 * o.dpr);
      o.g.fillStyle = ink;
      o.g.globalAlpha = 0.12;
      o.g.fillRect(0, 0, ox(t), o.h);
      o.g.globalAlpha = 1;
      o.g.fillStyle = gold;
      o.g.fillRect(Math.round(ox(t)) - o.dpr, 0, 3 * o.dpr, o.h);
    }

    // pulse and bar number
    if (song) {
      const i = beatIndexAt(t + 0.02);
      const cells = $("pulse").children;
      const b = i >= 0 ? song.beats[i] : null;
      const fresh = b && t - b.time < 60 / (song.tempo || 120);
      for (let k = 0; k < cells.length; k++) cells[k].classList.toggle("on", !!(fresh && b.number === k + 1));
      $("barno").textContent = b ? (b.bar ? `Bar ${b.bar} of ${song.bars} · ${fmt(t)}` : `Pickup · ${fmt(t)}`) : `Before the first beat · ${fmt(t)}`;
    }
  }

  function loop() {
    draw();
    if (playing) requestAnimationFrame(loop);
  }

  new ResizeObserver(() => draw()).observe($("lane"));
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", draw);
  new MutationObserver(draw).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  draw();
}
