(() => {
  // src/core/ids.js
  var KEY_RE = /^-?\d{1,20}_\d{1,20}$/;
  function isTrackKey(value) {
    return typeof value === "string" && KEY_RE.test(value);
  }
  var REF_RE = /(-?\d{1,20})_(\d{1,20})/;
  function parseTrackRef(input) {
    if (typeof input !== "string") return null;
    const m = REF_RE.exec(input.trim());
    return m ? `${m[1]}_${m[2]}` : null;
  }

  // src/core/mark.js
  var MARK = " \u21C4";
  function unmarked(title) {
    return typeof title === "string" && title.endsWith(MARK) ? title.slice(0, -MARK.length) : title;
  }

  // src/core/audio-item.js
  var DEFAULT_INDEX = Object.freeze({ id: 0, owner: 1, url: 2, title: 3, artist: 4, duration: 5, covers: 14, subtitle: 16 });

  // src/core/text.js
  var ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ESC[c]);
  }
  var NAMED = { quot: '"', amp: "&", lt: "<", gt: ">", apos: "'" };
  function decodeEntities(s) {
    if (s.indexOf("&") === -1) return s;
    return s.replace(/&(?:(quot|amp|lt|gt|apos)|#(\d{1,7})|#x([0-9a-fA-F]{1,6}));/g, (m, name, dec, hex) => {
      if (name) return NAMED[name];
      const cp = dec ? Number(dec) : parseInt(hex, 16);
      return cp > 1114111 ? m : String.fromCodePoint(cp);
    });
  }
  var CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]/g;
  function cleanText(s) {
    return String(s).replace(CONTROL, "").trim();
  }

  // src/core/list.js
  var LIMITS = Object.freeze({ maxEntries: 2e5, text: 512, url: 2048, covers: 8, maxDuration: 86400 });
  function safeUrl(value, { allowBlob = false } = {}) {
    if (typeof value !== "string" || value.length > LIMITS.url) return null;
    let u;
    try {
      u = new URL(value);
    } catch {
      return null;
    }
    if (u.username || u.password) return null;
    if (u.protocol === "https:") return u.href;
    if (allowBlob && u.protocol === "blob:") return u.href;
    return null;
  }
  function sanitizePatch(raw, { local: local2 = false, allowBlob = false } = {}) {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
    const out = {};
    for (const field of ["title", "artist", "subtitle"]) {
      if (typeof raw[field] === "string") {
        const text = cleanText(raw[field]);
        if (text.length > 0 && text.length <= LIMITS.text) out[field] = text;
      }
    }
    const coverList = Array.isArray(raw.covers) ? raw.covers : typeof raw.cover === "string" ? [raw.cover] : null;
    if (coverList) {
      const covers = coverList.slice(0, LIMITS.covers).map((c) => safeUrl(c)).filter(Boolean);
      if (covers.length) out.covers = covers;
    }
    if (raw.url !== void 0) {
      const url = safeUrl(raw.url, { allowBlob });
      if (url) out.url = url;
    }
    if (Number.isInteger(raw.durationSec) && raw.durationSec > 0 && raw.durationSec <= LIMITS.maxDuration) out.durationSec = raw.durationSec;
    if (local2 && raw.ignoreRemote === true) out.ignoreRemote = true;
    return Object.keys(out).length ? out : null;
  }

  // src/core/library.js
  var SAVED_STORAGE_KEY = "saved_tracks";
  var SAVED_LS_KEY = "fckcensor_vk_saved_v1";
  var MAX_SAVED_TRACKS = 2e3;
  var SYNTH_ID_MIN = 9e8;
  var SYNTH_ID_MAX = 999999999;
  function isSynthTrackId(id) {
    const n = Number(id);
    return Number.isInteger(n) && n >= SYNTH_ID_MIN && n <= SYNTH_ID_MAX;
  }
  function sanitizeSavedTrack(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const id = Number(raw.id);
    if (!isSynthTrackId(id)) return null;
    const url = safeUrl(raw.url);
    if (!url) return null;
    const title = typeof raw.title === "string" ? cleanText(unmarked(raw.title)).slice(0, 300) : "";
    const artist = typeof raw.artist === "string" ? cleanText(raw.artist).slice(0, 300) : "";
    if (!title || !artist) return null;
    const durationNum = Number(raw.duration);
    const duration = Number.isFinite(durationNum) && durationNum > 0 && durationNum <= 86400 ? Math.round(durationNum) : 0;
    const cover = typeof raw.cover === "string" ? safeUrl(raw.cover) || "" : "";
    const album = typeof raw.album === "string" ? cleanText(raw.album).slice(0, 300) : "";
    const main_artists = Array.isArray(raw.main_artists) ? raw.main_artists.filter((a) => a && typeof a === "object" && typeof a.name === "string" && a.name.trim()).slice(0, 8).map((a) => {
      const out = { id: String(a.id ?? "").slice(0, 80), name: cleanText(a.name).slice(0, 200) };
      if (typeof a.domain === "string" && a.domain) out.domain = a.domain.slice(0, 80);
      return out;
    }) : [];
    const addedRaw = Number(raw.addedAt);
    const addedAt = Number.isFinite(addedRaw) && addedRaw > 0 ? Math.floor(addedRaw) : Date.now();
    return { id, title, artist, duration, url, cover, album, main_artists, addedAt };
  }
  function normalizeSavedStore(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { v: 1, updatedAt: 0, userId: 0, tracks: [] };
    const list = Array.isArray(raw.tracks) ? raw.tracks : [];
    const seen2 = /* @__PURE__ */ new Set();
    const tracks = [];
    for (const item of list) {
      if (tracks.length >= MAX_SAVED_TRACKS) break;
      const clean = sanitizeSavedTrack(item);
      if (!clean || seen2.has(clean.id)) continue;
      seen2.add(clean.id);
      tracks.push(clean);
    }
    const upd = Number(raw.updatedAt);
    const updatedAt = Number.isFinite(upd) && upd > 0 ? Math.floor(upd) : 0;
    const uid = Number(raw.userId);
    const userId = Number.isInteger(uid) && uid > 0 ? uid : 0;
    return { v: 1, updatedAt, userId, tracks };
  }
  function reconcileSavedStores(extRaw, lsRaw) {
    const ext = normalizeSavedStore(extRaw);
    const ls = normalizeSavedStore(lsRaw);
    if (ext.updatedAt === 0 && ls.updatedAt === 0) {
      if (ext.userId && !ls.userId) return { data: ext, writeExt: false, writeLs: true };
      if (ls.userId && !ext.userId) return { data: ls, writeExt: true, writeLs: false };
      return { data: ext, writeExt: false, writeLs: false };
    }
    if (ext.updatedAt === 0 && ls.updatedAt > 0) {
      return { data: ls, writeExt: true, writeLs: false };
    }
    if (ls.updatedAt === 0 && ext.updatedAt > 0) {
      return { data: ext, writeExt: false, writeLs: true };
    }
    if (ls.updatedAt > ext.updatedAt) {
      const merged = !ls.userId && ext.userId ? { ...ls, userId: ext.userId } : ls;
      return { data: merged, writeExt: true, writeLs: merged.userId !== ls.userId };
    }
    if (ext.updatedAt > ls.updatedAt) {
      const merged = !ext.userId && ls.userId ? { ...ext, userId: ls.userId } : ext;
      return { data: merged, writeExt: merged.userId !== ext.userId, writeLs: true };
    }
    if (!ext.userId && ls.userId) return { data: { ...ext, userId: ls.userId }, writeExt: true, writeLs: false };
    if (!ls.userId && ext.userId) return { data: ext, writeExt: false, writeLs: true };
    return { data: ext, writeExt: false, writeLs: false };
  }
  function applySavedUpdate(currentRaw, incomingRaw) {
    const cur = normalizeSavedStore(currentRaw);
    const inc = normalizeSavedStore(incomingRaw);
    if (inc.updatedAt === 0 && cur.updatedAt > 0) {
      if (inc.userId > 0 && inc.userId !== cur.userId) {
        return { data: normalizeSavedStore({ ...cur, userId: inc.userId }), changed: true };
      }
      return { data: cur, changed: false };
    }
    if (inc.updatedAt >= cur.updatedAt) {
      const merged = !inc.userId && cur.userId ? normalizeSavedStore({ ...inc, userId: cur.userId }) : inc;
      return { data: merged, changed: true };
    }
    return { data: cur, changed: false };
  }

  // src/core/covers.js
  var PROXY_COVER_HOSTS = /* @__PURE__ */ new Set(["avatars.yandex.net", "music-avatars.music.yandex.net"]);
  function isProxyCoverUrl(url) {
    if (typeof url !== "string" || !url || url.length > 2048) return false;
    try {
      const u = new URL(url);
      if (u.protocol !== "https:" || u.username || u.password) return false;
      const host = u.hostname.toLowerCase();
      if (PROXY_COVER_HOSTS.has(host)) return true;
      if (host === "raw.githubusercontent.com" && u.pathname.includes("/covers/")) return true;
      return false;
    } catch {
      return false;
    }
  }

  // src/core/store.js
  var TEXT_FIELDS = ["title", "artist", "subtitle"];
  var SpoofStore = class {
    #remote = /* @__PURE__ */ new Map();
    #local = /* @__PURE__ */ new Map();
    #cache = /* @__PURE__ */ new Map();
    #lite = false;
    get remoteSize() {
      return this.#remote.size;
    }
    get localSize() {
      return this.#local.size;
    }
    get lite() {
      return this.#lite;
    }
    /** Lite mode keeps only the audio replacement (url, durationSec) and drops text/cover overrides. */
    setLite(value) {
      value = !!value;
      if (value !== this.#lite) {
        this.#lite = value;
        this.#cache.clear();
      }
    }
    setRemote(entries) {
      this.#remote = entries instanceof Map ? entries : new Map(entries);
      this.#cache.clear();
    }
    setLocal(entries) {
      this.#local = entries instanceof Map ? entries : new Map(entries);
      this.#cache.clear();
    }
    upsertLocal(key, patch) {
      this.#local.set(key, patch);
      this.#cache.delete(key);
    }
    removeLocal(key) {
      this.#local.delete(key);
      this.#cache.delete(key);
    }
    getLocal(key) {
      return this.#local.get(key) ?? null;
    }
    getRemote(key) {
      return this.#remote.get(key) ?? null;
    }
    localEntries() {
      return this.#local.entries();
    }
    /** Resolved override for a track, or null. */
    get(key) {
      if (this.#cache.has(key)) return this.#cache.get(key);
      const local2 = this.#local.get(key);
      const remote = local2?.ignoreRemote ? void 0 : this.#remote.get(key);
      let merged = null;
      if (local2 || remote) {
        const { ignoreRemote: _ignored, ...localFields } = local2 || {};
        merged = { ...remote, ...localFields };
        if (this.#lite) {
          const kept = {};
          if (merged.url !== void 0) kept.url = merged.url;
          if (merged.durationSec !== void 0) kept.durationSec = merged.durationSec;
          merged = kept;
        }
        if (Object.keys(merged).length === 0) merged = null;
      }
      this.#cache.set(key, merged);
      return merged;
    }
    *keys() {
      yield* this.#local.keys();
      for (const key of this.#remote.keys()) if (!this.#local.has(key)) yield key;
    }
    /** Patch in the form the page-side hooks apply directly (text already escaped when requested). */
    pagePatch(key, { escapeText = true } = {}) {
      const merged = this.get(key);
      if (!merged) return null;
      if (!escapeText) return merged;
      const out = { ...merged };
      for (const f of TEXT_FIELDS) if (typeof out[f] === "string") out[f] = escapeHtml(out[f]);
      return out;
    }
    /** Everything, as [key, pagePatch][] for pushing into the page. */
    exportForPage(opts) {
      const out = [];
      for (const key of this.keys()) {
        const patch = this.pagePatch(key, opts);
        if (patch) out.push([key, patch]);
      }
      return out;
    }
  };

  // src/core/protocol.js
  var EVT_TO_PAGE = "fckcensor-vk:to-page";
  var EVT_TO_EXT = "fckcensor-vk:to-ext";
  function emit(target, name, message) {
    target.dispatchEvent(new CustomEvent(name, { detail: JSON.stringify(message) }));
  }
  function listen(target, name, callback) {
    const handler = (event) => {
      let message;
      try {
        message = JSON.parse(event.detail);
      } catch {
        return;
      }
      if (message && typeof message.t === "string") callback(message);
    };
    target.addEventListener(name, handler);
    return () => target.removeEventListener(name, handler);
  }

  // src/core/settings.js
  var DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    lite: false,
    // lite mode: only audio replacement, no text/cover overrides
    verbose: false,
    // messages in the console of the VK tab (no switch in the popup; the report is always as detailed as it can be)
    listUrl: "https://raw.githubusercontent.com/fcensor-data/FkCensorData/refs/heads/main/list_v2.json",
    // community list of FckCensor (see src/core/list.js for the formats); empty = own replacements only
    refreshHours: 6,
    nameMatch: true,
    // recognise tracks of FckCensor-style lists by artist + title
    markReplaced: true,
    // a sign after the title of replaced tracks
    insertTracks: true,
    // add the list's tracks that VK does not show to an artist's track list
    yandexToken: "",
    // optional OAuth token for api.music.yandex.net, only needed when anonymous requests are refused
    adapter: Object.freeze({
      escapeText: true,
      // legacy VK renders titles with innerHTML, so overrides are HTML-escaped
      jsonPattern: "audio|music|al_|catalog|playlist|mix|batch\\.call|lyric",
      // only responses whose URL matches are parsed as JSON (batch.call carries the track lists of albums and VK Mix)
      index: {}
      // overrides for positions in VK's audio item array, e.g. {"title": 3}
    })
  });
  var OLD_DEFAULT_PATTERNS = /* @__PURE__ */ new Set(["audio|music|al_", "audio|music|al_|catalog|playlist|mix", "audio|music|al_|catalog|playlist|mix|batch\\.call"]);
  var INDEX_KEYS = Object.keys(DEFAULT_INDEX);
  function cleanToken(raw) {
    if (typeof raw !== "string") return "";
    let t = raw.trim();
    const fromUrl = t.match(/access_token=([^&\s"'#]+)/i);
    if (fromUrl) t = fromUrl[1];
    try {
      t = decodeURIComponent(t);
    } catch {
    }
    t = t.replace(/^["'`\s]+|["'`\s]+$/g, "").replace(/^(?:oauth|bearer)\s+/i, "").trim();
    return /^[\w.~+\-]{1,300}$/.test(t) ? t : "";
  }
  function normalizeSettings(raw) {
    const r = raw && typeof raw === "object" ? raw : {};
    const a = r.adapter && typeof r.adapter === "object" ? r.adapter : {};
    const index = {};
    if (a.index && typeof a.index === "object") {
      for (const k of INDEX_KEYS) if (Number.isInteger(a.index[k]) && a.index[k] >= 0 && a.index[k] <= 60) index[k] = a.index[k];
    }
    const hours = Number(r.refreshHours);
    return {
      enabled: r.enabled !== false,
      lite: r.lite === true,
      verbose: r.verbose === true,
      listUrl: typeof r.listUrl === "string" ? r.listUrl ? safeUrl(r.listUrl) || "" : "" : DEFAULT_SETTINGS.listUrl,
      nameMatch: r.nameMatch !== false,
      markReplaced: r.markReplaced !== false,
      insertTracks: r.insertTracks !== false,
      yandexToken: cleanToken(r.yandexToken),
      refreshHours: Number.isFinite(hours) ? Math.min(168, Math.max(1, Math.round(hours))) : DEFAULT_SETTINGS.refreshHours,
      adapter: {
        escapeText: a.escapeText !== false,
        jsonPattern: validPattern(a.jsonPattern) && !OLD_DEFAULT_PATTERNS.has(a.jsonPattern) ? a.jsonPattern : DEFAULT_SETTINGS.adapter.jsonPattern,
        index
      }
    };
  }
  function validPattern(p) {
    if (typeof p !== "string" || p.length === 0 || p.length > 200) return false;
    try {
      new RegExp(p, "i");
      return true;
    } catch {
      return false;
    }
  }
  var effectiveIndex = (settings2) => ({ ...DEFAULT_INDEX, ...settings2.adapter.index });
  function pageConfig(settings2) {
    return { enabled: settings2.enabled, debug: true, verbose: settings2.verbose, insert: settings2.insertTracks, mark: settings2.markReplaced, ix: effectiveIndex(settings2), jsonPattern: settings2.adapter.jsonPattern };
  }

  // src/content/db.js
  var DB_NAME = "fckcensor-vk";
  var STORE = "tracks";
  function openDb() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: "key" });
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => request.result.close();
        resolve(request.result);
      };
      request.onerror = () => reject(request.error);
    });
  }
  function run(db, mode, action) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      let result;
      const request = action(tx.objectStore(STORE));
      if (request) request.onsuccess = () => result = request.result;
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted"));
    });
  }
  async function openLocalDb() {
    const db = await openDb();
    return {
      all: () => run(db, "readonly", (s) => s.getAll()),
      put: (record) => run(db, "readwrite", (s) => s.put(record)),
      remove: (key) => run(db, "readwrite", (s) => s.delete(key)),
      clear: () => run(db, "readwrite", (s) => s.clear())
    };
  }

  // src/content/local.js
  var MAX_AUDIO_BYTES = 200 * 1024 * 1024;
  function createLocal({ db, store: store2, push }) {
    const blobUrls = /* @__PURE__ */ new Map();
    const records = /* @__PURE__ */ new Map();
    function runtimePatch(record) {
      const patch = { ...record.patch };
      if (record.audio) {
        const old = blobUrls.get(record.key);
        if (old) URL.revokeObjectURL(old);
        const url = URL.createObjectURL(record.audio.blob);
        blobUrls.set(record.key, url);
        patch.url = url;
      }
      return patch;
    }
    function apply(record) {
      records.set(record.key, record);
      store2.upsertLocal(record.key, runtimePatch(record));
    }
    function drop(key) {
      records.delete(key);
      const url = blobUrls.get(key);
      if (url) URL.revokeObjectURL(url);
      blobUrls.delete(key);
      store2.removeLocal(key);
    }
    return {
      async load() {
        const all = await db.all();
        for (const record of all) if (isTrackKey(record.key)) apply(record);
      },
      has: (key) => records.has(key),
      get: (key) => records.get(key) ?? null,
      list: () => [...records.values()].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),
      /**
       * @param {string} key
       * @param {object} input raw form values (title, artist, subtitle, covers, url, durationSec, ignoreRemote)
       * @param {{file?:File|null, keepAudio?:boolean}} [opts] file: new audio file; keepAudio: keep the stored file when no new one is given
       * @returns {Promise<{ok:true}|{ok:false,error:string}>}
       */
      async save(key, input, { file = null, keepAudio = false } = {}) {
        if (!isTrackKey(key)) return { ok: false, error: "\u041D\u0435\u0432\u0435\u0440\u043D\u044B\u0439 ID \u0442\u0440\u0435\u043A\u0430. \u041D\u0443\u0436\u0435\u043D \u0432\u0438\u0434 -2001_456 \u0438\u043B\u0438 \u0441\u0441\u044B\u043B\u043A\u0430 \u043D\u0430 \u0442\u0440\u0435\u043A." };
        if (file && file.size > MAX_AUDIO_BYTES) return { ok: false, error: "\u0424\u0430\u0439\u043B \u0431\u043E\u043B\u044C\u0448\u0435 200 \u041C\u0411." };
        const patch = sanitizePatch(input, { local: true });
        if (!patch) return { ok: false, error: "\u041D\u0435\u0447\u0435\u0433\u043E \u0441\u043E\u0445\u0440\u0430\u043D\u044F\u0442\u044C: \u0437\u0430\u043F\u043E\u043B\u043D\u0438\u0442\u0435 \u0445\u043E\u0442\u044F \u0431\u044B \u043E\u0434\u043D\u043E \u043F\u043E\u043B\u0435 (https-\u0441\u0441\u044B\u043B\u043A\u0438 \u0442\u043E\u043B\u044C\u043A\u043E \u0441 https://)." };
        const previous = records.get(key);
        let audio = null;
        if (file) audio = { blob: file, name: file.name || "audio", type: file.type || "audio/mpeg" };
        else if (keepAudio && previous?.audio) audio = previous.audio;
        if (audio) delete patch.url;
        const record = { key, patch, updatedAt: Date.now() };
        if (audio) record.audio = audio;
        await db.put(record);
        apply(record);
        push([key]);
        return { ok: true };
      },
      async remove(key) {
        await db.remove(key);
        drop(key);
        push([key]);
      },
      async clear() {
        const keys = [...records.keys()];
        await db.clear();
        for (const key of keys) drop(key);
        push(keys);
      },
      /** Metadata only (audio files are not exported). The output is also a valid override list. */
      exportJson() {
        const tracks = {};
        for (const record of records.values()) {
          const { ignoreRemote: _drop, ...fields } = record.patch;
          if (Object.keys(fields).length) tracks[record.key] = fields;
        }
        return { schema: 1, tracks };
      },
      async importJson(json) {
        const source = json && typeof json === "object" ? json.tracks && typeof json.tracks === "object" ? json.tracks : json : null;
        if (!source) return { imported: 0, rejected: 0 };
        let imported = 0;
        let rejected = 0;
        const keys = [];
        for (const [key, raw] of Object.entries(source)) {
          const patch = isTrackKey(key) ? sanitizePatch(raw, { local: true }) : null;
          if (!patch) {
            rejected++;
            continue;
          }
          const previous = records.get(key);
          const record = { key, patch, updatedAt: Date.now() };
          if (previous?.audio) {
            record.audio = previous.audio;
            delete record.patch.url;
          }
          await db.put(record);
          apply(record);
          keys.push(key);
          imported++;
        }
        if (keys.length) push(keys);
        return { imported, rejected };
      }
    };
  }

  // src/core/update.js
  var UPDATE_REPO = "vampirelol1/F_ckCencorVK";

  // src/core/issue.js
  var clip = (text, n) => String(text ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, n);
  function censorshipIssueUrl(t, repo = UPDATE_REPO) {
    const who = clip(t.artist, 120);
    const name = clip(t.title, 160);
    const head = [who, name].filter(Boolean).join(" \u2014 ") || t.key;
    const body = [
      "### \u0422\u0440\u0435\u043A \u0432 \u0412\u041A",
      `${head}`,
      `\u0421\u0441\u044B\u043B\u043A\u0430: https://vk.ru/audio${t.key}`,
      `ID: \`${t.key}\``,
      "",
      "### \u0427\u0442\u043E \u043D\u0435 \u0442\u0430\u043A (\u043E\u0441\u0442\u0430\u0432\u044C\u0442\u0435 \u043D\u0443\u0436\u043D\u043E\u0435)",
      "- \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u0435 \u0437\u0430\u043A\u0440\u044B\u0442\u043E \u0437\u0432\u0451\u0437\u0434\u043E\u0447\u043A\u0430\u043C\u0438",
      "- \u0437\u0432\u0443\u043A \u0441 \u0431\u043B\u044E\u0440\u043E\u043C (\u0446\u0435\u043D\u0437\u0443\u0440\u043D\u0430\u044F \u0432\u0435\u0440\u0441\u0438\u044F)",
      "- \u0442\u0440\u0435\u043A \u0441\u0435\u0440\u044B\u0439, \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D",
      "",
      "### \u041D\u043E\u0440\u043C\u0430\u043B\u044C\u043D\u0430\u044F \u0432\u0435\u0440\u0441\u0438\u044F (\u043F\u043E \u0432\u043E\u0437\u043C\u043E\u0436\u043D\u043E\u0441\u0442\u0438)",
      "\u0421\u0441\u044B\u043B\u043A\u0430 \u043D\u0430 \u0442\u0440\u0435\u043A \u0432 \u042F\u043D\u0434\u0435\u043A\u0441 \u041C\u0443\u0437\u044B\u043A\u0435 \u0438\u043B\u0438 \u043F\u0440\u044F\u043C\u0430\u044F https-\u0441\u0441\u044B\u043B\u043A\u0430 \u043D\u0430 \u0444\u0430\u0439\u043B:",
      "",
      "",
      "### \u0421\u043B\u0443\u0436\u0435\u0431\u043D\u043E\u0435",
      `\u0412\u0435\u0440\u0441\u0438\u044F \u0440\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u0438\u044F: ${clip(t.version, 20) || "?"}; \u0432 \u043E\u0431\u0449\u0435\u043C \u0441\u043F\u0438\u0441\u043A\u0435 \u0443\u0436\u0435 \u0435\u0441\u0442\u044C: ${t.inList ? "\u0434\u0430" : "\u043D\u0435\u0442"}`
    ].join("\n");
    const params = new URLSearchParams({ title: `\u0426\u0435\u043D\u0437\u0443\u0440\u0430: ${head}`.slice(0, 200), body });
    return `https://github.com/${repo}/issues/new?${params.toString()}`;
  }

  // src/content/editor.js
  var CSS = `
:host { all: initial }
* { box-sizing: border-box; font: 13px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif }
:host { --bg: #ffffff; --inset: #f4f5fb; --line: #e3e5ef; --fg: #14161f; --muted: #6a7083; --accent: #5557ee; --accent-hover: #4547d8; --accent-fg: #fff; --accent-soft: rgba(85, 87, 238, .10); --field: #f4f5fb; --danger: #d02b2b; --ok: #138a4a }
@media (prefers-color-scheme: dark) { :host { --bg: #181a25; --inset: #1f2230; --line: #2a2d3e; --fg: #eceef7; --muted: #9aa0b8; --accent: #8587ff; --accent-hover: #9c9eff; --accent-fg: #0d0e1a; --accent-soft: rgba(133, 135, 255, .14); --field: #1f2230; --danger: #ff7272; --ok: #4fcf8a } }
.panel { position: fixed; top: 16px; right: 16px; width: 430px; max-width: calc(100vw - 32px); max-height: calc(100vh - 32px); overflow: auto;
  background: var(--bg); color: var(--fg); border: 1px solid var(--line); border-radius: 16px; box-shadow: 0 18px 60px rgba(10, 12, 24, .38), 0 2px 8px rgba(10, 12, 24, .18); z-index: 2147483647 }
header { display: flex; align-items: center; justify-content: space-between; padding: 14px 16px 6px }
header b { font-size: 15px; font-weight: 700; letter-spacing: -.01em; display: inline-flex; align-items: center; gap: 8px }
header b::before { content: ""; width: 10px; height: 10px; border-radius: 3px; background: var(--accent); box-shadow: 0 0 0 4px var(--accent-soft) }
button { cursor: pointer; border: 1px solid var(--line); background: var(--bg); color: var(--fg); border-radius: 9px; padding: 7px 12px; font-weight: 600; transition: background .12s, border-color .12s }
button:hover { border-color: var(--accent) }
button.primary { background: var(--accent); color: var(--accent-fg); border-color: transparent }
button.primary:hover { background: var(--accent-hover) }
button.danger { color: var(--danger) }
button.danger:hover { border-color: var(--danger) }
button.ghost { border-color: transparent; background: transparent; color: var(--muted) }
button.ghost:hover { color: var(--fg); background: var(--inset) }
button:disabled { opacity: .5; cursor: default }
button:focus-visible, input:focus-visible, textarea:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px }
nav { display: flex; gap: 4px; margin: 6px 16px 0; padding: 3px; background: var(--inset); border-radius: 11px }
nav button { flex: 1; border: 0; border-radius: 8px; background: transparent; color: var(--muted); padding: 6px 4px; font-size: 12px; white-space: nowrap }
nav button:hover { color: var(--fg) }
nav button[aria-selected=true] { background: var(--bg); color: var(--fg); box-shadow: 0 1px 3px rgba(10, 12, 24, .16) }
section { padding: 14px 16px 16px; display: grid; gap: 10px }
label { display: grid; gap: 4px; color: var(--muted); font-size: 12px; font-weight: 600 }
input[type=text], input[type=url], input[type=number], textarea { width: 100%; padding: 8px 10px; border: 1px solid var(--line); border-radius: 9px; background: var(--field); color: var(--fg); font-weight: 400 }
input[type=text]:focus, input[type=url]:focus, input[type=number]:focus, textarea:focus { border-color: var(--accent) }
input[type=checkbox] { margin-right: 6px; accent-color: var(--accent) }
input[type=file] { color: var(--muted); font-weight: 400 }
input[type=file]::file-selector-button { cursor: pointer; margin-right: 10px; padding: 7px 12px; border: 1px solid var(--line); border-radius: 9px; background: var(--bg); color: var(--fg); font-weight: 600 }
input[type=file]::file-selector-button:hover { border-color: var(--accent) }
.row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap }
.grow { flex: 1 }
.hint { color: var(--muted); font-size: 12px }
.info { min-height: 2.8em; padding: 8px 10px; border-radius: 9px; background: var(--inset) }
.note { min-height: 1.4em }
.status { min-height: 18px; font-size: 12px } .status.err { color: var(--danger) } .status.ok { color: var(--ok) }
ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px }
li { display: flex; gap: 10px; align-items: center; justify-content: space-between; padding: 9px 11px; border: 1px solid var(--line); border-radius: 11px; background: var(--bg); transition: border-color .12s }
li:hover { border-color: var(--accent) }
li .t { min-width: 0 } li .t div { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-weight: 600 } li .t small { color: var(--muted) }
.badge { display: inline-block; padding: 1px 8px; border-radius: 999px; background: var(--accent-soft); color: var(--accent); font-size: 11px; font-weight: 600 }
`;
  function h(tag, props = {}, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === "class") el.className = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (v === true) el.setAttribute(k, "");
      else if (v !== false && v != null) el.setAttribute(k, v);
    }
    for (const c of children.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
    return el;
  }
  function audioDuration(url) {
    return new Promise((resolve) => {
      const audio = new Audio();
      const done = (value) => {
        audio.src = "";
        resolve(value);
      };
      audio.preload = "metadata";
      audio.onloadedmetadata = () => done(Number.isFinite(audio.duration) && audio.duration > 0 ? Math.round(audio.duration) : void 0);
      audio.onerror = () => done(void 0);
      setTimeout(() => done(void 0), 4e3);
      audio.src = url;
    });
  }
  function createEditor({ local: local2, store: store2, getSeen, getCurrentTrack }) {
    let host = null;
    let root = null;
    let tab = "edit";
    let draftKey = "";
    let playingTrack = null;
    let openSeq = 0;
    let flash = null;
    const close = () => {
      openSeq++;
      host?.remove();
      host = root = null;
      document.removeEventListener("keydown", onKey, true);
    };
    const onKey = (e) => {
      if (e.key === "Escape") close();
    };
    function open(key) {
      const seq = ++openSeq;
      if (key) {
        draftKey = key;
        tab = "edit";
      }
      if (!host) {
        host = document.createElement("div");
        host.id = "fckcensor-vk-editor";
        root = host.attachShadow({ mode: false ? "open" : "closed" });
        root.append(h("style", {}, CSS));
        document.documentElement.append(host);
        document.addEventListener("keydown", onKey, true);
      }
      render();
      if (!key && typeof getCurrentTrack === "function") {
        getCurrentTrack().then((cur) => {
          if (seq !== openSeq || !host || !cur?.key) return;
          playingTrack = cur;
          draftKey = cur.key;
          tab = "edit";
          render();
        });
      }
    }
    function render() {
      for (const node of [...root.childNodes]) if (node.nodeName !== "STYLE") node.remove();
      const tabs = [
        ["edit", "\u0420\u0435\u0434\u0430\u043A\u0442\u043E\u0440"],
        ["mine", `\u041C\u043E\u0438 \u043F\u043E\u0434\u043C\u0435\u043D\u044B (${local2.list().length})`],
        ["seen", `\u041D\u0435\u0434\u0430\u0432\u043D\u0438\u0435 (${getSeen().length})`]
      ];
      root.append(
        h(
          "div",
          { class: "panel", role: "dialog", "aria-label": "FckCensor VK" },
          h("header", {}, h("b", {}, "FckCensor VK"), h("button", { class: "ghost", title: "\u0417\u0430\u043A\u0440\u044B\u0442\u044C (Esc)", onClick: close }, "\u2715")),
          h(
            "nav",
            { role: "tablist" },
            tabs.map(
              ([id, label]) => h(
                "button",
                {
                  role: "tab",
                  "aria-selected": String(tab === id),
                  onClick: () => {
                    tab = id;
                    render();
                  }
                },
                label
              )
            )
          ),
          tab === "edit" ? editTab() : tab === "mine" ? mineTab() : seenTab()
        )
      );
    }
    function editTab() {
      const status = h("div", { class: "status" });
      const say = (text, kind = "") => {
        status.className = "status " + kind;
        status.textContent = text;
      };
      const keyInput = h("input", { type: "text", placeholder: "-2001234567_456239017 \u0438\u043B\u0438 \u0441\u0441\u044B\u043B\u043A\u0430 \u043D\u0430 \u0442\u0440\u0435\u043A", value: draftKey });
      const info = h("div", { class: "hint info" });
      const title = h("input", { type: "text", maxlength: 512 });
      const artist = h("input", { type: "text", maxlength: 512 });
      const subtitle = h("input", { type: "text", maxlength: 512 });
      const cover = h("input", { type: "url", placeholder: "https://\u2026/cover.jpg" });
      const url = h("input", { type: "url", placeholder: "https://\u2026/audio.mp3 (\u0442\u043E\u043B\u044C\u043A\u043E https)" });
      const file = h("input", { type: "file", accept: "audio/*" });
      const duration = h("input", { type: "number", min: 1, max: 86400, placeholder: "\u0441\u0435\u043A, \u043E\u043F\u0440\u0435\u0434\u0435\u043B\u0438\u0442\u0441\u044F \u0441\u0430\u043C\u043E \u043F\u043E \u0444\u0430\u0439\u043B\u0443" });
      const ignore = h("input", { type: "checkbox" });
      const keepAudio = { value: false };
      const fileNote = h("div", { class: "hint note" });
      const del = h("button", { class: "danger" }, "\u0423\u0431\u0440\u0430\u0442\u044C \u043C\u043E\u044E \u043F\u043E\u0434\u043C\u0435\u043D\u0443");
      function fill() {
        const key = parseTrackRef(keyInput.value);
        const mine = key ? local2.get(key) : null;
        const remote = key ? store2.getRemote(key) : null;
        const seen2 = key ? getSeen().find((s) => s.key === key) : null;
        const isPlaying = !!(playingTrack && key && playingTrack.key === key);
        const meta = seen2 || (isPlaying ? playingTrack : null);
        const base = mine?.patch ?? {};
        title.value = base.title ?? "";
        artist.value = base.artist ?? "";
        subtitle.value = base.subtitle ?? "";
        cover.value = base.covers?.[0] ?? "";
        url.value = mine?.audio ? "" : base.url ?? "";
        duration.value = base.durationSec ?? "";
        ignore.checked = !!base.ignoreRemote;
        keepAudio.value = !!mine?.audio;
        fileNote.textContent = mine?.audio ? `\u0421\u043E\u0445\u0440\u0430\u043D\u0451\u043D \u0444\u0430\u0439\u043B: ${mine.audio.name}. \u0412\u044B\u0431\u0435\u0440\u0438\u0442\u0435 \u0434\u0440\u0443\u0433\u043E\u0439, \u0447\u0442\u043E\u0431\u044B \u0437\u0430\u043C\u0435\u043D\u0438\u0442\u044C.` : "";
        file.value = "";
        del.disabled = !mine;
        const parts = [];
        if (meta) parts.push(`${isPlaying ? "\u0421\u0435\u0439\u0447\u0430\u0441 \u0438\u0433\u0440\u0430\u0435\u0442" : "\u041E\u0440\u0438\u0433\u0438\u043D\u0430\u043B"}: ${decodeEntities(meta.title)} \u2014 ${decodeEntities(meta.artist)}`);
        if (remote) parts.push("\u0414\u043B\u044F \u044D\u0442\u043E\u0433\u043E \u0442\u0440\u0435\u043A\u0430 \u0435\u0441\u0442\u044C \u043F\u043E\u0434\u043C\u0435\u043D\u0430 \u0438\u0437 \u043E\u0431\u0449\u0435\u0433\u043E \u0441\u043F\u0438\u0441\u043A\u0430");
        info.textContent = parts.join(" \xB7 ") || (key ? "\u0422\u0440\u0435\u043A \u043F\u043E\u043A\u0430 \u043D\u0435 \u0432\u0441\u0442\u0440\u0435\u0447\u0430\u043B\u0441\u044F \u043D\u0430 \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u0435 \u2014 \u044D\u0442\u043E \u043D\u043E\u0440\u043C\u0430\u043B\u044C\u043D\u043E." : "");
        if (meta && !title.value) title.placeholder = decodeEntities(meta.title);
        if (meta && !artist.value) artist.placeholder = decodeEntities(meta.artist);
      }
      let lastKey = parseTrackRef(draftKey);
      keyInput.addEventListener("change", () => {
        const key = parseTrackRef(keyInput.value);
        if (key) keyInput.value = key;
        if (key === lastKey) return;
        lastKey = key;
        draftKey = key ?? keyInput.value;
        fill();
      });
      file.addEventListener("change", async () => {
        const f = file.files?.[0];
        if (!f) return;
        keepAudio.value = false;
        url.value = "";
        const blobUrl = URL.createObjectURL(f);
        const seconds = await audioDuration(blobUrl);
        URL.revokeObjectURL(blobUrl);
        if (seconds && !duration.value) duration.value = String(seconds);
        fileNote.textContent = `\u0412\u044B\u0431\u0440\u0430\u043D \u0444\u0430\u0439\u043B: ${f.name}${seconds ? `, ${seconds} \u0441` : ""}`;
      });
      const save = h("button", { class: "primary" }, "\u0421\u043E\u0445\u0440\u0430\u043D\u0438\u0442\u044C");
      save.addEventListener("click", async () => {
        const key = parseTrackRef(keyInput.value);
        if (!key) return say("\u0423\u043A\u0430\u0436\u0438\u0442\u0435 ID \u0442\u0440\u0435\u043A\u0430 (\u0432\u0438\u0434 -2001_456) \u0438\u043B\u0438 \u0441\u0441\u044B\u043B\u043A\u0443 \u043D\u0430 \u043D\u0435\u0433\u043E.", "err");
        const f = file.files?.[0] ?? null;
        const result = await local2.save(
          key,
          {
            title: title.value,
            artist: artist.value,
            subtitle: subtitle.value,
            cover: cover.value || void 0,
            url: f ? void 0 : url.value || void 0,
            durationSec: duration.value ? Number(duration.value) : void 0,
            ignoreRemote: ignore.checked
          },
          { file: f, keepAudio: keepAudio.value }
        );
        if (!result.ok) return say(result.error, "err");
        draftKey = key;
        say("\u0421\u043E\u0445\u0440\u0430\u043D\u0435\u043D\u043E. \u0427\u0442\u043E\u0431\u044B \u0443\u0432\u0438\u0434\u0435\u0442\u044C \u0438\u0437\u043C\u0435\u043D\u0435\u043D\u0438\u044F \u0432 \u0443\u0436\u0435 \u043E\u0442\u043A\u0440\u044B\u0442\u043E\u043C \u0441\u043F\u0438\u0441\u043A\u0435, \u043E\u0431\u043D\u043E\u0432\u0438\u0442\u0435 \u0440\u0430\u0437\u0434\u0435\u043B \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u044B.", "ok");
        del.disabled = false;
      });
      del.addEventListener("click", async () => {
        const key = parseTrackRef(keyInput.value);
        if (!key) return;
        await local2.remove(key);
        fill();
        say("\u041F\u043E\u0434\u043C\u0435\u043D\u0430 \u0443\u0434\u0430\u043B\u0435\u043D\u0430, \u0442\u0440\u0435\u043A \u0432\u0435\u0440\u043D\u0443\u043B\u0441\u044F \u043A \u043E\u0440\u0438\u0433\u0438\u043D\u0430\u043B\u0443.", "ok");
      });
      const report = h("button", {}, "\u0421\u043E\u043E\u0431\u0449\u0438\u0442\u044C \u043E \u0446\u0435\u043D\u0437\u0443\u0440\u0435");
      report.addEventListener("click", async () => {
        let key = parseTrackRef(keyInput.value);
        if (!key && typeof getCurrentTrack === "function") {
          const cur = await getCurrentTrack();
          if (cur?.key) {
            playingTrack = cur;
            key = cur.key;
            keyInput.value = cur.key;
            draftKey = cur.key;
            lastKey = cur.key;
            fill();
          }
        }
        if (!key) return say("\u0412\u043A\u043B\u044E\u0447\u0438\u0442\u0435 \u0442\u0440\u0435\u043A \u0432 \u0412\u041A \u0438\u043B\u0438 \u0443\u043A\u0430\u0436\u0438\u0442\u0435 \u0435\u0433\u043E ID / \u0441\u0441\u044B\u043B\u043A\u0443 (\u0432\u0438\u0434 -2001_456).", "err");
        const seen2 = getSeen().find((x) => x.key === key);
        const meta = seen2 || (playingTrack && playingTrack.key === key ? playingTrack : null);
        const link = censorshipIssueUrl({
          key,
          title: meta ? decodeEntities(meta.title) : title.value,
          artist: meta ? decodeEntities(meta.artist) : artist.value,
          inList: !!store2.getRemote(key),
          version: chrome.runtime.getManifest().version
        });
        window.open(link, "_blank", "noopener");
        say("\u041E\u0442\u043A\u0440\u044B\u0442\u0430 \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u0430 GitHub \u0441 \u0433\u043E\u0442\u043E\u0432\u043E\u0439 \u0437\u0430\u044F\u0432\u043A\u043E\u0439: \u043F\u0440\u043E\u0432\u0435\u0440\u044C\u0442\u0435 \u0442\u0435\u043A\u0441\u0442 \u0438 \u043D\u0430\u0436\u043C\u0438\u0442\u0435 \xABSubmit new issue\xBB (\u043D\u0443\u0436\u0435\u043D \u0432\u0445\u043E\u0434 \u0432 GitHub).", "ok");
      });
      queueMicrotask(fill);
      return h(
        "section",
        {},
        h("label", {}, "\u0422\u0440\u0435\u043A", keyInput),
        info,
        h("label", {}, "\u041D\u0430\u0437\u0432\u0430\u043D\u0438\u0435", title),
        h("label", {}, "\u0418\u0441\u043F\u043E\u043B\u043D\u0438\u0442\u0435\u043B\u044C", artist),
        h("label", {}, "\u041F\u043E\u0434\u0437\u0430\u0433\u043E\u043B\u043E\u0432\u043E\u043A (\u043D\u0435\u043E\u0431\u044F\u0437\u0430\u0442\u0435\u043B\u044C\u043D\u043E)", subtitle),
        h("label", {}, "\u041E\u0431\u043B\u043E\u0436\u043A\u0430 (\u0441\u0441\u044B\u043B\u043A\u0430, \u043D\u0435\u043E\u0431\u044F\u0437\u0430\u0442\u0435\u043B\u044C\u043D\u043E)", cover),
        h("label", {}, "\u0410\u0443\u0434\u0438\u043E: \u0441\u0441\u044B\u043B\u043A\u0430", url),
        h("label", {}, "\u0438\u043B\u0438 \u0444\u0430\u0439\u043B \u0441 \u043A\u043E\u043C\u043F\u044C\u044E\u0442\u0435\u0440\u0430", file),
        fileNote,
        h("label", {}, "\u0414\u043B\u0438\u0442\u0435\u043B\u044C\u043D\u043E\u0441\u0442\u044C, \u0441\u0435\u043A", duration),
        h("label", {}, h("span", {}, ignore, "\u041D\u0435 \u043F\u0440\u0438\u043C\u0435\u043D\u044F\u0442\u044C \u043F\u043E\u0434\u043C\u0435\u043D\u0443 \u0438\u0437 \u043E\u0431\u0449\u0435\u0433\u043E \u0441\u043F\u0438\u0441\u043A\u0430 \u0434\u043B\u044F \u044D\u0442\u043E\u0433\u043E \u0442\u0440\u0435\u043A\u0430")),
        h("div", { class: "row" }, save, del),
        h("div", { class: "row" }, report),
        h("div", { class: "hint" }, "\u041D\u0435 \u043D\u0430\u0448\u043B\u0438 \u0437\u0430\u043C\u0435\u043D\u0443 \u043A \u0442\u0440\u0435\u043A\u0430\u043C \u0441 \u0431\u043B\u044E\u0440\u043E\u043C? \xAB\u0421\u043E\u043E\u0431\u0449\u0438\u0442\u044C \u043E \u0446\u0435\u043D\u0437\u0443\u0440\u0435\xBB \u043E\u0442\u043A\u0440\u043E\u0435\u0442 \u0433\u043E\u0442\u043E\u0432\u0443\u044E \u0437\u0430\u044F\u0432\u043A\u0443 \u0432 \u0440\u0435\u043F\u043E\u0437\u0438\u0442\u043E\u0440\u0438\u0438 \u0440\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u0438\u044F: \u043F\u043E\u0441\u043B\u0435 \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0438 \u0437\u0430\u043C\u0435\u043D\u0430 \u043F\u043E\u044F\u0432\u0438\u0442\u0441\u044F \u0443 \u0432\u0441\u0435\u0445."),
        status
      );
    }
    function mineTab() {
      const status = h("div", { class: "status" });
      if (flash) {
        status.className = "status " + flash.kind;
        status.textContent = flash.text;
        flash = null;
      }
      const items = local2.list();
      const importInput = h("input", { type: "file", accept: "application/json,.json", hidden: true });
      importInput.addEventListener("change", async () => {
        const f = importInput.files?.[0];
        if (!f) return;
        try {
          const { imported, rejected } = await local2.importJson(JSON.parse(await f.text()));
          flash = { text: `\u0418\u043C\u043F\u043E\u0440\u0442\u0438\u0440\u043E\u0432\u0430\u043D\u043E: ${imported}${rejected ? `, \u043F\u0440\u043E\u043F\u0443\u0449\u0435\u043D\u043E: ${rejected}` : ""}`, kind: "ok" };
          render();
        } catch {
          status.className = "status err";
          status.textContent = "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u043F\u0440\u043E\u0447\u0438\u0442\u0430\u0442\u044C \u0444\u0430\u0439\u043B (\u043D\u0443\u0436\u0435\u043D JSON).";
        }
      });
      const exportBtn = h(
        "button",
        {
          onClick: () => {
            const blob = new Blob([JSON.stringify(local2.exportJson(), null, 2)], { type: "application/json" });
            const a = h("a", { href: URL.createObjectURL(blob), download: "fckcensor-vk-overrides.json" });
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 1e3);
          }
        },
        "\u042D\u043A\u0441\u043F\u043E\u0440\u0442"
      );
      return h(
        "section",
        {},
        items.length ? h(
          "ul",
          {},
          items.map(
            (r) => h(
              "li",
              {},
              h(
                "div",
                { class: "t" },
                h("div", {}, `${r.patch.title ?? "(\u043D\u0430\u0437\u0432\u0430\u043D\u0438\u0435 \u0431\u0435\u0437 \u0438\u0437\u043C\u0435\u043D\u0435\u043D\u0438\u0439)"}${r.patch.artist ? " \u2014 " + r.patch.artist : ""}`),
                h("small", {}, r.key + (r.audio ? " \xB7 \u0441\u0432\u043E\u0439 \u0444\u0430\u0439\u043B" : r.patch.url ? " \xB7 \u0430\u0443\u0434\u0438\u043E \u043F\u043E \u0441\u0441\u044B\u043B\u043A\u0435" : ""))
              ),
              h(
                "div",
                { class: "row" },
                h("button", { onClick: () => open(r.key) }, "\u0418\u0437\u043C\u0435\u043D\u0438\u0442\u044C"),
                h(
                  "button",
                  {
                    class: "danger",
                    onClick: async () => {
                      await local2.remove(r.key);
                      render();
                    }
                  },
                  "\u0423\u0434\u0430\u043B\u0438\u0442\u044C"
                )
              )
            )
          )
        ) : h("div", { class: "hint" }, "\u041F\u043E\u043A\u0430 \u043D\u0435\u0442 \u0441\u0432\u043E\u0438\u0445 \u043F\u043E\u0434\u043C\u0435\u043D."),
        h("div", { class: "row" }, exportBtn, h("button", { onClick: () => importInput.click() }, "\u0418\u043C\u043F\u043E\u0440\u0442"), importInput),
        h("div", { class: "hint" }, "\u0412 \u044D\u043A\u0441\u043F\u043E\u0440\u0442 \u043F\u043E\u043F\u0430\u0434\u0430\u044E\u0442 \u0442\u043E\u043B\u044C\u043A\u043E \u0442\u0435\u043A\u0441\u0442\u043E\u0432\u044B\u0435 \u043F\u043E\u043B\u044F \u0438 \u0441\u0441\u044B\u043B\u043A\u0438; \u0441\u0430\u043C\u0438 \u0430\u0443\u0434\u0438\u043E\u0444\u0430\u0439\u043B\u044B \u043D\u0435 \u044D\u043A\u0441\u043F\u043E\u0440\u0442\u0438\u0440\u0443\u044E\u0442\u0441\u044F. \u0424\u0430\u0439\u043B \u043F\u043E\u0434\u0445\u043E\u0434\u0438\u0442 \u0438 \u043A\u0430\u043A \u0441\u043F\u0438\u0441\u043E\u043A \u043F\u043E\u0434\u043C\u0435\u043D."),
        status
      );
    }
    function seenTab() {
      const seen2 = getSeen();
      return h(
        "section",
        {},
        seen2.length ? h(
          "ul",
          {},
          seen2.slice(0, 100).map(
            (s) => h(
              "li",
              {},
              h(
                "div",
                { class: "t" },
                h("div", {}, `${decodeEntities(s.title)} \u2014 ${decodeEntities(s.artist)}`),
                h("small", {}, s.key, " ", local2.has(s.key) ? h("span", { class: "badge" }, "\u043C\u043E\u044F \u043F\u043E\u0434\u043C\u0435\u043D\u0430") : store2.getRemote(s.key) ? h("span", { class: "badge" }, "\u0438\u0437 \u0441\u043F\u0438\u0441\u043A\u0430") : null)
              ),
              h("button", { onClick: () => open(s.key) }, "\u041F\u043E\u0434\u043C\u0435\u043D\u0438\u0442\u044C")
            )
          )
        ) : h("div", { class: "hint" }, "\u0417\u0434\u0435\u0441\u044C \u043F\u043E\u044F\u0432\u044F\u0442\u0441\u044F \u0442\u0440\u0435\u043A\u0438, \u043A\u043E\u0442\u043E\u0440\u044B\u0435 \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u0430 \u0412\u041A \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u043B\u0430 \u043F\u043E\u0441\u043B\u0435 \u0443\u0441\u0442\u0430\u043D\u043E\u0432\u043A\u0438 \u0440\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u0438\u044F. \u041E\u0442\u043A\u0440\u043E\u0439\u0442\u0435 \xAB\u041C\u0443\u0437\u044B\u043A\u0443\xBB \u0438\u043B\u0438 \u043F\u043B\u0435\u0439\u043B\u0438\u0441\u0442 \u0438 \u0432\u0435\u0440\u043D\u0438\u0442\u0435\u0441\u044C \u0441\u044E\u0434\u0430.")
      );
    }
    function onSeen() {
      if (host && tab === "seen") render();
    }
    return { open, close, onSeen };
  }

  // src/content/index.js
  var store = new SpoofStore();
  var seen = /* @__PURE__ */ new Map();
  var settings = normalizeSettings(null);
  var nameEntries = [];
  var savedStore = normalizeSavedStore(null);
  var lyricUrls = null;
  var ready = false;
  var local = null;
  var editor = null;
  var SEEN_LIMIT = 300;
  function readLocalStorageSaved() {
    try {
      const raw = window.localStorage.getItem(SAVED_LS_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }
  function writeLocalStorageSaved(data) {
    try {
      window.localStorage.setItem(SAVED_LS_KEY, JSON.stringify(data));
    } catch {
    }
  }
  function pushFull() {
    emit(document, EVT_TO_PAGE, {
      t: "init",
      cfg: pageConfig(settings),
      entries: store.exportForPage({ escapeText: settings.adapter.escapeText }),
      names: settings.nameMatch ? nameEntries : [],
      saved: savedStore
    });
  }
  function pushKeys(keys) {
    if (!ready) return;
    const set = [];
    const del = [];
    for (const key of keys) {
      const patch = store.pagePatch(key, { escapeText: settings.adapter.escapeText });
      if (patch) set.push([key, patch]);
      else del.push(key);
    }
    emit(document, EVT_TO_PAGE, { t: "delta", set, del });
  }
  function applySettings(next) {
    settings = normalizeSettings(next);
    store.setLite(settings.lite);
  }
  async function boot() {
    const stored = await chrome.storage.local.get(["settings", "remote_entries", "remote_names", SAVED_STORAGE_KEY]);
    applySettings(stored.settings);
    store.setRemote(Array.isArray(stored.remote_entries) ? stored.remote_entries : []);
    nameEntries = Array.isArray(stored.remote_names) ? stored.remote_names : [];
    const reconciled = reconcileSavedStores(stored[SAVED_STORAGE_KEY], readLocalStorageSaved());
    savedStore = reconciled.data;
    if (reconciled.writeExt) chrome.storage.local.set({ [SAVED_STORAGE_KEY]: savedStore }).catch(() => {
    });
    if (reconciled.writeLs) writeLocalStorageSaved(savedStore);
    try {
      const db = await openLocalDb();
      local = createLocal({ db, store, push: pushKeys });
      await local.load();
    } catch (error) {
      console.warn("[FckCensor VK] local storage unavailable:", error);
      local = createLocal({ db: { all: async () => [], put: async () => {
      }, remove: async () => {
      }, clear: async () => {
      } }, store, push: pushKeys });
    }
    editor = createEditor({ local, store, getSeen: () => [...seen.values()].reverse(), getCurrentTrack: requestCurrentTrack });
    ready = true;
    pushFull();
  }
  var reportWaiters = /* @__PURE__ */ new Map();
  var REPORT_LIMIT = 2e5;
  function requestReport() {
    return new Promise((resolve) => {
      const id = String(Math.random()).slice(2);
      const timer = setTimeout(() => {
        reportWaiters.delete(id);
        resolve(null);
      }, 2e3);
      reportWaiters.set(id, (data) => {
        clearTimeout(timer);
        resolve(data);
      });
      emit(document, EVT_TO_PAGE, { t: "report-request", id });
    });
  }
  var currentTrackWaiters = /* @__PURE__ */ new Map();
  function requestCurrentTrack() {
    return new Promise((resolve) => {
      const id = String(Math.random()).slice(2);
      const timer = setTimeout(() => {
        currentTrackWaiters.delete(id);
        resolve(null);
      }, 500);
      currentTrackWaiters.set(id, (track) => {
        clearTimeout(timer);
        resolve(track);
      });
      emit(document, EVT_TO_PAGE, { t: "current-track-request", id });
    });
  }
  var statsWaiters = /* @__PURE__ */ new Map();
  function requestPageStats() {
    return new Promise((resolve) => {
      const id = String(Math.random()).slice(2);
      const timer = setTimeout(() => {
        statsWaiters.delete(id);
        resolve(null);
      }, 300);
      statsWaiters.set(id, (data) => {
        clearTimeout(timer);
        resolve(data);
      });
      emit(document, EVT_TO_PAGE, { t: "stats-request", id });
    });
  }
  listen(document, EVT_TO_EXT, (message) => {
    if (message.t === "report") {
      const waiter = reportWaiters.get(message.id);
      if (waiter) {
        reportWaiters.delete(message.id);
        waiter(message.data);
      }
    } else if (message.t === "stats") {
      const waiter = statsWaiters.get(message.id);
      if (waiter) {
        statsWaiters.delete(message.id);
        waiter(message.data);
      }
    } else if (message.t === "current-track") {
      const waiter = currentTrackWaiters.get(message.id);
      if (!waiter) return;
      currentTrackWaiters.delete(message.id);
      const raw = message.track;
      if (!raw || typeof raw !== "object" || !isTrackKey(raw.key)) return waiter(null);
      const track = {
        key: raw.key,
        title: String(raw.title || "").slice(0, 200),
        artist: String(raw.artist || "").slice(0, 200),
        durationSec: Number(raw.durationSec) > 0 ? Math.round(Number(raw.durationSec)) : 0
      };
      if (track.title && track.artist && !seen.has(track.key)) {
        seen.set(track.key, { key: track.key, title: track.title, artist: track.artist });
        while (seen.size > SEEN_LIMIT) seen.delete(seen.keys().next().value);
      }
      waiter(track);
    } else if (message.t === "lyrics") {
      lyricUrls ??= new Set(nameEntries.filter((e) => e && typeof e.ly === "string").map((e) => e.ly));
      const reply = (res) => {
        const lines = res && Array.isArray(res.lines) ? res.lines : null;
        const timestamps = res && Array.isArray(res.timestamps) ? res.timestamps : [];
        const source = res && typeof res.source === "string" ? res.source : "";
        const trace = res && typeof res.trace === "string" ? res.trace : "";
        emit(document, EVT_TO_PAGE, { t: "lyrics", id: message.id, lines, timestamps, source, trace });
      };
      const url = typeof message.url === "string" && lyricUrls.has(message.url) ? message.url : "";
      const title = typeof message.title === "string" ? message.title.slice(0, 200) : "";
      const artist = typeof message.artist === "string" ? message.artist.slice(0, 200) : "";
      const duration = Number(message.duration) || 0;
      if (!url && (!title || !artist)) return reply({ lines: null, source: "", trace: "no-meta" });
      chrome.runtime.sendMessage({ type: "fck:lyrics", url, title, artist, duration }).then(
        (answer) => reply(answer),
        () => reply({ lines: null, source: "", trace: "worker-err" })
      );
    } else if (message.t === "cover") {
      const id = message.id;
      const url = typeof message.url === "string" ? message.url : "";
      if (!isProxyCoverUrl(url)) {
        emit(document, EVT_TO_PAGE, { t: "cover", id, url: "", dataUrl: "" });
        return;
      }
      chrome.runtime.sendMessage({ type: "fck:cover", url }).then(
        (answer) => emit(document, EVT_TO_PAGE, { t: "cover", id, url, dataUrl: typeof answer?.dataUrl === "string" ? answer.dataUrl : "" }),
        () => emit(document, EVT_TO_PAGE, { t: "cover", id, url, dataUrl: "" })
      );
    } else if (message.t === "saved-update") {
      const res = applySavedUpdate(savedStore, message.data);
      if (res.changed) {
        savedStore = res.data;
        chrome.storage.local.set({ [SAVED_STORAGE_KEY]: savedStore }).catch(() => {
        });
        writeLocalStorageSaved(savedStore);
      }
    } else if (message.t === "hello") {
      if (ready) pushFull();
    } else if (message.t === "seen" && Array.isArray(message.items)) {
      for (const item of message.items) {
        if (!Array.isArray(item) || !isTrackKey(item[0])) continue;
        const [key, title, artist] = item;
        seen.delete(key);
        seen.set(key, { key, title: String(title), artist: String(artist) });
      }
      while (seen.size > SEEN_LIMIT) seen.delete(seen.keys().next().value);
      editor?.onSeen();
    }
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !ready) return;
    let full = false;
    if (changes.settings) {
      applySettings(changes.settings.newValue);
      full = true;
    }
    if (changes.remote_entries) {
      store.setRemote(Array.isArray(changes.remote_entries.newValue) ? changes.remote_entries.newValue : []);
      full = true;
    }
    if (changes.remote_names) {
      nameEntries = Array.isArray(changes.remote_names.newValue) ? changes.remote_names.newValue : [];
      lyricUrls = null;
      full = true;
    }
    if (changes[SAVED_STORAGE_KEY]) {
      const next = normalizeSavedStore(changes[SAVED_STORAGE_KEY].newValue);
      if (next.updatedAt > savedStore.updatedAt) {
        savedStore = next;
        writeLocalStorageSaved(savedStore);
        emit(document, EVT_TO_PAGE, { t: "saved-sync", saved: savedStore });
      }
    }
    if (full) pushFull();
  });
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "fck:open-editor") {
      if (!ready) return sendResponse({ ok: false, error: "not-ready" });
      editor.open(typeof message.key === "string" ? message.key : void 0);
      return sendResponse({ ok: true });
    }
    if (message?.type === "fck:report") {
      requestReport().then((data) => {
        if (data === null || typeof data !== "object") return sendResponse({ ok: false, error: "page-silent" });
        let text = JSON.stringify(data);
        if (text.length > REPORT_LIMIT) text = JSON.stringify({ truncated: true });
        sendResponse({ ok: true, data: JSON.parse(text), ready, local: store.localSize, remote: store.remoteSize, names: nameEntries.length, seen: seen.size });
      });
      return true;
    }
    if (message?.type === "fck:status") {
      requestPageStats().then((stats) => {
        sendResponse({
          ok: true,
          ready,
          local: store.localSize,
          remote: store.remoteSize,
          names: nameEntries.length,
          seen: seen.size,
          pageReady: Boolean(stats?.inited),
          pageEnabled: stats ? stats.enabled !== false : settings.enabled,
          found: Number(stats?.found) || 0,
          patched: Number(stats?.patched) || 0,
          inserted: Number(stats?.inserted) || 0
        });
      });
      return true;
    }
  });
  boot().catch((error) => console.error("[FckCensor VK] failed to start", error));
})();
