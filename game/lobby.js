(() => {
  const {
    DEFAULT_CLOUD_HUB_HOST,
    GAME_CATALOG,
    escapeHtml,
    detectEnvironment,
    normalizeWsOrigin,
    buildGameLaunchUrl,
    buildGameShareUrl,
    copyText,
    wakeCloudOrigin,
  } = window.GoodEtcGame;
  const storage = window.goodEtcStorage || localStorage;
  const fx = window.GoodEtcFx;
  const env = detectEnvironment();
  const isTouch = window.GoodEtcHud?.isTouchEnvironment() || false;

  const ICONS = {
    arena: `<svg viewBox="0 0 48 48" fill="none"><circle cx="24" cy="24" r="16" stroke="currentColor" stroke-width="2.5" stroke-dasharray="6 4"/><circle cx="24" cy="24" r="6" fill="currentColor"/><path d="M24 4v8M24 36v8M4 24h8M36 24h8" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>`,
    fortress: `<svg viewBox="0 0 48 48" fill="none"><path d="M8 34c4-6 10-8 16-8s12 2 16 8" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/><rect x="12" y="22" width="18" height="9" rx="4" fill="currentColor"/><path d="M26 23l11-9" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"/><circle cx="38" cy="12" r="3" fill="currentColor"/></svg>`,
    defense: `<svg viewBox="0 0 48 48" fill="none"><path d="M24 6l14 6v11c0 9.5-6 16.5-14 19-8-2.5-14-9.5-14-19V12l14-6z" stroke="currentColor" stroke-width="2.5"/><path d="M24 15v14M17 22h14" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/></svg>`,
    kart: `<svg viewBox="0 0 48 48" fill="none"><rect x="10" y="18" width="28" height="12" rx="6" stroke="currentColor" stroke-width="2.5"/><circle cx="16" cy="32" r="4" fill="currentColor"/><circle cx="32" cy="32" r="4" fill="currentColor"/><path d="M18 18l4-6h8l4 6" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round"/></svg>`,
    bomb: `<svg viewBox="0 0 48 48" fill="none"><circle cx="22" cy="28" r="12" stroke="currentColor" stroke-width="2.5"/><path d="M29 18l5-5M34 9v4M39 14h-4M38 9l-2 2" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>`,
    snake: `<svg viewBox="0 0 48 48" fill="none"><path d="M10 34c0-6 6-6 10-6s8 0 8-6-6-6-10-6 0-6 10-6h8" stroke="currentColor" stroke-width="3.4" stroke-linecap="round"/><circle cx="37" cy="10" r="3" fill="currentColor"/></svg>`,
    coin: `<svg viewBox="0 0 48 48" fill="none"><circle cx="24" cy="24" r="15" stroke="currentColor" stroke-width="2.5"/><circle cx="24" cy="24" r="10" stroke="currentColor" stroke-width="1.8" stroke-dasharray="3 3"/><path d="M24 17v14M20 21h8" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>`,
    rpg: `<svg viewBox="0 0 48 48" fill="none"><path d="M12 36L35 13M30 10l8 8-3 3-8-8 3-3z" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M16 26l6 6M10 38l5-5" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/></svg>`,
  };

  const shell = document.querySelector(".arena-shell");
  if (!shell) return;
  document.title = "Good ETC 아케이드";
  shell.className = "arcade-lobby";

  const savedName =
    storage.getItem("lan_socket_name_v1") ||
    storage.getItem("lan_arena_name") ||
    "플레이어";

  function sanitizeSavedServer(raw) {
    const val = String(raw || "").trim();
    if (!val || /game\.example\.com/i.test(val)) return "";
    return val;
  }

  function getSharedActiveHubOrigin() {
    try {
      const raw = storage.getItem("goodetc_lan_active_hub_v1");
      if (!raw) return "";
      const obj = JSON.parse(raw);
      if (!obj || !obj.wsOrigin) return "";
      if (env.isHttps && !String(obj.wsOrigin).startsWith("wss://")) return "";
      return normalizeWsOrigin(obj.wsOrigin);
    } catch {
      return "";
    }
  }

  function resolveInitialServer() {
    const urlParams = new URLSearchParams(window.location.search);
    if (
      (urlParams.get("server") || urlParams.get("host")) &&
      env.defaultOriginWs
    ) {
      return env.defaultOriginWs;
    }
    const sharedOrigin = getSharedActiveHubOrigin();
    if (sharedOrigin) return sharedOrigin;
    if (!env.isGithubPages && !env.isHttps && env.defaultOriginWs) {
      return env.defaultOriginWs;
    }
    const storedOnline = sanitizeSavedServer(
      storage.getItem("arcade_online_server_v1"),
    );
    if (storedOnline) return storedOnline;
    const cloudHost = sanitizeSavedServer(
      storage.getItem("goodetc_cloud_hub_host_v1"),
    );
    if (cloudHost) {
      return /^(?:https?|wss?):\/\//i.test(cloudHost)
        ? normalizeWsOrigin(cloudHost)
        : `wss://${cloudHost}`;
    }
    return (
      env.defaultOriginWs ||
      `wss://${DEFAULT_CLOUD_HUB_HOST || "good-etc-hub.onrender.com"}`
    );
  }

  const savedServer = resolveInitialServer();

  let activeFilter = "all";
  let activeModalTab = "create"; // create | join
  let hubSocket = null;
  let hubRooms = [];
  let selectedMultiGame = "arena";

  function envDescription() {
    if (env.isGithubPages) {
      return "GitHub Pages 온라인 · 솔로 8종 즉시 실행 · 클라우드 멀티 자동 준비";
    }
    if (env.isLanIp) {
      return `로컬 LAN 서버(${env.hostname}) 자동 연결 · 같은 네트워크 멀티 즉시 참가`;
    }
    if (env.isExe) {
      return "단일 EXE 런처 · 로컬 서버 내장 · 솔로/멀티 즉시 실행";
    }
    if (env.isFile) {
      return "로컬 파일 실행 · 솔로 8종 즉시 실행 · 클라우드/로컬 멀티 지원";
    }
    return "로컬 웹 서버 연결됨 · 솔로/멀티 즉시 실행";
  }

  function persistNickname(name) {
    const clean =
      String(name || "")
        .trim()
        .slice(0, 18) || "플레이어";
    storage.setItem("lan_socket_name_v1", clean);
    storage.setItem("lan_arena_name", clean);
    storage.setItem("defense_name", clean);
    storage.setItem("party_name", clean);
    return clean;
  }

  function normalizeServerInput(raw) {
    const text = String(raw || "").trim();
    if (!text) return "";
    if (/^(?:https?|wss?):\/\//i.test(text)) return normalizeWsOrigin(text);
    const isIpOrLocal =
      /^(?:localhost|127\.|192\.168\.|10\.|169\.254\.|172\.(?:1[6-9]|2\d|3[0-1])\.)/i.test(
        text,
      );
    if (isIpOrLocal && !env.isHttps) {
      return `ws://${text.includes(":") ? text : `${text}:7000`}`;
    }
    return `wss://${text}`;
  }

  function getActiveServerOrigin() {
    const input = document.getElementById("lobbyMultiServer")?.value;
    return normalizeServerInput(input || savedServer);
  }

  function launchGame(gameId, mode, extra = {}) {
    fx?.audio.play("go", 0.75);
    persistNickname(document.getElementById("lobbyNickname")?.value);
    const serverOrigin = extra.server || getActiveServerOrigin();
    if (mode === "multi" && serverOrigin && env.isGithubPages) {
      storage.setItem("arcade_online_server_v1", serverOrigin);
    }
    const url = buildGameLaunchUrl(gameId, mode, {
      server: mode === "multi" ? serverOrigin : "",
      ...extra,
    });
    window.location.href = url;
  }

  function renderCards() {
    const grid = document.getElementById("lobbyCardGrid");
    if (!grid) return;
    const filtered = GAME_CATALOG.filter((g) => {
      if (activeFilter === "multi") return g.multiSupported;
      if (activeFilter === "solo") return g.soloSupported;
      if (activeFilter === "party") {
        return ["kart", "bomb", "snake", "coin"].includes(g.id);
      }
      return true;
    });

    grid.innerHTML = filtered
      .map(
        (g) => `
      <article class="arcade-card" style="--card-a:${g.accent};--card-b:${g.accent2}">
        <div class="arcade-card-hero">
          <div class="arcade-card-emblem">${ICONS[g.id] || ICONS.arena}</div>
          <div class="arcade-card-badges">
            <span class="arcade-pill">${escapeHtml(g.genre)}</span>
            <span class="arcade-pill is-accent">${escapeHtml(g.players)}</span>
          </div>
        </div>
        <div class="arcade-card-body">
          <h2>${escapeHtml(g.name)}</h2>
          <p class="arcade-card-sub">${escapeHtml(g.subtitle)}</p>
          <p class="arcade-card-ctrl">${escapeHtml(isTouch ? g.mobileControls : g.controls)}</p>
          <div class="arcade-card-actions">
            <button type="button" class="arcade-btn is-primary" data-launch-solo="${g.id}">
              ${g.id === "rpg" ? "모험 시작" : "혼자하기"}
            </button>
            ${
              g.multiSupported
                ? `<button type="button" class="arcade-btn is-ghost" data-open-multi="${g.id}">함께하기 (멀티)</button>`
                : ""
            }
          </div>
        </div>
      </article>
    `,
      )
      .join("");

    grid.querySelectorAll("[data-launch-solo]").forEach((btn) => {
      btn.addEventListener("click", () =>
        launchGame(btn.getAttribute("data-launch-solo"), "solo"),
      );
    });
    grid.querySelectorAll("[data-open-multi]").forEach((btn) => {
      btn.addEventListener("click", () =>
        openMultiModal(btn.getAttribute("data-open-multi")),
      );
    });
  }

  function disconnectHub() {
    if (hubSocket) {
      try {
        hubSocket.close();
      } catch {
        // ignore
      }
      hubSocket = null;
    }
  }

  function setMultiStatus(text, tone = "info") {
    const bar = document.getElementById("lobbyStatusBar");
    const label = document.getElementById("lobbyStatusText");
    if (bar) bar.dataset.tone = tone;
    if (label) label.textContent = text;
  }

  function renderMultiRooms() {
    const list = document.getElementById("lobbyRoomList");
    const countBadge = document.getElementById("lobbyRoomCount");
    if (!list) return;
    const gameRooms = hubRooms.filter((r) => r.feature !== "drop");
    if (countBadge) countBadge.textContent = String(gameRooms.length);

    if (!gameRooms.length) {
      list.innerHTML =
        '<div class="arcade-room-empty">현재 열린 멀티 방이 없습니다.<br/><strong>새 방 만들기</strong> 탭에서 방을 만들거나, 친구의 5자리 방 코드를 입력하세요.</div>';
      return;
    }
    list.innerHTML = gameRooms
      .map((room) => {
        const spec = GAME_CATALOG.find((g) => g.id === room.feature);
        const count = Number(room.gameCount || room.count || 0);
        return `
        <div class="arcade-room-row">
          <div>
            <strong>${escapeHtml(room.name || room.id)}</strong>
            <small>${escapeHtml(spec ? spec.name : room.feature)} · 방 코드 <code>${escapeHtml(room.id)}</code> · ${count}명</small>
          </div>
          <button type="button" class="arcade-btn is-primary" data-join-room="${escapeHtml(room.id)}" data-join-game="${escapeHtml(room.feature || "arena")}">입장하기</button>
        </div>
      `;
      })
      .join("");

    list.querySelectorAll("[data-join-room]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const roomId = btn.getAttribute("data-join-room");
        const gameId = btn.getAttribute("data-join-game") || "arena";
        launchGame(gameId, "multi", {
          room: roomId,
          role: gameId === "fortress" ? "client" : "",
        });
      });
    });
  }

  async function connectHub() {
    disconnectHub();
    const origin = getActiveServerOrigin();
    if (!origin) {
      setMultiStatus("서버 주소를 입력해주세요.", "warn");
      return;
    }
    if (env.isHttps && origin.startsWith("ws://")) {
      setMultiStatus(
        "GitHub Pages에서는 보안상 wss:// 서버만 연결됩니다. 기본 클라우드 서버를 사용하세요.",
        "error",
      );
      return;
    }

    // Friendly wake-up probe for sleeping free cloud servers (Render)
    if (
      wakeCloudOrigin &&
      origin.startsWith("wss://") &&
      /onrender\.com|fly\.dev|railway\.app/i.test(origin)
    ) {
      setMultiStatus("⏳ 클라우드 서버 깨우는 중... (최대 30초)", "warn");
      const wake = await wakeCloudOrigin(origin);
      if (!wake.ok) {
        setMultiStatus(
          `서버 응답 대기 실패 (${wake.error}) — 새로고침을 다시 눌러보세요.`,
          "error",
        );
        return;
      }
    }

    setMultiStatus(`연결 중...`, "info");
    try {
      const ws = new WebSocket(`${origin}/hub`);
      hubSocket = ws;
      ws.addEventListener("open", () => {
        const shortHost = origin.replace(/^wss?:\/\//, "");
        const tag = origin.startsWith("wss://") ? "클라우드 서버" : "로컬 서버";
        setMultiStatus(`● ${tag} 연결됨 (${shortHost})`, "ok");
        ws.send(
          JSON.stringify({
            type: "hello",
            name: persistNickname(
              document.getElementById("lobbyNickname")?.value,
            ),
            runtime: env.isExe ? "exe" : "browser",
            pageHost: env.hostname || "local-file",
            pagePort: env.port || "",
          }),
        );
        ws.send(JSON.stringify({ type: "room_list" }));
      });
      ws.addEventListener("message", (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (
            (msg.type === "room_list" || msg.type === "hub_rooms") &&
            Array.isArray(msg.rooms)
          ) {
            hubRooms = msg.rooms;
            renderMultiRooms();
          } else if (
            ((msg.type === "room_joined" && msg.isNew) ||
              msg.type === "hub_room_created") &&
            msg.room
          ) {
            const gId = msg.room.feature || selectedMultiGame;
            const wsPath =
              gId === "fortress"
                ? "/fortress"
                : gId === "defense"
                  ? "/defense"
                  : ["kart", "bomb", "snake", "coin"].includes(gId)
                    ? "/party"
                    : "/ws";
            const shareUrl = buildGameShareUrl(
              `${origin}${wsPath}?room=${encodeURIComponent(msg.room.id)}`,
              {
                game: gId === "arena" ? "" : gId,
                mode: "multi",
                role: gId === "fortress" ? "client" : "",
                auto: true,
                fallbackRoom: msg.room.id,
              },
            );
            if (shareUrl) {
              copyText(shareUrl).catch(() => {});
            }
            launchGame(gId, "multi", {
              room: msg.room.id,
              role: gId === "fortress" ? "host" : "",
              server: origin,
            });
          }
        } catch {
          // ignore
        }
      });
      ws.addEventListener("error", () => {
        setMultiStatus(
          "서버에 연결하지 못했습니다. 잠시 후 '다시 연결'을 누르거나 서버 주소를 확인하세요.",
          "error",
        );
      });
      ws.addEventListener("close", () => {
        if (hubSocket === ws) hubSocket = null;
      });
    } catch (err) {
      setMultiStatus("연결 오류: " + err.message, "error");
    }
  }

  function setModalTab(tab) {
    activeModalTab = tab === "join" ? "join" : "create";
    document.querySelectorAll("[data-modal-tab]").forEach((btn) => {
      btn.classList.toggle(
        "is-active",
        btn.getAttribute("data-modal-tab") === activeModalTab,
      );
    });
    document
      .getElementById("lobbyPaneCreate")
      ?.classList.toggle("hidden", activeModalTab !== "create");
    document
      .getElementById("lobbyPaneJoin")
      ?.classList.toggle("hidden", activeModalTab !== "join");
  }

  async function probeLobbyLanBase(baseUrl) {
    const ctrl =
      typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 1400) : null;
    try {
      const res = await fetch(`${baseUrl}/api/lan/probe`, {
        method: "POST",
        mode: "cors",
        cache: "no-store",
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (timer) clearTimeout(timer);
      if (!res.ok) return null;
      const data = await res.json().catch(() => null);
      return data && data.ok && data.self ? data : null;
    } catch {
      if (timer) clearTimeout(timer);
      return null;
    }
  }

  async function discoverEthernetPeersInLobby() {
    const bar = document.getElementById("lobbyLanPeersBar");
    if (!bar || env.isHttps) return;
    const candidates = [];
    if (!env.isFile && window.location.origin) {
      candidates.push(window.location.origin.replace(/\/+$/, ""));
    }
    if (!candidates.includes("http://127.0.0.1:7000")) {
      candidates.push("http://127.0.0.1:7000");
    }

    let data = null;
    let matchedBase = "";
    for (const base of candidates) {
      data = await probeLobbyLanBase(base);
      if (data) {
        matchedBase = base;
        break;
      }
    }
    const pageOriginClean =
      !env.isFile && window.location.origin
        ? window.location.origin.replace(/\/+$/, "")
        : "";
    const fromCurrentOrigin = Boolean(
      pageOriginClean && matchedBase === pageOriginClean,
    );
    const selfWsOrigin = (node) =>
      fromCurrentOrigin && window.location.host
        ? `${env.isHttps ? "wss" : "ws"}://${window.location.host}`
        : `ws://127.0.0.1:${node.port || 7000}`;

    const urlParams = new URLSearchParams(window.location.search);
    const autoOn = storage.getItem("goodetc_lan_auto_connect_v1") !== "0";
    const serverInput = document.getElementById("lobbyMultiServer");

    if (!data) {
      bar.classList.add("hidden");
      if (
        autoOn &&
        !urlParams.get("server") &&
        !urlParams.get("host") &&
        serverInput &&
        (typeof navigator === "undefined" || navigator.onLine !== false)
      ) {
        const cur = getActiveServerOrigin();
        const isCurrentStaticOrigin =
          !env.isFile && cur === env.defaultOriginWs;
        if (isCurrentStaticOrigin) {
          const cloudHost =
            sanitizeSavedServer(storage.getItem("goodetc_cloud_hub_host_v1")) ||
            DEFAULT_CLOUD_HUB_HOST ||
            "good-etc-hub.onrender.com";
          const cloudOrigin = /^(?:https?|wss?):\/\//i.test(cloudHost)
            ? normalizeWsOrigin(cloudHost)
            : `wss://${cloudHost}`;
          serverInput.value = cloudOrigin;
          connectHub();
        }
      }
      return;
    }

    const nodes = [];
    if (data.self) nodes.push({ ...data.self, isSelf: true });
    for (const p of data.peers || []) nodes.push({ ...p, isSelf: false });
    if (!nodes.length) {
      bar.classList.add("hidden");
      return;
    }

    const rec = data.recommendedHub;
    if (autoOn && !urlParams.get("server") && rec && rec.ip && serverInput) {
      const recOrigin = rec.isSelf
        ? selfWsOrigin(rec)
        : `ws://${rec.ip}:${rec.port || 7000}`;
      if (getActiveServerOrigin() !== recOrigin) {
        serverInput.value = recOrigin;
        connectHub();
      }
    }

    const curOrigin = getActiveServerOrigin();
    bar.classList.remove("hidden");
    bar.innerHTML =
      `<span style="font-size:0.74rem;color:rgba(226,232,240,0.85);font-weight:700;">같은 이더넷 허브:</span>` +
      nodes
        .map((n) => {
          const origin = n.isSelf
            ? selfWsOrigin(n)
            : `ws://${n.ip}:${n.port || 7000}`;
          const isCur = curOrigin === origin;
          return `<button type="button" class="arcade-btn ${isCur ? "is-primary" : "is-ghost"}" style="padding:4px 9px;min-height:26px;font-size:0.72rem;" data-lobby-lan-origin="${escapeHtml(origin)}">${escapeHtml(n.hostName || n.ip)}${n.isSelf ? " (내 PC)" : ""} · 방 ${Number(n.rooms || 0)}</button>`;
        })
        .join("");
    bar.querySelectorAll("[data-lobby-lan-origin]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = btn.getAttribute("data-lobby-lan-origin");
        if (serverInput && next) {
          serverInput.value = next;
          connectHub();
          discoverEthernetPeersInLobby();
        }
      });
    });
  }

  function openMultiModal(gameId = "arena", tab = "create") {
    fx?.audio.play("click", 0.8);
    selectedMultiGame =
      GAME_CATALOG.find((g) => g.id === gameId && g.multiSupported)?.id ||
      "arena";
    const modal = document.getElementById("lobbyMultiModal");
    const select = document.getElementById("lobbyMultiGameSelect");
    const joinSelect = document.getElementById("lobbyJoinGameSelect");
    const serverInput = document.getElementById("lobbyMultiServer");
    if (select) select.value = selectedMultiGame;
    if (joinSelect) joinSelect.value = selectedMultiGame;
    if (serverInput && !serverInput.value && savedServer) {
      serverInput.value = savedServer;
    }
    setModalTab(tab);
    renderMultiRooms();
    modal?.classList.remove("hidden");
    connectHub();
    discoverEthernetPeersInLobby();
  }

  function closeMultiModal() {
    document.getElementById("lobbyMultiModal")?.classList.add("hidden");
    disconnectHub();
  }

  shell.innerHTML = `
    <div class="arcade-bg" aria-hidden="true"></div>
    <div class="arcade-wrap">
      <header class="arcade-header">
        <div class="arcade-brand">
          <div class="arcade-logo">✦</div>
          <div>
            <h1>Good ETC 아케이드</h1>
            <p>${escapeHtml(envDescription())}</p>
          </div>
        </div>
        <div class="arcade-controls">
          <span class="arcade-env-chip">${escapeHtml(env.label)}</span>
          <label class="arcade-nick-box">
            <span>닉네임</span>
            <input id="lobbyNickname" maxlength="18" value="${escapeHtml(savedName)}" placeholder="플레이어" />
          </label>
          <button type="button" class="arcade-icon-btn" id="lobbySoundBtn" title="효과음 켜기/끄기">🔊</button>
          <button type="button" class="arcade-icon-btn" id="lobbyMultiQuickBtn" title="멀티 방 만들기 / 참가">🌐 함께하기</button>
          <a class="arcade-icon-btn" href="../index.html" title="대시보드로 돌아가기">대시보드</a>
        </div>
      </header>

      <nav class="arcade-filters" aria-label="게임 필터">
        <button type="button" class="arcade-filter is-active" data-filter="all">전체 8종</button>
        <button type="button" class="arcade-filter" data-filter="solo">혼자하기</button>
        <button type="button" class="arcade-filter" data-filter="multi">멀티 지원</button>
        <button type="button" class="arcade-filter" data-filter="party">파티 4종</button>
      </nav>

      <main class="arcade-grid" id="lobbyCardGrid"></main>
    </div>

    <div class="arcade-modal-backdrop hidden" id="lobbyMultiModal" role="dialog" aria-modal="true" aria-labelledby="lobbyMultiTitle">
      <div class="arcade-modal">
        <div class="arcade-modal-head">
          <h2 id="lobbyMultiTitle">멀티플레이어 함께하기</h2>
          <button type="button" class="arcade-icon-btn" id="lobbyMultiClose" aria-label="닫기">×</button>
        </div>

        <div class="arcade-status-bar" id="lobbyStatusBar" data-tone="info">
          <span id="lobbyStatusText">서버 연결 준비 중...</span>
          <button type="button" class="arcade-btn is-ghost" id="lobbyReconnectBtn" style="padding:5px 10px;min-height:28px;font-size:0.75rem;">다시 연결</button>
        </div>
        <div id="lobbyLanPeersBar" class="hidden" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:-4px 0 10px;"></div>

        <div class="arcade-modal-tabs">
          <button type="button" class="arcade-modal-tab is-active" data-modal-tab="create">🏠 새 방 만들기 (방장)</button>
          <button type="button" class="arcade-modal-tab" data-modal-tab="join">🚪 열린 방 들어가기 (<span id="lobbyRoomCount">0</span>)</button>
        </div>

        <!-- Tab 1: Create Room (Host) -->
        <div class="arcade-modal-pane" id="lobbyPaneCreate">
          <div class="arcade-guide-steps">
            <div class="arcade-guide-step"><strong>① 방 만들기</strong>아래 버튼으로 방을 만들고 바로 입장</div>
            <div class="arcade-guide-step"><strong>② 링크 자동 복사</strong>초대 링크가 클립보드에 자동 복사</div>
            <div class="arcade-guide-step"><strong>③ 친구 초대</strong>카톡·메신저에 붙여넣으면 바로 합류</div>
          </div>
          <div class="arcade-multi-create">
            <select id="lobbyMultiGameSelect">
              ${GAME_CATALOG.filter((g) => g.multiSupported)
                .map(
                  (g) =>
                    `<option value="${g.id}">${escapeHtml(g.name)}</option>`,
                )
                .join("")}
            </select>
            <input id="lobbyRoomName" maxlength="24" placeholder="방 이름 (비우면 자동 생성)" />
          </div>
          <button type="button" class="arcade-btn is-primary" id="lobbyCreateRoomBtn" style="width:100%;min-height:42px;margin-bottom:8px;">방 만들고 바로 입장</button>
        </div>

        <!-- Tab 2: Join Room (Guest) -->
        <div class="arcade-modal-pane hidden" id="lobbyPaneJoin">
          <div class="arcade-multi-create">
            <select id="lobbyJoinGameSelect" style="flex:0 0 135px;">
              ${GAME_CATALOG.filter((g) => g.multiSupported)
                .map(
                  (g) =>
                    `<option value="${g.id}">${escapeHtml(g.name)}</option>`,
                )
                .join("")}
            </select>
            <input id="lobbyJoinCodeInput" maxlength="8" placeholder="방 코드 5자리 (예: AB12C)" style="text-transform:uppercase;" />
            <button type="button" class="arcade-btn is-primary" id="lobbyJoinByCodeBtn">코드 입장</button>
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;margin:8px 0;">
            <h3 class="arcade-subhead" style="margin:0;">현재 열린 방 목록</h3>
            <button type="button" class="arcade-btn is-ghost" id="lobbyRefreshRoomsBtn" style="padding:4px 10px;min-height:28px;font-size:0.75rem;">새로고침</button>
          </div>
          <div class="arcade-room-list" id="lobbyRoomList"></div>
        </div>

        <details class="arcade-server-details">
          <summary>⚙ 서버 주소 변경 (기본: ${escapeHtml(savedServer.replace(/^wss?:\/\//, ""))})</summary>
          <div class="arcade-multi-row" style="margin-bottom:0;">
            <input id="lobbyMultiServer" value="${escapeHtml(savedServer)}" placeholder="wss://good-etc-hub.onrender.com" />
            <button type="button" class="arcade-btn is-primary" id="lobbyMultiConnect">적용</button>
          </div>
        </details>

        <div class="arcade-multi-foot" style="margin-bottom:0;">
          <button type="button" class="arcade-btn is-ghost" id="lobbyFallbackSoloBtn" style="width:100%;">서버 없이 이 게임 혼자하기 (솔로)</button>
        </div>
      </div>
    </div>
  `;

  const soundBtn = document.getElementById("lobbySoundBtn");
  function syncSoundBtn() {
    if (!soundBtn) return;
    const isMuted = fx?.audio.isMuted() || false;
    soundBtn.textContent = isMuted ? "🔇" : "🔊";
  }
  syncSoundBtn();
  soundBtn?.addEventListener("click", () => {
    fx?.audio.toggleMute();
    syncSoundBtn();
  });

  document.getElementById("lobbyNickname")?.addEventListener("change", (e) => {
    persistNickname(e.target.value);
  });

  document.querySelectorAll("[data-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      fx?.audio.play("click", 0.7);
      activeFilter = btn.getAttribute("data-filter") || "all";
      document
        .querySelectorAll("[data-filter]")
        .forEach((b) => b.classList.toggle("is-active", b === btn));
      renderCards();
    });
  });

  document.querySelectorAll("[data-modal-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      fx?.audio.play("click", 0.7);
      setModalTab(btn.getAttribute("data-modal-tab"));
    });
  });

  document
    .getElementById("lobbyMultiQuickBtn")
    ?.addEventListener("click", () => openMultiModal("arena", "create"));
  document
    .getElementById("lobbyMultiClose")
    ?.addEventListener("click", closeMultiModal);
  document
    .getElementById("lobbyMultiModal")
    ?.addEventListener("pointerdown", (ev) => {
      if (ev.target.id === "lobbyMultiModal") closeMultiModal();
    });
  document
    .getElementById("lobbyReconnectBtn")
    ?.addEventListener("click", connectHub);
  document
    .getElementById("lobbyMultiConnect")
    ?.addEventListener("click", () => {
      const origin = getActiveServerOrigin();
      if (origin && env.isGithubPages) {
        storage.setItem("arcade_online_server_v1", origin);
      }
      connectHub();
    });
  document
    .getElementById("lobbyRefreshRoomsBtn")
    ?.addEventListener("click", () => {
      if (hubSocket && hubSocket.readyState === WebSocket.OPEN) {
        hubSocket.send(JSON.stringify({ type: "room_list" }));
      } else {
        connectHub();
      }
    });
  document
    .getElementById("lobbyMultiGameSelect")
    ?.addEventListener("change", (e) => {
      selectedMultiGame = e.target.value;
    });

  document
    .getElementById("lobbyCreateRoomBtn")
    ?.addEventListener("click", () => {
      const gameId =
        document.getElementById("lobbyMultiGameSelect")?.value ||
        selectedMultiGame;
      const roomName =
        document.getElementById("lobbyRoomName")?.value.trim() ||
        `${GAME_CATALOG.find((g) => g.id === gameId)?.name || "게임"} 방`;
      if (hubSocket && hubSocket.readyState === WebSocket.OPEN) {
        setMultiStatus("방을 만들고 입장하는 중...", "info");
        hubSocket.send(
          JSON.stringify({
            type: "create_room",
            feature: gameId,
            name: roomName,
          }),
        );
      } else {
        const roomId = Math.random().toString(36).slice(2, 7).toUpperCase();
        launchGame(gameId, "multi", {
          room: roomId,
          role: gameId === "fortress" ? "host" : "",
        });
      }
    });

  document
    .getElementById("lobbyJoinByCodeBtn")
    ?.addEventListener("click", () => {
      const code = String(
        document.getElementById("lobbyJoinCodeInput")?.value || "",
      )
        .trim()
        .toUpperCase();
      if (!code) {
        setMultiStatus("입장할 방 코드 5자리를 입력해주세요.", "warn");
        return;
      }
      const matched = hubRooms.find(
        (r) => String(r.id || "").toUpperCase() === code,
      );
      const gameId =
        matched?.feature ||
        document.getElementById("lobbyJoinGameSelect")?.value ||
        selectedMultiGame;
      launchGame(gameId, "multi", {
        room: code,
        role: gameId === "fortress" ? "client" : "",
      });
    });

  document
    .getElementById("lobbyFallbackSoloBtn")
    ?.addEventListener("click", () => {
      const gameId =
        document.getElementById("lobbyMultiGameSelect")?.value ||
        selectedMultiGame;
      launchGame(gameId, "solo");
    });

  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeMultiModal();
  });

  renderCards();

  // Auto-open Multi Modal if launched from Dashboard (?multi=<gameId>)
  const urlParams = new URLSearchParams(window.location.search);
  const autoMultiGame = urlParams.get("multi");
  if (autoMultiGame) {
    openMultiModal(autoMultiGame, urlParams.get("tab") || "create");
  }
})();
