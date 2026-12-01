/* PC(윈도우) 다리: 폰 앱이 쓰던 기능(쇼핑몰 읽기 · 글자 읽기 · 구글 로그인 · 링크 열기)을 PC 방식으로 이어 줘요.
   화면 코드는 폰과 똑같이 쓰고, 여기서만 PC에 맞게 바꿔요. */
const { contextBridge, ipcRenderer } = require("electron");
const call = (ch, arg) => ipcRenderer.invoke(ch, arg);
const ok = v => Promise.resolve(v);
const noop = () => ok({});
const listener = () => ok({ remove() {} });
const Plugins = {
  CapacitorHttp: {
    get: o => call("http", { ...o, method: "GET" }),
    request: o => call("http", o)
  },
  ArchiveOcr: { read: o => call("ocr", o) },
  ArchiveNotify: {
    openLink: o => call("open-external", o && o.url),
    shareText: o => call("copy-text", o && o.text).then(() => ({ via: "clipboard" })),
    lens: () => Promise.reject(new Error("PC에서는 렌즈 대신 캡처를 끌어다 놓아 주세요")),
    pullAlerts: noop, status: () => ok({ on: false, desktop: true }), ask: noop, askBattery: noop,
    setWatch: noop, checkNow: noop, test: noop, alertsNow: noop
  },
  ArchiveBio: { available: () => ok({ available: false }), verify: () => Promise.reject(new Error("PC에서는 지문 잠금을 쓰지 않아요")) },
  ArchiveGAuth: { silent: () => call("gauth-silent") },
  SocialLogin: {
    initialize: noop,
    login: o => call("gauth-login", o),
    refresh: () => call("gauth-silent").then(r => (r && r.token ? { result: { accessToken: { token: r.token } } } : null)),
    logout: () => call("gauth-logout")
  },
  App: { addListener: listener, minimizeApp: () => call("hide") }
};
contextBridge.exposeInMainWorld("Capacitor", {
  isNativePlatform: () => true,
  getPlatform: () => "electron",
  Plugins,
  registerPlugin: n => Plugins[n] || null
});
contextBridge.exposeInMainWorld("archiveDesktop", {
  version: () => call("version"),
  openExternal: u => call("open-external", u),
  onQuickAdd: cb => ipcRenderer.on("quick-add", (_e, p) => cb(p)),
  quickDone: r => ipcRenderer.send("quick-done", r),
  setWatch: on => call("set-watch", on)
});
