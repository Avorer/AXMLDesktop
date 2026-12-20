/* Локальное хранилище приложения для компьютера: файлы сначала берутся с диска, потом с сервера;
   сохранение из чатов идёт в выбранную папку. Общается с основным процессом сообщениями «avorerxml-local-*». */
(function () {
  "use strict";
  var host = window.chrome && window.chrome.webview;
  if (!window.AvorerDesktopHost || !host || typeof host.postMessage !== "function") return;
  var waiting = {}, seq = 0, MAX_PUT = 150 * 1024 * 1024;

  function request(type, data, cb, timeout) {
    var id = ++seq, msg = { type: type, rid: id }, k, timer;
    for (k in data) if (data.hasOwnProperty(k)) msg[k] = data[k];
    if (cb) {
      waiting[id] = cb;
      timer = window.setTimeout(function () { if (waiting[id]) { var f = waiting[id]; delete waiting[id]; f(null); } }, timeout || 8000);
      waiting[id].timer = timer;
    }
    try { host.postMessage(msg); } catch (e) { if (waiting[id]) { var g = waiting[id]; delete waiting[id]; window.clearTimeout(timer); g(null); } }
  }
  host.addEventListener("message", function (event) {
    var d = event && event.data, f;
    if (!d || d.type !== "avorerxml-local-reply" || !waiting[d.rid]) return;
    f = waiting[d.rid]; delete waiting[d.rid]; window.clearTimeout(f.timer);
    f(d);
  });
  // файл, скачанный встроенным механизмом (например, кнопкой в видеоплеере): показываем, куда он сохранён
  host.addEventListener("message", function (event) {
    var d = event && event.data;
    if (d && d.type === "avorerxml-local-saved" && window.AvorerMedia && window.AvorerMedia.notice) window.AvorerMedia.notice("Сохранено: " + d.path, 6000);
  });

  function toBase64(blob, cb) {
    var reader = new FileReader();
    reader.onload = function () { var r = String(reader.result || ""), i = r.indexOf(","); cb(i >= 0 ? r.slice(i + 1) : ""); };
    reader.onerror = function () { cb(""); };
    reader.readAsDataURL(blob);
  }
  function fromBase64(b64, mime) {
    var bin = window.atob(b64), n = bin.length, bytes = new Uint8Array(n), i;
    for (i = 0; i < n; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime || "" });
  }

  window.AvorerLocalCache = {
    get: function (key, cb) {
      request("avorerxml-local-get", { key: key }, function (r) {
        var blob = null;
        if (r && r.found && r.data) { try { blob = fromBase64(r.data, r.mime); } catch (e) { blob = null; } }
        cb(blob);
      }, 15000);
    },
    put: function (key, blob, kind, name) {
      if (!blob || !blob.size || blob.size > MAX_PUT) return;
      toBase64(blob, function (b64) {
        if (b64) request("avorerxml-local-put", { key: key, mime: blob.type || "", kind: kind || "", name: name || "", data: b64 });
      });
    },
    save: function (blob, name, cb) {
      toBase64(blob, function (b64) {
        if (!b64) { cb(false); return; }
        request("avorerxml-local-save-file", { name: name, data: b64 }, function (r) { cb(!!(r && r.ok), r && r.path); }, 60000);
      });
    },
    request: request
  };
}());
