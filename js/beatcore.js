// Beat finding core: the Beat This! front end and madmom's bar-tracking DBN,
// ported to JavaScript so that the whole analysis runs on the listener's device.
//
// Sources this file follows line by line:
//   beat_this 1.1.0: preprocessing.py (LogMelSpect), inference.py
//     (split_piece, aggregate_prediction), model/postprocessor.py (postp_dbn).
//   madmom 0.17.dev0: features/downbeats.py (DBNDownBeatTrackingProcessor),
//     features/beats_hmm.py (BeatStateSpace, BarStateSpace, BarTransitionModel,
//     RNNDownBeatTrackingObservationModel, exponential_transition), ml/hmm.pyx
//     (viterbi).
// The settings are the ones Beat This! passes to madmom: 3 or 4 beats a bar,
// 55 to 215 BPM, 50 frames a second, transition lambda 100.
//
// Beat This!: Copyright (c) 2024 Institute of Computational Perception, JKU
// Linz, Austria. MIT license.
// madmom: Copyright (c) 2012-2014 Department of Computational Perception,
// Johannes Kepler University, Linz, Austria and Austrian Research Institute for
// Artificial Intelligence (OFAI), Vienna, Austria. All rights reserved.
// BSD 2-clause license. Full license texts are in LICENSES.md.

export const SR = 22050;
export const N_FFT = 1024;
export const HOP = 441;
export const N_MELS = 128;
export const FPS = 50;

// ---------------------------------------------------------------- spectrogram

function makeFFT(n) {
  const levels = Math.round(Math.log2(n));
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < levels; b++) r |= ((i >> b) & 1) << (levels - 1 - b);
    rev[i] = r;
  }
  const cos = new Float64Array(n / 2);
  const sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / n);
    sin[i] = Math.sin((2 * Math.PI * i) / n);
  }
  return function fft(re, im) {
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let size = 2; size <= n; size *= 2) {
      const half = size / 2;
      const step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const a = i + j;
          const b = a + half;
          const tr = re[b] * cos[k] + im[b] * sin[k];
          const ti = im[b] * cos[k] - re[b] * sin[k];
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
        }
      }
    }
  };
}

// melfb: Float32Array of 513 x 128 (frequency bin x mel band), exported from
// torchaudio's MelSpectrogram (slaney scale, 30 to 11000 Hz).
// x: mono Float32Array at 22050 Hz. Returns { data: Float32Array(T*128), T }.
export function logMelSpect(x, melfb, onProgress) {
  const pad = N_FFT / 2;
  const n = x.length;
  if (n <= pad) throw new Error("The recording is too short.");
  const T = 1 + Math.floor(n / HOP);
  const padded = new Float32Array(n + 2 * pad);
  padded.set(x, pad);
  for (let i = 0; i < pad; i++) {
    padded[pad - 1 - i] = x[i + 1];
    padded[pad + n + i] = x[n - 2 - i];
  }
  const win = new Float64Array(N_FFT);
  for (let i = 0; i < N_FFT; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N_FFT);
  const norm = 1 / Math.sqrt(N_FFT); // torch.stft(normalized=True)
  const nBins = N_FFT / 2 + 1;
  // nonzero range of each mel filter, to skip the zeros
  const lo = new Int32Array(N_MELS).fill(nBins);
  const hi = new Int32Array(N_MELS).fill(-1);
  for (let k = 0; k < nBins; k++) {
    for (let m = 0; m < N_MELS; m++) {
      if (melfb[k * N_MELS + m] !== 0) {
        if (k < lo[m]) lo[m] = k;
        if (k > hi[m]) hi[m] = k;
      }
    }
  }
  const fft = makeFFT(N_FFT);
  const re = new Float64Array(N_FFT);
  const im = new Float64Array(N_FFT);
  const mag = new Float64Array(nBins);
  const out = new Float32Array(T * N_MELS);
  for (let f = 0; f < T; f++) {
    const o = f * HOP;
    for (let i = 0; i < N_FFT; i++) {
      re[i] = padded[o + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k < nBins; k++) mag[k] = Math.sqrt(re[k] * re[k] + im[k] * im[k]) * norm;
    for (let m = 0; m < N_MELS; m++) {
      let s = 0;
      for (let k = lo[m]; k <= hi[m]; k++) s += mag[k] * melfb[k * N_MELS + m];
      out[f * N_MELS + m] = Math.log1p(1000 * s);
    }
    if (onProgress && f % 500 === 0) onProgress(f / T);
  }
  return { data: out, T };
}

// ------------------------------------------------------------ model in chunks

// runModel(data: Float32Array(L*128), L) -> Promise<{ beat, downbeat }> of length L.
// Splits the piece into 30-second chunks that overlap by 6 frames, as
// beat_this.inference.split_predict_aggregate does with overlap_mode "keep_first".
export async function predictFrames(spect, runModel, onProgress) {
  const { data, T } = spect;
  const CH = 1500;
  const BD = 6;
  const starts = [];
  for (let s = -BD; s < T - BD; s += CH - 2 * BD) starts.push(s);
  if (T > CH - 2 * BD) starts[starts.length - 1] = T - (CH - BD);
  const preds = [];
  for (let c = 0; c < starts.length; c++) {
    const s = starts[c];
    const a = Math.max(s, 0);
    const b = Math.min(s + CH, T);
    const left = Math.max(0, -s);
    const right = Math.max(0, Math.min(BD, s + CH - T));
    const L = left + (b - a) + right;
    const chunk = new Float32Array(L * N_MELS);
    chunk.set(data.subarray(a * N_MELS, b * N_MELS), left * N_MELS);
    preds.push(await runModel(chunk, L));
    if (onProgress) onProgress((c + 1) / starts.length);
  }
  const beat = new Float32Array(T).fill(-1000);
  const downbeat = new Float32Array(T).fill(-1000);
  for (let c = starts.length - 1; c >= 0; c--) {
    const s = starts[c];
    const p = preds[c];
    const L = p.beat.length;
    for (let j = BD; j < L - BD; j++) {
      const t = s + j;
      if (t >= 0 && t < T) {
        beat[t] = p.beat[j];
        downbeat[t] = p.downbeat[j];
      }
    }
  }
  return { beat, downbeat };
}

// ------------------------------------------------------------------- the DBN

const DBN = {
  minBpm: 55,
  maxBpm: 215,
  transitionLambda: 100,
  observationLambda: 16,
  threshold: 0.05,
  meters: [3, 4],
};

function beatIntervals() {
  const minInterval = (60 * FPS) / DBN.maxBpm;
  const maxInterval = (60 * FPS) / DBN.minBpm;
  const out = [];
  // np.arange(np.round(min), np.round(max) + 1); 42 values < num_tempi 60, so no log spacing
  for (let i = Math.round(minInterval); i <= Math.round(maxInterval); i++) out.push(i);
  return out;
}

function buildMeter(B) {
  const I = beatIntervals();
  const K = I.length;
  const cum = new Int32Array(K);
  let S = 0;
  for (let k = 0; k < K; k++) {
    cum[k] = S;
    S += I[k];
  }
  const N = B * S;
  const ptr = new Uint8Array(N);
  const beatOf = new Uint8Array(N);
  const border = 1 / DBN.observationLambda;
  for (let b = 0; b < B; b++) {
    for (let k = 0; k < K; k++) {
      const step = 1 / I[k];
      for (let p = 0; p < I[k]; p++) {
        const s = b * S + cum[k] + p;
        const pos = p * step + b; // np.linspace(0, 1, I, endpoint=False) + b
        let v = 0;
        if (pos % 1 < border) v = 1;
        if (pos < border) v = 2;
        ptr[s] = v;
        beatOf[s] = b;
      }
    }
  }
  // exponential_transition(from, to, lambda): rows are "from", normalized over "to"
  const logT = new Float64Array(K * K);
  const eps = 2.220446049250313e-16;
  for (let a = 0; a < K; a++) {
    const row = new Float64Array(K);
    let sum = 0;
    for (let c = 0; c < K; c++) {
      let pr = Math.exp(-DBN.transitionLambda * Math.abs(I[c] / I[a] - 1));
      if (pr <= eps) pr = 0;
      row[c] = pr;
      sum += pr;
    }
    for (let c = 0; c < K; c++) logT[a * K + c] = row[c] > 0 ? Math.log(row[c] / sum) : -Infinity;
  }
  return { B, I, K, cum, S, N, ptr, beatOf, logT };
}

let METERS = null;

function viterbi(m, act0, act1, first, n) {
  const { B, I, K, cum, S, N, ptr, logT } = m;
  let prev = new Float64Array(N).fill(Math.log(1 / N));
  let cur = new Float64Array(N);
  const bp = new Uint8Array(n * B * K);
  const dens = new Float64Array(3);
  const lastOf = new Int32Array(B * K);
  for (let b = 0; b < B; b++) for (let k = 0; k < K; k++) lastOf[b * K + k] = b * S + cum[k] + I[k] - 1;
  for (let f = 0; f < n; f++) {
    const a0 = act0[first + f];
    const a1 = act1[first + f];
    dens[0] = Math.log((1 - (a0 + a1)) / (DBN.observationLambda - 1));
    dens[1] = Math.log(a0);
    dens[2] = Math.log(a1);
    for (let b = 0; b < B; b++) {
      const pb = (b + B - 1) % B;
      for (let k = 0; k < K; k++) {
        const s0 = b * S + cum[k];
        const end = s0 + I[k];
        for (let s = s0 + 1; s < end; s++) cur[s] = prev[s - 1] + 0 + dens[ptr[s]];
        const d = dens[ptr[s0]];
        let best = -Infinity;
        let arg = 0;
        for (let kp = 0; kp < K; kp++) {
          const lt = logT[kp * K + k];
          if (lt === -Infinity) continue;
          const v = prev[lastOf[pb * K + kp]] + lt + d;
          if (v > best) {
            best = v;
            arg = kp;
          }
        }
        cur[s0] = best;
        bp[(f * B + b) * K + k] = arg;
      }
    }
    const t = prev;
    prev = cur;
    cur = t;
  }
  let state = 0;
  let logp = -Infinity;
  for (let s = 0; s < N; s++) {
    if (prev[s] > logp) {
      logp = prev[s];
      state = s;
    }
  }
  if (!Number.isFinite(logp)) return { path: null, logp };
  // which (beat, tempo) block each state sits in, for backtracking
  const blockOf = new Int32Array(N);
  for (let b = 0; b < B; b++) for (let k = 0; k < K; k++) {
    const s0 = b * S + cum[k];
    for (let p = 0; p < I[k]; p++) blockOf[s0 + p] = b * K + k;
  }
  const path = new Int32Array(n);
  path[n - 1] = state;
  for (let f = n - 1; f > 0; f--) {
    const blk = blockOf[state];
    const b = (blk / K) | 0;
    const k = blk % K;
    if (state > b * S + cum[k]) {
      state -= 1;
    } else {
      const kp = bp[(f * B + b) * K + k];
      state = lastOf[((b + B - 1) % B) * K + kp];
    }
    path[f - 1] = state;
  }
  return { path, logp };
}

// beatLogits, downbeatLogits: Float32Array of frame logits from the model.
// Returns { beats: [{ time, number }], meter, logps }.
export function trackBeats(beatLogits, downbeatLogits) {
  if (!METERS) METERS = DBN.meters.map(buildMeter);
  const T = beatLogits.length;
  const e = 1e-5;
  const act0 = new Float64Array(T);
  const act1 = new Float64Array(T);
  for (let t = 0; t < T; t++) {
    let bpr = 1 / (1 + Math.exp(-beatLogits[t]));
    let dpr = 1 / (1 + Math.exp(-downbeatLogits[t]));
    bpr = bpr * (1 - e) + e / 2;
    dpr = dpr * (1 - e) + e / 2;
    act0[t] = Math.max(bpr - dpr, e / 2);
    act1[t] = dpr;
  }
  // madmom threshold_activations: keep frames from the first to the last that reach 0.05
  let first = 0;
  let last = 0;
  let lo = -1;
  let hi = -1;
  for (let t = 0; t < T; t++) {
    if (act0[t] >= DBN.threshold || act1[t] >= DBN.threshold) {
      if (lo < 0) lo = t;
      hi = t;
    }
  }
  if (hi > 0) { // numpy idx.any() is false when the only index is 0
    first = lo;
    last = Math.min(T, hi + 1);
  }
  const n = last - first;
  if (n <= 0) return { beats: [], meter: null, logps: [] };
  const results = METERS.map((m) => viterbi(m, act0, act1, first, n));
  let best = 0;
  for (let i = 1; i < results.length; i++) if (results[i].logp > results[best].logp) best = i;
  const { path } = results[best];
  const m = METERS[best];
  const logps = results.map((r) => r.logp);
  if (!path) return { beats: [], meter: null, logps };
  const inRange = new Uint8Array(n);
  let any = false;
  for (let f = 0; f < n; f++) {
    inRange[f] = m.ptr[path[f]] >= 1 ? 1 : 0;
    if (inRange[f]) any = true;
  }
  if (!any) return { beats: [], meter: m.B, logps };
  const idx = [];
  if (inRange[0]) idx.push(0);
  for (let f = 1; f < n; f++) if (inRange[f] !== inRange[f - 1]) idx.push(f);
  if (inRange[n - 1]) idx.push(n);
  const beats = [];
  for (let i = 0; i + 1 < idx.length; i += 2) {
    const left = idx[i];
    const right = idx[i + 1];
    let peak = left;
    let pv = -Infinity;
    for (let r = left; r < right; r++) {
      if (act0[first + r] > pv) { pv = act0[first + r]; peak = r; }
      if (act1[first + r] > pv) { pv = act1[first + r]; peak = r; }
    }
    beats.push({ time: (peak + first) / FPS, number: m.beatOf[path[peak]] + 1 });
  }
  return { beats, meter: m.B, logps };
}

// Tempo from the beats: 60 / mean gap, using gaps within 15% of the median gap.
export function tempoOf(beats) {
  if (beats.length < 3) return null;
  const gaps = [];
  for (let i = 1; i < beats.length; i++) gaps.push(beats[i].time - beats[i - 1].time);
  const sorted = [...gaps].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const med = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const kept = gaps.filter((g) => Math.abs(g - med) <= 0.15 * med);
  const mean = kept.reduce((a, b) => a + b, 0) / kept.length;
  return 60 / mean;
}
