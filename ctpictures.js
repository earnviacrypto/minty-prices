// Pictures from CardTrader for the products TCGplayer has no picture of (TCGCSV imageCount 0 – an empty picture link in the
// released prices-<cat>.json.gz), in every game Minty carries. CardTrader's blueprints carry TCGplayer's product id
// (tcg_player_id), so no matching by name. Each new picture gets the next Minty number (numbers.json, M-000805 onward,
// never reused) and a line in pictures.json, and the site (Cloudflare Pages project "minty-tcg") is deployed again.
// His rules (27 Nov 2026): slow, with random gaps – 3–8 s between CardTrader API calls, 4–10 s between picture downloads;
// about 40 minutes a run, carried on the next day from where it stopped. A deploy replaces every file, so every file now on
// the site is downloaded first; if any one fails, nothing is deployed (the 803 CardTrader scans live only on the site).
// Placeholders: CardTrader shows one stock picture for cards it has no scan of – any picture whose bytes are the same for
// two different products is a placeholder and is never used.
const fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
const { execFileSync } = require('child_process');
const { GitHub, sleep } = require('./gh');
const cfg = require('../config.json');

const CT = 'https://api.cardtrader.com/api/v2';
const SITE = 'https://minty-tcg.pages.dev';
const UA = cfg.userAgent;
const MIN = +process.env.CT_MINUTES || 40; // a short run (e.g. 12) still reaches the deploy: the CardTrader part stops 10 minutes before the end
const FIXED = ['index.html', 'home.html', 'terms.html', 'privacy.html', 'icon.png', 'shots/card.png', 'shots/collection.png',
  'shots/mintipedia.png', 'shots/sealed.png', 'pictures/gem-pack-7-booster-box.jpg', 'pictures/melmetal-ex-stellar-crown-stamped.jpg',
  'pictures/snorlax-ex-prismatic-evolution-stamped.jpg']; // the two old stamped files stay for cards saved before Minty numbers
const gap = (a, b) => sleep(Math.round((a + Math.random() * (b - a)) * 1000)); // a random wait, a–b seconds
// The saved secret may hold Cloudflare's whole test line ("curl … -H "Authorization: Bearer <token>""): the key is after Bearer.
const keyOf = s => { const t = String(s || ''); const m = t.match(/Bearer\s+([A-Za-z0-9_.-]+)/); return m ? m[1] : t.replace(/\s+/g, ''); };

async function main() {
  const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
  const gh = new GitHub({ repo: process.env.GITHUB_REPOSITORY, token: process.env.GITHUB_TOKEN, fetch, log });
  const ctKey = keyOf(process.env.CARDTRADER_TOKEN), cfKey = keyOf(process.env.CLOUDFLARE_API_TOKEN), acct = keyOf(process.env.CLOUDFLARE_ACCOUNT_ID);
  if (!ctKey) throw new Error('no CardTrader key');
  const until = Date.now() + MIN * 60000;
  let state = {}; try { const b = await gh.download('state', 'ctpictures-state.json.gz'); if (b) state = JSON.parse(zlib.gunzipSync(b)); } catch (_) {}
  state.scanned = state.scanned || {}; state.hashes = state.hashes || {}; state.tried = state.tried || {}; state.pending = state.pending || {}; // pending: found, picture not fetched yet

  // 1. what has no picture: every released price list, products whose picture link is empty
  const want = new Map(); // tcgplayer id → category
  for (const cat of cfg.categories) {
    let b = null; try { b = await gh.download('prices', 'prices-' + cat + '.json.gz'); } catch (_) {}
    if (!b) continue;
    const d = JSON.parse(zlib.gunzipSync(b));
    for (const ps of Object.values(d.products || {})) for (const p of ps) if (!p[4]) want.set(String(p[0]), cat);
  }
  // 2. what the site already has (the live copy is the master): numbers.json, pictures.json
  const get = async (u, bin) => { const r = await fetch(u, { headers: { 'user-agent': UA } }); if (!r.ok) throw new Error(u + ' ' + r.status); return bin ? Buffer.from(await r.arrayBuffer()) : r.text(); };
  const numbers = JSON.parse(await get(SITE + '/numbers.json'));
  const pictures = JSON.parse(await get(SITE + '/pictures.json'));
  // Repair (1 Dec 2026): his name-only pictures were not counted when the next Minty number was picked, so a later scan got
  // the same number and its file replaced his (Demo Booster showed a Dragon Ball card). Any own name-only entry whose number
  // is also a price-list picture's number is dropped here and re-added below from his file, with a fresh number.
  {
    const clash = new Set(Object.keys(numbers.numbers));
    const bad = (pictures.pictures || []).filter(p => p.own && p.name && clash.has(p.id));
    if (bad.length) log('his own pictures that lost their file to a scan with the same number:', bad.map(p => p.id + ' ' + p.name).join('; '));
    pictures.pictures = (pictures.pictures || []).filter(p => !bad.includes(p));
  }
  const have = new Set(Object.values(numbers.numbers));
  for (const id of have) want.delete(id);
  for (const id of Object.keys(state.tried)) want.delete(id); // already looked at, no usable scan
  log('products with no picture:', want.size);

  // 3. CardTrader, slowly: expansions not read in the last 30 days, oldest read first
  const api = async p => { const r = await fetch(CT + p, { headers: { authorization: 'Bearer ' + ctKey, 'user-agent': UA } }); if (!r.ok) throw new Error(p + ' ' + r.status); return r.json(); };
  const exps = await api('/expansions'); await gap(3, 8);
  const now = Date.now(), month = 30 * 864e5;
  const todo = exps.filter(e => !(state.scanned[e.id] > now - month)).sort((a, b) => (state.scanned[a.id] || 0) - (state.scanned[b.id] || 0));
  log('expansions:', exps.length, 'to read:', todo.length);
  let read = 0;
  for (const e of todo) {
    if (Date.now() > until - 10 * 60000) break; // leave time for the pictures and the deploy
    let bps = []; try { bps = await api('/blueprints/export?expansion_id=' + e.id); } catch (er) { log('expansion', e.id, er.message); await gap(3, 8); continue; }
    for (const b of bps || []) {
      const tid = b.tcg_player_id && String(b.tcg_player_id), url = b.image_url || (b.image && b.image.url) || '';
      if (tid && want.has(tid) && url && !/placeholder|missing|no[_-]?image/i.test(url)) state.pending[tid] = url.startsWith('http') ? url : 'https://www.cardtrader.com' + url;
    }
    state.scanned[e.id] = Date.now(); read++;
    await gap(3, 8);
  }
  for (const tid of Object.keys(state.pending)) if (!want.has(tid)) delete state.pending[tid]; // got a picture meanwhile
  const found = Object.entries(state.pending);
  log('expansions read:', read, 'pictures to fetch:', found.length);

  // 4. the pictures, slowly; placeholders (same bytes for two products) never used
  const out = fs.mkdtempSync('/tmp/site-'), fresh = [];
  for (const [tid, url] of found) {
    if (Date.now() > until - 5 * 60000) break;
    if (state.tried[tid]) { delete state.pending[tid]; continue; }
    let buf; try { buf = await get(url, true); } catch (er) { log('picture', tid, er.message); await gap(4, 10); continue; }
    await gap(4, 10);
    delete state.pending[tid];
    const h = crypto.createHash('sha1').update(buf).digest('hex');
    if (buf.length < 4000 || !/^\xff\xd8|^\x89PNG|^RIFF/.test(buf.slice(0, 4).toString('latin1'))) { state.tried[tid] = 'not a picture'; continue; }
    if (state.hashes[h] && state.hashes[h] !== tid) { state.tried[tid] = 'placeholder'; const other = fresh.findIndex(f => f.tid === state.hashes[h]); if (other >= 0) { state.tried[fresh[other].tid] = 'placeholder'; fresh.splice(other, 1); } continue; }
    state.hashes[h] = tid;
    fresh.push({ tid, url, buf, ext: /^\x89PNG/.test(buf.slice(0, 4).toString('latin1')) ? 'png' : /^RIFF/.test(buf.slice(0, 4).toString('latin1')) ? 'webp' : 'jpg' });
  }
  log('new pictures:', fresh.length);
  // 4b. his own pictures (own-pictures.json, files kept beside it in this job code): they replace any other picture of the
  // product, even one TCGplayer has (his order 30 Nov 2026: Ancient Mew). Each gets a Minty number once, marked own, and the
  // app shows it everywhere in place of the price list's picture.
  const ownList = (() => { try { return require('./own-pictures.json').pictures || []; } catch (_) { return []; } })();
  // An entry names its product by price-list number (tid) or, for a product the price list does not have (a built-in
  // product list), by game + set + name; the app matches either (his order 30 Nov 2026: every item picture lives here,
  // none in the installer).
  const nameKey = o => [o.game, o.set, o.name].map(x => String(x || '').toLowerCase().trim()).join('|');
  // A picture of his replaced by a better one (his order 3 Dec 2026, GAMA Demo Tape): its entry in own-pictures.json gets a
  // higher "rev"; the old one is taken off here and the new file added below with a fresh number.
  {
    const listed = new Map(); for (const o of ownList) listed.set(o.tid ? 'tid:' + o.tid : 'name:' + nameKey(o), o);
    const old = (pictures.pictures || []).filter(p => { if (!p.own) return false; const o = listed.get(p.name ? 'name:' + nameKey(p) : 'tid:' + numbers.numbers[p.id]); return o && (o.rev || 0) !== (p.rev || 0); });
    if (old.length) log('his own pictures replaced by a newer one:', old.map(p => p.id + ' ' + (p.name || numbers.numbers[p.id])).join('; '));
    for (const p of old) if (!p.name) delete numbers.numbers[p.id];
    pictures.pictures = (pictures.pictures || []).filter(p => !old.includes(p));
  }
  const ownHave = new Set((pictures.pictures || []).filter(p => p.own).map(p => numbers.numbers[p.id]).filter(Boolean));
  const ownHaveN = new Set((pictures.pictures || []).filter(p => p.own && p.name).map(nameKey));
  const ownNew = ownList.filter(o => o && o.file && (o.tid ? !ownHave.has(String(o.tid)) : o.game && o.name && !ownHaveN.has(nameKey(o))) && fs.existsSync(path.join(__dirname, o.file)));
  log('own pictures to add:', ownNew.length);
  if ((fresh.length || ownNew.length) && cfKey && acct) {
    // 5. every file now on the site, or no deploy at all
    const files = new Set(FIXED);
    for (const p of pictures.pictures || []) if (p.url && p.url.startsWith(SITE + '/')) files.add(p.url.slice(SITE.length + 1));
    let failed = 0;
    for (const f of files) {
      try { const b = await get(SITE + '/' + encodeURI(f), true); fs.mkdirSync(path.dirname(path.join(out, f)), { recursive: true }); fs.writeFileSync(path.join(out, f), b); } catch (er) { failed++; log('site file', f, er.message); }
      await sleep(150);
    }
    if (failed) { log('NOT deployed: ' + failed + ' of the site\'s own files could not be read'); for (const f of fresh) state.pending[f.tid] = f.url; }
    else {
      // every number in use: price-list pictures (numbers.json) AND his name-only pictures (only in pictures.json)
      const ids = Object.keys(numbers.numbers).concat((pictures.pictures || []).map(p => p.id || '')).map(k => +String(k).slice(2)).filter(Boolean);
      let next = Math.max(0, ...ids) + 1;
      for (const f of fresh) {
        const id = 'M-' + String(next++).padStart(6, '0'), name = 'pictures/' + id + '.' + f.ext;
        numbers.numbers[id] = f.tid; pictures.pictures.push({ id, url: SITE + '/' + name });
        fs.writeFileSync(path.join(out, name), f.buf);
      }
      for (const o of ownNew) {
        const buf = fs.readFileSync(path.join(__dirname, o.file)), ext = /^\x89PNG/.test(buf.slice(0, 4).toString('latin1')) ? 'png' : /^RIFF/.test(buf.slice(0, 4).toString('latin1')) ? 'webp' : 'jpg';
        const id = 'M-' + String(next++).padStart(6, '0'), name = 'pictures/' + id + '.' + ext;
        const rev = o.rev ? { rev: o.rev } : {};
        if (o.tid) { numbers.numbers[id] = String(o.tid); pictures.pictures.push(Object.assign({ id, url: SITE + '/' + name, own: true }, rev)); }
        else pictures.pictures.push(Object.assign({ id, url: SITE + '/' + name, own: true, game: o.game, set: o.set, name: o.name }, rev));
        fs.mkdirSync(path.join(out, 'pictures'), { recursive: true }); fs.writeFileSync(path.join(out, name), buf);
      }
      fs.writeFileSync(path.join(out, 'numbers.json'), JSON.stringify(numbers, null, 1));
      fs.writeFileSync(path.join(out, 'pictures.json'), JSON.stringify(pictures, null, 1));
      const count = fs.readdirSync(path.join(out, 'pictures')).length;
      log('deploying', count, 'pictures (' + fresh.length + ' new, ' + ownNew.length + ' his own) and the site\'s other files');
      const pj = await (await fetch(`https://api.cloudflare.com/client/v4/accounts/${acct}/pages/projects/minty-tcg`, { headers: { authorization: 'Bearer ' + cfKey } })).json();
      const branch = (pj && pj.result && pj.result.production_branch) || 'main';
      try { execFileSync('npx', ['-y', 'wrangler@3', 'pages', 'deploy', out, '--project-name=minty-tcg', '--branch=' + branch, '--commit-dirty=true'], { stdio: 'inherit', env: { ...process.env, CLOUDFLARE_API_TOKEN: cfKey, CLOUDFLARE_ACCOUNT_ID: acct } }); } catch (er) { log('deploy failed – kept for the next run'); for (const f of fresh) state.pending[f.tid] = f.url; await gh.put('state', 'ctpictures-state.json.gz', zlib.gzipSync(Buffer.from(JSON.stringify(state)))); process.exit(1); }
      // the site answers with the new list before the run counts the pictures as done
      await sleep(20000);
      const live = JSON.parse(await get(SITE + '/numbers.json?x=' + Date.now()));
      const ok = fresh.filter((f, i) => Object.values(live.numbers).includes(f.tid)).length;
      log('live after deploy:', ok, 'of', fresh.length, 'new pictures listed');
      const livePics = JSON.parse(await get(SITE + '/pictures.json?x=' + Date.now())).pictures || [], liveN = new Set(livePics.filter(p => p.own && p.name).map(nameKey));
      log('his own pictures live:', ownNew.filter(o => o.tid ? Object.values(live.numbers).includes(String(o.tid)) : liveN.has(nameKey(o))).length, 'of', ownNew.length);
      for (const f of fresh) state.tried[f.tid] = 'added';
    }
  } else if (fresh.length) { log('NOT deployed: no Cloudflare key'); for (const f of fresh) state.pending[f.tid] = f.url; }
  await gh.put('state', 'ctpictures-state.json.gz', zlib.gzipSync(Buffer.from(JSON.stringify(state))));
}
if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
module.exports = { keyOf };
