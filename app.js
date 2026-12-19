{
// Where to save the channel list. Detected from the GitHub Pages address
// (owner.github.io/repo); the fallback is used when the page runs elsewhere.
const FALLBACK_REPO = 'archi9882/YT-scannnnn';
const REPO = (() => {
  const m = location.hostname.match(/^([\w-]+)\.github\.io$/);
  const seg = location.pathname.split('/').filter(Boolean)[0];
  return m && seg ? `${m[1]}/${seg}` : FALLBACK_REPO;
})();

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

let data = { videos: [], channels: [] };
let saved = [];          // channel list as stored in the repo
let draft = [];          // channel list being edited in the panel
let filter = store.get('td.channel', 'all');
let seen = new Set(store.get('td.seen', []));
let current = null;

// ---------- AI summaries with the viewer's own key ----------
const PROVIDERS = {
  claude: { model: 'claude-haiku-5-5', keyUrl: 'https://console.anthropic.com/settings/keys', keyName: 'Anthropic Console' },
  gemini: { model: 'gemini-3.5-flash-lite', keyUrl: 'https://aistudio.google.com/apikey', keyName: 'Google AI Studio' },
  openai: { model: 'gpt-6-luna', keyUrl: 'https://platform.openai.com/api-keys', keyName: 'OpenAI Platform' },
};
let ai = store.get('td.ai', { provider: '', keys: {}, models: {}, lang: 'English', auto: false });
let cache = store.get('td.sums', {});
const busy = new Set();
let queue = [], running = false;

function prompt(v) {
  return `Summarize this YouTube video for a viewer deciding whether to watch it. Write 2 to 3 plain sentences in ${ai.lang || 'English'} on what it covers and the key takeaway. Use only the information given; if it is thin, say what the video is about in one sentence. No preamble.\n\nChannel: ${v.channel}\nTitle: ${v.title}\nDescription:\n${v.description || '(none)'}`;
}

async function callAI(text) {
  const p = ai.provider, key = ai.keys[p], model = ai.models[p] || PROVIDERS[p].model;
  let res, out;
  if (p === 'claude') {
    res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true', 'content-type': 'application/json' },
      body: JSON.stringify({ model, max_tokens: 400, messages: [{ role: 'user', content: text }] }),
    });
    out = r => r.content.filter(b => b.type === 'text').map(b => b.text).join('');
  } else if (p === 'gemini') {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text }] }] }),
    });
    out = r => (r.candidates?.[0]?.content?.parts || []).map(x => x.text || '').join('');
  } else {
    res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: text }] }),
    });
    out = r => r.choices?.[0]?.message?.content || '';
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error?.message || `HTTP ${res.status}`);
  return out(body).trim();
}

const aiReady = () => ai.provider && ai.keys[ai.provider];
function want(videos, force) {
  if (!aiReady() || (!force && !ai.auto)) return;
  for (const v of videos) if (!sumOf(v) && !busy.has(v.id) && !queue.includes(v)) queue.push(v);
  pump();
}
async function pump() {
  if (running) return;
  running = true;
  while (queue.length && aiReady()) {
    const v = queue.shift();
    busy.add(v.id); paint(v.id);
    try { cache[v.id] = await callAI(prompt(v)); store.set('td.sums', cache); }
    catch (e) { $('aiMsg').textContent = `Summary failed: ${e.message}`; queue = []; }
    busy.delete(v.id); paint(v.id);
  }
  running = false;
}
function paint(id) {
  const v = data.videos.find(x => x.id === id); if (!v) return;
  const el = document.querySelector(`.card[data-id="${CSS.escape(id)}"] .summary`) || ($('hero').dataset.id === id && $('hero').querySelector('.summary'));
  if (el) el.innerHTML = summaryHtml(v);
  if (current?.id === id) $('pSummary').innerHTML = summaryHtml(v);
}

function showAI() {
  const p = $('aiProvider').value;
  $('aiKey').value = ai.keys[p] || '';
  $('aiKey').disabled = $('aiModel').disabled = !p;
  $('aiModel').value = p ? (ai.models[p] || PROVIDERS[p].model) : '';
  $('aiKeyLink').innerHTML = p ? `Get a key at <a href="${PROVIDERS[p].keyUrl}" target="_blank" rel="noopener">${PROVIDERS[p].keyName}</a>.` : '';
  $('aiState').textContent = aiReady() ? { claude: 'Claude', gemini: 'Gemini', openai: 'ChatGPT' }[ai.provider] : 'off';
}

const ago = iso => {
  const s = (Date.now() - new Date(iso)) / 1000;
  const u = [[31536000, 'year'], [2592000, 'month'], [604800, 'week'], [86400, 'day'], [3600, 'hour'], [60, 'minute']];
  for (const [n, w] of u) if (s >= n) { const k = Math.floor(s / n); return `${k} ${w}${k > 1 ? 's' : ''} ago`; }
  return 'just now';
};
const views = n => !n ? '' : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M views` : n >= 1e3 ? `${Math.round(n / 1e3)}K views` : `${n} views`;
const thumb = id => `https://i.ytimg.com/vi/${encodeURIComponent(id)}/hqdefault.jpg`;
const sumOf = v => (ai.lang !== 'English' && aiReady()) ? (cache[v.id] || '') : (v.summary || cache[v.id] || '');
const summaryHtml = v => sumOf(v) ? `<b>AI summary</b> · ${esc(sumOf(v))}`
  : busy.has(v.id) ? '<i>Summarizing…</i>'
  : `<button type="button" class="sumbtn" data-sum="${esc(v.id)}">Summarize</button>`;

async function load() {
  try {
    const [vRes, cRes] = await Promise.all([fetch(`data/videos.json?t=${Date.now()}`), fetch(`channels.json?t=${Date.now()}`)]);
    data = await vRes.json();
    saved = await cRes.json();
  } catch {
    $('status').textContent = 'Could not load videos. The first refresh may still be running; try again in a minute.';
    return;
  }
  draft = saved.map(c => ({ ...c }));
  render();
  renderPanel();
}

function visible() {
  const ids = new Set(saved.map(c => c.id).filter(Boolean));
  const q = $('q').value.trim().toLowerCase();
  const shorts = $('shorts').checked;
  return data.videos.filter(v =>
    ids.has(v.channelId) &&
    (filter === 'all' || v.channelId === filter) &&
    (shorts || !v.short) &&
    (!q || `${v.title} ${sumOf(v)} ${v.channel}`.toLowerCase().includes(q)));
}

function render() {
  const named = saved.filter(c => c.id);
  if (filter !== 'all' && !named.some(c => c.id === filter)) filter = 'all';
  $('chips').innerHTML = [{ id: 'all', name: 'All' }, ...named].map(c =>
    `<button data-ch="${esc(c.id)}" aria-pressed="${c.id === filter}">${esc(c.name || c.url)}</button>`).join('');

  const list = visible();
  const [top, ...rest] = list;
  $('hero').innerHTML = top ? `
    <div class="thumb"><img src="${thumb(top.id)}" alt=""></div>
    <div>
      <span class="tag">Latest</span>
      <h1>${esc(top.title)}</h1>
      <p class="meta">${esc(top.channel)} · ${[views(top.views), ago(top.published)].filter(Boolean).join(' · ')}</p>
      <p class="summary">${summaryHtml(top)}</p>
    </div>` : '';
  $('hero').dataset.id = top?.id || '';

  $('grid').innerHTML = rest.map(v => `
    <article class="card${seen.has(v.id) ? ' seen' : ''}" data-id="${esc(v.id)}" tabindex="0">
      <div class="thumb"><img loading="lazy" src="${thumb(v.id)}" alt="">${v.short ? '<span class="badge">Short</span>' : ''}</div>
      <h3>${esc(v.title)}</h3>
      <p class="meta">${esc(v.channel)} · ${[views(v.views), ago(v.published)].filter(Boolean).join(' · ')}</p>
      <p class="summary">${summaryHtml(v)}</p>
    </article>`).join('') || (top ? '' : '<p class="empty">No videos match.</p>');

  want(list.slice(0, 13));
  $('status').textContent = data.updated ? `${list.length} videos · refreshed ${ago(data.updated)}` : '';
}

function open(id) {
  const v = data.videos.find(x => x.id === id);
  if (!v) return;
  current = v;
  $('frame').className = 'frame' + (v.short ? ' vertical' : '');
  $('frame').innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(v.id)}?autoplay=1&rel=0" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen title="${esc(v.title)}"></iframe>`;
  $('pTitle').textContent = v.title;
  $('pMeta').textContent = `${v.channel} · ${new Date(v.published).toLocaleDateString()}${v.views ? ' · ' + views(v.views) : ''}`;
  $('pSummary').innerHTML = summaryHtml(v);
  $('pLink').href = `https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}`;
  $('pDesc').textContent = v.description || 'No description.';
  $('player').showModal();
  want([v]);
  seen.add(v.id);
  store.set('td.seen', [...seen].slice(-2000));
}
function closePlayer() { $('frame').innerHTML = ''; current = null; if ($('player').open) $('player').close(); render(); }

// ---------- channel panel ----------
const norm = u => u.trim().replace(/\/(videos|featured|streams|shorts)\/?$/, '').replace(/\/$/, '');
function linkFor(c) { return c.id ? `https://www.youtube.com/channel/${c.id}` : (/^https?:/.test(c.url) ? c.url : `https://www.youtube.com/${c.url}`); }
function dirty() { return JSON.stringify(draft.map(c => c.url)) !== JSON.stringify(saved.map(c => c.url)); }

function renderPanel() {
  const savedUrls = new Set(saved.map(c => c.url));
  const draftUrls = new Set(draft.map(c => c.url));
  const rows = [...draft, ...saved.filter(c => !draftUrls.has(c.url)).map(c => ({ ...c, gone: true }))];
  const errs = new Map((data.channels || []).filter(c => !c.ok).map(c => [c.url, c.error]));
  $('chList').innerHTML = rows.map(c => {
    const isNew = !savedUrls.has(c.url);
    const note = c.gone ? 'will be removed' : isNew ? 'new, appears after saving' : errs.has(c.url) ? 'could not load on last refresh' : '';
    return `<li class="${c.gone ? 'gone' : isNew ? 'new' : ''}">
      <a href="${esc(linkFor(c))}" target="_blank" rel="noopener">${esc(c.name || c.url)}${note ? `<small>${esc(note)}</small>` : ''}</a>
      <button class="icon" data-url="${esc(c.url)}" data-act="${c.gone ? 'undo' : 'remove'}" aria-label="${c.gone ? 'Keep' : 'Remove'} ${esc(c.name || c.url)}">${c.gone ? '↺' : '×'}</button>
    </li>`;
  }).join('');
  $('saveBtn').hidden = !dirty();
  $('pendingNote').textContent = dirty() ? 'Unsaved changes.' : '';
  $('panelBtn').textContent = `Channels (${saved.length})`;
}

async function gh(path, opts = {}) {
  const res = await fetch(`https://api.github.com/repos/${REPO}/${path}`, {
    ...opts,
    headers: { Authorization: `Bearer ${$('token').value.trim()}`, Accept: 'application/vnd.github+json', ...(opts.headers || {}) },
  });
  if (!res.ok) throw new Error(res.status === 401 || res.status === 403 || res.status === 404
    ? 'GitHub refused the token. Check it has Contents read and write on this repo.' : `GitHub error ${res.status}`);
  return res.json();
}
const b64 = s => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const unb64 = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\n/g, '')), c => c.charCodeAt(0)));

async function save() {
  const token = $('token').value.trim();
  if (!token) { $('tokenBox').open = true; $('saveMsg').textContent = 'Paste a GitHub token first.'; $('token').focus(); return; }
  store.set('td.token', token);
  $('saveBtn').disabled = true;
  $('saveMsg').textContent = 'Saving…';
  try {
    const file = await gh('contents/channels.json');
    const remote = JSON.parse(unb64(file.content));
    const byUrl = new Map(remote.map(c => [c.url, c]));
    const next = draft.map(c => byUrl.get(c.url) || { url: c.url });
    await gh('contents/channels.json', {
      method: 'PUT',
      body: JSON.stringify({ message: 'Update channel list', content: b64(JSON.stringify(next, null, 2) + '\n'), sha: file.sha }),
    });
    saved = next.map(c => ({ ...c }));
    draft = next.map(c => ({ ...c }));
    renderPanel();
    render();
    $('saveMsg').textContent = 'Saved. New videos usually appear in 2 to 3 minutes; this page checks on its own.';
    waitForRefresh(data.updated);
  } catch (e) {
    $('saveMsg').textContent = e.message;
  } finally {
    $('saveBtn').disabled = false;
  }
}

function waitForRefresh(since, tries = 0) {
  if (tries > 20) { $('saveMsg').textContent = 'Saved. The refresh is taking a while; reload the page later.'; return; }
  setTimeout(async () => {
    try {
      const d = await (await fetch(`data/videos.json?t=${Date.now()}`)).json();
      if (d.updated !== since) { $('saveMsg').textContent = 'Videos refreshed.'; load(); return; }
    } catch {}
    waitForRefresh(since, tries + 1);
  }, 20000);
}

// ---------- events ----------
document.addEventListener('click', e => {
  const b = e.target.closest('.sumbtn'); if (!b) return;
  e.stopPropagation();
  if (!aiReady()) {
    setPanel(true); $('aiBox').open = true;
    $('aiMsg').textContent = 'Pick a service and paste your key, then press Summarize again.';
    $('aiProvider').focus();
    return;
  }
  const v = data.videos.find(x => x.id === b.dataset.sum);
  if (v) { $('aiMsg').textContent = ''; want([v], true); busy.add(v.id); paint(v.id); }
}, true);
$('aiProvider').value = ai.provider || '';
$('aiLang').value = ai.lang || 'English';
$('aiAuto').checked = !!ai.auto;
showAI();
$('aiProvider').addEventListener('change', showAI);
$('aiSave').addEventListener('click', async () => {
  const p = $('aiProvider').value;
  ai.provider = p;
  if ($('aiLang').value !== ai.lang) { cache = {}; store.set('td.sums', cache); }
  ai.lang = $('aiLang').value;
  ai.auto = $('aiAuto').checked;
  if (p) { ai.keys[p] = $('aiKey').value.trim(); ai.models[p] = $('aiModel').value.trim() || PROVIDERS[p].model; }
  store.set('td.ai', ai);
  showAI();
  if (!p) { $('aiMsg').textContent = 'AI summaries are off.'; return; }
  if (!ai.keys[p]) { $('aiMsg').textContent = 'Paste a key first.'; return; }
  $('aiSave').disabled = true;
  $('aiMsg').textContent = 'Testing your key…';
  try {
    await callAI('Reply with the single word OK.');
    $('aiMsg').textContent = 'Key works. Summaries will appear under videos.';
    render();
  } catch (e) {
    $('aiMsg').textContent = `That didn't work: ${e.message}`;
  } finally { $('aiSave').disabled = false; }
});

$('chips').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  filter = b.dataset.ch; store.set('td.channel', filter); render();
});
$('q').addEventListener('input', render);
$('shorts').checked = store.get('td.shorts', true);
$('shorts').addEventListener('change', () => { store.set('td.shorts', $('shorts').checked); render(); });
$('grid').addEventListener('click', e => { const c = e.target.closest('.card'); if (c) open(c.dataset.id); });
$('grid').addEventListener('keydown', e => { if (e.target.closest('.sumbtn')) return; const c = e.target.closest('.card'); if (c && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(c.dataset.id); } });
$('hero').addEventListener('click', () => open($('hero').dataset.id));
$('pClose').addEventListener('click', closePlayer);
$('player').addEventListener('close', () => { if (current) closePlayer(); });

const setPanel = show => { $('panel').hidden = !show; $('panelBtn').setAttribute('aria-expanded', show); };
$('panelBtn').addEventListener('click', () => setPanel($('panel').hidden));
$('panelClose').addEventListener('click', () => setPanel(false));
$('chList').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const url = b.dataset.url;
  if (b.dataset.act === 'remove') draft = draft.filter(c => c.url !== url);
  else draft.push(saved.find(c => c.url === url));
  renderPanel();
});
$('addForm').addEventListener('submit', e => {
  e.preventDefault();
  const raw = norm($('addUrl').value);
  if (!raw) return;
  if (!/youtube\.com\/|^@[\w.-]+$/.test(raw)) { $('saveMsg').textContent = 'Paste a YouTube channel link, such as https://www.youtube.com/@Asianometry, or an @handle.'; return; }
  const url = raw.startsWith('@') ? `https://www.youtube.com/${raw}` : raw.replace(/^http:/, 'https:').replace('//youtube.com', '//www.youtube.com').replace('//m.youtube.com', '//www.youtube.com');
  if (draft.some(c => c.url === url)) { $('saveMsg').textContent = 'That channel is already on the list.'; return; }
  draft.push({ url });
  $('addUrl').value = '';
  $('saveMsg').textContent = '';
  renderPanel();
});
$('saveBtn').addEventListener('click', save);
$('token').value = store.get('td.token', '');

load();
}
