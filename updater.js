// Обновление приложения из релизов GitHub: проверка, скачивание, тихая установка и перезапуск.
const { app, net } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn, execFile } = require("node:child_process");

const REPO = "Avorer/AXMLDesktop";
const API = "https://api.github.com/repos/" + REPO + "/releases/latest";
const DOWNLOAD_PREFIX = "https://github.com/" + REPO + "/releases/download/";
const CHECK_EVERY = 6 * 60 * 60 * 1000;
const MAX_SIZE = 600 * 1024 * 1024;

function run(command, args, timeout) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: timeout || 120000 }, (error, stdout) => error ? reject(error) : resolve(String(stdout || "")));
  });
}

function createUpdater(hooks) {
  // hooks: send(data), log(text), quit(), splash(text, progress) — маленькое окно «Обновление»
  const state = { status: "idle", current: app.getVersion(), version: "", notes: "", progress: 0, error: "", manual: false, note: "" };
  let asset = null, file = "", busy = false, timer = null;

  function publish() { try { hooks.send(Object.assign({ type: "avorerxml-update-state" }, state)); } catch (_) {} }
  function set(patch) { Object.assign(state, patch); publish(); }
  function fail(message, error) { hooks.log("Обновление: " + message + (error ? " (" + error + ")" : "")); busy = false; set({ status: "error", error: message }); }

  function parseVersion(text) {
    const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(text || "").trim());
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  }
  function newer(a, b) {
    for (let i = 0; i < 3; i++) { if (a[i] !== b[i]) return a[i] > b[i]; }
    return false;
  }
  // Какой файл релиза подходит этой системе.
  function pick(assets) {
    const ok = a => a && typeof a.name === "string" && typeof a.browser_download_url === "string" && a.browser_download_url.startsWith(DOWNLOAD_PREFIX) && a.size > 0 && a.size < MAX_SIZE;
    const list = assets.filter(ok);
    if (process.platform === "win32") return list.find(a => /-Setup\.exe$/i.test(a.name));
    if (process.platform === "darwin") return list.find(a => /\.dmg$/i.test(a.name));
    if (process.platform === "linux") return list.find(a => process.env.APPIMAGE ? /\.AppImage$/i.test(a.name) : /\.deb$/i.test(a.name));
    return null;
  }

  // timeoutMs — для проверки при запуске: если GitHub не отвечает, приложение просто стартует
  async function check(manual, timeoutMs) {
    if (busy || state.status === "downloading" || state.status === "ready" || state.status === "installing") { if (manual) publish(); return state.status; }
    busy = true;
    set({ status: "checking", error: "", manual: !!manual });
    const controller = new AbortController();
    const timeout = timeoutMs ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const response = await net.fetch(API, { signal: controller.signal, headers: { "Accept": "application/vnd.github+json", "User-Agent": "AXML-Desktop/" + app.getVersion() } });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const release = await response.json();
      const remote = parseVersion(release.tag_name), local = parseVersion(app.getVersion());
      if (!remote || !local) throw new Error("версия не распознана");
      busy = false;
      if (!newer(remote, local)) { asset = null; set({ status: "none", version: "", notes: "" }); return "none"; }
      const found = pick(Array.isArray(release.assets) ? release.assets : []);
      if (!found) { asset = null; hooks.log("Обновление: в релизе нет файла для этой системы"); set({ status: "none", version: "", notes: "" }); return "none"; }
      asset = { name: found.name, url: found.browser_download_url, size: found.size, sha256: /^sha256:([0-9a-f]{64})$/i.test(found.digest || "") ? RegExp.$1.toLowerCase() : "" };
      set({ status: "available", version: remote.join("."), notes: String(release.body || "").replace(/\r/g, "").slice(0, 3000), progress: 0 });
      return "available";
    } catch (error) {
      fail("Не удалось проверить обновления. Проверьте соединение с интернетом.", error && error.message);
      return "error";
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  // withSplash — только при запуске приложения; из окна «Версия и обновления» отдельное окно не показываем
  async function download(withSplash) {
    if (busy || state.status !== "available" || !asset) return false;
    busy = true;
    set({ status: "downloading", progress: 0, error: "" });
    const dir = path.join(app.getPath("temp"), "AXMLDesktopUpdate");
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      // Имя файла задаём сами, а не берём из ответа сервера.
      file = path.join(dir, process.platform === "win32" ? "AXML-Desktop-Setup.exe" : process.platform === "darwin" ? "AXML-Desktop.dmg" : (process.env.APPIMAGE ? "AXML-Desktop.AppImage" : "AXML-Desktop.deb"));
      const response = await net.fetch(asset.url, { headers: { "User-Agent": "AXML-Desktop/" + app.getVersion() } });
      if (!response.ok || !response.body) throw new Error("HTTP " + response.status);
      const out = fs.createWriteStream(file);
      const hash = crypto.createHash("sha256");
      const reader = response.body.getReader();
      let received = 0, last = -1;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.length;
        if (received > asset.size + 1024) throw new Error("файл больше ожидаемого");
        hash.update(value);
        if (!out.write(value)) await new Promise(resolve => out.once("drain", resolve));
        const percent = Math.min(99, Math.floor(received * 100 / asset.size));
        if (percent !== last) { last = percent; set({ progress: percent }); if (withSplash) hooks.splash("Обновление", percent); }
      }
      await new Promise((resolve, reject) => { out.end(error => error ? reject(error) : resolve()); });
      if (received !== asset.size) throw new Error("размер не совпал");
      if (asset.sha256 && hash.digest("hex") !== asset.sha256) throw new Error("контрольная сумма не совпала");
      busy = false;
      set({ status: "ready", progress: 100 });
      return true;
    } catch (error) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
      busy = false;
      hooks.log("Обновление: не удалось скачать (" + (error && error.message) + ")");
      set({ status: "available", progress: 0, error: "Не удалось скачать обновление. Попробуйте ещё раз." });
      return false;
    }
  }

  // Установка без окон. Windows: тихий установщик (флаг --updated сохраняет ярлыки, --force-run запускает новую версию).
  async function installFile() {
    if (process.platform === "win32") {
      spawn(file, ["--updated", "/S", "--force-run"], { detached: true, stdio: "ignore" }).unref();
      setTimeout(() => hooks.quit(), 400);
      return;
    }
    if (process.platform === "linux" && process.env.APPIMAGE) {
      const target = process.env.APPIMAGE, next = target + ".new";
      fs.copyFileSync(file, next);
      fs.chmodSync(next, 0o755);
      fs.renameSync(next, target);
      app.relaunch({ execPath: target, args: process.argv.slice(1) });
      hooks.quit();
      return;
    }
    if (process.platform === "linux") {
      // Окно пароля системы (polkit) не должно оказаться под нашим окном «Обновление»: прячем заставку и ждём пароль до 5 минут
      hooks.splash(null);
      set({ note: "Введите пароль в окне системы, чтобы установить обновление." });
      await run("pkexec", ["dpkg", "-i", file], 300000);
      app.relaunch();
      hooks.quit();
      return;
    }
    if (process.platform === "darwin") {
      const mount = path.join(path.dirname(file), "mnt");
      fs.mkdirSync(mount, { recursive: true });
      await run("hdiutil", ["attach", "-nobrowse", "-readonly", "-noverify", "-mountpoint", mount, file]);
      try {
        const name = fs.readdirSync(mount).find(n => n.endsWith(".app"));
        if (!name) throw new Error("в образе нет приложения");
        const exe = process.execPath, bundle = exe.slice(0, exe.indexOf(".app/") + 4);
        const target = bundle.endsWith(".app") ? bundle : path.join("/Applications", name);
        const next = target + ".new";
        fs.rmSync(next, { recursive: true, force: true });
        await run("ditto", [path.join(mount, name), next]);
        fs.rmSync(target, { recursive: true, force: true });
        fs.renameSync(next, target);
        spawn("open", ["-n", target], { detached: true, stdio: "ignore" }).unref();
      } finally {
        try { await run("hdiutil", ["detach", "-force", mount]); } catch (_) {}
      }
      hooks.quit();
      return;
    }
    throw new Error("система не поддерживается");
  }

  async function install() {
    if (state.status !== "ready" || !file) return false;
    const linuxDeb = process.platform === "linux" && !process.env.APPIMAGE;
    set({ status: "installing", note: "" });
    if (!linuxDeb) {   // на Linux (deb) окна остаются на месте: иначе они закрывают запрос пароля
      try { if (hooks.hideMain) hooks.hideMain(); } catch (_) {}
      hooks.splash("Обновление", -1);
    }
    try {
      await installFile();
      return true;
    } catch (error) {
      hooks.splash(null);
      try { if (hooks.showMain) hooks.showMain(); } catch (_) {}
      hooks.log("Обновление: не удалось установить (" + (error && error.message) + ")");
      set({ status: "ready", note: "", error: "Не удалось установить обновление. Скачайте установщик на странице релизов GitHub." });
      return false;
    }
  }

  // Запуск приложения: если вышла новая версия, ставим её до открытия окна. Возвращает true, если приложение перезапускается.
  async function startupUpdate() {
    const result = await check(false, 4000);
    if (result !== "available") return false;
    hooks.splash("Обновление", 0);
    if (!(await download(true))) { hooks.splash(null); return false; }
    return await install();
  }

  function start() {
    timer = setInterval(() => check(false), CHECK_EVERY);
    setTimeout(() => check(false), 15000);
  }
  function stop() { if (timer) clearInterval(timer); }

  return { state, publish, check, download, install, start, stop, startupUpdate };
}

module.exports = { createUpdater };
