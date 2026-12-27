// Worth the Watch: live server
// Run with:  node server.js   (needs Node 18 or newer, no installs required)

const http = require('http');
const fs = require('fs');
const path = require('path');

/* ---------- 1. Read the API key from the .env file ---------- */
try {
  const env = fs.readFileSync(path.join(__dirname, '.env'), 'utf8');
  env.split(/\r?\n/).forEach((line) => {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  });
} catch (e) { /* no .env file: demo mode */ }

const KEY = process.env.YOUTUBE_API_KEY;
const PORT = process.env.PORT || 3000;
const DEMO = !KEY || KEY === 'paste-your-key-here';

/* ---------- 2. Talk to the YouTube Data API ---------- */
async function yt(endpoint, params) {
  const url = new URL('https://www.googleapis.com/youtube/v3/' + endpoint);
  Object.entries({ ...params, key: KEY }).forEach(([k, v]) => {
    if (v !== undefined && v !== '') url.searchParams.set(k, v);
  });
  const res = await fetch(url);
  const data = await res.json();
  if (!res.ok) {
    const msg = (data.error && data.error.message) || 'YouTube request failed';
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return data;
}

/* ---------- 3. Scoring: this is the heart of the site ---------- */
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));

// Ideal video length in minutes for each goal
const FIT = {
  learn:  [15, 150],
  exam:   [10, 60],
  create: [8, 45],
  deep:   [20, 180],
  quick:  [1, 10],
};

// Words added to the search so results suit the goal
const GOAL_WORDS = {
  learn: 'tutorial',
  exam: 'lecture explained',
  create: 'tutorial',
  deep: 'explained in depth',
  quick: 'explained',
};

function parseDuration(iso) {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso || '');
  if (!m) return 0;
  return (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0);
}

// Reads chapter lines like "3:10 Basics" from a video description.
// Returns [{ t: seconds, label: "Basics" }, ...] or [] if there are no real chapters.
function parseChapters(desc) {
  const out = [];
  (desc || '').split(/\r?\n/).forEach((line) => {
    const m = line.match(/^\s*[(\[]?(?:(\d{1,2}):)?(\d{1,2}):(\d{2})[)\]]?\s*[-–—:.)]*\s*(.+?)\s*$/);
    if (!m) return;
    const t = (+m[1] || 0) * 3600 + +m[2] * 60 + +m[3];
    if (m[4].length < 2) return;
    if (out.length && t <= out[out.length - 1].t) return; // times must go up
    out.push({ t, label: m[4].slice(0, 90) });
  });
  // YouTube chapters need at least 3 and must start at the beginning
  if (out.length < 3 || out[0].t > 5) return [];
  return out.slice(0, 40);
}

function scoreVideo(v, channel, goal) {
  const views = +v.statistics.viewCount || 0;
  const likes = v.statistics.likeCount !== undefined ? +v.statistics.likeCount : null;
  const comments = v.statistics.commentCount !== undefined ? +v.statistics.commentCount : null;
  const ageMonths = Math.max((Date.now() - new Date(v.snippet.publishedAt)) / 2.63e9, 1);
  const mins = parseDuration(v.contentDetails.duration) / 60;
  const subs = channel && !channel.hiddenSubscriberCount ? +channel.subscriberCount : null;
  const desc = v.snippet.description || '';
  const title = v.snippet.title || '';
  const good = [];
  const bad = [];

  // Audience approval (30): likes divided by views
  let approval = 15;
  if (likes !== null && views > 0) {
    const rate = likes / views;
    approval = clamp(rate / 0.04) * 30;
    if (rate >= 0.035) good.push((rate * 100).toFixed(1) + '% of viewers liked it');
    else if (rate < 0.015) bad.push('Low like rate (' + (rate * 100).toFixed(1) + '%)');
  }

  // Discussion (10): comments divided by views
  let discussion = 5;
  if (comments !== null && views > 0) {
    discussion = clamp(comments / views / 0.0015) * 10;
  }

  // Momentum (15): views per month, on a log scale
  const perMonth = views / ageMonths;
  const momentum = clamp((Math.log10(Math.max(perMonth, 1)) - 2.5) / 2.5) * 15;
  if (perMonth > 20000) good.push('Still gaining ' + Math.round(perMonth / 1000) + 'K views a month');

  // Channel authority (10): subscribers, log scale
  let authority = 5;
  if (subs !== null && subs > 0) {
    authority = clamp((Math.log10(subs) - 3) / 3) * 10;
    if (subs >= 500000) good.push('Established channel');
  }

  // Structure (15): chapters and a useful description
  const stamps = (desc.match(/^\s*\(?\d{1,2}:\d{2}/gm) || []).length;
  let structure = 0;
  if (stamps >= 3) { structure += 10; good.push('Has chapters'); }
  else bad.push('No chapters');
  if (desc.length > 300) structure += 5;

  // Length fit (10)
  const [lo, hi] = FIT[goal] || FIT.learn;
  let fit = 1;
  if (mins < lo) fit = mins / lo;
  else if (mins > hi) fit = clamp(1 - (mins - hi) / hi);
  fit *= 10;
  if (fit >= 9) good.push('Length suits your goal');
  else if (fit < 5) bad.push(mins < lo ? 'Shorter than ideal' : 'Longer than ideal');

  // Freshness (10)
  const life = goal === 'create' ? 36 : 60;
  const fresh = clamp(1 - (ageMonths - 6) / (life - 6)) * 10;
  if (ageMonths <= 12) good.push('Uploaded in the last year');
  else if (fresh < 3) bad.push('Getting old (' + Math.round(ageMonths / 12) + '+ years)');

  // Clickbait penalty (up to -15)
  let penalty = 0;
  const letters = title.replace(/[^A-Za-z]/g, '');
  if (letters.length > 10 && letters.replace(/[^A-Z]/g, '').length / letters.length > 0.6) penalty += 5;
  if ((title.match(/!/g) || []).length >= 2) penalty += 3;
  if (/you won'?t believe|shocking|insane|gone wrong|secret|must watch|100% (works|guaranteed)|\bhack\b/i.test(title)) penalty += 5;
  if (penalty) bad.push('Clickbait style title');

  const total = Math.round(clamp(approval + discussion + momentum + authority + structure + fit + fresh - clamp(penalty, 0, 15), 0, 100));
  return {
    id: v.id,
    title,
    channel: v.snippet.channelTitle,
    views,
    minutes: Math.round(mins),
    ageMonths: Math.round(ageMonths),
    score: total,
    chapters: parseChapters(desc),
    good: good.slice(0, 4),
    bad: bad.slice(0, 3),
  };
}

/* ---------- 4. The search pipeline ---------- */
const cache = new Map(); // saves API quota: same search within 24 hrs is free
const HOUR = 3600 * 1000;

async function findVideos({ q, goal, level, lang }) {
  const words = [q, GOAL_WORDS[goal] || '', level || ''].filter(Boolean).join(' ');
  const cacheKey = JSON.stringify([words.toLowerCase(), goal, lang]);
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < 24 * HOUR) return { ...hit.data, cached: true };

  let videos, channels;
  if (DEMO) {
    ({ videos, channels } = demoData(q));
  } else {
    const search = await yt('search', {
      part: 'snippet', type: 'video', maxResults: 30, q: words,
      relevanceLanguage: lang === 'any' ? '' : lang,
      videoDuration: goal === 'deep' ? 'long' : '',
      safeSearch: 'moderate',
      videoEmbeddable: 'true', // only videos that can play inside our site
    });
    const ids = search.items.map((i) => i.id.videoId).filter(Boolean);
    if (!ids.length) {
  const empty = { query: words, results: [], skipped: 0, demo: false };
  cache.set(cacheKey, { at: Date.now(), data: empty });
  return empty;
}
    const detail = await yt('videos', { part: 'snippet,statistics,contentDetails', id: ids.join(',') });
    videos = detail.items;
    const chIds = [...new Set(videos.map((v) => v.snippet.channelId))];
    const chData = await yt('channels', { part: 'statistics', id: chIds.join(',') });
    channels = {};
    chData.items.forEach((c) => { channels[c.id] = c.statistics; });
  }

  const scored = videos
    .filter((v) => parseDuration(v.contentDetails.duration) >= 60) // drop Shorts
    .map((v) => scoreVideo(v, channels[v.snippet.channelId], goal))
    .sort((a, b) => b.score - a.score);
  const results = scored.filter((r) => r.score >= 45).slice(0, 8);
  const data = { query: words, results, skipped: scored.length - results.length, demo: DEMO };
  if (cache.size > 500) cache.clear();
  cache.set(cacheKey, { at: Date.now(), data });
  return data;
}

/* ---------- 5. Demo data so the site works with no key ---------- */
function demoData(q) {
  const now = Date.now();
  const mk = (id, title, ch, daysOld, views, likes, comments, dur, desc) => ({
    id: { demo: id }, _ch: ch,
    snippet: { title, channelTitle: ch, channelId: ch, publishedAt: new Date(now - daysOld * 86400000).toISOString(), description: desc },
    statistics: { viewCount: String(views), likeCount: String(likes), commentCount: String(comments) },
    contentDetails: { duration: dur },
  });
  const chapters = '0:00 Intro\n3:10 Basics\n12:40 Examples\n25:00 Practice\n' + 'Notes and links. '.repeat(30);
  const t = q || 'your topic';
  const videos = [
    mk('dQw4w9WgXcQ', 'Demo: ' + t + ' full course for beginners', 'Example Academy', 200, 2400000, 96000, 4100, 'PT2H10M5S', chapters),
    mk('demo2', 'Demo: ' + t + ' explained clearly with examples', 'Clear Lectures', 420, 860000, 31000, 1500, 'PT48M', chapters),
    mk('demo3', 'Demo: ' + t + ' in 10 minutes', 'Quick Learn', 90, 310000, 9800, 420, 'PT10M12S', '0:00 Start\n1:00 Idea\n5:00 Example\n8:30 Recap'),
    mk('demo4', 'DEMO: YOU WON\'T BELIEVE THIS ' + t.toUpperCase() + ' HACK!!', 'Hype Channel', 30, 1200000, 12000, 300, 'PT7M', 'Like and subscribe'),
    mk('demo5', 'Demo: ' + t + ' notes (old)', 'Old School', 2600, 90000, 800, 30, 'PT30M', 'Lecture notes'),
  ];
  const channels = {
    'Example Academy': { subscriberCount: '4200000' },
    'Clear Lectures': { subscriberCount: '650000' },
    'Quick Learn': { subscriberCount: '120000' },
    'Hype Channel': { subscriberCount: '800000' },
    'Old School': { subscriberCount: '9000' },
  };
  videos.forEach((v) => { v.id = v.id.demo; });
  return { videos, channels };
}

/* ---------- 6. Security helpers (CORS + Rate Limit) ---------- */
const ALLOWED_ORIGINS = [
  'https://worth-to-watch.onrender.com',
  'https://worth-to-watch-site.onrender.com',
  'http://localhost:3000',
  'http://localhost:5500',
  'http://127.0.0.1:5500',
];
  // If you move your frontend to a Static Site later, add its URL here

const hits = new Map();
const LIMIT_WINDOW = 15 * 60 * 1000; // 15 minutes
const MAX_REQUESTS = 50; // Max 50 searches per IP every 15 mins

function isRateLimited(req) {
  console.log('visior:', req.headers['x-forwarded-for']);
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const now = Date.now();
  const entry = hits.get(ip);
  if (!entry || now - entry.start > LIMIT_WINDOW) {
    if (hits.size > 2000) hits.clear();
    hits.set(ip, { count: 1, start: now });
    return false;
  }
  entry.count += 1;
  return entry.count > MAX_REQUESTS;
}

/* ---------- 7. The web server ---------- */
const server = http.createServer(async (req, res) => {
  let url;
try { url = new URL(req.url, 'http://localhost'); }
catch (e) { res.writeHead(400); return res.end(); }
  const origin = req.headers.origin;
  const corsHeaders = {};

  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    corsHeaders['Access-Control-Allow-Origin'] = origin;
    corsHeaders['Access-Control-Allow-Methods'] = 'GET, OPTIONS';
  }

  // Handle browser preflight checks
  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders);
    return res.end();
  }

  const send = (code, body, type = 'application/json') => {
    res.writeHead(code, { 'Content-Type': type, ...corsHeaders });
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };

  if (url.pathname === '/api/search') {
    if (isRateLimited(req)) {
      return send(429, { error: 'Too many searches. Please wait a few minutes and try again.' });
    }
    const q = (url.searchParams.get('q') || '').trim().slice(0, 100);
    if (!q) return send(400, { error: 'Type a topic first.' });
    try {
      const data = await findVideos({
        q,
        goal: url.searchParams.get('goal') || 'learn',
        level: url.searchParams.get('level') || '',
        lang: url.searchParams.get('lang') || 'en',
      });
      return send(200, data);
    } catch (e) {
      console.error('YouTube API Error:', e.message);
      const quota = /quota/i.test(e.message);
      return send(e.status || 500, {
        error: quota
          ? 'Daily YouTube quota used up. It resets at midnight Pacific time.'
          : 'Could not load videos right now. Please try again.',
      });
    }
  }

  // Icon files we allow the server to send (only these names, nothing else)
  const ICONS = {
    '/favicon.ico': 'image/x-icon',
    '/favicon-32x32.png': 'image/png',
    '/favicon-16x16.png': 'image/png',
    '/apple-touch-icon.png': 'image/png',
  };
  if (ICONS[url.pathname]) {
    const file = path.join(__dirname, url.pathname.slice(1));
    return fs.readFile(file, (err, data) => {
      if (err) return send(404, { error: 'Not found' });
      send(200, data, ICONS[url.pathname]);
    });
  }

  // Tell search engines they are welcome to crawl the site
  if (url.pathname === '/robots.txt') {
    return send(200, 'User-agent: *\nAllow: /\nDisallow: /api/\n', 'text/plain; charset=utf-8');
  }
  if (url.pathname === '/health') {
    return send(200, 'ok', 'text/plain');
  }
  if (url.pathname === '/' || url.pathname === '/index.html') {
    res.writeHead(301, { Location: 'https://worth-to-watch-site.onrender.com'});
    return res.end();
  }
  send(404, { error: 'Not found' });
});

server.listen(PORT, () => {
  console.log('Worth the Watch is running: http://localhost:' + PORT);
  if (DEMO) console.log('No API key found, so you are seeing DEMO data. See README.txt to add your key.');
});