(() => {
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

  function renderNetInfoValue(element, label, description, value) {
    if (!element) return;
    const text = String(value || "-");
    element.innerHTML =
      "<strong>" +
      escapeHtml(label) +
      "</strong><small>" +
      escapeHtml(description) +
      "</small><code>" +
      escapeHtml(text) +
      "</code>";
    element.title = text;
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
    const rawHost = String(params.get("host") || "").trim();
    const rawPort = String(params.get("port") || "").trim();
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
        "HTTPS(GitHub Pages 등) 화면에서는 평문 ws:// 연결이 차단됩니다. 온라인 멀티는 wss:// 주소(Cloudflare Tunnel 등)를 사용하세요.",
      );
    }
    return warnings.join(" ");
  }

  window.GoodEtcGame = Object.freeze({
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
    normalizeWsOrigin,
    buildGameWsUrl,
    buildGameShareUrl,
    buildConnectionWarnings,
  });
})();
