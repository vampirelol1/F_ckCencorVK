(() => {
  // src/core/ids.js
  var KEY_RE = /^-?\d{1,20}_\d{1,20}$/;
  function isTrackKey(value) {
    return typeof value === "string" && KEY_RE.test(value);
  }
  function trackKey(owner, id) {
    const key = `${owner}_${id}`;
    return isTrackKey(key) ? key : null;
  }

  // src/core/mark.js
  var MARK = " \u21C4";
  function marked(title) {
    return typeof title === "string" && title && !title.endsWith(MARK) ? title + MARK : title;
  }
  function unmarked(title) {
    return typeof title === "string" && title.endsWith(MARK) ? title.slice(0, -MARK.length) : title;
  }

  // src/core/audio-item.js
  var DEFAULT_INDEX = Object.freeze({ id: 0, owner: 1, url: 2, title: 3, artist: 4, duration: 5, covers: 14, subtitle: 16 });
  var INT_LIKE = /^-?\d{1,20}$/;
  var URL_LIKE = /^(?:https?:|blob:|\/\/)|audio_api_unavailable/;
  var intLike = (v) => typeof v === "number" ? Number.isInteger(v) : typeof v === "string" && INT_LIKE.test(v);
  var numLike = (v) => typeof v === "number" && Number.isFinite(v) || typeof v === "string" && v !== "" && Number.isFinite(Number(v));
  function isAudioItem(a, ix = DEFAULT_INDEX) {
    if (!Array.isArray(a) || a.length < 6) return false;
    const url = a[ix.url];
    return intLike(a[ix.id]) && intLike(a[ix.owner]) && typeof url === "string" && (url === "" || URL_LIKE.test(url)) && typeof a[ix.title] === "string" && typeof a[ix.artist] === "string" && numLike(a[ix.duration]);
  }
  function itemKey(a, ix = DEFAULT_INDEX) {
    return trackKey(a[ix.owner], a[ix.id]);
  }
  var HLS_ADDRESS = /\.m3u8(?:[?#"']|$)/i;
  var STREAM_JSON = /"(?:audio_streams|fallback_url|streams)"\s*:/i;
  function playlistSlotIndexes(a, ix = DEFAULT_INDEX) {
    const out = [];
    for (let i = 0; i < a.length; i++) {
      if (i === ix.url || i === ix.title || i === ix.artist) continue;
      const v = a[i];
      if (typeof v === "string" && (HLS_ADDRESS.test(v) || STREAM_JSON.test(v))) out.push(i);
      else if (v !== null && typeof v === "object" && Array.isArray(v.audio_streams)) out.push(i);
    }
    return out;
  }
  function playlistSlots(a, ix = DEFAULT_INDEX) {
    return playlistSlotIndexes(a, ix).length;
  }
  function patchItem(a, p, ix = DEFAULT_INDEX) {
    let n = 0;
    const set = (i, v) => {
      if (a[i] !== v) {
        a[i] = v;
        n++;
      }
    };
    if (p.title !== void 0) set(ix.title, p.title);
    if (p.artist !== void 0) set(ix.artist, p.artist);
    if (p.url !== void 0) {
      set(ix.url, p.url);
      if (!HLS_ADDRESS.test(p.url)) for (const i of playlistSlotIndexes(a, ix)) set(i, "");
    }
    if (p.durationSec !== void 0) set(ix.duration, typeof a[ix.duration] === "string" ? String(p.durationSec) : p.durationSec);
    if (p.subtitle !== void 0 && typeof a[ix.subtitle] === "string") set(ix.subtitle, p.subtitle);
    if (p.covers !== void 0 && typeof a[ix.covers] === "string") set(ix.covers, p.covers.length === 1 ? `${p.covers[0]},${p.covers[0]}` : p.covers.join(","));
    else if (p.coverIfMissing && typeof a[ix.covers] === "string" && !/^(?:https?:)?\/\//i.test(a[ix.covers])) set(ix.covers, `${p.coverIfMissing},${p.coverIfMissing}`);
    return n;
  }
  function isAudioObject(o) {
    return o !== null && typeof o === "object" && !Array.isArray(o) && intLike(o.id) && intLike(o.owner_id) && typeof o.title === "string" && typeof o.artist === "string" && (o.url === void 0 || typeof o.url === "string");
  }
  function objectKey(o) {
    return trackKey(o.owner_id, o.id);
  }
  var RESTRICTION_KEY = /^(?:content_restricted|restriction|restrictions|restricted|is_restricted|is_blocked|blocked|is_unavailable|unavailable|claimed|is_claimed|geo_restricted|legal_restricted)$/i;
  function looksRestricted(o) {
    if (o.url === "" || o.url === void 0 || o.url === null) return true;
    return Object.keys(o).some((k) => RESTRICTION_KEY.test(k) && o[k]);
  }
  var isPlaylistUrl = (v) => typeof v === "string" && /\.m3u8(?:[?#]|$)/i.test(v);
  var isPlaylistStream = (x) => x !== null && typeof x === "object" && Object.values(x).some((v) => isPlaylistUrl(v) || typeof v === "string" && /^(?:hls|m3u8)$/i.test(v));
  function coverId(url) {
    let h = 2166136261;
    const s = String(url || "");
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return `-1999999999_${9e8 + (h >>> 0) % 99999999}`;
  }
  var COVER_SIZES = [34, 68, 135, 270, 300, 600, 1200];
  var coverObject = (url) => ({ width: 600, height: 600, id: coverId(url), ...Object.fromEntries(COVER_SIZES.map((s) => [`photo_${s}`, url])) });
  var hasCoverUrl = (o) => {
    const has = (t) => t !== null && typeof t === "object" && Object.keys(t).some((k) => /^photo_/.test(k) && typeof t[k] === "string" && /^(?:https?:)?\/\//i.test(t[k]));
    return has(o.thumb) || has(o.album?.thumb);
  };
  function setObjectCover(o, url) {
    o.thumb = coverObject(url);
    if (o.album !== null && typeof o.album === "object") o.album.thumb = coverObject(url);
  }
  function patchObject(o, p) {
    let n = 0;
    const restricted = looksRestricted(o);
    const set2 = (obj, k, v) => {
      obj[k] = v;
      n++;
    };
    const setCover = (url) => {
      setObjectCover(o, url);
      n++;
    };
    const set = (k, v) => {
      if (o[k] !== v) {
        o[k] = v;
        n++;
      }
    };
    if (p.title !== void 0) set("title", p.title);
    if (p.artist !== void 0) set("artist", p.artist);
    if (p.url !== void 0) {
      const wasRestricted = looksRestricted(o);
      set("url", p.url);
      if (wasRestricted) {
        for (const k of Object.keys(o)) {
          if (RESTRICTION_KEY.test(k) && o[k]) {
            delete o[k];
            n++;
          }
        }
        if (!Array.isArray(o.audio_streams) || o.audio_streams.length === 0) {
          o.audio_streams = [{ type: "mp3", url: p.url, fallback_url: p.url }];
          n++;
        }
      }
      if (Array.isArray(o.audio_streams) && !isPlaylistUrl(p.url)) {
        const objects = o.audio_streams.filter((x) => x !== null && typeof x === "object");
        const mp3 = objects.filter((x) => typeof x.type === "string" && /^mp3$/i.test(x.type));
        const nonPlaylist = o.audio_streams.filter((x) => !isPlaylistStream(x));
        const streams = mp3.length ? mp3 : nonPlaylist.some((x) => x !== null && typeof x === "object") ? nonPlaylist : o.audio_streams;
        if (streams.length !== o.audio_streams.length) {
          o.audio_streams = streams;
          n += 1;
        }
        for (const stream of o.audio_streams) {
          if (stream === null || typeof stream !== "object") continue;
          for (const k of Object.keys(stream)) {
            if (typeof stream[k] === "string" && /^(?:https?:)?\/\//i.test(stream[k]) && stream[k] !== p.url) {
              stream[k] = p.url;
              n++;
            }
          }
        }
      }
    }
    if (p.durationSec !== void 0 && o.duration !== void 0) set("duration", p.durationSec);
    if (Array.isArray(p.covers) && p.covers.length) {
      if (!(o.thumb && o.thumb.photo_600 === p.covers[0])) setCover(p.covers[0]);
    } else if (p.coverIfMissing && (restricted || !hasCoverUrl(o)) && !(o.thumb && o.thumb.photo_600 === p.coverIfMissing)) setCover(p.coverIfMissing);
    if (p.albumTitle && o.album !== null && typeof o.album === "object" && typeof o.album.title === "string" && o.album.title.includes("*")) set2(o.album, "title", p.albumTitle);
    if (p.subtitle !== void 0 && typeof o.subtitle === "string") set("subtitle", p.subtitle);
    return n;
  }
  function currentTrackFromTuple(cur) {
    if (!Array.isArray(cur) || cur.length < 5) return null;
    const id = Number(cur[0]);
    const ownerId = Number(cur[1]);
    if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(ownerId) || ownerId === 0) return null;
    const key = trackKey(ownerId, id);
    if (!key) return null;
    return {
      key,
      title: typeof cur[3] === "string" ? unmarked(cur[3]).trim().slice(0, 200) : "",
      artist: typeof cur[4] === "string" ? cur[4].trim().slice(0, 200) : "",
      durationSec: Number(cur[5]) > 0 ? Math.round(Number(cur[5])) : 0
    };
  }

  // src/core/text.js
  var ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  var NAMED = { quot: '"', amp: "&", lt: "<", gt: ">", apos: "'" };
  function decodeEntities(s) {
    if (s.indexOf("&") === -1) return s;
    return s.replace(/&(?:(quot|amp|lt|gt|apos)|#(\d{1,7})|#x([0-9a-fA-F]{1,6}));/g, (m, name, dec, hex) => {
      if (name) return NAMED[name];
      const cp = dec ? Number(dec) : parseInt(hex, 16);
      return cp > 1114111 ? m : String.fromCodePoint(cp);
    });
  }
  function encodeAttr(s, quote) {
    return s.replace(/[&<>]/g, (c) => ESC[c]).split(quote).join(quote === '"' ? "&quot;" : "&#39;");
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
  var GENERIC_ALBUM_ARTISTS = /* @__PURE__ */ new Set(["various artists", "\u0441\u0431\u043E\u0440\u043D\u0438\u043A", "va", "various"]);
  var ALIAS_MAP = {
    "\u0444\u0435\u0439\u0441": "face",
    "\u043E\u043A\u0441\u0438\u043C\u0438\u0440\u043E\u043D": "oxxxymiron",
    "\u043E\u043A\u0441\u0438": "oxxxymiron",
    "\u043C\u043E\u0440\u0433\u0435\u043D\u0448\u0442\u0435\u0440\u043D": "morgenshtern",
    "\u043C\u043E\u0440\u0433\u0435\u043D": "morgenshtern",
    "\u043D\u043E\u0439\u0437 \u043C\u0441": "noize mc",
    "\u043D\u043E\u0439\u0437": "noize mc",
    "\u0430\u0439\u0441\u043F\u0438\u043A": "ic3peak",
    "\u043A\u0430\u0441\u0442\u0430": "\u043A\u0430\u0441\u0442\u0430",
    "\u0441\u043A\u0440\u0438\u043F\u0442\u043E\u043D\u0438\u0442": "\u0441\u043A\u0440\u0438\u043F\u0442\u043E\u043D\u0438\u0442"
  };
  var RU_TO_LAT = {
    \u0430: "a",
    \u0431: "b",
    \u0432: "v",
    \u0433: "g",
    \u0434: "d",
    \u0435: "e",
    \u0451: "e",
    \u0436: "zh",
    \u0437: "z",
    \u0438: "i",
    \u0439: "y",
    \u043A: "k",
    \u043B: "l",
    \u043C: "m",
    \u043D: "n",
    \u043E: "o",
    \u043F: "p",
    \u0440: "r",
    \u0441: "s",
    \u0442: "t",
    \u0443: "u",
    \u0444: "f",
    \u0445: "h",
    \u0446: "ts",
    \u0447: "ch",
    \u0448: "sh",
    \u0449: "sch",
    \u044A: "",
    \u044B: "y",
    \u044C: "",
    \u044D: "e",
    \u044E: "yu",
    \u044F: "ya"
  };
  function ruToLat(text) {
    let out = "";
    for (const ch of text) out += ch in RU_TO_LAT ? RU_TO_LAT[ch] : ch;
    return out;
  }
  function queryVariants(raw) {
    const q = normArtist(raw);
    if (q.length < 2) return [];
    const set = /* @__PURE__ */ new Set([q]);
    if (ALIAS_MAP[q]) set.add(ALIAS_MAP[q]);
    if (/[а-яё]/i.test(q) && q.length >= 3) {
      const lat = ruToLat(q);
      if (lat && lat !== q) set.add(lat);
    }
    return [...set];
  }
  var STUB_SECONDS = 3;
  function createNameIndex(entries = []) {
    const byTitle = /* @__PURE__ */ new Map();
    for (const e of entries) {
      if (!e || typeof e.t !== "string" || typeof e.u !== "string" || !Array.isArray(e.a)) continue;
      const list = byTitle.get(e.t);
      if (list) list.push(e);
      else byTitle.set(e.t, [e]);
    }
    const memo = /* @__PURE__ */ new Map();
    let byArtist = null;
    let artistCatalog = null;
    let allTracksUnique = null;
    let all = null;
    let albums = null;
    let renamedAlbums = null;
    function ensureArtists() {
      if (byArtist && artistCatalog && allTracksUnique) return;
      byArtist = /* @__PURE__ */ new Map();
      artistCatalog = /* @__PURE__ */ new Map();
      allTracksUnique = [];
      const seen = /* @__PURE__ */ new Set();
      const displayCounts = /* @__PURE__ */ new Map();
      for (const list of byTitle.values()) {
        for (const e of list) {
          if (!e.u || seen.has(e.u) || typeof e.T !== "string" || !e.T || !Array.isArray(e.A) || !e.A.length) continue;
          seen.add(e.u);
          const aa = Array.isArray(e.aa) ? e.aa : [];
          const track = {
            title: e.T,
            artists: e.A,
            primaryArtist: normArtist(e.A[0]),
            albumArtists: aa,
            albumType: typeof e.at === "string" ? e.at : "",
            durationSec: e.d,
            url: e.u,
            norm: e.t,
            cover: e.cv || "",
            album: e.al || "",
            altAlbum: typeof e.aal === "string" ? e.aal : "",
            year: e.y || 0,
            date: e.rd || "",
            trackCount: e.tc || 0,
            single: e.at === "single",
            lyrics: typeof e.ly === "string" ? e.ly : ""
          };
          allTracksUnique.push(track);
          for (let idx = 0; idx < e.a.length; idx++) {
            const a = e.a[idx];
            const bucket = byArtist.get(a);
            if (bucket) bucket.push(track);
            else byArtist.set(a, [track]);
            const written = e.A.find((w) => normArtist(w) === a);
            if (written) {
              let dc = displayCounts.get(a);
              if (!dc) displayCounts.set(a, dc = /* @__PURE__ */ new Map());
              dc.set(written, (dc.get(written) || 0) + 1);
            }
          }
        }
      }
      for (const [normName, tracks] of byArtist) {
        if (GENERIC_ALBUM_ARTISTS.has(normName)) continue;
        const ownTracks = tracks.filter((t) => t.albumType !== "compilation" && (t.primaryArtist === normName || t.albumArtists.length > 0 && t.albumArtists.includes(normName)));
        if (!ownTracks.length) continue;
        const dc = displayCounts.get(normName);
        let displayName = ownTracks[0].artists.find((w) => normArtist(w) === normName) || ownTracks[0].artists[0];
        if (dc) {
          let bestCount = -1;
          for (const [name, c] of dc) {
            if (c > bestCount) {
              displayName = name;
              bestCount = c;
            }
          }
        }
        const sortedForCover = ownTracks.filter((t) => t.cover).sort((a, b) => (b.year || 0) - (a.year || 0) || (b.date || "").localeCompare(a.date || ""));
        artistCatalog.set(normName, {
          normName,
          displayName,
          cover: sortedForCover[0]?.cover || "",
          ownTracks
        });
      }
    }
    const toPatch = (e, masked) => {
      const patch = e.u ? { url: e.u } : {};
      if (e.u && e.d > 0) patch.durationSec = e.d;
      if (e.u && e.cv) patch.coverIfMissing = e.cv;
      if (masked && e.T) patch.title = e.T;
      if (e.u && e.al) patch.albumTitle = e.al;
      return patch;
    };
    const durationMatches = (e, d) => {
      if (d <= 0 || e.d <= 0) return true;
      if (Math.abs(e.d - d) <= DURATION_TOLERANCE) return true;
      return Array.isArray(e.ds) && e.ds.some((alt) => alt > 0 && Math.abs(alt - d) <= DURATION_TOLERANCE);
    };
    const acceptor = (artist, duration) => {
      const d = duration > 0 && duration <= STUB_SECONDS ? 0 : duration;
      const haystack = ` ${normArtist(artist)} `;
      return (e) => durationMatches(e, d) && e.a.some((a) => haystack.includes(` ${a} `));
    };
    function find(title, artist, duration) {
      const accepts = acceptor(artist, duration);
      const pattern = maskPattern(title);
      let namesOnly = null;
      if (pattern) {
        all ??= [...byTitle.values()].flat();
        for (const e of all) {
          if (!pattern.test(e.t) || !accepts(e)) continue;
          if (e.u) return toPatch(e, true);
          namesOnly ??= e;
        }
      }
      const list = byTitle.get(normTitle(title));
      if (list) {
        for (const e of list) {
          if (!accepts(e)) continue;
          if (e.u) return toPatch(e, Boolean(e.rn));
          if (e.rn) namesOnly ??= e;
        }
      }
      return namesOnly ? toPatch(namesOnly, true) : null;
    }
    return {
      get size() {
        return byTitle.size;
      },
      /** Diagnostics: the list entries that share the title but were not accepted (other artist or duration), or null. */
      explain(title) {
        const list = byTitle.get(normTitle(title));
        return list ? list.slice(0, 3).map((e) => ({ artists: e.a.slice(0, 4), durationSec: e.d })) : null;
      },
      /**
       * Tracks the list knows for an artist (normalised name, compared whole), one per audio file, with the names as written.
       * @returns {{title:string, artists:string[], durationSec:number, url:string, norm:string[]}[]}
       */
      forArtist(artist) {
        ensureArtists();
        return byArtist.get(normArtist(artist)) || [];
      },
      /** Map of normalized artist name -> { normName, displayName, cover, ownTracks } for artists that own tracks in the list. */
      allArtists() {
        ensureArtists();
        return artistCatalog;
      },
      /** Search own-catalog artists by query (with basic Russian-to-Latin / alias matching, e.g. «фейс» -> FACE). */
      searchArtists(query, limit = 5) {
        const variants = queryVariants(query);
        if (!variants.length) return [];
        ensureArtists();
        const scored = [];
        for (const info of artistCatalog.values()) {
          const name = info.normName;
          let score = 0;
          for (const v of variants) {
            if (name === v) score = Math.max(score, 100);
            else if (v.length >= 2 && name.startsWith(v)) score = Math.max(score, 70);
            else if (v.length >= 3 && ` ${name}`.includes(` ${v}`)) score = Math.max(score, 50);
          }
          if (score > 0) scored.push({ info, score, count: info.ownTracks.length });
        }
        scored.sort((a, b) => b.score - a.score || b.count - a.count);
        return scored.slice(0, limit).map((x) => x.info);
      },
      /** Search own-catalog tracks by title or artist query. */
      searchTracks(query, limit = 15) {
        const qt = normTitle(query);
        const variants = queryVariants(query);
        if (qt.length < 2 && !variants.length) return [];
        ensureArtists();
        const variantSet = new Set(variants);
        const matchedArtists = /* @__PURE__ */ new Map();
        for (const a of this.searchArtists(query, 5)) {
          matchedArtists.set(a.normName, variantSet.has(a.normName) ? 90 : 65);
        }
        const seenNorm = /* @__PURE__ */ new Set();
        const scored = [];
        for (const track of allTracksUnique) {
          if (track.albumType === "compilation") continue;
          let score = 0;
          if (qt && track.norm === qt) score = 100;
          else if (qt.length >= 2 && track.norm.startsWith(qt)) score = 75;
          else if (qt.length >= 3 && track.norm.includes(qt)) score = 55;
          const artistScore = matchedArtists.get(track.primaryArtist) || 0;
          if (artistScore > score) score = artistScore;
          if (!score) continue;
          const dedup = `${track.primaryArtist}\0${track.norm}`;
          if (seenNorm.has(dedup)) continue;
          seenNorm.add(dedup);
          scored.push({ track, score, year: track.year || 0 });
        }
        scored.sort((a, b) => b.score - a.score || b.year - a.year);
        return scored.slice(0, limit).map((x) => x.track);
      },
      /** Address of the lyrics file of a VK track (same rules as for the audio, the title may be masked), or null. */
      lyricsFor(title, artist, duration) {
        if (!byTitle.size || typeof title !== "string" || typeof artist !== "string") return null;
        const accepts = acceptor(artist, Number(duration) || 0);
        const pattern = maskPattern(title);
        if (pattern) {
          all ??= [...byTitle.values()].flat();
          for (const e of all) if (e.ly && pattern.test(e.t) && accepts(e)) return e.ly;
        }
        const list = byTitle.get(normTitle(title));
        if (list) {
          for (const e of list) if (e.ly && accepts(e)) return e.ly;
        }
        return null;
      },
      /** The real title of an album VK shows censored/renamed («О***** Круг», «Пока рэп не разлучит нас»), by the artist; null when unknown. */
      albumTitle(vkTitle, artist) {
        const haystack = ` ${normArtist(artist)} `;
        if (!renamedAlbums) {
          renamedAlbums = /* @__PURE__ */ new Map();
          const seen = /* @__PURE__ */ new Set();
          for (const list of byTitle.values()) {
            for (const e of list) {
              if (!e.al || !e.aal) continue;
              const normAlt = normTitle(e.aal);
              if (!normAlt) continue;
              const key = `${normAlt}\0${e.al}\0${e.a.join(",")}`;
              if (seen.has(key)) continue;
              seen.add(key);
              const bucket = renamedAlbums.get(normAlt);
              const item = { al: e.al, a: e.a };
              if (bucket) bucket.push(item);
              else renamedAlbums.set(normAlt, [item]);
            }
          }
        }
        if (renamedAlbums.size > 0) {
          const candidates = renamedAlbums.get(normTitle(vkTitle));
          if (candidates) {
            const hit2 = candidates.find((x) => x.a.some((a) => haystack.includes(` ${a} `)));
            if (hit2) return hit2.al;
          }
        }
        const pattern = maskPattern(vkTitle);
        if (!pattern) return null;
        if (!albums) {
          albums = [];
          const seen = /* @__PURE__ */ new Set();
          for (const list of byTitle.values()) {
            for (const e of list) {
              if (!e.al) continue;
              const key = `${e.al}\0${e.a.join(",")}`;
              if (seen.has(key)) continue;
              seen.add(key);
              albums.push({ al: e.al, norm: normTitle(e.al), a: e.a });
            }
          }
        }
        const hit = albums.find((x) => pattern.test(x.norm) && x.a.some((a) => haystack.includes(` ${a} `)));
        return hit ? hit.al : null;
      },
      /** @returns {{url:string, durationSec?:number, coverIfMissing?:string, title?:string, albumTitle?:string}|null} */
      match(title, artist, duration) {
        if (!byTitle.size || typeof title !== "string" || typeof artist !== "string") return null;
        const d = Number(duration) || 0;
        const memoKey = `${title}\0${artist}\0${d}`;
        if (memo.has(memoKey)) return memo.get(memoKey);
        const result = find(title, artist, d);
        if (memo.size >= 5e4) memo.clear();
        memo.set(memoKey, result);
        return result;
      }
    };
  }

  // src/core/insert.js
  var SYNTH_OWNER = -1999999999;
  var SYNTH_BASE = 9e8;
  var MAX_INSERT = 60;
  var MAX_INSERT_CATALOG = 40;
  var MIN_FULL_LIST = 12;
  function hash(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0) % 99999999;
  }
  var synthKey = (id) => `${SYNTH_OWNER}_${id}`;
  var synthId = (text) => SYNTH_BASE + hash(text);
  var mentionsSynthetic = (text) => typeof text === "string" && (text.includes("1999999999") || text.includes("fck_artist_"));
  function bodyToString(body) {
    if (typeof body === "string") return body;
    if (!body) return "";
    try {
      const tag = Object.prototype.toString.call(body);
      if (tag === "[object URLSearchParams]") return body.toString();
      if (typeof FormData === "function" && body instanceof FormData || tag === "[object FormData]") {
        const p = new URLSearchParams();
        for (const [k, v] of body.entries()) if (typeof v === "string") p.append(k, v);
        return p.toString();
      }
    } catch {
    }
    return "";
  }
  function requestParams(href, body) {
    const out = {};
    const add = (text2) => {
      try {
        for (const [k, v] of new URLSearchParams(text2)) if (!(k in out)) out[k] = v;
      } catch {
      }
    };
    const text = bodyToString(body);
    if (text) add(text);
    const q = typeof href === "string" ? href.indexOf("?") : -1;
    if (q !== -1) add(href.slice(q + 1));
    return out;
  }
  function buildTrack(entry, artistRef, now = Date.now(), albumInfo = null) {
    const id = synthId(entry.url);
    const artist = entry.artists.join(", ");
    const cover = entry.cover || albumInfo?.cover || "";
    const albumId = albumInfo?.id ?? synthId(`album:${normArtist(entry.artists?.[0] || "")}|${normTitle(entry.album || entry.title)}`);
    const albumTitle = albumInfo?.title || entry.album || entry.title;
    const albumAccessKey = albumInfo?.access_key || "fck";
    return {
      artist,
      id,
      owner_id: SYNTH_OWNER,
      title: entry.title,
      duration: entry.durationSec > 0 ? entry.durationSec : 0,
      access_key: "",
      is_explicit: false,
      is_focus_track: false,
      is_licensed: true,
      track_code: "",
      url: entry.url,
      audio_streams: [{ type: "mp3", url: entry.url, fallback_url: entry.url }],
      date: Math.floor(now / 1e3),
      has_lyrics: true,
      like: false,
      track_id: id,
      ads: { content_id: `${SYNTH_OWNER}_${id}`, duration: String(entry.durationSec > 0 ? entry.durationSec : 0), account_age_type: "3", puid22: "1" },
      short_videos_allowed: true,
      stories_allowed: true,
      release_audio_id: `${SYNTH_OWNER}_${id}`,
      file_id: "",
      main_artists: artistRef ? [artistRef] : [],
      is_official: true,
      main_color: "",
      permissions: { edit: false },
      album: {
        id: albumId,
        owner_id: SYNTH_OWNER,
        title: albumTitle,
        access_key: albumAccessKey,
        main_color: "",
        ...cover ? { thumb: coverObject(cover) } : {}
      },
      ...cover ? { thumb: coverObject(cover) } : {}
    };
  }
  function dominantArtist(items) {
    const counts = /* @__PURE__ */ new Map();
    const refs = /* @__PURE__ */ new Map();
    for (const it of items) {
      if (!it || typeof it !== "object" || it.owner_id === SYNTH_OWNER) continue;
      const list = Array.isArray(it.main_artists) && it.main_artists.length ? it.main_artists.filter((a) => a && typeof a.name === "string") : [];
      const who = list.length ? list : typeof it.artist === "string" ? [{ name: it.artist }] : [];
      for (const a of who) {
        const n = normArtist(a.name);
        if (!n) continue;
        counts.set(n, (counts.get(n) || 0) + 1);
        if (!refs.has(n) && a.id !== void 0) refs.set(n, a);
      }
    }
    let best = "";
    let bestCount = 0;
    for (const [n, c] of counts) if (c > bestCount) [best, bestCount] = [n, c];
    return best ? { name: best, ref: refs.get(best) || null } : null;
  }
  function isOwnTrack(entry, artistName) {
    const primary = entry.primaryArtist || normArtist(entry.artists?.[0]);
    if (primary === artistName) return true;
    return Array.isArray(entry.albumArtists) && entry.albumArtists.includes(artistName);
  }
  var HAS_CYRILLIC = /[а-яё]/i;
  function looksLikeWrongArtist(vkTitles, listEntries) {
    const realVk = (Array.isArray(vkTitles) ? vkTitles : []).filter((t) => typeof t === "string" && t.trim());
    const vkNorms = new Set(realVk.map(normTitle).filter(Boolean));
    if (vkNorms.size < 4) return false;
    const listRaw = [];
    const listNorms = /* @__PURE__ */ new Set();
    for (const e of Array.isArray(listEntries) ? listEntries : []) {
      if (!e || typeof e !== "object") continue;
      if (typeof e.title === "string" && e.title.trim()) {
        listRaw.push(e.title);
        const nt = e.norm || normTitle(e.title);
        if (nt) listNorms.add(nt);
      }
      if (typeof e.album === "string" && e.album.trim()) {
        const na = normTitle(e.album);
        if (na) listNorms.add(na);
      }
    }
    if (listNorms.size < 3) return false;
    for (const n of vkNorms) if (listNorms.has(n)) return false;
    const vkCyr = realVk.filter((t) => HAS_CYRILLIC.test(t)).length / realVk.length;
    const listCyr = listRaw.length ? listRaw.filter((t) => HAS_CYRILLIC.test(t)).length / listRaw.length : 0;
    if (listCyr >= 0.4 && vkCyr === 0) return true;
    if (listCyr === 0 && vkCyr >= 0.6) return true;
    return false;
  }
  function missingTracks(names, artist, shown, limit, mark = false, saved = null) {
    const present = new Set(shown.map((it) => normTitle(it && it.title)));
    const out = [];
    const known = names.forArtist(artist.name).filter((entry) => isOwnTrack(entry, artist.name));
    for (const entry of known) {
      if (out.length >= limit) break;
      if (present.has(entry.norm) || present.has(normTitle(entry.title))) continue;
      const track = buildTrack(entry, artist.ref);
      if (mark) track.title = marked(track.title);
      if (saved?.has(track.id)) track.like = true;
      if (out.some((t) => t.id === track.id)) continue;
      present.add(entry.norm);
      out.push(track);
    }
    return { tracks: out, known: known.length };
  }
  function insertIntoArtistList(root, names, registry, request = {}, info = {}) {
    const response = root && typeof root === "object" ? root.response : null;
    const items = response && Array.isArray(response.items) ? response.items : null;
    if (!items || !items.length || !names || typeof names.forArtist !== "function") return info.reason = "\u043D\u0435\u0442 items", 0;
    if (Number(request.offset) > 0) return info.reason = "\u043D\u0435 \u043F\u0435\u0440\u0432\u0430\u044F \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u0430", 0;
    const artist = dominantArtist(items);
    if (!artist) return info.reason = "\u0430\u0440\u0442\u0438\u0441\u0442 \u043D\u0435 \u043E\u043F\u0440\u0435\u0434\u0435\u043B\u0451\u043D", 0;
    const ownEntries = names.forArtist(artist.name).filter((entry) => isOwnTrack(entry, artist.name));
    const vkTitles = items.filter((it) => it && it.owner_id !== SYNTH_OWNER).map((it) => it.title);
    if (looksLikeWrongArtist(vkTitles, ownEntries)) return info.reason = `\u0447\u0443\u0436\u043E\u0439 \u0442\u0451\u0437\u043A\u0430 \xAB${artist.name}\xBB`, 0;
    const { tracks, known } = missingTracks(names, artist, items, MAX_INSERT, info.mark === true, info.saved);
    if (!tracks.length) return info.reason = `\u0432 \u0441\u043F\u0438\u0441\u043A\u0435 \u0442\u0440\u0435\u043A\u043E\u0432 \u0430\u0440\u0442\u0438\u0441\u0442\u0430 \xAB${artist.name}\xBB: ${known}, \u0432\u0441\u0435 \u0443\u0436\u0435 \u0435\u0441\u0442\u044C \u0432 \u0412\u041A`, 0;
    for (const t of tracks) {
      items.push(t);
      registry.set(synthKey(t.id), t);
    }
    if (typeof response.count === "number") response.count += tracks.length;
    return tracks.length;
  }
  function insertIntoCatalog(root, names, registry, request = {}, info = {}) {
    const response = root && typeof root === "object" ? root.response : null;
    if (!response || typeof response !== "object" || !names || typeof names.forArtist !== "function") return info.reason = "\u043D\u0435\u0442 response", 0;
    const audios = Array.isArray(response.audios) ? response.audios : null;
    const sections = response.catalog && Array.isArray(response.catalog.sections) ? response.catalog.sections : [];
    const blocks = sections.flatMap((s) => s && Array.isArray(s.blocks) ? s.blocks : []);
    const lists = blocks.filter((b) => b && typeof b === "object" && Array.isArray(b.audios_ids) && b.audios_ids.length && b.audios_ids.every((x) => typeof x === "string"));
    if (!audios) return info.reason = "\u043D\u0435\u0442 audios", 0;
    if (!lists.length) return info.reason = "\u043D\u0435\u0442 \u0431\u043B\u043E\u043A\u043E\u0432 \u0441 audios_ids", 0;
    if (request.start_from) return info.reason = "\u043D\u0435 \u043F\u0435\u0440\u0432\u0430\u044F \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u0430", 0;
    const target = lists.reduce((a, b) => b.audios_ids.length > a.audios_ids.length ? b : a);
    if (target.audios_ids.length < MIN_FULL_LIST) return info.reason = `\u0441\u0430\u043C\u044B\u0439 \u0434\u043B\u0438\u043D\u043D\u044B\u0439 \u0441\u043F\u0438\u0441\u043E\u043A ${target.audios_ids.length} < ${MIN_FULL_LIST}`, 0;
    const byKey = /* @__PURE__ */ new Map();
    for (const o of audios) if (o && typeof o === "object") byKey.set(`${o.owner_id}_${o.id}`, o);
    let format = "";
    for (const s of target.audios_ids.slice(0, 8)) {
      const parts = s.split("_");
      const o = parts.length >= 2 ? byKey.get(`${parts[0]}_${parts[1]}`) : null;
      if (!o) continue;
      if (parts.length === 2) format = "2";
      else if (parts.length === 3 && parts[2] === String(o.access_key)) format = "3";
      else return info.reason = "\u0444\u043E\u0440\u043C\u0430\u0442 id \u043D\u0435 \u0440\u0430\u0441\u043F\u043E\u0437\u043D\u0430\u043D", 0;
      break;
    }
    if (!format) return info.reason = "\u0444\u043E\u0440\u043C\u0430\u0442 id \u043D\u0435 \u0440\u0430\u0441\u043F\u043E\u0437\u043D\u0430\u043D", 0;
    const artist = dominantArtist(audios);
    if (!artist) return info.reason = "\u0430\u0440\u0442\u0438\u0441\u0442 \u043D\u0435 \u043E\u043F\u0440\u0435\u0434\u0435\u043B\u0451\u043D", 0;
    const ownEntries = names.forArtist(artist.name).filter((entry) => isOwnTrack(entry, artist.name));
    const playlists = Array.isArray(response.playlists) ? response.playlists : [];
    const vkTitles = [...audios, ...playlists].filter((it) => it && it.owner_id !== SYNTH_OWNER).map((it) => it.title);
    if (looksLikeWrongArtist(vkTitles, ownEntries)) return info.reason = `\u0447\u0443\u0436\u043E\u0439 \u0442\u0451\u0437\u043A\u0430 \xAB${artist.name}\xBB`, 0;
    const { tracks, known } = missingTracks(names, artist, audios, MAX_INSERT_CATALOG, info.mark === true, info.saved);
    if (!tracks.length) return info.reason = `\u0432 \u0441\u043F\u0438\u0441\u043A\u0435 \u0442\u0440\u0435\u043A\u043E\u0432 \u0430\u0440\u0442\u0438\u0441\u0442\u0430 \xAB${artist.name}\xBB: ${known}, \u0432\u0441\u0435 \u0443\u0436\u0435 \u0435\u0441\u0442\u044C \u0432 \u0412\u041A`, 0;
    for (const t of tracks) {
      if (format === "3") t.access_key = "fck";
      audios.push(t);
      target.audios_ids.push(format === "3" ? `${t.owner_id}_${t.id}_${t.access_key}` : `${t.owner_id}_${t.id}`);
      registry.set(synthKey(t.id), t);
    }
    return tracks.length;
  }

  // src/core/library.js
  var SAVED_LS_KEY = "fckcensor_vk_saved_v1";
  var MAX_SAVED_TRACKS = 2e3;
  var SYNTH_ID_MIN = 9e8;
  var SYNTH_ID_MAX = 999999999;
  var MY_MUSIC_TITLE = /^(?:мои треки|моя музыка|мои аудиозаписи|аудиозаписи|треки|my music|my tracks|tracks)$/i;
  var NON_MY_MUSIC_SECTION = /плейлист|playlist|обзор|радио|обновления|рекоменд|микс|новинки|чарт|подборк|поиск|артист|альбом/i;
  var NON_MY_MUSIC_URL = /\/(?:playlist|album|artist|search|recoms|explore|updates)\b/i;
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
    const seen = /* @__PURE__ */ new Set();
    const tracks = [];
    for (const item of list) {
      if (tracks.length >= MAX_SAVED_TRACKS) break;
      const clean = sanitizeSavedTrack(item);
      if (!clean || seen.has(clean.id)) continue;
      seen.add(clean.id);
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
  function savedRecordFromTrack(track, now = Date.now()) {
    if (!track || typeof track !== "object") return null;
    const cover = typeof track.thumb?.photo_600 === "string" && track.thumb.photo_600 || typeof track.album?.thumb?.photo_600 === "string" && track.album.thumb.photo_600 || "";
    return sanitizeSavedTrack({
      id: track.id,
      title: track.title,
      artist: track.artist,
      duration: track.duration,
      url: track.url,
      cover,
      album: typeof track.album?.title === "string" ? track.album.title : "",
      main_artists: track.main_artists,
      addedAt: now
    });
  }
  function buildSavedAudioObject(record, ownerId, { mark = false, accessKey = "", like = true } = {}) {
    const owner = Number.isInteger(Number(ownerId)) && Number(ownerId) !== 0 ? Number(ownerId) : SYNTH_OWNER;
    const title = mark ? marked(record.title) : record.title;
    const albumId = synthId(`saved_album:${record.id}`);
    const album = {
      id: albumId,
      owner_id: owner,
      title: record.album || record.title,
      access_key: "fck",
      main_color: "",
      ...record.cover ? { thumb: coverObject(record.cover) } : {}
    };
    return {
      artist: record.artist,
      id: record.id,
      owner_id: owner,
      title,
      duration: record.duration > 0 ? record.duration : 0,
      access_key: accessKey,
      is_explicit: false,
      is_focus_track: false,
      is_licensed: true,
      track_code: "",
      url: record.url,
      audio_streams: [{ type: "mp3", url: record.url, fallback_url: record.url }],
      date: Math.floor((record.addedAt || Date.now()) / 1e3),
      has_lyrics: true,
      like: Boolean(like),
      track_id: record.id,
      ads: { content_id: `${owner}_${record.id}`, duration: String(record.duration || 0), account_age_type: "3", puid22: "1" },
      short_videos_allowed: true,
      stories_allowed: true,
      release_audio_id: `${SYNTH_OWNER}_${record.id}`,
      file_id: "",
      main_artists: Array.isArray(record.main_artists) ? record.main_artists : [],
      is_official: true,
      main_color: "",
      permissions: { edit: false },
      album,
      ...record.cover ? { thumb: coverObject(record.cover) } : {}
    };
  }
  function ownerFromBlockIds(ids, userId) {
    const counts = /* @__PURE__ */ new Map();
    for (const s of ids) {
      if (typeof s !== "string") continue;
      const oid = Number(s.split("_")[0]);
      if (!Number.isInteger(oid) || oid <= 0) continue;
      if (userId > 0 && oid !== userId) continue;
      counts.set(oid, (counts.get(oid) || 0) + 1);
    }
    let best = 0;
    let bestCount = 0;
    for (const [oid, c] of counts) {
      if (c > bestCount) {
        best = oid;
        bestCount = c;
      }
    }
    return best;
  }
  function inferOwner(response, params, userId) {
    if (userId > 0) return userId;
    const pOwner = Number(params?.owner_id);
    if (Number.isInteger(pOwner) && pOwner > 0) return pOwner;
    if (Array.isArray(response.audios)) {
      const hit = response.audios.find((a) => a && Number(a.owner_id) > 0 && !isSynthTrackId(a.id));
      if (hit) return Number(hit.owner_id);
    }
    if (Array.isArray(response.items)) {
      const hit = response.items.find((a) => a && Number(a.owner_id) > 0 && !isSynthTrackId(a.id));
      if (hit) return Number(hit.owner_id);
    }
    return 0;
  }
  function insertIntoMyMusic(root, savedTracks, { userId = 0, params = {}, mark = false, onTrack, onCover, onOwner } = {}) {
    if (!root || typeof root !== "object" || !Array.isArray(savedTracks) || !savedTracks.length) return 0;
    const response = root.response;
    if (!response || typeof response !== "object") return 0;
    if (Array.isArray(response.items)) {
      if (Number(params.offset) > 0) return 0;
      if (params.playlist_id !== void 0 && params.playlist_id !== "" && Number(params.playlist_id) !== -1) return 0;
      if (params.album_id !== void 0 && params.album_id !== "" && Number(params.album_id) !== -1) return 0;
      if (params.audio_ids) return 0;
      const pOwner = Number(params.owner_id) || 0;
      if (userId > 0 && pOwner > 0 && pOwner !== userId) return 0;
      const owner = inferOwner(response, params, userId);
      if (owner <= 0) return 0;
      onOwner?.(owner);
      const present = new Set(response.items.map((x) => x && Number.isInteger(Number(x.id)) ? Number(x.id) : 0));
      const toAdd = [];
      for (const rec of savedTracks) {
        if (present.has(rec.id)) continue;
        present.add(rec.id);
        const obj = buildSavedAudioObject(rec, owner, { mark });
        toAdd.push(obj);
        onTrack?.(obj);
        if (rec.cover) onCover?.(rec.cover);
      }
      if (!toAdd.length) return 0;
      response.items.unshift(...toAdd);
      if (typeof response.count === "number") response.count += toAdd.length;
      return toAdd.length;
    }
    const sections = [
      ...Array.isArray(response.catalog?.sections) ? response.catalog.sections : [],
      ...response.section && typeof response.section === "object" ? [response.section] : []
    ];
    if (sections.length && Array.isArray(response.audios)) {
      if (params.start_from) return 0;
      if (typeof params.url === "string" && NON_MY_MUSIC_URL.test(params.url)) return 0;
      const pOwner = Number(params.owner_id) || 0;
      if (userId > 0 && pOwner > 0 && pOwner !== userId) return 0;
      const owner = inferOwner(response, params, userId);
      if (owner <= 0) return 0;
      onOwner?.(owner);
      const targetBlocks = [];
      for (const sec of sections) {
        if (typeof sec?.url === "string" && NON_MY_MUSIC_URL.test(sec.url)) continue;
        const blocks = Array.isArray(sec?.blocks) ? sec.blocks : [];
        const secTitle = typeof sec?.title === "string" ? sec.title : "";
        if (secTitle && NON_MY_MUSIC_SECTION.test(secTitle)) continue;
        let heading = "";
        for (const b of blocks) {
          if (!b || typeof b !== "object") continue;
          if (b.data_type === "none" && b.layout?.name === "separator") {
            heading = "";
            continue;
          }
          const ownTitle = [b.title, b.layout?.title].find((t) => typeof t === "string" && t) || "";
          if (!Array.isArray(b.audios_ids)) {
            if (ownTitle) heading = ownTitle;
            continue;
          }
          if (b.data_type && b.data_type !== "music_audios") {
            heading = "";
            continue;
          }
          const blockLabel = (ownTitle || heading).trim();
          heading = "";
          if (blockLabel && !MY_MUSIC_TITLE.test(blockLabel)) continue;
          const label = blockLabel || secTitle;
          const ids = b.audios_ids;
          if (ids.length > 0) {
            const ownedCount = ids.filter((s) => typeof s === "string" && s.startsWith(`${owner}_`)).length;
            const blockOwner = Number(b.layout?.owner_id) || 0;
            const matchOwner = blockOwner === 0 || blockOwner === owner;
            if (matchOwner && ownedCount > 0 && ownedCount * 2 >= ids.length) {
              targetBlocks.push(b);
            } else if (matchOwner && ownerFromBlockIds(ids, owner) === owner && MY_MUSIC_TITLE.test(label) && ownedCount > 0) {
              targetBlocks.push(b);
            }
          } else if (Number(b.layout?.owner_id) === owner || MY_MUSIC_TITLE.test(label) && (!b.layout?.owner_id || Number(b.layout.owner_id) === owner)) {
            targetBlocks.push(b);
          }
        }
      }
      if (!targetBlocks.length) return 0;
      const audioById = /* @__PURE__ */ new Map();
      for (const a of response.audios) {
        if (a && Number.isInteger(Number(a.id))) audioById.set(Number(a.id), a);
      }
      let inserted = 0;
      for (const b of targetBlocks) {
        const ids = b.audios_ids;
        const sample = ids.find((s) => typeof s === "string" && s.startsWith(`${owner}_`));
        const format = sample && sample.split("_").length >= 3 ? "3" : "2";
        const presentIds = new Set(
          ids.map((s) => typeof s === "string" ? Number(s.split("_")[1]) : 0).filter((n) => Number.isInteger(n) && n > 0)
        );
        const prependIds = [];
        for (const rec of savedTracks) {
          if (presentIds.has(rec.id)) continue;
          presentIds.add(rec.id);
          const accessKey = format === "3" ? "fck" : "";
          if (!audioById.has(rec.id)) {
            const obj = buildSavedAudioObject(rec, owner, { mark, accessKey });
            response.audios.unshift(obj);
            audioById.set(rec.id, obj);
            onTrack?.(obj);
            if (rec.cover) onCover?.(rec.cover);
          }
          prependIds.push(format === "3" ? `${owner}_${rec.id}_${accessKey}` : `${owner}_${rec.id}`);
        }
        if (prependIds.length) {
          ids.unshift(...prependIds);
          inserted += prependIds.length;
        }
      }
      return inserted;
    }
    if (Array.isArray(response.audios) && userId > 0) {
      const src = String(params.source || "").toLowerCase();
      if (/^(?:artist|album|search|recoms|feed|wall|post|message|chat)$/i.test(src)) return 0;
      const eid = String(params.entity_id || "").trim();
      if (!eid) return 0;
      const parts = eid.split("_");
      const eidOwner = Number(parts[0]);
      const eidPl = parts.length >= 2 && parts[1] !== "" ? Number(parts[1]) : null;
      const isMyLibrary = eidOwner === userId && (eidPl === null || eidPl === -1);
      if (!isMyLibrary) return 0;
      const present = new Set(
        response.audios.map((a) => typeof a?.audio_id === "string" ? Number(a.audio_id.split("_")[1]) : 0).filter((n) => Number.isInteger(n) && n > 0)
      );
      const sample = response.audios.find((a) => typeof a?.audio_id === "string" && a.audio_id.startsWith(`${userId}_`))?.audio_id || "";
      const format = sample && sample.split("_").length >= 3 ? "3" : "2";
      const prepend = [];
      for (const rec of savedTracks) {
        if (present.has(rec.id)) continue;
        present.add(rec.id);
        prepend.push({ audio_id: format === "3" ? `${userId}_${rec.id}_fck` : `${userId}_${rec.id}`, track_code: "" });
      }
      if (!prepend.length) return 0;
      response.audios.unshift(...prepend);
      return prepend.length;
    }
    return 0;
  }

  // src/core/releases.js
  var MAX_RELEASES = 30;
  var MEMORY_LIMIT = 4e3;
  var SINGLES = /сингл|single|(^|\W)ep($|\W)/i;
  var NOT_SINGLES = /альбом|album|плейлист|playlist|сборник/i;
  var ALBUMS = /альбом|album/i;
  var GENERIC_ALBUM_ARTISTS2 = /* @__PURE__ */ new Set(["various artists", "\u0441\u0431\u043E\u0440\u043D\u0438\u043A", "va", "various"]);
  var DROP = ["original", "followed", "year", "thumbs", "main_color", "subtitle", "meta", "audios", "featured_artists", "exclusive", "badge", "card_subtitle", "restriction", "restrictions", "content_restricted"];
  function isOwnRelease(entry, artistName) {
    if (entry.albumType === "compilation") return false;
    if (Array.isArray(entry.albumArtists) && entry.albumArtists.length) {
      if (entry.albumArtists.every((a) => GENERIC_ALBUM_ARTISTS2.has(a))) return false;
      return entry.albumArtists.includes(artistName);
    }
    return (entry.primaryArtist || normArtist(entry.artists?.[0])) === artistName;
  }
  var createSeen = () => ({ releases: /* @__PURE__ */ new Set(), masked: [], tracks: [] });
  function noteTrack(seen, title, artist) {
    if (typeof title !== "string" || typeof artist !== "string") return;
    seen.tracks.push([normTitle(title), ` ${normArtist(artist)} `]);
    if (seen.tracks.length > MEMORY_LIMIT) seen.tracks.splice(0, 500);
  }
  function noteRelease(seen, title) {
    if (typeof title !== "string" || !title) return;
    const norm = normTitle(title);
    if (norm && seen.releases.size < MEMORY_LIMIT) seen.releases.add(norm);
    const pattern = maskPattern(title);
    if (pattern && seen.masked.length < 500 && !seen.masked.some((p) => p.source === pattern.source)) seen.masked.push(pattern);
  }
  var hasRelease = (seen, norm) => seen.releases.has(norm) || seen.masked.some((p) => p.test(norm));
  var idOf = (s) => {
    const [owner, id] = String(s).split("_");
    return `${owner}_${id}`;
  };
  function blocksOf(response) {
    const sections = [...Array.isArray(response.catalog?.sections) ? response.catalog.sections : [], ...response.section ? [response.section] : []];
    const blocks = [...sections.flatMap((s) => s && Array.isArray(s.blocks) ? s.blocks : []), ...response.block ? [response.block] : []];
    let heading = "";
    let headingHasMore = false;
    const out = [];
    for (const b of blocks) {
      if (!b || typeof b !== "object") continue;
      const own = [b.title, b.layout?.title].find((t) => typeof t === "string" && t) || "";
      if (Array.isArray(b.playlists_ids)) {
        const hasMore = Boolean(b.next_from || Array.isArray(b.actions) && b.actions.length || headingHasMore);
        out.push({ block: b, title: own || heading, hasMore });
        heading = "";
        headingHasMore = false;
      } else if (own) {
        heading = own;
        headingHasMore = Array.isArray(b.actions) && b.actions.length > 0;
      }
    }
    for (const s of sections) {
      const title = typeof s?.title === "string" ? s.title : "";
      const crumbs = Array.isArray(s?.breadcrumbs) ? s.breadcrumbs : [];
      const name = title || crumbs[crumbs.length - 1]?.label || "";
      for (const row of out) if (!row.title && Array.isArray(s.blocks) && s.blocks.includes(row.block)) row.title = String(name);
    }
    return out;
  }
  function card(template, group, artist, id, accessKey, mark, now) {
    const p = JSON.parse(JSON.stringify(template));
    for (const k of DROP) delete p[k];
    Object.assign(p, {
      id,
      owner_id: SYNTH_OWNER,
      title: mark ? marked(group.title) : group.title,
      description: "",
      count: group.tracks.length,
      followers: 0,
      plays: 0,
      create_time: group.date || group.year ? Math.floor((Date.parse(group.date || `${group.year}-01-01`) || now) / 1e3) : 0,
      update_time: Math.floor(now / 1e3),
      genres: [],
      is_following: false,
      is_explicit: false,
      subtitle_badge: false,
      play_button: true,
      access_key: accessKey,
      track_code: "",
      main_artists: artist.ref ? [artist.ref] : [],
      album: { type: group.single ? "single" : "main_only", view: template.album?.view || "default" },
      main_color: "",
      permissions: { play: true, share: true, edit: false, follow: true, delete: false, boom_download: false, save_as_copy: false }
    });
    if (group.year) p.year = group.year;
    if (group.cover) p.photo = coverObject(group.cover);
    else delete p.photo;
    return p;
  }
  function groupArtistReleases(entries, artistName) {
    const groups = /* @__PURE__ */ new Map();
    for (const entry of Array.isArray(entries) ? entries : []) {
      if (!isOwnRelease(entry, artistName)) continue;
      const title = entry.album || entry.title;
      const key = normTitle(title);
      if (!key) continue;
      let group = groups.get(key);
      if (!group) groups.set(key, group = { key, title, cover: entry.cover, year: 0, date: "", trackCount: 0, markedSingle: false, single: true, altKeys: [], tracks: [] });
      if (!group.cover && entry.cover) group.cover = entry.cover;
      if (entry.altAlbum) {
        const ak = normTitle(entry.altAlbum);
        if (ak && ak !== group.key && !group.altKeys.includes(ak)) group.altKeys.push(ak);
      }
      if (group.tracks.some((t) => t.norm === entry.norm)) continue;
      group.tracks.push(entry);
      if (entry.year && (!group.year || entry.year < group.year)) group.year = entry.year;
      if (entry.date && (!group.date || entry.date < group.date)) group.date = entry.date;
      if (entry.trackCount > group.trackCount) group.trackCount = entry.trackCount;
      if (entry.albumType === "single" || entry.single) group.markedSingle = true;
    }
    for (const group of groups.values()) {
      const effectiveCount = Math.max(group.trackCount, group.tracks.length);
      const isKnownAlbum = effectiveCount >= 5;
      const isKnownEpOrSingle = group.markedSingle || group.trackCount > 0 && effectiveCount <= 4;
      if (!isKnownEpOrSingle && (group.year || group.date) && (isKnownAlbum || group.tracks.length >= 2)) group.single = false;
      delete group.markedSingle;
    }
    return groups;
  }
  function insertReleases(root, names, seen, tracks, lists, info = {}) {
    const response = root && typeof root === "object" ? root.response : null;
    if (!response || typeof response !== "object" || !names || typeof names.forArtist !== "function") return info.reason = "\u043D\u0435\u0442 response", 0;
    const playlists = Array.isArray(response.playlists) ? response.playlists.filter((p) => p && typeof p === "object") : [];
    for (const p of playlists) if (p.owner_id !== SYNTH_OWNER) noteRelease(seen, p.title);
    const rows = blocksOf(response).filter((r) => r.block.playlists_ids.length && r.block.playlists_ids.every((x) => typeof x === "string"));
    if (!playlists.length || !rows.length) return info.reason = "\u043D\u0435\u0442 \u0431\u043B\u043E\u043A\u043E\u0432 \u0441 \u0440\u0435\u043B\u0438\u0437\u0430\u043C\u0438", 0;
    if (info.params?.start_from) return info.reason = "\u043D\u0435 \u043F\u0435\u0440\u0432\u0430\u044F \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u0430", 0;
    const byId = new Map(playlists.map((p) => [`${p.owner_id}_${p.id}`, p]));
    const cardsOf = (row) => row.block.playlists_ids.map((s) => byId.get(idOf(s))).filter(Boolean);
    const artist = dominantArtist(rows.flatMap(cardsOf));
    if (!artist) return info.reason = "\u0430\u0440\u0442\u0438\u0441\u0442 \u043D\u0435 \u043E\u043F\u0440\u0435\u0434\u0435\u043B\u0451\u043D", 0;
    const byArtist = (p) => Array.isArray(p.main_artists) && p.main_artists.some((a) => a && normArtist(a.name) === artist.name);
    const own = rows.filter((row) => {
      const mine = cardsOf(row).filter(byArtist).length;
      return mine >= (info.minOwn || 1) && mine * 2 > row.block.playlists_ids.length;
    });
    const byLength = (a, b) => b.block.playlists_ids.length - a.block.playlists_ids.length;
    const singles = own.find((r) => SINGLES.test(r.title)) ?? own.filter((r) => !NOT_SINGLES.test(r.title)).sort(byLength)[0];
    const albums = own.find((r) => ALBUMS.test(r.title) && r !== singles);
    if (!singles && !albums) return info.reason = "\u043D\u0435\u0442 \u043F\u043E\u0434\u0445\u043E\u0434\u044F\u0449\u0435\u0433\u043E \u0431\u043B\u043E\u043A\u0430 \u0440\u0435\u043B\u0438\u0437\u043E\u0432 \u044D\u0442\u043E\u0433\u043E \u0430\u0440\u0442\u0438\u0441\u0442\u0430", 0;
    const dedicatedSingles = Boolean(singles && SINGLES.test(singles.title));
    const artistEntries = names.forArtist(artist.name);
    const ownEntries = artistEntries.filter((entry) => isOwnRelease(entry, artist.name));
    const realAudios = Array.isArray(response.audios) ? response.audios.filter((a) => a && a.owner_id !== SYNTH_OWNER) : [];
    const vkTitles = [...playlists.filter((p) => p.owner_id !== SYNTH_OWNER), ...realAudios].map((x) => x.title);
    if (looksLikeWrongArtist(vkTitles, ownEntries)) return info.reason = `\u0447\u0443\u0436\u043E\u0439 \u0442\u0451\u0437\u043A\u0430 \xAB${artist.name}\xBB`, 0;
    const groups = groupArtistReleases(artistEntries, artist.name);
    const missing = [...groups.values()].filter((g) => !hasRelease(seen, g.key) && !(g.altKeys && g.altKeys.some((k) => hasRelease(seen, k))));
    if (!missing.length) return info.reason = `\u0430\u043B\u044C\u0431\u043E\u043C\u044B \u0430\u0440\u0442\u0438\u0441\u0442\u0430 \xAB${artist.name}\xBB \u0438\u0437 \u0441\u043F\u0438\u0441\u043A\u0430: ${groups.size}, \u0432\u0441\u0435 \u0443\u0436\u0435 \u0435\u0441\u0442\u044C \u0432 \u0412\u041A`, 0;
    missing.sort((a, b) => (b.year || 0) - (a.year || 0) || (b.date || "").localeCompare(a.date || ""));
    const isTruncatedSlider = (row) => {
      if (!row || !/slider/i.test(String(row.block.layout?.name || ""))) return false;
      return Boolean(row.hasMore || row.block.playlists_ids.length >= 10);
    };
    const minYearFor = (row) => {
      if (!isTruncatedSlider(row)) return 0;
      let min = 0;
      for (const p of cardsOf(row)) {
        if (p.owner_id !== SYNTH_OWNER && p.year > 0 && (!min || p.year < min)) min = p.year;
      }
      return min;
    };
    const rowMinYear = /* @__PURE__ */ new Map();
    for (const r of [singles, albums]) if (r) rowMinYear.set(r, minYearFor(r));
    let count = 0;
    for (const group of missing.slice(0, MAX_RELEASES)) {
      const row = group.single ? singles : albums || (!dedicatedSingles ? singles : null);
      if (!row) continue;
      const minYear = rowMinYear.get(row) || 0;
      if (minYear > 0 && (!group.year || group.year < minYear)) continue;
      const template = cardsOf(row).find(byArtist);
      const sample = row.block.playlists_ids.find((s) => idOf(s) === `${template.owner_id}_${template.id}`) || "";
      const format = sample.split("_").length >= 3 ? 3 : 2;
      const id = synthId(`release:${artist.name}|${group.key}`);
      const key = synthKey(id);
      if (byId.has(key)) continue;
      const accessKey = format === 3 || template.access_key ? "fck" : "";
      const albumInfo = { id, title: group.title, cover: group.cover, access_key: accessKey || "fck" };
      const now = Date.now();
      const items = group.tracks.map((entry) => {
        const track = buildTrack(entry, artist.ref, now, albumInfo);
        if (info.mark) track.title = marked(track.title);
        tracks.set(synthKey(track.id), track);
        return track;
      });
      const playlist = card(template, group, artist, id, accessKey, info.mark, now);
      if (info.saved && group.tracks.length && group.tracks.every((e) => info.saved.has(synthId(e.url)))) {
        playlist.is_following = true;
        if (info.saved.userId > 0) playlist.followed = { owner_id: info.saved.userId, playlist_id: id };
      }
      lists.set(key, { playlist, tracks: items });
      response.playlists.push(playlist);
      byId.set(key, playlist);
      const ids = row.block.playlists_ids;
      ids.splice(placeFor(ids, byId, playlist), 0, format === 3 ? `${SYNTH_OWNER}_${id}_fck` : key);
      count++;
    }
    return count;
  }
  function placeFor(ids, byId, card2) {
    if (!card2.year) return ids.length;
    const at = ids.findIndex((s) => {
      const other = byId.get(idOf(s));
      if (!other) return false;
      if (!other.year) return other.owner_id === SYNTH_OWNER;
      return other.year < card2.year || other.year === card2.year && Number(other.create_time) < card2.create_time;
    });
    return at === -1 ? ids.length : at;
  }
  var IGNORED_REF_KEYS = /* @__PURE__ */ new Set(["ref", "prev_screen", "context", "from"]);
  function releaseAsked(href, params, lists) {
    if (!lists.size) return null;
    const texts = [String(href || "").split("?")[0]];
    for (const [k, v] of Object.entries(params || {})) {
      if (IGNORED_REF_KEYS.has(k)) continue;
      texts.push(String(v));
    }
    for (const text of texts) {
      for (const m of text.matchAll(/-1999999999_(\d{9})/g)) {
        const hit = lists.get(synthKey(Number(m[1])));
        if (hit) return hit;
      }
    }
    if (String(params?.owner_id) === String(SYNTH_OWNER)) {
      const hit = lists.get(synthKey(Number(params.playlist_id ?? params.album_id ?? params.id)));
      if (hit) return hit;
    }
    return null;
  }
  function completeRelease(url, params, lists, saved = null) {
    const hit = releaseAsked(url, params, lists);
    if (!hit) return null;
    const { playlist } = hit;
    const userId = Number(saved?.userId) || 0;
    const tracks = hit.tracks.map((t) => ({ ...t, like: Boolean(saved?.has(t.id)) }));
    const allSaved = Boolean(saved && hit.tracks.length && hit.tracks.every((t) => saved.has(t.id)));
    const outPlaylist = allSaved ? { ...playlist, is_following: true, ...userId > 0 ? { followed: { owner_id: userId, playlist_id: playlist.id } } : {} } : playlist;
    const path = String(url).split("?")[0];
    if (/audio\.getPlaylist(?:ById)?$|execute\.getPlaylist$/.test(path)) {
      if (params?.extra_fields === "0" || params?.extra_fields === "false") return { response: outPlaylist };
      const duration = tracks.reduce((sum, t) => sum + (Number(t.duration) || 0), 0);
      const artists = (Array.isArray(outPlaylist.main_artists) ? outPlaylist.main_artists : []).map((a) => ({ ...a, is_album_cover: false, photo: Array.isArray(a.photo) ? a.photo : [] }));
      return { response: { playlist: outPlaylist, artists, extra_recommendations_section_id: "", duration } };
    }
    if (/audio\.getIdsBySource$/.test(path)) return { response: { audios: tracks.map((t) => ({ audio_id: `${t.owner_id}_${t.id}`, track_code: "" })) } };
    if (/audio\.get$/.test(path)) return { response: { count: tracks.length, items: tracks } };
    if (/catalog\.(getAudio|getSection|getPlaylist|getAudioPlaylist)$/.test(path)) {
      const ids = tracks.map((t) => `${t.owner_id}_${t.id}`);
      const block = { id: "fckcensor_tracks", data_type: "music_audios", layout: { name: "list" }, audios_ids: ids };
      const section = { id: "fckcensor", title: outPlaylist.title, blocks: [block] };
      return { response: { catalog: { default_section: section.id, sections: [section] }, section, audios: tracks, playlists: [outPlaylist] } };
    }
    return null;
  }

  // src/core/artists.js
  var SYNTH_ARTIST_PREFIX = "fck_artist_";
  var VIRTUAL_ARTISTS = /* @__PURE__ */ new Set(["face"]);
  var VIRTUAL_ALIASES = {
    face: ["face", "\u0444\u0435\u0439\u0441"]
  };
  var SYNTH_ARTIST_RE = /fck_artist_(\d{9})/;
  var MAX_ARTIST_RELEASES = 40;
  var MAX_ARTIST_TRACKS = 80;
  var MAX_SEARCH_TRACKS = 15;
  var MAX_SEARCH_RELEASES = 6;
  var MY_TRACKS_RE = /^мои\b|my\s+(?:music|tracks|audios)/i;
  var SHOW_ALL_RE = /показать все|show all/i;
  var ARTIST_TARGET_KEYS = ["artist_id", "domain", "entity_id", "section_id", "url", "id"];
  var SUBPAGE_TARGET_KEYS = ["url", "section_id", "artist_id", "entity_id", "domain"];
  var synthArtistId = (normName) => `${SYNTH_ARTIST_PREFIX}${synthId("artist:" + normName)}`;
  function artistAsked(url, params) {
    const texts = [String(url || "").split("?")[0].split("#")[0]];
    if (params && typeof params === "object") {
      for (const k of ARTIST_TARGET_KEYS) {
        const v = params[k];
        if (typeof v === "string" || typeof v === "number") texts.push(String(v));
      }
    }
    for (const text of texts) {
      const m = SYNTH_ARTIST_RE.exec(text);
      if (m) return `${SYNTH_ARTIST_PREFIX}${m[1]}`;
    }
    return "";
  }
  function findSynthArtist(id, names) {
    if (!id || !names || typeof names.allArtists !== "function") return null;
    const map = names.allArtists();
    for (const normName of VIRTUAL_ARTISTS) {
      if (synthArtistId(normName) !== id) continue;
      return map.get(normName) || null;
    }
    return null;
  }
  function hiResCover(url) {
    if (typeof url !== "string" || !url) return "";
    if (/music-avatars\.music\.yandex\.net|avatars\.yandex\.net/i.test(url)) {
      return url.replace(/\/400x400(?:$|\?)/, "/1200x1200");
    }
    return url;
  }
  function buildArtistRef(artist) {
    const id = synthArtistId(artist.normName);
    const name = artist.normName === "face" ? "FACE" : artist.displayName;
    const photo = [];
    if (artist.cover) {
      photo.push({ url: artist.cover, width: 400, height: 400 });
      const big = hiResCover(artist.cover);
      if (big && big !== artist.cover) photo.push({ url: big, width: 1200, height: 1200 });
    }
    return {
      id,
      domain: id,
      name,
      is_album_cover: false,
      photo,
      is_followed: false,
      can_follow: false,
      bio: ""
    };
  }
  function buildSynthPlaylist(group, artistRef, id, mark, now) {
    const pl = {
      id,
      owner_id: SYNTH_OWNER,
      type: "album",
      title: mark ? marked(group.title) : group.title,
      description: "",
      count: group.tracks.length,
      followers: 0,
      plays: 0,
      create_time: group.date || group.year ? Math.floor((Date.parse(group.date || `${group.year}-01-01`) || now) / 1e3) : 0,
      update_time: Math.floor(now / 1e3),
      genres: [],
      is_following: false,
      is_explicit: false,
      subtitle_badge: false,
      play_button: true,
      access_key: "fck",
      track_code: "",
      main_artists: [artistRef],
      album: { type: group.single ? "single" : "main_only", view: "default" },
      main_color: "",
      permissions: { play: true, share: true, edit: false, follow: true, delete: false, boom_download: false, save_as_copy: false }
    };
    if (group.year) pl.year = group.year;
    if (group.cover) pl.photo = coverObject(group.cover);
    return pl;
  }
  function materializeArtist(artist, synthTracks, synthLists, { mark = false, maxReleases = MAX_ARTIST_RELEASES, maxTracks = MAX_ARTIST_TRACKS, saved = null } = {}) {
    const artistId = synthArtistId(artist.normName);
    const artistRef = buildArtistRef(artist);
    const groups = [...groupArtistReleases(artist.ownTracks, artist.normName).values()];
    groups.sort((a, b) => (b.year || 0) - (a.year || 0) || (b.date || "").localeCompare(a.date || ""));
    const now = Date.now();
    const savedUserId = Number(saved?.userId) || 0;
    const playlists = [];
    const allTracks = [];
    const seenTrackNorm = /* @__PURE__ */ new Set();
    for (const group of groups.slice(0, maxReleases)) {
      const plId = synthId(`release:${artist.normName}|${group.key}`);
      const plKey = synthKey(plId);
      const albumInfo = { id: plId, title: group.title, cover: group.cover, access_key: "fck" };
      const items = group.tracks.map((entry) => {
        const track = buildTrack(entry, artistRef, now, albumInfo);
        if (mark) track.title = marked(track.title);
        synthTracks.set(synthKey(track.id), track);
        const outTrack = saved?.has(track.id) ? { ...track, like: true } : track;
        if (allTracks.length < maxTracks && !seenTrackNorm.has(entry.norm)) {
          seenTrackNorm.add(entry.norm);
          allTracks.push(outTrack);
        }
        return outTrack;
      });
      const playlist = buildSynthPlaylist(group, artistRef, plId, mark, now);
      if (saved && items.length && items.every((t) => saved.has(t.id))) {
        playlist.is_following = true;
        if (savedUserId > 0) playlist.followed = { owner_id: savedUserId, playlist_id: plId };
      }
      synthLists.set(plKey, { playlist, tracks: items });
      playlists.push(playlist);
    }
    return { artistId, artistRef, tracks: allTracks, playlists };
  }
  function learnHeaderAction(root) {
    if (!root || typeof root !== "object") return null;
    const sections = [];
    const pushFrom = (res) => {
      if (!res || typeof res !== "object") return;
      if (Array.isArray(res.catalog?.sections)) sections.push(...res.catalog.sections);
      if (res.section && typeof res.section === "object") sections.push(res.section);
    };
    pushFrom(root.response);
    if (Array.isArray(root.responses)) {
      for (const r of root.responses) pushFrom(r?.body?.response);
    }
    let best = null;
    for (const sec of sections) {
      if (!sec || !Array.isArray(sec.blocks)) continue;
      for (const b of sec.blocks) {
        if (!b || typeof b !== "object") continue;
        if (typeof b.id === "string" && b.id.startsWith("fck_")) continue;
        if (b.data_type !== "none" || typeof b.layout?.name !== "string" || !/^header/i.test(b.layout.name)) continue;
        if (!Array.isArray(b.actions) || !b.actions.length) continue;
        for (const item of b.actions) {
          if (!item || typeof item !== "object") continue;
          const type = String(item.action?.type || "");
          const isNav = type === "open_section" || type === "open_url";
          const isShowAll = typeof item.title === "string" && SHOW_ALL_RE.test(item.title);
          if (!isNav && !isShowAll) continue;
          const score = (isShowAll ? 2 : 0) + (isNav ? 1 : 0);
          if (!best || score > best.score) {
            best = {
              layoutName: b.layout.name,
              item: JSON.parse(JSON.stringify(item)),
              score
            };
          }
        }
      }
    }
    return best;
  }
  function makeShowAllAction(template, { targetUrl, sectionId, count, refLayoutName, refDataType }) {
    if (template?.item && typeof template.item === "object") {
      const item = JSON.parse(JSON.stringify(template.item));
      item.title = "\u041F\u043E\u043A\u0430\u0437\u0430\u0442\u044C \u0432\u0441\u0435";
      item.section_id = sectionId;
      item.ref_items_count = count;
      item.ref_layout_name = refLayoutName;
      item.ref_data_type = refDataType;
      if (item.action && typeof item.action === "object") {
        item.action.url = targetUrl;
        if ("section_id" in item.action) item.action.section_id = sectionId;
        delete item.action.consume_reason;
      } else {
        item.action = { type: "open_section", target: "internal", url: targetUrl };
      }
      return item;
    }
    return {
      action: { type: "open_section", target: "internal", url: targetUrl },
      section_id: sectionId,
      title: "\u041F\u043E\u043A\u0430\u0437\u0430\u0442\u044C \u0432\u0441\u0435",
      ref_items_count: count,
      ref_layout_name: refLayoutName,
      ref_data_type: refDataType
    };
  }
  function headerBlock(id, title, action, headerAction) {
    const layoutName = headerAction?.layoutName || "header";
    const block = {
      id,
      data_type: "none",
      layout: { name: layoutName, title },
      title
    };
    if (action) block.actions = [action];
    return block;
  }
  function artistSubpage(url, params) {
    const texts = [String(url || "").split("?")[0].split("#")[0]];
    if (params && typeof params === "object") {
      for (const k of SUBPAGE_TARGET_KEYS) {
        const v = params[k];
        if (typeof v === "string" || typeof v === "number") texts.push(String(v));
      }
    }
    for (const raw of texts) {
      const s = raw.split("?")[0].split("#")[0];
      if (/\/albums\/?$/i.test(s) || /_albums$/i.test(s)) return "albums";
      if (/\/singles\/?$/i.test(s) || /_singles$/i.test(s)) return "singles";
      if (/\/releases\/?$/i.test(s) || /_releases$/i.test(s)) return "releases";
      if (/\/(?:top_audios|tracks|audios)\/?$/i.test(s) || /_(?:tracks|top_audios|audios)$/i.test(s)) return "tracks";
    }
    return "";
  }
  function completeArtistPage(url, params, names, synthTracks, synthLists, { mark = false, headerAction = null, saved = null } = {}) {
    const id = artistAsked(url, params);
    if (!id || !names || typeof names.allArtists !== "function") return null;
    const artist = findSynthArtist(id, names);
    if (!artist) return null;
    const { artistId, artistRef, tracks, playlists } = materializeArtist(artist, synthTracks, synthLists, { mark, saved });
    const path = String(url || "").split("?")[0];
    if (/audio\.getIdsBySource$/.test(path)) {
      if (params?.source !== "artist" && !String(params?.entity_id || "").includes(SYNTH_ARTIST_PREFIX)) return null;
      return { response: { audios: tracks.map((t) => ({ audio_id: `${t.owner_id}_${t.id}`, track_code: "" })) } };
    }
    if (/audio\.getAudiosByArtist$/.test(path)) {
      return { response: { count: tracks.length, items: tracks } };
    }
    if (/catalog\.(getAudioArtist|getSection)$/.test(path)) {
      const pageUrl = `https://vk.ru/artist/${artistId}`;
      const subpage = artistSubpage(url, params);
      const albums = playlists.filter((p) => p.count >= 2);
      const singles = playlists.filter((p) => p.count < 2);
      const baseCrumbs = [
        { label: "\u041C\u0443\u0437\u044B\u043A\u0430", href: "https://vk.ru/audios" },
        { label: artistRef.name, href: pageUrl }
      ];
      const blocks = [];
      let section;
      let outAudios = tracks;
      let outPlaylists = playlists;
      if (subpage === "tracks") {
        blocks.push(
          headerBlock(`fck_hdr_tracks_all_${artistId}`, "\u041F\u043E\u043F\u0443\u043B\u044F\u0440\u043D\u043E\u0435", null, headerAction),
          {
            id: `fck_tracks_all_${artistId}`,
            data_type: "music_audios",
            layout: { name: "list" },
            audios_ids: tracks.map((t) => `${t.owner_id}_${t.id}`),
            title: "\u041F\u043E\u043F\u0443\u043B\u044F\u0440\u043D\u043E\u0435"
          }
        );
        section = {
          id: `${artistId}_tracks`,
          title: "\u041F\u043E\u043F\u0443\u043B\u044F\u0440\u043D\u043E\u0435",
          breadcrumbs: [...baseCrumbs, { label: "\u041F\u043E\u043F\u0443\u043B\u044F\u0440\u043D\u043E\u0435", href: `${pageUrl}/top_audios` }],
          url: `${pageUrl}/top_audios`,
          blocks
        };
        outPlaylists = [];
      } else if (subpage === "releases") {
        if (albums.length) {
          const albAction = albums.length > 1 ? makeShowAllAction(headerAction, {
            targetUrl: `${pageUrl}/albums`,
            sectionId: `${artistId}_albums`,
            count: albums.length,
            refLayoutName: "large_slider",
            refDataType: "music_playlists"
          }) : null;
          blocks.push(
            headerBlock(`fck_hdr_albums_${artistId}`, "\u0410\u043B\u044C\u0431\u043E\u043C\u044B", albAction, headerAction),
            {
              id: `fck_albums_${artistId}`,
              data_type: "music_playlists",
              layout: { name: "large_slider" },
              playlists_ids: albums.map((p) => `${p.owner_id}_${p.id}`),
              title: "\u0410\u043B\u044C\u0431\u043E\u043C\u044B"
            }
          );
        }
        if (albums.length && singles.length) {
          blocks.push({ id: `fck_sep_rel_${artistId}`, data_type: "none", layout: { name: "separator" } });
        }
        if (singles.length) {
          const sngAction = singles.length > 1 ? makeShowAllAction(headerAction, {
            targetUrl: `${pageUrl}/singles`,
            sectionId: `${artistId}_singles`,
            count: singles.length,
            refLayoutName: "large_slider",
            refDataType: "music_playlists"
          }) : null;
          blocks.push(
            headerBlock(`fck_hdr_singles_${artistId}`, "\u0421\u0438\u043D\u0433\u043B\u044B \u0438 EP", sngAction, headerAction),
            {
              id: `fck_singles_${artistId}`,
              data_type: "music_playlists",
              layout: { name: "large_slider" },
              playlists_ids: singles.map((p) => `${p.owner_id}_${p.id}`),
              title: "\u0421\u0438\u043D\u0433\u043B\u044B \u0438 EP"
            }
          );
        }
        section = {
          id: `${artistId}_releases`,
          title: "\u0420\u0435\u043B\u0438\u0437\u044B",
          breadcrumbs: [...baseCrumbs, { label: "\u0420\u0435\u043B\u0438\u0437\u044B", href: `${pageUrl}/releases` }],
          url: `${pageUrl}/releases`,
          blocks
        };
        outAudios = [];
      } else if (subpage === "albums") {
        blocks.push(
          headerBlock(`fck_hdr_albums_all_${artistId}`, "\u0410\u043B\u044C\u0431\u043E\u043C\u044B", null, headerAction),
          {
            id: `fck_albums_all_${artistId}`,
            data_type: "music_playlists",
            layout: { name: "list" },
            playlists_ids: albums.map((p) => `${p.owner_id}_${p.id}`),
            title: "\u0410\u043B\u044C\u0431\u043E\u043C\u044B"
          }
        );
        section = {
          id: `${artistId}_albums`,
          title: "\u0410\u043B\u044C\u0431\u043E\u043C\u044B",
          breadcrumbs: [...baseCrumbs, { label: "\u0420\u0435\u043B\u0438\u0437\u044B", href: `${pageUrl}/releases` }, { label: "\u0410\u043B\u044C\u0431\u043E\u043C\u044B", href: `${pageUrl}/albums` }],
          url: `${pageUrl}/albums`,
          blocks
        };
        outAudios = [];
        outPlaylists = albums;
      } else if (subpage === "singles") {
        blocks.push(
          headerBlock(`fck_hdr_singles_all_${artistId}`, "\u0421\u0438\u043D\u0433\u043B\u044B \u0438 EP", null, headerAction),
          {
            id: `fck_singles_all_${artistId}`,
            data_type: "music_playlists",
            layout: { name: "list" },
            playlists_ids: singles.map((p) => `${p.owner_id}_${p.id}`),
            title: "\u0421\u0438\u043D\u0433\u043B\u044B \u0438 EP"
          }
        );
        section = {
          id: `${artistId}_singles`,
          title: "\u0421\u0438\u043D\u0433\u043B\u044B \u0438 EP",
          breadcrumbs: [...baseCrumbs, { label: "\u0420\u0435\u043B\u0438\u0437\u044B", href: `${pageUrl}/releases` }, { label: "\u0421\u0438\u043D\u0433\u043B\u044B \u0438 EP", href: `${pageUrl}/singles` }],
          url: `${pageUrl}/singles`,
          blocks
        };
        outAudios = [];
        outPlaylists = singles;
      } else {
        blocks.push({ id: `fck_banner_${artistId}`, data_type: "artist", layout: { name: "banner" }, actions: [], artists_ids: [artistId] });
        if (tracks.length) {
          const tracksAction = makeShowAllAction(headerAction, {
            targetUrl: `${pageUrl}/top_audios`,
            sectionId: `${artistId}_tracks`,
            count: tracks.length,
            refLayoutName: "triple_stacked_slider",
            refDataType: "music_audios"
          });
          blocks.push(
            headerBlock(`fck_hdr_tracks_${artistId}`, "\u041F\u043E\u043F\u0443\u043B\u044F\u0440\u043D\u043E\u0435", tracksAction, headerAction),
            {
              id: `fck_tracks_${artistId}`,
              data_type: "music_audios",
              layout: { name: "triple_stacked_slider" },
              audios_ids: tracks.map((t) => `${t.owner_id}_${t.id}`),
              title: "\u041F\u043E\u043F\u0443\u043B\u044F\u0440\u043D\u043E\u0435"
            }
          );
        }
        if (playlists.length) {
          const relAction = makeShowAllAction(headerAction, {
            targetUrl: `${pageUrl}/releases`,
            sectionId: `${artistId}_releases`,
            count: playlists.length,
            refLayoutName: "large_slider",
            refDataType: "music_playlists"
          });
          blocks.push(
            { id: `fck_sep_${artistId}`, data_type: "none", layout: { name: "separator" } },
            headerBlock(`fck_hdr_rel_${artistId}`, "\u0420\u0435\u043B\u0438\u0437\u044B", relAction, headerAction),
            {
              id: `fck_rel_${artistId}`,
              data_type: "music_playlists",
              layout: { name: "large_slider" },
              playlists_ids: playlists.map((p) => `${p.owner_id}_${p.id}`),
              title: "\u0420\u0435\u043B\u0438\u0437\u044B"
            }
          );
        }
        section = {
          id: `fck_sec_${artistId}`,
          title: artistRef.name,
          breadcrumbs: baseCrumbs,
          url: pageUrl,
          blocks
        };
      }
      return {
        response: {
          catalog: { default_section: section.id, sections: [section] },
          section,
          artists: [artistRef],
          audios: outAudios,
          playlists: outPlaylists
        }
      };
    }
    return null;
  }
  function findSearchTracksTarget(blocks) {
    let heading = "";
    let myTracksIdx = -1;
    const candidates = [];
    blocks.forEach((b, idx) => {
      if (!b || typeof b !== "object") return;
      const own = [b.title, b.layout?.title].find((t) => typeof t === "string" && t) || "";
      if (b.data_type === "music_audios" && Array.isArray(b.audios_ids)) {
        const title = own || heading;
        if (MY_TRACKS_RE.test(title.trim())) myTracksIdx = idx;
        else candidates.push(b);
        heading = "";
      } else if (own) {
        heading = own;
      } else if (b.data_type === "none" && b.layout?.name === "separator") {
        heading = "";
      }
    });
    const best = candidates.find((b) => b.layout?.name === "triple_stacked_slider") || candidates[0] || null;
    return { target: best, myTracksIdx };
  }
  function matchVirtualArtist(query, names) {
    if (!names || typeof names.allArtists !== "function") return null;
    const qa = normArtist(query);
    const qt = normTitle(query);
    if (qa.length < 2 && qt.length < 2) return null;
    const map = names.allArtists();
    for (const normName of VIRTUAL_ARTISTS) {
      const artist = map.get(normName);
      if (!artist) continue;
      const aliases = VIRTUAL_ALIASES[normName] || [normName];
      const isArtistQuery = aliases.some((a) => qa === a || qa.length >= 3 && a.startsWith(qa));
      if (isArtistQuery) {
        const sorted = [...artist.ownTracks].sort((a, b) => (b.year || 0) - (a.year || 0) || (b.date || "").localeCompare(a.date || ""));
        return { artist, tracks: sorted.slice(0, MAX_SEARCH_TRACKS), isArtistQuery: true };
      }
      const matchingTracks = artist.ownTracks.filter((t) => {
        if (!qt) return false;
        if (t.norm === qt) return true;
        if (qt.length >= 3 && (t.norm.startsWith(qt) || t.norm.includes(qt))) return true;
        const alNorm = t.album ? normTitle(t.album) : "";
        return qt.length >= 3 && alNorm && (alNorm === qt || alNorm.includes(qt));
      });
      if (matchingTracks.length) {
        matchingTracks.sort((a, b) => (b.norm === qt ? 1 : 0) - (a.norm === qt ? 1 : 0) || (b.year || 0) - (a.year || 0));
        return { artist, tracks: matchingTracks.slice(0, MAX_SEARCH_TRACKS), isArtistQuery: false };
      }
    }
    return null;
  }
  function injectSearchResults(root, names, synthTracks, synthLists, params = {}, info = {}) {
    const response = root && typeof root === "object" ? root.response : null;
    if (!response || typeof response !== "object") return 0;
    const query = typeof params.query === "string" ? params.query.trim() : typeof params.q === "string" ? params.q.trim() : "";
    if (query.length < 2 || params.start_from) return 0;
    const sections = Array.isArray(response.catalog?.sections) ? response.catalog.sections : [];
    if (!sections.length) return 0;
    const sec = sections[0];
    const blocks = sec && Array.isArray(sec.blocks) ? sec.blocks : null;
    if (!blocks || !blocks.length) return 0;
    if (blocks.every((b) => b && b.data_type === "search_suggestions")) return 0;
    const hit = matchVirtualArtist(query, names);
    if (!hit) return 0;
    const { artist, tracks: matchedTracks } = hit;
    const artistRef = buildArtistRef(artist);
    const artistId = artistRef.id;
    const mark = info.mark === true;
    let added = 0;
    response.links ??= [];
    if (!response.links.some((l) => l && l.id === artistId)) {
      response.links.push({
        id: artistId,
        image: artist.cover ? [{ url: artist.cover, width: 400, height: 400 }] : [],
        meta: { content_type: "artist", icon: "", track_code: "", additional_entities: [] },
        subtitle: "\u0418\u0441\u043F\u043E\u043B\u043D\u0438\u0442\u0435\u043B\u044C",
        title: artistRef.name,
        url: `https://vk.ru/artist/${artistId}`
      });
    }
    const linkBlock = blocks.find((b) => b && b.data_type === "links" && Array.isArray(b.links_ids));
    if (linkBlock) {
      if (!linkBlock.links_ids.includes(artistId)) linkBlock.links_ids.unshift(artistId);
    } else {
      blocks.unshift(
        { id: "fck_search_artists_hdr", data_type: "none", layout: { name: "header", title: "\u0410\u0440\u0442\u0438\u0441\u0442\u044B" }, title: "\u0410\u0440\u0442\u0438\u0441\u0442\u044B" },
        { id: "fck_search_artists", data_type: "links", layout: { name: "slider" }, links_ids: [artistId], title: "\u0410\u0440\u0442\u0438\u0441\u0442\u044B" }
      );
    }
    added++;
    if (matchedTracks.length) {
      response.audios ??= [];
      const trackIds = [];
      const seenNorm = /* @__PURE__ */ new Set();
      const now = Date.now();
      for (const entry of matchedTracks) {
        if (seenNorm.has(entry.norm)) continue;
        seenNorm.add(entry.norm);
        const track = buildTrack(entry, artistRef, now);
        if (info.saved?.has(track.id)) track.like = true;
        if (mark) track.title = marked(track.title);
        const key = synthKey(track.id);
        synthTracks.set(key, track);
        if (!response.audios.some((a) => a && a.owner_id === SYNTH_OWNER && a.id === track.id)) response.audios.push(track);
        trackIds.push(key);
        added++;
      }
      const { target: audioBlock, myTracksIdx } = findSearchTracksTarget(blocks);
      if (audioBlock) {
        const fresh = trackIds.filter((id) => !audioBlock.audios_ids.includes(id));
        audioBlock.audios_ids.unshift(...fresh);
      } else {
        const newBlocks = [
          { id: "fck_search_tracks_hdr", data_type: "none", layout: { name: "header", title: "\u0422\u0440\u0435\u043A\u0438" }, title: "\u0422\u0440\u0435\u043A\u0438" },
          { id: "fck_search_tracks", data_type: "music_audios", layout: { name: "triple_stacked_slider" }, audios_ids: trackIds, title: "\u0422\u0440\u0435\u043A\u0438" }
        ];
        if (myTracksIdx >= 0) blocks.splice(myTracksIdx + 1, 0, ...newBlocks);
        else blocks.push(...newBlocks);
      }
    }
    const { playlists } = materializeArtist(artist, synthTracks, synthLists, {
      mark,
      maxReleases: MAX_SEARCH_RELEASES,
      maxTracks: MAX_ARTIST_TRACKS,
      saved: info.saved || null
    });
    if (playlists.length) {
      response.playlists ??= [];
      const plBlock = blocks.find((b) => b && b.data_type === "music_playlists" && Array.isArray(b.playlists_ids));
      const sample = plBlock?.playlists_ids?.find((x) => typeof x === "string") || "";
      const useThreePart = sample.split("_").length >= 3;
      const plIds = [];
      for (const pl of playlists) {
        if (!response.playlists.some((p) => p && p.owner_id === SYNTH_OWNER && p.id === pl.id)) response.playlists.push(pl);
        plIds.push(useThreePart ? `${pl.owner_id}_${pl.id}_fck` : `${pl.owner_id}_${pl.id}`);
        added++;
      }
      if (plBlock) {
        const fresh = plIds.filter((id) => !plBlock.playlists_ids.includes(id));
        plBlock.playlists_ids.unshift(...fresh);
      } else {
        blocks.push(
          { id: "fck_search_rel_hdr", data_type: "none", layout: { name: "header", title: "\u0420\u0435\u043B\u0438\u0437\u044B" }, title: "\u0420\u0435\u043B\u0438\u0437\u044B" },
          { id: "fck_search_rel", data_type: "music_playlists", layout: { name: "large_slider" }, playlists_ids: plIds, title: "\u0420\u0435\u043B\u0438\u0437\u044B" }
        );
      }
    }
    return added;
  }

  // src/core/synthetic.js
  var tryJson = (text) => {
    try {
      return JSON.parse(text);
    } catch {
      return void 0;
    }
  };
  function batchRequests(body) {
    const text = bodyToString(body);
    if (!text || text.length > 2e6) return null;
    const candidates = [text];
    try {
      const form = new URLSearchParams(text);
      if (form.has("requests")) candidates.push(form.get("requests"));
      candidates.push(decodeURIComponent(text));
    } catch {
    }
    for (const candidate of candidates) {
      const json = tryJson(candidate);
      let list = Array.isArray(json) ? json : json?.requests;
      if (typeof list === "string") list = tryJson(list);
      if (Array.isArray(list) && list.length && list.every((r) => r && typeof r === "object" && typeof r.method === "string")) return list;
    }
    return null;
  }
  function flatParams(request) {
    const out = {};
    const add = (value, key, depth) => {
      if (depth > 4 || value === null || value === void 0) return;
      if (typeof value === "object") {
        for (const [k, v] of Object.entries(value)) if (depth > 0 || k !== "method" && k !== "id") add(v, k, depth + 1);
        return;
      }
      const s = String(value);
      if (/^[\w.]+=[^&]*(&[\w.]+=[^&]*)+$|^(owner_id|playlist_id|audios|entity_id|source)=/.test(s)) {
        for (const [k, v] of new URLSearchParams(s)) if (!(k in out)) out[k] = v;
      }
      if (key && !(key in out)) out[key] = s;
    };
    add(request, "", 0);
    return out;
  }
  function tracksAsked(params, tracks, saved) {
    const wanted = /* @__PURE__ */ new Map();
    for (const value of Object.values(params || {})) {
      const text = String(value);
      for (const m of text.matchAll(/(-?\d+)_(9\d{8})(?=$|[^\d])/g)) {
        const owner = Number(m[1]);
        const id = Number(m[2]);
        if (!isSynthTrackId(id)) continue;
        if (owner === SYNTH_OWNER) {
          const track = tracks.get(synthKey(id)) || saved?.toTrack(id, SYNTH_OWNER);
          if (track) wanted.set(`${owner}_${id}`, { ...track, like: Boolean(saved?.has(id)) });
        } else if (saved?.has(id)) {
          const track = saved.toTrack(id, owner);
          if (track) wanted.set(`${owner}_${id}`, track);
        }
      }
    }
    return [...wanted.values()];
  }
  function addTargetFromParams(params) {
    const direct = Number(params?.audio_id ?? params?.aid);
    if (isSynthTrackId(direct)) {
      const owner = Number(params?.owner_id ?? params?.oid) || 0;
      return { id: direct, owner };
    }
    const raw = `${params?.audios || ""} ${params?.audio_ids || ""}`;
    for (const m of raw.matchAll(/(-?\d+)_(9\d{8})(?=$|[^\d])/g)) {
      const id = Number(m[2]);
      if (isSynthTrackId(id)) return { id, owner: Number(m[1]) || 0 };
    }
    return { id: 0, owner: 0 };
  }
  function deleteTargetFromParams(params) {
    const direct = Number(params?.audio_id ?? params?.aid);
    if (isSynthTrackId(direct)) {
      const owner = Number(params?.owner_id ?? params?.oid) || 0;
      return { id: direct, owner };
    }
    for (const m of String(params?.audios || "").matchAll(/(-?\d+)_(9\d{8})(?=$|[^\d])/g)) {
      const id = Number(m[2]);
      if (isSynthTrackId(id)) return { id, owner: Number(m[1]) || 0 };
    }
    return { id: 0, owner: 0 };
  }
  function isSavedMutation(method, params, tracks, saved, lists) {
    if (method === "audio.add") {
      const { id, owner: oid } = addTargetFromParams(params);
      if (params?.group_id && String(params.group_id) !== "0") return false;
      return (oid === SYNTH_OWNER || saved?.userId > 0 && oid === saved.userId) && isSynthTrackId(id) && Boolean(tracks.get(synthKey(id)) || saved?.has(id));
    }
    if (method === "audio.delete") {
      const { id } = deleteTargetFromParams(params);
      return id > 0 && Boolean(saved?.has(id));
    }
    if (method === "audio.restore") {
      const id = Number(params?.audio_id ?? params?.aid);
      return isSynthTrackId(id) && Boolean(saved?.canRestore(id));
    }
    if (method === "audio.followPlaylist" && lists) {
      const oid = Number(params?.owner_id);
      const pid = Number(params?.playlist_id ?? params?.id);
      return oid === SYNTH_OWNER && lists.has(synthKey(pid));
    }
    if (method === "audio.deletePlaylist" && lists) {
      const pid = Number(params?.playlist_id ?? params?.id);
      return lists.has(synthKey(pid));
    }
    return false;
  }
  var methodOf = (url) => (String(url).split("?")[0].match(/\/method\/([A-Za-z]+\.[A-Za-z]+)$/) || [])[1] || "";
  function completeGetByIdWithSaved(vkAnswer, wanted) {
    const body = vkAnswer && typeof vkAnswer === "object" ? vkAnswer : null;
    const wantedKeys = new Set(wanted.map((t) => `${t.owner_id}_${t.id}`));
    const existing = body && Array.isArray(body.response) ? body.response.filter((x) => x && !wantedKeys.has(`${x.owner_id}_${x.id}`)) : [];
    return { response: [...existing, ...wanted] };
  }
  function answerMethod(method, params, vkAnswer, tracks, lists, names, mark, headerAction, saved) {
    if (method === "audio.add" && isSavedMutation(method, params, tracks, saved)) {
      const { id, owner } = addTargetFromParams(params);
      const srcOwner = owner || SYNTH_OWNER;
      const track = tracks.get(synthKey(id)) || saved?.toTrack(id, SYNTH_OWNER);
      if (!track || !saved) return null;
      const savedRec = saved.add(track);
      if (!savedRec) return null;
      return {
        response: {
          items_count: 1,
          errors_count: 0,
          items: [
            {
              new_audio_id: savedRec.id,
              audio_raw_id: `${srcOwner}_${id}`,
              new_owner_id: saved.userId || SYNTH_OWNER
            }
          ],
          errors: []
        }
      };
    }
    if (method === "audio.delete" && isSavedMutation(method, params, tracks, saved)) {
      const { id, owner } = deleteTargetFromParams(params);
      if (!saved?.remove(id)) return null;
      const ownerId = saved.userId > 0 ? saved.userId : owner || SYNTH_OWNER;
      return { response: { audio_ids: [`${ownerId}_${id}`] } };
    }
    if (method === "audio.restore" && isSavedMutation(method, params, tracks, saved)) {
      const id = Number(params.audio_id ?? params.aid);
      const owner = Number(params.owner_id) || 0;
      const restored = saved?.restore(id, owner);
      return restored ? { response: restored } : null;
    }
    if (method === "audio.followPlaylist" && isSavedMutation(method, params, tracks, saved, lists)) {
      const pid = Number(params.playlist_id ?? params.id);
      const hit = lists.get(synthKey(pid));
      if (!hit || !saved) return null;
      for (const t of hit.tracks) saved.add(t);
      return { response: { playlist_id: hit.playlist.id, owner_id: saved.userId || SYNTH_OWNER } };
    }
    if (method === "audio.deletePlaylist" && isSavedMutation(method, params, tracks, saved, lists)) {
      const pid = Number(params.playlist_id ?? params.id);
      const hit = lists.get(synthKey(pid));
      if (!hit || !saved) return null;
      for (const t of hit.tracks) saved.remove(t.id);
      return { response: 1 };
    }
    if (method === "audio.getById") {
      const wanted = tracksAsked(params, tracks, saved);
      if (!wanted.length) return null;
      return completeGetByIdWithSaved(vkAnswer, wanted);
    }
    const release = completeRelease(`/method/${method}`, params, lists, saved);
    if (release) return release;
    return completeArtistPage(`/method/${method}`, params, names, tracks, lists, { mark, headerAction, saved });
  }
  var concerns = (method, params, tracks, lists, url = "", saved = null) => isSavedMutation(method, params, tracks, saved, lists) || !!artistAsked(url, params) || !!releaseAsked("", params, lists) || tracksAsked(params, tracks, saved).length > 0;
  var COVER_URL_RE = /(?:vkuserphoto\.ru|userapi\.com)\/.*\.(?:jpg|jpeg|png|webp)/i;
  function replaceCoverUrls(val, cover) {
    if (typeof val === "string") {
      if (!COVER_URL_RE.test(val)) return val;
      if (!cover) return "";
      return val.includes(",") ? `${cover},${cover}` : cover;
    }
    if (Array.isArray(val)) return val.map((v) => replaceCoverUrls(v, cover));
    if (val && typeof val === "object") {
      const out = {};
      for (const [k, v] of Object.entries(val)) {
        if (/^photo_\d+$/.test(k) && typeof v === "string" && /^(?:https?:)?\/\//i.test(v)) out[k] = cover;
        else out[k] = replaceCoverUrls(v, cover);
      }
      return out;
    }
    return val;
  }
  function positionalTrack(track, template, ix = DEFAULT_INDEX) {
    const cover = track.thumb?.photo_600 || track.album?.thumb?.photo_600 || "";
    const a = Array.isArray(template) ? JSON.parse(JSON.stringify(template)) : [0, 0, "", "", "", 0, 0, 0, "", 0, 0, "", "", "//////", "", { duration: 0, content_id: "", puid22: 0 }, "", [], "", "", "", 0, 0, false, "", false, "", false, "", "", 0, []];
    const hlsSlots = new Set(playlistSlotIndexes(a, ix));
    for (let i = 0; i < a.length; i++) {
      if (i === ix.url || i === ix.title || i === ix.artist || hlsSlots.has(i)) continue;
      a[i] = replaceCoverUrls(a[i], cover);
    }
    a[ix.id] = track.id;
    a[ix.owner] = track.owner_id;
    a[ix.url] = track.url;
    a[ix.title] = track.title;
    a[ix.artist] = track.artist;
    a[ix.duration] = track.duration;
    a[6] = track.album?.id || 0;
    if (a.length > 10) a[10] = (typeof a[10] === "number" ? a[10] : 0) | 1;
    if (a.length > 13) a[13] = "//////";
    a[ix.covers] = cover ? `${cover},${cover}` : "";
    if (a.length > 15 && a[15] && typeof a[15] === "object") {
      a[15].content_id = "";
      a[15].duration = track.duration || 0;
    }
    a[ix.subtitle] = "";
    if (a.length > 17) a[17] = (track.main_artists || []).map((m) => ({ id: m.id, name: m.name }));
    if (a.length > 18) a[18] = "";
    if (a.length > 19) a[19] = track.album ? [track.album.owner_id ?? SYNTH_OWNER, track.album.id, track.album.access_key || "fck"] : "";
    if (a.length > 20) a[20] = "";
    for (const i of hlsSlots) a[i] = "";
    if (a.length > 12) a[12] = JSON.stringify({ like: Boolean(track.like) });
    return a;
  }
  function completeReload(text, params, tracks, template, ix, saved) {
    const wanted = tracksAsked(params, tracks, saved);
    if (!wanted.length) return null;
    const prefix = (text.match(/^\s*<!--/) || [""])[0];
    const json = tryJson(text.slice(prefix.length));
    const payload = json?.payload;
    if (!Array.isArray(payload) || !Array.isArray(payload[1])) return null;
    if (!Array.isArray(payload[1][0])) payload[1][0] = [];
    const list = payload[1][0];
    const byKey = /* @__PURE__ */ new Map();
    for (const it of list) {
      if (Array.isArray(it)) byKey.set(`${it[1]}_${it[0]}`, it);
    }
    let added = false;
    for (const t of wanted) {
      const key = `${t.owner_id}_${t.id}`;
      if (!byKey.has(key)) {
        byKey.set(key, positionalTrack(t, template, ix));
        added = true;
      }
    }
    if (!added) return null;
    const ordered = [];
    const used = /* @__PURE__ */ new Set();
    for (const m of String(params?.audio_ids || "").matchAll(/(-?\d+)_(\d+)/g)) {
      const key = `${Number(m[1])}_${Number(m[2])}`;
      if (used.has(key) || !byKey.has(key)) continue;
      used.add(key);
      ordered.push(byKey.get(key));
    }
    for (const [key, item] of byKey) {
      if (!used.has(key)) ordered.push(item);
    }
    payload[1][0] = ordered;
    return prefix + JSON.stringify(json);
  }
  function completeSynthetic(text, url, request, { tracks, lists, names, mark, headerAction, template, ix, onAnswer, saved }) {
    if (!request || !tracks.size && !lists.size && !names && !saved?.size) return null;
    if (methodOf(url) === "batch.call") {
      const requests = batchRequests(request.body);
      if (!requests) return null;
      let json;
      let changed = false;
      requests.forEach((one, i) => {
        const params2 = flatParams(one);
        if (!concerns(one.method, params2, tracks, lists, "", saved)) return;
        if (json === void 0) json = tryJson(text) ?? null;
        const responses = Array.isArray(json?.responses) ? json.responses : null;
        if (!responses) return;
        const at = responses.findIndex((r) => r && one.id !== void 0 && r.id === one.id);
        const slot = responses[at === -1 ? i : at];
        if (!slot || typeof slot !== "object") return;
        const answer2 = answerMethod(one.method, params2, slot.body, tracks, lists, names, mark, headerAction, saved);
        onAnswer?.(one.method, params2, !!answer2);
        if (!answer2) return;
        slot.body = answer2;
        if (typeof slot.status === "number" && slot.status >= 400) slot.status = 200;
        changed = true;
      });
      return changed ? JSON.stringify(json) : null;
    }
    const params = request.params || {};
    if (/act=reload_audios?(&|$)/.test(url) || params.act === "reload_audios") {
      const done = completeReload(text, params, tracks, template, ix, saved);
      if (done) onAnswer?.("reload_audios", params, true);
      return done;
    }
    if ((/act=add(&|$)/.test(url) || params.act === "add") && isSavedMutation("audio.add", params, tracks, saved)) {
      const { id } = addTargetFromParams(params);
      const track = tracks.get(synthKey(id)) || saved?.toTrack(id, SYNTH_OWNER);
      if (track && saved?.add(track)) {
        onAnswer?.("audio.add", params, true);
        return JSON.stringify({ payload: [0, [positionalTrack(track, template, ix)]] });
      }
    }
    if ((/act=delete_audio(&|$)/.test(url) || params.act === "delete_audio") && isSavedMutation("audio.delete", params, tracks, saved)) {
      const { id } = deleteTargetFromParams(params);
      if (saved?.remove(id)) {
        onAnswer?.("audio.delete", params, true);
        return JSON.stringify({ payload: [0, []] });
      }
    }
    if ((/act=restore_audio(&|$)/.test(url) || params.act === "restore_audio") && isSavedMutation("audio.restore", params, tracks, saved)) {
      const id = Number(params.aid ?? params.audio_id);
      if (saved?.restore(id)) {
        onAnswer?.("audio.restore", params, true);
        return JSON.stringify({ payload: [0, []] });
      }
    }
    const method = methodOf(url);
    if (!method || method === "audio.getLyrics" || !concerns(method, params, tracks, lists, url, saved)) return null;
    const answer = answerMethod(method, params, tryJson(text), tracks, lists, names, mark, headerAction, saved);
    onAnswer?.(method, params, !!answer);
    return answer ? JSON.stringify(answer) : null;
  }

  // src/core/covers.js
  var LIMIT = 5e3;
  var MAX_DEPTH = 14;
  var VK_IMAGE = /^https:\/\/[a-z0-9.-]+\.(?:vkuserphoto\.ru|userapi\.com|vk\.ru|vk\.com|vkuseraudio\.ru|mycdn\.me)\//i;
  var ID = /^-?\d+$/;
  var pick = (photo) => {
    if (!photo || typeof photo !== "object") return "";
    for (const k of ["photo_600", "photo_300", "photo_270", "photo_1200", "photo_135"]) if (typeof photo[k] === "string" && VK_IMAGE.test(photo[k])) return photo[k];
    return "";
  };
  var keyOf = (owner, id) => ID.test(String(owner)) && ID.test(String(id)) ? `${owner}_${id}` : "";
  var PROXY_COVER_HOSTS = /* @__PURE__ */ new Set(["avatars.yandex.net", "music-avatars.music.yandex.net"]);
  var PROXY_COVER_RE = /https:\/\/(?:avatars\.yandex\.net|music-avatars\.music\.yandex\.net|raw\.githubusercontent\.com)\/[^"\\,\s<>']+/gi;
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
  function extractProxyCoverUrls(text) {
    if (typeof text !== "string" || !text) return [];
    const found = /* @__PURE__ */ new Set();
    PROXY_COVER_RE.lastIndex = 0;
    let m;
    while (m = PROXY_COVER_RE.exec(text)) {
      const raw = m[0];
      if (isProxyCoverUrl(raw)) found.add(raw);
    }
    return [...found];
  }
  function createAlbumCovers() {
    const covers = /* @__PURE__ */ new Map();
    const members = /* @__PURE__ */ new Map();
    const put = (map, key, value, replace) => {
      if (!key || !value || !replace && map.has(key)) return;
      if (map.size >= LIMIT && !map.has(key)) map.delete(map.keys().next().value);
      map.set(key, value);
    };
    const visit = (node, depth) => {
      if (node === null || typeof node !== "object" || depth > MAX_DEPTH) return;
      if (Array.isArray(node)) {
        for (const v of node) visit(v, depth + 1);
        return;
      }
      if (isAudioObject(node)) {
        const album = node.album;
        if (album && typeof album === "object" && !looksRestricted(node)) put(covers, keyOf(album.owner_id, album.id), pick(album.thumb), false);
        return;
      }
      if (node.photo && typeof node.title === "string" && Array.isArray(node.main_artists) && node.main_artists.length) put(covers, keyOf(node.owner_id, node.id), pick(node.photo), true);
      for (const v of Object.values(node)) visit(v, depth + 1);
    };
    const source = (params, answer) => {
      const entity = String(params?.entity_id ?? "").match(/^(-?\d+)_(\d+)/);
      const audios = answer?.response?.audios;
      if (!entity || !Array.isArray(audios)) return;
      for (const a of audios) {
        const id = String(a?.audio_id ?? "").match(/^(-?\d+)_(\d+)/);
        if (id) put(members, trackKey(id[1], id[2]), `${entity[1]}_${entity[2]}`, true);
      }
    };
    const forKey = (key) => key ? covers.get(key) || "" : "";
    return {
      /** Look through a parsed answer BEFORE its tracks are patched. */
      note(value, url, request) {
        visit(value, 0);
        const where = String(url).split("?")[0];
        if (where.endsWith("audio.getIdsBySource")) source(request?.params, value);
        else if (where.endsWith("batch.call") && Array.isArray(value?.responses)) {
          const requests = batchRequests(request?.body) || [];
          requests.forEach((one, i) => {
            if (one.method !== "audio.getIdsBySource") return;
            const hit = value.responses.find((r) => r && one.id !== void 0 && r.id === one.id) ?? value.responses[i];
            source(flatParams(one), hit?.body);
          });
        }
      },
      /** The album cover of a track object, or ''. */
      forObject(o) {
        return forKey(keyOf(o.album?.owner_id, o.album?.id)) || forKey(members.get(trackKey(o.owner_id, o.id)));
      },
      /** The same for a positional track (al_audio.php): slot 19 holds [owner, id, access_key] of the album. */
      forItem(item, ix) {
        const album = Array.isArray(item[19]) ? item[19] : [];
        return forKey(keyOf(album[0], album[1])) || forKey(members.get(trackKey(item[ix.owner], item[ix.id])));
      }
    };
  }

  // src/core/lyrics.js
  var MAX_LINES = 600;
  var isMaskedLine = (line) => typeof line === "string" && (/\*{2,}/.test(line) || new RegExp("\\p{L}\\*|\\*\\p{L}", "u").test(line));
  function lyricCandidates(params) {
    const keys = [];
    const numbers = [];
    for (const value of Object.values(params && typeof params === "object" ? params : {})) {
      const s = String(value);
      if (s.length > 200) continue;
      for (const m of s.matchAll(/(-?\d{1,12})_(\d{1,12})/g)) keys.push(`${m[1]}_${m[2]}`);
      if (/^\d{4,12}$/.test(s)) numbers.push(s);
    }
    return { keys, numbers };
  }
  function paramShapes(params) {
    return Object.entries(params && typeof params === "object" ? params : {}).slice(0, 14).map(([k, v]) => {
      const s = String(v);
      const shape2 = /token|key|hash|sid|secret|sig|auth/i.test(k) ? "*" : s.length > 40 ? "long" : s.replace(/\d+/g, "#").replace(/[A-Za-z]{4,}/g, "a\u2026");
      return /^[A-Za-z_][\w.\[\]-]{0,29}$/.test(k) ? `${k}=${shape2}` : "json-\u0442\u0435\u043B\u043E";
    }).join(" ");
  }
  function applyLyrics(body, payload, credits = null) {
    const isArr = Array.isArray(payload);
    const lines = isArr ? payload : payload && Array.isArray(payload.lines) ? payload.lines : null;
    const rawTs = !isArr && payload && Array.isArray(payload.timestamps) ? payload.timestamps : null;
    if (!body || typeof body !== "object" || Array.isArray(body) || !lines || !lines.length) return false;
    const timestamps = rawTs && rawTs.length >= 2 ? rawTs.filter((t) => t && Number.isFinite(Number(t.begin)) && Number.isFinite(Number(t.end)) && typeof t.line === "string" && t.line.trim()).slice(0, MAX_LINES).map((t) => ({ begin: Math.max(0, Math.round(Number(t.begin))), end: Math.max(0, Math.round(Number(t.end))), line: String(t.line) })) : null;
    const hasTs = !!(timestamps && timestamps.length >= 2);
    const response = body.response && typeof body.response === "object" && !Array.isArray(body.response) ? body.response : null;
    const lyrics = response && response.lyrics && typeof response.lyrics === "object" ? response.lyrics : null;
    const current = lyrics && Array.isArray(lyrics.text) ? lyrics.text : null;
    const currentTs = lyrics && Array.isArray(lyrics.timestamps) ? lyrics.timestamps : null;
    const currentTsLines = currentTs ? currentTs.map((t) => t && typeof t.line === "string" ? t.line : "") : [];
    const hasText = !!current && current.some((l) => typeof l === "string" && l.trim());
    const hasCurTs = !!currentTs && currentTs.length >= 2;
    const has = hasText || hasCurTs;
    const masked = current && current.some(isMaskedLine) || currentTsLines.some(isMaskedLine);
    if (has && !masked && (hasCurTs || !hasTs)) return "kept";
    const next = { ...lyrics || {}, language: lyrics && typeof lyrics.language === "string" && lyrics.language ? lyrics.language : "ru", text: lines.slice() };
    if (hasTs) next.timestamps = timestamps;
    else if (Array.isArray(next.timestamps) && next.timestamps.length !== lines.length) delete next.timestamps;
    delete body.error;
    body.response = { md5: response && typeof response.md5 === "string" ? response.md5 : "fckcensor", credits: response ? response.credits ?? (credits || null) : credits || null, ...response || {}, lyrics: next };
    return has ? "replaced" : "added";
  }
  function lyricsInText(text, payload, credits = null) {
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return { text: null, action: "none" };
    }
    const action = applyLyrics(body, payload, credits);
    return action === "replaced" || action === "added" ? { text: JSON.stringify(body), action } : { text: null, action: action || "none" };
  }

  // src/core/transform.js
  var MAX_TEXT = 8 * 1024 * 1024;
  var ATTR_RE = /data-audio=(?:"([^"]*)"|'([^']*)')/g;
  var MAX_DEPTH2 = 14;
  function transformHtml(html, onItem, ix = DEFAULT_INDEX) {
    if (html.indexOf("data-audio=") === -1) return html;
    let changed = false;
    const out = html.replace(ATTR_RE, (whole, dq, sq) => {
      const quote = dq !== void 0 ? '"' : "'";
      let arr;
      try {
        arr = JSON.parse(decodeEntities(dq !== void 0 ? dq : sq));
      } catch {
        return whole;
      }
      if (!isAudioItem(arr, ix) || !onItem(arr)) return whole;
      changed = true;
      return `data-audio=${quote}${encodeAttr(JSON.stringify(arr), quote)}${quote}`;
    });
    return changed ? out : html;
  }
  function walk(root, h) {
    const ix = h.ix || DEFAULT_INDEX;
    let changed = false;
    const visitString = (container, key, str) => {
      if (h.onHtml && str.length > 20 && str.indexOf("data-audio=") !== -1) {
        const next = h.onHtml(str);
        if (next !== str) {
          container[key] = next;
          changed = true;
        }
      }
    };
    const visit = (node, depth) => {
      if (node === null || typeof node !== "object" || depth > MAX_DEPTH2) return;
      if (Array.isArray(node)) {
        if (isAudioItem(node, ix)) {
          if (h.onItem(node)) changed = true;
          return;
        }
        for (let i = 0; i < node.length; i++) {
          const v = node[i];
          if (typeof v === "string") visitString(node, i, v);
          else if (v !== null && typeof v === "object") visit(v, depth + 1);
        }
        return;
      }
      if (h.onObject && isAudioObject(node)) {
        if (h.onObject(node)) changed = true;
        return;
      }
      if (h.onMasked && typeof node.title === "string" && (node.title.indexOf("*") !== -1 || Array.isArray(node.main_artists)) && h.onMasked(node)) changed = true;
      for (const k of Object.keys(node)) {
        const v = node[k];
        if (typeof v === "string") visitString(node, k, v);
        else if (v !== null && typeof v === "object") visit(v, depth + 1);
      }
    };
    visit(root, 0);
    return changed;
  }
  function locateJson(text) {
    let start = -1;
    const marker = text.indexOf("<!json>");
    if (marker !== -1 && marker < 4096) start = marker + 7;
    if (start === -1) {
      const limit = Math.min(text.length, 64);
      for (let i = 0; i < limit; i++) {
        const c = text.charCodeAt(i);
        if (c === 123 || c === 91) {
          start = i;
          break;
        }
      }
    }
    if (start === -1) return null;
    const end = Math.max(text.lastIndexOf("}"), text.lastIndexOf("]")) + 1;
    return end > start ? { start, end } : null;
  }
  function transformText(text, h) {
    if (typeof text !== "string" || text.length < 8 || text.length > MAX_TEXT) return text;
    const ix = h.ix || DEFAULT_INDEX;
    const onHtml = (s) => transformHtml(s, h.onItem, ix);
    const hasAttr = text.indexOf("data-audio=") !== -1;
    if (h.jsonAllowed) {
      const span = locateJson(text);
      if (span) {
        let value;
        try {
          value = JSON.parse(text.slice(span.start, span.end));
        } catch {
          h.onUnparsed?.("json-parse-failed");
        }
        if (value !== void 0) {
          h.onParsed?.(value);
          const walked = walk(value, { ix, onItem: h.onItem, onObject: h.onObject, onMasked: h.onMasked, onHtml });
          const rooted = h.onRoot ? h.onRoot(value) : false;
          if (walked || rooted) {
            return text.slice(0, span.start) + JSON.stringify(value) + text.slice(span.end);
          }
          return text;
        }
      }
    }
    return hasAttr ? transformHtml(text, h.onItem, ix) : text;
  }
  function shape(value, depth = 0) {
    if (value === null) return "null";
    if (Array.isArray(value)) {
      if (depth >= 4) return `array(${value.length})`;
      return `[${value.slice(0, 6).map((v) => shape(v, depth + 1)).join(", ")}${value.length > 6 ? ", \u2026" : ""}]#${value.length}`;
    }
    if (typeof value === "object") {
      if (depth >= 4) return "object";
      const keys = Object.keys(value);
      return `{${keys.slice(0, 10).map((k) => `${k}: ${shape(value[k], depth + 1)}`).join(", ")}${keys.length > 10 ? ", \u2026" : ""}}`;
    }
    if (typeof value === "string") return `string(${value.length})`;
    return typeof value;
  }

  // src/core/engine.js
  var LYRICS_URL = /audio\.getLyrics/;
  function createEngine(state2, { onSeen: onSeen2, log, onNameMiss, onPatched, onObjectSeen, onInserted, onInsertNote, onMaskedAlbum, onArrayItem, onTrack, onLyrics, onAnswer, onCover, getUserId, onSavedChange } = {}) {
    let found = 0;
    let patched = 0;
    const shapeLogged = /* @__PURE__ */ new Set();
    let inserted = 0;
    let learnedUserId = 0;
    const undoSaved = /* @__PURE__ */ new Map();
    state2.synth ??= /* @__PURE__ */ new Map();
    state2.synthLists ??= /* @__PURE__ */ new Map();
    state2.saved ??= { v: 1, updatedAt: 0, userId: 0, tracks: [] };
    const vkSeen = createSeen();
    const albumCovers = createAlbumCovers();
    let template = null;
    let headerAction = null;
    const resolveUserId = () => {
      const fromHook = Number(getUserId?.()) || 0;
      if (fromHook > 0) return fromHook;
      if (learnedUserId > 0) return learnedUserId;
      return Number(state2.saved?.userId) || 0;
    };
    const rememberUserId = (id) => {
      const n = Number(id);
      if (!Number.isInteger(n) || n <= 0) return;
      if (learnedUserId !== n) learnedUserId = n;
      if (state2.saved && state2.saved.userId !== n) {
        state2.saved = normalizeSavedStore({ ...state2.saved, userId: n });
        onSavedChange?.(state2.saved);
      }
    };
    const learnUserId = (value, url, request) => {
      if (!value || typeof value !== "object") return;
      if (Number.isInteger(Number(value.statsMeta?.id)) && Number(value.statsMeta.id) > 0) {
        rememberUserId(value.statsMeta.id);
      }
      const checkInfo = (method, body, reqParams) => {
        if (!body || typeof body !== "object") return;
        if (/^account\.(getInfo|getProfileNavigationInfo|getProfileMenuData)$/.test(method)) {
          const id = Number(body.response?.id ?? body.response?.user_id);
          if (Number.isInteger(id) && id > 0) rememberUserId(id);
        } else if (method === "users.get") {
          const hasForeignIds = Boolean(reqParams?.user_ids && String(reqParams.user_ids).trim());
          if (!hasForeignIds && Array.isArray(body.response) && body.response.length === 1) {
            const id = Number(body.response[0]?.id);
            if (Number.isInteger(id) && id > 0) rememberUserId(id);
          }
        }
      };
      const m = String(url).split("?")[0].match(/\/method\/([A-Za-z]+\.[A-Za-z]+)$/)?.[1] || "";
      if (m === "batch.call" && Array.isArray(value.responses) && request?.body) {
        const reqs = batchRequests(request.body);
        if (reqs) {
          reqs.forEach((one, i) => {
            const at = value.responses.findIndex((r) => r && one.id !== void 0 && r.id === one.id);
            const slot = value.responses[at === -1 ? i : at];
            checkInfo(one.method, slot?.body, flatParams(one));
          });
        }
      } else {
        checkInfo(m, value, request?.params);
      }
    };
    const savedController = {
      get size() {
        return Array.isArray(state2.saved?.tracks) ? state2.saved.tracks.length : 0;
      },
      get userId() {
        return resolveUserId();
      },
      has(id) {
        const n = Number(id);
        return Array.isArray(state2.saved?.tracks) && state2.saved.tracks.some((t) => t.id === n);
      },
      canRestore(id) {
        return undoSaved.has(Number(id));
      },
      toTrack(id, ownerId) {
        const n = Number(id);
        const list = Array.isArray(state2.saved?.tracks) ? state2.saved.tracks : [];
        const inSaved = list.find((t) => t.id === n);
        const rec = inSaved || undoSaved.get(n);
        if (!rec) return null;
        return buildSavedAudioObject(rec, ownerId || resolveUserId() || SYNTH_OWNER, { mark: state2.mark === true, like: Boolean(inSaved) });
      },
      add(track) {
        const now = Date.now();
        const rec = savedRecordFromTrack(track, now);
        if (!rec) return null;
        const cur = normalizeSavedStore(state2.saved);
        const next = [rec, ...cur.tracks.filter((t) => t.id !== rec.id)];
        state2.saved = normalizeSavedStore({ v: 1, updatedAt: now, userId: resolveUserId(), tracks: next });
        undoSaved.delete(rec.id);
        onSavedChange?.(state2.saved);
        return rec;
      },
      remove(id) {
        const n = Number(id);
        const cur = normalizeSavedStore(state2.saved);
        const hit = cur.tracks.find((t) => t.id === n);
        if (!hit) return false;
        undoSaved.set(n, hit);
        state2.saved = normalizeSavedStore({ v: 1, updatedAt: Date.now(), userId: resolveUserId(), tracks: cur.tracks.filter((t) => t.id !== n) });
        onSavedChange?.(state2.saved);
        return true;
      },
      restore(id, ownerId) {
        const n = Number(id);
        const rec = undoSaved.get(n);
        if (!rec) return null;
        undoSaved.delete(n);
        const now = Date.now();
        const restoredRec = { ...rec, addedAt: now };
        const cur = normalizeSavedStore(state2.saved);
        state2.saved = normalizeSavedStore({ v: 1, updatedAt: now, userId: resolveUserId(), tracks: [restoredRec, ...cur.tracks.filter((t) => t.id !== n)] });
        onSavedChange?.(state2.saved);
        return buildSavedAudioObject(restoredRec, ownerId || resolveUserId() || SYNTH_OWNER, { mark: state2.mark === true });
      }
    };
    const noteHeader = (value) => {
      const learned = learnHeaderAction(value);
      if (learned && (!headerAction || learned.score > headerAction.score)) headerAction = learned;
    };
    const synthetic = (text, url, request) => state2.enabled && request && (state2.synth.size || state2.synthLists.size || state2.names || savedController.size) ? completeSynthetic(text, url, request, {
      tracks: state2.synth,
      lists: state2.synthLists,
      names: state2.names,
      saved: savedController,
      mark: state2.mark === true,
      headerAction,
      template,
      ix: state2.ix || void 0,
      onAnswer
    }) : null;
    const applyRoot = (target, targetUrl, params, info) => {
      const methodPath = String(targetUrl).split("?")[0];
      let savedAdded = 0;
      if (savedController.size && /(?:catalog\.getAudio$|catalog\.getSection$|audio\.get$|audio\.getIdsBySource$)/.test(methodPath)) {
        savedAdded = insertIntoMyMusic(target, state2.saved.tracks, {
          userId: resolveUserId(),
          params,
          mark: info.mark,
          onTrack: (t) => {
            state2.synth.set(synthKey(t.id), t);
            onTrack?.(`${t.owner_id}_${t.id}`, t.title, t.artist, t.duration, t.track_id);
          },
          onCover,
          onOwner: (id) => rememberUserId(id)
        });
        if (savedAdded) {
          inserted += savedAdded;
          onInsertNote?.(targetUrl, `\u0438\u0437 \u0441\u043E\u0445\u0440\u0430\u043D\u0451\u043D\u043D\u044B\u0445: ${savedAdded}`, "\u043C\u043E\u0438 \u0442\u0440\u0435\u043A\u0438");
        }
      }
      if (/catalog\.getAudioSearch/.test(targetUrl)) {
        const added = injectSearchResults(target, state2.names, state2.synth, state2.synthLists, params, info);
        if (added) {
          inserted += added;
          onInserted?.(added, targetUrl);
          onInsertNote?.(targetUrl, `\u0434\u043E\u0431\u0430\u0432\u043B\u0435\u043D\u043E \u0432 \u043F\u043E\u0438\u0441\u043A: ${added}`, "\u043F\u043E\u0438\u0441\u043A");
        }
        return added > 0 || savedAdded > 0;
      }
      if (target?.response?.artists?.some((a) => typeof a?.id === "string" && a.id.startsWith(SYNTH_ARTIST_PREFIX))) return savedAdded > 0;
      const byList = /audio\.getAudiosByArtist/.test(targetUrl);
      const byCatalog = !byList && /catalog\.getAudioArtist/.test(targetUrl);
      const bySection = !byList && !byCatalog && /catalog\.getSection/.test(targetUrl);
      if (!byList && !byCatalog && !bySection) return savedAdded > 0;
      let n = 0;
      if (byList || byCatalog) {
        n = (byList ? insertIntoArtistList : insertIntoCatalog)(target, state2.names, state2.synth, params, info);
        if (n) {
          inserted += n;
          onInserted?.(n, targetUrl);
        }
        onInsertNote?.(targetUrl, n ? `\u0434\u043E\u0431\u0430\u0432\u043B\u0435\u043D\u043E ${n}` : info.reason || "?");
      }
      let cards = 0;
      if (byCatalog || bySection) {
        const beforeLists = state2.synthLists.size;
        const about = { params, mark: info.mark, minOwn: bySection ? 3 : 1, saved: savedController };
        cards = insertReleases(target, state2.names, vkSeen, state2.synth, state2.synthLists, about);
        if (cards && onCover && state2.synthLists.size > beforeLists) {
          for (const { playlist } of state2.synthLists.values()) {
            if (playlist?.photo?.photo_600) onCover(playlist.photo.photo_600);
          }
        }
        if (cards || !/^(нет response|нет блоков с релизами)$/.test(about.reason)) onInsertNote?.(targetUrl, cards ? `\u0434\u043E\u0431\u0430\u0432\u043B\u0435\u043D\u043E \u043A\u0430\u0440\u0442\u043E\u0447\u0435\u043A: ${cards}` : about.reason || "?", "\u0440\u0435\u043B\u0438\u0437\u044B");
      }
      return savedAdded + n + cards > 0;
    };
    const rootHook = (value, url, request) => {
      if (!state2.enabled || !state2.insert && !savedController.size) return false;
      const info = { mark: state2.mark === true, saved: savedController };
      if (/batch\.call/.test(url) && value && Array.isArray(value.responses) && request?.body) {
        const reqs = batchRequests(request.body);
        if (reqs) {
          let changed = false;
          reqs.forEach((one, i) => {
            if (!/^(?:catalog\.getAudio|catalog\.getAudioSearch|catalog\.getAudioArtist|catalog\.getSection|audio\.getAudiosByArtist|audio\.get|audio\.getIdsBySource)$/.test(one.method)) return;
            const at = value.responses.findIndex((r) => r && one.id !== void 0 && r.id === one.id);
            const slot = value.responses[at === -1 ? i : at];
            if (!slot || typeof slot !== "object" || !slot.body) return;
            let methodUrl = one.method;
            try {
              methodUrl = new URL(one.method, url).href;
            } catch {
            }
            if (applyRoot(slot.body, methodUrl, flatParams(one), info)) changed = true;
          });
          return changed;
        }
      }
      return applyRoot(value, url, request?.params || {}, info);
    };
    const lookup = (key, title, artist, duration) => {
      const byKey = state2.patches.get(key);
      const names = state2.names;
      const byName = names ? names.match(title, artist, duration) : null;
      if (names && !byName && state2.debug && onNameMiss) onNameMiss(title, artist, duration);
      if (!byName) return byKey;
      return byKey ? { ...byName, ...byKey } : byName;
    };
    const applyItem = (item) => {
      const ix = state2.ix || DEFAULT_INDEX;
      const key = itemKey(item, ix);
      if (!key) return false;
      found++;
      onSeen2?.(key, item[ix.title], item[ix.artist]);
      onTrack?.(key, item[ix.title], item[ix.artist], item[ix.duration]);
      if (item.length >= 20 && item[ix.url] && item[ix.owner] !== SYNTH_OWNER) {
        const hasCover = typeof item[ix.covers] === "string" && /^(?:https?:)?\/\//i.test(item[ix.covers]);
        if (!template || !template[ix.covers] && hasCover) template = JSON.parse(JSON.stringify(item));
      }
      if (item[ix.owner] === SYNTH_OWNER || savedController.has(item[ix.id])) return false;
      noteTrack(vkSeen, item[ix.title], item[ix.artist]);
      if (!state2.enabled) return false;
      let patch = lookup(key, item[ix.title], item[ix.artist], item[ix.duration]);
      onArrayItem?.(item, ix, !!patch);
      if (!patch) return false;
      const album = albumCovers.forItem(item, ix);
      if (album && !patch.covers) patch = { ...patch, coverIfMissing: album };
      const urlBefore = item[ix.url];
      const hls = patch.url ? playlistSlots(item, ix) : 0;
      const changed = patchItem(item, patch, ix) > 0;
      if (changed) {
        if (onCover && typeof item[ix.covers] === "string" && item[ix.covers]) {
          const firstCover = item[ix.covers].split(",")[0].trim();
          if (/^https?:\/\//i.test(firstCover)) onCover(firstCover);
        }
        patched++;
        if (state2.mark && patch.url && typeof item[ix.title] === "string") item[ix.title] = marked(item[ix.title]);
        onPatched?.(key, hls ? [...Object.keys(patch), `hls-\u0441\u043B\u043E\u0442\u043E\u0432 \u043E\u0447\u0438\u0449\u0435\u043D\u043E ${hls}`] : Object.keys(patch), urlBefore, item[ix.url]);
      }
      return changed;
    };
    const applyObject = (obj) => {
      const key = objectKey(obj);
      if (!key) return false;
      found++;
      onSeen2?.(key, obj.title, obj.artist);
      onTrack?.(key, obj.title, obj.artist, obj.duration, obj.track_id);
      if (obj.owner_id === SYNTH_OWNER || savedController.has(obj.id)) {
        if (onCover && obj.thumb?.photo_600) onCover(obj.thumb.photo_600);
        return false;
      }
      noteTrack(vkSeen, obj.title, obj.artist);
      let patch = state2.enabled ? lookup(key, obj.title, obj.artist, obj.duration) : null;
      const album = state2.enabled && obj.owner_id !== SYNTH_OWNER ? albumCovers.forObject(obj) : "";
      let covered = false;
      if (album && patch && !patch.covers) patch = { ...patch, coverIfMissing: album };
      else if (album && !patch && looksRestricted(obj)) {
        setObjectCover(obj, album);
        covered = true;
        patched++;
      }
      onObjectSeen?.(obj, !!patch);
      let lyricsFlag = false;
      if (state2.enabled && obj.has_lyrics === false && state2.names && typeof state2.names.lyricsFor === "function" && state2.names.lyricsFor(obj.title, obj.artist, obj.duration)) {
        obj.has_lyrics = true;
        lyricsFlag = true;
        patched++;
      }
      let albumRenamed = false;
      if (state2.enabled && obj.album && typeof obj.album.title === "string" && state2.names && typeof state2.names.albumTitle === "function") {
        const realAlbum = state2.names.albumTitle(obj.album.title, obj.artist);
        if (realAlbum && realAlbum !== obj.album.title) {
          obj.album.title = realAlbum;
          albumRenamed = true;
          patched++;
        }
      }
      if (!patch) return lyricsFlag || covered || albumRenamed;
      const urlBefore = obj.url;
      const changed = patchObject(obj, patch) > 0;
      if (changed) {
        if (obj.thumb?.photo_600) onCover?.(obj.thumb.photo_600);
        patched++;
        if (state2.mark && patch.url) obj.title = marked(obj.title);
        onPatched?.(key, Object.keys(patch), urlBefore, obj.url);
      }
      return changed || lyricsFlag || albumRenamed;
    };
    const applyMasked = (node) => {
      if (!state2.enabled || !state2.names || typeof state2.names.albumTitle !== "function") return false;
      const who = Array.isArray(node.main_artists) ? node.main_artists.map((a) => a && typeof a.name === "string" ? a.name : "").join(" ") : typeof node.artist === "string" ? node.artist : "";
      if (!who) return false;
      const real = state2.names.albumTitle(node.title, who);
      if (node.title.includes("*")) onMaskedAlbum?.(node.title, who, node.count, !!real);
      if (!real || real === node.title) return false;
      node.title = real;
      patched++;
      return true;
    };
    const report = (url, before, parsed) => {
      if (!state2.verbose || !log) return;
      const nowFound = found - before.found;
      if (nowFound > 0) log(`${url}: audio items found=${nowFound}, patched=${patched - before.patched}`);
      else if (parsed !== void 0) {
        const where = String(url).split("?")[0];
        if (!shapeLogged.has(where)) {
          shapeLogged.add(where);
          log(`${where}: JSON parsed but no audio items recognised. Shape: ${shape(parsed)}`);
        }
      }
    };
    const lyricsNote = (request, hit, lines, action, trace = "") => onLyrics?.({ params: paramShapes(request.params), known: hit.known, listed: !!hit.url, loaded: !!(lines && lines.length), action, trace });
    const lyricsLines = (request) => {
      const params = request.params || {};
      const hit = state2.lyrics.find(params);
      const lines = hit.cacheKey || hit.url ? state2.lyrics.linesFor(params) : void 0;
      const meta = typeof state2.lyrics.metaFor === "function" ? state2.lyrics.metaFor(params) : null;
      const timestamps = Array.isArray(meta?.timestamps) ? meta.timestamps : [];
      return { hit, lines, timestamps, source: meta?.source || "", trace: meta?.trace || "" };
    };
    const batchLyrics = (value, url, request) => {
      if (!/batch\.call/.test(url) || !value || !Array.isArray(value.responses)) return false;
      const requests = batchRequests(request.body);
      if (!requests) return false;
      let changed = false;
      requests.forEach((one, i) => {
        if (one.method !== "audio.getLyrics") return;
        const at = value.responses.findIndex((r) => r && one.id !== void 0 && r.id === one.id);
        const slot = value.responses[at === -1 ? i : at];
        if (!slot || typeof slot !== "object" || !slot.body || typeof slot.body !== "object") return;
        const req = { params: flatParams(one) };
        const { hit, lines, timestamps, source, trace } = lyricsLines(req);
        if (!lines || !lines.length) {
          lyricsNote(req, hit, lines, hit.url ? "\u0441\u0442\u0440\u043E\u043A\u0438 \u043D\u0435 \u043F\u043E\u043B\u0443\u0447\u0435\u043D\u044B" : hit.known ? "\u0442\u0435\u043A\u0441\u0442 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" : "\u0442\u0440\u0435\u043A \u043D\u0435 \u043E\u043F\u043E\u0437\u043D\u0430\u043D", trace);
          return;
        }
        const credits = source === "lrc.red" ? "lrc.red" : null;
        const action = applyLyrics(slot.body, { lines, timestamps }, credits);
        lyricsNote(req, hit, lines, action || "none", trace);
        if (action === "replaced" || action === "added") {
          if (typeof slot.status === "number" && slot.status >= 400) slot.status = 200;
          changed = true;
        }
      });
      return changed;
    };
    const lyricsText = (text, url, request) => {
      if (!state2.enabled || !state2.lyrics || !request) return text;
      if (LYRICS_URL.test(url)) {
        const { hit, lines, timestamps, source, trace } = lyricsLines(request);
        if (!lines || !lines.length) {
          lyricsNote(request, hit, lines, hit.url ? "\u0441\u0442\u0440\u043E\u043A\u0438 \u043D\u0435 \u043F\u043E\u043B\u0443\u0447\u0435\u043D\u044B" : hit.known ? "\u0442\u0435\u043A\u0441\u0442 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" : "\u0442\u0440\u0435\u043A \u043D\u0435 \u043E\u043F\u043E\u0437\u043D\u0430\u043D", trace);
          return text;
        }
        const done = lyricsInText(text, { lines, timestamps }, source === "lrc.red" ? "lrc.red" : null);
        lyricsNote(request, hit, lines, done.action, trace);
        return done.text ?? text;
      }
      if (/batch\.call/.test(url) && request.body && String(request.body).includes("audio.getLyrics")) {
        try {
          const value = JSON.parse(text);
          if (batchLyrics(value, url, request)) return JSON.stringify(value);
        } catch {
        }
      }
      return text;
    };
    const lyricsValue = (value, url, request) => {
      if (!state2.enabled || !state2.lyrics || !request) return false;
      if (LYRICS_URL.test(url)) {
        const { hit, lines, timestamps, source, trace } = lyricsLines(request);
        if (!lines || !lines.length) {
          lyricsNote(request, hit, lines, hit.url ? "\u0441\u0442\u0440\u043E\u043A\u0438 \u043D\u0435 \u043F\u043E\u043B\u0443\u0447\u0435\u043D\u044B" : hit.known ? "\u0442\u0435\u043A\u0441\u0442 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D" : "\u0442\u0440\u0435\u043A \u043D\u0435 \u043E\u043F\u043E\u0437\u043D\u0430\u043D", trace);
          return false;
        }
        const action = applyLyrics(value, { lines, timestamps }, source === "lrc.red" ? "lrc.red" : null);
        lyricsNote(request, hit, lines, action || "none", trace);
        return action === "replaced" || action === "added";
      }
      return batchLyrics(value, url, request);
    };
    return {
      /** Transform a response body. Returns the same string when nothing changed. */
      text(text, url, request) {
        const before = { found, patched };
        let parsed;
        const done = synthetic(text, url, request);
        if (done !== null) text = done;
        const out = transformText(text, {
          ix: state2.ix,
          jsonAllowed: state2.jsonRe.test(url),
          onItem: applyItem,
          onObject: applyObject,
          onMasked: applyMasked,
          onRoot: (v) => rootHook(v, url, request),
          onParsed: (v) => {
            parsed = v;
            if (state2.enabled) {
              albumCovers.note(v, url, request);
              noteHeader(v);
              learnUserId(v, url, request);
            }
          }
        });
        report(url, before, parsed);
        return lyricsText(out, url, request);
      },
      /** Transform an already parsed value (XHR with responseType "json") in place. */
      json(value, url, request) {
        const before = { found, patched };
        const ix = state2.ix || DEFAULT_INDEX;
        if (state2.enabled) {
          albumCovers.note(value, url, request);
          noteHeader(value);
          learnUserId(value, url, request);
        }
        const changed = walk(value, {
          ix,
          onItem: applyItem,
          onObject: applyObject,
          onMasked: applyMasked,
          onHtml: (s) => transformHtml(s, applyItem, ix)
        });
        let answered = false;
        if (value && typeof value === "object") {
          const done = synthetic(JSON.stringify(value), url, request);
          if (done !== null) {
            for (const k of Object.keys(value)) delete value[k];
            Object.assign(value, JSON.parse(done));
            answered = true;
          }
        }
        const rooted = rootHook(value, url, request);
        const lyric = lyricsValue(value, url, request);
        report(url, before, value);
        return changed || rooted || lyric || answered;
      },
      /**
       * Patch `data-audio` attributes of elements that are already in the DOM (server-rendered rows on a hard page load).
       * This rewrites the data VK's player reads; it does not rewrite text VK already rendered into the row.
       */
      attributes(root) {
        const ix = state2.ix || DEFAULT_INDEX;
        let changed = 0;
        for (const el of root.querySelectorAll("[data-audio]")) {
          let arr;
          try {
            arr = JSON.parse(el.getAttribute("data-audio"));
          } catch {
            continue;
          }
          if (isAudioItem(arr, ix) && applyItem(arr)) {
            el.setAttribute("data-audio", JSON.stringify(arr));
            changed++;
          }
        }
        return changed;
      },
      get stats() {
        return { found, patched, inserted };
      }
    };
  }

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

  // src/inject/cover-fix.js
  var VK_COVER_HOST = /\.(?:vkuserphoto\.ru|userapi\.com)\//i;
  var SYNTH_OWNER2 = -1999999999;
  var DEBOUNCE_MS = 250;
  var POLL_MS = 700;
  var CONTROL_LABEL_RE = /пауз|воспроиз|след|пред|перемеш|повтор|добав|удалить|нравит|дизлайк|текст|подел|трансл|громк|звук|закрыть|ещё|меню|pause|play|next|prev|shuffle|repeat|like|dislike|add|remove|lyric|share|broadcast|volume|mute|close|more|menu/i;
  var COVER_LABEL_RE = /обложк|cover|альбом|album/i;
  function isCircular(el, rect, win) {
    const raw = String(win.getComputedStyle?.(el)?.borderTopLeftRadius || "0").trim();
    if (!raw) return false;
    const val = parseFloat(raw);
    if (!Number.isFinite(val) || val <= 0) return false;
    if (raw.includes("%")) return val >= 45;
    return val >= Math.min(rect.width, rect.height) * 0.45;
  }
  function hasBoxStyle(el, win) {
    const cs = win.getComputedStyle?.(el);
    if (!cs) return false;
    const bg = String(cs.backgroundColor || "").trim().toLowerCase();
    if (bg && bg !== "transparent" && bg !== "rgba(0, 0, 0, 0)" && bg !== "rgba(0,0,0,0)") return true;
    if (parseFloat(String(cs.borderTopLeftRadius || "0")) > 0) return true;
    if (parseFloat(String(cs.borderTopWidth || "0")) > 0) return true;
    return false;
  }
  function findPlaceholderBox(titleEl, { win = window, artist = "" } = {}) {
    if (!titleEl) return null;
    const doc = win.document;
    const titleRect = titleEl.getBoundingClientRect();
    if (!titleRect || titleRect.width <= 0 || titleRect.height <= 0) return null;
    const artistLower = typeof artist === "string" ? artist.trim().toLowerCase() : "";
    const isCoverSlotRect = (rect) => rect && rect.width >= 32 && rect.width <= 120 && rect.height >= 32 && rect.height <= 120 && Math.abs(rect.width - rect.height) <= 10 && rect.right <= titleRect.left + 16 && titleRect.left - rect.right <= 56 && rect.bottom >= titleRect.top - 12 && rect.top <= titleRect.bottom + 36;
    const isControlButton = (el) => {
      const btn = el.closest?.('button, [role="button"]');
      if (!btn || btn.contains(titleEl)) return false;
      const label = `${btn.getAttribute?.("aria-label") || ""} ${btn.getAttribute?.("title") || ""} ${btn.getAttribute?.("data-testid") || ""}`;
      if (COVER_LABEL_RE.test(label)) return false;
      if (CONTROL_LABEL_RE.test(label)) return true;
      const bRect = btn.getBoundingClientRect();
      if (bRect && bRect.width > 0 && bRect.height > 0 && isCircular(btn, bRect, win)) return true;
      return false;
    };
    const inValidContext = (row) => {
      if (artistLower && row.textContent && row.textContent.toLowerCase().includes(artistLower)) return true;
      for (let el = row, k = 0; el && k < 14; el = el.parentElement, k++) {
        const tag = el.tagName;
        if (tag === "HEADER" || tag === "FOOTER" || el.getAttribute?.("role") === "dialog") return true;
        const cls = String(el.getAttribute?.("class") || "");
        if (/player|lyrics|audio_page_player|top_audio/i.test(cls)) return true;
        const cs = win.getComputedStyle?.(el);
        if (cs && (cs.position === "fixed" || cs.position === "sticky")) return true;
      }
      for (let el = row, k = 0; el && k < 3; el = el.parentElement, k++) {
        if (el.querySelector?.('input[type="range"], [role="slider"], [aria-label*="\u041F\u0430\u0443\u0437"], [aria-label*="\u0412\u043E\u0441\u043F\u0440\u043E\u0438\u0437"], [aria-label*="Pause"], [aria-label*="Play"]')) return true;
      }
      return false;
    };
    for (let row = titleEl.parentElement, i = 0; row && row !== doc?.body && row !== doc?.documentElement && i < 10; row = row.parentElement, i++) {
      let hasLoadedCover = false;
      for (const img of row.querySelectorAll("img")) {
        if (img.complete && img.naturalWidth > 0 && isCoverSlotRect(img.getBoundingClientRect())) {
          hasLoadedCover = true;
          break;
        }
      }
      if (hasLoadedCover) return null;
      if (!inValidContext(row)) continue;
      const candidates = [];
      for (const svg of row.querySelectorAll("svg")) {
        if (isControlButton(svg)) continue;
        let bestForSvg = null;
        for (let box = svg.parentElement, j = 0; box && box !== row && j < 7; box = box.parentElement, j++) {
          if (box.contains(titleEl)) break;
          if (isControlButton(box)) break;
          const rect = box.getBoundingClientRect();
          if (!isCoverSlotRect(rect)) continue;
          if (isCircular(box, rect, win)) continue;
          const imgs = box.querySelectorAll("img");
          if ([...imgs].some((img) => img.complete && img.naturalWidth > 0)) continue;
          const cand = {
            box,
            rect,
            gap: Math.max(0, titleRect.left - rect.right),
            area: rect.width * rect.height,
            styled: hasBoxStyle(box, win)
          };
          if (!bestForSvg || cand.styled && !bestForSvg.styled || cand.styled === bestForSvg.styled && cand.area >= bestForSvg.area) {
            bestForSvg = cand;
          }
        }
        if (bestForSvg) candidates.push(bestForSvg);
      }
      if (candidates.length) {
        candidates.sort((a, b) => {
          if (Math.abs(a.gap - b.gap) > 6) return a.gap - b.gap;
          if (a.styled !== b.styled) return a.styled ? -1 : 1;
          return b.area - a.area;
        });
        return candidates[0].box;
      }
    }
    return null;
  }
  function installPlayerCoverFix({ state: state2, covers = null, win = window }) {
    const doc = win.document;
    if (!doc) return () => {
    };
    let observer = null;
    let timer2 = 0;
    let interval = 0;
    const clearApplied = () => {
      for (const el of doc.querySelectorAll("[data-fck-cover]")) {
        el.style.backgroundImage = "";
        el.style.backgroundSize = "";
        el.style.backgroundPosition = "";
        el.style.backgroundRepeat = "";
        el.style.overflow = "";
        delete el.dataset.fckCover;
      }
      for (const hidden of doc.querySelectorAll("[data-fck-hidden]")) {
        hidden.style.opacity = "";
        delete hidden.dataset.fckHidden;
      }
    };
    const currentCover = () => {
      let cur = null;
      try {
        cur = win.getAudioPlayer?.()?.getCurrentAudio?.();
      } catch {
        return null;
      }
      if (!Array.isArray(cur) || cur.length < 15) return null;
      const title = typeof cur[3] === "string" ? cur[3].trim() : "";
      if (!title) return null;
      const rawArtist = typeof cur[4] === "string" ? cur[4].trim() : "";
      const artist = rawArtist.split(/\s*(?:,|&|feat\.?)\s*/i)[0].trim();
      const raw14 = typeof cur[14] === "string" ? cur[14] : "";
      let url = raw14.split(",").map((s) => s.trim()).find((s) => /^https?:\/\//i.test(s) || /^blob:/i.test(s) || /^data:image\//i.test(s)) || "";
      if (!url && state2.synth) {
        const synth = state2.synth.get(`${cur[1]}_${cur[0]}`);
        if (synth?.thumb?.photo_600 && (/^https?:\/\//i.test(synth.thumb.photo_600) || /^blob:/i.test(synth.thumb.photo_600) || /^data:image\//i.test(synth.thumb.photo_600))) url = synth.thumb.photo_600;
      }
      if (!url || !/^(?:https:|blob:|data:image\/)/i.test(url)) return null;
      if (cur[1] !== SYNTH_OWNER2 && VK_COVER_HOST.test(url)) return null;
      if (covers && isProxyCoverUrl(url)) {
        const cached = covers.getSync(url);
        if (cached) url = cached;
        else covers.load(url).then((u) => {
          if (u) schedule();
        });
      }
      return { title, plainTitle: unmarked(title), artist, url };
    };
    const applyCover = (box, url) => {
      if (box.dataset.fckCover !== url) {
        box.dataset.fckCover = url;
        box.style.backgroundImage = `url("${url.replace(/"/g, '\\"')}")`;
        box.style.backgroundSize = "cover";
        box.style.backgroundPosition = "center";
        box.style.backgroundRepeat = "no-repeat";
        box.style.overflow = "hidden";
      }
      for (const svg of box.querySelectorAll("svg")) {
        if (svg.dataset.fckHidden !== "1") {
          svg.style.opacity = "0";
          svg.dataset.fckHidden = "1";
        }
      }
      for (const img of box.querySelectorAll("img")) {
        if ((!img.complete || img.naturalWidth === 0) && img.dataset.fckHidden !== "1") {
          img.style.opacity = "0";
          img.dataset.fckHidden = "1";
        }
      }
    };
    const sync = () => {
      timer2 = 0;
      if (!doc.body) return;
      if (!state2.enabled) {
        if (doc.querySelector("[data-fck-cover], [data-fck-hidden]")) clearApplied();
        return;
      }
      const info = currentCover();
      if (!info) {
        if (doc.querySelector("[data-fck-cover], [data-fck-hidden]")) clearApplied();
        return;
      }
      const active = /* @__PURE__ */ new Set();
      const walker = doc.createTreeWalker(
        doc.body,
        4
        /* SHOW_TEXT */
      );
      let node;
      let steps = 0;
      while ((node = walker.nextNode()) && steps++ < 25e3) {
        const v = node.nodeValue ? node.nodeValue.trim() : "";
        if (!v || v !== info.title && v !== info.plainTitle && unmarked(v) !== info.plainTitle) continue;
        const box = findPlaceholderBox(node.parentElement, { win, artist: info.artist });
        if (box) active.add(box);
      }
      for (const el of doc.querySelectorAll("[data-fck-cover]")) {
        if (!active.has(el) || el.dataset.fckCover !== info.url) {
          el.style.backgroundImage = "";
          el.style.backgroundSize = "";
          el.style.backgroundPosition = "";
          el.style.backgroundRepeat = "";
          el.style.overflow = "";
          delete el.dataset.fckCover;
          for (const hidden of el.querySelectorAll("[data-fck-hidden]")) {
            hidden.style.opacity = "";
            delete hidden.dataset.fckHidden;
          }
        }
      }
      for (const box of active) applyCover(box, info.url);
    };
    const schedule = () => {
      if (!timer2) timer2 = setTimeout(sync, DEBOUNCE_MS);
    };
    const start = () => {
      if (!doc.documentElement || typeof win.MutationObserver !== "function") return;
      observer = new win.MutationObserver(schedule);
      observer.observe(doc.documentElement, { childList: true, subtree: true, characterData: true });
      interval = setInterval(sync, POLL_MS);
      sync();
    };
    if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", start, { once: true });
    else start();
    return () => {
      if (timer2) clearTimeout(timer2);
      if (interval) clearInterval(interval);
      observer?.disconnect();
      clearApplied();
    };
  }
  var CSP_COVER_SELECTOR = 'img[src*="avatars.yandex.net"], [style*="avatars.yandex.net"], img[src*="music-avatars.music.yandex.net"], [style*="music-avatars.music.yandex.net"], img[src*="raw.githubusercontent.com"], [style*="raw.githubusercontent.com"]';
  var BG_URL_RE = /url\(\s*(['"]?)(https:\/\/[^'")\s]+)\1\s*\)/gi;
  function hostOf(url) {
    try {
      return new URL(url).hostname.toLowerCase();
    } catch {
      return "";
    }
  }
  function installCspCoverFix({ state: state2, covers, win = window }) {
    const doc = win.document;
    if (!doc || !covers) return () => {
    };
    const cspBlockedHosts = /* @__PURE__ */ new Set();
    let observer = null;
    let timer2 = 0;
    const replaceImg = (img) => {
      const src = img.getAttribute?.("src") || img.src || "";
      if (!isProxyCoverUrl(src)) return;
      const cached = covers.getSync(src);
      const host = hostOf(src);
      const needsFix = Boolean(cached) || cspBlockedHosts.has(host) || img.complete && img.naturalWidth === 0;
      if (!needsFix) return;
      if (cached) {
        if (img.src !== cached) img.src = cached;
        return;
      }
      covers.load(src).then((usable) => {
        if (usable && (img.getAttribute?.("src") === src || img.src === src)) img.src = usable;
      });
    };
    const replaceBg = (el) => {
      const raw = el.style?.backgroundImage || "";
      if (!raw || !raw.includes("https://")) return;
      BG_URL_RE.lastIndex = 0;
      const urls = [];
      let m;
      while (m = BG_URL_RE.exec(raw)) {
        if (isProxyCoverUrl(m[2])) urls.push(m[2]);
      }
      if (!urls.length) return;
      let next = raw;
      let changed = false;
      for (const u of new Set(urls)) {
        const cached = covers.getSync(u);
        if (cached) {
          next = next.split(u).join(cached);
          changed = true;
        } else if (cspBlockedHosts.has(hostOf(u))) {
          covers.load(u).then((usable) => {
            if (usable && el.style?.backgroundImage?.includes(u)) {
              el.style.backgroundImage = el.style.backgroundImage.split(u).join(usable);
            }
          });
        }
      }
      if (changed && el.style.backgroundImage !== next) el.style.backgroundImage = next;
    };
    const scan = () => {
      timer2 = 0;
      if (!state2.enabled || !doc.body) return;
      let nodes;
      try {
        nodes = doc.querySelectorAll(CSP_COVER_SELECTOR);
      } catch {
        return;
      }
      for (const el of nodes) {
        if (el.tagName === "IMG") replaceImg(el);
        if (el.style?.backgroundImage) replaceBg(el);
      }
    };
    const schedule = () => {
      if (!timer2) timer2 = setTimeout(scan, 150);
    };
    const onCsp = (e) => {
      const dir = String(e.effectiveDirective || e.violatedDirective || "");
      if (!dir.startsWith("img-src")) return;
      const host = hostOf(e.blockedURI || "");
      if (host === "avatars.yandex.net" || host === "music-avatars.music.yandex.net" || host === "raw.githubusercontent.com") {
        cspBlockedHosts.add(host);
        schedule();
      }
    };
    const onImgError = (e) => {
      const target = e.target;
      if (!target || target.tagName !== "IMG") return;
      const src = target.getAttribute?.("src") || target.src || "";
      if (!isProxyCoverUrl(src)) return;
      cspBlockedHosts.add(hostOf(src));
      replaceImg(target);
    };
    const start = () => {
      if (!doc.documentElement) return;
      doc.addEventListener("securitypolicyviolation", onCsp);
      doc.addEventListener("error", onImgError, true);
      if (typeof win.MutationObserver === "function") {
        observer = new win.MutationObserver(schedule);
        observer.observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["src", "style"] });
      }
      scan();
    };
    if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", start, { once: true });
    else start();
    return () => {
      if (timer2) clearTimeout(timer2);
      observer?.disconnect();
      doc.removeEventListener("securitypolicyviolation", onCsp);
      doc.removeEventListener("error", onImgError, true);
    };
  }

  // src/inject/hooks.js
  var VK_HOST = /(?:^|\.)vk\.(?:ru|com)$/i;
  function absolute(url, win, onForeign) {
    try {
      const u = new URL(String(url), win.location.href);
      if (u.origin === win.location.origin || VK_HOST.test(u.hostname)) return u.href;
      onForeign?.(u.hostname, u.href);
      return null;
    } catch {
      return null;
    }
  }
  function installHooks({ win = window, state: state2, engine: engine2, probe: probe2 = null, covers = null }) {
    const XHR = win.XMLHttpRequest.prototype;
    const originalOpen = XHR.open;
    const originalFetch = win.fetch;
    const getters = {};
    const urls = /* @__PURE__ */ new WeakMap();
    const cache = /* @__PURE__ */ new WeakMap();
    const jsonDone = /* @__PURE__ */ new WeakSet();
    const wanted = (href) => state2.jsonRe.test(href) || href.includes("/audio") || href.includes("music");
    const foreign = probe2 ? (host, href) => probe2.foreign(host, href) : void 0;
    const sniffed = /* @__PURE__ */ new WeakSet();
    const syncRequests = /* @__PURE__ */ new WeakSet();
    let sniffBudget = 150;
    let bodyBudget = 400;
    const LYRICS_CALL = /audio\.getLyrics/;
    const lyricsHold = (href, body) => {
      try {
        if (!state2.enabled || !state2.lyrics) return null;
        const text = bodyToString(body);
        if (LYRICS_CALL.test(href)) return state2.lyrics.prefetch(requestParams(href, text));
        if (/batch\.call/.test(href) && text.includes("audio.getLyrics")) {
          const reqs = batchRequests(text);
          if (!reqs) return null;
          const waits = [];
          for (const one of reqs) {
            if (one.method !== "audio.getLyrics") continue;
            const p = state2.lyrics.prefetch(flatParams(one));
            if (p) waits.push(p);
          }
          return waits.length ? Promise.all(waits) : null;
        }
        return null;
      } catch {
        return null;
      }
    };
    const bodies = /* @__PURE__ */ new WeakMap();
    const requestOf = (href, body) => {
      let params;
      return {
        body,
        get params() {
          return params ??= requestParams(href, body);
        }
      };
    };
    const noteSynthetic = (href, body) => {
      if (probe2 && state2.synth && state2.synth.size && (mentionsSynthetic(body) || mentionsSynthetic(href))) probe2.fake(href, body);
    };
    const run = (href, text, request) => {
      const before = engine2.stats;
      const out = engine2.text(text, href, request);
      const after = engine2.stats;
      probe2?.result(href, after.found - before.found, after.patched - before.patched, text.length);
      if (probe2) probe2.shape(href, text);
      if (state2.debug && probe2 && after.found === before.found) probe2.sniff(href, text);
      return out;
    };
    const originalSend = XHR.send;
    XHR.send = function(body) {
      try {
        const href = urls.get(this);
        if (href) {
          const bodyStr = bodyToString(body);
          if (bodyStr) bodies.set(this, bodyStr);
          noteSynthetic(href, bodyStr);
          if (state2.debug && probe2 && bodyBudget > 0) {
            bodyBudget--;
            probe2.body(href, bodyStr);
          }
          const hold = syncRequests.has(this) ? null : lyricsHold(href, bodyStr);
          if (hold) {
            const self = this;
            const args = arguments;
            hold.then(() => {
              try {
                originalSend.apply(self, args);
              } catch {
              }
            });
            return void 0;
          }
        }
      } catch {
      }
      return originalSend.apply(this, arguments);
    };
    XHR.open = function(method, url, ...rest) {
      const href = absolute(url, win, foreign);
      if (href) probe2?.seen(href, wanted(href));
      if (href) urls.set(this, href);
      else urls.delete(this);
      if (rest[0] === false) syncRequests.add(this);
      return originalOpen.call(this, method, url, ...rest);
    };
    for (const prop of ["responseText", "response"]) {
      const descriptor = Object.getOwnPropertyDescriptor(XHR, prop);
      if (!descriptor || !descriptor.get) continue;
      getters[prop] = descriptor;
      Object.defineProperty(XHR, prop, {
        configurable: true,
        enumerable: descriptor.enumerable,
        get() {
          const value = descriptor.get.call(this);
          if (this.readyState !== 4 || value == null) return value;
          const href = urls.get(this);
          if (!href) return value;
          if (!wanted(href)) {
            if (state2.debug && probe2 && !sniffed.has(this) && sniffBudget > 0) {
              sniffed.add(this);
              sniffBudget--;
              try {
                probe2.sniff(href, value);
              } catch {
              }
            }
            return value;
          }
          try {
            if (typeof value === "string") {
              const hit = cache.get(this);
              if (hit && hit.raw === value) return hit.out;
              const out = run(href, value, requestOf(href, bodies.get(this)));
              const withCovers = out !== value && covers ? covers.rewriteTextSync(out) : out;
              cache.set(this, { raw: value, out: withCovers });
              return withCovers;
            }
            if (prop === "response" && this.responseType === "json" && typeof value === "object" && !jsonDone.has(value)) {
              jsonDone.add(value);
              engine2.json(value, href, requestOf(href, bodies.get(this)));
            }
          } catch (error) {
            if (state2.verbose) console.warn("[FckCensor VK] XHR transform failed", error);
          }
          return value;
        }
      });
    }
    if (typeof originalFetch === "function") {
      win.fetch = function(input, init) {
        let href = null;
        try {
          href = absolute(typeof input === "string" || input instanceof win.URL ? input : input && input.url, win, foreign);
        } catch {
          href = null;
        }
        const bodyStr = href ? bodyToString(init && init.body) : "";
        const hold = href ? lyricsHold(href, bodyStr) : null;
        const self = this;
        const args = arguments;
        const promise = hold ? hold.then(() => originalFetch.apply(self, args)) : originalFetch.apply(this, arguments);
        if (href) probe2?.seen(href, wanted(href));
        if (href) {
          try {
            noteSynthetic(href, bodyStr);
          } catch {
          }
        }
        if (href && state2.debug && probe2 && bodyBudget > 0) {
          try {
            bodyBudget--;
            probe2.body(href, bodyStr);
          } catch {
          }
        }
        if (href && !wanted(href) && state2.debug && probe2 && sniffBudget > 0) {
          sniffBudget--;
          promise.then((r) => r.clone().text()).then((t) => probe2.sniff(href, t)).catch(() => {
          });
        }
        if (!href || !wanted(href)) return promise;
        return promise.then(async (response) => {
          try {
            const type = response.headers.get("content-type") || "";
            if (type && !/json|text|javascript|html/i.test(type)) return response;
            const text = await response.clone().text();
            const out = run(href, text, requestOf(href, bodyStr));
            if (out === text) return response;
            const withCovers = covers ? await covers.rewriteTextAsync(out) : out;
            const headers = new Headers(response.headers);
            headers.delete("content-length");
            headers.delete("content-encoding");
            const copy = new Response(withCovers, {
              status: response.status >= 400 ? 200 : response.status,
              statusText: response.status >= 400 ? "OK" : response.statusText,
              headers
            });
            try {
              Object.defineProperty(copy, "url", { value: response.url });
            } catch {
            }
            return copy;
          } catch (error) {
            if (state2.verbose) console.warn("[FckCensor VK] fetch transform failed", error);
            return response;
          }
        });
      };
    }
    return () => {
      XHR.open = originalOpen;
      XHR.send = originalSend;
      for (const [prop, descriptor] of Object.entries(getters)) Object.defineProperty(XHR, prop, descriptor);
      if (typeof originalFetch === "function") win.fetch = originalFetch;
    };
  }

  // src/inject/lyrics.js
  var KNOWN_LIMIT = 4e3;
  var HOLD_MS = 6e3;
  function createLyrics({ state: state2, load }) {
    const known = /* @__PURE__ */ new Map();
    const byTrackId = /* @__PURE__ */ new Map();
    const cache = /* @__PURE__ */ new Map();
    const metaCache = /* @__PURE__ */ new Map();
    const lastTrace = /* @__PURE__ */ new Map();
    const pending2 = /* @__PURE__ */ new Map();
    const warm = (cacheKey, query) => {
      if (cache.has(cacheKey)) return Promise.resolve(cache.get(cacheKey));
      let p = pending2.get(cacheKey);
      if (!p) {
        p = Promise.race([load(query), new Promise((resolve) => setTimeout(() => resolve({ lines: null, timestamps: [], source: "", trace: "page-timeout" }), HOLD_MS))]).then((res) => {
          pending2.delete(cacheKey);
          const lines = Array.isArray(res) ? res : res && Array.isArray(res.lines) ? res.lines : [];
          const timestamps = !Array.isArray(res) && res && Array.isArray(res.timestamps) ? res.timestamps : [];
          const source = !Array.isArray(res) && res && typeof res.source === "string" ? res.source : "";
          const trace = !Array.isArray(res) && res && typeof res.trace === "string" ? res.trace : "";
          if (trace) lastTrace.set(cacheKey, trace);
          const ok = lines.length ? lines : [];
          if (ok.length) {
            cache.set(cacheKey, ok);
            metaCache.set(cacheKey, { source, trace, timestamps });
          }
          return ok;
        }).catch(() => {
          pending2.delete(cacheKey);
          lastTrace.set(cacheKey, "page-err");
          return [];
        });
        pending2.set(cacheKey, p);
      }
      return p;
    };
    return {
      /** A track went by in a response of VK: remember what VK called it. */
      note(key, title, artist, duration, trackId) {
        if (typeof key !== "string") return;
        const cleanTitle = unmarked(title);
        known.delete(key);
        known.set(key, [cleanTitle, artist, duration]);
        if (trackId !== void 0 && trackId !== null) byTrackId.set(String(trackId), key);
        if (known.size > KNOWN_LIMIT) {
          known.delete(known.keys().next().value);
          if (byTrackId.size > KNOWN_LIMIT * 2) byTrackId.clear();
        }
      },
      /** The request's parameters -> { key, url, title, artist, duration, known, cacheKey }. */
      find(params) {
        const { keys, numbers } = lyricCandidates(params);
        let key = keys.find((k) => known.has(k));
        if (!key) {
          for (const n of numbers) if (byTrackId.has(n)) key = byTrackId.get(n);
        }
        let meta = key ? known.get(key) : null;
        if (!meta && state2.synth && state2.synth.size) {
          const sKey = keys.find((k) => state2.synth.has(k));
          if (sKey) {
            const tr = state2.synth.get(sKey);
            key = sKey;
            meta = [unmarked(tr.title), tr.artist, Number(tr.duration) || 0];
          }
        }
        if (!meta) return { key: "", url: "", title: "", artist: "", duration: 0, known: false, cacheKey: "" };
        const [title, artist, duration] = meta;
        const names = state2.names;
        const url = names && typeof names.lyricsFor === "function" ? names.lyricsFor(title, artist, duration) || "" : "";
        const cacheKey = url || (title && artist ? `lrclib:${artist}\0${title}` : "");
        return { key, url, title, artist, duration: Number(duration) || 0, known: true, cacheKey };
      },
      /** Lines that are already here for this request, or undefined. */
      linesFor(params) {
        const hit = this.find(params);
        return hit.cacheKey && cache.has(hit.cacheKey) ? cache.get(hit.cacheKey) : void 0;
      },
      /** Source/trace metadata for the last lookup of this request's track. */
      metaFor(params) {
        const hit = this.find(params);
        if (!hit.cacheKey) return null;
        if (metaCache.has(hit.cacheKey)) return metaCache.get(hit.cacheKey);
        return lastTrace.has(hit.cacheKey) ? { source: "", trace: lastTrace.get(hit.cacheKey), timestamps: [] } : null;
      },
      /** A promise for the lines of the request's track when they still have to be fetched, else null (nothing to wait for). */
      prefetch(params) {
        const hit = this.find(params);
        if (!hit.cacheKey || cache.has(hit.cacheKey)) return null;
        if (!hit.url && (!hit.title || !hit.artist)) return null;
        return warm(hit.cacheKey, { url: hit.url, title: hit.title, artist: hit.artist, duration: hit.duration });
      },
      get size() {
        return known.size;
      }
    };
  }

  // src/inject/probe.js
  var MAX_ENDPOINTS = 80;
  var MAX_SNIFF_BYTES = 8e6;
  var MAX_VISITED = 2e4;
  function maskPath(href) {
    try {
      const u = new URL(href, "https://x.invalid");
      const path = u.pathname.split("/").map((seg) => /^\d+$/.test(seg) ? "#" : seg.length >= 16 && /[a-z]/i.test(seg) && /\d/.test(seg) && !seg.includes(".") ? "*" : seg.replace(/\d{6,}/g, "#")).join("/");
      const act = u.searchParams.get("act");
      return `${u.hostname}${path}${act && /^[\w-]{1,30}$/.test(act) ? `?act=${act}` : ""}`;
    } catch {
      return "unparsable-url";
    }
  }
  var typeOf = (v) => v === null ? "null" : Array.isArray(v) ? `array(${v.length})` : typeof v;
  function urlKind(v) {
    if (typeof v !== "string") return typeOf(v);
    if (v === "") return "empty";
    if (/audio_api_unavailable/.test(v)) return "audio_api_unavailable";
    if (/\.m3u8(\?|$)/i.test(v)) return "m3u8";
    if (/\.mp3(\?|$)/i.test(v)) return "mp3";
    return /^https?:/i.test(v) ? "https-other" : "other";
  }
  var maskHost = (h) => String(h).replace(/\d+/g, "#");
  function shapeOf(v, depth = 0, literals = false) {
    if (typeof v === "string") {
      const kind = urlKind(v);
      if (kind === "https-other" || kind === "m3u8" || kind === "mp3") {
        try {
          const u = new URL(v);
          const ext = (u.pathname.match(/\.([a-z0-9]{2,5})$/i) || [])[1];
          return `${kind}@${maskHost(u.hostname)}${ext && kind === "https-other" ? ` .${ext.toLowerCase()}` : ""}`;
        } catch {
          return kind;
        }
      }
      if (/^blob:/i.test(v)) return "blob";
      if (kind === "empty" || kind === "audio_api_unavailable") return kind;
      return literals && /^[a-z0-9_.\-/+]{1,16}$/i.test(v) ? `"${v}"` : "string";
    }
    if (v === null || typeof v !== "object") return typeOf(v);
    if (depth >= 8) return Array.isArray(v) ? `array(${v.length})` : "object";
    if (Array.isArray(v)) {
      if (v.length > 1 && v[0] !== null && typeof v[0] === "object" && !Array.isArray(v[0])) return [`\xD7${v.length}`, shapeOf(v[0], depth + 1, literals)];
      return [`\xD7${v.length}`, ...v.slice(0, v.length <= 40 ? 40 : 4).map((x) => shapeOf(x, depth + 1, literals))];
    }
    const out = {};
    for (const k of Object.keys(v).slice(0, 40)) out[k] = shapeOf(v[k], depth + 1, literals);
    return out;
  }
  function describeBlocks(root) {
    const kinds = /* @__PURE__ */ new Map();
    const stack = [root];
    let visited = 0;
    while (stack.length && visited++ < 4e3) {
      const v = stack.pop();
      if (v === null || typeof v !== "object") continue;
      if (!Array.isArray(v) && Array.isArray(v.blocks)) {
        for (const b of v.blocks.slice(0, 60)) {
          if (!b || typeof b !== "object") continue;
          const key = `${typeof b.data_type === "string" ? b.data_type : "?"}/${b.layout && typeof b.layout.name === "string" ? b.layout.name : "?"}`;
          if (kinds.has(key) || kinds.size >= 14) continue;
          const fields = Object.entries(b).map(([k, x]) => {
            if (/_ids$/.test(k) && Array.isArray(x)) {
              const first = x.find((y) => typeof y === "string");
              return `${k}[\xD7${x.length}${first ? ` e.g. ${first.replace(/\d+/g, "#").replace(/[a-z]+/gi, "a")}` : ""}]`;
            }
            return `${k}:${typeOf(x)}`;
          });
          kinds.set(key, fields.join(" "));
        }
      }
      for (const x of Array.isArray(v) ? v : Object.values(v)) stack.push(x);
    }
    if (!kinds.size) return null;
    return [...kinds].map(([k, f]) => `${k} { ${f} }`).join(" | ").slice(0, 3500);
  }
  function findStreams(root) {
    const stack = [root];
    let visited = 0;
    while (stack.length && visited++ < 5e3) {
      const v = stack.pop();
      if (v === null || typeof v !== "object") continue;
      if (!Array.isArray(v) && Array.isArray(v.audio_streams)) return v.audio_streams;
      for (const x of Array.isArray(v) ? v : Object.values(v)) stack.push(x);
    }
    return null;
  }
  function nearTracks(names, sample) {
    const artist = String(sample.artist || "").split(/\s*(?:,|&|feat\.?)\s*/i)[0];
    const list = names.forArtist(artist);
    if (!list.length) return { total: 0, near: [] };
    const near = list.filter((t) => !(sample.durationSec > 0 && t.durationSec > 0) || Math.abs(t.durationSec - sample.durationSec) <= 15).sort((a, b) => Math.abs(a.durationSec - sample.durationSec) - Math.abs(b.durationSec - sample.durationSec)).slice(0, 4).map((t) => ({ title: t.title.slice(0, 80), durationSec: t.durationSec }));
    return { total: list.length, near };
  }
  function describeRow(win, title) {
    const doc = win.document;
    if (!doc || !doc.body || typeof win.getComputedStyle !== "function") return null;
    const walker = doc.createTreeWalker(
      doc.body,
      4
      /* NodeFilter.SHOW_TEXT */
    );
    let node;
    let steps = 0;
    while ((node = walker.nextNode()) && steps++ < 2e4) {
      if (node.nodeValue && node.nodeValue.trim() === title && node.parentElement) {
        const parts = [];
        for (let el = node.parentElement, i = 0; el && i < 10; el = el.parentElement, i++) {
          const cs = win.getComputedStyle(el);
          const classes = String(el.getAttribute("class") || "").split(/\s+/).filter(Boolean).slice(0, 4).join(".").slice(0, 90);
          const extra = [];
          if (cs.opacity && cs.opacity !== "1") extra.push(`opacity=${cs.opacity}`);
          if (cs.filter && cs.filter !== "none") extra.push(`filter=${cs.filter.slice(0, 40)}`);
          if (i === 0 && cs.color) extra.push(`color=${cs.color}`);
          const attrs = ["aria-disabled", "disabled", "data-restricted"].filter((a) => el.hasAttribute && el.hasAttribute(a)).map((a) => `[${a}]`).join("");
          parts.push(`${el.tagName.toLowerCase()}${classes ? `.${classes}` : ""}${attrs}${extra.length ? ` {${extra.join(" ")}}` : ""}`);
        }
        const pics = [];
        let rowEl = node.parentElement;
        for (let i = 0; i < 10 && rowEl.parentElement && !rowEl.querySelector('img, [style*="background-image"]'); i++) rowEl = rowEl.parentElement;
        const hostOf2 = (u) => {
          try {
            return new URL(u, win.location.href).hostname.replace(/\d+/g, "#");
          } catch {
            return "?";
          }
        };
        for (const el of [...rowEl.querySelectorAll('img, [style*="background-image"]')].slice(0, 3)) {
          if (el.tagName === "IMG") pics.push(`img ${hostOf2(el.currentSrc || el.src || "")} ${el.naturalWidth || 0}x${el.naturalHeight || 0}`);
          else {
            const m = /url\(["']?([^"')]+)/.exec(el.getAttribute("style") || "");
            pics.push(`bg ${m ? hostOf2(m[1]) : "?"}`);
          }
        }
        return parts.join(" < ") + (pics.length ? ` || \u043E\u0431\u043B\u043E\u0436\u043A\u0430: ${pics.join("; ")}` : " || \u043E\u0431\u043B\u043E\u0436\u043A\u0430: \u043D\u0435\u0442 \u044D\u043B\u0435\u043C\u0435\u043D\u0442\u0430 \u0441 \u043A\u0430\u0440\u0442\u0438\u043D\u043A\u043E\u0439");
      }
    }
    return null;
  }
  var looksAudio = (o) => o !== null && typeof o === "object" && !Array.isArray(o) && typeof o.title === "string" && (typeof o.artist === "string" || Array.isArray(o.main_artists) || typeof o.performer === "string");
  function sniffValue(root, ix = DEFAULT_INDEX) {
    const out = { objects: 0, accepted: 0, arrays: 0, sampleKeys: null, sampleUrl: null, rejectedKeys: null, urlBearing: 0, urlKeys: null };
    const stack = [root];
    let visited = 0;
    while (stack.length && visited++ < MAX_VISITED) {
      const v = stack.pop();
      if (v === null || typeof v !== "object") continue;
      if (Array.isArray(v)) {
        if (isAudioItem(v, ix)) {
          out.arrays++;
          continue;
        }
        for (let i = v.length - 1; i >= 0; i--) stack.push(v[i]);
        continue;
      }
      if (typeof v.url === "string" && /vkuseraudio|\.m3u8|\.mp3|audio_api_unavailable/.test(v.url) && !looksAudio(v)) {
        out.urlBearing++;
        out.urlKeys ??= { ...Object.fromEntries(Object.entries(v).slice(0, 30).map(([k, x]) => [k, typeOf(x)])), "(url)": urlKind(v.url) };
      }
      if (looksAudio(v)) {
        out.objects++;
        const keys = Object.fromEntries(Object.entries(v).slice(0, 60).map(([k, x]) => [k, typeOf(x)]));
        if (isAudioObject(v)) {
          out.accepted++;
          out.sampleKeys ??= keys;
          out.sampleUrl ??= urlKind(v.url);
        } else out.rejectedKeys ??= keys;
      }
      for (const k in v) stack.push(v[k]);
    }
    return out;
  }
  function createProbe({ state: state2, win = window }) {
    const endpoints = /* @__PURE__ */ new Map();
    const foreign = /* @__PURE__ */ new Map();
    const timeline = [];
    const media = [];
    const patchedSamples = /* @__PURE__ */ new Map();
    let mediaWatched = false;
    const injectedUrls = /* @__PURE__ */ new Set();
    const blobKinds = { mediaSource: 0, blob: 0 };
    const foreignKinds = /* @__PURE__ */ new Map();
    const blocked = /* @__PURE__ */ new Map();
    try {
      win.addEventListener?.("securitypolicyviolation", (e) => {
        let host = "";
        try {
          host = new URL(e.blockedURI).hostname;
        } catch {
          host = String(e.blockedURI || "").slice(0, 20);
        }
        const key = `${host.replace(/\d+/g, "#")} (${String(e.effectiveDirective || e.violatedDirective || "").split(" ")[0]})`;
        if (blocked.size < 20 || blocked.has(key)) blocked.set(key, (blocked.get(key) || 0) + 1);
      });
    } catch {
    }
    const now = () => Math.round((win.performance?.now?.() ?? 0) / 100) / 10;
    const note = (text) => {
      timeline.push(`${now()} ${text}`);
      if (timeline.length > 60) timeline.shift();
    };
    const newGroup = () => ({ n: 0, matched: 0, keys: /* @__PURE__ */ new Map(), samples: [] });
    const groups = { noUrl: newGroup(), noCover: newGroup(), ok: newGroup() };
    let insertedTotal = 0;
    const masked = [];
    const insertNotes = /* @__PURE__ */ new Map();
    const fakeRequests = /* @__PURE__ */ new Map();
    const hlsSlots = /* @__PURE__ */ new Map();
    const arrayMisses = /* @__PURE__ */ new Map();
    const answers = /* @__PURE__ */ new Map();
    const coverHosts = /* @__PURE__ */ new Map();
    const brokenImages = /* @__PURE__ */ new Map();
    const hostOf2 = (address) => {
      try {
        return new URL(address, win.location?.href).hostname.replace(/\d+/g, "#");
      } catch {
        return "";
      }
    };
    try {
      win.document?.addEventListener(
        "error",
        (e) => {
          const el = e.target;
          if (!el || el.tagName !== "IMG") return;
          const key = `${hostOf2(el.currentSrc || el.src)}${el.crossOrigin != null ? " (crossorigin)" : ""}`;
          if (brokenImages.size < 12 || brokenImages.has(key)) brokenImages.set(key, (brokenImages.get(key) || 0) + 1);
        },
        true
      );
    } catch {
    }
    const lyricNotes = /* @__PURE__ */ new Map();
    const nameMisses = /* @__PURE__ */ new Map();
    const entry = (key) => {
      let e = endpoints.get(key);
      if (!e && endpoints.size < MAX_ENDPOINTS) {
        e = { n: 0, parsed: 0, found: 0, patched: 0, bytes: 0, read: false };
        endpoints.set(key, e);
      }
      return e;
    };
    return {
      /** A request to VK (or same origin) was started. `read` says whether its body is parsed for tracks. */
      seen(href, read) {
        const e = entry(maskPath(href));
        if (!e) return;
        e.n++;
        e.read = e.read || read;
        note(maskPath(href));
      },
      /** Diagnostic mode: which API methods does a request carry (execute / batch.call hide them in the body)? Names only, never values. */
      body(href, body) {
        const e = entry(maskPath(href));
        if (!e || body == null) return;
        let text = typeof body === "string" ? body : typeof body.toString === "function" && body instanceof win.URLSearchParams ? body.toString() : "";
        if (!text || text.length > 4e5) return;
        try {
          text = decodeURIComponent(text.replace(/\+/g, " "));
        } catch {
        }
        const methods = e.methods ??= [];
        for (const m of text.matchAll(/(?:"method"\s*:\s*"|API\.|method=)([a-zA-Z]+\.[a-zA-Z]+)/g)) {
          if (methods.length < 25 && !methods.includes(m[1])) methods.push(m[1]);
        }
      },
      /** A cover was put on a track: see once per host whether the page can load such pictures. */
      cover(address) {
        const host = hostOf2(address);
        if (!host || coverHosts.has(host) || coverHosts.size >= 6 || typeof win.Image !== "function") return;
        const result = { plain: "\u0436\u0434\u0451\u043C", cors: "\u0436\u0434\u0451\u043C" };
        coverHosts.set(host, result);
        for (const [name, mode] of [["plain", null], ["cors", "anonymous"]]) {
          const image = new win.Image();
          if (mode) image.crossOrigin = mode;
          image.onload = () => result[name] = "\u0437\u0430\u0433\u0440\u0443\u0437\u0438\u043B\u0430\u0441\u044C";
          image.onerror = () => result[name] = "\u041D\u0415 \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u043B\u0430\u0441\u044C";
          image.src = address;
        }
      },
      /** Tracks added to an artist list. */
      inserted(n) {
        insertedTotal += n;
      },
      /** Adding tracks to an answer was considered: the outcome (added N, or why not). */
      insertNote(href, text, kind) {
        const k = maskPath(href) + (kind ? ` (${kind})` : "");
        if (insertNotes.size < 12 || insertNotes.has(k)) insertNotes.set(k, text);
      },
      /** A request about something added: answered here, or left to VK because the method is not known. */
      answered(method, params, done) {
        const k = `${method} ${paramShapes(params)} -> ${done ? "\u043E\u0442\u0432\u0435\u0447\u0435\u043D\u043E" : "\u043D\u0435 \u0443\u043C\u0435\u044E \u043E\u0442\u0432\u0435\u0447\u0430\u0442\u044C"}`;
        if (answers.size < 20 || answers.has(k)) answers.set(k, (answers.get(k) || 0) + 1);
      },
      /** A request for the lyrics of a track (parameter names and the shape of their values only). */
      lyrics(note2) {
        const k = `${note2.params} | ${note2.action}`;
        const old = lyricNotes.get(k);
        if (old) old.n++;
        else if (lyricNotes.size < 10) lyricNotes.set(k, { ...note2, n: 1 });
      },
      /** A request that mentions an added track (the player asked VK about one): path only. */
      fake(href, body) {
        const text = typeof body === "string" ? body : body && typeof body.toString === "function" && Object.prototype.toString.call(body) === "[object URLSearchParams]" ? body.toString() : "";
        const methods = [...new Set([...text.matchAll(/(?:"|%22)method(?:"|%22)(?::|%3A)(?:"|%22)([A-Za-z]+\.[A-Za-z]+)/g)].map((m) => m[1]))].slice(0, 8);
        const k = [maskPath(href), methods.length ? `[${methods.join(", ")}]` : "", paramShapes(requestParams(href, text))].filter(Boolean).join(" ");
        if (fakeRequests.size < 20 || fakeRequests.has(k)) fakeRequests.set(k, (fakeRequests.get(k) || 0) + 1);
      },
      /** A title VK masks with asterisks (track or album): note it and whether the list gave the real one back. */
      maskedTitle(kind, title, artist, durationSec, restored) {
        if (masked.length >= 14 || typeof title !== "string") return;
        if (masked.some((m) => m.kind === kind && m.title === title && m.artist === artist)) return;
        masked.push({ kind, title: title.slice(0, 120), artist: String(artist ?? "").slice(0, 120), durationSec: Number(durationSec) || 0, restored: !!restored });
      },
      object(o, matched) {
        try {
          if (typeof o.title === "string" && o.title.includes("*")) this.maskedTitle("\u0442\u0440\u0435\u043A", o.title, o.artist, o.duration, matched);
          const g = o.url === "" || o.url === void 0 || o.url === null ? groups.noUrl : !o.thumb ? groups.noCover : groups.ok;
          if (g.n >= 500) return;
          g.n++;
          if (matched) g.matched++;
          if (g.samples.length < (g === groups.ok ? 3 : 12) && typeof o.title === "string") {
            g.samples.push({ title: o.title.slice(0, 120), artist: String(o.artist ?? "").slice(0, 120), durationSec: Number(o.duration) || 0, flag: o.content_restricted ?? null, matched: !!matched });
          }
          for (const [k, v] of Object.entries(o)) {
            let e = g.keys.get(k);
            if (!e) {
              if (g.keys.size >= 80) continue;
              e = { n: 0, types: /* @__PURE__ */ new Set(), vals: /* @__PURE__ */ new Set() };
              g.keys.set(k, e);
            }
            e.n++;
            e.types.add(typeOf(v));
            if ((typeof v === "number" || typeof v === "boolean") && e.vals.size < 6) e.vals.add(String(v));
          }
        } catch {
        }
      },
      /** The engine changed an item: remember which fields and what kind of address it had before and after. */
      patched(key, fields, urlBefore, urlAfter) {
        if (typeof urlAfter === "string" && urlAfter.startsWith("blob:") && injectedUrls.size < 50) injectedUrls.add(urlAfter);
        if (patchedSamples.size < 10 && !patchedSamples.has(key)) patchedSamples.set(key, { key, fields, urlBefore: urlKind(urlBefore), urlAfter: urlKind(urlAfter) });
      },
      /** Diagnostic mode: note what the page's media elements are asked to play and whether they fail. */
      watchMedia() {
        if (mediaWatched || !win.HTMLMediaElement) return;
        mediaWatched = true;
        const proto = win.HTMLMediaElement.prototype;
        const original = proto.play;
        proto.play = function(...args) {
          try {
            if (media.length < 12) {
              const src = this.currentSrc || this.src || "";
              let from = "";
              if (src.startsWith("blob:")) from = injectedUrls.has(src) ? "\u042D\u0422\u041E \u041D\u0410\u0428 \u0424\u0410\u0419\u041B" : "blob \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u044B (\u043E\u0431\u044B\u0447\u043D\u043E MediaSource/hls.js)";
              const item = { tag: this.tagName.toLowerCase(), src: src.startsWith("blob:") ? "blob:" : src ? maskPath(src) : this.srcObject ? "srcObject" : "\u0431\u0435\u0437 src", from };
              media.push(item);
              this.addEventListener("error", () => item.error = this.error ? this.error.code : "?", { once: true });
              this.addEventListener("loadedmetadata", () => item.durationSec = Math.round(this.duration || 0), { once: true });
            }
          } catch {
          }
          return original.apply(this, args);
        };
        const URLCtor = win.URL;
        const createObjectURL = URLCtor && URLCtor.createObjectURL;
        if (typeof createObjectURL === "function") {
          URLCtor.createObjectURL = function(obj) {
            try {
              if (win.MediaSource && obj instanceof win.MediaSource) blobKinds.mediaSource++;
              else blobKinds.blob++;
            } catch {
            }
            return createObjectURL.apply(this, arguments);
          };
        }
      },
      /** Diagnostic mode: structure (names and types only) of a response we parsed. */
      shape(href, text) {
        const e = entry(maskPath(href));
        if (!e || typeof text !== "string" || text.length > MAX_SNIFF_BYTES) return;
        e.shapeTries = (e.shapeTries || 0) + 1;
        if (e.shapeTries > 12 || (e.shapes || []).length >= 4) return;
        try {
          const value = JSON.parse(text.replace(/^\s*<!--/, "").replace(/^<!json>/, ""));
          const blocks = describeBlocks(value);
          const hasItems = Array.isArray(value?.payload?.[1]?.[0]) ? `|n=${value.payload[1][0].length > 0 ? 1 : 0}` : "";
          const signature = `${Object.keys(value && typeof value === "object" ? value.response || value : {}).slice(0, 30).join(",")}|${blocks || ""}${hasItems}`.slice(0, 600);
          e.sigs ??= [];
          if (e.sigs.includes(signature)) return;
          e.sigs.push(signature);
          const out = JSON.stringify(shapeOf(value));
          const shape2 = out.length > 4500 ? `${out.slice(0, 4500)}\u2026` : out;
          (e.shapes ??= []).push({ shape: shape2, blocks });
          if (!e.shape) {
            e.shape = shape2;
            if (blocks) e.blocks = blocks;
          }
          const streams = !e.streams && findStreams(value);
          if (streams) {
            const counts = /* @__PURE__ */ new Map();
            for (const x of streams.slice(0, 20)) {
              const k = JSON.stringify(shapeOf(x, 0, true));
              counts.set(k, (counts.get(k) || 0) + 1);
            }
            e.streams = [...counts].map(([k, n]) => `\xD7${n} ${k}`).join(" | ").slice(0, 2500);
          }
        } catch {
        }
      },
      /** A request to some other host (counted by host only). */
      foreign(host, href) {
        if (foreign.size < 30 || foreign.has(host)) foreign.set(host, (foreign.get(host) || 0) + 1);
        if (href && /audio|media|mycdn|vkuser/i.test(host)) note(`(\u0447\u0443\u0436\u043E\u0439 \u0445\u043E\u0441\u0442) ${maskPath(href)}`);
        if (href) {
          try {
            const ext = (new URL(href).pathname.match(/\.([a-z0-9]{2,5})$/i) || [])[1] || "\u0431\u0435\u0437 \u0440\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u0438\u044F";
            const k = `${maskHost(host)} .${ext.toLowerCase()}`;
            if (foreignKinds.size < 30 || foreignKinds.has(k)) foreignKinds.set(k, (foreignKinds.get(k) || 0) + 1);
          } catch {
          }
        }
      },
      /** Result of the engine for a body we did read. */
      result(href, foundDelta, patchedDelta, bytes) {
        const e = entry(maskPath(href));
        if (!e) return;
        e.parsed++;
        e.found += foundDelta;
        e.patched += patchedDelta;
        e.bytes = Math.max(e.bytes, bytes || 0);
      },
      /** Diagnostic mode: look inside a body regardless of the URL filter. Accepts text or an already parsed value. */
      sniff(href, body) {
        const e = entry(maskPath(href));
        if (!e || e.sniff && (e.sniff.objects || e.sniff.arrays || e.sniff.urlBearing)) return;
        try {
          let value = body;
          if (typeof body === "string") {
            if (body.length > MAX_SNIFF_BYTES || !(body.includes('"title"') || /audio_api_unavailable|\.m3u8|vkuseraudio/.test(body))) return;
            value = JSON.parse(body.replace(/^\s*<!--/, "").replace(/^<!json>/, ""));
          }
          const s = sniffValue(value, state2.ix);
          e.sniff = s.objects || s.arrays || s.urlBearing ? s : { objects: 0, accepted: 0, arrays: 0, urlBearing: 0 };
          e.bytes = Math.max(e.bytes, typeof body === "string" ? body.length : 0);
        } catch {
        }
      },
      /** Diagnostic mode: a VK item was looked up by name and not matched. Only items whose title is in the list are kept. */
      nameMiss(title, artist, duration) {
        const names = state2.names;
        if (!names || nameMisses.size >= 20 || typeof title !== "string") return;
        const why = names.explain(title);
        if (!why) return;
        const key = `${title}\0${artist}`;
        if (!nameMisses.has(key)) nameMisses.set(key, { vk: { title: title.slice(0, 120), artist: String(artist).slice(0, 120), durationSec: Number(duration) || 0 }, list: why });
      },
      /**
       * Positional tracks (reload_audios, the answer the player plays from): the shape of their playlist slots, and the ones NOT matched
       * although the list knows their artist (title and length are those of the user's own track list, only these few are kept).
       */
      arrayItem(item, ix, matched) {
        try {
          for (const i of playlistSlotIndexes(item, ix)) {
            if (!hlsSlots.has(i)) hlsSlots.set(i, String(item[i]).replace(/https?:(?:\\?\/){2}[^"'\s]*/g, "<\u0430\u0434\u0440\u0435\u0441>").replace(/\d+/g, "#").replace(/[A-Za-z0-9_-]{8,}/g, "*").slice(0, 90));
          }
          const names = state2.names;
          if (matched || !names || typeof names.forArtist !== "function" || arrayMisses.size >= 12) return;
          const artist = String(item[ix.artist]).replace(/<[^>]*>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim();
          const sample = { artist, durationSec: Number(item[ix.duration]) || 0 };
          const near = nearTracks(names, sample);
          if (!near.total) return;
          const key = `${item[ix.title]}\0${artist}`;
          if (!arrayMisses.has(key)) arrayMisses.set(key, { title: String(item[ix.title]).slice(0, 100), artist: artist.slice(0, 100), durationSec: sample.durationSec, near });
        } catch {
        }
      },
      snapshot() {
        const describe = (e) => `${[...e.types].join("/")}${e.vals.size ? `=${[...e.vals].sort().join(",")}` : ""}`;
        const restricted = [];
        for (const [name, g] of [["\u0431\u0435\u0437 \u0430\u0434\u0440\u0435\u0441\u0430 \u0437\u0432\u0443\u043A\u0430", groups.noUrl], ["\u0431\u0435\u0437 \u043E\u0431\u043B\u043E\u0436\u043A\u0438", groups.noCover]]) {
          if (!g.n) continue;
          const onlyBad = [];
          const onlyOk = [];
          const differ = [];
          for (const [k, e] of g.keys) {
            const other = groups.ok.keys.get(k);
            if (!other) onlyBad.push(`${k}(${describe(e)})`);
            else if (describe(e) !== describe(other)) differ.push(`${k}: \u044D\u0442\u0438 ${describe(e)} | \u043E\u0431\u044B\u0447\u043D\u044B\u0435 ${describe(other)}`);
          }
          for (const [k, e] of groups.ok.keys) if (!g.keys.has(k)) onlyOk.push(`${k}(${describe(e)})`);
          restricted.push({ name, n: g.n, matched: g.matched, ok: groups.ok.n, samples: g.samples.map((x) => ({ ...x, list: state2.names ? state2.names.explain(x.title) : void 0, near: state2.names && typeof state2.names.forArtist === "function" && !x.matched ? nearTracks(state2.names, x) : void 0 })), onlyBad: onlyBad.slice(0, 40), onlyOk: onlyOk.slice(0, 40), differ: differ.slice(0, 30) });
        }
        const resources = [];
        try {
          for (const r of win.performance.getEntriesByType("resource")) {
            if (/\.(?:mp3|m3u8|aac|ogg|m4a|ts)(?:\?|$)/i.test(r.name) || r.initiatorType === "audio" || /audio|media/i.test(new URL(r.name).hostname)) {
              resources.push(`${r.initiatorType}: ${maskPath(r.name)}`);
              if (resources.length >= 25) break;
            }
          }
        } catch {
        }
        const rows = win.document ? [...win.document.querySelectorAll("[data-audio]")] : [];
        const audioEls = win.document ? [...win.document.querySelectorAll("audio")] : [];
        return {
          page: `${win.location.hostname}${maskPath(win.location.href).replace(/^[^/]*/, "")}`,
          state: { enabled: state2.enabled, patches: state2.patches.size, names: state2.names ? state2.names.size : 0, jsonPattern: state2.jsonRe.source },
          dataAudioElements: rows.length,
          audioElements: audioEls.map((a) => a.currentSrc ? `${a.currentSrc.split(":")[0]}: ${maskPath(a.currentSrc)}` : "no src").slice(0, 5),
          mediaRequests: resources,
          endpoints: [...endpoints].map(([path, e]) => ({ path, ...e })),
          foreignHosts: Object.fromEntries(foreign),
          foreignKinds: Object.fromEntries(foreignKinds),
          objectUrls: { ...blobKinds },
          masked: masked.map((m) => {
            const names = state2.names;
            const first = m.title.trim().charAt(0).toLowerCase();
            const same = names && typeof names.forArtist === "function" ? names.forArtist(m.artist.split(/,| feat/)[0]).filter((t) => t.title.trim().charAt(0).toLowerCase() === first) : [];
            return { ...m, sameLetter: same.slice(0, 4).map((t) => ({ title: t.title.slice(0, 80), album: String(t.album || "").slice(0, 80), durationSec: t.durationSec })) };
          }),
          blockedByPolicy: Object.fromEntries(blocked),
          nameMisses: [...nameMisses.values()],
          hlsSlots: Object.fromEntries(hlsSlots),
          arrayMisses: [...arrayMisses.values()],
          timeline: [...timeline],
          media: [...media],
          patchedSamples: [...patchedSamples.values()],
          restricted: restricted.length ? restricted : null,
          rows: (() => {
            const out = [];
            try {
              for (const [label, list] of [["\u0441\u0435\u0440\u044B\u0439", groups.noUrl.samples.slice(0, 2)], ["\u043E\u0431\u044B\u0447\u043D\u044B\u0439", groups.ok.samples.slice(0, 2)]]) {
                for (const x of list) {
                  const d = describeRow(win, x.title);
                  if (d) out.push(`${label} \xAB${x.title}\xBB: ${d}`);
                }
              }
            } catch {
            }
            return out;
          })(),
          inserted: insertedTotal,
          insertNotes: Object.fromEntries(insertNotes),
          fakeRequests: Object.fromEntries(fakeRequests),
          lyrics: [...lyricNotes.values()],
          answers: Object.fromEntries(answers),
          covers: Object.fromEntries(coverHosts),
          brokenImages: Object.fromEntries(brokenImages),
          player: (() => {
            let current = null;
            let cur14Parts = 0;
            let audioObj = null;
            let fckCoverApplied = 0;
            const dom = [];
            let cur = null;
            try {
              cur = win.getAudioPlayer?.()?.getCurrentAudio?.();
              if (cur && typeof cur === "object") {
                const s = JSON.stringify(shapeOf(cur));
                current = s.length > 1200 ? `${s.slice(0, 1200)}\u2026` : s;
                cur14Parts = typeof cur[14] === "string" && cur[14] ? cur[14].split(",").filter(Boolean).length : 0;
                try {
                  const o = win.AudioUtils?.audioTupleToAudioObject?.(cur);
                  if (o && typeof o === "object") {
                    audioObj = { coverUrl_s: urlKind(o.coverUrl_s), coverUrl_p: urlKind(o.coverUrl_p), hasThumb: !!o.thumb };
                  }
                } catch {
                }
              }
            } catch {
            }
            try {
              fckCoverApplied = win.document?.querySelectorAll?.("[data-fck-cover]")?.length || 0;
              const seenEls = /* @__PURE__ */ new Set();
              const sel = '.top_audio_player_img, .audio_page_player_cover, [class*="AudioPlayer"] img, [class*="audio_player"] img';
              for (const el of win.document?.querySelectorAll(sel) || []) {
                if (seenEls.has(el) || dom.length >= 4) continue;
                seenEls.add(el);
                const cls = String(el.getAttribute("class") || "").split(/\s+/).filter(Boolean).slice(0, 3).join(".").slice(0, 60);
                if (el.tagName === "IMG") {
                  const h = hostOf2(el.currentSrc || el.src || "");
                  dom.push(`img${cls ? `.${cls}` : ""}: ${h || "\u0431\u0435\u0437 src"} ${el.naturalWidth || 0}x${el.naturalHeight || 0}`);
                } else {
                  const m = /url\(["']?([^"')]+)/.exec(el.getAttribute("style") || "");
                  const h = m ? hostOf2(m[1]) : "";
                  dom.push(`${el.tagName.toLowerCase()}${cls ? `.${cls}` : ""}: bg ${h || "\u043D\u0435\u0442"}`);
                }
              }
              if (Array.isArray(cur) && typeof cur[3] === "string" && cur[3]) {
                const rowDesc = describeRow(win, cur[3]);
                if (rowDesc) dom.push(`row: ${rowDesc}`);
              }
            } catch {
            }
            return current || dom.length || fckCoverApplied ? { current, cur14Parts, audioObj, fckCoverApplied, dom } : null;
          })()
        };
      }
    };
  }

  // src/inject/index.js
  var state = {
    enabled: true,
    debug: true,
    // collecting the data of the report is always on (it is cheap and capped); console messages need `verbose`
    verbose: false,
    ix: DEFAULT_INDEX,
    jsonRe: /audio|music|al_|catalog|playlist|mix|batch\.call/i,
    patches: /* @__PURE__ */ new Map(),
    names: null,
    // name index for lists keyed by Yandex ids
    insert: false,
    // add tracks the list knows but VK does not show to artist lists
    mark: true,
    // a sign after the title of replaced tracks
    synth: /* @__PURE__ */ new Map(),
    // the added tracks by key
    saved: { v: 1, updatedAt: 0, tracks: [] },
    // saved deleted tracks for «Моя музыка»
    lyrics: null
    // which track a lyrics request is about, and the lines of the list for it
  };
  function hydrateSaved(raw) {
    state.saved = reconcileSavedStores(raw, state.saved).data;
    const owner = state.saved.userId || window.vk?.id || -1999999999;
    for (const rec of state.saved.tracks) {
      state.lyrics.note(`${owner}_${rec.id}`, rec.title, rec.artist, rec.duration, rec.id);
    }
  }
  var probe = createProbe({ state });
  var pageInited = false;
  var lyricWaiters = /* @__PURE__ */ new Map();
  var lyricSeq = 0;
  function loadLyrics(query) {
    return new Promise((resolve) => {
      const id = ++lyricSeq;
      const timer2 = setTimeout(() => {
        lyricWaiters.delete(id);
        resolve({ lines: null, source: "", trace: "page-timeout" });
      }, 6e3);
      lyricWaiters.set(id, (answer) => {
        clearTimeout(timer2);
        resolve(answer);
      });
      const q = typeof query === "string" ? { url: query } : query && typeof query === "object" ? query : {};
      emit(document, EVT_TO_EXT, {
        t: "lyrics",
        id,
        url: typeof q.url === "string" ? q.url : "",
        title: typeof q.title === "string" ? q.title : "",
        artist: typeof q.artist === "string" ? q.artist : "",
        duration: Number(q.duration) || 0
      });
    });
  }
  state.lyrics = createLyrics({ state, load: loadLyrics });
  try {
    const raw = window.localStorage.getItem(SAVED_LS_KEY);
    if (raw) hydrateSaved(JSON.parse(raw));
  } catch {
  }
  var pending = /* @__PURE__ */ new Map();
  var sent = /* @__PURE__ */ new Set();
  var timer = 0;
  function flushSeen() {
    timer = 0;
    if (!pending.size) return;
    const items = [...pending.values()].slice(0, 500);
    pending.clear();
    for (const [key] of items) sent.add(key);
    if (sent.size > 5e3) sent.clear();
    emit(document, EVT_TO_EXT, { t: "seen", items });
  }
  function onSeen(key, title, artist) {
    if (sent.has(key) || pending.has(key)) return;
    pending.set(key, [key, String(title).slice(0, 200), String(artist).slice(0, 200)]);
    if (!timer) timer = setTimeout(flushSeen, 500);
  }
  var COVER_CACHE_LIMIT = 400;
  var COVER_URL_CAP = 25;
  var COVER_TIMEOUT_MS = 2500;
  function dataUrlToBlob(dataUrl) {
    try {
      const comma = dataUrl.indexOf(",");
      if (comma === -1) return null;
      const header = dataUrl.slice(0, comma);
      const mimeMatch = /^data:([^;,]+)/i.exec(header);
      const mime = mimeMatch ? mimeMatch[1] : "image/jpeg";
      if (!mime.startsWith("image/")) return null;
      const bin = atob(dataUrl.slice(comma + 1));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new Blob([bytes], { type: mime });
    } catch {
      return null;
    }
  }
  function createCoverLoader() {
    const resolved = /* @__PURE__ */ new Map();
    const inflight = /* @__PURE__ */ new Map();
    const waiters = /* @__PURE__ */ new Map();
    let seq = 0;
    let blobOk = null;
    const testBlob = (url) => new Promise((resolve) => {
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        clearTimeout(timer2);
        resolve(ok);
      };
      const timer2 = setTimeout(() => finish(false), 300);
      try {
        const img = new Image();
        img.onload = () => finish(true);
        img.onerror = () => finish(false);
        img.src = url;
      } catch {
        finish(false);
      }
    });
    const remember = (orig, usable) => {
      if (!usable) return "";
      resolved.delete(orig);
      resolved.set(orig, usable);
      while (resolved.size > COVER_CACHE_LIMIT) {
        const [oldKey, oldVal] = resolved.entries().next().value;
        resolved.delete(oldKey);
        if (typeof oldVal === "string" && oldVal.startsWith("blob:")) {
          try {
            URL.revokeObjectURL(oldVal);
          } catch {
          }
        }
      }
      return usable;
    };
    const requestDataUrl = (url) => new Promise((resolve) => {
      const id = ++seq;
      const timer2 = setTimeout(() => {
        waiters.delete(id);
        resolve("");
      }, COVER_TIMEOUT_MS);
      waiters.set(id, (dataUrl) => {
        clearTimeout(timer2);
        resolve(typeof dataUrl === "string" && dataUrl.startsWith("data:image/") ? dataUrl : "");
      });
      emit(document, EVT_TO_EXT, { t: "cover", id, url });
    });
    const toUsableUrl = async (dataUrl) => {
      if (!dataUrl) return "";
      if (blobOk === false) return dataUrl;
      const blob = dataUrlToBlob(dataUrl);
      if (!blob) return dataUrl;
      let blobUrl = "";
      try {
        blobUrl = URL.createObjectURL(blob);
      } catch {
        blobOk = false;
        return dataUrl;
      }
      if (blobOk === null) {
        const ok = await testBlob(blobUrl);
        blobOk = ok;
        if (!ok) {
          try {
            URL.revokeObjectURL(blobUrl);
          } catch {
          }
          return dataUrl;
        }
      }
      return blobUrl;
    };
    const load = (url) => {
      if (!isProxyCoverUrl(url)) return Promise.resolve("");
      if (resolved.has(url)) return Promise.resolve(resolved.get(url));
      if (inflight.has(url)) return inflight.get(url);
      const job = requestDataUrl(url).then((dataUrl) => dataUrl ? toUsableUrl(dataUrl) : "").then((usable) => usable ? remember(url, usable) : "").catch(() => "").finally(() => inflight.delete(url));
      inflight.set(url, job);
      return job;
    };
    const getSync = (url) => resolved.get(url) || "";
    const rewriteTextSync = (text) => {
      if (typeof text !== "string" || !resolved.size) return text;
      let out = text;
      for (const [orig, rep] of resolved) {
        if (rep && out.includes(orig)) out = out.split(orig).join(rep);
      }
      return out;
    };
    const rewriteTextAsync = async (text) => {
      if (typeof text !== "string" || !text) return text;
      const urls = extractProxyCoverUrls(text).slice(0, COVER_URL_CAP);
      if (!urls.length) return text;
      const missing = urls.filter((u) => !resolved.has(u));
      if (missing.length) {
        let capTimer = 0;
        const cap = new Promise((resolve) => {
          capTimer = setTimeout(resolve, COVER_TIMEOUT_MS);
        });
        try {
          await Promise.race([Promise.all(missing.map((u) => load(u))), cap]);
        } finally {
          clearTimeout(capTimer);
        }
      }
      let out = text;
      for (const orig of urls) {
        const rep = resolved.get(orig);
        if (rep && out.includes(orig)) out = out.split(orig).join(rep);
      }
      return out;
    };
    const resolveReply = (id, dataUrl) => {
      const fn = waiters.get(id);
      if (fn) {
        waiters.delete(id);
        fn(dataUrl);
      }
    };
    return { getSync, load, rewriteTextSync, rewriteTextAsync, resolveReply };
  }
  var coverLoader = createCoverLoader();
  var engine = createEngine(state, {
    onSeen,
    log: (...args) => console.log("[FckCensor VK]", ...args),
    onNameMiss: (...args) => probe.nameMiss(...args),
    onPatched: (...args) => probe.patched(...args),
    onObjectSeen: (o, matched) => probe.object(o, matched),
    onInserted: (n) => probe.inserted(n),
    onMaskedAlbum: (title, artist, count, ok) => probe.maskedTitle("\u0430\u043B\u044C\u0431\u043E\u043C/\u043F\u043B\u0435\u0439\u043B\u0438\u0441\u0442", title, artist, 0, ok),
    onInsertNote: (url, text, kind) => probe.insertNote(url, text, kind),
    onArrayItem: (item, ix, matched) => probe.arrayItem(item, ix, matched),
    onTrack: (...args) => state.lyrics.note(...args),
    onLyrics: (note) => probe.lyrics(note),
    onAnswer: (method, params, done) => probe.answered(method, params, done),
    onCover: (url) => {
      probe.cover(url);
      if (isProxyCoverUrl(url)) coverLoader.load(url);
    },
    getUserId: () => Number(window.vk?.id) || 0,
    onSavedChange: (data) => emit(document, EVT_TO_EXT, { t: "saved-update", data })
  });
  installHooks({ state, engine, probe, covers: coverLoader });
  installPlayerCoverFix({ state, covers: coverLoader });
  installCspCoverFix({ state, covers: coverLoader });
  function regexFrom(pattern) {
    try {
      return new RegExp(pattern, "i");
    } catch {
      return /audio|music|al_|catalog|playlist|mix|batch\.call/i;
    }
  }
  function patchServerRenderedRows() {
    if (document.readyState === "loading") return;
    try {
      const n = engine.attributes(document);
      if (state.verbose && n) console.log(`[FckCensor VK] patched ${n} server-rendered rows`);
    } catch (error) {
      if (state.verbose) console.warn("[FckCensor VK] row patch failed", error);
    }
  }
  document.addEventListener("DOMContentLoaded", patchServerRenderedRows);
  listen(document, EVT_TO_PAGE, (message) => {
    if (message.t === "init") {
      pageInited = true;
      const cfg = message.cfg || {};
      state.enabled = cfg.enabled !== false;
      state.debug = cfg.debug !== false;
      state.verbose = cfg.verbose === true;
      state.insert = cfg.insert !== false;
      state.mark = cfg.mark !== false;
      if (state.debug) probe.watchMedia();
      state.ix = { ...DEFAULT_INDEX, ...cfg.ix || {} };
      state.jsonRe = regexFrom(cfg.jsonPattern);
      state.patches = new Map(Array.isArray(message.entries) ? message.entries : []);
      state.names = Array.isArray(message.names) && message.names.length ? createNameIndex(message.names) : null;
      if (message.saved) hydrateSaved(message.saved);
      if (state.verbose) console.log(`[FckCensor VK] init: ${state.patches.size} overrides, ${state.names ? state.names.size : 0} names, saved=${state.saved.tracks.length}, enabled=${state.enabled}`);
      patchServerRenderedRows();
    } else if (message.t === "saved-sync") {
      hydrateSaved(message.saved);
    } else if (message.t === "stats-request") {
      emit(document, EVT_TO_EXT, {
        t: "stats",
        id: message.id,
        data: { inited: pageInited, enabled: state.enabled, ...engine.stats }
      });
    } else if (message.t === "report-request") {
      emit(document, EVT_TO_EXT, { t: "report", id: message.id, data: { ...probe.snapshot(), engine: engine.stats } });
    } else if (message.t === "current-track-request") {
      let track = null;
      try {
        track = currentTrackFromTuple(window.getAudioPlayer?.()?.getCurrentAudio?.());
      } catch {
        track = null;
      }
      emit(document, EVT_TO_EXT, { t: "current-track", id: message.id, track });
    } else if (message.t === "lyrics") {
      const waiter = lyricWaiters.get(message.id);
      if (waiter) {
        lyricWaiters.delete(message.id);
        const lines = Array.isArray(message.lines) ? message.lines.filter((l) => typeof l === "string").slice(0, 600) : null;
        const timestamps = Array.isArray(message.timestamps) ? message.timestamps.filter((t) => t && Number.isFinite(Number(t.begin)) && Number.isFinite(Number(t.end)) && typeof t.line === "string").slice(0, 600).map((t) => ({ begin: Math.max(0, Math.round(Number(t.begin))), end: Math.max(0, Math.round(Number(t.end))), line: t.line.slice(0, 400) })) : [];
        const source = typeof message.source === "string" ? message.source : "";
        const trace = typeof message.trace === "string" ? message.trace : "";
        waiter({ lines, timestamps, source, trace });
      }
    } else if (message.t === "cover") {
      coverLoader.resolveReply(message.id, message.dataUrl);
    } else if (message.t === "delta") {
      for (const [key, patch] of message.set || []) state.patches.set(key, patch);
      for (const key of message.del || []) state.patches.delete(key);
    }
  });
  emit(document, EVT_TO_EXT, { t: "hello" });
})();
