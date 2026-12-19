// For every search the app builds: how many eBay listings it finds now (Browse API, same category). Prints the ones that find none.
const fs = require('fs');
(async () => {
  const qs = JSON.parse(fs.readFileSync(process.argv[2]));
  const b = Buffer.from(process.env.EBAY_APP_ID + ':' + process.env.EBAY_CERT_ID).toString('base64');
  const t = await (await fetch('https://api.ebay.com/identity/v1/oauth2/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: 'Basic ' + b }, body: 'grant_type=client_credentials&scope=' + encodeURIComponent('https://api.ebay.com/oauth/api_scope') })).json();
  const out = [];
  for (const o of qs) {
    const q = o.q.replace(/"/g, '').replace(/\s-\s/g, ' ');
    const u = 'https://api.ebay.com/buy/browse/v1/item_summary/search?' + new URLSearchParams({ q, category_ids: o.kind === 'sealed' ? '2536' : '183454', limit: '3' });
    let n = -1, ex = '';
    try { const j = await (await fetch(u, { headers: { authorization: 'Bearer ' + t.access_token, 'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US' } })).json(); n = j.total || 0; ex = ((j.itemSummaries || [])[0] || {}).title || ''; } catch (e) { ex = String(e); }
    out.push({ ...o, n, ex });
    await new Promise(r => setTimeout(r, 120));
  }
  fs.writeFileSync('ebaycheck-out.json', JSON.stringify(out, null, 1));
  const zero = out.filter(o => o.n === 0);
  console.log('searched', out.length, 'found nothing', zero.length);
  for (const z of zero) console.log('ZERO\t' + z.game + '\t' + z.kind + '\t' + z.q);
})();
