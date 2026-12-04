// Watch list prices (his order, 28 Nov 2026): products no price list carries – Cataclysm Arcade, and Pokémon of other
// countries (Korean booster boxes; his rule: Pokémon is one game in every country) – so once a week this reads recent eBay
// sales through Trawl (trawl.dev – its terms: "Using the data inside your own
// products is what the service is for and is fine"; free plan 250 credits a month, 1 credit per 100 sales) and publishes
// only figures worked out from them – per product (named as in Minty's built-in product list, so the app prices it): middle price per pack, number of sales, low, high, last sale date –
// as prices/watch.json, with the words that name each product. No sale rows, titles or links are published.
// Keys (GitHub secrets of minty-prices): TRAWL_API_KEY; SOLDCOMPS_API_KEY is the backup when Trawl fails (sold-comps.com,
// free plan 100 requests a month, 1 per call, up to 240 sales). Without either key the step does nothing.
const path = require('path');
const { GitHub } = require('./gh');

const WEEK = 7 * 864e5;
const ITEMS = require('./watch-items.json');

// How many packs one sale holds, from its title ("(4) x", "x 2", "Lot of 3", "Qty 6", "TWO PACKS", "2 Packs" …).
const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, eight: 8, ten: 10 };
function packs(title) {
  const t = String(title).toLowerCase();
  const pats = [/\((\d+)\)\s*x\b/, /\bqty\s*(\d+)/, /\b(\d+)\s*x\b/, /\bx\s*(\d+)\b/, /\blot of (\w+)/, /\bbundle of (\d+)/, /\((\d+) total\)/,
    /^(\d+)\s/, /\b(\d+|two|three|four|five|six|eight|ten)\s+(?:sealed\s+)?(?!cards?\b)(?:\w+\s+)?(?:booster\s+)?packs\b/];
  for (const re of pats) { const m = t.match(re); if (m) { const v = WORDS[m[1]] || parseInt(m[1], 10); if (v > 0 && v < 100) return v; } }
  return 1;
}

// How many boxes one sale holds (unit 'box'): "5x Booster Box", "Lot of 2", "Qty 3", "2 boxes" – never the packs inside.
function boxes(title) {
  const t = String(title).toLowerCase();
  const pats = [/\((\d+)\)\s*x\b/, /\bqty\s*(\d+)/, /\b(\d+)\s*x\b/, /\bx\s*(\d+)\b/, /\blot of (\w+)/, /\b(\d+|two|three|four|five|six|eight|ten)\s+(?:sealed\s+)?(?:booster\s+)?box(?:es)?\b/];
  for (const re of pats) { const m = t.match(re); if (m) { const v = WORDS[m[1]] || parseInt(m[1], 10); if (v > 0 && v < 50) return v; } }
  return 1;
}

// Which watched product one sale is (null = not a sealed product we watch, or more than one kind in the same sale).
function productOf(game, sale) {
  const t = String(sale.title || '');
  if (sale.condition && sale.condition !== 'new') return null;
  if (game.must && !new RegExp(game.must, 'i').test(t)) return null;
  if (game.skip.some(s => new RegExp(s, 'i').test(t))) return null;
  const hits = game.products.filter(p => new RegExp(p.match, 'i').test(t) && !(p.not || []).some(s => new RegExp(s, 'i').test(t)));
  return hits.length === 1 ? hits[0] : null;
}

const median = a => { const s = a.slice().sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
const r2 = x => Math.round(x * 100) / 100;

// Sales → per product figures. Last 30 days when it has 3+ sales, otherwise everything read (up to 90 days).
function figures(game, sales, today) {
  const out = {}, d30 = new Date(Date.parse(today) - 30 * 864e5).toISOString().slice(0, 10);
  for (const p of game.products) {
    const per = [];
    for (const s of sales) {
      if (productOf(game, s) !== p || !(s.sale_price > 0)) continue;
      const n = p.single ? 1 : p.unit === 'box' ? boxes(s.title) : packs(s.title);
      per.push({ d: String(s.date_sold || '').slice(0, 10), v: s.sale_price / n });
    }
    if (!per.length) { out[p.id] = { name: p.name, set: p.set, n: 0, match: p.match, not: p.not }; continue; }
    const recent = per.filter(x => x.d >= d30), use = recent.length >= 3 ? recent : per, v0 = use.map(x => x.v), m0 = median(v0);
    // a sealed sale under a quarter of the middle price is something else (a single pack, an empty box, a typo) – 29 Nov 2026
    const v = v0.length >= 3 ? v0.filter(x => x >= m0 / 4) : v0;
    out[p.id] = { name: p.name, set: p.set, match: p.match, not: p.not, price: r2(median(v)), n: v.length, low: r2(Math.min(...v)), high: r2(Math.max(...v)), days: use === recent ? 30 : 90,
      last: per.map(x => x.d).sort().pop() };
  }
  return out;
}

// Single cards (29 Nov 2026): a game with 'cards' runs a second search and prices each card of its built-in list.
// A sale counts for exactly one card and one set. Left out: sealed products, lots and playsets, and copies that are not
// the plain card (foil, alt-art, metal, signed, graded…) – those are other items with other prices.
const NOT_SINGLE = /\b(packs?|decks?|unopened|factory|starter|booster|box(es)?|display|case|sealed|lots?|bundle|playsets?|set of|complete set|master set|\d+\s?x|x\s?\d+|choose|pick your|you pick|singles you choose)\b/i;
const NOT_PLAIN = /\b(foil|holo|alt(ernate)?[- ]?art|alt|metal|blood\s*&?\s*steel|alter(ed)?|klug|signed|autograph(ed)?|auto|psa|bgs|cgc|beckett|graded|slab|proxy|custom|oversized?|jumbo|playmat|sleeves?|misprint|variant|stamped|promo|sdcc|artist\s*(edt|ed|edition)|limited|exclusive|day\s*20\d\d|philly|full\s*art)\b/i; // promos and special editions are other cards (real titles, 28 Nov 2026)
const words = t => String(t).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/['’‘]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const hasPhrase = (t, p) => !!p && (' ' + t + ' ').includes(' ' + p + ' ');
// The set a sale's title names ('' when it names none: the photo decides, and a sale is never put in a set by guess –
// 4 Dec 2026; before, an unnamed sale was counted as Founder's Edition, and no Founder's Edition single had ever sold).
function cardSet(t) {
  const code = t.match(/\b(fe1|eb1|ds1|ds3)\b/); if (code) return code[1].toUpperCase(); // sellers write the printed code ("EB1 114")
  if (/early bird/.test(t)) return 'EB1';
  if (/demo tape|\bgama\b/.test(t)) return 'DS1';
  if (/\bpax\b/.test(t)) return 'DEMO';
  if (/demo set 3|\bds3\b/.test(t)) return 'DS3';
  if (/\bfounders? edition\b/.test(t)) return 'FE1'; // the title says so
  return '';
}
function cardOf(list, title, photo) {
  const raw = String(title || ''); if (NOT_SINGLE.test(raw) || NOT_PLAIN.test(raw)) return null;
  const t = words(raw), named = cardSet(t);
  let best = null, bestScore = 0, tie = false;
  for (const name of list.names) {
    const [main, sub] = name.split(/,\s*/), m = words(main), sb = words(sub || '');
    if (!hasPhrase(t, m)) continue;
    const score = m.split(' ').length + (sb && hasPhrase(t, sb) ? 10 : 0);
    if (score > bestScore) { best = name; bestScore = score; tie = false; } else if (score === bestScore) tie = true;
  }
  // The photo wins (a misnamed listing is priced as the card it shows): its card, and its set when it could tell.
  const shown = photo && photo.card && list.names.includes(photo.card) ? photo.card : '';
  const name = shown || (!best || tie ? null : best);
  const set = (photo && shown && shown === name && photo.set) || named;
  if (!name || !set || !list.inSet(name, set)) return null;
  const no = t.match(/\b(?:fe1|eb1|ds1|ds3)\s*0*(\d{1,3})\b/); // the card's printed number, when the title has it for this set
  return { name, set, number: no && set === named ? no[1] : '' };
}
// The photo of each single-card sale (4 Dec 2026, his order: "Prices should reflect actual items sold, even if misnamed" –
// "Use the smartest approach"): build/caphoto.py finds which card the photo shows by matching it with Minty's own card
// pictures, and tells its set from the code printed in the card's corner ("EB1 153", "DS3 153", "DS1 073"). A sale counts
// for the card and set its photo shows; the title's words count only when the photo can't tell, and only when they name
// the set – a sale is never put in a set by guess. Each photo is read once and the answer kept (prices/watch-photos.json,
// by a hash of the photo's address: card, set, how – no titles, links or prices).
const crypto = require('crypto');
const photoKey = u => crypto.createHash('sha1').update(String(u || '').replace(/s-l\d+\.\w+$/, '')).digest('hex').slice(0, 16);
const photoFor = (photos, s) => (photos && s && s.image_url && photos[photoKey(s.image_url)]) || null;
const PHOTOS_PER_RUN = parseInt(process.env.PHOTOS_PER_RUN || '300', 10);
function photoTools(log, run) {
  const ok = () => { try { run('python3', [path.join(__dirname, 'caphoto.py'), '--selftest']); run('tesseract', ['--version']); return true; } catch (_) { return false; } };
  if (ok()) return true;
  try { log('watch: installing the photo reader (OpenCV, tesseract)'); run('sudo', ['apt-get', 'install', '-y', '-qq', 'tesseract-ocr']); run('python3', ['-m', 'pip', 'install', '-q', 'opencv-python-headless', 'numpy']); } catch (e) { log('watch: photo reader not installed –', String(e.message).slice(0, 160)); }
  return ok();
}
async function readPhotos(sales, env, log, gh) {
  const run = env.run || ((cmd, args) => require('child_process').execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], timeout: 90 * 60e3 }).toString());
  let cache = {}; try { const b = await gh.download('prices', 'watch-photos.json'); cache = (b && JSON.parse(b).reads) || {}; } catch (_) {}
  const todo = [], seen = new Set();
  for (const s of sales) {
    if (!s || !s.image_url || NOT_SINGLE.test(s.title || '') || NOT_PLAIN.test(s.title || '') || PROMO_CUE.test(s.title || '')) continue;
    const k = photoKey(s.image_url); if (cache[k] || seen.has(k)) continue;
    seen.add(k); todo.push({ key: k, url: s.image_url, title_set: cardSet(words(s.title || '')) });
  }
  const batch = todo.slice(0, PHOTOS_PER_RUN);
  if (batch.length && !env.noPhotos && photoTools(log, run)) {
    const os = require('os'), fs = require('fs'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caphoto-'));
    const job = path.join(dir, 'job.json'), out = path.join(dir, 'out.json'), refs = env.photoRefs || require('./ca-photo-refs.json');
    fs.writeFileSync(job, JSON.stringify({ refs: { base: refs.base, EB1: refs.EB1, DS3: refs.DS3, DS1: refs.DS1 }, photos: batch }));
    try {
      run('python3', [path.join(__dirname, 'caphoto.py'), job, out, path.join(os.tmpdir(), 'ca-refs')]);
      const got = JSON.parse(fs.readFileSync(out, 'utf8')), at = new Date().toISOString().slice(0, 10), tally = {};
      for (const [k, r] of Object.entries(got)) {
        if (!r || r.error) continue;
        cache[k] = { card: r.card || '', set: r.set || '', how: r.how || 'no card', at };
        const w = r.set || r.how || 'no card'; tally[w] = (tally[w] || 0) + 1;
      }
      log(`watch: ${batch.length} photos read (${todo.length - batch.length} left for next week) – ` + Object.entries(tally).map(([k, v]) => k + ' ' + v).join(', '));
    } catch (e) { log('watch: photo reader failed –', String(e.message).slice(0, 200)); }
    const cutoff = new Date(Date.now() - 200 * 864e5).toISOString().slice(0, 10);
    for (const k of Object.keys(cache)) if (!cache[k].at || cache[k].at < cutoff) delete cache[k];
    try { await gh.put('prices', 'watch-photos.json', Buffer.from(JSON.stringify({ version: 1, updated: new Date().toISOString(), note: 'Which card and set each eBay sale photo shows, by a hash of the photo address – read once by build/caphoto.py. No titles, links or prices.', reads: cache }))); }
    catch (e) { log('watch: photo reads not saved –', e.message); }
  }
  return cache;
}

// Promos (29 Nov 2026): priced on their own, version by version (Artist Edition, Blood & Steel, Metal …). A sale counts when
// its title names exactly one promo of that card; signed, graded and mixed sales are left out.
const PROMO_CUE = /\b(promo|sdcc|artist|blood|steel|metal|p26|onyx|klug|bleargh day)\b/i;
const PROMO_NOT = /\b(signed|autograph(ed)?|auto|psa|bgs|cgc|beckett|graded|slab|proxy|custom|lots?|unopened|sealed|packs?|playsets?|\d+\s?x|x\s?\d+)\b/i;
function promoVersionFits(v, t) {
  const V = v.toLowerCase();
  if (/sdcc|artist|\bp26\b/.test(t)) return V.startsWith('artist edition');
  if (/onyx|klug/.test(t)) return V.startsWith('klug in onyx');
  if (/blood|steel/.test(t)) return V.startsWith('blood & steel');
  if (/\bmetal\b/.test(t)) return V === 'metal boss card';
  if (/bleargh day/.test(t)) return V.startsWith('bleargh day');
  if (/\bfoil\b/.test(t)) return /foil/.test(V) && !V.startsWith('blood');
  return V === 'promo';
}
function promoOf(rows, title) {
  const raw = String(title || ''); if (!PROMO_CUE.test(raw) || PROMO_NOT.test(raw)) return null;
  const t = words(raw); let best = null, bestScore = 0, tie = false;
  for (const name of [...new Set(rows.map(r => r[2]))]) {
    const [main, sub] = name.split(/,\s*/), m = words(main), sb = words(sub || '');
    if (!hasPhrase(t, m)) continue;
    const score = m.split(' ').length + (sb && hasPhrase(t, sb) ? 10 : 0);
    if (score > bestScore) { best = name; bestScore = score; tie = false; } else if (score === bestScore) tie = true;
  }
  if (!best || tie) return null;
  const fit = rows.filter(r => r[2] === best && promoVersionFits(r[6] || '', t));
  return fit.length === 1 ? fit[0] : null;
}
function cardFigures(data, sales, today, photos) {
  const sets = data.sets || {}, have = new Set(data.cards.map(c => c[0] + '|' + c[2]));
  const list = { names: [...new Set(data.cards.map(c => c[2]))], inSet: (n, s) => have.has(s + '|' + n) };
  const d30 = new Date(Date.parse(today) - 30 * 864e5).toISOString().slice(0, 10), by = {};
  for (const s of sales) {
    if (!(s.sale_price > 0) || /parts|damaged/i.test(s.condition || '')) continue;
    const pr = promoOf(data.cards.filter(r => r[0] === 'PROMO'), s.title);
    if (pr) { const k = 'PROMO|' + pr[2] + '|' + pr[6]; (by[k] = by[k] || { name: pr[2], set: (sets.PROMO || {}).name || 'Promos', printing: pr[6], number: pr[1], per: [], nums: {} }).per.push({ d: String(s.date_sold || '').slice(0, 10), v: s.sale_price }); continue; }
    const c = cardOf(list, s.title, photoFor(photos, s)); if (!c) continue;
    const k = c.set + '|' + c.name; (by[k] = by[k] || { name: c.name, set: (sets[c.set] || {}).name || c.set, per: [], nums: {} }).per.push({ d: String(s.date_sold || '').slice(0, 10), v: s.sale_price });
    if (c.number) by[k].nums[c.number] = (by[k].nums[c.number] || 0) + 1;
  }
  const out = {};
  for (const [k, x] of Object.entries(by)) {
    const recent = x.per.filter(p => p.d >= d30), use = recent.length >= 3 ? recent : x.per, v = use.map(p => p.v);
    const num = Object.entries(x.nums).sort((a, b) => b[1] - a[1])[0];
    out[k] = { name: x.name, set: x.set, printing: x.printing || '', number: x.number || (num ? num[0].padStart(3, '0') : ''), price: r2(median(v)), n: use.length, low: r2(Math.min(...v)), high: r2(Math.max(...v)), days: use === recent ? 30 : 90, last: x.per.map(p => p.d).sort().pop() };
  }
  return out;
}

// Topps Pokémon (29 Nov 2026, his order: "we will slowly price them through weekly eBay sales"): every sale is read
// against the built-in Topps list (topps-cards.json). A sale counts for exactly one card and one version: the set from the
// title (Chrome words, "movie", series or year), the card by its name (unique in that set), the number checked when the title
// has one, the version from the title's words – and only a version that card really has. Graded, lots, sealed and mixed
// sales are left out. Figures are kept from week to week (up to 180 days), so the list fills in slowly.
const T_NOT = /\b(psa|bgs|cgc|beckett|graded|slab|lots?|bundle|sealed|unopened|packs?|box(es)?|wrappers?|complete set|master set|set of|binder|choose|pick|you pick|proxy|custom|reprint|sticker|card\s*\d+\s*(?:of|\/)\s*\d+|\d+\s?x\b|x\s?\d+\b|\d+\s*cards)\b/i;
function toppsVersion(t, vers) {
  const has = v => vers.find(x => x[0].toLowerCase() === v.toLowerCase());
  const chrome = vers.some(x => /chrome/i.test(x[0]));
  if (chrome) { const w = (t.match(/\b(tekno|techno|sparkle|spectra)\b/) || [])[1]; return has(w ? (w === 'techno' ? 'tekno' : w) + '-chrome' : 'chrome'); }
  if (/tin topper/.test(t)) return has('tin topper');
  if (/flames?|embossed/.test(t)) return has('flames embossed');
  if (/corrected/.test(t)) return has(/foil|holo/.test(t) ? 'corrected foil' : 'corrected');
  if (/rainbow/.test(t)) return has('rainbow foil') || has('rainbow');
  if (/\b(foil|holo|silver)\b/.test(t) && !/non\s*(foil|holo)/.test(t)) return has('foil') || has('holo'); // Johto and later sets call it Holo
  return has('non-foil') || has('standard'); // chase cards (die cut, sticker …) come in one version only
}
function toppsOf(data, title) {
  const raw = String(title || ''); if (!/topps/i.test(raw) || T_NOT.test(raw)) return null;
  const t = words(raw), sets = data.sets || {};
  // Which sets the title can be: its words against the set names (Chrome, the two movies, Johto, Johto League Champions,
  // Advanced, Advanced Challenge, TV Series 1–3); a chase subset (die cut, sticker, pop up …) only when the title says so.
  const SUB = ['die cut', 'sticker', 'pop up', 'clear', 'hologram', 'evolution', 'first appearance'];
  const tt = t.replace(/\bpop\s*up\b/g, 'pop up').replace(/\bdie\s*cut\b/g, 'die cut');
  const sub = SUB.find(w => tt.includes(w));
  const want = Object.entries(sets).filter(([k, st]) => {
    const n = String(st.name || '').toLowerCase().replace(/-/g, ' '), y = String(st.year || '');
    if (sub ? !n.includes(sub) : SUB.some(w => n.includes(w))) return false;
    if (/\b(chrome|spectra|sparkle|tekno|techno)\b/.test(t)) return n.includes('chrome');
    if (n.includes('chrome')) return false;
    if (/advanced challenge/.test(t)) return n.includes('advanced challenge');
    if (/\badvanced\b/.test(t)) return n.includes('advanced') && !n.includes('challenge');
    if (/johto/.test(t)) return /champions|league/.test(t) ? n.includes('league champions') : n.includes('johto') && !n.includes('champions');
    if (/\bmovie\b/.test(t)) return n.includes('movie') && (/movie 2000|2000 movie|power of one/.test(t) ? n.includes('2000') : /first movie|1999/.test(t) ? n.includes('first movie') : true);
    if (!n.includes('tv animation')) return false;
    const ser = (t.match(/\bseries (1|2|3|one|two|three)\b/) || [])[1]; const sn = { one: '1', two: '2', three: '3' }[ser] || ser;
    if (sn) return n.includes('series ' + sn);
    if (/\b1999\b/.test(t)) return y === '1999';
    if (/\b2000\b/.test(t)) return y === '2000';
    return true;
  }).map(([k]) => k);
  const no = (raw.match(/(?:#|\bno\.?\s*)\s*((?:tv|ep)?\s?\d{1,3})\b/i) || [])[1];
  let best = null, bestScore = 0, tie = false;
  for (const c of data.cards) {
    if (!want.includes(c[0])) continue;
    const m = words(c[2]); if (!m || !hasPhrase(t, m)) continue;
    if (no && String(c[1]).toLowerCase().replace(/\s/g, '') !== no.toLowerCase().replace(/\s/g, '').replace(/^0+/, '')) continue;
    const score = m.split(' ').length;
    if (score > bestScore) { best = c; bestScore = score; tie = false; } else if (score === bestScore && best && (best[0] !== c[0] || best[1] !== c[1])) tie = true;
  }
  if (!best || tie) return null;
  const v = toppsVersion(t, best[3] || (data.versions || []));
  if (!v) return null;
  return { set: (sets[best[0]] || {}).name || best[0], name: best[2], number: String(best[1]), printing: v[0] };
}
function toppsFigures(data, sales, today, old) {
  const d30 = new Date(Date.parse(today) - 30 * 864e5).toISOString().slice(0, 10), d180 = new Date(Date.parse(today) - 180 * 864e5).toISOString().slice(0, 10), by = {};
  for (const s of sales) {
    if (!(s.sale_price > 0) || /parts|damaged/i.test(s.condition || '')) continue;
    const c = toppsOf(data, s.title); if (!c) continue;
    const k = 'TOPPS|' + c.set + '|' + c.number + '|' + c.name + '|' + c.printing;
    (by[k] = by[k] || Object.assign(c, { per: [] })).per.push({ d: String(s.date_sold || '').slice(0, 10), v: s.sale_price });
  }
  const out = {};
  for (const [k, x] of Object.entries(old || {})) if (k.startsWith('TOPPS|') && x && x.last >= d180) out[k] = x; // last weeks' figures stay until newer sales come
  for (const [k, x] of Object.entries(by)) {
    const recent = x.per.filter(p => p.d >= d30), use = recent.length >= 3 ? recent : x.per, v = use.map(p => p.v);
    out[k] = { name: x.name, set: x.set, printing: x.printing, number: x.number, price: r2(median(v)), n: use.length, low: r2(Math.min(...v)), high: r2(Math.max(...v)), days: use === recent ? 30 : 90, last: x.per.map(p => p.d).sort().pop() };
  }
  return out;
}

// Trawl allows 2 requests a second (a 429 on 29 Nov 2026 sent the Pokémon search to the backup): a pause before each call.
let trawlGap = 1500;
async function trawl(key, q, fetchFn, from) {
  if (trawlGap) await new Promise(r => setTimeout(r, trawlGap));
  const u = 'https://api.trawl.dev/ebay/v1/sold?' + new URLSearchParams({ query: q, site: 'EBAY_US', date_from: from, max_pages: '3' });
  const r = await fetchFn(u, { headers: { 'x-api-key': key, accept: 'application/json' } });
  if (!r.ok) throw new Error('Trawl ' + r.status + ' ' + (await r.text()).slice(0, 200));
  return r.json();
}

// The backup source: SoldComps' sold listings in the same shape as Trawl's (title, sale_price, date_sold, condition).
async function soldcomps(key, q, fetchFn, from) {
  const u = 'https://api.sold-comps.com/v1/scrape?' + new URLSearchParams({ keyword: q, count: '240', soldAfter: from });
  const r = await fetchFn(u, { headers: { authorization: 'Bearer ' + key, accept: 'application/json' } });
  if (!r.ok) throw new Error('SoldComps ' + r.status + ' ' + (await r.text()).slice(0, 200));
  const j = await r.json();
  const results = (j.items || []).filter(x => x && x.title && (!x.soldCurrency || x.soldCurrency === 'USD')).map(x => ({ title: x.title, sale_price: parseFloat(x.soldPrice), date_sold: x.endedAt,
    condition: /\bnew\b/i.test(x.condition || '') && !/other|open/i.test(x.condition || '') ? 'new' : String(x.condition || '').toLowerCase() || undefined }));
  return { results, credits_charged: 1, via: 'soldcomps' };
}

async function runWatch(env = {}) {
  const log = env.log || ((...a) => console.log(new Date().toISOString().slice(11, 19), ...a));
  if (env.fetch) trawlGap = 0; // tests: no waiting
  const key = env.key || process.env.TRAWL_API_KEY, sc = env.scKey || process.env.SOLDCOMPS_API_KEY, fetchFn = env.fetch || fetch;
  if (!key && !sc) { log('watch: no TRAWL_API_KEY or SOLDCOMPS_API_KEY – skipped'); return null; }
  const gh = env.gh || new GitHub({ repo: process.env.GITHUB_REPOSITORY, token: process.env.GITHUB_TOKEN, fetch: fetchFn, log });
  let old = null; try { const b = await gh.download('prices', 'watch.json'); old = b ? JSON.parse(b) : null; } catch (_) {}
  const ver = ITEMS.version;
  if (!env.force && old && old.version === ver && Date.now() - Date.parse(old.updated) < WEEK) { log('watch: up to date (weekly)'); return old; }
  const today = env.today || new Date().toISOString().slice(0, 10), from = new Date(Date.parse(today) - 90 * 864e5).toISOString().slice(0, 10);
  const out = { version: ver, updated: new Date().toISOString(), games: {} };
  for (const game of ITEMS.games) {
    try {
      let j;
      try { if (!key) throw new Error('no Trawl key'); j = await trawl(key, game.query, fetchFn, from); }
      catch (e) { if (!sc) throw e; log('watch:', game.id, 'Trawl failed –', e.message, '– trying SoldComps'); j = await soldcomps(sc, game.query, fetchFn, from); }
      out.games[game.id] = { read: (j.results || []).length, credits: j.credits_charged, via: j.via || 'trawl', must: game.must, products: figures(game, j.results || [], today) }; // match/not/must: the words that name each product, so the app can price one typed in by hand
      log(`watch: ${game.id} – ${(j.results || []).length} sales read, ${j.credits_charged} credits`);
      if (game.cards) { // single cards: their own search, priced from the built-in card list
        const data = env.cardData || require('./' + game.cards.file);
        let c; try { if (!key) throw new Error('no Trawl key'); c = await trawl(key, game.cards.query, fetchFn, from); }
        catch (e) { if (!sc) throw e; c = await soldcomps(sc, game.cards.query, fetchFn, from); }
        const all = (c.results || []).concat(j.results || []), seen = new Set(), uniq = all.filter(s => { const k = s.title + '|' + s.sale_price + '|' + s.date_sold; if (seen.has(k)) return false; seen.add(k); return true; });
        out.games[game.id].cards = cardFigures(data, uniq, today, await readPhotos(uniq, env, log, gh)); out.games[game.id].cardsRead = (c.results || []).length;
        log(`watch: ${game.id} cards – ${(c.results || []).length} sales read, ${Object.keys(out.games[game.id].cards).length} cards priced`);
      }
    } catch (e) {
      log('watch:', game.id, 'failed –', e.message);
      if (old && old.games && old.games[game.id]) out.games[game.id] = Object.assign({ stale: true }, old.games[game.id]); // keep last week's figures
    }
  }
  if (ITEMS.topps) { // Topps Pokémon cards: their own searches, published with Pokémon's card prices
    const tp = ITEMS.topps, g = out.games[tp.game] = out.games[tp.game] || {}, before = ((old && old.games && old.games[tp.game]) || {}).cards || {};
    const data = env.toppsData || require('./' + tp.file);
    try {
      let sales = [];
      for (const q of tp.queries) {
        let c; try { if (!key) throw new Error('no Trawl key'); c = await trawl(key, q, fetchFn, from); }
        catch (e) { if (!sc) throw e; c = await soldcomps(sc, q, fetchFn, from); }
        sales = sales.concat(c.results || []);
      }
      const seen = new Set(), uniq = sales.filter(s => { const k = s.title + '|' + s.sale_price + '|' + s.date_sold; if (seen.has(k)) return false; seen.add(k); return true; });
      g.cards = Object.assign({}, g.cards || {}, toppsFigures(data, uniq, today, before)); g.toppsRead = uniq.length;
      if (tp.sealed) { // sealed Topps products (packs, boxes, the Squirtle tin): their own searches, published with Pokémon's products
        let ss = []; for (const q of tp.sealed.queries) { let c; try { if (!key) throw new Error('no Trawl key'); c = await trawl(key, q, fetchFn, from); } catch (e) { if (!sc) throw e; c = await soldcomps(sc, q, fetchFn, from); } ss = ss.concat(c.results || []); }
        const sseen = new Set(), su = ss.filter(s => { const k = s.title + '|' + s.sale_price + '|' + s.date_sold; if (sseen.has(k)) return false; sseen.add(k); return true; });
        const fig = figures(tp.sealed, su, today), prev = ((old && old.games && old.games[tp.game]) || {}).products || {}, d180 = new Date(Date.parse(today) - 180 * 864e5).toISOString().slice(0, 10);
        for (const [id, x] of Object.entries(fig)) if (!(x.price > 0) && prev[id] && prev[id].price > 0 && prev[id].last >= d180) fig[id] = prev[id]; // last weeks' figure stays until newer sales come
        g.products = Object.assign({}, g.products || {}, fig); g.toppsSealedRead = su.length;
        log(`watch: topps sealed – ${su.length} sales read, ${Object.values(fig).filter(x => x.price > 0).length} products priced`);
      }
      log(`watch: topps – ${uniq.length} sales read, ${Object.keys(g.cards).filter(k => k.startsWith('TOPPS|')).length} Topps versions priced`);
    } catch (e) { log('watch: topps failed –', e.message); g.cards = Object.assign({}, g.cards || {}, Object.fromEntries(Object.entries(before).filter(([k]) => k.startsWith('TOPPS|')))); }
  }
  await gh.put('prices', 'watch.json', Buffer.from(JSON.stringify(out)));
  return out;
}

if (require.main === module) runWatch({ force: process.argv.includes('--force') }).catch(e => { console.error(e); process.exit(1); });
module.exports = { runWatch, figures, productOf, packs, boxes, cardOf, cardFigures, cardSet, readPhotos, photoKey, promoOf, toppsOf, toppsFigures };
