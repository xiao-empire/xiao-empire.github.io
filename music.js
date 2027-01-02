/* 車羊 Game 配樂。原創曲，由 music-src/orchestra.py 產生（音檔 strings-*.mp3）。
   城鎮輪播主題曲與鋼琴弦樂抒情曲，地圖播出征曲，切換畫面時淡入淡出；瀏覽器規定要先點一下畫面才能出聲。 */
const Music = (() => {
  const SONG = { theme: 112, town: 120, war: 82.5 }, FILE = { theme: 'strings-theme.mp3', town: 'strings-town-c.mp3', war: 'strings-war-2.mp3' }, LIST = { town: ['theme', 'town'], map: ['war'] }; // 曲長（秒）與各畫面的曲目
  const LEAD = .25, MASTER = .4, VOL = .5 * MASTER, FADE = 1.6; // 檔案頭尾各多 0.5 秒循環內容，從中間取循環段就不會有空白；MASTER 是配樂與音效共用的總音量
  const KEY = 'cheyang-music', raw = {}, at = { theme: 0, town: 0, war: 0 }, turn = { town: 0, map: 0 };
  let ctx = null, on = true, want = 'town', cur = null, busy = false, dead = false, woke = 0, seen = 0, stuck = 0, timer = 0;
  try { on = localStorage.getItem(KEY) !== 'off'; } catch { /* 無法讀取就預設開啟 */ }
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const load = k => raw[k] ||= fetch(FILE[k]).then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); }).catch(e => { delete raw[k]; throw e; });
  const pick = () => LIST[want][turn[want] % LIST[want].length];

  function fadeOut() {
    if (!cur) return; const { k, src, gain, t0 } = cur, t = ctx.currentTime; cur = null;
    at[k] = (t - t0) % SONG[k]; gain.gain.cancelScheduledValues(t); gain.gain.setValueAtTime(gain.gain.value, t); gain.gain.linearRampToValueAtTime(0, t + FADE); src.stop(t + FADE + .1);
    src.onended = () => { src.disconnect(); gain.disconnect(); src.buffer = null; };
  }
  /* 同一時間只載入一首：解碼後一首約 40 MB，手機上重複解碼會失敗而沒有聲音 */
  async function start() {
    if (busy || !ctx || !on || cur?.k === pick()) return; busy = true; const c = ctx; let k;
    try {
      k = pick(); const file = await load(k);
      if (cur) { fadeOut(); await wait(FADE * 1000 + 200); }
      const buf = await c.decodeAudioData(file.slice(0));
      if (c === ctx && on && k === pick()) {
        const src = c.createBufferSource(), gain = c.createGain(), t = c.currentTime;
        src.buffer = buf; src.loop = true; src.loopStart = LEAD; src.loopEnd = LEAD + SONG[k]; src.connect(gain).connect(c.destination);
        gain.gain.setValueAtTime(0, t); gain.gain.linearRampToValueAtTime(cine ? 0 : VOL, t + FADE); src.start(t, LEAD + at[k]); cur = { k, src, gain, t0: t - at[k] };
      }
    } catch (e) { console.warn('音樂載入失敗', e); k = null; }
    busy = false; if (k && k !== pick()) start(); // 載入途中換了畫面；失敗則等下次點畫面再試
  }
  function rebuild() { // iPhone 來電、鎖定或切換 App 後，音訊有時不會恢復，只能整個重開
    if (cur) { at[cur.k] = (ctx.currentTime - cur.t0) % SONG[cur.k]; cur = null; }
    ctx?.close?.().catch(() => {}); ctx = null; dead = false; stuck = 0; live.clear();
  }
  setInterval(() => {
    if (!ctx || document.hidden) { stuck = 0; return; }
    const now = ctx.currentTime, moving = ctx.state === 'running' && now > seen; seen = now;
    stuck = moving || !on ? 0 : stuck + 1; if (stuck > 3) dead = true; // 兩秒沒有前進，下次點畫面時重開
    if (moving) dead = false;
    if (cur && cur.k === pick() && LIST[want].length > 1 && now - cur.t0 >= SONG[cur.k] - FADE) { turn[want]++; at[pick()] = 0; start(); } // 播完換下一首
  }, 500);
  function wake() {
    if (!on || document.hidden) return;
    if (dead || (!cur && !busy)) woke = Date.now();
    if (dead) rebuild();
    if (!ctx) { const C = window.AudioContext || window.webkitAudioContext; if (!C) return; ctx = new C(); seen = 0; }
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
    if (!cur) start();
  }
  for (const e of ['touchend', 'click', 'keydown']) addEventListener(e, wake, true);
  document.addEventListener('visibilitychange', () => { if (!ctx) return; if (document.hidden) ctx.suspend().catch(() => {}); else if (on) ctx.resume().catch(() => {}); });
  /* 打鬥音效：疊在配樂上面播，不碰配樂的音量與進度。at 是從第幾秒開始（途中才切到地圖就接著演），回傳停止用的函式 */
  const clips = {}, live = new Set();
  const clip = (c, f) => clips[f] ||= fetch(f + '.mp3').then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); }).then(b => c.decodeAudioData(b)).catch(e => { delete clips[f]; throw e; });
  function effect(f, vol, at) {
    if (!on || !ctx || ctx.state !== 'running' || live.size > 2) return null; const c = ctx, t0 = performance.now(), me = {}; let src = null, gain = null; live.add(me);
    const over = () => live.delete(me);
    clip(c, f).then(buf => {
      const from = at + (performance.now() - t0) / 1000; if (!live.has(me) || !on || from > buf.duration - .3) return over();
      src = c.createBufferSource(); gain = c.createGain(); src.buffer = buf; src.playbackRate.value = .95 + Math.random() * .1; src.connect(gain).connect(c.destination);
      gain.gain.setValueAtTime(0, c.currentTime); gain.gain.linearRampToValueAtTime(vol * MASTER, c.currentTime + .04); src.onended = over; src.start(0, from);
    }).catch(over);
    return () => { if (!live.has(me)) return; over(); if (!src) return; const t = c.currentTime; gain.gain.cancelScheduledValues(t); gain.gain.setValueAtTime(gain.gain.value, t); gain.gain.linearRampToValueAtTime(0, t + .25); src.stop(t + .3); };
  }
  /* 選種族的影片：旁白與背景聲音混在同一個檔，照影片的時間播；播的時候配樂先淡出，離開再回來。now 回傳影片目前秒數，小於 0 表示已經停了 */
  let cine = null;
  const duck = q => { if (!cur) return; const t = ctx.currentTime, g = cur.gain.gain; g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(q ? 0 : VOL, t + (q ? .5 : FADE)); };
  function film(f, now) {
    if (cine?.src) { const { src, gain } = cine, t = ctx.currentTime; gain.gain.setValueAtTime(gain.gain.value, t); gain.gain.linearRampToValueAtTime(0, t + .2); src.stop(t + .25); }
    const was = cine; cine = null; if (!f) { if (was) duck(false); for (const k in clips) if (k.startsWith('film-')) delete clips[k]; return; }
    const me = cine = {}, c = ctx; if (!on || !c) return; duck(true);
    clip(c, f).then(buf => {
      const from = now(); if (cine !== me || !on || c !== ctx || from < 0 || from > buf.duration - .3) return;
      const src = me.src = c.createBufferSource(), gain = me.gain = c.createGain(), t = c.currentTime; src.buffer = buf; src.connect(gain).connect(c.destination); gain.gain.setValueAtTime(0, t); gain.gain.linearRampToValueAtTime(.8, t + .08); src.start(t, from); src.onended = () => { if (me.src === src) me.src = null; };
    }).catch(() => { if (cine === me) duck(false); });
  }
  return {
    effect, film,
    get on() { return on; },
    get state() { return { ctx: ctx?.state, song: cur?.k, level: cur?.gain.gain.value, effects: live.size }; },
    scene(k) { if (k === want) return; want = k; clearTimeout(timer); timer = setTimeout(start, 700); }, // 只是瞄一眼地圖就不換歌
    toggle() {
      if (on && Date.now() - woke < 600) return on; // 開著卻沒聲音時，這一下已經讓音樂重新播放，不當成關閉
      on = !on; try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* 不能儲存時只在這次有效 */ }
      if (on) wake(); else if (ctx) fadeOut(); return on;
    },
  };
})();
