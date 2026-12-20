(() => {
  // src/core/ids.js
  var KEY_RE = /^-?\d{1,20}_\d{1,20}$/;
  function isTrackKey(value) {
    return typeof value === "string" && KEY_RE.test(value);
  }

  // src/core/text.js
  var CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]/g;
  function cleanText(s) {
    return String(s).replace(CONTROL, "").trim();
  }
  function compareVersions(a, b) {
    const pa = String(a).split(".").map((n) => parseInt(n, 10) || 0);
    const pb = String(b).split(".").map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d < 0 ? -1 : 1;
    }
    return 0;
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
  function sanitizePatch(raw, { local = false, allowBlob = false } = {}) {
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
    if (local && raw.ignoreRemote === true) out.ignoreRemote = true;
    return Object.keys(out).length ? out : null;
  }
  function compileList(json, { extVersion = "0.0.0" } = {}) {
    const entries = /* @__PURE__ */ new Map();
    const stats = { sources: 0, skippedSources: 0, tracks: 0, rejected: 0 };
    if (json === null || typeof json !== "object") throw new Error("\u0421\u043F\u0438\u0441\u043E\u043A \u0434\u043E\u043B\u0436\u0435\u043D \u0431\u044B\u0442\u044C JSON-\u043E\u0431\u044A\u0435\u043A\u0442\u043E\u043C");
    if (json.schema !== void 0 && json.schema !== 1) throw new Error(`\u041D\u0435\u043F\u043E\u0434\u0434\u0435\u0440\u0436\u0438\u0432\u0430\u0435\u043C\u0430\u044F \u0432\u0435\u0440\u0441\u0438\u044F \u0441\u0445\u0435\u043C\u044B \u0441\u043F\u0438\u0441\u043A\u0430: ${json.schema}`);
    const sources2 = Array.isArray(json.sources) ? json.sources : [json];
    const full = () => entries.size >= LIMITS.maxEntries;
    for (const source of sources2) {
      if (source === null || typeof source !== "object") continue;
      if (typeof source.minVersion === "string" && compareVersions(extVersion, source.minVersion) < 0) {
        stats.skippedSources++;
        continue;
      }
      stats.sources++;
      if (source.tracks && typeof source.tracks === "object") {
        for (const [key, raw] of Object.entries(source.tracks)) {
          if (full()) break;
          const patch = isTrackKey(key) ? sanitizePatch(raw) : null;
          if (!patch) {
            stats.rejected++;
            continue;
          }
          if (!entries.has(key)) entries.set(key, patch);
        }
      }
      if (Array.isArray(source.audioStorages)) {
        for (const storage of source.audioStorages) {
          const template = storage && typeof storage.urlTemplate === "string" ? storage.urlTemplate : null;
          if (!template || !template.includes("%%") || !Array.isArray(storage.tracks)) continue;
          for (const item of storage.tracks) {
            if (full()) break;
            const obj = typeof item === "string" ? { key: item } : item;
            const key = obj && obj.key;
            if (!isTrackKey(key)) {
              stats.rejected++;
              continue;
            }
            const file = typeof obj.file === "string" && obj.file ? obj.file : key;
            const url = safeUrl(template.split("%%").join(encodeURIComponent(file)));
            if (!url) {
              stats.rejected++;
              continue;
            }
            const derived = { url };
            if (Number.isInteger(obj.durationSec) && obj.durationSec > 0 && obj.durationSec <= LIMITS.maxDuration) derived.durationSec = obj.durationSec;
            entries.set(key, { ...derived, ...entries.get(key) });
          }
        }
      }
    }
    stats.tracks = entries.size;
    return { entries, stats };
  }
  var YANDEX_ID = /^\d{1,18}$/;
  function isYandexList(json) {
    return json !== null && typeof json === "object" && Array.isArray(json.sources) && json.sources.some((s) => s && Array.isArray(s.tracksStorages));
  }
  var withScheme = (template) => /^[a-z][a-z0-9+.-]*:/i.test(template) ? template : `https://${template}`;
  function compileYandexList(json) {
    const byId = /* @__PURE__ */ new Map();
    const stats = { sources: 0, skippedSources: 0, tracks: 0, rejected: 0 };
    if (!isYandexList(json)) throw new Error("\u042D\u0442\u043E \u043D\u0435 \u0441\u043F\u0438\u0441\u043E\u043A \u0432 \u0444\u043E\u0440\u043C\u0430\u0442\u0435 FckCensor");
    const meta = {};
    for (const source of json.sources) {
      if (source && typeof source.tracks === "object" && source.tracks !== null) {
        for (const [id, m] of Object.entries(source.tracks)) if (!(id in meta)) meta[id] = m;
      }
    }
    const albumOf = /* @__PURE__ */ new Map();
    for (const source of json.sources) {
      if (!source || typeof source.albums !== "object" || source.albums === null) continue;
      for (const album of Object.values(source.albums)) {
        const title = album && typeof album.title === "string" ? cleanText(album.title) : "";
        if (!title || title.length > LIMITS.text || !Array.isArray(album.volumes)) continue;
        for (const volume of album.volumes) for (const t of Array.isArray(volume) ? volume : []) if (t && t.id !== void 0 && !albumOf.has(String(t.id))) albumOf.set(String(t.id), title);
      }
    }
    for (const source of json.sources) {
      if (source === null || typeof source !== "object") continue;
      stats.sources++;
      for (const storage of Array.isArray(source.tracksStorages) ? source.tracksStorages : []) {
        const template = storage && typeof storage.urlTemplate === "string" ? storage.urlTemplate : null;
        if (!template || !template.includes("%%") || !Array.isArray(storage.trackIds)) continue;
        for (const raw of storage.trackIds) {
          if (byId.size >= LIMITS.maxEntries) break;
          const obj = raw !== null && typeof raw === "object" ? raw : { id: raw };
          const id = String(obj.id ?? "");
          if (!YANDEX_ID.test(id)) {
            stats.rejected++;
            continue;
          }
          const url = safeUrl(withScheme(template).split("%%").join(encodeURIComponent(id)));
          if (!url) {
            stats.rejected++;
            continue;
          }
          if (byId.has(id)) continue;
          const candidate = { id, url };
          const ms = Number.isFinite(obj.durationMs) ? obj.durationMs : meta[id]?.durationMs;
          if (Number.isFinite(ms) && ms > 0 && ms <= LIMITS.maxDuration * 1e3) candidate.durationSec = Math.round(ms / 1e3);
          const m = meta[id];
          if (m && typeof m === "object") {
            if (typeof m.title === "string") {
              const title = cleanText(m.title);
              if (title && title.length <= LIMITS.text) candidate.title = title;
            }
            if (typeof m.coverUri === "string" && m.coverUri.length <= 400) candidate.cover = m.coverUri;
            if (Array.isArray(m.artists)) {
              const artists = m.artists.map((a) => a && typeof a.name === "string" ? cleanText(a.name) : "").filter((a) => a && a.length <= LIMITS.text).slice(0, 16);
              if (artists.length) candidate.artists = artists;
            }
          }
          if (albumOf.has(id)) candidate.album = albumOf.get(id);
          byId.set(id, candidate);
        }
      }
    }
    for (const [id, m] of Object.entries(meta)) {
      if (byId.size >= LIMITS.maxEntries) break;
      if (byId.has(id) || !YANDEX_ID.test(id) || m === null || typeof m !== "object" || typeof m.title !== "string") continue;
      const title = cleanText(m.title);
      if (!title || title.length > LIMITS.text) continue;
      const candidate = { id, url: "", titleOnly: true, title };
      if (Array.isArray(m.artists)) {
        const artists = m.artists.map((a) => a && typeof a.name === "string" ? cleanText(a.name) : "").filter((a) => a && a.length <= LIMITS.text).slice(0, 16);
        if (artists.length) candidate.artists = artists;
      }
      byId.set(id, candidate);
    }
    stats.tracks = byId.size;
    return { candidates: [...byId.values()], stats };
  }

  // src/core/names.js
  var BRACKET_CREDIT = /[(\[]\s*(?:feat\.?|ft\.?|featuring|prod\.?|при уч\.?|при участии|с уч\.?)[^)\]]*[)\]]/giu;
  var TAIL_CREDIT = /\s(?:feat|ft)\.?\s.*$/iu;
  var NON_WORD = /[^\p{L}\p{N}]+/gu;
  function normTitle(value) {
    if (typeof value !== "string") return "";
    return value.normalize("NFKC").toLowerCase().replace(/ё/g, "\u0435").replace(BRACKET_CREDIT, " ").replace(TAIL_CREDIT, " ").replace(NON_WORD, " ").trim();
  }
  function normArtist(value) {
    if (typeof value !== "string") return "";
    return value.normalize("NFKC").toLowerCase().replace(/ё/g, "\u0435").replace(NON_WORD, " ").trim();
  }
  function coverAddress(uri) {
    if (typeof uri !== "string" || !uri || uri.length > 400) return "";
    const full = /^[a-z][a-z0-9+.-]*:/i.test(uri) ? uri : `https://${uri}`;
    return safeUrl(full.split("%%").join("400x400")) || "";
  }
  var unique = (list) => [...new Set(list.filter(Boolean))];
  function buildNameEntries(candidates, names) {
    const entries = [];
    let unresolved = 0;
    for (const c of candidates) {
      const n = names[c.id];
      const titles = unique([normTitle(c.title), normTitle(n?.t)]);
      const artists = unique([...c.artists || [], ...n?.a || []].map(normArtist));
      if (!titles.length || !artists.length) {
        unresolved++;
        continue;
      }
      const d = c.durationSec || n?.d || 0;
      const T = String(c.title || n?.t || "").slice(0, 300);
      const A = (n?.a?.length ? n.a : c.artists || []).map((a) => String(a).slice(0, 200)).slice(0, 16);
      const cv = coverAddress(n?.c) || coverAddress(c.cover);
      const al = (typeof c.album === "string" && c.album ? c.album : typeof n?.al === "string" ? n.al : "").slice(0, 300);
      for (const t of titles) entries.push({ t, a: artists, d, u: c.titleOnly ? "" : c.url, T, A, ...cv ? { cv } : {}, ...al ? { al } : {} });
    }
    return { entries, unresolved };
  }

  // src/core/audio-item.js
  var DEFAULT_INDEX = Object.freeze({ id: 0, owner: 1, url: 2, title: 3, artist: 4, duration: 5, covers: 14, subtitle: 16 });

  // src/core/settings.js
  var DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    lite: false,
    // lite mode: only audio replacement, no text/cover overrides
    debug: false,
    // verbose console diagnostics in the VK tab
    listUrl: "https://raw.githubusercontent.com/fcensor-data/FkCensorData/refs/heads/main/list_v2.json",
    // community list of FckCensor (see src/core/list.js for the formats); empty = own replacements only
    refreshHours: 6,
    nameMatch: true,
    // recognise tracks of FckCensor-style lists by artist + title
    insertTracks: true,
    // add the list's tracks that VK does not show to an artist's track list
    yandexToken: "",
    // optional OAuth token for api.music.yandex.net, only needed when anonymous requests are refused
    adapter: Object.freeze({
      escapeText: true,
      // legacy VK renders titles with innerHTML, so overrides are HTML-escaped
      jsonPattern: "audio|music|al_|catalog|playlist|mix|batch\\.call",
      // only responses whose URL matches are parsed as JSON (batch.call carries the track lists of albums and VK Mix)
      index: {}
      // overrides for positions in VK's audio item array, e.g. {"title": 3}
    })
  });
  var OLD_DEFAULT_PATTERNS = /* @__PURE__ */ new Set(["audio|music|al_", "audio|music|al_|catalog|playlist|mix"]);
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
      debug: r.debug === true,
      listUrl: typeof r.listUrl === "string" ? r.listUrl ? safeUrl(r.listUrl) || "" : "" : DEFAULT_SETTINGS.listUrl,
      nameMatch: r.nameMatch !== false,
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

  // src/background/names.js
  var DEFAULT_API = "https://api.music.yandex.net";
  var BATCH = 100;
  var PAUSE_MS = 250;
  var running = false;
  var RETRY_MISSING_MS = 7 * 24 * 3600 * 1e3;
  async function apiBase() {
    const { yandex_api_base } = await chrome.storage.local.get("yandex_api_base");
    const safe = typeof yandex_api_base === "string" ? safeUrl(yandex_api_base) : null;
    return (safe || DEFAULT_API).replace(/\/+$/, "");
  }
  var setMeta = async (patch) => {
    const { yandex_meta } = await chrome.storage.local.get("yandex_meta");
    await chrome.storage.local.set({ yandex_meta: { ...yandex_meta, ...patch } });
  };
  async function rebuildNames() {
    const { yandex_candidates, yandex_names } = await chrome.storage.local.get(["yandex_candidates", "yandex_names"]);
    const candidates = Array.isArray(yandex_candidates) ? yandex_candidates : [];
    const names = yandex_names && typeof yandex_names === "object" ? yandex_names : {};
    const { entries, unresolved } = buildNameEntries(candidates, names);
    await chrome.storage.local.set({ remote_names: entries });
    await setMeta({ total: candidates.length, matchable: candidates.length - unresolved, at: Date.now() });
    return { total: candidates.length, matchable: candidates.length - unresolved };
  }
  var PROFILES = [
    { name: "web", client: "YandexMusicWebNext/1.0.0", tag: "web" },
    { name: "android", client: "YandexMusicAndroid/24023231", tag: "plain" }
  ];
  var RULE_WEB = 9101;
  var RULE_PLAIN = 9102;
  async function installHeaderRules() {
    const condition = (tag) => ({ urlFilter: `||api.music.yandex.net/tracks?fck=${tag}`, resourceTypes: ["xmlhttprequest", "other"], tabIds: [-1] });
    try {
      await chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: [RULE_WEB, RULE_PLAIN],
        addRules: [
          { id: RULE_WEB, priority: 1, condition: condition("web"), action: { type: "modifyHeaders", requestHeaders: [{ header: "origin", operation: "set", value: "https://music.yandex.ru" }, { header: "referer", operation: "set", value: "https://music.yandex.ru/" }] } },
          { id: RULE_PLAIN, priority: 1, condition: condition("plain"), action: { type: "modifyHeaders", requestHeaders: [{ header: "origin", operation: "remove" }] } }
        ]
      });
    } catch {
    }
  }
  var sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  function describeHttp(attempts, hasToken) {
    const last = attempts[attempts.length - 1];
    const status = last.status;
    const trail = attempts.map((a) => `${a.name}: HTTP ${a.status}${a.detail ? ` (${a.detail})` : ""}`).join("; ");
    if (status === 429) return "HTTP 429: \u0441\u043B\u0438\u0448\u043A\u043E\u043C \u043C\u043D\u043E\u0433\u043E \u0437\u0430\u043F\u0440\u043E\u0441\u043E\u0432. \u041F\u043E\u0434\u043E\u0436\u0434\u0438\u0442\u0435 \u043C\u0438\u043D\u0443\u0442\u0443 \u0438 \u043D\u0430\u0436\u043C\u0438\u0442\u0435 \u043A\u043D\u043E\u043F\u043A\u0443 \u0435\u0449\u0451 \u0440\u0430\u0437, \u0443\u0436\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u043D\u043E\u0435 \u0441\u043E\u0445\u0440\u0430\u043D\u0435\u043D\u043E.";
    if (status === 401 || status === 403) {
      const hint = hasToken ? "\u0422\u043E\u043A\u0435\u043D \u043E\u0442\u043F\u0440\u0430\u0432\u043B\u0435\u043D, \u043D\u043E \u042F\u043D\u0434\u0435\u043A\u0441 \u043E\u0442\u0432\u0435\u0442\u0438\u043B \u043E\u0442\u043A\u0430\u0437\u043E\u043C. \u0412\u043E\u0437\u043C\u043E\u0436\u043D\u043E, \u0442\u043E\u043A\u0435\u043D \u043D\u0435 \u043E\u0442 \u0442\u043E\u0433\u043E \u043F\u0440\u0438\u043B\u043E\u0436\u0435\u043D\u0438\u044F \u0438\u043B\u0438 \u0438\u0441\u0442\u0451\u043A. \u041F\u0440\u0438\u0448\u043B\u0438\u0442\u0435 \u044D\u0442\u043E\u0442 \u0442\u0435\u043A\u0441\u0442 \u0446\u0435\u043B\u0438\u043A\u043E\u043C \u2014 \u043F\u043E \u043D\u0435\u043C\u0443 \u0432\u0438\u0434\u043D\u043E, \u0447\u0442\u043E \u0438\u043C\u0435\u043D\u043D\u043E \u043E\u0442\u0432\u0435\u0447\u0430\u0435\u0442 \u0441\u0435\u0440\u0432\u0435\u0440." : "\u042F\u043D\u0434\u0435\u043A\u0441 \u043D\u0435 \u043E\u0442\u0434\u0430\u0451\u0442 \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u044F \u0431\u0435\u0437 \u0432\u0445\u043E\u0434\u0430: \u0432\u0441\u0442\u0430\u0432\u044C\u0442\u0435 OAuth-\u0442\u043E\u043A\u0435\u043D \u0432 \xAB\u041F\u0440\u043E\u0434\u0432\u0438\u043D\u0443\u0442\u044B\u0445 \u043D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0430\u0445\xBB \u0438 \u043D\u0430\u0436\u043C\u0438\u0442\u0435 \xAB\u0421\u043E\u0445\u0440\u0430\u043D\u0438\u0442\u044C\xBB \u0432 \u044D\u0442\u043E\u043C \u0431\u043B\u043E\u043A\u0435.";
      return `\u042F\u043D\u0434\u0435\u043A\u0441 \u043E\u0442\u043A\u0430\u0437\u0430\u043B. ${hint} \u041F\u043E\u043F\u044B\u0442\u043A\u0438 \u2014 ${trail}.`;
    }
    return `\u041D\u0435 \u0432\u044B\u0448\u043B\u043E. \u041F\u043E\u043F\u044B\u0442\u043A\u0438 \u2014 ${trail}.`;
  }
  async function bodyExcerpt(response) {
    try {
      return (await response.text()).replace(/\s+/g, " ").trim().slice(0, 160);
    } catch {
      return "";
    }
  }
  async function refusalDetail(response) {
    const parts = [];
    for (const h of ["server", "content-type", "x-request-id"]) {
      const v = response.headers.get(h);
      if (v) parts.push(`${h}=${v.slice(0, 60)}`);
    }
    const body = await bodyExcerpt(response);
    parts.push(body ? `\u043E\u0442\u0432\u0435\u0442 \xAB${body}\xBB` : "\u043F\u0443\u0441\u0442\u043E\u0439 \u043E\u0442\u0432\u0435\u0442");
    return parts.join(", ");
  }
  async function resolveNames() {
    if (running) return { ok: false, error: "\u0423\u0436\u0435 \u0432\u044B\u043F\u043E\u043B\u043D\u044F\u0435\u0442\u0441\u044F" };
    running = true;
    try {
      const { yandex_candidates, yandex_names, settings } = await chrome.storage.local.get(["yandex_candidates", "yandex_names", "settings"]);
      const candidates = Array.isArray(yandex_candidates) ? yandex_candidates : [];
      const names = yandex_names && typeof yandex_names === "object" ? { ...yandex_names } : {};
      const todo = candidates.map((c) => c.id).filter((id) => id.length <= 12 && (!names[id] || (names[id].m ? Date.now() - names[id].m > RETRY_MISSING_MS : names[id].c === void 0 || names[id].al === void 0)));
      const { yandexToken } = normalizeSettings(settings);
      const base = await apiBase();
      const { yandex_profile } = await chrome.storage.local.get("yandex_profile");
      let preferred = typeof yandex_profile === "string" ? yandex_profile : "";
      if (base === DEFAULT_API) await installHeaderRules();
      await setMeta({ running: true, error: "", done: 0, todo: todo.length });
      for (let i = 0; i < todo.length; i += BATCH) {
        const ids = todo.slice(i, i + BATCH);
        const attempts = [];
        let response = null;
        const custom = base !== DEFAULT_API;
        const order = custom ? [PROFILES[1]] : [...PROFILES].sort((a, b) => (b.name === preferred) - (a.name === preferred));
        for (const profile of order) {
          const headers = { "content-type": "application/x-www-form-urlencoded", accept: "application/json", "x-yandex-music-client": profile.client };
          if (yandexToken) headers.authorization = `OAuth ${yandexToken}`;
          try {
            response = await fetch(`${base}/tracks${custom ? "" : `?fck=${profile.tag}`}`, { method: "POST", headers, body: `track-ids=${ids.join(",")}`, credentials: "omit", cache: "no-store" });
          } catch {
            throw new Error("\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0441\u0432\u044F\u0437\u0430\u0442\u044C\u0441\u044F \u0441 \u042F\u043D\u0434\u0435\u043A\u0441 \u041C\u0443\u0437\u044B\u043A\u043E\u0439. \u041F\u0440\u043E\u0432\u0435\u0440\u044C\u0442\u0435, \u0447\u0442\u043E \u0432\u044B \u0440\u0430\u0437\u0440\u0435\u0448\u0438\u043B\u0438 \u0434\u043E\u0441\u0442\u0443\u043F \u043A api.music.yandex.net \u0438 \u0447\u0442\u043E \u0441\u0430\u0439\u0442 \u043E\u0442\u043A\u0440\u044B\u0432\u0430\u0435\u0442\u0441\u044F.");
          }
          if (response.ok) {
            if (!custom && preferred !== profile.name) {
              preferred = profile.name;
              await chrome.storage.local.set({ yandex_profile: profile.name });
            }
            break;
          }
          attempts.push({ name: profile.name, status: response.status, detail: await refusalDetail(response) });
          if (response.status !== 401 && response.status !== 403) break;
        }
        if (!response || !response.ok) throw new Error(describeHttp(attempts, !!yandexToken));
        let json;
        try {
          json = await response.json();
        } catch {
          throw new Error("\u042F\u043D\u0434\u0435\u043A\u0441 \u041C\u0443\u0437\u044B\u043A\u0430 \u043E\u0442\u0432\u0435\u0442\u0438\u043B\u0430 \u043D\u0435 \u0432 \u0442\u043E\u043C \u0444\u043E\u0440\u043C\u0430\u0442\u0435 (\u043D\u0435 JSON)");
        }
        const list = Array.isArray(json?.result) ? json.result : [];
        const answered = /* @__PURE__ */ new Set();
        for (const t of list) {
          const id = String(t?.id ?? "").split(":")[0];
          if (!/^\d{1,12}$/.test(id) || typeof t.title !== "string" || !t.title) continue;
          const artists = Array.isArray(t.artists) ? t.artists.map((a) => a && typeof a.name === "string" ? a.name : "").filter(Boolean) : [];
          const title = typeof t.version === "string" && t.version ? `${t.title} (${t.version})` : t.title;
          answered.add(id);
          names[id] = { t: title.slice(0, 300), a: artists.slice(0, 16).map((a) => a.slice(0, 200)) };
          if (Number.isFinite(t.durationMs) && t.durationMs > 0) names[id].d = Math.round(t.durationMs / 1e3);
          const cover = typeof t.coverUri === "string" ? t.coverUri : Array.isArray(t.albums) && typeof t.albums[0]?.coverUri === "string" ? t.albums[0].coverUri : "";
          names[id].al = (Array.isArray(t.albums) && typeof t.albums[0]?.title === "string" ? t.albums[0].title : "").slice(0, 300);
          names[id].c = cover.slice(0, 400);
        }
        for (const id of ids) if (!answered.has(id)) names[id] = { m: Date.now() };
        await chrome.storage.local.set({ yandex_names: names });
        await rebuildNames();
        await setMeta({ done: Math.min(todo.length, i + ids.length) });
        if (i + BATCH < todo.length) await sleep(PAUSE_MS);
      }
      const result = await rebuildNames();
      await setMeta({ running: false, error: "" });
      return { ok: true, ...result };
    } catch (error) {
      const message = String(error && error.message || error);
      await setMeta({ running: false, error: message });
      return { ok: false, error: message };
    } finally {
      running = false;
    }
  }

  // src/core/zip.js
  var ZIP_LIMITS = Object.freeze({ files: 2e3, fileBytes: 8 * 1024 * 1024, totalBytes: 24 * 1024 * 1024 });
  var u16 = (v, o) => v.getUint16(o, true);
  var u32 = (v, o) => v.getUint32(o, true);
  async function inflateRaw(bytes, limit) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    const reader = stream.getReader();
    const chunks = [];
    let size = 0;
    for (; ; ) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        throw new Error("\u0424\u0430\u0439\u043B \u0432 \u0430\u0440\u0445\u0438\u0432\u0435 \u0441\u043B\u0438\u0448\u043A\u043E\u043C \u0431\u043E\u043B\u044C\u0448\u043E\u0439");
      }
      chunks.push(value);
    }
    const out = new Uint8Array(size);
    let at = 0;
    for (const c of chunks) {
      out.set(c, at);
      at += c.length;
    }
    return out;
  }
  function safePath(path) {
    return typeof path === "string" && path.length > 0 && path.length < 300 && !path.startsWith("/") && !path.includes("\\") && !path.includes("\0") && !/(^|\/)\.\.?(\/|$)/.test(path) && !/^[A-Za-z]:/.test(path);
  }
  async function readZip(data, limits = ZIP_LIMITS) {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
      if (u32(view, i) === 101010256) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error("\u042D\u0442\u043E \u043D\u0435 zip-\u0430\u0440\u0445\u0438\u0432");
    const count = u16(view, eocd + 10);
    let at = u32(view, eocd + 16);
    if (count > limits.files) throw new Error("\u0412 \u0430\u0440\u0445\u0438\u0432\u0435 \u0441\u043B\u0438\u0448\u043A\u043E\u043C \u043C\u043D\u043E\u0433\u043E \u0444\u0430\u0439\u043B\u043E\u0432");
    const files = /* @__PURE__ */ new Map();
    let total = 0;
    for (let n = 0; n < count; n++) {
      if (at + 46 > bytes.length || u32(view, at) !== 33639248) throw new Error("\u0410\u0440\u0445\u0438\u0432 \u043F\u043E\u0432\u0440\u0435\u0436\u0434\u0451\u043D");
      const flags = u16(view, at + 8);
      const method = u16(view, at + 10);
      const compressed = u32(view, at + 20);
      const size = u32(view, at + 24);
      const nameLen = u16(view, at + 28);
      const extraLen = u16(view, at + 30);
      const commentLen = u16(view, at + 32);
      const local = u32(view, at + 42);
      const name = new TextDecoder("utf-8").decode(bytes.subarray(at + 46, at + 46 + nameLen));
      at += 46 + nameLen + extraLen + commentLen;
      if (name.endsWith("/")) continue;
      if (!safePath(name)) throw new Error(`\u041D\u0435\u0434\u043E\u043F\u0443\u0441\u0442\u0438\u043C\u044B\u0439 \u043F\u0443\u0442\u044C \u0432 \u0430\u0440\u0445\u0438\u0432\u0435: ${name.slice(0, 60)}`);
      if (flags & 1) throw new Error("\u0410\u0440\u0445\u0438\u0432 \u0437\u0430\u0448\u0438\u0444\u0440\u043E\u0432\u0430\u043D");
      if (size > limits.fileBytes) throw new Error("\u0424\u0430\u0439\u043B \u0432 \u0430\u0440\u0445\u0438\u0432\u0435 \u0441\u043B\u0438\u0448\u043A\u043E\u043C \u0431\u043E\u043B\u044C\u0448\u043E\u0439");
      total += size;
      if (total > limits.totalBytes) throw new Error("\u0410\u0440\u0445\u0438\u0432 \u0441\u043B\u0438\u0448\u043A\u043E\u043C \u0431\u043E\u043B\u044C\u0448\u043E\u0439");
      if (local + 30 > bytes.length || u32(view, local) !== 67324752) throw new Error("\u0410\u0440\u0445\u0438\u0432 \u043F\u043E\u0432\u0440\u0435\u0436\u0434\u0451\u043D");
      const start = local + 30 + u16(view, local + 26) + u16(view, local + 28);
      const raw = bytes.subarray(start, start + compressed);
      if (raw.length !== compressed) throw new Error("\u0410\u0440\u0445\u0438\u0432 \u043E\u0431\u0440\u0435\u0437\u0430\u043D");
      let content;
      if (method === 0) content = raw.slice();
      else if (method === 8) content = await inflateRaw(raw, limits.fileBytes);
      else throw new Error(`\u041D\u0435\u043F\u043E\u0434\u0434\u0435\u0440\u0436\u0438\u0432\u0430\u0435\u043C\u044B\u0439 \u0441\u043F\u043E\u0441\u043E\u0431 \u0441\u0436\u0430\u0442\u0438\u044F (${method})`);
      if (content.length !== size) throw new Error(`\u0420\u0430\u0437\u043C\u0435\u0440 \u0444\u0430\u0439\u043B\u0430 \u043D\u0435 \u0441\u0445\u043E\u0434\u0438\u0442\u0441\u044F: ${name.slice(0, 60)}`);
      files.set(name, content);
    }
    return files;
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
  async function checkFolder(handle, current) {
    if (!handle || handle.kind !== "directory") return { ok: false, reason: "\u042D\u0442\u043E \u043D\u0435 \u043F\u0430\u043F\u043A\u0430" };
    let manifest;
    try {
      manifest = JSON.parse(await readText(handle, "manifest.json"));
    } catch {
      return { ok: false, reason: "\u0412 \u0432\u044B\u0431\u0440\u0430\u043D\u043D\u043E\u0439 \u043F\u0430\u043F\u043A\u0435 \u043D\u0435\u0442 manifest.json. \u041D\u0443\u0436\u043D\u0430 \u043F\u0430\u043F\u043A\u0430, \u043A\u043E\u0442\u043E\u0440\u0443\u044E \u0432\u044B \u0437\u0430\u0433\u0440\u0443\u0436\u0430\u043B\u0438 \u0432 chrome://extensions (\u0442\u0430, \u0433\u0434\u0435 \u043B\u0435\u0436\u0430\u0442 manifest.json \u0438 background.js)." };
    }
    if (manifest.name !== current.name) return { ok: false, reason: "\u0412 \u044D\u0442\u043E\u0439 \u043F\u0430\u043F\u043A\u0435 \u043B\u0435\u0436\u0438\u0442 \u0434\u0440\u0443\u0433\u043E\u0435 \u0440\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u0438\u0435." };
    if (manifest.version !== current.version) return { ok: false, reason: `\u0412 \u044D\u0442\u043E\u0439 \u043F\u0430\u043F\u043A\u0435 \u0432\u0435\u0440\u0441\u0438\u044F ${manifest.version}, \u0430 \u0443\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D\u0430 ${current.version}: \u044D\u0442\u043E \u043D\u0435 \u0442\u0430 \u043F\u0430\u043F\u043A\u0430, \u0438\u0437 \u043A\u043E\u0442\u043E\u0440\u043E\u0439 \u0437\u0430\u0433\u0440\u0443\u0436\u0435\u043D\u043E \u0440\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u0438\u0435.` };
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

  // src/core/update.js
  var UPDATE_REPO = "vampirelol1/F_ckCencorVK";
  var UPDATE_BRANCH = "main";
  var PACKAGE_DIR = "extension";
  var rawUrl = (path, repo = UPDATE_REPO, branch = UPDATE_BRANCH) => `https://raw.githubusercontent.com/${repo}/${branch}/${path}`;
  var archiveUrl = (repo = UPDATE_REPO, branch = UPDATE_BRANCH) => `https://github.com/${repo}/archive/refs/heads/${branch}.zip`;
  function compareVersions2(a, b) {
    const parse = (v) => typeof v === "string" && /^\d+(?:\.\d+){0,3}$/.test(v.trim()) ? v.trim().split(".").map(Number) : [0];
    const x = parse(a);
    const y = parse(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      const d = (x[i] || 0) - (y[i] || 0);
      if (d) return d;
    }
    return 0;
  }
  function parseChangelog(text, current, latest) {
    if (typeof text !== "string") return [];
    const sections = [];
    let now = null;
    for (const raw of text.split(/\r?\n/)) {
      const head = raw.match(/^##\s+\[?v?(\d+(?:\.\d+){0,3})\]?\s*(?:[—–-]\s*(.*))?$/);
      if (head) {
        now = { version: head[1], date: (head[2] || "").trim().slice(0, 40), lines: [] };
        sections.push(now);
        continue;
      }
      const item = raw.match(/^\s*[-*]\s+(.+)$/);
      if (now && item && now.lines.length < 30) now.lines.push(item[1].trim().slice(0, 300));
    }
    return sections.filter((s) => compareVersions2(s.version, current) > 0 && compareVersions2(s.version, latest) <= 0).sort((a, b) => compareVersions2(b.version, a.version)).slice(0, 12);
  }
  var REQUIRED = ["manifest.json", "background.js", "content.js", "inject.js", "popup.html", "popup.js"];
  function pickPackage(entries, current) {
    const prefixes = /* @__PURE__ */ new Set();
    for (const path of entries.keys()) {
      const m = path.match(new RegExp(`^([^/]+)/${PACKAGE_DIR}/manifest\\.json$`));
      if (m) prefixes.add(m[1]);
    }
    if (prefixes.size !== 1) throw new Error(`\u0412 \u0430\u0440\u0445\u0438\u0432\u0435 \u043D\u0435\u0442 \u043F\u0430\u043F\u043A\u0438 \xAB${PACKAGE_DIR}\xBB \u0441 \u0440\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u0438\u0435\u043C`);
    const root = `${[...prefixes][0]}/${PACKAGE_DIR}/`;
    const files = [];
    for (const [path, bytes] of entries) if (path.startsWith(root)) files.push({ path: path.slice(root.length), bytes });
    for (const need of REQUIRED) if (!files.some((f) => f.path === need)) throw new Error(`\u0412 \u043F\u0430\u043A\u0435\u0442\u0435 \u043D\u0435 \u0445\u0432\u0430\u0442\u0430\u0435\u0442 \u0444\u0430\u0439\u043B\u0430 ${need}`);
    let manifest;
    try {
      manifest = JSON.parse(new TextDecoder().decode(files.find((f) => f.path === "manifest.json").bytes));
    } catch {
      throw new Error("manifest.json \u0432 \u043F\u0430\u043A\u0435\u0442\u0435 \u043D\u0435 \u0447\u0438\u0442\u0430\u0435\u0442\u0441\u044F");
    }
    if (manifest.manifest_version !== 3 || typeof manifest.version !== "string") throw new Error("\u042D\u0442\u043E \u043D\u0435 \u043F\u0430\u043A\u0435\u0442 \u0440\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u0438\u044F");
    if (current?.name && manifest.name !== current.name) throw new Error("\u041F\u0430\u043A\u0435\u0442 \u043E\u0442 \u0434\u0440\u0443\u0433\u043E\u0433\u043E \u0440\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u0438\u044F");
    if (current?.version && compareVersions2(manifest.version, current.version) <= 0) throw new Error(`\u0412 \u043F\u0430\u043A\u0435\u0442\u0435 \u0432\u0435\u0440\u0441\u0438\u044F ${manifest.version}, \u043E\u043D\u0430 \u043D\u0435 \u043D\u043E\u0432\u0435\u0435 \u0443\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D\u043D\u043E\u0439`);
    return { version: manifest.version, files };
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
  var putStaged = (pkg) => put("staged", pkg);
  var clearStaged = () => del("staged");
  var getFolder = () => get("folder");

  // src/background/selfupdate.js
  var UPDATE_ALARM = "fckcensor-vk-selfupdate";
  var MAX_TEXT = 2e5;
  async function sources() {
    if (false) {
      const { selfupdate_base: base } = await chrome.storage.local.get("selfupdate_base");
      if (typeof base === "string" && base) return { raw: (path) => `${base}/${path}`, zip: `${base}/archive.zip` };
    }
    return { raw: (path) => rawUrl(path), zip: archiveUrl() };
  }
  async function fetchChecked(url, { limit }) {
    const response = await fetch(url, { cache: "no-store", credentials: "omit", redirect: "follow" });
    if (!response.ok) throw new Error(`GitHub \u043E\u0442\u0432\u0435\u0442\u0438\u043B ${response.status}`);
    if (Number(response.headers.get("content-length")) > limit) throw new Error("\u041E\u0442\u0432\u0435\u0442 \u0441\u043B\u0438\u0448\u043A\u043E\u043C \u0431\u043E\u043B\u044C\u0448\u043E\u0439");
    return response;
  }
  var getMeta = async () => (await chrome.storage.local.get("selfupdate_meta")).selfupdate_meta || {};
  var setMeta2 = async (patch) => chrome.storage.local.set({ selfupdate_meta: { ...await getMeta(), ...patch } });
  async function showBadge(on) {
    try {
      await chrome.action.setBadgeText({ text: on ? "\u2191" : "" });
      if (on) await chrome.action.setBadgeBackgroundColor({ color: "#5557ee" });
    } catch {
    }
  }
  async function stage(latest, current) {
    const staged = await getStaged();
    if (staged && compareVersions2(staged.version, current.version) > 0 && compareVersions2(staged.version, latest) >= 0) return staged;
    const src = await sources();
    const response = await fetchChecked(src.zip, { limit: 20 * 1024 * 1024 });
    const pkg = pickPackage(await readZip(await response.arrayBuffer()), current);
    await putStaged(pkg);
    return pkg;
  }
  async function applyStaged({ ask = false, folder } = {}) {
    const current = chrome.runtime.getManifest();
    const staged = await getStaged();
    if (!staged) return { ok: false, error: "\u041E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u0438\u0435 \u0435\u0449\u0451 \u043D\u0435 \u0441\u043A\u0430\u0447\u0430\u043D\u043E" };
    if (compareVersions2(staged.version, current.version) <= 0) {
      await clearStaged();
      return { ok: false, error: "\u0423\u0436\u0435 \u0443\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D\u0430 \u044D\u0442\u0430 \u0432\u0435\u0440\u0441\u0438\u044F" };
    }
    const handle = folder || await getFolder();
    if (!handle) return { ok: false, need: "folder" };
    const opts = { mode: "readwrite" };
    if (await handle.queryPermission(opts) !== "granted") {
      if (!ask || await handle.requestPermission(opts) !== "granted") return { ok: false, need: "permission" };
    }
    const check = await checkFolder(handle, current);
    if (!check.ok) return { ok: false, need: "folder", error: check.reason };
    try {
      await installFiles(handle, staged.files);
    } catch (error) {
      return { ok: false, error: `\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0437\u0430\u043F\u0438\u0441\u0430\u0442\u044C \u0444\u0430\u0439\u043B\u044B: ${String(error && error.message || error)}` };
    }
    await clearStaged();
    await setMeta2({ installedVersion: staged.version, available: false, error: "" });
    await showBadge(false);
    return { ok: true, version: staged.version };
  }
  function reloadSoon() {
    if (false) return;
    setTimeout(() => chrome.runtime.reload(), 300);
  }
  async function checkForUpdate({ auto = false } = {}) {
    const current = chrome.runtime.getManifest();
    try {
      const src = await sources();
      const response = await fetchChecked(src.raw("extension/manifest.json"), { limit: MAX_TEXT });
      const remote = JSON.parse((await response.text()).slice(0, MAX_TEXT));
      const latest = typeof remote.version === "string" ? remote.version : "";
      if (!latest) throw new Error("\u0412 \u0440\u0435\u043F\u043E\u0437\u0438\u0442\u043E\u0440\u0438\u0438 \u043D\u0435\u0442 \u0432\u0435\u0440\u0441\u0438\u0438 \u0440\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u0438\u044F");
      if (compareVersions2(latest, current.version) <= 0) {
        await clearStaged();
        await setMeta2({ checkedAt: Date.now(), latest, available: false, notes: [], error: "" });
        await showBadge(false);
        return { ok: true, available: false, latest };
      }
      let notes = [];
      try {
        const log = await fetchChecked(src.raw("CHANGELOG.md"), { limit: MAX_TEXT });
        notes = parseChangelog((await log.text()).slice(0, MAX_TEXT), current.version, latest);
      } catch {
      }
      await setMeta2({ checkedAt: Date.now(), latest, available: true, notes, error: "", staged: false });
      await showBadge(true);
      const pkg = await stage(latest, current);
      await setMeta2({ staged: true, latest: pkg.version });
      if (auto) {
        const done = await applyStaged({ ask: false });
        if (done.ok) return { ok: true, installed: done.version };
      }
      return { ok: true, available: true, latest: pkg.version, staged: true };
    } catch (error) {
      const message = String(error && error.message || error);
      await setMeta2({ checkedAt: Date.now(), error: message });
      return { ok: false, error: message };
    }
  }

  // src/background/index.js
  var ALARM = "fckcensor-vk-refresh";
  var MAX_BYTES = 32 * 1024 * 1024;
  async function getSettings() {
    const { settings } = await chrome.storage.local.get("settings");
    return normalizeSettings(settings);
  }
  async function getMeta2() {
    const { remote_meta } = await chrome.storage.local.get("remote_meta");
    return remote_meta || {};
  }
  var clearList = () => chrome.storage.local.set({ remote_entries: [], remote_meta: {}, yandex_candidates: [], remote_names: [], yandex_meta: {} });
  var setMeta3 = (patch) => getMeta2().then((meta) => chrome.storage.local.set({ remote_meta: { ...meta, ...patch } }));
  async function autoResolveNames() {
    try {
      const { yandex_api_base: custom } = await chrome.storage.local.get("yandex_api_base");
      const origin = new URL(typeof custom === "string" && safeUrl(custom) ? custom : "https://api.music.yandex.net").origin + "/*";
      if (await chrome.permissions.contains({ origins: [origin] })) await resolveNames();
    } catch {
    }
  }
  async function refreshList({ force = false } = {}) {
    const settings = await getSettings();
    const meta = await getMeta2();
    if (!settings.listUrl) {
      if (meta.url) await clearList();
      return { ok: true, skipped: true };
    }
    if (meta.url && meta.url !== settings.listUrl) {
      await clearList();
      meta.etag = "";
    }
    const headers = {};
    if (!force && meta.url === settings.listUrl && meta.etag) headers["If-None-Match"] = meta.etag;
    try {
      const response = await fetch(settings.listUrl, { headers, cache: "no-store", credentials: "omit", redirect: "follow" });
      if (response.status === 304) {
        await setMeta3({ checkedAt: Date.now(), error: "" });
        return { ok: true, unchanged: true };
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      if (Number(response.headers.get("content-length")) > MAX_BYTES) throw new Error("\u0421\u043F\u0438\u0441\u043E\u043A \u0441\u043B\u0438\u0448\u043A\u043E\u043C \u0431\u043E\u043B\u044C\u0448\u043E\u0439");
      const text = await response.text();
      if (text.length > MAX_BYTES) throw new Error("\u0421\u043F\u0438\u0441\u043E\u043A \u0441\u043B\u0438\u0448\u043A\u043E\u043C \u0431\u043E\u043B\u044C\u0448\u043E\u0439");
      let json;
      try {
        json = JSON.parse(text);
      } catch {
        throw new Error("\u041E\u0442\u0432\u0435\u0442 \u043D\u0435 \u044F\u0432\u043B\u044F\u0435\u0442\u0441\u044F JSON");
      }
      const common = { url: settings.listUrl, etag: response.headers.get("etag") || "", fetchedAt: Date.now(), checkedAt: Date.now(), error: "" };
      if (isYandexList(json)) {
        const { candidates, stats: stats2 } = compileYandexList(json);
        await chrome.storage.local.set({ remote_entries: [], yandex_candidates: candidates, remote_meta: { ...common, kind: "yandex", count: candidates.length, stats: stats2 } });
        const names = await rebuildNames();
        if (!force) autoResolveNames();
        return { ok: true, kind: "yandex", count: candidates.length, stats: stats2, ...names };
      }
      const { entries, stats } = compileList(json, { extVersion: chrome.runtime.getManifest().version });
      await chrome.storage.local.set({ remote_entries: [...entries], yandex_candidates: [], remote_names: [], remote_meta: { ...common, kind: "native", count: entries.size, stats } });
      return { ok: true, count: entries.size, stats };
    } catch (error) {
      const message = String(error && error.message || error);
      await setMeta3({ url: meta.url || settings.listUrl, checkedAt: Date.now(), error: message });
      return { ok: false, error: message };
    }
  }
  async function scheduleAlarm() {
    const { refreshHours } = await getSettings();
    await chrome.alarms.create(ALARM, { delayInMinutes: 1, periodInMinutes: Math.max(60, refreshHours * 60) });
  }
  chrome.alarms.get(ALARM).then((alarm) => {
    if (!alarm) scheduleAlarm();
  });
  var scheduleUpdateCheck = () => chrome.alarms.create(UPDATE_ALARM, { delayInMinutes: 2, periodInMinutes: 60 });
  chrome.alarms.get(UPDATE_ALARM).then((alarm) => {
    if (!alarm) scheduleUpdateCheck();
  });
  chrome.runtime.onInstalled.addListener(async (details) => {
    scheduleUpdateCheck();
    const { settings } = await chrome.storage.local.get("settings");
    if (!settings) await chrome.storage.local.set({ settings: DEFAULT_SETTINGS });
    await scheduleAlarm();
    if (details.reason === "install" || details.reason === "update") refreshList({ force: details.reason === "update" }).then(() => autoResolveNames());
    if (details.reason === "update") rebuildNames().catch(() => {
    });
  });
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM) refreshList();
    if (alarm.name === UPDATE_ALARM) {
      checkForUpdate({ auto: true }).then((result) => {
        if (result.installed) reloadSoon();
      });
    }
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.settings) {
      const before = normalizeSettings(changes.settings.oldValue);
      const after = normalizeSettings(changes.settings.newValue);
      if (before.refreshHours !== after.refreshHours) scheduleAlarm();
    }
  });
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "fck:resolve-names") {
      resolveNames().then(sendResponse);
      return true;
    }
    if (message?.type === "fck:selfupdate-check") {
      checkForUpdate({ auto: message.auto === true }).then((result) => {
        if (result.installed) reloadSoon();
        sendResponse(result);
      });
      return true;
    }
    if (message?.type === "fck:selfupdate-apply") {
      applyStaged({ ask: false }).then((result) => {
        if (result.ok) reloadSoon();
        sendResponse(result);
      });
      return true;
    }
    if (message?.type === "fck:refresh") {
      refreshList({ force: message.force === true }).then(sendResponse);
      return true;
    }
  });
  chrome.commands.onCommand.addListener(async (command) => {
    if (command !== "open-editor") return;
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tab?.id !== void 0) chrome.tabs.sendMessage(tab.id, { type: "fck:open-editor" }).catch(() => {
    });
  });
})();
