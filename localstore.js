// Локальное хранилище AXML Desktop: кэш медиа на диске пользователя и папка для сохранения файлов.
// Кэш — это то, что приложение уже получало с сервера: при повторном показе берём файл с ПК, а не из сети.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const KINDS = ["images", "stickers", "gif", "video", "files", "other"];
const MAX_FILE = 200 * 1024 * 1024;

function createLocalStore(userData, downloadsDir) {
  const cacheDir = path.join(userData, "MediaCache");
  const indexFile = path.join(userData, "media-index.json");
  const settingsFile = path.join(userData, "storage-settings.json");
  let index = {};
  let settings = { mode: "default", custom: "" };
  let saveTimer = null;
  try { index = JSON.parse(fs.readFileSync(indexFile, "utf8")) || {}; } catch (_) { index = {}; }
  try { const s = JSON.parse(fs.readFileSync(settingsFile, "utf8")); if (s && (s.mode === "custom" || s.mode === "default")) settings = { mode: s.mode, custom: String(s.custom || "") }; } catch (_) {}

  const hash = key => crypto.createHash("sha1").update(String(key)).digest("hex");
  const fileOf = key => path.join(cacheDir, hash(key));
  function flushIndex() {
    clearTimeout(saveTimer); saveTimer = null;
    try { fs.mkdirSync(userData, { recursive: true }); fs.writeFileSync(indexFile, JSON.stringify(index)); } catch (_) {}
  }
  function touchIndex() { if (!saveTimer) saveTimer = setTimeout(flushIndex, 1500); }
  function kindOf(mime, hint) {
    if (KINDS.indexOf(hint) >= 0) return hint;
    mime = String(mime || "").toLowerCase();
    if (mime === "image/gif") return "gif";
    if (mime.indexOf("image/") === 0) return "images";
    if (mime.indexOf("video/") === 0) return "video";
    return mime ? "files" : "other";
  }

  function get(key) {
    key = String(key || "");
    const meta = index[key];
    if (!meta) return null;
    try { return { mime: meta.mime, data: fs.readFileSync(fileOf(key)).toString("base64") }; } catch (_) { delete index[key]; touchIndex(); return null; }
  }
  function put(key, mime, kind, name, base64) {
    key = String(key || "");
    if (!key || typeof base64 !== "string") return false;
    const buf = Buffer.from(base64, "base64");
    if (!buf.length || buf.length > MAX_FILE) return false;
    try { fs.mkdirSync(cacheDir, { recursive: true }); fs.writeFileSync(fileOf(key), buf); } catch (_) { return false; }
    const k = kindOf(mime, kind), num = key.replace(/^\D+/, "");
    const label = { images: "Фото", stickers: "Стикер", gif: "GIF", video: "Видео", files: "Файл", other: "Данные" }[k];
    index[key] = { kind: k, mime: String(mime || ""), name: String(name || "").slice(0, 120) || (label + " " + num), size: buf.length, time: Date.now() };
    touchIndex();
    return true;
  }
  function stats() {
    const cats = {};
    KINDS.forEach(k => { cats[k] = { kind: k, count: 0, size: 0 }; });
    const files = [];
    let total = 0;
    Object.keys(index).forEach(key => {
      const m = index[key];
      const c = cats[m.kind] || cats.other;
      c.count += 1; c.size += m.size; total += m.size;
      files.push({ key, kind: m.kind, name: m.name || key, size: m.size, time: m.time, mime: m.mime });
    });
    files.sort((a, b) => b.time - a.time);
    return { total, cats: KINDS.map(k => cats[k]), files };
  }
  function remove(opts) {
    let keys = [];
    if (opts && opts.all) keys = Object.keys(index);
    else if (opts && Array.isArray(opts.kinds)) keys = Object.keys(index).filter(k => opts.kinds.indexOf(index[k].kind) >= 0);
    else if (opts && Array.isArray(opts.keys)) keys = opts.keys.map(String).filter(k => index[k]);
    keys.forEach(k => { try { fs.unlinkSync(fileOf(k)); } catch (_) {} delete index[k]; });
    flushIndex();
    return keys.length;
  }

  // Папка для сохранения: по умолчанию «Загрузки\AXML Download», создаётся всегда; можно выбрать свою
  const defaultDir = () => path.join(downloadsDir, "AXML Download");
  function ensure(dir) { try { fs.mkdirSync(dir, { recursive: true }); return true; } catch (_) { return false; } }
  function saveDir() {
    if (settings.mode === "custom" && settings.custom && ensure(settings.custom)) return settings.custom;
    ensure(defaultDir());
    return defaultDir();
  }
  function saveInfo() { return { mode: settings.mode, custom: settings.custom, defaultDir: defaultDir(), current: saveDir() }; }
  function setSave(mode, custom) {
    if (mode === "custom" && custom && path.isAbsolute(custom) && ensure(custom)) settings = { mode: "custom", custom };
    else settings = { mode: "default", custom: settings.custom };
    try { fs.mkdirSync(userData, { recursive: true }); fs.writeFileSync(settingsFile, JSON.stringify(settings)); } catch (_) {}
    return saveInfo();
  }
  function saveFile(name, base64) {
    const dir = saveDir();
    const clean = String(name || "file").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/^\.+/, "").slice(0, 120) || "file";
    const ext = path.extname(clean), stem = clean.slice(0, clean.length - ext.length);
    let target = path.join(dir, clean), n = 1;
    while (fs.existsSync(target) && n < 1000) target = path.join(dir, `${stem} (${n++})${ext}`);
    fs.writeFileSync(target, Buffer.from(String(base64 || ""), "base64"));
    return target;
  }
  ensure(defaultDir());
  return { get, put, stats, remove, saveInfo, setSave, saveFile, flush: flushIndex };
}

module.exports = { createLocalStore };
