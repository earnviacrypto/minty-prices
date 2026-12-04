// Checks for build/slabs.js with real eBay sale titles (his slabs, 3 Dec 2026).
const assert = require('assert'); let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const S = require('./slabs');
const zoro = { g: 'onepiece', n: 'Roronoa Zoro', s: "Adventure on Kami's Island", no: 'EB04-007', pr: 'Foil', ra: 'SR', co: 'PSA', gr: '10' };
const perona = { g: 'onepiece', n: 'Perona (Illustration Box Vol.4)', s: 'One Piece Promotion Cards', no: 'OP09-034', pr: 'Foil', ra: 'R', co: 'PSA', gr: '10' };
const vg = { g: 'gundam', n: 'Victory Gundam', s: 'Phantom Aria', no: 'GD04-003', pr: '', ra: 'LR+', co: 'PSA', gr: '10' };
const sale = (title, p, d = '2026-11-20') => ({ title, sale_price: p, date_sold: d });
ok(S.isSlab(zoro, sale("2026 ONE PIECE OP15-EB04-ADVENTURE ON KAMI'S ISLAND #007 RORONOA ZORO PSA 10", 33)), 'Zoro: PSA\'s own label');
ok(S.isSlab(zoro, sale('Bandai One Piece Card Game 2026 Roronoa Zoro EB04-007 OP15-EB04 EN PSA 10', 25)), 'Zoro: the card number');
ok(!S.isSlab(zoro, sale("2026 ONE PIECE OP15-EB04 #007 RORONOA ZORO ALTERNATE ART PSA 10", 60)), 'Zoro: the alt art is another card');
ok(!S.isSlab(zoro, sale('Roronoa Zoro SP EB04-007 One Piece PSA 10', 345)), 'Zoro: the SP is another card');
ok(!S.isSlab(zoro, sale("2026 ONE PIECE OP15-EB04 #007 RORONOA ZORO PSA 9", 18)), 'Zoro: PSA 9 is another grade');
ok(!S.isSlab(zoro, sale('Roronoa Zoro EB04-007 Japanese PSA 10', 20)), 'Zoro: Japanese is another card');
ok(!S.isSlab(zoro, sale('Roronoa Zoro EB04-007 CGC 10 Pristine', 40)), 'Zoro: another company');
ok(!S.isSlab(zoro, sale('Lot of 3 Roronoa Zoro EB04-007 PSA 10', 90)), 'Zoro: a lot');
ok(S.isSlab(perona, sale('2025 ONE PIECE PROMOS ILLUSTRATION BOX VOL.4 #034 PERONA PSA 10', 26)), 'Perona: PSA\'s own label');
ok(S.isSlab(perona, sale('Bandai One Piece CCG Illustration Box Vol.4 Perona OP09-034 Foil PSA 10', 25)), 'Perona: the card number');
ok(S.isSlab(perona, sale('One Piece TCG Perona OP09-034 Illustration Box Vol. 4 Promo PSA 10', 30)), 'Perona: "Promo" is its own set');
ok(!S.isSlab(perona, sale('Perona OP09-034 Alt Art Emperors in the New World PSA 10', 50)), 'Perona: the alt art is another card');
ok(!S.isSlab(perona, sale('Perona OP09-034 Emperors in the New World Foil PSA 10', 20)), 'Perona: the booster card is another card');
ok(S.isSlab(vg, sale('2026 Gundam TCG Phantom Aria Victory Gundam GD04-003 Legend Rare + (LR+) PSA 10', 64.99)), 'Victory Gundam LR+');
ok(!S.isSlab(vg, sale('2026 Gundam TCG Phantom Aria Victory Gundam GD04-003 Legend Rare PSA 10', 30)), 'Victory Gundam: the plain LR is another card');
ok(!S.isSlab(Object.assign({}, vg, { ra: 'Legend Rare' }), sale('2026 Gundam TCG Phantom Aria Victory Gundam GD04-003 Legend Rare + (LR+) PSA 10', 64.99)), 'and the plain LR does not take the LR+');
// figures: 30 days when 3+ sales, else 90; far-off sales left out
const f = S.figures(zoro, [sale("OP15-EB04 #007 RORONOA ZORO PSA 10", 65, '2026-12-02'), sale("OP15-EB04 #007 RORONOA ZORO PSA 10", 25, '2026-11-23'), sale("OP15-EB04 #007 RORONOA ZORO PSA 10", 38.94, '2026-11-22'),
  sale("OP15-EB04 #007 RORONOA ZORO PSA 10", 24, '2026-11-21'), sale("OP15-EB04 #007 RORONOA ZORO PSA 10", 28, '2026-11-13'), sale("OP15-EB04 #007 RORONOA ZORO PSA 10", 50, '2026-11-09'), sale("OP15-EB04 #007 RORONOA ZORO PSA 10", 141, '2026-10-03')], '2026-12-03');
ok(f.price === 33.47 && f.n === 6 && f.days === 30 && f.last === '2026-12-02', 'Zoro: middle of the 6 sales in 30 days = $33.47 (as found by hand)');
const g = S.figures(vg, [sale('Victory Gundam GD04-003 Legend Rare + (LR+) PSA 10', 64.99, '2026-12-01'), sale('Victory Gundam GD04-003 Legend Rare + (LR+) PSA 10', 129, '2026-10-29')], '2026-12-03');
ok(g.days === 90 && g.n === 2 && g.price === 64.99 && g.basis === 'newest' && g.last === '2026-12-01', 'Victory Gundam: 2 sales in 90 days – the newest sale, $64.99');
ok(S.figures(zoro, [], '2026-12-03').n === 0, 'no sales: no price');
ok(S.query(perona) === 'Perona OP09-034 Illustration Box Vol.4 PSA 10' && S.query(zoro) === 'Roronoa Zoro EB04-007 PSA 10', 'search words');
// the key is the app's (lib/sources2.js slabKey)
ok(S.slabKey(zoro) === "onepiece|roronoa zoro|adventure on kami s island|eb04 007|foil|sr|PSA|10", 'slab key');
// a run: the list from the sync service, Trawl, the published file
(async () => {
  const put = {}, gh = { download: async () => null, put: async (tag, name, b) => { put[name] = JSON.parse(b); } };
  const fetch = async u => {
    if (/\/v1\/slabs$/.test(u)) return { ok: true, json: async () => ({ cards: [zoro, zoro, vg] }) };
    if (/trawl/.test(u)) { const q = new URL(u).searchParams.get('query'); return { ok: true, json: async () => ({ results: /Zoro/.test(q) ? [sale("OP15-EB04 #007 RORONOA ZORO PSA 10", 30, '2026-12-01'), sale("OP15-EB04 #007 RORONOA ZORO PSA 10", 40, '2026-11-30'), sale("OP15-EB04 #007 RORONOA ZORO PSA 10", 35, '2026-11-29')] : [] }) }; }
    throw new Error('unexpected ' + u);
  };
  const out = await S.runSlabs({ key: 'k', fetch, gh, log: () => {}, today: '2026-12-03' });
  ok(put['slabs.json'] && out.cards[S.slabKey(zoro)].price === 35 && out.cards[S.slabKey(vg)].n === 0 && Object.keys(out.cards).length === 2, 'published: Zoro $35, Victory Gundam none yet');
  const again = await S.runSlabs({ key: 'k', fetch: async u => { if (/slabs$/.test(u)) return { ok: true, json: async () => ({ cards: [zoro] }) }; throw new Error('read again ' + u); }, gh: { download: async () => JSON.stringify(out), put: async () => { throw new Error('put'); } }, log: () => {}, today: '2026-12-03' });
  ok(again === out || again.cards[S.slabKey(zoro)].price === 35, 'a slab read this week is not read again');
  console.log('slabs: ' + n + ' checks passed');
})().catch(e => { console.error(e); process.exit(1); });
