(function (root) {
  const map = () => root.TABLET_TRADE_STATS?.stats || {};
  function buildQuery(type, mods) {
    const stats = map(), filters = [], unmatched = [];
    for (const mod of mods || []) {
      const id = stats[mod.template];
      if (id) filters.push({ id, value: {}, disabled: false });
      else unmatched.push(mod.text || mod.template || 'Unknown modifier');
    }
    if (!filters.length) throw new Error('ม็อดที่เลือกยังไม่มีตัวกรองตรงกันบนเว็บ Trade');
    const tabletType = root.TABLET_CATALOG?.types?.[type];
    const query = {
      status: { option: 'online' },
      type: `${tabletType?.unique ? tabletType.base : type} Tablet`,
      stats: [{ type: 'and', filters }],
    };
    if (tabletType?.unique) query.name = type;
    return {
      query,
      sort: { price: 'asc' },
      unmatched,
    };
  }
  async function url(type, mods, league = 'Standard') {
    if (typeof CompressionStream !== 'function') throw new Error('เบราว์เซอร์นี้สร้างลิงก์ค้นหา Trade ไม่ได้ กรุณาใช้เบราว์เซอร์รุ่นใหม่');
    const built = buildQuery(type, mods), unmatched = built.unmatched;
    delete built.unmatched;
    const stream = new CompressionStream('gzip');
    const output = new Response(stream.readable).arrayBuffer();
    const writer = stream.writable.getWriter();
    await writer.write(new TextEncoder().encode(JSON.stringify(built)));
    await writer.close();
    const bytes = new Uint8Array(await output);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const blob = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
    return { url: `https://www.pathofexile.com/trade2/search/poe2/${encodeURIComponent(league)}/${blob}`, matched: built.query.stats[0].filters.length, unmatched };
  }
  root.ExileTradeSearch = { buildQuery, url };
  if (typeof module === 'object' && module.exports) module.exports = root.ExileTradeSearch;
})(globalThis);
