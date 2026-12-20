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
  var HLS_ADDRESS = /\.m3u8(?:[?#]|$)/i;
  function playlistSlotIndexes(a, ix = DEFAULT_INDEX) {
    const out = [];
    for (let i = 0; i < a.length; i++) if (i !== ix.url && i !== ix.title && i !== ix.artist && typeof a[i] === "string" && HLS_ADDRESS.test(a[i])) out.push(i);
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
    if (p.covers !== void 0 && typeof a[ix.covers] === "string") set(ix.covers, p.covers.join(","));
    else if (p.coverIfMissing && typeof a[ix.covers] === "string" && !/^(?:https?:)?\/\//i.test(a[ix.covers])) set(ix.covers, p.coverIfMissing);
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
  var COVER_SIZES = [34, 68, 135, 270, 300, 600, 1200];
  var coverObject = (url) => ({ width: 600, height: 600, ...Object.fromEntries(COVER_SIZES.map((s) => [`photo_${s}`, url])) });
  var hasCoverUrl = (o) => {
    const has = (t) => t !== null && typeof t === "object" && Object.keys(t).some((k) => /^photo_/.test(k) && typeof t[k] === "string" && /^(?:https?:)?\/\//i.test(t[k]));
    return has(o.thumb) || has(o.album?.thumb);
  };
  function patchObject(o, p) {
    let n = 0;
    const restricted = looksRestricted(o);
    const set2 = (obj, k, v) => {
      obj[k] = v;
      n++;
    };
    const setCover = (url) => {
      o.thumb = coverObject(url);
      if (o.album !== null && typeof o.album === "object") o.album.thumb = coverObject(url);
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

  // src/core/list.js
  var LIMITS = Object.freeze({ maxEntries: 2e5, text: 512, url: 2048, covers: 8, maxDuration: 86400 });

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
    let all = null;
    let albums = null;
    const toPatch = (e, masked) => {
      const patch = e.u ? { url: e.u } : {};
      if (e.u && e.d > 0) patch.durationSec = e.d;
      if (e.u && e.cv) patch.coverIfMissing = e.cv;
      if (masked && e.T) patch.title = e.T;
      if (e.u && e.al) patch.albumTitle = e.al;
      return patch;
    };
    function find(title, artist, duration) {
      const d = duration > 0 && duration <= STUB_SECONDS ? 0 : duration;
      const haystack = ` ${normArtist(artist)} `;
      const accepts = (e) => !(e.d > 0 && d > 0 && Math.abs(e.d - d) > DURATION_TOLERANCE) && e.a.some((a) => haystack.includes(` ${a} `));
      const pattern = maskPattern(title);
      if (pattern) {
        all ??= [...byTitle.values()].flat();
        let namesOnly = null;
        for (const e of all) {
          if (!pattern.test(e.t) || !accepts(e)) continue;
          if (e.u) return toPatch(e, true);
          namesOnly ??= e;
        }
        return namesOnly ? toPatch(namesOnly, true) : null;
      }
      const list = byTitle.get(normTitle(title));
      if (!list) return null;
      for (const e of list) if (e.u && accepts(e)) return toPatch(e, false);
      return null;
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
        if (!byArtist) {
          byArtist = /* @__PURE__ */ new Map();
          const seen = /* @__PURE__ */ new Set();
          for (const list of byTitle.values()) {
            for (const e of list) {
              if (!e.u || seen.has(e.u) || typeof e.T !== "string" || !e.T || !Array.isArray(e.A) || !e.A.length) continue;
              seen.add(e.u);
              const track = { title: e.T, artists: e.A, durationSec: e.d, url: e.u, norm: e.t, cover: e.cv || "", album: e.al || "" };
              for (const a of e.a) {
                const bucket = byArtist.get(a);
                if (bucket) bucket.push(track);
                else byArtist.set(a, [track]);
              }
            }
          }
        }
        return byArtist.get(normArtist(artist)) || [];
      },
      /** The real title of an album VK shows masked («О***** Круг»), by the artist; null when unknown. */
      albumTitle(masked, artist) {
        const pattern = maskPattern(masked);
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
        const haystack = ` ${normArtist(artist)} `;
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
  var SYNTH_RE = /-1999999999_(\d{9})/g;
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
  var mentionsSynthetic = (text) => typeof text === "string" && text.includes("1999999999_");
  function requestParams(href, body) {
    const out = {};
    const add = (text) => {
      try {
        for (const [k, v] of new URLSearchParams(text)) if (!(k in out)) out[k] = v;
      } catch {
      }
    };
    if (typeof body === "string") add(body);
    else if (body && typeof body.toString === "function" && Object.prototype.toString.call(body) === "[object URLSearchParams]") add(body.toString());
    const q = typeof href === "string" ? href.indexOf("?") : -1;
    if (q !== -1) add(href.slice(q + 1));
    return out;
  }
  function buildTrack(entry, artistRef, now = Date.now()) {
    const id = SYNTH_BASE + hash(entry.url);
    const artist = entry.artists.join(", ");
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
      has_lyrics: false,
      track_id: id,
      main_artists: artistRef ? [artistRef] : [],
      is_official: true,
      ...entry.cover ? { thumb: coverObject(entry.cover) } : {}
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
  function missingTracks(names, artist, shown, limit) {
    const present = new Set(shown.map((it) => normTitle(it && it.title)));
    const out = [];
    const known = names.forArtist(artist.name);
    for (const entry of known) {
      if (out.length >= limit) break;
      if (present.has(entry.norm) || present.has(normTitle(entry.title))) continue;
      const track = buildTrack(entry, artist.ref);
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
    const { tracks, known } = missingTracks(names, artist, items, MAX_INSERT);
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
    const { tracks, known } = missingTracks(names, artist, audios, MAX_INSERT_CATALOG);
    if (!tracks.length) return info.reason = `\u0432 \u0441\u043F\u0438\u0441\u043A\u0435 \u0442\u0440\u0435\u043A\u043E\u0432 \u0430\u0440\u0442\u0438\u0441\u0442\u0430 \xAB${artist.name}\xBB: ${known}, \u0432\u0441\u0435 \u0443\u0436\u0435 \u0435\u0441\u0442\u044C \u0432 \u0412\u041A`, 0;
    for (const t of tracks) {
      if (format === "3") t.access_key = "fck";
      audios.push(t);
      target.audios_ids.push(format === "3" ? `${t.owner_id}_${t.id}_${t.access_key}` : `${t.owner_id}_${t.id}`);
      registry.set(synthKey(t.id), t);
    }
    return tracks.length;
  }
  function completeGetById(text, request, registry) {
    if (!registry.size) return null;
    const asked = String(request.audios ?? request.audio ?? "");
    const wanted = [];
    for (const m of asked.matchAll(SYNTH_RE)) {
      const track = registry.get(`${SYNTH_OWNER}_${Number(m[1])}`);
      if (track) wanted.push(track);
    }
    if (!wanted.length) return null;
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
    const list = body && Array.isArray(body.response) ? body.response.filter((x) => x && !(x.owner_id === SYNTH_OWNER)) : [];
    return JSON.stringify({ response: [...list, ...wanted] });
  }

  // src/core/transform.js
  var MAX_TEXT = 8 * 1024 * 1024;
  var ATTR_RE = /data-audio=(?:"([^"]*)"|'([^']*)')/g;
  var MAX_DEPTH = 14;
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
      if (node === null || typeof node !== "object" || depth > MAX_DEPTH) return;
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
      if (h.onMasked && typeof node.title === "string" && node.title.indexOf("*") !== -1 && h.onMasked(node)) changed = true;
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
  function createEngine(state2, { onSeen: onSeen2, log, onNameMiss, onPatched, onObjectSeen, onInserted, onInsertNote, onMaskedAlbum, onArrayItem } = {}) {
    let found = 0;
    let patched = 0;
    const shapeLogged = /* @__PURE__ */ new Set();
    let inserted = 0;
    state2.synth ??= /* @__PURE__ */ new Map();
    const rootHook = (value, url, request) => {
      if (!state2.enabled || !state2.insert || !state2.names) return false;
      const byList = /audio\.getAudiosByArtist/.test(url);
      const byCatalog = !byList && /catalog\.getAudioArtist/.test(url);
      if (!byList && !byCatalog) return false;
      const info = {};
      const n = (byList ? insertIntoArtistList : insertIntoCatalog)(value, state2.names, state2.synth, request?.params || {}, info);
      if (n) {
        inserted += n;
        onInserted?.(n, url);
      }
      onInsertNote?.(url, n ? `\u0434\u043E\u0431\u0430\u0432\u043B\u0435\u043D\u043E ${n}` : info.reason || "?");
      return n > 0;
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
      if (!state2.enabled) return false;
      const patch = lookup(key, item[ix.title], item[ix.artist], item[ix.duration]);
      onArrayItem?.(item, ix, !!patch);
      if (!patch) return false;
      const urlBefore = item[ix.url];
      const hls = patch.url ? playlistSlots(item, ix) : 0;
      const changed = patchItem(item, patch, ix) > 0;
      if (changed) {
        patched++;
        onPatched?.(key, hls ? [...Object.keys(patch), `hls-\u0441\u043B\u043E\u0442\u043E\u0432 \u043E\u0447\u0438\u0449\u0435\u043D\u043E ${hls}`] : Object.keys(patch), urlBefore, item[ix.url]);
      }
      return changed;
    };
    const applyObject = (obj) => {
      const key = objectKey(obj);
      if (!key) return false;
      found++;
      onSeen2?.(key, obj.title, obj.artist);
      const patch = state2.enabled ? lookup(key, obj.title, obj.artist, obj.duration) : null;
      onObjectSeen?.(obj, !!patch);
      if (!patch) return false;
      const urlBefore = obj.url;
      const changed = patchObject(obj, patch) > 0;
      if (changed) {
        patched++;
        onPatched?.(key, Object.keys(patch), urlBefore, obj.url);
      }
      return changed;
    };
    const applyMasked = (node) => {
      if (!state2.enabled || !state2.names || typeof state2.names.albumTitle !== "function") return false;
      const who = Array.isArray(node.main_artists) ? node.main_artists.map((a) => a && typeof a.name === "string" ? a.name : "").join(" ") : typeof node.artist === "string" ? node.artist : "";
      if (!who) return false;
      const real = state2.names.albumTitle(node.title, who);
      onMaskedAlbum?.(node.title, who, node.count, !!real);
      if (!real) return false;
      node.title = real;
      patched++;
      return true;
    };
    const report = (url, before, parsed) => {
      if (!state2.debug || !log) return;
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
    return {
      /** Transform a response body. Returns the same string when nothing changed. */
      text(text, url, request) {
        const before = { found, patched };
        let parsed;
        if (state2.enabled && state2.synth.size && /audio\.getById/.test(url) && request) {
          const done = completeGetById(text, request.params, state2.synth);
          if (done) text = done;
        }
        const out = transformText(text, {
          ix: state2.ix,
          jsonAllowed: state2.jsonRe.test(url),
          onItem: applyItem,
          onObject: applyObject,
          onMasked: applyMasked,
          onRoot: (v) => rootHook(v, url, request),
          onParsed: (v) => {
            parsed = v;
          }
        });
        report(url, before, parsed);
        return out;
      },
      /** Transform an already parsed value (XHR with responseType "json") in place. */
      json(value, url, request) {
        const before = { found, patched };
        const ix = state2.ix || DEFAULT_INDEX;
        const changed = walk(value, {
          ix,
          onItem: applyItem,
          onObject: applyObject,
          onMasked: applyMasked,
          onHtml: (s) => transformHtml(s, applyItem, ix)
        });
        const rooted = rootHook(value, url, request);
        report(url, before, value);
        return changed || rooted;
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
  function installHooks({ win = window, state: state2, engine: engine2, probe: probe2 = null }) {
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
    const bodies = /* @__PURE__ */ new WeakMap();
    const requestOf = (href, body) => {
      let params;
      return {
        get params() {
          return params ??= requestParams(href, body);
        }
      };
    };
    const noteSynthetic = (href, body) => {
      if (probe2 && state2.synth && state2.synth.size && (mentionsSynthetic(body) || mentionsSynthetic(href))) probe2.fake(href);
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
          if (typeof body === "string" || body && Object.prototype.toString.call(body) === "[object URLSearchParams]") bodies.set(this, body);
          noteSynthetic(href, typeof body === "string" ? body : "");
          if (state2.debug && probe2) probe2.body(href, body);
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
            if (state2.debug && probe2 && !sniffed.has(this)) {
              sniffed.add(this);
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
              cache.set(this, { raw: value, out });
              return out;
            }
            if (prop === "response" && this.responseType === "json" && typeof value === "object" && !jsonDone.has(value)) {
              jsonDone.add(value);
              engine2.json(value, href, requestOf(href, bodies.get(this)));
            }
          } catch (error) {
            if (state2.debug) console.warn("[FckCensor VK] XHR transform failed", error);
          }
          return value;
        }
      });
    }
    if (typeof originalFetch === "function") {
      win.fetch = function(input, init) {
        const promise = originalFetch.apply(this, arguments);
        let href = null;
        try {
          href = absolute(typeof input === "string" || input instanceof win.URL ? input : input && input.url, win, foreign);
        } catch {
          href = null;
        }
        if (href) probe2?.seen(href, wanted(href));
        if (href) {
          try {
            noteSynthetic(href, init && typeof init.body === "string" ? init.body : "");
          } catch {
          }
        }
        if (href && state2.debug && probe2) {
          try {
            probe2.body(href, init && init.body);
          } catch {
          }
        }
        if (href && !wanted(href) && state2.debug && probe2) {
          promise.then((r) => r.clone().text()).then((t) => probe2.sniff(href, t)).catch(() => {
          });
        }
        if (!href || !wanted(href)) return promise;
        return promise.then(async (response) => {
          try {
            const type = response.headers.get("content-type") || "";
            if (type && !/json|text|javascript|html/i.test(type)) return response;
            const text = await response.clone().text();
            const out = run(href, text, requestOf(href, init && init.body));
            if (out === text) return response;
            const headers = new Headers(response.headers);
            headers.delete("content-length");
            headers.delete("content-encoding");
            const copy = new Response(out, { status: response.status, statusText: response.statusText, headers });
            try {
              Object.defineProperty(copy, "url", { value: response.url });
            } catch {
            }
            return copy;
          } catch (error) {
            if (state2.debug) console.warn("[FckCensor VK] fetch transform failed", error);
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

  // src/inject/probe.js
  var MAX_ENDPOINTS = 80;
  var MAX_SNIFF_BYTES = 8e6;
  var MAX_VISITED = 2e4;
  function maskPath(href) {
    try {
      const u = new URL(href, "https://x.invalid");
      const path = u.pathname.split("/").map((seg) => /^\d+$/.test(seg) ? "#" : seg.length >= 16 && /[a-z]/i.test(seg) && /\d/.test(seg) && !seg.includes(".") ? "*" : seg).join("/");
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
        for (let el = node.parentElement, i = 0; el && i < 7; el = el.parentElement, i++) {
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
        for (let i = 0; i < 6 && rowEl.parentElement && !rowEl.querySelector('img, [style*="background-image"]'); i++) rowEl = rowEl.parentElement;
        const hostOf = (u) => {
          try {
            return new URL(u, win.location.href).hostname.replace(/\d+/g, "#");
          } catch {
            return "?";
          }
        };
        for (const el of [...rowEl.querySelectorAll('img, [style*="background-image"]')].slice(0, 3)) {
          if (el.tagName === "IMG") pics.push(`img ${hostOf(el.currentSrc || el.src || "")} ${el.naturalWidth || 0}x${el.naturalHeight || 0}`);
          else {
            const m = /url\(["']?([^"')]+)/.exec(el.getAttribute("style") || "");
            pics.push(`bg ${m ? hostOf(m[1]) : "?"}`);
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
      /** Tracks added to an artist list. */
      inserted(n) {
        insertedTotal += n;
      },
      /** Adding tracks to an answer was considered: the outcome (added N, or why not). */
      insertNote(href, text) {
        const k = maskPath(href);
        if (insertNotes.size < 12 || insertNotes.has(k)) insertNotes.set(k, text);
      },
      /** A request that mentions an added track (the player asked VK about one): path only. */
      fake(href) {
        const k = maskPath(href);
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
        if (!e || e.shape || e.shapeTried || typeof text !== "string" || text.length > MAX_SNIFF_BYTES) return;
        e.shapeTried = true;
        try {
          const value = JSON.parse(text.replace(/^\s*<!--/, "").replace(/^<!json>/, ""));
          const out = JSON.stringify(shapeOf(value));
          e.shape = out.length > 4500 ? `${out.slice(0, 4500)}\u2026` : out;
          const blocks = describeBlocks(value);
          if (blocks) e.blocks = blocks;
          const streams = findStreams(value);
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
            if (!hlsSlots.has(i)) hlsSlots.set(i, String(item[i]).replace(/[A-Za-z0-9_-]{8,}/g, "*").slice(0, 90));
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
          state: { enabled: state2.enabled, debug: state2.debug, patches: state2.patches.size, names: state2.names ? state2.names.size : 0, jsonPattern: state2.jsonRe.source },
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
          fakeRequests: Object.fromEntries(fakeRequests)
        };
      }
    };
  }

  // src/inject/index.js
  var state = {
    enabled: true,
    debug: false,
    ix: DEFAULT_INDEX,
    jsonRe: /audio|music|al_|catalog|playlist|mix|batch\.call/i,
    patches: /* @__PURE__ */ new Map(),
    names: null,
    // name index for lists keyed by Yandex ids
    insert: false,
    // add tracks the list knows but VK does not show to artist lists
    synth: /* @__PURE__ */ new Map()
    // the added tracks by key
  };
  var probe = createProbe({ state });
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
  var engine = createEngine(state, { onSeen, log: (...args) => console.log("[FckCensor VK]", ...args), onNameMiss: (...args) => probe.nameMiss(...args), onPatched: (...args) => probe.patched(...args), onObjectSeen: (o, matched) => probe.object(o, matched), onInserted: (n) => probe.inserted(n), onMaskedAlbum: (title, artist, count, ok) => probe.maskedTitle("\u0430\u043B\u044C\u0431\u043E\u043C/\u043F\u043B\u0435\u0439\u043B\u0438\u0441\u0442", title, artist, 0, ok), onInsertNote: (url, text) => probe.insertNote(url, text), onArrayItem: (item, ix, matched) => probe.arrayItem(item, ix, matched) });
  installHooks({ state, engine, probe });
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
      if (state.debug && n) console.log(`[FckCensor VK] patched ${n} server-rendered rows`);
    } catch (error) {
      if (state.debug) console.warn("[FckCensor VK] row patch failed", error);
    }
  }
  document.addEventListener("DOMContentLoaded", patchServerRenderedRows);
  listen(document, EVT_TO_PAGE, (message) => {
    if (message.t === "init") {
      const cfg = message.cfg || {};
      state.enabled = cfg.enabled !== false;
      state.debug = cfg.debug === true;
      state.insert = cfg.insert !== false;
      if (state.debug) probe.watchMedia();
      state.ix = { ...DEFAULT_INDEX, ...cfg.ix || {} };
      state.jsonRe = regexFrom(cfg.jsonPattern);
      state.patches = new Map(Array.isArray(message.entries) ? message.entries : []);
      state.names = Array.isArray(message.names) && message.names.length ? createNameIndex(message.names) : null;
      if (state.debug) console.log(`[FckCensor VK] init: ${state.patches.size} overrides, ${state.names ? state.names.size : 0} names, enabled=${state.enabled}`);
      patchServerRenderedRows();
    } else if (message.t === "report-request") {
      emit(document, EVT_TO_EXT, { t: "report", id: message.id, data: { ...probe.snapshot(), engine: engine.stats } });
    } else if (message.t === "delta") {
      for (const [key, patch] of message.set || []) state.patches.set(key, patch);
      for (const key of message.del || []) state.patches.delete(key);
    }
  });
  emit(document, EVT_TO_EXT, { t: "hello" });
})();
