// Slab prices from recent sales (his order, 3 Dec 2026: "Yeah, let's do this"): no free price list has graded prices for
// One Piece, Gundam and most games, so each copy of Minty sends the slabs it can't price to the sync service
// (minty-sync /v1/slabs: card name, set, number, version, grading company and grade – nothing else). Here, each run reads
// that list and, for every slab not looked up in the last 7 days (new ones at once), reads its recent eBay sales through
// Trawl (SoldComps when Trawl fails) – the same keys and terms as the watch list (build/watch.js) – and publishes only
// figures: the middle price of the sales of that card at that company and grade (last 30 days; 90 when fewer than 3),
// how many, low, high, newest sale. No titles, rows or links. → prices/slabs.json, keyed like Minty's lib/sources2.js slabKey.
// Budget: up to SLABS_PER_RUN searches a run (1 credit each, 100 sales).
const { GitHub } = require('./gh');

const SYNC = 'https://minty-sync.kgb-seattle.workers.dev';
const WEEK = 7 * 864e5, PER_RUN = parseInt(process.env.SLABS_PER_RUN || '25', 10), KEEP_DAYS = 120;
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/&amp;/g, '&').replace(/[^a-z0-9]+/g, ' ').trim();
const slabKey = c => [c.g, norm(c.n), norm(c.s), norm(String(c.no).replace(/^#/, '').replace(/^0+(?=\d)/, '')), norm(c.pr), norm(c.ra), String(c.co).toUpperCase(), norm(c.gr)].join('|');
const median = a => { const s = a.slice().sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
const r2 = v => Math.round(v * 100) / 100;

// The card's own words: its name without the version in brackets, and the version ("Illustration Box Vol.4").
function parts(c) {
  const n = String(c.n || ''), ver = (n.match(/[([](.*?)[)\]]/) || [])[1] || '';
  const base = n.replace(/\s*[([].*?[)\]]\s*/g, ' ').replace(/\s+-\s+.*$/, '').replace(/\s+/g, ' ').trim();
  const no = String(c.no || '').replace(/^#/, '').trim();
  return { base, ver: ver || (/(normal|holofoil|foil|non foil|regular)/i.test(c.pr) ? '' : c.pr || ''), no, tail: (no.match(/(\d+)\s*(?:\/\s*\d+)?$/) || [])[1] || '' };
}
// What eBay sellers type: name, number, company and grade.
function query(c) { const p = parts(c); return [p.base, p.no, p.ver, c.co, c.gr].filter(Boolean).join(' ').replace(/\s+/g, ' ').slice(0, 120); }

// Version words that make another card of the same name and number (an alt art is not the plain SR).
const OTHER = ['alt art', 'alternate', 'parallel', 'manga', 'special', 'sp', 'gold', 'signed', 'signature', 'pre release', 'prerelease', 'judge', 'winner', 'championship', 'promo', 'box topper', 'serial', 'textured', 'japanese', 'jpn', 'japan', 'chinese', 'korean', 'french', 'german', 'italian', 'spanish', 'lot', 'bundle', 'set of', 'proxy', 'custom', 'reprint'];
// Is this sale this slab? Its number, its version, its company and grade exactly – one card, nothing else.
function isSlab(c, s) {
  const t = ' ' + norm(s.title) + ' ', own = ' ' + norm([c.n, c.s, c.pr, c.ra].join(' ')) + ' ', p = parts(c);
  const co = norm(c.co), gr = norm(c.gr);
  if (!new RegExp(`\\b${co} ${gr.replace(/ /g, ' ')}\\b`).test(t)) return false;                   // the grade itself ("psa 10")
  if (new RegExp(`\\b${co} (?!${gr.replace(/\./g, '\\.')}\\b)\\d`).test(t.replace(new RegExp(`\\b${co} ${gr}\\b`, 'g'), ''))) return false; // another grade of the company too
  for (const w of ['bgs', 'cgc', 'psa', 'tag', 'sgc', 'ace']) if (w !== co && new RegExp(`\\b${w} \\d`).test(t)) return false; // another company
  if (/\b(lot|bundle|x ?[2-9]|[2-9] ?x|set of|qty [2-9])\b/.test(t)) return false;
  const full = norm(p.no), tail = p.tail.replace(/^0+/, '');
  const hasNo = (full && t.includes(' ' + full + ' ')) || (full && t.includes(' ' + full.replace(/ /g, '') + ' ')) || (tail && new RegExp(`\\b0*${tail}\\b`).test(t) && (!p.no.includes('-') || t.includes(' ' + norm(p.no.split('-')[0]) + ' ') || (p.ver && t.includes(norm(p.ver)))));
  if (!hasNo) return false;
  if (!norm(p.base).split(' ').filter(w => w.length > 1).every(w => t.includes(' ' + w + ' '))) return false; // the card's name
  if (p.ver && !t.includes(' ' + norm(p.ver).replace(/ vol (\d)/, ' vol $1') + ' ') && !t.includes(norm(p.ver).split(' ').slice(0, 2).join(' '))) return false;
  for (const w of OTHER) if (t.includes(' ' + w + ' ') && !own.includes(' ' + w + ' ') && !(w === 'promo' && / promotion /.test(own))) return false;
  // a parallel ("LR+", "SR+") and the regular card share the number: the "+" decides
  const plus = /\+\s*$/.test(c.ra || '') || /parallel/i.test(c.pr + ' ' + c.ra), tplus = /\b(?:lr|sr|r|legend rare|super rare|rare)\s*\+|parallel/i.test(s.title);
  if (plus !== tplus) return false;
  return true;
}

function figures(c, sales, today) {
  const d30 = new Date(Date.parse(today) - 30 * 864e5).toISOString().slice(0, 10);
  const per = sales.filter(s => s.sale_price > 0 && isSlab(c, s)).map(s => ({ d: String(s.date_sold || '').slice(0, 10), v: s.sale_price }));
  if (!per.length) return { n: 0 };
  const recent = per.filter(x => x.d >= d30), use = recent.length >= 3 ? recent : per, v0 = use.map(x => x.v), m0 = median(v0);
  const v = v0.length >= 3 ? v0.filter(x => x >= m0 / 3 && x <= m0 * 3) : v0; // a sale a third or three times the middle is something else
  // fewer than 3 sales in 90 days: the newest sale, not the middle of two far apart (Victory Gundam: $129 in October, $64.99 now)
  const newest = per.slice().sort((a, b) => b.d.localeCompare(a.d))[0].v;
  return { price: r2(use.length >= 3 ? median(v) : newest), basis: use.length >= 3 ? 'middle' : 'newest', n: v.length, low: r2(Math.min(...v)), high: r2(Math.max(...v)), days: use === recent ? 30 : 90, last: per.map(x => x.d).sort().pop() };
}

async function trawl(key, q, fetchFn, from) {
  const u = 'https://api.trawl.dev/ebay/v1/sold?' + new URLSearchParams({ query: q, site: 'EBAY_US', date_from: from, max_pages: '1' });
  const r = await fetchFn(u, { headers: { 'x-api-key': key, accept: 'application/json' } });
  if (!r.ok) throw new Error('Trawl ' + r.status + ' ' + (await r.text()).slice(0, 200));
  return r.json();
}
async function soldcomps(key, q, fetchFn, from) {
  const u = 'https://api.sold-comps.com/v1/scrape?' + new URLSearchParams({ keyword: q, count: '240', soldAfter: from });
  const r = await fetchFn(u, { headers: { authorization: 'Bearer ' + key, accept: 'application/json' } });
  if (!r.ok) throw new Error('SoldComps ' + r.status + ' ' + (await r.text()).slice(0, 200));
  const j = await r.json();
  return { results: (j.items || []).filter(x => x && x.title && (!x.soldCurrency || x.soldCurrency === 'USD')).map(x => ({ title: x.title, sale_price: parseFloat(x.soldPrice), date_sold: x.endedAt })) };
}

async function runSlabs(env = {}) {
  const log = env.log || ((...a) => console.log(new Date().toISOString().slice(11, 19), ...a));
  const key = env.key || process.env.TRAWL_API_KEY, sc = env.scKey || process.env.SOLDCOMPS_API_KEY, fetchFn = env.fetch || fetch;
  if (!key && !sc) { log('slabs: no TRAWL_API_KEY or SOLDCOMPS_API_KEY – skipped'); return null; }
  const gh = env.gh || new GitHub({ repo: process.env.GITHUB_REPOSITORY, token: process.env.GITHUB_TOKEN, fetch: fetchFn, log });
  let wanted = [];
  try { const r = await fetchFn(SYNC + '/v1/slabs', { headers: { accept: 'application/json' } }); if (!r.ok) throw new Error('sync ' + r.status); wanted = ((await r.json()).cards || []); }
  catch (e) { log('slabs: could not read the list –', e.message); return null; }
  let old = null; try { const b = await gh.download('prices', 'slabs.json'); old = b ? JSON.parse(b) : null; } catch (_) {}
  const cards = Object.assign({}, (old && old.cards) || {}), now = Date.now(), today = env.today || new Date().toISOString().slice(0, 10);
  const from = new Date(Date.parse(today) - 90 * 864e5).toISOString().slice(0, 10);
  const want = new Map(); for (const c of wanted) { const k = slabKey(c); if (!want.has(k)) want.set(k, c); }
  const due = [...want.entries()].filter(([k]) => !cards[k] || now - Date.parse(cards[k].at || 0) > WEEK).sort(([a], [b]) => (cards[a] ? Date.parse(cards[a].at) : 0) - (cards[b] ? Date.parse(cards[b].at) : 0)).slice(0, PER_RUN);
  let read = 0;
  for (const [k, c] of due) {
    const q = query(c);
    try {
      let j; try { if (!key) throw new Error('no Trawl key'); j = await trawl(key, q, fetchFn, from); } catch (e) { if (!sc) throw e; j = await soldcomps(sc, q, fetchFn, from); }
      if (!env.fetch) await new Promise(r => setTimeout(r, 1500)); // Trawl: 2 calls a second at most
      const f = figures(c, j.results || [], today); read++;
      const prev = cards[k];
      cards[k] = Object.assign({ at: new Date().toISOString() }, f.n ? f : (prev && prev.price > 0 && prev.last >= new Date(now - 90 * 864e5).toISOString().slice(0, 10) ? { price: prev.price, n: prev.n, low: prev.low, high: prev.high, days: prev.days, last: prev.last } : { n: 0 }));
      log(`slabs: ${q} – ${(j.results || []).length} sales read, ${f.n} of this slab${f.price ? ', $' + f.price : ''}`);
    } catch (e) { log('slabs:', q, 'failed –', e.message); }
  }
  for (const k of Object.keys(cards)) if (!want.has(k) && now - Date.parse(cards[k].at || 0) > KEEP_DAYS * 864e5) delete cards[k]; // nobody has it any more
  if (!read && old) { log('slabs: nothing due'); return old; }
  const out = { version: 1, updated: new Date().toISOString(), note: 'Slabs no price list covers: the middle price of their recent eBay sales at the same company and grade (30 days; 90 when fewer than 3). Figures only.', cards };
  await gh.put('prices', 'slabs.json', Buffer.from(JSON.stringify(out)));
  return out;
}

if (require.main === module) runSlabs().catch(e => { console.error(e); process.exit(1); });
module.exports = { runSlabs, isSlab, figures, query, parts, slabKey };
