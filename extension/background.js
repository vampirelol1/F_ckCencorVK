(() => {
  // src/core/ids.js
  var KEY_RE = /^-?\d{1,20}_\d{1,20}$/;
  function isTrackKey(value) {
    return typeof value === "string" && KEY_RE.test(value);
  }

  // src/core/audio-item.js
  var DEFAULT_INDEX = Object.freeze({ id: 0, owner: 1, url: 2, title: 3, artist: 4, duration: 5, covers: 14, subtitle: 16 });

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
  var LYRICS_HOST = "raw.githubusercontent.com";
  function lyricsAddress(meta) {
    const raw = meta && typeof meta === "object" && meta.__fckCensor && typeof meta.__fckCensor.lyrics === "string" ? meta.__fckCensor.lyrics : "";
    if (!raw || raw.length > 300) return "";
    const url = safeUrl(withScheme(raw));
    try {
      return url && new URL(url).hostname === LYRICS_HOST ? url : "";
    } catch {
      return "";
    }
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
        if (!album || typeof album !== "object" || !Array.isArray(album.volumes)) continue;
        const rawTitle = typeof album.title === "string" ? cleanText(album.title) : "";
        const title = rawTitle && rawTitle.length <= LIMITS.text ? rawTitle : "";
        const artists = Array.isArray(album.artists) ? album.artists.map((a) => a && typeof a.name === "string" ? cleanText(a.name) : "").filter((a) => a && a.length <= LIMITS.text).slice(0, 16) : [];
        const cover = typeof album.coverUri === "string" && album.coverUri.length <= 400 ? album.coverUri : "";
        const date = typeof album.releaseDate === "string" && /^\d{4}-\d{2}-\d{2}/.test(album.releaseDate) ? album.releaseDate.slice(0, 10) : "";
        const year = date ? Number(date.slice(0, 4)) : Number.isInteger(album.year) && album.year > 1900 && album.year < 2200 ? album.year : 0;
        const type = album.type === "single" || album.type === "compilation" ? album.type : "";
        const volumeTracks = album.volumes.flatMap((v) => Array.isArray(v) ? v : []).filter((t) => t && t.id !== void 0);
        const trackCount = volumeTracks.length;
        if (!title && !artists.length && !cover && !year && !date && !type) continue;
        for (const t of volumeTracks) {
          const tid = String(t.id);
          const prev = albumOf.get(tid) || {};
          albumOf.set(tid, {
            title: prev.title || title,
            artists: prev.artists?.length ? prev.artists : artists,
            cover: prev.cover || cover,
            year: prev.year || year,
            date: prev.date || date,
            type: prev.type || type,
            trackCount: prev.trackCount || trackCount
          });
        }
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
          const alInfo = albumOf.get(id);
          if (alInfo) {
            if (alInfo.title) candidate.album = alInfo.title;
            if (alInfo.artists?.length) candidate.albumArtists = alInfo.artists;
            if (!candidate.cover && alInfo.cover) candidate.cover = alInfo.cover;
            if (alInfo.year) candidate.year = alInfo.year;
            if (alInfo.date) candidate.date = alInfo.date;
            if (alInfo.type) candidate.albumType = alInfo.type;
            if (alInfo.trackCount > 0) candidate.trackCount = alInfo.trackCount;
          }
          const ly = lyricsAddress(m);
          if (ly) candidate.ly = ly;
          byId.set(id, candidate);
        }
      }
    }
    for (const [id, m] of Object.entries(meta)) {
      if (byId.size >= LIMITS.maxEntries) break;
      if (byId.has(id) || !YANDEX_ID.test(id) || m === null || typeof m !== "object") continue;
      const title = typeof m.title === "string" ? cleanText(m.title) : "";
      const ly = lyricsAddress(m);
      if ((!title || title.length > LIMITS.text) && !ly) continue;
      const candidate = { id, url: "", titleOnly: true };
      if (title && title.length <= LIMITS.text) candidate.title = title;
      if (ly) candidate.ly = ly;
      if (Array.isArray(m.artists)) {
        const artists = m.artists.map((a) => a && typeof a.name === "string" ? cleanText(a.name) : "").filter((a) => a && a.length <= LIMITS.text).slice(0, 16);
        if (artists.length) candidate.artists = artists;
      }
      byId.set(id, candidate);
    }
    stats.tracks = byId.size;
    return { candidates: [...byId.values()], stats };
  }
  function compileExtraNames(json, { extVersion = "0.0.0" } = {}) {
    const candidates = [];
    let rejected = 0;
    if (json === null || typeof json !== "object" || Array.isArray(json)) return { candidates, rejected };
    if (json.schema !== void 0 && json.schema !== 1) return { candidates, rejected };
    const sources2 = Array.isArray(json.sources) ? json.sources : [json];
    const cleanArtistList = (value) => {
      const raw = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[,;]/) : [];
      return raw.map((a) => typeof a === "string" ? cleanText(a) : "").filter((a) => a && a.length <= LIMITS.text).slice(0, 16);
    };
    for (const source of sources2) {
      if (source === null || typeof source !== "object" || Array.isArray(source)) continue;
      if (typeof source.minVersion === "string" && compareVersions(extVersion, source.minVersion) < 0) continue;
      if (!Array.isArray(source.byName)) continue;
      for (const raw of source.byName) {
        if (candidates.length >= LIMITS.maxEntries) break;
        if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
          rejected++;
          continue;
        }
        const title = typeof raw.title === "string" ? cleanText(raw.title) : "";
        const artists = cleanArtistList(raw.artists ?? raw.artist);
        const titleOnly = raw.titleOnly === true;
        const url = titleOnly ? "" : safeUrl(raw.url);
        if (!title || title.length > LIMITS.text || !artists.length || !titleOnly && !url) {
          rejected++;
          continue;
        }
        const candidate = { id: `extra_${candidates.length}`, url: url || "", title, artists };
        if (titleOnly) candidate.titleOnly = true;
        if (Number.isFinite(raw.durationSec) && raw.durationSec > 0 && raw.durationSec <= LIMITS.maxDuration) {
          candidate.durationSec = Math.round(raw.durationSec);
        }
        if (typeof raw.album === "string") {
          const album = cleanText(raw.album);
          if (album && album.length <= LIMITS.text) candidate.album = album;
        }
        const albumArtists = cleanArtistList(raw.albumArtists);
        if (albumArtists.length) candidate.albumArtists = albumArtists;
        if (typeof raw.cover === "string" && raw.cover.length <= 400) {
          const cover = safeUrl(raw.cover);
          if (cover) candidate.cover = cover;
        }
        if (Number.isInteger(raw.year) && raw.year > 1900 && raw.year < 2200) candidate.year = raw.year;
        if (typeof raw.date === "string" && /^\d{4}-\d{2}-\d{2}/.test(raw.date)) candidate.date = raw.date.slice(0, 10);
        if (raw.albumType === "single" || raw.albumType === "compilation") candidate.albumType = raw.albumType;
        if (typeof raw.lyrics === "string" && raw.lyrics.length <= 300) {
          const ly = safeUrl(raw.lyrics);
          try {
            if (ly && new URL(ly).hostname === LYRICS_HOST) candidate.ly = ly;
          } catch {
          }
        }
        candidates.push(candidate);
      }
    }
    return { candidates, rejected };
  }
  function mergeExtraLists(remoteJson, bundledJson) {
    const remote = remoteJson && typeof remoteJson === "object" && !Array.isArray(remoteJson) ? remoteJson : null;
    const bundled = bundledJson && typeof bundledJson === "object" && !Array.isArray(bundledJson) ? bundledJson : null;
    if (!remote) return bundled || { schema: 1, tracks: {}, byName: [] };
    if (!bundled) return remote;
    const tracks = {
      ...bundled.tracks && typeof bundled.tracks === "object" ? bundled.tracks : {},
      ...remote.tracks && typeof remote.tracks === "object" ? remote.tracks : {}
    };
    const keyOf = (item) => {
      if (!item || typeof item !== "object") return "";
      const t = typeof item.title === "string" ? item.title.normalize("NFKC").toLowerCase().replace(/ё/g, "\u0435").replace(/[^\p{L}\p{N}]+/gu, " ").trim() : "";
      const aList = Array.isArray(item.artists) ? item.artists : typeof item.artist === "string" ? [item.artist] : [];
      const a = typeof aList[0] === "string" ? aList[0].normalize("NFKC").toLowerCase().replace(/ё/g, "\u0435").replace(/[^\p{L}\p{N}]+/gu, " ").trim() : "";
      return t && a ? `${t}\0${a}` : "";
    };
    const remoteByName = Array.isArray(remote.byName) ? remote.byName : [];
    const bundledByName = Array.isArray(bundled.byName) ? bundled.byName : [];
    const bundledMap = /* @__PURE__ */ new Map();
    for (const item of bundledByName) {
      const k = keyOf(item);
      if (k && !bundledMap.has(k)) bundledMap.set(k, item);
    }
    const mergedByName = [];
    const seen = /* @__PURE__ */ new Set();
    for (const item of remoteByName) {
      const k = keyOf(item);
      if (k) {
        seen.add(k);
        const local = bundledMap.get(k);
        mergedByName.push(local ? { ...local, ...item } : item);
      } else {
        mergedByName.push(item);
      }
    }
    for (const item of bundledByName) {
      const k = keyOf(item);
      if (!k || !seen.has(k)) mergedByName.push(item);
    }
    return { ...bundled, ...remote, schema: 1, tracks, byName: mergedByName };
  }
  function mergeYandexCandidates(primary, secondary) {
    const byId = /* @__PURE__ */ new Map();
    for (const c of Array.isArray(primary) ? primary : []) {
      if (!c || typeof c !== "object" || typeof c.id !== "string" || !c.id) continue;
      byId.set(c.id, { ...c });
    }
    let added = 0;
    let enriched = 0;
    const strFields = ["title", "cover", "album", "albumType", "date", "ly"];
    const numFields = ["year", "trackCount", "durationSec"];
    const arrFields = ["artists", "albumArtists"];
    for (const s of Array.isArray(secondary) ? secondary : []) {
      if (!s || typeof s !== "object" || typeof s.id !== "string" || !s.id) continue;
      const cur = byId.get(s.id);
      if (!cur) {
        byId.set(s.id, { ...s });
        added++;
        continue;
      }
      let changed = false;
      if (!s.titleOnly && s.url) {
        const prevDur = cur.durationSec || 0;
        if (cur.url !== s.url || cur.titleOnly) {
          cur.url = s.url;
          delete cur.titleOnly;
          changed = true;
        }
        if (s.durationSec > 0) {
          if (prevDur > 0 && Math.abs(prevDur - s.durationSec) > 6 && !cur.altDurationSec) {
            cur.altDurationSec = prevDur;
          }
          if (cur.durationSec !== s.durationSec) {
            cur.durationSec = s.durationSec;
            changed = true;
          }
        }
      }
      for (const k of strFields) {
        if (!cur[k] && typeof s[k] === "string" && s[k]) {
          cur[k] = s[k];
          changed = true;
        }
      }
      for (const k of numFields) {
        if (!(cur[k] > 0) && s[k] > 0) {
          cur[k] = s[k];
          changed = true;
        }
      }
      for (const k of arrFields) {
        if ((!Array.isArray(cur[k]) || !cur[k].length) && Array.isArray(s[k]) && s[k].length) {
          cur[k] = [...s[k]];
          changed = true;
        }
      }
      if (cur.durationSec > 0 && s.durationSec > 0 && Math.abs(cur.durationSec - s.durationSec) > 6 && !cur.altDurationSec) {
        cur.altDurationSec = s.durationSec;
        changed = true;
      }
      if (changed) enriched++;
    }
    return { candidates: [...byId.values()], added, enriched };
  }

  // src/core/names.js
  var DURATION_TOLERANCE = 6;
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
  var SLOW_COVER_HOST = /(?:^|\.)genius\.com$/i;
  function pickCover(listCover, yandexCover) {
    const a = coverAddress(listCover);
    const b = coverAddress(yandexCover);
    if (!a) return b;
    if (!b) return a;
    try {
      if (SLOW_COVER_HOST.test(new URL(a).hostname)) return b;
    } catch {
    }
    return a;
  }
  function maskPattern(title) {
    if (typeof title !== "string" || !title.includes("*")) return null;
    const clean = title.normalize("NFKC").toLowerCase().replace(/ё/g, "\u0435").replace(BRACKET_CREDIT, " ").replace(TAIL_CREDIT, " ");
    const parts = clean.split(/\*+/);
    if (parts.join("").replace(NON_WORD, "").length < 2) return null;
    const source = parts.map((p) => p.replace(NON_WORD, " ").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\p{L}\\p{N}]+").replace(/ +/g, " ").trim();
    try {
      return new RegExp(`^${source}$`, "u");
    } catch {
      return null;
    }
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
      const A = (c.artists?.length ? c.artists : n?.a || []).map((a) => String(a).slice(0, 200)).slice(0, 16);
      const cv = pickCover(c.cover, n?.c);
      const al = (typeof c.album === "string" && c.album ? c.album : typeof n?.al === "string" ? n.al : "").slice(0, 300);
      const cArtistsNorm = Array.isArray(c.artists) ? unique(c.artists.map(normArtist)) : [];
      const nArtistsNorm = Array.isArray(n?.a) ? unique(n.a.map(normArtist)) : [];
      const nAlbumArtistsNorm = Array.isArray(n?.aa) ? unique(n.aa.map(normArtist)) : [];
      const yandexAllArtists = unique([...nArtistsNorm, ...nAlbumArtistsNorm]);
      const yandexMismatch = cArtistsNorm.length > 0 && yandexAllArtists.length > 0 && !yandexAllArtists.some((a) => cArtistsNorm.includes(a));
      let aa = [];
      if (Array.isArray(c.albumArtists) && c.albumArtists.length) aa = unique(c.albumArtists.map(normArtist));
      else if (yandexMismatch) aa = cArtistsNorm;
      else if (nAlbumArtistsNorm.length) aa = nAlbumArtistsNorm;
      const y = c.year > 0 ? c.year : !yandexMismatch && n?.y > 0 ? n.y : 0;
      const rd = typeof c.date === "string" && c.date ? c.date : !yandexMismatch && typeof n?.rd === "string" ? n.rd : "";
      const at = c.albumType || (!yandexMismatch && (n?.at === "single" || n?.at === "compilation") ? n.at : "");
      const tc = c.trackCount > 0 ? c.trackCount : !yandexMismatch && n?.tc > 0 ? n.tc : 0;
      const altAl = !yandexMismatch && typeof n?.al === "string" && n.al && normTitle(n.al) !== normTitle(al) ? n.al.slice(0, 300) : "";
      const came = { ...y > 0 ? { y } : {}, ...rd ? { rd } : {}, ...at ? { at } : {}, ...tc > 0 ? { tc } : {}, ...altAl ? { aal: altAl } : {} };
      const cNorm = normTitle(c.title);
      const nNorm = normTitle(n?.t);
      const ds = [];
      const addAltDur = (sec) => {
        if (sec > 0 && d > 0 && Math.abs(sec - d) > DURATION_TOLERANCE && !ds.some((x) => Math.abs(x - sec) <= DURATION_TOLERANCE)) ds.push(sec);
      };
      if (!yandexMismatch && n?.d > 0) addAltDur(n.d);
      if (c.altDurationSec > 0) addAltDur(c.altDurationSec);
      for (const t of titles) {
        const rn = !yandexMismatch && cNorm && t === nNorm && t !== cNorm ? { rn: 1 } : {};
        entries.push({ t, a: artists, d, ...ds.length ? { ds } : {}, u: c.titleOnly ? "" : c.url, T, A, ...aa.length ? { aa } : {}, ...cv ? { cv } : {}, ...al ? { al } : {}, ...c.ly ? { ly: c.ly } : {}, ...came, ...rn });
      }
    }
    return { entries, unresolved };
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

  // list/extra.json
  var extra_default = {
    schema: 1,
    tracks: {},
    byName: [
      {
        title: "\u0410\u0440\u0442\u0443\u0440",
        artists: ["163ONMYNECK", "MAYOT"],
        url: "https://raw.githubusercontent.com/vampirelol1/F_ckCencorVK/main/tracks/163onmyneck-artur.mp3",
        durationSec: 150,
        album: "NO OFFENCE",
        albumArtists: ["163ONMYNECK"],
        year: 2023
      },
      {
        title: "\u0416\u0438\u0437\u043D\u044C",
        artists: ["FACE"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_14/refs/heads/main/tracks/600000001000167",
        durationSec: 123,
        album: "HATE LOVE",
        albumArtists: ["FACE"],
        year: 2017,
        date: "2017-04-08",
        cover: "https://raw.githubusercontent.com/vampirelol1/F_ckCencorVK/main/covers/face-hate-love.jpg"
      },
      {
        title: "\u0410\u043D\u0442\u0438\u0434\u0435\u043F\u0440\u0435\u0441\u0441\u0430\u043D\u0442",
        artists: ["FACE"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_14/refs/heads/main/tracks/600000001000165",
        durationSec: 120,
        album: "HATE LOVE",
        albumArtists: ["FACE"],
        year: 2017,
        date: "2017-04-08",
        cover: "https://raw.githubusercontent.com/vampirelol1/F_ckCencorVK/main/covers/face-hate-love.jpg"
      },
      {
        title: "\u0415\u0441\u043B\u0438 \u0440\u044D\u043F \u043D\u0435 \u0434\u0430\u0441\u0442 \u043C\u043D\u0435 \u0434\u0435\u043D\u0435\u0433",
        artists: ["FACE"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_14/refs/heads/main/tracks/600000001000161",
        durationSec: 131,
        album: "HATE LOVE",
        albumArtists: ["FACE"],
        year: 2017,
        date: "2017-04-08",
        cover: "https://raw.githubusercontent.com/vampirelol1/F_ckCencorVK/main/covers/face-hate-love.jpg"
      },
      {
        title: "\u0412 \u043A\u043E\u043C\u043D\u0430\u0442\u0430\u0445 \u0442\u044C\u043C\u044B",
        artists: ["FACE"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_14/refs/heads/main/tracks/600000001000162",
        durationSec: 178,
        album: "HATE LOVE",
        albumArtists: ["FACE"],
        year: 2017,
        date: "2017-04-08",
        cover: "https://raw.githubusercontent.com/vampirelol1/F_ckCencorVK/main/covers/face-hate-love.jpg"
      },
      {
        title: "\u0416\u0438\u0437\u043D\u044C \u043F\u043E\u0441\u043B\u0435 \u0441\u043C\u0435\u0440\u0442\u0438",
        artists: ["FACE"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_14/refs/heads/main/tracks/600000001000163",
        durationSec: 24,
        album: "HATE LOVE",
        albumArtists: ["FACE"],
        year: 2017,
        date: "2017-04-08",
        cover: "https://raw.githubusercontent.com/vampirelol1/F_ckCencorVK/main/covers/face-hate-love.jpg"
      },
      {
        title: "\u0414\u0438\u043A \u043F\u0438\u043A (\u0411\u043E\u043D\u0443\u0441-\u0442\u0440\u0435\u043A)",
        artists: ["FACE"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_14/refs/heads/main/tracks/600000001000164",
        durationSec: 193,
        album: "HATE LOVE",
        albumArtists: ["FACE"],
        year: 2017,
        date: "2017-04-08",
        cover: "https://raw.githubusercontent.com/vampirelol1/F_ckCencorVK/main/covers/face-hate-love.jpg"
      },
      {
        title: "\u0422\u044B \u043B\u044E\u0431\u0438\u0448\u044C \u0442\u0440\u0430\u0432\u043A\u0443",
        artists: ["CUPSIZE"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_01/refs/heads/main/tracks/110945091",
        durationSec: 123,
        album: "\u0415\u0431\u0438 \u043C\u0435\u043D\u044F, \u043C\u0430\u043B\u044B\u0448\u043A\u0430",
        albumArtists: ["CUPSIZE"],
        year: 2023,
        date: "2023-01-27",
        cover: "https://raw.githubusercontent.com/fcensor-data/FkCensorData/refs/heads/main/covers/2000000004.png",
        lyrics: "https://raw.githubusercontent.com/fcensor-data/FkCensorData/refs/heads/main/lyrics/110945091.lrc?v=1794435982"
      },
      {
        title: "\u0412\u043D\u0443\u0442\u0440\u0438",
        artists: ["\u0441\u0435\u043C\u044C\u0441\u043E\u0442 \u0441\u0435\u043C\u044C", "\u041A\u0438\u0448\u043B\u0430\u043A"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_04/refs/heads/main/tracks/108523845",
        durationSec: 146,
        album: "\u041F\u0430\u0446\u0430\u043D\u0441\u043A\u0438\u0439 \u044D\u043C\u043E-\u0440\u044D\u043F",
        albumArtists: ["\u041A\u0438\u0448\u043B\u0430\u043A", "\u0441\u0435\u043C\u044C\u0441\u043E\u0442 \u0441\u0435\u043C\u044C"],
        year: 2022,
        date: "2022-11-11",
        cover: "https://avatars.yandex.net/get-music-content/16508792/fa9ed667.a.23947369-2/400x400",
        albumType: "compilation"
      },
      {
        title: "\u0414\u0435\u0436\u0430\u0432\u044E",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000169",
        durationSec: 174,
        album: "Karmageddon",
        albumArtists: ["kizaru"],
        year: 2019,
        date: "2019-08-15",
        cover: "https://avatars.yandex.net/get-music-content/20712233/ed9c6b78.a.8402914-1/400x400"
      },
      {
        title: "\u0414\u0435\u0440\u0436\u0443 \u0440\u0430\u0439\u043E\u043D",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000170",
        durationSec: 225,
        album: "Karmageddon",
        albumArtists: ["kizaru"],
        year: 2019,
        date: "2019-08-15",
        cover: "https://avatars.yandex.net/get-music-content/20712233/ed9c6b78.a.8402914-1/400x400"
      },
      {
        title: "\u0412\u0441\u0435 \u0447\u0442\u043E \u0443\u0433\u043E\u0434\u043D\u043E",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000171",
        durationSec: 143,
        album: "Karmageddon",
        albumArtists: ["kizaru"],
        year: 2019,
        date: "2019-08-15",
        cover: "https://avatars.yandex.net/get-music-content/20712233/ed9c6b78.a.8402914-1/400x400"
      },
      {
        title: "Deep End",
        artists: ["kizaru", "Smokepurpp"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000172",
        durationSec: 273,
        album: "Karmageddon",
        albumArtists: ["kizaru"],
        year: 2019,
        date: "2019-08-15",
        cover: "https://avatars.yandex.net/get-music-content/20712233/ed9c6b78.a.8402914-1/400x400"
      },
      {
        title: "Smooth operator",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000173",
        durationSec: 138,
        album: "Karmageddon",
        albumArtists: ["kizaru"],
        year: 2019,
        date: "2019-08-15",
        cover: "https://avatars.yandex.net/get-music-content/20712233/ed9c6b78.a.8402914-1/400x400"
      },
      {
        title: "\u042F \u0441\u0434\u0435\u043B\u0430\u043B \u044D\u0442\u043E",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000174",
        durationSec: 181,
        album: "Karmageddon",
        albumArtists: ["kizaru"],
        year: 2019,
        date: "2019-08-15",
        cover: "https://avatars.yandex.net/get-music-content/20712233/ed9c6b78.a.8402914-1/400x400"
      },
      {
        title: "\u0415\u0449\u0435 \u043E\u0434\u043D\u0430 \u043D\u043E\u0447\u044C",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000175",
        durationSec: 174,
        album: "Karmageddon",
        albumArtists: ["kizaru"],
        year: 2019,
        date: "2019-08-15",
        cover: "https://avatars.yandex.net/get-music-content/20712233/ed9c6b78.a.8402914-1/400x400"
      },
      {
        title: "\u041D\u0430 \u043C\u043D\u0435 \u0434\u0435\u0442\u043A\u0430",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000176",
        durationSec: 193,
        album: "Karmageddon",
        albumArtists: ["kizaru"],
        year: 2019,
        date: "2019-08-15",
        cover: "https://avatars.yandex.net/get-music-content/20712233/ed9c6b78.a.8402914-1/400x400"
      },
      {
        title: "\u0418\u0441\u043F\u043E\u0432\u0435\u0434\u044C",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000178",
        durationSec: 196,
        album: "Karmageddon",
        albumArtists: ["kizaru"],
        year: 2019,
        date: "2019-08-15",
        cover: "https://avatars.yandex.net/get-music-content/20712233/ed9c6b78.a.8402914-1/400x400",
        lyrics: "https://raw.githubusercontent.com/fcensor-data/FkCensorData/refs/heads/main/lyrics/600000001000178.lrc?v=1796089011"
      },
      {
        title: "\u0418\u0437 \u0431\u043E\u043B\u043E\u0442\u0430 \u0438 \u0442\u0440\u044F\u0441\u0438\u043D",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000181",
        durationSec: 161,
        album: "SAY NO MO",
        albumArtists: ["kizaru"],
        year: 2019,
        date: "2019-12-27",
        albumType: "single",
        cover: "https://avatars.yandex.net/get-music-content/19999910/92f56d04.a.9532211-5/400x400"
      },
      {
        title: "\u041A\u0430\u0440\u0443\u0441\u0435\u043B\u044C",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000182",
        durationSec: 115,
        album: "SAY NO MO",
        albumArtists: ["kizaru"],
        year: 2019,
        date: "2019-12-27",
        albumType: "single",
        cover: "https://avatars.yandex.net/get-music-content/19999910/92f56d04.a.9532211-5/400x400"
      },
      {
        title: "\u0422\u044F\u0436\u0435\u043B\u044B\u0439 \u043C\u0435\u0442\u0430\u043B\u043B",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000183",
        durationSec: 294,
        album: "\u042F\u0434",
        albumArtists: ["kizaru"],
        year: 2017,
        date: "2017-11-03",
        cover: "https://avatars.yandex.net/get-music-content/20608190/13e3f1e5.a.13275209-1/400x400"
      },
      {
        title: "\u0414\u0435\u043B\u0430\u044E \u0432\u0441\u0435 \u0447\u0442\u043E \u0445\u043E\u0447\u0443",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000184",
        durationSec: 217,
        album: "\u042F\u0434",
        albumArtists: ["kizaru"],
        year: 2017,
        date: "2017-11-03",
        cover: "https://avatars.yandex.net/get-music-content/20608190/13e3f1e5.a.13275209-1/400x400"
      },
      {
        title: "\u0421\u0443\u043F\u0440\u0438\u043C \u0431\u043E\u043A\u0441 \u043B\u043E\u0433\u043E",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000185",
        durationSec: 106,
        album: "\u042F\u0434",
        albumArtists: ["kizaru"],
        year: 2017,
        date: "2017-11-03",
        cover: "https://avatars.yandex.net/get-music-content/20608190/13e3f1e5.a.13275209-1/400x400"
      },
      {
        title: "\u0427\u0442\u043E \u0442\u044B \u0437\u043D\u0430\u0435\u0448\u044C \u043E\u0431\u043E \u043C\u043D\u0435",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000186",
        durationSec: 202,
        album: "\u042F\u0434",
        albumArtists: ["kizaru"],
        year: 2017,
        date: "2017-11-03",
        cover: "https://avatars.yandex.net/get-music-content/20608190/13e3f1e5.a.13275209-1/400x400"
      },
      {
        title: "\u042F\u0434",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000187",
        durationSec: 211,
        album: "\u042F\u0434",
        albumArtists: ["kizaru"],
        year: 2017,
        date: "2017-11-03",
        cover: "https://avatars.yandex.net/get-music-content/20608190/13e3f1e5.a.13275209-1/400x400"
      },
      {
        title: "\u0411\u0435\u0441\u043A\u043E\u043D\u0435\u0447\u043D\u043E\u0441\u0442\u044C",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000188",
        durationSec: 165,
        album: "\u042F\u0434",
        albumArtists: ["kizaru"],
        year: 2017,
        date: "2017-11-03",
        cover: "https://avatars.yandex.net/get-music-content/20608190/13e3f1e5.a.13275209-1/400x400"
      },
      {
        title: "\u041A\u0440\u0438\u043F \u0443\u043E\u043A",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000189",
        durationSec: 213,
        album: "\u042F\u0434",
        albumArtists: ["kizaru"],
        year: 2017,
        date: "2017-11-03",
        cover: "https://avatars.yandex.net/get-music-content/20608190/13e3f1e5.a.13275209-1/400x400"
      },
      {
        title: "\u041F\u0440\u0438\u0433\u043E\u0432\u043E\u0440",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000190",
        durationSec: 240,
        album: "\u042F\u0434",
        albumArtists: ["kizaru"],
        year: 2017,
        date: "2017-11-03",
        cover: "https://avatars.yandex.net/get-music-content/20608190/13e3f1e5.a.13275209-1/400x400"
      },
      {
        title: "\u041D\u0430 \u043C\u043E\u0435\u043C \u0430\u043A\u043A\u0430\u0443\u043D\u0442\u0435",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000191",
        durationSec: 105,
        album: "\u042F\u0434",
        albumArtists: ["kizaru"],
        year: 2017,
        date: "2017-11-03",
        cover: "https://avatars.yandex.net/get-music-content/20608190/13e3f1e5.a.13275209-1/400x400"
      },
      {
        title: "Fishcale",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000198",
        durationSec: 166,
        album: "\u041D\u0430\u0437\u0430\u0434 \u0432 \u0431\u0443\u0434\u0443\u0449\u0435\u0435",
        albumArtists: ["kizaru"],
        year: 2018,
        date: "2018-09-20",
        cover: "https://avatars.yandex.net/get-music-content/15682289/0f977f42.a.5759268-6/400x400"
      },
      {
        title: "\u041D\u0435\u0432\u0435\u0440\u043E\u044F\u0442\u043D\u043E",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000199",
        durationSec: 183,
        album: "\u041D\u0430\u0437\u0430\u0434 \u0432 \u0431\u0443\u0434\u0443\u0449\u0435\u0435",
        albumArtists: ["kizaru"],
        year: 2018,
        date: "2018-09-20",
        cover: "https://avatars.yandex.net/get-music-content/15682289/0f977f42.a.5759268-6/400x400"
      },
      {
        title: "\u041F\u0430\u043A\u0443\u0435\u043C",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000200",
        durationSec: 218,
        album: "\u041D\u0430\u0437\u0430\u0434 \u0432 \u0431\u0443\u0434\u0443\u0449\u0435\u0435",
        albumArtists: ["kizaru"],
        year: 2018,
        date: "2018-09-20",
        cover: "https://avatars.yandex.net/get-music-content/15682289/0f977f42.a.5759268-6/400x400"
      },
      {
        title: "\u0422\u043E\u043B\u044C\u043A\u043E \u0432\u0437\u0433\u043B\u044F\u043D\u0438",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000201",
        durationSec: 235,
        album: "\u041D\u0430\u0437\u0430\u0434 \u0432 \u0431\u0443\u0434\u0443\u0449\u0435\u0435",
        albumArtists: ["kizaru"],
        year: 2018,
        date: "2018-09-20",
        cover: "https://avatars.yandex.net/get-music-content/15682289/0f977f42.a.5759268-6/400x400"
      },
      {
        title: "\u041E\u0441\u0442\u0430\u0442\u044C\u0441\u044F \u043D\u0430\u0441\u0442\u043E\u044F\u0449\u0438\u043C",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000202",
        durationSec: 201,
        album: "\u041D\u0430\u0437\u0430\u0434 \u0432 \u0431\u0443\u0434\u0443\u0449\u0435\u0435",
        albumArtists: ["kizaru"],
        year: 2018,
        date: "2018-09-20",
        cover: "https://avatars.yandex.net/get-music-content/15682289/0f977f42.a.5759268-6/400x400"
      },
      {
        title: "\u0420\u0435\u0431\u0435\u043D\u043E\u043A 90-\u0445",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000203",
        durationSec: 177,
        album: "\u041D\u0430\u0437\u0430\u0434 \u0432 \u0431\u0443\u0434\u0443\u0449\u0435\u0435",
        albumArtists: ["kizaru"],
        year: 2018,
        date: "2018-09-20",
        cover: "https://avatars.yandex.net/get-music-content/15682289/0f977f42.a.5759268-6/400x400"
      },
      {
        title: "\u0414\u043E\u043B\u0433\u0438\u0439 \u043F\u0443\u0442\u044C",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000204",
        durationSec: 205,
        album: "\u041D\u0430\u0437\u0430\u0434 \u0432 \u0431\u0443\u0434\u0443\u0449\u0435\u0435",
        albumArtists: ["kizaru"],
        year: 2018,
        date: "2018-09-20",
        cover: "https://avatars.yandex.net/get-music-content/15682289/0f977f42.a.5759268-6/400x400"
      },
      {
        title: "\u0411\u0443\u0434\u0442\u043E \u043F\u0440\u0438\u0437\u0440\u0430\u043A",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000205",
        durationSec: 145,
        album: "Mas Fuerte",
        albumArtists: ["kizaru"],
        year: 2016,
        date: "2016-10-12",
        cover: "https://avatars.yandex.net/get-music-content/16154377/04a6b4fe.a.13274854-8/400x400",
        lyrics: "https://raw.githubusercontent.com/fcensor-data/FkCensorData/refs/heads/main/lyrics/600000001000205.lrc?v=1795956738"
      },
      {
        title: "\u0427\u0430\u0441 \u043F\u0438\u043A",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000206",
        durationSec: 216,
        album: "Mas Fuerte",
        albumArtists: ["kizaru"],
        year: 2016,
        date: "2016-10-12",
        cover: "https://avatars.yandex.net/get-music-content/16154377/04a6b4fe.a.13274854-8/400x400"
      },
      {
        title: "\u041A\u0430\u043A \u0434\u0435\u043B\u0430",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000207",
        durationSec: 168,
        album: "Mas Fuerte",
        albumArtists: ["kizaru"],
        year: 2016,
        date: "2016-10-12",
        cover: "https://avatars.yandex.net/get-music-content/16154377/04a6b4fe.a.13274854-8/400x400"
      },
      {
        title: "\u041E\u0442\u043A\u0440\u043E\u0432\u0435\u043D\u0438\u044F",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000209",
        durationSec: 173,
        album: "Mas Fuerte",
        albumArtists: ["kizaru"],
        year: 2016,
        date: "2016-10-12",
        cover: "https://avatars.yandex.net/get-music-content/16154377/04a6b4fe.a.13274854-8/400x400"
      },
      {
        title: "\u041C\u0430\u0440\u0438\u0445\u0443\u0430\u043D\u0430",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000210",
        durationSec: 165,
        album: "Mas Fuerte",
        albumArtists: ["kizaru"],
        year: 2016,
        date: "2016-10-12",
        cover: "https://avatars.yandex.net/get-music-content/16154377/04a6b4fe.a.13274854-8/400x400"
      },
      {
        title: "\u0427\u0442\u043E \u0437\u0430 \u0431\u0438\u0437\u043D\u0435\u0441 \u0441\u0443\u043A\u0430",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000211",
        durationSec: 205,
        album: "BORN TO TRAP",
        albumArtists: ["kizaru"],
        year: 2020,
        date: "2020-11-13",
        cover: "https://avatars.yandex.net/get-music-content/15682289/f6a0ef22.a.12760903-8/400x400"
      },
      {
        title: "Block Baby",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000212",
        durationSec: 209,
        album: "BORN TO TRAP",
        albumArtists: ["kizaru"],
        year: 2020,
        date: "2020-11-13",
        cover: "https://avatars.yandex.net/get-music-content/15682289/f6a0ef22.a.12760903-8/400x400",
        lyrics: "https://raw.githubusercontent.com/fcensor-data/FkCensorData/refs/heads/main/lyrics/600000001000212.lrc?v=1796089011"
      },
      {
        title: "G Shit",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000213",
        durationSec: 201,
        album: "BORN TO TRAP",
        albumArtists: ["kizaru"],
        year: 2020,
        date: "2020-11-13",
        cover: "https://avatars.yandex.net/get-music-content/15682289/f6a0ef22.a.12760903-8/400x400"
      },
      {
        title: "Plug",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000214",
        durationSec: 206,
        album: "BORN TO TRAP",
        albumArtists: ["kizaru"],
        year: 2020,
        date: "2020-11-13",
        cover: "https://avatars.yandex.net/get-music-content/15682289/f6a0ef22.a.12760903-8/400x400"
      },
      {
        title: "Bad Blood",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000215",
        durationSec: 191,
        album: "BORN TO TRAP",
        albumArtists: ["kizaru"],
        year: 2020,
        date: "2020-11-13",
        cover: "https://avatars.yandex.net/get-music-content/15682289/f6a0ef22.a.12760903-8/400x400"
      },
      {
        title: "Ice Cream",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000216",
        durationSec: 178,
        album: "BORN TO TRAP",
        albumArtists: ["kizaru"],
        year: 2020,
        date: "2020-11-13",
        cover: "https://avatars.yandex.net/get-music-content/15682289/f6a0ef22.a.12760903-8/400x400"
      },
      {
        title: "Trapazoid",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000217",
        durationSec: 174,
        album: "BORN TO TRAP",
        albumArtists: ["kizaru"],
        year: 2020,
        date: "2020-11-13",
        cover: "https://avatars.yandex.net/get-music-content/15682289/f6a0ef22.a.12760903-8/400x400"
      },
      {
        title: "Wassup homie",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000218",
        durationSec: 231,
        album: "BORN TO TRAP",
        albumArtists: ["kizaru"],
        year: 2020,
        date: "2020-11-13",
        cover: "https://avatars.yandex.net/get-music-content/15682289/f6a0ef22.a.12760903-8/400x400"
      },
      {
        title: "Honey's Kettle",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000219",
        durationSec: 168,
        album: "BORN TO TRAP",
        albumArtists: ["kizaru"],
        year: 2020,
        date: "2020-11-13",
        cover: "https://avatars.yandex.net/get-music-content/15682289/f6a0ef22.a.12760903-8/400x400"
      },
      {
        title: "Narcos",
        artists: ["kizaru"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_15/refs/heads/main/tracks/600000001000220",
        durationSec: 170,
        album: "BORN TO TRAP",
        albumArtists: ["kizaru"],
        year: 2020,
        date: "2020-11-13",
        cover: "https://avatars.yandex.net/get-music-content/15682289/f6a0ef22.a.12760903-8/400x400"
      },
      {
        title: "\u0428\u043A\u043E\u043B\u0430 \u043D\u0435 \u043D\u0443\u0436\u043D\u0430!",
        artists: ["\u041F\u043E\u0448\u043B\u0430\u044F \u041C\u043E\u043B\u043B\u0438"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_11/refs/heads/main/tracks/136404135",
        durationSec: 94,
        album: "\u0428\u043A\u043E\u043B\u0430 \u043D\u0435 \u043D\u0443\u0436\u043D\u0430!",
        albumArtists: ["\u041F\u043E\u0448\u043B\u0430\u044F \u041C\u043E\u043B\u043B\u0438"],
        year: 2018,
        date: "2018-06-01",
        albumType: "single",
        cover: "https://avatars.yandex.net/get-music-content/14715139/090d8527.a.35528531-1/400x400"
      },
      {
        title: "\u0421\u043F\u0430\u0442\u044C \u0441 \u0442\u043E\u0431\u043E\u0439",
        artists: ["\u041F\u043E\u0448\u043B\u0430\u044F \u041C\u043E\u043B\u043B\u0438"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_11/refs/heads/main/tracks/145054524",
        durationSec: 123,
        album: "\u0421\u043F\u0430\u0442\u044C \u0441 \u0442\u043E\u0431\u043E\u0439",
        albumArtists: ["\u041F\u043E\u0448\u043B\u0430\u044F \u041C\u043E\u043B\u043B\u0438"],
        year: 2018,
        date: "2018-03-01",
        albumType: "single",
        cover: "https://avatars.yandex.net/get-music-content/20189877/a3bceff5.a.39139290-8/400x400"
      },
      {
        title: "\u0417\u0430\u043F\u0430\u0445 \u0441\u0438\u0440\u0435\u043D\u0438",
        artists: ["\u041F\u043E\u0448\u043B\u0430\u044F \u041C\u043E\u043B\u043B\u0438"],
        url: "https://raw.githubusercontent.com/fcensor-data/FkCensorData_11/refs/heads/main/tracks/152396542",
        durationSec: 153,
        album: "\u0417\u0430\u043F\u0430\u0445 \u0441\u0438\u0440\u0435\u043D\u0438",
        albumArtists: ["\u041F\u043E\u0448\u043B\u0430\u044F \u041C\u043E\u043B\u043B\u0438"],
        year: 2017,
        date: "2017-02-13",
        albumType: "single",
        cover: "https://avatars.yandex.net/get-music-content/20622967/eb5e5df2.a.42528203-4/400x400"
      }
    ]
  };

  // src/core/settings.js
  var SECONDARY_LIST_URL = "https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/list_v2.json";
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
  function isListReady({ settings, remoteMeta, yandexMeta } = {}) {
    const s = normalizeSettings(settings);
    if (!s.listUrl) return true;
    if (!remoteMeta || !remoteMeta.checkedAt) return false;
    if (remoteMeta.kind === "yandex") {
      const total = Number(yandexMeta?.total ?? remoteMeta.count) || 0;
      const matchable = Number(yandexMeta?.matchable) || 0;
      if (matchable <= 0) return false;
      if (total > 0 && matchable * 2 < total) return false;
      return true;
    }
    return Number(remoteMeta.count) > 0;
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
    const { yandex_candidates, yandex_names, extra_names } = await chrome.storage.local.get(["yandex_candidates", "yandex_names", "extra_names"]);
    const candidates = Array.isArray(yandex_candidates) ? yandex_candidates : [];
    const names = yandex_names && typeof yandex_names === "object" ? yandex_names : {};
    const extras = Array.isArray(extra_names) ? extra_names : [];
    const { entries, unresolved } = buildNameEntries(candidates, names);
    await chrome.storage.local.set({ remote_names: [...extras, ...entries] });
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
      const hint = hasToken ? "\u0422\u043E\u043A\u0435\u043D \u043E\u0442\u043F\u0440\u0430\u0432\u043B\u0435\u043D, \u043D\u043E \u042F\u043D\u0434\u0435\u043A\u0441 \u043E\u0442\u0432\u0435\u0442\u0438\u043B \u043E\u0442\u043A\u0430\u0437\u043E\u043C. \u0412\u043E\u0437\u043C\u043E\u0436\u043D\u043E, \u0442\u043E\u043A\u0435\u043D \u043D\u0435 \u043E\u0442 \u0442\u043E\u0433\u043E \u043F\u0440\u0438\u043B\u043E\u0436\u0435\u043D\u0438\u044F \u0438\u043B\u0438 \u0438\u0441\u0442\u0451\u043A." : "\u042F\u043D\u0434\u0435\u043A\u0441 \u043D\u0435 \u043E\u0442\u0434\u0430\u0451\u0442 \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u044F \u0431\u0435\u0437 \u0432\u0445\u043E\u0434\u0430: \u0432\u0441\u0442\u0430\u0432\u044C\u0442\u0435 OAuth-\u0442\u043E\u043A\u0435\u043D \u0432 \u043F\u043E\u043B\u0435 \u043D\u0438\u0436\u0435 \u0438 \u043D\u0430\u0436\u043C\u0438\u0442\u0435 \xAB\u0421\u043E\u0445\u0440\u0430\u043D\u0438\u0442\u044C \u0442\u043E\u043A\u0435\u043D\xBB.";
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
      const todo = candidates.map((c) => c.id).filter((id) => id.length <= 12 && (!names[id] || (names[id].m ? Date.now() - names[id].m > RETRY_MISSING_MS : names[id].c === void 0 || names[id].al === void 0 || names[id].y === void 0 || names[id].aa === void 0 || names[id].tc === void 0)));
      const { yandexToken } = normalizeSettings(settings);
      const base = await apiBase();
      const { yandex_profile } = await chrome.storage.local.get("yandex_profile");
      let preferred = typeof yandex_profile === "string" ? yandex_profile : "";
      if (base === DEFAULT_API) await installHeaderRules();
      await setMeta({ running: true, error: "", authError: false, done: 0, todo: todo.length });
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
        if (!response || !response.ok) {
          const err = new Error(describeHttp(attempts, !!yandexToken));
          const lastStatus = attempts[attempts.length - 1]?.status;
          if (lastStatus === 401 || lastStatus === 403) err.auth = true;
          throw err;
        }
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
          const album = Array.isArray(t.albums) && t.albums[0] && typeof t.albums[0] === "object" ? t.albums[0] : {};
          const albumArtists = Array.isArray(album.artists) ? album.artists.map((a) => a && typeof a.name === "string" ? a.name.slice(0, 200) : "").filter(Boolean).slice(0, 16) : [];
          names[id].aa = albumArtists;
          names[id].y = Number.isInteger(album.year) && album.year > 1900 && album.year < 2200 ? album.year : 0;
          names[id].tc = Number.isInteger(album.trackCount) && album.trackCount > 0 ? album.trackCount : 0;
          if (typeof album.releaseDate === "string" && /^\d{4}-\d{2}-\d{2}/.test(album.releaseDate)) names[id].rd = album.releaseDate.slice(0, 10);
          if (album.type === "single" || album.type === "compilation") names[id].at = album.type;
          names[id].c = cover.slice(0, 400);
        }
        for (const id of ids) if (!answered.has(id)) names[id] = { m: Date.now() };
        await chrome.storage.local.set({ yandex_names: names });
        await rebuildNames();
        await setMeta({ done: Math.min(todo.length, i + ids.length) });
        if (i + BATCH < todo.length) await sleep(PAUSE_MS);
      }
      const result = await rebuildNames();
      await setMeta({ running: false, error: "", authError: false });
      return { ok: true, ...result };
    } catch (error) {
      const message = String(error && error.message || error);
      await setMeta({ running: false, error: message, authError: error?.auth === true });
      return { ok: false, error: message };
    } finally {
      running = false;
    }
  }

  // src/core/lyrics.js
  var MAX_LINES = 600;
  var MAX_LINE = 400;
  var LYRICS_DURATION_TOLERANCE = 15;
  var TAG_LINE = /^\[[a-z]{2,10}:[^\]]*\]$/i;
  var LINE_TIME = /\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/g;
  var LINE_TIME_CAP = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  var WORD_TIME = /<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g;
  var OFFSET_TAG = /^\[offset:\s*([+-]?\d+)\s*\]$/i;
  var DEFAULT_LINE_MS = 4e3;
  var cleanLine = (raw) => {
    let s = String(raw || "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/</g, "\uFF1C").replace(/>/g, "\uFF1E").replace(/\s+/g, " ").trim();
    if (s.length > MAX_LINE) s = s.slice(0, MAX_LINE);
    return s;
  };
  var fracToMs = (frac) => {
    if (!frac) return 0;
    if (frac.length === 1) return Number(frac) * 100;
    if (frac.length === 2) return Number(frac) * 10;
    return Number(frac.slice(0, 3));
  };
  function lrcToLines(text) {
    if (typeof text !== "string" || !text) return [];
    const lines = [];
    for (const raw of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
      const trimmed = raw.trim();
      if (TAG_LINE.test(trimmed)) continue;
      const s = cleanLine(trimmed.replace(LINE_TIME, "").replace(WORD_TIME, ""));
      if (!s && (!lines.length || lines[lines.length - 1] === "")) continue;
      lines.push(s);
      if (lines.length >= MAX_LINES) break;
    }
    while (lines.length && lines[lines.length - 1] === "") lines.pop();
    return lines;
  }
  function lrcToSynced(text) {
    const lines = lrcToLines(text);
    if (typeof text !== "string" || !text) return { lines, timestamps: [] };
    let offsetMs = 0;
    const rawRows = text.replace(/^\uFEFF/, "").split(/\r?\n/);
    for (const raw of rawRows) {
      const m = OFFSET_TAG.exec(raw.trim());
      if (m) {
        offsetMs = Number(m[1]) || 0;
        break;
      }
    }
    const timed = [];
    for (const raw of rawRows) {
      const trimmed = raw.trim();
      if (TAG_LINE.test(trimmed)) continue;
      const marks = [...trimmed.matchAll(LINE_TIME_CAP)];
      if (!marks.length) continue;
      const line = cleanLine(trimmed.replace(LINE_TIME, "").replace(WORD_TIME, ""));
      for (const m of marks) {
        const ms = Number(m[1]) * 6e4 + Number(m[2]) * 1e3 + fracToMs(m[3]) + offsetMs;
        timed.push({ begin: Math.max(0, Math.round(ms)), line });
      }
    }
    timed.sort((a, b) => a.begin - b.begin);
    const timestamps = [];
    for (let i = 0; i < timed.length && timestamps.length < MAX_LINES; i++) {
      const item = timed[i];
      if (!item.line) continue;
      const next = timed[i + 1];
      const end = next && next.begin > item.begin ? next.begin : item.begin + DEFAULT_LINE_MS;
      timestamps.push({ begin: item.begin, end, line: item.line });
    }
    return { lines, timestamps: timestamps.length >= 2 ? timestamps : [] };
  }
  var XML_ENTITIES = { amp: "&", apos: "'", quot: '"', lt: "<", gt: ">" };
  var decodeXml = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|apos|quot|lt|gt);/gi, (m, code) => {
    const lower = code.toLowerCase();
    if (lower in XML_ENTITIES) return XML_ENTITIES[lower];
    if (lower.startsWith("#x")) {
      const n = parseInt(lower.slice(2), 16);
      return Number.isFinite(n) && n > 0 && n <= 1114111 ? String.fromCodePoint(n) : "";
    }
    if (lower.startsWith("#")) {
      const n = parseInt(lower.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 1114111 ? String.fromCodePoint(n) : "";
    }
    return m;
  });
  function parseTtmlTime(str) {
    if (typeof str !== "string") return null;
    const s = str.trim();
    let m = /^(\d+(?:\.\d+)?)ms$/i.exec(s);
    if (m) return Math.round(Number(m[1]));
    m = /^(\d+(?:\.\d+)?)s?$/i.exec(s);
    if (m) return Math.round(Number(m[1]) * 1e3);
    m = /^(?:(\d+):)?(\d{1,2}):(\d{2}(?:\.\d+)?)$/.exec(s);
    if (m) {
      const h = m[1] ? Number(m[1]) : 0;
      const min = Number(m[2]);
      const sec = Number(m[3]);
      return Math.round((h * 3600 + min * 60 + sec) * 1e3);
    }
    return null;
  }
  function ttmlToLines(xml) {
    if (typeof xml !== "string" || !xml) return [];
    const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(xml);
    const content = bodyMatch ? bodyMatch[1] : xml;
    const divs = [...content.matchAll(/<div\b[^>]*>([\s\S]*?)<\/div>/gi)].map((m) => m[1]);
    const blocks = divs.length ? divs : [content];
    const lines = [];
    for (const block of blocks) {
      const paras = [...block.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)];
      if (!paras.length) continue;
      if (lines.length && lines[lines.length - 1] !== "") {
        lines.push("");
        if (lines.length >= MAX_LINES) break;
      }
      for (const p of paras) {
        const s = cleanLine(decodeXml(p[1].replace(/<[^>]+>/g, "")));
        if (!s) continue;
        lines.push(s);
        if (lines.length >= MAX_LINES) break;
      }
      if (lines.length >= MAX_LINES) break;
    }
    while (lines.length && lines[lines.length - 1] === "") lines.pop();
    return lines;
  }
  function ttmlToSynced(xml) {
    const lines = ttmlToLines(xml);
    if (typeof xml !== "string" || !xml) return { lines, timestamps: [] };
    const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(xml);
    const content = bodyMatch ? bodyMatch[1] : xml;
    const paras = [...content.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/gi)];
    const raw = [];
    for (const p of paras) {
      const attrs = p[1] || "";
      const beginMatch = /\bbegin\s*=\s*["']([^"']+)["']/i.exec(attrs);
      const endMatch = /\bend\s*=\s*["']([^"']+)["']/i.exec(attrs);
      const begin = beginMatch ? parseTtmlTime(beginMatch[1]) : null;
      const end = endMatch ? parseTtmlTime(endMatch[1]) : null;
      const line = cleanLine(decodeXml(p[2].replace(/<[^>]+>/g, "")));
      if (begin === null || !line) continue;
      raw.push({ begin, end, line });
      if (raw.length >= MAX_LINES) break;
    }
    const timestamps = raw.map((item, i) => {
      const next = raw[i + 1];
      const end = item.end !== null && item.end > item.begin ? item.end : next && next.begin > item.begin ? next.begin : item.begin + DEFAULT_LINE_MS;
      return { begin: item.begin, end, line: item.line };
    });
    return { lines, timestamps: timestamps.length >= 2 ? timestamps : [] };
  }
  function matchTrackMeta(itemTitle, itemArtist, itemDur, wantTitle, pattern, wantArtistFull, wantArtists, durationSec) {
    const rTitle = normTitle(itemTitle || "");
    if (!rTitle) return -1;
    if (pattern ? !pattern.test(rTitle) : rTitle !== wantTitle) return -1;
    const rArtistNorm = normArtist(itemArtist || "");
    if (!rArtistNorm) return -1;
    const rHay = ` ${rArtistNorm} `;
    const artistOk = ` ${wantArtistFull} `.includes(rHay) || wantArtists.some((a) => rHay.includes(` ${a} `));
    if (!artistOk) return -1;
    const rDur = Number(itemDur) > 0 ? Number(itemDur) : 0;
    const diff = durationSec > 0 && rDur > 0 ? Math.abs(rDur - durationSec) : 0;
    if (durationSec > 0 && rDur > 0 && diff > LYRICS_DURATION_TOLERANCE) return -1;
    return diff;
  }
  function pickLrclibSynced(results, title, artist, durationSec = 0) {
    if (!Array.isArray(results) || !results.length || typeof title !== "string" || typeof artist !== "string") return null;
    const wantTitle = normTitle(title);
    const pattern = maskPattern(title);
    if (!wantTitle && !pattern) return null;
    const wantArtistFull = normArtist(artist);
    const wantArtists = artist.split(/\s*(?:,|&|feat\.?|ft\.?|x|×)\s*/i).map(normArtist).filter(Boolean);
    if (!wantArtistFull && !wantArtists.length) return null;
    const d = Number(durationSec) > 0 ? Number(durationSec) : 0;
    let bestSynced = null;
    let bestSyncedDiff = Infinity;
    let bestPlain = null;
    let bestPlainDiff = Infinity;
    for (const r of results) {
      if (!r || typeof r !== "object" || r.instrumental) continue;
      const syncedText = typeof r.syncedLyrics === "string" && r.syncedLyrics.trim() ? r.syncedLyrics : "";
      const plainText = typeof r.plainLyrics === "string" && r.plainLyrics.trim() ? r.plainLyrics : "";
      if (!syncedText && !plainText) continue;
      const diff = matchTrackMeta(r.trackName || r.name || "", r.artistName || "", r.duration, wantTitle, pattern, wantArtistFull, wantArtists, d);
      if (diff === -1) continue;
      if (syncedText && diff < bestSyncedDiff) {
        bestSynced = syncedText;
        bestSyncedDiff = diff;
      } else if (!syncedText && plainText && diff < bestPlainDiff) {
        bestPlain = plainText;
        bestPlainDiff = diff;
      }
    }
    if (bestSynced) {
      const res = lrcToSynced(bestSynced);
      if (res.lines.length) return res;
    }
    if (bestPlain) {
      const lines = lrcToLines(bestPlain);
      if (lines.length) return { lines, timestamps: [] };
    }
    return null;
  }
  function pickLrcRed(hits, title, artist, durationSec = 0) {
    if (!Array.isArray(hits) || !hits.length || typeof title !== "string" || typeof artist !== "string") return null;
    const wantTitle = normTitle(title);
    const pattern = maskPattern(title);
    if (!wantTitle && !pattern) return null;
    const wantArtistFull = normArtist(artist);
    const wantArtists = artist.split(/\s*(?:,|&|feat\.?|ft\.?|x|×)\s*/i).map(normArtist).filter(Boolean);
    if (!wantArtistFull && !wantArtists.length) return null;
    const d = Number(durationSec) > 0 ? Number(durationSec) : 0;
    let best = null;
    let bestDiff = Infinity;
    for (const h of hits) {
      if (!h || typeof h !== "object" || typeof h.isrc !== "string" || !/^[A-Z0-9]{12}$/i.test(h.isrc)) continue;
      const diff = matchTrackMeta(h.title || "", h.artist || "", h.duration, wantTitle, pattern, wantArtistFull, wantArtists, d);
      if (diff === -1) continue;
      if (diff < bestDiff) {
        best = h.isrc.toUpperCase();
        bestDiff = diff;
      }
    }
    return best ? { isrc: best } : null;
  }

  // src/background/lyrics.js
  var CACHE = "fck-lyrics-v2";
  var MAX_BYTES = 300 * 1024;
  var MAX_CACHED = 2500;
  var MISS_TTL_MS = 10 * 60 * 1e3;
  var PROVIDER_TIMEOUT_MS = 4e3;
  var LRC_RED_CLIENT = "FckCensorVK/0.5.6 (https://github.com/fcensor-data/FkCensorData)";
  var lyricsMisses = /* @__PURE__ */ new Map();
  var isLyricsAddress = (url) => {
    try {
      const u = new URL(url);
      return u.protocol === "https:" && u.hostname === "raw.githubusercontent.com" && !u.username && !u.password;
    } catch {
      return false;
    }
  };
  async function putCache(cache, key, value) {
    if (!cache) return;
    try {
      await cache.put(key, new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } }));
      const keys = await cache.keys();
      if (keys.length > MAX_CACHED) for (const k of keys.slice(0, 500)) await cache.delete(k);
    } catch {
    }
  }
  async function loadLyrics(url) {
    if (typeof url !== "string" || url.length > 400 || !isLyricsAddress(url)) return null;
    let cache = null;
    try {
      cache = await caches.open(CACHE);
      const hit = await cache.match(url);
      if (hit) {
        const cached = await hit.json();
        if (Array.isArray(cached) && cached.length) return { lines: cached, timestamps: [] };
        if (cached && Array.isArray(cached.lines) && cached.lines.length) {
          return { lines: cached.lines, timestamps: Array.isArray(cached.timestamps) ? cached.timestamps : [] };
        }
      }
    } catch {
      cache = null;
    }
    try {
      const response = await fetch(url, { credentials: "omit", cache: "no-store", redirect: "follow" });
      if (!response.ok) return null;
      if (Number(response.headers.get("content-length")) > MAX_BYTES) return null;
      const text = await response.text();
      if (text.length > MAX_BYTES) return null;
      const synced = lrcToSynced(text);
      if (!synced.lines.length) return null;
      await putCache(cache, url, synced);
      return synced;
    } catch {
      return null;
    }
  }
  async function fetchText(queryUrl, headers = {}, timeoutMs = PROVIDER_TIMEOUT_MS) {
    const ctrl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : 0;
    try {
      const response = await fetch(queryUrl, {
        credentials: "omit",
        cache: "no-store",
        redirect: "follow",
        headers,
        ...ctrl ? { signal: ctrl.signal } : {}
      });
      if (!response.ok) return { ok: false, status: `http:${response.status}`, text: "" };
      if (Number(response.headers.get("content-length")) > MAX_BYTES) return { ok: false, status: "too-big", text: "" };
      const text = await response.text();
      if (text.length > MAX_BYTES) return { ok: false, status: "too-big", text: "" };
      return { ok: true, status: "ok", text };
    } catch (err) {
      return { ok: false, status: err && err.name === "AbortError" ? "timeout" : "err", text: "" };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  async function fetchJson(queryUrl, headers = {}) {
    const res = await fetchText(queryUrl, { accept: "application/json", ...headers });
    if (!res.ok) return { ok: false, status: res.status, data: null };
    try {
      return { ok: true, status: "ok", data: JSON.parse(res.text.replace(/^\uFEFF/, "")) };
    } catch {
      return { ok: false, status: "bad-json", data: null };
    }
  }
  async function searchLrclib(cleanTitle, cleanArtist, primaryArtist, dur) {
    const r1 = await fetchJson(`https://lrclib.net/api/search?track_name=${encodeURIComponent(cleanTitle)}&artist_name=${encodeURIComponent(primaryArtist)}`);
    if (r1.ok && Array.isArray(r1.data)) {
      const hit = pickLrclibSynced(r1.data, cleanTitle, cleanArtist, dur);
      if (hit && hit.lines.length) return { name: "lrclib", source: "lrclib", status: "ok", lines: hit.lines, timestamps: hit.timestamps };
    }
    const r2 = await fetchJson(`https://lrclib.net/api/search?q=${encodeURIComponent(`${primaryArtist} ${cleanTitle}`)}`);
    if (r2.ok && Array.isArray(r2.data)) {
      const hit = pickLrclibSynced(r2.data, cleanTitle, cleanArtist, dur);
      if (hit && hit.lines.length) return { name: "lrclib", source: "lrclib", status: "ok", lines: hit.lines, timestamps: hit.timestamps };
      return { name: "lrclib", source: "lrclib", status: r1.ok ? "miss" : r1.status, lines: null, timestamps: [] };
    }
    return { name: "lrclib", source: "lrclib", status: r1.ok ? "miss" : r2.status || r1.status, lines: null, timestamps: [] };
  }
  async function searchLrcRed(cleanTitle, cleanArtist, primaryArtist, dur) {
    const headers = { "X-Client-ID": LRC_RED_CLIENT };
    let lastStatus = "miss";
    let hit = null;
    for (const q of [`${primaryArtist} ${cleanTitle}`, cleanTitle]) {
      const res = await fetchJson(`https://lrc.red/search.json?q=${encodeURIComponent(q)}`, headers);
      if (!res.ok) {
        lastStatus = res.status;
        if (res.status === "timeout") break;
        continue;
      }
      const hits = Array.isArray(res.data?.hits) ? res.data.hits : [];
      hit = pickLrcRed(hits, cleanTitle, cleanArtist, dur);
      if (hit) break;
    }
    if (!hit) return { name: "lrc.red", source: "lrc.red", status: lastStatus, lines: null, timestamps: [] };
    const lrc = await fetchText(`https://lrc.red/s/${hit.isrc}.lrc`, headers);
    if (lrc.ok) {
      const synced = lrcToSynced(lrc.text);
      if (synced.lines.length) return { name: "lrc.red", source: "lrc.red", status: "ok", lines: synced.lines, timestamps: synced.timestamps };
    }
    const ttml = await fetchText(`https://lrc.red/s/${hit.isrc}.ttml`, headers);
    if (ttml.ok) {
      const synced = ttmlToSynced(ttml.text);
      if (synced.lines.length) return { name: "lrc.red", source: "lrc.red", status: "ok", lines: synced.lines, timestamps: synced.timestamps };
    }
    return { name: "lrc.red", source: "lrc.red", status: ttml.ok || lrc.ok ? "empty" : ttml.status || lrc.status, lines: null, timestamps: [] };
  }
  function firstWithLines(promises) {
    return new Promise((resolve) => {
      let pending = promises.length;
      let settled = false;
      const results = new Array(promises.length);
      promises.forEach((p, i) => {
        Promise.resolve(p).then((res) => {
          results[i] = res;
          if (!settled && res && Array.isArray(res.lines) && res.lines.length) {
            settled = true;
            resolve({ winner: res, results });
            return;
          }
          if (--pending === 0 && !settled) {
            settled = true;
            resolve({ winner: null, results });
          }
        }).catch(() => {
          results[i] = { name: i === 0 ? "lrclib" : "lrc.red", status: "err", lines: null, timestamps: [] };
          if (--pending === 0 && !settled) {
            settled = true;
            resolve({ winner: null, results });
          }
        });
      });
    });
  }
  async function searchLyrics({ title, artist, duration = 0 } = {}) {
    if (typeof title !== "string" || typeof artist !== "string") return { lines: null, timestamps: [], source: "", trace: "bad-query" };
    const cleanTitle = title.trim().slice(0, 200);
    const cleanArtist = artist.trim().slice(0, 200);
    if (!cleanTitle || !cleanArtist) return { lines: null, timestamps: [], source: "", trace: "empty-query" };
    const normKey = `${normArtist(cleanArtist)}\0${normTitle(cleanTitle)}`;
    const missAt = lyricsMisses.get(normKey);
    if (missAt && Date.now() - missAt < MISS_TTL_MS) return { lines: null, timestamps: [], source: "", trace: "cached-miss" };
    const cacheKey = `https://lrclib.net/__cache/${encodeURIComponent(normArtist(cleanArtist))}/${encodeURIComponent(normTitle(cleanTitle))}`;
    let cache = null;
    try {
      cache = await caches.open(CACHE);
      const hit = await cache.match(cacheKey);
      if (hit) {
        const cached = await hit.json();
        if (Array.isArray(cached) && cached.length) return { lines: cached, timestamps: [], source: "lrclib", trace: "cache:lrclib" };
        if (cached && Array.isArray(cached.lines) && cached.lines.length) {
          const src = typeof cached.source === "string" ? cached.source : "";
          const ts = Array.isArray(cached.timestamps) ? cached.timestamps : [];
          return { lines: cached.lines, timestamps: ts, source: src, trace: `cache:${src || "hit"}${ts.length >= 2 ? ":sync" : ""}` };
        }
      }
    } catch {
      cache = null;
    }
    const primaryArtist = cleanArtist.split(/\s*(?:,|&|feat\.?|ft\.?)\s*/i)[0].trim() || cleanArtist;
    const dur = Number(duration) || 0;
    const { winner, results } = await firstWithLines([
      searchLrclib(cleanTitle, cleanArtist, primaryArtist, dur),
      searchLrcRed(cleanTitle, cleanArtist, primaryArtist, dur)
    ]);
    if (winner) {
      const ts = Array.isArray(winner.timestamps) ? winner.timestamps : [];
      await putCache(cache, cacheKey, { lines: winner.lines, timestamps: ts, source: winner.source });
      return { lines: winner.lines, timestamps: ts, source: winner.source, trace: `${winner.source}:ok${ts.length >= 2 ? ":sync" : ""}` };
    }
    const trace = results.map((r) => `${r?.name || "?"}:${r?.status || "err"}`).join(", ");
    const allCleanMiss = results.length > 0 && results.every((r) => r && r.status === "miss");
    if (allCleanMiss) {
      if (lyricsMisses.size > 1e3) lyricsMisses.clear();
      lyricsMisses.set(normKey, Date.now());
    }
    return { lines: null, timestamps: [], source: "", trace };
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
      const rawName = new TextDecoder("utf-8").decode(bytes.subarray(at + 46, at + 46 + nameLen));
      at += 46 + nameLen + extraLen + commentLen;
      if (rawName.startsWith("\\\\") || /^[A-Za-z]:/.test(rawName)) throw new Error(`\u041D\u0435\u0434\u043E\u043F\u0443\u0441\u0442\u0438\u043C\u044B\u0439 \u043F\u0443\u0442\u044C \u0432 \u0430\u0440\u0445\u0438\u0432\u0435: ${rawName.slice(0, 60)}`);
      const name = rawName.replace(/\\/g, "/");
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
  var ZIP_FILE = "F_ckCencorVK.zip";
  var LEGACY_ZIP_FILE = "extension.zip";
  var rawUrl = (path, repo = UPDATE_REPO, branch = UPDATE_BRANCH) => `https://raw.githubusercontent.com/${repo}/${branch}/${path}`;
  var archiveUrl = (repo = UPDATE_REPO, branch = UPDATE_BRANCH) => `https://github.com/${repo}/archive/refs/heads/${branch}.zip`;
  var packageZipUrl = (repo = UPDATE_REPO, branch = UPDATE_BRANCH) => rawUrl(ZIP_FILE, repo, branch);
  var latestReleaseApiUrl = (repo = UPDATE_REPO) => `https://api.github.com/repos/${repo}/releases/latest`;
  var latestReleaseZipUrl = (repo = UPDATE_REPO, file = ZIP_FILE) => `https://github.com/${repo}/releases/latest/download/${file}`;
  function releaseVersion(release) {
    const raw = String(release?.tag_name || release?.name || "").trim();
    const match = raw.match(/(\d+(?:\.\d+){1,3})/);
    return match ? match[1] : "";
  }
  var VK_RELEASE_ZIP_RE = /^f_?ckcen[cs]or.*vk.*\.zip$/i;
  function pickReleaseAsset(release) {
    const assets = Array.isArray(release?.assets) ? release.assets : [];
    const zips = assets.filter(
      (a) => a && typeof a.name === "string" && /\.zip$/i.test(a.name) && typeof a.browser_download_url === "string" && /^https:\/\//i.test(a.browser_download_url)
    );
    if (!zips.length) return null;
    const targetLower = ZIP_FILE.toLowerCase();
    const legacyLower = LEGACY_ZIP_FILE.toLowerCase();
    const chosen = zips.find((a) => a.name.toLowerCase() === targetLower) || zips.find((a) => VK_RELEASE_ZIP_RE.test(a.name)) || zips.find((a) => a.name.toLowerCase() === legacyLower) || (zips.length === 1 ? zips[0] : null);
    if (!chosen) return null;
    return { name: chosen.name, url: chosen.browser_download_url, size: Number(chosen.size) || 0 };
  }
  function parseReleaseBody(body, version, publishedAt = "") {
    if (typeof body !== "string" || !body.trim()) return [];
    const rawLines = body.split(/\r?\n/);
    const bullets = [];
    const fallbackLines = [];
    for (const raw of rawLines) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const bullet = trimmed.match(/^[-*]\s+(.+)$/);
      if (bullet) {
        if (bullets.length < 30) bullets.push(bullet[1].trim().slice(0, 300));
        continue;
      }
      const cleaned = trimmed.replace(/^#+\s+/, "").trim();
      if (cleaned && fallbackLines.length < 30) fallbackLines.push(cleaned.slice(0, 300));
    }
    const lines = bullets.length ? bullets : fallbackLines;
    if (!lines.length) return [];
    const date = typeof publishedAt === "string" ? publishedAt.slice(0, 10) : "";
    return [{ version: String(version || "").trim(), date, lines }];
  }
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
  function pickPackage(entries, current, { allowOlder = false } = {}) {
    const manifests = [];
    for (const path of entries.keys()) {
      if (path === "manifest.json" || path.endsWith("/manifest.json")) manifests.push(path);
    }
    if (!manifests.length) throw new Error("\u0412 \u0430\u0440\u0445\u0438\u0432\u0435 \u043D\u0435\u0442 manifest.json \u0441 \u0440\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u0438\u0435\u043C");
    let chosen = "";
    if (manifests.length === 1) {
      chosen = manifests[0];
    } else {
      const pkgMatches = manifests.filter((p) => p === `${PACKAGE_DIR}/manifest.json` || p.endsWith(`/${PACKAGE_DIR}/manifest.json`));
      if (pkgMatches.length === 1) chosen = pkgMatches[0];
      else throw new Error(`\u0412 \u0430\u0440\u0445\u0438\u0432\u0435 \u043D\u0435\u0441\u043A\u043E\u043B\u044C\u043A\u043E manifest.json \u0438 \u043D\u0435\u0442 \u043E\u0434\u043D\u043E\u0437\u043D\u0430\u0447\u043D\u043E\u0439 \u043F\u0430\u043F\u043A\u0438 \xAB${PACKAGE_DIR}\xBB`);
    }
    const root = chosen.slice(0, -"manifest.json".length);
    const files = [];
    for (const [path, bytes] of entries) {
      if (!path.startsWith(root)) continue;
      const rel = path.slice(root.length);
      if (!rel || rel === "CHANGELOG.md") continue;
      files.push({ path: rel, bytes });
    }
    for (const need of REQUIRED) if (!files.some((f) => f.path === need)) throw new Error(`\u0412 \u043F\u0430\u043A\u0435\u0442\u0435 \u043D\u0435 \u0445\u0432\u0430\u0442\u0430\u0435\u0442 \u0444\u0430\u0439\u043B\u0430 ${need}`);
    let manifest;
    try {
      manifest = JSON.parse(new TextDecoder().decode(files.find((f) => f.path === "manifest.json").bytes));
    } catch {
      throw new Error("manifest.json \u0432 \u043F\u0430\u043A\u0435\u0442\u0435 \u043D\u0435 \u0447\u0438\u0442\u0430\u0435\u0442\u0441\u044F");
    }
    if (manifest.manifest_version !== 3 || typeof manifest.version !== "string") throw new Error("\u042D\u0442\u043E \u043D\u0435 \u043F\u0430\u043A\u0435\u0442 \u0440\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u0438\u044F");
    if (current?.name && manifest.name !== current.name) throw new Error("\u041F\u0430\u043A\u0435\u0442 \u043E\u0442 \u0434\u0440\u0443\u0433\u043E\u0433\u043E \u0440\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u0438\u044F");
    if (!allowOlder && current?.version && compareVersions2(manifest.version, current.version) <= 0) {
      throw new Error(`\u0412 \u043F\u0430\u043A\u0435\u0442\u0435 \u0432\u0435\u0440\u0441\u0438\u044F ${manifest.version}, \u043E\u043D\u0430 \u043D\u0435 \u043D\u043E\u0432\u0435\u0435 \u0443\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D\u043D\u043E\u0439`);
    }
    const parent = root ? root.replace(/[^/]+\/$/, "") : "";
    const changelogEntry = entries.get(`${root}CHANGELOG.md`) || entries.get(`${parent}CHANGELOG.md`) || entries.get("CHANGELOG.md");
    const changelog = changelogEntry ? new TextDecoder("utf-8").decode(changelogEntry) : "";
    return { version: manifest.version, files, changelog };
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
  var MAX_ZIP = 20 * 1024 * 1024;
  async function sources() {
    if (false) {
      const { selfupdate_base: base } = await chrome.storage.local.get("selfupdate_base");
      if (typeof base === "string" && base) {
        return {
          raw: (path) => `${base}/${path}`,
          zip: `${base}/archive.zip`,
          releaseApi: `${base}/releases-latest.json`,
          releaseZip: `${base}/${ZIP_FILE}`,
          packageZip: `${base}/${ZIP_FILE}`,
          legacyZip: `${base}/${LEGACY_ZIP_FILE}`
        };
      }
    }
    return {
      raw: (path) => rawUrl(path),
      zip: archiveUrl(),
      releaseApi: latestReleaseApiUrl(),
      releaseZip: latestReleaseZipUrl(),
      packageZip: packageZipUrl(),
      legacyZip: rawUrl(LEGACY_ZIP_FILE)
    };
  }
  async function fetchConditional(url, { limit, etag = "", headers: extraHeaders = {} }) {
    const headers = { ...extraHeaders, ...etag ? { "If-None-Match": etag } : {} };
    const response = await fetch(url, { headers, cache: "no-store", credentials: "omit", redirect: "follow" });
    if (response.status === 200 && Number(response.headers.get("content-length")) > limit) throw new Error("\u041E\u0442\u0432\u0435\u0442 \u0441\u043B\u0438\u0448\u043A\u043E\u043C \u0431\u043E\u043B\u044C\u0448\u043E\u0439");
    return { status: response.status, etag: response.headers.get("etag") || "", response };
  }
  async function fetchChecked(url, { limit }) {
    const response = await fetch(url, { cache: "no-store", credentials: "omit", redirect: "follow" });
    if (!response.ok) throw new Error(`GitHub \u043E\u0442\u0432\u0435\u0442\u0438\u043B ${response.status}`);
    if (Number(response.headers.get("content-length")) > limit) throw new Error("\u041E\u0442\u0432\u0435\u0442 \u0441\u043B\u0438\u0448\u043A\u043E\u043C \u0431\u043E\u043B\u044C\u0448\u043E\u0439");
    return response;
  }
  var repoFileUrl = async (path) => (await sources()).raw(path);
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
  async function handleNotModified(prev, current, auto) {
    const latest = typeof prev.latest === "string" && prev.latest ? prev.latest : current.version;
    if (compareVersions2(latest, current.version) <= 0) {
      await clearStaged();
      await setMeta2({ checkedAt: Date.now(), latest, available: false, staged: false, notes: [], error: "" });
      await showBadge(false);
      return { ok: true, available: false, latest };
    }
    const staged = await getStaged();
    if (staged && compareVersions2(staged.version, current.version) > 0) {
      await setMeta2({ checkedAt: Date.now(), latest: staged.version, available: true, staged: true, error: "" });
      await showBadge(true);
      if (auto) {
        const done = await applyStaged({ ask: false });
        if (done.ok) return { ok: true, installed: done.version };
      }
      return { ok: true, available: true, latest: staged.version, staged: true };
    }
    return null;
  }
  async function installZipResult(buffer, { current, auto, src, releaseBody = null, metaExtra = {} }) {
    const entries = await readZip(buffer);
    const pkg = pickPackage(entries, current, { allowOlder: true });
    if (compareVersions2(pkg.version, current.version) <= 0) {
      await clearStaged();
      await setMeta2({ checkedAt: Date.now(), latest: pkg.version, available: false, staged: false, notes: [], error: "", ...metaExtra });
      await showBadge(false);
      return { ok: true, available: false, latest: pkg.version };
    }
    let notes = pkg.changelog ? parseChangelog(pkg.changelog.slice(0, MAX_TEXT), current.version, pkg.version) : [];
    if (!notes.length && releaseBody?.text) {
      notes = parseReleaseBody(releaseBody.text, pkg.version, releaseBody.publishedAt);
    }
    if (!notes.length) {
      try {
        const log = await fetchChecked(src.raw("CHANGELOG.md"), { limit: MAX_TEXT });
        notes = parseChangelog((await log.text()).slice(0, MAX_TEXT), current.version, pkg.version);
      } catch {
      }
    }
    await putStaged({ version: pkg.version, files: pkg.files });
    await setMeta2({ checkedAt: Date.now(), latest: pkg.version, available: true, staged: true, notes, error: "", ...metaExtra });
    await showBadge(true);
    if (auto) {
      const done = await applyStaged({ ask: false });
      if (done.ok) return { ok: true, installed: done.version };
    }
    return { ok: true, available: true, latest: pkg.version, staged: true };
  }
  async function tryZipSource(url, mode, { prev, current, auto, src }) {
    const useEtag = prev.sourceMode === mode && prev.zipEtag && !(prev.available && !prev.staged) ? prev.zipEtag : "";
    let zipRes = await fetchConditional(url, { limit: MAX_ZIP, etag: useEtag });
    if (zipRes.status === 304) {
      const cached = await handleNotModified(prev, current, auto);
      if (cached) return cached;
      zipRes = await fetchConditional(url, { limit: MAX_ZIP });
    }
    if (zipRes.status === 200) {
      return installZipResult(await zipRes.response.arrayBuffer(), {
        current,
        auto,
        src,
        metaExtra: { sourceMode: mode, zipEtag: zipRes.etag }
      });
    }
    if (zipRes.status === 404) return null;
    throw new Error(`GitHub \u043E\u0442\u0432\u0435\u0442\u0438\u043B ${zipRes.status}`);
  }
  async function checkForUpdate({ auto = false } = {}) {
    const current = chrome.runtime.getManifest();
    try {
      const src = await sources();
      const prev = await getMeta();
      const apiHeaders = { Accept: "application/vnd.github+json" };
      const useRelEtag = prev.sourceMode === "release" && prev.releaseEtag && !(prev.available && !prev.staged) ? prev.releaseEtag : "";
      let relRes = await fetchConditional(src.releaseApi, { limit: MAX_TEXT, etag: useRelEtag, headers: apiHeaders });
      if (relRes.status === 304) {
        const cached = await handleNotModified(prev, current, auto);
        if (cached) return cached;
        relRes = await fetchConditional(src.releaseApi, { limit: MAX_TEXT, headers: apiHeaders });
      }
      if (relRes.status === 200) {
        const release = JSON.parse((await relRes.response.text()).slice(0, MAX_TEXT));
        const asset = pickReleaseAsset(release);
        if (asset) {
          const tagVer = releaseVersion(release);
          if (tagVer && compareVersions2(tagVer, current.version) <= 0) {
            await clearStaged();
            await setMeta2({ checkedAt: Date.now(), latest: tagVer, available: false, staged: false, notes: [], error: "", sourceMode: "release", releaseEtag: relRes.etag });
            await showBadge(false);
            return { ok: true, available: false, latest: tagVer };
          }
          const dl = await fetchChecked(asset.url, { limit: MAX_ZIP });
          return installZipResult(await dl.arrayBuffer(), {
            current,
            auto,
            src,
            releaseBody: { text: release.body, publishedAt: release.published_at },
            metaExtra: { sourceMode: "release", releaseEtag: relRes.etag }
          });
        }
      } else if (relRes.status === 403 || relRes.status === 429) {
        const direct = await tryZipSource(src.releaseZip, "release-zip", { prev, current, auto, src });
        if (direct) return direct;
      } else if (relRes.status !== 404) {
        throw new Error(`GitHub \u043E\u0442\u0432\u0435\u0442\u0438\u043B ${relRes.status}`);
      }
      const rootZip = await tryZipSource(src.packageZip, "zip", { prev, current, auto, src });
      if (rootZip) return rootZip;
      const legacyZip = await tryZipSource(src.legacyZip, "legacy-zip", { prev, current, auto, src });
      if (legacyZip) return legacyZip;
      const response = await fetchChecked(src.raw("extension/manifest.json"), { limit: MAX_TEXT });
      const remote = JSON.parse((await response.text()).slice(0, MAX_TEXT));
      const latest = typeof remote.version === "string" ? remote.version : "";
      if (!latest) throw new Error("\u0412 \u0440\u0435\u043F\u043E\u0437\u0438\u0442\u043E\u0440\u0438\u0438 \u043D\u0435\u0442 \u0432\u0435\u0440\u0441\u0438\u0438 \u0440\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u0438\u044F");
      if (compareVersions2(latest, current.version) <= 0) {
        await clearStaged();
        await setMeta2({ checkedAt: Date.now(), latest, available: false, notes: [], error: "", sourceMode: "manifest" });
        await showBadge(false);
        return { ok: true, available: false, latest };
      }
      let notes = [];
      try {
        const log = await fetchChecked(src.raw("CHANGELOG.md"), { limit: MAX_TEXT });
        notes = parseChangelog((await log.text()).slice(0, MAX_TEXT), current.version, latest);
      } catch {
      }
      await setMeta2({ checkedAt: Date.now(), latest, available: true, notes, error: "", staged: false, sourceMode: "manifest" });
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
  var MAX_BYTES2 = 32 * 1024 * 1024;
  var SLASH_ICON = { 16: "icons/16.png", 32: "icons/32.png", 48: "icons/48.png", 128: "icons/128.png" };
  var READY_ICON = { 16: "icons/ready-16.png", 32: "icons/ready-32.png", 48: "icons/ready-48.png", 128: "icons/ready-128.png" };
  async function syncActionIcon() {
    try {
      const { settings, remote_meta, yandex_meta } = await chrome.storage.local.get(["settings", "remote_meta", "yandex_meta"]);
      const ready = isListReady({ settings, remoteMeta: remote_meta, yandexMeta: yandex_meta });
      await chrome.action.setIcon({ path: ready ? READY_ICON : SLASH_ICON });
    } catch {
    }
  }
  async function getSettings() {
    const { settings } = await chrome.storage.local.get("settings");
    return normalizeSettings(settings);
  }
  async function getMeta2() {
    const { remote_meta } = await chrome.storage.local.get("remote_meta");
    return remote_meta || {};
  }
  var clearList = async () => {
    await chrome.storage.local.set({ native_entries: [], remote_meta: {}, yandex_candidates: [], primary_candidates: [], secondary_candidates: [], secondary_meta: {}, yandex_meta: {} });
    await publishRemote();
    await rebuildNames();
  };
  var setMeta3 = (patch) => getMeta2().then((meta) => chrome.storage.local.set({ remote_meta: { ...meta, ...patch } }));
  async function autoResolveNames() {
    try {
      const { yandex_api_base: custom } = await chrome.storage.local.get("yandex_api_base");
      const origin = new URL(typeof custom === "string" && safeUrl(custom) ? custom : "https://api.music.yandex.net").origin + "/*";
      if (await chrome.permissions.contains({ origins: [origin] })) await resolveNames();
    } catch {
    }
  }
  var EXTRA_PATH = "list/extra.json";
  var BUNDLED_EXTRA_SIG = JSON.stringify([
    Object.keys(extra_default?.tracks || {}).length,
    Array.isArray(extra_default?.byName) ? extra_default.byName.length : 0,
    ...Array.isArray(extra_default?.byName) ? extra_default.byName.map((x) => `${x.title}|${x.year || 0}|${x.date || ""}`) : []
  ]);
  async function applyExtraJson(remoteJson, metaPatch = {}) {
    const extVersion = chrome.runtime.getManifest().version;
    const merged = mergeExtraLists(remoteJson, extra_default);
    const { entries } = compileList(merged, { extVersion });
    const { candidates: extraCandidates } = compileExtraNames(merged, { extVersion });
    const { entries: extraNames } = buildNameEntries(extraCandidates, {});
    await chrome.storage.local.set({
      extra_entries: [...entries],
      extra_names: extraNames,
      extra_remote: remoteJson || null,
      extra_meta: { ...metaPatch, bundledSig: BUNDLED_EXTRA_SIG, extVersion, count: entries.size + extraNames.length }
    });
  }
  async function ensureBundledExtras() {
    try {
      const { extra_meta: old = {}, extra_remote: remoteJson = null } = await chrome.storage.local.get(["extra_meta", "extra_remote"]);
      const extVersion = chrome.runtime.getManifest().version;
      if (old.bundledSig === BUNDLED_EXTRA_SIG && old.extVersion === extVersion) return;
      await applyExtraJson(remoteJson, { etag: old.etag || "", checkedAt: old.checkedAt || Date.now(), error: old.error || "" });
      await publishRemote();
      await rebuildNames();
    } catch {
    }
  }
  async function publishRemote() {
    const { remote_meta: meta, extra_entries: extra } = await chrome.storage.local.get(["remote_meta", "extra_entries"]);
    const extras = Array.isArray(extra) ? extra : [];
    if (!meta || meta.kind === "yandex" || !meta.kind) {
      await chrome.storage.local.set({ remote_entries: extras });
    } else {
      const { native_entries: own } = await chrome.storage.local.get("native_entries");
      await chrome.storage.local.set({ remote_entries: [...Array.isArray(own) ? own : [], ...extras] });
    }
  }
  async function refreshExtras({ force = false } = {}) {
    try {
      const { extra_meta: old = {}, extra_remote: extraRemote = null } = await chrome.storage.local.get(["extra_meta", "extra_remote"]);
      const extVersion = chrome.runtime.getManifest().version;
      const headers = force || !old.etag ? {} : { "If-None-Match": old.etag };
      const response = await fetch(await repoFileUrl(EXTRA_PATH), { headers, cache: "no-store", credentials: "omit", redirect: "follow" });
      if (response.status === 304) {
        if (old.bundledSig !== BUNDLED_EXTRA_SIG || old.extVersion !== extVersion) {
          await applyExtraJson(extraRemote, { etag: old.etag || "", checkedAt: Date.now(), error: "" });
        } else {
          await chrome.storage.local.set({ extra_meta: { ...old, checkedAt: Date.now(), error: "" } });
        }
        return;
      }
      if (response.status === 404) {
        await applyExtraJson(null, { etag: "", checkedAt: Date.now(), error: "" });
      } else {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        if (Number(response.headers.get("content-length")) > MAX_BYTES2) throw new Error("\u0424\u0430\u0439\u043B \u0437\u0430\u043C\u0435\u043D \u0441\u043B\u0438\u0448\u043A\u043E\u043C \u0431\u043E\u043B\u044C\u0448\u043E\u0439");
        const text = await response.text();
        if (text.length > MAX_BYTES2) throw new Error("\u0424\u0430\u0439\u043B \u0437\u0430\u043C\u0435\u043D \u0441\u043B\u0438\u0448\u043A\u043E\u043C \u0431\u043E\u043B\u044C\u0448\u043E\u0439");
        const json = JSON.parse(text);
        await applyExtraJson(json, { etag: response.headers.get("etag") || "", checkedAt: Date.now(), error: "" });
      }
    } catch (error) {
      const msg = String(error && error.message || error);
      const { extra_meta: old = {}, extra_remote: extraRemote = null } = await chrome.storage.local.get(["extra_meta", "extra_remote"]);
      const extVersion = chrome.runtime.getManifest().version;
      if (old.bundledSig !== BUNDLED_EXTRA_SIG || old.extVersion !== extVersion) {
        await applyExtraJson(extraRemote, { etag: old.etag || "", checkedAt: Date.now(), error: msg });
      } else {
        await chrome.storage.local.set({ extra_meta: { ...old, checkedAt: Date.now(), error: msg } });
      }
    } finally {
      await publishRemote();
      await rebuildNames();
    }
  }
  async function refreshList(options = {}) {
    const result = await refreshMain(options);
    await refreshExtras(options);
    return result;
  }
  async function fetchSecondaryYandexList({ force = false } = {}) {
    const { secondary_meta: old = {}, secondary_candidates: oldRaw } = await chrome.storage.local.get(["secondary_meta", "secondary_candidates"]);
    const oldCandidates = Array.isArray(oldRaw) ? oldRaw : [];
    const headers = {};
    if (!force && old.url === SECONDARY_LIST_URL && old.etag) headers["If-None-Match"] = old.etag;
    try {
      const response = await fetch(SECONDARY_LIST_URL, { headers, cache: "no-store", credentials: "omit", redirect: "follow" });
      if (response.status === 304) {
        await chrome.storage.local.set({ secondary_meta: { ...old, url: SECONDARY_LIST_URL, checkedAt: Date.now(), error: "" } });
        return { candidates: oldCandidates, changed: false };
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      if (Number(response.headers.get("content-length")) > MAX_BYTES2) throw new Error("\u0412\u0442\u043E\u0440\u043E\u0439 \u0441\u043F\u0438\u0441\u043E\u043A \u0441\u043B\u0438\u0448\u043A\u043E\u043C \u0431\u043E\u043B\u044C\u0448\u043E\u0439");
      const text = await response.text();
      if (text.length > MAX_BYTES2) throw new Error("\u0412\u0442\u043E\u0440\u043E\u0439 \u0441\u043F\u0438\u0441\u043E\u043A \u0441\u043B\u0438\u0448\u043A\u043E\u043C \u0431\u043E\u043B\u044C\u0448\u043E\u0439");
      let json;
      try {
        json = JSON.parse(text);
      } catch {
        throw new Error("\u041E\u0442\u0432\u0435\u0442 \u0432\u0442\u043E\u0440\u043E\u0433\u043E \u0441\u043F\u0438\u0441\u043A\u0430 \u043D\u0435 \u044F\u0432\u043B\u044F\u0435\u0442\u0441\u044F JSON");
      }
      if (!isYandexList(json)) throw new Error("\u0412\u0442\u043E\u0440\u043E\u0439 \u0441\u043F\u0438\u0441\u043E\u043A \u043D\u0435 \u0432 \u0444\u043E\u0440\u043C\u0430\u0442\u0435 FckCensor");
      const { candidates } = compileYandexList(json);
      await chrome.storage.local.set({
        secondary_candidates: candidates,
        secondary_meta: { url: SECONDARY_LIST_URL, etag: response.headers.get("etag") || "", fetchedAt: Date.now(), checkedAt: Date.now(), count: candidates.length, error: "" }
      });
      return { candidates, changed: true };
    } catch (error) {
      const msg = String(error && error.message || error);
      await chrome.storage.local.set({ secondary_meta: { ...old, url: SECONDARY_LIST_URL, checkedAt: Date.now(), error: msg } });
      return { candidates: oldCandidates, changed: false };
    }
  }
  async function refreshMain({ force = false } = {}) {
    const settings = await getSettings();
    const meta = await getMeta2();
    const useSecondary = settings.listUrl === DEFAULT_SETTINGS.listUrl && Boolean(SECONDARY_LIST_URL);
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
        if (useSecondary && meta.kind === "yandex") {
          const sec = await fetchSecondaryYandexList({ force });
          if (sec.changed || !meta.secondaryMerged && sec.candidates.length) {
            const { primary_candidates: storedPrimary, yandex_candidates: storedYandex } = await chrome.storage.local.get(["primary_candidates", "yandex_candidates"]);
            const primary = Array.isArray(storedPrimary) && storedPrimary.length ? storedPrimary : Array.isArray(storedYandex) ? storedYandex : [];
            const merged = mergeYandexCandidates(primary, sec.candidates);
            await chrome.storage.local.set({
              primary_candidates: primary,
              yandex_candidates: merged.candidates
            });
            await setMeta3({ checkedAt: Date.now(), error: "", count: merged.candidates.length, secondaryCount: merged.added, secondaryMerged: true });
            const names = await rebuildNames();
            if (!force) autoResolveNames();
            return { ok: true, kind: "yandex", count: merged.candidates.length, added: merged.added, ...names };
          }
        }
        await setMeta3({ checkedAt: Date.now(), error: "" });
        return { ok: true, unchanged: true };
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      if (Number(response.headers.get("content-length")) > MAX_BYTES2) throw new Error("\u0421\u043F\u0438\u0441\u043E\u043A \u0441\u043B\u0438\u0448\u043A\u043E\u043C \u0431\u043E\u043B\u044C\u0448\u043E\u0439");
      const text = await response.text();
      if (text.length > MAX_BYTES2) throw new Error("\u0421\u043F\u0438\u0441\u043E\u043A \u0441\u043B\u0438\u0448\u043A\u043E\u043C \u0431\u043E\u043B\u044C\u0448\u043E\u0439");
      let json;
      try {
        json = JSON.parse(text);
      } catch {
        throw new Error("\u041E\u0442\u0432\u0435\u0442 \u043D\u0435 \u044F\u0432\u043B\u044F\u0435\u0442\u0441\u044F JSON");
      }
      const common = { url: settings.listUrl, etag: response.headers.get("etag") || "", fetchedAt: Date.now(), checkedAt: Date.now(), error: "" };
      if (isYandexList(json)) {
        const { candidates: primary, stats: stats2 } = compileYandexList(json);
        let finalCandidates = primary;
        let added = 0;
        let secondaryMerged = false;
        if (useSecondary) {
          const sec = await fetchSecondaryYandexList({ force });
          const merged = mergeYandexCandidates(primary, sec.candidates);
          finalCandidates = merged.candidates;
          added = merged.added;
          secondaryMerged = sec.candidates.length > 0;
        }
        const toSet = {
          remote_entries: [],
          native_entries: [],
          primary_candidates: primary,
          yandex_candidates: finalCandidates,
          remote_meta: { ...common, kind: "yandex", count: finalCandidates.length, stats: stats2, secondaryCount: added, secondaryMerged }
        };
        if (!useSecondary) toSet.secondary_candidates = [];
        await chrome.storage.local.set(toSet);
        const names = await rebuildNames();
        if (!force) autoResolveNames();
        return { ok: true, kind: "yandex", count: finalCandidates.length, stats: stats2, ...names };
      }
      const { entries, stats } = compileList(json, { extVersion: chrome.runtime.getManifest().version });
      await chrome.storage.local.set({ remote_entries: [...entries], native_entries: [...entries], primary_candidates: [], secondary_candidates: [], yandex_candidates: [], remote_names: [], remote_meta: { ...common, kind: "native", count: entries.size, stats } });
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
  syncActionIcon();
  ensureBundledExtras();
  chrome.runtime.onStartup.addListener(() => {
    syncActionIcon();
  });
  chrome.runtime.onInstalled.addListener(async (details) => {
    scheduleUpdateCheck();
    const { settings } = await chrome.storage.local.get("settings");
    if (!settings) await chrome.storage.local.set({ settings: DEFAULT_SETTINGS });
    await scheduleAlarm();
    await syncActionIcon();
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
    if (area !== "local") return;
    if (changes.settings) {
      const before = normalizeSettings(changes.settings.oldValue);
      const after = normalizeSettings(changes.settings.newValue);
      if (before.refreshHours !== after.refreshHours) scheduleAlarm();
    }
    if (changes.settings || changes.remote_meta || changes.yandex_meta) syncActionIcon();
  });
  var COVER_MAX_BYTES = 2 * 1024 * 1024;
  var COVER_CACHE_LIMIT = 300;
  var COVER_TIMEOUT_MS = 8e3;
  var coverCache = /* @__PURE__ */ new Map();
  var coverInflight = /* @__PURE__ */ new Map();
  function bytesToBase64(bytes) {
    let binary = "";
    const chunk = 8192;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }
  async function fetchCoverDataUrl(url) {
    if (!isProxyCoverUrl(url)) return "";
    if (coverCache.has(url)) {
      const hit = coverCache.get(url);
      coverCache.delete(url);
      coverCache.set(url, hit);
      return hit;
    }
    if (coverInflight.has(url)) return coverInflight.get(url);
    const job = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), COVER_TIMEOUT_MS);
      try {
        const response = await fetch(url, { credentials: "omit", redirect: "follow", signal: controller.signal });
        if (!response.ok) return "";
        const rawType = String(response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
        if (!rawType.startsWith("image/")) return "";
        if (Number(response.headers.get("content-length")) > COVER_MAX_BYTES) return "";
        const buf = await response.arrayBuffer();
        if (!buf.byteLength || buf.byteLength > COVER_MAX_BYTES) return "";
        const dataUrl = `data:${rawType};base64,${bytesToBase64(new Uint8Array(buf))}`;
        coverCache.delete(url);
        coverCache.set(url, dataUrl);
        while (coverCache.size > COVER_CACHE_LIMIT) coverCache.delete(coverCache.keys().next().value);
        return dataUrl;
      } catch {
        return "";
      } finally {
        clearTimeout(timer);
        coverInflight.delete(url);
      }
    })();
    coverInflight.set(url, job);
    return job;
  }
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "fck:cover") {
      fetchCoverDataUrl(message.url).then((dataUrl) => sendResponse({ dataUrl: dataUrl || "" }));
      return true;
    }
    if (message?.type === "fck:resolve-names") {
      resolveNames().then(sendResponse);
      return true;
    }
    if (message?.type === "fck:lyrics") {
      const resolve = async () => {
        if (typeof message.url === "string" && message.url) {
          const res = await loadLyrics(message.url);
          if (res && Array.isArray(res.lines) && res.lines.length) {
            const ts = Array.isArray(res.timestamps) ? res.timestamps : [];
            return { lines: res.lines, timestamps: ts, source: "list", trace: `list:ok${ts.length >= 2 ? ":sync" : ""}` };
          }
        }
        if (typeof message.title === "string" && message.title && typeof message.artist === "string" && message.artist) {
          return await searchLyrics({ title: message.title, artist: message.artist, duration: message.duration });
        }
        return { lines: null, timestamps: [], source: "", trace: message.url ? "list:miss" : "no-meta" };
      };
      resolve().then(sendResponse);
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
