import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '..', 'out');
const PORT = Number(process.env.PORT || 8080);

const MIME_TYPES = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
};

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let val = bytes / 1024;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return `${val.toFixed(1)} ${units[i]}`;
}

function escapeHtml(str) {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function getSafeFilePath(urlPath) {
  const decoded = decodeURIComponent(urlPath);
  const fileName = path.basename(decoded);
  if (!fileName || fileName.startsWith('.')) return null;
  const fullPath = path.resolve(OUT_DIR, fileName);
  if (!fullPath.startsWith(OUT_DIR + path.sep)) return null;
  return { fileName, fullPath };
}

function renderIndexPage(files) {
  const rows = files
    .map((f) => {
      const encoded = encodeURIComponent(f.name);
      const isVideo = f.ext === '.mp4' || f.ext === '.webm' || f.ext === '.mov';
      return `
        <article class="card">
          <div class="meta">
            <h2>${escapeHtml(f.name)}</h2>
            <p>${formatBytes(f.size)} &middot; ${escapeHtml(f.mtime)}</p>
          </div>
          ${
            isVideo
              ? `<video controls preload="metadata" playsinline src="/stream/${encoded}"></video>`
              : ''
          }
          <div class="actions">
            <a class="btn primary" href="/download/${encoded}">Download</a>
            ${
              isVideo
                ? `<a class="btn" href="/stream/${encoded}" target="_blank" rel="noopener">Open Stream</a>`
                : ''
            }
          </div>
        </article>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>NexMation Video Downloads</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #0b0d12;
      --card: #141821;
      --border: #242b38;
      --text: #eef1f6;
      --muted: #8f9bb3;
      --accent: #3b82f6;
      --accent-hover: #2563eb;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 20px 16px 40px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
    }
    main { max-width: 720px; margin: 0 auto; }
    header {
      margin-bottom: 20px;
      padding-bottom: 14px;
      border-bottom: 1px solid var(--border);
    }
    h1 { margin: 0 0 6px; font-size: 20px; letter-spacing: -0.02em; }
    header p { margin: 0; color: var(--muted); font-size: 13px; }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 16px;
      margin-bottom: 16px;
    }
    .meta h2 { margin: 0 0 4px; font-size: 15px; word-break: break-all; }
    .meta p { margin: 0 0 12px; color: var(--muted); font-size: 12px; }
    video {
      width: 100%;
      max-height: 420px;
      background: #000;
      border-radius: 8px;
      margin-bottom: 12px;
    }
    .actions { display: flex; gap: 10px; flex-wrap: wrap; }
    .btn {
      display: inline-block;
      padding: 10px 16px;
      border-radius: 8px;
      font-size: 13px;
      font-weight: 600;
      text-decoration: none;
      color: var(--text);
      background: #1f2633;
      border: 1px solid var(--border);
    }
    .btn.primary {
      background: var(--accent);
      border-color: var(--accent);
      color: #fff;
    }
    .btn.primary:hover { background: var(--accent-hover); }
    .empty { color: var(--muted); font-size: 14px; }
  </style>
</head>
<body>
  <main>
    <header>
      <h1>NexMation Renders</h1>
      <p>Folder: out/ &middot; ${files.length} file</p>
    </header>
    ${rows || '<p class="empty">Belum ada file video di folder out/.</p>'}
  </main>
</body>
</html>`;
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

const server = http.createServer((req, res) => {
  const reqUrl = new URL(req.url || '/', `http://localhost:${PORT}`);
  const pathname = reqUrl.pathname;

  if (pathname === '/' || pathname === '/index.html') {
    let files = [];
    try {
      files = fs
        .readdirSync(OUT_DIR)
        .filter((name) => !name.startsWith('.'))
        .map((name) => {
          const full = path.join(OUT_DIR, name);
          const stat = fs.statSync(full);
          if (!stat.isFile()) return null;
          return {
            name,
            ext: path.extname(name).toLowerCase(),
            size: stat.size,
            mtimeMs: stat.mtimeMs,
            mtime: stat.mtime.toLocaleString('id-ID'),
          };
        })
        .filter(Boolean)
        .sort((a, b) => b.mtimeMs - a.mtimeMs);
    } catch {
      files = [];
    }

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(renderIndexPage(files));
    return;
  }

  if (pathname.startsWith('/download/')) {
    const safe = getSafeFilePath(pathname.slice('/download/'.length));
    if (!safe) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Invalid filename');
      return;
    }
    serveFile(req, res, safe.fullPath, safe.fileName, true);
    return;
  }

  if (pathname.startsWith('/stream/')) {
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

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Video download server ready on http://localhost:${PORT} (dir: ${OUT_DIR})`);
});
