(() => {
  // src/core/audio-item.js
  var DEFAULT_INDEX = Object.freeze({ id: 0, owner: 1, url: 2, title: 3, artist: 4, duration: 5, covers: 14, subtitle: 16 });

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
  function isListReady({ settings: settings2, remoteMeta, yandexMeta } = {}) {
    const s = normalizeSettings(settings2);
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

  // src/core/popup-state.js
  function popupViewState({ settings: settings2 = null, remoteMeta = null, yandexMeta = null, tabStatus = null, justUpdated: justUpdated2 = false, updating: updating2 = false } = {}) {
    const enabled = settings2?.enabled !== false;
    const hasRemoteList = Boolean(settings2?.listUrl);
    const listReady = isListReady({ settings: settings2, remoteMeta, yandexMeta });
    const needsSetup = Boolean(hasRemoteList && !listReady);
    const running = Boolean(yandexMeta?.running || updating2);
    let pill;
    if (!enabled) pill = { state: "off", text: "\u0432\u044B\u043A\u043B\u044E\u0447\u0435\u043D\u043E" };
    else if (running) pill = { state: "warn", text: "\u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0430\u2026" };
    else if (needsSetup) pill = { state: "warn", text: "\u043D\u0443\u0436\u043D\u0430 \u043D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0430" };
    else if (settings2?.lite) pill = { state: "on", text: "\u0443\u043F\u0440\u043E\u0449\u0451\u043D\u043D\u044B\u0439" };
    else pill = { state: "on", text: "\u0440\u0430\u0431\u043E\u0442\u0430\u0435\u0442" };
    const listHeading = needsSetup ? "\u041F\u0435\u0440\u0432\u044B\u0439 \u0437\u0430\u043F\u0443\u0441\u043A" : "\u0410\u0432\u0442\u043E\u0437\u0430\u043C\u0435\u043D\u0430 \u043F\u043E \u0441\u043F\u0438\u0441\u043A\u0443";
    const updateButton = {
      text: running ? needsSetup ? "\u0417\u0430\u043F\u0443\u0441\u043A\u0430\u044E\u2026" : "\u041E\u0431\u043D\u043E\u0432\u043B\u044F\u044E\u2026" : needsSetup ? "\u0412\u043A\u043B\u044E\u0447\u0438\u0442\u044C (\u0437\u0430\u0433\u0440\u0443\u0437\u0438\u0442\u044C \u0441\u043F\u0438\u0441\u043E\u043A \u0438 \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u044F)" : "\u041E\u0431\u043D\u043E\u0432\u0438\u0442\u044C \u0441\u043F\u0438\u0441\u043E\u043A \u0438 \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u044F",
      primary: needsSetup,
      disabled: running
    };
    const done = Number(yandexMeta?.done) || 0;
    const todo = Number(yandexMeta?.todo) || 0;
    const progress = {
      visible: running,
      percent: running && todo > 0 ? Math.min(100, Math.max(0, Math.round(done / todo * 100))) : null
    };
    let setupNote = { visible: false, kind: "", text: "" };
    if (hasRemoteList) {
      if (running) setupNote = { visible: true, kind: "warn", text: "\u0414\u043E\u0436\u0434\u0438\u0442\u0435\u0441\u044C \u043E\u043A\u043E\u043D\u0447\u0430\u043D\u0438\u044F \u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0438, \u0437\u0430\u0442\u0435\u043C \u043E\u0431\u043D\u043E\u0432\u0438\u0442\u0435 \u0432\u043A\u043B\u0430\u0434\u043A\u0443 \u0412\u041A (F5)." };
      else if (needsSetup) setupNote = { visible: true, kind: "", text: "\u041F\u043E\u0441\u043B\u0435 \u043D\u0430\u0436\u0430\u0442\u0438\u044F \u0434\u043E\u0436\u0434\u0438\u0442\u0435\u0441\u044C \u043A\u043E\u043D\u0446\u0430 \u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0438 (~15 \u0441\u0435\u043A), \u0437\u0430\u0442\u0435\u043C \u043E\u0431\u043D\u043E\u0432\u0438\u0442\u0435 \u0432\u043A\u043B\u0430\u0434\u043A\u0443 \u0412\u041A (F5)." };
      else if (justUpdated2) setupNote = { visible: true, kind: "ok", text: "\u0413\u043E\u0442\u043E\u0432\u043E! \u041E\u0431\u043D\u043E\u0432\u0438\u0442\u0435 \u0432\u043A\u043B\u0430\u0434\u043A\u0443 \u0412\u041A (F5), \u0447\u0442\u043E\u0431\u044B \u0442\u0440\u0435\u043A\u0438 \u0437\u0430\u0440\u0430\u0431\u043E\u0442\u0430\u043B\u0438." };
    }
    let tabBar = { visible: false, kind: "", text: "", showReload: false, reloadLabel: "" };
    if (enabled && !needsSetup && !running && tabStatus?.ok) {
      if (justUpdated2) {
        tabBar = { visible: true, kind: "warn", text: "\u0411\u0430\u0437\u0430 \u043E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u0430 \u2014 \u043F\u0435\u0440\u0435\u0437\u0430\u0433\u0440\u0443\u0437\u0438\u0442\u0435 \u0432\u043A\u043B\u0430\u0434\u043A\u0443 \u0412\u041A", showReload: true, reloadLabel: "\u041E\u0431\u043D\u043E\u0432\u0438\u0442\u044C" };
      } else if (!tabStatus.pageReady) {
        tabBar = { visible: true, kind: "warn", text: "\u041E\u0431\u043D\u043E\u0432\u0438\u0442\u0435 \u0432\u043A\u043B\u0430\u0434\u043A\u0443 \u0412\u041A, \u0447\u0442\u043E\u0431\u044B \u0437\u0430\u0440\u0430\u0431\u043E\u0442\u0430\u043B\u043E", showReload: true, reloadLabel: "\u041E\u0431\u043D\u043E\u0432\u0438\u0442\u044C" };
      } else {
        const total = (Number(tabStatus.patched) || 0) + (Number(tabStatus.inserted) || 0);
        tabBar = {
          visible: true,
          kind: "ok",
          text: total > 0 ? `\u041D\u0430 \u044D\u0442\u043E\u0439 \u0432\u043A\u043B\u0430\u0434\u043A\u0435 \u0412\u041A \u0440\u0430\u0431\u043E\u0442\u0430\u0435\u0442 \xB7 \u043F\u043E\u0434\u043C\u0435\u043D: ${total}` : "\u041D\u0430 \u044D\u0442\u043E\u0439 \u0432\u043A\u043B\u0430\u0434\u043A\u0435 \u0412\u041A \u0440\u0430\u0431\u043E\u0442\u0430\u0435\u0442",
          showReload: false,
          reloadLabel: ""
        };
      }
    }
    return { listReady, needsSetup, running, pill, listHeading, updateButton, openPrimary: !needsSetup, progress, setupNote, tabBar };
  }

  // src/core/report.js
  var line = (k, v) => `${k}: ${v}`;
  function scrub(text) {
    return String(text).replace(/(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d.])/g, "#.#.#.#").replace(/\b(srcIp|clientIp|ip|access_token|token|sig)=[^&\s"'\\]+/gi, "$1=*").replace(/\bruim\d+/g, "ruim#").replace(/(\\?"(?:id|user_id|viewer_id|vk_id)\\?"\s*:\s*)\d{5,}/g, "$1#").replace(/^отличается: (?:owner_id|user_id): .*$/gm, (row) => row.replace(/(?<![-\d])\d{5,}/g, "#")).replace(/(?<![-\d])\d{5,}(?=_\d)/g, "user");
  }
  function formatReport({ version, settings: settings2, page, content, yandex, list }) {
    const out = [];
    out.push(`FckCensor VK ${version} \u2014 \u043E\u0442\u0447\u0451\u0442 \u0434\u0438\u0430\u0433\u043D\u043E\u0441\u0442\u0438\u043A\u0438`);
    out.push("");
    out.push("# \u0420\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u0438\u0435");
    out.push(line("\u0432\u043A\u043B\u044E\u0447\u0435\u043D\u043E", settings2.enabled), line("\u0443\u043F\u0440\u043E\u0449\u0451\u043D\u043D\u044B\u0439 \u0440\u0435\u0436\u0438\u043C", settings2.lite), line("\u043F\u043E\u0434\u043C\u0435\u043D\u0430 \u043F\u043E \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u044E", settings2.nameMatch));
    out.push(line("\u0448\u0430\u0431\u043B\u043E\u043D URL", settings2.jsonPattern), line("\u043F\u043E\u0437\u0438\u0446\u0438\u0438 \u043F\u043E\u043B\u0435\u0439", JSON.stringify(settings2.index)));
    if (list) out.push(line("\u0441\u043F\u0438\u0441\u043E\u043A", `${list.kind || "?"}, \u0437\u0430\u043F\u0438\u0441\u0435\u0439 ${list.count ?? 0}${list.error ? `, \u043E\u0448\u0438\u0431\u043A\u0430: ${list.error}` : ""}`));
    if (yandex) out.push(line("\u0438\u043C\u0435\u043D\u0430 \u043E\u0442 \u042F\u043D\u0434\u0435\u043A\u0441\u0430", `\u0442\u0440\u0435\u043A\u043E\u0432 ${yandex.total ?? 0}, \u0441 \u0438\u0437\u0432\u0435\u0441\u0442\u043D\u044B\u043C \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u0435\u043C ${yandex.matchable ?? 0}${yandex.error ? `, \u043E\u0448\u0438\u0431\u043A\u0430: ${yandex.error}` : ""}`));
    out.push("");
    if (!page) {
      out.push("# \u0421\u0442\u0440\u0430\u043D\u0438\u0446\u0430", "\u0421\u0442\u0440\u0430\u043D\u0438\u0446\u0430 \u043D\u0435 \u043E\u0442\u0432\u0435\u0442\u0438\u043B\u0430 (\u043E\u0442\u043A\u0440\u043E\u0439\u0442\u0435 vk.ru, \u043E\u0431\u043D\u043E\u0432\u0438\u0442\u0435 \u0432\u043A\u043B\u0430\u0434\u043A\u0443 \u0438 \u043F\u043E\u0432\u0442\u043E\u0440\u0438\u0442\u0435).");
      return scrub(out.join("\n"));
    }
    out.push("# \u0421\u0442\u0440\u0430\u043D\u0438\u0446\u0430", line("\u0430\u0434\u0440\u0435\u0441", page.page), line("\u0441\u043A\u0440\u0438\u043F\u0442 \u0440\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u0438\u044F \u043F\u0440\u0438\u043D\u044F\u043B \u043D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0438", page.state ? "\u0434\u0430" : "\u043D\u0435\u0442"));
    if (page.state) out.push(line("\u0432 \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u0435", `\u043F\u043E\u0434\u043C\u0435\u043D ${page.state.patches}, \u0438\u043C\u0451\u043D ${page.state.names}`));
    if (content) out.push(line("\u0432\u0438\u0434\u0435\u043D \u0440\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u0438\u044E", `\u0442\u0440\u0435\u043A\u043E\u0432 \u043F\u043E\u043A\u0430\u0437\u0430\u043D\u043E ${content.seen}, \u043B\u043E\u043A\u0430\u043B\u044C\u043D\u044B\u0445 \u043F\u043E\u0434\u043C\u0435\u043D ${content.local}`));
    out.push(line("\u0442\u0440\u0435\u043A-\u043C\u0430\u0441\u0441\u0438\u0432\u043E\u0432, \u043D\u0430\u0439\u0434\u0435\u043D\u043E/\u043F\u043E\u0434\u043C\u0435\u043D\u0435\u043D\u043E", `${page.engine?.found ?? 0}/${page.engine?.patched ?? 0}`));
    out.push(line("\u044D\u043B\u0435\u043C\u0435\u043D\u0442\u043E\u0432 data-audio \u0432 DOM", page.dataAudioElements), line("\u044D\u043B\u0435\u043C\u0435\u043D\u0442\u043E\u0432 <audio>", (page.audioElements || []).join(" | ") || "\u043D\u0435\u0442"));
    out.push(line("\u043C\u0435\u0434\u0438\u0430\u0437\u0430\u043F\u0440\u043E\u0441\u044B", (page.mediaRequests || []).join(" | ") || "\u043D\u0435 \u0437\u0430\u043C\u0435\u0447\u0435\u043D\u043E"));
    out.push(line("\u0434\u0440\u0443\u0433\u0438\u0435 \u0445\u043E\u0441\u0442\u044B (\u043F\u043E \u0447\u0438\u0441\u043B\u0443 \u0437\u0430\u043F\u0440\u043E\u0441\u043E\u0432)", JSON.stringify(page.foreignHosts || {})));
    out.push("", "# \u0422\u0440\u0435\u043A\u0438 \u0412\u041A, \u0447\u044C\u0451 \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u0435 \u0435\u0441\u0442\u044C \u0432 \u0441\u043F\u0438\u0441\u043A\u0435, \u043D\u043E \u043A\u043E\u0442\u043E\u0440\u044B\u0435 \u043D\u0435 \u043F\u043E\u0434\u043E\u0448\u043B\u0438 (\u043D\u0430\u0437\u0432\u0430\u043D\u0438\u0435 \u0438 \u0438\u0441\u043F\u043E\u043B\u043D\u0438\u0442\u0435\u043B\u044C \u2014 \u0438\u0437 \u0412\u041A \u0438 \u0438\u0437 \u0441\u043F\u0438\u0441\u043A\u0430)");
    const misses = page.nameMisses || [];
    if (!misses.length) out.push("\u043D\u0435\u0442: \u043D\u0438 \u043E\u0434\u043D\u043E \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u0435 \u0438\u0437 \u0412\u041A \u043D\u0435 \u0441\u043E\u0432\u043F\u0430\u043B\u043E \u0441 \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u0435\u043C \u0438\u0437 \u0441\u043F\u0438\u0441\u043A\u0430 (\u0438\u043B\u0438 \u0434\u0438\u0430\u0433\u043D\u043E\u0441\u0442\u0438\u043A\u0430 \u0431\u044B\u043B\u0430 \u0432\u044B\u043A\u043B\u044E\u0447\u0435\u043D\u0430 \u043F\u0440\u0438 \u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0435 \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u044B)");
    for (const m of misses) {
      const list2 = m.list.map((l) => `[${l.artists.join(", ")}${l.durationSec ? `, ${l.durationSec} \u0441` : ""}]`).join(" ");
      out.push(`\u0412\u041A: \xAB${m.vk.title}\xBB \u2014 ${m.vk.artist}, ${m.vk.durationSec} \u0441   \u0441\u043F\u0438\u0441\u043E\u043A: ${list2}`);
    }
    out.push("", "# \u0427\u0442\u043E \u043F\u043E\u0434\u043C\u0435\u043D\u0438\u043B\u043E \u0440\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u0438\u0435 (\u043F\u043E\u043B\u044F; \u0430\u0434\u0440\u0435\u0441 \u0437\u0432\u0443\u043A\u0430 \u0434\u043E \u2192 \u043F\u043E\u0441\u043B\u0435)");
    if (!(page.patchedSamples || []).length) out.push("\u043D\u0438\u0447\u0435\u0433\u043E: \u043D\u0438 \u043E\u0434\u0438\u043D \u0442\u0440\u0435\u043A \u043D\u0435 \u0431\u044B\u043B \u0438\u0437\u043C\u0435\u043D\u0451\u043D");
    for (const p of page.patchedSamples || []) out.push(`${p.key}: ${p.fields.join(", ")}; url ${p.urlBefore} \u2192 ${p.urlAfter}`);
    for (const r of page.restricted || []) {
      out.push("", `# \u0421\u0435\u0440\u044B\u0435 \u0442\u0440\u0435\u043A\u0438: ${r.name} \u2014 ${r.n} \u0448\u0442., \u0438\u0437 \u043D\u0438\u0445 \u043D\u0430\u0448\u043B\u043E\u0441\u044C \u0432 \u0441\u043F\u0438\u0441\u043A\u0435 \u043F\u043E\u0434\u043C\u0435\u043D ${r.matched}; \u043E\u0431\u044B\u0447\u043D\u044B\u0445 ${r.ok} \u0448\u0442. (\u0442\u043E\u043B\u044C\u043A\u043E \u0438\u043C\u0435\u043D\u0430 \u043F\u043E\u043B\u0435\u0439 \u0438 \u0447\u0438\u0441\u043B\u0430/\u0444\u043B\u0430\u0433\u0438)`);
      out.push(`\u0435\u0441\u0442\u044C \u0442\u043E\u043B\u044C\u043A\u043E \u0443 \u044D\u0442\u0438\u0445: ${r.onlyBad.join(", ") || "\u2014"}`);
      out.push(`\u0435\u0441\u0442\u044C \u0442\u043E\u043B\u044C\u043A\u043E \u0443 \u043E\u0431\u044B\u0447\u043D\u044B\u0445: ${r.onlyOk.join(", ") || "\u2014"}`);
      out.push(...r.differ.length ? r.differ.map((d) => `\u043E\u0442\u043B\u0438\u0447\u0430\u0435\u0442\u0441\u044F: ${d}`) : ["\u043E\u0442\u043B\u0438\u0447\u0430\u044E\u0449\u0438\u0445\u0441\u044F \u0437\u043D\u0430\u0447\u0435\u043D\u0438\u0439 \u043D\u0435\u0442"]);
      for (const x of r.samples || []) {
        const inList = x.matched ? "\u041F\u041E\u0414\u041E\u0428\u0401\u041B" : x.list === void 0 ? "\u0441\u043F\u0438\u0441\u043E\u043A \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u0439 \u043D\u0435 \u0437\u0430\u0433\u0440\u0443\u0436\u0435\u043D" : x.list ? `\u043D\u0430\u0437\u0432\u0430\u043D\u0438\u0435 \u0435\u0441\u0442\u044C \u0432 \u0441\u043F\u0438\u0441\u043A\u0435, \u043D\u043E \u043D\u0435 \u043F\u043E\u0434\u043E\u0448\u043B\u043E: ${x.list.map((l) => `[${l.artists.join(", ")}${l.durationSec ? `, ${l.durationSec} \u0441` : ""}]`).join(" ")}` : "\u0442\u0430\u043A\u043E\u0433\u043E \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u044F \u0432 \u0441\u043F\u0438\u0441\u043A\u0435 \u043D\u0435\u0442";
        const near = x.near ? `
      \u0443 \u044D\u0442\u043E\u0433\u043E \u0430\u0440\u0442\u0438\u0441\u0442\u0430 \u0432 \u0441\u043F\u0438\u0441\u043A\u0435 ${x.near.total} \u0442\u0440\u0435\u043A\u043E\u0432; \u0431\u043B\u0438\u0437\u043A\u0438\u0435 \u043F\u043E \u0434\u043B\u0438\u043D\u0435: ${x.near.near.map((t) => `\xAB${t.title}\xBB ${t.durationSec} \u0441`).join(", ") || "\u043D\u0435\u0442"}` : "";
        out.push(`  \xAB${x.title}\xBB \u2014 ${x.artist}, ${x.durationSec} \u0441, content_restricted=${x.flag ?? "-"}: ${inList}${near}`);
      }
    }
    out.push("", "# \u0422\u0440\u0435\u043A\u0438, \u043A\u043E\u0442\u043E\u0440\u044B\u0435 \u043F\u043B\u0435\u0435\u0440 \u0431\u0435\u0440\u0451\u0442 \u0438\u0437 reload_audios (\u043F\u043E\u043B\u043E\u0436\u0435\u043D\u0438\u0435 \xAB\u0441\u043B\u043E\u0442: \u0432\u0438\u0434 \u0430\u0434\u0440\u0435\u0441\u0430 .m3u8\xBB \u0438 \u043D\u0435 \u043F\u043E\u0434\u043E\u0448\u0435\u0434\u0448\u0438\u0435 \u0442\u0440\u0435\u043A\u0438 \u0438\u0437\u0432\u0435\u0441\u0442\u043D\u044B\u0445 \u0430\u0440\u0442\u0438\u0441\u0442\u043E\u0432)");
    out.push(line("\u0441\u043B\u043E\u0442\u044B \u0441 \u0430\u0434\u0440\u0435\u0441\u043E\u043C .m3u8", JSON.stringify(page.hlsSlots || {})));
    if (!(page.arrayMisses || []).length) out.push("\u043D\u0435 \u043F\u043E\u0434\u043E\u0448\u0435\u0434\u0448\u0438\u0445 \u0442\u0440\u0435\u043A\u043E\u0432 \u0438\u0437\u0432\u0435\u0441\u0442\u043D\u044B\u0445 \u0430\u0440\u0442\u0438\u0441\u0442\u043E\u0432: \u043D\u0435\u0442");
    for (const m of page.arrayMisses || []) out.push(`  \xAB${m.title}\xBB \u2014 ${m.artist}, ${m.durationSec} \u0441: \u043D\u0435 \u043F\u043E\u0434\u043E\u0448\u0451\u043B; \u0443 \u0430\u0440\u0442\u0438\u0441\u0442\u0430 \u0432 \u0441\u043F\u0438\u0441\u043A\u0435 ${m.near.total} \u0442\u0440\u0435\u043A\u043E\u0432, \u0431\u043B\u0438\u0437\u043A\u0438\u0435 \u043F\u043E \u0434\u043B\u0438\u043D\u0435: ${m.near.near.map((t) => `\xAB${t.title}\xBB ${t.durationSec} \u0441`).join(", ") || "\u043D\u0435\u0442"}`);
    if ((page.masked || []).length) {
      out.push("", "# \u041D\u0430\u0437\u0432\u0430\u043D\u0438\u044F \u0441\u043E \u0437\u0432\u0451\u0437\u0434\u043E\u0447\u043A\u0430\u043C\u0438 (\u0412\u041A \u0441\u043A\u0440\u044B\u043B \u043C\u0430\u0442): \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u043B\u0438 \u0432\u0435\u0440\u043D\u0443\u0442\u044C \u043D\u0430\u0441\u0442\u043E\u044F\u0449\u0435\u0435");
      for (const m of page.masked) {
        const same = m.sameLetter?.length ? `
      \u0432 \u0441\u043F\u0438\u0441\u043A\u0435 \u0443 \u0430\u0440\u0442\u0438\u0441\u0442\u0430 \u043D\u0430 \u0442\u0443 \u0436\u0435 \u0431\u0443\u043A\u0432\u0443: ${m.sameLetter.map((t) => `\xAB${t.title}\xBB${t.album ? ` (\u0430\u043B\u044C\u0431\u043E\u043C \xAB${t.album}\xBB)` : ""} ${t.durationSec || "?"} \u0441`).join(", ")}` : "";
        out.push(`  ${m.kind}: \xAB${m.title}\xBB \u2014 ${m.artist}${m.durationSec ? `, ${m.durationSec} \u0441` : ""}: ${m.restored ? "\u0432\u043E\u0441\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D\u043E" : "\u043D\u0435 \u0432\u043E\u0441\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D\u043E"}${m.restored ? "" : same}`);
      }
    }
    if ((page.rows || []).length) out.push("", "# \u041A\u0430\u043A \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u0430 \u0440\u0438\u0441\u0443\u0435\u0442 \u0441\u0442\u0440\u043E\u043A\u0438 (\u044D\u043B\u0435\u043C\u0435\u043D\u0442.\u043A\u043B\u0430\u0441\u0441\u044B, \u043F\u0440\u0438 \u043D\u0435\u043E\u0431\u044B\u0447\u043D\u044B\u0445 \u0437\u043D\u0430\u0447\u0435\u043D\u0438\u044F\u0445 opacity / filter; \u043E\u0442 \u0442\u0435\u043A\u0441\u0442\u0430 \u043D\u0430\u0440\u0443\u0436\u0443)", ...page.rows);
    if (Object.keys(page.answers || {}).length) {
      out.push("", "# \u041E\u0442\u043A\u0440\u044B\u0442\u0438\u0435 \u0434\u043E\u0431\u0430\u0432\u043B\u0435\u043D\u043D\u044B\u0445 \u0440\u0435\u043B\u0438\u0437\u043E\u0432 \u0438 \u0442\u0440\u0435\u043A\u043E\u0432 (\u0437\u0430\u043F\u0440\u043E\u0441 -> \u0447\u0442\u043E \u0441\u0434\u0435\u043B\u0430\u043D\u043E)");
      for (const [k, count] of Object.entries(page.answers)) out.push(`  \xD7${count}  ${k}`);
    }
    out.push("", "# \u0422\u0435\u043A\u0441\u0442\u044B \u043F\u0435\u0441\u0435\u043D (\u0437\u0430\u043F\u0440\u043E\u0441\u044B audio.getLyrics: \u043F\u0430\u0440\u0430\u043C\u0435\u0442\u0440\u044B \u0431\u0435\u0437 \u0437\u043D\u0430\u0447\u0435\u043D\u0438\u0439; \u043E\u043F\u043E\u0437\u043D\u0430\u043D \u043B\u0438 \u0442\u0440\u0435\u043A, \u0435\u0441\u0442\u044C \u043B\u0438 \u0442\u0435\u043A\u0441\u0442 \u0432 \u0441\u043F\u0438\u0441\u043A\u0435, \u0447\u0442\u043E \u0441\u0434\u0435\u043B\u0430\u043D\u043E)");
    if (!(page.lyrics || []).length) out.push("\u0437\u0430\u043F\u0440\u043E\u0441\u043E\u0432 \u0442\u0435\u043A\u0441\u0442\u0430 \u043D\u0435 \u0431\u044B\u043B\u043E (\u043E\u0442\u043A\u0440\u043E\u0439\u0442\u0435 \u0442\u0435\u043A\u0441\u0442 \u043F\u0435\u0441\u043D\u0438 \u041F\u041E\u0421\u041B\u0415 \u043E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u0438\u044F \u0432\u043A\u043B\u0430\u0434\u043A\u0438)");
    for (const l of page.lyrics || []) out.push(`  \xD7${l.n}  \u043F\u0430\u0440\u0430\u043C\u0435\u0442\u0440\u044B: ${l.params || "\u2014"}; \u0442\u0440\u0435\u043A \u043E\u043F\u043E\u0437\u043D\u0430\u043D: ${l.known ? "\u0434\u0430" : "\u043D\u0435\u0442"}; \u0442\u0435\u043A\u0441\u0442 \u0432 \u0441\u043F\u0438\u0441\u043A\u0435: ${l.listed ? "\u0435\u0441\u0442\u044C" : "\u043D\u0435\u0442"}; \u0441\u0442\u0440\u043E\u043A\u0438 \u043F\u043E\u043B\u0443\u0447\u0435\u043D\u044B: ${l.loaded ? "\u0434\u0430" : "\u043D\u0435\u0442"}; \u0438\u0442\u043E\u0433: ${l.action}${l.trace ? ` (${l.trace})` : ""}`);
    out.push("", `# \u0412\u0441\u0442\u0430\u0432\u043B\u0435\u043D\u043D\u044B\u0435 \u0442\u0440\u0435\u043A\u0438: \u0434\u043E\u0431\u0430\u0432\u043B\u0435\u043D\u043E \u0432 \u043E\u0442\u0432\u0435\u0442\u044B \u0412\u041A ${page.inserted ?? 0}; \u0437\u0430\u043F\u0440\u043E\u0441\u044B \u0412\u041A, \u0433\u0434\u0435 \u043E\u043D\u0438 \u0443\u043F\u043E\u043C\u0438\u043D\u0430\u044E\u0442\u0441\u044F: ${JSON.stringify(page.fakeRequests || {})}`);
    for (const [path, note] of Object.entries(page.insertNotes || {})) out.push(`  \u0432\u0441\u0442\u0430\u0432\u043A\u0430 \u0432 ${path}: ${note}`);
    out.push("", "# \u0412\u043E\u0441\u043F\u0440\u043E\u0438\u0437\u0432\u0435\u0434\u0435\u043D\u0438\u0435 (\u0447\u0442\u043E \u043F\u043B\u0435\u0435\u0440 \u0412\u041A \u0432\u043A\u043B\u044E\u0447\u0430\u043B; error \u2014 \u043A\u043E\u0434 \u043E\u0448\u0438\u0431\u043A\u0438 \u043C\u0435\u0434\u0438\u0430, 4 = \u0438\u0441\u0442\u043E\u0447\u043D\u0438\u043A \u043D\u0435 \u043F\u043E\u0434\u0434\u0435\u0440\u0436\u0438\u0432\u0430\u0435\u0442\u0441\u044F)");
    if (!(page.media || []).length) out.push("\u043D\u0435 \u0437\u0430\u043C\u0435\u0447\u0435\u043D\u043E (\u0432\u043A\u043B\u044E\u0447\u0438\u0442\u0435 \u0442\u0440\u0435\u043A \u041F\u041E\u0421\u041B\u0415 \u043E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u0438\u044F \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u044B \u0441 \u0432\u043A\u043B\u044E\u0447\u0451\u043D\u043D\u043E\u0439 \u0434\u0438\u0430\u0433\u043D\u043E\u0441\u0442\u0438\u043A\u043E\u0439)");
    for (const m of page.media || []) out.push(`${m.tag}: ${m.src}${m.from ? ` \u2014 ${m.from}` : ""}${m.durationSec !== void 0 ? `, \u0434\u043B\u0438\u0442\u0435\u043B\u044C\u043D\u043E\u0441\u0442\u044C ${m.durationSec} \u0441` : ""}${m.error !== void 0 ? `  error=${m.error}` : ""}`);
    if (page.objectUrls) out.push(line("blob-\u0430\u0434\u0440\u0435\u0441\u0430, \u0441\u043E\u0437\u0434\u0430\u043D\u043D\u044B\u0435 \u0441\u0430\u043C\u043E\u0439 \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u0435\u0439", `MediaSource \xD7${page.objectUrls.mediaSource}, \u0444\u0430\u0439\u043B\u043E\u0432 \xD7${page.objectUrls.blob}`));
    if (page.foreignKinds && Object.keys(page.foreignKinds).length) out.push(line("\u0447\u0443\u0436\u0438\u0435 \u0445\u043E\u0441\u0442\u044B \u043F\u043E \u0442\u0438\u043F\u0443 \u0444\u0430\u0439\u043B\u0430", JSON.stringify(page.foreignKinds)));
    out.push(line("\u0437\u0430\u0431\u043B\u043E\u043A\u0438\u0440\u043E\u0432\u0430\u043D\u043E \u043F\u043E\u043B\u0438\u0442\u0438\u043A\u043E\u0439 \u0431\u0435\u0437\u043E\u043F\u0430\u0441\u043D\u043E\u0441\u0442\u0438 \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u044B (\u0445\u043E\u0441\u0442 \u0438 \u043F\u0440\u0430\u0432\u0438\u043B\u043E)", Object.keys(page.blockedByPolicy || {}).length ? JSON.stringify(page.blockedByPolicy) : "\u043D\u0438\u0447\u0435\u0433\u043E"));
    out.push("", "# \u041A\u0430\u0440\u0442\u0438\u043D\u043A\u0438 \u043E\u0431\u043B\u043E\u0436\u0435\u043A (\u0437\u0430\u0433\u0440\u0443\u0436\u0430\u0435\u0442\u0441\u044F \u043B\u0438 \u043E\u0431\u044B\u0447\u043D\u044B\u043C \u0438 \xABcross-origin\xBB \u0441\u043F\u043E\u0441\u043E\u0431\u043E\u043C; \u043A\u0430\u043A\u0438\u0435 \u043D\u0435 \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u043B\u0438\u0441\u044C \u043D\u0430 \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u0435)");
    for (const [host, r] of Object.entries(page.covers || {})) out.push(`  ${host}: \u043E\u0431\u044B\u0447\u043D\u044B\u043C ${r.plain}, cross-origin ${r.cors}`);
    out.push(line("\u043D\u0435 \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u043B\u0438\u0441\u044C", Object.keys(page.brokenImages || {}).length ? JSON.stringify(page.brokenImages) : "\u0442\u0430\u043A\u0438\u0445 \u043D\u0435\u0442"));
    if (page.player && (page.player.current || (page.player.dom || []).length || page.player.fckCoverApplied)) {
      out.push("", "# \u041F\u043B\u0435\u0435\u0440 (\u0444\u043E\u0440\u043C\u0430 \u0442\u0435\u043A\u0443\u0449\u0435\u0433\u043E \u0442\u0440\u0435\u043A\u0430 \u0438 \u043E\u0431\u043B\u043E\u0436\u043A\u0430 \u0432 DOM)");
      if (page.player.current) out.push(line("\u0442\u0435\u043A\u0443\u0449\u0438\u0439 \u0442\u0440\u0435\u043A", page.player.current));
      if (page.player.cur14Parts !== void 0) out.push(line("\u0441\u0441\u044B\u043B\u043E\u043A \u0432 \u0441\u043B\u043E\u0442\u0435 14", page.player.cur14Parts));
      if (page.player.audioObj) out.push(line("audioObj", JSON.stringify(page.player.audioObj)));
      if (page.player.fckCoverApplied !== void 0) out.push(line("\u043F\u043E\u0434\u0441\u0442\u0430\u043D\u043E\u0432\u043E\u043A \u043E\u0431\u043B\u043E\u0436\u043A\u0438 CSS", page.player.fckCoverApplied));
      for (const d of page.player.dom || []) out.push(`  ${d}`);
    }
    out.push("", "# \u041F\u043E\u0441\u043B\u0435\u0434\u043D\u0438\u0435 \u0437\u0430\u043F\u0440\u043E\u0441\u044B \u043F\u043E \u043F\u043E\u0440\u044F\u0434\u043A\u0443 (\u0441\u0435\u043A\u0443\u043D\u0434\u044B \u0441 \u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0438 \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u044B)");
    out.push(...(page.timeline || []).slice(-40));
    out.push("", "# \u0417\u0430\u043F\u0440\u043E\u0441\u044B \u043A \u0412\u041A (\u0430\u0434\u0440\u0435\u0441 \u0431\u0435\u0437 \u043F\u0430\u0440\u0430\u043C\u0435\u0442\u0440\u043E\u0432; n \u2014 \u0441\u043A\u043E\u043B\u044C\u043A\u043E \u0440\u0430\u0437; read \u2014 \u0440\u0430\u0437\u0431\u0438\u0440\u0430\u043B\u0438\u0441\u044C \u043B\u0438; found/patched \u2014 \u043D\u0430\u0439\u0434\u0435\u043D\u043E/\u043F\u043E\u0434\u043C\u0435\u043D\u0435\u043D\u043E \u0442\u0440\u0435\u043A\u043E\u0432)");
    const rows = [...page.endpoints || []].sort((a, b) => (b.sniff?.objects || 0) + b.found - ((a.sniff?.objects || 0) + a.found) || b.n - a.n);
    for (const e of rows.slice(0, 60)) {
      let text = `${e.path}  n=${e.n} read=${e.read ? "\u0434\u0430" : "\u043D\u0435\u0442"} found=${e.found} patched=${e.patched}`;
      if (e.blocks) text += `
    \u0431\u043B\u043E\u043A\u0438 \u043A\u0430\u0442\u0430\u043B\u043E\u0433\u0430: ${e.blocks}`;
      if (e.streams) text += `
    audio_streams (\u0432\u0438\u0434\u044B \u043F\u043E\u0442\u043E\u043A\u043E\u0432): ${e.streams}`;
      if (e.shape) text += `
    \u0441\u0442\u0440\u0443\u043A\u0442\u0443\u0440\u0430 \u043E\u0442\u0432\u0435\u0442\u0430: ${e.shape}`;
      for (const [i, other] of (e.shapes || []).slice(1).entries()) {
        text += `
    \u0434\u0440\u0443\u0433\u043E\u0439 \u0432\u0438\u0434 \u043E\u0442\u0432\u0435\u0442\u0430 \u2116${i + 2}:`;
        if (other.blocks) text += `
      \u0431\u043B\u043E\u043A\u0438 \u043A\u0430\u0442\u0430\u043B\u043E\u0433\u0430: ${other.blocks}`;
        text += `
      \u0441\u0442\u0440\u0443\u043A\u0442\u0443\u0440\u0430: ${other.shape}`;
      }
      if (e.methods && e.methods.length) text += `
    \u043C\u0435\u0442\u043E\u0434\u044B \u0432\u043D\u0443\u0442\u0440\u0438 \u0437\u0430\u043F\u0440\u043E\u0441\u0430: ${e.methods.join(", ")}`;
      if (e.sniff && e.sniff.urlBearing) text += `
    \u043E\u0431\u044A\u0435\u043A\u0442\u043E\u0432 \u0441 \u0430\u0434\u0440\u0435\u0441\u043E\u043C \u0437\u0432\u0443\u043A\u0430 \u0431\u0435\u0437 \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u044F: ${e.sniff.urlBearing}; \u043F\u043E\u043B\u044F: ${JSON.stringify(e.sniff.urlKeys)}`;
      if (e.sniff && (e.sniff.objects || e.sniff.arrays)) {
        text += `
    \u043F\u043E\u0445\u043E\u0436\u0438\u0445 \u043D\u0430 \u0442\u0440\u0435\u043A: \u043E\u0431\u044A\u0435\u043A\u0442\u043E\u0432 ${e.sniff.objects}, \u0438\u0437 \u043D\u0438\u0445 \u043F\u0440\u0438\u043D\u044F\u0442\u043E ${e.sniff.accepted}, \u043C\u0430\u0441\u0441\u0438\u0432\u043E\u0432 ${e.sniff.arrays}, url=${e.sniff.sampleUrl ?? "-"}`;
        if (e.sniff.sampleKeys) text += `
    \u043F\u043E\u043B\u044F \u043F\u0440\u0438\u043D\u044F\u0442\u043E\u0433\u043E: ${JSON.stringify(e.sniff.sampleKeys)}`;
        if (e.sniff.rejectedKeys) text += `
    \u043F\u043E\u043B\u044F \u041D\u0415 \u043F\u0440\u0438\u043D\u044F\u0442\u043E\u0433\u043E: ${JSON.stringify(e.sniff.rejectedKeys)}`;
      }
      out.push(text);
    }
    if (!rows.length) out.push("(\u0437\u0430\u043F\u0440\u043E\u0441\u043E\u0432 \u043A \u0412\u041A \u043D\u0435 \u0437\u0430\u043C\u0435\u0447\u0435\u043D\u043E: \u043E\u0442\u043A\u0440\u043E\u0439\u0442\u0435 \xAB\u041C\u0443\u0437\u044B\u043A\u0443\xBB \u0443\u0436\u0435 \u041F\u041E\u0421\u041B\u0415 \u043E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u0438\u044F \u0432\u043A\u043B\u0430\u0434\u043A\u0438)");
    return scrub(out.join("\n"));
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
  var getReportFolder = () => get("report_folder");

  // src/popup/popup.js
  var $ = (id) => document.getElementById(id);
  var settings = normalizeSettings(null);
  var latestRemoteMeta = null;
  var latestYandexMeta = {};
  var activeVkTabId = null;
  var latestTabStatus = null;
  var justUpdated = false;
  var updating = false;
  async function save(patch) {
    settings = normalizeSettings({ ...settings, ...patch, adapter: { ...settings.adapter, ...patch.adapter || {} } });
    await chrome.storage.local.set({ settings });
  }
  function say(el, text, kind = "") {
    el.textContent = text;
    el.className = "hint " + kind;
  }
  function ago(ms) {
    const s = Math.round((Date.now() - ms) / 1e3);
    if (s < 60) return "\u0442\u043E\u043B\u044C\u043A\u043E \u0447\u0442\u043E";
    if (s < 3600) return `${Math.round(s / 60)} \u043C\u0438\u043D \u043D\u0430\u0437\u0430\u0434`;
    if (s < 86400) return `${Math.round(s / 3600)} \u0447 \u043D\u0430\u0437\u0430\u0434`;
    return `${Math.round(s / 86400)} \u0434\u043D \u043D\u0430\u0437\u0430\u0434`;
  }
  function renderView() {
    const view = popupViewState({
      settings,
      remoteMeta: latestRemoteMeta,
      yandexMeta: latestYandexMeta,
      tabStatus: latestTabStatus,
      justUpdated,
      updating
    });
    const icon = $("brandIcon");
    if (icon) icon.src = view.listReady ? "icons/ready-48.png" : "icons/48.png";
    const state = $("state");
    if (state) {
      state.textContent = view.pill.text;
      state.dataset.state = view.pill.state;
    }
    $("listCard")?.classList.toggle("setup-first", view.needsSetup);
    const listHeading = $("listHeading");
    if (listHeading) listHeading.textContent = view.listHeading;
    const updateBtn = $("update");
    if (updateBtn) {
      updateBtn.textContent = view.updateButton.text;
      updateBtn.disabled = view.updateButton.disabled;
      updateBtn.classList.toggle("primary", view.updateButton.primary);
    }
    $("open")?.classList.toggle("primary", view.openPrimary);
    const prog = $("updateProgress");
    const progFill = $("updateProgressFill");
    if (prog && progFill) {
      prog.hidden = !view.progress.visible;
      progFill.classList.toggle("indeterminate", view.progress.percent === null);
      progFill.style.width = view.progress.percent === null ? "" : `${view.progress.percent}%`;
    }
    const setupNote = $("setupNote");
    if (setupNote) {
      setupNote.hidden = !view.setupNote.visible;
      if (view.setupNote.visible) say(setupNote, view.setupNote.text, view.setupNote.kind);
    }
    const tabBar = $("tabBar");
    if (tabBar) {
      tabBar.hidden = !view.tabBar.visible;
      tabBar.className = view.tabBar.kind ? `tab-bar ${view.tabBar.kind}` : "tab-bar";
      $("tabBarText").textContent = view.tabBar.text;
      const reloadBtn = $("reloadTab");
      reloadBtn.hidden = !view.tabBar.showReload;
      reloadBtn.textContent = view.tabBar.reloadLabel || "\u041E\u0431\u043D\u043E\u0432\u0438\u0442\u044C";
    }
  }
  async function refreshTabStatus() {
    const id = await activeTabId();
    try {
      const reply = await chrome.tabs.sendMessage(id, { type: "fck:status" });
      if (reply?.ok) {
        activeVkTabId = id;
        latestTabStatus = reply;
      } else {
        activeVkTabId = null;
        latestTabStatus = null;
      }
    } catch {
      activeVkTabId = null;
      latestTabStatus = null;
    }
    renderView();
  }
  async function showListStatus() {
    const { remote_meta: meta, yandex_meta: yMeta } = await chrome.storage.local.get(["remote_meta", "yandex_meta"]);
    latestRemoteMeta = meta || null;
    latestYandexMeta = yMeta || {};
    renderView();
    const el = $("listStatus");
    if (!settings.listUrl) {
      $("namesStatus").textContent = "";
      $("update").hidden = true;
      return say(el, "\u0421\u043F\u0438\u0441\u043E\u043A \u0437\u0430\u043C\u0435\u043D \u043D\u0435 \u0437\u0430\u0434\u0430\u043D. \u0420\u0430\u0431\u043E\u0442\u0430\u044E\u0442 \u0442\u043E\u043B\u044C\u043A\u043E \u0432\u0430\u0448\u0438 \u043F\u043E\u0434\u043C\u0435\u043D\u044B \u0438\u0437 \u0440\u0435\u0434\u0430\u043A\u0442\u043E\u0440\u0430.");
    }
    $("update").hidden = false;
    if (!meta || !meta.checkedAt) return say(el, "\u041D\u0430\u0436\u043C\u0438\u0442\u0435 \u043A\u043D\u043E\u043F\u043A\u0443 \u043D\u0438\u0436\u0435 \u043E\u0434\u0438\u043D \u0440\u0430\u0437, \u0447\u0442\u043E\u0431\u044B \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u0442\u044C \u0431\u0430\u0437\u0443 \u0442\u0440\u0435\u043A\u043E\u0432 \u0438 \u0437\u0430\u043F\u0443\u0441\u0442\u0438\u0442\u044C \u0430\u0432\u0442\u043E\u0437\u0430\u043C\u0435\u043D\u0443.");
    const base = `\u0422\u0440\u0435\u043A\u043E\u0432 \u0432 \u0441\u043F\u0438\u0441\u043A\u0435: ${meta.count ?? 0} \xB7 \u043F\u0440\u043E\u0432\u0435\u0440\u0435\u043D ${ago(meta.checkedAt)}`;
    const ready = isListReady({ settings, remoteMeta: latestRemoteMeta, yandexMeta: latestYandexMeta });
    if (meta.error) say(el, `${base}. \u041E\u0448\u0438\u0431\u043A\u0430: ${meta.error}. \u0418\u0441\u043F\u043E\u043B\u044C\u0437\u0443\u0435\u0442\u0441\u044F \u0441\u043E\u0445\u0440\u0430\u043D\u0451\u043D\u043D\u0430\u044F \u043A\u043E\u043F\u0438\u044F.`, "err");
    else say(el, base, ready ? "ok" : "");
    await showNames();
  }
  async function showNames() {
    const { remote_meta: list, yandex_meta: meta = {} } = await chrome.storage.local.get(["remote_meta", "yandex_meta"]);
    latestRemoteMeta = list || null;
    latestYandexMeta = meta || {};
    renderView();
    const el = $("namesStatus");
    if (list?.kind !== "yandex" || !settings.listUrl) return say(el, "");
    const known = meta.matchable ?? 0;
    const total = Number(meta.total ?? list?.count) || 0;
    const ready = isListReady({ settings, remoteMeta: list, yandexMeta: meta });
    if (meta.running) {
      const pct = meta.todo > 0 ? ` (${Math.min(100, Math.round((meta.done ?? 0) / meta.todo * 100))}%)` : "";
      return say(el, `\u0417\u0430\u0433\u0440\u0443\u0436\u0430\u044E \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u044F: ${meta.done ?? 0} \u0438\u0437 ${meta.todo ?? "?"}${pct}\u2026`);
    }
    const needsToken = Boolean(meta.error) && (meta.authError === true || /HTTP\s*(?:401|403)\b/.test(String(meta.error)));
    $("tokenBox").hidden = !needsToken;
    if (meta.error) say(el, `\u041D\u0430\u0437\u0432\u0430\u043D\u0438\u044F: ${meta.error}`, "err");
    else if (known === 0) say(el, "\u041D\u0430\u0437\u0432\u0430\u043D\u0438\u044F \u0435\u0449\u0451 \u043D\u0435 \u0437\u0430\u0433\u0440\u0443\u0436\u0435\u043D\u044B: \u043D\u0430\u0436\u043C\u0438\u0442\u0435 \u043A\u043D\u043E\u043F\u043A\u0443 \u043D\u0438\u0436\u0435, \u0447\u0442\u043E\u0431\u044B \u0437\u0430\u0432\u0435\u0440\u0448\u0438\u0442\u044C \u043D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0443.");
    else if (!ready) say(el, `\u041D\u0430\u0437\u0432\u0430\u043D\u0438\u044F \u0437\u0430\u0433\u0440\u0443\u0436\u0435\u043D\u044B \u0442\u043E\u043B\u044C\u043A\u043E \u0443 ${known} \u0438\u0437 ${total} \u0442\u0440\u0435\u043A\u043E\u0432. \u041D\u0430\u0436\u043C\u0438\u0442\u0435 \u043A\u043D\u043E\u043F\u043A\u0443 \u043D\u0438\u0436\u0435, \u0447\u0442\u043E\u0431\u044B \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u0442\u044C \u043E\u0441\u0442\u0430\u043B\u044C\u043D\u044B\u0435 \u0438 \u0437\u0430\u043F\u0443\u0441\u0442\u0438\u0442\u044C \u0430\u0432\u0442\u043E\u0437\u0430\u043C\u0435\u043D\u0443.`);
    else say(el, `\u041D\u0430\u0437\u0432\u0430\u043D\u0438\u044F \u0438\u0437\u0432\u0435\u0441\u0442\u043D\u044B \u0443 ${known} \u0442\u0440\u0435\u043A\u043E\u0432. \u041F\u043E\u0441\u043B\u0435 \u043E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u0438\u044F \u043F\u0435\u0440\u0435\u0437\u0430\u0433\u0440\u0443\u0437\u0438\u0442\u0435 \u0432\u043A\u043B\u0430\u0434\u043A\u0443 \u0412\u041A.`, "ok");
  }
  async function showSelfUpdate() {
    const { selfupdate_meta: meta = {} } = await chrome.storage.local.get("selfupdate_meta");
    const version = chrome.runtime.getManifest().version;
    const box = $("selfNotes");
    box.textContent = "";
    box.hidden = true;
    $("selfInstall").hidden = !meta.available;
    if (meta.available) {
      say($("selfStatus"), `\u0414\u043E\u0441\u0442\u0443\u043F\u043D\u0430 \u0432\u0435\u0440\u0441\u0438\u044F ${meta.latest} (\u0443 \u0432\u0430\u0441 ${version})${meta.staged ? ", \u0443\u0436\u0435 \u0441\u043A\u0430\u0447\u0430\u043D\u0430" : ""}.`, "ok");
      for (const section of meta.notes || []) {
        const h = document.createElement("b");
        h.textContent = `${section.version}${section.date ? ` \xB7 ${section.date}` : ""}`;
        const ul = document.createElement("ul");
        for (const line2 of section.lines.slice(0, 8)) {
          const li = document.createElement("li");
          li.textContent = line2;
          ul.append(li);
        }
        box.append(h, ul);
      }
      box.hidden = !box.childNodes.length;
    } else if (meta.error) say($("selfStatus"), `\u0412\u0435\u0440\u0441\u0438\u044F ${version}. \u041F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 \u043D\u0435 \u0443\u0434\u0430\u043B\u0430\u0441\u044C: ${meta.error}`, "err");
    else if (meta.checkedAt) say($("selfStatus"), `\u0412\u0435\u0440\u0441\u0438\u044F ${version} \xB7 \u043F\u043E\u0441\u043B\u0435\u0434\u043D\u044F\u044F \xB7 \u043F\u0440\u043E\u0432\u0435\u0440\u0435\u043D\u043E ${ago(meta.checkedAt)}. \u041F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 \u0438\u0434\u0451\u0442 \u0441\u0430\u043C\u0430 \u0440\u0430\u0437 \u0432 \u0447\u0430\u0441.`, "ok");
    else say($("selfStatus"), `\u0412\u0435\u0440\u0441\u0438\u044F ${version}. \u041F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 \u0438\u0434\u0451\u0442 \u0441\u0430\u043C\u0430 \u0440\u0430\u0437 \u0432 \u0447\u0430\u0441.`);
  }
  async function activeTabId() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab?.id;
  }
  async function init() {
    const { settings: stored } = await chrome.storage.local.get("settings");
    settings = normalizeSettings(stored);
    $("enabled").checked = settings.enabled;
    $("markReplaced").checked = settings.markReplaced;
    $("yandexToken").value = settings.yandexToken;
    renderView();
    $("enabled").addEventListener("change", async (e) => {
      await save({ enabled: e.target.checked });
      renderView();
    });
    $("reloadTab").addEventListener("click", async () => {
      if (activeVkTabId == null) return;
      try {
        await chrome.tabs.reload(activeVkTabId);
        window.close();
      } catch {
        await refreshTabStatus();
      }
    });
    $("open").addEventListener("click", async () => {
      const id = await activeTabId();
      const hint = $("openHint");
      try {
        const reply = await chrome.tabs.sendMessage(id, { type: "fck:open-editor" });
        if (reply?.ok) return window.close();
        say(hint, "\u0421\u0442\u0440\u0430\u043D\u0438\u0446\u0430 \u0435\u0449\u0451 \u0437\u0430\u0433\u0440\u0443\u0436\u0430\u0435\u0442\u0441\u044F \u2014 \u043F\u043E\u043F\u0440\u043E\u0431\u0443\u0439\u0442\u0435 \u0447\u0435\u0440\u0435\u0437 \u0441\u0435\u043A\u0443\u043D\u0434\u0443.", "err");
      } catch {
        say(hint, "\u041E\u0442\u043A\u0440\u043E\u0439\u0442\u0435 \u0432\u043A\u043B\u0430\u0434\u043A\u0443 vk.ru (\u0438 \u043E\u0431\u043D\u043E\u0432\u0438\u0442\u0435 \u0435\u0451 \u043F\u043E\u0441\u043B\u0435 \u0443\u0441\u0442\u0430\u043D\u043E\u0432\u043A\u0438 \u0440\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u0438\u044F), \u0437\u0430\u0442\u0435\u043C \u043F\u043E\u0432\u0442\u043E\u0440\u0438\u0442\u0435.", "err");
      }
    });
    const buildReport = async () => {
      let reply = null;
      try {
        reply = await chrome.tabs.sendMessage(await activeTabId(), { type: "fck:report" });
      } catch {
        reply = null;
      }
      const { remote_meta, yandex_meta } = await chrome.storage.local.get(["remote_meta", "yandex_meta"]);
      const text = formatReport({
        version: chrome.runtime.getManifest().version,
        settings: { enabled: settings.enabled, lite: settings.lite, nameMatch: settings.nameMatch, jsonPattern: settings.adapter.jsonPattern, index: settings.adapter.index },
        page: reply?.ok ? reply.data : null,
        content: reply?.ok ? reply : null,
        list: remote_meta,
        yandex: yandex_meta
      });
      const pad = (n) => String(n).padStart(2, "0");
      const now = /* @__PURE__ */ new Date();
      const filename = `fckcensor-vk-report-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.txt`;
      return { reply, text, filename };
    };
    const triggerBlobDownload = (text, filename) => {
      const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.hidden = true;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1e4);
    };
    const fallbackTextarea = (status, text, reply) => {
      const box = $("reportText");
      box.hidden = false;
      box.value = text;
      box.focus();
      box.select();
      if (!reply?.ok) return say(status, "\u0412\u043A\u043B\u0430\u0434\u043A\u0430 \u0412\u041A \u043D\u0435 \u043E\u0442\u0432\u0435\u0442\u0438\u043B\u0430. \u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0441\u043A\u0430\u0447\u0430\u0442\u044C \u0444\u0430\u0439\u043B \u2014 \u043E\u0442\u0447\u0451\u0442 \u043F\u043E\u043A\u0430\u0437\u0430\u043D \u043D\u0438\u0436\u0435 \u0431\u0435\u0437 \u0434\u0430\u043D\u043D\u044B\u0445 \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u044B.", "err");
      say(status, "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0441\u043A\u0430\u0447\u0430\u0442\u044C \u0444\u0430\u0439\u043B \u2014 \u0442\u0435\u043A\u0441\u0442 \u0432\u044B\u0434\u0435\u043B\u0435\u043D \u043D\u0438\u0436\u0435, \u043D\u0430\u0436\u043C\u0438\u0442\u0435 Ctrl+C.", "ok");
    };
    const showReportFolder = async () => {
      const btn = $("saveReportAs");
      if (!btn) return;
      const { report_folder_name: storedName } = await chrome.storage.local.get("report_folder_name");
      let name = typeof storedName === "string" ? storedName : "";
      if (!name) {
        const folder = await getReportFolder().catch(() => null);
        if (folder?.name) {
          name = folder.name;
          chrome.storage.local.set({ report_folder_name: name }).catch(() => {
          });
        }
      }
      btn.classList.toggle("active", Boolean(name));
      btn.title = name ? `\u041F\u0430\u043F\u043A\u0430 \u0434\u043B\u044F \u043E\u0442\u0447\u0451\u0442\u043E\u0432: \xAB${name}\xBB (\u043D\u0430\u0436\u043C\u0438\u0442\u0435, \u0447\u0442\u043E\u0431\u044B \u0441\u043C\u0435\u043D\u0438\u0442\u044C \u0438\u043B\u0438 \u0441\u0431\u0440\u043E\u0441\u0438\u0442\u044C)` : "\u0412\u044B\u0431\u0440\u0430\u0442\u044C \u043F\u0430\u043F\u043A\u0443 \u0434\u043B\u044F \u0441\u043E\u0445\u0440\u0430\u043D\u0435\u043D\u0438\u044F \u043E\u0442\u0447\u0451\u0442\u043E\u0432";
    };
    $("copyReport").addEventListener("click", async () => {
      const status = $("reportStatus");
      const { reply, text, filename } = await buildReport();
      const box = $("reportText");
      const folder = await getReportFolder().catch(() => null);
      if (folder) {
        try {
          const perm = await folder.queryPermission?.({ mode: "readwrite" }).catch(() => "denied");
          if (perm === "granted") {
            const fh = await folder.getFileHandle(filename, { create: true });
            const w = await fh.createWritable();
            await w.write(text);
            await w.close();
            box.hidden = true;
            if (!reply?.ok) return say(status, `\u0412\u043A\u043B\u0430\u0434\u043A\u0430 \u0412\u041A \u043D\u0435 \u043E\u0442\u0432\u0435\u0442\u0438\u043B\u0430. \u041E\u0442\u0447\u0451\u0442 \u0441\u043E\u0445\u0440\u0430\u043D\u0451\u043D \u0432 \xAB${folder.name}\xBB \u0431\u0435\u0437 \u0434\u0430\u043D\u043D\u044B\u0445 \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u044B: ${filename}`, "err");
            return say(status, `\u041E\u0442\u0447\u0451\u0442 \u0441\u043E\u0445\u0440\u0430\u043D\u0451\u043D \u0432 \xAB${folder.name}\xBB: ${filename}`, "ok");
          }
        } catch {
        }
        try {
          triggerBlobDownload(text, filename);
          box.hidden = true;
          return say(status, `\u041D\u0435\u0442 \u0434\u043E\u0441\u0442\u0443\u043F\u0430 \u043A \u043F\u0430\u043F\u043A\u0435 \xAB${folder.name}\xBB \u2014 \u0441\u043A\u0430\u0447\u0430\u043D\u043E \u0432 \xAB\u0417\u0430\u0433\u0440\u0443\u0437\u043A\u0438\xBB. \u041D\u0430\u0436\u043C\u0438\u0442\u0435 \u0438\u043A\u043E\u043D\u043A\u0443 \u043F\u0430\u043F\u043A\u0438, \u0447\u0442\u043E\u0431\u044B \u0432\u044B\u0431\u0440\u0430\u0442\u044C \u0435\u0451 \u0437\u0430\u043D\u043E\u0432\u043E.`, "warn");
        } catch {
          return fallbackTextarea(status, text, reply);
        }
      }
      try {
        triggerBlobDownload(text, filename);
        box.hidden = true;
        if (!reply?.ok) return say(status, `\u0412\u043A\u043B\u0430\u0434\u043A\u0430 \u0412\u041A \u043D\u0435 \u043E\u0442\u0432\u0435\u0442\u0438\u043B\u0430. \u041E\u0442\u0447\u0451\u0442 \u0441\u043A\u0430\u0447\u0430\u043D \u0431\u0435\u0437 \u0434\u0430\u043D\u043D\u044B\u0445 \u0441\u0442\u0440\u0430\u043D\u0438\u0446\u044B: ${filename}`, "err");
        say(status, `\u041E\u0442\u0447\u0451\u0442 \u0441\u043A\u0430\u0447\u0430\u043D: ${filename}`, "ok");
      } catch {
        fallbackTextarea(status, text, reply);
      }
    });
    $("saveReportAs")?.addEventListener("click", async () => {
      await chrome.tabs.create({ url: chrome.runtime.getURL("update.html?mode=report-folder") });
      window.close();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.settings) {
        settings = normalizeSettings(changes.settings.newValue);
      }
      if (changes.selfupdate_meta) showSelfUpdate();
      if (changes.report_folder_name) showReportFolder();
      if (changes.settings || changes.remote_meta) showListStatus();
      else if (changes.yandex_meta) showNames();
    });
    $("update").addEventListener("click", async () => {
      const status = $("namesStatus");
      const { yandex_api_base: custom } = await chrome.storage.local.get("yandex_api_base");
      const origins = [new URL(typeof custom === "string" && safeUrl(custom) ? custom : "https://api.music.yandex.net").origin + "/*"];
      try {
        if (!await chrome.permissions.contains({ origins }) && !await chrome.permissions.request({ origins })) {
          return say(status, "\u0411\u0435\u0437 \u0434\u043E\u0441\u0442\u0443\u043F\u0430 \u043A api.music.yandex.net \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u044F \u043D\u0435 \u043F\u043E\u043B\u0443\u0447\u0438\u0442\u044C. \u041D\u0430\u0436\u043C\u0438\u0442\u0435 \u043A\u043D\u043E\u043F\u043A\u0443 \u0435\u0449\u0451 \u0440\u0430\u0437 \u0438 \u0440\u0430\u0437\u0440\u0435\u0448\u0438\u0442\u0435.", "err");
        }
      } catch {
      }
      updating = true;
      justUpdated = false;
      renderView();
      say($("listStatus"), "\u041E\u0431\u043D\u043E\u0432\u043B\u044F\u044E \u0441\u043F\u0438\u0441\u043E\u043A\u2026");
      say(status, "");
      try {
        const list = await chrome.runtime.sendMessage({ type: "fck:refresh", force: true });
        if (list && list.ok === false) {
          return say($("listStatus"), `\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u0442\u044C: ${list.error}. \u0418\u0441\u043F\u043E\u043B\u044C\u0437\u0443\u0435\u0442\u0441\u044F \u0441\u043E\u0445\u0440\u0430\u043D\u0451\u043D\u043D\u0430\u044F \u043A\u043E\u043F\u0438\u044F.`, "err");
        }
        await showListStatus();
        say(status, "\u0417\u0430\u0433\u0440\u0443\u0436\u0430\u044E \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u044F\u2026");
        const result = await chrome.runtime.sendMessage({ type: "fck:resolve-names" });
        if (result && result.ok === false) {
          say(status, `\u041D\u0435 \u0432\u044B\u0448\u043B\u043E: ${result.error}`, "err");
        } else {
          justUpdated = true;
          await Promise.all([showNames(), refreshTabStatus()]);
        }
      } finally {
        updating = false;
        renderView();
      }
    });
    $("markReplaced").addEventListener("change", (e) => save({ markReplaced: e.target.checked }));
    $("saveToken").addEventListener("click", async () => {
      const status = $("tokenStatus");
      const raw = $("yandexToken").value.trim();
      const token = cleanToken(raw);
      if (raw && !token) return say(status, "\u042D\u0442\u043E \u043D\u0435 \u043F\u043E\u0445\u043E\u0436\u0435 \u043D\u0430 OAuth-\u0442\u043E\u043A\u0435\u043D \u042F\u043D\u0434\u0435\u043A\u0441\u0430: \u043E\u043D \u0441\u043E\u0441\u0442\u043E\u0438\u0442 \u0438\u0437 \u0431\u0443\u043A\u0432, \u0446\u0438\u0444\u0440, \xAB_\xBB \u0438 \xAB-\xBB, \u0431\u0435\u0437 \u043F\u0440\u043E\u0431\u0435\u043B\u043E\u0432. \u041D\u0438\u0447\u0435\u0433\u043E \u043D\u0435 \u0441\u043E\u0445\u0440\u0430\u043D\u0435\u043D\u043E.", "err");
      $("yandexToken").value = token;
      const { yandex_meta } = await chrome.storage.local.get("yandex_meta");
      if (yandex_meta?.error || yandex_meta?.authError) await chrome.storage.local.set({ yandex_meta: { ...yandex_meta, error: "", authError: false } });
      await save({ yandexToken: token });
      say(status, token ? `\u0422\u043E\u043A\u0435\u043D \u043F\u0440\u0438\u043D\u044F\u0442 (${token.length} \u0441\u0438\u043C\u0432\u043E\u043B\u043E\u0432). \u041D\u0430\u0436\u043C\u0438\u0442\u0435 \xAB\u041E\u0431\u043D\u043E\u0432\u0438\u0442\u044C \u0441\u043F\u0438\u0441\u043E\u043A \u0438 \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u044F\xBB.` : "\u0422\u043E\u043A\u0435\u043D \u0443\u0434\u0430\u043B\u0451\u043D.", "ok");
    });
    await Promise.all([showSelfUpdate(), showListStatus(), refreshTabStatus(), showReportFolder()]);
    $("selfCheck").addEventListener("click", async () => {
      $("selfCheck").disabled = true;
      say($("selfStatus"), "\u041F\u0440\u043E\u0432\u0435\u0440\u044F\u044E\u2026");
      const result = await chrome.runtime.sendMessage({ type: "fck:selfupdate-check" });
      $("selfCheck").disabled = false;
      if (result && result.ok === false) say($("selfStatus"), `\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u043F\u0440\u043E\u0432\u0435\u0440\u0438\u0442\u044C: ${result.error}`, "err");
      else await showSelfUpdate();
    });
    $("selfInstall").addEventListener("click", async () => {
      $("selfInstall").disabled = true;
      say($("selfStatus"), "\u0423\u0441\u0442\u0430\u043D\u0430\u0432\u043B\u0438\u0432\u0430\u044E\u2026");
      const result = await chrome.runtime.sendMessage({ type: "fck:selfupdate-apply" });
      $("selfInstall").disabled = false;
      if (result?.ok) return say($("selfStatus"), `\u0412\u0435\u0440\u0441\u0438\u044F ${result.version} \u0443\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D\u0430, \u0440\u0430\u0441\u0448\u0438\u0440\u0435\u043D\u0438\u0435 \u043F\u0435\u0440\u0435\u0437\u0430\u043F\u0443\u0441\u043A\u0430\u0435\u0442\u0441\u044F. \u041E\u0431\u043D\u043E\u0432\u0438\u0442\u0435 \u0432\u043A\u043B\u0430\u0434\u043A\u0443 \u0412\u041A.`, "ok");
      if (result?.need) {
        await chrome.tabs.create({ url: chrome.runtime.getURL("update.html") });
        return window.close();
      }
      say($("selfStatus"), result?.error || "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0443\u0441\u0442\u0430\u043D\u043E\u0432\u0438\u0442\u044C \u043E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u0438\u0435.", "err");
    });
  }
  init();
})();
