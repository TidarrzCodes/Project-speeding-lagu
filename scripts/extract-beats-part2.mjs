/**
 * Deterministic audio beat & transient extractor for Part 2: Serana — For Revenge.
 * Decodes `public/audio/serana-for-revenge.mp3` via ffmpeg to 22050 Hz mono s16le PCM,
 * computes multi-band spectral/energy onset flux, estimates BPM via autocorrelation,
 * and writes `src/data/beats_part2.json`.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const AUDIO_PATH = resolve(ROOT, 'public/audio/serana-for-revenge.mp3');
const OUTPUT_PATH = resolve(ROOT, 'src/data/beats_part2.json');

const SAMPLE_RATE = 22050;
const HOP_SIZE = 512; // ~23.22 ms per frame
const WIN_SIZE = 1024;
const VIDEO_FPS = 60;
const CLIP_DURATION_SEC = 60;

// Optional CLI arg: audioStartSec (default 0)
const audioStartSec = Number(process.argv[2] ?? 0);

console.log(`Decoding ${AUDIO_PATH} (start=${audioStartSec}s, duration=${CLIP_DURATION_SEC}s)...`);

const pcmBuffer = execFileSync(
  'ffmpeg',
  [
    '-v', 'error',
    '-ss', String(audioStartSec),
    '-t', String(CLIP_DURATION_SEC),
    '-i', AUDIO_PATH,
    '-ac', '1',
    '-ar', String(SAMPLE_RATE),
    '-f', 's16le',
    'pipe:1',
  ],
  { maxBuffer: 64 * 1024 * 1024 }
);

const sampleCount = Math.floor(pcmBuffer.length / 2);
const samples = new Float32Array(sampleCount);
for (let i = 0; i < sampleCount; i++) {
  samples[i] = pcmBuffer.readInt16LE(i * 2) / 32768;
}

const numFrames = Math.floor((sampleCount - WIN_SIZE) / HOP_SIZE);
const rms = new Float32Array(numFrames);
const zcr = new Float32Array(numFrames);
const highEnergy = new Float32Array(numFrames);

for (let f = 0; f < numFrames; f++) {
  const offset = f * HOP_SIZE;
  let sumSq = 0;
  let diffSq = 0;
  let crossings = 0;
  let prev = samples[offset];
  for (let i = 0; i < WIN_SIZE; i++) {
    const s = samples[offset + i];
    sumSq += s * s;
    const d = s - prev;
    diffSq += d * d;
    if ((s >= 0 && prev < 0) || (s < 0 && prev >= 0)) crossings++;
    prev = s;
  }
  rms[f] = Math.sqrt(sumSq / WIN_SIZE);
  highEnergy[f] = Math.sqrt(diffSq / WIN_SIZE);
  zcr[f] = crossings / WIN_SIZE;
}

// Compute onset novelty function (positive energy flux + high-frequency attack flux)
const novelty = new Float32Array(numFrames);
for (let f = 1; f < numFrames; f++) {
  const dRms = Math.max(0, rms[f] - rms[f - 1]);
  const dHigh = Math.max(0, highEnergy[f] - highEnergy[f - 1]);
  novelty[f] = dRms * 0.65 + dHigh * 0.35;
}

// Local adaptive threshold (moving mean + k * std over +/- 15 frames ~ 0.35s)
const halfWin = 15;
const normNovelty = new Float32Array(numFrames);
let maxNov = 1e-6;
for (let f = 0; f < numFrames; f++) {
  const a = Math.max(0, f - halfWin);
  const b = Math.min(numFrames - 1, f + halfWin);
  let mean = 0;
  for (let k = a; k <= b; k++) mean += novelty[k];
  mean /= b - a + 1;
  const val = Math.max(0, novelty[f] - mean * 1.15);
  normNovelty[f] = val;
  if (val > maxNov) maxNov = val;
}
for (let f = 0; f < numFrames; f++) {
  normNovelty[f] /= maxNov;
}

// Estimate BPM via autocorrelation of novelty between 60 and 180 BPM
const framesPerSec = SAMPLE_RATE / HOP_SIZE;
const minLag = Math.round((framesPerSec * 60) / 180);
const maxLag = Math.round((framesPerSec * 60) / 60);
let bestLag = minLag;
let bestCorr = -Infinity;
for (let lag = minLag; lag <= maxLag; lag++) {
  let corr = 0;
  for (let f = 0; f < numFrames - lag; f++) {
    corr += normNovelty[f] * normNovelty[f + lag];
  }
  if (corr > bestCorr) {
    bestCorr = corr;
    bestLag = lag;
  }
}
const estimatedBpm = Number(((framesPerSec * 60) / bestLag).toFixed(2));

// Peak picking with minimum spacing of 0.22s (~270 BPM ceiling)
const minSpacingFrames = Math.round(0.22 * framesPerSec);
const rawPeaks = [];
for (let f = 2; f < numFrames - 2; f++) {
  const v = normNovelty[f];
  if (
    v >= 0.08 &&
    v >= normNovelty[f - 1] &&
    v >= normNovelty[f + 1] &&
    v >= normNovelty[f - 2] &&
    v >= normNovelty[f + 2]
  ) {
    const sec = (f * HOP_SIZE) / SAMPLE_RATE;
    if (rawPeaks.length > 0 && f - rawPeaks[rawPeaks.length - 1].hopFrame < minSpacingFrames) {
      if (v > rawPeaks[rawPeaks.length - 1].strength) {
        rawPeaks[rawPeaks.length - 1] = {
          hopFrame: f,
          sec: Number(sec.toFixed(3)),
          frame: Math.round(sec * VIDEO_FPS),
          strength: Number(v.toFixed(4)),
          rms: Number(rms[f].toFixed(4)),
        };
      }
    } else {
      rawPeaks.push({
        hopFrame: f,
        sec: Number(sec.toFixed(3)),
        frame: Math.round(sec * VIDEO_FPS),
        strength: Number(v.toFixed(4)),
        rms: Number(rms[f].toFixed(4)),
      });
    }
  }
}

const peaks = rawPeaks.map(({ sec, frame, strength, rms: r }) => ({
  sec,
  frame,
  strength,
  rms: r,
}));

// Also compute 1-second RMS energy summary for debugging / section inspection
const energyBySec = [];
for (let s = 0; s < CLIP_DURATION_SEC; s++) {
  const startF = Math.floor(s * framesPerSec);
  const endF = Math.min(numFrames, Math.floor((s + 1) * framesPerSec));
  let sum = 0;
  for (let f = startF; f < endF; f++) sum += rms[f];
  energyBySec.push(Number((sum / Math.max(1, endF - startF)).toFixed(4)));
}

const result = {
  track: 'Serana — For Revenge',
  audioFile: 'audio/serana-for-revenge.mp3',
  audioStartSec,
  durationSec: CLIP_DURATION_SEC,
  fps: VIDEO_FPS,
  totalFrames: CLIP_DURATION_SEC * VIDEO_FPS,
  bpm: estimatedBpm,
  peakCount: peaks.length,
  peaks,
  energyBySec,
};

mkdirSync(dirname(OUTPUT_PATH), { recursive: true });
writeFileSync(OUTPUT_PATH, JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(`Wrote ${OUTPUT_PATH} | BPM=${estimatedBpm} | Peaks=${peaks.length}`);

// Print key window peaks around 14-26s, 30-36s, 36-42s, 42-48s, 54-60s
const showWindow = (label, a, b) => {
  const list = peaks.filter((p) => p.sec >= a && p.sec <= b).sort((x, y) => y.strength - x.strength).slice(0, 4);
  console.log(`${label} (${a}-${b}s):`, list.map((p) => `${p.sec}s(f${p.frame},str=${p.strength})`).join(', '));
};
showWindow('Scene 4-5 (Ferrari)', 14, 26);
showWindow('Scene 7 (Phone On)', 30, 36);
showWindow('Scene 8 (Raindrop)', 36, 42);
showWindow('Scene 9 (Siren Reff)', 42, 48);
showWindow('Scene 11 (Outro)', 54, 60);
