const fs = require("node:fs");
const path = require("node:path");
const pngToIco = require("png-to-ico");

// Готовый многоразмерный icon.ico (новогодний, со скруглением) лежит в репозитории; создаём заново только если его нет
const source = path.join(__dirname, "..", "app", "icons", "app-icon-512.png");
const target = path.join(__dirname, "..", "app", "icons", "icon.ico");

if (fs.existsSync(target)) { console.log("icon.ico уже есть"); process.exit(0); }
pngToIco(source)
  .then(buffer => fs.writeFileSync(target, buffer))
  .catch(error => {
    console.error("Не удалось создать иконку Windows:", error);
    process.exitCode = 1;
  });
