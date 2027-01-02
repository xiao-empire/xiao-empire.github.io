/* 車羊 Game 介面。單機模式在瀏覽器裡跑 Engine；線上模式只向伺服器要資料、送指令。 */
{
  const E = Engine, A = Art, $ = id => document.getElementById(id), online = document.documentElement.dataset.mode === 'online';
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
  const fmt = n => { n = Math.floor(n); return n >= 100000 ? (n / 10000).toFixed(1) + '萬' : String(n); };
  const clock = ms => { let s = Math.max(0, Math.ceil(ms / 1000)); if (s >= 86400) { const h = Math.floor(s / 3600); return `${Math.floor(h / 24)} 天${h % 24 ? ` ${h % 24} 時` : ''}`; } const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; s %= 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0'); };
  const ico = r => `<svg aria-hidden="true"><use href="#i-${r}"/></svg>`;
  let W = null, V = null, age = 0, skew = 0, scene = 'town', panel = null, kind = 'raid', target = null, place = null, picks = [], war = 'map'; // war：戰鬥裡上次看的是地圖還是附近玩家
  const now = () => Date.now() + skew;
  const clockNow = () => Date.now() + (W && W.off || 0); // 單機的遊戲時間；off 是快轉過的毫秒數，跟著存檔走
  const stock = r => { const v = V.v; return Math.max(0, Math.min(Math.max(V.cap, v.r[r]), v.r[r] + V.rate[r] * Math.max(0, now() - v.at) / 60000)); };

  function toast(msg) { if (!msg) return; const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 2200); }

  /* ================= 連線 ================= */
  const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { /* 無法儲存時仍可玩 */ } } };
  let token = store.get('cheyang-token'), cloud = null, cloudRead = false, cloudBusy = false;
  const KEY = 'cheyang-save-1';
  async function api(path, body) {
    const r = await fetch('/api/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (token || '') }, body: JSON.stringify(body || {}) });
    const j = await r.json(); if (r.status === 401 && V) { token = null; store.set('cheyang-token', ''); location.reload(); } return j;
  }
  const lookHome = () => { const p = A.P(V.v.x, V.v.y); cam.map.x = p[0]; cam.map.y = p[1]; };
  /** 戰報記下發生時的真實時刻，之後加速或快轉都不再變動 */
  function stamp() { let last = 0; for (const r of [...W.rep.me].reverse()) { r.at = r.at || Math.max(last, W.seen || 0, Math.min(Date.now(), r.t - (W.off || 0))); last = r.at; } for (const l of Object.values(W.mail?.me || {})) for (const m of l) m.at ||= Math.min(Date.now(), m.t - (W.off || 0)); W.seen = Date.now(); }
  let lastBoom = -1, heard = new Set(); const blasts = [];
  /** 新的核彈：來襲跳出全螢幕警報，命中時留下爆炸畫面 */
  function sky(v, first) {
    const inc = v.nukes.filter(n => n.foe), next = inc.find(n => !heard.has(n.id)); if (next) { inc.forEach(n => heard.add(n.id)); alarm(v, next); } if (!inc.length) $('siren').hidden = true;
    const top = v.booms.reduce((n, b) => Math.max(n, b.id), 0); if (!first) for (const b of v.booms) if (b.id > lastBoom) { blasts.push({ ...b, at: performance.now() + 60, home: b.to === v.v.id && !b.miss }); if (b.to === v.v.id && !b.miss) flash(); } lastBoom = Math.max(lastBoom, top);
  }
  function flash() { const e = $('flash'); e.classList.remove('on'); if (calm) return; void e.offsetWidth; e.classList.add('on'); }
  function alarm(v, n) {
    const o = v.map.find(q => q.id === n.from), s = Math.round((v.arsenal ? v.arsenal.shield : 0) * 100), out = Math.round((1 - (v.arsenal ? v.arsenal.cover : 1)) * 100);
    $('siren').innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${TREFOIL}</svg><h2 id="sirenT">核彈來襲</h2><p>${o ? `${esc(o.name)} (${o.x},${o.y}) ` : '敵人'}朝你發射了核彈</p><div class="tick" data-end="${n.end}">${clock(n.end - v.now)}</div><p>${s ? `防空飛彈有 ${s}% 機率攔下來。` : '你沒有防空飛彈。'}${out ? `避難所能減少 ${out}% 傷亡。` : ''}命中前飛走就能避開。</p><button class="go" data-do="flee">去付資源飛走</button><button class="link" data-do="calmdown">知道了</button>`;
    $('siren').hidden = false;
  }
  let viewAt = 0, lastMail = 0, lastWar = 0, lastRep = 0; // 看過的最後一則戰報；本機的戰報清單是同一個陣列，不能拿前後兩份來比
  let hailed = false; // 獲勝畫面只自動打開一次
  function setView(v) { if (!v) return; if (W) stamp(); const age0 = age, fresh = age ? v.rep.filter(r => r.id > lastRep) : []; lastRep = v.rep.reduce((n, r) => Math.max(n, r.id), 0); const up = age && v.v.age > age, crowned = age && v.goal.won && !V.goal.won, flew = age && fresh.some(r => r.fly); if (fresh.length) clash(V, fresh, v.now); const wars = v.war.filter(r => r.id > lastWar); lastWar = v.war.reduce((n, r) => Math.max(n, r.id), 0); if (age && wars.length && Date.now() - viewAt < 5e3) clash(V, wars.map(r => ({ ...r, type: 'far' })), 0); viewAt = Date.now(); const post = Object.entries(v.mail).flatMap(([id, l]) => l.filter(m => m.fresh && m.id > lastMail).map(m => ({ ...m, id: +m.id, from: id }))), chat = panel && panel.t === 'report' ? panel.to : ''; lastMail = Object.values(v.mail).flat().reduce((n, m) => Math.max(n, m.id), lastMail); V = v; age = v.v.age; if ((up || crowned) && acct) { pushAt = 0; touched = true; } if (up) toast(`進入${E.AGES[age]}，獎勵已入庫`); if (age && post.length) { if (post.some(m => m.from === chat)) setTimeout(() => send({ type: 'open', to: chat }), 0); const q = post.filter(m => m.from !== chat).pop(), o = q && v.map.find(o => o.id === q.from); if (o && viewAt - born > 5e3) toast(`${o.name}寄來一封信`); } if (fresh.some(r => r.zone)) { toast(v.stage ? '晉級成功，城鎮搬到中圈了' : `晉級成功，城鎮搬到正中央了${v.goal.flags < v.goal.of ? `，王旗還差 ${v.goal.of - v.goal.flags} 面` : ''}`); lookHome(); } ousted(); if (flew) { toast('主堡耐久歸零，城鎮飛走了，保護半天'); lookHome(); } if (crowned) toast('守住王座之丘，稱霸天下！'); if (v.goal.hail && !hailed) { hailed = true; setTimeout(() => { show({ t: 'goal' }); send({ type: 'hail' }); }, 0); } skew = v.now - Date.now(); sky(v, !age0); if (age0 && fresh.length) { const b = fresh.find(r => r.type === 'nuke' && !r.siren); if (b) toast(b.army ? '核彈命中大軍' : b.miss === 'shot' ? b.foe ? '防空飛彈攔下了核彈' : '核彈被攔截了' : b.miss ? b.foe ? '核彈落空，你們已經離開了' : '核彈落空，對方飛走了' : b.foe ? '城鎮被核彈擊中' : `核彈命中${b.to}`); } refresh(); }
  async function send(a) {
    let r;
    if (online) { try { r = await api('act', a); } catch { r = { ok: false, msg: '連線中斷，請再試一次' }; } if (r.view) setView(r.view); }
    else { if (chasing) return false; if (behind(W)) await chase(W); E.tick(W, clockNow()); r = E.act(W, 'me', a); setView(E.view(W, 'me')); saveSoon(); }
    toast(r.msg); return r.ok;
  }
  let lastSave = 0;
  function save(toCloud) {
    if (!W) return; W.saved = Date.now(); const s = JSON.stringify(W); store.set(KEY, s); if (toCloud) push();
    if (cloud && cloudRead && !cloudBusy && (toCloud || Date.now() - lastSave > 60000)) { lastSave = Date.now(); cloudBusy = true; cloud.set({ at: W.now, s }).catch(() => {}).finally(() => { cloudBusy = false; }); }
  }
  /** 下指令後稍等再存，畫面先反應；離開頁面時一定存 */
  function saveSoon() { didAct(); clearTimeout(saveSoon.t); saveSoon.t = setTimeout(save, 250); }
  const parse = s => { try { const w = JSON.parse(s); if (!w || !w.p || !w.p.me) return null; if (w.ver === 1) { const n = E.migrate(w, Date.now()); n.moved = 1; return n; } return w.ver === 2 ? E.rename(w) : null; } catch { return null; } };
  /* 存檔壓縮成一串文字，雲端存檔用。XE1 有壓縮，XE0 是舊瀏覽器沒有壓縮功能時用的 */
  const pipe = async (bytes, by) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(by)).arrayBuffer());
  async function pack(w) {
    let b = new TextEncoder().encode(JSON.stringify(w)), v = 'XE0.'; if (window.CompressionStream) { b = await pipe(b, new CompressionStream('gzip')); v = 'XE1.'; }
    let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return v + btoa(s) + '.' + b.length; // 最後是長度，複製不完整時看得出來
  }
  /** 讀回壓縮的存檔；讀不出來就丟出給玩家看的原因。標籤符號一律去掉 */
  async function unpack(code) {
    const m = String(code).replace(/\s+/g, '').match(/XE([01])\.([A-Za-z0-9+/=]+)(?:\.(\d+))?/); if (!m) throw '雲端的進度讀不出來，請稍後再試'; if (!m[3]) throw '雲端的進度讀不出來，請稍後再試';
    let w = null; try { let b = Uint8Array.from(atob(m[2]), c => c.charCodeAt(0)); if (b.length !== +m[3]) throw 0; if (m[1] === '1') { if (!window.DecompressionStream) throw 1; b = await pipe(b, new DecompressionStream('gzip')); } w = JSON.parse(new TextDecoder().decode(b), (k, v) => typeof v === 'string' ? v.replace(/[<>]/g, '') : v); w = parse(JSON.stringify(w)); if (w) E.view(JSON.parse(JSON.stringify(w)), 'me'); } catch (e) { throw e === 1 ? '這個瀏覽器太舊，請更新後再試' : '雲端的進度讀不出來，請稍後再試'; }
    if (!w) throw '雲端的進度讀不出來，請稍後再試'; return w;
  }
  const gist = w => { const p = w.p.me, v = w.v[p.v]; return `${esc(v.name)}，${E.AGES[v.age]}，第 ${Math.floor((w.now - p.born) / 864e5) + 1} 天，王旗 ${Object.keys(p.flags || {}).length} 面`; };
  /* 雲端存檔（只有獨立網站有）：一定要有帳號才能玩。每個動作先存在手機；離開、升級時代、獲勝時立刻存雲端，平常有動作每分鐘最多一次、沒動作 10 分鐘一次（免費方案每天只能寫 2 萬次）。換裝置玩過時不直接蓋掉，請玩家選 */
  const acct = !online && window.CLOUD && window.Cloud ? window.Cloud(window.CLOUD) : null; let fork = null, pushAt = 0, pushing = null, skyBad = false, acctBusy = false, skyRead = false, touched = false, bad = 0, warm = null, sent = false; // warm：做完動作就先壓縮好的存檔，網頁突然關掉時來得及送； touched：上次存雲端之後玩家做過動作；bad：連續存失敗幾次；fork：兩份進度不同，等玩家選
  const redraw = () => { if (panel && (panel.t === 'acct' || panel.t === 'fork' || panel.t === 'setup')) drawPanel(true); };
  const mineNow = () => W || saved, dirty = () => { const w = mineNow(); return !!w && (w.saved || w.now) - acct.sync > 120000; };
  function push() { if (!acct || !acct.name || fork || !W || acctBusy || skyRead) return; if (pushing) return touched ? pushing.then(() => push()) : pushing; return pushing = (async () => { pushAt = Date.now(); touched = sent = false; try { const at = W.saved, s = await pack(W); sent = true; const ok = await acct.put(s, at); skyBad = false; bad = 0; if (!ok) { await meet(true); touched = true; } } catch { skyBad = touched = true; bad++; } finally { pushing = null; } })(); }
  /** 玩家做了動作：0.4 秒後先壓縮一份備著 */
  function didAct() { touched = true; if (!acct || !acct.name) return; clearTimeout(didAct.t); didAct.t = setTimeout(async () => { if (!W) return; save(); const at = W.saved, s = await pack(W); warm = { at, s }; }, 400); }
  /** 網頁正要關掉，來不及重新壓縮時，改送備好的那一份 */
  function lastWord() { if (acct && acct.name && !fork && pushing && !sent && warm && warm.at > acct.sync) acct.put(warm.s, warm.at).catch(() => {}); }
  /** 讀雲端進度，決定用哪一份。changed：這台裝置有還沒存上去的進度；asked：剛登入，兩份都在就一定要問 */
  async function meet(changed, asked) {
    const r = await acct.load(); skyBad = false; if (!r) { acct.saw(null, 0); blank = !mineNow(); return; } blank = false; const w = mineNow();
    if (w && !asked && (r.at === acct.seen || r.mine)) { acct.saw(r.at); return; }
    const c = await unpack(r.s);
    if (w && asked) { const same = w.seed === c.seed && w.born === c.born; if (same && (w.saved || w.now) > (c.saved || c.now)) { acct.saw(r.at, 0); return; } if (!same) shelve(w); }
    else if (w && changed) { fork = { w: c, at: r.at }; if (W) show({ t: 'fork' }); else startForm(); return; }
    acct.saw(r.at, c.saved || c.now); if (W) await adopt(c); else { saved = c; startForm(); }
  }
  async function adopt(w) { await chasing; warm = null; $('out').hidden = true; delete $('out').dataset.t; saved = w; panel = null; actors.clear(); troops.clear(); await play(w); drawPanel(true); }
  const acctHTML = () => `<label class="f">帳號名稱<input id="acN" maxlength="12" autocomplete="username" autocapitalize="off" spellcheck="false"></label><label class="f">密碼（新帳號至少 8 個字）<input id="acP" type="password" autocomplete="current-password"></label><p id="acE" role="alert"></p><button class="go" type="button" data-do="acctGo:login">登入</button><button class="go alt" type="button" data-do="acctGo:join">建立新帳號</button><div class="safe"><b>帳號安全說明</b><p>密碼由 Google 的 Firebase Authentication 驗證與保管，以加密連線傳送，並經不可逆的雜湊處理後儲存。遊戲開發者無法查看你的密碼。</p><p>本遊戲不蒐集信箱、電話或真實姓名，因此忘記密碼時無法找回，請妥善保存，並避免與其他網站共用密碼。</p></div>`;
  const forkHTML = () => `<div class="eff"><span><b>雲端的進度</b><br>${gist(fork.w)}<br>${lastPlay(fork.w)}</span></div><button class="go" type="button" data-do="takeSave:cloud">用雲端的</button><div class="eff"><span><b>這台裝置的進度</b><br>${gist(mineNow())}<br>${lastPlay(mineNow())}</span></div><button class="go alt" type="button" data-do="takeSave:here">用這台的</button><p class="sub">沒選的那一份會被取代，無法復原。</p>`;
  const lastPlay = w => { const d = Date.now() - (w.saved || w.now); return `最後遊玩：${d < 9e4 ? '剛剛' : ago(d)}`; };
  const skyState = () => fork ? '有兩份進度，請選一份' : skyBad ? '暫時連不上，先存在這台裝置' : acct.sync ? `上次存到雲端：${Date.now() - acct.sync < 90000 ? '剛剛' : ago(Date.now() - acct.sync) }` : '正在存到雲端';
  /** 進度沒存上雲端：連續兩次存失敗（登入失效另有「進度未保存」）。畫面左上角一直提醒，按了去處理 */
  const unsafe = () => !acct || !acct.name || !W || fork ? '' : bad > 1 ? '網路不佳' : '';
  const ago = ms => ms < 36e5 ? `${Math.round(ms / 6e4)} 分鐘前` : ms < 864e5 ? `${Math.round(ms / 36e5)} 小時前` : `${Math.round(ms / 864e5)} 天前`;
  function acctForm() { const f = $('join'); f.innerHTML = '<p>登入帳號，進度才不會消失。第一次玩請填好名稱和密碼，再按「建立新帳號」。</p>' + acctHTML(); f.onsubmit = e => { e.preventDefault(); DO.acctGo('login'); }; }
  if (acct) { setInterval(() => { if (W && !document.hidden && Date.now() - pushAt >= (bad ? Math.min(bad * 30000, 300000) : touched ? 60000 : 600000)) push(); }, 1000);
    let hid = 0; document.addEventListener('visibilitychange', async () => { if (document.hidden) { hid = Date.now(); return; } if (!acct.name || fork || skyRead || Date.now() - hid < 30000) return; const d = dirty(); skyRead = true; try { await pushing; await meet(d); } catch { skyBad = true; } finally { skyRead = false; } }); }
  /* 更新（只有獨立網站有 window.BUILD）。version.json：v 版本、at 上線時刻、force 最近一次強制更新的時刻。
     強制下線更新：公告倒數 30 秒，存檔後回到首頁。即時更新：等玩家停手時存檔換新版，直接回到遊戲 */
  let newer = '', must = false, renewing = false, lastHand = Date.now(); const TRIED = { get() { try { return JSON.parse(sessionStorage.getItem('xe-build')) || {}; } catch { return {}; } }, set(o) { try { sessionStorage.setItem('xe-build', JSON.stringify(o)); return true; } catch { return false; } } };
  async function fresher() {
    if (renewing) return; try { const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' }), j = await r.json(), t = Date.parse(r.headers.get('date')) || Date.now(), did = TRIED.get();
      if (j.v === window.BUILD.v || t - j.at < 90000 || did.v === j.v && Date.now() - did.t < 180000) { newer = ''; return; } // 剛上線先等各地主機換好；同一版剛試過就先別再試
      newer = j.v; must = j.force > window.BUILD.at; if (must) halt(); } catch { /* 沒網路就下次再查 */ }
  }
  /** 存好再換新版；back 為真時換完直接回到遊戲 */
  async function renew(back) {
    if (!newer || renewing) return; renewing = true; if (W) { save(); if (acct && acct.name && !fork) await Promise.race([push(), new Promise(r => setTimeout(r, 5000))]); save(); }
    if (!TRIED.set({ v: newer, t: Date.now(), done: must ? 'must' : back && W ? 'back' : '', scene, cam: JSON.stringify(cam) })) { renewing = false; return; } location.reload();
  }
  function halt() {
    if (!W) return renew(); if ($('halt')) return; const e = document.createElement('div'); e.id = 'halt'; e.setAttribute('role', 'alertdialog'); e.setAttribute('aria-labelledby', 'haltT');
    e.innerHTML = `<h2 id="haltT">遊戲更新</h2><p>有重要更新，需要先離開遊戲。進度會自動存好，更新後從首頁繼續。</p><div class="tick">30</div><button class="go">現在更新</button>`; document.body.append(e); save(true);
    let n = 30; const go = () => { clearInterval(t); e.querySelector('.go').disabled = true; e.querySelector('.go').textContent = '存檔中'; renew(); }, t = setInterval(() => { e.querySelector('.tick').textContent = Math.max(0, --n); if (n <= 0) go(); }, 1000); e.querySelector('.go').onclick = go;
  }
  if (window.BUILD) {
    for (const k of ['pointerdown', 'keydown', 'input', 'wheel']) document.addEventListener(k, () => { lastHand = Date.now(); }, { capture: true, passive: true });
    setInterval(() => { if (!document.hidden) fresher(); }, 60000);
    setInterval(() => { if (newer && !must && !document.hidden && !fork && !place && !picks.length && !acctBusy && !/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName || '') && Date.now() - lastHand > (panel ? 60000 : 20000)) renew(true); }, 2000);
    let gone = 0; document.addEventListener('visibilitychange', async () => { if (document.hidden) { gone = Date.now(); return; } if (Date.now() - gone < 30000) return; await fresher(); if (newer && !must) renew(true); });
  }
  /* 離開超過一小時再回來，要補算的事很多：分段算並顯示進度，畫面才不會卡住 */
  let chasing = null; const behind = w => !w.over && Date.now() + (w.off || 0) - w.now > 36e5;
  function chase(w) {
    return chasing ||= (async () => {
      const from = w.now, e = document.createElement('div'); e.id = 'wait'; e.setAttribute('role', 'status'); e.innerHTML = '<h2>歡迎回來</h2><p>正在整理你離開期間發生的事</p><i><u></u></i><b>0%</b>'; document.body.append(e);
      try { for (;;) { await new Promise(r => setTimeout(r, 16)); const to = Date.now() + (w.off || 0), done = E.chase(w, to, 60), k = Math.min(100, Math.floor((w.now - from) / Math.max(1, to - from) * 100)); e.querySelector('u').style.width = k + '%'; e.querySelector('b').textContent = k + '%'; if (done) return; } } finally { e.remove(); chasing = null; }
    })();
  }
  async function play(w) {
    const from = w.now; if (behind(w)) { if (chasing) return; V = null; W = w; await chase(w); if (W !== w) return; } enter(w, from);
  }
  function enter(w, from) {
    W = w; age = 0; lastBoom = -1; heard = new Set(); const t = clockNow(), away = t - from > 600000 ? from : 0;
    E.tick(W, t); begin(E.view(W, 'me')); if (away) { const hit = V.rep.filter(r => r.type === 'def' && r.t > away); toast(hit.length ? `離線期間被攻擊 ${hit.length} 次，守住 ${hit.filter(r => r.win).length} 次${V.rep.some(r => r.fly && r.t > away) ? '，主堡耐久歸零，城鎮已飛到新位置' : ''}` : '離線期間村莊平安'); } if (W.nuked) { delete W.nuked; toast('新增核武時代：蓋好核能研究所就能從現代時代升級，中圈也多了鈾礦營地'); } if (W.brisk) { delete W.brisk; delete W.sooner; toast('遊戲速度變成 2 倍：所有時間減半，你的進度保留'); } if (W.sooner) { delete W.sooner; toast(`開放日提前：中圈第 ${E.openDay(1)} 天，正中央第 ${E.openDay(0)} 天。這次不會淘汰你`); } if (W.redrawn) { delete W.redrawn; toast(`地圖變大並重新分區：外圈先開放，第 ${E.openDay(1)} 天前 30 名晉級中圈，第 ${E.openDay(0)} 天前 10 名進正中央`); } if (W.unwalled) { toast(`城牆已取消：拆掉 ${W.unwalled} 段，資源全數退回`); delete W.unwalled; } if (W.gifted) { delete W.gifted; toast('補發時代升級獎勵，明細在戰報'); } if (W.shrunk) { delete W.shrunk; toast('數值已縮小：資源、費用與戰力一起換算好了'); } if (W.widened) { delete W.widened; toast('城鎮變大了：四周多出空地與資源，原有建築都在中央'); } if (W.joined) { toast(`多了 ${W.joined} 個電腦村莊，地圖也放大了，所有村莊的位置重新安排${W.ninth ? '，新增第九位領主' : ''}`); delete W.joined; delete W.ninth; } if (W.hurried) { delete W.hurried; toast('整局變短了：建造、研究、行軍與採集都變快，你的進度保留'); } if (W.slowed) { delete W.slowed; show({ t: 'goal' }); toast('新增九位領主與王座之戰'); } if (W.moved) { delete W.moved; toast('城鎮已改版：資源、部隊與村民都帶過來了'); } save();
  }
  let born = 0;
  function begin(v) { born = Date.now(); $('start').hidden = true; $('hud').hidden = false; setView(v); center(); if (aim) { aim = null; coach(); } setTimeout(function tell() { if (due || swept || $('toast').classList.contains('on')) return setTimeout(tell, 1000); if (V && notices() && !(panel && panel.to === 'post')) toast('收到更新公告，在「訊息」的「信件」裡'); }, 3000); }

  /** 首頁輪播：六個時代隨機排，每 5 秒換一張；記住最近三次打開時的第一張，這次不從它們開始。下一張下載好才換，進遊戲後停止 */
  function slides() {
    const N = E.AGES.length - 1, box = $('show'), el = [], load = n => el[n] ||= new Promise(ok => { const im = new Image(), i = document.createElement('i'); im.onload = () => { i.style.backgroundImage = `url(hero-${n}.webp)`; box.append(i); setTimeout(() => ok(i), 60); }; im.onerror = () => ok(null); im.src = `hero-${n}.webp`; });
    const KEY = 'cheyang-show', mix = () => { const a = Array.from({ length: N }, (_, k) => k + 1); for (let i = N - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    let seen = []; try { seen = (localStorage.getItem(KEY) || '').split(',').map(Number).filter(Boolean); } catch { /* 不能儲存時就純隨機 */ }
    const row = mix(), first = row.findIndex(n => !seen.includes(n)); row.unshift(...row.splice(first, 1)); try { localStorage.setItem(KEY, [row[0], ...seen].slice(0, 3).join()); } catch { /* 同上 */ }
    let on = null; const turn = async n => {
      const next = row[(row.indexOf(n) + 1) % N], i = await load(n); if ($('start').hidden) return setTimeout(turn, 2000, n);
      if (i) { if (on) on.classList.remove('on'); (on = i).classList.add('on'); $('era').innerHTML = `${E.AGES[n]}<span>${Array.from({ length: N }, (_, k) => `<u class="${k + 1 === n ? 'on' : ''}"></u>`).join('')}</span>`; load(next); }
      setTimeout(turn, i ? 5000 : 1000, next);
    }; turn(row[0]);
  }
  let saved = null, sure = false, joining = '', blank = false, noSky = false; // blank：這個帳號的雲端沒有進度；noSky：這台沒有進度，雲端又讀不到，先不讓玩家開新局； sure：首頁按了拿回上一局，等玩家確認
  /* 開新局前把舊的那一局留在這台裝置，按錯了可以拿回來 */
  const LAST = 'cheyang-save-last', lastGame = () => parse(store.get(LAST)), shelve = w => { if (w && !w.over) store.set(LAST, JSON.stringify(w)); };
  const signRow = () => !acct ? '' : acct.name ? `<p class="sub">帳號：${esc(acct.name)}</p>` : '';
  /* ---------- 種族：開場故事與選族 ---------- */
  const pct = k => Math.round(Math.abs(k - 1) * 100), arrow = up => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${up ? 'M12 2 3 11h5v10h8V11h5z' : 'M12 22 3 13h5V3h8v10h5z'}" fill="${up ? '#3f6b2a' : '#a3271b'}"/></svg>`;
  /** 種族的優點與弱點，全部從 RACES 的數字產生 */
  function traits(id) {
    const q = E.RACES[id], f = q.foot, m = q.mount, up = [], down = [], put = (k, better, worse) => { if (k && k !== 1) (k > 1 ? up : down).push((k > 1 ? better : worse) + ` ${pct(k)}%`); };
    const same = k => (f[k] || 1) === (m[k] || 1), both = (k, a, b) => { if (same(k)) put(f[k], a, b); else { put(f[k], '步兵' + a, '步兵' + b); put(m[k], '騎兵' + a, '騎兵' + b); } }, flip = (k, a, b) => { const t = same(k) ? '' : '騎兵', x = m[k]; if (x && x !== 1) (x < 1 ? up : down).push(t + (x < 1 ? a : b) + ` ${pct(x)}%`); };
    both('atk', '攻擊多', '攻擊少'); both('def', '防禦多', '防禦少'); both('sp', '速度快', '速度慢'); flip('time', '練兵快', '練兵慢'); both('haul', '每次搶奪多載', '每次搶奪少載'); flip('eat', '吃糧少', '吃糧多'); if (q.fx.study) (q.fx.study > 0 ? up : down).push(q.fx.study > 0 ? `研究快 ${Math.round(q.fx.study * 100)}%` : `研究時間多 ${Math.round((1 / (1 + q.fx.study) - 1) * 100)}%`);
    const perks = []; if (q.spoil) perks.push(`攻打搶到的糧食是 ${q.spoil} 倍`); if (q.home) perks.push(`打完仗，回程時間${q.home === .5 ? '減半' : `少 ${pct(q.home)}%`}`); if (q.take) perks.push(`打贏時，對方損失的兵有 ${Math.round(q.take * 100)}% 投降加入你${q.over ? `，人口最多可超過上限 ${Math.round(q.over * 100 - 100)}%` : ""}`); if (q.hunt) perks.push(`打狼拿到的資源是 ${q.hunt} 倍`); if (q.spree) perks.push(`連續打贏村莊，每場攻擊多 ${Math.round(q.spree * 100)}%，最多 ${Math.round(q.spree * E.SPREE * 100)}%，打輸歸零`); if (q.rout) perks.push(`打輸時，騎兵有 ${Math.round(q.rout * 100)}% 逃回來`); if (q.shell) perks.push(`守城時，死傷的兵${q.shell === .5 ? '減半' : `少 ${pct(q.shell)}%`}`);
    return { res: `練兵多用${E.RES_NAME[q.res]}`, up: up.join('，'), down: down.join('，'), perks };
  }
  const badge = (id, n = 20) => id ? `<img class="bdg" src="race-${id}.webp" width="${n}" height="${n}" alt="${E.RACES[id].name}">` : '';
  const traitHTML = id => { const t = traits(id); return `<div class="tr">${ico(E.RACES[id].res)}<span>${t.res}</span></div>${t.perks.map(x => `<div class="tr pk1"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 3 6.500 7 .9-5.200 4.900 1.400 7L12 17.800 5.800 21.300l1.400-7L2 9.400l7-.9z" fill="#b57a12"/></svg><span><b>${x}</b></span></div>`).join('')}<div class="tr">${arrow(1)}<span>${t.up}</span></div><div class="tr">${arrow(0)}<span>${t.down}</span></div>`; };
  const RAW = E.UIDS.filter(u => !E.UNIT[u].scout), bill = c => E.RES.map((r, i) => c[i] ? `<span>${ico(r)}${c[i]}</span>` : '').join('');
  /** 某一族各兵種的造價 */
  const priceHTML = id => `<div class="price">${RAW.map(u => `<b>${E.UNIT[u].name}</b><span class="cost">${bill(E.costOf({ race: id }, u))}</span>`).join('')}</div>`;
  /** 先看開場故事，再選種族；選好才呼叫 done(種族代號)，返回就回到取名 */
  function chooseRace(done, late) { // late：舊存檔補選，可以稍後再選
    const e = document.createElement('section'); e.id = 'race'; e.setAttribute('aria-label', '選擇種族'); document.body.append(e); let on = E.TRIBES[1], price = false; for (const k of E.TRIBES) for (const f of [`race-${k}.webp`, `race-${k}-scene.webp`]) new Image().src = f;
    const LATE1 = late ? '<p class="fr">你的進度全部保留。免費選一次，選好後不能再換。</p>' : ''; const bye = () => { tape?.pause(); tape = null; Music.film(null); for (const k in reel) reel[k].then(u => u.startsWith('blob:') && URL.revokeObjectURL(u)); e.remove(); removeEventListener('keydown', esc1); }, esc1 = x => { if (x.key === 'Escape') bye(); }; addEventListener('keydown', esc1);
    const X = '<button class="bk" aria-label="返回"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4 7 12l8 8" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg></button>';
    const tale = () => { e.innerHTML = `${X}<div class="sky low" style="background-image:url(race-throne.webp)"></div><div class="tx"><p>某一夜，天空裂開，三個時代落在同一片大地上。</p><p>維京人的長船擱淺在草原，羅馬軍團找不到回羅馬的路，蒙古騎兵追著獵物，追進了陌生的山谷。</p><p>大地中央有一座無主的王座，石上刻著：</p><b>「三個時代，只能留下一個。」</b>${LATE1}</div><button class="go">選擇種族</button>`; e.querySelector('.bk').onclick = bye; e.querySelector('.go').onclick = pick; e.querySelector('.go').focus({ preventScroll: true }); };
    /* 三族的影片：整支抓下來再播，有些主機不支援分段讀取，iPhone 會播不出來。還沒抓到時先看開頭靜圖 */
    const FILM = ['viking', 'rome', 'mongol'], reel = {}, film = k => reel[k] ||= fetch(`film-${k}.mp4`).then(r => { if (!r.ok) throw 0; return r.blob(); }).then(b => URL.createObjectURL(new Blob([b], { type: 'video/mp4' }))).catch(() => `film-${k}.mp4`), told = {}; SAY = { // 英文旁白的中文字幕：[開始秒, 結束秒, 字]
      mongol: [[.5, 4.9, '草原上，馬蹄如雷'], [5.6, 9, '從蒙古高原一路向西'], [9, 12.700, '鐵騎橫跨歐亞大陸，直抵東歐'], [13, 17.900, '史上疆域最遼闊的陸上帝國']],
      viking: [[.5, 4.9, '他們乘著龍頭長船，駛進怒海'], [5.6, 9.100, '冰島、格陵蘭、北美洲'], [9.100, 12.700, '比哥倫布早了將近五百年'], [13, 17.900, '北方的海，屬於維京人']],
      rome: [[.5, 4.9, '號角響起，軍團前進'], [5.6, 10.200, '從一座城開始，征服整片地中海'], [10.200, 12.700, '稱它為「我們的海」'], [13, 17.900, '條條大路通羅馬']],
    }; let shown = '', tape = null; // 旁白每族講一次，之後重播只剩背景聲音
    const cap = document.createElement('p'); cap.className = 'cap'; const line = v => { const t = v.currentTime, q = SAY[shown]?.find(c => t >= c[0] && t < c[1]); if (q && cap.textContent !== q[2]) cap.textContent = q[2]; cap.classList.toggle('on', !!q); };
    const roll = () => {
      const box = e.querySelector('.sky'), k = on; if (!FILM.includes(k)) { tape?.pause(); tape = null; shown = k; Music.film(null); return; } if (shown === k && tape) { box.append(tape, cap); if (!calm) tape.play().catch(() => {}); return; } tape?.pause(); Music.film(null); shown = k;
      const v = tape = document.createElement('video'); v.muted = v.playsInline = true; v.setAttribute('muted', ''); v.setAttribute('playsinline', ''); v.setAttribute('aria-hidden', 'true'); v.onplaying = () => { v.classList.add('on'); if (tape === v) Music.film(`film-${k}${told[k] ? '-bed' : '-2'}`, () => v.ended || v.paused ? -1 : v.currentTime); }; v.ontimeupdate = () => tape === v && line(v); v.onended = () => { told[k] = 1; if (tape === v && !calm) { v.currentTime = 0; v.play().catch(() => {}); } }; cap.textContent = ''; cap.className = 'cap'; box.append(v, cap); film(k).then(u => { if (tape !== v) return; v.src = u; if (!calm) v.play().catch(() => {}); });
    };
    const pick = () => {
      const q = E.RACES[on]; e.innerHTML = `${X}${FILM.includes(on) ? `<button class="bk snd" aria-label="聲音" aria-pressed="${Music.on}"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5v5h3.5L12 19V5L7.500 9.500z" fill="currentColor"/><path class="w" d="M15.500 9a4.200 4.200 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11"/><path class="x" d="m15.500 9.500 5 5m0-5-5 5"/></svg></button>` : ''}<div class="sky${FILM.includes(on) ? ' film' : ''}" style="background-image:url(${FILM.includes(on) ? `film-${on}.webp` : `race-${on}-scene.webp`})"></div><h2 class="ttl">選擇你的種族</h2><div class="pk">${E.TRIBES.map(k => `<button data-r="${k}" aria-pressed="${k === on}" class="${k === on ? 'on' : ''}"><img src="race-${k}.webp" alt="">${E.RACES[k].name}</button>`).join('')}</div><div class="bd"><h2>${q.name}<span class="tag r-${on}">${q.way}</span></h2><div class="tl" tabindex="0">${price ? priceHTML(on) : traitHTML(on)}</div><svg class="dn" viewBox="0 0 24 12" aria-hidden="true"><path d="m4 2 8 7 8-7" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg><button class="link sw">${price ? '看特色' : '看兵種造價'}</button></div>${LATE1}<button class="go">選擇${q.name}</button>`;
      const tl = e.querySelector('.tl'), more = () => tl.parentNode.classList.toggle('more', tl.scrollHeight - tl.clientHeight - tl.scrollTop > 6); tl.onscroll = more; more(); // 下面還有字就淡出並顯示箭頭
      roll(); const sd = e.querySelector('.snd'); if (sd) sd.onclick = () => { Music.toggle(); sd.setAttribute('aria-pressed', Music.on); if (Music.on && tape) { told[on] = 0; tape.currentTime = 0; tape.play().catch(() => {}); Music.film(`film-${on}-2`, () => tape ? tape.currentTime : -1); } }; e.querySelector('.bk').onclick = () => { tape?.pause(); Music.film(null); tale(); }; for (const b of e.querySelectorAll('[data-r]')) b.onclick = () => { on = b.dataset.r; pick(); }; e.querySelector('.sw').onclick = () => { price = !price; pick(); }; e.querySelector('.go').onclick = () => { bye(); done(on); };
    }; tale();
  }
  /** 舊存檔沒有種族：進遊戲後問一次，按返回可稍後再從設定選 */
  const lateRace = () => { if (V && !V.v.race && !V.out && !document.querySelector('#race')) chooseRace(async k => { if (await send({ type: 'race', r: k })) { if (W) save(true); if (panel && panel.t === 'setup') show({ t: 'setup' }); } }, true); };
  let asked = 0; setInterval(() => { if (asked === born || !V || V.v.race || V.out || fork || renewing || coaching() || panel || place || due || swept || document.hidden || Date.now() - born < 4000 || !$('fete').hidden || !$('siren').hidden || !$('start').hidden || $('halt')) return; asked = born; lateRace(); }, 1000);
  function startForm() {
    const f = $('join'); if (fork) { f.innerHTML = '<p>這個帳號在別的地方也有進度，要用哪一份？</p>' + forkHTML(); f.onsubmit = e => e.preventDefault(); return; }
    if (acct && !acct.name) return acctForm();
    if (noSky && !saved) { f.innerHTML = '<p>現在讀不到雲端的進度。你的進度沒有被刪除，請確認網路後再試一次。</p><button class="go">再試一次</button>' + signRow(); f.onsubmit = e => { e.preventDefault(); location.reload(); }; return; }
    if (sure && saved && lastGame()) { f.innerHTML = `<p><b>要換回上一局嗎？</b><br>上一局：${gist(lastGame())}<br>現在這局：${gist(saved)}<br>現在這局會留著，之後還能再換回來。</p><button class="go">取消，繼續現在這局</button><button class="link" type="button" data-do="unwipe:ok">換回上一局</button>`; f.onsubmit = e => { e.preventDefault(); sure = false; startForm(); }; return; }
    if (online) {
      $('lead').textContent = '和其他玩家在同一張地圖上經營、結怨、開戰。';
      f.innerHTML = `<label class="f">村名（登入帳號）<input id="nm" maxlength="12" autocomplete="username" required></label><label class="f">密碼（至少 6 字）<input id="pw" type="password" minlength="6" autocomplete="current-password" required></label><button class="go" name="do" value="register">建立新村莊</button><button class="link" name="do" value="login">我已經有村莊，登入</button>`;
      f.onsubmit = async e => { e.preventDefault(); const how = e.submitter ? e.submitter.value : 'login'; $('err').textContent = ''; try { const r = await api(how, { name: $('nm').value, pass: $('pw').value }); if (!r.ok) { $('err').textContent = r.msg; return; } token = r.token; store.set('cheyang-token', token); begin(r.view); } catch { $('err').textContent = '連不上伺服器，請稍後再試。'; } };
    } else {
      const old = lastGame(), back = old ? `<button class="link" type="button" data-do="unwipe">拿回上一局：${esc(old.p.me.name)}</button>` : '';
      f.innerHTML = saved ? `<button class="go" name="do" value="go">繼續：${esc(saved.p.me.name)}</button>${back}` + signRow()
        : (blank ? `<p><b>帳號「${esc(acct.name)}」裡沒有進度。</b><br>第一次玩請直接取名。以前玩過的話，可能是登入了別的帳號，請換帳號登入。</p><button class="link" type="button" data-do="swap">換帳號登入</button>` : '') + `<label class="f">幫你的城鎮取名（最多 12 個字）<input id="nm" maxlength="12" placeholder="輸入城鎮名稱" autocomplete="off" autocapitalize="off" spellcheck="false"></label><button class="go" value="new">開始建村</button>${back}` + signRow();
      f.onsubmit = e => { e.preventDefault(); if (saved) return play(saved); const name = E.cleanName($('nm').value); if (!name) { $('err').textContent = '請先幫你的城鎮取名'; $('nm').focus(); return; } $('err').textContent = ''; $('nm').blur(); chooseRace(race => { const w = E.create({ seed: Math.floor(Math.random() * 1e6), now: Date.now(), speed: E.PACE }); E.join(w, 'me', name, race); w.post = newest(); play(w); save(true); }); };
    }
  }
  async function boot() {
    if (online) { startForm(); if (token) try { const r = await api('view'); if (r.ok) begin(r.view); } catch { $('err').textContent = '連不上伺服器，請稍後再試。'; } return; }
    saved = parse(store.get(KEY)); startForm();
    if (acct && acct.name) { const d = dirty(); skyRead = true; $('join').innerHTML = '<p>正在讀取帳號的雲端進度</p>'; setTimeout(() => { if (saved && skyRead && !W && !fork) startForm(); }, 8000); try { await meet(d); } catch { skyBad = true; noSky = !saved; } finally { skyRead = false; if (!W && !fork) startForm(); } }
    if (window.BUILD) { const d = TRIED.get(); if (d.done) { TRIED.set({ v: d.v, t: d.t }); if (d.done === 'must') $('err').textContent = '更新完成，按「繼續」回到遊戲。'; else if (saved && !W && !fork && (!acct || acct.name)) { await play(saved); try { scene = d.scene === 'map' ? 'map' : 'town'; const c = JSON.parse(d.cam); for (const k in cam) Object.assign(cam[k], c[k]); } catch { /* 回到預設位置 */ } nav(); toast(notices() ? '已更新到最新版，改了什麼寫在信件裡' : '已更新到最新版'); } } }
    window.claude?.hot?.snapshot?.(() => ({ save: W ? JSON.stringify(W) : null }));
    window.claude?.hot?.ready?.(d => { const w = d && d.save && parse(d.save); if (w && !W) play(w); });
    try {
      const user = await window.claude?.use?.('user'), id = user && await user.id(); if (!id) return; const db = await window.claude.use('db'); if (!db) return; // 先認人再開雲端存檔：沒登入的玩家不會被平台要求登入
      cloud = db.doc(`data/users/${id}/save`); const s = await cloud.get(); cloudRead = !s.metadata.fromCache;
      const w = s.exists && parse(s.data().s); if (!w) return;
      if (!W && (!saved || (w.saved || w.now) > (saved.saved || saved.now))) { saved = w; startForm(); } else if (W && W.now - W.born < 60000) play(w);
    } catch { cloud = null; }
  }
  addEventListener('pagehide', () => { save(true); lastWord(); }); document.addEventListener('visibilitychange', () => { if (document.hidden) save(true); });
  let polling = false, lost = false;
  setInterval(async () => {
    if (!V || chasing) return;
    if (!online) { if (behind(W)) { await chase(W); setView(E.view(W, 'me')); save(); return; } E.tick(W, clockNow()); setView(E.view(W, 'me')); if (Date.now() % 10000 < 1000) save(); return; }
    if (polling || document.hidden || Math.floor(Date.now() / 1000) % 2) { ticker(); return; }
    polling = true; try { const r = await api('view'); if (r.ok) setView(r.view); lost = false; } catch { if (!lost) toast('連線中斷，正在重新連線'); lost = true; } polling = false;
  }, 1000);

  /* ================= 面板 ================= */
  const costHTML = c => `<div class="cost">${E.RES.map((r, i) => c[i] ? `<span class="${stock(r) < c[i] ? 'lack' : ''}">${ico(r)}${c[i]}</span>` : '').join('')}</div>`;
  const wait = c => { let t = 0; E.RES.forEach((r, i) => { const d = c[i] - stock(r); if (d <= 0) return; t = V.cap < c[i] || V.rate[r] <= 0 ? Infinity : Math.max(t, d / V.rate[r] * 60000); }); return t; };
  /* 主堡耐久：還能被攻破幾次，與修復 */
  const hits = hp => `掠奪 ${Math.ceil(hp / E.HIT.raid)} 次`, hpColor = n => n > 60 ? '#5f9a3f' : n > 30 ? '#e09a2c' : '#d8281a';
  const hpBar = n => `<div class="hp"><b>主堡耐久</b><i><u style="width:${n}%;background:${hpColor(n)}"></u></i><span>${n}/${E.KEEP}</span></div>`;
  function keepHTML() {
    const f = V.fix; let h = hpBar(V.hp) + `<p class="sub">再被成功${hits(V.hp)}，城鎮就會飛走。</p>`; if (!f) return h; const btn = (c, all, l) => { const e = lacks(c); return `<div>${costHTML(c)}<button class="go${all ? '' : ' alt'}" data-do="repair:${all}" ${e ? 'disabled' : ''}>${e || l}</button></div>`; };
    return h + `<div class="fix">${V.hp < 75 ? btn(f.one, '', '修復 25') : ''}${btn(f.all, 1, '全部修好')}</div>`;
  }
  /* 世界觀：一次只顯示一個時代的圖，點到才下載，不影響開場載入 */
  const LORE = ['', '王座空了很久，各地領主忙著互相爭奪，沒人再管邊境。你帶著四個村民來到這片草地，靠茅草屋、幾隻羊和一把斧頭，從頭開始。',
    '炊煙多了，商人也來了。市集擺起攤子，鐵匠鋪整夜亮著爐火。鄰村開始打聽你的倉庫有多滿，木造的箭塔於是立了起來。',
    '石牆取代木板，紅瓦蓋上屋頂。騎兵在村外巡邏，車坊推出第一輛戰車。領主們終於記住你的名字，並派人來試探你的實力。',
    '尖塔和旗幟高過樹梢，全身披甲的騎士聽你號令。九面王旗散落各地，誰能集滿，誰就有資格宣布獨立，走上王座之丘。',
    '城堡換成水泥大樓，戰馬換成摩托車，刀劍換成槍。工廠日夜趕工，雷達盯著遠方。武器變了，搶羊的人還是一樣多。',
    '玻璃帷幕取代水泥牆，無人機在屋頂上盤旋。中圈的礦坑挖出會發光的石頭，從此每個人都抬頭看天空。按下按鈕很容易，之後要面對所有鄰居。'];
  function eraHTML() {
    const n = panel.era || V.v.age, names = a => a.join('、'), b = Object.keys(E.BUILD).filter(k => E.BUILD[k].age === n && k !== 'center').map(k => E.nameOf(k, n)), u = E.UIDS.filter(k => E.UNIT[k].age === n).map(k => E.nameAt(k, 1)), top = E.UIDS.map(k => E.nameAt(k, E.STEPS[k] - (n === 5)));
    return `<h3>六個時代</h3><div class="seg epoch">${E.AGES.slice(1).map((a, i) => `<button class="${i + 1 === n ? 'on' : ''}" data-do="era:${i + 1}">${a.slice(0, 2)}</button>`).join('')}</div><figure class="epoch"><img src="age-${n}.webp" width="960" height="640" alt="${E.AGES[n]}的城鎮"><figcaption><b>${E.AGES[n]}${n === V.v.age ? '<span class="tag w">你在這裡</span>' : ''}</b>${LORE[n]}</figcaption></figure>${b.length ? `<p class="sub">新建築：${names(b)}</p>` : ''}${u.length ? `<p class="sub">新兵種：${names(u)}</p>` : ''}${n > 4 ? `<p class="sub">兵種完成研究後換成：${names(top)}</p>` : ''}`;
  }
  const crownReady = () => { const q = V.goal; return q.flags >= q.of && !q.won && !q.hold && !q.trek; };
  const face = o => o && o.lord ? `<span class="lord${o.liege ? ' oath' : ''}">${o.liege ? '臣' : '領主'}</span>` : '', xy = (p, go) => p ? `<span class="xy${go ? ' to' : ''}"${go ? ` role="link" data-do="goto:${go}"` : ''}>(${p[0]},${p[1]})</span>` : '', where = id => { const o = V.map.find(o => o.id === id); return o ? [o.x, o.y] : null; }, named = (name, id, p, go) => `${esc(name)}${(f => f && ' ' + f)(face(V.map.find(o => o.id === id)))} ${xy(p || where(id), go && where(id) && id)}`, townAt = (name, id, p) => named(name, id, p, 1); // townAt 用在戰報，座標可以點到那座城鎮（搬走了就到現在的位置）。 領主的名字後面加上頭銜框，最後是座標；p 是事發當時的座標，沒有就用現在的
  /** 一段文字裡的村名後面補上座標；舊資料沒記的用現在的位置 */
  function mark(x, pl, go) {
    const at = pl || Object.fromEntries(V.map.filter(o => o.npc && !o.camp && x.includes(o.name)).map(o => [o.name, [o.x, o.y]])), k = Object.keys(at).sort((a, b) => b.length - a.length); if (!k.length) return esc(x);
    return x.split(new RegExp(`(${k.map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`)).map(q => esc(q) + (Object.hasOwn(at, q) ? xy(at[q], go && V.map.find(o => o.name === q && !o.camp)?.id) : '')).join('');
  }
  const flyHTML = () => { const f = V.fly, e = lacks(f.cost), hold = V.goal.hold; return `<h3>隨機飛</h3><p class="sub">付資源，城鎮隨機飛到地圖別處。隨時可用，來襲的敵軍會撲空，在外的部隊帶著搶到的資源立刻回村。${hold ? '<b class="bad">現在飛走等於放棄王座，要從頭守起。</b>' : ''}</p><div class="top">${costHTML(f.cost)}</div><button class="go" data-do="fly" ${e ? 'disabled' : ''}>${e || (hold ? '放棄王座，付資源飛走' : '付資源隨機飛')}</button>`; };
  const lacks = c => { const w = wait(c); if (!w) return ''; if (E.RES.some((r, i) => V.cap < c[i])) return '容量不夠，先蓋倉庫'; const r = E.RES.filter((r, i) => c[i] > stock(r)).map(r => E.RES_NAME[r]).join('、'); return w === Infinity ? `缺${r}，派人去採` : `缺${r}，約 ${clock(Math.ceil(w / 5000) * 5000)}`; };
  const perHour = r => { const n = Math.round(V.rate[r] * 60); return n < 0 ? String(n) : '+' + n; };
  /** 地圖分區的開放倒數：超過一天也顯示到秒 */
  const real = h => { const n = Math.round(h / E.FAST * 2) / 2; return n === .5 ? '半小時' : `${n} 小時`; }; // 規則裡的遊戲小時換成真實時間
  const countdown = end => { const s = Math.max(0, Math.ceil((end - now()) / 1000)), p = n => String(n).padStart(2, '0'), d = Math.floor(s / 86400); return `${d ? d + ' 天 ' : ''}${p(Math.floor(s / 3600) % 24)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`; };
  const opensAt = ring => (V.league && ring === V.stage - 1 ? V.league.end : V.goal.opens) || now();
  const lacking = () => V.map.filter(o => o.lord && !o.flag).sort((a, b) => a.lord - b.lord); // 還沒拿到王旗的領主
  const left = end => `<span data-end="${end}">${clock(end - now())}</span>`;
  const myUnit = u => E.titleOf(V.v, u);
  /* 兵種一律寫階級的名稱：rk 是戰報記下的當時階級，foe 是對方；都沒有就用自己現在的 */
  const list = (u, rk, foe, mine) => Object.keys(u || {}).filter(k => u[k] > 0).map(k => `${k === 'wolf' ? mine ? '守衛' : E.WOLF.name : rk && rk[k] ? E.nameAt(k, rk[k]) : foe ? E.nameAt(k, E.npcRank(k)) : myUnit(k)} ${u[k]}`).join('、') || '無';
  const loot = l => E.RES.map((r, i) => `<span>${ico(r)}${l[i]}</span>`).join('');
  const bName = k => E.nameOf(k, V.v.age);
  /** 現代時代的說明文字換成對應的稱呼 */
  const NOW = { 獵犬: '偵察摩托車', 敵犬: '敵方偵察車', 騎兵: '重型摩托車', 戰車: '武裝卡車', 箭塔: '碉堡', 馬具: '車輛零件', 攻城槌: '裝甲車', 車輪與攻城器械: '輪胎與吊車', 農舍: '公寓', 領主廳: '市政大樓', 磨坊: '風力電廠', 武器與護甲: '槍械、火藥與護甲' },
    ATOM = { ...NOW, 獵犬: '無人機', 敵犬: '敵方無人機', 騎兵: '武裝皮卡', 戰車: '坦克', 箭塔: '自動砲塔', 攻城槌: '轟炸機', 農舍: '防爆公寓', 領主廳: '聯合指揮部', 磨坊: '核能發電廠' }, say = s => V.v.age > 4 ? s.replace(new RegExp(Object.keys(NOW).join('|'), 'g'), k => (V.v.age > 5 ? ATOM : NOW)[k]) : s;
  const jobName = q => q.t === 'villager' ? '村民' : q.t === 'nuke' ? E.NUKE.name : q.t === 'age' ? E.AGES[V.v.age + 1] : E.has(E.UNIT, q.t) ? myUnit(q.t) : E.TECH[q.t].name;
  const find = i => V.v.b.find(b => b.i === i) || V.v.n.find(n => n.i === i);
  /** 兵種的說明與兩種防禦的稱呼 */
  const role = u => E.baseOf(V.v, u).role || say(E.UNIT[u].role), dfs = () => ['防步', V.v.age > 4 ? '防車' : '防騎'];
  const group = q => { const g = []; for (const x of q) { const l = g[g.length - 1]; if (l && l.t === x.t) l.n++; else g.push({ t: x.t, n: 1 }); } return g; };
  /* 村民與部隊照樣要時間生產，但畫面不倒數；只有研究與升級時代顯示剩餘時間 */
  const isPop = q => q.t === 'villager' || q.t === 'nuke' || E.has(E.UNIT, q.t), study = b => E.lane(b, 0)[0];
  const doneAt = (b, q) => { if (E.has(E.TECH, q.t)) return q.s + q.ms; const l = E.lane(b, isPop(q) ? 1 : q.t === 'age' ? 2 : 0); return l[0].s + l.slice(0, l.indexOf(q) + 1).reduce((s, x) => s + x.ms, 0); };

  const TREFOIL = '<path d="M12 1a11 11 0 1 1 0 22 11 11 0 0 1 0-22zm0 8.800a2.200 2.200 0 1 0 0 4.400 2.200 2.200 0 0 0 0-4.400zM8.700 12 3.400 12a8.600 8.600 0 0 1 4.300-7.400l2.600 4.500A3.400 3.400 0 0 0 8.700 12zm6.600 0a3.400 3.400 0 0 0-1.600-2.900l2.600-4.500a8.600 8.600 0 0 1 4.300 7.400zM10.300 14.900a3.400 3.400 0 0 0 3.400 0l2.600 4.500a8.600 8.600 0 0 1-8.600 0z" fill-rule="evenodd"/>', ORE = `<svg viewBox="0 0 24 24" width="17" height="17" style="vertical-align:-3px;fill:#4b7a16" aria-hidden="true">${TREFOIL}</svg>`;
  const milk = (v, t) => { const n = E.milkOf(v, t) * V.speed * 60; return n ? `，附帶${E.RES_NAME.grain} <b>${n.toFixed(1)}</b>` : ''; };
  function thingPanel(i) {
    const t = find(i), v = V.v; if (!t) return null; const n = E.busy(v, t), s = E.slots(t);
    if (t.k in E.NODE) {
      const d = E.NODE[t.k], dr = E.dropFor(v, t), y = Math.round(E.yieldAt(v, t) * V.speed * 60), far = dr.d > 3.5;
      return `<h2>${d.name}<small>${E.RES_NAME[d.res]}還有 ${Math.ceil(t.a)}</small></h2><div class="eff"><span>工作中 <b>${n}/${s}</b></span><span>每人每小時 <b>${y}</b>${milk(v, t)}</span></div>${far ? `<p class="sub">離交付點有 ${dr.d.toFixed(0)} 格，村民都在走路。在旁邊蓋${E.BUILD[{ wood: 'lumber', stone: 'quarry', grain: 'mill', wool: 'pasture' }[d.res]].name}會快很多。</p>` : ''}<div class="two top"><button class="go" data-do="job:${i}:1">派 1 人</button><button class="go alt" data-do="job:${i}:5">派 5 人到這一帶</button></div>`;
    }
    const d = E.BUILD[t.k];
    if (t.w) { const ms = n ? t.w / (E.buildRate(v, n) * V.speed) * 1000 : 0; return `<h2>${bName(t.k)}<small>施工中</small></h2><div class="eff"><span>工人 <b>${n}</b></span><span>${n ? `完工還要 <b>${left(v.at + ms)}</b>` : '<b class="bad">沒有人施工</b>'}</span></div><div class="two top"><button class="go" data-do="job:${i}:1">加派 1 人</button><button class="go alt" data-do="job:${i}:3">加派 3 人</button></div><button class="link" data-do="raze:${i}">取消工程（全額退回）</button>`; }
    let h = `<h2>${bName(t.k)}${t.k === 'center' ? `<small>${E.AGES[v.age]}</small>` : ''}</h2><p class="sub">${say(d.desc)}</p>`;
    if (d.work) h += `<div class="eff"><span>工人 <b>${n}/${s}</b></span><span>每人每小時 <b>${Math.round(E.yieldAt(v, t) * V.speed * 60)}</b> ${E.RES_NAME[d.res]}${milk(v, t)}</span></div>${n < s ? `<button class="go" data-do="job:${i}:${s - n}">派 ${s - n} 人</button>` : ''}`;
    if (t.k === 'store') h += `<div class="eff"><span>目前每種容量 <b>${V.cap}</b></span></div>`;
    if (t.k === 'cellar') h += `<div class="eff"><span>每種資源可藏 <b>${V.hide}</b></span></div><p class="sub">藏起來的資源不會被搶走。</p>`;
    if (V.arsenal && t.k === 'sam') h += `<div class="eff"><span>攔下核彈的機率 <b>${Math.round(V.arsenal.shield * 100)}%</b></span></div>`;
    if (V.arsenal && t.k === 'shelter') h += `<div class="eff"><span>核彈造成的傷亡 <b>剩 ${Math.round(V.arsenal.cover * 100)}%</b></span></div>`;
    if (V.arsenal && t.k === 'lab') h += `<div class="eff"><span>${ORE} 鈾 <b>${V.arsenal.ore}</b></span><span>核彈 <b>${V.arsenal.ready ? '1 顆，可以發射' : '還沒有'}</b></span></div><p class="sub">鈾只有中圈的鈾礦營地才有，第 ${E.openDay(0)} 天後搬到正中央，出兵打贏就能帶回來。</p>`;
    const born = E.lane(t, 1), undo = (n, l, t) => `<button class="link" data-do="unmake:${i}:${n}${t ? ':' + t : ''}">${l}</button>`;
    if (born.length) h += `<div class="row"><span><span class="tag">${t.k === 'lab' ? '製造中' : '培訓中'}</span> ${group(born).map(g => `${jobName(g)}${g.n > 1 ? ' ×' + g.n : ''}`).join('、')}</span>${undo(1, '取消一項')}</div><div class="grow" role="progressbar" aria-label="${t.k === 'lab' ? '製造' : '培訓'}進度"><i><u data-from="${born[0].s}" data-ms="${born[0].ms}"></u></i><span>${jobName(born[0])}</span></div>`;
    for (const [n, l] of [[2, '升級中'], [0, '研究中']]) for (const q of E.lane(t, n)) h += `<div class="row"><span><span class="tag w">${l}</span> ${jobName(q)}　<b class="n">${left(doneAt(t, q))}</b></span>${undo(n, '取消', q.t)}</div>`;
    if (t.k === 'center') {
      h += keepHTML() + protHTML();
      h += itemRow(t, 'villager') + `<p class="sub">新村民出生後：</p><div class="seg">${[...E.RES, ''].map(r => `<button class="${v.rally === r ? 'on' : ''}" data-do="rally:${r}">${r ? E.RES_NAME[r] : '待命'}</button>`).join('')}</div>`;
      if (v.age < E.AGES.length - 1) h += itemRow(t, 'age');
    }
    if (t.k === 'lab') h += itemRow(t, 'nuke');
    h += E.UIDS.filter(u => E.UNIT[u].at === t.k).map(u => itemRow(t, u)).join('');
    h += techLink(t);
    if (t.k === 'center') h += flyHTML();
    if (t.k === 'market') h += `<h3>換資源</h3><p class="sub">付出 100，換回 ${Math.round(E.rate(v) * 100)}。多蓋市集匯率更好。</p><div class="trade"><label>付出<select id="tA">${E.RES.map(r => `<option value="${r}">${E.RES_NAME[r]}</option>`).join('')}</select></label><label>換成<select id="tB">${[...E.RES].reverse().map(r => `<option value="${r}">${E.RES_NAME[r]}</option>`).join('')}</select></label></div><div class="pick"><input id="tN" type="number" inputmode="numeric" value="20" min="1" aria-label="付出數量"><button class="go" data-do="trade">交換</button></div>`;
    if (t.k !== 'center' && !(t.q && t.q.length)) h += `<button class="link" data-do="raze:${i}">拆除（退回一半）</button>`;
    return h;
  }
  /* ---- 研究樹：每座建築一棵，由上往下是時代，線連著前置研究 ---- */
  const techAt = k => Object.keys(E.TECH).filter(t => E.TECH[t].at === k);
  /** 研究的圖案，照效果分；火藥類各有自己的 */
  const GLYPH = {
    wood: '<path d="M13 3c4 0 7 3 7 7l-5 1-2-2-8 12-3-2 9-11-2-2z"/>', stone: '<path d="M3 9C8 3 16 3 21 9l-1 1c-2-2-4-3-6-3l-1 14h-3L11 7C8 7 6 8 4 10z"/>', build: '<path d="M2 19h20v3H2zM4 12h7v5H4zm9 0h7v5h-7zM8.500 5h7v5h-7z"/>',
    grain: '<path d="M11 22V12h2v10zM12 2l2 3-2 3-2-3zM7 6l4 2v4L7 10zm10 0-4 2v4l4-2zM7 12l4 2v4l-4-2zm10 0-4 2v4l4-2z"/>', farm: '<path d="M12 2c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11zM2 21h20v2H2z"/>',
    wool: '<path d="M6 3a3.500 3.500 0 0 1 3 5l3 3 7-7 2 1-6 8 6 6-2 2-7-6-3 3a3.500 3.500 0 1 1-2-2l3-3-3-3a3.500 3.500 0 1 1-1-7zm0 2a1.500 1.500 0 1 0 0 3 1.500 1.500 0 0 0 0-3zm0 11a1.500 1.500 0 1 0 0 3 1.500 1.500 0 0 0 0-3z" fill-rule="evenodd"/>',
    pack: '<path d="M8 6a4 4 0 0 1 8 0c3 1 4 3 4 6v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8c0-3 1-5 4-6zm2-.500h4a2 2 0 0 0-4 0zM7 13v5h10v-5z" fill-rule="evenodd"/>', walk: '<path d="M2 5h4l2 8h12l2-7h2l-3 9H8l.500 2H20v2H7L4 7H2zM9 20a2 2 0 1 1 0 .1zm8 0a2 2 0 1 1 0 .1z"/>',
    born: '<path d="M7 5a3.500 3.500 0 1 1 0 .1zM5 21v-6c0-4 2-6 6-6 3 0 5 1 5.500 4l-3 1v7zM17 14h2v3h3v2h-3v3h-2v-3h-3v-2h3z"/>', study: '<path d="M2 4c4-1 7 0 9 2v15c-2-2-5-3-9-2zm20 0c-4-1-7 0-9 2v15c2-2 5-3 9-2z"/>',
    pop: '<path d="m12 2 10 9h-3v10h-5v-6h-4v6H5V11H2z"/>', cap: '<path d="m12 2 9 4v12l-9 4-9-4V6zm0 2.500L6.500 7 12 9.500 17.500 7zM5 9v7.500l6 2.700v-7.500z" fill-rule="evenodd"/>', hide: '<path d="M7 10V7a5 5 0 0 1 10 0v3h2v12H5V10zm2.500 0h5V7a2.500 2.500 0 0 0-5 0zM11 14v4h2v-4z" fill-rule="evenodd"/>',
    foot: '<path d="M5 2h2v20H5zM8 3c5-2 7 3 13 0v10c-6 3-8-2-13 0z"/>', fHaul: '<path d="M9 2h6l-1.500 4C18 8 21 13 20 18c-.500 3-3 4-8 4s-7.500-1-8-4C3 13 6 8 10.500 6z"/>', fSpd: '<path d="M8 2h7v10c1 2 6 3 7 6v3H8zM1 6h5v2H1zm1 5h4v2H2zm-1 5h5v2H1z"/>', fDef: '<path d="m12 2 9 3v7c0 5-4 8-9 10-5-2-9-5-9-10V5z"/>',
    fAtk: '<path d="M10 2h5v3l4 2-1 2-4-1.500V9c3 1 5 4 5 7a7 7 0 1 1-9-6.700z"/>', heal: '<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/>', tower: '<path d="M4 2h4v3h2V2h4v3h2V2h4v7l-3 2v11h-3v-5h-4v5H7V11L4 9z"/>',
    flat: '<path d="M12 5c5 0 8 3 10 7-2 4-5 7-10 7S4 16 2 12c2-4 5-7 10-7zm0 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm0 2a2 2 0 1 1 0 4 2 2 0 0 1 0-4z" fill-rule="evenodd"/>', haul: '<path d="M1 6h13v10H1zM15 9h4l4 4v3h-8zM4 19a2.500 2.500 0 1 1 0 .1zm12 0a2.500 2.500 0 1 1 0 .1z"/>',
    rate: '<path d="M11 2h2v3l8 2-1 2-7-1.700V19h4v3H7v-3h4V7.300L4 9 3 7l8-2zM2 16l3-7 3 7c-1 2-5 2-6 0zm14 0 3-7 3 7c-1 2-5 2-6 0z"/>', atk: '<path d="m21 2-1 6-9 9 2 2-2 2-3-3-4 4-2-2 4-4-3-3 2-2 2 2 9-9z"/>', def: '<path d="M8 2c2 2 6 2 8 0l6 4-3 5-1-1v11c-4 2-8 2-12 0V10l-1 1-3-5z"/>',
    dSpd: '<path d="M4 9a2 3 0 1 1 0 .1zm4.500-4a2 3 0 1 1 0 .1zm5 0a2 3 0 1 1 0 .1zM18 9a2 3 0 1 1 0 .1zM12 11c4 0 7 4 6 7s-4 2-6 2-5 1-6-2 2-7 6-7z"/>', stable: '<path d="M5 3c-3 6-3 13 2 19l3-2C6 15 6 9 8 4zm14 0c3 6 3 13-2 19l-3-2c4-5 4-11 2-16z"/>',
    mAtk: '<path d="m12 1 2.500 6.500L21 5l-2.500 6.500L23 15l-6.500.500L15 22l-3-5-3 5-1.500-6.500L1 15l4.500-3.500L3 5l6.500 2.500z"/>', mDef: '<path d="M4 3h16v8c0 6-4 9-8 11-4-2-8-5-8-11zm3 3v5c0 4 2 6 5 7.500V6z" fill-rule="evenodd"/>',
    spd: '<path d="M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm-1 3a7 7 0 0 0-5.700 5.500H11zm2 0v5.500h5.700A7 7 0 0 0 13 5zm-7.700 8.500A7 7 0 0 0 11 19v-5.500zm7.700 0V19a7 7 0 0 0 5.700-5.500z" fill-rule="evenodd"/>', works: '<path d="M4 2h3v3h15v3h-3v6a3 3 0 1 1-3 3h2V8H7v11h3v3H1v-3h3z"/>',
    mHaul: '<path d="M2 11h20v2H2zM5 5a3 7 0 0 1 0 14A3 7 0 0 1 5 5zm14 0a3 7 0 0 1 0 14 3 7 0 0 1 0-14z"/>', siege: '<path d="M1 9h14V6l8 6-8 6v-3H1z"/>',
    powder1: '<path d="M6 5h12c2 4 2 11 0 16H6C4 16 4 9 6 5zm0 4v2h12V9zm0 6v2h12v-2zM13 4c0-2 2-1 3-3l1 1c-1 2-2 1-2 2z" fill-rule="evenodd"/>', powder2: '<path d="M12 1c1 5 7 7 7 14a7 7 0 0 1-14 0c0-4 2-5 3-8 1 1 1 2 2 3 2-3 2-6 2-9z"/>', pierce: '<path d="M9 9c0-4 1-6 3-8 2 2 3 4 3 8v8H9zM8 18h8v4H8z"/>', barrel1: '<path d="M2 8h15V6h5v7h-9l-1 3H9v5H4l1-8H2z"/>',
    nuke: TREFOIL, thrift: '<path d="M12 2 21 7v10l-9 5-9-5V7zm-5 8.500v3h10v-3z" fill-rule="evenodd"/>', yield: '<path d="M12 2c5 0 9 3 9 6.500S18 14 14.500 14l.500 5 4 1v2H5v-2l4-1 .500-5C6 14 3 12 3 8.500S7 2 12 2z"/>', ore: '<path d="M7 3h10l5 7-10 12L2 10zm1.500 2.500L6 9h4zM14 9h4l-2.500-3.500z" fill-rule="evenodd"/>',
    flight: '<path d="M12 1c4 3 5 7 5 11l3 4v4l-5-2H9l-5 2v-4l3-4c0-4 1-8 5-11zm0 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM10 20h4l-2 4z" fill-rule="evenodd"/>', dodge: '<path d="M11 1h2v4a7 7 0 0 1 6 6h4v2h-4a7 7 0 0 1-6 6v4h-2v-4a7 7 0 0 1-6-6H1v-2h4a7 7 0 0 1 6-6zm1 6.500a4.500 4.500 0 1 0 0 9 4.500 4.500 0 0 0 0-9zm0 3a1.500 1.500 0 1 1 0 3 1.500 1.500 0 0 1 0-3z" fill-rule="evenodd"/>',
    tact: '<path d="M10 1h4l1 9h-6zM4 13h16l-2 4h3l-9 6-9-6h3z"/>', sam: '<path d="M3 3c9 0 18 9 18 18h-3A15 15 0 0 0 3 6zm0 6c6 0 12 6 12 12h-3a9 9 0 0 0-9-9zm0 6c3 0 6 3 6 6H3z"/>', flak: '<path d="m21 2-2 8-3-1-8 8 1 3-3 2-1-4-4-1 2-3 3 1 8-8-1-3z"/>', lead: '<path d="M3 3h18v18H3zm3 3v5h5V6zm7 0v5h5V6zm-7 7v5h5v-5zm7 0v5h5v-5z" fill-rule="evenodd"/>', clean: '<path d="M9 1h6v5l5 14a2 2 0 0 1-2 3H6a2 2 0 0 1-2-3L9 6zm-1 14h8l-2-6h-4z" fill-rule="evenodd"/>',
    blast: '<path d="m12 1 2 5 5-3-1 6 5 1-4 4 3 5-6-1-1 5-4-4-5 3 1-6-6-2 5-3-3-5 6 1z"/>', mine: '<path d="M11 3h2v4c5 0 9 3 9 7v3H2v-3c0-4 4-7 9-7zM1 18h22v3H1zM5 6l1.500-1.500L9 7 7 8zm14 0-1.500-1.500L15 7l2 1z"/>', smoke: '<path d="M6 12a4 4 0 0 1 3-7 5 5 0 0 1 9 2 4 4 0 0 1 0 8H7a3 3 0 0 1-1-3zM4 17h13v2H4zm4 4h12v2H8z"/>',
  };
  const gain = k => { const [f, n] = Object.entries(E.TECH[k].fx)[0]; return f === 'tact' ? '新' : f === 'thrift' ? '-' + n : f === 'clean' ? `-${n * 100}%` : '+' + (n < 1 ? Math.round(n * 100) + '%' : n + (f === 'pop' ? ' 人' : '')); };
  const glyph = k => { const x = E.TECH[k]; return x.unit ? `<canvas data-unit="${x.unit}" data-rank="${E.rankTo(k)}"></canvas>` : `<svg viewBox="0 0 24 24">${GLYPH[k] || GLYPH[Object.keys(x.fx)[0]] || ''}</svg>`; };
  /** 排一棵樹：每項研究的欄與列。最晚的後續接在正下方，其餘往右找空位，盡量排得窄，整棵要放得進手機寬度 */
  function grow(all, army) {
    const kids = k => all.filter(n => E.TECH[n].need === k), y = {}, at = {}, used = new Set(), deep = E.AGES.map(() => 0); let cols = 0;
    const depth = k => { const t = E.TECH[k]; return y[k] ??= t.need && E.TECH[t.need].age === t.age ? depth(t.need) + 1 : 0; }, row = k => E.TECH[k].age * 9 + depth(k);
    const next = k => kids(k).sort((a, b) => E.TECH[b].age - E.TECH[a].age), tail = k => { const n = next(k)[0]; return n ? tail(n) : row(k); }; // 正下方那一串最後到哪一列
    const spot = (x, from, to) => { for (;; x++) { let ok = true; for (let q = from; q <= to; q++) if (used.has(x + '|' + q)) ok = false; if (ok) { for (let q = from; q <= to; q++) used.add(x + '|' + q); return x; } } };
    const lay = (k, x) => { at[k] = { x, y: depth(k) }; cols = Math.max(cols, x + 1); deep[E.TECH[k].age] = Math.max(deep[E.TECH[k].age], depth(k) + 1); next(k).forEach((n, i) => lay(n, i ? spot(x + 1, row(n), tail(n)) : x)); };
    const roots = all.filter(k => !E.TECH[k].need); for (const k of roots) lay(k, spot(0, 0, tail(k))); return { all, at, deep, roots, cols, army };
  }
  /** 一個分頁的樹；兵種升階另外排一棵，算一次就記著 */
  const plots = {};
  function plot(id) {
    if (plots[id]) return plots[id]; const ups = Object.keys(E.TECH).filter(k => E.TECH[k].at === id && E.TECH[k].unit).sort((a, b) => E.UIDS.indexOf(E.TECH[a].unit) - E.UIDS.indexOf(E.TECH[b].unit));
    const parts = [[techAt(id).filter(k => !E.TECH[k].unit)], [ups, 1]].filter(p => p[0].length).map(p => grow(...p)); return plots[id] = { all: parts.flatMap(p => p.all), parts };
  }
  const RH = 86, HEAD = 74, BAND = 24, NOTE = { done: '已完成', run: '研究中', plan: '已排程', open: '可研究', shut: '未解鎖' };
  const stateOf = k => { const v = V.v, x = E.TECH[k], n = x.need; return E.tech(v, k) ? 'done' : E.inQueue(v, k) ? 'run' : E.waiting(v).includes(k) ? 'plan' : v.age >= x.age && (!n || E.tech(v, n) || E.inQueue(v, n)) ? 'open' : 'shut'; };
  const treeHTML = (id, sel) => `<div class="tree">${plot(id).parts.map(p => partHTML(id, p, sel)).join('')}</div>`;
  function partHTML(id, { all, at, deep, roots, cols, army }, sel) {
    const W = innerWidth < 900 ? Math.min(innerWidth, 620) - 6 : 378, CW = Math.min(96, Math.floor((W - 6) / cols)), x0 = (W - cols * CW) / 2, top = []; let H = HEAD; for (let a = 1; a < deep.length; a++) { top[a] = H; if (deep[a]) H += BAND + deep[a] * RH; }
    const px = k => x0 + at[k].x * CW + CW / 2, py = k => top[E.TECH[k].age] + BAND + at[k].y * RH + 29, mid = W / 2;
    // 轉彎的地方貼著下面那一項的上緣，才不會壓到上面的名字
    const link = (x0, y0, x1, y1) => { const m = y1 - 34, d = Math.sign(x1 - x0) * 8; return `M${x0} ${y0}` + (d ? `V${m - 8}Q${x0} ${m} ${x0 + d} ${m}H${x1 - d}Q${x1} ${m} ${x1} ${m + 8}` : '') + `V${y1}`; };
    const order = ['shut', 'open', 'run', 'done'], lines = all.map(k => { const s = stateOf(k), n = E.TECH[k].need, x = px(k); return [order.indexOf(s === 'plan' ? 'run' : s), n ? link(px(n), py(n) + 50, x, py(k)) : army || Math.abs(x - mid) < 9 ? `M${x} ${HEAD - 20}V${py(k)}` : `M${mid} ${HEAD - 20}V${HEAD - 8}H${x - Math.sign(x - mid) * 8}Q${x} ${HEAD - 8} ${x} ${HEAD}V${py(k)}`]; }).sort((a, b) => a[0] - b[0]).map(([o, d]) => `<path class="${order[o]}" d="${d}"/>`).join('');
    const bands = deep.map((n, a) => n ? `<div class="era${V.v.age < a ? ' off' : ''}" style="top:${top[a]}px;height:${BAND + n * RH}px"><b>${E.AGES[a]}</b></div>` : '').join('');
    const face = Math.min(64, CW - 6), head = army ? roots.map(k => `<div class="root" style="left:${px(k) - face / 2}px;width:${face}px"><canvas data-unit="${E.TECH[k].unit}" data-rank="1"></canvas></div>`).join('') : `<div class="root" style="left:${mid - 38}px"><canvas data-build="${id}"></canvas></div>`;
    const node = k => { const s = stateOf(k), x = E.TECH[k]; return `<button class="nd ${s}${x.unit ? ' un' : ''}${sel === k ? ' on' : ''}" data-do="tech:${k}" style="left:${px(k) - CW / 2}px;width:${CW}px;top:${py(k) - 24}px" aria-label="${x.name}，${NOTE[s]}"><i>${glyph(k)}<u>${s === 'done' ? '✓' : E.GEAR[k] ? '換裝' : gain(k)}</u></i><span>${x.name}</span></button>`; };
    return `<div class="part" style="width:${W}px;height:${H + 6}px">${bands}<svg class="ln" width="${W}" height="${H}">${lines}</svg>${head}${all.map(node).join('')}</div>`;
  }
  /** 樹下面的說明與研究按鈕 */
  function techCard(k) {
    if (!k) return '<div class="pickt"><p>先點發亮的科技，看看它有什麼效果。</p></div>';
    const v = V.v, x = E.TECH[k], s = stateOf(k), at = v.b.find(o => o.k === x.at && !o.w), it = at && E.item(v, at, k), run = s === 'run' && v.b.find(o => (o.q || []).some(q => q.t === k));
    const later = E.running(v).length >= E.LABS || !E.ready(v, k), why = !at ? '' : it.why || (later && E.waiting(v).length >= E.PLAN ? `研究排程已滿 ${E.PLAN} 項` : lacks(x.cost)), time = E.studyTime(v, k);
    const act = coaching() && V.quest.rush && V.quest.go === 'tech:' + k && (s === 'run' || s === 'plan') ? `<button class="go" data-do="rush">新手獎勵：直接完成</button>` : s === 'done' ? '' : run ? `<button class="link" data-do="unmake:${run.i}:0:${k}">取消研究</button>` : s === 'plan' ? `<button class="link" data-do="unplan:${k}">取消排程</button>` : costHTML(x.cost) + (at ? `<button class="go" data-do="make:${at.i}:${k}" ${why ? 'disabled' : ''}>${why || (later ? '排入研究' : '研究')}</button>` : `<button class="go alt" data-do="open:${x.at}">先蓋${bName(x.at)}</button>`);
    return `<div class="pickt"><div class="hd"><b>${x.name}</b><span class="tag ${s}">${NOTE[s]}</span><span class="st">${s === 'done' ? E.AGES[x.age] : run ? left(doneAt(run, run.q.find(q => q.t === k))) : clock(time * 1000 / V.speed)}</span></div><p class="st">${x.desc}</p>${x.unit ? swap(k, s === 'done') : ''}${act}</div>`;
  }
  /** 換裝研究：列出研究前後的單兵數值 */
  function swap(k, done) {
    const v = V.v, u = E.TECH[k].unit, n = Object.fromEntries(Object.keys(v.tech).filter(x => E.TECH[x].unit !== u).map(x => [x, 1])), line = Object.keys(E.TECH).filter(x => E.TECH[x].unit === u), i = line.indexOf(k), at = j => E.statOf({ ...v, tech: { ...n, ...Object.fromEntries(line.slice(0, j).map(x => [x, 1])) } }, u), a = at(i), b = at(i + 1), f = x => +x.toFixed(1);
    return `<div class="st">${[['攻', 'atk'], [dfs()[0], 'df'], [dfs()[1], 'dm'], ['速', 'sp'], ['載', 'cap']].filter(q => b[q[1]]).map(([l, q]) => `${l}&nbsp;${done || f(a[q]) === f(b[q]) ? f(b[q]) : `${f(a[q])}→<b>${f(b[q])}</b>`}`).join('　')}</div>`;
  }
  /** 選到的研究；沒選過就挑研究中的，再來是可研究的 */
  const chosen = id => { const { all } = plot(id), by = s => all.find(k => stateOf(k) === s); return all.includes(panel.sel) ? panel.sel : panel.sel = by('run') || by('open') || by('shut') || all[all.length - 1]; };
  const doneOf = all => all.filter(k => E.tech(V.v, k)).length;
  /** 建築面板只放一顆按鈕，跳到研究介面裡這座建築的樹狀圖 */
  function techLink(b) {
    if (!techAt(b.k).length) return ''; const a = plot(b.k).all, n = a.filter(k => stateOf(k) === 'open').length;
    return `<button class="go alt lore" data-do="branch:${b.k}"><svg><use href="#n-tech"/></svg>研究　${doneOf(a)}/${a.length}${n ? `<em>可研究 ${n}</em>` : ''}</button>`;
  }
  /* 研究總覽：先選類別，再進那一類的樹狀圖 */
  const WAR = ['barracks', 'pen', 'workshop', 'smith', 'tower', 'lab', 'sam', 'shelter'];
  function hubHTML() {
    const v = V.v, all = Object.keys(E.TECH), ids = Object.keys(E.BUILD).filter(k => techAt(k).length && !WAR.includes(k)), run = E.running(v), w = E.waiting(v);
    const slot = (n, k, time) => k ? `<button class="slot ${time ? 'run' : 'plan'}" data-do="tech:${k}"><small>${n}</small><b>${E.TECH[k].name}</b><span>${time || '等候中，已付資源'}</span></button>` : `<div class="slot"><small>${n}</small><span>空位</span></div>`;
    const card = id => {
      const a = plot(id).all, n = doneOf(a), s = a.map(stateOf), open = s.filter(x => x === 'open').length, built = v.b.some(b => b.k === id && !b.w);
      const [c, t] = s.includes('run') ? ['run', '研究中'] : n === a.length ? ['done', '全部完成'] : s.includes('plan') ? ['run', '已排程'] : !built ? ['', '尚未建造'] : open ? ['open', `可研究 ${open}`] : ['', '未解鎖'];
      return `<button class="kind" data-do="branch:${id}"><i><canvas data-build="${id}"></canvas></i><b>${bName(id)}</b><u><s style="width:${Math.round(n / a.length * 100)}%"></s></u><small>${n}/${a.length}</small><span class="${c}">${t}</span></button>`;
    };
    return `<div class="crumb"><h2>研究<small>已完成 ${doneOf(all)}/${all.length}</small></h2></div><div class="slots">${Array.from({ length: E.LABS }, (_, i) => slot(`研究 ${i + 1}`, run[i]?.q.t, run[i] && left(doneAt(run[i].b, run[i].q)))).join('')}${Array.from({ length: E.PLAN }, (_, i) => slot(`排程 ${i + 1}`, w[i])).join('')}</div>`
      + `<h3>軍事</h3><div class="kinds">${WAR.filter(k => techAt(k).length).map(card).join('')}</div><h3>城鎮與經濟</h3><div class="kinds">${ids.map(card).join('')}</div>`;
  }
  function branchHTML(id) {
    const k = coaching() && !panel.tap ? null : chosen(id), a = plot(id).all; // 教學時要先點科技，才看得到研究按鈕
    return `<div class="crumb"><b>${bName(id)}</b><span>${doneOf(a)}/${a.length}</span></div>${planHTML()}<div class="lab">${treeHTML(id, k)}${techCard(k)}</div>`;
  }
  /** 研究排程：進行中的幾項與等候的幾項 */
  function planHTML() {
    const v = V.v, w = E.waiting(v), run = E.running(v); if (!run.length) return ''; const name = t => E.TECH[t].name;
    return `<div class="queue">${run.map(({ b, q }) => `<span>研究中 <b>${name(q.t)}</b>　<b class="n">${left(doneAt(b, q))}</b></span>`).join('')}${w.map(t => `<span>排程 <b>${name(t)}</b></span>`).join('')}</div>`;
  }
  function itemRow(b, t) {
    const v = V.v, x = E.item(v, b, t); if (!x) return ''; const u = E.UNIT[t], id = 'mk-' + t, on = !x.pop && E.inQueue(v, t), turn = E.waiting(v).indexOf(t) + 1;
    const room = Math.floor((V.popCap - V.pop) / (x.pop || 1)), max = x.pop ? Math.max(0, Math.min(room, ...E.RES.map((r, i) => x.cost[i] ? Math.floor(stock(r) / x.cost[i]) : 99))) : 1, why = x.why || (on ? '進行中' : turn ? '已排程' : x.pop && room < 1 ? (E.popFull(v) ? '人口已達上限，可解散騰出空位' : '人口已滿，先蓋農舍') : lacks(x.cost));
    const art = u || E.TECH[t]?.unit ? `<canvas data-unit="${u ? t : E.TECH[t].unit}"${u ? '' : ` data-rank="${E.rankTo(t)}"`}></canvas>` : t === 'villager' ? '<canvas data-vill="1"></canvas>' : t === 'nuke' ? '<canvas data-nuke="1"></canvas>' : '<span class="mk"><svg><use href="#n-up"/></svg></span>';
    const more = u ? `<div class="st">${role(t)}</div><div class="st">${(q => `攻&nbsp;${+q.atk.toFixed(1)} ${dfs()[0]}&nbsp;${+q.df.toFixed(1)} ${dfs()[1]}&nbsp;${+q.dm.toFixed(1)} 速&nbsp;${+q.sp.toFixed(1)} 載&nbsp;${+q.cap.toFixed(1)}`)(E.statOf(v, t))} 人口&nbsp;${u.up}</div>` : t === 'villager' ? '<div class="st">採集資源、蓋建築</div>' : t === 'nuke' ? `<div class="st">重創一座村莊。不佔人口，一次只能存 1 顆。</div><div class="ore">${ORE} 鈾 ${x.ore}</div>` : t === 'age' ? `<div class="st">${V.v.age === 5 ? '城鎮換成核武時代的樣貌，解鎖核彈、防空飛彈、避難所與第六階兵種' : V.v.age === 4 ? '城鎮換成現代樣貌，解鎖槍械、武裝車輛與火藥研究' : '解鎖新建築與兵種'}，全村採集與戰力提升</div><div class="st">完成獎勵：` + E.RES.map((r, i) => `${E.RES_NAME[r]} ${x.gift[i]}`).join('、') + '</div>' : `<div class="st">${E.TECH[t].desc}</div>`;
    return `<div class="u">${art}<div><b>${x.name}</b>${u ? ` 現有 ${v.u[t] || 0}` : ''} <span class="st">${clock(x.time * 1000 / V.speed)}</span>${more}${costHTML(x.cost)}</div>` + (why && !(x.pop && max) ? `<div class="pick"><button class="go" disabled style="width:100%">${why}</button></div>` : x.pop ? `<div class="pick"><input id="${id}" type="number" inputmode="numeric" min="1" value="${Math.max(1, Math.min(max, 1))}" aria-label="${x.name}數量"><button data-do="fill:${id}:${max}">最多 ${max}</button><button class="go" data-do="make:${b.i}:${t}">${u ? '訓練' : '培育'}</button></div>` : `<div class="pick"><button class="go" style="width:100%" data-do="make:${b.i}:${t}">${t === 'age' ? '升級時代' : t === 'nuke' ? '製造' : '研究'}</button></div>`) + '</div>';
  }
  /* ---- 肥羊：情報與配兵 ---- */
  const intel = id => V.v.intel[id], fatNow = id => { const i = intel(id); return i ? Math.max(0, Math.round(E.guess(i, now(), V.speed) / 5) * 5) : null; };
  const fatWord = n => n == null ? '還沒探過' : n < 80 ? '瘦羊' : n < 200 ? '普通' : n < 450 ? '肥羊' : '大肥羊';
  const danger = (i, id) => i.def || Object.keys(i.u).reduce((s, u) => s + i.u[u] * (u === 'wolf' ? 6.5 : (q => (q.df + q.dm) / 2)(E.gearAt(u, V.map.find(o => o.id === id)?.rk?.[u] || 1) || E.UNIT[u])), 0) * (1 + (i.guard ?? i.wall ?? 0) / 100) + i.flat;
  /** 扣掉已編入集結、要留著等出發的兵 */
  const inMuster = u => Math.min(V.v.u[u] || 0, V.club.muster && V.club.muster.u[u] || 0), freeOf = u => (V.v.u[u] || 0) - inMuster(u);
  function suggest(id) {
    const i = intel(id), need = Math.max(24, (i ? fatNow(id) * (1 - (i.food || 0)) : 50) * 1.05), foe = (i ? danger(i, id) : 15) * 1.8, g = {}; let c = 0, a = 0; const q = u => E.statOf(V.v, u);
    for (const u of ['ram', 'sword', 'chariot']) while ((c < need || a < foe) && (g[u] || 0) < freeOf(u)) { g[u] = (g[u] || 0) + 1; c += q(u).cap; a += q(u).atk; }
    if (V.v.tech.siege6) while (a < foe && (g.siege || 0) < freeOf('siege')) { g.siege = (g.siege || 0) + 1; a += q('siege').atk; } // 地面部隊不夠才出動轟炸機
    return { g, ok: a >= foe * .75, full: c >= need };
  }
  function intelHTML(id) {
    const i = intel(id); if (!i) return ''; const m = Math.round((now() - i.t) / 60000), ago = m < 1 ? '剛剛' : m < 60 ? m + ' 分鐘前' : m < 1440 ? Math.round(m / 60) + ' 小時前' : Math.round(m / 1440) + ' 天前';
    return `<div class="eff"><span>估計可搶 <b>${fatNow(id)}</b>（${fatWord(fatNow(id))}）</span><span>守軍 ${list(i.u, V.map.find(o => o.id === id)?.rk, 1, V.map.find(o => o.id === id)?.mine)}</span><span class="sub">${ago}的情報</span></div>`;
  }
  const mins = ms => Math.max(1, Math.round(ms / 60000)) + ' 分鐘', flying = id => V.nukes.find(n => !n.foe && n.from === V.v.id && n.to === id);
  /** 核武時代才有的發射區塊；第一次按只問一次，第二次按才真的發射 */
  function nukeHTML(t) {
    const a = V.arsenal, n = flying(t.id); if (n) return `<div class="eff rad"><span>核彈正在飛過去，<b>${left(n.end)}</b>後命中。</span></div>`; if (!a || V.v.age < 6 || t.camp || t.lord || !a.ready) return '';
    if (panel.arm !== t.id) return `<button class="go alt" data-do="arm">發射核彈</button>`;
    return `<div class="eff rad"><span>飛行約 ${mins(a.flight)}，對方會收到警報。命中會炸掉約 ${Math.round(a.kill * 100)}% 守軍，主堡耐久減 ${E.NUKE.hit}，留下約 ${real(E.NUKE.rad)}輻射。</span><span>可能被防空飛彈攔下，對方也可能先飛走。發射後，附近的電腦村莊會聯手報復你。</span>${V.prot ? `<span class="bad">你的保護還剩 ${left(V.prot)}，發射後會立刻結束。</span>` : ''}${t.kin ? `<span class="bad">${esc(t.name)}是你的盟友，發射會被同盟除名。</span>` : ''}</div><div class="two"><button class="go alt" data-do="disarm">取消</button><button class="go" data-do="launch">確定發射</button></div>`;
  }
  /** 獲勝畫面：九位領主列隊稱臣 */
  function triumph() {
    const q = V.goal, lords = V.map.filter(o => o.lord).sort((a, b) => b.lord - a.lord);
    return `<h2>稱霸天下</h2><div class="hall throne" style="background-image:linear-gradient(#15100b66,#15100bd9),url(hero.webp)"><div><img class="crown" src="crown.webp" alt="皇冠" width="178" height="140"><b>${esc(V.v.name)}</b><p>第 ${q.won} 天守住王座之丘<br>九位領主全部稱臣</p></div></div>
      <h3>領主稱臣</h3><div class="men">${lords.map((o, i) => `<button class="man vow" style="--i:${i}" data-do="goto:${o.id}"><canvas data-town="${townArt(o)}"></canvas><span><b>${named(o.name, o.id)}</b><br><small>「${Talk.OATH[o.lord - 1]}」</small></span></button>`).join('')}</div>
      <p class="sub">領主不會再攻打你，你也不能再攻打他們。村莊可以繼續經營，想再玩一局就到「設定」重新開始。</p>`;
  }
  /** 被淘汰：整個畫面換成結算 */
  function ousted() {
    const o = V.out, box = $('out'); box.hidden = !o; if (!o || box.dataset.t === String(o.t)) return; box.dataset.t = o.t; show(null);
    const at = ['正中央', '中圈', '外圈'];
    box.innerHTML = `<h2 id="outT">止步${at[o.ring]}</h2><p>${o.by ? `${esc(o.by)}集滿九面王旗，正中央提前開放。` : `${at[o.to]}開放時，`}你的搶奪排第 ${o.rank} 名，前 ${o.n} 名才能晉級。</p><div class="tally"><span><b>${o.day}</b>天</span><span><b>${fmt(V.stat.loot)}</b>搶奪</span><span><b>${V.goal.flags}/${V.goal.of}</b>王旗</span></div><p>下次多出兵搶資源，名次就會往上。</p><button class="go" data-do="${online ? 'logout' : 'wipe'}">${online ? '登出' : '重新開始'}</button>`;
  }
  const protHTML = () => V.prot ? `<div class="eff"><span class="orb"></span><span>保護還剩 <b>${left(V.prot)}</b>。這段期間沒有人能攻擊你，但你攻擊別的村莊就會失去保護。</span></div>` : '';
  function targetPanel() {
    const t = V.map.find(o => o.id === target); if (!t) return '<h2>空地</h2>'; const me = V.v, d = E.dist(me, t);
    let h = `<h2>${named(t.name, t.id)}<small>${d.toFixed(1)} 格</small></h2>${t.clan && !t.me ? `<p class="of">${banner(t.clan, 24)}<b>${esc(t.clan)}</b>${t.kin ? '<span class="tag w">盟友</span>' : ''}</p>` : ''}`; if (t.me) return h + `<p class="sub">這是你的村莊。</p>${protHTML()}<button class="go" data-do="tab:town">回到城鎮</button>${flyHTML()}`;
    h += `<p class="sub">${t.mine ? `有守衛的礦坑。打贏一次帶回 ${1 + E.fx(me, 'ore')} 單位鈾，存量用完後約每 ${real(E.MINE.gap)}長回 1 單位。鈾是製造核彈的材料。` : t.camp ? '野狼的巢穴，藏著搶來的物資。清空後會慢慢恢復。' : `${t.npc ? '電腦村莊' : '真人玩家'}，${t.race ? badge(t.race) + E.RACES[t.race].name + '，' : ''}${E.AGES[t.age]}，規模 ${t.pop}${t.lord ? `。守軍約 ${t.men} 人。${t.liege ? '他是你的臣子' : t.flag ? '王旗已經到手' : '打飛他可奪得王旗'}` : ''}${t.npc && t.pop < 30 && !t.kin ? '。防守薄弱，適合出車' : ''}`}</p>`; if (!t.camp) h += `<button class="link" data-do="chat:${t.id}">寫信給${esc(t.name)}</button>`;
    if (t.liege) return h + `<div class="call"><span><b>已向你稱臣</b><br><small>「${Talk.OATH[t.lord - 1]}」</small></span></div>`;
    if (!t.camp) h += hpBar(t.hp) + `<p class="sub">再成功${hits(t.hp)}，就會被打飛。${t.lord ? `${t.flag ? '' : '打出最後一次的人才能拿到王旗。'}最後一次被打後，要隔${real(E.REVIVE.rest)}才開始修復，守軍則約${real(E.REVIVE.men)}補滿。` : ''}</p>`;
    if (t.rad > now()) h += `<div class="eff rad"><span>${ORE} 輻射還有 <b>${left(t.rad)}</b>，這段期間採集變慢，能搶的也只剩一半。</span></div>`;
    if (me.age < E.YOUNG) return h + `<div class="eff">${E.AGES[1]}還不能出兵，也不會被打。升到${E.AGES[E.YOUNG]}就開放。</div><button class="go" data-do="open:center">去領主廳</button>`; if (t.green) return h + `<div class="eff">對方還在${E.AGES[1]}，不能攻打。</div>`;
    if (t.kin) h += allyHTML(t); if (t.prot && !t.kin) return h + `<div class="eff"><span class="orb"></span><span>還有 <b>${left(t.prot)}</b>才能攻打</span></div>`; h += nukeHTML(t); h += intelHTML(t.id);
    const kinds = t.kin ? t.prot ? ['aid'] : ['raid', 'scout', 'aid'] : !t.camp && V.club.all.some(q => q.mine) ? ['raid', 'scout', 'muster'] : ['raid', 'scout']; if (!kinds.includes(kind) || t.kin && !panel.pick) kind = t.kin ? 'aid' : 'raid'; // 盟友預設是支援，免得誤按成攻擊
    h += `<div class="seg">${kinds.map(k => `<button class="${k === kind ? 'on' : ''}" data-do="kind:${k}">${E.KIND[k]}</button>`).join('')}</div>`;
    if (t.need && t.need.length && kind !== 'scout') return h + `<div class="eff"><span>先打贏領主 1 到 6，才能攻打這位領主。還差 ${t.need.join('、')}。</span></div>`;
    if (kind === 'muster') { if (V.club.muster) return h + (V.club.muster.to === t.id ? '' : '<p class="sub">一次只能發起一場集結。</p>') + musterHTML(); if (V.goal.hold || V.goal.trek) return h + '<div class="eff">守王座時不能集結。</div>'; h += levyHTML(); if (!willing().length) return h; }
    const kept = Object.fromEntries(E.UIDS.filter(u => inMuster(u)).map(u => [u, inMuster(u)])), stay = kind !== 'scout' && E.count(kept) ? `<div class="eff"><span>集結中，等出發：<b>${list(kept)}</b></span></div>` : ''; h += stay;
    const us = E.UIDS.filter(u => freeOf(u) > 0 && !!E.UNIT[u].scout === (kind === 'scout'));
    if (!us.length && stay) return h + '<p class="sub">其他部隊都不在村裡。集結出發或取消後，這些兵才能另外派出。</p>'; if (!us.length) return h + `<div class="eff">村裡沒有${kind === 'scout' ? myUnit('dog') : '可出征的部隊'}</div><button class="go" data-do="need:${kind === 'scout' ? 'pen' : 'barracks'}">去訓練</button>`;
    if (kind === 'muster') h += '<h3>我出的兵</h3>'; if (kind === 'raid') h += `<button class="go alt" data-do="suggest">依情報自動配兵</button>`;
    h += us.map(u => `<div class="u"><canvas data-unit="${u}"></canvas><div class="pick" style="grid-column:auto"><input id="sd-${u}" type="number" inputmode="numeric" min="0" placeholder="${myUnit(u)}" aria-label="${myUnit(u)}數量"><button data-do="fill:sd-${u}:${freeOf(u)}">全部 ${freeOf(u)}</button></div></div>`).join('');
    const ward = warded(t), cost = ward ? `<div class="eff ward" role="alert"><b>這次出兵會結束你的保護</b><span>保護還剩 ${left(V.prot)}。部隊一出發保護就立刻結束，其他玩家、電腦村莊和領主都能攻打你。</span><span>偵察和打狼穴不會結束保護。</span></div>` : '';
    if (kind === 'aid' && fullUp(t.id)) return h + `<div class="eff">已經有 ${V.club.team - 1} 隊援軍，連${esc(t.name)}最多 ${V.club.team} 隊。</div>`; if (kind === 'aid') return h + '<div class="eff" id="est"></div><p class="sub">援軍會留守到你召回，期間一樣佔你的人口、吃你的糧。不會結束你的保護。</p><button class="go" data-do="send">派出援軍</button>';
    if (kind === 'muster') return h + '<div class="eff" id="est"></div>' + (ward ? cost.replace('這次出兵', '集結部隊出發時').replace('部隊一出發保護', '保護') : '') + '<p class="sub">盟友到齊後自動一起出發。等待時你的兵留在村裡守家，不能另外派出。出發時還有多少就派多少。搶到的資源照各隊出兵的總造價分，兵越多、越貴，分到越多。王旗歸你。</p><button class="go" data-do="muster">發起集結</button>';
    if (t.kin && kind !== 'scout') return h + `<div class="eff" id="est"></div><div class="eff"><span class="bad">${esc(t.name)}是你的盟友。攻擊會被${esc(t.clan)}除名，全盟都會記得。</span></div>${panel.sure === t.id ? cost + '<div class="two"><button class="go alt" data-do="spare">取消</button><button class="go" data-do="send">背叛並出發</button></div>' : `<button class="go alt" data-do="turn:${t.id}">攻擊盟友</button>`}`;
    return h + '<div class="eff" id="est"></div>' + (ward && panel.warn === t.id ? cost + '<div class="two"><button class="go alt" data-do="stay">先不要</button><button class="go" data-do="send">結束保護並出發</button></div>' : '<button class="go" data-do="send">出發</button>');
  }
  /** 這次出兵會不會讓自己失去保護：打狼穴與偵察不會 */
  const warded = t => !!V.prot && !!t && !t.camp && (kind === 'raid' || kind === 'muster');
  const picked = () => { const g = {}; for (const u of E.UIDS) { const i = $('sd-' + u); const n = i ? Math.floor(+i.value) : 0; if (n > 0) g[u] = n; } return g; };
  function estimate() {
    const e = $('est'), t = V.map.find(o => o.id === target); if (!e || !t) return; const g = picked(); if (!E.count(g)) { e.textContent = '填入要派出的數量'; return; }
    if (kind === 'aid') {
      const ms = E.travelMs({ speed: V.speed }, V.v, t, g, V.v), sum = k => Math.round(Object.keys(g).reduce((s, u) => s + E.statOf(V.v, u)[k] * g[u], 0)), next = sosOf(t.id).find(m => m.end > now()), late = next && now() + ms >= next.end;
      e.innerHTML = `<span>單程 <b>${clock(ms)}</b></span><span>防步 <b>${sum('df')}</b></span><span>防${V.v.age > 4 ? '車' : '騎'} <b>${sum('dm')}</b></span>${next ? `<span class="${late ? 'bad' : ''}">${late ? '趕不上這一次，會留下來守下一次' : '趕得上這一次來襲'}</span>` : ''}`; return;
    }
    if (kind === 'muster') {
      const mine = Object.keys(g).reduce((s, u) => s + E.atkOf(V.v, u) * g[u], 0), pals = mates().reduce((n, q) => n + q.atk, 0), i = intel(t.id), risk = i ? (mine + pals) / danger(i, t.id) : 0;
      e.innerHTML = `<span>我 <b>${Math.round(mine)}</b></span><span>盟友 <b>${pals}</b></span><span>合計攻擊 <b>${Math.round(mine + pals)}</b></span><span>戰利品我分 <b>${Math.round(100 * E.worthOf(g, V.v) / Math.max(1, mates().reduce((n, q) => n + E.worthOf(q.u, { race: V.map.find(o => o.id === q.id)?.race }), E.worthOf(g, V.v))))}%</b></span>${risk ? `<span class="${risk < 1.3 ? 'bad' : ''}">${risk > 3 ? '幾乎沒有損失' : risk > 1.3 ? '會贏，有些損失' : '很可能打輸'}</span>` : '<span>還沒偵察，不知道勝算</span>'}`; return;
    }
    const a = Object.keys(g).reduce((s, u) => s + E.atkOf(V.v, u) * g[u], 0), i = intel(t.id), risk = i && kind !== 'scout' ? a / danger(i, t.id) : 0;
    e.innerHTML = `<span>單程 <b>${clock(E.travelMs({ speed: V.speed }, V.v, t, g, V.v))}</b></span>${kind === 'scout' ? '' : `<span>攻擊 <b>${Math.round(a)}</b></span><span>可搬 <b>${E.capacity(V.v, g)}</b>（${E.RES_NAME.grain}不佔）</span>`}${risk ? `<span class="${risk < 1.3 ? 'bad' : ''}">${risk > 3 ? '幾乎沒有損失' : risk > 1.3 ? '會贏，有些損失' : '很可能打輸'}</span>` : ''}`;
  }
  /* 支援盟友：sosOf 是正朝這位盟友來的敵軍，postOf 是我派去駐守的部隊 */
  const sosOf = id => V.club.sos.filter(m => m.to === id), postOf = id => V.club.post.find(g => g.to === id);
  const postRow = g => { const o = V.map.find(q => q.id === g.to); return `<div class="row"><span><span class="tag w">駐守中</span> ${o ? named(o.name, o.id) : ''}<br><span class="sub">${list(g.u)}</span></span><button class="pen" data-do="recall:${g.to}">召回</button></div>`; };
  const sosRow = m => { const o = V.map.find(q => q.id === m.to), a = V.map.find(q => q.id === m.from); return `<div class="row"><span><span class="tag l">遭攻擊</span> ${o ? named(o.name, o.id) : ''}<br><span class="sub">${a ? named(a.name, a.id) : '敵軍'} ${left(m.end)}後抵達</span></span><button class="pen" data-do="goto:${m.to}">支援</button></div>`; };
  const fullUp = id => { const l = V.club.guests[id] || []; return l.length >= V.club.team - 1 && !l.includes(V.v.id); };
  const allyHTML = t => { const g = postOf(t.id); return `<p class="sub">援軍 ${(V.club.guests[t.id] || []).length}/${V.club.team - 1} 隊</p>` + sosOf(t.id).map(m => { const a = V.map.find(q => q.id === m.from); return `<div class="feud"><span>${a ? named(a.name, a.id) : '敵軍'}來襲</span><span>${left(m.end)}</span></div>`; }).join('') + (g ? postRow(g) : ''); };
  const aidRow = m => { const o = V.map.find(q => q.id === m.from); return o ? `<div class="row"><span><span class="tag w">${m.join ? '集結' : '援軍'}</span> ${m.back ? '返回' : '來自'} ${named(o.name, o.id)}<br><span class="sub">${list(m.u, null, 1)}</span></span><span class="n">${left(m.end)}</span></div>` : ''; };
  const marchRow = m => { const o = V.map.find(q => q.id === (m.foe ? m.from : m.to)), n = o ? named(o.name, o.id) : ''; return `<div class="row"><span>${m.foe ? `<span class="tag l">來襲</span> 來自 ${n}` : `${m.back ? '從 ' + n + ' 返回' + (m.loot ? `，載 ${E.total(m.loot)}` : '') : (m.with ? '集結攻打' : E.KIND[m.kind]) + ' ' + n}<br><span class="sub">${list(m.u)}${m.with ? `，盟友 ${m.with.length} 隊共 ${m.with.reduce((n, g) => n + E.count(g.u), 0)} 人` : ''}</span>`}</span><span class="n">${left(m.end)}</span></div>${m.foe && (m.wave || m.host) && V.arsenal && V.arsenal.ready && V.arsenal.tact ? `<button class="go alt" data-do="strike:${m.id}">用核彈轟炸這支大軍</button>` : ''}`; };
  /* 集結：willing 是這次會來的盟友；musterHTML 是進行中的集結 */
  const willing = () => V.club.levy.filter(q => !q.why).sort((a, b) => b.atk - a.atk), mates = () => { const l = willing(); return panel.men ? l.filter(q => panel.men.includes(q.id)) : l.slice(0, V.club.team - 1); }, palName = id => { const o = V.map.find(q => q.id === id); return o ? named(o.name, o.id) : ''; };
  const WHY = { rest: q => `剛出過兵，${left(q.until)}後再來`, safe: () => '保護中，不出兵', no: () => '這次不想參加', few: () => '兵太少', far: () => '太遠，趕不過來' };
  const levyHTML = () => { const can = willing(), on = mates(); return `<h3>${can.length ? `選盟友 ${on.length}/${V.club.team - 1} 隊` : '目前沒有盟友能來'}</h3>${can.length ? `<p class="sub">連你最多 ${V.club.team} 隊。盟友會先走到你這裡。</p>` : ''}${can.map(q => { const o = V.map.find(m => m.id === q.id), y = on.includes(q); return `<button class="row mate${y ? ' on' : ''}" aria-pressed="${y}" data-do="mate:${q.id}"><i></i><span><b>${esc(o.name)}</b><br><span class="sub">${list(q.u, null, 1)}，攻擊 ${q.atk}</span></span><span class="n">${clock(q.ms)}到</span></button>`; }).join('')}${V.club.levy.filter(q => q.why).map(q => `<div class="row"><span>${palName(q.id)}<br><span class="sub">${WHY[q.why](q)}</span></span></div>`).join('')}`; };
  function musterHTML() {
    const g = V.club.muster, here = g.men.filter(q => !q.end).length;
    return `<div class="call"><span><b>集結中，攻打${palName(g.to)}</b><br><small>盟友到了 ${here}/${g.men.length} 隊，到齊就自動出發。</small></span></div><div class="row"><span><span class="tag">我</span> <span class="sub">${list(g.u)}</span></span></div>${g.men.map(q => `<div class="row"><span><span class="tag w">${q.end ? '趕來中' : '已到達'}</span> ${palName(q.from)}<br><span class="sub">${list(q.u, null, 1)}，攻擊 ${q.atk}</span></span>${q.end ? `<span class="n">${left(q.end)}</span>` : ''}</div>`).join('')}<div class="two"><button class="go alt" data-do="musterOff">取消集結</button><button class="go" data-do="musterNow"${here ? '' : ' disabled'}>不等了，出發</button></div>`;
  }
  const icon = k => `<canvas data-build="${k}"></canvas>`;
  /* ---- 同盟與世界消息 ---- */
  /* 每個同盟一面旗：[旗面顏色, 分色方式, 紋章]。紋章畫在 24 格見方，用描邊的寫成 { d, w } */
  const FLAGS = {
    鐵砧盟: ['#46505c', 1, 'M4.500 6H22v2.200c-3.500.3-5.700 1.700-6 4L17.500 15H19v3.500H6V15h1.500l1.300-2.800C8.500 9.700 6 9.300 2 8.800V6z'],
    麥穗會: ['#8a6418', 0, 'M11.200 9h1.600v14h-1.600zM12 1c2 2 2 5 0 7-2-2-2-5 0-7zM11 12.500C8 12.500 6 10.500 6 7.500c3 0 5 2 5 5zM13 12.500c3 0 5-2 5-5-3 0-5 2-5 5zM11 18c-3 0-5-2-5-5 3 0 5 2 5 5zM13 18c3 0 5-2 5-5-3 0-5 2-5 5z'],
    狼煙盟: ['#7d1f1a', 2, 'M12.500 1c.6 4.500 6.500 6.800 6.500 13a7 7 0 0 1-14 0c0-3.500 2.400-4.800 2.800-8.200 1.700 1 2.500 2.200 2.700 4C12.300 8 13 4.500 12.500 1zM12 13c-1.500 1.800-2.500 2.700-2.500 4.500a2.500 2.500 0 0 0 5 0c0-1.800-1-2.700-2.500-4.500z'],
    巨熊盟: ['#35304a', 3, 'M12 11c3.600 0 7 3.300 7 7 0 2.800-2 4.200-4 3.900-1.200-.2-2-.6-3-.6s-1.800.4-3 .6c-2 .3-4-1.100-4-3.900 0-3.700 3.400-7 7-7zM1.4 11.2a2 2.7 0 1 0 4 0 2 2.7 0 1 0-4 0zM6.5 6.9a2.1 2.9 0 1 0 4.2 0 2.1 2.9 0 1 0-4.2 0zM13.3 6.9a2.1 2.9 0 1 0 4.2 0 2.1 2.9 0 1 0-4.2 0zM18.6 11.2a2 2.7 0 1 0 4 0 2 2.7 0 1 0-4 0zM2.300 7.700 1 3.800l2.800 3.700zM7.700 3.200 7.500-.800l2 3.800zM16.300 3.200l.2-4-2 3.800zM21.700 7.700 23 3.800l-2.800 3.700z'],
    灰塔盟: ['#5d666f', 0, 'M5.500 2h3v2.200h2V2h3v2.200h2V2h3v6.500H17V20h2.500v2.500h-15V20H7V8.500H5.500zM10.300 20h3.400v-4a1.700 1.700 0 0 0-3.400 0z'],
    金橡盟: ['#3f5a24', 1, 'M4.500 10.500C4.500 6.500 7.500 4.500 11 4.300V1.500h2v2.800c3.500.2 6.500 2.200 6.500 6.200zM6 12h12c0 5.500-3 9-6 11-3-2-6-5.500-6-11z'],
    赤潮會: ['#a13423', 2, { d: 'M1.500 8c3.500-4 7 4 10.500 0s7 4 10.500 0M1.500 13.500c3.500-4 7 4 10.500 0s7 4 10.500 0M1.500 19c3.500-4 7 4 10.500 0s7 4 10.500 0', w: 2.4 }],
    北風盟: ['#2f4a66', 3, 'M12 0l2.300 9.700L24 12l-9.700 2.300L12 24l-2.300-9.700L0 12l9.700-2.300zM5 5l4.200 2.600-1.600 1.600zM19 5l-2.600 4.200-1.600-1.600zM19 19l-4.200-2.600 1.600-1.600zM5 19l2.600-4.200 1.600 1.600z'],
    鹿角會: ['#5b3a22', 0, { d: 'M12 22.500v-6M12 16.500C7.500 15.500 4.500 11.500 5 3.500M5 9.500 1.800 6M6.500 13.200 2 12.800M8.200 15 9.500 7M12 16.500c4.500-1 7.500-5 7-13M19 9.500 22.200 6M17.500 13.200l4.500-.4M15.800 15 14.500 7', w: 2 }],
    白鹽盟: ['#3f7480', 1, 'M12 1l4.500 6v11L12 23l-4.500-5V7zM6 10v9l-4-3.500V13zM18 10v9l4-3.500V13z'],
    銅鐘會: ['#8f4e1e', 3, 'M10 3.500a2 2 0 0 1 4 0c3.200 1 4.500 4 4.500 7.500 0 4 1 5.300 2.500 6.500H3c1.500-1.200 2.500-2.500 2.500-6.500 0-3.500 1.300-6.500 4.500-7.500zM9 19h6a3 3 0 0 1-6 0z'],
    夜火盟: ['#28335e', 2, 'M13.500 2A10.300 10.300 0 1 0 22 16.500 9 9 0 0 1 13.500 2zM18.500 3l1 2.800 2.800 1-2.800 1-1 2.800-1-2.800-2.800-1 2.800-1z'],
    石橋盟: ['#55604a', 0, 'M1 8.500c7-4.500 15-4.500 22 0V20h-4.500a6.500 6.500 0 0 0-13 0H1z'],
    銀葉會: ['#2f6a55', 1, 'M21.500 2.500c.8 12.500-4.500 18-14.300 16.700L4 22.500 2 20.700l3-3.300C3.700 8 9.500 2.800 21.500 2.500zM16.800 6.500 6.500 16.800l1 .9z'],
    雷鼓盟: ['#5f2c63', 3, 'M14.500 0 4 13.500h6.500L8 24l12-14.500h-6.800z'],
    長河會: ['#1f5f7d', 2, { d: 'M6 1.500c6 6-5 14 1 21M12 1.500c6 6-5 14 1 21M18 1.500c6 6-5 14 1 21', w: 2.3 }],
  };
  const PARTS = ['', '<path d="M30 8h22v66L30 62z" fill="#0002"/>', '<path d="M8 8h44v11H8z" fill="#0003"/>', '<path d="M8 40 52 14v60L30 62 8 74z" fill="#0002"/>'];
  const hueOf = name => (FLAGS[name] || ['#5f523f'])[0];
  /** 同盟旗幟；沒有名字時是一面空白旗 */
  function banner(name, w) {
    const [c, p, e] = FLAGS[name] || ['#6b6254', 0, 'M12 4v7h7v2h-7v7h-2v-7H3v-2h7V4z'], mark = e.d ? `<path d="${e.d}" fill="none" stroke="currentColor" stroke-width="${e.w}" stroke-linecap="round" stroke-linejoin="round"/>` : `<path d="${e}" fill="currentColor" fill-rule="evenodd"/>`;
    return `<svg class="banner" viewBox="0 0 60 80" width="${w}" height="${w * 4 / 3}" aria-hidden="true"><path d="M8 7h44v67L30 62 8 74z" fill="${c}"/>${PARTS[p]}<path d="M13 8c3 20-2 38 0 62M27 8c-2 18 3 36 1 54M44 8c3 20-3 38 0 60" stroke="#000" stroke-opacity=".16" stroke-width="3" fill="none"/><path d="M19 8c2 18-2 36 0 58M36 8c2 18-2 34 0 56" stroke="#fff" stroke-opacity=".12" stroke-width="3" fill="none"/><path d="M10.200 7v63.200L30 59.500l19.800 10.700V7" fill="none" stroke="#d9b25c" stroke-width="1.800"/><g transform="translate(14.500 18) scale(1.290)" color="#1a120a" opacity=".45">${mark}</g><g transform="translate(14.500 16.500) scale(1.290)" color="#f0d28a">${mark}</g><path d="M4 3.500h52v5H4z" fill="#6b4a2a"/><path d="M4 3.500h52v1.700H4z" fill="#a07a4c"/><circle cx="4" cy="6" r="3.700" fill="#d9b25c"/><circle cx="56" cy="6" r="3.700" fill="#d9b25c"/></svg>`;
  }
  const offerHTML = () => { const f = V.club.offer; return `<div class="call">${banner(f.name, 48)}<span><b>${esc(f.name)}</b>邀請你加入<br><small>盟友不會打你，敵軍來襲時可能派兵幫你守。你也不能打他們。還剩 ${left(f.until)}。</small></span></div><div class="two"><button class="go alt" data-do="join:no">婉拒</button><button class="go" data-do="join:yes">加入同盟</button></div>`; };
  const pleaHTML = () => { const q = V.club.plea; return `<div class="call plea"><span><b>盟友求援</b><br><small>半天內打贏${named(q.name, q.to)}，全盟對你的信任會提高。還剩 ${left(q.until)}。</small></span><button class="go" data-do="goto:${q.to}">前往</button></div>`; };
  const NEWS = { clan: ['同盟', ''], stab: ['背叛', ' l'], war: ['戰事', ' l'], fall: ['擊飛', ''], flag: ['王旗', ' w'], nuke: ['核彈', ' l'], age: ['時代', ' w'] };
  const newsHTML = () => V.news.map(n => { const [k, c] = NEWS[n.k] || ['消息', ''], o = V.map.find(o => o.id === n.v && !o.shut); return `<${o ? `button data-do="goto:${o.id}"` : 'div'} class="row"><span><span class="tag${c}">${k}</span> ${mark(n.x, n.pl)}<br><span class="st">${sentAt(n)}</span></span></${o ? 'button' : 'div'}>`; }).join('') || '<p class="sub">目前還沒有大事發生。</p>';
  /** 同盟首頁；panel.tab 有值時是某個同盟的頁面 */
  function clubHTML() {
    const c = V.club, my = c.all.find(q => q.mine), who = id => V.map.find(o => o.id === id), at = panel.tab && c.all.find(q => q.id === panel.tab), show = at || my, place = q => [...c.all].sort((a, b) => b.pop - a.pop).indexOf(q) + 1;
    const pic = age => `style="background-image:linear-gradient(90deg,#15100be8 20%,#15100b99 60%,#15100b33),url(hero-${age}.webp)"`, thumb = o => `<canvas data-town="${townArt(o)}"></canvas>`;
    const man = q => id => { const o = who(id); return !o ? '' : `<div class="man${o.me ? ' me' : ''}"><button data-do="${o.me ? 'tab:town' : 'goto:' + id}">${thumb(o)}<span><b>${esc(o.name)}</b> ${xy([o.x, o.y])}${id === q.head ? ' <i class="lead">盟主</i>' : ''}<br><small>${E.AGES[o.age]}，規模 ${o.pop}${o.me ? '' : `，${E.dist(V.v, o).toFixed(1)} 格`}</small></span></button>${o.me ? '<small>你</small>' : `<button class="pen" data-do="chat:${id}">寫信</button>`}</div>`; };
    const crew = q => `<div class="men">${[...q.men].sort((a, b) => (b === q.head) - (a === q.head) || (who(b)?.pop || 0) - (who(a)?.pop || 0)).map(man(q)).join('')}</div>`;
    let h = '<h2>同盟</h2>';
    if (show) h += `<div class="hall" ${pic(who(show.head)?.age || 1)}>${banner(show.name, 84)}<div><b>${esc(show.name)}</b><dl><div><dt>成員</dt><dd>${show.men.length}</dd></div><div><dt>總規模</dt><dd>${show.pop}</dd></div><div><dt>排名</dt><dd>${place(show)}</dd></div></dl></div></div>${show.foe ? `<div class="feud">${banner(show.foe, 26)}<span>正和<b>${esc(show.foe)}</b>交戰</span><span>${left(show.until)}</span></div>` : ''}`;
    else h += `<div class="hall" ${pic(V.v.age)}>${banner('', 84)}<div><b>尚未加入</b><p>附近的同盟會寫信邀請你，也可以寫信給成員，說你想加入。</p></div></div>`;
    if (at) return h + `<h3>成員</h3>${crew(at)}`;
    if (my) {
      if (c.plea) h += pleaHTML(); if (c.muster) h += `<h3>集結</h3>${musterHTML()}`;
      if (c.aid.length || V.aid.some(m => !m.join)) h += `<h3>來幫你守城的盟友</h3>${c.aid.map(g => { const o = who(g.from); return `<div class="row"><span><span class="tag w">駐守中</span> ${o ? named(o.name, o.id) : ''}<br><span class="sub">${list(g.u, null, 1)}${g.end ? `<br>再待 ${left(g.end)}` : ''}</span></span><button class="pen" data-do="sendHome:${g.from}">取消</button></div>`; }).join('')}${V.aid.filter(m => !m.join).map(aidRow).join('')}`;
      if (c.sos.length) h += `<h3>盟友遭到攻擊</h3>${c.sos.map(sosRow).join('')}`;
      const mine = V.m.filter(m => m.kind === 'aid'); if (c.post.length || mine.length) h += `<h3>我派出的援軍</h3>${c.post.map(postRow).join('')}${mine.map(marchRow).join('')}`;
      h += `<h3>盟友</h3><p class="sub">點盟友就能派兵支援。敵軍通常幾分鐘就到，可以先派兵駐守。想一起進攻，就點地圖上的玩家或領主，選「集結」。</p>${crew(my)}`;
    } else if (c.offer) h += offerHTML();
    const rest = c.all.filter(q => !q.mine);
    h += `<h3>${my ? '其他同盟' : '各地同盟'}</h3>${rest.length ? `<div class="clans">${rest.map(q => `<button data-do="clan:${q.id}" style="--c:${hueOf(q.name)}">${banner(q.name, 44)}<span><b>${esc(q.name)}</b><small>${q.men.length} 村 規模 ${q.pop}</small>${q.foe ? `<em>${my && q.foe === my.name ? '與你交戰' : '交戰中'}</em>` : ''}</span></button>`).join('')}</div>` : '<p class="sub">還沒有村莊結盟，大約第 2 天會出現。</p>'}`;
    if (my) h += panel.quit ? `<div class="eff"><span>確定退出${esc(my.name)}？盟友會有點失望，之後也可能打你。</span></div><div class="two"><button class="go alt" data-do="quit:no">取消</button><button class="go" data-do="quitClub">確定退出</button></div>` : '<button class="link quit" data-do="quit:yes">退出同盟</button>';
    return h;
  }
  /** 晉級名次：第幾名以前能進下一圈 */
  function cutHTML(l) {
    const me = l.list.find(r => r.me), last = l.list[l.n - 1], over = l.rank > l.n, gap = over && last ? last.n - me.n + 1 : 0, miss = V.stage === 1 && l.rank <= l.n ? lacking() : [];
    return `<div class="eff cut${over ? ' out' : ''}"><span>你排第 <b>${l.rank}/${l.of}</b> 名，${over ? `再搶 <b>${fmt(gap)}</b> 就能晉級` : '目前可以晉級'}</span><span>還有 <b>${left(l.end)}</b></span></div><p class="sub">時間到，搶奪前 ${l.n} 名進入${l.to}，其他村莊直接淘汰，${l.from}關閉。領主一定會跟著進去。盟友關係不影響名次。${l.safe ? '這次是更新前的進度，不會淘汰你。' : ''}</p>${l.top !== null ? `<p class="sub">只要有人集滿 ${V.goal.of} 面王旗，正中央就會立刻開放，照當時的名次晉級，不等倒數。${l.top && l.top.n ? `目前最多的是${l.top.me ? '你' : esc(l.top.name)}，<b>${l.top.n} 面</b>。` : '目前還沒有人拿到王旗。'}</p>` : ''}${miss.length ? `<p class="sub want"><b>王旗還差 ${miss.length} 面</b>：${miss.map(o => esc(o.name)).join('、')}。沒集滿也能晉級，但進不了王座之丘。</p>` : ''}`
      + l.list.map((r, i) => `${i === l.n ? `<div class="line-cut">以下淘汰</div>` : ''}<button class="row ${r.me ? 'me' : ''}${i >= l.n ? ' low' : ''}" data-do="goto:${r.vid}"><span>${i + 1}　${named(r.name, r.vid)}</span><span class="n">${fmt(r.n)}</span></button>`).join('');
  }
  function rankHTML() {
    const l = V.league, by = panel.by || (l ? 'cut' : 'loot'), tabs = [...(l ? [['cut', '晉級']] : []), ['loot', '搶奪'], ['pop', '規模'], ['off', '進攻'], ['def', '防守']], seg = `<div class="seg by">${tabs.map(([k, n]) => `<button class="${by === k ? 'on' : ''}" data-do="by:${k}">${n}</button>`).join('')}</div>`;
    if (by === 'cut' && l) return seg + cutHTML(l);
    const rows = [...V.rank].sort((a, b) => b[by] - a[by] || b.pop - a.pop);
    return `<p class="sub">你在 ${rows.length} 村中第 ${rows.findIndex(r => r.me) + 1} 名</p>${seg}${rows.map((r, i) => `<button class="row ${r.me ? 'me' : ''}" data-do="goto:${r.vid}"><span>${i + 1}　${named(r.name, r.vid)}${r.npc ? ' <span class="tag">電腦</span>' : ''}<br><span class="st">${E.AGES[r.age]}</span></span><span class="n">${fmt(r[by])}</span></button>`).join('')}`;
  }
  /* ---- 信件 ---- */
  /* 更新公告（updates.js）：同一天（台灣時間）的更新合成一封，看過當天的信以後，同一天再加的內容不會又跳未讀。看到第幾筆記在存檔裡，換裝置不會重複提醒；新開的局從最新一筆算起 */
  const dayOf = u => u.at.slice(0, 10), daily = () => { const m = new Map(); for (const u of UPDATES) m.set(dayOf(u), [...(m.get(dayOf(u)) || []), u]); return [...m].reverse(); };
  const readTo = () => W ? W.post || 0 : +store.get('cheyang-post') || 0, newest = () => UPDATES.reduce((n, u) => Math.max(n, u.id), 0), notices = () => { const seen = UPDATES.filter(u => u.id <= readTo()).pop(), d = seen ? dayOf(seen) : ''; return daily().filter(([k]) => k > d).length; };
  function noticed() { if (readTo() >= newest()) return; if (W) { W.post = newest(); save(); } else store.set('cheyang-post', newest()); }
  const unread = () => Object.values(V.mail).reduce((n, l) => n + l.filter(m => m.fresh).length, 0) + notices();
  const sentAt = m => { const t = m.at || m.t - skew, d = Date.now() - t; return d < 6e4 ? '剛剛' : d < 36e5 ? Math.floor(d / 6e4) + ' 分鐘前' : new Date(t).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }); };
  function mailHTML() {
    const rows = Object.entries(V.mail).map(([id, l]) => ({ o: V.map.find(o => o.id === id), l })).filter(q => q.o && q.l.length).sort((a, b) => b.l[b.l.length - 1].id - a.l[a.l.length - 1].id), had = new Set(rows.map(q => q.o.id));
    const line = (o, sub, n, on) => `<button class="row${on ? ' new' : ''}" data-do="chat:${o.id}"><span class="ml"><b>${esc(o.name)}</b> ${face(o)} ${xy([o.x, o.y])}<br><span class="st">${sub}</span></span>${n}</button>`;
    const day = daily()[0], u = day && day[1][day[1].length - 1], k = notices(), post = u ? `<button class="row${k ? ' new' : ''}" data-do="notice"><span class="ml"><b>更新公告</b> <span class="tag">官方</span><br><span class="st">${esc(u.title)}${day[1].length > 1 ? `，共 ${day[1].length} 項更新` : ''}</span></span><span class="n st">${k ? `<em class="dot">未讀 ${k}</em>` : sentAt({ at: Date.parse(u.at) })}</span></button>` : '';
    return post + (rows.map(({ o, l }) => { const m = l[l.length - 1], n = l.filter(q => q.fresh).length; return line(o, (m.me ? '你：' : '') + esc(m.x), `<span class="n st">${n ? `<em class="dot">未讀 ${n}</em>` : sentAt(m)}</span>`, n); }).join('') || '<p class="sub">還沒有信。</p>')
      + `<h3>寫信給</h3>${V.map.filter(o => !o.camp && !o.me && !o.shut && !had.has(o.id)).sort((a, b) => E.dist(V.v, a) - E.dist(V.v, b)).map(o => line(o, `${E.AGES[o.age]}，${E.dist(V.v, o).toFixed(1)} 格`, '')).join('')}`;
  }
  const noticeHTML = () => `<div class="who"><h2>更新公告</h2><p class="sub">每天最多一封，寫著當天改了什麼</p></div><div class="chat">${daily().map(([d, l]) => `<h3>${+d.slice(5, 7)} 月 ${+d.slice(8)} 日的更新</h3><div class="msg post"><p>${l.map(u => `<b>${esc(u.title)}</b>${u.x.map(t => `<span>${esc(t)}</span>`).join('')}`).join('')}</p></div>`).join('')}</div>`;
  function chatHTML(id) {
    if (id === 'post') return noticeHTML();
    const o = V.map.find(o => o.id === id), l = V.mail[id] || []; if (!o) return '<h2>找不到這個村莊</h2>';
    return `<div class="who"><h2>${esc(o.name)}</h2><p class="sub">${face(o)} ${xy([o.x, o.y])}　${panel.from && panel.from.t === 'target' ? '<button class="link" data-do="mails">全部信件</button>' : `<button class="link" data-do="goto:${id}">在地圖上查看</button>`}</p></div><div class="chat">${l.map(m => `<div class="msg ${m.me ? 'mine' : ''}"><p>${m.me ? esc(m.x) : mark(m.x, m.pl)}</p><small>${sentAt(m)}</small></div>`).join('') || '<p class="sub">還沒有往來，寫第一封信吧。</p>'}</div>
      ${V.club.offer && V.club.offer.from === id ? `<div class="ask">${offerHTML()}</div>` : ''}${V.club.plea && V.club.plea.from === id ? `<div class="ask">${pleaHTML()}</div>` : ''}<div class="write"><div class="quick">${[['beg', '求饒'], ['peace', '講和'], ['threat', '嗆聲'], ['trash', '垃圾話']].map(([k, n]) => `<button data-do="quick:${k}">${n}</button>`).join('')}</div><div class="pick"><input id="letter" maxlength="120" placeholder="寫給${esc(o.name)}" aria-label="信件內容" enterkeyhint="send" autocomplete="off"><button data-do="mail">寄出</button></div></div>`;
  }
  /* 上一頁：在面板裡點到另一個面板時，記下原本的面板與捲動位置；從主畫面直接打開的第一層沒有上一頁 */
  const leave = () => panel && { ...panel, id: target, scene, top: $('body').scrollTop }, pageOf = p => [p.t, p.i, p.rep, p.to, p.tab, p.t === 'target' ? p.id || target : ''].join();
  function trail(old) {
    if (!panel || !old || pageOf(panel) === pageOf(old)) return; let f = old; for (let q = old; q; q = q.from) if (pageOf(q) === pageOf(panel)) f = q.from || null; // 回到走過的頁面就接回當時的上一頁，不會越疊越長
    panel.from = f; drawPanel();
  }
  /** 核彈戰報的內容 */
  const nukeRep = r => {
    if (r.miss) return `<div class="side">${r.miss === 'shot' ? r.foe ? '防空飛彈在空中攔下了核彈，村莊沒有損失。' : '對方的防空飛彈在空中攔下了核彈。' : r.foe ? '核彈落在你原本的位置，那裡已經沒有人了。' : '核彈命中前，對方已經飛到別的地方。'}</div>`;
    return `<div class="side"><b>${r.army ? '大軍' : `${townAt(r.to, r.toId, r.ta)}的守軍`}</b>${list(r.guard, r.rk?.d, !r.foe)}<br>損失 ${list(r.lostD, r.rk?.d, !r.foe)}${r.folk ? `<br>村民損失 ${r.folk} 人` : ''}${r.dent ? `<br>主堡耐久減 ${r.dent}，剩 ${r.hp}` : ''}</div>${r.army ? '' : `<div class="side">${ORE} 輻射約 ${Math.round((r.rad - r.t) / 36e5)} 小時內讓採集變慢，能搶的資源也變少。</div>`}`;
  };
  const chatEnd = () => { const b = $('body'); b.scrollTop = b.scrollHeight; };
  const PANEL = {
    unit() {
      const u = panel.u, vil = u === 'villager', n = vil ? V.v.p.length - 4 : freeOf(u), q = vil ? null : E.statOf(V.v, u);
      return `<h2>${vil ? '村民' : myUnit(u)}<small>${vil ? V.v.p.length : n} 人</small></h2>${q ? `<p class="sub">${role(u)}</p><div class="eff"><span>攻 <b>${+q.atk.toFixed(1)}</b></span><span>${dfs()[0]} <b>${+q.df.toFixed(1)}</b></span><span>${dfs()[1]} <b>${+q.dm.toFixed(1)}</b></span><span>人口 <b>${E.UNIT[u].up}</b></span></div>` : ''}<h3>解散</h3><p class="sub">解散後人口會空出來，資源不退還。${vil ? '至少要留 4 名村民。' : ''}</p><div class="pick"><input id="dz" type="number" inputmode="numeric" min="1" value="1" aria-label="解散數量"><button data-do="fill:dz:${Math.max(0, n)}">最多 ${Math.max(0, n)}</button><button class="go" data-do="dismiss:${u}" ${n > 0 ? '' : 'disabled'}>解散</button></div>`;
    },
    /** 集滿王旗後的快捷鍵：說明後果與還差的條件，再按一次才真的宣布獨立 */
    free() {
      const q = V.goal, T = E.THRONE, no = q.why || lacks(q.cost);
      return `<h2>宣布獨立</h2><p class="sub">九面王旗都到手了。宣布獨立後，在外的部隊立刻回村，全村用 ${real(T.trek)}遷往王座之丘，領主的圍攻從抵達後開始，約每 ${real(T.gap)}一波，共 ${T.waves} 波。守住一天半就獲勝。</p><p class="sub">這段期間其他玩家照常來襲。失守會退回原地，王旗保留，半天後能再挑戰。</p><div class="top">${costHTML(q.cost)}</div>${q.wait ? `<p class="sub">元氣恢復還要 ${left(q.wait)}</p>` : ''}<button class="go" data-do="throne" ${no ? 'disabled' : ''}>${no || '確定，宣布獨立'}</button><button class="link" data-do="goalAll">看爭霸進度與九位領主</button>`;
    },
    goal() {
      const q = V.goal, v = V.v, yes = '<span class="tag w">達成</span>', step = (ok, t, x) => `<div class="row"><span>${t}</span><span class="n st">${ok ? yes : x}</span></div>`, known = E.known(v), T = E.THRONE;
      if (q.won) return triumph();
      let h = `<h2>霸業<small>第 ${q.day} 天</small></h2>`;
      if (q.hold) h += `<div class="eff"><span>守住王座還要 <b>${left(q.hold.end)}</b></span><span>已來 <b>${q.hold.n}/${q.hold.of}</b> 波</span><span>守備 <b>${V.power}</b></span></div><p class="sub">只要被攻破一次就會退回原地，離線時也會被打。隨時補兵，多練弓箭手和長矛兵。</p>`;
      else if (q.trek) h += `<div class="eff"><span>全村遷往王座之丘，<b>${left(q.trek.end)}</b>後抵達</span></div>`;
      else h += `<p class="sub">打敗九位領主、集滿王旗，再宣布獨立，把村莊搬到地圖正中央的王座之丘，守住一天半就獲勝。</p><p class="sub">王座之丘只有集滿王旗、宣布獨立的人能進去${q.opens ? `，還要 ${left(q.opens)} 開放` : ''}。</p>${V.league ? `<button class="row" data-do="cut"><span><b>晉級${V.league.to}</b><br><span class="st">搶奪前 ${V.league.n} 名才能進去，還有 ${left(V.league.end)}</span></span><span class="n ${V.league.rank > V.league.n ? 'bad' : ''}">第 ${V.league.rank} 名</span></button>` : ''}${q.flags < q.of && V.stage < 2 ? `<p class="sub want"><b>王旗還差 ${q.of - q.flags} 面</b>：${lacking().map(o => esc(o.name)).join('、')}</p>` : ''}`;
      if (!q.hold && !q.trek) h += step(v.age >= 4, `進入${E.AGES[4]}`, E.AGES[v.age]) + step(known >= T.known, `完成 ${T.known} 項研究`, `${known}/${T.known}`) + step(q.flags >= q.of, `集滿 ${q.of} 面王旗`, `${q.flags}/${q.of}`) + `<div class="top">${costHTML(q.cost)}</div>${q.wait ? `<p class="sub">元氣恢復還要 ${left(q.wait)}</p>` : ''}<button class="go" data-do="free" ${q.why || lacks(q.cost) ? 'disabled' : ''}>${q.why || lacks(q.cost) || '宣布獨立'}</button><p class="sub">宣布獨立後全村遷往王座之丘，路程 ${real(T.trek)}。抵達後約每 ${real(T.gap)}有一波領主圍攻，其他玩家照常來襲。圍攻共 ${T.waves} 波，越來越強。失守會退回原地，王旗保留，半天後能再挑戰。每次失守，守軍防禦多 8%，最多 32%。${v.grit ? `目前 +${Math.round(v.grit * 100)}%。` : ''}</p>`;
      return h + `<h3>九位領主</h3><p class="sub">把領主的主堡耐久打到 0，他會被打飛，打出最後一次的人拿到王旗。還沒打飛的領主，約每 ${real(E.HOST.gap)}會輪流派一位來征討。外圈階段去打領主，他們會提早來。</p>${V.map.filter(o => o.lord).sort((a, b) => a.lord - b.lord).map(o => `<button class="row" data-do="goto:${o.id}"><span><b>${named(o.name, o.id)}</b><br><span class="st">守軍約 ${o.men} 人　${E.dist(v, o).toFixed(1)} 格</span></span>${o.flag ? '<span class="tag w">已得王旗</span>' : o.shut ? `<span class="n st">${left(o.shut)} 後開放</span>` : o.need && o.need.length ? '<span class="n st">先打贏 1 到 6</span>' : `<span class="n st">強度 ${o.lord}</span>`}</button>`).join('')}`;
    },
    tech() { return panel.tab ? branchHTML(panel.tab) : hubHTML(); },
    build() {
      const v = V.v; return `<h2>建造</h2><p class="sub">選一種，再點地圖決定位置。</p><div class="shop">${Object.keys(E.BUILD).filter(k => k !== 'center').map(k => { const d = E.BUILD[k], ok = v.age >= d.age && !E.atMax(v, k), n = E.own(v, k); return `<button data-do="build:${k}" ${ok ? '' : 'disabled'}>${icon(k)}<b>${bName(k)}${n ? ` <i>${n}${E.maxOf(v, k) < 1e9 ? '/' + E.maxOf(v, k) : ''}</i>` : ''}</b><span class="st">${ok ? d.desc : v.age < d.age ? E.AGES[d.age] + '解鎖' : k === 'house' && v.age < 4 ? '升級時代可再蓋 5 棟' : `已達上限 ${d.max} 座`}</span>${costHTML(d.cost)}</button>`; }).join('')}</div>`;
    },
    crew() {
      const c = V.crew; return `<h2>村民分工<small>${V.v.p.length} 人</small></h2><p class="sub">工作做完的村民會自動接最近的工作。剛出生的會等你指派，按加號會先派他們。村民越多，每人採得越少，想要更多資源就出車去搶。</p>${E.RES.map(r => `<div class="crew">${ico(r)}<span><b>${E.RES_NAME[r]}</b><br><span class="st">${Math.floor(stock(r))} / ${V.cap}　每小時 ${perHour(r)}</span></span><button data-do="shift:${r}:-1" aria-label="${E.RES_NAME[r]}減一人">－</button><b class="cn">${c[r]}</b><button data-do="shift:${r}:1" aria-label="${E.RES_NAME[r]}加一人">＋</button></div>`).join('')}<div class="eff"><span>施工 <b>${c.build}</b></span><span>待指派 <b>${c.idle}</b></span><span>人口 <b>${V.pop}/${V.popCap}</b></span></div><button class="link" data-do="unit:villager">讓村民離開，騰出人口</button><div class="two"><button class="go" data-do="open:center">培育村民</button><button class="go alt" data-do="build:house">蓋農舍</button></div>`;
    },
    cars() {
      const v = V.v, out = [...V.inc, ...V.m].sort((a, b) => a.end - b.end);
      const row = o => {
        const i = intel(o.id), f = fatNow(o.id), m = V.m.find(q => q.to === o.id && !q.back && q.kind === 'raid');
        return `<div class="car"><canvas data-fat="${f == null ? 60 : f}"></canvas><button class="nm" data-do="goto:${o.id}">${badge(o.race)}<b>${esc(o.name)}</b> ${xy([o.x, o.y])} <span class="st">${E.dist(v, o).toFixed(1)} 格${o.camp ? '' : `　規模 ${o.pop}${o.hp < E.KEEP ? `　耐久 ${o.hp}` : ''}`}</span><br>${i && i.bad ? '<span class="tag l">上趟打輸</span> ' : ''}<span class="st">${f == null ? '還沒探過' : `約可搶 ${f}`}</span></button>${m ? `<span class="n">${left(m.end)}</span>` : o.prot ? `<span class="n"><span class="orb" role="img" aria-label="保護中"></span><br>${left(o.prot)}</span>` : `<button class="go" data-do="goto:${o.id}">出車</button>`}</div>`;
      };
      const near = V.map.filter(o => !o.me && !o.lord && !o.shut).sort((a, b) => E.dist(v, a) - E.dist(v, b)).slice(0, 25);
      return `<h2>附近玩家</h2><div class="eff"><span>累計搶到 <b>${fmt(V.stat.loot)}</b></span><span>出車 <b>${V.stat.raids}</b> 趟</span><span>每趟平均 <b>${V.stat.raids ? Math.round(V.stat.loot / V.stat.raids) : 0}</b></span></div><p class="sub">由近到遠。每打贏一次，對方主堡耐久會下降，歸零就飛走並保護半天，保護中的不能打。</p>${near.map(row).join('')}
      <h3>在外的隊伍</h3>${out.map(marchRow).join('') + V.aid.filter(m => !m.back).map(aidRow).join('') + V.club.post.map(postRow).join('') || '<p class="sub">目前都在村裡。</p>'}
      <h3>村裡的部隊</h3><div class="army">${E.UIDS.map(u => `<button class="${v.u[u] ? '' : 'zero'}" data-do="unit:${u}"><canvas data-unit="${u}"></canvas><b>${v.u[u] || 0}</b>${myUnit(u)}</button>`).join('')}</div><div class="eff"><span>${say('箭塔')}與基礎防禦 <b>${V.flat}</b></span><span>被搶走 <b>${fmt(V.stat.lost)}</b></span></div>`;
    },
    report() {
      if (panel.to) return chatHTML(panel.to); const n = unread(), k = V.rep.filter(r => r.fresh).length, box = panel.box ||= !V.rep.some(r => r.fresh) && n ? 'mail' : 'war', inbox = box === 'mail';
      const head = `<h2>訊息</h2><div class="seg box"><button class="${box === 'war' ? 'on' : ''}" data-do="box:war">戰報${k ? ` ${k}` : ''}</button><button class="${inbox ? 'on' : ''}" data-do="box:mail">信件${n ? ` ${n}` : ''}</button><button class="${box === 'world' ? 'on' : ''}" data-do="box:world">世界</button><button class="${box === 'rank' ? 'on' : ''}" data-do="box:rank">排行</button></div>${(inbox ? n : box === 'war' && k) ? `<div class="seen"><span>${inbox ? `${n} 封信` : `${k} 則戰報`}未讀</span><button class="link" data-do="readAll:${inbox ? 'mail' : 'war'}">全部標為已讀</button></div>` : ''}`; if (inbox) return head + mailHTML(); if (box === 'world') return head + newsHTML(); if (box === 'rank') return head + rankHTML();
      const one = panel.rep && V.rep.find(r => r.id === panel.rep); if (panel.rep && !one) panel.rep = 0;
      return (one ? '<div class="who"><h2>戰報</h2></div>' : head) + ((one ? [one] : V.rep).map(r => {
        const open = !!one, t = { atk: r.with ? '集結攻打' : E.KIND[r.kind], def: '遭到' + (r.with ? '集結攻擊' : E.KIND[r.kind]), scout: '偵察', aid: '支援', note: '消息', nuke: '' }[r.type], who = r.type === 'def' ? townAt(r.from, r.fromId, r.fa) : townAt(r.to, r.toId, r.ta), blow = r.type === 'nuke' && (r.army ? `核彈轟炸${esc(r.to)} ${xy(r.ta || where(r.toId), where(r.toId) && r.toId)}` : r.miss ? r.miss === 'shot' ? r.foe ? '攔下一顆核彈' : `射向${who}的核彈被攔截` : r.foe ? '避開一顆核彈' : `射向${who}的核彈落空` : r.foe ? `遭到${townAt(r.from, r.fromId, r.fa)}核彈攻擊` : `核彈命中${who}`), good = r.type === 'nuke' ? !!r.win !== !!r.foe : r.win, about = r.type === 'note' && face(V.map.find(o => o.lord && r.text.includes(o.name))), sum = r.loot ? E.total(r.loot) : 0;
        let h = `<${open ? 'div' : 'button'} class="row${!open && r.fresh ? ' new' : ''}"${open ? '' : ` data-do="rep:${r.id}"`}><span>${!open && r.fresh ? '<em class="dot">未讀</em> ' : ''}${r.type === 'note' ? '<span class="tag">消息</span>' : `<span class="tag ${good ? 'w' : 'l'}">${blow ? '核彈' : ['def', 'aid'].includes(r.type) ? (r.win ? '守住' : '失守') : r.win ? '成功' : '失敗'}</span>`} ${r.type === 'note' ? mark(r.text.split(/[，。]/)[0], r.pl, 1) + (about ? ' ' + about : '') : blow || `${t} ${who}`}${r.loot ? `<br><span class="st">${r.type === 'def' ? '被搶走' : '搶到'} ${sum}${r.type === 'atk' ? r.bulk == null ? ` / ${r.room}` : `，載重 ${r.bulk}/${r.room}${r.bulk >= r.room * .95 ? '，滿載' : ''}` : ''}${r.ore ? `，鈾 ${r.ore}` : ''}${r.flew ? '，主堡歸零飛走了' : ''}</span>` : ''}</span><span class="sub">${new Date(r.at || r.t).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}</span></${open ? 'div' : 'button'}>`;
        if (!open) return h; h += '<div class="rep">';
        if (r.type === 'note') h += mark(r.text, r.pl, 1); else if (blow) h += nukeRep(r); else if (r.type === 'scout') h += r.see ? `<div class="cost">${loot(r.see.r)}</div><div class="side"><b>守軍</b>${list(r.see.u, r.rk?.d, 1, r.mine || V.map.find(o => o.id === r.toId)?.mine)}</div><div class="side">${r.see.age ? `${E.AGES[r.see.age]}${r.see.known ? `，完成 ${r.see.known} 項研究` : ''}${r.see.folk ? `，農民 ${r.see.folk} 人` : ''}<br>` : ''}守備加成 ${r.see.guard ?? r.see.wall ?? 0}%，每種資源藏起 ${r.see.hide}</div>` : `${myUnit('dog')}沒有回來。`;
        else h += `${r.loot ? `<div class="cost">${loot(r.loot)}</div>${r.more ? `<div class="side">${E.RES_NAME.grain}已含獲勝加成 ${r.more}</div>` : ''}` : ''}<div class="side"><b>進攻方 ${townAt(r.from, r.fromId, r.fa)}</b>派出 ${list(r.sent, r.rk?.a, r.type !== 'atk')}<br>損失 ${list(r.lostA, r.rk?.a, r.type !== 'atk')}${r.shot ? `，其中 ${r.shot} 架被防空飛彈打下` : ''}${(r.with || []).map(g => `<br>盟友${townAt(g.name, g.id)}派出 ${list(g.u, null, 1)}，損失 ${list(g.lost, null, 1)}${g.loot ? `，分到 ${E.total(g.loot)}` : ''}`).join('')}${r.take ? `<br>收編降兵 ${E.count(r.take)} 人：${list(r.take, null, 1)}` : ''}${r.spree !== undefined ? `<br>${r.spree ? `越戰越勇：連勝 ${r.spree >= E.SPREE ? `${E.SPREE} 場以上` : `${r.spree} 場`}，攻擊 +${Math.round(r.spree * E.RACES.mongol.spree * 100)}%` : '連勝中斷，攻擊加成歸零'}` : ''}${r.ore ? `<br>${ORE} 帶回鈾 ${r.ore}` : ''}</div><div class="side"><b>防守方 ${townAt(r.to, r.toId, r.ta)}</b>${r.guard ? `守軍 ${list(r.guard, r.rk?.d, r.type !== 'def', r.mine)}<br>損失 ${list(r.lostD, r.rk?.d, r.type !== 'def', r.mine)}${(r.aid || []).map(g => { const own = V.map.find(o => o.id === g.id)?.me; return `<br>${own ? '你的' : `盟友${townAt(V.map.find(o => o.id === g.id)?.name || '', g.id)}`}援軍 ${list(g.u, null, !own)}，損失 ${list(g.lost, null, !own)}`; }).join('')}` : '無人生還，不清楚守軍情況'}${r.dent ? `<br>主堡耐久減 ${r.dent}，剩 ${r.hp}` : ''}</div>${r.broke ? `<div class="side"><b>拆毀</b>${r.broke.map(b => `${b.k} ${b.n}`).join('、')}</div>` : ''}`;
        const them = r.type === 'def' || r.foe ? r.fromId : r.toId, was = them === r.fromId ? r.fa : r.ta, is = where(them); // 對方之後搬走了就寫出現在的位置
        return h + (r.type !== 'note' && was && is && was.join() !== is.join() ? `<div class="side">${esc(them === r.fromId ? r.from : r.to)}已經搬到 ${xy(is, them)}</div>` : '') + `<button class="link" data-do="goto:${them}">在地圖上查看</button></div>`;
      }).join('') || '<p class="sub">還沒有戰報。</p>');
    },
    club: () => clubHTML(),
    acct: () => acct.name ? `<h2>雲端存檔</h2><div class="eff"><span><b>帳號：${esc(acct.name)}</b><br>${skyState()}</span></div><p class="sub">縮到背景或關掉網頁時會自動存，玩的時候每分鐘也會存。換手機或瀏覽器，登入同一個帳號就能接著玩。</p>${fork ? '<button class="go" data-do="forked">選擇進度</button>' : '<button class="go" data-do="pushNow">現在就存</button>'}<button class="link" data-do="acctOut">登出</button>` : `<h2>保存進度</h2><p>登入後會自動存到雲端，關掉網頁或換手機都能接著玩。</p>${acctHTML()}`,
    fork: () => fork ? `<h2>選擇進度</h2><p>這個帳號在別的地方也有進度，要用哪一份？</p>${forkHTML()}` : null,
    fresh: () => `<h2>確定要重新開始？</h2><div class="eff"><span><b>警告：刪除後無法復原。</b>${esc(V.v.name)}的城鎮、部隊、研究和 ${V.goal.flags} 面王旗都會消失，並從第 1 天重來。</span></div><button class="go" data-do="setup">取消，繼續玩</button><label class="f" style="margin-top:18px">真的要刪除，請輸入城鎮名稱「${esc(V.v.name)}」<input id="nm3" maxlength="12" autocomplete="off" autocapitalize="off" spellcheck="false"></label><p id="nm3E" role="alert"></p><button class="link" data-do="wipeOk">刪除並重新開始</button>`,
    full: () => `<h2>全螢幕</h2><h3>iPhone</h3><p class="sub">iPhone 不開放網頁自己變成全螢幕。把遊戲加到主畫面，從圖示打開就沒有網址列。</p><ol class="steps"><li>用 Safari 打開這個遊戲的網址</li><li>按「分享」，選「加入主畫面」</li><li>「以網頁 App 打開」保持開啟，再按「加入」</li></ol><p class="sub">要離開時，像一般 App 一樣往上滑就好。圖示和 Safari 的進度分開存，建議一開始就從圖示玩。</p><h3>Android</h3><p class="sub">用 Chrome 打開網址，直接按這顆全螢幕按鈕就可以，再按一次離開。</p>`,
    title: () => `<h2>城鎮改名</h2><p class="sub">目前叫${esc(V.v.name)}。改名免費，帳號名稱不會變。</p><label class="f">新的城鎮名稱（最多 12 個字）<input id="nm2" maxlength="12" placeholder="輸入城鎮名稱" autocomplete="off" autocapitalize="off" spellcheck="false"></label><p id="nmE" role="alert"></p><button class="go" data-do="titled">確定改名</button><button class="go alt" data-do="setup">取消</button>`,
    race: () => { const q = E.RACES[panel.k]; return `<h2>三個種族</h2><div class="seg">${E.TRIBES.map(k => `<button class="${k === panel.k ? 'on' : ''}" data-do="race:${k}">${E.RACES[k].name}</button>`).join('')}</div><div class="who3">${badge(panel.k, 64)}<div><b>${q.name}</b>${V.v.race === panel.k ? ' <span class="tag">你的種族</span>' : ''}<p class="sub">${q.tale}</p></div></div>${V.v.race === panel.k && q.spree ? `<p class="sub">你現在的連勝加成：攻擊 +${Math.round((E.spur(V.v) - 1) * 100)}%</p>` : ''}${traitHTML(panel.k)}<h3>兵種造價</h3>${priceHTML(panel.k)}`; },
    skip: () => `<h2>跳過新手教學？</h2><p class="sub">所有按鈕會打開，任務和獎勵都還在。教學跳過後不能再打開。</p><button class="go alt" data-do="setup">取消，繼續教學</button><button class="go" style="margin-top:10px" data-do="skipped">跳過教學</button>`,
    /** 教學結束：說明打開了哪些功能，直接帶去搶第一次 */
    grad: () => `<h2>教學完成</h2><p>城鎮正在升級${V.v.b[0].q.some(q => q.t === 'age') ? `，還要 ${left(doneAt(V.v.b[0], V.v.b[0].q.find(q => q.t === 'age')))}` : ''}。從現在起所有按鈕都能用，想先做什麼都可以。</p><h3>升到${E.AGES[E.YOUNG]}後</h3><ul class="tip"><li><b>出兵</b>：可以搶附近的村莊。想打的時候點下方的「攻擊」，會有任務和獎勵。</li><li><b>新建築</b>：${Object.keys(E.BUILD).filter(k => E.BUILD[k].age === E.YOUNG).map(bName).join('、')}。</li><li><b>保護半天</b>：這段時間沒有人能打你，但你先打別的村莊就會失去保護。</li></ul><button class="go" data-do="close">開始自由玩</button>`,
    setup: () => `<h2>設定</h2>${coaching() ? '<button class="row" data-do="skip"><span><b>跳過新手教學</b><br><span class="st">已經會玩的人可以直接開始</span></span><span class="n st">跳過</span></button>' : ''}${[['how', '遊戲說明', '六個時代的故事，怎麼蓋城鎮和出兵'], ['win', '獲勝條件', '怎樣才算贏'], ['tips', '通關攻略', '怎麼玩比較容易過關']].map(([k, t, s]) => `<button class="row" data-do="help:${k}"><span><b>${t}</b><br><span class="st">${s}</span></span><span class="n st">查看</span></button>`).join('')}${V.v.race ? `<button class="row" data-do="race:${V.v.race}"><span><b>種族</b><br><span class="st">${badge(V.v.race)}${E.RACES[V.v.race].name}，擅長${E.RACES[V.v.race].way}</span></span><span class="n st">查看</span></button>` : '<button class="row" data-do="pickrace"><span><b>選擇種族</b><br><span class="st">免費選一次，進度全部保留</span></span><span class="n st">選擇</span></button>'}<button class="row" data-do="title"><span><b>城鎮名稱</b><br><span class="st">${esc(V.v.name)}</span></span><span class="n st">改名</span></button><div class="row"><span><b>音樂與音效</b></span><div class="seg" style="margin:0;width:130px"><button class="${Music.on ? 'on' : ''}" ${Music.on ? '' : 'data-do="music"'}>開</button><button class="${Music.on ? '' : 'on'}" ${Music.on ? 'data-do="music"' : ''}>關</button></div></div>${acct ? `<button class="row" data-do="acct"><span><b>雲端存檔</b><br><span class="st">${acct.name ? skyState() : '還沒登入，進度只在這台裝置'}</span></span><span class="n st">${acct.name ? esc(acct.name) : '登入'}</span></button>` : ''}<div class="row"><span><b>${online ? '帳號' : '重新開始'}</b><br><span class="st">${online ? '登出後可以換帳號' : '刪除目前的村莊，從第 1 天重來'}</span></span><button class="link" data-do="${online ? 'logout' : 'fresh'}">${online ? '登出' : '重新開始'}</button></div>`,
    /** 說明文字的數字都從規則讀，改數值時不會對不上 */
    help() {
      const T = E.THRONE, B = bName, list = a => `<ul class="tip">${a.map(x => `<li>${x}</li>`).join('')}</ul>`, [mid, late] = [E.openDay(1), E.openDay(0)];
      if (panel.k === 'win') return `<h2>獲勝條件</h2><p class="sub">搬進地圖正中央的王座之丘，守住一天半。</p><h3>步驟</h3>${list([`打飛九位領主，集滿 ${V.goal.of} 面王旗。要先打贏領主 1 到 6，才能打 7 到 9。`, `城鎮升到${E.AGES[4]}，並完成 ${T.known} 項研究。`, `第 ${mid} 天和第 ${late} 天都要靠搶奪名次晉級，才能留到最後。`, `只要有玩家或電腦先集滿 ${V.goal.of} 面王旗，正中央會立刻開放，不等第 ${late} 天。`, `正中央開放後，點右上角的「爭霸王旗」宣布獨立，會用掉一些資源。`, `全村花 ${real(T.trek)}搬過去。到了之後約每 ${real(T.gap)}來一波領主圍攻，共 ${T.waves} 波，其他玩家也照常來襲。`, `守滿一天半就獲勝，九位領主全部向你稱臣，不再攻打你。被攻破會退回原地，王旗保留，半天後可以再挑戰。`])}<button class="go alt" data-do="goalAll">看我的進度</button>`;
      if (panel.k === 'tips') return `<h2>通關攻略</h2><h3>前期：第 1 到 ${mid - 1} 天</h3>${list(['先做完新手任務，獎勵可以省下很多採集時間。', '村民不要停，也讓兩個研究位置一直有事做，另外再排兩項。', '先打附近防守弱的村莊和低級狼穴。出兵前先偵察，再用「依情報自動配兵」。', '從強度 1 的領主開始打。沒打完也沒關係，他們會跟著進中圈，只是更強一點。', `第 ${mid} 天只有搶奪前 ${E.PASS[1]} 名能留下來。常出兵搶資源，名次就會往上。`])}<h3>中期：第 ${mid} 到 ${late - 1} 天</h3>${list(['中圈的村莊比較肥，也比較強。照強度 4 到 9 的順序打領主。', `第 ${late} 天，或有人集滿 ${V.goal.of} 面王旗時，只有搶奪前 ${E.PASS[0]} 名能進正中央。領主會一起進去，沒打完的王旗之後還能打，但他們會更強。`, `每次掠奪成功會扣領主耐久 ${E.HIT.raid}，歸零的那一次才拿到王旗。耐久要隔${real(E.REVIVE.rest)}沒人打才開始修復，可以分幾次打，但守軍很快就會補滿。`, `資源放太多會引人來搶。離線前盡量花掉，並蓋${B('cellar')}藏資源。`, `主堡耐久掉了就修，並把 5 座${B('tower')}蓋滿。`])}<h3>決戰：第 ${late} 天以後</h3>${list([`宣布獨立前，把進攻的兵換成守軍。${myUnit('archer')}至少 50 名，再配 20 名以上的${myUnit('spear')}。`, '糧草要夠全軍吃一天半，並先完成防禦類研究。', '研究好戰術核彈，圍攻的大軍還在路上時就能先炸掉一大半。', '圍攻越後面越強，守王座時要常上線補兵。', '上線次數比單次玩多久更重要，一天上線 4 次以上會輕鬆很多。'])}`;
      return `<h2>遊戲說明</h2>${eraHTML()}<h3>城鎮</h3>${list(['村民採木材、石料、羊毛和糧食，用來蓋建築、練兵和研究。閒置的村民會自己找附近的工作，剛出生的要先指派。', '莓果和農田產糧草，剪羊毛也會附帶一些。', '按「建造」選建築，再點空地。壓住建築久一點可以搬位置。', `研究可以同時做 ${E.LABS} 項，再排 ${E.PLAN} 項。研究夠多就能在${B('center')}升級時代。`])}<h3>出兵</h3>${list([`「${E.KIND.raid}」搶資源，也會扣對方的主堡耐久，「${E.KIND.scout}」看對方的守軍和資源。`, `升到${E.AGES[E.YOUNG]}才能出兵，在那之前也不會被打。`, '在地圖點村莊或狼穴就能出兵，距離越遠走越久。', `打贏時搶到的${E.RES_NAME.grain}變成 ${E.SPOIL} 倍，打狼也算。`, `${E.RES_NAME.grain}不佔載重，露在外面的會全部搬走。載重只算木材、石料和羊毛。`, '每個村莊都可以寫信，對方會回信，內容也會影響他們怎麼對你。'])}<h3>同盟</h3>${list(['村莊會自己結盟、互相支援，也會背叛。附近的同盟會寫信邀請你，也可以自己寫信說想加入。', '盟友不會互相攻擊。有人打你時，他們可能派兵來幫忙守。攻擊盟友會被除名。', '盟友被攻擊時，「同盟」會出現驚嘆號。點盟友就能派兵支援，援軍會駐守到你召回。', '別人記得你做過的事。說好不打就別打，常搶同一村，他們會記很久。', '全地圖的大事都在「訊息」的「世界」裡，排行也在那裡。'])}<h3>自保</h3>${list(['每個人的主堡都有耐久。每被掠奪成功一次扣 25，歸零就會飛到別的地方，並保護半天。領主也一樣，但飛走後沒有保護。', '花資源可以修主堡，也可以隨時付資源主動飛走。', '保護期間沒有人能打你，但你一攻擊別的村莊就會失去保護。', '離線時也會被打，記得留守軍。'])}<h3>兵種強弱</h3>${list(['核彈最強，再來依序是轟炸機、坦克、汽車、摩托車、騎馬、步兵。', '騎馬的一個打得贏步行的一個，但佔兩個人口。守村時，同樣人口的長矛兵和機槍兵擋得住馬。', '「防步」擋走路的兵，「防騎」或「防車」擋騎馬、車輛和飛機。', '轟炸機怕防空飛彈，停在機場時也怕步兵。坦克最怕轟炸機。'])}<h3>核彈</h3>${list([`現代時代蓋好${B('lab')}並完成 ${E.AGE[6].tech} 項研究，就能升級${E.AGES[6]}。`, `核彈要用鈾製造。鈾只有中圈的鈾礦營地才有，派兵打贏就能帶回來。`, `一次只能存 1 顆，製造約 ${Math.round(E.NUKE.time / V.speed / 3600)} 小時，飛行約${real(E.NUKE.flight)}。被瞄準的人會看到警報，命中前飛走就能避開。`, `命中會炸掉大部分守軍，主堡耐久減 ${E.NUKE.hit}，但至少剩 ${E.NUKE.floor}，不會因此飛走。之後約 ${real(E.NUKE.rad)}的輻射讓採集變慢。`, '發射後，附近的電腦村莊會聯手報復。領主有自己的防空網，王旗只能靠部隊打。', `${B('sam')}可以攔下核彈和轟炸機，${B('shelter')}能減少傷亡。電腦村莊也可能朝你發射。`])}<h3>地圖</h3>${list(['所有人從外圈開始。', `第 ${mid} 天中圈開放：外圈搶奪前 ${E.PASS[1]} 名晉級，其他村莊淘汰，外圈關閉。`, `第 ${late} 天正中央開放：中圈搶奪前 ${E.PASS[0]} 名晉級，其他村莊淘汰，中圈關閉。`, '領主一定會跟著進去。電腦村莊和領主每晉級一次就更強，但不會超過第 9 位領主。', '晉級時城鎮會搬到隨機的位置，在外的部隊會先回家。名次在「訊息」的「排行」裡看。', '王座之丘在正中央裡面，集滿九面王旗、宣布獨立的人才能進去。'])}`;
    },
  };
  const paint = (c, s, z = 1) => { c.width = c.height = s * 3; const q = c.getContext('2d'); q.scale(3 * z, 3 * z); return q; };
  function drawIcons(b) {
    b.querySelectorAll('canvas[data-unit]').forEach(c => A.icon(c, `icon_${c.dataset.unit}${c.dataset.rank || E.rank(V.v, c.dataset.unit)}`, 56)); b.querySelectorAll('canvas[data-vill]').forEach(c => A.icon(c, 'icon_villager' + V.v.age, 56));
    b.querySelectorAll('canvas[data-nuke]').forEach(c => A.icon(c, 'icon_nuke', 56)); b.querySelectorAll('canvas[data-fat]').forEach(c => { const n = +c.dataset.fat; A.icon(c, 'icon_sheep', 48, n < 80 ? .5 : n < 200 ? .66 : n < 450 ? .82 : .98); });
    b.querySelectorAll('canvas[data-town]').forEach(c => A.icon(c, c.dataset.town, 52)); b.querySelectorAll('canvas[data-build]').forEach(c => A.icon(c, A.build(c.dataset.build, Math.max(V.v.age, E.BUILD[c.dataset.build].age === 9 ? 1 : E.BUILD[c.dataset.build].age), 1), 76));
  }
  /* 沒有人在按的空檔，一次備好一個面板會用到的圖示，點建築時就不用現畫 */
  setInterval(() => { if (!V || document.hidden || press || ptr.size || !$('start').hidden) return; const a = V.v.age; E.UIDS.some(u => A.prep(`icon_${u}${E.rank(V.v, u)}`, 56)) || A.prep('icon_villager' + a, 56) || Object.keys(E.BUILD).some(k => E.BUILD[k].age <= a && A.prep(A.build(k, a, 1), 76)); }, 300);
  let lastHTML = '';
  /* 手指按著按鈕時先不更新介面，放開並處理完點擊才補上；不然按鈕會在按下與放開之間被換掉，點擊就不見了 */
  let press = 0, stale = false;
  function release() { clearTimeout(press); press = 0; if (stale && V) { stale = false; refresh(); } }
  document.addEventListener('pointerdown', e => { if (!e.target.closest?.('#hud') || e.target === cv) return; clearTimeout(press); press = setTimeout(release, 2500); }, true);
  for (const k of ['pointerup', 'pointercancel']) document.addEventListener(k, () => { if (press) { clearTimeout(press); press = setTimeout(release, 120); } }, true);
  document.addEventListener('touchstart', () => {}, { passive: true }); // iOS 有這個監聽，按鈕才會立刻顯示按下的樣子
  /** 把 a 的內容改成 b 的內容，沒變的節點原封不動：按鈕、輸入中的數字、捲動位置與已畫好的圖示都留著 */
  function morph(a, b) {
    const keys = l => { const seen = {}; return l.map(n => { const k = n.nodeType === 1 ? `${n.nodeName}|${n.id || n.dataset.do?.split(':').slice(0, 2).join(':') || n.querySelector('[id]')?.id || ''}` : '#' + n.nodeType; seen[k] = (seen[k] || 0) + 1; return k + '|' + seen[k]; }); };
    const now = [...b.childNodes], nk = keys(now), want = new Set(nk), old = new Map(), ol = [...a.childNodes]; keys(ol).forEach((k, i) => { if (want.has(k)) old.set(k, ol[i]); else ol[i].remove(); });
    let at = a.firstChild;
    now.forEach((n, i) => {
      const o = old.get(nk[i]); if (!o) { a.insertBefore(n, at); return; } if (o === at) at = at.nextSibling; else a.insertBefore(o, at);
      if (n.nodeType !== 1) { if (o.data !== n.data) o.data = n.data; return; }
      const pic = n.nodeName === 'CANVAS'; for (const x of [...o.attributes]) if (!n.hasAttribute(x.name) && !(pic && /^(width|height)$/.test(x.name))) o.removeAttribute(x.name);
      for (const x of n.attributes) if (o.getAttribute(x.name) !== x.value) o.setAttribute(x.name, x.value); if (!pic) morph(o, n);
    });
  }
  const change = (e, html) => { const box = document.createElement('div'); box.innerHTML = html; morph(e, box); };
  let rolled = false; $('body').addEventListener('scroll', () => { rolled = true; }, { passive: true }); // 捲動過才需要捲回最上面
  function drawPanel(force) {
    $('plat').hidden = !(panel && panel.t === 'setup'); // 平台的分享與留言鈕收在設定裡，遊戲畫面外不再有一排按鈕
    let html = panel && (panel.i ? thingPanel(panel.i) : panel.t === 'target' ? targetPanel() : PANEL[panel.t]()); if (html === null) panel = null;
    if ($('sheet').hidden === !!panel) { sheetAt = -1e3; last = panel ? performance.now() + 40 : 0; } $('sheet').hidden = !panel; { const deep = !!panel && !!(panel.from || panel.t === 'report' && (panel.to || panel.rep) || panel.t === 'tech' && panel.tab); $('back').hidden = !deep; $('sheet').classList.toggle('deep', deep); } document.body.classList.toggle('open', !!panel); $('sheet').classList.toggle('tall', !!panel && panel.t === 'tech'); bar(); if (!panel) { lastHTML = ''; return; }
    const key = html.replace(/(data-end="[^"]*">)[^<]*/g, '$1').replace(/data-end="[^"]*"/g, ''); if (!force && key === lastHTML) return; if (!force && press) { stale = true; return; } const b = $('body');
    lastHTML = key; const keep = {}, top = force ? 0 : b.scrollTop; if (!force) b.querySelectorAll('input,select').forEach(i => { keep[i.id] = i.value; });
    if (force) { b.innerHTML = html; if (rolled) { b.scrollTop = 0; rolled = false; } } else { change(b, html); for (const id in keep) { const e = $(id); if (e && e.value !== keep[id]) e.value = keep[id]; } const n = b.querySelectorAll('.msg').length; if (panel.to && n !== drawPanel.n) chatEnd(); else if (b.scrollTop !== top) b.scrollTop = top; } drawPanel.n = b.querySelectorAll('.msg').length; drawIcons(b); estimate(); fillBars();
  }
  let hubTop = 0; // 從樹狀圖回到總覽時，停在原來的位置
  /** 打開樹狀圖時，把選到的研究捲進畫面 */
  function peek() {
    const b = $('body'), n = b.querySelector('.nd.on'); if (!n) return; const a = n.getBoundingClientRect(), o = b.getBoundingClientRect(), low = b.querySelector('.pickt').offsetHeight;
    b.scrollTop = Math.max(0, b.scrollTop + a.top - o.top - Math.max(o.height < 300 ? 72 : 130, o.height - low - a.height - 40));
  }
  function show(p) { panel = p; if (p) { place = null; picks = []; } drawPanel(true); nav(); }

  /* ================= 常駐介面 ================= */
  $('res').innerHTML = E.RES.map(r => `<button class="r" id="r-${r}" data-do="crew">${ico(r)}<b></b><small><span></span><em></em></small><i></i></button>`).join('');
  function nav() {
    const fresh = V.rep.filter(r => r.fresh).length + unread(), on = panel && ['tech', 'report', 'club'].includes(panel.t) ? panel.t : scene === 'map' ? 'war' : scene, h = [['town', '城鎮'], ['tech', '研究'], ['war', '攻擊'], ['report', '訊息'], ['club', '同盟']].map(([k, n]) => `<button class="${k === 'war' ? 'hit ' : ''}${on === k ? 'on' : ''}" data-do="tab:${k}"><svg><use href="#n-${k === 'war' ? k + V.v.age : k}"/></svg>${n}${k === 'report' && fresh ? `<em>${fresh}</em>` : k === 'club' && V.club.sos.length ? '<em aria-label="盟友遭到攻擊">!</em>' : ''}</button>`).join('');
    if (nav.h !== h && press) stale = true; else if (nav.h !== h) $('nav').innerHTML = nav.h = h;
    // 戰鬥的兩個分頁：地圖與附近玩家，點了村莊看詳情時先收起來
    const list = !!panel && panel.t === 'cars', show = scene === 'map' && (!panel || list); if (show) war = list ? 'cars' : 'map';
    $('mode').hidden = !show; $('hud').classList.toggle('war', show); put('mode', [['map', '地圖'], ['cars', '附近玩家']].map(([k, n]) => `<button role="tab" aria-selected="${war === k}" class="${war === k ? 'on' : ''}" data-do="tab:${k}">${n}</button>`).join(''));
  }
  function put(id, h) { const k = h.replace(/(data-end="[^"]*">)[^<]*/g, '$1'); if (put[id] === k) return; if (press && put[id] != null) { stale = true; return; } put[id] = k; change($(id), h); }
  const text = (e, s) => { if (e.textContent !== s) e.textContent = s; };
  /** 培訓進度條：只動寬度，不重畫面板 */
  const fillBars = () => document.querySelectorAll('[data-from]').forEach(e => { e.style.width = Math.max(0, Math.min(100, (now() - e.dataset.from) / e.dataset.ms * 100)) + '%'; });
  function ticker() {
    if (!V) return; if (press) { stale = true; return; }
    for (const r of E.RES) { const e = $('r-' + r), n = stock(r), h = `${fmt(n)}<s>/${fmt(V.cap)}</s>`; if (e.shown !== h) e.children[1].innerHTML = e.shown = h; text(e.querySelector('small span'), perHour(r)); text(e.querySelector('em'), V.crew[r] + '人'); e.children[3].style.width = Math.min(100, n / V.cap * 100) + '%'; e.classList.toggle('full', n >= V.cap - 1); e.setAttribute('aria-label', `${E.RES_NAME[r]} ${Math.floor(n)}，上限 ${V.cap}，每小時 ${perHour(r)}，${V.crew[r]} 名村民`); }
    fillBars();
    document.querySelectorAll('[data-end]').forEach(e => { text(e, clock(e.dataset.end - now())); });
  }
  /** 底部橫條：放置建築 > 已選村民 > 任務 */
  function bar() {
    const narrow = cv.w < 900, b = $('bar'), q = $('quest'); $('make').hidden = scene !== 'town' || !!place || picks.length > 0 || narrow && !!panel;
    let h = '';
    if (place && place.move) h = `<div><b>搬移${bName(place.k)}</b> <span class="st">點空地或拖曳來移動</span></div><button class="no" data-do="stop">取消</button><button class="go" data-do="put" ${place.ok ? '' : 'disabled'}>${place.ok ? '放這裡' : '放不下'}</button>`;
    else if (place) { const d = E.BUILD[place.k], w = lacks(d.cost); h = `<div><b>${bName(place.k)}</b> <span class="st">點空地或拖曳來移動</span>${costHTML(d.cost)}</div><button class="no" data-do="stop">取消</button><button class="go" data-do="put" ${place.ok && !w && !place.wait ? '' : 'disabled'}>${place.wait ? '先選位置' : !place.ok ? '不能蓋這' : w ? '資源不足' : '開工'}</button>`; }
    else if (picks.length) h = `<div><b>已選 ${picks.length} 名村民</b><br><span class="st">點樹、礦、羊群、農田或工地下令</span></div><button class="no" data-do="same">同工作</button><button class="no" data-do="stop">完成</button>`;
    $('jobs').hidden = !!place; b.hidden = !h; if (bar.h !== h) change(b, bar.h = h); q.hidden = !!h || !V.quest || !!V.quest.guide || !!V.quest.war && scene !== 'map' || narrow && !!panel;
  }
  /** 升級時代的進度條：墊在最上方的時代名稱後面，只在升級期間出現；點下去可看剩餘時間 */
  function rise(up) {
    const e = $('age'), name = E.AGES[V.v.age]; $('rise').hidden = !up; if (!up) put('ageT', name); $('top').classList.toggle('up', !!up); if (!up) return e.removeAttribute('aria-label');
    const end = doneAt(V.v.b[0], up), f = Math.max(0, Math.min(1, 1 - (end - now()) / up.ms)); $('rise').style.width = f * 100 + '%'; put('ageT', `${name}<span>${Math.min(99, Math.floor(f * 100))}%</span>`); e.setAttribute('aria-label', `升級到${E.AGES[V.v.age + 1]}，已完成 ${Math.floor(f * 100)}%`);
  }
  /** 地圖左上角：自己的部隊與核彈還要多久到，最快到的在前；點了把畫面移過去 */
  function trips() {
    const to = m => { const o = V.map.find(q => q.id === m.to); return o ? esc(o.name) : ''; }, all = [...V.m.map(m => ({ end: m.end, id: m.id, s: `${m.back ? '返回，從' : m.with ? '集結攻打' : E.KIND[m.kind]} ${to(m)}` })), ...V.nukes.filter(n => !n.foe).map(n => ({ end: n.end, s: `核彈 ${to(n)}` }))].sort((a, b) => a.end - b.end), more = all.length - 4;
    return all.slice(0, 4).map(q => `<button data-do="${q.id === undefined ? 'tab:cars' : 'trip:' + q.id}">${q.s} ${left(q.end)}</button>`).join('') + (more > 0 ? `<button data-do="tab:cars">還有 ${more} 隊</button>` : '');
  }
  /** 晉級名次與王旗的提醒 */
  function cues() {
    const l = V.league, soon = l && l.end - now(), miss = V.goal.of - V.goal.flags, day = 432e5; let h = '';
    if (l && l.rank && soon < 3 * day) h += `<div class="line"><button class="${l.rank > l.n ? 'burn' : ''}" data-do="cut">晉級名次 ${l.rank}/${l.n}　${left(l.end)}</button></div>`;
    if (miss > 0 && !V.goal.won && (!V.stage || V.stage === 1 && l && l.rank <= l.n && soon < 5 * day)) h += `<div class="line"><button class="warn" data-do="goalAll">王旗還差 ${miss} 面</button></div>`;
    return h;
  }
  function refresh() {
    picks = picks.filter(i => V.v.p.some(p => p.i === i)); const inc = V.inc.sort((a, b) => a.end - b.end), work = E.running(V.v), room = E.LABS - work.length, lazy = room > 0 && V.v.b.some(b => !b.w && techAt(b.k).some(k => stateOf(k) === 'open' && E.ready(V.v, k)));
    const rain = V.nukes.filter(n => n.foe).sort((a, b) => a.end - b.end); $('danger').hidden = !inc.length && !rain.length; $('danger').classList.toggle('hot', !!rain.length); put('alert', rain.length ? `<button data-do="open:center">核彈來襲 ${left(rain[0].end)}</button>` : inc.length ? `<button data-do="tab:cars">${inc[0].wave ? `王座圍攻第 ${inc[0].wave} 波` : inc[0].host ? '領主征討' : '敵軍來襲'} ${left(inc[0].end)}${inc.length > 1 ? `（共 ${inc.length} 隊）` : ''}</button>` : '');
    const up = V.v.b[0].q.find(q => q.t === 'age');
    $('row').classList.toggle('k', V.cap >= 1000); put('pop', `<b>${V.pop}<s>/${V.popCap}</s></b><small>人口</small>`); $('pop').classList.toggle('full', V.pop >= V.popCap); rise(up);
    const q = V.goal; put('flag', q.won ? '稱霸天下' : q.hold ? `王座 ${left(q.hold.end)}` : q.trek ? `遷村 ${left(q.trek.end)}` : crownReady() ? '爭霸王旗' : `王旗 ${q.flags}/${q.of}`); $('flag').classList.toggle('full', crownReady()); put('jobs', (unsafe() ? `<div class="line"><button class="burn" data-do="acct">${unsafe()}</button></div>` : '') + (newer && !must ? '<div class="line"><button class="warn" data-do="renew">有新版，點我更新</button></div>' : '') + (V.hp < E.KEEP ? `<div class="line"><button class="burn" data-do="open:center">主堡耐久 ${V.hp}，去修復</button></div>` : '') + (acct && (fork || !acct.name) ? `<div class="line"><button class="warn" data-do="${fork ? 'forked' : 'acct'}">${fork ? '選擇進度' : '進度未保存'}</button></div>` : '') + (V.v.rad > now() ? `<div class="line"><button data-do="rad">輻射 ${left(V.v.rad)}</button></div>` : '') + cues() + (V.crew.idle ? `<div class="line"><button class="warn" data-do="idle">待指派 ${V.crew.idle}</button></div>` : '') + (scene === 'map' ? trips() : (lazy ? `<div class="line"><button class="warn" data-do="tech">${work.length ? '研究還可加一項' : '研究閒置'}</button></div>` : '') + work.map(({ b, q }) => `<button data-do="see:${b.i}">${jobName(q)} ${left(doneAt(b, q))}</button>`).join('') + (E.waiting(V.v).length ? `<button data-do="tech">下一個 ${E.TECH[V.v.tq[0]].name}${V.v.tq.length > 1 ? `，共 ${V.v.tq.length} 項` : ''}</button>` : '')));
    if (V.quest) { put('quest', `<b>${V.quest.done ? '領獎' : `新手任務 ${V.quest.n}/${V.quest.of}`}</b>${V.quest.text}`); $('quest').classList.toggle('done', V.quest.done); }
    if (place && place.move && !V.v.b.some(b => b.i === place.move)) place = null; if (place) checkPlace(); nav(); drawPanel(); coach(); ticker();
  }

  /* ---- 放置建築 ---- */
  function checkPlace() {
    const p = place, g = E.gridFor(V.v, p.move); p.ok = E.canPlace(V.v, p.k, p.x, p.y, g);
  }
  function bestSpot(k) {
    const v = V.v, d = E.BUILD[k], c = [E.N / 2, E.N / 2]; let near = c;
    if (d.drop && d.drop.length === 1 && k !== 'pasture') { let bs = -1e9; for (const n of v.n) if (E.NODE[n.k].res === d.drop[0]) { const m = E.mid(n), far = E.dropFor(v, n).d, s = Math.min(far, 5) * 2.4 - Math.hypot(m.x - c[0], m.y - c[1]) + v.n.filter(o => o.k === n.k && Math.hypot(o.x - n.x, o.y - n.y) < 3).length * .4; if (s > bs) { bs = s; near = [m.x, m.y]; } } }
    if (k === 'farm') { const m = v.b.filter(b => !b.w && b.k === 'mill').map(b => E.mid(b))[0]; if (m && v.b.filter(b => b.k === 'farm').length > 5) near = [m.x, m.y]; }
    return E.findSpot(v, k, near[0], near[1], ['farm', 'lumber', 'quarry', 'mill', 'tower'].includes(k) ? 0 : 1) || E.findSpot(v, k, c[0], c[1]);
  }
  /** 搬移已有的建築：長按後從原地開始拖，畫面不動 */
  function startMove(i) { const b = V.v.b.find(o => o.i === i); if (!b) return; scene = 'town'; panel = null; place = { k: b.k, move: i, x: b.x, y: b.y, ok: true }; picks = []; drawPanel(true); nav(); }
  function startPlace(k) {
    if (E.atMax(V.v, k)) return toast(k === 'house' && V.v.age < 4 ? '這個時代的農舍蓋滿了，升級時代可再蓋 5 棟' : `${bName(k)}已達上限 ${E.BUILD[k].max} 座`);
    scene = 'town'; panel = null; const s = bestSpot(k); if (!s) return toast('沒有空地了，先清掉一些樹'); place = { k, x: s.x, y: s.y, ok: false, wait: coaching(), tip: ['lumber', 'mill', 'quarry'].includes(k) ? { x: s.x, y: s.y } : null }; checkPlace(); lookAt(tp(s.x + 1, s.y + 1)); drawPanel(true); nav();
  }
  function movePlace(tx, ty) { const p = place, s = E.BUILD[p.k].s; p.wait = false; const x = Math.floor(tx - s / 2 + .5), y = Math.floor(ty - s / 2 + .5), q = n => Math.max(1, Math.min(E.N - 1 - s, n)); p.x = q(x); p.y = q(y); checkPlace(); bar(); if (coaching()) coach(); }

  const DO = {
    tech(k) { const hub = panel && panel.t === 'tech'; if (k && hub && panel.tab) { panel.sel = panel.tap = k; return drawPanel(); } if (!k) return show({ t: 'tech' }); if (hub) hubTop = $('body').scrollTop; show({ t: 'tech', tab: E.TECH[k].at, sel: k, tap: k }); peek(); },
    branch(t) { if (panel && panel.t === 'tech') hubTop = $('body').scrollTop; show({ t: 'tech', tab: t }); peek(); }, hub() { show({ t: 'tech' }); $('body').scrollTop = hubTop; }, goal: () => show(panel && ['goal', 'free'].includes(panel.t) ? null : { t: crownReady() ? 'free' : 'goal' }), unit: u => show({ t: 'unit', u }),
    async dismiss(u) { const n = Math.floor(+$('dz').value); document.activeElement?.blur(); if (await send({ type: 'dismiss', u, n })) drawPanel(true); },
    repair: all => send({ type: 'repair', all: !!all }), async fly() { if (await send({ type: 'fly' })) { scene = 'map'; show(null); lookHome(); } },
    async throne() { if (await send({ type: 'throne' })) show({ t: 'goal' }); }, free: () => show({ t: 'free' }), goalAll: () => show({ t: 'goal' }),
    close: () => show(null), center, music() { Music.toggle(); drawPanel(true); }, setup: () => show(panel && panel.t === 'setup' ? null : { t: 'setup' }), help: k => show({ t: 'help', k }), race: k => show({ t: 'race', k }), pickrace: () => lateRace(), full, era(n) { panel.era = +n; drawPanel(true); },
    crew: () => show(panel && panel.t === 'crew' ? null : { t: 'crew' }), shop: () => show({ t: 'build' }), build: startPlace, stop() { place = null; picks = []; bar(); },
    async put() { const p = place; if (!p || !p.ok) return; if (p.move) { if (await send({ type: 'move', b: p.move, x: p.x, y: p.y })) DO.stop(); return; } const a = { type: 'place', k: p.k, x: p.x, y: p.y }; if (!await send(a)) return; if (!place) return; if (!coaching() && (p.k === 'farm' || p.k === 'house')) { const s = !E.atMax(V.v, p.k) && E.findSpot(V.v, p.k, p.x + 1, p.y + 1); if (s) { place = { ...p, ...s }; checkPlace(); bar(); } else DO.stop(); } else DO.stop(); },
    async job(i, n) { if (await send({ type: 'job', to: i, n: +n })) drawPanel(); }, shift: (r, d) => send({ type: 'shift', r, d: +d }), rally: r => send({ type: 'rally', r }), raze: async b => { if (await send({ type: 'raze', b })) show(null); }, unmake: (b, n, t) => send({ type: 'unmake', b, line: +n, t }), unplan: t => send({ type: 'unplan', t }),
    async make(b, t) { const i = $('mk-' + t); document.activeElement?.blur(); await send({ type: 'make', b, t, n: i ? Math.floor(+i.value) : 1 }); },
    rad() { toast('輻射期間採集變慢，散去後就會恢復'); },
    idle() { const at = E.index(V.v), l = V.v.p.filter(p => !at.get(p.j)).map(p => p.i); scene = 'town'; panel = null; place = null; picks = l; const a = actors.get(l[0]); if (a) lookAt(tp(a.x, a.y)); drawPanel(true); nav(); },
    same() { const p = V.v.p.find(q => q.i === picks[0]), at = E.index(V.v), k = q => { const t = at.get(q.j); return !t ? '' : t.w ? 'w' : E.resOf(t); }; if (p) picks = V.v.p.filter(q => k(q) === k(p)).map(q => q.i); bar(); },
    see(i) { scene = 'town'; show({ i }); const t = find(i); if (t) focusOn(t); }, open(k) { const b = V.v.b.find(o => o.k === k && !o.w) || V.v.b.find(o => o.k === k); if (b) DO.see(b.i); else if (V.v.age < E.BUILD[k].age) { toast(`需要${E.AGES[E.BUILD[k].age]}才能蓋${E.BUILD[k].name}`); DO.open('center'); } else startPlace(k); }, need: k => DO.open(k),
    fill(id, n) { $(id).value = n; estimate(); }, async trade() { document.activeElement?.blur(); await send({ type: 'trade', a: $('tA').value, b: $('tB').value, n: Math.floor(+$('tN').value) }); },
    mate(id) { const g = picked(), l = mates().map(q => q.id); if (l.includes(id)) panel.men = l.filter(q => q !== id); else if (l.length < V.club.team - 1) panel.men = [...l, id]; else return toast(`盟友最多 ${l.length} 隊，先取消一隊`); drawPanel(); for (const u in g) if ($('sd-' + u)) $('sd-' + u).value = g[u]; estimate(); }, async muster() { if (await send({ type: 'muster', to: target, units: picked(), men: mates().map(q => q.id) })) drawPanel(true); }, async musterNow() { if (await send({ type: 'muster', now: 1 })) drawPanel(true); }, async musterOff() { if (await send({ type: 'muster', off: 1 })) drawPanel(true); },
    async recall(id) { await send({ type: 'recall', to: id }); }, async sendHome(id) { await send({ type: 'sendHome', from: id }); }, kind(k) { kind = k; panel.pick = 1; panel.warn = null; drawPanel(true); }, stay() { panel.warn = null; drawPanel(); }, suggest() { const s = suggest(target); for (const u of E.UIDS) if ($('sd-' + u)) $('sd-' + u).value = s.g[u] || ''; estimate(); if (!s.ok) toast('現有部隊可能打不贏，先多練兵'); else if (!s.full) toast('兵力不夠搬空，能搬多少算多少'); },
    arm() { panel.arm = target; drawPanel(); }, disarm() { panel.arm = null; drawPanel(); }, async launch() { if (!await send({ type: 'nuke', to: target, sure: 1 })) return; show(null); }, async strike(id) { if (await send({ type: 'nuke', at: +id === +id ? +id : id })) scene = 'map'; },
    turn(id) { const g = picked(); panel.sure = id; drawPanel(); for (const u in g) if ($('sd-' + u)) $('sd-' + u).value = g[u]; estimate(); }, spare() { panel.sure = null; drawPanel(); },
    async join(q) { if (await send({ type: 'join', no: q === 'no' ? 1 : 0 }) && q !== 'no') show({ t: 'club' }); else drawPanel(); }, quit(q) { panel.quit = q !== 'no'; drawPanel(); }, async quitClub() { await send({ type: 'quit' }); if (panel) panel.quit = false; drawPanel(); },
    title: () => show({ t: 'title' }), async titled() { const n = E.cleanName($('nm2').value); if (!n) { $('nmE').textContent = '請輸入城鎮名稱'; return; } if (await send({ type: 'name', name: n })) show({ t: 'setup' }); },
    swap() { if (!acct || W || saved) return; blank = false; acct.out(); startForm(); }, renew: () => renew(true), acct: () => show({ t: 'acct' }), forked: () => show({ t: 'fork' }), async acctOut() { // 確定存好才登出，並清掉這台的進度，下一個人不會接到別人的村莊
      if (!fork) { await DO.pushNow(); if (fork) return; if (acct.sync < W.saved) return toast('還沒存到雲端，連上網路後再登出'); } else return toast('請先選擇要用哪一份進度');
      acct.out(); W = null; try { localStorage.removeItem(KEY); localStorage.removeItem(LAST); } catch { /* 本來就沒存 */ } location.reload();
    },
    async pushNow() { await pushing; save(); const at = W.saved; pushAt = 0; await push(); toast(fork ? '' : acct.sync >= at ? '已存到雲端' : '連不上雲端，請稍後再試'); redraw(); },
    async acctGo(how) {
      const n = E.cleanName($('acN').value), p = $('acP').value, say = m => { const e = $('acE'); if (e) e.textContent = m; }; if (acctBusy) return; if (!n) return say('請輸入帳號名稱'); if (how === 'join') { if (p.length < 8) return say('新密碼至少要 8 個字'); const q = p.toLowerCase(); if (/^(.)\1+$/.test(q) || '01234567890123456789 98765432109876543210 abcdefghijklmnopqrstuvwxyz qwertyuiopasdfghjklzxcvbnm'.includes(q) || /^(password|passw0rd|qwerty|asdf|abc|iloveyou|a)\d{0,8}$/.test(q) || q === n.toLowerCase()) return say('這組密碼太容易被猜中，請換一組'); if (joining !== n) { joining = n; return say(`「${n}」會是全新的帳號，從頭開始玩。以前玩過請按「登入」。確定是第一次玩，再按一次「建立新帳號」。`); } } else if (p.length < 6) return say('密碼至少要 6 個字');
      acctBusy = true; say('連線中'); let ok = false; try { await acct[how](n, p); ok = true; if (how === 'login') await meet(true, true); } catch (m) { if (ok) acct.out(); ok = false; say(typeof m === 'string' ? m : '連不上雲端，請稍後再試'); } finally { acctBusy = false; }
      if (!ok || fork) return; if (!W) return startForm(); if (panel && panel.t === 'acct') { toast(how === 'join' ? '帳號建好了，進度會自動保存' : '登入成功'); await DO.pushNow(); }
    },
    async takeSave(which) { const f = fork; if (!f) return; fork = null; if (which === 'cloud') { acct.saw(f.at, f.w.saved || f.w.now); await adopt(f.w); toast('已換成雲端的進度'); return; } acct.saw(f.at, 0); if (!W) await play(saved); show(null); await DO.pushNow(); },
    cut() { show({ t: 'report', box: 'rank', by: 'cut' }); }, calmdown() { $('siren').hidden = true; }, flee() { $('siren').hidden = true; DO.open('center'); $('body').querySelector('[data-do="fly"]')?.scrollIntoView({ block: 'center' }); },
    async send() {
      document.activeElement?.blur(); const t = V.map.find(o => o.id === target);
      if (warded(t) && !t.kin && panel.warn !== target && E.count(picked())) { panel.warn = target; drawPanel(); $('body').querySelector('.two')?.scrollIntoView({ block: 'nearest' }); return; } // 保護期內先提醒，再按一次才出發
      if (await send({ type: 'send', to: target, kind, units: picked(), sure: panel && panel.sure === target ? 1 : 0 })) show(null);
    },
    async rush() { await send({ type: 'rush' }); }, skip: () => show({ t: 'skip' }), async skipped() { if (await send({ type: 'skip' })) show(null); }, tour() { const l = TOUR[V.quest.go.slice(4)]; if (page < l.length - 1) { page++; coach(); } else if (!claiming) { claiming = true; send({ type: 'told' }).finally(() => { claiming = false; }); } },
    sheep() { const o = V.map.filter(q => q.npc && !q.shut && q.pop < 30 && !q.prot).sort((a, b) => E.dist(a, V.v) - E.dist(b, V.v))[0]; return o ? DO.goto(o.id) : DO.tab('map'); },
    quest() {
      if (!V.quest) return; if (V.quest.done) return send({ type: 'quest' }); const [how, k] = V.quest.go.split(':'), g = { node: 'tree', place: k, make: k === 'sword' ? 'barracks' : 'center' }[how] || how;
      if (g === 'cars') return DO.tab('cars'); if (g === 'tree') { const c = E.N / 2, n = V.v.n.filter(o => o.k === 'tree').sort((a, b) => Math.hypot(a.x - c, a.y - c) - Math.hypot(b.x - c, b.y - c))[0]; return n && DO.see(n.i); }
      if (g === 'map') return DO.sheep();
      if (g === 'house') return startPlace(g); DO.open(g);
    },
    tab(t) { if (t === 'war') t = war; if (t === 'cars') { scene = 'map'; show({ t }); refresh(); } else if (t === 'town' || t === 'map') { const again = scene === t && !panel; scene = t; show(null); if (again) center(); refresh(); } else { show(panel && panel.t === t && !panel.tab ? null : { t }); } },
    clan(k) { show({ t: 'club', tab: k }); },
    box(k) { panel.box = k; drawPanel(true); }, mails() { show({ t: 'report', box: 'mail' }); },
    back() {
      const f = panel.from || (panel.t === 'tech' ? { t: 'tech', top: hubTop } : { t: 'report', box: panel.to ? 'mail' : 'war' }); if (f.scene) scene = f.scene; if (f.t === 'target') target = f.id;
      show(f); const o = !panel ? null : f.t === 'target' ? V.map.find(o => o.id === f.id) : f.i ? find(f.i) : null; if (o) focusOn(o); if (f.to) chatEnd(); else $('body').scrollTop = f.top || 0;
    },
    notice() { show({ t: 'report', box: 'mail', to: 'post' }); noticed(); nav(); },
    chat(id) { show({ t: 'report', box: 'mail', to: id }); chatEnd(); if ((V.mail[id] || []).some(m => m.fresh)) send({ type: 'open', to: id }); },
    quick(k) { const l = Talk.QUICK[k], e = $('letter'); let s = e.value; while (s === e.value) s = l[Math.floor(Math.random() * l.length)]; e.value = s; },
    async mail() { const e = $('letter'), x = e.value.trim(), to = panel.to; if (!x) return toast('信裡還沒寫字'); e.value = ''; if (!await send({ type: 'mail', to, x })) { if ($('letter')) $('letter').value = x; } else if (panel && panel.to === to) chatEnd(); },
    rep(id) { show({ t: 'report', box: 'war', rep: +id }); if (V.rep.some(r => r.id === +id && r.fresh)) send({ type: 'read', id: +id }); }, readAll(k) { if (k === 'mail') noticed(); send({ type: k === 'mail' ? 'open' : 'read' }); }, by(k) { panel.by = k; drawPanel(); },
    trip(id) { const m = V.m.find(q => q.id === id), o = m && goal(m); if (o) focusOn(o); },
    goto(id) { const o = V.map.find(m => m.id === id); if (!o) return; if (o.shut) return toast(`${o.name}還要 ${countdown(o.shut)} 才開放`); scene = 'map'; target = id; show({ t: 'target' }); focusOn(o); },
    fresh() { if (V) show({ t: 'fresh' }); }, unwipe(ok) { const w = lastGame(); if (!w) return; if (saved && !ok) { sure = true; return startForm(); } sure = false; shelve(saved); saved = w; startForm(); },
    wipeOk() { if ($('nm3').value.trim() !== V.v.name) { $('nm3E').textContent = '城鎮名稱不一樣，沒有刪除'; return; } DO.wipe(); },
    wipe() { blank = false; $('out').hidden = true; shelve(W); W = null; V = null; saved = null; panel = null; place = null; picks = []; actors.clear(); troops.clear(); mustered = null; $('sheet').hidden = true; document.body.classList.remove('open'); $('hud').hidden = true; $('start').hidden = false; startForm(); }, logout() { store.set('cheyang-token', ''); location.reload(); },
  };
  document.addEventListener('click', e => { const b = e.target.closest('[data-do]'); if (!b || b.disabled) return; const [f, ...a] = b.dataset.do.split(':'); clearTimeout(press); press = 0; const old = b.closest('#body') ? leave() : null; DO[f](...a); if (f !== 'back') trail(old); if (coaching()) coach(); if (stale) release(); });
  document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'nm2' && !e.isComposing) { e.preventDefault(); DO.titled(); return; } if (e.key === 'Enter' && e.target.id === 'letter' && !e.isComposing) { e.preventDefault(); DO.mail(); } });
  document.addEventListener('input', e => { if (e.target.id.startsWith('sd-')) estimate(); });

  /* ================= 新手教學 =================
     拓荒時代一步一步帶玩：每一步只有一個發亮的地方能按，其餘按鈕都鎖住。步驟與完成條件在 engine.js 的 QUESTS，這裡只負責指路。
     指引每次都從目前畫面重新推算，所以關掉面板、重新整理或離線回來都能接著做 */
  const coaching = () => !!(V && V.quest && V.quest.guide && !V.out && !fork), FREE = ['setup', 'help', 'race', 'acct', 'fork', 'title', 'fresh', 'full', 'dev', 'skip', 'grad'];
  /** 介面講解：每頁是要圈起來的地方、名稱、說明 */
  const TOUR = {
    top: [['#res', '資源', '木材、石料、羊毛、糧草。大字是現有的量，斜線後是倉庫上限，下面是每小時增加多少、有幾人在採。'], ['#pop', '人口', '現在的人數和上限。滿了就蓋農舍，才能再培育村民和士兵。'], ['#age', '時代', '你現在的時代。升級後會開放新建築、新研究和更強的士兵。']],
    nav: [['#nav [data-do="tab:town"]', '城鎮', '蓋房子、派村民工作，都在這裡。'], ['#nav [data-do="tab:tech"]', '研究', '所有研究都列在這裡，不用一棟一棟找。'], ['#nav [data-do="tab:war"]', '攻擊', '打開地圖，看附近的村莊，出兵搶資源。要等到村鎮時代才能出兵。'], ['#nav [data-do="tab:report"]', '訊息', '戰報、別人寄來的信和遊戲更新都在這裡。'], ['#nav [data-do="tab:club"]', '同盟', '和其他村莊結盟，互相支援。'], ['#gear', '設定', '改城鎮名稱、開關音樂、看遊戲說明和攻略。']],
  }, touring = () => coaching() && V.quest.go.startsWith('see:');
  let page = 0, aim = null, step = 0, claiming = false, nudged = 0;
  const near = k => { const c = E.N / 2, d = n => Math.hypot(n.x - c, n.y - c); return V.v.n.filter(n => n.k === k && n.a > 5 && E.busy(V.v, n) < E.NODE[k].w).sort((a, b) => d(a) - d(b))[0]; };
  /** 蓋到一半的建築還要多久，給等待時的倒數 */
  const site = k => { const b = V.v.b.find(o => o.k === k && o.w); if (!b) return null; const n = E.busy(V.v, b); return { b, end: n ? V.v.at + b.w / (E.buildRate(V.v, n) * V.speed) * 1000 : 0 }; };
  /** 現在該按哪裡：css 是畫面上的按鈕，at 是城鎮裡的東西，end 是要等到什麼時候 */
  function guideTo() {
    const v = V.v, [how, k] = V.quest.go.split(':'), on = i => panel && panel.i === i, at = o => ({ at: o, say: `點發亮的${o.k in E.NODE ? { tree: '樹木', flock: '羊群', rock: '礦石' }[o.k] : bName(o.k)}。` }), tap = (css, say) => ({ css, say });
    const build = s => s.end ? { end: s.end, say: '村民正在施工，蓋好就能繼續。' } : on(s.b.i) ? tap(`[data-do="job:${s.b.i}:1"]`, '工地還沒有人，按「派 1 人」去蓋。') : { at: s.b, say: '工地還沒有人，點一下工地。' };
    if (how === 'see') return { css: TOUR[k][page][0] };
    if (how === 'rally') return on(v.b[0].i) ? tap(`[data-do="rally:${k}"]`, `在「新村民出生後」選「${E.RES_NAME[k]}」。`) : at(v.b[0]);
    if (how === 'node') { const now = panel && find(panel.i), n = now && now.k === k && E.busy(v, now) < E.NODE[k].w ? now : near(k); return !n ? {} : on(n.i) ? tap(`[data-do="job:${n.i}:1"]`, '按「派 1 人」，一次派一名，要派 2 名。') : at(n); }
    if (how === 'place') {
      const s = V.quest.wait && site(k); if (s) return build(s);
      if (!place || place.k !== k) return panel && panel.t === 'build' ? tap(`[data-do="build:${k}"]`, `選「${bName(k)}」。`) : tap('#make', '按「建造」。');
      if (place.wait) return { free: 1, say: place.tip ? `點一個地方來蓋。綠框是建議位置，離${{ lumber: '樹林', mill: '莓果', quarry: '礦石' }[k]}近，少走路；點別的空地也可以。` : '點一塊你喜歡的空地。' };
      return place.ok ? { css: '#bar .go', free: 1, say: '按「開工」。想換位置，就再點別的空地。' } : { free: 1, say: '這裡不能蓋，換一塊空地。' };
    }
    if (how === 'tech') {
      const id = E.TECH[k].at, b = v.b.find(o => o.k === id && !o.w), s = !b && site(id), name = E.TECH[k].name; if (!b) return s ? build(s) : {};
      if (panel && panel.t === 'tech' && panel.tab === id) return panel.tap !== k ? tap(`.nd[data-do="tech:${k}"]`, `點要研究的科技「${name}」。`) : V.quest.rush ? tap('[data-do="rush"]', '按「直接完成」。') : tap(`[data-do="make:${b.i}:${k}"]`, '按「研究」。');
      return on(b.i) ? tap(`[data-do="branch:${id}"]`, '按「研究」，看這座建築能研究什麼。') : at(b);
    }
    const run = E.running(v); if (k === 'age' && run.length && E.known(v) < E.AGE[2].tech) return { end: Math.max(...run.map(r => doneAt(r.b, r.q))), say: '前面的研究還在進行，做完就能升級。' }; // 改版前就在教學中的人，研究可能還沒做完
    const b = v.b[0], n = v.p.length + b.q.filter(q => q.t === 'villager').length; return on(b.i) ? tap(`[data-do="make:${b.i}:${k}"]`, k === 'age' ? '按「升級時代」。' : `按「培育」，一次一名。現在 ${n} 名，要到 8 名。`) : at(b);
  }
  /** 這個面板是不是目前這一步要用的；不是就先收起來 */
  function fits() { if (!panel) return true; const [how, k] = V.quest.go.split(':'), t = panel.i && find(panel.i); if (FREE.includes(panel.t)) return true; if (how === 'node') return !!t && t.k === k; if (how === 'place') return panel.t === 'build' || !!t && t.k === k; if (how === 'tech') return panel.t === 'tech' && panel.tab === E.TECH[k].at || !!t && t.k === E.TECH[k].at; return (how === 'make' || how === 'rally') && !!t && t.k === 'center'; }
  function coach() {
    const on = coaching(), was = $('hud').classList.contains('guide'); $('hud').classList.toggle('guide', on); $('tutor').hidden = !on;
    if (!on) { aim = null; $('hud').classList.remove('tour'); if (was && !V.out && !fork && (V.v.age >= E.YOUNG || V.v.b[0].q.some(q => q.t === 'age'))) { step = 0; place = null; setTimeout(() => show({ t: 'grad' }), 0); } return; }
    const q = V.quest, prize = q.done && q.gift; if (q.done && !prize) { if (!claiming) { claiming = true; Promise.resolve().then(() => send({ type: 'quest' })).finally(() => { claiming = false; }); } return; }
    if (scene !== 'town') { scene = 'town'; panel = null; } picks = [];
    if (step !== q.n) { step = q.n; page = 0; if (place && q.go !== 'place:' + place.k) place = null; if (!fits() || !q.rush && panel && !FREE.includes(panel.t)) panel = null; drawPanel(true); aim = null; }
    const a = prize ? { css: '#tutor .go', say: `完成了！獎勵是${E.RES.map((r, i) => q.gift[i] ? `${E.RES_NAME[r]} ${q.gift[i]}` : '').filter(Boolean).join('、')}。` } : guideTo(), key = (a.css || '') + (a.at ? a.at.i : ''), old = aim ? aim.key : null; aim = { ...a, key };
    if (key !== old) { if (a.at) slideTo(a.at); }
    if (a.css) document.querySelector(a.css)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); // 面板內容變長時也要讓發亮的按鈕留在畫面上
    const e = a.css && document.querySelector(a.css), short = e && e.disabled, l = touring() && TOUR[q.go.slice(4)]; $('hud').classList.toggle('tour', !!l);
    put('tutor', `<canvas data-vill="1"></canvas><div><small>新手教學 ${q.n}/${q.of}</small><b>${l ? l[page][1] : q.text}</b><p>${l ? l[page][2] : panel || place || prize ? '' : q.tip}</p>${!l && a.say ? `<p class="do">${short ? '資源還差一點，等村民採回來就能按。' : a.say}</p>` : ''}${prize ? '<button class="go" data-do="quest">領取獎勵</button>' : ''}${a.end ? `<p class="t">還要 ${left(a.end)}</p>` : ''}${l ? `<button class="go" data-do="tour">知道了（${page + 1}/${l.length}）</button>` : ''}</div><i style="width:${(q.n - 1) / q.of * 100}%"></i>`);
    const c = $('tutor').querySelector('canvas'); if (!c.dataset.ok) { c.dataset.ok = 1; A.icon(c, 'icon_villager1', 56); }
  }
  /** 換步驟時鏡頭滑過去，不要整個畫面跳一下；手指一碰就直接到位，目標才不會停在畫面外 */
  let glide = null; const pan = t => { if (!glide) return; const k = Math.min(1, (t - glide.t) / 420), e = k * k * (3 - 2 * k), c = cam.town; c.x = glide.a[0] + (glide.b[0] - glide.a[0]) * e; c.y = glide.a[1] + (glide.b[1] - glide.a[1]) * e; if (k >= 1) glide = null; };
  function slideTo(o) { const c = cam.town, a = [c.x, c.y]; glide = null; focusOn(o); if (calm) return; const b = [c.x, c.y]; c.x = a[0]; c.y = a[1]; if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 2) glide = { a, b, t: performance.now() }; }
  for (const k of ['pointerdown', 'wheel']) document.addEventListener(k, () => { if (glide) { [cam.town.x, cam.town.y] = glide.b; glide = null; } }, { capture: true, passive: true });
  /** 每一格畫面都把光圈對準目標。變暗用四塊純色拼在光圈外面，位置沒變就不碰，手機才不會閃；目標短暫不見時先留在原位 */
  let seen0 = 0, spot0 = '';
  function halo() {
    const r = $('ring'), dim = $('dim'); let b = null;
    if (aim && !$('hud').hidden && !(panel && FREE.includes(panel.t))) {
      if (aim.css) { const e = document.querySelector(aim.css); if (e && e.offsetParent) { const l = [e, ...e.querySelectorAll('svg')].map(o => o.getBoundingClientRect()), x = Math.max(2, Math.min(...l.map(q => q.left)) - 5), y = Math.max(2, Math.min(...l.map(q => q.top)) - 5); b = [x, y, Math.min(cv.w - 2, Math.max(...l.map(q => q.right)) + 5) - x, Math.min(cv.h - 2, Math.max(...l.map(q => q.bottom)) + 5) - y]; /* 選單的圖示會凸出按鈕上緣，一起包進來 */ } }
      else if (aim.at) { const o = find(aim.at.i); if (o) { const m = E.mid(o), p = tp(m.x, m.y), z = cam.town.z, s = o.k in E.NODE ? 1.6 : E.BUILD[o.k].s, w = Math.max(56, s * 27 * z), x = (p[0] - cam.town.x) * z + cv.w / 2, y = (p[1] - (o.k in E.NODE ? 8 : TALL[E.BUILD[o.k].s] * .4) - cam.town.y) * z + cv.h / 2; b = [x - w / 2, y - w / 2, w, w]; } }
    }
    const t = performance.now(); if (!b) { if (aim) aim.box = null; if (r.hidden || aim && (aim.css || aim.at) && t - seen0 < 300) return; r.hidden = true; dim.classList.remove('on'); spot0 = ''; return; }
    seen0 = t; b = b.map(Math.round); aim.box = b; const [x, y, w, h] = b, k = b.join() + !!aim.at + !!aim.free + cv.w + cv.h; if (k === spot0) return; spot0 = k;
    r.hidden = false; r.classList.toggle('round', !!aim.at); Object.assign(r.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' }); dim.classList.toggle('on', !aim.free); // 選位置時不變暗，整個城鎮都能點
    const W = Math.max(0, x), T = Math.max(0, y), R = Math.max(0, x + w), B = Math.max(0, y + h);
    [[0, 0, cv.w, T], [0, B, cv.w, Math.max(0, cv.h - B)], [0, T, W, B - T], [R, T, Math.max(0, cv.w - R), B - T]].forEach((q, i) => Object.assign(dim.children[i].style, { left: q[0] + 'px', top: q[1] + 'px', width: q[2] + 'px', height: q[3] + 'px' }));
  }
  /** 按了別的地方：提醒看發亮處 */
  function nope() { if (Date.now() - nudged < 400) return; nudged = Date.now(); const o = aim && aim.at && !place && find(aim.at.i); if (o) slideTo(o); // 畫面被拖走了就帶回來
    for (const e of [$('tutor'), $('ring')]) { e.classList.remove('hey'); void e.offsetWidth; e.classList.add('hey'); } }
  function allowed(e) {
    const b = e.target.closest('[data-do]'); if (!coaching() || !b || !e.target.closest('#hud')) return true; const f = b.dataset.do.split(':')[0];
    return panel && FREE.includes(panel.t) || ['tour', 'setup', 'close', 'back', 'full', 'stop', 'dev', 'renew', 'acct', 'forked'].includes(f) || !!(aim && aim.css && b.matches(aim.css));
  }
  document.addEventListener('click', e => { if (touring() && !(panel && FREE.includes(panel.t)) && aim && aim.css && e.target.closest(aim.css)) { e.stopPropagation(); e.preventDefault(); return DO.tour(); } if (allowed(e)) return; e.stopPropagation(); e.preventDefault(); nope(); }, true);
  /** 教學中點城鎮：只有發亮的東西有反應 */
  function coachTap(x, y) { if (panel && FREE.includes(panel.t)) return show(null); const b = aim && aim.at && aim.box; if (b && x > b[0] - 12 && y > b[1] - 12 && x < b[0] + b[2] + 12 && y < b[1] + b[3] + 12) { show({ i: aim.at.i }); return coach(); } if (!place) nope(); }

  /* ================= 鏡頭與觸控 ================= */
  const cv = $('view'), g = cv.getContext('2d', { alpha: false }); let ratio = 1;
  const CY = E.N / 3 * 32; // 城鎮正中央的畫面高度
  const cam = { town: { x: 0, y: CY, z: 1 }, map: { x: 0, y: 0, z: .8 } };
  const tp = (x, y, z) => A.P(x / 3, y / 3, z), untp = (px, py) => { const a = px / A.U, b = py / (A.U / 2); return [(a + b) / 2 * 3, (b - a) / 2 * 3]; };
  const seen = () => { const wide = innerWidth >= 900; return { cx: wide && panel ? (cv.w - 400) / 2 : cv.w / 2, cy: !wide && panel ? cv.h * .23 : cv.h / 2 }; };
  /** iPhone 主畫面版：系統一開始少給狀態列那一段高度，之後才補滿。補滿時把多出來的留給底部圖騰，選單才不會跳動；從沒少給過的手機維持原樣 */
  function tall() { const d = screen.height - innerHeight, on = navigator.standalone === true && innerWidth === screen.width, r = document.documentElement; let more = 0; try { if (on && d > 0 && d < 90) localStorage.setItem('cheyang-gap', d); more = +localStorage.getItem('cheyang-gap') || 0; } catch { /* 不能儲存就當作沒有 */ } r.style.setProperty('--more', more + 'px'); r.classList.toggle('tall', on && more > 0 && d <= 0); }
  function size() { tall(); const q = Math.min(2.5, devicePixelRatio || 1); if (q === ratio && cv.w === innerWidth && cv.h === innerHeight) return; ratio = q; cv.w = innerWidth; cv.h = innerHeight; cv.width = cv.w * ratio; cv.height = cv.h * ratio; }
  addEventListener('resize', size); size();
  /* 全螢幕：同一顆鈕進出，按 Esc 或系統手勢離開時圖示也會跟著換。iPhone 沒有這個功能，改成教玩家加到主畫面 */
  const root = document.documentElement, fsOn = () => !!(document.fullscreenElement || document.webkitFullscreenElement), fsCan = !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
  function fsMark() { root.classList.toggle('fs', fsOn()); for (const b of document.querySelectorAll('.fsb')) b.setAttribute('aria-label', fsOn() ? '離開全螢幕' : '全螢幕'); }
  root.classList.toggle('nofs', !fsCan); root.classList.toggle('app', !fsCan && (navigator.standalone === true || matchMedia('(display-mode: standalone)').matches)); for (const e of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(e, fsMark);
  async function full() {
    if (!fsCan) { if (!/iPhone|iPod/.test(navigator.userAgent)) toast('這裡不能全螢幕，請改用瀏覽器打開網址'); else if (V) show(panel && panel.t === 'full' ? null : { t: 'full' }); return; }
    try { if (fsOn()) await (document.exitFullscreen || document.webkitExitFullscreen).call(document); else { await (root.requestFullscreen || root.webkitRequestFullscreen).call(root, { navigationUI: 'hide' }); toast('已進入全螢幕，再按一次就離開'); } } catch { toast('這個瀏覽器不能全螢幕'); }
  }
  function center() { const wide = cv.w >= 900; Object.assign(cam.town, { x: 0, y: CY + 4, z: wide ? 1.35 : 1.05 }); if (V) { const p = A.P(V.v.x, V.v.y); Object.assign(cam.map, { x: p[0], y: p[1], z: wide ? 1 : .82 }); } }
  function lookAt(p) { const c = cam[scene], s = seen(); c.x = p[0] - (s.cx - cv.w / 2) / c.z; c.y = p[1] - 14 - (s.cy - cv.h / 2) / c.z; }
  const focusOn = o => { if (scene === 'map') return lookAt(A.P(o.x, o.y)); const m = E.mid(o); lookAt(tp(m.x, m.y)); };
  function zoomAt(x, y, f) { const c = cam[scene], z = Math.max(scene === 'town' ? .3 : .42, Math.min(3, c.z * f)), wx = (x - cv.w / 2) / c.z + c.x, wy = (y - cv.h / 2) / c.z + c.y; c.z = z; c.x = wx - (x - cv.w / 2) / z; c.y = wy - (y - cv.h / 2) / z; bound(); }
  function bound() { const c = cam[scene]; if (scene === 'town') { c.x = Math.max(-CY * 1.82, Math.min(CY * 1.82, c.x)); c.y = Math.max(-20, Math.min(CY * 2 + 38, c.y)); } else if (V) { const m = V.size * 64; c.x = Math.max(-m, Math.min(m, c.x)); c.y = Math.max(0, Math.min(m, c.y)); } }
  const world = (sx, sy) => { const c = cam[scene]; return [(sx - cv.w / 2) / c.z + c.x, (sy - cv.h / 2) / c.z + c.y]; };

  const ptr = new Map(); let moved = 0, pinch = 0, hold = null, from = null, longT = 0, lifted = false;
  const LONG = 450, TALL = { 1: 26, 2: 38, 3: 54 }, SLIP = 14; // TALL：建築畫面上的高度；SLIP：長按時手指晃動在這以內仍算按住
  const onGhost = (x, y) => { const [a, b] = untp(...world(x, y)), s = E.BUILD[place.k].s; p = tp(place.x + s / 2, place.y + s / 2), [wx, wy] = world(x, y); return a > place.x - .6 && b > place.y - .6 && a < place.x + s + .6 && b < place.y + s + .6 || Math.abs(wx - p[0]) < s * 16 && wy < p[1] && wy > p[1] - TALL[s] - 8; }; // 抓屋頂也算抓到
  /** 抓住虛影：記下手指與建築中心的距離，拖的時候不會跳 */
  const grab = (x, y) => { const [a, b] = untp(...world(x, y)), h = E.BUILD[place.k].s / 2; return [a - place.x - h, b - place.y - h]; };
  /** 壓住建築夠久就拿起來，同一根手指可以接著拖 */
  function lift(x, y) { const t = V && !coaching() && scene === 'town' && !place && hit(...world(x, y)); if (!t || !E.BUILD[t.k] || t.k === 'center') return; startMove(t.i); lifted = true; hold = grab(x, y); }
  cv.addEventListener('contextmenu', e => e.preventDefault());
  cv.addEventListener('pointerdown', e => { document.activeElement?.blur(); cv.setPointerCapture(e.pointerId); if (e.isPrimary) ptr.clear(); /* 上一根手指的結束可能沒收到，留著會被當成雙指縮放 */ ptr.set(e.pointerId, [e.clientX, e.clientY]); clearTimeout(longT); if (ptr.size === 1) { const x = e.clientX, y = e.clientY; moved = 0; lifted = false; from = [x, y]; hold = place && !place.wait && onGhost(x, y) ? grab(x, y) : null; longT = setTimeout(() => lift(x, y), LONG); } pinch = 0; });
  cv.addEventListener('pointermove', e => {
    const o = ptr.get(e.pointerId); if (!o) return; const c = cam[scene], n = [e.clientX, e.clientY];
    if (ptr.size === 1) { moved = Math.max(moved, Math.hypot(n[0] - from[0], n[1] - from[1])); if (moved > SLIP) clearTimeout(longT); if (moved > 7 && hold && place) { const [a, b] = untp(...world(n[0], n[1])); movePlace(a - hold[0], b - hold[1]); } else if (moved > 7) { c.x -= (n[0] - o[0]) / c.z; c.y -= (n[1] - o[1]) / c.z; bound(); } } ptr.set(e.pointerId, n);
    if (ptr.size === 2) { const [a, b] = [...ptr.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) zoomAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, d / pinch); pinch = d; moved = 99; }
  });
  const up = e => { const had = ptr.delete(e.pointerId); clearTimeout(longT); if (had && e.type === 'pointerup' && !ptr.size && moved <= 7 && !lifted && V) tap(e.clientX, e.clientY); pinch = 0; };
  cv.addEventListener('lostpointercapture', e => ptr.delete(e.pointerId)); cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', e => { e.preventDefault(); zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * .0015)); }, { passive: false });
  /** 點到的東西：建築看外形、樹石看附近，前面的優先 */
  function hit(x, y) {
    const v = V.v, [tx, ty] = untp(x, y), ix = Math.floor(tx), iy = Math.floor(ty), c = [];
    for (const b of v.b) { const s = E.BUILD[b.k].s, m = E.mid(b), p = tp(m.x, m.y), h = TALL[s], flatb = E.soft(b.k); if (ix >= b.x && iy >= b.y && ix < b.x + s && iy < b.y + s || !flatb && Math.abs(x - p[0]) < s * 13 && y < p[1] && y > p[1] - h) c.push([m.x + m.y, b]); }
    for (const n of v.n) { const p = tp(n.x + .5, n.y + .5); if (Math.abs(x - p[0]) < 12 && y < p[1] + 8 && y > p[1] - (n.k === 'tree' ? 34 : 18)) c.push([n.x + n.y + 1, n]); }
    return c.length ? c.sort((a, b) => b[0] - a[0])[0][1] : null;
  }
  async function tap(sx, sy) {
    if (coaching() && !place) return coachTap(sx, sy);
    const [x, y] = world(sx, sy);
    if (scene === 'map') { const ring = E.ringOf(V, { x: Math.round(x / 128 + y / 64), y: Math.round(y / 64 - x / 128) }), h = V.map.filter(o => !o.shut).map(o => { const p = A.P(o.x, o.y); return [Math.hypot((x - p[0]) / 1.5, y - p[1] + 8), o, Math.abs(x - p[0]) < 62 && y > p[1] - 74 && y < p[1] + 48]; }).sort((a, b) => a[0] - b[0])[0];
      if (ring !== V.stage && h && (h[0] < 40 || h[2])) { target = h[1].id; return show({ t: 'target' }); } // 邊界旁的村莊，屋頂和名牌會伸進關閉或未開放的區域，點到了仍算點村莊
      if (ring > V.stage) { show(null); return toast(`${ring === 2 ? '外圈' : '中圈'}已經關閉`); } if (ring < V.stage) { show(null); return toast(ring ? `中圈還要 ${countdown(opensAt(ring))} 開放，搶奪前 ${E.PASS[1]} 名才能進去` : `正中央還要 ${countdown(opensAt(0))} 開放，中圈前 ${E.PASS[0]} 名才能進去`); } const hub = V.goal.hub, c = A.P(hub.x, hub.y); if (Math.hypot((x - c[0]) / 1.5, y - c[1] + 8) < 40 && !(h && h[0] < 40)) return show({ t: 'goal' }); if (h && h[0] < 40) { target = h[1].id; show({ t: 'target' }); } else show(null); return; }
    if (place) return movePlace(...untp(x, y));
    let who = null, bd = 15 / Math.min(1.3, cam.town.z); for (const [i, a] of actors) { const p = tp(a.x, a.y), d = Math.hypot(x - p[0], y - p[1] + 9); if (d < bd) { bd = d; who = i; } }
    const t = hit(x, y);
    if (picks.length) { if (t && (t.w || t.k in E.NODE || E.BUILD[t.k].work)) { spark = { x, y, t: performance.now() }; if (await send({ type: 'job', to: t.i, ids: picks })) return; return; } if (who != null) picks = picks.includes(who) ? picks.filter(i => i !== who) : [...picks, who]; else { picks = []; if (t) return show({ i: t.i }); } return bar(); }
    if (who != null && bd < 11) { panel = null; picks = [who]; drawPanel(true); return nav(); }
    show(t ? { i: t.i } : null);
  }

  /* ================= 村民動畫：產量由規則算，這裡只負責走路給人看 ================= */
  const actors = new Map(); let spark = null, gridNow = null, gridAt = 0;
  const JOB = { wood: 'chop', stone: 'pick', build: 'build', grain: 'farm', wool: 'shear' };
  /* 每個動作各格停留的毫秒：舉起慢、落下快、打中後頓一下；hit 是打中的那一格 */
  const BEAT = { chop: { ms: [120, 110, 120, 190, 90, 55, 150, 130], hit: 6 }, pick: { ms: [130, 120, 130, 200, 90, 55, 170, 140], hit: 6 }, farm: { ms: [130, 120, 105, 95, 130, 120, 105, 95], hit: 2 }, gather: { ms: [170, 150, 170, 190, 160, 170] }, shear: { ms: [120, 110, 120, 120, 110, 120], hit: 3 }, build: { ms: [110, 170, 80, 55, 130, 120], hit: 4 } };
  for (const k in BEAT) { const b = BEAT[k]; b.all = b.ms.reduce((x, y) => x + y, 0); b.at = b.ms.slice(0, b.hit || 0).reduce((x, y) => x + y, 0); }
  /** 動作現在是第幾格，以及離打中過了多久（0 到 1，沒有就是 0） */
  function stroke(job, t) { const b = BEAT[job], q = t % b.all; let f = 0, n = q; while (n >= b.ms[f]) n -= b.ms[f++]; const s = b.hit ? ((q - b.at + b.all) % b.all) / 380 : 1; return [f, s < 1 ? s + .001 : 0]; }
  /** 木屑、石屑、麥稈、羊毛絮 */
  function chips(x, y, hx, hy, job, k, i) {
    const l = Math.hypot(hx - hy, (hx + hy) / 2) || 1, ux = (hx - hy) / l, uy = (hx + hy) / 2 / l, far = job === 'farm' ? 13 : 11, c = { chop: '#d8a868', pick: '#d6d2c6', farm: '#e0bd55', shear: '#f1ece0', build: '#d8a868' }[job], z = { chop: 4, pick: 1, farm: 2, shear: 7, build: 10 }[job];
    g.globalAlpha = 1 - k; g.fillStyle = c; for (let n = 0; n < 5; n++) { const a = (i * 7 + n * 2.39) % 6.28, r = (3 + n % 3 * 2.2) * k, X = x + ux * far + Math.cos(a) * r * 1.3, Y = y + uy * far - z - Math.sin(k * 3) * (5 + n % 3 * 2.4) + Math.sin(a) * r * .5; g.fillRect(X, Y, job === 'shear' ? 2 : 1.7, job === 'farm' ? 2.8 : 1.6); } g.globalAlpha = 1;
  }
  function route(v, a, goal, strict) { // 目標可為物件（走到旁邊；農田與牧羊場走進去）
    const N = E.N, G = gridNow, s = goal.k in E.BUILD ? E.BUILD[goal.k].s : 1, into = E.has(E.BUILD, goal.k) && E.soft(goal.k), clampN = n => Math.max(0, Math.min(N - 1, Math.floor(n))), st = clampN(a.y) * N + clampN(a.x);
    const near = (x, y) => into ? x >= goal.x && y >= goal.y && x < goal.x + s && y < goal.y + s : x >= goal.x - 1 && y >= goal.y - 1 && x <= goal.x + s && y <= goal.y + s, free = (x, y) => { const o = G[y * N + x]; return !E.water(v.ts, x, y) && (!o || E.has(E.BUILD, o.k) && (o.w || E.soft(o.k))) || o === goal && into; };
    const prev = new Int16Array(N * N).fill(-1), q = [st]; prev[st] = st; let end = -1;
    for (let i = 0; i < q.length; i++) { const c = q[i], x = c % N, y = c / N | 0; if (near(x, y) && (free(x, y) || c === st)) { end = c; break; } for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= N || Y >= N) continue; const n = Y * N + X; if (prev[n] >= 0 || !free(X, Y) || dx && dy && (!free(X, y) || !free(x, Y))) continue; prev[n] = c; q.push(n); } }
    if (end < 0 && strict) return null;
    if (end < 0) { const m = E.mid(goal); return [[m.x + .7, m.y + .7]]; }
    const out = []; for (let c = end; c !== st; c = prev[c]) out.unshift([c % N + .5 + Math.random() * .3 - .15, (c / N | 0) + .5 + Math.random() * .3 - .15]);
    if (into) { const j = a.seed % 3 / 3; out.push([goal.x + s * (.25 + .5 * j), goal.y + s * (.35 + .3 * (1 - j))]); } return out.length ? out : [[a.x, a.y]];
  }
  function act(v, dt, t) {
    if (t - gridAt > 1000 || !gridNow) { gridNow = E.grid(v); gridAt = t; } const at = E.index(v), alive = new Set(), speed = 1.5 * (E.tech(v, 'barrow') ? 1.4 : 1);
    for (const p of v.p) {
      alive.add(p.i); let a = actors.get(p.i); const o = at.get(p.j) || null;
      if (!a) { const c = v.b[0], m = o ? E.mid(o) : { x: c.x + 1 + p.i * 1.3 % 3, y: c.y + 3.6 }; a = { x: m.x, y: m.y, path: [], phase: 'go', job: null, until: 0, seed: p.i, load: null }; actors.set(p.i, a); if (o) { const r = route(v, { ...a, x: c.x + 1.5, y: c.y + 3.4 }, o).pop(); a.x = r[0]; a.y = r[1]; } }
      const key = o ? o.i + (o.w ? 'w' : '') : ''; if (a.job !== key) { a.job = key; a.phase = 'go'; a.path = o ? route(v, a, o) : [[v.b[0].x + .4 + p.i * 1.37 % 3.4, v.b[0].y + 3.5 + p.i * .7 % 1.2]]; if (!o || o.w) a.load = null; }
      if (a.path.length) { const [x, y] = a.path[0], d = Math.hypot(x - a.x, y - a.y), s = speed * dt; if (d > .01) { a.hx = x - a.x; a.hy = y - a.y; } if (d <= s) { a.x = x; a.y = y; a.path.shift(); } else { a.x += (x - a.x) / d * s; a.y += (y - a.y) / d * s; } a.walk = true; continue; }
      a.walk = false; if (!o || o.w) { if (o) { const m = E.mid(o); a.hx = m.x - a.x; a.hy = m.y - a.y; } continue; }
      if (a.phase === 'go') { a.phase = 'work'; a.until = t + 5000 + a.seed * 777 % 3500; const m = E.mid(o); a.hx = m.x - a.x; a.hy = m.y - a.y; }
      else if (a.phase === 'work' && t > a.until) { const d = E.dropFor(v, o).b; if (d && d !== o) { a.phase = 'haul'; a.load = E.resOf(o); a.path = route(v, a, d); } else { a.path = [[o.x + .5 + Math.random() * 2, o.y + 1 + Math.random() * 1.5]]; a.phase = 'go'; } }
      else if (a.phase === 'haul') { a.load = null; a.phase = 'go'; a.path = route(v, a, o); }
    }
    for (const i of actors.keys()) if (!alive.has(i)) actors.delete(i);
  }

  /* 駐軍巡邏：沿著建築群外圍一站一站走，遇到障礙繞路；外圍走不通就改走近一點 */
  const troops = new Map(), PACE = { dog: 2.6, ram: 2.3, chariot: 1.8, siege: .8 };
  let mustered = null; // 已經把駐軍擺上路線的村莊
  const walkable = (v, x, y) => { if (x < 0 || y < 0 || x >= E.N || y >= E.N || E.water(v.ts, x, y)) return false; const o = gridNow[y * E.N + x]; return !o || E.has(E.BUILD, o.k) && (o.w || E.soft(o.k)); };
  function openNear(v, x, y) { // 離 (x, y) 最近、走得到人的格子
    let best = null, bd = 1e9; const X = Math.floor(x), Y = Math.floor(y);
    for (let j = Y - 4; j <= Y + 4; j++) for (let i = X - 4; i <= X + 4; i++) { const d = Math.hypot(i + .5 - x, j + .5 - y); if (d < bd && walkable(v, i, j)) { bd = d; best = { x: i, y: j }; } } return best;
  }
  function beat(v, ang, k) { // 巡邏站：這個方向最外圍建築再往外一點
    const c = E.mid(v.b[0]); let r = 3.6;
    for (const b of v.b) { const m = E.mid(b), dx = m.x - c.x, dy = m.y - c.y, d = Math.hypot(dx, dy); if (d > 1 && Math.cos(Math.atan2(dy, dx) - ang) > .85) r = Math.max(r, d + E.BUILD[b.k].s / 2 + 1); }
    return openNear(v, c.x + Math.cos(ang) * r * k, c.y + Math.sin(ang) * r * k);
  }
  const modern = u => ranks[u] >= E.STEPS[u] - (E.UNIT[u].at !== 'barracks'), plane = u => (u === 'siege' || u === 'dog') && ranks[u] === E.STEPS[u]; // 已經換成車輛或飛行器；軍營的兵到核武時代才有車
  function patrol(v, dt, t) {
    const alive = new Set(), first = mustered !== v.id; let seed = 0; mustered = v.id;
    for (const u of E.UIDS) for (let i = 0; i < Math.min(5, v.u[u] || 0); i++) {
      const id = u + i; alive.add(id); seed++; let a = troops.get(id);
      if (!a) { // 開啟遊戲時已在路線上，之後新練好的從訓練的建築走出來
        const ang = seed * 2.4, home = v.b.find(b => b.k === E.UNIT[u].at && !b.w) || v.b[0], m = E.mid(home), s = first && beat(v, ang, 1) || openNear(v, m.x, m.y + E.BUILD[home.k].s / 2 + .5); if (!s) continue;
        a = { u, x: s.x + .5, y: s.y + .5, path: [], ang: first ? ang : Math.atan2(s.y - E.mid(v.b[0]).y, s.x - E.mid(v.b[0]).x), turn: E.UIDS.indexOf(u) % 2 ? -.5 : .5, wait: first ? 0 : t + i * 900, seed, fast: !!PACE[u] && u !== 'siege' }; troops.set(id, a);
      }
      if (!a.path.length && t >= a.wait) {
        a.ang += a.turn; for (const k of [1, .75, .5, .3]) { const goal = beat(v, a.ang, k), r = goal && route(v, a, { ...goal, k: '' }, true); if (r && r.some(q => Math.hypot(q[0] - a.x, q[1] - a.y) > .6)) { a.path = r; break; } }
        if (!a.path.length) a.wait = t + 600;
      }
      a.walk = a.path.length > 0; if (!a.walk) continue;
      if (!walkable(v, Math.floor(a.path[0][0]), Math.floor(a.path[0][1]))) { a.path = []; continue; } // 路上蓋了新建築
      const ride = modern(u); let s = (plane(u) ? 3 : ride ? PACE[u] || 2 : PACE[u] || 1.25) * dt; if (ride && !plane(u)) for (const b of troops.values()) if (b.seed < a.seed && Math.hypot(b.x - a.x, b.y - a.y) < 1.2) { s *= .35; break; } // 車子保持車距，不要疊在一起
      const [x, y] = a.path[0], d = Math.hypot(x - a.x, y - a.y);
      if (d > .01) { a.hx = x - a.x; a.hy = y - a.y; }
      if (d <= s) { a.x = x; a.y = y; a.path.shift(); } else { a.x += (x - a.x) / d * s; a.y += (y - a.y) / d * s; }
    }
    for (const id of troops.keys()) if (!alive.has(id)) troops.delete(id);
  }

  /* ================= 畫面 ================= */
  const smoke = (x, y, t, s) => { for (let i = 0; i < 4; i++) { const k = (t / 3200 + i / 4 + s) % 1; g.globalAlpha = .3 * (1 - k); A.oval(g, x + k * 16 + Math.sin(k * 6 + i) * 3, y - k * 34, 3 + k * 8, 3 + k * 7, '#8d877c'); } g.globalAlpha = 1; };
  function label(x, y, s, c, ink = '#fff') { g.font = '700 13px "Noto Sans TC",sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; const w = g.measureText(s).width + 14; g.fillStyle = c; g.beginPath(); g.roundRect(x - w / 2, y - 10, w, 20, 10); g.fill(); g.fillStyle = ink; g.fillText(s, x, y + .8); }
  /** 領主的名牌：左邊一個金框頭銜，右邊是名字 */
  function crest(x, y, s, c, tag = '領主') {
    g.font = '700 13px "Noto Sans TC",sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; const a = g.measureText(tag).width + 10, b = g.measureText(s).width + 14, l = x - (a + b + 3) / 2;
    g.fillStyle = '#2a1512'; g.strokeStyle = '#e2bd6a'; g.lineWidth = 1.8; g.beginPath(); g.roundRect(l, y - 10, a, 20, 4); g.fill(); g.stroke(); g.fillStyle = '#f0d080'; g.fillText(tag, l + a / 2, y + .8); label(l + a + 3 + b / 2, y, s, c);
  }
  /* 地圖上的名牌與「約多少」：靠太近時自動錯開，不互相蓋住。每次更新資料才重排，移動地圖時不會跳動 */
  let tags = { v: null, at: {} };
  function tagsAt(objs) {
    if (tags.v === V) return tags.at; g.font = '700 13px "Noto Sans TC",sans-serif'; const wide = s => g.measureText(s).width + 14, at = {}, put = [], h = V.goal.hub, q = A.P(h.x, h.y), me = objs.find(o => o.me), old = tags.at;
    if (V.stage) put.push([q[0] - 72, q[1] - 12, 144, 70]); else put.push([q[0] - 38, q[1] + (V.goal.hold || V.goal.won ? 47 : 23), 76, 22]);
    if (me) { const p = A.P(me.x, me.y); put.push([p[0] - 17, p[1] - 98, 34, 44], [p[0] - 42, p[1] - 50, 84, 60]); }
    const fit = (id, x, y, w, moves) => {
      let best = null, low = 1e9; for (const [dx, dy] of moves) { const l = x + dx - w / 2, t = y + dy - 11; let n = (Math.abs(dx) + Math.abs(dy)) * 3 - (old[id] && old[id][2] === dx && old[id][3] === dy ? 12 : 0); for (const b of put) { const a = Math.min(l + w, b[0] + b[2]) - Math.max(l, b[0]), c = Math.min(t + 22, b[1] + b[3]) - Math.max(t, b[1]); if (a > 0 && c > 0) n += 200 + a * c; } if (n < low) { low = n; best = [x + dx, y + dy, dx, dy]; } }
      put.push([best[0] - w / 2, best[1] - 11, w, 22]); at[id] = best;
    };
    const N = [[0, 0], [0, 12], [0, -14], [0, 22], [26, 0], [-26, 0], [26, 14], [-26, 14], [0, -28], [40, -14], [-40, -14], [0, -42]], T = [[0, 0], [0, -12], [0, 14], [24, 0], [-24, 0], [0, -24], [24, -14], [-24, -14], [0, 28], [38, 14], [-38, 14]];
    const l = [...objs].sort((a, b) => !!b.me - !!a.me || !!b.lord - !!a.lord || a.y + a.x - b.y - b.x || a.x - b.x);
    for (const o of l) { const p = A.P(o.x, o.y); fit(o.id, p[0], p[1] + 34, o.lord ? g.measureText(o.liege ? '臣' : '領主').width + 13 + wide(nameOf(o)) : wide(nameOf(o)), o.me ? [[0, 0]] : N); }
    for (const o of l) if (!o.me && intel(o.id)) { const p = A.P(o.x, o.y); fit('$' + o.id, p[0], p[1] - 50, wide(intel(o.id).bad ? '打不贏' : `約 ${fatNow(o.id)}`), T); }
    tags = { v: V, at }; return at;
  }
  const small = (o, p) => { const n = o.mine ? 'mine' : o.camp ? A.camp(o.camp) : townArt(o); if (V.stage || o.me) return A.blit(g, n, ...p); g.save(); g.translate(p[0], p[1]); g.scale(.82, .82); A.blit(g, n, 0, 0); g.restore(); };
  const nameOf = o => o.lord ? `${o.flag && !o.liege ? '⚑ ' : ''}${o.name}` : o.mine ? '鈾礦營地' : o.camp ? `狼穴 ${o.camp}` : `${o.name} ${o.pop}`;
  function sea(t) {
    g.setTransform(ratio, 0, 0, ratio, 0, 0); g.fillStyle = '#2b4650'; g.fillRect(0, 0, cv.w, cv.h); const c = cam[scene], r = A.R(5); g.lineCap = 'round';
    for (let i = 0; i < 46; i++) { const m = (a, n) => ((a % n) + n) % n, x = m(r() * 900 - c.x * c.z * .6, cv.w + 80) - 40, y = m(r() * 1100 - c.y * c.z * .6, cv.h + 40) - 20, k = Math.sin(t / 1400 + i) * 5; g.beginPath(); g.moveTo(x - 12 - k, y); g.quadraticCurveTo(x, y - 5, x + 12 + k, y); g.strokeStyle = i % 3 ? '#3b5a64' : '#5d7c84'; g.lineWidth = 2.4; g.stroke(); }
    g.setTransform(ratio * c.z, 0, 0, ratio * c.z, ratio * (cv.w / 2 - c.x * c.z), ratio * (cv.h / 2 - c.y * c.z));
  }
  const mini = (x, y, f, c) => { g.fillStyle = 'rgba(51,25,28,.75)'; g.fillRect(x - 19, y, 38, 6); g.fillStyle = c; g.fillRect(x - 18, y + 1, 36 * Math.max(0, Math.min(1, f)), 4); };
  const ring = (x, y, r, t) => { g.setLineDash([7, 5]); g.lineDashOffset = -t / 60; g.beginPath(); g.ellipse(x, y, r, r / 2, 0, 0, 7); g.strokeStyle = '#fff'; g.lineWidth = 2.6; g.stroke(); g.setLineDash([]); };
  let demo = null;
  function makeDemo() {
    const w = E.create({ seed: 21, now: Date.now(), npcs: 0, camps: 0, lords: 0 }); E.join(w, 'd', 'd'); const v = w.v[w.p.d.v]; v.age = 1; const add = (k, gap = 1, x = E.N / 2, y = x) => { const s = E.findSpot(v, k, x, y, gap); if (s) v.b.push({ i: 'b' + v.id2++, k, ...s, w: 0, q: [] }); };
    ['barracks', 'market', 'smith', 'store', 'pen', 'workshop'].forEach(k => add(k)); for (let i = 0; i < 7; i++) add('house', 0); for (let i = 0; i < 6; i++) add('farm', 0, 28, 29); add('mill', 0, 28, 29); add('pasture', 0, 19, 28); add('lumber', 0, 17, 20);
    const jobs = [...v.b.filter(b => E.BUILD[b.k].work), ...v.n.filter(n => Math.hypot(n.x - E.N / 2, n.y - E.N / 2) < 11 && n.k !== 'flock')]; v.p = jobs.slice(0, 26).map((j, i) => ({ i: 900 + i, j: j.i, was: '' })); v.u = { sword: 6, ram: 3, chariot: 2 }; return v;
  }
  /* 升級時代的瞬間：由領主廳往外，一棟棟換成新時代的樣子；look 是目前畫面上的時代 */
  let look = 0, was = 0, swept = 0, mine = null, due = 0, backAt = -1e5; const lit = {}, ranks = {};
  /* 離線時升級完成：W.aged 記住玩家最後看到的時代，回來先畫那個時代，等提示和擋住城鎮的面板都收起來，再播升級畫面 */
  const LATE = 2400, covered = () => view < cv.h - 1 || !$('fete').hidden; document.addEventListener('visibilitychange', () => { if (!document.hidden) backAt = performance.now(); });
  const sPack = (u, r) => 's' + (r === E.STEPS[u] ? 6 : r === E.STEPS[u] - 1 ? 5 : r); // 每個兵種的最後兩階是現代與核武時代，圖在 s5、s6
  function dress(v, t) {
    const own = V && (W || true); if (mine !== own) { mine = own; look = own && W && W.aged < v.age ? W.aged : 0; swept = due = 0; if (look) { backAt = t; A.want('t' + look).catch(() => {}); } for (const u in ranks) delete ranks[u]; } // 從開場背景進到自己的城鎮，直接換上；離線期間升級過才從舊時代開始
    if (swept && t - swept > 6000) swept = 0;
    A.race(E.raceOf(v)); const n = v.age; if (look !== n) {
      if (!A.has('t' + n)) A.want('t' + n).catch(() => {}); const late = due || t - backAt < LATE; // 剛回到遊戲
      if (!look || n < look) { if (A.has('t' + n) || !look) { look = was = n; due = 0; } }
      else if (late && !due) due = Math.max(t, backAt) + LATE;
      else if (A.has('t' + n) && (!late || t >= due && !covered())) { was = calm ? n : look; look = n; swept = calm ? 0 : t; if (late) toast(`離線期間升級到${E.AGES[n]}，獎勵已入庫`); due = 0; }
    } else if (V && W && (!swept || t - swept > 3000)) W.aged = n; // 播完才算看過
    if (t > 5000) A.want('b' + n).catch(() => {}); // 這個時代的施工圖
    if (n < E.AGES.length - 1 && t > 8000) A.want('t' + (n + 1)).catch(() => {}); // 先備好下一個時代
    for (const u of E.UIDS) { const r = E.rank(v, u), pack = sPack(u, r); if (ranks[u] === r) continue; if (!ranks[u]) ranks[u] = r; else if (A.has(pack)) { if (r > ranks[u] && !calm) lit[u] = t; ranks[u] = r; } else A.want(pack).catch(() => {}); }
  }
  /** 這個位置該畫哪個時代；k 是變身進度 */
  function bloom(x, y, t) { if (!swept) return { age: look, k: 0 }; const k = (t - swept - Math.hypot(x - E.N / 2, y - E.N / 2) * 90) / 700; return k <= 0 ? { age: was, k: 0 } : { age: look, k: Math.min(1, k) }; }
  /** 金光與揚塵 */
  function shine(x, y, s, k, seed) {
    g.save(); g.globalAlpha = (1 - k) * .8; g.beginPath(); g.ellipse(x, y + s * 6, s * (12 + k * 26), s * (6 + k * 13), 0, 0, 7); g.strokeStyle = '#ffd97a'; g.lineWidth = 3; g.stroke();
    for (let i = 0; i < 10; i++) { const a = seed + i * 2.4, r = s * (8 + i % 4 * 5), h = s * (10 + i % 5 * 7) * k + k * 14; g.globalAlpha = Math.sin(k * Math.PI) * .95; g.fillStyle = i % 3 ? '#ffe08a' : '#fff6d8'; g.fillRect(x + Math.cos(a) * r, y + Math.sin(a) * r * .5 - h, 2.6, 2.6); }
    for (let i = 0; i < 6; i++) { const a = i * 1.05 + seed; g.globalAlpha = (1 - k) * .35; A.oval(g, x + Math.cos(a) * s * (12 + k * 14), y + s * 6 + Math.sin(a) * s * (6 + k * 7), 4 + k * 8, 3 + k * 5, '#cbbd98'); } g.restore();
  }
  /* 著火：主堡受損時全城建築一起燒。先煙後火，n 是受損程度 0 到 1，越大火點越多、火舌越高。火與煙的漸層先畫成小圖，每幀只貼圖 */
  const puff = (() => { const made = {}; return (k, stops) => made[k] || (made[k] = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const q = c.getContext('2d'), r = q.createRadialGradient(32, 32, 0, 32, 32, 32); stops.forEach(([a, s]) => r.addColorStop(a, s)); q.fillStyle = r; q.fillRect(0, 0, 64, 64); return c; })()); })();
  const SPOTS = [[-20, -34], [26, -46], [-2, -74], [-40, -12], [42, -20], [8, -20], [-10, -98], [18, -88]];
  function blaze(x, y, n, z, t, most = 0, tall = 1) { // most 大於 0 是一般建築：火點較少、畫得較省；tall 是火點的高低，田地貼地燒
    if (n <= 0) return; const T = calm ? 4e3 : t, few = most > 0 || z < .7, spots = SPOTS.slice(0, Math.min(most || 8, n < .3 ? 2 : n < .6 ? 4 : 8)).map(([a, b]) => [a, b * tall]), size = z * (.62 + n * .7), rise = 24 + n * 26;
    const smokeP = puff('s', [[0, 'rgba(38,34,31,.62)'], [.55, 'rgba(52,47,43,.28)'], [1, 'rgba(60,55,50,0)']]), red = puff('r', [[0, 'rgba(255,120,24,.85)'], [.45, 'rgba(214,52,8,.42)'], [1, 'rgba(120,16,0,0)']]), hot = puff('h', [[0, 'rgba(255,250,214,1)'], [.3, 'rgba(255,206,84,.85)'], [.7, 'rgba(255,120,20,.25)'], [1, 'rgba(255,90,0,0)']]);
    const dab = (im, px, py, w, h, a) => { g.globalAlpha = a; g.drawImage(im, px - w / 2, py - h / 2, w, h); };
    g.save();
    spots.forEach(([sx, sy], i) => { if (few && i > 3) return; for (let j = 0; j < (few ? 2 : 4); j++) { const k = (T / 3400 + j / (few ? 2 : 4) + i * .27) % 1, w = size * (16 + k * 44); dab(smokeP, x + sx * z + (k * 26 + Math.sin(k * 5 + i) * 7) * z, y + sy * z - (14 + k * (50 + n * 60)) * z, w, w, Math.sin(k * Math.PI) * (.45 + n * .45)); } });
    g.globalCompositeOperation = 'lighter'; const flick = .8 + .2 * Math.sin(T / 90) * Math.sin(T / 57); dab(red, x, y - 14 * z, 190 * z, 110 * z, .16 + n * .3 * flick);
    spots.forEach(([sx, sy], i) => { const m = few ? 4 : 8, big = size * (i % 3 === 1 ? .8 : 1); for (let j = 0; j < m; j++) { const k = (T / (620 + i * 37) + j / m + i * .41) % 1, s = big * (1 - k * .78), px = x + sx * z + Math.sin(T / 210 + j * 2.1 + i) * 5 * k * z + (j % 3 - 1) * 4 * big * (1 - k), py = y + sy * z - k * rise * big; dab(red, px, py, 25 * s, 34 * s, (1 - k) * .8); if (k < .7) dab(hot, px, py + 3 * s, 14 * s, 23 * s, (1 - k / .7) * .95); } });
    if (!few) for (let i = 0; i < 4 + n * 14; i++) { const k = (T / 1700 + i * .137) % 1, [sx, sy] = spots[i % spots.length]; g.globalAlpha = 1 - k; g.fillStyle = '#ffc45a'; g.fillRect(x + sx + Math.sin(k * 7 + i) * 12, y + sy - k * (50 + n * 50), 1.7, 1.7); }
    g.restore();
  }
  /** 一般建築的火，大小跟著占地，時間錯開才不會整齊劃一 */
  const burn = (b, s, p, t) => { if (V && V.hp < E.KEEP && b.k !== 'center') blaze(p[0], p[1], 1 - V.hp / E.KEEP, [0, .42, .6, .8][s], t + b.x * 731 + b.y * 397, s > 2 ? 3 : 2, E.soft(b.k) ? .3 : s < 2 ? 2.4 : 1); };
  const troopArt = (u, foe, race) => { const me = u + (ranks[u] || 1); if (!foe) return me; const c = A.code(race) + ':', r = foe[u] || 1, k = c + sPack(u, r); if (A.has(k)) return c + u + r; A.want(k).catch(() => {}); return me; }; // 別人的兵照他的種族和階級；圖還沒到先借自己的樣子
  let lastT = 0;
  function drawTown(t) {
    const v = V ? V.v : demo || (demo = makeDemo()), c = cam.town, items = [], hw = cv.w / 2 / c.z + 90, hh = cv.h / 2 / c.z + 110, low = (view - cv.h / 2) / c.z + c.y + 230, vis = p => Math.abs(p[0] - c.x) < hw && Math.abs(p[1] - c.y) < hh && p[1] < low, el = V ? now() - v.at : 0;
    dress(v, t); const lastDt = Math.min(.2, (t - lastT) / 1000); act(v, lastDt, t); lastT = t; A.blit(g, A.ground(E.N, v.ts, E.water), 0, 0); const top = [];
    for (const n of v.n) { const p = tp(n.x + .5, n.y + .5); if (!vis(p)) continue; const h = (n.x * 7 + n.y * 13) % 6, on = panel && panel.i === n.i; items.push([n.x + n.y + 1, () => { if (on) ring(p[0], p[1], 24, t); if (n.k === 'flock') { const a = h * 2 + n.x, m = calm ? 0 : Math.sin(t / 2600 + a), eat = Math.cos(t / 2600 + a) < .4; A.sheep(g, p[0] + m * 7, p[1] + h - 3, .8, { flip: Math.cos(t / 2600 + a) < 0, eat, c: h === 4 ? 1 : 0 }); } else A.blit(g, A.node(n.k, h), p[0] + (h - 3) * 1.6, p[1]); }]); }
    for (const b of v.b) {
      const d = E.BUILD[b.k], m = E.mid(b), p = tp(m.x, m.y); if (!vis(p) || V && place && place.move === b.i) continue; const q = d.s * 21.3, on = panel && panel.i === b.i, dep = m.x + m.y - (E.soft(b.k) ? d.s * .8 : 0);
      items.push([dep, () => {
        if (on) ring(p[0], p[1], q + 8, t); const bl = bloom(m.x, m.y, t), s = A.build(b.k, b.k === 'center' ? bl.age : Math.max(bl.age, d.age), +b.i.slice(1), calm ? 0 : Math.floor(t / 140 + b.x) % 6), pop = bl.k > 0 && bl.k < 1;
        if (b.w) { let w = b.w; const n = E.busy(v, b); if (V && n) w = Math.max(0, w - el / 1000 * (n + 2) / 3 * V.speed); const f = 1 - w / d.time, base = d.s * 11, H = f * (60 + base * 2), k = f < .3 ? 1 : f < .65 ? 2 : 3, pic = f > .01 && A.stage(s, k), fade = Math.min(1, (f - [0, 0, .3, .65][k]) / .04);
          if (f <= .01) A.blit(g, A.site(d.s), ...p);
          else if (pic) { const prev = fade < 1 && (k > 1 ? A.stage(s, k - 1) : A.site(d.s)); if (prev) { A.blit(g, prev, ...p); g.globalAlpha = fade; } A.blit(g, pic, ...p); g.globalAlpha = 1; } // 地基、牆、半個屋頂，換階段時淡入
          else { A.blit(g, A.site(d.s), ...p); g.save(); g.beginPath(); g.rect(p[0] - 80, p[1] + base + 6 - H, 165, H + 40); g.clip(); A.blit(g, s, ...p); g.restore(); if (d.s > 1 && !E.soft(b.k)) A.blit(g, A.scaffold(d.s), ...p); } // 階段圖還在下載
          if (f > .3) burn(b, d.s, p, t); // 還只有地基的沒東西可燒
          if (d.s > 1 || n) top.push(() => mini(p[0], p[1] + Math.min(-d.s * 15 - 12, pic ? A.top(pic) - 7 : 0), f, n ? '#d9ad4f' : '#e84a2c')); return; }
        if (pop) { const e = Math.sin(bl.k * Math.PI) * .13; g.save(); g.translate(p[0], p[1] + d.s * 10); g.scale(1 - e * .4, 1 + e); g.translate(-p[0], -p[1] - d.s * 10); A.blit(g, s, ...p); g.restore(); top.push(() => shine(p[0], p[1], d.s, bl.k, b.x * 7 + b.y)); } else A.blit(g, s, ...p);
        if (b.k === 'pasture') for (let i = 0; i < 4; i++) { const a = i * 2.3 + b.x, s2 = calm ? 0 : Math.sin(t / 4200 + a), o = tp(b.x + 1.1 + i % 2 * .9 + s2 * .4, b.y + 1.5 + i * .33); A.sheep(g, o[0], o[1], .8, { flip: Math.cos(t / 4200 + a) < 0, eat: i % 2 === 0 }); }
        burn(b, d.s, p, t);
        if (V && b.k === 'center' && V.hp < E.KEEP) { blaze(p[0], p[1], 1 - V.hp / E.KEEP, 1, t); top.push(() => mini(p[0], p[1] + A.top('center@' + V.v.age) - 8, V.hp / E.KEEP, hpColor(V.hp))); }
        if (b.k === 'smith' && !calm) smoke(p[0] + 33, p[1] - 80, t, 0);
        const st = V && (E.lane(b, 0)[0] || E.lane(b, 2)[0]); if (st) top.push(() => mini(p[0], p[1] - d.s * 18 - 16, (now() - st.s) / st.ms, '#6fe0c8'));
      }]);
    }
    const at = E.index(v);
    for (const [i, a] of actors) { const p = tp(a.x, a.y); if (!vis(p)) continue; const who = v.p.find(q => q.i === i), o = at.get(who?.j), idle = !o, k = o ? o.w ? 'build' : E.resOf(o) : null; items.push([a.x + a.y + .3, () => {
      if (picks.includes(i)) { g.beginPath(); g.ellipse(p[0], p[1], 9, 4.6, 0, 0, 7); g.strokeStyle = '#fff'; g.lineWidth = 2.2; g.stroke(); }
      const work = !a.walk && o, job = o && !o.w && o.k === 'berry' ? 'gather' : JOB[k], w = work && !calm ? stroke(job, t + i * 397) : [0, 0], f = calm ? 0 : a.walk ? Math.floor(t / 110 + i) % 6 : w[0];
      A.figure(g, `w${bloom(a.x, a.y, t).age}v${i % 2}${a.walk ? a.load ? 'c' + a.load : 'walk' : work ? job : 'idle'}`, a.walk || work ? f : 0, p[0], p[1], a.hx ?? 1, a.hy ?? 1, 1.2);
      if (work && w[1] > 0) chips(p[0], p[1], a.hx ?? 1, a.hy ?? 1, job, w[1], i);
      if (idle && V) top.push(() => label(p[0], p[1] - 26, who?.n ? '新' : '閒', '#7d1f1a'));
    }]); }
    patrol(v, lastDt, t);
    for (const [, a] of troops) { const p = tp(a.x, a.y); if (!vis(p)) continue; const f = a.walk && !calm ? Math.floor(t / (a.fast || modern(a.u) ? 85 : 115) + a.seed) % 6 : 'i'; items.push([a.x + a.y + .3, () => { const e = lit[a.u] ? (t - lit[a.u]) / 1400 : 1; A.figure(g, troopArt(a.u), f, p[0], p[1], a.hx ?? 1, a.hy ?? 1, modern(a.u) ? 1.02 : 1.2); if (e < 1) shine(p[0], p[1], .7, e, a.seed); }]); }
    items.sort((a, b) => a[0] - b[0]).forEach(i => i[1]()); top.forEach(f => f());
    if (V && v.rad > now()) fallout(0, CY, 520, t); const hit = V && blasts.find(b => b.home); if (hit) boom(hit, 0, CY + 20, 1.35, t); sweep(t);
    if (place) ghost(t); if (spark) { const k = (performance.now() - spark.t) / 450; if (k > 1) spark = null; else { g.globalAlpha = 1 - k; g.beginPath(); g.ellipse(spark.x, spark.y, 8 + k * 18, 4 + k * 9, 0, 0, 7); g.strokeStyle = '#d9ad4f'; g.lineWidth = 3; g.stroke(); g.globalAlpha = 1; } }
  }
  function ghost(t) {
    const p = place, s = E.BUILD[p.k].s, G = E.gridFor(V.v, p.move), cell = (x, y) => { const ok = x > 0 && y > 0 && x < E.N - 1 && y < E.N - 1 && !G[y * E.N + x] && !E.water(V.v.ts, x, y); A.poly(g, [tp(x, y), tp(x + 1, y), tp(x + 1, y + 1), tp(x, y + 1)], ok ? 'rgba(255,255,255,.42)' : 'rgba(224,40,26,.6)', ok ? '#fff' : '#7d1f1a', 1.2); };
    if (p.tip) { const { x, y } = p.tip, o = tp(x + s / 2, y + s); A.poly(g, [tp(x, y), tp(x + s, y), tp(x + s, y + s), tp(x, y + s)], 'rgba(70,190,90,.3)', '#3ddc63', 3); if (p.wait || p.x !== x || p.y !== y) { g.font = '700 13px "Noto Sans TC",sans-serif'; g.textAlign = 'center'; g.lineWidth = 4; g.strokeStyle = '#10331a'; g.fillStyle = '#d9ffdf'; g.strokeText('建議位置', o[0], o[1] + 12); g.fillText('建議位置', o[0], o[1] + 12); } }
    if (p.wait) return; // 教學時等玩家自己選位置
    for (let y = p.y; y < p.y + s; y++) for (let x = p.x; x < p.x + s; x++) cell(x, y); g.globalAlpha = p.ok ? .72 + Math.sin(t / 250) * .1 : .4; A.blit(g, A.build(p.k, Math.max(V.v.age, E.BUILD[p.k].age), p.move ? +p.move.slice(1) : 1), ...tp(p.x + s / 2, p.y + s / 2)); g.globalAlpha = 1;
    const d = E.BUILD[p.k].drop; if (d) { const b = { k: p.k, x: p.x, y: p.y, w: 0 }, m = E.mid(b); for (const n of V.v.n) if (d.includes(E.NODE[n.k].res)) { const q = E.mid(n); if (Math.hypot(q.x - m.x, q.y - m.y) < 4) { const o = tp(q.x, q.y); g.beginPath(); g.ellipse(o[0], o[1], 13, 6.5, 0, 0, 7); g.strokeStyle = '#d9ad4f'; g.lineWidth = 2.4; g.stroke(); } } }
  }
  /* 地圖上的打鬥：戰鬥在規則裡一到就結束，這裡只是把結果演出來，部隊回程的時間照走 */
  const fights = [], FIGHT = 4400;
  function clash(old, list, at0) {
    for (let i = fights.length; i--;) if (performance.now() - fights[i].t > FIGHT) fights.splice(i, 1); // 在城鎮時沒有畫地圖，過期的先清掉
    const spot = i => old.map.find(o => o.id === i);
    for (const r of list) {
      const far = r.type === 'far'; if (!far && (r.at ? Date.now() - r.at : at0 - r.t) > 2e4 || !far && r.type !== 'atk' && r.type !== 'def' || fights.length > (far ? 3 : 7)) continue; const at = spot(r.toId), from = spot(r.fromId); if (!at || !from) continue;
      const mine = r.type === 'atk', won = mine || far ? r.win : !r.win, cast = (u, foe, side, rk) => { const l = Object.entries(u || {}).filter(e => e[1] > 0).sort((a, b) => b[1] - a[1]), out = []; for (let n = 0; out.length < 4 && n < 4; n++) for (const [k, c] of l) if (c > n && out.length < 4) out.push({ u: k, foe: foe && (rk && rk[k] ? rk : side.rk || {}), race: side.race }); return out; };
      const took = far ? r.took : r.loot ? E.total(r.loot) : 0; fights.push({ t: performance.now(), at, from, won, mine, far, a: cast(r.sent, !mine, from, r.rk?.a), d: cast(r.guard || { sword: 3 }, mine || far, at, r.rk?.d), moved: !!r.flew, text: far ? won ? took ? `被搶 ${took}` : '被攻破' : '守住了' : mine ? won ? (took ? `搶到 ${took}` : '打贏了') + (r.dent ? `，主堡剩 ${r.hp}` : '') : '打輸了' : won ? r.dent ? `被攻破，主堡剩 ${r.hp}` : '被攻破' : '守住了' });
    }
  }
  /** 打鬥的聲音：只在地圖畫面播，離畫面越遠越小聲，離開地圖就淡出；還沒點過畫面不能出聲，之後會再試 */
  function din(t) {
    const here = V && scene === 'map';
    for (const f of fights) {
      if (!here) { if (f.hush) f.hush(); f.hush = null; continue; } if (f.hush || t - f.t > 3300) continue;
      const p = A.P(f.at.x, f.at.y), c = cam.map, d = Math.max(Math.abs(p[0] - c.x) * c.z / cv.w, Math.abs(p[1] - c.y) * c.z / cv.h), near = Math.max(.22, Math.min(1, 1.5 - d));
      f.hush = Music.effect(f.at.camp ? 'battle-hunt' : [...f.a, ...f.d].some(armed) ? 'battle-gun' : 'battle-blade', (f.far ? .5 : .75) * near, Math.max(0, t - f.t) / 1000);
    }
  }
  const townArt = o => A.town(o.me ? 'me' : o.npc ? 'npc' : 'foe', [0, 0, 1, 1, 2, 3, 4][o.age], o.race); // 地圖上的城鎮照它的種族和所處的時代
  function drawFight(f, t) {
    const q = t - f.t, p = A.P(f.at.x, f.at.y), o = A.P(f.from.x, f.from.y), side = o[0] <= p[0] ? 1 : -1, y0 = p[1] + 24, end = q > 3300, both = f.d.length > 0, now = V.map.find(m => m.id === f.at.id);
    if (now && (now.x !== f.at.x || now.y !== f.at.y)) { g.globalAlpha = Math.max(0, Math.min(1, (3900 - q) / 500)); A.blit(g, townArt(f.at), ...p); g.globalAlpha = 1; } // 飛走的村莊先留在原地，打完才消失
    const men = [...f.a.map((m, i) => ({ ...m, i, s: -side, lose: !f.won })), ...f.d.map((m, i) => ({ ...m, i, s: side, lose: f.won }))].map(m => {
      const run = Math.min(1, q / 700), beat = calm || q < 700 || end ? 0 : Math.max(0, Math.sin(q / 130 + m.i * 1.9 + (m.s > 0 ? 1.6 : 0))), far = m.u === 'archer' ? 30 : 0; m.x = p[0] + m.s * (20 + far + m.i % 2 * 13 + (1 - run) * 60 - beat * (far ? 2 : 11)); m.y = y0 + (m.i - 1.5) * 13;
      m.fall = m.lose && both ? Math.max(0, Math.min(1, (q - 2300 - m.i * 260) / 420)) : 0; return m;
    }).sort((a, b) => a.y - b.y);
    for (const m of men) {
      const fr = calm || end && !m.fall || m.u === 'wolf' ? 'i' : Math.floor(t / 90 + m.i) % 6; g.save(); g.globalAlpha = (1 - m.fall) * Math.min(1, (FIGHT - q) / 400); g.translate(m.x, m.y); g.rotate(m.s * m.fall * 1.3);
      A.figure(g, m.u === 'wolf' ? 'wolf' : troopArt(m.u, m.foe, m.race), fr, 0, 0, -m.s, m.s, 1.15); g.restore();
    }
    if (!calm && q > 650 && !end) {
      g.save();
      for (let i = 0; i < 4; i++) { const k = (q / 260 + i * .37) % 1, n = Math.floor(q / 260 + i * .37), x = p[0] + ((n * 37 + i * 53) % 30 - 15), y = y0 - 12 + ((n * 29 + i * 41) % 46 - 23); g.globalAlpha = 1 - k; A.oval(g, x, y + 10, 5 + k * 15, 3 + k * 8, 'rgba(203,189,152,.4)'); if (both) { g.strokeStyle = i % 2 ? '#fff3c0' : '#ffb74a'; g.lineWidth = 2; g.beginPath(); for (let a = 0; a < 5; a++) { const w = a * 1.26 + n; g.moveTo(x + Math.cos(w) * 3, y + Math.sin(w) * 3); g.lineTo(x + Math.cos(w) * (5 + k * 9), y + Math.sin(w) * (5 + k * 9)); } g.stroke(); } }
      g.globalAlpha = 1; // 弓箭與槍彈
      if (both) for (const m of men) { const gun = armed(m); if (m.fall || m.u !== 'archer' && !gun) continue; const k = (q / (gun ? 210 : 520) + m.i * .31) % 1, x = m.x - m.s * (12 + k * 58), y = m.y - 20 - (gun ? 0 : Math.sin(k * Math.PI) * 14); A.line(g, [x, y], [x + m.s * 9, y], gun ? '#ffd873' : '#3a2a1a', gun ? 2 : 1.6); if (gun && k < .22) A.oval(g, m.x - m.s * 13, m.y - 20, 4, 3, '#fff0a8'); }
      g.restore();
    }
    const up = end ? Math.min(1, (q - 3300) / 300) : 0; label(p[0], p[1] - 62 - up * 6, end ? f.text : '交戰中', f.far ? '#4a4038' : end ? (f.mine === f.won ? '#2f6b3c' : '#7d1f1a') : '#7d1f1a');
  }
  const armed = m => m.u !== 'wolf' && (m.foe ? m.foe[m.u] : ranks[m.u]) >= E.STEPS[m.u] - 1; // 這名士兵拿的是不是槍
  const goal = m => { const o = V.map.find(o => o.id === m.to); return m.back && m.at && o ? m.at : o; }; // 回程從交戰的地點出發，對方飛走也一樣
  /** 還沒開放的區域蓋一層霧，標出還要多久開放；stage 2 蓋中間 3×3 區，stage 1 只蓋正中央 */
  const sign = (x, y, ...a) => { const z = Math.max(1, .85 / cam.map.z); g.save(); g.translate(x, y); g.scale(z, z); a.forEach(([s, c, ink], i) => label(0, i * 23, s, c, ink)); g.restore(); }; // 縮小地圖時字不跟著變小
  /** 已經關閉的外側蓋暗，寫上關閉 */
  function closed() {
    const u = V.size / 5, box = r => { const a = u * (2 - r) - .5, b = u * (3 + r) - .5; return [A.P(a, a), A.P(b, a), A.P(b, b), A.P(a, b)]; }, live = box(V.stage), mid = u * 2.5 - .5;
    g.beginPath(); for (const q of [box(2), live.slice().reverse()]) { q.forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); g.closePath(); } g.fillStyle = 'rgba(17,20,24,.72)'; g.fill('evenodd'); A.poly(g, live, null, '#d9ad4f', 3);
    for (let r = 2; r > V.stage; r--) for (const [i, j] of [[-r, 0], [r, 0], [0, -r], [0, r]]) { const p = A.P(mid + i * u, mid + j * u); sign(p[0], p[1], [r === 2 ? '外圈已關閉' : '中圈已關閉', '#221a12', '#cbb98c']); }
  }
  function mist(t) {
    const u = V.size / 5, box = r => { const a = u * (2 - r) - .5, b = u * (3 + r) - .5; return [A.P(a, a), A.P(b, a), A.P(b, b), A.P(a, b)]; }, r = V.stage - 1, out = box(r), mid = u * 2.5 - .5, w = u * (r + .5);
    A.poly(g, out, 'rgba(17,20,24,.74)'); g.save(); A.poly(g, out); g.clip();
    for (let i = 0, n = r ? 14 : 4; i < n; i++) { const a = i * 2.4 + t / 26000, d = w * (.25 + i * .618 % 1 * .75), p = A.P(mid + Math.cos(a) * d, mid + Math.sin(a) * d); A.blob(g, p[0], p[1], 330, '176,186,196', .2); }
    g.restore(); g.save(); g.setLineDash([14, 10]); A.poly(g, out, null, '#d9ad4f', 3); if (r) A.poly(g, box(0), null, '#d9ad4f88', 2.5); g.restore();
    const wait = r && countdown(opensAt(1)); if (r) for (const [i, j] of [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]]) { const p = A.P(mid + i * u, mid + j * u); sign(p[0], p[1], ['開放倒數', '#221a12', '#cbb98c'], [wait, '#221a12', '#f0d99a']); }
  }
  function drawMap(t) {
    const c = cam.map, n = V.size, hw = cv.w / 2 / c.z + 80, hh = cv.h / 2 / c.z + 140, low = (view - cv.h / 2) / c.z + c.y + 230, open = V.map.filter(o => !o.shut), taken = new Map(open.map(o => [o.x + ',' + o.y, o]));
    const L = A.P(-.5, n - .5), D = A.P(n - .5, n - .5), T = A.P(n - .5, -.5); A.cliff(g, L, D, T, 40); A.poly(g, [A.P(-.5, -.5), T, D, L], A.turf(g)); const wet = [], tall = [];
    for (let s = 0; s < n * 2 - 1; s++) for (let x = Math.max(0, s - n + 1); x <= Math.min(s, n - 1); x++) {
      const y = s - x, p = A.P(x, y); if (Math.abs(p[0] - c.x) > hw || Math.abs(p[1] - c.y) > hh || p[1] > low) continue; const o = taken.get(x + ',' + y), k = o ? 'grass' : E.terrain(V.seed, x, y), h = E.hash(V.seed, x, y);
      if (k === 'lake') { for (const [i, j] of [[-.25, -.25], [.25, -.25], [-.25, .25], [.25, .25]]) wet.push(A.P(x + i, y + j)); continue; }
      A.blob(g, p[0], p[1], 90, k === 'forest' ? '34,44,18' : k === 'hill' ? '110,102,84' : h > .5 ? '150,138,84' : '52,64,28', k === 'grass' ? .22 : .5); const off = E.ringOf(V, { x, y }) !== V.stage; if (o) tall.push([p, o, 0, 0, off]); else if (k !== 'grass') tall.push([p, k + Math.floor(h * (k === 'hill' ? 4 : 6)), 0, 0, off]); else if (h > .6) tall.push([p, 'tree' + Math.floor(h * 60) % 6, (h * 97 % 1 - .5) * 60, (h * 53 % 1 - .5) * 30, off]);
    }
    if (wet.length) A.pond(g, wet, 38);
    for (const m of [...V.far, ...V.aid, ...V.m, ...V.inc]) { const a = V.map.find(o => o.id === m.from), b = goal(m); if (!a || !b) continue; g.setLineDash([9, 7]); g.lineDashOffset = (m.back ? 1 : -1) * t / 50; A.line(g, A.P(a.x, a.y), A.P(b.x, b.y), m.far ? '#f0c86099' : m.foe ? '#d8281a' : m.aid ? '#3fb8a0' : '#fff', m.far ? 2.2 : 3.4); g.setLineDash([]); }
    const objs = tall.filter(q => typeof q[1] === 'object').map(q => q[1]);
    const hid = [], lit = []; for (const q of tall) (q[4] ? hid : lit).push(q);
    const stand = list => { for (const [p, o, dx = 0, dy = 0] of list) {
      if (typeof o === 'string') { A.blit(g, o, p[0] + dx, p[1] + dy); continue; }
      if (panel && panel.t === 'target' && target === o.id) { g.beginPath(); g.ellipse(p[0], p[1], 62, 31, 0, 0, 7); g.fillStyle = 'rgba(255,240,200,.3)'; g.fill(); g.strokeStyle = '#f0d080'; g.lineWidth = 3; g.stroke(); }
      small(o, p); if (o.rad > now()) fallout(p[0], p[1], 78, t); if (o.hp < E.KEEP) blaze(p[0], p[1] + 8, 1 - o.hp / E.KEEP, .52, t + o.x * 731);
    } };
    stand(hid); if (V.stage < 2) closed(); if (V.stage) mist(t); stand(lit); // 先蓋暗關閉與未開放的區域，再畫開放中的村莊與樹，邊界旁的屋頂才不會被切掉
    { const h = V.goal.hub, p = A.P(h.x, h.y); if (Math.abs(p[0] - c.x) < hw + 200 && Math.abs(p[1] - 260 - c.y) < hh + 400) holy(p[0], p[1], t); }
    for (const o of objs) { const p = A.P(o.x, o.y), h = V.goal.hub, q = A.P(h.x, h.y); if (Math.abs(p[0] - q[0]) < 130 && p[1] < q[1] + 60 && p[1] > q[1] - 480 || o.me) { if (o.me) myRing(p[0], p[1]); small(o, p); if (o.me && o.hp < E.KEEP) blaze(p[0], p[1] + 8, 1 - o.hp / E.KEEP, .52, t + o.x * 731); } } // 村莊一律在聖光前面
    for (const o of objs) if (o.prot > now()) { const p = A.P(o.x, o.y); bubble(p[0], p[1] + 2, 66, cam.map.z, t); } // 保護中的村莊包在泡泡裡
    if (V.stage) { const h = V.goal.hub, p = A.P(h.x, h.y); sign(p[0], p[1], ['王座之丘', '#d9ad4f', '#221a12'], [`開放倒數 ${countdown(opensAt(0))}`, '#221a12', '#f0d99a'], [`要集滿 ${V.goal.of} 面王旗`, '#221a12', '#f0d99a']); } else { const h = V.goal.hub, p = A.P(h.x, h.y), mine = V.goal.hold || V.goal.won; g.beginPath(); g.ellipse(p[0], p[1], 66 + Math.sin(t / 600) * 4, 33 + Math.sin(t / 600) * 2, 0, 0, 7); g.strokeStyle = '#f0c860'; g.lineWidth = 4; g.stroke(); if (!mine) A.blit(g, A.build('tower', 4, 1), p[0], p[1]); label(p[0], p[1] + (mine ? 58 : 34), '王座之丘', '#d9ad4f', '#221a12'); if (!mine && V.goal.flags < V.goal.of) label(p[0], p[1] + 57, `集滿王旗才能進入 ${V.goal.flags}/${V.goal.of}`, '#221a12', '#f0d99a'); }
    const tag = tagsAt(open); for (const o of objs) { const p = A.P(o.x, o.y), n = tag[o.id], m = tag['$' + o.id] || [p[0], p[1] - 50]; if (o.hp < E.KEEP) mini(n[0], n[1] + 15, o.hp / E.KEEP, hpColor(o.hp)); if (o.lord) crest(n[0], n[1], nameOf(o), o.liege ? '#1f6f62' : o.flag ? '#4a4038' : '#7d1f1a', o.liege ? '臣' : '領主'); else label(n[0], n[1], nameOf(o), o.me ? '#2f4a66' : o.mine ? '#4b7a16' : o.camp ? '#4a4038' : o.kin ? '#1f6f62' : o.npc ? '#e6d7b0' : '#7d1f1a', o.npc && !o.kin ? '#221a12' : '#fff'); if (fights.some(f => f.at.id === o.id)) continue; if (!o.me && intel(o.id)) { const f = fatNow(o.id), bad = intel(o.id).bad; if (bad) label(m[0], m[1], '打不贏', '#7d1f1a'); else { A.sheep(g, p[0] + 40, p[1] + 12, f < 80 ? .8 : f < 200 ? 1.1 : f < 450 ? 1.5 : 1.9, {}); label(m[0], m[1], `約 ${f}`, f >= 200 ? '#d9ad4f' : '#eee4cd', '#221a12'); } } }
    for (let i = fights.length; i--;) if (t - fights[i].t > FIGHT) fights.splice(i, 1);
    for (const m of [...V.far, ...V.aid, ...V.m, ...V.inc]) { let a = V.map.find(o => o.id === m.from), b = goal(m); if (!a || !b) continue; if (m.back) [a, b] = [b, a]; const k = Math.max(0, Math.min(1, (now() - m.s) / (m.end - m.s))), p = A.P(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k); if (m.back && fights.some(f => f.from.id === m.from && f.at.id === m.to)) continue; const u = m.foe && !m.far ? 'sword' : ['chariot', 'siege', 'ram', 'sword', 'spear', 'archer', 'dog'].find(q => m.u[q]); A.figure(g, troopArt(u || 'sword', (m.foe || m.far || m.aid) && (V.map.find(o => o.id === m.from).rk || {}), V.map.find(o => o.id === m.from).race), calm ? 'i' : Math.floor(t / 100) % 6, p[0], p[1], b.x - a.x, b.y - a.y, m.far ? 1.15 : 1.5); label(p[0], p[1] - (m.far ? 42 : 50), clock(m.end - now()), m.far ? '#f0d99a' : m.foe ? '#7d1f1a' : m.aid ? '#1f6f62' : '#221a12', m.far ? '#221a12' : '#fff'); }
    { const o = objs.find(o => o.me); if (o) { const p = A.P(o.x, o.y); here(p[0], p[1], t); } }
    for (const f of fights) drawFight(f, t);
    for (const n of V.nukes) missile(n, t); for (const b of blasts) { const p = A.P(b.x, b.y); boom(b, p[0], p[1], b.miss ? .42 : 1, t); } sweep(t);
  }
  /** 自己村莊的記號：腳下藍圈，頭上「我」的箭頭，稱霸後換成皇冠。縮小地圖時記號不跟著變小，一眼就找得到 */
  function myRing(x, y) { const k = Math.max(1, .8 / cam.map.z); g.beginPath(); g.ellipse(x, y, 60 * Math.min(k, 1.5), 30 * Math.min(k, 1.5), 0, 0, 7); g.strokeStyle = '#fff'; g.lineWidth = 6 * k; g.stroke(); g.strokeStyle = '#2f7fd0'; g.lineWidth = 3.4 * k; g.stroke(); }
  let crown = null;
  function here(x, y, t) {
    if (V.goal.won) { // 王座之丘的獲勝者戴皇冠
      if (!crown) { crown = new Image(); crown.src = 'crown.webp'; } if (crown.complete && crown.naturalWidth) { const k = Math.max(1, .8 / cam.map.z), h = 62 * k, w = h * crown.naturalWidth / crown.naturalHeight, b = calm ? 0 : Math.sin(t / 700) * 3; A.blob(g, x, y - 56 - h / 2, h * .85, '255,224,140', .5); g.save(); g.imageSmoothingQuality = 'high'; g.drawImage(crown, x - w / 2, y - 58 - h + b, w, h); g.restore(); return; }
    }
    const k = Math.max(1, .8 / cam.map.z), b = calm ? 0 : Math.sin(t / 420) * 4;
    g.save(); g.translate(x, y - 58 + b); g.scale(k, k); g.beginPath(); g.moveTo(0, 0); g.lineTo(-8, -11); g.arc(0, -22, 14, 2.2, .94); g.closePath(); g.fillStyle = '#2f7fd0'; g.strokeStyle = '#fff'; g.lineWidth = 3; g.lineJoin = 'round'; g.stroke(); g.fill(); g.font = '700 15px "Noto Sans TC",sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff'; g.fillText('我', 0, -21.5); g.restore();
  }
  /* 王座之丘的聖光：一道主光柱、幾道緩緩明滅的斜光、地面的光圈與往上飄的金塵。光束只畫一次存成小圖，每格貼上去 */
  let rays = null;
  function beamArt() {
    const mk = (w, h) => { const e = document.createElement('canvas'); e.width = w; e.height = h; return e; }, row = mk(128, 1), a = row.getContext('2d'), l = a.createLinearGradient(0, 0, 128, 0);
    for (let i = 0; i <= 16; i++) { const d = (i / 8 - 1) * 2.4; l.addColorStop(i / 16, `rgba(255,${Math.round(222 + 26 * Math.exp(-d * d * 2))},${Math.round(150 + 80 * Math.exp(-d * d * 2))},${i % 16 ? Math.exp(-d * d) : 0})`); } a.fillStyle = l; a.fillRect(0, 0, 128, 1);
    const im = mk(128, 384), q = im.getContext('2d'); for (let y = 0; y < 384; y++) { const k = y / 383, w = 128 * (.3 + .7 * k); q.globalAlpha = Math.min(1, k * 2.2) * Math.min(1, (1 - k) * 9); q.drawImage(row, 64 - w / 2, y, w, 1.5); } return im;
  }
  function holy(x, y, t) {
    const im = rays ||= beamArt(), T = calm ? 0 : t, wave = (s, o) => .5 + .5 * Math.sin(T / s + o), H = 460;
    g.save(); A.blob(g, x, y, 150, '255,214,120', .2 + wave(1700, 0) * .06); g.globalCompositeOperation = 'lighter';
    A.blob(g, x, y, 90, '255,226,150', .14 + wave(1300, 1) * .06);
    const beam = (w, a, tilt, h = H) => { g.save(); g.translate(x, y + 18 - H); g.rotate(tilt); g.globalAlpha = a; g.drawImage(im, -w / 2, 0, w, h); g.restore(); }; // 從同一點往下散開
    for (let i = 0; i < 8; i++) beam(44 + i % 3 * 24, (.03 + .13 * wave(1500 + i * 310, i * 1.9)), (i - 3.5) * .05 + Math.sin(T / 5200 + i) * .02, H * (1 - Math.abs(i - 3.5) * .012)); // 斜光
    beam(240, .09 + wave(2100, 2) * .04, 0); beam(110, .1 + wave(1500, .6) * .05, 0); // 主光柱：外圈柔光與亮芯
    for (let i = 0; i < 2; i++) { const k = calm ? .45 + i * .3 : (t / 4200 + i / 2) % 1; g.globalAlpha = Math.sin(k * Math.PI) * .4; g.beginPath(); g.ellipse(x, y, 40 + k * 105, 20 + k * 52, 0, 0, 7); g.strokeStyle = '#ffe9ae'; g.lineWidth = 2.6 - k * 1.4; g.stroke(); } // 往外擴散的光圈
    for (let i = 0; i < 22; i++) { const k = ((calm ? .2 : t / (5200 + i % 5 * 900)) + i * .377) % 1, a = i * 2.4, d = 14 + i * 17 % 62, r = 1.3 + i % 3 * .6; g.globalAlpha = Math.sin(k * Math.PI) * (.55 + .45 * wave(260, i * 2)); A.oval(g, x + Math.cos(a) * d + Math.sin(k * 7 + i) * 7, y + Math.sin(a) * d * .5 - k * (150 + i % 4 * 50), r, r, '#fff0bd'); } // 金塵
    g.restore();
  }
  /* 保護泡泡：半透明圓頂，只畫一次存成小圖再貼上，外框另外描才不會糊。底是壓扁的橢圓，頂高是半徑的 DOME 倍 */
  const DOME = .86; let film = null;
  const shell = (c, r, s = 1) => { c.beginPath(); c.ellipse(0, 0, r * s, r * .5 * s, 0, 0, Math.PI); c.ellipse(0, 0, r * s, r * DOME * s, 0, Math.PI, Math.PI * 2); c.closePath(); };
  function filmArt() {
    const R = 256, e = document.createElement('canvas'); e.width = R * 2; e.height = Math.ceil(R * (DOME + .5)); const c = e.getContext('2d'); c.translate(R, R * DOME); shell(c, R); c.clip();
    const q = c.createRadialGradient(0, -R * .18, R * .3, 0, -R * .18, R); for (const [k, v] of [[0, '205,238,255,.07'], [.5, '190,232,255,.12'], [.76, '170,214,255,.24'], [.88, '214,190,255,.36'], [.95, '255,206,232,.42'], [1, '190,250,255,.6']]) q.addColorStop(k, `rgba(${v})`); c.fillStyle = q; c.fillRect(-R, -R, R * 2, R * 2);
    c.lineCap = 'round'; for (const [w, a] of [[26, .1], [16, .16], [8, .4]]) { c.strokeStyle = `rgba(255,255,255,${a})`; c.lineWidth = w; c.beginPath(); c.ellipse(0, 0, R * .84, R * DOME * .84, 0, Math.PI * 1.13, Math.PI * 1.38); c.stroke(); c.beginPath(); c.ellipse(0, 0, R * .84, R * DOME * .84, 0, Math.PI * 1.43, Math.PI * 1.46); c.stroke(); } // 左上反光
    c.strokeStyle = 'rgba(255,255,255,.28)'; c.lineWidth = 7; c.beginPath(); c.ellipse(0, 0, R * .88, R * .42, 0, Math.PI * .12, Math.PI * .34); c.stroke(); return e; // 右下反光
  }
  function bubble(x, y, r, z, t) {
    const im = film ||= filmArt(), k = calm ? 0 : Math.sin(t / 1500 + x) * .012; g.save(); g.translate(x, y); g.scale(1 + k, 1 - k); g.drawImage(im, -r, -r * DOME, r * 2, r * (DOME + .5));
    shell(g, r); g.strokeStyle = 'rgba(232,248,255,.85)'; g.lineWidth = Math.max(1.6, 1.8 / z); g.stroke(); g.restore();
  }
  /* 核彈：飛行、爆炸與輻射。爆炸與輻射都直接畫在畫布上，不用另外下載 */
  const BOOM = 6400, sweep = t => { for (let i = blasts.length; i--;) if (t - blasts[i].at > BOOM) blasts.splice(i, 1); };
  function fallout(x, y, r, t) { const k = calm ? .5 : .5 + .5 * Math.sin(t / 900 + x); A.blob(g, x, y, r * (1 + k * .1), '134,196,52', r > 200 ? .2 + k * .05 : .34 + k * .14); if (calm) return; for (let i = 0; i < 7; i++) { const q = (t / 3600 + i * .143) % 1, a = i * 2.4; g.globalAlpha = Math.sin(q * Math.PI) * .8; g.fillStyle = '#c8ff6a'; g.fillRect(x + Math.cos(a) * r * .6 + Math.sin(q * 6 + i) * 4, y + Math.sin(a) * r * .28 - q * 42, 2.4, 2.4); } g.globalAlpha = 1; }
  function missile(n, t) {
    const a = A.P(n.a.x, n.a.y), b = A.P(n.b.x, n.b.y), K = q => { const k = Math.max(0, Math.min(1, q)); return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k - Math.sin(k * Math.PI) * Math.min(420, 90 + Math.hypot(b[0] - a[0], b[1] - a[1]) * .32) - 20]; }, k = (now() - n.s) / (n.end - n.s), p = K(k), q = K(Math.min(1, k + .012)), z = K(k - .012);
    g.setLineDash([4, 9]); A.line(g, a, b, n.foe ? '#ff3b2a' : '#ffd23caa', 2.6); g.setLineDash([]); const w = 40 + (calm ? 0 : (t / 22) % 40); g.beginPath(); g.ellipse(b[0], b[1], w, w / 2, 0, 0, 7); g.strokeStyle = n.foe ? '#ff3b2a' : '#ffd23c'; g.lineWidth = 3; g.stroke();
    for (let i = 16; i > 0; i--) { const s = K(k - i * .011); if (k - i * .011 < 0) continue; g.globalAlpha = .55 * (1 - i / 17); A.oval(g, s[0], s[1], 3 + i * .75, 3 + i * .75, '#e8e4da'); } g.globalAlpha = 1;
    const f = ATLAS.f.icon_nuke; if (f && A.has('base')) { const s = .62; g.save(); g.translate(...p); g.rotate(Math.atan2(q[1] - z[1], q[0] - z[0]) + Math.PI / 2); A.oval(g, 0, f[4] / A.RES * s / 2 + 5, 4, 8 + (calm ? 0 : Math.random() * 5), '#ffb13c'); A.put(g, 'icon_nuke', -(f[5] + f[3] / A.RES / 2) * s, -(f[6] + f[4] / A.RES / 2) * s, s); g.restore(); }
    label(p[0], p[1] - 46, clock(n.end - now()), n.foe ? '#b3170f' : '#221a12', n.foe ? '#fff' : '#ffd23c');
  }
  /** 蕈狀雲：地面塵環、煙柱、翻捲的雲頂，由熱變冷。全部用事先畫好的煙團小圖拼成 */
  function boom(b, x, y, z, t) {
    const q = t - b.at; if (q < 0 || q > BOOM) return; const k = calm ? .62 : q / BOOM, ease = n => 1 - Math.pow(1 - Math.min(1, n), 2.4), up = ease(k * 1.35), heat = Math.max(0, 1 - k * 1.9), fade = Math.min(1, (BOOM - q) / 1100), air = !!b.miss; if (air) y -= 120;
    const pale = puff('np', [[0, 'rgba(214,196,172,.95)'], [.5, 'rgba(170,150,128,.72)'], [1, 'rgba(120,104,90,0)']]), dark = puff('nd', [[0, 'rgba(104,88,76,.95)'], [.55, 'rgba(82,68,60,.7)'], [1, 'rgba(60,50,46,0)']]), fire = puff('nf', [[0, 'rgba(255,236,170,1)'], [.35, 'rgba(255,164,52,.9)'], [.75, 'rgba(214,66,14,.35)'], [1, 'rgba(160,30,0,0)']]), glare = puff('ng', [[0, 'rgba(255,255,244,1)'], [.3, 'rgba(255,244,196,.75)'], [1, 'rgba(255,190,80,0)']]);
    const dab = (im, px, py, r, a, ry = r) => { if (a <= 0) return; g.globalAlpha = Math.min(1, a) * fade; g.drawImage(im, x + px * z - r * z, y + py * z - ry * z, r * 2 * z, ry * 2 * z); }, H = air ? 0 : 34 + 176 * up, R = (air ? 18 : 24) + (air ? 26 : 62) * up, N = 22;
    g.save();
    if (!air) for (let i = 0; i < 24; i++) { const a = i * .2618 + .1, d = 24 + 190 * ease(k * 1.1) + i * 37 % 13; dab(i % 3 ? pale : dark, Math.cos(a) * d, Math.sin(a) * d * .5, 20 + 26 * up, .75 * (1 - k * .8), 14 + 15 * up); }
    if (!air) for (let i = 0; i < 15; i++) { const h = i / 14, w = 17 + 10 * Math.pow(Math.abs(h - .45) * 2, 2), sx = Math.sin(i * 2.7 + q / 700) * 5; dab(dark, sx, -h * H, w * 1.35, .95); dab(pale, sx - 6, -h * H - 4, w * .8, .6); dab(fire, sx, -h * H, w * 1.1, heat * (1.1 - h * .3)); }
    const cap = Array.from({ length: N }, (_, i) => { const a = i / N * 6.283 + q / 2600, roll = q / 620 + i * 1.7; return { a, s: Math.sin(a), roll, i }; }).sort((m, n) => m.s - n.s);
    dab(dark, 0, -H - R * .1, R * 1.25, 1, R * .85);
    for (const c of cap) { const px = Math.cos(c.a) * R * .92, py = -H + c.s * R * .34 + Math.sin(c.roll) * R * .13, r = R * (.52 + .08 * Math.sin(c.i * 4.1)); dab(dark, px, py + r * .22, r, .95); dab(pale, px - r * .16, py - r * .24, r * .76, .85); dab(fire, px, py + r * .15, r * 1.05, heat * 1.15); }
    for (let i = 0; i < 9; i++) { const a = i * 2.4, d = R * .5 * (i % 3) / 2; dab(pale, Math.cos(a) * d, -H - R * .34 + Math.sin(a) * d * .4, R * .56, .8); dab(fire, Math.cos(a) * d, -H - R * .3 + Math.sin(a) * d * .4, R * .5, heat); }
    g.globalCompositeOperation = 'lighter'; dab(fire, 0, -H, R * 2.3, heat * .6); if (!air) dab(fire, 0, 0, 150, heat * .8, 70); if (!calm && k < .2) dab(glare, 0, -30, (air ? 130 : 330) * (.5 + k * 3), 1.1 * (1 - k / .2));
    g.restore();
    if (!calm && k < .42 && !air) { g.globalAlpha = 1 - k / .42; g.beginPath(); g.ellipse(x, y, (30 + k * 760) * z, (30 + k * 760) * z / 2, 0, 0, 7); g.strokeStyle = '#fff2c8'; g.lineWidth = 6 * (1 - k / .42) + 1; g.stroke(); g.globalAlpha = 1; }
    if (air) label(x, y + 62, '被攔截', '#2f4a66');
  }
  let last = 0, view = 0, sheetAt = -1e3;
  function frame(t) {
    requestAnimationFrame(frame); if (t - last < 30 || document.hidden) return; last = t;
    if (!V && !$('start').hidden) return Music.scene('town'); // 開場圖蓋滿畫面，底下不用畫
    if (!V) { const wide = cv.w >= 900; Object.assign(cam.town, wide ? { x: -110, y: CY + 9, z: cv.h / 480 } : { x: 0, y: CY + 114, z: cv.w / 370 }); scene = 'town'; }
    /* 面板是不透明的，被它蓋住的部分不畫；看得到的畫面完全一樣 */
    if (t - sheetAt > 200) { sheetAt = t; const e = $('sheet'), b = e.hidden ? null : e.getBoundingClientRect(); view = b && b.left <= 0 && b.right >= cv.w ? Math.min(cv.h, b.top + 16) : cv.h; }
    Music.scene(V ? scene : 'town'); din(t); g.save(); g.setTransform(ratio, 0, 0, ratio, 0, 0); g.beginPath(); g.rect(0, 0, cv.w, Math.ceil(view)); g.clip(); sea(t); scene === 'map' && V ? drawMap(t) : (pan(t), drawTown(t)); g.restore(); halo();
  }
  let slow = 0; // 8 秒沒有進展就說明是網路慢，不是當機
  /** 開場先抓存檔所在時代的圖，新玩家就是第一個時代 */
  function ahead() { let v = null, w; try { w = JSON.parse(store.get(KEY)); v = w.v[w.p.me.v]; A.race(E.raceOf(v)); } catch { /* 沒有存檔 */ } return v ? [...new Set(['t' + v.age, 't' + (w.aged || v.age)]), ...E.UIDS.map(u => sPack(u, E.rank(v, u)))] : ['t1', 's1']; }
  const patience = () => { clearTimeout(slow); slow = setTimeout(() => { $('loadT').textContent = '網路較慢，還在載入'; }, 8000); };
  slides(); patience();
  A.load(n => { if ($('loadN').textContent === n + '%') return; patience(); $('loadT').textContent = '遊戲載入中'; $('loadN').textContent = n + '%'; $('loadB').style.width = n + '%'; $('load').setAttribute('aria-valuenow', n); }, ahead())
    .then(() => { clearTimeout(slow); $('load').hidden = true; requestAnimationFrame(frame); boot(); }, () => {
      clearTimeout(slow); $('load').hidden = true; $('err').textContent = '圖片沒有載入完成，請檢查網路。';
      $('join').innerHTML = '<button class="go">重新載入</button>'; $('join').onsubmit = e => { e.preventDefault(); location.reload(); };
    });
  /* ===== 新年煙火與獎勵：還沒領獎的人進遊戲後出現獎勵畫面，領完放最後一輪；其他人每次進遊戲都放約 5 秒煙火，放完顯示 Happy New Year，不擋操作。期間與數量在 engine.js 的 FETE ===== */
  {
    const box = $('fete'), HUES = ['#ffd54a', '#ff5a4d', '#5fd0ff', '#ff8ad8', '#8dff9a', '#c9a2ff', '#fff3c4'], any = a => a[Math.floor(Math.random() * a.length)]; let sky = null, bits = [], shells = [], next = 0, prev = 0, endAt = 0, busy = false, greeted = 0;
    const burst = (x, y, big) => {
      const kind = Math.random(), n = kind < .25 ? 46 : 78, c = any(HUES), d = any(HUES), gold = kind > .78, v0 = Math.min(340, 150 + sky.w * .2) * (big ? 1.25 : 1) * (.8 + Math.random() * .4);
      for (let i = 0; i < n; i++) { const a = i / n * 6.283 + Math.random() * .08, v = v0 * (kind < .25 ? .82 + Math.random() * .04 : Math.sqrt(Math.random())); bits.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, t: 0, life: (gold ? 2.1 : 1.35) * (.75 + Math.random() * .4), c: gold ? '#ffcf6b' : i % 3 ? c : d, drag: gold ? 1.5 : 1.9, tail: gold ? .16 : .07 }); }
      bits.push({ x, y, t: 0, life: .22, flash: v0 * .5 });
    };
    const launch = () => { const y = sky.h * (.1 + Math.random() * .3), h = sky.h - y; shells.push({ x: sky.w * (.12 + Math.random() * .76), y: sky.h, to: y, vy: -Math.sqrt(2 * 300 * h) - 60, vx: (Math.random() - .5) * 50 }); };
    const fit = () => { const c = box.querySelector('canvas'), q = Math.min(2, devicePixelRatio || 1), w = box.clientWidth, h = box.clientHeight; if (sky && sky.w === w && sky.h === h && sky.c === c) return; c.width = w * q; c.height = h * q; sky = { c, w, h, g: c.getContext('2d') }; sky.g.setTransform(q, 0, 0, q, 0, 0); };
    const draw = () => {
      const g = sky.g; g.clearRect(0, 0, sky.w, sky.h); g.globalCompositeOperation = 'lighter'; g.lineCap = 'round';
      for (const s of shells) { g.globalAlpha = .9; g.strokeStyle = '#ffe2a0'; g.lineWidth = 2.4; g.beginPath(); g.moveTo(s.x, s.y); g.lineTo(s.x - s.vx * .06, s.y - s.vy * .06); g.stroke(); }
      for (const b of bits) {
        const k = 1 - b.t / b.life; if (b.flash) { const r = g.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.flash); r.addColorStop(0, '#fffbe8'); r.addColorStop(1, '#fff0'); g.globalAlpha = k * .7; g.fillStyle = r; g.fillRect(b.x - b.flash, b.y - b.flash, b.flash * 2, b.flash * 2); continue; }
        g.strokeStyle = b.c; g.beginPath(); g.moveTo(b.x, b.y); g.lineTo(b.x - b.vx * b.tail, b.y - b.vy * b.tail - .1); g.globalAlpha = k * .22; g.lineWidth = 7; g.stroke(); g.globalAlpha = Math.min(1, k * 1.5); g.lineWidth = 2.2; g.stroke();
      }
      g.globalAlpha = 1;
    };
    const step = dt => {
      for (const s of shells) { s.vy += 300 * dt; s.x += s.vx * dt; s.y += s.vy * dt; if (s.y <= s.to || s.vy > -40) { s.done = 1; burst(s.x, s.y, endAt); } } shells = shells.filter(s => !s.done);
      for (const b of bits) { b.t += dt; if (b.flash) continue; const f = Math.exp(-b.drag * dt); b.vx *= f; b.vy = b.vy * f + 95 * dt; b.x += b.vx * dt; b.y += b.vy * dt; } bits = bits.filter(b => b.t < b.life);
    };
    /* 煙火放完的祝賀字樣，約 4 秒後淡出；底下照常可以點 */
    const wish = () => { sky = null; bits = []; shells = []; box.className = 'bye wish'; box.innerHTML = `<div role="status"><b>Happy New Year</b><span>${E.FETE.id}</span></div>`; box.hidden = false; setTimeout(() => { box.hidden = true; box.innerHTML = ''; }, 4200); };
    const show = t => {
      if (box.hidden) return; if (endAt && t > endAt) return wish(); requestAnimationFrame(show); if (document.hidden) { prev = t; return; } if (t - prev < 30) return;
      const dt = Math.min(.05, (t - prev) / 1000); prev = t; fit(); if (t > next && (!endAt || t < endAt - 2600) && bits.length < 900) { launch(); if (Math.random() < .35) launch(); next = t + (endAt ? 170 : 420 + Math.random() * 380); } step(dt); draw();
    };
    const finale = () => { box.className = 'bye'; box.hidden = false; prev = performance.now(); endAt = prev + 5600; next = 0; };
    const greet = () => { greeted = born; if (calm) return wish(); box.innerHTML = '<canvas aria-hidden="true"></canvas>'; finale(); fit(); requestAnimationFrame(show); }; // 系統設定減少動態效果的人只看到字樣
    const open = () => {
      greeted = born; const g = V.fete; box.className = ''; box.innerHTML = `<canvas aria-hidden="true"></canvas><div class="gala"><p class="yr">${E.FETE.id}</p><h2 id="feteT">Happy New Year</h2><p>新年快樂！送你一份新年獎勵</p><ul>${E.RES.map((r, i) => `<li>${ico(r)}<b>+${g[i]}</b><small>${E.RES_NAME[r]}</small></li>`).join('')}</ul><button class="go" data-do="fete">領取獎勵</button></div>`;
      box.hidden = false; endAt = 0; next = 0; busy = false; prev = performance.now(); fit();
      if (calm) { for (const [x, y] of [[.25, .16], [.7, .12], [.5, .3]]) burst(sky.w * x, sky.h * y); bits = bits.filter(b => !b.flash); for (let i = 0; i < 12; i++) step(.04); draw(); } else requestAnimationFrame(show);
    };
    DO.fete = async () => { if (busy) return; busy = true; const ok = await send({ type: 'fete' }); if (!ok && V.fete) { busy = false; return; } if (W) save(true); if (calm || !ok) return wish(); finale(); };
    setInterval(() => { if (V && V.gala && !V.fete && greeted !== born && !V.out && !fork && !renewing && box.hidden && !document.hidden && Date.now() - born > 1200 && $('siren').hidden && $('start').hidden && !$('halt')) return greet(); if (V && V.fete && box.hidden && !document.hidden && !panel && !place && !picks.length && !V.out && !fork && !renewing && Date.now() - born > 1200 && $('siren').hidden && $('start').hidden && !$('halt')) open(); }, 500);
  }
  /* ===== 開發者加速：測試用，完成後整段刪除（連同 index.html 的 #dev 與 style.css 的 .dev）=====
     DEV_OPEN 為 true 時人人可用（朋友測試期），改成 false 就只有試玩頁的擁有者看得到；W.off 要留著，快轉過的存檔時間才接得上 */
  if (!online) {
    const DEV_OPEN = false; let rate = 1, last = Date.now(), agreed = false; const label = () => put('dev', rate > 1 ? `加速 ×${rate}` : '加速');
    const step = () => { didAct(); E.tick(W, clockNow()); setView(E.view(W, 'me')); };
    PANEL.dev = () => !agreed ? `<h2>測試用加速</h2><p class="sub">這是給測試用的功能，可以快轉時間、補滿資源。使用後會破壞遊戲體驗，已經快轉的進度也不能還原。</p><p class="sub">想正常玩的話，請不要使用。</p><button class="go" data-do="close">不使用，繼續玩</button><button class="link" data-do="devAgree">我知道會破壞體驗，仍要使用</button>` : `<h2>測試用加速</h2><p class="sub">提醒：使用會破壞遊戲體驗，進度不能還原。</p><h3>遊戲速度</h3><div class="seg">${[1, 20, 60, 600].map(n => `<button class="${rate === n ? 'on' : ''}" data-do="devRate:${n}">×${n}</button>`).join('')}</div><h3>快轉</h3><div class="seg">${[[60, '1 小時'], [480, '8 小時'], [1440, '1 天'], [10080, '7 天']].map(([n, t]) => `<button data-do="devSkip:${n}">${t}</button>`).join('')}</div><h3>直接給</h3><div class="two"><button class="go" data-do="devFill">資源補滿</button><button class="go alt" data-do="devDone">完成所有進行中</button></div><button class="link" data-do="devFlags">集滿九面王旗並完成所有研究</button><p class="sub top">「完成所有進行中」包含施工、訓練、研究、升級時代與行軍。加速時電腦村莊也會跟著變快。重新整理後速度回到 ×1。</p>`;
    Object.assign(DO, {
      dev: () => show(panel && panel.t === 'dev' ? null : { t: 'dev' }),
      devAgree() { agreed = true; drawPanel(true); },
      devRate(n) { rate = +n; last = Date.now(); label(); drawPanel(true); },
      devSkip(n) { W.off = (W.off || 0) + n * 60000; step(); save(); toast(`已快轉 ${n < 1440 ? n / 60 + ' 小時' : n / 1440 + ' 天'}`); },
      devFlags() { const p = W.p.me, v = W.v[p.v]; for (let i = 1; i <= 9; i++) p.flags[i] = 1; for (const k in E.TECH) v.tech[k] = 1; v.age = E.AGES.length - 1; E.touch(v); step(); save(); toast('王旗與研究都齊了，可以遷村'); },
      devFill() { const v = W.v[W.p.me.v]; for (const r of E.RES) v.r[r] = Math.max(v.r[r], V.cap); E.touch(v); step(); save(); if (v.age > 5) v.ore = Math.max(v.ore || 0, E.NUKE.ore); toast('資源已補滿'); },
      devDone() { step(); const v = W.v[W.p.me.v]; for (const b of v.b) { if (b.w) b.w = E.busy(v, b) ? 1e-5 : 0; for (const q of b.q || []) { q.s = W.now; q.ms = 1; } } for (const m of W.m) if (m.from === v.id) m.end = W.now; if (W.p.me.trek) W.p.me.trek.end = W.now; E.touch(v); W.off = (W.off || 0) + 1000; step(); save(); toast('進行中的項目都完成了'); },
    });
    setInterval(() => { const t = Date.now(), d = t - last; last = t; if (!W || rate === 1 || document.hidden) return; W.off = (W.off || 0) + d * (rate - 1); step(); }, 250);
    const open = () => { label(); $('dev').hidden = false; };
    if (DEV_OPEN || location.hostname === 'localhost') open(); else (async () => { try { const user = await window.claude?.use?.('user'); if (user && await user.isOwner()) open(); } catch { /* 不是擁有者就不顯示 */ } })();
  }
  /* ===== 開發者加速結束 ===== */
  if (location.hostname === 'localhost') window.__game = { get W() { return W; }, get V() { return V; }, get place() { return place; }, get picks() { return picks; }, DO, cam, actors, troops, tp, movePlace, fights, blasts, setView };
}
