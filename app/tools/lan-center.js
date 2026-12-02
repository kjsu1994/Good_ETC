/* =========================================================================
   Good ETC Studio OS — Unified LAN Entry Center & Share&Drop File Transfer
   - Shared WebSocket Hub (/hub) connection for Room Discovery, Chat & File Drop
   - Auto-detects Local PC IP / Single-EXE / file:// / GitHub Pages HTTPS
   - Clear step-by-step usage guide for BOTH Local PC IP and GitHub Pages wss://
   ========================================================================= */
(function () {
  "use strict";

  const App = window.GoodEtcApp;
  const Icons = window.GoodEtcIcons;
  const UI = window.GoodEtcUI;

  const CHUNK_SIZE = 32 * 1024;
  const MAX_FILE_BYTES = 100 * 1024 * 1024;

  const hub = {
    ws: null,
    connected: false,
    clientId: "",
    name: "",
    host: "",
    port: "",
    endpoint: null,
    rooms: [],
    currentRoom: null,
    participants: [],
    sendTransfers: new Map(),
    recvTransfers: new Map(),
    chatLog: [],
    listeners: new Set(),
  };

  function emitHub() {
    hub.listeners.forEach((fn) => {
      try {
        fn();
      } catch (_err) {
        // ignore
      }
    });
  }

  function hubSend(payload) {
    if (!hub.ws || hub.ws.readyState !== WebSocket.OPEN) return false;
    hub.ws.send(JSON.stringify(payload));
    return true;
  }

  function buildInviteUrl(tool = "lanCenter", roomId = "", pin = "") {
    try {
      const url = new URL(window.location.href);
      url.search = "";
      url.hash = "";
      if (hub.host) url.searchParams.set("lanHost", hub.host);
      if (hub.port) url.searchParams.set("lanPort", hub.port);
      if (roomId) url.searchParams.set("lanRoom", roomId);
      if (pin) url.searchParams.set("lanPin", pin);
      url.searchParams.set("tool", tool);
      return url.toString();
    } catch (_err) {
      return window.location.href;
    }
  }

  function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
    }
    return btoa(binary);
  }

  function base64ToUint8Array(b64) {
    const binary = atob(b64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  }

  function connectHub(hostRaw, portRaw, nameRaw) {
    disconnectHub(true);
    const env = App.detectAppEnvironment();
    const ep = App.parseNetworkEndpoint(hostRaw, portRaw, { path: "/hub" });
    const name =
      String(nameRaw || "").trim() ||
      App.storage.get(App.STORAGE_KEYS.lanName, "") ||
      `User-${Math.floor(100 + Math.random() * 899)}`;

    App.storage.set(App.STORAGE_KEYS.lanName, name);
    hub.name = name;
    hub.host = hostRaw.trim() || ep.host;
    hub.port = portRaw.trim() || ep.port;
    hub.endpoint = ep;

    if (ep.isMixedBlocked) {
      UI.showToast(
        "GitHub Pages(HTTPS)에서는 평문 ws:// 로컬 IP에 연결할 수 없습니다. wss:// 터널 주소를 사용하거나 로컬 PC IP로 직접 접속하세요.",
        "warn",
        5200,
      );
    }

    try {
      const ws = new WebSocket(ep.wsUrl);
      hub.ws = ws;
      emitHub();

      ws.onopen = () => {
        hub.connected = true;
        hubSend({
          type: "hello",
          name: hub.name,
          runtime: env.mode,
          pageHost: env.hostname,
          pagePort: env.port,
          gameHost: ep.host,
          gamePort: ep.port,
        });
        hubSend({ type: "room_list" });
        UI.showToast(`통합 허브에 연결되었습니다 (${ep.display})`, "success");
        emitHub();
      };

      ws.onmessage = (event) => {
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch (_err) {
          return;
        }
        handleHubMessage(msg);
      };

      ws.onerror = () => {
        UI.showToast(
          `허브 연결 실패 (${ep.wsUrl}) — 서버 실행 여부와 방화벽/터널 주소를 확인하세요.`,
          "error",
          4200,
        );
      };

      ws.onclose = () => {
        hub.connected = false;
        hub.currentRoom = null;
        hub.participants = [];
        hub.ws = null;
        emitHub();
      };
    } catch (err) {
      UI.showToast(`연결 오류: ${err.message}`, "error");
      emitHub();
    }
  }

  function disconnectHub(silent = false) {
    if (hub.ws) {
      try {
        hub.ws.close();
      } catch (_err) {
        // ignore
      }
      hub.ws = null;
    }
    hub.connected = false;
    hub.currentRoom = null;
    hub.participants = [];
    if (!silent) UI.showToast("허브 연결을 종료했습니다.", "info");
    emitHub();
  }

  function handleHubMessage(msg) {
    const type = msg.type;
    if (type === "hub_info") {
      hub.clientId = msg.id || "";
    } else if (type === "room_list") {
      hub.rooms = Array.isArray(msg.rooms) ? msg.rooms : [];
    } else if (type === "room_joined") {
      hub.currentRoom = msg.room || {
        id: msg.roomId,
        name: msg.name || msg.roomId,
        feature: msg.feature || "drop",
      };
      if (hub.currentRoom?.id) {
        App.storage.set(App.STORAGE_KEYS.lanLastRoom, hub.currentRoom.id);
      }
      hub.participants = Array.isArray(msg.participants)
        ? msg.participants
        : [];
      hub.chatLog.push({
        system: true,
        text: `'${hub.currentRoom.name}' 방에 입장했습니다.`,
      });
    } else if (type === "presence") {
      hub.participants = Array.isArray(msg.participants)
        ? msg.participants
        : [];
    } else if (type === "hub_error") {
      UI.showToast(msg.message || "허브 요청 오류", "warn");
    } else if (type === "chat_message") {
      hub.chatLog.push({
        from: msg.fromName || msg.name || "참여자",
        text: msg.text || "",
        mine: msg.fromId && msg.fromId === hub.clientId,
      });
    } else if (type === "file_offer") {
      hub.recvTransfers.set(msg.transferId, {
        id: msg.transferId,
        name: msg.name || "received-file",
        size: Number(msg.size) || 0,
        mime: msg.mime || "application/octet-stream",
        totalChunks: Number(msg.totalChunks) || 1,
        from: msg.fromName || "상대방",
        chunks: [],
        received: 0,
        done: false,
        blobUrl: "",
      });
    } else if (type === "file_chunk") {
      const tr = hub.recvTransfers.get(msg.transferId);
      if (tr && typeof msg.data === "string") {
        tr.chunks[msg.index] = base64ToUint8Array(msg.data);
        tr.received += 1;
      }
    } else if (type === "file_done") {
      const tr = hub.recvTransfers.get(msg.transferId);
      if (tr) {
        tr.done = true;
        const blob = new Blob(tr.chunks.filter(Boolean), { type: tr.mime });
        tr.blobUrl = URL.createObjectURL(blob);
        UI.showToast(`파일 수신 완료: ${tr.name}`, "success");
      }
    }
    emitHub();
  }

  async function sendDropFiles(fileList) {
    if (!hub.connected || !hub.currentRoom) {
      UI.showToast("먼저 허브에 연결하고 Share&Drop 방에 입장하세요.", "warn");
      return;
    }
    for (const file of Array.from(fileList || [])) {
      if (file.size > MAX_FILE_BYTES) {
        UI.showToast(`'${file.name}'은(는) 100MB 제한을 초과합니다.`, "warn");
        continue;
      }
      const transferId = `tr_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`;
      const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE));
      const record = {
        id: transferId,
        name: file.name,
        size: file.size,
        sent: 0,
        totalChunks,
        done: false,
      };
      hub.sendTransfers.set(transferId, record);
      emitHub();

      hubSend({
        type: "file_offer",
        transferId,
        name: file.name,
        size: file.size,
        mime: file.type || "application/octet-stream",
        totalChunks,
      });

      const buffer = await file.arrayBuffer();
      for (let i = 0; i < totalChunks; i += 1) {
        if (!hub.connected) break;
        const slice = buffer.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
        hubSend({
          type: "file_chunk",
          transferId,
          index: i,
          data: arrayBufferToBase64(slice),
        });
        record.sent = i + 1;
        if (i % 6 === 0 || i === totalChunks - 1) emitHub();
        await new Promise((r) => setTimeout(r, 4));
      }
      hubSend({ type: "file_done", transferId });
      record.done = true;
      emitHub();
      UI.showToast(`파일 전송 완료: ${file.name}`, "success");
    }
  }

  function renderEnvironmentGuideHtml(env) {
    const isLocalMode =
      env.mode === "lan-http" ||
      env.mode === "launcher-exe" ||
      env.mode === "file";
    const isPagesMode = env.mode === "github-pages" || env.mode === "https-web";

    return `
      <div class="env-guide-grid">
        <div class="env-guide-card ${isLocalMode ? "is-current" : ""}">
          <h4>
            <span>1) 로컬 · 사내망 (PC IP 직접 접속)</span>
            ${isLocalMode ? '<span class="badge badge-ok">현재 환경</span>' : '<span class="badge">같은 Wi-Fi / LAN</span>'}
          </h4>
          <ol>
            <li>호스트 PC에서 <code>GoodETC_Launcher.exe</code> 또는 터미널에서 <code>python game/server.py --host 0.0.0.0 --port 7000</code>을 실행합니다.</li>
            <li>Windows 방화벽에서 <strong>TCP 7000</strong> 포트를 허용합니다(게임 런처 탭에서 <code>.bat</code> 원클릭 생성 가능).</li>
            <li>참여자는 브라우저 주소창에 <code>http://&lt;호스트PC IP&gt;:7000/</code>을 입력하거나, 아래 호스트 IP·포트(<code>7000</code>)를 입력하고 <strong>허브 연결</strong>을 누르면 멀티 게임·Share&Drop을 바로 이용할 수 있습니다.</li>
          </ol>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:2px;">
            <button type="button" class="btn btn-sm" data-copy-cmd="python game/server.py --host 0.0.0.0 --port 7000">${Icons.svg("copy", "svg-ic-sm")} 서버 실행 명령 복사</button>
            <button type="button" class="btn btn-sm" data-goto-game-fw>${Icons.svg("shield", "svg-ic-sm")} 방화벽 설정 열기</button>
          </div>
        </div>

        <div class="env-guide-card ${isPagesMode ? "is-current" : ""}">
          <h4>
            <span>2) GitHub Pages (외부 HTTPS 접속)</span>
            ${isPagesMode ? '<span class="badge badge-info">현재 환경</span>' : '<span class="badge">인터넷 · 원격 공유</span>'}
          </h4>
          <ol>
            <li><code>https://kjsu1994.github.io/Good_ETC/</code>는 HTTPS 보안 페이지이므로 브라우저 정책상 평문 <code>ws://192.168.x.x</code> 연결이 차단됩니다.</li>
            <li>온라인 멀티 게임·Share&Drop을 쓰려면 호스트 PC에서 서버(<code>7000</code>)를 켠 뒤 <strong>Cloudflare Tunnel</strong>을 실행해 <code>https://xxx.trycloudflare.com</code> 주소를 발급받으세요.</li>
            <li>발급된 도메인(예: <code>wss://xxx.trycloudflare.com</code>)을 아래 호스트 주소칸에 붙여넣고(포트 비움 또는 <code>443</code>) 연결하면 전 세계 어디서든 함께 접속됩니다. <strong>(솔로 8종 게임·개발 도구는 서버 없이 즉시 동작)</strong></li>
          </ol>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:2px;">
            <button type="button" class="btn btn-sm" data-copy-cmd="cloudflared tunnel --url http://localhost:7000">${Icons.svg("copy", "svg-ic-sm")} Cloudflare 터널 명령 복사</button>
          </div>
        </div>
      </div>
    `;
  }

  function wireEnvGuideButtons(container) {
    container.querySelectorAll("[data-copy-cmd]").forEach((btn) => {
      btn.onclick = async () => {
        await App.copyText(btn.dataset.copyCmd);
        UI.showToast(`명령어 복사 완료: ${btn.dataset.copyCmd}`, "success");
      };
    });
    container.querySelectorAll("[data-goto-game-fw]").forEach((btn) => {
      btn.onclick = () => UI.openTool("game");
    });
  }

  /* ---- Tool 1: 통합 입장 센터 (LAN Entry Center) ---- */
  UI.registerTool({
    id: "lanCenter",
    title: "통합 입장 센터",
    shortTitle: "통합 입장 센터",
    subtitle:
      "로컬 PC IP · GitHub Pages 환경별 멀티 게임·파일공유 허브 연결 및 방 목록",
    group: "network",
    icon: "wifi",
    keywords: ["lan", "hub", "room", "통합", "입장", "멀티", "공유"],
    mount(root, { buildToolHeader, wireToolHeader }) {
      const env = App.detectAppEnvironment();
      const params = App.gameLauncherParams();
      const initName =
        App.storage.get(App.STORAGE_KEYS.lanName, "") || "Player";
      const initHost =
        params.get("lanHost") ||
        (env.needsWss ? "" : env.defaultHost || "127.0.0.1");
      const initPort =
        params.get("lanPort") ||
        (env.needsWss ? "443" : env.defaultPort || "7000");

      root.innerHTML = `
        ${buildToolHeader(this, {
          extraActionsHtml: `<button type="button" class="btn btn-sm" id="btn-lan-goto-drop">${Icons.svg("share2", "svg-ic-sm")} Share&Drop 열기</button>`,
          helpHtml:
            "<div><strong>통합 입장 센터</strong>는 온라인 게임 방과 Share&Drop 파일공유 방을 한 번에 확인하고 입장할 수 있는 허브입니다. 현재 접속 경로에 맞는 안내 카드를 참고해 연결하세요.</div>",
        })}

        <div class="stat-strip">
          <span class="badge ${env.badgeClass}">현재 접속 경로: ${App.escapeHtml(env.label)}</span>
          <span class="badge" id="lan-conn-badge">허브 미연결</span>
          ${env.needsWss ? '<span class="badge badge-warn">HTTPS 페이지: 원격 허브 연결 시 wss:// 주소 필요</span>' : '<span class="badge badge-ok">로컬/사내망 ws:// 직접 연결 가능</span>'}
        </div>

        ${renderEnvironmentGuideHtml(env)}

        <div class="pane-box">
          <div class="pane-head">
            <strong>허브 서버 연결 설정</strong>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="btn btn-sm btn-primary" id="btn-lan-connect">허브 연결</button>
              <button type="button" class="btn btn-sm" id="btn-lan-disconnect">연결 해제</button>
              <button type="button" class="btn btn-sm" id="btn-lan-refresh">${Icons.svg("refresh", "svg-ic-sm")} 방 새로고침</button>
              <button type="button" class="btn btn-sm" id="btn-lan-copy-share">${Icons.svg("copy", "svg-ic-sm")} 초대 링크 복사</button>
            </div>
          </div>
          <div class="form-grid-2">
            <div>
              <label class="setting-label"><span>표시 닉네임</span></label>
              <input id="lan-name" class="field" value="${App.escapeHtml(initName)}" placeholder="닉네임" />
            </div>
            <div>
              <label class="setting-label"><span>호스트 IP 또는 wss:// 터널 주소</span></label>
              <input id="lan-host" class="field is-mono" value="${App.escapeHtml(initHost)}" placeholder="${env.needsWss ? "예: wss://xxxx.trycloudflare.com" : "예: 192.168.1.50 또는 127.0.0.1"}" />
            </div>
          </div>
          <div class="form-grid-2">
            <div>
              <label class="setting-label"><span>포트 (wss 터널은 443 또는 비움)</span></label>
              <input id="lan-port" class="field is-mono" value="${App.escapeHtml(initPort)}" placeholder="7000" />
            </div>
            <div>
              <label class="setting-label"><span>자동 생성 초대 링크</span></label>
              <input id="lan-share-url" class="field is-mono" readonly />
            </div>
          </div>
        </div>

        <div class="split-pane">
          <div class="pane-box">
            <div class="pane-head">
              <strong>열린 게임 · 파일공유 방 목록</strong>
              <span class="badge" id="lan-room-count">0개</span>
            </div>
            <div id="lan-room-list" style="display:flex;flex-direction:column;gap:8px;"></div>
          </div>
          <div class="pane-box">
            <div class="pane-head">
              <strong>현재 방 참여자</strong>
              <span class="badge" id="lan-peer-count">0명</span>
            </div>
            <div id="lan-peer-list" style="display:flex;flex-direction:column;gap:8px;"></div>
          </div>
        </div>
      `;
      wireToolHeader(root);
      wireEnvGuideButtons(root);

      const nameEl = root.querySelector("#lan-name");
      const hostEl = root.querySelector("#lan-host");
      const portEl = root.querySelector("#lan-port");
      const shareEl = root.querySelector("#lan-share-url");
      const connBadge = root.querySelector("#lan-conn-badge");
      const roomListEl = root.querySelector("#lan-room-list");
      const peerListEl = root.querySelector("#lan-peer-list");
      const roomCountEl = root.querySelector("#lan-room-count");
      const peerCountEl = root.querySelector("#lan-peer-count");

      const updateShare = () => {
        hub.host = hostEl.value.trim();
        hub.port = portEl.value.trim();
        shareEl.value = buildInviteUrl("lanCenter", hub.currentRoom?.id || "");
      };

      const render = () => {
        connBadge.className = `badge ${hub.connected ? "badge-ok" : ""}`;
        connBadge.textContent = hub.connected
          ? `연결됨 (${hub.endpoint?.display || ""})`
          : "허브 미연결";
        shareEl.value = buildInviteUrl("lanCenter", hub.currentRoom?.id || "");
        roomCountEl.textContent = `${hub.rooms.length}개`;
        peerCountEl.textContent = `${hub.participants.length}명`;

        if (!hub.rooms.length) {
          roomListEl.innerHTML = `<div class="todo-empty">${hub.connected ? "열린 방이 없습니다. Share&Drop 또는 게임 아케이드에서 방을 만들어보세요." : "허브 서버에 연결하면 실시간 방 목록이 표시됩니다."}</div>`;
        } else {
          roomListEl.innerHTML = hub.rooms
            .map((r) => {
              const isDrop = r.feature === "drop";
              const count = r.participants?.length ?? r.count ?? 0;
              return `
              <div class="lan-room-card">
                <div>
                  <strong>${App.escapeHtml(r.name || r.id)}</strong>
                  <div style="display:flex;gap:6px;margin-top:4px;">
                    <span class="badge ${isDrop ? "badge-info" : "badge-ok"}">${isDrop ? "Share&Drop" : `게임: ${App.escapeHtml(r.feature)}`}</span>
                    <span class="badge">${count}명</span>
                    ${r.locked ? '<span class="badge badge-warn">PIN</span>' : ""}
                  </div>
                </div>
                <button type="button" class="btn btn-sm btn-primary" data-join-room="${App.escapeHtml(r.id)}" data-join-feat="${App.escapeHtml(r.feature)}">입장</button>
              </div>
            `;
            })
            .join("");

          roomListEl.querySelectorAll("[data-join-room]").forEach((btn) => {
            btn.onclick = async () => {
              const rid = btn.dataset.joinRoom;
              const feat = btn.dataset.joinFeat;
              if (feat === "drop") {
                const pin = await UI.showPrompt(
                  "방 입장",
                  "PIN이 있다면 입력하세요 (없으면 비움).",
                  "",
                );
                if (pin === null) return;
                hubSend({ type: "join_room", roomId: rid, pin: pin.trim() });
                UI.openTool("lanDrop");
              } else {
                const base = App.gameBaseDirHref();
                const ep =
                  hub.endpoint ||
                  App.parseNetworkEndpoint(hostEl.value, portEl.value);
                const url = `${base}index.html?game=${encodeURIComponent(feat)}&mode=join&host=${encodeURIComponent(ep.host)}&port=${encodeURIComponent(ep.port)}&room=${encodeURIComponent(rid)}`;
                window.open(url, "_blank", "noopener,noreferrer");
              }
            };
          });
        }

        if (!hub.participants.length) {
          peerListEl.innerHTML = `<div class="todo-empty">현재 입장한 방이 없거나 다른 참여자가 없습니다.</div>`;
        } else {
          peerListEl.innerHTML = hub.participants
            .map(
              (p) => `
            <div class="lan-peer-card">
              <strong>${App.escapeHtml(p.name || p.id)}</strong>
              <span class="badge">${App.escapeHtml(p.runtime || "web")}</span>
            </div>
          `,
            )
            .join("");
        }
      };

      root.querySelector("#btn-lan-connect").onclick = () =>
        connectHub(hostEl.value, portEl.value, nameEl.value);
      root.querySelector("#btn-lan-disconnect").onclick = () =>
        disconnectHub(false);
      root.querySelector("#btn-lan-refresh").onclick = () => {
        if (!hub.connected) {
          UI.showToast("먼저 허브에 연결해주세요.", "warn");
          return;
        }
        hubSend({ type: "room_list" });
      };
      root.querySelector("#btn-lan-copy-share").onclick = async () => {
        updateShare();
        await App.copyText(shareEl.value);
        UI.showToast("통합 입장 초대 링크를 복사했습니다.", "success");
      };
      root.querySelector("#btn-lan-goto-drop").onclick = () =>
        UI.openTool("lanDrop");
      hostEl.addEventListener("input", updateShare);
      portEl.addEventListener("input", updateShare);

      hub.listeners.add(render);
      updateShare();
      render();
    },
  });

  /* ---- Tool 2: Share&Drop (File & Chat Transfer) ---- */
  UI.registerTool({
    id: "lanDrop",
    title: "Share&Drop 파일공유",
    shortTitle: "Share&Drop",
    subtitle:
      "실시간 방 채팅 및 드래그 앤 드롭 파일 전송 (최대 100MB, 32KB 청크)",
    group: "network",
    icon: "share2",
    keywords: ["drop", "share", "file", "파일", "공유", "전송"],
    mount(root, { buildToolHeader, wireToolHeader }) {
      const lastRoom = App.storage.get(App.STORAGE_KEYS.lanLastRoom, "");
      root.innerHTML = `
        ${buildToolHeader(this, {
          extraActionsHtml: `<button type="button" class="btn btn-sm" id="btn-drop-goto-center">${Icons.svg("wifi", "svg-ic-sm")} 통합 입장 센터</button>`,
          helpHtml:
            "<div><strong>Share&Drop 사용 순서</strong>: ① 통합 입장 센터에서 허브 서버 연결 → ② 방 만들기 또는 방 ID로 입장 → ③ 아래 드롭존에 파일을 끌어다 놓으면 같은 방 참여자 모두에게 즉시 전송됩니다.</div>",
        })}
        <div class="stat-strip">
          <span class="badge" id="drop-hub-badge">허브 미연결</span>
          <span class="badge" id="drop-room-badge">방 미입장</span>
        </div>

        <div class="pane-box">
          <div class="form-grid-2">
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <input id="drop-room-name" class="field" style="flex:1;min-width:120px;" placeholder="새 방 이름 (예: 팀 공유방)" value="공유방" />
              <input id="drop-room-pin" class="field" style="width:110px;" placeholder="PIN (선택)" />
              <button type="button" class="btn btn-primary" id="btn-drop-create">방 만들기</button>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <input id="drop-join-id" class="field is-mono" style="flex:1;min-width:120px;" placeholder="입장할 방 ID" value="${App.escapeHtml(lastRoom)}" />
              <button type="button" class="btn" id="btn-drop-join">방 입장</button>
              <button type="button" class="btn" id="btn-drop-copy-link">${Icons.svg("copy", "svg-ic-sm")} 링크</button>
            </div>
          </div>
        </div>

        <div class="split-pane">
          <div class="pane-box">
            <div class="pane-head"><strong>파일 드롭존 (최대 100MB)</strong></div>
            <div id="drop-zone" class="drop-zone-box is-disabled">
              <div style="margin-bottom:6px;">${Icons.svg("upload", "svg-ic-lg")}</div>
              <strong>여기에 파일을 끌어다 놓거나 클릭해 선택하세요</strong>
              <div style="font-size:0.78rem;color:var(--text-3);margin-top:4px;">같은 Share&Drop 방에 있는 모든 참여자에게 실시간 전송</div>
            </div>
            <input type="file" id="drop-file-input" multiple class="hidden" />
            <div class="pane-head"><strong>보낸 파일</strong></div>
            <div id="drop-send-list" style="display:flex;flex-direction:column;gap:6px;"></div>
            <div class="pane-head"><strong>받은 파일</strong></div>
            <div id="drop-recv-list" style="display:flex;flex-direction:column;gap:6px;"></div>
          </div>

          <div class="pane-box">
            <div class="pane-head"><strong>실시간 방 채팅</strong></div>
            <div id="drop-chat-feed" class="chat-feed"></div>
            <div style="display:flex;gap:6px;">
              <input id="drop-chat-input" class="field" placeholder="메시지 또는 텍스트 스니펫 입력 후 Enter" />
              <button type="button" class="btn btn-primary" id="btn-drop-chat-send">전송</button>
            </div>
          </div>
        </div>
      `;
      wireToolHeader(root);

      const hubBadge = root.querySelector("#drop-hub-badge");
      const roomBadge = root.querySelector("#drop-room-badge");
      const dropZone = root.querySelector("#drop-zone");
      const fileInput = root.querySelector("#drop-file-input");
      const sendList = root.querySelector("#drop-send-list");
      const recvList = root.querySelector("#drop-recv-list");
      const chatFeed = root.querySelector("#drop-chat-feed");
      const chatInput = root.querySelector("#drop-chat-input");

      const render = () => {
        hubBadge.className = `badge ${hub.connected ? "badge-ok" : "badge-warn"}`;
        hubBadge.textContent = hub.connected
          ? `허브 연결됨 (${hub.endpoint?.display || ""})`
          : "허브 미연결 (입장 센터에서 연결)";
        roomBadge.className = `badge ${hub.currentRoom ? "badge-info" : ""}`;
        roomBadge.textContent = hub.currentRoom
          ? `방: ${hub.currentRoom.name} (${hub.currentRoom.id}) · ${hub.participants.length}명`
          : "방 미입장";
        dropZone.classList.toggle(
          "is-disabled",
          !(hub.connected && hub.currentRoom),
        );

        const sends = Array.from(hub.sendTransfers.values()).reverse();
        sendList.innerHTML = sends.length
          ? sends
              .map((t) => {
                const pct = Math.round(
                  (t.sent / Math.max(1, t.totalChunks)) * 100,
                );
                return `
              <div class="transfer-row">
                <div style="flex:1;min-width:0;">
                  <strong>${App.escapeHtml(t.name)}</strong> <small>(${App.formatBytes(t.size)})</small>
                  <div class="progress-mini"><span style="width:${pct}%"></span></div>
                </div>
                <span class="badge ${t.done ? "badge-ok" : "badge-info"}">${t.done ? "완료" : `${pct}%`}</span>
              </div>
            `;
              })
              .join("")
          : `<div class="badge">보낸 파일 없음</div>`;

        const recvs = Array.from(hub.recvTransfers.values()).reverse();
        recvList.innerHTML = recvs.length
          ? recvs
              .map((t) => {
                const pct = Math.round(
                  (t.received / Math.max(1, t.totalChunks)) * 100,
                );
                return `
              <div class="transfer-row">
                <div style="flex:1;min-width:0;">
                  <strong>${App.escapeHtml(t.name)}</strong> <small>(${App.formatBytes(t.size)} · ${App.escapeHtml(t.from)})</small>
                  <div class="progress-mini"><span style="width:${pct}%"></span></div>
                </div>
                ${t.done && t.blobUrl ? `<a class="btn btn-sm btn-primary" href="${t.blobUrl}" download="${App.escapeHtml(t.name)}">다운로드</a>` : `<span class="badge badge-info">${pct}%</span>`}
              </div>
            `;
              })
              .join("")
          : `<div class="badge">받은 파일 없음</div>`;

        chatFeed.innerHTML = hub.chatLog
          .map((m) =>
            m.system
              ? `<div class="chat-msg is-system"><div class="chat-bubble">${App.escapeHtml(m.text)}</div></div>`
              : `<div class="chat-msg ${m.mine ? "is-user" : ""}"><small style="color:var(--text-3);margin:0 4px 2px;">${App.escapeHtml(m.from)}</small><div class="chat-bubble">${App.escapeHtml(m.text)}</div></div>`,
          )
          .join("");
        chatFeed.scrollTop = chatFeed.scrollHeight;
      };

      root.querySelector("#btn-drop-goto-center").onclick = () =>
        UI.openTool("lanCenter");
      root.querySelector("#btn-drop-create").onclick = () => {
        if (!hub.connected) {
          UI.showToast(
            "먼저 통합 입장 센터에서 허브 서버에 연결하세요.",
            "warn",
          );
          UI.openTool("lanCenter");
          return;
        }
        hubSend({
          type: "create_room",
          name: root.querySelector("#drop-room-name").value.trim() || "공유방",
          pin: root.querySelector("#drop-room-pin").value.trim(),
          feature: "drop",
        });
      };
      root.querySelector("#btn-drop-join").onclick = () => {
        if (!hub.connected) {
          UI.showToast(
            "먼저 통합 입장 센터에서 허브 서버에 연결하세요.",
            "warn",
          );
          UI.openTool("lanCenter");
          return;
        }
        const rid = root.querySelector("#drop-join-id").value.trim();
        if (!rid) {
          UI.showToast("입장할 방 ID를 입력하세요.", "warn");
          return;
        }
        hubSend({
          type: "join_room",
          roomId: rid,
          pin: root.querySelector("#drop-room-pin").value.trim(),
        });
      };
      root.querySelector("#btn-drop-copy-link").onclick = async () => {
        const url = buildInviteUrl(
          "lanDrop",
          hub.currentRoom?.id ||
            root.querySelector("#drop-join-id").value.trim(),
          root.querySelector("#drop-room-pin").value.trim(),
        );
        await App.copyText(url);
        UI.showToast("Share&Drop 초대 링크를 복사했습니다.", "success");
      };

      dropZone.onclick = () => {
        if (hub.connected && hub.currentRoom) fileInput.click();
      };
      fileInput.onchange = (e) => {
        sendDropFiles(e.target.files);
        fileInput.value = "";
      };
      dropZone.addEventListener("dragover", (e) => {
        e.preventDefault();
        dropZone.classList.add("is-dragging");
      });
      dropZone.addEventListener("dragleave", () =>
        dropZone.classList.remove("is-dragging"),
      );
      dropZone.addEventListener("drop", (e) => {
        e.preventDefault();
        dropZone.classList.remove("is-dragging");
        sendDropFiles(e.dataTransfer?.files);
      });

      const sendChat = () => {
        const text = chatInput.value.trim();
        if (!text) return;
        if (!hub.connected || !hub.currentRoom) {
          UI.showToast("먼저 Share&Drop 방에 입장하세요.", "warn");
          return;
        }
        hubSend({ type: "chat_message", text });
        chatInput.value = "";
      };
      root.querySelector("#btn-drop-chat-send").onclick = sendChat;
      chatInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          sendChat();
        }
      });

      hub.listeners.add(render);
      render();
    },
  });

  window.GoodEtcLanHub = { hub, connectHub, disconnectHub };
})();
