// Minty's data files on Cloudflare (his order 27 Nov 2026: "every 3 hours"). Every copy of Minty downloads its price files;
// GitHub may throttle or suspend an account whose download traffic is "significantly excessive", so the files the app
// reads are also published to the Cloudflare Pages project "minty-data" (https://minty-data.pages.dev), where static
// downloads are not limited. Every 3 hours (8 deploys a day, ~240 a month – the free plan allows 500, the picture job
// uses ~30): the files of the releases prices, history, maps, media and cards (Cataclysm card pictures), plus status.json, are copied there under the
// same names (/prices/<file>, /history/<file>, /maps/<file>, /media/<file>, /status.json).
// Rules: nothing is deployed unless every file was downloaded whole; after the deploy every file is read back from
// minty-data.pages.dev and compared byte for byte. The app reads Cloudflare first and GitHub when Cloudflare fails.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { execFileSync } = require('child_process');
const { GitHub, sleep } = require('./gh');
const { fetchPictures } = require('./capictures');

const PROJECT = 'minty-data', SITE = 'https://minty-data.pages.dev', TAGS = ['prices', 'history', 'maps', 'media'].concat(require('./capictures').TAGS); // cards, cards-2 …: card pictures (capictures.js), all into /cards/
const keyOf = s => { const t = String(s || ''); const m = t.match(/Bearer\s+([A-Za-z0-9_.-]+)/); return m ? m[1] : t.replace(/\s+/g, ''); };
const sha = b => crypto.createHash('sha256').update(b).digest('hex');

async function main() {
  const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
  const gh = new GitHub({ repo: process.env.GITHUB_REPOSITORY, token: process.env.GITHUB_TOKEN, fetch, log });
  const T = keyOf(process.env.CLOUDFLARE_API_TOKEN), A = keyOf(process.env.CLOUDFLARE_ACCOUNT_ID);
  if (!T || !A) throw new Error('no Cloudflare key or account id');
  const env = { ...process.env, CLOUDFLARE_API_TOKEN: T, CLOUDFLARE_ACCOUNT_ID: A };
  const out = path.resolve('cfdata-out'); fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out);
  // New card pictures first (Cataclysm, Topps Chrome) (only the ones not on the server yet); a failure here never stops the data copy
  for (const [label, file] of [['Cataclysm pictures', './ca-pictures.json'], ['Topps Chrome pictures', './tp-pictures.json']]) {
    try { await fetchPictures({ gh, fetch, log, label, list: require(file).pictures, ua: require('../config.json').userAgent }); }
    catch (e) { log(label + ':', e.message, '– tried again next run'); }
  }
  const files = [];
  for (const tag of TAGS) {
    const dir = /^cards(-\d+)?$/.test(tag) ? 'cards' : tag; // every picture release lands in the one /cards/ folder
    fs.mkdirSync(path.join(out, dir), { recursive: true });
    const list = (await gh.assets(tag)).filter(a => !a.name.endsWith('.new') && a.size <= 25 * 1048576);
    // 8 downloads at once (4 Dec 2026: one at a time took 19 of the run's 24 minutes)
    const one = async a => {
      // the Prices job may be replacing this very file, or GitHub may answer 500 once: read its size again and download again (3 tries) – 29 Nov 2026
      let buf = null;
      for (let t = 0; t < 3; t++) {
        if (t) { await sleep(20000); a = (await gh.assets(tag)).find(x => x.name === a.name) || a; }
        try { buf = await gh.download(tag, a.name); } catch (e) { buf = null; log(tag + '/' + a.name + ': ' + e.message + (t < 2 ? ' – trying again' : '')); continue; }
        if (buf && !(a.size && buf.length !== a.size)) break;
        log(tag + '/' + a.name + ': download not whole' + (t < 2 ? ' – trying again' : ''));
      }
      if (!buf || (a.size && buf.length !== a.size)) throw new Error(tag + '/' + a.name + ': download not whole – nothing deployed');
      // a bundle of card pictures (4 Dec 2026, Chinese card pictures: one upload of many pictures instead of thousands –
      // GitHub limits how many files can be added in a minute): its pictures are unpacked into /cards/ under their own names
      if (dir === 'cards' && /\.tar$/.test(a.name)) {
        const tmp = path.resolve('cfdata-tar-' + a.name.replace(/[^a-z0-9]/gi, '_')); fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp);
        fs.writeFileSync(path.join(tmp, a.name), buf);
        const names = execFileSync('tar', ['-tf', path.join(tmp, a.name)]).toString().split('\n').filter(Boolean);
        if (!names.length || names.some(n => !/^[a-z0-9][a-z0-9._-]*\.(webp|jpg|png)$/.test(n))) throw new Error(tag + '/' + a.name + ': a bundle with an unexpected file name – nothing deployed');
        execFileSync('tar', ['-xf', path.join(tmp, a.name), '-C', path.join(out, dir)]);
        for (const n of names) files.push([dir + '/' + n, sha(fs.readFileSync(path.join(out, dir, n)))]);
        fs.rmSync(tmp, { recursive: true, force: true });
        log(tag + '/' + a.name + ':', names.length, 'pictures');
        return;
      }
      fs.writeFileSync(path.join(out, dir, a.name), buf); files.push([dir + '/' + a.name, sha(buf)]);
    };
    let next = 0;
    await Promise.all(Array.from({ length: 8 }, async () => { while (next < list.length) await one(list[next++]); }));
    log(tag + ':', list.length, 'files');
  }
  if (files.length < 500) throw new Error('only ' + files.length + ' files – nothing deployed');
  const st = fs.readFileSync('status.json'); fs.writeFileSync(path.join(out, 'status.json'), st); files.push(['status.json', sha(st)]);
  // A missing file must answer 404 (without a 404 page, Pages answers every unknown address with the home page)
  fs.writeFileSync(path.join(out, '404.html'), 'Not found');
  fs.writeFileSync(path.join(out, 'index.html'), '<!doctype html><title>Minty data</title><p>Data files for Minty TCG Portfolio Tracker.</p>');
  fs.writeFileSync(path.join(out, '_headers'), '/*\n  Cache-Control: public, max-age=600\n  Access-Control-Allow-Origin: *\n');
  const w = args => execFileSync('npx', ['-y', 'wrangler@3', ...args], { stdio: 'inherit', env });
  try { execFileSync('npx', ['-y', 'wrangler@3', 'pages', 'project', 'list'], { env, stdio: 'pipe' }).toString().includes(PROJECT) || w(['pages', 'project', 'create', PROJECT, '--production-branch=main']); }
  catch (e) { log('project list failed – trying to create', e.message); try { w(['pages', 'project', 'create', PROJECT, '--production-branch=main']); } catch (_) {} }
  w(['pages', 'deploy', out, '--project-name=' + PROJECT, '--branch=main', '--commit-dirty=true']);
  // read every file back
  await sleep(20000);
  let bad = [], next = 0;
  // 8 read at once (4 Dec 2026: ~13,000 files)
  const one = async ([p, h]) => {
    let ok = false;
    for (let t = 0; t < 4 && !ok; t++) {
      try { const r = await fetch(SITE + '/' + p + '?v=' + Date.now(), { headers: { 'accept-encoding': 'identity' } }); if (r.ok && sha(Buffer.from(await r.arrayBuffer())) === h) ok = true; } catch (_) {}
      if (!ok) await sleep(10000 * (t + 1));
    }
    if (!ok) bad.push(p);
  };
  await Promise.all(Array.from({ length: 8 }, async () => { while (next < files.length) await one(files[next++]); }));
  const res = { checked: new Date().toISOString(), files: files.length, mismatched: bad.slice(0, 50), ok: !bad.length };
  await gh.put('checks', 'cfdata.json', Buffer.from(JSON.stringify(res, null, 1)));
  if (bad.length) throw new Error(bad.length + ' files on Cloudflare differ from GitHub: ' + bad.slice(0, 5).join(', '));
  log('done –', files.length, 'files on', SITE, 'all read back exactly');
}
main().catch(e => { console.error(e); process.exit(1); });
