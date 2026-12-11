// times one Add-item search the way the app runs it (his "very often it just shows loading", 11 Dec 2026)
const path = require('path'), os = require('os');
const { Sources } = require('/tmp/app/lib/sources2');
const q = process.env.Q, direct = process.env.DIRECT === '1';
const t0 = Date.now(), seen = [];
const fetchFn = async (u, o) => { const s = Date.now(); try { const r = await fetch(u, o); seen.push([((s - t0) / 1000).toFixed(1), ((Date.now() - s) / 1000).toFixed(1), r.status, String(u).replace(/[?&](key|token)=[^&]*/g, '').slice(0, 150)]); return r; } catch (e) { seen.push([((s - t0) / 1000).toFixed(1), ((Date.now() - s) / 1000).toFixed(1), 'ERR ' + e.message, String(u).slice(0, 150)]); throw e; } };
const s = new Sources({ direct, fetch: fetchFn, cacheDir: path.join(os.tmpdir(), 'st-' + direct), dataDir: '/tmp/app/lib/data', log: () => {} });
(async () => {
  let r, err; try { r = await s.search('pokemon', q, 'single', { full: true, alive: () => true }); } catch (e) { err = e.message; }
  console.log(`search "${q}" direct=${direct}: ${((Date.now() - t0) / 1000).toFixed(1)} s, ${r ? r.results.length : 0} results, errors ${JSON.stringify(r ? r.errors : err)}, note ${r && r.note}`);
  for (const x of seen) console.log('  ' + x.join(' | '));
  if (r) for (const x of r.results.slice(0, 8)) console.log('  result:', x.name, x.set, x.number);
  process.exit(0);
})();
