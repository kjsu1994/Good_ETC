/* =========================================================================
   Good ETC Studio OS — Core State, Storage Compatibility & Environment
   Preserves all 36 legacy STORAGE_KEYS and works identically across:
   file://, LAN HTTP (game/server.py), GitHub Pages HTTPS, and Single-EXE.
   ========================================================================= */
(function () {
  "use strict";

  const STORAGE_KEYS = {
    theme: "theme",
    uiPrefs: "ui_prefs_v1",
    sectionHidden: "ui_section_hidden_v1",
    customPreset: "ui_custom_preset_v1",
    collapsed: "collapsed_v5",
    sectionOrder: "section_order_v5",
    todos: "smart_todo_v5",
    memoNotes: "smart_memo_notes_v32",
    memoActive: "smart_memo_active_v32",
    ollamaMessages: "ollama_chat_messages_v1",
    markdownDraft: "markdown_viewer_draft_v1",
    apiHistory: "api_request_history_v1",
    lanName: "lan_socket_name_v1",
    lanLastRoom: "lan_socket_last_room_v1",
    favorites: "favorite_links_v1",
    errorKb: "analysis_error_kb_v1",
    logInput: "analysis_log_input",
    logKeyword: "analysis_log_keyword",
    patternKeywords: "analysis_pattern_keywords",
    charInput: "analysis_char_input",
    hexSpec: "analysis_hex_spec",
    structuredInput: "analysis_structured_input",
    structuredSearch: "analysis_structured_search",
    wpfBindingInput: "wpf_binding_input_v1",
    wpfResourceInput: "wpf_resource_input_v1",
    wpfLayoutColumns: "wpf_layout_columns_v1",
    wpfLayoutRows: "wpf_layout_rows_v1",
    wpfLayoutWidth: "wpf_layout_width_v1",
    wpfLayoutHeight: "wpf_layout_height_v1",
    wpfLayoutAuto: "wpf_layout_auto_v1",
    wpfLayoutDpi: "wpf_layout_dpi_v1",
    wpfProjectInput: "wpf_project_input_v1",
    wpfSnippetClass: "wpf_snippet_class_v1",
    wpfSnippetStyle: "wpf_snippet_style_v1",
    wpfSnippetProperties: "wpf_snippet_properties_v1",
    wpfSnippetCommands: "wpf_snippet_commands_v1",
    logPrefix: "analysis_log_",
    patternPrefix: "analysis_pattern_",
    timelinePrefix: "analysis_timeline_",
    cloudHubHost: "goodetc_cloud_hub_host_v1",
    lanAutoConnect: "goodetc_lan_auto_connect_v1",
    lanLastHub: "goodetc_lan_last_hub_v1",
    lanActiveHub: "goodetc_lan_active_hub_v1",
    screensaverPrefs: "goodetc_screensaver_prefs_v1",
  };

  // Built-in default Render cloud hub domain for GitHub Pages users (editable in UI)
  const DEFAULT_CLOUD_HUB_HOST = "good-etc-hub.onrender.com";

  const DEFAULT_UI_PREFS = {
    accent: "#10b981",
    fontScale: 1,
    density: "normal", // compact | normal | comfy
    ambient: 75,
    contentWidth: 1240,
    layoutMode: "single", // bento | single
    weatherCity: "seoul",
    railCollapsed: false,
    customContextMenu: true,
  };

  const UI_PRESETS = {
    default: {
      label: "스튜디오 기본",
      accent: "#10b981",
      fontScale: 1,
      density: "normal",
      ambient: 75,
      contentWidth: 1240,
      layoutMode: "single",
    },
    compact: {
      label: "컴팩트 집중",
      accent: "#3b82f6",
      fontScale: 0.94,
      density: "compact",
      ambient: 45,
      contentWidth: 1180,
      layoutMode: "bento",
    },
    wide: {
      label: "와이드 개발",
      accent: "#8b5cf6",
      fontScale: 1,
      density: "normal",
      ambient: 65,
      contentWidth: 1420,
      layoutMode: "bento",
    },
    minimal: {
      label: "미니멀 라이트",
      accent: "#0ea5e9",
      fontScale: 1.04,
      density: "comfy",
      ambient: 18,
      contentWidth: 1080,
      layoutMode: "single",
    },
  };

  const ACCENT_SWATCHES = [
    { name: "에메랄드", hex: "#10b981" },
    { name: "코발트", hex: "#3b82f6" },
    { name: "스카이", hex: "#0ea5e9" },
    { name: "바이올렛", hex: "#8b5cf6" },
    { name: "로즈", hex: "#f43f5e" },
    { name: "앰버", hex: "#f59e0b" },
  ];

  const WEATHER_API_KEY = "9a641936a27c609e7cd2d4fa00e16c6f";

  const WEATHER_REGIONS = {
    seoul: { name: "서울", lat: 37.5665, lon: 126.978 },
    incheon: { name: "인천", lat: 37.4563, lon: 126.7052 },
    suwon: { name: "수원", lat: 37.2636, lon: 127.0286 },
    yongin: { name: "용인", lat: 37.2411, lon: 127.1776 },
    goyang: { name: "고양", lat: 37.6584, lon: 126.832 },
    seongnam: { name: "성남", lat: 37.42, lon: 127.1265 },
    busan: { name: "부산", lat: 35.1796, lon: 129.0756 },
    daegu: { name: "대구", lat: 35.8714, lon: 128.6014 },
    daejeon: { name: "대전", lat: 36.3504, lon: 127.3845 },
    gwangju: { name: "광주", lat: 35.1595, lon: 126.8526 },
    ulsan: { name: "울산", lat: 35.5384, lon: 129.3114 },
    sejong: { name: "세종", lat: 36.48, lon: 127.289 },
    chuncheon: { name: "춘천", lat: 37.8813, lon: 127.7298 },
    gangneung: { name: "강릉", lat: 37.7519, lon: 128.8761 },
    cheongju: { name: "청주", lat: 36.6424, lon: 127.489 },
    jeonju: { name: "전주", lat: 35.8242, lon: 127.148 },
    jeju: { name: "제주", lat: 33.4996, lon: 126.5312 },
  };

  function getStoreBackend() {
    if (
      window.goodEtcStorage &&
      typeof window.goodEtcStorage.getItem === "function"
    ) {
      return window.goodEtcStorage;
    }
    return window.localStorage;
  }

  const storage = {
    get(key, fallback = null) {
      try {
        const val = getStoreBackend().getItem(key);
        return val === null || val === undefined ? fallback : val;
      } catch (_err) {
        return fallback;
      }
    },
    set(key, value) {
      try {
        getStoreBackend().setItem(key, String(value));
        return true;
      } catch (_err) {
        return false;
      }
    },
    remove(key) {
      try {
        getStoreBackend().removeItem(key);
        return true;
      } catch (_err) {
        return false;
      }
    },
    getJson(key, fallback) {
      const raw = this.get(key, null);
      if (raw === null || raw === "") return fallback;
      try {
        const parsed = JSON.parse(raw);
        return parsed === null || parsed === undefined ? fallback : parsed;
      } catch (_err) {
        return fallback;
      }
    },
    setJson(key, obj) {
      try {
        return this.set(key, JSON.stringify(obj));
      } catch (_err) {
        return false;
      }
    },
  };

  function escapeHtml(text) {
    return String(text ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function debounce(fn, wait = 180) {
    let timer = null;
    return function (...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), wait);
    };
  }

  async function copyText(text) {
    const str = String(text ?? "");
    if (!str) return false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(str);
        return true;
      }
    } catch (_err) {
      // Fallback below
    }
    try {
      const area = document.createElement("textarea");
      area.value = str;
      area.style.position = "fixed";
      area.style.left = "-9999px";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch (_err) {
      return false;
    }
  }

  function downloadFile(
    filename,
    content,
    mimeType = "text/plain;charset=utf-8",
  ) {
    const blob =
      content instanceof Blob
        ? content
        : new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1200);
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
    return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  function encodeBase64Text(str) {
    const bytes = new TextEncoder().encode(String(str ?? ""));
    let binary = "";
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  }

  function decodeBase64Text(b64) {
    const binary = atob(String(b64 ?? "").trim());
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  }

  function normalizeUrl(raw) {
    const trimmed = String(raw || "").trim();
    if (!trimmed) return "";
    if (/^(javascript|data|vbscript):/i.test(trimmed)) return "";
    if (/^(https?:|mailto:|tel:|file:)/i.test(trimmed)) return trimmed;
    return `https://${trimmed}`;
  }

  function gameLauncherParams() {
    try {
      return new URLSearchParams(window.location.search || "");
    } catch (_err) {
      return new URLSearchParams();
    }
  }

  function gameIsLauncherShell() {
    const params = gameLauncherParams();
    const flag = String(params.get("launcher") || "").toLowerCase();
    return (
      flag === "1" ||
      flag === "exe" ||
      Boolean(window.GOOD_ETC_LAUNCHER_CONFIG?.launcher === "exe") ||
      Boolean(window.pywebview && window.pywebview.api)
    );
  }

  function isPrivateLanHost(hostname) {
    const host = String(hostname || "")
      .trim()
      .toLowerCase()
      .replace(/^\[/, "")
      .replace(/\]$/, "");
    return (
      !host ||
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host.startsWith("127.") ||
      host.startsWith("192.168.") ||
      host.startsWith("10.") ||
      host.startsWith("169.254.") ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    );
  }

  function isGithubPagesHost(hostname) {
    const host = String(
      hostname || window.location.hostname || "",
    ).toLowerCase();
    return host.endsWith(".github.io") || host === "github.io";
  }

  function detectAppEnvironment() {
    const proto = String(window.location.protocol || "").toLowerCase();
    const host = String(window.location.hostname || "").toLowerCase();
    const port = String(window.location.port || "");
    const isFile = proto === "file:";
    const isHttps = proto === "https:";
    const isGithubPages = isGithubPagesHost(host);
    const isLocalHost = isPrivateLanHost(host);
    const isLauncherShell = gameIsLauncherShell();
    const launcherCfg = window.GOOD_ETC_LAUNCHER_CONFIG || null;
    const params = gameLauncherParams();
    const launcherLanIp = String(
      launcherCfg?.gameHost || params.get("gameHost") || "",
    ).trim();
    const launcherPort = String(
      launcherCfg?.gamePort || params.get("gamePort") || "",
    ).trim();

    let mode = "lan-http";
    let label = "로컬 / 사내망 HTTP";
    let badgeClass = "badge-ok";
    if (isLauncherShell) {
      mode = "launcher-exe";
      label = "단일 EXE 런처";
      badgeClass = "badge-ok";
    } else if (isGithubPages) {
      mode = "github-pages";
      label = "GitHub Pages (HTTPS)";
      badgeClass = "badge-info";
    } else if (isFile) {
      mode = "file";
      label = "로컬 파일 (file://)";
      badgeClass = "badge-warn";
    } else if (isHttps && !isLocalHost) {
      mode = "https-web";
      label = "외부 HTTPS 웹";
      badgeClass = "badge-info";
    }

    const defaultHost = isLauncherShell
      ? launcherLanIp || host || "127.0.0.1"
      : isFile || isGithubPages || !host
        ? "127.0.0.1"
        : host;
    const defaultPort =
      launcherPort || port || (isHttps && !isLocalHost ? "443" : "7000");
    const needsWss = isHttps && !isLocalHost;
    const localApiBase =
      !isFile && isLocalHost && window.location.origin
        ? window.location.origin
        : isLauncherShell
          ? `http://127.0.0.1:${defaultPort}`
          : "";

    return {
      mode,
      label,
      badgeClass,
      protocol: proto,
      hostname: host,
      port,
      origin: window.location.origin || "",
      href: window.location.href || "",
      isFile,
      isHttps,
      isGithubPages,
      isLocalHost,
      isLauncherShell,
      needsWss,
      canDirectLanWs: !needsWss,
      defaultHost,
      defaultPort,
      localApiBase,
    };
  }

  function gameBaseDirHref() {
    try {
      const url = new URL(window.location.href);
      let path = url.pathname || "/";
      if (/\/index\.html$/i.test(path)) {
        path = path.replace(/\/index\.html$/i, "/");
      } else if (/\/home\.html$/i.test(path)) {
        path = path.replace(/\/home\.html$/i, "/");
      } else if (!path.endsWith("/")) {
        path = `${path}/`;
      }
      url.pathname = `${path}game/`;
      url.search = "";
      url.hash = "";
      return url.toString();
    } catch (_err) {
      return "./game/";
    }
  }

  function parseNetworkEndpoint(rawHost, rawPort, options = {}) {
    const defaultPath = options.path || "/hub";
    const env = detectAppEnvironment();
    let input = String(rawHost || "").trim();
    let portStr = String(rawPort || "").trim();

    if (!input) {
      input = env.defaultHost || "127.0.0.1";
    }

    let scheme = "";
    const schemeMatch = input.match(/^(wss?|https?):\/\//i);
    if (schemeMatch) {
      scheme = schemeMatch[1].toLowerCase();
      input = input.slice(schemeMatch[0].length);
    }

    let pathPart = "";
    const slashIdx = input.indexOf("/");
    if (slashIdx >= 0) {
      pathPart = input.slice(slashIdx);
      input = input.slice(0, slashIdx);
    }

    let host = input;
    if (host.startsWith("[")) {
      const endBracket = host.indexOf("]");
      if (endBracket > 0) {
        const after = host.slice(endBracket + 1);
        if (after.startsWith(":") && after.length > 1) {
          portStr = after.slice(1);
        }
        host = host.slice(0, endBracket + 1);
      }
    } else if (host.includes(":")) {
      const parts = host.split(":");
      if (parts.length === 2 && /^\d+$/.test(parts[1])) {
        host = parts[0];
        portStr = parts[1];
      }
    }

    const isSecure =
      scheme === "wss" ||
      scheme === "https" ||
      (!scheme && (portStr === "443" || env.needsWss));

    const wsProto = isSecure ? "wss" : "ws";
    const httpProto = isSecure ? "https" : "http";

    let effectivePort = portStr;
    if (!effectivePort) {
      effectivePort = isSecure ? "" : "7000";
    }
    const omitPort =
      !effectivePort ||
      (isSecure && effectivePort === "443") ||
      (!isSecure && effectivePort === "80");

    const authority = omitPort ? host : `${host}:${effectivePort}`;
    const wsPath = pathPart && pathPart !== "/" ? pathPart : defaultPath;
    const wsUrl = `${wsProto}://${authority}${wsPath}`;
    const httpUrl = `${httpProto}://${authority}`;
    const isMixedBlocked =
      env.isHttps && !isSecure && host !== "localhost" && host !== "127.0.0.1";

    return {
      host,
      port: effectivePort || (isSecure ? "443" : "7000"),
      authority,
      wsUrl,
      httpUrl,
      isSecure,
      isMixedBlocked,
      display: authority,
    };
  }

  /* ---- Accent Color & Theme Personalization ---- */
  function hexToRgb(hex) {
    const clean = String(hex || "#10b981")
      .replace("#", "")
      .trim();
    const full =
      clean.length === 3
        ? clean
            .split("")
            .map((c) => c + c)
            .join("")
        : clean.padEnd(6, "0").slice(0, 6);
    const num = parseInt(full, 16);
    if (Number.isNaN(num)) return { r: 16, g: 185, b: 129 };
    return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
  }

  function darkenRgb({ r, g, b }, factor = 0.84) {
    const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
    return `rgb(${clamp(r * factor)}, ${clamp(g * factor)}, ${clamp(b * factor)})`;
  }

  function getTheme() {
    const saved = storage.get(STORAGE_KEYS.theme, "");
    if (saved === "dark" || saved === "light") return saved;
    if (
      window.matchMedia &&
      window.matchMedia("(prefers-color-scheme: dark)").matches
    ) {
      return "dark";
    }
    return "light";
  }

  function postToNativeBrowser(payload) {
    try {
      if (
        window.__GOOD_ETC_NATIVE_BROWSER__ === true &&
        window.chrome &&
        window.chrome.webview &&
        typeof window.chrome.webview.postMessage === "function"
      ) {
        window.chrome.webview.postMessage(JSON.stringify(payload));
        return true;
      }
    } catch (_err) {
      // ignore outside native browser host
    }
    return false;
  }

  function openExternalUrl(rawUrl, title = "") {
    const url = normalizeUrl(rawUrl);
    if (!url) return false;
    if (postToNativeBrowser({ type: "goodetc:open-tab", url, title })) {
      return true;
    }
    window.open(url, "_blank", "noopener,noreferrer");
    return true;
  }

  function applyTheme(theme) {
    const next = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", next);
    storage.set(STORAGE_KEYS.theme, next);
    postToNativeBrowser({ type: "goodetc:theme", theme: next });
    window.dispatchEvent(
      new CustomEvent("goodetc:theme-changed", { detail: { theme: next } }),
    );
    return next;
  }

  function toggleTheme() {
    return applyTheme(getTheme() === "dark" ? "light" : "dark");
  }

  function loadUiPrefs() {
    const saved = storage.getJson(STORAGE_KEYS.uiPrefs, {});
    return Object.assign({}, DEFAULT_UI_PREFS, saved || {});
  }

  function applyUiPrefs(partial) {
    const prefs = Object.assign(loadUiPrefs(), partial || {});
    storage.setJson(STORAGE_KEYS.uiPrefs, prefs);

    const root = document.documentElement;
    const rgb = hexToRgb(prefs.accent);
    root.style.setProperty("--accent", prefs.accent);
    root.style.setProperty("--accent-hover", darkenRgb(rgb, 0.85));
    root.style.setProperty(
      "--accent-soft",
      `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.14)`,
    );
    root.style.setProperty(
      "--accent-ring",
      `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.30)`,
    );

    const fontScale = Math.max(
      0.85,
      Math.min(1.18, Number(prefs.fontScale) || 1),
    );
    root.style.setProperty("--font-scale", String(fontScale));

    const densityMap = { compact: 0.82, normal: 1, comfy: 1.18 };
    root.style.setProperty("--density", String(densityMap[prefs.density] || 1));

    const ambient = Math.max(0, Math.min(100, Number(prefs.ambient ?? 75)));
    root.style.setProperty("--ambient-opacity", String(ambient / 100));

    const width = Math.max(
      920,
      Math.min(1480, Number(prefs.contentWidth) || 1240),
    );
    root.style.setProperty("--content-width", `${width}px`);

    document.body.classList.toggle(
      "layout-single-col",
      prefs.layoutMode === "single",
    );
    document.body.classList.toggle(
      "rail-collapsed",
      Boolean(prefs.railCollapsed),
    );

    window.dispatchEvent(
      new CustomEvent("goodetc:prefs-changed", { detail: prefs }),
    );
    return prefs;
  }

  function exportBackupPayload() {
    return {
      version: 3,
      exportedAt: new Date().toISOString(),
      data: {
        [STORAGE_KEYS.theme]: getTheme(),
        [STORAGE_KEYS.uiPrefs]: storage.getJson(
          STORAGE_KEYS.uiPrefs,
          DEFAULT_UI_PREFS,
        ),
        [STORAGE_KEYS.collapsed]: storage.getJson(STORAGE_KEYS.collapsed, {}),
        [STORAGE_KEYS.sectionOrder]: storage.getJson(
          STORAGE_KEYS.sectionOrder,
          null,
        ),
        [STORAGE_KEYS.sectionHidden]: storage.getJson(
          STORAGE_KEYS.sectionHidden,
          {},
        ),
        [STORAGE_KEYS.todos]: storage.getJson(STORAGE_KEYS.todos, []),
        [STORAGE_KEYS.memoNotes]: storage.getJson(STORAGE_KEYS.memoNotes, []),
        [STORAGE_KEYS.memoActive]: storage.get(STORAGE_KEYS.memoActive, ""),
        [STORAGE_KEYS.favorites]: storage.getJson(STORAGE_KEYS.favorites, null),
      },
    };
  }

  function importBackupPayload(rawObj) {
    const source = rawObj && rawObj.data ? rawObj.data : rawObj;
    if (!source || typeof source !== "object") {
      throw new Error("유효한 백업 JSON 형식이 아닙니다.");
    }
    const allowedKeys = [
      STORAGE_KEYS.theme,
      STORAGE_KEYS.uiPrefs,
      STORAGE_KEYS.collapsed,
      STORAGE_KEYS.sectionOrder,
      STORAGE_KEYS.sectionHidden,
      STORAGE_KEYS.todos,
      STORAGE_KEYS.memoNotes,
      STORAGE_KEYS.memoActive,
      STORAGE_KEYS.favorites,
    ];
    let count = 0;
    for (const key of allowedKeys) {
      if (source[key] !== undefined && source[key] !== null) {
        if (typeof source[key] === "string") {
          storage.set(key, source[key]);
        } else {
          storage.setJson(key, source[key]);
        }
        count += 1;
      }
    }
    applyTheme(getTheme());
    applyUiPrefs(loadUiPrefs());
    window.dispatchEvent(new CustomEvent("goodetc:app-refresh"));
    return count;
  }

  // Re-hydrate UI when launcher async SQLite/file storage syncs
  window.addEventListener("goodetc:storage-synced", () => {
    applyTheme(getTheme());
    applyUiPrefs(loadUiPrefs());
    window.dispatchEvent(new CustomEvent("goodetc:app-refresh"));
  });

  function getCloudHubHost() {
    const saved = String(
      storage.get(STORAGE_KEYS.cloudHubHost, "") || "",
    ).trim();
    return saved || DEFAULT_CLOUD_HUB_HOST;
  }

  function setCloudHubHost(raw) {
    const clean = String(raw || "")
      .trim()
      .replace(/^https?:\/\//i, "")
      .replace(/^wss?:\/\//i, "")
      .replace(/\/.*$/, "");
    if (!clean) {
      storage.remove(STORAGE_KEYS.cloudHubHost);
      return "";
    }
    storage.set(STORAGE_KEYS.cloudHubHost, clean);
    return clean;
  }

  async function wakeCloudServer(endpoint, onStatus) {
    if (!endpoint || !endpoint.httpUrl)
      return { ok: false, error: "주소 없음" };
    const url = `${endpoint.httpUrl}/health`;
    if (typeof onStatus === "function")
      onStatus("서버 상태 확인 / 깨우는 중...");
    const ctrl =
      typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 38000) : null;
    try {
      const t0 = performance.now();
      const res = await fetch(url, {
        method: "GET",
        mode: "cors",
        cache: "no-store",
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (timer) clearTimeout(timer);
      if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
      const data = await res.json().catch(() => ({ ok: true }));
      return {
        ok: true,
        elapsedMs: Math.round(performance.now() - t0),
        rooms: data.rooms ?? 0,
        clients: data.clients ?? 0,
      };
    } catch (err) {
      if (timer) clearTimeout(timer);
      return {
        ok: false,
        error: err.name === "AbortError" ? "응답 시간 초과" : err.message,
      };
    }
  }

  function getLanAutoConnect() {
    const raw = storage.get(STORAGE_KEYS.lanAutoConnect, "");
    if (raw === "0" || raw === "false") return false;
    return true;
  }

  function setLanAutoConnect(enabled) {
    const next = Boolean(enabled);
    storage.set(STORAGE_KEYS.lanAutoConnect, next ? "1" : "0");
    window.dispatchEvent(
      new CustomEvent("goodetc:lan-autoconnect-changed", {
        detail: { enabled: next },
      }),
    );
    return next;
  }

  function getLastLanHub() {
    const saved = storage.getJson(STORAGE_KEYS.lanLastHub, null);
    if (!saved || typeof saved !== "object" || !saved.host) return null;
    return {
      host: String(saved.host || "").trim(),
      port: String(saved.port || "7000").trim(),
      hostName: String(saved.hostName || "").trim(),
      isSecure: Boolean(saved.isSecure),
    };
  }

  function setLastLanHub(info) {
    if (!info || !info.host) {
      storage.remove(STORAGE_KEYS.lanLastHub);
      return null;
    }
    const clean = {
      host: String(info.host || "").trim(),
      port: String(info.port || (info.isSecure ? "443" : "7000")).trim(),
      hostName: String(info.hostName || "").trim(),
      isSecure: Boolean(info.isSecure),
      updatedAt: Date.now(),
    };
    storage.setJson(STORAGE_KEYS.lanLastHub, clean);
    return clean;
  }

  function getActiveLanHub() {
    const saved = storage.getJson(STORAGE_KEYS.lanActiveHub, null);
    if (!saved || typeof saved !== "object" || !saved.host) return null;
    return {
      host: String(saved.host || "").trim(),
      port: String(saved.port || (saved.isSecure ? "443" : "7000")).trim(),
      hostName: String(saved.hostName || "").trim(),
      isSecure: Boolean(saved.isSecure),
      wsOrigin: String(saved.wsOrigin || "").trim(),
      connected: Boolean(saved.connected),
      source: String(saved.source || "").trim(),
    };
  }

  function setActiveLanHub(info) {
    if (!info || !info.host) {
      storage.remove(STORAGE_KEYS.lanActiveHub);
      window.dispatchEvent(
        new CustomEvent("goodetc:lan-hub-changed", { detail: null }),
      );
      return null;
    }
    const isSecure = Boolean(info.isSecure);
    const port = String(info.port || (isSecure ? "443" : "7000")).trim();
    const host = String(info.host || "").trim();
    const omitPort =
      (isSecure && port === "443") || (!isSecure && port === "80");
    const wsOrigin =
      String(info.wsOrigin || "").trim() ||
      `${isSecure ? "wss" : "ws"}://${host}${omitPort ? "" : `:${port}`}`;
    const clean = {
      host,
      port,
      hostName: String(info.hostName || host).trim(),
      isSecure,
      wsOrigin,
      connected: Boolean(info.connected),
      source: String(info.source || "manual").trim(),
      updatedAt: Date.now(),
    };
    storage.setJson(STORAGE_KEYS.lanActiveHub, clean);
    window.dispatchEvent(
      new CustomEvent("goodetc:lan-hub-changed", { detail: clean }),
    );
    return clean;
  }

  function buildFirewallBatScript(
    portRaw = "7000",
    ruleRaw = "GoodETC_LAN",
    remoteIpRaw = "",
    udpPortRaw = "47000",
    webPortRaw = "8085",
  ) {
    const port = String(portRaw || "7000").trim() || "7000";
    const udpPort = String(udpPortRaw || "47000").trim() || "47000";
    const webPort = String(webPortRaw || "8085").trim() || "8085";
    const baseRule = String(ruleRaw || `GoodETC_LAN_${port}`).trim();
    const rip = String(remoteIpRaw || "").trim();
    const ipClause = rip ? ` remoteip=${rip}` : "";
    return [
      "@echo off",
      "chcp 65001 >nul",
      "setlocal EnableDelayedExpansion",
      "net session >nul 2>&1",
      "if %errorlevel% neq 0 (",
      "  echo [Good ETC] 이 파일은 마우스 우클릭 ^> '관리자 권한으로 실행'으로 실행해 주세요.",
      "  pause",
      "  exit /b 1",
      ")",
      "",
      "for /f \"usebackq delims=\" %%I in (`powershell -NoProfile -Command \"$bad='vEthernet','WSL','Hyper-V','Docker','VMware','VirtualBox','Loopback','Bluetooth','Tailscale','ZeroTier'; $ips=@(Get-NetIPAddress -AddressFamily IPv4).Where({$a=$_.InterfaceAlias; $ip=$_.IPAddress; $ip -notlike '127.*' -and $ip -notlike '0.*' -and -not ($bad.Where({$a -like ('*'+$_+'*')}).Count)}); $p=$ips.Where({$_.IPAddress -like '192.168.*' -or $_.IPAddress -like '10.*' -or $_.IPAddress -like '172.1[6-9].*' -or $_.IPAddress -like '172.2[0-9].*' -or $_.IPAddress -like '172.3[0-1].*'})[0]; if(-not $p){$p=$ips[0]}; if($p){$p.IPAddress}\"` ) do set \"LAN_IP=%%I\"",
      "",
      `netsh advfirewall firewall delete rule name="${baseRule}" >nul 2>&1`,
      `netsh advfirewall firewall delete rule name="${baseRule}_TCP" >nul 2>&1`,
      `netsh advfirewall firewall delete rule name="${baseRule}_WEB" >nul 2>&1`,
      `netsh advfirewall firewall delete rule name="${baseRule}_UDP" >nul 2>&1`,
      `netsh advfirewall firewall add rule name="${baseRule}_TCP" dir=in action=allow protocol=TCP localport=${port}${ipClause}`,
      `netsh advfirewall firewall add rule name="${baseRule}_WEB" dir=in action=allow protocol=TCP localport=${webPort}${ipClause}`,
      `netsh advfirewall firewall add rule name="${baseRule}_UDP" dir=in action=allow protocol=UDP localport=${udpPort}${ipClause}`,
      "",
      "if defined LAN_IP (",
      `  netsh interface portproxy delete v4tov4 listenaddress=%LAN_IP% listenport=${webPort} >nul 2>&1`,
      `  netsh interface portproxy add v4tov4 listenaddress=%LAN_IP% listenport=${webPort} connectaddress=127.0.0.1 connectport=${webPort}`,
      "  echo.",
      "  echo ============================================================",
      `  echo [Good ETC] 완료! 감지된 이 PC 이더넷 IP: %LAN_IP%`,
      `  echo  - 방화벽 허용: TCP ${port}, TCP ${webPort}, UDP ${udpPort}`,
      `  echo  - 포트포워딩 : %LAN_IP%:${webPort} -^> 127.0.0.1:${webPort}`,
      `  echo  - 내 PC 접속 : http://localhost:${webPort}/index.html`,
      `  echo  - 같은망 접속: http://%LAN_IP%:${webPort}/index.html`,
      "  echo ============================================================",
      ") else (",
      `  echo [Good ETC] 방화벽 허용 완료 (TCP ${port}, TCP ${webPort}, UDP ${udpPort}).`,
      "  echo [주의] 활성 이더넷 IP를 찾지 못해 8085 포트포워딩은 건너뛰었습니다.",
      ")",
      "pause",
    ].join("\r\n");
  }

  const DEFAULT_SCREENSAVER_PREFS = {
    scene: "papertrails",
    autoWalk: true,
    autoOrbit: true,
    boilerBlaze: false,
    showClock: true,
    quality: "low",
    mute: true,
    bgmTrack: "paperPiano",
    bgmMode: "repeatOne",
    paperSfx: false,
    livingSync: false,
    night: false,
    idleMinutes: 0,
  };

  function getScreensaverPrefs() {
    const saved = storage.getJson(STORAGE_KEYS.screensaverPrefs, null);
    return Object.assign({}, DEFAULT_SCREENSAVER_PREFS, saved || {});
  }

  function setScreensaverPrefs(partial) {
    const next = Object.assign(getScreensaverPrefs(), partial || {});
    storage.setJson(STORAGE_KEYS.screensaverPrefs, next);
    window.dispatchEvent(
      new CustomEvent("goodetc:screensaver-prefs-changed", { detail: next }),
    );
    return next;
  }

  window.GoodEtcApp = {
    STORAGE_KEYS,
    DEFAULT_CLOUD_HUB_HOST,
    DEFAULT_UI_PREFS,
    DEFAULT_SCREENSAVER_PREFS,
    UI_PRESETS,
    ACCENT_SWATCHES,
    WEATHER_API_KEY,
    WEATHER_REGIONS,
    storage,
    escapeHtml,
    debounce,
    copyText,
    downloadFile,
    formatBytes,
    encodeBase64Text,
    decodeBase64Text,
    normalizeUrl,
    postToNativeBrowser,
    openExternalUrl,
    gameLauncherParams,
    gameIsLauncherShell,
    isPrivateLanHost,
    isGithubPagesHost,
    detectAppEnvironment,
    gameBaseDirHref,
    parseNetworkEndpoint,
    getCloudHubHost,
    setCloudHubHost,
    getLanAutoConnect,
    setLanAutoConnect,
    getLastLanHub,
    setLastLanHub,
    getActiveLanHub,
    setActiveLanHub,
    getScreensaverPrefs,
    setScreensaverPrefs,
    buildFirewallBatScript,
    wakeCloudServer,
    getTheme,
    applyTheme,
    toggleTheme,
    loadUiPrefs,
    applyUiPrefs,
    exportBackupPayload,
    importBackupPayload,
  };
})();
