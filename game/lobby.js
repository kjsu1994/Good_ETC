(() => {
  const {
    GAME_CATALOG,
    escapeHtml,
    detectEnvironment,
    normalizeWsOrigin,
    buildGameLaunchUrl,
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
  const savedServer = env.isGithubPages
    ? storage.getItem("arcade_online_server_v1") || env.defaultOriginWs || ""
    : env.defaultOriginWs || storage.getItem("arcade_online_server_v1") || "";

  let activeFilter = "all";
  let hubSocket = null;
  let hubRooms = [];
  let selectedMultiGame = "arena";

  function envDescription() {
    if (env.isGithubPages) {
      return "GitHub Pages 온라인 웹 · 솔로 8종 즉시 실행 · 클라우드 멀티 기본 연결 준비 완료";
    }
    if (env.isLanIp) {
      return `LAN 서버(${env.hostname}) 자동 연결 준비 완료 · 같은 네트워크 멀티 즉시 참가`;
    }
    if (env.isExe) {
      return "단일 EXE 런처 모드 · 로컬 서버 내장 · 솔로/멀티 모두 즉시 실행";
    }
    if (env.isFile) {
      return "로컬 파일 직접 실행 · 솔로 8종 즉시 실행 · 멀티는 서버 주소 입력";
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

  function launchGame(gameId, mode, extra = {}) {
    fx?.audio.play("go", 0.75);
    persistNickname(document.getElementById("lobbyNickname")?.value);
    const serverInput =
      document.getElementById("lobbyMultiServer")?.value.trim() || savedServer;
    if (mode === "multi" && serverInput) {
      storage.setItem("arcade_online_server_v1", serverInput);
    }
    const url = buildGameLaunchUrl(gameId, mode, {
      server: mode === "multi" ? serverInput : "",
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
              ${g.id === "rpg" ? "모험 시작" : "바로 플레이"}
            </button>
            ${
              g.multiSupported
                ? `<button type="button" class="arcade-btn is-ghost" data-open-multi="${g.id}">멀티 방</button>`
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
        // Ignore close errors.
      }
      hubSocket = null;
    }
  }

  function renderMultiRooms() {
    const list = document.getElementById("lobbyRoomList");
    if (!list) return;
    const gameRooms = hubRooms.filter((r) => r.feature !== "drop");
    if (!gameRooms.length) {
      list.innerHTML =
        '<div class="arcade-room-empty">열린 방이 없습니다. 아래에서 새 방을 만들어 바로 시작해 보세요.</div>';
      return;
    }
    list.innerHTML = gameRooms
      .map((room) => {
        const spec = GAME_CATALOG.find((g) => g.id === room.feature);
        const label = spec ? spec.name : room.feature;
        const isSpectator =
          room.feature === "fortress" && Number(room.playerCount || 0) >= 2;
        return `
          <div class="arcade-room-row">
            <div>
              <strong>${escapeHtml(room.name || room.id)}</strong>
              <small>${escapeHtml(label)} · 코드 ${escapeHtml(room.id)} · ${Number(room.playerCount || 0)}명</small>
            </div>
            <button type="button" class="arcade-btn is-primary is-sm" data-join-room="${escapeHtml(room.id)}" data-join-game="${escapeHtml(room.feature)}" data-join-role="${isSpectator ? "spectator" : "client"}">
              ${isSpectator ? "관전하기" : "입장"}
            </button>
          </div>
        `;
      })
      .join("");

    list.querySelectorAll("[data-join-room]").forEach((btn) => {
      btn.addEventListener("click", () => {
        launchGame(btn.getAttribute("data-join-game"), "multi", {
          room: btn.getAttribute("data-join-room"),
          role: btn.getAttribute("data-join-role"),
        });
      });
    });
  }

  function setMultiStatus(text, tone = "info") {
    const el = document.getElementById("lobbyMultiStatus");
    if (!el) return;
    el.textContent = text;
    el.dataset.tone = tone;
  }

  function connectHub() {
    disconnectHub();
    const raw = document.getElementById("lobbyMultiServer")?.value.trim() || "";
    if (!raw) {
      setMultiStatus(
        env.isGithubPages
          ? "온라인 멀티 서버 주소(예: wss://your-server.example.com)를 입력하세요."
          : "서버 주소를 입력하거나 같은 LAN 호스트 IP:7000으로 연결하세요.",
        "warn",
      );
      return;
    }
    let normalized = raw;
    if (!/^(?:https?|wss?):\/\//i.test(normalized)) {
      const proto = env.isHttps ? "wss://" : "ws://";
      normalized =
        proto +
        normalized +
        (normalized.includes(":") || env.isHttps ? "" : ":7000");
    }
    const origin = normalizeWsOrigin(normalized);
    if (!origin) {
      setMultiStatus("서버 주소 형식이 올바르지 않습니다.", "error");
      return;
    }
    if (env.isHttps && origin.startsWith("ws://")) {
      setMultiStatus(
        "HTTPS(GitHub Pages)에서는 보안 정책상 ws://가 차단됩니다. wss:// 서버를 입력하세요.",
        "error",
      );
      return;
    }
    storage.setItem("arcade_online_server_v1", origin);
    setMultiStatus(`연결 중: ${origin}/hub ...`, "info");

    try {
      const ws = new WebSocket(`${origin}/hub`);
      hubSocket = ws;
      ws.addEventListener("open", () => {
        setMultiStatus(`연결됨: ${origin}`, "ok");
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
            launchGame(msg.room.feature || selectedMultiGame, "multi", {
              room: msg.room.id,
              role: msg.room.feature === "fortress" ? "host" : "",
              server: origin,
            });
          }
        } catch {
          // Ignore malformed messages.
        }
      });
      ws.addEventListener("error", () => {
        setMultiStatus(
          "서버에 연결하지 못했습니다. 서버 실행 여부와 방화벽/주소를 확인하세요.",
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

  function openMultiModal(gameId = "arena") {
    fx?.audio.play("click", 0.8);
    selectedMultiGame = gameId;
    const modal = document.getElementById("lobbyMultiModal");
    const select = document.getElementById("lobbyMultiGameSelect");
    const serverInput = document.getElementById("lobbyMultiServer");
    if (select) select.value = gameId;
    if (serverInput && !serverInput.value && savedServer) {
      serverInput.value = savedServer;
    }
    modal?.classList.remove("hidden");
    if (serverInput?.value) {
      connectHub();
    } else {
      setMultiStatus(
        env.isGithubPages
          ? "온라인 멀티는 wss:// 서버 주소가 필요합니다. 서버가 없다면 솔로 모드로 바로 플레이할 수 있습니다."
          : "호스트 IP:7000 또는 wss:// 서버 주소를 입력하고 연결하세요.",
        "info",
      );
      renderMultiRooms();
    }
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
          <button type="button" class="arcade-icon-btn" id="lobbyMultiQuickBtn" title="열린 멀티 방 목록">🌐 멀티 방</button>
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
          <h2 id="lobbyMultiTitle">멀티플레이어 방 입장 / 생성</h2>
          <button type="button" class="arcade-icon-btn" id="lobbyMultiClose" aria-label="닫기">×</button>
        </div>
        <div class="arcade-multi-row">
          <input id="lobbyMultiServer" value="${escapeHtml(savedServer)}" placeholder="${env.isHttps ? "예: wss://good-etc-hub.onrender.com" : "예: 192.168.0.10:7000 또는 wss://..."}" />
          <button type="button" class="arcade-btn is-primary" id="lobbyMultiConnect">연결</button>
        </div>
        <p class="arcade-multi-status" id="lobbyMultiStatus"></p>
        <div class="arcade-multi-create">
          <select id="lobbyMultiGameSelect">
            ${GAME_CATALOG.filter((g) => g.multiSupported)
              .map(
                (g) => `<option value="${g.id}">${escapeHtml(g.name)}</option>`,
              )
              .join("")}
          </select>
          <input id="lobbyRoomName" maxlength="24" placeholder="방 이름 (선택)" />
          <button type="button" class="arcade-btn is-primary" id="lobbyCreateRoomBtn">새 방 만들기</button>
        </div>
        <h3 class="arcade-subhead">열린 방 목록</h3>
        <div class="arcade-room-list" id="lobbyRoomList"></div>
        <div class="arcade-multi-foot">
          <button type="button" class="arcade-btn is-ghost" id="lobbyDirectJoinBtn">방 없이 바로 멀티 접속</button>
          <button type="button" class="arcade-btn is-ghost" id="lobbyFallbackSoloBtn">이 게임 혼자하기</button>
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

  document
    .getElementById("lobbyMultiQuickBtn")
    ?.addEventListener("click", () => openMultiModal("arena"));
  document
    .getElementById("lobbyMultiClose")
    ?.addEventListener("click", closeMultiModal);
  document
    .getElementById("lobbyMultiModal")
    ?.addEventListener("pointerdown", (ev) => {
      if (ev.target.id === "lobbyMultiModal") closeMultiModal();
    });
  document
    .getElementById("lobbyMultiConnect")
    ?.addEventListener("click", connectHub);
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
        hubSocket.send(
          JSON.stringify({
            type: "hub_create_room",
            feature: gameId,
            name: roomName,
          }),
        );
      } else {
        launchGame(gameId, "multi", {
          role: gameId === "fortress" ? "host" : "",
        });
      }
    });
  document
    .getElementById("lobbyDirectJoinBtn")
    ?.addEventListener("click", () => {
      const gameId =
        document.getElementById("lobbyMultiGameSelect")?.value ||
        selectedMultiGame;
      launchGame(gameId, "multi", {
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

  window.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") closeMultiModal();
  });

  renderCards();
})();
