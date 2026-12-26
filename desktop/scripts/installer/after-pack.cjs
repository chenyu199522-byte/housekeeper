const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

// electron-builder excludes extraResources/extraFiles sources from the ASAR.
// Export the exact same modules from the final ASAR to the standalone CLI.
function installSharedModules(context) {
  const mac = context.electronPlatformName === "darwin";
  const folder = mac
    ? path.join(context.appOutDir, context.packager.appInfo.productFilename + ".app", "Contents", "Resources")
    : context.appOutDir;
  const archive = mac ? path.join(folder,"app.asar") : path.join(folder,"resources","app.asar");
  const destination = path.join(folder, "assistant", "electron");
  const asar = require("@electron/asar");
  fs.mkdirSync(destination, {recursive:true});
  for (const name of ["storage-paths.cjs","control-version.cjs","assistant-protocol.mjs","demo-launch.cjs","demo-isolation.cjs"]) {
    const source = path.join("electron",name);
    const bytes = asar.extractFile(archive,source);
    if (!bytes.equals(fs.readFileSync(path.resolve(__dirname,"../..",source)))) throw Error("Unexpected packaged module: "+source);
    fs.writeFileSync(path.join(destination,name),bytes,{flag:"wx"});
  }
}

// Offline Windows resource editing: reuse the existing electron-builder cache.
// This does not sign the executable; no certificate or network request is used.
module.exports = async function afterPack(context) {
  if (["win32","darwin"].includes(context.electronPlatformName)) installSharedModules(context);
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
