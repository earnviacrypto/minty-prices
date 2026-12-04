// Checks for build/watch.js (Watch list prices from eBay sales via Trawl). Run: node build/watch-test.js
delete process.env.TRAWL_API_KEY; delete process.env.SOLDCOMPS_API_KEY; // CI has the real keys; tests must never use them
const W = require('./watch');
let n = 0; const ok = (c, m) => { if (!c) { console.error('FAIL', m); process.exit(1); } n++; };
// pack counts from titles
for (const [t, v] of [['(4) x Cataclysm Arcade Demo Booster SEALED TCG English 2026 15 Card Pack', 4], ['3 Cataclysm Arcade TCG Kickstarter Early Bird 15 Card Booster Packs SEALED', 3],
  ['Cataclysm Arcade TCG Kickstarter Lot of FOUR Early Bird Booster Packs SEALED', 4], ['Qty 6 - Cataclysm Arcade TCG Demo Booster 2026 15-Card Pack (English) 13+', 6],
  ['Cataclysm Arcade 2026 Demo Booster Packs X 4 Sealed', 4], ['3X 2026 Cataclysm Arcade Demo Booster Packs', 3], ['Cataclysm Arcade Demo Booster GAMA Edition Sealed Mothership Games TWO PACKS', 2],
  ['Cataclysm Arcade TCG Demo Booster 2026 15-Card Pack (English) 13+', 1], ['Cataclysm Arcade 2026 Demo Booster Pack', 1], ['Cataclysm Arcade TCG Demo Booster 2026 - 2 Packs (15 Cards per pack)', 2]])
  ok(W.packs(t) === v, 'packs: ' + t);
// products: one per sale; mixed lots, opened and used ones left out
const g = require('./watch-items.json').games[0], S = (title, p, cond = 'new', d = '2026-11-20') => ({ title, sale_price: p, condition: cond, date_sold: d + 'T10:00:00Z' });
ok(W.productOf(g, S('Cataclysm Arcade Demo Booster 2026', 20)).id === 'demo-booster-2026', 'demo booster');
ok(W.productOf(g, S('SEALED Cataclysm Arcade Demo Tape GAMA Edition Booster Deck', 180)).id === 'gama-demo-tape', 'GAMA tape');
ok(W.productOf(g, S('2 Cataclysm Arcade Early Bird Boosters SEALED + 2 GAMA Edition Boosters unsealed', 225)) === null, 'mixed lot left out');
ok(W.productOf(g, S('Cataclysm Arcade Opened Early Bird Booster Pack 16 Cards Plus Tokens', 60)) === null, 'opened left out');
ok(W.productOf(g, S('Cataclysm Arcade Early Bird - Calamity Blaque EB1 017', 20, 'used')) === null, 'single card (used) left out');
// figures: per pack, last 30 days when 3+ sales
const f = W.figures(g, [S('Cataclysm Arcade Demo Booster 2026', 20), S('(4) x Cataclysm Arcade Demo Booster SEALED', 80), S('Cataclysm Arcade Demo Booster 2026', 30), S('Cataclysm Arcade Demo Booster 2026', 90, 'new', '2026-09-10')], '2026-11-28');
ok(f['demo-booster-2026'].price === 20 && f['demo-booster-2026'].n === 3 && f['demo-booster-2026'].days === 30, 'median per pack, last 30 days');
ok(f['early-bird-pack'].n === 0, 'no sales: n 0, no price');
// single cards (29 Nov 2026): one card, one set; foil, alt-art, sealed and lots left out; the longer name wins
{ const d = require('./cataclysm-cards.json'), S2 = (t, p) => ({ title: t, sale_price: p, date_sold: '2026-11-20', condition: 'used' });
  const f = W.cardFigures(d, [S2('Cataclysm Arcade Tryp, Timelost Boss Founders Edition', 12), S2('Cataclysm Arcade TRYP TIMELOST boss card', 10), S2('Cataclysm Arcade Tryp Timelost FOIL alt art', 80),
    S2('Cataclysm Arcade Founders Edition Booster Pack', 30), S2('Cataclysm Arcade Swiftpack 1999 Rare Founders Edition', 4), S2('Cataclysm Arcade Swiftpack common Founders Edition', 1), S2('Cataclysm Arcade Early Bird Mother May Eye', 20), S2('cataclysm arcade lot of 5 cards', 5)], '2026-11-29');
  ok(f['FE1|Tryp, Timelost'].price === 12 && f['FE1|Tryp, Timelost'].n === 1 && f['FE1|Tryp, Timelost'].set === "Founder's Edition", 'cards: the sale naming Founders Edition counts; the one naming no set is left out (no photo here: never a guessed set, 4 Dec 2026), and the foil alt-art too');
  ok(f['FE1|Swiftpack 1999'].price === 4 && f['FE1|Swiftpack'].price === 1, 'cards: the longer name wins');
  ok(f['EB1|Mother May Eye'].price === 20 && Object.keys(f).length === 4, 'cards: the set from the title; packs and lots are not cards');
  ok(W.cardOf({ names: ['Push, Hard', 'Push, Soft'], inSet: () => true }, 'Cataclysm Arcade Push') === null, 'cards: a title that fits two cards counts for none'); }
// real sold titles (Trawl, 28 Nov 2026): the printed code names the set, promos are other cards
{ const d = require('./cataclysm-cards.json'), names = [...new Set(d.cards.map(c => c[2]))], have = new Set(d.cards.map(c => c[0] + '|' + c[2])), L = { names, inSet: (n, s) => have.has(s + '|' + n) };
  const a = W.cardOf(L, 'Seeya, Later Gator - EB1 114 Cataclysm Arcade - Andre Garcia');
  ok(a && a.set === 'EB1' && a.number === '114' && a.name === 'Seeya, Later Gator', 'cards: "EB1 114" is Early Bird number 114');
  ok(W.cardOf(L, '2026 Cataclysm Arcade SDCC Artist Edt Promo Max, Homicide King #P26 015') === null && W.cardOf(L, 'Cataclysm Arcade Tryp, Timelost Promo *LIMITED*') === null, 'cards: promos are left out');
  ok(W.cardOf(L, 'Mothership Labs Cataclysm Arcade Demo Tape GAMA Mayhem Fist RARE').set === 'DS1', 'cards: GAMA Demo Tape cards are Demo Tape cards');
  ok(W.cardOf(L, 'Cataclysm Arcade Demo Tape GAMA Edition Blades Deck Unopened') === null, 'cards: a sealed deck named for its Boss is not the Boss card'); }
// promos (29 Nov 2026): priced on their own, version by version; signed and mixed sales left out (real titles, 28 Nov)
{ const d = require('./cataclysm-cards.json'), P = d.cards.filter(r => r[0] === 'PROMO');
  const a = W.promoOf(P, "2026 Cataclysm Arcade SDCC Artist Edt Promo Tracker's Frenzy #P26 016");
  ok(a && a[2] === "Tracker's Frenzy" && a[6] === 'Artist Edition (SDCC 2026)' && a[1] === 'P26 016', 'promos: the P26 Artist Edition');
  ok(W.promoOf(P, 'Cataclysm Arcade SDCC Promo "signed" Max, Homicide King P26 015 DAF') === null, 'promos: signed copies left out');
  ok(W.promoOf(P, 'Cataclysm Arcade Demo Tape Promo New Unopened Decommissioner/Blades, Triumphant') === null, 'promos: a mixed, unopened sale left out');
  ok(W.promoOf(P, 'Cataclysm Arcade Blades Metal Boss Card')[6] === 'Metal Boss Card' && W.promoOf(P, 'Cataclysm Arcade Blades Blood & Steel foil')[6] === 'Blood & Steel Alt-Art Foil', 'promos: Metal and Blood & Steel are told apart');
  const f = W.cardFigures(d, [{ title: "2026 Cataclysm Arcade SDCC Artist Edt Promo Tracker's Frenzy #P26 016", sale_price: 36.3, date_sold: '2026-11-20' }, { title: "Cataclysm Arcade Tracker's Frenzy Tactic P78 00 Artist Edition Promo SDCC 2026", sale_price: 99.99, date_sold: '2026-11-21' }], '2026-11-29');
  const x = f["PROMO|Tracker's Frenzy|Artist Edition (SDCC 2026)"];
  ok(x && x.price === 68.15 && x.n === 2 && x.printing === 'Artist Edition (SDCC 2026)' && x.set === 'Promos' && !f["FE1|Tracker's Frenzy"], 'promos: priced apart from the regular card'); }
// Topps Pokémon (29 Nov 2026): one card, one version per sale; graded, lots and unclear sales left out
{ const d = require('./topps-cards.json'), T = t => W.toppsOf(d, t);
  const a = T('2000 Topps Chrome Pokemon #6 Charizard Tekno Chrome Series 1');
  ok(a && a.set === 'Topps Chrome Series 1' && a.name === 'Charizard' && a.number === '6' && a.printing === 'Tekno-Chrome', 'topps: Tekno Chrome Charizard');
  ok(T('Pokemon Topps Chrome Spectra Mewtwo #150 Series 2').printing === 'Spectra-Chrome' && T('Topps Chrome Pokemon Pikachu 25 Sparkle').printing === 'Sparkle-Chrome' && T('Topps Chrome Pokemon Pikachu #25').printing === 'Chrome', 'topps: Chrome versions told apart');
  const b = T('1999 Topps Pokemon TV Animation Charizard #6 Rainbow Foil Blue Logo');
  ok(b && b.set === 'Topps TV Animation Series 1' && b.printing === 'Rainbow Foil', 'topps: 1999 Rainbow Foil Charizard');
  ok(T('1999 Topps Pokemon TV Animation Charizard #6 Foil').printing === 'Foil' && T('1999 Topps Pokemon TV Animation Charizard #6 Flames Embossed').printing === 'Flames Embossed' && T('1999 Topps Pokemon TV Charizard #6').printing === 'Non-Foil', 'topps: foil, flames, plain');
  ok(T('1999 Topps Pokemon TV Animation Charizard #6 Rainbow Foil PSA 9') === null && T('Lot of 10 Topps Pokemon TV cards Charizard') === null && T('Topps Pokemon Series 1 Booster Pack Sealed') === null, 'topps: graded, lots and sealed left out');
  ok(T('Pokemon Charizard Base Set Holo 4/102') === null, 'topps: a TCG card is not a Topps card');
  ok(T('2000 Topps Pokemon TV Series 3 Mewtwo #150 Foil').set === 'Topps TV Animation Series 3' && T('2000 Topps Pokemon TV Series 2 Kangaskhan #115 Rainbow Foil').set === 'Topps TV Animation Series 2' && T('2001 Topps Pokemon Johto Lugia #249 Holo').printing === 'Holo' && T('2004 Topps Pokemon Advanced Challenge Absol #1 Foil').set === 'Topps Advanced Challenge' && T('Topps Pokemon Johto Die Cut Typhlosion').set === 'Topps Johto Series 1 Die-Cut' && T('Topps Pokemon The First Movie Donphan #11 Foil').name === 'Donphan', 'topps: Series 2 and the First Movie');
  ok(T('1999 Topps Pokemon TV Charizard #7') === null, 'topps: a number that does not fit the card is left out');
  const f = W.toppsFigures(d, [{ title: '2000 Topps Chrome Pokemon #6 Charizard Tekno', sale_price: 700, date_sold: '2026-11-20' }, { title: 'Topps Chrome Tekno Charizard 6 Pokemon', sale_price: 900, date_sold: '2026-11-22' }], '2026-11-29', { 'TOPPS|Topps Chrome Series 1|25|Pikachu|Tekno-Chrome': { name: 'Pikachu', last: '2026-10-01', price: 300 }, 'TOPPS|old|1|x|y': { last: '2025-01-01' } });
  const fx = f['TOPPS|Topps Chrome Series 1|6|Charizard|Tekno-Chrome'];
  ok(fx && fx.price === 800 && fx.n === 2 && fx.printing === 'Tekno-Chrome' && fx.set === 'Topps Chrome Series 1', 'topps: priced per version');
  ok(f['TOPPS|Topps Chrome Series 1|25|Pikachu|Tekno-Chrome'] && !f['TOPPS|old|1|x|y'], 'topps: earlier figures kept up to 180 days'); }
// sealed Topps products (29 Nov 2026): one product per sale, boxes and packs counted per unit
{ const g = require('./watch-items.json').topps.sealed, P = t => (W.productOf(g, S(t, 1)) || {}).id || null;
  ok(P('2000 Topps Pokemon Chrome Series 1 Booster Box Factory Sealed 30 Packs') === 'topps-tc1-box' && P('Sealed 2000 Pokemon Topps Chrome Series 1 Booster Pack') === 'topps-tc1-pack' && P('2000 Topps Chrome Pokemon Series 2 vintage factory sealed pack') === 'topps-tc2-pack', 'topps sealed: Chrome box and packs');
  ok(P('1999 Topps Pokemon TV Animation Series 1 Booster Box Sealed') === 'topps-tv1-box' && P('Topps Pokemon TV Animation Series 2 Booster Pack Sealed') === 'topps-tv2-pack' && P('2000 Topps Pokemon TV Series 3 Booster Box') === 'topps-tv3-box', 'topps sealed: TV series told apart');
  ok(P('Topps Pokemon The Movie 2000 Booster Pack Sealed') === 'topps-mv2-pack' && P('1999 Topps Pokemon The First Movie Booster Box Black Logo') === 'topps-mv1-box-black' && P('1999 Topps Pokemon First Movie Booster Box sealed') === 'topps-mv1-box', 'topps sealed: the two movies, and the Black Logo box');
  ok(P('2001 Topps Pokemon Johto Series 1 Booster Box Sealed') === 'topps-jo1-box' && P('Topps Pokemon Advanced Challenge Booster Pack sealed') === 'topps-adc-pack' && P('2003 Topps Pokemon Advanced Booster Box') === 'topps-adv-box', 'topps sealed: Johto and Advanced');
  ok(P('Topps Chrome Pokemon Booster Pack PSA 9') === null && P('Topps Pokemon Series 1 Booster Box EMPTY') === null && P('Topps Pokemon Chrome Series 1 Booster Box opened') === null, 'topps sealed: graded, empty, opened left out');
  ok(P('2000 Topps Pokemon TV Animation Series 2 Booster Box Rainbow Foil Special Collectors Edition') === 'topps-tv2-box-rainbow' && P('2000 Topps Pokemon Series 2 Booster Box Silver Foil sealed') === 'topps-tv2-box-silver' && P('2000 Topps Pokemon TV Animation Series 2 Booster Box sealed') === 'topps-tv2-box', 'topps sealed: Rainbow, Silver and plain Series 2 boxes told apart');
  ok(P('Topps Pokemon Series 3 Small Box Bonus 1 Extra Pack sealed') === 'topps-tv3-smallbox' && P('1999 Topps Pokemon First Movie Booster Box Bonus 1 Extra Pack') === 'topps-mv1-smallbox' && P('Topps Pokemon Johto League Champions Booster Box Sealed') === 'topps-jlc-box' && P('2000 Topps Chrome Pokemon Series 2 Blister Pack sealed') === 'topps-tc2-blister', 'topps sealed: small boxes, Johto League Champions box, Chrome blister');
  ok(P('VTG 1999 Topps Pokemon TV Animation Booster Box BLUE Logo 1 SEALED Pack from BOX') !== 'topps-tv1-box' && P('1999 TOPPS POKEMON SERIES 1 & 2 COLLECTOR\'S ED SEALED BOOSTER BOXES 1 FOIL/PACK') === null && P('Topps Pokemon Series 1 TV Animation Edition Box Factory Sealed') === 'topps-tv1-box', 'topps sealed: one pack "from box" and two boxes in one sale are not a box (real titles, 29 Nov 2026)');
  { const f2 = W.figures(g, [S('Topps Pokemon Advanced Booster Pack sealed', 0.99), S('Topps Pokemon Advanced Booster Pack sealed', 300), S('Topps Pokemon Advanced Booster Pack factory sealed', 350)], '2026-11-29');
    ok(f2['topps-adv-pack'].low === 300 && f2['topps-adv-pack'].n === 2, 'topps sealed: a sale far under the rest is left out'); }
  ok(P('1999 Topps Pokemon "The First Movie" Factory Sealed Bilingual 36 Pack Box') === 'topps-mv1-box-ca' && P('Pokemon THE FIRST MOVIE Blue Logo Topps Booster Pack Rare Canadian Bilingual') === 'topps-mv1-pack-ca' && P('Pokemon 1999 Topps Animated Series Sealed Box Canadian Edition') === 'topps-tv1-box-ca' && P('2000 Topps Pokemon Series 2 Canadian Booster Box') === 'topps-tv2-box-ca' && P('Pokemon The Movie 2000 Trading Card Box (2000 Topps Canadian Distribution)') === 'topps-mv2-box-ca' && P('Topps Pokemon The Movie 2000 Booster Pack Canadian Bilingual 5 Cards Sealed') === 'topps-mv2-pack-ca', 'topps sealed: Canadian bilingual boxes and packs are their own products (real titles, 29 Nov 2026)');
  ok(P('Topps~Pokémon~The First Movie~Rare Canadian Bilingual ~36 Pack') !== 'topps-mv1-pack-ca' && P('1999 Topps Pokemon First Movie Booster Box sealed') === 'topps-mv1-box' && P('Topps Pokemon Series 2 Canadian Booster Pack') === null, 'topps sealed: a Canadian box is never a US box or a single pack; a Canadian pack we do not list is left out');
  const f = W.figures(g, [S('Topps Chrome Pokemon Series 1 Booster Pack x2 sealed', 1200), S('Sealed 2000 Pokemon Topps Chrome Series 1 Booster Pack', 600)], '2026-11-29');
  ok(f['topps-tc1-pack'].price === 600 && f['topps-tc1-pack'].name === 'Topps Chrome Series 1 Booster Pack', 'topps sealed: per pack'); }
// run: no key → nothing; with a key → one search per game, only figures published
(async () => {
  ok(await W.runWatch({ key: '', log: () => {} }) === null, 'no key: skipped');
  let put = null, url = '', urls = [];
  const gh = { download: async () => null, put: async (tag, name, buf) => { put = { tag, name, j: JSON.parse(buf) }; } };
  const fetch = async (u, o) => { url = u; urls.push(u); ok(o.headers['x-api-key'] === 'k', 'key in header, not URL'); return { ok: true, json: async () => ({ results: [S('Cataclysm Arcade Demo Booster 2026', 20), S('Cataclysm Arcade Demo Booster 2026', 22), S('Cataclysm Arcade Demo Booster 2026', 24)], credits_charged: 1 }) }; };
  await W.runWatch({ key: 'k', gh, fetch, log: () => {}, today: '2026-11-28' });
  ok(urls.every(u => !/k$|api-key/.test(u)) && urls.some(u => /query=cataclysm\+arcade/.test(u)) && urls.some(u => /query=pokemon\+korean\+booster\+box/.test(u)), 'one search per game sent');
  ok(put && put.tag === 'prices' && put.name === 'watch.json' && put.j.games.cataclysm.products['demo-booster-2026'].price === 22, 'prices/watch.json written');
  ok(urls.some(u => /query=topps\+pokemon\+chrome/.test(u)) && put.j.games.pokemon && put.j.games.pokemon.toppsRead >= 0, 'topps searches run, published under Pokémon');
  ok(!JSON.stringify(put.j).includes('Cataclysm Arcade Demo Booster 2026'), 'no sale titles published');
  ok(put.j.games.cataclysm.products['demo-booster-2026'].name === 'Demo Booster 2026 (15-card pack)', 'product named as in the app');
  // Korean Pokémon booster boxes (his rule: Pokémon of every country is Pokémon)
  const k = require('./watch-items.json').games.find(x => x.id === 'pokemon');
  ok(W.productOf(k, S('Pokemon Card Korean Inferno X M2 Booster Box Sealed', 40)).id === 'kr-m2', 'Korean Inferno X box');
  ok(W.productOf(k, S('Pokemon TCG Black Bolt SV11B Korean Booster Box', 30)).id === 'kr-sv11b', 'Korean Black Bolt box');
  ok(W.productOf(k, S('Pokemon Inferno X M2 Booster Box Japanese', 60)) === null, 'not Korean: left out');
  ok(W.productOf(k, S('Pokemon Korean Inferno X booster pack', 3)) === null, 'a single pack is not the box');
  ok(W.productOf(k, S('Pokemon Korean Black Bolt + White Flare Booster Box set', 60)) === null, 'two sets in one sale left out');
  ok(W.productOf(k, S('Pokemon Korean Inferno X Booster Box Case 12 boxes', 400)) === null, 'cases left out');
  for (const [t, v] of [['KOR Pokémon TCG 5x Booster Box Set Inferno X (M2)', 5], ['Korean Inferno X Booster Box 30 packs', 1], ['Pokemon Korean Black Bolt 2 boxes', 2]]) ok(W.boxes(t) === v, 'boxes: ' + t);
  const kf = W.figures(k, [S('KOR Pokémon TCG 5x Booster Box Set Inferno X (M2)', 200), S('Korean Inferno X Booster Box 30 packs', 42), S('Pokemon Korean Inferno X M2 booster box', 38)], '2026-11-28');
  ok(kf['kr-m2'].price === 40 && kf['kr-m2'].n === 3, 'per box, never per pack');
  // Trawl fails: SoldComps (backup key) is read instead, in the same shape
  let put2 = null; const urls2 = [];
  const fetch2 = async (u, o) => { urls2.push(u); if (/trawl/.test(u)) return { ok: false, status: 429, text: async () => 'out of credits' };
    ok(o.headers.authorization === 'Bearer s', 'SoldComps key in header'); return { ok: true, json: async () => ({ items: [{ title: 'Cataclysm Arcade Demo Booster 2026', soldPrice: '21.00', soldCurrency: 'USD', endedAt: '2026-11-20', condition: 'Brand New' }] }) }; };
  await W.runWatch({ key: 'k', scKey: 's', gh: { download: async () => null, put: async (t, nm, b) => { put2 = JSON.parse(b); } }, fetch: fetch2, log: () => {}, today: '2026-11-28', force: true });
  ok(put2.games.cataclysm.via === 'soldcomps' && put2.games.cataclysm.products['demo-booster-2026'].price === 21 && urls2.some(u => /sold-comps\.com\/v1\/scrape\?keyword=/.test(u)), 'Trawl failed: SoldComps figures');
  console.log('watch: ' + n + ' checks passed');
})().catch(e => { console.error(e); process.exit(1); });

// Photos (4 Dec 2026, his order: "Prices should reflect actual items sold, even if misnamed"): a sale counts for the card
// and set its photo shows; a title's set words only when the photo can't tell; never a guessed set.
(async () => {
  const W = require('./watch'), assert = require('assert');
  const have = new Set(['FE1|WillyB, Newcomer', 'EB1|WillyB, Newcomer', 'DS3|WillyB, Newcomer', 'EB1|Ryle, Unchecked', 'FE1|Ryle, Unchecked', 'DS1|Evanesce', 'FE1|Evanesce']);
  const list = { names: ['WillyB, Newcomer', 'Ryle, Unchecked', 'Evanesce'], inSet: (n, s) => have.has(s + '|' + n) };
  assert.strictEqual(W.cardOf(list, 'Cataclysm Arcade WillyB Newcomer Survivor'), null, 'no set named, no photo: not counted (it was Founder\'s Edition by guess)');
  assert.deepStrictEqual(W.cardOf(list, 'Cataclysm Arcade WillyB Newcomer Survivor', { card: 'WillyB, Newcomer', set: 'EB1', how: 'shape' }), { name: 'WillyB, Newcomer', set: 'EB1', number: '' }, 'the photo tells the set');
  assert.strictEqual(W.cardOf(list, 'Cataclysm Arcade WillyB Newcomer Early Bird', { card: 'WillyB, Newcomer', set: 'DS3', how: 'read+shape' }).set, 'DS3', 'a title naming the wrong set: the photo wins');
  assert.strictEqual(W.cardOf(list, 'Cataclysm Arcade Ryle Unchecked EB1 109', { card: 'WillyB, Newcomer', set: 'EB1', how: 'shape' }).name, 'WillyB, Newcomer', 'a title naming the wrong card: the photo wins');
  assert.deepStrictEqual(W.cardOf(list, 'Cataclysm Arcade Ryle Unchecked EB1 109', { card: 'Ryle, Unchecked', set: '', how: 'unread' }), { name: 'Ryle, Unchecked', set: 'EB1', number: '109' }, 'photo unread: the set the title names');
  assert.strictEqual(W.cardOf(list, 'Cataclysm Arcade Ryle Unchecked', { card: '', set: '', how: 'no card' }), null, 'nothing tells the set: not counted');
  assert.strictEqual(W.cardOf(list, 'Cataclysm Arcade Evanesce GAMA Demo Tape', null).set, 'DS1', 'the title names the set');
  assert.strictEqual(W.cardOf(list, 'Cataclysm Arcade WillyB Newcomer Foil', { card: 'WillyB, Newcomer', set: 'EB1' }), null, 'foils and other versions stay out, photo or not');
  // the run: photos read once, kept, and used
  const put = {}, gh = { download: async n => n === 'watch-photos.json' ? JSON.stringify({ reads: { [W.photoKey('https://i.ebayimg.com/images/g/OLD/s-l500.webp')]: { card: 'Ryle, Unchecked', set: 'EB1', how: 'shape', at: new Date().toISOString().slice(0, 10) } } }) : null, put: async (t, n, b) => { put[n] = JSON.parse(String(b)); } };
  const sales = [{ title: 'Cataclysm Arcade WillyB Newcomer', image_url: 'https://i.ebayimg.com/images/g/NEW/s-l500.webp', sale_price: 2 }, { title: 'Cataclysm Arcade Ryle', image_url: 'https://i.ebayimg.com/images/g/OLD/s-l225.jpg', sale_price: 3 }, { title: 'Cataclysm Arcade Early Bird Booster Pack', image_url: 'https://i.ebayimg.com/images/g/PACK/s-l500.webp', sale_price: 9 }];
  const calls = [];
  const run = (cmd, args) => { calls.push(cmd + ' ' + args.map(a => require('path').basename(String(a))).join(' ')); if (args.length >= 3 && String(args[0]).endsWith('caphoto.py')) { const job = JSON.parse(require('fs').readFileSync(args[1], 'utf8')); require('fs').writeFileSync(args[2], JSON.stringify(Object.fromEntries(job.photos.map(p => [p.key, { card: 'WillyB, Newcomer', set: 'DS3', how: 'shape' }])))); } return ''; };
  const photos = await W.readPhotos(sales, { run, photoRefs: { base: '', EB1: {}, DS3: {}, DS1: {} } }, () => {}, gh);
  assert.ok(calls.some(c => /^python3 caphoto\.py job\.json out\.json/.test(c)), 'the reader runs');
  assert.strictEqual(Object.keys(photos).length, 2, 'the new photo read, the kept one not read again, the pack never sent');
  assert.ok(put['watch-photos.json'] && Object.keys(put['watch-photos.json'].reads).length === 2 && !JSON.stringify(put['watch-photos.json']).includes('ebayimg'), 'kept by hash only');
  console.log('watch: photo checks passed');
})().catch(e => { console.error(e); process.exit(1); });
