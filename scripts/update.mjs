// Refreshes data/videos.json from each channel's YouTube RSS feed and,
// when ANTHROPIC_API_KEY is set, adds a short AI summary to new videos.
// Runs in GitHub Actions on Node 20+, no dependencies.
import { readFile, writeFile } from 'node:fs/promises';

const KEEP_PER_CHANNEL = 30;          // newest videos kept per channel
const MAX_SUMMARIES_PER_RUN = 25;     // cost guard
const MODEL = process.env.SUMMARY_MODEL || 'claude-haiku-5-5';
const API_KEY = process.env.ANTHROPIC_API_KEY;

const readJson = async (p, d) => { try { return JSON.parse(await readFile(p, 'utf8')); } catch { return d; } };
const decode = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const tag = (xml, name) => { const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`)); return m ? decode(m[1].trim()) : ''; };
const UA = { 'user-agent': 'Mozilla/5.0 (compatible; personal-feed-reader)', 'accept-language': 'en' };

// Turn any channel link (@handle, /channel/UC…, /c/name, /user/name) into a channel id.
async function resolveId(url) {
  const direct = url.match(/\/channel\/(UC[\w-]{22})/);
  if (direct) return direct[1];
  let u = url.trim();
  if (u.startsWith('@')) u = `https://www.youtube.com/${u}`;
  if (!/^https?:\/\//.test(u)) u = `https://www.youtube.com/@${u}`;
  const html = await (await fetch(u, { headers: UA })).text();
  const m = html.match(/"externalId":"(UC[\w-]{22})"/) || html.match(/<meta itemprop="identifier" content="(UC[\w-]{22})"/)
    || html.match(/"channelId":"(UC[\w-]{22})"/);
  if (!m) throw new Error(`could not find a channel id at ${u}`);
  return m[1];
}

async function fetchFeed(id) {
  const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${id}`, { headers: UA });
  if (!res.ok) throw new Error(`feed ${id}: HTTP ${res.status}`);
  const xml = await res.text();
  const name = tag(xml.split('<entry>')[0], 'title');
  const videos = xml.split('<entry>').slice(1).map(e => {
    const vid = tag(e, 'yt:videoId');
    const link = (e.match(/<link rel="alternate" href="([^"]+)"/) || [])[1] || '';
    return {
      id: vid,
      title: tag(e, 'title'),
      channelId: id,
      channel: name,
      published: tag(e, 'published'),
      description: tag(e, 'media:description').slice(0, 1500),
      views: Number((e.match(/<media:statistics views="(\d+)"/) || [])[1] || 0),
      short: link.includes('/shorts/'),
    };
  });
  return { name, videos };
}

async function summarize(v) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 300,
      messages: [{
        role: 'user',
        content: `Summarize this YouTube video for a viewer deciding whether to watch it. Write 2 to 3 plain English sentences on what it covers and the key takeaway. Use only the information given; if it is thin, say what the video is about in one sentence. No preamble.\n\nChannel: ${v.channel}\nTitle: ${v.title}\nDescription:\n${v.description || '(none)'}`,
      }],
    }),
  });
  if (!res.ok) throw new Error(`summary ${v.id}: HTTP ${res.status} ${await res.text()}`);
  const data = await res.json();
  return data.content.filter(b => b.type === 'text').map(b => b.text).join('').trim();
}

const channels = await readJson('channels.json', []);
const old = await readJson('data/videos.json', { videos: [] });
const known = new Map(old.videos.map(v => [v.id, v]));
const out = [];
const status = [];

for (const ch of channels) {
  try {
    if (!ch.id) ch.id = await resolveId(ch.url);
    const { name, videos } = await fetchFeed(ch.id);
    if (name) ch.name = name;
    for (const v of videos.slice(0, KEEP_PER_CHANNEL)) {
      const prev = known.get(v.id);
      out.push({ ...v, summary: prev?.summary || '' });
    }
    status.push({ ...ch, ok: true });
  } catch (err) {
    console.error(`! ${ch.url}: ${err.message}`);
    // keep what we had for this channel
    out.push(...old.videos.filter(v => ch.id && v.channelId === ch.id));
    status.push({ ...ch, ok: false, error: err.message });
  }
}

if (API_KEY) {
  const todo = out.filter(v => !v.summary).sort((a, b) => b.published.localeCompare(a.published)).slice(0, MAX_SUMMARIES_PER_RUN);
  for (const v of todo) {
    try { v.summary = await summarize(v); console.log(`summarized ${v.id}`); }
    catch (err) { console.error(`! ${err.message}`); }
  }
} else {
  console.log('ANTHROPIC_API_KEY not set: skipping summaries');
}

out.sort((a, b) => b.published.localeCompare(a.published));
await writeFile('channels.json', JSON.stringify(channels.map(({ url, id, name }) => ({ url, id, name })), null, 2) + '\n');
await writeFile('data/videos.json', JSON.stringify({ updated: new Date().toISOString(), channels: status, videos: out }, null, 1) + '\n');
console.log(`${out.length} videos from ${channels.length} channels`);
