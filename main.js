const { systemPreferences, app, BrowserWindow, Tray, Menu, Notification, ipcMain, shell, nativeImage, session, clipboard, nativeTheme, screen, dialog } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { createUpdater } = require("./updater");
const { createLocalStore } = require("./localstore");

const APP_ID = "ru.avorerxml.desktop";
app.setName("AXML Desktop");
const USER_DATA = path.join(app.getPath("appData"), "AVORERXMLDesktop");
app.setPath("userData", USER_DATA);
if (process.platform === "win32") app.setAppUserModelId(APP_ID);

const hasLock = app.requestSingleInstanceLock();
if (!hasLock) app.quit();

let mainWindow = null;
let tray = null;
let quitting = false;
let readyToShow = false;
let pendingChatId = null;
const activeNotifications = new Map();
let updater = null;

function log(message) {
  try {
    const fs = require("node:fs");
    const dir = path.join(USER_DATA, "Logs");
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, "desktop.log"), `[${new Date().toISOString()}] ${message}\n`);
  } catch (_) {}
}

function sendToRenderer(data) {
  if (!mainWindow || mainWindow.isDestroyed() || !readyToShow || mainWindow.webContents.isLoading()) {
    if (data && data.type === "avorerxml-open-chat") pendingChatId = String(data.chatId || "");
    return;
  }
  mainWindow.webContents.send("avorerxml:message", data);
}
function flushPendingChat() {
  if (!pendingChatId || !readyToShow) return;
  const chatId = pendingChatId;
  pendingChatId = null;
  sendToRenderer({ type: "avorerxml-open-chat", chatId });
}
function showWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  flushPendingChat();
}
function openChat(chatId) {
  showWindow();
  if (chatId) sendToRenderer({ type: "avorerxml-open-chat", chatId: String(chatId) });
}
function createTray() {
  if (tray) return;
  const icon = nativeImage.createFromPath(path.join(__dirname, "app", "icons", "app-icon-192.png"));
  tray = new Tray(icon);
  tray.setToolTip("AXML Desktop");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Открыть AXML Desktop", click: showWindow },
    { type: "separator" },
    { label: "Закрыть AXML Desktop", click: () => { quitting = true; app.quit(); } }
  ]));
  tray.on("click", showWindow);
}
function hideToTray() {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide();
  createTray();
}
const TOAST_W = 360, TOAST_H = 92, TOAST_GAP = 4, TOAST_TTL = 7000;
const CORNERS = ["tl", "tr", "bl", "br"];
let toastPrefs = { corner: "br", count: 3 };
const toasts = [];
function toastPrefsFile() { return path.join(USER_DATA, "toast-settings.json"); }
function loadToastPrefs() {
  try {
    const data = JSON.parse(require("node:fs").readFileSync(toastPrefsFile(), "utf8"));
    if (CORNERS.includes(data.corner)) toastPrefs.corner = data.corner;
    if (Number.isInteger(data.count) && data.count >= 1 && data.count <= 5) toastPrefs.count = data.count;
  } catch (_) {}
}
function saveToastPrefs() {
  try { require("node:fs").writeFileSync(toastPrefsFile(), JSON.stringify(toastPrefs)); } catch (error) { log("Настройки уведомлений: " + error); }
}
function publishToastPrefs() { sendToRenderer({ type: "avorerxml-toast-settings", corner: toastPrefs.corner, count: toastPrefs.count }); }
// Окна ставятся в выбранный угол основного экрана: сверху вниз в верхних углах, снизу вверх — в нижних; новые — ближе к углу
function layoutToasts() {
  const area = screen.getPrimaryDisplay().workArea;
  const top = toastPrefs.corner[0] === "t", left = toastPrefs.corner[1] === "l";
  const x = left ? area.x : area.x + area.width - TOAST_W;
  let y = top ? area.y : area.y + area.height;
  for (let i = toasts.length - 1; i >= 0; i--) {
    const t = toasts[i];
    if (t.win.isDestroyed()) continue;
    if (top) { t.win.setBounds({ x, y, width: TOAST_W, height: TOAST_H }); y += TOAST_H + TOAST_GAP; }
    else { y -= TOAST_H + TOAST_GAP; t.win.setBounds({ x, y, width: TOAST_W, height: TOAST_H }); }
  }
}
function setToastPrefs(corner, count) {
  if (CORNERS.includes(corner)) toastPrefs.corner = corner;
  if (Number.isInteger(count) && count >= 1 && count <= 5) toastPrefs.count = count;
  saveToastPrefs();
  while (toasts.length > toastPrefs.count) closeToast(toasts[0]);
  layoutToasts();
  // предпросмотр: столько окон, сколько выбрано
  for (const old of toasts.filter(t => t.demo)) closeToast(old);
  for (let i = 1; i <= toastPrefs.count; i++) {
    showMessageNotification({ chatId: "demo" + i, text: toastPrefs.count > 1 ? "Так будут выглядеть уведомления (" + i + " из " + toastPrefs.count + ")" : "Так будут выглядеть уведомления", flash: false, demo: true });
  }
}
function closeToast(t) {
  clearTimeout(t.timer);
  const i = toasts.indexOf(t);
  if (i >= 0) toasts.splice(i, 1);
  if (!t.win.isDestroyed()) t.win.destroy();
  layoutToasts();
}
function armToast(t) {
  clearTimeout(t.timer);
  t.timer = setTimeout(() => closeToast(t), TOAST_TTL);
}
function toastOf(event) { return toasts.find(t => !t.win.isDestroyed() && t.win.webContents === event.sender); }
let brandAvatarUrl = null;
function brandAvatar() {
  if (brandAvatarUrl === null) {
    try { brandAvatarUrl = nativeImage.createFromPath(path.join(__dirname, "app", "icons", "icon-round-512.png")).resize({ width: 96, height: 96, quality: "best" }).toDataURL(); }
    catch (_) { brandAvatarUrl = ""; }
  }
  return brandAvatarUrl;
}
function showMessageNotification(data) {
  const chatId = String(data.chatId);
  const clean = (v, n) => String(v || "").replace(/[\r\n]+/g, " ").trim().slice(0, n);
  const avatar = typeof data.avatar === "string" && /^data:image\/(jpeg|png);base64,/.test(data.avatar) && data.avatar.length < 60000 ? data.avatar : "";
  const ai = data.ai === true;
  const brand = !ai && !data.sender && !data.chatName;   // имя скрыто (или тест): значок приложения вместо аватарки
  const sender = clean(data.sender, 64), chatName = clean(data.chatName, 80), text = clean(data.text, 240);
  const title = chatName || sender || "AXML";
  const body = text ? (chatName && sender ? sender + ": " + text : text) : "Новое сообщение";
  if (data.flash !== false && mainWindow && !mainWindow.isDestroyed() && !mainWindow.isFocused()) {
    try { mainWindow.flashFrame(true); } catch (_) {}
  }
  try {
    // сообщения одного чата не заменяют друг друга: окна идут по порядку до выбранного числа
    while (toasts.length >= toastPrefs.count) closeToast(toasts[0]);
    const win = new BrowserWindow({
      width: TOAST_W, height: TOAST_H, show: false, frame: false, transparent: true, resizable: false,
      movable: false, minimizable: false, maximizable: false, skipTaskbar: true, focusable: false, alwaysOnTop: true,
      hasShadow: false, fullscreenable: false,
      webPreferences: { preload: path.join(__dirname, "toast-preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true }
    });
    const t = { win, chatId, timer: null, demo: data.demo === true };
    toasts.push(t);
    win.setAlwaysOnTop(true, "screen-saver");
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", event => event.preventDefault());
    win.on("closed", () => { const i = toasts.indexOf(t); if (i >= 0) { clearTimeout(t.timer); toasts.splice(i, 1); layoutToasts(); } });
    win.webContents.once("did-finish-load", () => {
      if (win.isDestroyed()) return;
      win.webContents.send("toast:data", { title, body, avatar: avatar || (brand ? brandAvatar() : ""), ai, left: toastPrefs.corner[1] === "l", dark: nativeTheme.shouldUseDarkColors });
      layoutToasts();
      win.showInactive();
      armToast(t);
    });
    win.loadFile(path.join(__dirname, "toast.html")).catch(error => { log("Не удалось показать уведомление: " + error); closeToast(t); });
  } catch (error) {
    log("Уведомление: " + error);
    fallbackNotification(chatId, title, body);
  }
}
function fallbackNotification(chatId, title, body) {
  if (!Notification.isSupported()) return;
  const notification = new Notification({ title, body });
  let set = activeNotifications.get(chatId);
  if (!set) { set = new Set(); activeNotifications.set(chatId, set); }
  set.add(notification);
  notification.on("click", () => openChat(chatId));
  notification.on("close", () => {
    const current = activeNotifications.get(chatId);
    if (current) { current.delete(notification); if (!current.size) activeNotifications.delete(chatId); }
  });
  notification.show();
}
function dismissChatNotifications(chatId) {
  const key = String(chatId);
  for (const t of toasts.filter(x => x.chatId === key)) closeToast(t);
  const set = activeNotifications.get(key);
  if (!set) return;
  for (const notification of set) { try { notification.close(); } catch (_) {} }
  activeNotifications.delete(key);
}
let splashWindow = null, splashLast = null;
// Маленькое окно «Обновление»: text=null закрывает, progress=-1 — без процентов
function showSplash(text, progress) {
  if (text === null) {
    if (splashWindow && !splashWindow.isDestroyed()) splashWindow.destroy();
    splashWindow = null;
    return;
  }
  const data = { text, progress, dark: nativeTheme.shouldUseDarkColors };
  if (splashWindow && !splashWindow.isDestroyed()) {
    if (splashLast === null || splashLast.text !== text || splashLast.progress !== progress) splashWindow.webContents.send("splash:data", data);
    splashLast = data;
    return;
  }
  splashLast = data;
  splashWindow = new BrowserWindow({
    width: 300, height: 150, show: false, frame: false, resizable: false, minimizable: false, maximizable: false,
    alwaysOnTop: true, center: true, skipTaskbar: false, transparent: true, hasShadow: true, title: "AXML Desktop",
    icon: path.join(__dirname, "app", "icons", "app-icon-512.png"),
    webPreferences: { preload: path.join(__dirname, "splash-preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  splashWindow.on("closed", () => { splashWindow = null; });
  splashWindow.webContents.once("did-finish-load", () => {
    if (!splashWindow || splashWindow.isDestroyed()) return;
    splashWindow.webContents.send("splash:data", splashLast);
    splashWindow.show();
  });
  splashWindow.loadFile(path.join(__dirname, "splash.html")).catch(() => {});
}
let startHidden = process.argv.includes("--autostart");
// Автозапуск вместе с системой: Windows и macOS — через систему, Linux — файл в ~/.config/autostart (стандарт XDG).
// При автозапуске приложение стартует свёрнутым в трей
const AUTOSTART_ARGS = ["--autostart"];
function linuxAutostartFile() {
  const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  return path.join(base, "autostart", "ru.avorerxml.desktop.desktop");
}
function linuxAutostartExec() {
  // AppImage запускается из самого файла, установленный deb — из исполняемого файла приложения
  const target = process.env.APPIMAGE || process.execPath;
  return '"' + String(target).replace(/(["\\`$])/g, "\\$1") + '" ' + AUTOSTART_ARGS.join(" ");
}
function autostartInfo() {
  const supported = process.platform === "win32" || process.platform === "darwin" || process.platform === "linux";
  let enabled = false;
  if (process.platform === "linux") {
    try { enabled = fs.existsSync(linuxAutostartFile()); } catch (_) {}
  } else if (supported) {
    try { enabled = app.getLoginItemSettings({ args: AUTOSTART_ARGS }).openAtLogin === true; } catch (_) {}
  }
  return { type: "avorerxml-autostart", supported, enabled, label: process.platform === "win32" ? "Автозапуск с Windows" : process.platform === "darwin" ? "Автозапуск при входе в macOS" : "Автозапуск при входе в систему" };
}
function setAutostart(enabled) {
  if (process.platform === "linux") {
    try {
      const file = linuxAutostartFile();
      if (enabled === true) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, ["[Desktop Entry]", "Type=Application", "Name=AXML", "Comment=AXML Desktop", "Exec=" + linuxAutostartExec(), "Icon=ru.avorerxml.desktop", "Terminal=false", "X-GNOME-Autostart-enabled=true", ""].join("\n"), { mode: 0o644 });
      } else if (fs.existsSync(file)) {
        fs.unlinkSync(file);
      }
    } catch (error) { log("Автозапуск: " + error); }
    return;
  }
  if (process.platform !== "win32" && process.platform !== "darwin") return;
  try { app.setLoginItemSettings({ openAtLogin: enabled === true, args: AUTOSTART_ARGS }); } catch (error) { log("Автозапуск: " + error); }
}
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180, height: 780, minWidth: 720, minHeight: 520, show: false,
    autoHideMenuBar: true, backgroundColor: "#ffffff", title: "AXML Desktop",
    icon: path.join(__dirname, "app", "icons", "app-icon-512.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true
    }
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://") || url.startsWith("http://")) shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith("file://")) {
      event.preventDefault();
      if (url.startsWith("https://") || url.startsWith("http://")) shell.openExternal(url);
    }
  });
  mainWindow.webContents.on("did-finish-load", () => {
    readyToShow = true;
    if (startHidden) startHidden = false;   // запуск вместе с системой: остаёмся в трее, окно откроется по клику на значок
    else mainWindow.show();
    flushPendingChat();
  });
  mainWindow.on("close", event => {
    if (!quitting) { event.preventDefault(); hideToTray(); }
  });
  mainWindow.on("focus", () => { try { mainWindow.flashFrame(false); } catch (_) {} });
  mainWindow.on("closed", () => { mainWindow = null; readyToShow = false; });
  mainWindow.loadFile(path.join(__dirname, "app", "index.html")).catch(error => log("Не удалось открыть интерфейс: " + error));
}

if (hasLock) {
  app.on("second-instance", () => showWindow());
  app.whenReady().then(async () => {
    loadToastPrefs();
    store();
    // Микрофон для голосовых сообщений: на macOS система спрашивает доступ отдельно, остальное разрешаем как раньше
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback, details) => {
      const wantsAudio = permission === "media" && details && Array.isArray(details.mediaTypes) && details.mediaTypes.indexOf("audio") !== -1;
      if (wantsAudio && process.platform === "darwin" && systemPreferences.askForMediaAccess) {
        systemPreferences.askForMediaAccess("microphone").then((ok) => callback(!!ok), () => callback(false));
        return;
      }
      callback(true);
    });
    // Проверка разрешений (navigator.permissions, имена устройств): микрофон считается разрешённым, повторных запросов нет
    session.defaultSession.setPermissionCheckHandler(() => true);
    // Любое скачивание (вложения, «Сохранить как…») идёт сразу в выбранную папку, без окна выбора места
    session.defaultSession.on("will-download", (_event, item) => {
      try {
        const fs = require("node:fs");
        const dir = store().saveInfo().current;
        const clean = String(item.getFilename() || "file").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/^\.+/, "") || "file";
        const ext = path.extname(clean), stem = clean.slice(0, clean.length - ext.length);
        let target = path.join(dir, clean), n = 1;
        while (fs.existsSync(target) && n < 1000) target = path.join(dir, stem + " (" + (n++) + ")" + ext);
        item.setSavePath(target);
        item.once("done", (_e, state) => { if (state === "completed") sendToRenderer({ type: "avorerxml-local-saved", path: target }); });
      } catch (error) { log("Скачивание: " + error); }
    });
    // Локальный renderer обращается к тому же API, что и официальный сайт.
    // Для запросов только к API подставляем разрешённый Origin веб-клиента.
    session.defaultSession.webRequest.onBeforeSendHeaders(
      { urls: ["https://xm-api.avorerxml.ru/*", "wss://xm-api.avorerxml.ru/*"] },
      (details, callback) => {
        const requestHeaders = { ...details.requestHeaders, Origin: "https://xm.avorerxml.ru" };
        callback({ requestHeaders });
      }
    );
    updater = createUpdater({ send: sendToRenderer, log, splash: showSplash, hideMain: () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide(); }, showMain: () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show(); }, quit: () => { quitting = true; showSplash(null); app.quit(); } });
    // Новая версия ставится до открытия окна: короткое окно «Обновление», потом сразу запускается обновлённое приложение.
    let restarting = false;
    if (app.isPackaged && !process.argv.includes("--no-update")) {
      try { restarting = await updater.startupUpdate(); } catch (error) { log("Обновление при запуске: " + error); showSplash(null); }
    }
    if (restarting) return;
    showSplash(null);
    updater.start();
    createTray();
    createWindow();
    app.on("activate", () => showWindow());
  }).catch(error => log("Ошибка запуска: " + error));
}
// Картинка в буфер обмена. На Windows кладём её средствами самой системы (классический растровый формат):
// так она попадает и в историю буфера (Win+V), и во все программы; обычный writeImage остаётся запасным вариантом.
function copyImageToClipboard(dataUrl) {
  let image;
  try { image = nativeImage.createFromDataURL(dataUrl); } catch (error) { log("Копирование фото: " + error); return; }
  if (!image || image.isEmpty()) return;
  const fallback = () => { try { clipboard.writeImage(image); } catch (error) { log("Копирование фото: " + error); } };
  if (process.platform !== "win32") { fallback(); return; }
  const fs = require("node:fs"), os = require("node:os");
  const file = path.join(os.tmpdir(), "axml-clip-" + process.pid + "-" + Date.now() + ".png");
  try { fs.writeFileSync(file, image.toPNG()); } catch (error) { log("Копирование фото: " + error); fallback(); return; }
  const script = "Add-Type -AssemblyName System.Windows.Forms; Add-Type -AssemblyName System.Drawing; " +
    "$p = '" + file.replace(/'/g, "''") + "'; $src = [System.Drawing.Image]::FromFile($p); " +
    "$bmp = New-Object System.Drawing.Bitmap($src.Width, $src.Height, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb); " +
    "$g = [System.Drawing.Graphics]::FromImage($bmp); $g.Clear([System.Drawing.Color]::White); $g.DrawImage($src, 0, 0, $src.Width, $src.Height); $g.Dispose(); $src.Dispose(); " +
    "[System.Windows.Forms.Clipboard]::SetImage($bmp); $bmp.Dispose()";
  require("node:child_process").execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-STA", "-WindowStyle", "Hidden", "-Command", script],
    { timeout: 15000, windowsHide: true }, error => {
      try { fs.unlinkSync(file); } catch (_) {}
      if (error) { log("Копирование фото через систему не удалось: " + error); fallback(); }
    });
}
let localStore = null;
function store() {
  if (!localStore) localStore = createLocalStore(USER_DATA, app.getPath("downloads"));
  return localStore;
}
const RISKY_FILE = /\.(exe|msi|msix|appx|bat|cmd|com|scr|ps1|psm1|vbs|vbe|js|jse|wsf|hta|cpl|lnk|reg|jar|sh|run|bin|appimage|deb|rpm|snap|dmg|pkg|command|apk|aab|xapk|apks|ipa)$/i;
// Локальный кэш медиа и папка для сохранения; ответ уходит с тем же rid
function handleLocal(p) {
  const reply = extra => sendToRenderer(Object.assign({ type: "avorerxml-local-reply", rid: p.rid, op: p.type }, extra));
  try {
    const st = store();
    if (p.type === "avorerxml-local-get") { const r = st.get(p.key); reply(r ? { found: true, mime: r.mime, data: r.data } : { found: false }); }
    else if (p.type === "avorerxml-local-put") { st.put(p.key, p.mime, p.kind, p.name, p.data); }
    else if (p.type === "avorerxml-local-stats") reply({ stats: st.stats() });
    else if (p.type === "avorerxml-local-remove") { st.remove({ all: p.all === true, kinds: p.kinds, keys: p.keys }); reply({ stats: st.stats() }); }
    else if (p.type === "avorerxml-local-save-info") reply({ info: st.saveInfo() });
    else if (p.type === "avorerxml-local-save-set") reply({ info: st.setSave(p.mode, typeof p.custom === "string" ? p.custom : "") });
    else if (p.type === "avorerxml-local-save-choose") {
      dialog.showOpenDialog(mainWindow, { title: "Выберите папку для сохранения", properties: ["openDirectory", "createDirectory"], defaultPath: st.saveInfo().current })
        .then(r => reply({ picked: r.canceled || !r.filePaths.length ? "" : r.filePaths[0] }), () => reply({ picked: "" }));
    }
    else if (p.type === "avorerxml-local-save-file") { const where = st.saveFile(p.name, p.data); reply({ ok: true, path: where }); }
    else if (p.type === "avorerxml-local-open-file") {
      // открываем только файл из папки для сохранения; программы и скрипты не запускаем, а показываем в папке
      const target = path.resolve(String(p.path || "")), root = path.resolve(st.saveInfo().current) + path.sep;
      if (!target.startsWith(root) || !fs.existsSync(target)) { reply({ ok: false }); return; }
      if (RISKY_FILE.test(target)) shell.showItemInFolder(target); else shell.openPath(target);
      reply({ ok: true });
    }
    else if (p.type === "avorerxml-local-open-folder") { shell.openPath(st.saveInfo().current); }
  } catch (error) { log("Локальное хранилище: " + error); if (p.type === "avorerxml-local-save-file" || p.type === "avorerxml-local-get") reply({ ok: false, found: false }); }
}
ipcMain.on("avorerxml:renderer-message", (event, payload) => {
  if (!mainWindow || event.sender !== mainWindow.webContents || !payload || typeof payload !== "object") return;
  if (payload.type === "avorerxml-notification" && typeof payload.sender === "string" && payload.chatId !== undefined && payload.chatId !== null) {
    showMessageNotification(payload);
  } else if (payload.type === "avorerxml-dismiss-chat-notifications" && payload.chatId !== undefined && payload.chatId !== null) {
    dismissChatNotifications(payload.chatId);
  } else if (payload.type === "avorerxml-copy-image" && typeof payload.dataUrl === "string" && /^data:image\/(png|jpeg|webp|gif);base64,/.test(payload.dataUrl) && payload.dataUrl.length < 60 * 1024 * 1024) {
    copyImageToClipboard(payload.dataUrl);
  } else if (payload.type === "avorerxml-autostart-get") {
    sendToRenderer(autostartInfo());
  } else if (payload.type === "avorerxml-autostart-set") {
    setAutostart(payload.enabled === true);
    sendToRenderer(autostartInfo());
  } else if (payload.type === "avorerxml-toast-settings-get") {
    publishToastPrefs();
  } else if (payload.type === "avorerxml-toast-settings-set") {
    setToastPrefs(payload.corner, payload.count);
  } else if (payload.type === "avorerxml-update-state-get" && updater) {
    updater.publish();
  } else if (payload.type === "avorerxml-update-check" && updater) {
    updater.check(true);
  } else if (payload.type === "avorerxml-update-download" && updater) {
    updater.download();
  } else if (payload.type === "avorerxml-update-install" && updater) {
    updater.install();
  } else if (typeof payload.type === "string" && payload.type.indexOf("avorerxml-local-") === 0) {
    handleLocal(payload);
  } else if (payload.type === "avorerxml-log" && typeof payload.message === "string") {
    log(payload.message.slice(0, 500));
  }
});
app.on("before-quit", () => {
  quitting = true;
  if (localStore) localStore.flush();
  if (updater) updater.stop();
  for (const set of activeNotifications.values()) for (const notification of set) { try { notification.close(); } catch (_) {} }
  activeNotifications.clear();
  for (const t of toasts.slice()) closeToast(t);
  if (tray) { tray.destroy(); tray = null; }
});
app.on("window-all-closed", () => {});
ipcMain.on("toast:click", event => { const t = toastOf(event); if (t) { const id = t.chatId; const demo = t.demo; closeToast(t); if (!demo) openChat(id); } });
ipcMain.on("toast:close", event => { const t = toastOf(event); if (t) closeToast(t); });
ipcMain.on("toast:hover", (event, on) => { const t = toastOf(event); if (!t) return; if (on) clearTimeout(t.timer); else armToast(t); });
