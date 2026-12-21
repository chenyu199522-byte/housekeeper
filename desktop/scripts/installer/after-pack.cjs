const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

// Offline Windows resource editing: reuse the existing electron-builder cache.
// This does not sign the executable; no certificate or network request is used.
module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== "win32") return;
  const cache = path.join(
    process.env.LOCALAPPDATA || "",
    "electron-builder",
    "Cache",
    "winCodeSign",
  );
  const candidates = [];
  function visit(dir, depth = 0) {
    if (!fs.existsSync(dir) || depth > 3) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(full, depth + 1);
      else if (entry.name === "rcedit-x64.exe") candidates.push(full);
    }
  }
  visit(cache);
  const editor = process.env.KATANOS_RCEDIT || candidates[0];
  if (!editor || !fs.existsSync(editor))
    throw new Error(
      "Offline rcedit missing. Provide KATANOS_RCEDIT or prepare the electron-builder winCodeSign cache.",
    );
  const { appInfo } = context.packager;
  const executable = path.join(
    context.appOutDir,
    appInfo.productFilename + ".exe",
  );
  execFileSync(
    editor,
    [
      executable,
      "--set-version-string",
      "CompanyName", "YU",
      "--set-version-string",
      "InternalName", "Housekeeper",
      "--set-version-string",
      "LegalCopyright", "Housekeeper adaptations by YU. Based on KatanOS © 2020-2026 Kevin Ricchiuto. See included licenses.",
      "--set-version-string",
      "ProductName",
      "Housekeeper",
      "--set-version-string",
      "FileDescription",
      "Housekeeper",
      "--set-version-string",
      "OriginalFilename",
      "Housekeeper.exe",
      "--set-product-version",
      appInfo.version,
      "--set-file-version",
      appInfo.version,
      "--set-icon",
      path.join(context.packager.projectDir, "build-resources", "yu", "icon.ico"),
    ],
    { windowsHide: true },
  );
  require('../../electron/build-assistant-speech.cjs').buildAssistantSpeech(context.appOutDir);
};
