/* 雲端存檔：名稱加密碼登入，進度放在 Firebase。只有獨立網站會載入；設定在 cloud.json，由 build.py 寫進網頁。
   存檔在 saves/<帳號編號>：s 是備份碼格式的進度，dev 是寫入的裝置，at 是寫入時間 */
window.Cloud = cfg => {
  const K = 'xe-account', DEV = 'xe-device', get = k => { try { return localStorage.getItem(k); } catch { return null; } }, set = (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* 不能儲存時，關掉網頁就要重新登入 */ } };
  let a = null; try { a = JSON.parse(get(K)); } catch { /* 當作沒登入 */ }
  let dev = get(DEV); if (!dev) set(DEV, dev = Array.from(crypto.getRandomValues(new Uint8Array(9)), n => n.toString(36)).join(''));
  const keep = () => set(K, a ? JSON.stringify(a) : null), WHY = { EMAIL_EXISTS: '這個名稱有人用了，請換一個，或按「登入」', INVALID_LOGIN_CREDENTIALS: '名稱或密碼不對', EMAIL_NOT_FOUND: '名稱或密碼不對', INVALID_PASSWORD: '名稱或密碼不對', TOO_MANY_ATTEMPTS_TRY_LATER: '試太多次了，請過幾分鐘再試', USER_DISABLED: '這個帳號已停用', WEAK_PASSWORD: '密碼至少要 6 個字' };
  const OFF = '連不上雲端，請稍後再試', doc = () => `https://firestore.googleapis.com/v1/projects/${cfg.projectId}/databases/(default)/documents/saves/${a.uid}`;
  async function call(url, opt) { const c = new AbortController(), t = setTimeout(() => c.abort(), 20000); try { return await fetch(url, { signal: c.signal, ...opt }); } catch { throw OFF; } finally { clearTimeout(t); } }
  /** 名稱換成固定格式的登入代號；大小寫、全形半形視為相同，資料庫裡也看不到原本的名稱 */
  async function mail(name) { const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('xe:' + name.normalize('NFKC').trim().toLowerCase())); return Array.from(new Uint8Array(h), n => n.toString(16).padStart(2, '0')).join('').slice(0, 40) + '@player.invalid'; }
  async function enter(how, name, password) {
    const r = await call(`https://identitytoolkit.googleapis.com/v1/accounts:${how}?key=${cfg.apiKey}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: await mail(name), password, returnSecureToken: true }) }), j = await r.json().catch(() => ({}));
    if (!r.ok) throw WHY[String(j.error && j.error.message).split(' ')[0]] || OFF;
    a = { name, uid: j.localId, id: j.idToken, re: j.refreshToken, end: Date.now() + j.expiresIn * 1000, seen: null, sync: 0 }; keep();
  }
  /** 登入憑證一小時到期，快到期時換新的；換不到代表要重新登入 */
  async function bearer() {
    if (!a) throw OFF; if (a.end - Date.now() > 120000) return a.id; const who = a;
    const r = await call(`https://securetoken.googleapis.com/v1/token?key=${cfg.apiKey}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: a.re }) }), j = await r.json().catch(() => ({}));
    if (a !== who) throw OFF; if (!r.ok) { if (/TOKEN_EXPIRED|USER_NOT_FOUND|USER_DISABLED|INVALID_REFRESH_TOKEN/.test(j.error && j.error.message)) { a = null; keep(); } throw OFF; }
    a.id = j.id_token; a.re = j.refresh_token; a.end = Date.now() + j.expires_in * 1000; keep(); return a.id;
  }
  return {
    get name() { return a && a.name; }, get sync() { return a ? a.sync : 0; }, get seen() { return a && a.seen; },
    join: (n, p) => enter('signUp', n, p), login: (n, p) => enter('signInWithPassword', n, p), out() { a = null; keep(); },
    /** 看過這一版雲端進度：之後存檔會蓋掉它 */
    saw(at, sync) { if (!a) return; a.seen = at; if (sync !== undefined) a.sync = sync; keep(); },
    async load() { const r = await call(doc(), { cache: 'no-store', headers: { Authorization: 'Bearer ' + await bearer() } }); if (r.status === 404) return null; if (!r.ok) throw OFF; const j = await r.json(); return { s: j.fields.s.stringValue, mine: j.fields.dev.stringValue === dev, at: j.updateTime }; },
    /** 存檔；雲端在我們上次看過之後被改過就不蓋，回傳 false */
    async put(s, saved) {
      const id = await bearer(), who = a, base = `projects/${cfg.projectId}/databases/(default)/documents`;
      const body = JSON.stringify({ writes: [{ update: { name: `${base}/saves/${a.uid}`, fields: { s: { stringValue: s }, dev: { stringValue: dev }, at: { integerValue: String(Date.now()) } } }, currentDocument: a.seen ? { updateTime: a.seen } : { exists: false } }] });
      // 網址固定不變，瀏覽器才會記住這個位址可以寫；關掉網頁的瞬間不用再多問一次，來得及送出
      const r = await call(`https://firestore.googleapis.com/v1/${base}:commit`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + id }, body, keepalive: body.length < 60000 });
      if (r.ok) { const j = await r.json(); if (a === who) { a.seen = j.writeResults[0].updateTime; a.sync = saved; keep(); } return true; }
      const j = await r.json().catch(() => ({})); if (/FAILED_PRECONDITION|ALREADY_EXISTS|NOT_FOUND/.test(j.error && j.error.status)) return false; throw OFF;
    },
  };
};
