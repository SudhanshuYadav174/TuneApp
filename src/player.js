const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const path = require('node:path');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

function failureReason(error) {
  const detail = error.stderr || '';
  if (error.killed || /timed out/i.test(detail)) return 'timeout';
  if (/sign in|login required/i.test(detail)) return 'login_required';
  if (/not available in your country/i.test(detail)) return 'region_restricted';
  if (/video unavailable|private video|removed/i.test(detail)) return 'unavailable';
  if (/format is not available|no video formats/i.test(detail)) return 'no_audio_format';
  if (/no module named/i.test(detail)) return 'missing_dependency';
  if (/HTTP Error (403|429)/.test(detail)) return 'provider_rejected';
  if (error.status) return 'media_' + error.status;
  return error.stderr ? 'resolver_failed' : 'stream_failed';
}

async function resolveAudio(id) {
  const { stdout } = await promisify(execFile)('python3', [
    '-m', 'yt_dlp', '--ignore-config', '--no-playlist', '--cache-dir', path.resolve(__dirname, '../.player-cache'),
    '--js-runtimes', 'node', '--socket-timeout', '5', '--retries', '0',
    '--extractor-retries', '0', '--no-warnings', '--print',
    '%(.{url,duration,http_headers,ext})j', '-f',
    'bestaudio[ext=m4a][protocol=https]/bestaudio[protocol=https]',
    'https://www.youtube.com/watch?v=' + id,
  ], {
    timeout: 32000, killSignal: 'SIGKILL',
    env: { PATH: process.env.PATH, PYTHONPATH: path.resolve(__dirname, '../.player') },
  });
  const info = JSON.parse(stdout);
  const url = new URL(info.url);
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.googlevideo.com')) {
    throw new Error('Invalid media host');
  }
  return { url: url.href, duration: info.duration, headers: info.http_headers };
}

function registerPlayer(router, fast, fallback = resolveAudio) {
  const cache = new Map();
  const pending = new Map();
  async function resolve(id, refresh = false) {
    const hit = cache.get(id);
    if (!refresh && hit?.until > Date.now()) return hit.stream;
    if (pending.has(id)) return pending.get(id);
    if (pending.size >= 4) throw new Error('Busy');
    cache.delete(id);
    const task = (async () => {
      let stream;
      if (!refresh) {
        try { stream = await fast(id); } catch { /* Try the maintained extractor. */ }
      }
      stream ||= await fallback(id);
      const expiry = Number(new URL(stream.url).searchParams.get('expire')) * 1000;
      const until = Math.min(Date.now() + 1800000, expiry ? expiry - 60000 : Infinity);
      if (until > Date.now()) cache.set(id, { stream, until });
      if (cache.size > 300) cache.delete(cache.keys().next().value);
      return stream;
    })();
    pending.set(id, task);
    try { return await task; } finally { pending.delete(id); }
  }

  router.get(['/:id/audio', '/:id/stream'], async (req, res) => {
    const { id } = req.params;
    if (!/^[a-zA-Z0-9_-]{11}$/.test(id)) return res.sendStatus(400);
    const origin = process.env.RENDER_EXTERNAL_URL || process.env.PUBLIC_URL || 'https://tuneapp.onrender.com';
    const url = new URL('/api/tracks/' + id + '/audio', origin).href;
    res.set('Cache-Control', 'no-store');
    if (req.path.endsWith('/stream')) {
      // Never hand the phone a signed URL tied to Render's network address.
      const hit = cache.get(id);
      return res.json({ url, duration: hit?.stream.duration || 0, cached: hit?.until > Date.now() });
    }
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const stream = await resolve(id, attempt === 1);
        if (res.destroyed) return;
        const headers = { 'Accept-Encoding': 'identity' };
        for (const name of ['User-Agent', 'Referer', 'Origin', 'Accept']) {
          if (stream.headers?.[name]) headers[name] = stream.headers[name];
        }
        if (req.headers.range) headers.Range = req.headers.range;
        const timer = setTimeout(() => controller.abort(), 12000);
        let upstream;
        try {
          upstream = await fetch(stream.url, { headers, signal: controller.signal });
        } finally { clearTimeout(timer); }
        if (upstream.status === 416) {
          await upstream.body?.cancel();
          const range = upstream.headers.get('content-range');
          if (range) res.set('Content-Range', range);
          return res.status(416).end();
        }
        const type = upstream.headers.get('content-type') || '';
        if (![200, 206].includes(upstream.status) || !upstream.body ||
            !/^(audio\/|application\/octet-stream)/i.test(type)) {
          await upstream.body?.cancel();
          if (cache.get(id)?.stream === stream) cache.delete(id);
          if (!attempt && [401,403,404,410].includes(upstream.status)) continue;
          throw Object.assign(new Error('Upstream failed'), { status: upstream.status });
        }
        res.status(upstream.status);
        for (const key of ['content-type','content-length','content-range','accept-ranges']) {
          const value = upstream.headers.get(key);
          if (value) res.set(key, value);
        }
        if (req.method === 'HEAD') {
          await upstream.body.cancel();
          return res.end();
        }
        await pipeline(Readable.fromWeb(upstream.body), res);
        return;
      }
    } catch (error) {
      if (res.destroyed) return;
      console.warn('Audio unavailable', id, error.name, error.code || '');
      if (res.headersSent) return res.destroy();
      res.status(502).json({ error: 'Audio unavailable', id, reason: failureReason(error) });
    }
  });
}
module.exports = { registerPlayer, resolveAudio };
