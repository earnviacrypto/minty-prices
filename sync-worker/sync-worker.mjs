// Minty sync service (Cloudflare Worker + D1 database "minty-sync", bound as DB).
// It only ever holds LOCKED data: every device encrypts the collection with a key that never leaves the devices; this
// service cannot read it. Per group of synced devices it keeps one locked copy of the collection with a version number,
// one access pass per device (only a hash of it), and for a few minutes a locked "pairing envelope" plus a one-time
// invite, so a new device can join by typing a short code.
//
// Every call except creating a group and fetching an envelope comes from a member device:
//   headers X-Group, X-Device, Authorization: Bearer <that device's own pass>
//
//   POST   /v1/group              {group, dev, auth}             create a group with this device as its first member
//   GET    /v1/version                                           {version, members} (cheap; devices poll it)
//   GET    /v1/blob                                              {version, data}
//   PUT    /v1/blob?base=N                                       store a new locked copy if nobody else wrote since N
//   POST   /v1/pair               {lookup, envelope, invite}     park the envelope and a one-time invite for 10 minutes
//   GET    /v1/pair/<lookup>                                     fetch the envelope once; 5 wrong tries per hour per address
//   POST   /v1/join               {group, invite, dev, auth}     (no member headers) the new device joins with the invite
//   DELETE /v1/member/<dev>       {note}                         remove another device: it is refused from then on and
//                                                                gets the locked note (who removed it) for ENDED_DAYS
//   GET|POST /v1/src?u=<address>                                 (no member headers) the outside price and card sources,
//                                                                read by our server for the app (see SRC_HOSTS)
//   DELETE /v1/member/me                                         this device leaves; when the last one leaves, the group
//                                                                and its copy are deleted
//
// Schema (run once in the D1 console):
//   CREATE TABLE IF NOT EXISTS groups (id TEXT PRIMARY KEY, auth TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0,
//     data TEXT, size INTEGER DEFAULT 0, created TEXT, updated TEXT);
//   CREATE TABLE IF NOT EXISTS members (grp TEXT NOT NULL, dev TEXT NOT NULL, auth TEXT NOT NULL, ended TEXT, at TEXT,
//     PRIMARY KEY (grp, dev));
//   CREATE TABLE IF NOT EXISTS invites (grp TEXT NOT NULL, hash TEXT PRIMARY KEY, expires INTEGER NOT NULL);
//   CREATE TABLE IF NOT EXISTS pairs (lookup TEXT PRIMARY KEY, envelope TEXT NOT NULL, expires INTEGER NOT NULL);
//   CREATE TABLE IF NOT EXISTS tries (ip TEXT NOT NULL, at INTEGER NOT NULL);
//   CREATE TABLE IF NOT EXISTS slabs (k TEXT PRIMARY KEY, card TEXT NOT NULL, seen INTEGER NOT NULL);  (made on first use)
//
// Graded cards with no price (3 Dec 2026, his order "Yeah, let's do this"): no free price list has graded prices for One
// Piece, Gundam and most games, so each copy of Minty sends the slabs it can't price – card name, set, number, version,
// rarity, grading company and grade; nothing else, no device or group – and the weekly price job (minty-jobs build/slabs.js)
// reads the list and publishes the middle price of their recent sales (prices/slabs.json). No member headers needed.
//   POST   /v1/slabs              {cards: [{g, n, s, no, pr, ra, co, gr}]}   up to 300 cards, refreshed each time they are sent
//   GET    /v1/slabs                                                     {cards: [...]} seen in the last 60 days

const MAX_BLOB = 1500000;          // ~1.5 MB of locked data per group – a large collection is a few hundred KB
const PAIR_MINUTES = 10, TRIES_PER_HOUR = 5, ENDED_DAYS = 60;
const ID = /^[A-Za-z0-9_-]{16,64}$/;
const SLAB_MAX = 300, SLAB_ROWS = 20000, SLAB_DAYS = 60, SLAB_KEEP = 120;
// The price book (6 Dec 2026, his order: "everything else can be pulled from the server"): each copy of Marty sends the
// items it wants prices for – only what identifies the card or product (game, name, set, number, version, rarity,
// condition, the sources' own ids, grading company and grade); never costs, notes, photos, quantities or certificate
// numbers – and the price-book job prices them all with the app's own code and publishes prices/book.json.
//   POST   /v1/ids    {tcg: [numbers], sets: [numbers]}  {ids: {number: [Marty ID, code, picture type or '']}, sets: {number: [set Marty ID, code]}}, up to 500 each
//   POST   /v1/ids-back {mt: [...]}  {tcg: {MT: number}} – only for the price book job (GitHub's signed job token)
//   POST   /v1/picwant {urls: [...]} / GET {urls}  other sites' pictures the app needs copied (up to 200 a call)
//   POST   /v1/want   {items: [{key, item}]}   up to 1000 a call, refreshed each time they are sent
//   GET    /v1/want                           {items: [{k, ...item}]} seen in the last 30 days
const WANT_MAX = 1000, WANT_ROWS = 50000, WANT_DAYS = 30, WANT_KEEP = 60;
const WANT_FIELDS = ['gameId', 'kind', 'name', 'set', 'number', 'printing', 'rarity', 'year', 'condition', 'source', 'sourceId', 'primary', 'setAka', 'opLink', 'factorySealed', 'stamped', 'language'];
function wantItem(x) {
  if (!x || typeof x.key !== 'string' || x.key.length > 600 || !x.item || typeof x.item !== 'object') return null;
  const s = v => typeof v === 'string' ? v.slice(0, 300) : (typeof v === 'boolean' || typeof v === 'number') ? v : undefined;
  const it = {};
  for (const f of WANT_FIELDS) { const v = s(x.item[f]); if (v !== undefined && v !== '') it[f] = v; }
  if (!it.gameId || !it.name) return null;
  if (x.item.grade && typeof x.item.grade === 'object') { const g = x.item.grade; it.grade = { company: s(g.company) || '', value: s(String(g.value || '')) || '', label: s(g.label || '') || '' }; } // never the certificate
  if (x.item.refs && typeof x.item.refs === 'object') { const r = JSON.stringify(x.item.refs); if (r.length <= 3000) it.refs = x.item.refs; }
  return { key: x.key, item: it };
}
// One slab as sent: plain short text only.
function slabCard(c) {
  const f = (v, n) => typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n) : '';
  const o = { g: f(c && c.g, 40), n: f(c && c.n, 120), s: f(c && c.s, 120), no: f(c && c.no, 40), pr: f(c && c.pr, 60), ra: f(c && c.ra, 40), co: f(c && c.co, 12).toUpperCase(), gr: f(c && c.gr, 20) };
  const id = String((c && c.id) || '').replace(/\D/g, '').slice(0, 12); if (id) o.id = id; // TCGplayer number (6 Dec 2026): graded prices asked by it
  return /^[a-z0-9]{2,40}$/.test(o.g) && o.n && /^[A-Z]{2,12}$/.test(o.co) && o.gr ? o : null;
}

// Phone apps built on web views call from their own origin: allow it (every request still needs a device's pass).
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS', 'access-control-allow-headers': 'content-type, authorization, x-group, x-device', 'access-control-max-age': '86400' };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: Object.assign({ 'content-type': 'application/json', 'cache-control': 'no-store' }, CORS) });
const err = (status, message) => json({ error: message }, status);
// Pictures from other sites, kept at files.martytcg.com/pics/x-<sha1 of the address> (same as minty-jobs build/picwant.js):
// a real picture at least 400 px on the short side. A refused address is tried again after 14 days.
function picSize(b) {
  const a = (i, n) => String.fromCharCode(...b.subarray(i, i + n)), v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length > 30 && a(0, 4) === 'RIFF' && a(8, 4) === 'WEBP') {
    const k = a(12, 4);
    if (k === 'VP8X') return { type: 'image/webp', w: 1 + (b[24] | b[25] << 8 | b[26] << 16), h: 1 + (b[27] | b[28] << 8 | b[29] << 16) };
    if (k === 'VP8L') { const x = v.getUint32(21, true); return { type: 'image/webp', w: 1 + (x & 0x3fff), h: 1 + ((x >> 14) & 0x3fff) }; }
    if (k === 'VP8 ') return { type: 'image/webp', w: v.getUint16(26, true) & 0x3fff, h: v.getUint16(28, true) & 0x3fff };
  }
  if (b.length > 32 && a(4, 4) === 'ftyp' && /avif|avis/.test(a(8, 24))) {
    for (let i = 0; i + 16 <= b.length && i < 4096; i++) if (b[i] === 0x69 && a(i, 4) === 'ispe') return { type: 'image/avif', w: v.getUint32(i + 8), h: v.getUint32(i + 12) };
  }
  if (b.length > 24 && b[0] === 0x89 && a(1, 3) === 'PNG') return { type: 'image/png', w: v.getUint32(16), h: v.getUint32(20) };
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { type: 'image/jpeg', h: v.getUint16(i + 5), w: v.getUint16(i + 7) };
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      i += 2 + v.getUint16(i + 2);
    }
  }
  return null;
}
async function copyPics(env, urls) {
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS picdone (u TEXT PRIMARY KEY, ok INTEGER NOT NULL, at INTEGER NOT NULL)').run();
  for (const u of urls.slice(0, 25)) {
    const d = await env.DB.prepare('SELECT ok, at FROM picdone WHERE u = ?').bind(u).first();
    if (d && (d.ok || Date.now() - d.at < 14 * 864e5)) continue;
    const key = 'pics/x-' + [...new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(u)))].map(x => x.toString(16).padStart(2, '0')).join('');
    let ok = 0;
    try {
      if (await env.FILES.head(key)) ok = 1;
      else {
        const r = await fetch(u, { headers: { 'user-agent': 'MartyTCG/1.0 (+https://martytcg.com)' } });
        const b = r.ok ? new Uint8Array(await r.arrayBuffer()) : null, s = b && b.length < 25e6 ? picSize(b) : null;
        if (s && Math.min(s.w, s.h) >= 400) { await env.FILES.put(key, b, { httpMetadata: { contentType: s.type } }); ok = 1; }
      }
    } catch (_) {}
    await env.DB.prepare('INSERT OR REPLACE INTO picdone (u, ok, at) VALUES (?, ?, ?)').bind(u, ok, Date.now()).run();
  }
}
// The outside sources the app reads (7 Dec 2026, his order: the app talks to our server only – "they just get fed to our
// server first"). Only these hosts, https only; GET answers are kept a short while so one read serves every copy of Marty.
// The list must match SRC_HOSTS in lib/sources2.js (test/gateway.js checks both).
const SRC_HOSTS = new Set(['api.carddex.dev', 'api.dotgg.gg', 'api.lorcast.com', 'api.renaissos.com', 'api.rifthunt.com', 'api.scryfall.com', 'api.swu-db.com', 'api.tcgdex.net', 'cardzmarketcap.com', 'db.ygoprodeck.com', 'manapool.com', 'raw.githubusercontent.com', 'shop.deadworldtcg.com', 'timely-mandazi-e828a3.netlify.app', 'tcgcsv.com', 'worththerip.com', 'www.pokeinvest.io', 'www.shardbugstcg.com', 'www.metazootcg.com', 'gcgapi.com', 'index.renaissos.com', 'hoshino.com', 'www.gundamvalues.com', 'vaultedmarket.com', 'nominatim.openstreetmap.org']);
const SRC_BIG = /^(raw\.githubusercontent\.com|worththerip\.com|api\.rifthunt\.com|api\.dotgg\.gg|www\.shardbugstcg\.com)$/; // whole lists: kept an hour
async function source(req, url, ctx) {
  let t; try { t = new URL(url.searchParams.get('u') || ''); } catch (_) { return err(400, 'bad address'); }
  if (t.protocol !== 'https:' || !SRC_HOSTS.has(t.host)) return err(403, 'not one of Marty\'s sources');
  const m = req.method, get = m === 'GET';
  if (!get && m !== 'POST') return err(405, 'GET or POST');
  const key = new Request('https://marty-src.cache/' + encodeURIComponent(t.href));
  if (get) { const hit = await caches.default.match(key); if (hit) return hit; }
  const h = { 'user-agent': req.headers.get('user-agent') || 'Marty TCG Portfolio Tracker', accept: req.headers.get('accept') || 'application/json' };
  if (!get) h['content-type'] = req.headers.get('content-type') || 'application/json';
  let r; try { r = await fetch(t.href, { method: m, headers: h, body: get ? undefined : await req.arrayBuffer(), redirect: 'follow' }); }
  catch (_) { return err(502, 'could not reach ' + t.host); }
  const out = new Headers(CORS);
  for (const k of ['content-type', 'retry-after']) if (r.headers.get(k)) out.set(k, r.headers.get(k));
  out.set('cache-control', get && r.ok ? 'public, max-age=' + (SRC_BIG.test(t.host) ? 3600 : 600) : 'no-store');
  const res = new Response(r.body, { status: r.status, headers: out });
  if (get && r.ok) ctx.waitUntil(caches.default.put(key, res.clone()));
  return res;
}
const nowIso = () => new Date().toISOString();

async function sha256(s) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}
function same(a, b) { // constant time
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0;
}
// The calling device: {g: group row, dev} – or {ended: note} for a removed device, or null.
async function member(req, env) {
  const grp = req.headers.get('x-group') || '', dev = req.headers.get('x-device') || '', tok = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!ID.test(grp) || !ID.test(dev) || tok.length < 32) return null;
  const m = await env.DB.prepare('SELECT auth, ended FROM members WHERE grp = ? AND dev = ?').bind(grp, dev).first();
  if (!m || !same(m.auth, await sha256(tok))) return null;
  if (m.ended) return { ended: m.ended };
  const g = await env.DB.prepare('SELECT id, version FROM groups WHERE id = ?').bind(grp).first();
  return g ? { g, dev } : null;
}
async function purge(env) {
  const old = new Date(Date.now() - ENDED_DAYS * 864e5).toISOString();
  await env.DB.prepare('DELETE FROM members WHERE ended IS NOT NULL AND at < ?').bind(old).run();
  await env.DB.prepare('DELETE FROM invites WHERE expires < ?').bind(Date.now()).run();
  await env.DB.prepare('DELETE FROM pairs WHERE expires < ?').bind(Date.now()).run();
}

// GitHub's signed job token (OIDC): RS256 signature by one of GitHub's published keys, issuer, audience, expiry, and the
// repository it was issued to.
let GH_KEYS = null, GH_KEYS_AT = 0;
async function githubJob(tok, repo) {
  try {
    const [h, p, sig] = tok.split('.'); if (!sig) return false;
    const dec = x => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(x.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((x.length + 3) % 4)), c => c.charCodeAt(0))));
    const head = dec(h), body = dec(p);
    if (head.alg !== 'RS256' || body.iss !== 'https://token.actions.githubusercontent.com' || body.aud !== 'marty-sync' || !(Array.isArray(repo) ? repo.some(r => body.repository === r.repo && (!r.wf || (String(body.job_workflow_ref || '').startsWith(r.wf + '@refs/heads/main') && ['workflow_dispatch', 'schedule', 'push'].includes(body.event_name)))) : body.repository === repo) || !(body.exp * 1000 > Date.now())) return false;
    if (!GH_KEYS || Date.now() - GH_KEYS_AT > 3600e3) { GH_KEYS = (await (await fetch('https://token.actions.githubusercontent.com/.well-known/jwks')).json()).keys || []; GH_KEYS_AT = Date.now(); }
    const jwk = GH_KEYS.find(k => k.kid === head.kid); if (!jwk) return false;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const raw = Uint8Array.from(atob(sig.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((sig.length + 3) % 4)), c => c.charCodeAt(0));
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, raw, new TextEncoder().encode(h + '.' + p));
  } catch (_) { return false; }
}


// ---- Our own timer for the jobs (7 Dec 2026, his "let's do it"): GitHub runs scheduled jobs when it has room – hours
// late or not at all – so this service starts them itself, on time, through GitHub's "run this workflow" call.
// The key (GH_DISPATCH, a GitHub key allowed to start workflows of minty-prices and marty-app) is a secret of this
// service, set in the Cloudflare dashboard. Every start is noted in D1 (table jobruns), readable at GET /v1/jobs.
const JOBS = [
  ['minty-prices', 'prices.yml', '17 * * * *'], ['minty-prices', 'mpublish.yml', '52 * * * *'], ['minty-prices', 'picwant.yml', '41 * * * *'],
  ['minty-prices', 'picmirror.yml', '23 */6 * * *'], ['minty-prices', 'storecheck.yml', '41 */3 * * *'], ['minty-prices', 'valuesites.yml', '13 3,15 * * *'],
  ['minty-prices', 'watchdog.yml', '7 * * * *'], ['minty-prices', 'artists.yml', '17 5 * * *'], ['minty-prices', 'hoshino.yml', '37 6 * * *'],
  ['minty-prices', 'vaulted.yml', '41 7 * * *'], ['minty-prices', 'pictures-ct.yml', '43 8 * * *'], ['minty-prices', 'facts.yml', '37 9 * * *'],
  ['minty-prices', 'piccheck.yml', '41 9 * * *'], ['minty-prices', 'martyids.yml', '7 10 * * *'], ['minty-prices', 'pictures-fill.yml', '29 10 * * *'],
  ['minty-prices', 'renamepics.yml', '27 11 * * *'], ['minty-prices', 'r2history.yml', '13 17 * * *']
  // 22 Dec 2026: marty-app pricebook.yml taken off (his order) – a leftover copy of the price book the hourly Prices job builds
];
// one cron field against a value: *, */n, a,b,c, a-b, n
const cronField = (f, v) => f.split(',').some(p => { if (p === '*') return true; let m = p.match(/^\*\/(\d+)$/); if (m) return v % +m[1] === 0; m = p.match(/^(\d+)-(\d+)$/); if (m) return v >= +m[1] && v <= +m[2]; return +p === v; });
const cronDue = (expr, d) => { const [mi, h, dom, mon, dow] = expr.split(/\s+/); return cronField(mi, d.getUTCMinutes()) && cronField(h, d.getUTCHours()) && cronField(dom, d.getUTCDate()) && cronField(mon, d.getUTCMonth() + 1) && cronField(dow, d.getUTCDay()); };
async function startJob(env, repo, file) {
  const r = await fetch(`https://api.github.com/repos/earnviacrypto/${repo}/actions/workflows/${file}/dispatches`, { method: 'POST',
    headers: { authorization: 'Bearer ' + env.GH_DISPATCH, accept: 'application/vnd.github+json', 'user-agent': 'marty-sync', 'x-github-api-version': '2022-11-28', 'content-type': 'application/json' },
    body: JSON.stringify({ ref: 'main' }) });
  return r.status;
}
async function runTimer(env, when) {
  if (!env.GH_DISPATCH) return;
  const d = new Date(when); d.setUTCSeconds(0, 0);
  const due = JOBS.filter(j => cronDue(j[2], d)); if (!due.length) return;
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS jobruns (job TEXT NOT NULL, at INTEGER NOT NULL, status INTEGER NOT NULL)').run();
  for (const [repo, file] of due) { let st = 0; try { st = await startJob(env, repo, file); } catch (_) {} await env.DB.prepare('INSERT INTO jobruns (job, at, status) VALUES (?, ?, ?)').bind(repo + '/' + file, d.getTime(), st).run(); }
  await env.DB.prepare('DELETE FROM jobruns WHERE at < ?').bind(Date.now() - 14 * 864e5).run();
}

export default {
  async scheduled(event, env, ctx) { ctx.waitUntil(runTimer(env, event.scheduledTime)); },
  async fetch(req, env, ctx) {
    const url = new URL(req.url), p = url.pathname, m = req.method;
    if (m === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    try {
      if (p === '/v1/src') return await source(req, url, ctx);
      if (p === '/v1/jobs' && m === 'GET') { // the timer's last starts (204 = GitHub took it), and whether the key is set
        await env.DB.prepare('CREATE TABLE IF NOT EXISTS jobruns (job TEXT NOT NULL, at INTEGER NOT NULL, status INTEGER NOT NULL)').run();
        const r = await env.DB.prepare('SELECT job, at, status FROM jobruns ORDER BY at DESC LIMIT 60').all();
        return json({ key: !!env.GH_DISPATCH, jobs: JOBS.map(j => j[0] + '/' + j[1] + ' ' + j[2]), runs: (r.results || []).map(x => [new Date(x.at).toISOString(), x.job, x.status]) });
      }
      // Marty IDs (6 Dec 2026): the app sends the TCGplayer numbers of items it shows (up to 500) and gets back each one's
      // Marty ID, readable code and whether its picture is on Marty's server. The matching table stays in the private
      // storage space (PRIV: marty-private, ids/shard/<n>.json); only the numbers asked for are answered.
      if (p === '/v1/ids' && m === 'POST') {
        const b = await req.json().catch(() => ({}));
        const want = [...new Set((Array.isArray(b.tcg) ? b.tcg : []).map(x => parseInt(x, 10)).filter(x => x > 0))].slice(0, 500);
        const shards = new Map(); for (const id of want) { const s = id % 1000; (shards.get(s) || shards.set(s, []).get(s)).push(id); }
        const out = {};
        await Promise.all([...shards].map(async ([s, ids]) => {
          const o = await env.PRIV.get('ids/shard/' + s + '.json'); if (!o) return;
          const t = await o.json(); for (const id of ids) if (t[id]) out[id] = t[id];
        }));
        // sets too (TCGplayer set number → [set Marty ID, code]), for moving a PC's saved items once
        const setsOut = {}, wantSets = [...new Set((Array.isArray(b.sets) ? b.sets : []).map(x => parseInt(x, 10)).filter(x => x > 0))].slice(0, 500);
        if (wantSets.length) { const o = await env.PRIV.get('ids/shard/sets.json'); if (o) { const t = await o.json(); for (const g of wantSets) if (t[g]) setsOut[g] = t[g]; } }
        return json({ ids: out, sets: setsOut });
      }
      // Pictures the app needs from other sites (6 Dec 2026, his rule: every picture from our own server): the app reports
      // the addresses it has no copy of; build/picwant.js reads them every hour and copies them to files.martytcg.com/pics/.
      if (p === '/v1/picwant' && (m === 'POST' || m === 'GET')) {
        await env.DB.prepare('CREATE TABLE IF NOT EXISTS picwant (u TEXT PRIMARY KEY, seen INTEGER NOT NULL)').run();
        if (m === 'GET') { const r = await env.DB.prepare('SELECT u FROM picwant WHERE seen > ? ORDER BY seen DESC LIMIT 20000').bind(Date.now() - 30 * 864e5).all(); return json({ urls: (r.results || []).map(x => x.u) }); }
        const b = await req.json().catch(() => ({}));
        const urls = [...new Set((Array.isArray(b.urls) ? b.urls : []).filter(u => typeof u === 'string' && /^https?:\/\/[^\s]+$/.test(u) && u.length < 600))].slice(0, 200);
        if (urls.length) await env.DB.batch(urls.map(u => env.DB.prepare('INSERT INTO picwant (u, seen) VALUES (?, ?) ON CONFLICT(u) DO UPDATE SET seen = excluded.seen').bind(u, Date.now())));
        // copied right away (7 Dec 2026: the hourly GitHub job ran once in five hours, so a new card's picture waited
        // all afternoon); the hourly job stays as the second pass and keeps its index.
        if (urls.length && env.FILES) ctx.waitUntil(copyPics(env, urls).catch(() => {}));
        return json({ ok: true, n: urls.length });
      }
      // The way back, Marty ID → TCGplayer number (7 Dec 2026): only for Marty's own price book job, never for the app.
      // The caller proves who it is with GitHub's signed job token (OpenID Connect, audience "marty-sync"): the signature is
      // checked against GitHub's published keys, and the token must come from earnviacrypto/marty-app.
      if (p === '/v1/ids-back' && m === 'POST') {
        const tok = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
        // the price book job: in marty-app, or (11 Dec 2026, hourly, in the public project's free runs) the Prices job's own
        // workflow on main in minty-prices – never a pull request or another workflow
        if (!(await githubJob(tok, [{ repo: 'earnviacrypto/marty-app' }, { repo: 'earnviacrypto/minty-prices', wf: 'earnviacrypto/minty-prices/.github/workflows/prices.yml' }]))) return err(403, 'not the price book job');
        const b = await req.json().catch(() => ({}));
        const want = [...new Set((Array.isArray(b.mt) ? b.mt : []).filter(x => /^MT-[0-9A-Z]{6}$/.test(x)))].slice(0, 2000);
        const slots = new Map();
        for (const mid of want) { const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(mid)))].map(x => x.toString(16).padStart(2, '0')).join(''); const sl = parseInt(h.slice(0, 6), 16) % 1000; (slots.get(sl) || slots.set(sl, []).get(sl)).push(mid); }
        const out = {};
        await Promise.all([...slots].map(async ([sl, mids]) => { const o = await env.PRIV.get('ids/shard/back/' + sl + '.json'); if (!o) return; const t = await o.json(); for (const mid of mids) if (t[mid]) out[mid] = t[mid]; }));
        return json({ tcg: out });
      }
      if (p === '/v1/group' && m === 'POST') {
        const b = await req.json().catch(() => ({}));
        if (!ID.test(b.group || '') || !ID.test(b.dev || '') || typeof b.auth !== 'string' || b.auth.length < 32) return err(400, 'bad group');
        await purge(env);
        const r = await env.DB.prepare('INSERT OR IGNORE INTO groups (id, auth, version, created, updated) VALUES (?, ?, 0, ?, ?)').bind(b.group, '-', nowIso(), nowIso()).run();
        if (!r.meta || !r.meta.changes) return err(409, 'group exists');
        await env.DB.prepare('INSERT INTO members (grp, dev, auth, at) VALUES (?, ?, ?, ?)').bind(b.group, b.dev, await sha256(b.auth), nowIso()).run();
        return json({ ok: true, version: 0 });
      }
      if (p.startsWith('/v1/pair/') && m === 'GET') {
        const ip = req.headers.get('cf-connecting-ip') || 'unknown', now = Date.now();
        await env.DB.prepare('DELETE FROM tries WHERE at < ?').bind(now - 3600e3).run();
        const t = await env.DB.prepare('SELECT COUNT(*) AS n FROM tries WHERE ip = ?').bind(ip).first();
        if (t && t.n >= TRIES_PER_HOUR) return err(429, 'too many tries');
        await env.DB.prepare('DELETE FROM pairs WHERE expires < ?').bind(now).run();
        const lookup = p.slice(9);
        const row = ID.test(lookup) ? await env.DB.prepare('SELECT envelope FROM pairs WHERE lookup = ?').bind(lookup).first() : null;
        if (!row) { await env.DB.prepare('INSERT INTO tries (ip, at) VALUES (?, ?)').bind(ip, now).run(); return err(404, 'no such code'); }
        await env.DB.prepare('DELETE FROM pairs WHERE lookup = ?').bind(lookup).run(); // one use only
        return json({ envelope: row.envelope });
      }
      if (p === '/v1/join' && m === 'POST') {
        const b = await req.json().catch(() => ({}));
        if (!ID.test(b.group || '') || !ID.test(b.dev || '') || typeof b.auth !== 'string' || b.auth.length < 32 || typeof b.invite !== 'string' || b.invite.length < 32) return err(400, 'bad join');
        const h = await sha256(b.invite);
        const inv = await env.DB.prepare('SELECT grp, expires FROM invites WHERE hash = ?').bind(h).first();
        if (!inv || inv.grp !== b.group || inv.expires < Date.now()) return err(404, 'no such invite');
        await env.DB.prepare('DELETE FROM invites WHERE hash = ?').bind(h).run(); // one use only
        if (!await env.DB.prepare('SELECT id FROM groups WHERE id = ?').bind(b.group).first()) return err(404, 'no such group');
        await env.DB.prepare('INSERT OR REPLACE INTO members (grp, dev, auth, ended, at) VALUES (?, ?, ?, NULL, ?)').bind(b.group, b.dev, await sha256(b.auth), nowIso()).run();
        return json({ ok: true });
      }
      if (p === '/v1/want' && (m === 'POST' || m === 'GET')) {
        await env.DB.prepare('CREATE TABLE IF NOT EXISTS want (k TEXT PRIMARY KEY, item TEXT NOT NULL, seen INTEGER NOT NULL)').run();
        const now = Date.now();
        if (m === 'GET') {
          const r = await env.DB.prepare('SELECT k, item FROM want WHERE seen > ? ORDER BY seen DESC LIMIT ?').bind(now - WANT_DAYS * 864e5, WANT_ROWS).all();
          return json({ items: ((r && r.results) || []).map(x => { try { return Object.assign(JSON.parse(x.item), { k: x.k }); } catch (_) { return null; } }).filter(Boolean) });
        }
        const b = await req.json().catch(() => ({}));
        const items = (Array.isArray(b.items) ? b.items : []).slice(0, WANT_MAX).map(wantItem).filter(Boolean);
        if (!items.length) return err(400, 'no items');
        const c = await env.DB.prepare('SELECT COUNT(*) AS n FROM want').first();
        const room = Math.max(0, WANT_ROWS - ((c && c.n) || 0));
        const st = [env.DB.prepare('DELETE FROM want WHERE seen < ?').bind(now - WANT_KEEP * 864e5)];
        for (const it of items) {
          const k = await sha256(it.key), body = JSON.stringify(it.item);
          st.push(room > 0
            ? env.DB.prepare('INSERT INTO want (k, item, seen) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET item = excluded.item, seen = excluded.seen').bind(k, body, now)
            : env.DB.prepare('UPDATE want SET item = ?, seen = ? WHERE k = ?').bind(body, now, k)); // full: known items still refresh, new ones wait
        }
        for (let i = 0; i < st.length; i += 100) await env.DB.batch(st.slice(i, i + 100));
        return json({ ok: true, items: items.length });
      }
      if (p === '/v1/slabs' && (m === 'POST' || m === 'GET')) {
        await env.DB.prepare('CREATE TABLE IF NOT EXISTS slabs (k TEXT PRIMARY KEY, card TEXT NOT NULL, seen INTEGER NOT NULL)').run();
        const now = Date.now();
        if (m === 'GET') {
          const r = await env.DB.prepare('SELECT card FROM slabs WHERE seen > ? ORDER BY seen DESC LIMIT ?').bind(now - SLAB_DAYS * 864e5, SLAB_ROWS).all();
          return json({ cards: ((r && r.results) || []).map(x => { try { return JSON.parse(x.card); } catch (_) { return null; } }).filter(Boolean) });
        }
        const b = await req.json().catch(() => ({}));
        const cards = (Array.isArray(b.cards) ? b.cards : []).slice(0, SLAB_MAX).map(slabCard).filter(Boolean);
        if (!cards.length) return err(400, 'no cards');
        await env.DB.prepare('DELETE FROM slabs WHERE seen < ?').bind(now - SLAB_KEEP * 864e5).run();
        const c = await env.DB.prepare('SELECT COUNT(*) AS n FROM slabs').first();
        let added = 0;
        for (const card of cards) {
          const k = await sha256([card.g, card.n, card.s, card.no, card.pr, card.ra, card.co, card.gr].join('|').toLowerCase());
          const r = await env.DB.prepare('UPDATE slabs SET seen = ?, card = ? WHERE k = ?').bind(now, JSON.stringify(card), k).run(); // the card's newest words (its TCGplayer number too)
          if (r.meta && r.meta.changes) continue;
          if (c && c.n + added >= SLAB_ROWS) continue; // full: known slabs still refresh, new ones wait
          await env.DB.prepare('INSERT OR IGNORE INTO slabs (k, card, seen) VALUES (?, ?, ?)').bind(k, JSON.stringify(card), now).run(); added++;
        }
        return json({ ok: true, cards: cards.length });
      }
      const me = await member(req, env);
      if (!me) return err(401, 'not allowed');
      if (me.ended) return json({ error: 'removed', note: me.ended }, 410);
      const g = me.g;
      if (p === '/v1/version' && m === 'GET') { // + how many devices are in the group (sync only counts once a second one joins)
        const c = await env.DB.prepare('SELECT COUNT(*) AS n FROM members WHERE grp = ? AND ended IS NULL').bind(g.id).first();
        return json({ version: g.version, members: c ? c.n : 0 });
      }
      if (p === '/v1/blob' && m === 'GET') {
        const r = await env.DB.prepare('SELECT version, data FROM groups WHERE id = ?').bind(g.id).first();
        return json({ version: r.version, data: r.data || null });
      }
      if (p === '/v1/blob' && m === 'PUT') {
        const base = parseInt(url.searchParams.get('base'), 10), data = await req.text();
        if (!Number.isFinite(base)) return err(400, 'base version needed');
        if (!data || data.length > MAX_BLOB) return err(413, 'too large');
        const r = await env.DB.prepare('UPDATE groups SET data = ?, size = ?, version = version + 1, updated = ? WHERE id = ? AND version = ?')
          .bind(data, data.length, nowIso(), g.id, base).run();
        if (!r.meta || !r.meta.changes) return err(409, 'changed elsewhere');
        return json({ ok: true, version: base + 1 });
      }
      if (p === '/v1/pair' && m === 'POST') {
        const b = await req.json().catch(() => ({}));
        if (!ID.test(b.lookup || '') || typeof b.envelope !== 'string' || b.envelope.length > 2000 || typeof b.invite !== 'string' || !/^[0-9a-f]{64}$/.test(b.invite)) return err(400, 'bad pairing');
        const exp = Date.now() + PAIR_MINUTES * 60e3;
        await env.DB.prepare('INSERT OR REPLACE INTO pairs (lookup, envelope, expires) VALUES (?, ?, ?)').bind(b.lookup, b.envelope, exp).run();
        await env.DB.prepare('INSERT OR REPLACE INTO invites (grp, hash, expires) VALUES (?, ?, ?)').bind(g.id, b.invite, exp).run();
        return json({ ok: true, minutes: PAIR_MINUTES });
      }
      if (p.startsWith('/v1/member/') && m === 'DELETE') {
        const who = p.slice(11);
        if (who === 'me') { // this device leaves; the last one out deletes the group and its copy
          await env.DB.prepare('DELETE FROM members WHERE grp = ? AND dev = ?').bind(g.id, me.dev).run();
          const left = await env.DB.prepare('SELECT COUNT(*) AS n FROM members WHERE grp = ? AND ended IS NULL').bind(g.id).first();
          if (!left || !left.n) {
            await env.DB.prepare('DELETE FROM groups WHERE id = ?').bind(g.id).run();
            await env.DB.prepare('DELETE FROM members WHERE grp = ?').bind(g.id).run();
            await env.DB.prepare('DELETE FROM invites WHERE grp = ?').bind(g.id).run();
            return json({ ok: true, deleted: true });
          }
          return json({ ok: true, deleted: false });
        }
        if (!ID.test(who) || who === me.dev) return err(400, 'bad device');
        const b = await req.json().catch(() => ({}));
        const note = typeof b.note === 'string' && b.note.length <= 2000 ? b.note : 'removed';
        await env.DB.prepare('UPDATE members SET ended = ?, at = ? WHERE grp = ? AND dev = ?').bind(note, nowIso(), g.id, who).run();
        return json({ ok: true });
      }
      return err(404, 'not found');
    } catch (e) {
      return err(500, 'server error');
    }
  }
};
