/* Обновление приложения для компьютера: проверка и установка новой версии из релизов GitHub.
   Работает только в AXML Desktop (состояние присылает основной процесс). */
(function () {
  "use strict";
  var host = window.chrome && window.chrome.webview;
  if (!window.AvorerDesktopHost || !host || typeof host.postMessage !== "function") return;

  var advBack = null, autostart = { supported: false, enabled: false, label: "Автозапуск с Windows" };
  function paintAdvanced() {
    var root = el("advRoot"), toggle, back;
    if (!root) return;
    root.innerHTML = '<div class="ns ns-phone"><div class="ns-card ns-adv"><div class="ns-row ns-static"><span class="ns-text"><span class="ns-name">' + esc(autostart.label) + '</span></span><span class="ns-sep"></span>' +
      '<button id="advAutostart" class="ns-toggle ns-t-' + (autostart.enabled ? "on" : "off") + '" type="button" role="switch" aria-checked="' + (autostart.enabled ? "true" : "false") + '" aria-label="' + esc(autostart.label) + '"' + (autostart.supported ? "" : " disabled") + '><span class="ns-knob"></span></button></div></div>' +
      (autostart.supported ? "" : '<div class="upd-status">Автозапуск недоступен в этой системе.</div>') +
      '</div><button id="advBack" class="outline-button full" type="button">Назад</button>';
    toggle = el("advAutostart"); back = el("advBack");
    if (toggle) toggle.onclick = function () { if (autostart.supported) { try { host.postMessage({ type: "avorerxml-autostart-set", enabled: !autostart.enabled }); } catch (e) {} } };
    if (back) back.onclick = function () { if (advBack) advBack(); };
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

  function statusText() {
    if (state.status === "checking") return "Проверяем обновления…";
    if (state.status === "none") return "У вас последняя версия.";
    if (state.status === "available") return "Доступна новая версия " + state.version + ".";
    if (state.status === "downloading") return "Загружаем обновление " + state.version + "…";
    if (state.status === "ready") return "Обновление " + state.version + " готово. Перезагрузите приложение, чтобы завершить установку.";
    if (state.status === "installing") return "Перезагрузка…";
    if (state.status === "error") return state.error || "Не удалось проверить обновления.";
    return "Нажмите «Проверить обновления».";
  }
  function view() {
    var h = '<div class="upd-line">Установлена версия <b>' + esc(state.current || "—") + '</b></div><div class="upd-status' + (state.status === "error" ? " upd-err" : "") + '">' + esc(statusText()) + '</div>';
    if (state.status === "available" || state.status === "downloading" || state.status === "ready") {
      if (state.notes) h += '<div class="upd-notes-title">Что нового</div><div class="upd-notes">' + esc(cleanNotes(state.notes)) + '</div>';
    }
    if (state.status === "downloading") h += '<div class="upd-bar"><div class="upd-bar-fill" style="width:' + state.progress + '%"></div></div><div class="upd-pct">' + state.progress + '%</div>';
    if (state.status === "available") h += '<button id="updGo" class="primary-button full" type="button">Обновить</button>';
    if (state.status === "ready") h += '<button id="updInstall" class="primary-button full" type="button">Перезагрузить</button>';
    if (state.status === "none" || state.status === "error" || state.status === "idle") h += '<button id="updCheck" class="primary-button full" type="button">Проверить обновления</button>';
    if ((state.status === "available" || state.status === "ready") && state.error) h += '<div class="upd-status upd-err">' + esc(state.error) + '</div>';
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
