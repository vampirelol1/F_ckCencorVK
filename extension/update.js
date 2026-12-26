(() => {
  // src/core/zip.js
  var ZIP_LIMITS = Object.freeze({ files: 2e3, fileBytes: 8 * 1024 * 1024, totalBytes: 24 * 1024 * 1024 });
  function safePath(path) {
    return typeof path === "string" && path.length > 0 && path.length < 300 && !path.startsWith("/") && !path.includes("\\") && !path.includes("\0") && !/(^|\/)\.\.?(\/|$)/.test(path) && !/^[A-Za-z]:/.test(path);
  }

  // src/core/fsinstall.js
  async function dirFor(root, parts, create) {
    let dir = root;
    for (const part of parts) dir = await dir.getDirectoryHandle(part, { create });
    return dir;
  }
  async function readText(root, path) {
    const parts = path.split("/");
    const dir = await dirFor(root, parts.slice(0, -1), false);
    const file = await (await dir.getFileHandle(parts.at(-1))).getFile();
    return file.text();
  }
  async function checkFolder(handle, current2) {
    if (!handle || handle.kind !== "directory") return { ok: false, reason: "\u042D\u0442\u043E \u043D\u0435 \u043F\u0430\u043F\u043A\u0430" };
    let manifest;
    try {
      manifest = JSON.parse(await readText(handle, "manifest.json"));
    } catch {
      return { ok: false, reason: "\u0412 \u0432\u044B\u0431\u0440\u0430\u043D\u043D\u043E\u0439 \u043F\u0430\u043F\u043A\u0435 \u043D\u0435\u0442 manifest.json. \u041D\u0443\u0436\u043D\u0430 \u043F\u0430\u043F\u043A\u0430, \u043A\u043E\u0442\u043E\u0440\u0443\u044E \u0432\u044B \u0437\u0430\u0433\u0440\u0443\u0436\u0430\u043B\u0438 \u0432 chrome://extensions (\u0442\u0430, \u0433\u0434\u0435 \u043B\u0435\u0436\u0430\u0442 manifest.json \u0438 background.js)." };
    }
    if (manifest.name !== current2.name) return { ok: false, reason: "\u0412 \u044D\u0442\u043E\u0439 \u043F\u0430\u043F\u043A\u0435 \u043B\u0435\u0436\u0438\u0442 \u0434\u0440\u0443\u0433\u043E\u0435 \u0440\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u0438\u0435." };
    if (manifest.version !== current2.version) return { ok: false, reason: `\u0412 \u044D\u0442\u043E\u0439 \u043F\u0430\u043F\u043A\u0435 \u0432\u0435\u0440\u0441\u0438\u044F ${manifest.version}, \u0430 \u0443\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D\u0430 ${current2.version}: \u044D\u0442\u043E \u043D\u0435 \u0442\u0430 \u043F\u0430\u043F\u043A\u0430, \u0438\u0437 \u043A\u043E\u0442\u043E\u0440\u043E\u0439 \u0437\u0430\u0433\u0440\u0443\u0436\u0435\u043D\u043E \u0440\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u0438\u0435.` };
    return { ok: true };
  }
  async function installFiles(handle, files) {
    const ordered = [...files].sort((a, b) => (a.path === "manifest.json") - (b.path === "manifest.json"));
    for (const { path, bytes } of ordered) {
      if (!safePath(path)) throw new Error(`\u041D\u0435\u0434\u043E\u043F\u0443\u0441\u0442\u0438\u043C\u044B\u0439 \u043F\u0443\u0442\u044C: ${path.slice(0, 60)}`);
      const parts = path.split("/");
      const dir = await dirFor(handle, parts.slice(0, -1), true);
      const file = await dir.getFileHandle(parts.at(-1), { create: true });
      const writable = await file.createWritable();
      try {
        await writable.write(bytes);
      } finally {
        await writable.close();
      }
    }
    return ordered.length;
  }

  // src/core/updatestore.js
  var DB = "fck-selfupdate";
  var STORE = "kv";
  function open() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function run(mode, fn) {
    const db = await open();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const request = fn(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(request ? request.result : void 0);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }
  var get = (key) => run("readonly", (s) => s.get(key));
  var put = (key, value) => run("readwrite", (s) => s.put(value, key));
  var del = (key) => run("readwrite", (s) => s.delete(key));
  var getStaged = () => get("staged");
  var clearStaged = () => del("staged");
  var getFolder = () => get("folder");
  var putFolder = (handle) => put("folder", handle);
  var getReportFolder = () => get("report_folder");
  var putReportFolder = (handle) => put("report_folder", handle);
  var clearReportFolder = () => del("report_folder");

  // src/core/update.js
  function compareVersions(a, b) {
    const parse = (v) => typeof v === "string" && /^\d+(?:\.\d+){0,3}$/.test(v.trim()) ? v.trim().split(".").map(Number) : [0];
    const x = parse(a);
    const y = parse(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      const d = (x[i] || 0) - (y[i] || 0);
      if (d) return d;
    }
    return 0;
  }

  // src/background/selfupdate.js
  var MAX_ZIP = 20 * 1024 * 1024;
  var getMeta = async () => (await chrome.storage.local.get("selfupdate_meta")).selfupdate_meta || {};
  var setMeta = async (patch) => chrome.storage.local.set({ selfupdate_meta: { ...await getMeta(), ...patch } });
  async function showBadge(on) {
    try {
      await chrome.action.setBadgeText({ text: on ? "\u2191" : "" });
      if (on) await chrome.action.setBadgeBackgroundColor({ color: "#5557ee" });
    } catch {
    }
  }
  async function applyStaged({ ask = false, folder } = {}) {
    const current2 = chrome.runtime.getManifest();
    const staged = await getStaged();
    if (!staged) return { ok: false, error: "\u041E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u0438\u0435 \u0435\u0449\u0451 \u043D\u0435 \u0441\u043A\u0430\u0447\u0430\u043D\u043E" };
    if (compareVersions(staged.version, current2.version) <= 0) {
      await clearStaged();
      return { ok: false, error: "\u0423\u0436\u0435 \u0443\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D\u0430 \u044D\u0442\u0430 \u0432\u0435\u0440\u0441\u0438\u044F" };
    }
    const handle = folder || await getFolder();
    if (!handle) return { ok: false, need: "folder" };
    const opts = { mode: "readwrite" };
    if (await handle.queryPermission(opts) !== "granted") {
      if (!ask || await handle.requestPermission(opts) !== "granted") return { ok: false, need: "permission" };
    }
    const check = await checkFolder(handle, current2);
    if (!check.ok) return { ok: false, need: "folder", error: check.reason };
    try {
      await installFiles(handle, staged.files);
    } catch (error) {
      return { ok: false, error: `\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0437\u0430\u043F\u0438\u0441\u0430\u0442\u044C \u0444\u0430\u0439\u043B\u044B: ${String(error && error.message || error)}` };
    }
    await clearStaged();
    await setMeta({ installedVersion: staged.version, available: false, error: "" });
    await showBadge(false);
    return { ok: true, version: staged.version };
  }

  // src/update/update.js
  var $ = (id) => document.getElementById(id);
  var current = chrome.runtime.getManifest();
  function say(text, kind = "") {
    $("status").textContent = text;
    $("status").className = "hint " + kind;
  }
  function showNotes(meta) {
    const box = $("notes");
    box.textContent = "";
    const notes = Array.isArray(meta.notes) ? meta.notes : [];
    if (!meta.available) {
      box.textContent = meta.latest ? "\u0423\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D\u0430 \u043F\u043E\u0441\u043B\u0435\u0434\u043D\u044F\u044F \u0432\u0435\u0440\u0441\u0438\u044F." : "\u041E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u0438\u0435 \u0435\u0449\u0451 \u043D\u0435 \u043F\u0440\u043E\u0432\u0435\u0440\u044F\u043B\u043E\u0441\u044C.";
      return;
    }
    if (!notes.length) box.textContent = "\u0421\u043F\u0438\u0441\u043E\u043A \u0438\u0437\u043C\u0435\u043D\u0435\u043D\u0438\u0439 \u043D\u0435 \u043F\u0440\u0438\u043B\u043E\u0436\u0435\u043D.";
    for (const section of notes) {
      const h = document.createElement("b");
      h.textContent = `\u0412\u0435\u0440\u0441\u0438\u044F ${section.version}${section.date ? ` \xB7 ${section.date}` : ""}`;
      const ul = document.createElement("ul");
      for (const line of section.lines) {
        const li = document.createElement("li");
        li.textContent = line;
        ul.append(li);
      }
      box.append(h, ul);
    }
  }
  async function install(folder, { ask }) {
    say("\u0423\u0441\u0442\u0430\u043D\u0430\u0432\u043B\u0438\u0432\u0430\u044E\u2026");
    const result = await applyStaged({ ask, folder });
    if (result.ok) {
      say(`\u0412\u0435\u0440\u0441\u0438\u044F ${result.version} \u0443\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D\u0430. \u0420\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u0438\u0435 \u0441\u0435\u0439\u0447\u0430\u0441 \u043F\u0435\u0440\u0435\u0437\u0430\u043F\u0443\u0441\u0442\u0438\u0442\u0441\u044F; \u043E\u0431\u043D\u043E\u0432\u0438\u0442\u0435 \u0432\u043A\u043B\u0430\u0434\u043A\u0443 \u0412\u041A.`, "ok");
      $("pick").hidden = true;
      $("grant").hidden = true;
      if (true) setTimeout(() => chrome.runtime.reload(), 800);
      return;
    }
    if (result.need === "permission") {
      $("grant").hidden = false;
      return say("\u0411\u0440\u0430\u0443\u0437\u0435\u0440 \u043F\u0440\u043E\u0441\u0438\u0442 \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0434\u0438\u0442\u044C \u0434\u043E\u0441\u0442\u0443\u043F \u043A \u043F\u0430\u043F\u043A\u0435. \u041D\u0430\u0436\u043C\u0438\u0442\u0435 \xAB\u0420\u0430\u0437\u0440\u0435\u0448\u0438\u0442\u044C \u0437\u0430\u043F\u0438\u0441\u044C\u2026\xBB.", "err");
    }
    say(result.error || "\u0421\u043D\u0430\u0447\u0430\u043B\u0430 \u0432\u044B\u0431\u0435\u0440\u0438\u0442\u0435 \u043F\u0430\u043F\u043A\u0443 \u0440\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u0438\u044F.", "err");
  }
  async function initReportFolder() {
    document.title = "\u041F\u0430\u043F\u043A\u0430 \u0434\u043B\u044F \u043E\u0442\u0447\u0451\u0442\u043E\u0432 \u2014 FckCensor VK";
    const h1 = document.querySelector("h1");
    if (h1) h1.textContent = "\u041F\u0430\u043F\u043A\u0430 \u0434\u043B\u044F \u043E\u0442\u0447\u0451\u0442\u043E\u0432";
    const notesCard = $("notes")?.closest("section");
    if (notesCard) notesCard.setAttribute("hidden", "");
    const pickCard = $("pick")?.closest("section");
    const pickHeading = pickCard?.querySelector("h2");
    if (pickHeading) pickHeading.textContent = "\u0421\u043E\u0445\u0440\u0430\u043D\u0435\u043D\u0438\u0435 \u043E\u0442\u0447\u0451\u0442\u043E\u0432";
    $("explain").textContent = "\u0412\u044B\u0431\u0435\u0440\u0438\u0442\u0435 \u043F\u0430\u043F\u043A\u0443 \u043E\u0434\u0438\u043D \u0440\u0430\u0437 \u2014 \u043F\u043E\u0441\u043B\u0435 \u044D\u0442\u043E\u0433\u043E \u043A\u043D\u043E\u043F\u043A\u0430 \xAB\u0421\u043A\u0430\u0447\u0430\u0442\u044C \u043E\u0442\u0447\u0451\u0442 (.txt)\xBB \u0432 \u0440\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u0438\u0438 \u0431\u0443\u0434\u0435\u0442 \u0441\u043E\u0445\u0440\u0430\u043D\u044F\u0442\u044C .txt-\u0444\u0430\u0439\u043B\u044B \u043F\u0440\u044F\u043C\u043E \u0442\u0443\u0434\u0430.";
    $("pick").textContent = "\u0412\u044B\u0431\u0440\u0430\u0442\u044C \u043F\u0430\u043F\u043A\u0443 \u0434\u043B\u044F \u043E\u0442\u0447\u0451\u0442\u043E\u0432";
    $("grant").textContent = "\u0421\u0431\u0440\u043E\u0441\u0438\u0442\u044C \u043F\u0430\u043F\u043A\u0443 (\u0441\u043A\u0430\u0447\u0438\u0432\u0430\u0442\u044C \u0432 \xAB\u0417\u0430\u0433\u0440\u0443\u0437\u043A\u0438\xBB)";
    const refresh = async () => {
      const folder = await getReportFolder().catch(() => null);
      if (folder) {
        $("versions").textContent = `\u041F\u0430\u043F\u043A\u0430: \xAB${folder.name}\xBB`;
        await chrome.storage.local.set({ report_folder_name: folder.name });
        $("grant").hidden = false;
        const perm = await folder.queryPermission?.({ mode: "readwrite" }).catch(() => "prompt");
        if (perm === "granted") {
          say(`\u041E\u0442\u0447\u0451\u0442\u044B \u0441\u043E\u0445\u0440\u0430\u043D\u044F\u044E\u0442\u0441\u044F \u043F\u0440\u044F\u043C\u043E \u0432 \xAB${folder.name}\xBB.`, "ok");
        } else {
          say(`\u0411\u0440\u0430\u0443\u0437\u0435\u0440 \u043F\u0440\u043E\u0441\u0438\u0442 \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0434\u0438\u0442\u044C \u0434\u043E\u0441\u0442\u0443\u043F \u043A \u043F\u0430\u043F\u043A\u0435 \xAB${folder.name}\xBB. \u041D\u0430\u0436\u043C\u0438\u0442\u0435 \xAB\u0412\u044B\u0431\u0440\u0430\u0442\u044C \u043F\u0430\u043F\u043A\u0443 \u0434\u043B\u044F \u043E\u0442\u0447\u0451\u0442\u043E\u0432\xBB, \u0447\u0442\u043E\u0431\u044B \u0432\u044B\u0434\u0430\u0442\u044C \u0440\u0430\u0437\u0440\u0435\u0448\u0435\u043D\u0438\u0435.`);
        }
      } else {
        $("versions").textContent = "\u041D\u0435 \u0432\u044B\u0431\u0440\u0430\u043D\u0430 (\u043E\u0431\u044B\u0447\u043D\u044B\u0435 \xAB\u0417\u0430\u0433\u0440\u0443\u0437\u043A\u0438\xBB)";
        await chrome.storage.local.remove("report_folder_name");
        $("grant").hidden = true;
      }
    };
    $("pick").addEventListener("click", async () => {
      let folder;
      try {
        folder = await showDirectoryPicker({ id: "fck-reports", mode: "readwrite" });
      } catch (error) {
        return say(error && error.name === "AbortError" ? "\u041F\u0430\u043F\u043A\u0430 \u043D\u0435 \u0432\u044B\u0431\u0440\u0430\u043D\u0430." : `\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u043E\u0442\u043A\u0440\u044B\u0442\u044C \u0432\u044B\u0431\u043E\u0440 \u043F\u0430\u043F\u043A\u0438: ${error.message}`, "err");
      }
      try {
        let perm = await folder.queryPermission?.({ mode: "readwrite" });
        if (perm !== "granted" && typeof folder.requestPermission === "function") {
          perm = await folder.requestPermission({ mode: "readwrite" });
        }
        if (perm && perm !== "granted") return say("\u0411\u0435\u0437 \u0440\u0430\u0437\u0440\u0435\u0448\u0435\u043D\u0438\u044F \u043D\u0430 \u0437\u0430\u043F\u0438\u0441\u044C \u0441\u043E\u0445\u0440\u0430\u043D\u044F\u0442\u044C \u043E\u0442\u0447\u0451\u0442\u044B \u0432 \u044D\u0442\u0443 \u043F\u0430\u043F\u043A\u0443 \u043D\u0435 \u043F\u043E\u043B\u0443\u0447\u0438\u0442\u0441\u044F.", "err");
      } catch {
      }
      await putReportFolder(folder);
      await chrome.storage.local.set({ report_folder_name: folder.name });
      await refresh();
      say(`\u041F\u0430\u043F\u043A\u0430 \xAB${folder.name}\xBB \u0441\u043E\u0445\u0440\u0430\u043D\u0435\u043D\u0430! \u0422\u0435\u043F\u0435\u0440\u044C \u043E\u0442\u0447\u0451\u0442\u044B \u0431\u0443\u0434\u0443\u0442 \u0441\u043E\u0445\u0440\u0430\u043D\u044F\u0442\u044C\u0441\u044F \u043F\u0440\u044F\u043C\u043E \u0442\u0443\u0434\u0430. \u042D\u0442\u0443 \u0432\u043A\u043B\u0430\u0434\u043A\u0443 \u043C\u043E\u0436\u043D\u043E \u0437\u0430\u043A\u0440\u044B\u0442\u044C.`, "ok");
    });
    $("grant").addEventListener("click", async () => {
      await clearReportFolder();
      await chrome.storage.local.remove("report_folder_name");
      await refresh();
      say("\u041F\u0430\u043F\u043A\u0430 \u0441\u0431\u0440\u043E\u0448\u0435\u043D\u0430: \u043E\u0442\u0447\u0451\u0442\u044B \u0441\u043D\u043E\u0432\u0430 \u0431\u0443\u0434\u0443\u0442 \u0441\u043A\u0430\u0447\u0438\u0432\u0430\u0442\u044C\u0441\u044F \u0432 \u043E\u0431\u044B\u0447\u043D\u044B\u0435 \xAB\u0417\u0430\u0433\u0440\u0443\u0437\u043A\u0438\xBB.");
    });
    await refresh();
  }
  async function init() {
    if (new URLSearchParams(location.search).get("mode") === "report-folder") return initReportFolder();
    const { selfupdate_meta: meta = {} } = await chrome.storage.local.get("selfupdate_meta");
    $("versions").textContent = meta.available ? `\u0443\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D\u0430 ${current.version} \u2192 \u0434\u043E\u0441\u0442\u0443\u043F\u043D\u0430 ${meta.latest}` : `\u0443\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D\u0430 ${current.version}`;
    showNotes(meta);
    if (!meta.available) {
      $("pick").disabled = true;
      return say("\u041D\u0435\u0447\u0435\u0433\u043E \u0443\u0441\u0442\u0430\u043D\u0430\u0432\u043B\u0438\u0432\u0430\u0442\u044C.");
    }
    const checked = await chrome.runtime.sendMessage({ type: "fck:selfupdate-check" });
    if (checked && checked.ok === false) return say(`\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0441\u043A\u0430\u0447\u0430\u0442\u044C \u043E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u0438\u0435: ${checked.error}`, "err");
    $("pick").addEventListener("click", async () => {
      let folder;
      try {
        folder = await showDirectoryPicker({ id: "fck-extension", mode: "readwrite" });
      } catch (error) {
        return say(error && error.name === "AbortError" ? "\u041F\u0430\u043F\u043A\u0430 \u043D\u0435 \u0432\u044B\u0431\u0440\u0430\u043D\u0430." : `\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u043E\u0442\u043A\u0440\u044B\u0442\u044C \u0432\u044B\u0431\u043E\u0440 \u043F\u0430\u043F\u043A\u0438: ${error.message}`, "err");
      }
      const check = await checkFolder(folder, current);
      if (!check.ok) return say(check.reason, "err");
      await putFolder(folder);
      await install(folder, { ask: true });
    });
    $("grant").addEventListener("click", async () => {
      const folder = await getFolder();
      if (!folder) return say("\u0421\u043D\u0430\u0447\u0430\u043B\u0430 \u0432\u044B\u0431\u0435\u0440\u0438\u0442\u0435 \u043F\u0430\u043F\u043A\u0443 \u0440\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u0438\u044F.", "err");
      await install(folder, { ask: true });
    });
    const saved = await getFolder();
    if (saved) {
      say("\u041F\u0430\u043F\u043A\u0430 \u0443\u0436\u0435 \u0432\u044B\u0431\u0440\u0430\u043D\u0430 \u0440\u0430\u043D\u044C\u0448\u0435. \u0415\u0441\u043B\u0438 \u0431\u0440\u0430\u0443\u0437\u0435\u0440 \u043F\u043E\u043F\u0440\u043E\u0441\u0438\u0442 \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u0438\u0435, \u043D\u0430\u0436\u043C\u0438\u0442\u0435 \xAB\u0420\u0430\u0437\u0440\u0435\u0448\u0438\u0442\u044C \u0437\u0430\u043F\u0438\u0441\u044C\u2026\xBB.");
      $("grant").hidden = false;
    }
  }
  init();
})();
