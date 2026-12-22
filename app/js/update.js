/* Обновление приложения для компьютера: проверка и установка новой версии из релизов GitHub.
   Работает только в AXML Desktop (состояние присылает основной процесс). */
(function () {
  "use strict";
  var host = window.chrome && window.chrome.webview;
  if (!window.AvorerDesktopHost || !host || typeof host.postMessage !== "function") return;

  var advBack = null, autostart = { supported: false, enabled: false, label: "Автозапуск при входе в систему" }, saveInfo = null;
  var CAT_NAMES = { images: "Изображения", stickers: "Стикеры", gif: "GIF", video: "Видео", files: "Файлы", other: "Другое" };
  var CAT_COLORS = { images: "#3b9eff", stickers: "#e5c04b", gif: "#a066e8", video: "#e5654a", files: "#3ecf6e", other: "#8a949e" };
  function ask(type, data, cb, timeout) { if (window.AvorerLocalCache) window.AvorerLocalCache.request(type, data || {}, cb, timeout); else if (cb) cb(null); }
  function fmt(bytes) {
    if (bytes < 1024) return bytes + " Б";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " КБ";
    if (bytes < 1024 * 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + " МБ";
    return (bytes / 1024 / 1024 / 1024).toFixed(2) + " ГБ";
  }
  function paintAdvanced() {
    var root = el("advRoot"), toggle, back;
    if (!root) return;
    root.innerHTML = '<div class="adv-row adv-static"><span class="adv-text"><span class="adv-name">' + esc(autostart.label) + '</span></span>' +
      '<button id="advAutostart" class="ns-toggle ns-t-' + (autostart.enabled ? "on" : "off") + '" type="button" role="switch" aria-checked="' + (autostart.enabled ? "true" : "false") + '" aria-label="' + esc(autostart.label) + '"' + (autostart.supported ? "" : " disabled") + '><span class="ns-knob"></span></button></div>' +
      (autostart.supported ? "" : '<div class="upd-status">Автозапуск недоступен в этой системе.</div>') +
      '<button id="advPath" class="adv-row adv-btn" type="button"><span class="adv-text"><span class="adv-name">Путь для сохранения</span><span class="adv-sub adv-green">' + esc(saveInfo ? saveInfo.current : "…") + '</span></span><span class="adv-chev">›</span></button>' +
      '<button id="advMem" class="adv-row adv-btn" type="button"><span class="adv-text"><span class="adv-name">Управление памятью устройства</span></span><span class="adv-chev">›</span></button>' +
      '<button id="advBack" class="outline-button full" type="button">Назад</button>';
    toggle = el("advAutostart"); back = el("advBack");
    if (toggle) toggle.onclick = function () { if (autostart.supported) { try { host.postMessage({ type: "avorerxml-autostart-set", enabled: !autostart.enabled }); } catch (e) {} } };
    el("advPath").onclick = function () { pathModal(); };
    el("advMem").onclick = function () { memoryModal(); };
    if (back) back.onclick = function () { if (advBack) advBack(); };
  }
  function backToAdvanced() { window.AvorerUpdate.openAdvanced(advBack); }

  // «Выберите путь для сохранения»: по умолчанию «Загрузки\AXML Download» (папка создаётся всегда) или своя папка
  function pathModal() {
    var mode = saveInfo ? saveInfo.mode : "default", custom = saveInfo ? saveInfo.custom : "";
    function paint() {
      var root = el("pathRoot");
      if (!root) return;
      root.innerHTML = '<div class="adv-hint">Куда сохранять фото, видео и файлы из чатов</div>' +
        '<button id="pthDef" class="adv-radio' + (mode === "default" ? " on" : "") + '" type="button" role="radio" aria-checked="' + (mode === "default") + '"><i class="adv-dot"></i><span class="adv-text"><span class="adv-name">AXML Download</span><span class="adv-sub adv-green">' + esc(saveInfo ? saveInfo.defaultDir : "") + '</span></span></button>' +
        '<button id="pthCus" class="adv-radio' + (mode === "custom" ? " on" : "") + '" type="button" role="radio" aria-checked="' + (mode === "custom") + '"><i class="adv-dot"></i><span class="adv-text"><span class="adv-name">Своя папка</span><span class="adv-sub adv-green">' + esc(custom || "Папка не выбрана") + '</span></span></button>' +
        '<button id="pthPick" class="outline-button full" type="button"' + (mode === "custom" ? "" : " disabled") + '>Выбрать папку…</button>' +
        '<div class="adv-btns"><button id="pthCancel" class="outline-button" type="button">Отмена</button><button id="pthSave" class="primary-button" type="button">Сохранить</button></div>';
      el("pthDef").onclick = function () { mode = "default"; paint(); };
      el("pthCus").onclick = function () { mode = "custom"; if (!custom) pick(); else paint(); };
      el("pthPick").onclick = pick;
      el("pthCancel").onclick = backToAdvanced;
      el("pthSave").onclick = function () {
        if (mode === "custom" && !custom) { pick(); return; }
        ask("avorerxml-local-save-set", { mode: mode, custom: custom }, function (r) { if (r && r.info) saveInfo = r.info; backToAdvanced(); });
      };
    }
    function pick() {
      ask("avorerxml-local-save-choose", {}, function (r) {
        if (r && r.picked) { custom = r.picked; mode = "custom"; }
        paint();
      }, 600000);
    }
    api.openModal('<h3>Выберите путь для сохранения</h3><div id="pathRoot"></div>');
    paint();
  }

  // «Память устройства»: кольцо по видам файлов, галочки, список файлов каждого вида и очистка
  function memoryModal() {
    var data = null, checked = { images: true, stickers: true, gif: true, video: true, files: true, other: true }, openKind = "";
    function sel() {
      var sum = 0, all = true, i;
      if (!data) return { sum: 0, all: false };
      for (i = 0; i < data.cats.length; i++) { if (checked[data.cats[i].kind]) sum += data.cats[i].size; else if (data.cats[i].count) all = false; }
      return { sum: sum, all: all };
    }
    function donut() {
      var R = 54, C = 2 * Math.PI * R, off = 0, i, c, len, h = '<svg viewBox="0 0 140 140" width="150" height="150" class="mem-ring"><circle cx="70" cy="70" r="' + R + '" fill="none" stroke="rgba(127,127,127,.25)" stroke-width="14"/>';
      for (i = 0; i < data.cats.length; i++) {
        c = data.cats[i];
        if (!c.size || !data.total) continue;
        len = C * c.size / data.total;
        h += '<circle cx="70" cy="70" r="' + R + '" fill="none" stroke="' + CAT_COLORS[c.kind] + '" stroke-width="14" stroke-dasharray="' + len.toFixed(2) + ' ' + (C - len).toFixed(2) + '" stroke-dashoffset="' + (-off).toFixed(2) + '" transform="rotate(-90 70 70)"/>';
        off += len;
      }
      return h + '</svg><div class="mem-total">' + esc(fmt(data.total)) + '</div>';
    }
    function paint() {
      var root = el("memRoot"), h, i, c, s = sel();
      if (!root) return;
      if (!data) { root.innerHTML = '<div class="upd-status">Считаем…</div>'; return; }
      if (openKind) { paintFiles(root); return; }
      h = '<div class="mem-chart">' + donut() + '</div>';
      for (i = 0; i < data.cats.length; i++) {
        c = data.cats[i];
        h += '<div class="mem-cat"><button class="mem-check' + (checked[c.kind] ? " on" : "") + '" data-k="' + c.kind + '" type="button" role="checkbox" aria-checked="' + !!checked[c.kind] + '" aria-label="' + esc(CAT_NAMES[c.kind]) + '"><i></i></button>' +
          '<button class="mem-open" data-o="' + c.kind + '" type="button"' + (c.count ? "" : " disabled") + '><i class="mem-dot" style="background:' + CAT_COLORS[c.kind] + '"></i><span class="adv-text"><span class="adv-name">' + CAT_NAMES[c.kind] + '</span><span class="adv-sub">' + 'файлов: ' + c.count + '</span></span><span class="mem-size">' + esc(fmt(c.size)) + '</span><span class="adv-chev">›</span></button></div>';
      }
      h += '<button id="memClear" class="primary-button full" type="button"' + (s.sum ? "" : " disabled") + '>' + (s.all ? "Очистить всё " : "Очистить ") + esc(fmt(s.sum)) + '</button>' +
        '<button id="memBack" class="outline-button full" type="button">Назад</button>';
      root.innerHTML = h;
      bindCats(root);
      el("memClear").onclick = function () {
        var kinds = [], j;
        for (j = 0; j < data.cats.length; j++) if (checked[data.cats[j].kind]) kinds.push(data.cats[j].kind);
        if (!kinds.length) return;
        ask("avorerxml-local-remove", { kinds: kinds }, function (r) { if (r && r.stats) data = r.stats; paint(); });
      };
      el("memBack").onclick = backToAdvanced;
    }
    function bindCats(root) {
      var checks = root.getElementsByClassName("mem-check"), opens = root.getElementsByClassName("mem-open"), i;
      for (i = 0; i < checks.length; i++) checks[i].onclick = function () { var k = this.getAttribute("data-k"); checked[k] = !checked[k]; paint(); };
      for (i = 0; i < opens.length; i++) opens[i].onclick = function () { openKind = this.getAttribute("data-o"); paint(); };
    }
    function paintFiles(root) {
      var h = '<div class="adv-hint">' + esc(CAT_NAMES[openKind]) + '</div><div class="mem-files">', i, f, n = 0, btns, rm;
      for (i = 0; i < data.files.length; i++) {
        f = data.files[i];
        if (f.kind !== openKind) continue;
        n++;
        h += '<div class="mem-file"><span class="adv-text"><span class="adv-name">' + esc(f.name) + '</span><span class="adv-sub">' + esc(fmt(f.size)) + ' · ' + esc(new Date(f.time).toLocaleDateString("ru-RU")) + '</span></span>' +
          '<button class="mem-del" data-key="' + esc(f.key) + '" type="button" aria-label="Удалить файл">✕</button></div>';
      }
      if (!n) h += '<div class="upd-status">Файлов нет.</div>';
      h += '</div><button id="memFilesAll" class="primary-button full" type="button"' + (n ? "" : " disabled") + '>Очистить: ' + esc(CAT_NAMES[openKind]) + '</button><button id="memFilesBack" class="outline-button full" type="button">Назад</button>';
      root.innerHTML = h;
      btns = root.getElementsByClassName("mem-del");
      for (i = 0; i < btns.length; i++) btns[i].onclick = function () {
        ask("avorerxml-local-remove", { keys: [this.getAttribute("data-key")] }, function (r) { if (r && r.stats) data = r.stats; paint(); });
      };
      el("memFilesAll").onclick = function () { ask("avorerxml-local-remove", { kinds: [openKind] }, function (r) { if (r && r.stats) data = r.stats; openKind = ""; paint(); }); };
      el("memFilesBack").onclick = function () { openKind = ""; paint(); };
    }
    api.openModal('<h3>Память устройства</h3><div id="memRoot"></div>');
    paint();
    ask("avorerxml-local-stats", {}, function (r) { data = r && r.stats ? r.stats : { total: 0, cats: [], files: [] }; if (!data.cats.length) data.cats = []; paint(); });
  }
  var api = null, state = { status: "idle", current: "", version: "", notes: "", progress: 0, error: "", manual: false }, backFn = null;

  function post(type) { try { host.postMessage({ type: type }); } catch (e) {} }
  function esc(v) { return api ? api.escapeHtml(v) : String(v); }
  function el(id) { return document.getElementById(id); }
  // «Что нового» из заметок релиза GitHub: убираем служебную разметку («## What's Changed», «by @… in …», «Full Changelog»)
  function cleanNotes(text) {
    var lines = String(text || "").replace(/\r/g, "").split("\n"), out = [], i, line;
    for (i = 0; i < lines.length; i++) {
      line = lines[i].replace(/^\s+|\s+$/g, "");
      if (/^\**Full Changelog\**\s*:/i.test(line) || /^#{1,6}\s*What'?s Changed\s*$/i.test(line) || /^#{1,6}\s*New Contributors\s*$/i.test(line)) continue;
      line = line.replace(/^#{1,6}\s*/, "").replace(/^[*\-]\s+/, "\u2022 ").replace(/\s+by\s+@[\w-]+\s+in\s+https?:\/\/\S+/i, "");
      line = line.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`/g, "").replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, "$1");
      out.push(line);
    }
    return out.join("\n").replace(/\n{3,}/g, "\n\n").replace(/^\n+|\n+$/g, "");
  }
  function hasNew() { return state.status === "available" || state.status === "downloading" || state.status === "ready"; }

  // слово GitHub в сообщениях об ошибке — ссылка на последний релиз приложения
  function rich(text) {
    return esc(text).replace(/GitHub/g, '<a class="upd-link" href="https://github.com/Avorer/AXMLDesktop/releases/latest" target="_blank" rel="noopener">GitHub</a>');
  }
  function statusText() {
    if (state.status === "checking") return "Проверяем обновления…";
    if (state.status === "none") return "У вас последняя версия.";
    if (state.status === "available") return "Доступна новая версия " + state.version + ".";
    if (state.status === "downloading") return "Загружаем обновление " + state.version + "…";
    if (state.status === "ready") return "Обновление " + state.version + " готово. Перезагрузите приложение, чтобы завершить установку.";
    if (state.status === "installing") return state.note || "Перезагрузка…";
    if (state.status === "error") return state.error || "Не удалось проверить обновления.";
    return "Нажмите «Проверить обновления».";
  }
  function view() {
    var h = '<div class="upd-line">Установлена версия <b>' + esc(state.current || "—") + '</b></div><div class="upd-status' + (state.status === "error" ? " upd-err" : "") + '">' + rich(statusText()) + '</div>';
    if (state.status === "available" || state.status === "downloading" || state.status === "ready") {
      if (state.notes) h += '<div class="upd-notes-title">Что нового</div><div class="upd-notes">' + esc(cleanNotes(state.notes)) + '</div>';
    }
    if (state.status === "downloading") h += '<div class="upd-bar"><div class="upd-bar-fill" style="width:' + state.progress + '%"></div></div><div class="upd-pct">' + state.progress + '%</div>';
    if (state.status === "available") h += '<button id="updGo" class="primary-button full" type="button">Обновить</button>';
    if (state.status === "ready") h += '<button id="updInstall" class="primary-button full" type="button">Перезагрузить</button>';
    if (state.status === "none" || state.status === "error" || state.status === "idle") h += '<button id="updCheck" class="primary-button full" type="button">Проверить обновления</button>';
    if ((state.status === "available" || state.status === "ready") && state.error) h += '<div class="upd-status upd-err">' + rich(state.error) + '</div>';
    if (state.status !== "installing") h += '<button id="updBack" class="outline-button full" type="button">Назад</button>';
    return h;
  }
  function bind() {
    if (el("updGo")) el("updGo").onclick = function () { post("avorerxml-update-download"); };
    if (el("updInstall")) el("updInstall").onclick = function () { post("avorerxml-update-install"); };
    if (el("updCheck")) el("updCheck").onclick = function () { post("avorerxml-update-check"); };
    if (el("updBack")) el("updBack").onclick = function () { if (backFn) backFn(); };
  }
  function paint() {
    var root = el("updRoot");
    if (!root) return;
    root.innerHTML = view();
    bind();
  }

  window.AvorerUpdate = {
    init: function (value) { api = value; post("avorerxml-update-state-get"); },
    hasNew: hasNew,
    openAdvanced: function (back) {
      advBack = back;
      api.openModal('<h3>Продвинутые настройки</h3><div id="advRoot"></div>');
      paintAdvanced();
      post("avorerxml-autostart-get");
      ask("avorerxml-local-save-info", {}, function (r) { if (r && r.info) { saveInfo = r.info; paintAdvanced(); } });
    },
    open: function (back) {
      backFn = back;
      api.openModal('<h3>Версия и обновления</h3><div id="updRoot"></div>');
      paint();
      if (state.status === "idle" || state.status === "none" || state.status === "error") post("avorerxml-update-check");
      else post("avorerxml-update-state-get");
    }
  };

  host.addEventListener("message", function (event) {
    var data = event && event.data;
    if (data && data.type === "avorerxml-autostart") { autostart = { supported: !!data.supported, enabled: !!data.enabled, label: String(data.label || autostart.label) }; paintAdvanced(); return; }
    if (!data || data.type !== "avorerxml-update-state") return;
    state = { status: data.status, current: data.current, version: data.version, notes: data.notes, progress: data.progress || 0, error: data.error || "", manual: !!data.manual };
    paint();
    if (api && api.onChange) { try { api.onChange(); } catch (e) {} }
  });
}());
