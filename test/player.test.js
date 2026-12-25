const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { once } = require('node:events');
const { registerPlayer } = require('../src/player');

test('phone playback through the backend', async t => {
  const upstream = express();
  let attempts = 0;
  upstream.get('/expired', (req, res) => res.sendStatus(403));
  upstream.get('/good', (req, res) => {
    assert.equal(req.headers['user-agent'], 'player-test');
    if (req.headers.range === 'bytes=15-') return res.set('Content-Range','bytes */5').sendStatus(416);
    if (req.headers.range === 'bytes=2-4') {
      return res.status(206).set('Content-Range','bytes 2-4/5').type('audio/mp4').send(Buffer.from('cde'));
    }
    res.type('audio/mp4').send(Buffer.from('abcde'));
  });
  async function listen(app) {
    const server = app.listen(0,'127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    return 'http://127.0.0.1:' + server.address().port;
  }
  const media = await listen(upstream);
  const app = express();
  const router = express.Router();
  registerPlayer(router, async id => {
    if (id === '2sUhJahVWyQ') return {url: media + '/expired'};
    throw new Error('primary unavailable');
  }, async id => {
    attempts++;
    if (id === 'unavailable') throw new Error('private details');
    await new Promise(r => setTimeout(r, 20));
    return {url: media + '/good', headers:{'User-Agent':'player-test'},duration:322};
  });
  app.use('/api/tracks',router);
  const origin = await listen(app);
  process.env.RENDER_EXTERNAL_URL = origin;
  const root = origin + '/api/tracks/';
  const lookup = () => fetch(root+'2sUhJahVWyQ/stream').then(r=>r.json());
  const {url} = await lookup();
  assert.equal(url,root+'2sUhJahVWyQ/audio');
  assert.equal(attempts,0);
  const part = await fetch(url,{headers:{Range:'bytes=2-4'}});
  assert.equal(part.status,206);
  assert.equal(part.headers.get('content-range'),'bytes 2-4/5');
  assert.equal(await part.text(),'cde');
  assert.equal((await lookup()).duration,322);
  assert.equal(await (await fetch(url)).text(),'abcde');
  assert.equal((await fetch(url,{method:'HEAD'})).headers.get('content-length'),'5');
  assert.equal((await fetch(url,{headers:{Range:'bytes=15-'}})).status,416);
  assert.equal(attempts,1);
  const concurrent = await Promise.all([1,2,3].map(()=>fetch(root+'dQw4w9WgXcQ/audio').then(r=>r.text())));
  assert.deepEqual(concurrent,['abcde','abcde','abcde']);
  assert.equal(attempts,2);
  assert.equal((await fetch(root+'bad/audio')).status,400);
  const failed = await fetch(root+'unavailable/audio');
  assert.equal(failed.status,502);
  assert.doesNotMatch(await failed.text(),/private details/);
});
