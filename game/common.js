(() => {
  const DEFAULT_CLOUD_HUB_HOST = "good-etc-hub.onrender.com";
  const CLOUD_HUB_STORAGE_KEY = "goodetc_cloud_hub_host_v1";

  function getSavedCloudHubHost() {
    try {
      const saved = String(
        window.localStorage.getItem(CLOUD_HUB_STORAGE_KEY) || "",
      ).trim();
      if (saved) return saved;
    } catch {}
    return DEFAULT_CLOUD_HUB_HOST;
  }

  const HTML_ESCAPE_MAP = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  };

  function escapeHtml(value) {
    return String(value ?? "").replace(
      /[&<>"']/g,
      (char) => HTML_ESCAPE_MAP[char],
    );
  }

  function safeUrl(value) {
    try {
      return new URL(String(value || ""));
    } catch {
      return null;
    }
  }

  function isLoopbackHost(host) {
    const normalized = String(host || "")
      .trim()
      .toLowerCase()
      .replace(/^\[/, "")
      .replace(/\]$/, "");
    return (
      normalized === "localhost" ||
      normalized === "::1" ||
      normalized === "0.0.0.0" ||
      /^127(?:\.|$)/.test(normalized)
    );
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function distance(ax, ay, bx, by) {
    return Math.hypot(bx - ax, by - ay);
  }

  function normalizeAngle(angle) {
    let next = angle;
    while (next > Math.PI) next -= Math.PI * 2;
    while (next < -Math.PI) next += Math.PI * 2;
    return next;
  }

  function colorWithAlpha(hex, alpha) {
    const clean = String(hex || "").replace("#", "");
    if (!/^[0-9a-f]{6}$/i.test(clean)) return `rgba(255,255,255,${alpha})`;
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${alpha})`;
  }

  function drawRoundRect(ctx, x, y, width, height, radius) {
    const r = Math.min(radius, width / 2, height / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + width, y, x + width, y + height, r);
    ctx.arcTo(x + width, y + height, x, y + height, r);
    ctx.arcTo(x, y + height, x, y, r);
    ctx.arcTo(x, y, x + width, y, r);
    ctx.closePath();
  }

  async function copyText(value) {
    const text = String(value || "");
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return;
      } catch {
        // File URLs, embedded shells, or unfocused windows can reject Clipboard API.
      }
    }
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    Object.assign(area.style, {
      position: "fixed",
      left: "-9999px",
      top: "0",
    });
    document.body.appendChild(area);
    area.select();
    area.setSelectionRange(0, area.value.length);
    const copied = document.execCommand("copy");
    area.remove();
    if (!copied) throw new Error("클립보드 복사 권한을 확인하세요.");
  }

  function formatFriendlyNetValue(label, value) {
    const raw = String(value || "").trim();
    if (!raw || raw === "-") return "-";

    // Solo / offline readable text
    if (!/^(?:https?|wss?|file):\/\//i.test(raw)) {
      return raw;
    }

    const parsed = safeUrl(raw);
    if (!parsed) return raw;
    const room = parsed.searchParams.get("room") || "";

    if (label.includes("현재 화면") || label.includes("현재")) {
      if (parsed.protocol === "file:") return "로컬 파일 (file://)";
      if (parsed.hostname.endsWith(".github.io"))
        return "GitHub Pages (온라인)";
      if (isLoopbackHost(parsed.hostname)) return `내 PC 로컬 (${parsed.host})`;
      return `로컬 LAN (${parsed.host})`;
    }

    if (label.includes("서버")) {
      const isCloud = parsed.protocol === "wss:";
      const hostTag = isCloud
        ? `클라우드 (${parsed.host})`
        : `로컬 서버 (${parsed.host})`;
      return room ? `${hostTag} · 방 코드: ${room}` : hostTag;
    }

    if (label.includes("초대")) {
      return room
        ? `방 코드 ${room} 초대 링크 준비됨 (아래 버튼으로 복사)`
        : `참가자 초대 링크 준비됨 (아래 버튼으로 복사)`;
    }

    return parsed.host || raw;
  }

  function renderNetInfoValue(element, label, description, value) {
    if (!element) return;
    const raw = String(value || "-");
    const friendly = formatFriendlyNetValue(label, raw);
    const cleanDesc =
      label.includes("초대") && /^https?:\/\//i.test(raw)
        ? "이 링크를 친구에게 보내면 클릭 한 번으로 바로 같은 방에 입장합니다."
        : label.includes("서버") && /^wss?:\/\//i.test(raw)
          ? "실시간 멀티플레이 데이터를 주고받는 서버입니다."
          : description;

    element.innerHTML =
      "<strong>" +
      escapeHtml(label) +
      "</strong><small>" +
      escapeHtml(cleanDesc) +
      "</small><code>" +
      escapeHtml(friendly) +
      "</code>";
    element.title = raw;
  }

  async function wakeCloudOrigin(wsOrigin, onStatus) {
    const parsed = safeUrl(wsOrigin);
    if (!parsed) return { ok: false, error: "주소 형식 오류" };
    const isSecure = parsed.protocol === "wss:" || parsed.protocol === "https:";
    const httpUrl = `${isSecure ? "https:" : "http:"}//${parsed.host}/health`;
    if (typeof onStatus === "function") {
      onStatus("클라우드 서버 상태 확인 / 깨우는 중... (최대 30초)");
    }
    const ctrl =
      typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 38000) : null;
    try {
      const t0 = performance.now();
      const res = await fetch(httpUrl, {
        method: "GET",
        mode: "cors",
        cache: "no-store",
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (timer) clearTimeout(timer);
      if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
      return { ok: true, elapsedMs: Math.round(performance.now() - t0) };
    } catch (err) {
      if (timer) clearTimeout(timer);
      return {
        ok: false,
        error: err.name === "AbortError" ? "응답 시간 초과" : err.message,
      };
    }
  }

  function normalizeWsOrigin(raw) {
    const parsed = safeUrl(raw);
    if (!parsed) return "";
    const secure = parsed.protocol === "https:" || parsed.protocol === "wss:";
    const proto = secure ? "wss:" : "ws:";
    const defaultPort = secure ? "443" : "80";
    const port =
      parsed.port && parsed.port !== defaultPort ? `:${parsed.port}` : "";
    return `${proto}//${parsed.hostname}${port}`;
  }

  function buildGameWsUrl(params, pathname, extraQuery = {}) {
    const explicitWs = params.get("ws");
    if (explicitWs) {
      const target = safeUrl(explicitWs);
      if (target) {
        Object.entries(extraQuery).forEach(([k, v]) => {
          if (v != null && String(v) !== "" && !target.searchParams.has(k)) {
            target.searchParams.set(k, String(v));
          }
        });
        return target.toString();
      }
      return explicitWs;
    }

    const explicitServer = params.get("server");
    let rawHost = String(params.get("host") || "").trim();
    const rawPort = String(params.get("port") || "").trim();
    if (
      !explicitServer &&
      !rawHost &&
      String(window.location.hostname || "")
        .toLowerCase()
        .endsWith(".github.io")
    ) {
      rawHost = getSavedCloudHubHost();
    }
    let origin = "";

    if (explicitServer) {
      origin = normalizeWsOrigin(explicitServer);
    } else if (/^(?:https?|wss?):\/\//i.test(rawHost)) {
      origin = normalizeWsOrigin(rawHost);
    } else if (rawHost) {
      let host = rawHost;
      let port = rawPort;
      if (!host.startsWith("[") && host.split(":").length === 2) {
        const [h, p] = host.split(":");
        host = h;
        if (!port) port = p;
      }
      const isPlainDomain =
        !isLoopbackHost(host) && !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
      const secure =
        window.location.protocol === "https:" ||
        port === "443" ||
        (isPlainDomain && !port);
      const effectivePort = port || (secure ? "443" : "7000");
      const omitPort =
        (secure && effectivePort === "443") ||
        (!secure && effectivePort === "80");
      origin = `${secure ? "wss" : "ws"}://${host}${omitPort ? "" : `:${effectivePort}`}`;
    } else if (
      window.location.protocol === "http:" ||
      window.location.protocol === "https:"
    ) {
      const protocol = window.location.protocol === "https:" ? "wss" : "ws";
      origin = `${protocol}://${window.location.host}`;
    } else {
      origin = "ws://localhost:7000";
    }

    const cleanPath = pathname.startsWith("/") ? pathname : `/${pathname}`;
    const url = new URL(`${origin}${cleanPath}`);
    const room = params.get("room");
    if (room) url.searchParams.set("room", room);
    Object.entries(extraQuery).forEach(([k, v]) => {
      if (v != null && String(v) !== "") url.searchParams.set(k, String(v));
    });
    return url.toString();
  }

  function buildGameShareUrl(
    serverUrl,
    {
      game = "",
      mode = "",
      role = "",
      auto = false,
      version = "20260601storage",
      fallbackRoom = "",
    } = {},
  ) {
    const target = safeUrl(serverUrl);
    if (!target) return "";
    const isSecureTarget = target.protocol === "wss:";
    const useCurrentPageBase = window.location.protocol === "https:";
    const share = useCurrentPageBase
      ? new URL("index.html", window.location.href)
      : new URL(
          `${isSecureTarget ? "https:" : "http:"}//${target.host}/game/index.html`,
        );

    share.search = "";
    if (game) share.searchParams.set("game", game);
    if (mode) share.searchParams.set("mode", mode);
    if (role) share.searchParams.set("role", role);
    share.searchParams.set("host", target.hostname);
    share.searchParams.set(
      "port",
      target.port || (isSecureTarget ? "443" : "7000"),
    );
    if (isSecureTarget) {
      share.searchParams.set("server", normalizeWsOrigin(target.toString()));
    }
    if (auto) share.searchParams.set("auto", "1");
    const room = target.searchParams.get("room") || fallbackRoom;
    if (room) share.searchParams.set("room", room);
    if (version) share.searchParams.set("v", version);
    return share.toString();
  }

  function buildConnectionWarnings(serverUrl) {
    const warnings = [];
    const pageHost = window.location.hostname;
    const target = safeUrl(serverUrl);
    if (isLoopbackHost(pageHost)) {
      warnings.push(
        "현재 화면이 localhost/127.x로 열렸습니다. 다른 PC에는 호스트 PC의 LAN IP나 온라인 주소가 포함된 초대 링크를 전달하세요.",
      );
    }
    if (target && isLoopbackHost(target.hostname)) {
      warnings.push(
        "서버 대상이 localhost/127.x/0.0.0.0입니다. 다른 PC는 예: 192.168.1.154 같은 호스트 PC LAN IP 또는 wss:// 온라인 주소를 사용해야 합니다.",
      );
    }
    if (
      window.location.protocol === "https:" &&
      target &&
      target.protocol === "ws:"
    ) {
      warnings.push(
        `HTTPS(GitHub Pages) 화면에서는 평문 ws://가 차단됩니다. 기본 클라우드 서버(wss://${DEFAULT_CLOUD_HUB_HOST})를 사용하거나 로컬 LAN에서는 http://호스트IP:7000/으로 접속하세요.`,
      );
    }
    return warnings.join(" ");
  }

  const GAME_CATALOG = Object.freeze([
    {
      id: "arena",
      name: "LAN 아레나",
      subtitle: "네온 탑다운 슈터 · 거점 점령 · 특수 무기",
      genre: "액션 슈터",
      players: "솔로 / 멀티",
      accent: "#38e8a5",
      accent2: "#22b8cf",
      badge: "HOT",
      soloMode: "solo",
      multiMode: "multi",
      soloSupported: true,
      multiSupported: true,
      controls: "WASD 이동 · 마우스 조준/발사 · Shift 대시",
      mobileControls: "좌 스틱 이동 · 우 스틱 조준/발사 · 대시",
    },
    {
      id: "fortress",
      name: "포트리스 포격전",
      subtitle: "바람 계산 · 5종 특수탄 · 지형 붕괴 포격전",
      genre: "턴제 포격",
      players: "솔로 / 1:1·관전",
      accent: "#ffb84a",
      accent2: "#ff6b6b",
      badge: "CLASSIC",
      soloMode: "local",
      multiMode: "multi",
      soloSupported: true,
      multiSupported: true,
      controls: "←/→ 이동 · ↑/↓ 각도 · A/D 파워 · Space 발사",
      mobileControls: "화면 드래그 조준 · 홀드 파워 발사",
    },
    {
      id: "defense",
      name: "웨이브 디펜스",
      subtitle: "5종 타워 시너지 · 전술 스킬 · 15웨이브 협동",
      genre: "타워 디펜스",
      players: "솔로 / 협동 멀티",
      accent: "#60a5fa",
      accent2: "#818cf8",
      badge: "CO-OP",
      soloMode: "solo",
      multiMode: "multi",
      soloSupported: true,
      multiSupported: true,
      controls: "클릭 타워 배치 · Q/E/F 스킬 · 1x~3x 배속",
      mobileControls: "1탭 사거리 미리보기 · 재탭 배치 확정",
    },
    {
      id: "kart",
      name: "카트 랠리",
      subtitle: "3바퀴 레이스 · 드리프트 부스터 · 오일 트랩",
      genre: "레이싱",
      players: "솔로 AI / 멀티",
      accent: "#42d7ff",
      accent2: "#3b82f6",
      badge: "SPEED",
      soloMode: "solo",
      multiMode: "multi",
      soloSupported: true,
      multiSupported: true,
      controls: "방향키/WASD 주행 · Space 드리프트",
      mobileControls: "좌 스틱 조향 · 우 버튼 드리프트",
    },
    {
      id: "bomb",
      name: "폭탄 그리드",
      subtitle: "십자 연쇄폭발 · 블록 파괴 · 킥/원격 기폭",
      genre: "아케이드 배틀",
      players: "솔로 AI / 멀티",
      accent: "#ff9f43",
      accent2: "#ef4444",
      badge: "BOOM",
      soloMode: "solo",
      multiMode: "multi",
      soloSupported: true,
      multiSupported: true,
      controls: "방향키/WASD 이동 · Space 폭탄 설치/기폭",
      mobileControls: "좌 스틱 이동 · 우 버튼 폭탄 설치",
    },
    {
      id: "snake",
      name: "스네이크 배틀",
      subtitle: "질주 꼬리 절단 · 실드 · 사냥 모드 역전극",
      genre: "서바이벌",
      players: "솔로 AI / 멀티",
      accent: "#6ee787",
      accent2: "#10b981",
      badge: "BATTLE",
      soloMode: "solo",
      multiMode: "multi",
      soloSupported: true,
      multiSupported: true,
      controls: "방향키/WASD 회전 · Space 순간 질주",
      mobileControls: "좌 스틱 방향 · 우 버튼 질주",
    },
    {
      id: "coin",
      name: "코인 러시",
      subtitle: "콤보 자석 · 피버 2배 · 은행/금고 캐시아웃",
      genre: "스코어 어택",
      players: "솔로 AI / 멀티",
      accent: "#d08cff",
      accent2: "#f59e0b",
      badge: "FEVER",
      soloMode: "solo",
      multiMode: "multi",
      soloSupported: true,
      multiSupported: true,
      controls: "방향키/WASD 이동 · Space 회피 대시",
      mobileControls: "좌 스틱 이동 · 우 버튼 대시",
    },
    {
      id: "rpg",
      name: "서약의 연대기",
      subtitle: "20장 80퀘스트 · 장비·각인·동료 액션 RPG",
      genre: "싱글 RPG",
      players: "싱글 전용",
      accent: "#f4c76b",
      accent2: "#c084fc",
      badge: "EPIC",
      soloMode: "solo",
      multiMode: "solo",
      soloSupported: true,
      multiSupported: false,
      controls: "WASD 이동 · J 공격 · K/2/3/4 전술 · Shift 회피",
      mobileControls: "가상 조이스틱 · 공격/회피/전술/상호작용 패드",
    },
  ]);

  function detectEnvironment() {
    const params = new URLSearchParams(window.location.search);
    const protocol = window.location.protocol;
    const hostname = window.location.hostname || "";
    const port = window.location.port || "";
    const isExe =
      params.get("launcher") === "exe" ||
      Boolean(window.pywebview) ||
      Boolean(window.GOOD_ETC_LAUNCHER_CONFIG);
    const isFile = protocol === "file:";
    const isHttps = protocol === "https:";
    const isGithubPages = isHttps && /\.github\.io$/i.test(hostname);
    const isLoopback = isLoopbackHost(hostname);
    const isLanIp =
      !isFile &&
      !isLoopback &&
      (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) ||
        hostname.endsWith(".local"));

    let kind = "local-http";
    let label = "로컬 서버";
    if (isExe) {
      kind = "exe";
      label = "EXE 런처";
    } else if (isFile) {
      kind = "file";
      label = "로컬 파일";
    } else if (isGithubPages) {
      kind = "github-pages";
      label = "GitHub Pages";
    } else if (isHttps) {
      kind = "online-https";
      label = "온라인 HTTPS";
    } else if (isLanIp) {
      kind = "lan";
      label = `LAN (${hostname})`;
    }

    const canHostLan = isExe || kind === "local-http" || kind === "lan";
    const requiresWss = isHttps;
    let defaultOriginWs = "";
    if (params.get("server")) {
      defaultOriginWs = normalizeWsOrigin(params.get("server"));
    } else if (params.get("host")) {
      const h = params.get("host");
      const p = params.get("port") || (isHttps ? "443" : "7000");
      defaultOriginWs = /^(?:https?|wss?):\/\//i.test(h)
        ? normalizeWsOrigin(h)
        : `${isHttps || p === "443" ? "wss" : "ws"}://${h}${p === "443" || p === "80" ? "" : `:${p}`}`;
    } else if (isGithubPages || isHttps) {
      const cloudHost = getSavedCloudHubHost();
      if (cloudHost) {
        defaultOriginWs = /^(?:https?|wss?):\/\//i.test(cloudHost)
          ? normalizeWsOrigin(cloudHost)
          : `wss://${cloudHost}`;
      }
    } else if (!isFile && hostname) {
      defaultOriginWs = `${isHttps ? "wss" : "ws"}://${window.location.host}`;
    }

    return {
      kind,
      label,
      isExe,
      isFile,
      isHttps,
      isGithubPages,
      isLoopback,
      isLanIp,
      canHostLan,
      requiresWss,
      hostname,
      port,
      defaultOriginWs,
    };
  }

  function buildLobbyUrl(extra = {}) {
    const current = new URLSearchParams(window.location.search);
    const url = new URL("index.html", window.location.href);
    url.search = "";
    url.searchParams.set("lobby", "1");
    for (const key of ["host", "port", "server", "launcher", "v"]) {
      if (current.get(key)) url.searchParams.set(key, current.get(key));
    }
    Object.entries(extra).forEach(([k, v]) => {
      if (v != null && String(v) !== "") url.searchParams.set(k, String(v));
    });
    return url.toString();
  }

  function buildGameLaunchUrl(gameId, mode = "solo", options = {}) {
    const spec =
      GAME_CATALOG.find((item) => item.id === gameId) || GAME_CATALOG[0];
    const url = new URL("index.html", window.location.href);
    url.search = "";
    const resolvedMode =
      mode === "multi" && spec.multiSupported ? spec.multiMode : spec.soloMode;
    if (spec.id !== "arena") url.searchParams.set("game", spec.id);
    if (resolvedMode) url.searchParams.set("mode", resolvedMode);
    if (options.role) url.searchParams.set("role", options.role);
    if (options.room) url.searchParams.set("room", options.room);
    if (resolvedMode === "multi") {
      if (options.server) {
        const origin = normalizeWsOrigin(options.server);
        if (origin) {
          url.searchParams.set("server", origin);
          const parsed = safeUrl(origin);
          if (parsed) {
            url.searchParams.set("host", parsed.hostname);
            url.searchParams.set(
              "port",
              parsed.port || (parsed.protocol === "wss:" ? "443" : "7000"),
            );
          }
        }
      } else if (options.host) {
        url.searchParams.set("host", options.host);
        if (options.port) url.searchParams.set("port", String(options.port));
      }
      if (options.auto !== false) url.searchParams.set("auto", "1");
    }
    const version =
      options.version ||
      new URLSearchParams(window.location.search).get("v") ||
      "20260601storage";
    url.searchParams.set("v", version);
    return url.toString();
  }

  window.GoodEtcGame = Object.freeze({
    DEFAULT_CLOUD_HUB_HOST,
    GAME_CATALOG,
    escapeHtml,
    safeUrl,
    isLoopbackHost,
    clamp,
    distance,
    normalizeAngle,
    colorWithAlpha,
    drawRoundRect,
    copyText,
    renderNetInfoValue,
    wakeCloudOrigin,
    normalizeWsOrigin,
    buildGameWsUrl,
    buildGameShareUrl,
    buildConnectionWarnings,
    detectEnvironment,
    buildLobbyUrl,
    buildGameLaunchUrl,
  });
})();
