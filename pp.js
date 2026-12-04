function plain(s) {
  let t = String(s || '');
  for (let i = 0; i < 4; i++) t = t.replace(/\{\{TCGMerch\|[^{}]*?\|([^|{}]+)\}\}/g, '$1').replace(/\{\{(?:TCG|tcg)[^{}|]*\|[^{}]*?\|([^|{}]+)\}\}/g, '$1');
  t = t.replace(/\[\[[^\]|]*\|([^\]]+)\]\]/g, '$1').replace(/\[\[([^\]]+)\]\]/g, '$1').replace(/\[https?:\/\/\S+\s+([^\]]+)\]/g, '$1')
    .replace(/\{\{[^{}]*\}\}/g, '').replace(/'''?/g, '').replace(/<\/?small>/gi, '').replace(/<ref[^>]*\/>|<ref[^>]*>.*?<\/ref>/gi, '')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
  return t;
}
// One promo list page → { "173": [{v: '', in: 'Prismatic Evolutions Elite Trainer Box'}, {v: 'Pokémon Center', in: '…'}] }
function parsePage(wikitext) {
  const out = {};
  for (const line of String(wikitext).split('\n')) {
    const nm = line.startsWith('{{Setlist/nmentry|'); // the older lists have no rarity column
    if (!nm && !line.startsWith('{{Setlist/entry|')) continue;
    // fields at the top level of the template (pipes inside {{…}} and [[…]] don't count)
    const body = line.slice(2, line.lastIndexOf('}}')), f = []; let depth = 0, cur = '';
    for (let i = 0; i < body.length; i++) {
      const two = body.slice(i, i + 2);
      if (two === '{{' || two === '[[') { depth++; cur += two; i++; continue; }
      if ((two === '}}' || two === ']]') && depth) { depth--; cur += two; i++; continue; }
      if (body[i] === '|' && !depth) { f.push(cur); cur = ''; continue; }
      cur += body[i];
    }
    f.push(cur);
    const num = String(f[1] || '').trim().replace(/^[A-Za-z]+/, '').replace(/^0+(?=\d)/, '');
    if (!/^\d+[a-z]?$/i.test(num)) continue;
    const names = String(f[nm ? 2 : 3] || '').split(/<br\s*\/?>/i), dist = String(f[f.length - 1] || '').split(/<br\s*\/?>/i).map(plain).filter(Boolean);
    if (!dist.length) continue;
    const tag = n => { const m = String(n).replace(/\[\[[^\]]*\]\]/g, '').replace(/\{\{[^{}]*\}\}/g, '').match(/\[([^\]]+)\]/); return m ? plain(m[1]) : ''; }; // "'''[Pokémon Center]'''": the version
    const rows = names.length === dist.length && names.length > 1 ? names.map((n, i) => ({ v: tag(n), in: dist[i] })) : [{ v: '', in: dist.join('; ') }];
    out[num] = (out[num] || []).concat(rows);
  }
  return out;
}

