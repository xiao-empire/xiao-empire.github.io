/* 車羊 Game 美術：寫實的等角（半2D）圖。人馬、建築與自然物由 art-src/ 的 3D 模型預先算成圖集（atlas.js、*-N.webp）。
   座標：x 往右下、y 往左下、z 往上；一格 = 128×64。 */
const Art = (() => {
  'use strict';
  const U = 64, RES = 2.5, DPR = Math.min(3, Math.max(2, window.devicePixelRatio || 2)), sheets = [], grass = new Image();
  const P = (x, y, z = 0) => [(x - y) * U, (x + y) * U / 2 - z];
  const R = seed => { let s = seed * 9301 + 49297; return () => (s = (s * 9301 + 49297) % 233280) / 233280; };
  const get = (i, src) => new Promise((ok, no) => { i.onload = () => ok(); i.onerror = () => no(new Error(src)); i.src = src; });
  /* 圖分組載入：base 一開始就要；t1~t6 各時代的建築與村民、s1~s4 各階士兵、s5 現代、s6 核武時代的車隊、b1~b6 各時代施工中的建築，用到才抓 */
  const BYTES = { 'grass.webp': 147000 }, home = [], ready = new Set(), going = new Map(); for (const k in ATLAS.g) for (const i of ATLAS.g[k]) { home[i] = k; BYTES[ATLAS.s[i][0]] = ATLAS.s[i][1]; }
  /* 三族各有一份圖集（ATLAS.r 列出索引檔），圖名與分組前面加代號 v:、r:、m:，用到才抓；0: 是沒有種族的樣子。own 是玩家自己的種族 */
  const CODE = { viking: 'v', rome: 'r', mongol: 'm' }, known = new Set(), seen = new Map(); let own = '';
  const code = r => CODE[r] || '0', split = k => k[1] === ':' ? [k[0] === '0' ? '' : k[0], k.slice(2)] : [own, k];
  const index = c => {
    if (known.has(c) || !ATLAS.r?.[c]) return Promise.resolve(); const key = 'index ' + c; if (going.has(key)) return going.get(key);
    const p = fetch(ATLAS.r[c]).then(r => { if (!r.ok) throw new Error(key); return r.json(); }).then(q => {
      const n = ATLAS.s.length; for (const s of q.s) { ATLAS.s.push(s); BYTES[s[0]] = s[1]; } for (const g in q.g) { ATLAS.g[c + ':' + g] = q.g[g].map(i => i + n); q.g[g].forEach(i => home[i + n] = c + ':' + g); }
      for (const f in q.f) { const a = q.f[f]; a[0] += n; ATLAS.f[c + ':' + f] = a; } known.add(c); going.delete(key);
    }); p.catch(() => setTimeout(() => going.delete(key), 20000)); going.set(key, p); return p;
  };
  /** 別族的圖最多留四組，太久沒畫到的先丟，手機記憶體才夠；都還在用就先不抓 */
  const room = () => { const l = [...seen].filter(([k]) => ready.has(k) && k[0] !== own && k !== 'map').sort((a, b) => a[1] - b[1]); if (l.length < 4) return true; if (performance.now() - l[0][1] < 6000) return false; const k = l[0][0]; ready.delete(k); seen.delete(k); ATLAS.g[k].forEach(i => { sheets[i] = null; }); return true; };
  const fetchAll = (list, step) => {
    const got = list.map(() => 0), all = list.reduce((n, [, f]) => n + BYTES[f], 0);
    const tell = () => step?.(Math.min(99, Math.floor(got.reduce((a, b) => a + b, 0) / all * 100)));
    const one = async ([img, f], i) => {
      const size = BYTES[f];
      try {
        const r = await fetch(f); if (!r.ok || !r.body) throw new Error(f); const rd = r.body.getReader(), parts = []; let n = 0;
        for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; got[i] = Math.min(size, n); tell(); }
        const url = URL.createObjectURL(new Blob(parts, { type: 'image/webp' })); await get(img, url); URL.revokeObjectURL(url);
      } catch { got[i] = 0; await get(img, f); } // 中途失敗就改用一般方式再抓一次
      await img.decode?.().catch(() => {}); got[i] = size; tell();
    };
    return Promise.all(list.map(one));
  };
  const files = k => ATLAS.g[k].map(i => [sheets[i] = new Image(), ATLAS.s[i][0]]);
  const load = async (step, need = []) => { if (own) await index(own).catch(() => {}); const mine = k => own && ATLAS.g[own + ':' + k] ? own + ':' + k : k, ks = ['base', ...new Set([...own ? ['base'] : [], ...need].map(mine))].filter((k, i, a) => a.indexOf(k) === i); return fetchAll([[grass, 'grass.webp'], ...ks.flatMap(files)], step).then(() => { ks.forEach(k => ready.add(k)); step?.(100); }); };
  /** 要一組圖；抓好後 resolve。失敗的話 20 秒後才能再試 */
  const want = q => {
    const [c, n] = split(q); if (c && ready.has(c + ':' + n)) return Promise.resolve(); if (c && ATLAS.r?.[c] && !known.has(c)) return index(c).then(() => want(c + ':' + n), e => { if (c === own) return want('0:' + n); throw e; });
    const k = c && ATLAS.g[c + ':' + n] ? c + ':' + n : n;
    if (ready.has(k) || !ATLAS.g[k]) return Promise.resolve(); if (going.has(k)) return going.get(k);
    if (c && c !== own) { if (!room()) return Promise.reject(new Error('full')); seen.set(k, performance.now()); }
    const p = fetchAll(files(k)).then(() => { ready.add(k); going.delete(k); }); p.catch(() => setTimeout(() => going.delete(k), 20000)); going.set(k, p); return p;
  };
  const has = q => { const [c, n] = split(q); return !!c && ready.has(c + ':' + n) || ready.has(n) && (!c || c === own); };
  /** 一張圖最合適的版本：本族的優先。[能畫的, 還缺的分組] */
  const pick = name => {
    const [c, n] = split(name), f = ATLAS.f[n]; if (c) { const r = ATLAS.f[c + ':' + n]; if (r) { const k = home[r[0]]; if (ready.has(k)) { if (c !== own) seen.set(k, performance.now()); return [r, '']; } return [f && ready.has(home[f[0]]) ? f : null, k === 'map' ? '0:map' : k]; } if (f && ATLAS.r?.[c] && !known.has(c)) return [ready.has(home[f[0]]) ? f : null, c + ':' + home[f[0]]]; }
    return !f ? [null, ''] : ready.has(home[f[0]]) ? [f, ''] : [null, '0:' + home[f[0]]];
  };
  const frameOf = name => { const [f, k] = pick(name); if (k) want(k).catch(() => {}); return f; };
  const race = r => { const c = CODE[r] || ''; if (c === own) return; own = c; if (c) want(c + ':base').catch(() => {}); };

  function poly(g, pts, fill, stroke, w = 1) {
    g.beginPath(); pts.forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); g.closePath();
    if (fill) { g.fillStyle = fill; g.fill(); }
    if (stroke) { g.strokeStyle = stroke; g.lineWidth = w; g.lineJoin = 'round'; g.stroke(); }
  }
  function line(g, a, b, c, w = 1) { g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.strokeStyle = c; g.lineWidth = w; g.lineCap = 'round'; g.stroke(); }
  function oval(g, x, y, rx, ry, c) { g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, 7); g.fillStyle = c; g.fill(); }

  /** 畫圖集裡的一張圖，(x, y) 是腳底；k 為倍率 */
  function put(g, name, x, y, k = 1, flip) {
    const f = frameOf(name); if (!f) return; const w = f[3] / RES * k, h = f[4] / RES * k;
    if (!flip) return g.drawImage(sheets[f[0]], f[1], f[2], f[3], f[4], x + f[5] * k, y + f[6] * k, w, h);
    g.translate(x, 0); g.scale(-1, 1); g.drawImage(sheets[f[0]], f[1], f[2], f[3], f[4], f[5] * k, y + f[6] * k, w, h); g.scale(-1, 1); g.translate(-x, 0);
  }
  const blit = (g, s, x, y) => typeof s === 'string' ? put(g, s, x, y) : g.drawImage(s.c, x + s.x, y + s.y, s.w, s.h);
  /** 世界方向 → [圖的方向編號, 是否鏡射]。編號 0 到 4：下、右下、右、右上、上 */
  function facing(dx, dy) { const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)); return a === 4 || a === -4 ? [3, true] : a >= 2 ? [a - 1, true] : a === -3 ? [4, false] : [1 - a, false]; }
  /** 兵種（id 如 ram2，數字是第幾階）或村民（w3v0walk，w 後是時代）；f 為影格，'i' 是站立 */
  function figure(g, id, f, x, y, dx = 1, dy = -1, k = 1) { const [d, m] = facing(dx, dy); put(g, `${id}_${d}_${f}`, x, y, k, m); }
  const sheep = (g, x, y, s = 1, o = {}) => put(g, `sheep${(o.c ? 2 : 0) + (o.eat ? 1 : 0)}_2_0`, x, y, s * 1.3, o.flip);

  /** 圖示：把圖置中塞進正方形畫布 */
  function icon(c, name, size, fill = .94) {
    const id = name + size + fill; c.need = id; const [f, k] = pick(name); if (k) want(k).then(() => c.isConnected && c.need === id && !pick(name)[1] && icon(c, name, size, fill), () => {}); if (!f) return; const key = id + '|' + f.slice(0, 3); if (c.drawn === key) return; c.drawn = key; c.width = c.height = size * DPR; c.getContext('2d').drawImage(thumb(key, f, size, fill), 0, 0);
  }
  /** 圖示第一次要從大圖縮小，手機上很花時間；縮好的存起來，之後開面板直接貼 */
  const thumbs = new Map();
  function thumb(key, f, size, fill) {
    let c = thumbs.get(key); if (c) return c; c = document.createElement('canvas'); c.width = c.height = size * DPR; const g = c.getContext('2d'), k = Math.min(c.width / f[3], c.height / f[4]) * fill;
    g.imageSmoothingQuality = 'high'; g.drawImage(sheets[f[0]], f[1], f[2], f[3], f[4], (c.width - f[3] * k) / 2, (c.height - f[4] * k) / 2, f[3] * k, f[4] * k); if (thumbs.size > 90) thumbs.clear(); thumbs.set(key, c); return c;
  }
  /** 先備好一個圖示；真的有做事才回傳 true。圖還沒下載的不管 */
  function prep(name, size, fill = .94) { const [f, k] = pick(name), key = name + size + fill + '|' + (f && f.slice(0, 3)); if (k || !f || thumbs.has(key)) return false; thumb(key, f, size, fill); return true; }

  /* ---- 地面 ---- */
  let tex = null;
  /** 草地花紋，跟著世界座標縮放 */
  function turf(g) { if (!tex) { tex = g.createPattern(grass, 'repeat'); tex.setTransform(new DOMMatrix().scale(.5)); } return tex; }
  function blob(g, x, y, r, c, a) { g.save(); g.translate(x, y); g.scale(1, .5); const q = g.createRadialGradient(0, 0, 0, 0, 0, r); q.addColorStop(0, `rgba(${c},${a})`); q.addColorStop(1, `rgba(${c},0)`); g.fillStyle = q; g.fillRect(-r, -r, r * 2, r * 2); g.restore(); }
  function cliff(g, a, b, c, h) {
    for (const [p, q, hi, lo] of [[a, b, '#6e5a41', '#3c3024'], [b, c, '#4e3f2f', '#2a211a']]) { const l = g.createLinearGradient(0, b[1], 0, b[1] + h); l.addColorStop(0, hi); l.addColorStop(1, lo); poly(g, [p, q, [q[0], q[1] + h], [p[0], p[1] + h]], l); }
  }
  /** 一群水格：岸邊泥地、淺水、深水由外往內疊 */
  function pond(g, pts, k) {
    for (const [r, c, d] of [[1.62, '#6b5c3c', 0], [1.4, '#4f4a33', 1], [1.26, '#3f5a5a', 2], [1.02, '#335059', 3]]) for (const p of pts) oval(g, p[0], p[1] + d, r * k, r * k / 2, c);
    for (const p of pts) blob(g, p[0], p[1] + 3, k * 1.5, '30,54,66', .28);
    pts.forEach((p, i) => { if (i % 3 === 1) { g.globalAlpha = .35; line(g, [p[0] - k * .5, p[1]], [p[0] + k * .4, p[1]], '#a9bcc0', 1.2); g.globalAlpha = 1; } });
  }
  function townGround(g, n, ts, water) {
    const r = R(ts % 5000 + 7), N = n / 3, Q = (x, y) => P(x / 3, y / 3), cor = [P(0, 0), P(N, 0), P(N, N), P(0, N)]; cliff(g, cor[3], cor[2], cor[1], 46);
    for (let i = 0; i < n * 5; i++) { const k = r() * N, L = r() > .5, p = L ? P(k, N) : P(N, k); g.globalAlpha = .5; oval(g, p[0], p[1] + 8 + r() * 34, 2 + r() * 7, 1.5 + r() * 3, r() > .5 ? '#8a7a62' : '#2e251c'); } g.globalAlpha = 1;
    poly(g, cor, turf(g)); g.save(); poly(g, cor); g.clip();
    for (let i = 0; i < n * n / 4; i++) { const p = P(r() * N, r() * N); blob(g, p[0], p[1], 40 + r() * 120, ['40,52,20', '150,138,84', '96,104,48'][i % 3], .1 + r() * .16); }
    const wet = []; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (water(ts, x, y)) wet.push(Q(x + .5, y + .5)); pond(g, wet, 21);
    const m = Q(n / 2, n / 2); for (let i = 0; i < 90; i++) { const a = r() * 6.283, d = Math.sqrt(r()) * 120; blob(g, m[0] + Math.cos(a) * d, m[1] + Math.sin(a) * d / 2, 24 + r() * 34, r() > .4 ? '118,100,66' : '92,76,48', .3); }
    for (let i = 0; i < n * n * .3; i++) { const x = r() * n, y = r() * n; if (water(ts, x | 0, y | 0) || Math.hypot(x - n / 2, y - n / 2) < 5) continue; const p = Q(x, y); g.globalAlpha = .85; put(g, 'tuft', p[0], p[1], .45 + r() * .5, r() > .5); } g.globalAlpha = 1; g.restore();
  }
  const cache = new Map();
  function canvas(key, b, k, draw) {
    let s = cache.get(key); if (s) return s; const c = document.createElement('canvas'); c.width = Math.ceil((b[2] - b[0]) * k); c.height = Math.ceil((b[3] - b[1]) * k); const g = c.getContext('2d'); g.scale(k, k); g.translate(-b[0], -b[1]); draw(g);
    s = { c, x: b[0], y: b[1], w: c.width / k, h: c.height / k }; if (cache.size > 6) cache.clear(); cache.set(key, s); return s;
  }
  return {
    U, RES, P, R, load, line, oval, poly, put, blit, figure, sheep, icon, prep, turf, blob, cliff, pond,
    ground: (n, ts, water) => canvas('G' + ts, [-n / 3 * U - 4, -4, n / 3 * U + 4, n / 3 * U + 52], 1.8, g => townGround(g, n, ts, water)),
    want, has, race, code, top: name => pick(name)[0]?.[6] ?? -100,
    /** 城鎮建築的圖名；age 決定外觀等級，v 為變化編號，f 為風車影格 */
    build: (k, age, v = 0, f = 0) => k === 'house' ? `house@${age}_${v % [0, 2, 2, 4, 3, 3, 3][age]}` : k === 'mill' ? `mill@${age}_${f}` : k === 'farm' ? `farm@${age}_${v % 3 ? 0 : 1}` : `${k}@${k === 'lab' || k === 'sam' || k === 'shelter' ? 6 : age}`, // 核武時代的三種建築只有一種樣子
    /** 施工階段圖：1 地基、2 牆、3 蓋一半的屋頂；name 是完成圖的名稱。圖還沒下載好時回傳 null */
    stage: (name, n) => { const s = (name.startsWith('house') ? name : name.split('_')[0]) + '#' + n; return frameOf(s) ? s : null; },
    site: s => 'site' + s, scaffold: s => 'scaf' + s, node: (k, v) => k + (k === 'berry' ? v % 3 : v), town: (team, b, r) => `${code(r)}:town${b}${team}`, camp: l => 'camp' + l,
  };
})();
