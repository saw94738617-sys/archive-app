/* 아카이브 PC(윈도우) 버전
   - 화면은 폰 앱과 같은 코드(app/ = www/)를 그대로 써요
   - 복사 감지: 쇼핑몰 링크나 캡처를 복사하면 오른쪽 아래에 '담을까요?' 작은 창
   - Ctrl+Shift+A: 마지막으로 복사한 링크 · 캡처를 바로 위시에 담기
   - 작업 표시줄 아이콘: 창을 닫아도 켜져 있어요 (완전히 끄기는 아이콘 메뉴에서)
   개인정보: 복사한 내용은 쇼핑몰 링크 · 그림일 때만 쓰고, 그 밖의 글은 저장하거나 보내지 않아요 */
const { app, BrowserWindow, Tray, Menu, clipboard, globalShortcut, ipcMain, shell, screen, nativeImage, net, safeStorage, Notification } = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");
const http = require("http");
const crypto = require("crypto");
const { execFile } = require("child_process");

const APP_DIR = fs.existsSync(path.join(__dirname, "app")) ? path.join(__dirname, "app") : path.join(__dirname, "..", "www");
let CFG = {};
try { CFG = JSON.parse(fs.readFileSync(path.join(__dirname, "config.json"), "utf8")); } catch (e) {}
const STORE = path.join(app.getPath("userData"), "desktop.json");
let S = { watch: true, toldTray: false };
try { S = { ...S, ...JSON.parse(fs.readFileSync(STORE, "utf8")) }; } catch (e) {}
const saveS = () => { try { fs.writeFileSync(STORE, JSON.stringify(S)); } catch (e) {} };

let win = null, tray = null, popup = null, quitting = false, pending = null, todayCount = 0;

if (!app.requestSingleInstanceLock()) { app.quit(); }
app.on("second-instance", () => showMain());

function showMain() { if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); }

function createMain() {
  win = new BrowserWindow({
    width: 1320, height: 880, minWidth: 420, minHeight: 600,
    backgroundColor: "#0b1030", title: "아카이브", show: false, autoHideMenuBar: true,
    icon: path.join(APP_DIR, "img", "icon.png"),
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, spellcheck: false }
  });
  win.loadFile(path.join(APP_DIR, "index.html"));
  win.once("ready-to-show", () => win.show());
  /* 바깥 링크는 브라우저로 */
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) shell.openExternal(url); return { action: "deny" }; });
  /* 앱 화면은 그대로 두고, 바깥 링크만 브라우저로 (창에 파일을 떨어뜨려도 화면이 바뀌지 않게) */
  const page = u => String(u || "").split(/[?#]/)[0];
  win.webContents.on("will-navigate", (e, url) => { if (page(url) === page(win.webContents.getURL())) return; e.preventDefault(); if (/^https?:/i.test(url)) shell.openExternal(url); });
  /* 마우스 뒤로 버튼 → 아카이브 안에서 한 단계 뒤로 */
  win.on("app-command", (_e, cmd) => { if (cmd === "browser-backward") win.webContents.executeJavaScript("history.back()").catch(() => {}); });
  /* 닫기 = 작업 표시줄로 숨기기 */
  win.on("close", e => {
    if (quitting) return;
    e.preventDefault(); win.hide();
    if (!S.toldTray && Notification.isSupported()) { new Notification({ title: "아카이브는 계속 켜져 있어요", body: "링크나 캡처를 복사하면 바로 담을 수 있어요. 완전히 끄려면 작업 표시줄 아이콘 → 끄기" }).show(); S.toldTray = true; saveS(); }
  });
}

function trayMenu() {
  return Menu.buildFromTemplate([
    { label: "아카이브 열기", click: showMain },
    { label: `오늘 담은 것 ${todayCount}개`, enabled: false },
    { type: "separator" },
    { label: "복사하면 담기 창 띄우기", type: "checkbox", checked: !!S.watch, click: m => { S.watch = m.checked; saveS(); } },
    { label: "마지막 복사 바로 담기  (Ctrl+Shift+A)", click: () => quickFromClipboard(true) },
    { type: "separator" },
    { label: "끄기", click: () => { quitting = true; app.quit(); } }
  ]);
}
function createTray() {
  const img = nativeImage.createFromPath(path.join(APP_DIR, "img", "icon.png")).resize({ width: 16, height: 16 });
  tray = new Tray(img); tray.setToolTip("아카이브"); tray.setContextMenu(trayMenu());
  tray.on("click", showMain);
}

/* ---------- 복사 감지 ---------- */
const SKIP_HOST = /(^|\.)(google\.[a-z.]+|youtube\.com|youtu\.be|claude\.ai|anthropic\.com|github\.com|naver\.com\/(?!.*product)|localhost|127\.0\.0\.1|kakao\.com|discord\.com|notion\.so)$/i;
function shopLink(t) {
  t = String(t || "").trim();
  if (!/^https?:\/\/\S+$/i.test(t) || t.length > 2000) return "";
  try { const u = new URL(t); if (SKIP_HOST.test(u.hostname)) return ""; if (u.pathname === "/" && !u.search) return ""; return u.href; } catch (e) { return ""; }
}
let lastText = "", lastImg = "";
function imgSig(img) { try { const s = img.getSize(); const b = img.resize({ width: 24 }).toBitmap(); return s.width + "x" + s.height + ":" + crypto.createHash("md5").update(b).digest("hex"); } catch (e) { return ""; } }
function primeClipboard() { lastText = clipboard.readText(); const im = clipboard.readImage(); lastImg = im.isEmpty() ? "" : imgSig(im); }
function pollClipboard() {
  if (!S.watch) return;
  const t = clipboard.readText();
  if (t !== lastText) { lastText = t; const u = shopLink(t); if (u) { offer({ type: "url", url: u }); return; } }
  const im = clipboard.readImage();
  if (!im.isEmpty()) { const sig = imgSig(im); if (sig && sig !== lastImg) { lastImg = sig; const sz = im.getSize(); if (sz.width >= 200 && sz.height >= 200) offer({ type: "image", data: im.toDataURL() }); } }
}
function quickFromClipboard(direct) {
  const u = shopLink(clipboard.readText());
  const im = clipboard.readImage();
  const p = u ? { type: "url", url: u } : (!im.isEmpty() ? { type: "image", data: im.toDataURL() } : null);
  if (!p) { if (Notification.isSupported()) new Notification({ title: "담을 게 없어요", body: "쇼핑몰 링크나 캡처를 먼저 복사해 주세요" }).show(); return; }
  if (direct) deliver({ ...p, kind: "wish", prio: 0 }); else offer(p);
}

/* ---------- 오른쪽 아래 작은 창 ---------- */
function offer(p) {
  pending = p;
  const wa = screen.getPrimaryDisplay().workArea, W = 380, H = 112;
  if (!popup || popup.isDestroyed()) {
    popup = new BrowserWindow({
      width: W, height: H, x: wa.x + wa.width - W - 16, y: wa.y + wa.height - H - 16,
      frame: false, resizable: false, alwaysOnTop: true, skipTaskbar: true, show: false, transparent: true, focusable: true,
      webPreferences: { preload: path.join(__dirname, "popup-preload.js"), contextIsolation: true, nodeIntegration: false }
    });
    popup.on("closed", () => { popup = null; });
  }
  const q = p.type === "url" ? `?type=url&url=${encodeURIComponent(p.url)}` : "?type=image";
  popup.loadFile(path.join(__dirname, "popup.html"), { search: q.slice(1) });
  popup.once("ready-to-show", () => popup && popup.showInactive());
}
ipcMain.on("popup-choice", (_e, c) => {
  const p = pending; pending = null;
  if (popup && !popup.isDestroyed()) popup.hide();
  if (c && p) deliver({ ...p, ...c });
});
function deliver(p) {
  if (!win) return;
  win.webContents.send("quick-add", p);
}
ipcMain.on("quick-done", (_e, r) => {
  if (!(r && r.ok)) showMain();
  if (r && r.ok) { todayCount++; if (tray) tray.setContextMenu(trayMenu()); }
  if (Notification.isSupported()) new Notification({ title: r && r.ok ? (r.kind === "arc" ? "아카이브에 담았어요" : "위시에 담았어요") : "담지 못했어요", body: (r && (r.name || r.msg)) || "" }).show();
});

/* ---------- 쇼핑몰 읽기 (폰의 CapacitorHttp 대신) ---------- */
/* 짧은 링크: 따라가지 않고 '어디로 넘어가는지'만 알려줘요 (앱이 읽지 않기로 한 큰 쇼핑몰까지 들어가지 않게) */
function firstHop(o) {
  return new Promise((ok, no) => {
    const rq = net.request({ url: o.url, method: o.method || "GET", redirect: "manual" });
    for (const k of Object.keys(o.headers || {})) rq.setHeader(k, String(o.headers[k]));
    const tm = setTimeout(() => { no(new Error("시간이 너무 오래 걸려요")); rq.abort(); }, Math.max(8000, o.readTimeout || 20000));
    const done = v => { clearTimeout(tm); ok(v); };
    rq.on("redirect", (status, _method, to) => done({ status, headers: { Location: to }, data: "", url: o.url }));
    rq.on("response", r => {
      const parts = []; r.on("data", c => parts.push(c)); r.on("error", no);
      r.on("end", () => { const h = {}; for (const k of Object.keys(r.headers || {})) h[k] = [].concat(r.headers[k]).join(", "); done({ status: r.statusCode, headers: h, data: Buffer.concat(parts).toString("utf8"), url: o.url }); });
    });
    rq.on("error", e => { clearTimeout(tm); no(e); });
    rq.end();
  });
}
ipcMain.handle("http", async (_e, o) => {
  if (!/^https?:\/\//i.test(String(o && o.url || ""))) throw new Error("http · https 주소만 열 수 있어요");
  if (o.disableRedirects) return firstHop(o);
  const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), Math.max(8000, (o.readTimeout || 20000)));
  try {
    const init = { method: o.method || "GET", headers: o.headers || {}, signal: ctrl.signal, redirect: "follow" };
    if (o.data != null && init.method !== "GET") init.body = typeof o.data === "string" ? o.data : JSON.stringify(o.data);
    const r = await net.fetch(o.url, init);
    const headers = {}; r.headers.forEach((v, k) => { headers[k] = v; });
    let data;
    if (o.responseType === "blob" || o.responseType === "arraybuffer") data = Buffer.from(await r.arrayBuffer()).toString("base64");
    else { const t = await r.text(); if (o.responseType === "json") { try { data = JSON.parse(t); } catch (e) { data = t; } } else data = t; }
    return { status: r.status, headers, data, url: r.url };
  } finally { clearTimeout(tm); }
});

/* ---------- 캡처 글자 읽기 (윈도우 내장 글자 인식) ---------- */
ipcMain.handle("ocr", async (_e, o) => {
  const m = String(o && o.data || "").match(/^data:image\/(\w+);base64,(.+)$/);
  if (!m) throw new Error("그림이 아니에요");
  const f = path.join(os.tmpdir(), `archive-ocr-${Date.now()}.${m[1] === "jpeg" ? "jpg" : m[1]}`);
  fs.writeFileSync(f, Buffer.from(m[2], "base64"));
  const script = fs.existsSync(path.join(process.resourcesPath || "", "ocr.ps1")) ? path.join(process.resourcesPath, "ocr.ps1") : path.join(__dirname, "ocr.ps1");
  try {
    const out = await new Promise((ok, no) => execFile("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-Path", f], { windowsHide: true, maxBuffer: 20 * 1024 * 1024, timeout: 60000, encoding: "utf8" }, (err, so, se) => err ? no(new Error((se || err.message || "").trim().split("\n").pop() || "글자를 읽지 못했어요")) : ok(so)));
    const j = JSON.parse(String(out).trim() || "{}");
    if (j.words && !Array.isArray(j.words)) j.words = [j.words];
    return j;
  } finally { try { fs.unlinkSync(f); } catch (e) {} }
});

/* ---------- 구글 로그인 (PC: 브라우저로 로그인 → 이 PC로 돌아오기) ---------- */
const TOKF = path.join(app.getPath("userData"), "gauth.bin");
const readRT = () => { try { const b = fs.readFileSync(TOKF); return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(b) : b.toString("utf8"); } catch (e) { return ""; } };
const writeRT = t => { try { fs.writeFileSync(TOKF, safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(t) : Buffer.from(t)); } catch (e) {} };
const b64u = b => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function tokenCall(params) {
  const r = await net.fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params).toString() });
  const j = await r.json(); if (!r.ok) throw new Error(j.error_description || j.error || "구글 로그인 실패"); return j;
}
async function profileOf(tok) { try { const r = await net.fetch("https://www.googleapis.com/oauth2/v3/userinfo", { headers: { Authorization: "Bearer " + tok } }); return await r.json(); } catch (e) { return {}; } }
ipcMain.handle("gauth-login", async (_e, o) => {
  if (!CFG.googleDesktopClientId) throw new Error("PC용 구글 로그인 설정이 아직 없어요 (설정 안내를 따라 만들어 주세요)");
  const scopes = ((o && o.options && o.options.scopes) || ["email", "profile"]).join(" ");
  const verifier = b64u(crypto.randomBytes(32)), challenge = b64u(crypto.createHash("sha256").update(verifier).digest()), state = b64u(crypto.randomBytes(12));
  const { code, redirect } = await new Promise((ok, no) => {
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, "http://127.0.0.1");
      if (u.pathname !== "/cb") { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<meta charset=utf-8><body style='font:16px sans-serif;padding:40px'>아카이브 로그인이 끝났어요. 이 창은 닫아도 돼요.</body>");
      srv.close();
      if (u.searchParams.get("state") !== state || !u.searchParams.get("code")) no(new Error("로그인이 취소됐어요")); else ok({ code: u.searchParams.get("code"), redirect: `http://127.0.0.1:${port}/cb` });
    });
    let port = 0;
    srv.listen(0, "127.0.0.1", () => {
      port = srv.address().port;
      const auth = "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({ client_id: CFG.googleDesktopClientId, redirect_uri: `http://127.0.0.1:${port}/cb`, response_type: "code", scope: scopes, code_challenge: challenge, code_challenge_method: "S256", state, access_type: "offline", prompt: "consent" });
      shell.openExternal(auth);
      setTimeout(() => { try { srv.close(); } catch (e) {} no(new Error("로그인 시간이 지났어요")); }, 5 * 60 * 1000);
    });
  });
  const j = await tokenCall({ code, client_id: CFG.googleDesktopClientId, client_secret: CFG.googleDesktopClientSecret || "", redirect_uri: redirect, grant_type: "authorization_code", code_verifier: verifier });
  if (j.refresh_token) writeRT(j.refresh_token);
  const p = await profileOf(j.access_token);
  showMain();
  return { result: { accessToken: { token: j.access_token }, profile: { email: p.email || "", name: p.name || "", imageUrl: p.picture || "" } } };
});
ipcMain.handle("gauth-silent", async () => {
  const rt = readRT(); if (!rt || !CFG.googleDesktopClientId) return {};
  try { const j = await tokenCall({ refresh_token: rt, client_id: CFG.googleDesktopClientId, client_secret: CFG.googleDesktopClientSecret || "", grant_type: "refresh_token" }); return { token: j.access_token }; } catch (e) { return {}; }
});
ipcMain.handle("gauth-logout", async () => { try { fs.unlinkSync(TOKF); } catch (e) {} return {}; });

/* ---------- 그 밖의 작은 일 ---------- */
ipcMain.handle("open-external", (_e, u) => { if (/^https?:/i.test(String(u || ""))) shell.openExternal(u); return {}; });
ipcMain.handle("copy-text", (_e, t) => { clipboard.writeText(String(t || "")); lastText = String(t || ""); return {}; });
ipcMain.handle("hide", () => { if (win) win.hide(); return {}; });
ipcMain.handle("version", () => app.getVersion());
ipcMain.handle("set-watch", (_e, on) => { S.watch = !!on; saveS(); if (tray) tray.setContextMenu(trayMenu()); return S.watch; });

app.whenReady().then(() => {
  app.setAppUserModelId("kr.archive.desktop");
  createMain(); createTray(); primeClipboard();
  setInterval(pollClipboard, 900);
  globalShortcut.register("CommandOrControl+Shift+A", () => quickFromClipboard(true));
});
app.on("before-quit", () => { quitting = true; });
app.on("will-quit", () => globalShortcut.unregisterAll());
app.on("window-all-closed", () => {});
