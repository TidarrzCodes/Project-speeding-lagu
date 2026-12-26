import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.resolve(ROOT_DIR, 'out');
const BUILD_DIR = path.resolve(ROOT_DIR, 'build');
const STATE_DIR = path.resolve(ROOT_DIR, '.remotion');
const HISTORY_FILE = path.join(STATE_DIR, 'dashboard-history.json');
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '0.0.0.0';

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(STATE_DIR, { recursive: true });

const COMPOSITIONS = [
  {
    id: 'JakartaHariIni',
    label: 'Jakarta Hari Ini (82s · 1080×1920 · 60fps)',
    defaultOut: 'jakarta-hari-ini.mp4',
    totalFrames: 4920,
    fps: 60,
    width: 1080,
    height: 1920,
  },
  {
    id: 'Part2Serana60s',
    label: 'Part 2 Serana (60s · 1080×1920 · 60fps)',
    defaultOut: 'part2-serana-60s.mp4',
    totalFrames: 3600,
    fps: 60,
    width: 1080,
    height: 1920,
  },
];

const MIME_TYPES = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

const MAX_LOG_LINES = 400;
const sseClients = new Set();

let activeChild = null;
let activeJob = null;
let jobHistory = loadHistory();
let lastTelemetry = {
  hostname: os.hostname(),
  platform: `${os.platform()} ${os.arch()}`,
  cpuCount: os.cpus().length,
  cpuLoad1m: 0,
  memTotalBytes: os.totalmem(),
  memUsedBytes: os.totalmem() - os.freemem(),
  gpu: null,
  updatedAt: Date.now(),
};

function loadHistory() {
  try {
    const raw = fs.readFileSync(HISTORY_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 20) : [];
  } catch {
    return [];
  }
}

function saveHistory() {
  try {
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(jobHistory.slice(0, 20), null, 2), 'utf8');
  } catch {
    // Non-fatal if disk is read-only or busy
  }
}

function stripAnsi(str) {
  return str.replace(/\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g, '');
}

function broadcast(event, payload) {
  const data = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(data);
    } catch {
      sseClients.delete(res);
    }
  }
}

function getPublicJob(job) {
  if (!job) return null;
  const { logs, ...rest } = job;
  return {
    ...rest,
    elapsedSec: job.finishedAt
      ? Math.max(0, (job.finishedAt - job.startedAt) / 1000)
      : Math.max(0, (Date.now() - job.startedAt) / 1000),
    logCount: logs ? logs.length : 0,
  };
}

function listOutputFiles() {
  try {
    return fs
      .readdirSync(OUT_DIR)
      .filter((name) => !name.startsWith('.'))
      .map((name) => {
        const full = path.join(OUT_DIR, name);
        const stat = fs.statSync(full);
        if (!stat.isFile()) return null;
        const ext = path.extname(name).toLowerCase();
        return {
          name,
          ext,
          size: stat.size,
          mtimeMs: stat.mtimeMs,
          mtimeIso: stat.mtime.toISOString(),
          isVideo: ext === '.mp4' || ext === '.webm' || ext === '.mov' || ext === '.mkv',
          isActiveOutput: Boolean(
            activeJob && activeJob.status === 'running' && activeJob.outputFile === name,
          ),
        };
      })
      .filter(Boolean)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
  } catch {
    return [];
  }
}

function getSafeFilePath(rawName) {
  let decoded;
  try {
    decoded = decodeURIComponent(rawName);
  } catch {
    return null;
  }
  const fileName = path.basename(decoded);
  if (!fileName || fileName.startsWith('.') || fileName.includes('..')) return null;
  const fullPath = path.resolve(OUT_DIR, fileName);
  if (!fullPath.startsWith(OUT_DIR + path.sep)) return null;
  return { fileName, fullPath };
}

function sanitizeOutputName(input) {
  const cleaned = path
    .basename(String(input || '').trim())
    .replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!cleaned || cleaned.startsWith('.')) return null;
  if (!/\.(mp4|webm|mov|mkv|gif)$/i.test(cleaned)) {
    return `${cleaned}.mp4`;
  }
  return cleaned;
}

function pollTelemetry() {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const load = os.loadavg();

  const updateBase = (gpu) => {
    lastTelemetry = {
      hostname: os.hostname(),
      platform: `${os.platform()} ${os.arch()}`,
      cpuCount: os.cpus().length,
      cpuLoad1m: Number((load[0] || 0).toFixed(2)),
      memTotalBytes: totalMem,
      memUsedBytes: totalMem - freeMem,
      gpu,
      updatedAt: Date.now(),
    };
    broadcast('telemetry', lastTelemetry);
    if (activeJob && activeJob.status === 'running') {
      broadcast('job', getPublicJob(activeJob));
    }
  };

  execFile(
    'nvidia-smi',
    [
      '--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu',
      '--format=csv,noheader,nounits',
    ],
    { timeout: 1500 },
    (err, stdout) => {
      if (err || !stdout || !stdout.trim()) {
        updateBase(null);
        return;
      }
      const line = stdout.trim().split(/\r?\n/)[0];
      const parts = line.split(',').map((s) => s.trim());
      if (parts.length >= 5) {
        updateBase({
          name: parts[0],
          utilPct: Number(parts[1]) || 0,
          vramUsedMiB: Number(parts[2]) || 0,
          vramTotalMiB: Number(parts[3]) || 0,
          tempC: Number(parts[4]) || 0,
        });
      } else {
        updateBase(null);
      }
    },
  );
}

setInterval(pollTelemetry, 2000).unref();
pollTelemetry();

function parseRemotionProgress(line, job) {
  const clean = stripAnsi(line).trim();
  if (!clean) return;

  if (/bundling/i.test(clean)) {
    job.phase = 'Bundling';
    const pctMatch = clean.match(/(\d+(?:\.\d+)?)%/);
    if (pctMatch) {
      job.phaseDetail = `Bundling ${pctMatch[1]}%`;
    }
  }

  // Matches Remotion CLI output like: "Rendered 120/3600" or "Rendering frames 120/3600" or "120/3600 (3%)"
  const renderFrames = clean.match(/(?:rendered|rendering(?:\s+frames)?)\D*(\d+)\s*\/\s*(\d+)/i);
  if (renderFrames) {
    const cur = Number(renderFrames[1]);
    const tot = Number(renderFrames[2]);
    if (tot > 0) {
      job.phase = 'Rendering';
      job.currentFrame = cur;
      job.totalFrames = tot;
      job.progress = Math.min(99, Number(((cur / tot) * 100).toFixed(1)));
      if (!job.renderStartedAt) {
        job.renderStartedAt = Date.now();
      }
      const renderSec = (Date.now() - job.renderStartedAt) / 1000;
      if (renderSec > 1 && cur > 0) {
        const fps = cur / renderSec;
        job.renderFps = Number(fps.toFixed(2));
        job.etaSec = Math.max(0, Math.round((tot - cur) / fps));
      }
      return;
    }
  }

  const encodeFrames = clean.match(/(?:encoded|encoding|stitching)\D*(\d+)\s*\/\s*(\d+)/i);
  if (encodeFrames) {
    const cur = Number(encodeFrames[1]);
    const tot = Number(encodeFrames[2]);
    if (tot > 0) {
      job.phase = 'Encoding';
      job.currentFrame = cur;
      job.totalFrames = tot;
      job.progress = Math.min(99.5, Number(((cur / tot) * 100).toFixed(1)));
      return;
    }
  }

  if (/stitching|encoding/i.test(clean) && job.phase !== 'Done') {
    job.phase = 'Encoding';
  }

  // Generic percentage fallback
  const genericPct = clean.match(/(\d+(?:\.\d+)?)%/);
  if (genericPct && job.phase === 'Rendering') {
    const val = Number(genericPct[1]);
    if (!Number.isNaN(val) && val >= 0 && val <= 100) {
      job.progress = Math.min(99.5, val);
    }
  }
}

function appendJobLog(job, text, streamName) {
  const chunks = String(text).split(/\r\n|\n|\r/);
  for (const rawLine of chunks) {
    const clean = stripAnsi(rawLine).trimEnd();
    if (!clean.trim()) continue;

    parseRemotionProgress(clean, job);

    const entry = {
      ts: Date.now(),
      stream: streamName,
      text: clean,
    };
    job.logs.push(entry);
    if (job.logs.length > MAX_LOG_LINES) {
      job.logs.splice(0, job.logs.length - MAX_LOG_LINES);
    }
    broadcast('log', entry);
  }
  broadcast('job', getPublicJob(job));
}

function resolveRemotionBinary() {
  const binName = process.platform === 'win32' ? 'remotion.cmd' : 'remotion';
  const localBin = path.join(ROOT_DIR, 'node_modules', '.bin', binName);
  if (fs.existsSync(localBin)) {
    return { cmd: localBin, prefixArgs: [] };
  }
  return {
    cmd: process.platform === 'win32' ? 'npx.cmd' : 'npx',
    prefixArgs: ['remotion'],
  };
}

function getBundleInfo() {
  try {
    const indexHtml = path.join(BUILD_DIR, 'index.html');
    const stat = fs.statSync(indexHtml);
    return {
      exists: true,
      mtimeIso: stat.mtime.toISOString(),
    };
  } catch {
    return { exists: false, mtimeIso: null };
  }
}

function startBundleJob() {
  if (activeChild && activeJob && activeJob.status === 'running') {
    return { error: 'Proses lain sedang berjalan. Hentikan dulu.', status: 409 };
  }

  const { cmd, prefixArgs } = resolveRemotionBinary();
  const args = ['bundle', '--out-dir', 'build'];
  const fullArgs = [...prefixArgs, ...args];

  const job = {
    id: `bundle_${Date.now()}`,
    compositionId: 'BUNDLE',
    outputFile: 'build/',
    command: `remotion ${args.join(' ')}`,
    status: 'running',
    phase: 'Bundling',
    phaseDetail: 'Membuat cached bundle di build/ (100% CPU, GPU idle saat bundling)',
    progress: 0,
    currentFrame: 0,
    totalFrames: 0,
    renderFps: 0,
    etaSec: null,
    startedAt: Date.now(),
    renderStartedAt: null,
    finishedAt: null,
    exitCode: null,
    logs: [],
  };

  activeJob = job;
  const child = spawn(cmd, fullArgs, {
    cwd: ROOT_DIR,
    env: { ...process.env, FORCE_COLOR: '0' },
    shell: process.platform === 'win32',
  });
  activeChild = child;

  appendJobLog(job, `$ ${job.command}`, 'system');
  child.stdout.on('data', (c) => appendJobLog(job, c.toString('utf8'), 'stdout'));
  child.stderr.on('data', (c) => appendJobLog(job, c.toString('utf8'), 'stderr'));
  child.on('error', (err) => appendJobLog(job, `Process error: ${err.message}`, 'stderr'));
  child.on('close', (code) => {
    activeChild = null;
    job.finishedAt = Date.now();
    job.exitCode = code;
    job.status = code === 0 ? 'completed' : 'failed';
    job.phase = code === 0 ? 'Bundle Ready' : 'Bundle Failed';
    job.progress = code === 0 ? 100 : job.progress;
    appendJobLog(
      job,
      code === 0 ? 'Bundle selesai disimpan di build/. Render berikutnya akan jauh lebih cepat.' : `Bundle gagal (exit ${code}).`,
      code === 0 ? 'system' : 'stderr',
    );
    broadcast('job', getPublicJob(job));
    broadcast('bundle', getBundleInfo());
  });

  return { job: getPublicJob(job), status: 200 };
}

function runGpuCheck(gl) {
  return new Promise((resolve) => {
    const { cmd, prefixArgs } = resolveRemotionBinary();
    const args = ['gpu', '--chrome-mode=chrome-for-testing'];
    if (gl && gl !== 'auto' && ['angle', 'angle-egl', 'egl', 'vulkan', 'swangle', 'swiftshader'].includes(gl)) {
      args.push(`--gl=${gl}`);
    }
    const child = spawn(cmd, [...prefixArgs, ...args], {
      cwd: ROOT_DIR,
      env: { ...process.env, FORCE_COLOR: '0' },
      shell: process.platform === 'win32',
    });

    let out = '';
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
    }, 120000);

    child.stdout.on('data', (c) => {
      out += stripAnsi(c.toString('utf8'));
    });
    child.stderr.on('data', (c) => {
      out += stripAnsi(c.toString('utf8'));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code, command: `remotion ${args.join(' ')}`, output: out.trim() });
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ exitCode: -1, command: `remotion ${args.join(' ')}`, output: err.message });
    });
  });
}

function startRenderJob(body) {
  if (activeChild && activeJob && activeJob.status === 'running') {
    return { error: 'Render sedang berjalan. Hentikan dulu sebelum memulai render baru.', status: 409 };
  }

  const compositionId = String(body.compositionId || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(compositionId)) {
    return { error: 'Composition ID tidak valid.', status: 400 };
  }

  const outputFile = sanitizeOutputName(body.outputFile || `${compositionId}.mp4`);
  if (!outputFile) {
    return { error: 'Nama file output tidak valid.', status: 400 };
  }

  const outputRel = path.join('out', outputFile);
  const useCachedBundle = Boolean(body.useCachedBundle) && getBundleInfo().exists;
  const args = useCachedBundle
    ? ['render', 'build', compositionId, outputRel]
    : ['render', compositionId, outputRel];

  const codec = String(body.codec || 'h264').trim();
  if (['h264', 'h265', 'vp8', 'vp9', 'prores', 'gif'].includes(codec)) {
    args.push(`--codec=${codec}`);
  }

  const scale = Number(body.scale);
  if (!Number.isNaN(scale) && scale > 0.1 && scale <= 2 && scale !== 1) {
    args.push(`--scale=${scale}`);
  }

  const concurrency = String(body.concurrency || '').trim();
  if (concurrency && /^\d+$/.test(concurrency)) {
    const n = Number(concurrency);
    if (n >= 1 && n <= 64) {
      args.push(`--concurrency=${n}`);
    }
  }

  const crf = String(body.crf || '').trim();
  if (crf && /^\d+$/.test(crf)) {
    const n = Number(crf);
    if (n >= 0 && n <= 51) {
      args.push(`--crf=${n}`);
    }
  }

  const gl = String(body.gl || 'auto').trim();
  if (gl !== 'auto' && ['angle', 'angle-egl', 'egl', 'vulkan', 'swangle', 'swiftshader'].includes(gl)) {
    args.push(`--gl=${gl}`);
  }

  const frameRange = String(body.frameRange || '').trim();
  if (frameRange) {
    if (!/^\d+(-\d+)?$/.test(frameRange)) {
      return { error: 'Format frame range harus angka atau start-end (contoh: 0-300).', status: 400 };
    }
    args.push(`--frames=${frameRange}`);
  }

  const propsRaw = String(body.props || '').trim();
  if (propsRaw) {
    try {
      const parsed = JSON.parse(propsRaw);
      args.push(`--props=${JSON.stringify(parsed)}`);
    } catch {
      return { error: 'JSON props tidak valid.', status: 400 };
    }
  }

  const compMeta = COMPOSITIONS.find((c) => c.id === compositionId);
  const { cmd, prefixArgs } = resolveRemotionBinary();
  const fullArgs = [...prefixArgs, ...args];

  const job = {
    id: `job_${Date.now()}`,
    compositionId,
    outputFile,
    command: `remotion ${args.join(' ')}`,
    status: 'running',
    phase: 'Starting',
    phaseDetail: '',
    progress: 0,
    currentFrame: 0,
    totalFrames: compMeta ? compMeta.totalFrames : 0,
    renderFps: 0,
    etaSec: null,
    startedAt: Date.now(),
    renderStartedAt: null,
    finishedAt: null,
    exitCode: null,
    logs: [],
  };

  activeJob = job;

  const child = spawn(cmd, fullArgs, {
    cwd: ROOT_DIR,
    env: { ...process.env, FORCE_COLOR: '0' },
    shell: process.platform === 'win32',
  });
  activeChild = child;

  appendJobLog(job, `$ ${job.command}`, 'system');
  broadcast('files', listOutputFiles());

  child.stdout.on('data', (chunk) => appendJobLog(job, chunk.toString('utf8'), 'stdout'));
  child.stderr.on('data', (chunk) => appendJobLog(job, chunk.toString('utf8'), 'stderr'));

  child.on('error', (err) => {
    appendJobLog(job, `Process error: ${err.message}`, 'stderr');
  });

  child.on('close', (code, signal) => {
    activeChild = null;
    job.finishedAt = Date.now();
    job.exitCode = code;

    if (job.status === 'cancelling') {
      job.status = 'cancelled';
      job.phase = 'Cancelled';
      appendJobLog(job, `Render dibatalkan (signal: ${signal || 'SIGTERM'}).`, 'system');
    } else if (code === 0) {
      job.status = 'completed';
      job.phase = 'Completed';
      job.progress = 100;
      if (job.totalFrames > 0) job.currentFrame = job.totalFrames;
      job.etaSec = 0;
      appendJobLog(job, `Render selesai: out/${job.outputFile}`, 'system');
    } else {
      job.status = 'failed';
      job.phase = 'Failed';
      appendJobLog(job, `Render gagal dengan exit code ${code}.`, 'stderr');
    }

    const summary = getPublicJob(job);
    jobHistory.unshift(summary);
    jobHistory = jobHistory.slice(0, 20);
    saveHistory();

    broadcast('job', summary);
    broadcast('history', jobHistory);
    broadcast('files', listOutputFiles());
  });

  return { job: getPublicJob(job), status: 200 };
}

function stopRenderJob() {
  if (!activeChild || !activeJob || activeJob.status !== 'running') {
    return { error: 'Tidak ada proses render yang sedang berjalan.', status: 400 };
  }

  activeJob.status = 'cancelling';
  activeJob.phase = 'Stopping...';
  broadcast('job', getPublicJob(activeJob));

  const pid = activeChild.pid;
  if (process.platform === 'win32' && pid) {
    execFile('taskkill', ['/pid', String(pid), '/T', '/F'], () => {});
  } else {
    try {
      activeChild.kill('SIGTERM');
    } catch {
      // ignore
    }
    setTimeout(() => {
      if (activeChild && activeChild.pid === pid) {
        try {
          activeChild.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
    }, 3000).unref();
  }

  return { ok: true, status: 200 };
}

function serveFile(req, res, fullPath, fileName, asAttachment) {
  let stat;
  try {
    stat = fs.statSync(fullPath);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('File not found');
    return;
  }

  if (!stat.isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('File not found');
    return;
  }

  const ext = path.extname(fileName).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const totalSize = stat.size;
  const headers = {
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-cache',
  };

  if (asAttachment) {
    headers['Content-Disposition'] = `attachment; filename="${fileName.replaceAll('"', '')}"`;
  }

  const range = req.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match) {
      res.writeHead(416, { 'Content-Range': `bytes */${totalSize}` });
      res.end();
      return;
    }

    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Math.min(Number(match[2]), totalSize - 1) : totalSize - 1;
    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= totalSize) {
      res.writeHead(416, { 'Content-Range': `bytes */${totalSize}` });
      res.end();
      return;
    }

    headers['Content-Range'] = `bytes ${start}-${end}/${totalSize}`;
    headers['Content-Length'] = String(end - start + 1);
    res.writeHead(206, headers);
    fs.createReadStream(fullPath, { start, end }).pipe(res);
    return;
  }

  headers['Content-Length'] = String(totalSize);
  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(fullPath).pipe(res);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 64) {
        reject(new Error('Body too large'));
      }
    });
    req.on('end', () => {
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

function renderDashboardHtml() {
  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>NexMation Render Console</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #08090c;
      --surface: #0f1116;
      --surface-2: #151821;
      --border: #222633;
      --border-strong: #2f3547;
      --text: #f3f5f8;
      --muted: #8b93a7;
      --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
      --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
      --ok: #22c55e;
      --warn: #eab308;
      --err: #ef4444;
      --info: #38bdf8;
    }

    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--text);
      font-family: var(--sans);
      font-size: 14px;
      line-height: 1.5;
    }

    .topbar {
      position: sticky;
      top: 0;
      z-index: 20;
      background: rgba(8, 9, 12, 0.9);
      backdrop-filter: blur(10px);
      border-bottom: 1px solid var(--border);
      padding: 12px 20px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      flex-wrap: wrap;
    }

    .brand {
      display: flex;
      align-items: center;
      gap: 12px;
    }

    .brand-mark {
      width: 32px;
      height: 32px;
      border-radius: 8px;
      border: 1px solid var(--border-strong);
      background: var(--surface-2);
      display: grid;
      place-items: center;
      font-family: var(--mono);
      font-weight: 700;
      font-size: 13px;
    }

    .brand-title {
      font-weight: 650;
      letter-spacing: -0.02em;
      font-size: 15px;
    }

    .brand-sub {
      font-family: var(--mono);
      font-size: 11px;
      color: var(--muted);
      letter-spacing: 0.06em;
      text-transform: uppercase;
    }

    .telemetry-bar {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      font-family: var(--mono);
      font-size: 12px;
    }

    .chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 5px 10px;
      border-radius: 999px;
      background: var(--surface);
      border: 1px solid var(--border);
      color: var(--text);
      white-space: nowrap;
    }

    .chip .lbl { color: var(--muted); }

    .dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--muted);
    }
    .dot.ok { background: var(--ok); box-shadow: 0 0 8px rgba(34, 197, 94, 0.55); }
    .dot.warn { background: var(--warn); box-shadow: 0 0 8px rgba(234, 179, 8, 0.55); }
    .dot.err { background: var(--err); }

    main {
      max-width: 1280px;
      margin: 0 auto;
      padding: 20px;
      display: grid;
      gap: 18px;
    }

    .grid-top {
      display: grid;
      grid-template-columns: 1.15fr 0.85fr;
      gap: 18px;
    }

    @media (max-width: 960px) {
      .grid-top { grid-template-columns: 1fr; }
    }

    .panel {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 18px;
      min-width: 0;
    }

    .panel-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 14px;
      flex-wrap: wrap;
    }

    .panel-kicker {
      font-family: var(--mono);
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: var(--muted);
    }

    .panel-title {
      margin: 2px 0 0;
      font-size: 17px;
      font-weight: 650;
      letter-spacing: -0.02em;
    }

    .badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 10px;
      border-radius: 6px;
      font-family: var(--mono);
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      border: 1px solid var(--border);
      background: var(--surface-2);
      color: var(--muted);
    }
    .badge.running { border-color: rgba(234, 179, 8, 0.4); color: var(--warn); background: rgba(234, 179, 8, 0.08); }
    .badge.completed { border-color: rgba(34, 197, 94, 0.4); color: var(--ok); background: rgba(34, 197, 94, 0.08); }
    .badge.failed { border-color: rgba(239, 68, 68, 0.4); color: var(--err); background: rgba(239, 68, 68, 0.08); }
    .badge.cancelled { border-color: var(--border-strong); color: var(--muted); }

    .progress-wrap {
      margin: 14px 0;
    }

    .progress-meta {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      margin-bottom: 8px;
      font-family: var(--mono);
    }

    .progress-pct {
      font-size: 28px;
      font-weight: 700;
      letter-spacing: -0.03em;
    }

    .progress-track {
      height: 10px;
      border-radius: 999px;
      background: var(--surface-2);
      border: 1px solid var(--border);
      overflow: hidden;
    }

    .progress-fill {
      height: 100%;
      width: 0%;
      background: linear-gradient(90deg, #e5e7eb, #ffffff);
      transition: width 220ms cubic-bezier(0.22, 1, 0.36, 1);
    }
    .progress-fill.running {
      background: linear-gradient(90deg, #f59e0b, #fde047);
    }
    .progress-fill.completed {
      background: linear-gradient(90deg, #16a34a, #4ade80);
    }
    .progress-fill.failed {
      background: #ef4444;
    }

    .metrics {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 10px;
      margin-top: 14px;
    }

    @media (max-width: 640px) {
      .metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }

    .metric {
      background: var(--surface-2);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 10px 12px;
    }

    .metric-label {
      font-size: 11px;
      color: var(--muted);
      font-family: var(--mono);
      text-transform: uppercase;
    }

    .metric-val {
      margin-top: 4px;
      font-size: 15px;
      font-weight: 650;
      font-family: var(--mono);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .cmd-box {
      margin-top: 12px;
      padding: 9px 12px;
      background: #0a0c10;
      border: 1px solid var(--border);
      border-radius: 8px;
      font-family: var(--mono);
      font-size: 12px;
      color: var(--muted);
      overflow-x: auto;
      white-space: nowrap;
    }

    .log-box {
      margin-top: 12px;
      height: 220px;
      overflow-y: auto;
      background: #07080b;
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 10px 12px;
      font-family: var(--mono);
      font-size: 11.5px;
      line-height: 1.5;
      color: #c9d1e0;
    }

    .log-line { white-space: pre-wrap; word-break: break-word; }
    .log-line.stderr { color: #fca5a5; }
    .log-line.system { color: #93c5fd; }

    .form-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
    }
    .form-full { grid-column: 1 / -1; }

    label.field {
      display: flex;
      flex-direction: column;
      gap: 5px;
      font-size: 12px;
      color: var(--muted);
    }

    input, select {
      width: 100%;
      padding: 9px 11px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--surface-2);
      color: var(--text);
      font-family: var(--mono);
      font-size: 12.5px;
      outline: none;
    }
    input:focus, select:focus { border-color: var(--border-strong); }

    .btn-row {
      display: flex;
      gap: 10px;
      flex-wrap: wrap;
      margin-top: 14px;
    }

    button, a.btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 7px;
      padding: 9px 14px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--surface-2);
      color: var(--text);
      font-family: var(--sans);
      font-size: 13px;
      font-weight: 600;
      text-decoration: none;
      cursor: pointer;
      transition: background 120ms ease, border-color 120ms ease, opacity 120ms ease;
    }

    button:hover:not(:disabled), a.btn:hover {
      background: #1d2230;
      border-color: var(--border-strong);
    }

    button:disabled { opacity: 0.45; cursor: not-allowed; }

    .btn-primary {
      background: #ffffff;
      color: #090a0d;
      border-color: #ffffff;
    }
    .btn-primary:hover:not(:disabled) {
      background: #e5e7eb;
      border-color: #e5e7eb;
    }

    .btn-danger {
      background: rgba(239, 68, 68, 0.12);
      color: #fca5a5;
      border-color: rgba(239, 68, 68, 0.35);
    }
    .btn-danger:hover:not(:disabled) {
      background: rgba(239, 68, 68, 0.22);
      border-color: rgba(239, 68, 68, 0.6);
    }

    .btn-sm { padding: 6px 10px; font-size: 12px; }

    .files-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(310px, 1fr));
      gap: 14px;
    }

    .file-card {
      background: var(--surface-2);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .file-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 8px;
    }

    .file-name {
      font-family: var(--mono);
      font-size: 13px;
      font-weight: 600;
      word-break: break-all;
    }

    .file-meta {
      font-family: var(--mono);
      font-size: 11.5px;
      color: var(--muted);
    }

    video.preview {
      width: 100%;
      max-height: 260px;
      border-radius: 8px;
      background: #000;
      border: 1px solid var(--border);
    }

    .history-table {
      width: 100%;
      border-collapse: collapse;
      font-family: var(--mono);
      font-size: 12px;
    }
    .history-table th, .history-table td {
      text-align: left;
      padding: 9px 10px;
      border-bottom: 1px solid var(--border);
    }
    .history-table th {
      color: var(--muted);
      font-weight: 500;
      font-size: 11px;
      text-transform: uppercase;
    }
    .empty {
      color: var(--muted);
      font-size: 13px;
      padding: 12px 0;
    }

    .toast {
      position: fixed;
      right: 20px;
      bottom: 20px;
      padding: 10px 14px;
      border-radius: 10px;
      background: var(--surface-2);
      border: 1px solid var(--border-strong);
      font-size: 13px;
      box-shadow: 0 12px 30px rgba(0, 0, 0, 0.5);
      opacity: 0;
      pointer-events: none;
      transform: translateY(8px);
      transition: opacity 150ms ease, transform 150ms ease;
      z-index: 50;
    }
    .toast.show { opacity: 1; transform: translateY(0); }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="brand">
      <div class="brand-mark">NM</div>
      <div>
        <div class="brand-title">NexMation Render Console</div>
        <div class="brand-sub" id="hostSub">0.0.0.0:${PORT} · REMOTION GPU WORKER</div>
      </div>
    </div>
    <div class="telemetry-bar">
      <span class="chip"><span class="dot" id="sseDot"></span><span id="sseStatus">Connecting</span></span>
      <span class="chip" id="gpuChip"><span class="lbl">GPU</span> <span id="gpuVal">-</span></span>
      <span class="chip"><span class="lbl">RAM</span> <span id="ramVal">-</span></span>
      <span class="chip"><span class="lbl">CPU</span> <span id="cpuVal">-</span></span>
    </div>
  </header>

  <main>
    <section class="grid-top">
      <!-- Active Render Status -->
      <div class="panel">
        <div class="panel-head">
          <div>
            <div class="panel-kicker">Status Rendering Real-Time</div>
            <h2 class="panel-title" id="jobTitle">Idle — Siap Render</h2>
          </div>
          <span class="badge" id="jobBadge">IDLE</span>
        </div>

        <div class="progress-wrap">
          <div class="progress-meta">
            <span class="progress-pct" id="progressPct">0.0%</span>
            <span style="color: var(--muted); font-size: 12px;" id="progressPhase">Menunggu perintah render</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill" id="progressFill"></div>
          </div>
        </div>

        <div class="metrics">
          <div class="metric">
            <div class="metric-label">Frame</div>
            <div class="metric-val" id="mFrames">0 / 0</div>
          </div>
          <div class="metric">
            <div class="metric-label">Speed</div>
            <div class="metric-val" id="mFps">- fps</div>
          </div>
          <div class="metric">
            <div class="metric-label">Elapsed</div>
            <div class="metric-val" id="mElapsed">00:00</div>
          </div>
          <div class="metric">
            <div class="metric-label">ETA</div>
            <div class="metric-val" id="mEta">--:--</div>
          </div>
        </div>

        <div class="cmd-box" id="cmdBox">$ belum ada perintah berjalan</div>

        <div class="log-box" id="logBox"></div>

        <div class="btn-row">
          <button class="btn-danger" id="stopBtn" disabled>Hentikan Render</button>
          <button id="clearLogBtn">Bersihkan Log</button>
          <a class="btn btn-primary" id="quickDownloadBtn" style="display:none;" href="#">Download Hasil</a>
        </div>
      </div>

      <!-- Start Render Form -->
      <div class="panel">
        <div class="panel-head">
          <div>
            <div class="panel-kicker">Kontrol Eksekusi</div>
            <h2 class="panel-title">Jalankan Render Baru</h2>
          </div>
        </div>

        <form id="renderForm">
          <div class="form-grid">
            <label class="field form-full">
              Composition
              <select id="compositionId" name="compositionId"></select>
            </label>

            <label class="field form-full">
              Output Filename (disimpan di out/)
              <input id="outputFile" name="outputFile" placeholder="jakarta-hari-ini.mp4" required />
            </label>

            <label class="field">
              Resolusi / Scale
              <select id="scale" name="scale">
                <option value="1">100% — 1080×1920 (Full HD)</option>
                <option value="0.6667">67% — 720×1280 (HD Cepat)</option>
                <option value="0.4444">44% — 480×854 (Preview)</option>
              </select>
            </label>

            <label class="field">
              Codec
              <select id="codec" name="codec">
                <option value="h264">h264 (MP4)</option>
                <option value="h265">h265 (HEVC)</option>
                <option value="vp9">vp9 (WebM)</option>
              </select>
            </label>

            <label class="field">
              GL Backend
              <select id="gl" name="gl">
                <option value="auto">Auto (Config)</option>
                <option value="angle-egl">angle-egl (Linux NVIDIA)</option>
                <option value="angle">angle (Windows D3D11)</option>
                <option value="egl">egl</option>
                <option value="vulkan">vulkan</option>
                <option value="swangle">swangle (CPU Fallback)</option>
              </select>
            </label>

            <label class="field">
              Concurrency (disarankan 2–3 utk 3D)
              <input id="concurrency" name="concurrency" type="number" min="1" max="64" value="2" placeholder="2" />
            </label>

            <label class="field">
              CRF Quality (opsional, 18-28)
              <input id="crf" name="crf" type="number" min="0" max="51" placeholder="default" />
            </label>

            <label class="field">
              Frame Range (opsional)
              <input id="frameRange" name="frameRange" placeholder="contoh: 0-300" />
            </label>

            <label class="field form-full" style="flex-direction:row;align-items:center;gap:8px;cursor:pointer;color:var(--text);">
              <input id="useCachedBundle" name="useCachedBundle" type="checkbox" style="width:auto;" />
              <span>Pakai Cached Bundle (<code>build/</code>) — skip bundling</span>
              <span id="bundleStatus" style="margin-left:auto;font-family:var(--mono);font-size:11px;color:var(--muted);">Belum ada</span>
            </label>
          </div>

          <div class="btn-row">
            <button type="submit" class="btn-primary" id="startBtn">Mulai Render</button>
            <button type="button" id="buildBundleBtn">Build Bundle Sekali</button>
            <button type="button" id="gpuCheckBtn">Cek GPU Chromium</button>
          </div>
        </form>
      </div>
    </section>

    <!-- Download & Preview Section -->
    <section class="panel">
      <div class="panel-head">
        <div>
          <div class="panel-kicker">Folder out/</div>
          <h2 class="panel-title">Hasil Render &amp; Download (<span id="fileCount">0</span>)</h2>
        </div>
        <button class="btn-sm" id="refreshFilesBtn">Refresh</button>
      </div>
      <div class="files-grid" id="filesGrid"></div>
    </section>

    <!-- Render History -->
    <section class="panel">
      <div class="panel-head">
        <div>
          <div class="panel-kicker">Riwayat</div>
          <h2 class="panel-title">Log Job Terakhir</h2>
        </div>
      </div>
      <div style="overflow-x:auto;">
        <table class="history-table">
          <thead>
            <tr>
              <th>Composition</th>
              <th>Output</th>
              <th>Status</th>
              <th>Durasi</th>
              <th>Waktu Selesai</th>
            </tr>
          </thead>
          <tbody id="historyBody"></tbody>
        </table>
      </div>
    </section>
  </main>

  <div class="toast" id="toast"></div>

  <script>
    const els = {
      hostSub: document.getElementById('hostSub'),
      sseDot: document.getElementById('sseDot'),
      sseStatus: document.getElementById('sseStatus'),
      gpuChip: document.getElementById('gpuChip'),
      gpuVal: document.getElementById('gpuVal'),
      ramVal: document.getElementById('ramVal'),
      cpuVal: document.getElementById('cpuVal'),
      jobTitle: document.getElementById('jobTitle'),
      jobBadge: document.getElementById('jobBadge'),
      progressPct: document.getElementById('progressPct'),
      progressPhase: document.getElementById('progressPhase'),
      progressFill: document.getElementById('progressFill'),
      mFrames: document.getElementById('mFrames'),
      mFps: document.getElementById('mFps'),
      mElapsed: document.getElementById('mElapsed'),
      mEta: document.getElementById('mEta'),
      cmdBox: document.getElementById('cmdBox'),
      logBox: document.getElementById('logBox'),
      stopBtn: document.getElementById('stopBtn'),
      clearLogBtn: document.getElementById('clearLogBtn'),
      quickDownloadBtn: document.getElementById('quickDownloadBtn'),
      renderForm: document.getElementById('renderForm'),
      compositionId: document.getElementById('compositionId'),
      outputFile: document.getElementById('outputFile'),
      startBtn: document.getElementById('startBtn'),
      buildBundleBtn: document.getElementById('buildBundleBtn'),
      gpuCheckBtn: document.getElementById('gpuCheckBtn'),
      useCachedBundle: document.getElementById('useCachedBundle'),
      bundleStatus: document.getElementById('bundleStatus'),
      refreshFilesBtn: document.getElementById('refreshFilesBtn'),
      fileCount: document.getElementById('fileCount'),
      filesGrid: document.getElementById('filesGrid'),
      historyBody: document.getElementById('historyBody'),
      toast: document.getElementById('toast'),
    };

    let compositions = [];
    let toastTimer = null;

    function showToast(msg) {
      els.toast.textContent = msg;
      els.toast.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2800);
    }

    function formatBytes(bytes) {
      if (!bytes || bytes < 1024) return (bytes || 0) + ' B';
      const units = ['KB', 'MB', 'GB', 'TB'];
      let val = bytes / 1024;
      let i = 0;
      while (val >= 1024 && i < units.length - 1) {
        val /= 1024;
        i++;
      }
      return val.toFixed(1) + ' ' + units[i];
    }

    function formatDuration(sec) {
      if (sec == null || !Number.isFinite(sec)) return '--:--';
      const s = Math.max(0, Math.round(sec));
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const r = s % 60;
      const pad = (n) => String(n).padStart(2, '0');
      return h > 0 ? h + ':' + pad(m) + ':' + pad(r) : pad(m) + ':' + pad(r);
    }

    function escapeHtml(s) {
      return String(s)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
    }

    function renderTelemetry(t) {
      if (!t) return;
      els.hostSub.textContent = t.hostname + ' · ' + t.platform;
      const usedGB = (t.memUsedBytes / 1073741824).toFixed(1);
      const totalGB = (t.memTotalBytes / 1073741824).toFixed(1);
      els.ramVal.textContent = usedGB + '/' + totalGB + ' GB';
      els.cpuVal.textContent = t.cpuCount + 'c · load ' + t.cpuLoad1m;

      if (t.gpu) {
        const g = t.gpu;
        els.gpuVal.textContent =
          g.name.replace('NVIDIA GeForce ', '') +
          ' ' + g.utilPct + '% · ' +
          (g.vramUsedMiB / 1024).toFixed(1) + '/' + (g.vramTotalMiB / 1024).toFixed(1) + 'GB · ' +
          g.tempC + '°C';
      } else {
        els.gpuVal.textContent = 'N/A';
      }
    }

    function renderJob(job) {
      if (!job) {
        els.jobTitle.textContent = 'Idle — Siap Render';
        els.jobBadge.textContent = 'IDLE';
        els.jobBadge.className = 'badge';
        els.progressPct.textContent = '0.0%';
        els.progressPhase.textContent = 'Menunggu perintah render';
        els.progressFill.style.width = '0%';
        els.progressFill.className = 'progress-fill';
        els.mFrames.textContent = '0 / 0';
        els.mFps.textContent = '- fps';
        els.mElapsed.textContent = '00:00';
        els.mEta.textContent = '--:--';
        els.stopBtn.disabled = true;
        els.startBtn.disabled = false;
        els.quickDownloadBtn.style.display = 'none';
        return;
      }

      const running = job.status === 'running' || job.status === 'cancelling';
      els.jobTitle.textContent = job.compositionId + ' → ' + job.outputFile;
      els.jobBadge.textContent = job.status.toUpperCase();
      els.jobBadge.className = 'badge ' + job.status;

      const pct = Number(job.progress || 0);
      els.progressPct.textContent = pct.toFixed(1) + '%';
      els.progressPhase.textContent = job.phaseDetail || job.phase || job.status;
      els.progressFill.style.width = Math.min(100, Math.max(0, pct)) + '%';
      els.progressFill.className = 'progress-fill ' + job.status;

      els.mFrames.textContent = (job.currentFrame || 0) + ' / ' + (job.totalFrames || '?');
      els.mFps.textContent = job.renderFps ? job.renderFps + ' fps' : '- fps';
      els.mElapsed.textContent = formatDuration(job.elapsedSec);
      els.mEta.textContent = job.status === 'completed' ? '00:00' : formatDuration(job.etaSec);
      els.cmdBox.textContent = '$ ' + job.command;

      els.stopBtn.disabled = !running;
      els.startBtn.disabled = running;

      if (job.status === 'completed' && job.outputFile) {
        els.quickDownloadBtn.style.display = 'inline-flex';
        els.quickDownloadBtn.href = '/download/' + encodeURIComponent(job.outputFile);
      } else {
        els.quickDownloadBtn.style.display = 'none';
      }
    }

    function appendLogLine(entry) {
      const div = document.createElement('div');
      div.className = 'log-line ' + (entry.stream || 'stdout');
      const time = new Date(entry.ts).toLocaleTimeString('id-ID', { hour12: false });
      div.textContent = '[' + time + '] ' + entry.text;
      els.logBox.appendChild(div);
      while (els.logBox.childNodes.length > 400) {
        els.logBox.removeChild(els.logBox.firstChild);
      }
      els.logBox.scrollTop = els.logBox.scrollHeight;
    }

    function renderFiles(files) {
      els.fileCount.textContent = String(files.length);
      if (!files.length) {
        els.filesGrid.innerHTML = '<div class="empty">Belum ada file di folder out/.</div>';
        return;
      }

      els.filesGrid.innerHTML = files
        .map((f) => {
          const enc = encodeURIComponent(f.name);
          const dt = new Date(f.mtimeIso).toLocaleString('id-ID');
          return (
            '<article class="file-card">' +
              '<div class="file-head">' +
                '<div>' +
                  '<div class="file-name">' + escapeHtml(f.name) + '</div>' +
                  '<div class="file-meta">' + formatBytes(f.size) + ' · ' + escapeHtml(dt) + '</div>' +
                '</div>' +
                (f.isActiveOutput ? '<span class="badge running">WRITING</span>' : '') +
              '</div>' +
              (f.isVideo && !f.isActiveOutput
                ? '<video class="preview" controls preload="metadata" playsinline src="/stream/' + enc + '"></video>'
                : '') +
              '<div class="btn-row" style="margin-top:auto;">' +
                '<a class="btn btn-primary btn-sm" href="/download/' + enc + '">Download</a>' +
                (f.isVideo
                  ? '<a class="btn btn-sm" href="/stream/' + enc + '" target="_blank" rel="noopener">Stream</a>'
                  : '') +
                '<button class="btn-danger btn-sm" data-delete="' + escapeHtml(f.name) + '"' +
                  (f.isActiveOutput ? ' disabled' : '') + '>Hapus</button>' +
              '</div>' +
            '</article>'
          );
        })
        .join('');
    }

    function renderHistory(items) {
      if (!items || !items.length) {
        els.historyBody.innerHTML = '<tr><td colspan="5" class="empty">Belum ada riwayat render.</td></tr>';
        return;
      }
      els.historyBody.innerHTML = items
        .map((j) => {
          const fin = j.finishedAt ? new Date(j.finishedAt).toLocaleString('id-ID') : '-';
          return (
            '<tr>' +
              '<td>' + escapeHtml(j.compositionId) + '</td>' +
              '<td>' + escapeHtml(j.outputFile) + '</td>' +
              '<td><span class="badge ' + escapeHtml(j.status) + '">' + escapeHtml(j.status) + '</span></td>' +
              '<td>' + formatDuration(j.elapsedSec) + '</td>' +
              '<td>' + escapeHtml(fin) + '</td>' +
            '</tr>'
          );
        })
        .join('');
    }

    async function loadState() {
      const res = await fetch('/api/state');
      const data = await res.json();

      compositions = data.compositions || [];
      if (!els.compositionId.options.length) {
        els.compositionId.innerHTML = compositions
          .map((c) => '<option value="' + escapeHtml(c.id) + '">' + escapeHtml(c.label) + '</option>')
          .join('');
        if (compositions[0] && !els.outputFile.value) {
          els.outputFile.value = compositions[0].defaultOut;
        }
      }

      renderTelemetry(data.telemetry);
      renderJob(data.activeJob);
      renderFiles(data.files || []);
      renderHistory(data.history || []);
      renderBundle(data.bundle);

      els.logBox.innerHTML = '';
      for (const entry of data.logs || []) {
        appendLogLine(entry);
      }
    }

    function renderBundle(b) {
      if (b && b.exists) {
        els.bundleStatus.textContent = 'Siap (' + new Date(b.mtimeIso).toLocaleTimeString('id-ID', { hour12: false }) + ')';
        els.bundleStatus.style.color = 'var(--ok)';
        els.useCachedBundle.disabled = false;
        els.useCachedBundle.checked = true;
      } else {
        els.bundleStatus.textContent = 'Belum ada (klik Build Bundle)';
        els.bundleStatus.style.color = 'var(--muted)';
        els.useCachedBundle.checked = false;
        els.useCachedBundle.disabled = true;
      }
    }

    els.compositionId.addEventListener('change', () => {
      const match = compositions.find((c) => c.id === els.compositionId.value);
      if (match) els.outputFile.value = match.defaultOut;
    });

    els.renderForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const formData = new FormData(els.renderForm);
      const payload = Object.fromEntries(formData.entries());
      payload.useCachedBundle = els.useCachedBundle.checked;

      els.startBtn.disabled = true;
      try {
        const res = await fetch('/api/render/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) {
          showToast(data.error || 'Gagal memulai render');
          els.startBtn.disabled = false;
          return;
        }
        els.logBox.innerHTML = '';
        renderJob(data.job);
        showToast('Render dimulai: ' + data.job.outputFile);
      } catch (err) {
        showToast('Error jaringan: ' + err.message);
        els.startBtn.disabled = false;
      }
    });

    els.stopBtn.addEventListener('click', async () => {
      if (!confirm('Hentikan proses render yang sedang berjalan?')) return;
      const res = await fetch('/api/render/stop', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) showToast(data.error || 'Gagal menghentikan render');
      else showToast('Sinyal berhenti dikirim.');
    });

    els.clearLogBtn.addEventListener('click', () => {
      els.logBox.innerHTML = '';
    });

    async function refreshFiles() {
      const res = await fetch('/api/files');
      const data = await res.json();
      renderFiles(data.files || []);
      showToast('Daftar file diperbarui');
    }

    els.refreshFilesBtn.addEventListener('click', refreshFiles);

    els.buildBundleBtn.addEventListener('click', async () => {
      els.buildBundleBtn.disabled = true;
      try {
        const res = await fetch('/api/bundle/start', { method: 'POST' });
        const data = await res.json();
        if (!res.ok) {
          showToast(data.error || 'Gagal mulai bundling');
        } else {
          els.logBox.innerHTML = '';
          renderJob(data.job);
          showToast('Build bundle dimulai...');
        }
      } finally {
        els.buildBundleBtn.disabled = false;
      }
    });

    els.gpuCheckBtn.addEventListener('click', async () => {
      const gl = document.getElementById('gl').value;
      els.gpuCheckBtn.disabled = true;
      showToast('Mengecek GPU Chromium (' + gl + ')...');
      try {
        const res = await fetch('/api/gpu-check?gl=' + encodeURIComponent(gl));
        const data = await res.json();
        appendLogLine({ ts: Date.now(), stream: 'system', text: '$ ' + data.command });
        for (const line of (data.output || '(no output)').split(/\\r?\\n/)) {
          appendLogLine({ ts: Date.now(), stream: 'stdout', text: line });
        }
        showToast('Cek GPU selesai — lihat log di kiri');
      } finally {
        els.gpuCheckBtn.disabled = false;
      }
    });

    els.filesGrid.addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-delete]');
      if (!btn) return;
      const name = btn.getAttribute('data-delete');
      if (!confirm('Hapus file "' + name + '" dari server?')) return;
      const res = await fetch('/api/files/' + encodeURIComponent(name), { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || 'Gagal menghapus file');
      } else {
        showToast('File dihapus: ' + name);
        renderFiles(data.files || []);
      }
    });

    function connectSse() {
      const es = new EventSource('/api/events');
      es.onopen = () => {
        els.sseDot.className = 'dot ok';
        els.sseStatus.textContent = 'Live';
      };
      es.onerror = () => {
        els.sseDot.className = 'dot warn';
        els.sseStatus.textContent = 'Reconnecting';
      };
      es.addEventListener('telemetry', (e) => renderTelemetry(JSON.parse(e.data)));
      es.addEventListener('job', (e) => renderJob(JSON.parse(e.data)));
      es.addEventListener('log', (e) => appendLogLine(JSON.parse(e.data)));
      es.addEventListener('files', (e) => renderFiles(JSON.parse(e.data)));
      es.addEventListener('history', (e) => renderHistory(JSON.parse(e.data)));
      es.addEventListener('bundle', (e) => renderBundle(JSON.parse(e.data)));
    }

    loadState().then(connectSse).catch(() => connectSse());
  </script>
</body>
</html>`;
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url || '/', `http://localhost:${PORT}`);
  const pathname = reqUrl.pathname;

  if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(renderDashboardHtml());
    return;
  }

  if (req.method === 'GET' && pathname === '/api/state') {
    sendJson(res, 200, {
      compositions: COMPOSITIONS,
      activeJob: getPublicJob(activeJob),
      logs: activeJob ? activeJob.logs : [],
      history: jobHistory,
      files: listOutputFiles(),
      telemetry: lastTelemetry,
      bundle: getBundleInfo(),
    });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/files') {
    sendJson(res, 200, { files: listOutputFiles() });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(': connected\n\n');
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
    return;
  }

  if (req.method === 'POST' && pathname === '/api/render/start') {
    try {
      const body = await readJsonBody(req);
      const result = startRenderJob(body);
      sendJson(res, result.status, result.error ? { error: result.error } : { job: result.job });
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
    return;
  }

  if (req.method === 'POST' && pathname === '/api/render/stop') {
    const result = stopRenderJob();
    sendJson(res, result.status, result.error ? { error: result.error } : { ok: true });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/bundle/start') {
    const result = startBundleJob();
    sendJson(res, result.status, result.error ? { error: result.error } : { job: result.job });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/gpu-check') {
    const gl = reqUrl.searchParams.get('gl') || 'auto';
    const result = await runGpuCheck(gl);
    sendJson(res, 200, result);
    return;
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/files/')) {
    const safe = getSafeFilePath(pathname.slice('/api/files/'.length));
    if (!safe) {
      sendJson(res, 400, { error: 'Nama file tidak valid.' });
      return;
    }
    if (activeJob && activeJob.status === 'running' && activeJob.outputFile === safe.fileName) {
      sendJson(res, 409, { error: 'File sedang dipakai oleh proses render aktif.' });
      return;
    }
    try {
      fs.unlinkSync(safe.fullPath);
      const files = listOutputFiles();
      broadcast('files', files);
      sendJson(res, 200, { ok: true, files });
    } catch {
      sendJson(res, 404, { error: 'File tidak ditemukan.' });
    }
    return;
  }

  if ((req.method === 'GET' || req.method === 'HEAD') && pathname.startsWith('/download/')) {
    const safe = getSafeFilePath(pathname.slice('/download/'.length));
    if (!safe) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Invalid filename');
      return;
    }
    serveFile(req, res, safe.fullPath, safe.fileName, true);
    return;
  }

  if ((req.method === 'GET' || req.method === 'HEAD') && pathname.startsWith('/stream/')) {
    const safe = getSafeFilePath(pathname.slice('/stream/'.length));
    if (!safe) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Invalid filename');
      return;
    }
    serveFile(req, res, safe.fullPath, safe.fileName, false);
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found');
});

server.listen(PORT, HOST, () => {
  console.log(`NexMation Render Console listening on http://${HOST}:${PORT}`);
  console.log(`Output directory: ${OUT_DIR}`);
});
