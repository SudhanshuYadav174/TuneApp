/**
 * routes/tracks.js
 * High-performance audio stream URL extraction without YouTube API key.
 * Multi-tier extraction: Direct VisionOS InnerTube + yt-dlp fallback.
 */
const express = require('express');
const { registerPlayer } = require('../player');
const yts = require('yt-search');
const router = express.Router();

let cachedVisitorData = null;
let visitorDataTime = 0;

async function getVisitorData() {
  if (cachedVisitorData && Date.now() - visitorDataTime < 60 * 60 * 1000) {
    return cachedVisitorData;
  }
  try {
    const vRes = await fetch('https://www.youtube.com/sw.js_data', {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
      },
      signal: AbortSignal.timeout(1500),
    });
    const vText = await vRes.text();
    const vJson = JSON.parse(vText.replace(/^\)\]\}'\s*/, ''));
    cachedVisitorData = vJson[0][2][0][0][13];
    visitorDataTime = Date.now();
    return cachedVisitorData;
  } catch (e) {
    console.warn('Visitor data fetch warning:', e.message);
    return null;
  }
}

async function extractVisionOS(videoId) {
  const visitorData = await getVisitorData();
  const playerRes = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
      'X-YouTube-Client-Name': '101',
      'X-YouTube-Client-Version': '1.02',
      Origin: 'https://www.youtube.com',
      Cookie: 'SOCS=CAI',
      ...(visitorData ? { 'X-Goog-Visitor-Id': visitorData } : {}),
    },
    body: JSON.stringify({
      context: {
        client: {
          clientName: 'VISIONOS',
          clientVersion: '1.02',
          deviceMake: 'Apple',
          deviceModel: 'RealityDevice17,1',
          osName: 'visionOS',
          osVersion: '26.5.23O471',
          userAgent:
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
          hl: 'en',
          gl: 'US',
          utcOffsetMinutes: 0,
          ...(visitorData ? { visitorData } : {}),
        },
      },
      videoId: videoId,
      contentCheckOk: true,
      racyCheckOk: true,
      playbackContext: {
        contentPlaybackContext: {
          html5Preference: 'HTML5_PREF_WANTS',
        },
      },
    }),
    signal: AbortSignal.timeout(3500),
  });

  const pData = await playerRes.json();
  const formats = (pData.streamingData?.adaptiveFormats || []).filter(
    (f) => f.mimeType && f.mimeType.includes('audio')
  );
  const m4a = formats.find((f) => f.mimeType.includes('mp4') && f.url);
  const best = m4a || formats.find((f) => f.url);

  if (!best || !best.url) {
    const reason = pData.playabilityStatus?.reason || pData.playabilityStatus?.status || 'Unknown status';
    throw new Error(`VisionOS stream unavailable: ${reason}`);
  }

  return {
    url: best.url,
    duration: Number(pData.videoDetails?.lengthSeconds) || 0,
    quality: best.bitrate ? `${Math.round(best.bitrate / 1000)}kbps` : 'standard',
    mimeType: best.mimeType || 'audio/mp4',
  };
}

// GET /api/tracks/visitor-id - Returns fresh YouTube visitor token for mobile devices
router.get('/visitor-id', async (req, res) => {
  try {
    const visitorData = await getVisitorData();
    if (visitorData) {
      return res.json({ visitorData });
    }
    return res.status(503).json({ error: 'Visitor data unavailable' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

registerPlayer(router, extractVisionOS);

// GET /api/tracks/trending
router.get('/trending', async (req, res) => {
  try {
    const queries = ['top hits 2024', 'popular music hits', 'trending songs english'];
    const randomQuery = queries[Math.floor(Math.random() * queries.length)];
    const result = await yts(randomQuery);
    const songs = result.videos.slice(0, 20).map((v) => ({
      id: v.videoId,
      title: v.title,
      artist: v.author?.name || 'Unknown Artist',
      thumbnail: v.thumbnail,
      duration: v.seconds,
      views: v.views?.toLocaleString(),
    }));
    res.json({ results: songs });
  } catch (err) {
    console.error('Trending error:', err.message);
    res.status(500).json({ error: 'Failed to get trending tracks' });
  }
});

module.exports = router;
