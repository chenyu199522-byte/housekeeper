const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { sealJson, openJson } = require("./protected-json.cjs");
const MAX_BYTES = 50 * 1024 * 1024;
const TABLES = [
  "app_settings",
  "vehicle_settings",
  "daily_records",
  "maintenance_records",
  "tire_records",
  "insurance_records",
  "registration_records",
  "healthcare_subsidies",
  "schema_migrations",
];

async function decodeSqlite(bytes) {
  if (
    bytes.byteLength > MAX_BYTES ||
    Buffer.from(bytes).subarray(0, 16).toString() !== "SQLite format 3\0"
  )
    throw new Error("SQLite 文件格式或大小无效");
  const initSqlJs = require("../vendor/sql.js/sql-wasm.js");
  const SQL = await initSqlJs({
    locateFile: () => path.join(__dirname, "../vendor/sql.js/sql-wasm.wasm"),
  });
  const db = new SQL.Database(new Uint8Array(bytes));
  try {
    db.run("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF;");
    if (db.exec("PRAGMA integrity_check")[0]?.values[0]?.[0] !== "ok")
      throw new Error("SQLite 完整性检查未通过");
    const version = Number(db.exec("PRAGMA user_version")[0]?.values[0]?.[0]);
    if (!Number.isInteger(version) || version < 1 || version > 10)
      throw new Error("不支持此 SQLite 版本；请从原 UBER 导出 JSON");
    const existing = new Set(
      (
        db.exec("SELECT name FROM sqlite_master WHERE type='table'")[0]
          ?.values || []
      ).map((row) => row[0]),
    );
    const tables = {};
    for (const name of TABLES) {
      if (!existing.has(name)) throw new Error(`SQLite 缺少业务表 ${name}`);
      const count = Number(
        db.exec(`SELECT count(*) FROM "${name}"`)[0]?.values[0]?.[0],
      );
      if (count > 100000) throw new Error("备份条数超出导入上限");
      const result = db.exec(`SELECT * FROM "${name}"`)[0];
      tables[name] = result
        ? result.values.map((row) =>
            Object.fromEntries(result.columns.map((key, i) => [key, row[i]])),
          )
        : [];
    }
    return { format: "paodan-ledger-backup", version, tables };
  } finally {
    db.close();
  }
}

function registerUbBackup({ app, ipcMain, dialog, BrowserWindow }) {
  ipcMain.handle("katanos:importUbBackup", async (event) => {
    const result = await dialog.showOpenDialog(
      BrowserWindow.fromWebContents(event.sender),
      {
        title: "选择跑单账本备份（仅读取）",
        properties: ["openFile"],
        filters: [
          { name: "账本备份", extensions: ["json", "sqlite", "db", "sqlite3"] },
        ],
      },
    );
    if (result.canceled || !result.filePaths[0]) return { canceled: true };
    const file = result.filePaths[0],
      stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > MAX_BYTES)
      throw new Error("备份不能超过 50 MB");
    const bytes = await fs.readFile(file);
    const payload =
      path.extname(file).toLowerCase() === ".json"
        ? openJson(JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, "")))
        : await decodeSqlite(bytes);
    return { payload, name: path.basename(file) };
  });
  ipcMain.handle("katanos:saveUbSafetyBackup", async (_event, payload) => {
    if (
      !payload ||
      payload.scope !== "all" ||
      !payload.data ||
      !Array.isArray(payload.data.users)
    )
      throw new Error("安全备份数据无效");
    const text = JSON.stringify(sealJson(payload, 'backup'), null, 2);
    const folder = path.join(
      app.getPath("userData"),
      "katanos",
      "ub-import-backups",
    );
    await fs.mkdir(folder, { recursive: true });
    const file = path.join(
      folder,
      `导入UB前-${new Date().toISOString().replace(/[:.]/g, "-")}-${crypto.randomUUID().slice(0, 8)}.json`,
    );
    await fs.writeFile(file, text, { encoding: "utf8", flag: "wx" });
    return { path: file };
  });
  ipcMain.handle("katanos:exportUbFile", async (event, content, format) => {
    if (
      !["csv", "json"].includes(format) ||
      typeof content !== "string" ||
      Buffer.byteLength(content) > MAX_BYTES
    )
      throw new Error("导出内容无效");
    const result = await dialog.showSaveDialog(
      BrowserWindow.fromWebContents(event.sender),
      {
        title: "导出 工作收入",
        defaultPath: `工作收入-${new Date().toISOString().slice(0, 10)}.${format}`,
        filters: [{ name: format.toUpperCase(), extensions: [format] }],
      },
    );
    if (result.canceled || !result.filePath) return { canceled: true };
    await fs.writeFile(result.filePath, content, "utf8");
    return { path: result.filePath };
  });
}
module.exports = { decodeSqlite, registerUbBackup };
