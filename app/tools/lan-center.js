/* =========================================================================
   Good ETC Studio OS — Unified LAN/Cloud Entry Center & Share&Drop (+ P2P)
   - Local PC IP / Single-EXE: auto-connects to ws://<host>:7000/hub
   - GitHub Pages HTTPS: supports 1-click Render cloud wss:// hub (with
     /health wake-up probe) + Serverless WebRTC P2P direct file & chat mode!
   ========================================================================= */
(function () {
  "use strict";

  const App = window.GoodEtcApp;
  const Icons = window.GoodEtcIcons;
  const UI = window.GoodEtcUI;

  const HUB_CHUNK_SIZE = 64 * 1024;
  const P2P_CHUNK_SIZE = 48 * 1024;
  const CLOUD_MAX_FILE_BYTES = 200 * 1024 * 1024; // 200MB (protects Render 100GB/mo free tier)
  const LOCAL_MAX_FILE_BYTES = 1024 * 1024 * 1024; // 1GB on Local LAN / Single-EXE
  const P2P_MAX_FILE_BYTES = 1024 * 1024 * 1024; // 1GB on Serverless WebRTC P2P (0MB server traffic)
  const MAX_RECV_CACHE_BYTES = 1536 * 1024 * 1024; // 1.5GB RAM budget (always keeps latest 1GB file intact)
  const MAX_RECV_CACHE_COUNT = 10;

  function revokeTransferBlob(tr) {
    if (!tr) return;
    if (tr.blobUrl) {
      try {
        URL.revokeObjectURL(tr.blobUrl);
      } catch (_e) {}
      tr.blobUrl = "";
    }
    if (Array.isArray(tr.chunks)) tr.chunks = [];
  }

  function pruneRecvTransfers(map, protectId) {
    const completed = Array.from(map.values()).filter(
      (t) => t.done && t.blobUrl,
    );
    let totalBytes = completed.reduce(
      (acc, t) => acc + (Number(t.size) || 0),
      0,
    );
    let remaining = completed.length;
    let evicted = 0;

    for (const tr of completed) {
      if (tr.id === protectId) continue;
      const overCount = remaining > MAX_RECV_CACHE_COUNT;
      const overBytes = totalBytes > MAX_RECV_CACHE_BYTES && remaining > 1;
      if (!overCount && !overBytes) break;
      revokeTransferBlob(tr);
      map.delete(tr.id);
      totalBytes -= Number(tr.size) || 0;
      remaining -= 1;
      evicted += 1;
    }
    if (evicted > 0) {
      UI.showToast(
        `브라우저 메모리 보호를 위해 오래된 임시 파일 ${evicted}건을 자동 정리했습니다.`,
        "info",
        3400,
      );
    }
  }

  function clearRecvMap(map) {
    let count = 0;
    for (const tr of map.values()) {
      revokeTransferBlob(tr);
      count += 1;
    }
    map.clear();
    return count;
  }

  function getRecvCacheStats(map) {
    let count = 0;
    let bytes = 0;
    for (const tr of map.values()) {
      if (tr.done && tr.blobUrl) {
        count += 1;
        bytes += Number(tr.size) || 0;
      }
    }
    return { count, bytes };
  }

  window.addEventListener("pagehide", () => {
    for (const tr of hub.recvTransfers.values()) revokeTransferBlob(tr);
    for (const tr of p2p.recvTransfers.values()) revokeTransferBlob(tr);
  });

  function isLocalLanEndpoint(ep) {
    if (!ep) return false;
    const h = String(ep.host || "").toLowerCase();
    return (
      !ep.isSecure &&
      (h === "localhost" ||
        h === "127.0.0.1" ||
        h === "::1" ||
        h.startsWith("192.168.") ||
        h.startsWith("10.") ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(h))
    );
  }

  function getHubFileLimit() {
    if (hub.connected && isLocalLanEndpoint(hub.endpoint)) {
      return { bytes: LOCAL_MAX_FILE_BYTES, label: "로컬 LAN · 최대 1GB" };
    }
    if (hub.connected) {
      return { bytes: CLOUD_MAX_FILE_BYTES, label: "클라우드 · 최대 200MB" };
    }
    const env = App.detectAppEnvironment();
    return env.needsWss
      ? { bytes: CLOUD_MAX_FILE_BYTES, label: "클라우드 · 최대 200MB" }
      : { bytes: LOCAL_MAX_FILE_BYTES, label: "로컬 LAN · 최대 1GB" };
  }

  /* ---- Shared WebSocket Hub State ---- */
  const hub = {
    ws: null,
    connected: false,
    connecting: false,
    statusText: "허브 미연결",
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

  /* ---- Serverless WebRTC P2P State ---- */
  const p2p = {
    pc: null,
    dc: null,
    role: "", // "host" | "guest"
    state: "idle", // idle | gathering | waiting-answer | connecting | open | closed
    statusText: "대기 중 (서버 없이 브라우저끼리 직접 연결)",
    localCode: "",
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

  function emitP2p() {
    p2p.listeners.forEach((fn) => {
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

  async function connectHub(hostRaw, portRaw, nameRaw) {
    disconnectHub(true);
    const env = App.detectAppEnvironment();
    const trimmedHost = String(hostRaw || "").trim();
    if (env.needsWss && !trimmedHost) {
      UI.showToast(
        "클라우드 서버 주소(예: good-etc-hub.onrender.com)를 입력하거나 서버 없는 P2P 탭을 이용하세요.",
        "warn",
        4200,
      );
      return;
    }

    const ep = App.parseNetworkEndpoint(trimmedHost, portRaw, { path: "/hub" });
    const name =
      String(nameRaw || "").trim() ||
      App.storage.get(App.STORAGE_KEYS.lanName, "") ||
      `User-${Math.floor(100 + Math.random() * 899)}`;

    App.storage.set(App.STORAGE_KEYS.lanName, name);
    hub.name = name;
    hub.host = trimmedHost || ep.host;
    hub.port = String(portRaw || "").trim() || ep.port;
    hub.endpoint = ep;

    if (ep.isMixedBlocked) {
      UI.showToast(
        "GitHub Pages(HTTPS)에서는 평문 ws:// 로컬 IP가 차단됩니다. 클라우드 wss:// 주소를 사용하거나 서버 없는 P2P 탭을 이용하세요.",
        "warn",
        5200,
      );
    }

    // Friendly wake-up probe for free cloud servers (Render cold start 20~40s)
    if (ep.isSecure && /onrender\.com|fly\.dev|railway\.app/i.test(ep.host)) {
      hub.connecting = true;
      hub.statusText = "클라우드 서버 깨우는 중... (최대 30초 소요)";
      emitHub();
      const wake = await App.wakeCloudServer(ep);
      if (!wake.ok) {
        hub.connecting = false;
        hub.statusText = `클라우드 응답 대기 실패 (${wake.error})`;
        emitHub();
        UI.showToast(
          `클라우드 서버 확인 실패: ${wake.error}. 주소가 맞는지 확인 후 다시 시도하세요.`,
          "warn",
          4200,
        );
        return;
      }
    }

    hub.connecting = true;
    hub.statusText = `연결 중... (${ep.display})`;
    emitHub();

    try {
      const ws = new WebSocket(ep.wsUrl);
      hub.ws = ws;

      ws.onopen = () => {
        hub.connected = true;
        hub.connecting = false;
        hub.statusText = `연결됨 (${ep.display})`;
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
        hub.connecting = false;
        hub.statusText = "연결 실패";
        UI.showToast(
          `허브 연결 실패 (${ep.wsUrl}) — 서버 실행 여부와 주소를 확인하세요.`,
          "error",
          4200,
        );
        emitHub();
      };

      ws.onclose = () => {
        hub.connected = false;
        hub.connecting = false;
        hub.currentRoom = null;
        hub.participants = [];
        hub.ws = null;
        if (hub.statusText.startsWith("연결됨")) hub.statusText = "허브 미연결";
        emitHub();
      };
    } catch (err) {
      hub.connecting = false;
      hub.statusText = "연결 오류";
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
    hub.connecting = false;
    hub.currentRoom = null;
    hub.participants = [];
    hub.statusText = "허브 미연결";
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
      const prevId = hub.currentRoom?.id || "";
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
      if (prevId !== hub.currentRoom.id) {
        hub.chatLog.push({
          system: true,
          text: `'${hub.currentRoom.name}' 방에 입장했습니다.`,
        });
      }
    } else if (type === "presence") {
      hub.participants = Array.isArray(msg.participants)
        ? msg.participants
        : [];
    } else if (type === "hub_error") {
      UI.showToast(msg.message || "허브 요청 오류", "warn");
    } else if (type === "chat_message") {
      hub.chatLog.push({
        from: msg.senderName || msg.fromName || msg.name || "참여자",
        text: String(msg.message ?? msg.text ?? ""),
        mine: Boolean(
          (msg.senderId || msg.fromId) &&
            (msg.senderId || msg.fromId) === hub.clientId,
        ),
      });
    } else if (type === "file_offer") {
      hub.recvTransfers.set(msg.transferId, {
        id: msg.transferId,
        name: msg.fileName || msg.name || "received-file",
        size: Number(msg.fileSize ?? msg.size) || 0,
        mime: msg.fileType || msg.mime || "application/octet-stream",
        totalChunks: Number(msg.totalChunks) || 1,
        from: msg.senderName || msg.fromName || "상대방",
        chunks: [],
        received: 0,
        done: false,
        blobUrl: "",
      });
    } else if (type === "file_chunk") {
      const tr = hub.recvTransfers.get(msg.transferId);
      if (tr && typeof msg.data === "string") {
        const idx = Number(msg.chunkIndex ?? msg.index ?? tr.received);
        tr.chunks[idx] = base64ToUint8Array(msg.data);
        tr.received += 1;
      }
    } else if (type === "file_done") {
      const tr = hub.recvTransfers.get(msg.transferId);
      if (tr) {
        tr.done = true;
        const blob = new Blob(tr.chunks.filter(Boolean), { type: tr.mime });
        tr.chunks = [];
        tr.blobUrl = URL.createObjectURL(blob);
        pruneRecvTransfers(hub.recvTransfers, tr.id);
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
    const limit = getHubFileLimit();
    for (const file of Array.from(fileList || [])) {
      if (file.size > limit.bytes) {
        UI.showToast(
          `'${file.name}'은(는) 현재 모드 한도(${App.formatBytes(limit.bytes)})를 초과합니다. 대용량은 P2P(최대 1GB) 또는 로컬 LAN을 이용하세요.`,
          "warn",
          4200,
        );
        continue;
      }
      const transferId = `tr_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`;
      const totalChunks = Math.max(1, Math.ceil(file.size / HUB_CHUNK_SIZE));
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
        fileName: file.name,
        fileSize: file.size,
        fileType: file.type || "application/octet-stream",
        totalChunks,
      });

      // Stream 1 chunk at a time via file.slice() to keep RAM usage low on large files
      for (let i = 0; i < totalChunks; i += 1) {
        if (!hub.connected || !hub.ws || hub.ws.readyState !== WebSocket.OPEN) {
          break;
        }
        while (hub.ws.bufferedAmount > 1024 * 1024) {
          await new Promise((r) => setTimeout(r, 15));
          if (!hub.connected || !hub.ws) break;
        }
        const start = i * HUB_CHUNK_SIZE;
        const slice = await file
          .slice(start, Math.min(file.size, start + HUB_CHUNK_SIZE))
          .arrayBuffer();
        hubSend({
          type: "file_chunk",
          transferId,
          chunkIndex: i,
          totalChunks,
          data: arrayBufferToBase64(slice),
        });
        record.sent = i + 1;
        if (i % 8 === 0 || i === totalChunks - 1) emitHub();
      }
      if (hub.connected) {
        hubSend({ type: "file_done", transferId });
        record.done = true;
        emitHub();
        UI.showToast(`파일 전송 완료: ${file.name}`, "success");
      }
    }
  }

  /* ---- Serverless WebRTC P2P Engine ---- */
  const P2P_ICE_CONFIG = {
    iceServers: [
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun1.l.google.com:19302" },
    ],
  };

  function encodeSignalPayload(desc) {
    return App.encodeBase64Text(JSON.stringify({ t: desc.type, s: desc.sdp }));
  }

  function decodeSignalPayload(code) {
    const clean = String(code || "").replace(/\s+/g, "");
    const obj = JSON.parse(App.decodeBase64Text(clean));
    if (!obj || !obj.t || !obj.s) throw new Error("잘못된 연결 코드입니다.");
    return { type: obj.t, sdp: obj.s };
  }

  function waitForIceComplete(pc, timeoutMs = 4500) {
    if (pc.iceGatheringState === "complete") return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        pc.removeEventListener("icegatheringstatechange", onChange);
        resolve();
      };
      const onChange = () => {
        if (pc.iceGatheringState === "complete") done();
      };
      const timer = setTimeout(done, timeoutMs);
      pc.addEventListener("icegatheringstatechange", onChange);
    });
  }

  function closeP2p(silent = false) {
    try {
      p2p.dc?.close();
    } catch (_e) {}
    try {
      p2p.pc?.close();
    } catch (_e) {}
    p2p.dc = null;
    p2p.pc = null;
    p2p.role = "";
    p2p.state = "idle";
    p2p.localCode = "";
    p2p.statusText = "대기 중 (서버 없이 브라우저끼리 직접 연결)";
    if (!silent) UI.showToast("P2P 직접 연결을 종료했습니다.", "info");
    emitP2p();
  }

  function bindP2pChannel(dc) {
    p2p.dc = dc;
    dc.onopen = () => {
      p2p.state = "open";
      p2p.statusText = "P2P 직통 연결됨 (서버 없이 암호화 전송)";
      p2p.chatLog.push({
        system: true,
        text: "상대방과 P2P 직접 연결이 성립되었습니다! 이제 채팅과 파일 전송을 바로 할 수 있습니다.",
      });
      UI.showToast("P2P 직통 연결 성공!", "success");
      emitP2p();
    };
    dc.onclose = () => {
      if (p2p.state !== "idle") {
        p2p.state = "closed";
        p2p.statusText = "P2P 연결 종료됨";
        p2p.chatLog.push({
          system: true,
          text: "상대방과의 연결이 종료되었습니다.",
        });
        emitP2p();
      }
    };
    dc.onerror = () => {
      UI.showToast("P2P 채널 전송 오류가 발생했습니다.", "error");
    };
    dc.onmessage = (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch (_e) {
        return;
      }
      if (msg.type === "chat") {
        p2p.chatLog.push({
          from: msg.from || "상대방",
          text: msg.text || "",
          mine: false,
        });
      } else if (msg.type === "file_offer") {
        p2p.recvTransfers.set(msg.transferId, {
          id: msg.transferId,
          name: msg.name || "p2p-file",
          size: Number(msg.size) || 0,
          mime: msg.mime || "application/octet-stream",
          totalChunks: Number(msg.totalChunks) || 1,
          from: msg.from || "상대방",
          chunks: [],
          received: 0,
          done: false,
          blobUrl: "",
        });
      } else if (msg.type === "file_chunk") {
        const tr = p2p.recvTransfers.get(msg.transferId);
        if (tr && typeof msg.data === "string") {
          tr.chunks[msg.index] = base64ToUint8Array(msg.data);
          tr.received += 1;
        }
      } else if (msg.type === "file_done") {
        const tr = p2p.recvTransfers.get(msg.transferId);
        if (tr) {
          tr.done = true;
          const blob = new Blob(tr.chunks.filter(Boolean), { type: tr.mime });
          tr.chunks = [];
          tr.blobUrl = URL.createObjectURL(blob);
          pruneRecvTransfers(p2p.recvTransfers, tr.id);
          UI.showToast(`P2P 파일 수신 완료: ${tr.name}`, "success");
        }
      }
      emitP2p();
    };
  }

  async function p2pCreateOffer() {
    if (typeof RTCPeerConnection === "undefined") {
      UI.showToast("현재 브라우저는 WebRTC P2P를 지원하지 않습니다.", "error");
      return;
    }
    closeP2p(true);
    p2p.role = "host";
    p2p.state = "gathering";
    p2p.statusText = "초대 코드 생성 중 (ICE 후보 수집)...";
    emitP2p();

    try {
      const pc = new RTCPeerConnection(P2P_ICE_CONFIG);
      p2p.pc = pc;
      const dc = pc.createDataChannel("goodetc-p2p", { ordered: true });
      bindP2pChannel(dc);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitForIceComplete(pc);
      p2p.localCode = encodeSignalPayload(pc.localDescription);
      p2p.state = "waiting-answer";
      p2p.statusText =
        "초대 코드 생성 완료 — 상대방에게 전달 후 응답 코드를 입력하세요.";
      emitP2p();
      UI.showToast(
        "초대 코드가 생성되었습니다. 복사해 상대방에게 보내주세요.",
        "success",
      );
    } catch (err) {
      closeP2p(true);
      UI.showToast(`초대 코드 생성 실패: ${err.message}`, "error");
    }
  }

  async function p2pAcceptOffer(remoteOfferCode) {
    if (typeof RTCPeerConnection === "undefined") {
      UI.showToast("현재 브라우저는 WebRTC P2P를 지원하지 않습니다.", "error");
      return;
    }
    closeP2p(true);
    p2p.role = "guest";
    p2p.state = "gathering";
    p2p.statusText = "초대 코드 해석 및 응답 코드 생성 중...";
    emitP2p();

    try {
      const offer = decodeSignalPayload(remoteOfferCode);
      const pc = new RTCPeerConnection(P2P_ICE_CONFIG);
      p2p.pc = pc;
      pc.ondatachannel = (ev) => bindP2pChannel(ev.channel);
      await pc.setRemoteDescription(offer);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await waitForIceComplete(pc);
      p2p.localCode = encodeSignalPayload(pc.localDescription);
      p2p.state = "connecting";
      p2p.statusText =
        "응답 코드 생성 완료 — 방장에게 복사해 전달하면 즉시 연결됩니다.";
      emitP2p();
      UI.showToast(
        "응답 코드를 생성했습니다! 복사해 방장에게 보내주세요.",
        "success",
      );
    } catch (err) {
      closeP2p(true);
      UI.showToast(`초대 코드 오류: ${err.message}`, "error");
    }
  }

  async function p2pCompleteWithAnswer(remoteAnswerCode) {
    if (!p2p.pc || p2p.role !== "host") {
      UI.showToast("먼저 1단계 '초대 코드 생성'을 진행하세요.", "warn");
      return;
    }
    try {
      const answer = decodeSignalPayload(remoteAnswerCode);
      p2p.state = "connecting";
      p2p.statusText = "P2P 직접 연결 시도 중...";
      emitP2p();
      await p2p.pc.setRemoteDescription(answer);
    } catch (err) {
      UI.showToast(`응답 코드 오류: ${err.message}`, "error");
    }
  }

  function p2pSendChat(text) {
    if (!p2p.dc || p2p.dc.readyState !== "open") {
      UI.showToast("먼저 P2P 연결을 완료하세요.", "warn");
      return false;
    }
    const nick = App.storage.get(App.STORAGE_KEYS.lanName, "") || "나";
    p2p.dc.send(JSON.stringify({ type: "chat", from: nick, text }));
    p2p.chatLog.push({ from: nick, text, mine: true });
    emitP2p();
    return true;
  }

  async function p2pSendFiles(fileList) {
    if (!p2p.dc || p2p.dc.readyState !== "open") {
      UI.showToast("먼저 P2P 직접 연결을 완료하세요.", "warn");
      return;
    }
    const nick = App.storage.get(App.STORAGE_KEYS.lanName, "") || "상대방";
    for (const file of Array.from(fileList || [])) {
      if (file.size > P2P_MAX_FILE_BYTES) {
        UI.showToast(
          `'${file.name}'은(는) P2P 최대 1GB 제한을 초과합니다.`,
          "warn",
        );
        continue;
      }
      const transferId = `p2p_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`;
      const totalChunks = Math.max(1, Math.ceil(file.size / P2P_CHUNK_SIZE));
      const record = {
        id: transferId,
        name: file.name,
        size: file.size,
        sent: 0,
        totalChunks,
        done: false,
      };
      p2p.sendTransfers.set(transferId, record);
      emitP2p();

      p2p.dc.send(
        JSON.stringify({
          type: "file_offer",
          transferId,
          name: file.name,
          size: file.size,
          mime: file.type || "application/octet-stream",
          totalChunks,
          from: nick,
        }),
      );

      // Stream 1 chunk at a time via file.slice() for smooth up-to-1GB P2P transfers
      for (let i = 0; i < totalChunks; i += 1) {
        if (!p2p.dc || p2p.dc.readyState !== "open") break;
        while (p2p.dc.bufferedAmount > 512 * 1024) {
          await new Promise((r) => setTimeout(r, 15));
          if (!p2p.dc || p2p.dc.readyState !== "open") break;
        }
        const start = i * P2P_CHUNK_SIZE;
        const slice = await file
          .slice(start, Math.min(file.size, start + P2P_CHUNK_SIZE))
          .arrayBuffer();
        p2p.dc.send(
          JSON.stringify({
            type: "file_chunk",
            transferId,
            index: i,
            data: arrayBufferToBase64(slice),
          }),
        );
        record.sent = i + 1;
        if (i % 8 === 0 || i === totalChunks - 1) emitP2p();
      }
      if (p2p.dc && p2p.dc.readyState === "open") {
        p2p.dc.send(JSON.stringify({ type: "file_done", transferId }));
        record.done = true;
        emitP2p();
        UI.showToast(`P2P 파일 전송 완료: ${file.name}`, "success");
      }
    }
  }

  /* ---- Environment Guide HTML (Local PC IP vs GitHub Pages Cloud/P2P) ---- */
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
            <li>호스트 PC에서 <code>GoodETC_Launcher.exe</code> 또는 <code>python game/server.py --host 0.0.0.0 --port 7000</code>을 실행합니다.</li>
            <li>Windows 방화벽에서 <strong>TCP 7000</strong> 포트를 허용합니다(게임 런처 탭에서 <code>.bat</code> 원클릭 생성 가능).</li>
            <li>참여자는 브라우저 주소창에 <code>http://&lt;호스트PC IP&gt;:7000/</code>을 입력하거나, 아래 호스트 IP·포트(<code>7000</code>)를 입력하고 <strong>허브 연결</strong>을 누르면 터널 없이 바로 연결됩니다.</li>
          </ol>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:2px;">
            <button type="button" class="btn btn-sm" data-copy-cmd="python game/server.py --host 0.0.0.0 --port 7000">${Icons.svg("copy", "svg-ic-sm")} 서버 실행 명령 복사</button>
            <button type="button" class="btn btn-sm" data-goto-game-fw>${Icons.svg("shield", "svg-ic-sm")} 방화벽 설정 열기</button>
          </div>
        </div>

        <div class="env-guide-card ${isPagesMode ? "is-current" : ""}">
          <h4>
            <span>2) GitHub Pages (파이썬·EXE 없이 온라인)</span>
            ${isPagesMode ? '<span class="badge badge-info">현재 환경</span>' : '<span class="badge">인터넷 · 원격 공유</span>'}
          </h4>
          <ol>
            <li><strong>기본 클라우드 서버 자동 연결</strong>: <code>good-etc-hub.onrender.com</code>이 기본값으로 설정되어 있어, 내 PC에서 파이썬·EXE를 켜지 않고 바로 <strong>허브 연결</strong>을 누르면 멀티 게임 7종과 Share&Drop을 이용할 수 있습니다. (무료 서버 절전 시 첫 연결 20~40초 소요, 다른 서버 사용 시 위 주소칸 수정 후 <strong>기본값 저장</strong>)</li>
            <li><strong>서버 없는 P2P 직접 연결 (최대 1GB)</strong>: 서버를 거치지 않고 브라우저끼리 직접 파일공유·채팅하려면 아래 <strong>P2P 파일공유 열기</strong>를 누르세요.</li>
            <li><strong>내 PC 서버 외부 공개 대안</strong>: <code>ssh -R 80:localhost:7000 nokey@localhost.run</code> 또는 개인 Render Blueprint(<code>render.yaml</code>)로 별도 서버를 띄워 주소만 바꿔 쓸 수 있습니다.</li>
          </ol>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:2px;">
            <button type="button" class="btn btn-sm btn-primary" data-open-p2p>${Icons.svg("share2", "svg-ic-sm")} 서버 없는 P2P 파일공유 열기</button>
            <button type="button" class="btn btn-sm" data-copy-cmd="ssh -R 80:localhost:7000 nokey@localhost.run">${Icons.svg("copy", "svg-ic-sm")} SSH 터널 명령 복사</button>
            <button type="button" class="btn btn-sm" data-copy-cmd="cloudflared tunnel --url http://localhost:7000">${Icons.svg("copy", "svg-ic-sm")} Cloudflare 명령 복사</button>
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
    container.querySelectorAll("[data-open-p2p]").forEach((btn) => {
      btn.onclick = () => UI.openTool("lanDrop", { dropMode: "p2p" });
    });
  }

  /* ---- Tool 1: 통합 입장 센터 (LAN / Cloud Entry Center) ---- */
  UI.registerTool({
    id: "lanCenter",
    title: "통합 입장 센터",
    shortTitle: "통합 입장 센터",
    subtitle:
      "로컬 PC IP · 무료 클라우드(Render) · 서버 없는 P2P 환경별 멀티 게임·파일공유 허브",
    group: "network",
    icon: "wifi",
    keywords: [
      "lan",
      "hub",
      "cloud",
      "render",
      "p2p",
      "통합",
      "입장",
      "멀티",
      "공유",
    ],
    mount(root, { buildToolHeader, wireToolHeader }) {
      const env = App.detectAppEnvironment();
      const params = App.gameLauncherParams();
      const savedCloud = App.getCloudHubHost();
      const initName =
        App.storage.get(App.STORAGE_KEYS.lanName, "") || "Player";
      const initHost =
        params.get("lanHost") ||
        (env.needsWss ? savedCloud : env.defaultHost || "127.0.0.1");
      const initPort =
        params.get("lanPort") ||
        (env.needsWss ? "443" : env.defaultPort || "7000");

      root.innerHTML = `
        ${buildToolHeader(this, {
          extraActionsHtml: `
            <button type="button" class="btn btn-sm" id="btn-lan-goto-p2p">${Icons.svg("bolt", "svg-ic-sm")} 서버 없는 P2P</button>
            <button type="button" class="btn btn-sm" id="btn-lan-goto-drop">${Icons.svg("share2", "svg-ic-sm")} Share&Drop</button>
          `,
          helpHtml:
            "<div><strong>자동 분기</strong>: 로컬 PC IP·단일 EXE에서는 내 PC 서버(7000)로 자동 연결되며, GitHub Pages에서는 저장한 클라우드(Render) 주소로 연결하거나 <strong>서버 없는 P2P</strong>로 바로 파일공유·채팅을 쓸 수 있습니다.</div>",
        })}

        <div class="stat-strip">
          <span class="badge ${env.badgeClass}">현재 접속 경로: ${App.escapeHtml(env.label)}</span>
          <span class="badge" id="lan-conn-badge">허브 미연결</span>
          ${
            env.needsWss
              ? `<span class="badge badge-ok">기본 클라우드: ${App.escapeHtml(savedCloud)} (수정 가능)</span>`
              : '<span class="badge badge-ok">로컬/사내망 ws:// 직접 연결 가능</span>'
          }
        </div>

        <div class="pane-box">
          <div class="pane-head">
            <strong>허브 서버 연결 설정</strong>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="btn btn-sm btn-primary" id="btn-lan-connect">허브 연결</button>
              <button type="button" class="btn btn-sm" id="btn-lan-wake">${Icons.svg("activity", "svg-ic-sm")} 서버 확인·깨우기</button>
              <button type="button" class="btn btn-sm" id="btn-lan-save-cloud">${Icons.svg("cloud", "svg-ic-sm")} 기본값 저장</button>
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
              <label class="setting-label"><span>호스트 IP 또는 클라우드 도메인 (필요 시 직접 수정)</span></label>
              <input id="lan-host" class="field is-mono" value="${App.escapeHtml(initHost)}" placeholder="${env.needsWss ? "good-etc-hub.onrender.com" : "예: 192.168.1.50 또는 127.0.0.1"}" />
            </div>
          </div>
          <div class="form-grid-2">
            <div>
              <label class="setting-label"><span>포트 (로컬 7000, 클라우드/HTTPS는 443)</span></label>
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

        <details class="details-card">
          <summary>접속 방법 안내 (로컬 PC IP · GitHub Pages 클라우드 · 서버 없는 P2P) — 필요할 때만 펼쳐보기</summary>
          ${renderEnvironmentGuideHtml(env)}
        </details>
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
        connBadge.className = `badge ${hub.connected ? "badge-ok" : hub.connecting ? "badge-warn" : ""}`;
        connBadge.textContent = hub.statusText;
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
                const qp = new URLSearchParams();
                if (feat && feat !== "arena") qp.set("game", feat);
                qp.set("mode", "multi");
                if (feat === "fortress") qp.set("role", "client");
                qp.set("room", rid);
                if (ep.host) qp.set("host", ep.host);
                if (ep.port) qp.set("port", ep.port);
                if (ep.isSecure) {
                  qp.set(
                    "server",
                    `wss://${ep.host}${ep.port === "443" ? "" : `:${ep.port}`}`,
                  );
                }
                qp.set("auto", "1");
                const url = `${base}index.html?${qp.toString()}`;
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

      root.querySelector("#btn-lan-wake").onclick = async () => {
        const raw = hostEl.value.trim();
        if (!raw) {
          UI.showToast("확인할 서버 주소를 먼저 입력하세요.", "warn");
          return;
        }
        const ep = App.parseNetworkEndpoint(raw, portEl.value, {
          path: "/hub",
        });
        hub.connecting = true;
        hub.statusText = `서버 상태 확인 중... (${ep.display})`;
        render();
        const res = await App.wakeCloudServer(ep);
        hub.connecting = false;
        if (res.ok) {
          hub.statusText = `서버 온라인 (${res.elapsedMs}ms · 방 ${res.rooms}개)`;
          UI.showToast(
            `서버 응답 정상 (${res.elapsedMs}ms)! 이제 '허브 연결'을 누르세요.`,
            "success",
          );
        } else {
          hub.statusText = `서버 미응답 (${res.error})`;
          UI.showToast(`서버 확인 실패: ${res.error}`, "warn");
        }
        render();
      };

      root.querySelector("#btn-lan-save-cloud").onclick = () => {
        const saved = App.setCloudHubHost(hostEl.value);
        if (saved) {
          UI.showToast(
            `클라우드 기본 주소를 저장했습니다: ${saved} (게임 아케이드에도 자동 적용)`,
            "success",
            3600,
          );
        } else {
          UI.showToast("저장된 클라우드 기본 주소를 비웠습니다.", "info");
        }
      };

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
        UI.openTool("lanDrop", { dropMode: "hub" });
      root.querySelector("#btn-lan-goto-p2p").onclick = () =>
        UI.openTool("lanDrop", { dropMode: "p2p" });
      hostEl.addEventListener("input", updateShare);
      portEl.addEventListener("input", updateShare);

      root._lanSetHost = (ip) => {
        hostEl.value = String(ip || "").trim();
        updateShare();
        UI.flashElement(hostEl);
      };

      hub.listeners.add(render);
      updateShare();
      render();

      if (window.GoodEtcContextMenu && !root._lanCtxWired) {
        root._lanCtxWired = true;
        window.GoodEtcContextMenu.register({
          id: "lan-room-card-menu",
          priority: 75,
          selector: ".lan-room-card",
          build({ matchedEl }) {
            const joinBtn = matchedEl.querySelector("[data-room-join]");
            const copyBtn = matchedEl.querySelector("[data-room-copy]");
            if (!joinBtn && !copyBtn) return null;
            return {
              anchor: matchedEl,
              items: [
                ...(joinBtn
                  ? [
                      {
                        icon: "play",
                        label: "이 방으로 바로 입장",
                        magic: true,
                        run: () => joinBtn.click(),
                      },
                    ]
                  : []),
                ...(copyBtn
                  ? [
                      {
                        icon: "copy",
                        label: "초대 링크 복사",
                        run: () => copyBtn.click(),
                      },
                    ]
                  : []),
              ],
            };
          },
        });

        window.GoodEtcContextMenu.register({
          id: "lan-transfer-row-menu",
          priority: 75,
          selector: ".transfer-row",
          build({ matchedEl }) {
            const dlLink = matchedEl.querySelector("a[download]");
            const rmBtn = matchedEl.querySelector(
              "[data-recv-del], [data-p2p-recv-del]",
            );
            const nameText =
              matchedEl.querySelector("strong")?.textContent?.trim() || "";
            if (!dlLink && !rmBtn && !nameText) return null;
            return {
              anchor: matchedEl,
              items: [
                ...(dlLink
                  ? [
                      {
                        icon: "download",
                        label: "파일 다운로드",
                        magic: true,
                        run: () => dlLink.click(),
                      },
                    ]
                  : []),
                ...(nameText
                  ? [
                      {
                        icon: "copy",
                        label: "파일명 복사",
                        run: async () => {
                          await App.copyText(nameText);
                          UI.showToast("파일명을 복사했습니다.", "success");
                        },
                      },
                    ]
                  : []),
                ...(rmBtn
                  ? [
                      { type: "separator" },
                      {
                        icon: "trash",
                        label: "임시 메모리에서 제거",
                        danger: true,
                        run: () => rmBtn.click(),
                      },
                    ]
                  : []),
              ],
            };
          },
        });
      }
    },
    onActivate(section, opts) {
      if (opts && typeof opts.host === "string" && section._lanSetHost) {
        section._lanSetHost(opts.host);
      }
    },
  });

  /* ---- Tool 2: Share&Drop (Hub Mode + Serverless WebRTC P2P Mode) ---- */
  let switchDropModeFn = null;

  UI.registerTool({
    id: "lanDrop",
    title: "Share&Drop 파일공유",
    shortTitle: "Share&Drop",
    subtitle:
      "허브 방(로컬 1GB · 클라우드 200MB) 또는 서버 없는 P2P(최대 1GB) 스트리밍 파일 전송·채팅",
    group: "network",
    icon: "share2",
    keywords: [
      "drop",
      "share",
      "file",
      "p2p",
      "webrtc",
      "파일",
      "공유",
      "전송",
    ],
    onActivate(_section, opts) {
      if (opts && opts.dropMode && typeof switchDropModeFn === "function") {
        switchDropModeFn(opts.dropMode);
      }
    },
    mount(root, { buildToolHeader, wireToolHeader }) {
      const env = App.detectAppEnvironment();
      const lastRoom = App.storage.get(App.STORAGE_KEYS.lanLastRoom, "");
      const defaultMode = env.needsWss && !hub.connected ? "p2p" : "hub";

      root.innerHTML = `
        ${buildToolHeader(this, {
          extraActionsHtml: `<button type="button" class="btn btn-sm" id="btn-drop-goto-center">${Icons.svg("wifi", "svg-ic-sm")} 통합 입장 센터</button>`,
          helpHtml:
            "<div><strong>두 가지 모드</strong>: ① <strong>허브 방 모드</strong>는 로컬 PC IP·EXE·클라우드 서버에서 여러 명이 방으로 모여 전송합니다. ② <strong>서버 없는 P2P (WebRTC)</strong>는 서버/EXE 없이 GitHub.io에서도 초대·응답 코드 교환만으로 브라우저끼리 직접 대용량 파일·채팅을 주고받습니다.</div>",
        })}

        <div class="pill-tabs" id="drop-mode-tabs">
          <button type="button" class="pill-tab ${defaultMode === "hub" ? "is-active" : ""}" data-drop-mode="hub">${Icons.svg("wifi", "svg-ic-sm")} 허브 방 모드 (로컬 · 클라우드)</button>
          <button type="button" class="pill-tab ${defaultMode === "p2p" ? "is-active" : ""}" data-drop-mode="p2p">${Icons.svg("bolt", "svg-ic-sm")} 서버 없는 P2P 직접 연결 (WebRTC)</button>
        </div>

        <!-- Mode A: Hub Room Share&Drop -->
        <div id="drop-pane-hub" class="${defaultMode === "hub" ? "" : "hidden"}" style="display:flex;flex-direction:column;gap:14px;flex:1;">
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
              <div class="pane-head"><strong>파일 드롭존 (<span id="drop-zone-limit-label">로컬 LAN · 최대 1GB</span>)</strong></div>
              <div id="drop-zone" class="drop-zone-box is-disabled">
                <div style="margin-bottom:6px;">${Icons.svg("upload", "svg-ic-lg")}</div>
                <strong>여기에 파일을 끌어다 놓거나 클릭해 선택하세요</strong>
                <div style="font-size:0.78rem;color:var(--text-3);margin-top:4px;">같은 Share&Drop 방에 있는 모든 참여자에게 실시간 전송</div>
              </div>
              <input type="file" id="drop-file-input" multiple class="hidden" />
              <div class="pane-head"><strong>보낸 파일</strong></div>
              <div id="drop-send-list" style="display:flex;flex-direction:column;gap:6px;"></div>
              <div class="pane-head">
                <strong>받은 파일</strong>
                <div style="display:flex;align-items:center;gap:6px;">
                  <span class="badge" id="drop-recv-ram">임시 메모리 0 B</span>
                  <button type="button" class="btn btn-sm btn-ghost" id="btn-drop-clear-recv">목록 비우기</button>
                </div>
              </div>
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
        </div>

        <!-- Mode B: Serverless WebRTC P2P Direct Mode (Guided Role Wizard) -->
        <div id="drop-pane-p2p" class="${defaultMode === "p2p" ? "" : "hidden"}" style="display:flex;flex-direction:column;gap:14px;flex:1;">
          <div class="stat-strip">
            <span class="badge badge-info">서버 · 파이썬 · EXE 불필요</span>
            <span class="badge" id="p2p-status-badge">대기 중</span>
          </div>

          <!-- Connected Compact Banner (auto-replaces wizard when connected) -->
          <div id="p2p-connected-bar" class="p2p-connected-bar hidden">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span class="badge badge-ok">연결 완료</span>
              <strong>상대방과 P2P 직통 연결되었습니다! 아래에서 바로 파일 전송과 채팅을 시작하세요.</strong>
            </div>
            <button type="button" class="btn btn-sm btn-danger" id="btn-p2p-close-bar">연결 끊기</button>
          </div>

          <!-- Role-Split Guided Connection Wizard -->
          <div id="p2p-wizard" class="pane-box">
            <div class="pane-head">
              <strong>1단계: 먼저 내 역할을 선택하세요</strong>
              <button type="button" class="btn btn-sm btn-ghost" id="btn-p2p-reset">처음부터 다시</button>
            </div>
            <div class="p2p-role-grid">
              <button type="button" class="p2p-role-card is-active" data-p2p-role="host">
                <strong>${Icons.svg("rocket", "svg-ic-sm")} 방장 (초대 만들기)</strong>
                <small>내가 먼저 초대 코드를 만들고, 상대방이 보내준 응답 코드를 입력해 연결합니다.</small>
              </button>
              <button type="button" class="p2p-role-card" data-p2p-role="guest">
                <strong>${Icons.svg("users", "svg-ic-sm")} 참여자 (초대 코드 받음)</strong>
                <small>방장에게 받은 초대 코드를 붙여넣고, 생성된 응답 코드를 방장에게 보내 연결합니다.</small>
              </button>
            </div>

            <!-- Host Flow (Only visible when Host is selected) -->
            <div id="p2p-flow-host" class="p2p-steps">
              <div class="p2p-step-card is-current" id="p2p-host-step1">
                <div class="p2p-step-head">
                  <span class="p2p-step-num">1</span>
                  <strong>초대 코드 만들어 상대방에게 보내기</strong>
                </div>
                <p class="p2p-step-desc">아래 버튼을 눌러 초대 코드를 생성한 뒤, 복사해서 카톡·메신저로 참여자에게 보내주세요.</p>
                <div style="display:flex;gap:6px;flex-wrap:wrap;">
                  <button type="button" class="btn btn-primary" id="btn-p2p-offer">초대 코드 만들기</button>
                  <button type="button" class="btn" id="btn-p2p-copy-offer" disabled>${Icons.svg("copy", "svg-ic-sm")} 초대 코드 복사</button>
                </div>
                <textarea id="p2p-host-offer-code" class="field is-mono" style="min-height:66px;font-size:0.74rem;" readonly placeholder="'초대 코드 만들기'를 누르면 여기에 코드가 생성됩니다."></textarea>
              </div>

              <div class="p2p-step-card is-muted" id="p2p-host-step2">
                <div class="p2p-step-head">
                  <span class="p2p-step-num">2</span>
                  <strong>참여자의 '응답 코드' 붙여넣고 연결 완료</strong>
                </div>
                <p class="p2p-step-desc">참여자가 보내준 응답 코드를 아래 칸에 붙여넣고 버튼을 누르면 즉시 연결됩니다.</p>
                <textarea id="p2p-host-answer-in" class="field is-mono" style="min-height:66px;font-size:0.74rem;" placeholder="참여자에게 받은 응답 코드를 여기에 붙여넣으세요."></textarea>
                <div>
                  <button type="button" class="btn btn-primary" id="btn-p2p-complete">연결 완료하기</button>
                </div>
              </div>
            </div>

            <!-- Guest Flow (Only visible when Guest is selected) -->
            <div id="p2p-flow-guest" class="p2p-steps hidden">
              <div class="p2p-step-card is-current" id="p2p-guest-step1">
                <div class="p2p-step-head">
                  <span class="p2p-step-num">1</span>
                  <strong>방장의 '초대 코드' 붙여넣기</strong>
                </div>
                <p class="p2p-step-desc">방장이 보내준 초대 코드를 아래 칸에 붙여넣고 '응답 코드 만들기'를 누르세요.</p>
                <textarea id="p2p-guest-offer-in" class="field is-mono" style="min-height:66px;font-size:0.74rem;" placeholder="방장에게 받은 초대 코드를 여기에 붙여넣으세요."></textarea>
                <div>
                  <button type="button" class="btn btn-primary" id="btn-p2p-answer">응답 코드 만들기</button>
                </div>
              </div>

              <div class="p2p-step-card is-muted" id="p2p-guest-step2">
                <div class="p2p-step-head">
                  <span class="p2p-step-num">2</span>
                  <strong>생성된 '응답 코드'를 방장에게 보내기</strong>
                </div>
                <p class="p2p-step-desc">아래 응답 코드를 복사해 방장에게 보내세요. 방장이 적용하면 자동으로 연결됩니다!</p>
                <div style="display:flex;gap:6px;flex-wrap:wrap;">
                  <button type="button" class="btn btn-primary" id="btn-p2p-copy-answer" disabled>${Icons.svg("copy", "svg-ic-sm")} 응답 코드 복사</button>
                </div>
                <textarea id="p2p-guest-answer-code" class="field is-mono" style="min-height:66px;font-size:0.74rem;" readonly placeholder="1단계 완료 후 여기에 응답 코드가 생성됩니다."></textarea>
              </div>
            </div>
          </div>

          <div class="split-pane">
            <div class="pane-box">
              <div class="pane-head"><strong>P2P 직통 파일 드롭존 (최대 1GB · 서버 트래픽 0MB)</strong></div>
              <div id="p2p-drop-zone" class="drop-zone-box is-disabled">
                <div style="margin-bottom:6px;">${Icons.svg("upload", "svg-ic-lg")}</div>
                <strong>P2P 연결 완료 후 파일을 끌어다 놓거나 클릭하세요</strong>
                <div style="font-size:0.78rem;color:var(--text-3);margin-top:4px;">중계 서버를 거치지 않고 브라우저끼리 암호화 직접 전송</div>
              </div>
              <input type="file" id="p2p-file-input" multiple class="hidden" />
              <div class="pane-head"><strong>보낸 파일</strong></div>
              <div id="p2p-send-list" style="display:flex;flex-direction:column;gap:6px;"></div>
              <div class="pane-head">
                <strong>받은 파일</strong>
                <div style="display:flex;align-items:center;gap:6px;">
                  <span class="badge" id="p2p-recv-ram">임시 메모리 0 B</span>
                  <button type="button" class="btn btn-sm btn-ghost" id="btn-p2p-clear-recv">목록 비우기</button>
                </div>
              </div>
              <div id="p2p-recv-list" style="display:flex;flex-direction:column;gap:6px;"></div>
            </div>

            <div class="pane-box">
              <div class="pane-head"><strong>P2P 직통 채팅</strong></div>
              <div id="p2p-chat-feed" class="chat-feed"></div>
              <div style="display:flex;gap:6px;">
                <input id="p2p-chat-input" class="field" placeholder="메시지 입력 후 Enter" />
                <button type="button" class="btn btn-primary" id="btn-p2p-chat-send">전송</button>
              </div>
            </div>
          </div>
        </div>
      `;
      wireToolHeader(root);

      const paneHub = root.querySelector("#drop-pane-hub");
      const paneP2p = root.querySelector("#drop-pane-p2p");
      switchDropModeFn = (mode) => {
        const isP2p = mode === "p2p";
        paneHub.classList.toggle("hidden", isP2p);
        paneP2p.classList.toggle("hidden", !isP2p);
        root.querySelectorAll("[data-drop-mode]").forEach((b) => {
          b.classList.toggle(
            "is-active",
            b.dataset.dropMode === (isP2p ? "p2p" : "hub"),
          );
        });
      };
      root.querySelectorAll("[data-drop-mode]").forEach((btn) => {
        btn.onclick = () => switchDropModeFn(btn.dataset.dropMode);
      });

      /* ---- Wire Hub Share&Drop ---- */
      const hubBadge = root.querySelector("#drop-hub-badge");
      const roomBadge = root.querySelector("#drop-room-badge");
      const dropZone = root.querySelector("#drop-zone");
      const fileInput = root.querySelector("#drop-file-input");
      const sendList = root.querySelector("#drop-send-list");
      const recvList = root.querySelector("#drop-recv-list");
      const chatFeed = root.querySelector("#drop-chat-feed");
      const chatInput = root.querySelector("#drop-chat-input");

      const renderTransferRows = (listEl, items, isRecv, onRemove) => {
        listEl.innerHTML = items.length
          ? items
              .map((t) => {
                const count = isRecv ? t.received : t.sent;
                const pct = Math.round(
                  (count / Math.max(1, t.totalChunks)) * 100,
                );
                return `
              <div class="transfer-row">
                <div style="flex:1;min-width:0;">
                  <strong>${App.escapeHtml(t.name)}</strong> <small>(${App.formatBytes(t.size)}${isRecv && t.from ? ` · ${App.escapeHtml(t.from)}` : ""})</small>
                  <div class="progress-mini"><span style="width:${pct}%"></span></div>
                </div>
                <div style="display:flex;align-items:center;gap:5px;flex:0 0 auto;">
                  ${
                    isRecv && t.done && t.blobUrl
                      ? `<a class="btn btn-sm btn-primary" href="${t.blobUrl}" download="${App.escapeHtml(t.name)}">다운로드</a>`
                      : `<span class="badge ${t.done ? "badge-ok" : "badge-info"}">${t.done ? "완료" : `${pct}%`}</span>`
                  }
                  ${
                    isRecv
                      ? `<button type="button" class="btn btn-sm btn-icon btn-ghost" data-rm-tr="${App.escapeHtml(t.id)}" title="임시 메모리에서 삭제" aria-label="임시 메모리에서 삭제">${Icons.svg("x", "svg-ic-sm")}</button>`
                      : ""
                  }
                </div>
              </div>
            `;
              })
              .join("")
          : `<div class="badge">${isRecv ? "받은 파일 없음" : "보낸 파일 없음"}</div>`;

        if (isRecv && typeof onRemove === "function") {
          listEl.querySelectorAll("[data-rm-tr]").forEach((btn) => {
            btn.onclick = () => onRemove(btn.dataset.rmTr);
          });
        }
      };

      const renderChatFeed = (feedEl, log) => {
        feedEl.innerHTML = log.length
          ? log
              .map((m) =>
                m.system
                  ? `<div class="chat-msg is-system"><div class="chat-bubble">${App.escapeHtml(m.text)}</div></div>`
                  : `<div class="chat-msg ${m.mine ? "is-user" : ""}"><small style="color:var(--text-3);margin:0 4px 2px;">${App.escapeHtml(m.from)}</small><div class="chat-bubble">${App.escapeHtml(m.text)}</div></div>`,
              )
              .join("")
          : `<div class="todo-empty">연결 후 대화를 시작하세요.</div>`;
        feedEl.scrollTop = feedEl.scrollHeight;
      };

      const renderHubDrop = () => {
        const limit = getHubFileLimit();
        const limitLabel = root.querySelector("#drop-zone-limit-label");
        if (limitLabel) limitLabel.textContent = limit.label;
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
        const hubRecvRam = root.querySelector("#drop-recv-ram");
        if (hubRecvRam) {
          const st = getRecvCacheStats(hub.recvTransfers);
          hubRecvRam.textContent = st.count
            ? `임시 보관 ${st.count}건 · ${App.formatBytes(st.bytes)}`
            : "임시 메모리 0 B";
        }
        renderTransferRows(
          sendList,
          Array.from(hub.sendTransfers.values()).reverse(),
          false,
        );
        renderTransferRows(
          recvList,
          Array.from(hub.recvTransfers.values()).reverse(),
          true,
          (id) => {
            const tr = hub.recvTransfers.get(id);
            if (!tr) return;
            revokeTransferBlob(tr);
            hub.recvTransfers.delete(id);
            emitHub();
            UI.showToast(`'${tr.name}' 임시 메모리를 해제했습니다.`, "info");
          },
        );
        renderChatFeed(chatFeed, hub.chatLog);
      };

      root.querySelector("#btn-drop-clear-recv").onclick = () => {
        const n = clearRecvMap(hub.recvTransfers);
        emitHub();
        UI.showToast(
          n
            ? `받은 임시 파일 ${n}건의 메모리를 비웠습니다.`
            : "비울 임시 파일이 없습니다.",
          "info",
        );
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
        hubSend({
          type: "chat_message",
          message: text,
          chatId: `chat_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`,
          sentAt: Date.now(),
        });
        chatInput.value = "";
      };
      root.querySelector("#btn-drop-chat-send").onclick = sendChat;
      chatInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          sendChat();
        }
      });

      /* ---- Wire Serverless WebRTC P2P (Role-Split Guided Wizard) ---- */
      const p2pBadge = root.querySelector("#p2p-status-badge");
      const p2pWizard = root.querySelector("#p2p-wizard");
      const p2pConnectedBar = root.querySelector("#p2p-connected-bar");
      const flowHost = root.querySelector("#p2p-flow-host");
      const flowGuest = root.querySelector("#p2p-flow-guest");
      const hostStep1 = root.querySelector("#p2p-host-step1");
      const hostStep2 = root.querySelector("#p2p-host-step2");
      const guestStep1 = root.querySelector("#p2p-guest-step1");
      const guestStep2 = root.querySelector("#p2p-guest-step2");
      const hostOfferCode = root.querySelector("#p2p-host-offer-code");
      const hostAnswerIn = root.querySelector("#p2p-host-answer-in");
      const guestOfferIn = root.querySelector("#p2p-guest-offer-in");
      const guestAnswerCode = root.querySelector("#p2p-guest-answer-code");
      const copyOfferBtn = root.querySelector("#btn-p2p-copy-offer");
      const copyAnswerBtn = root.querySelector("#btn-p2p-copy-answer");
      const p2pDropZone = root.querySelector("#p2p-drop-zone");
      const p2pFileInput = root.querySelector("#p2p-file-input");
      const p2pSendList = root.querySelector("#p2p-send-list");
      const p2pRecvList = root.querySelector("#p2p-recv-list");
      const p2pChatFeed = root.querySelector("#p2p-chat-feed");
      const p2pChatInput = root.querySelector("#p2p-chat-input");
      let selectedUiRole = "host";

      const setUiRole = (role) => {
        selectedUiRole = role === "guest" ? "guest" : "host";
        root.querySelectorAll("[data-p2p-role]").forEach((btn) => {
          btn.classList.toggle(
            "is-active",
            btn.dataset.p2pRole === selectedUiRole,
          );
        });
        flowHost.classList.toggle("hidden", selectedUiRole !== "host");
        flowGuest.classList.toggle("hidden", selectedUiRole !== "guest");
      };

      root.querySelectorAll("[data-p2p-role]").forEach((btn) => {
        btn.onclick = () => setUiRole(btn.dataset.p2pRole);
      });

      const renderP2p = () => {
        const isOpen = p2p.state === "open";
        p2pBadge.className = `badge ${isOpen ? "badge-ok" : p2p.state === "idle" ? "" : "badge-warn"}`;
        p2pBadge.textContent = p2p.statusText;
        p2pWizard.classList.toggle("hidden", isOpen);
        p2pConnectedBar.classList.toggle("hidden", !isOpen);

        const hasHostOffer = p2p.role === "host" && Boolean(p2p.localCode);
        hostOfferCode.value = hasHostOffer ? p2p.localCode : "";
        copyOfferBtn.disabled = !hasHostOffer;
        hostStep1.classList.toggle("is-done", hasHostOffer);
        hostStep1.classList.toggle("is-current", !hasHostOffer);
        hostStep2.classList.toggle("is-current", hasHostOffer);
        hostStep2.classList.toggle("is-muted", !hasHostOffer);

        const hasGuestAnswer = p2p.role === "guest" && Boolean(p2p.localCode);
        guestAnswerCode.value = hasGuestAnswer ? p2p.localCode : "";
        copyAnswerBtn.disabled = !hasGuestAnswer;
        guestStep1.classList.toggle("is-done", hasGuestAnswer);
        guestStep1.classList.toggle("is-current", !hasGuestAnswer);
        guestStep2.classList.toggle("is-current", hasGuestAnswer);
        guestStep2.classList.toggle("is-muted", !hasGuestAnswer);

        const p2pRecvRam = root.querySelector("#p2p-recv-ram");
        if (p2pRecvRam) {
          const st = getRecvCacheStats(p2p.recvTransfers);
          p2pRecvRam.textContent = st.count
            ? `임시 보관 ${st.count}건 · ${App.formatBytes(st.bytes)}`
            : "임시 메모리 0 B";
        }
        p2pDropZone.classList.toggle("is-disabled", !isOpen);
        renderTransferRows(
          p2pSendList,
          Array.from(p2p.sendTransfers.values()).reverse(),
          false,
        );
        renderTransferRows(
          p2pRecvList,
          Array.from(p2p.recvTransfers.values()).reverse(),
          true,
          (id) => {
            const tr = p2p.recvTransfers.get(id);
            if (!tr) return;
            revokeTransferBlob(tr);
            p2p.recvTransfers.delete(id);
            emitP2p();
            UI.showToast(`'${tr.name}' 임시 메모리를 해제했습니다.`, "info");
          },
        );
        renderChatFeed(p2pChatFeed, p2p.chatLog);
      };

      root.querySelector("#btn-p2p-clear-recv").onclick = () => {
        const n = clearRecvMap(p2p.recvTransfers);
        emitP2p();
        UI.showToast(
          n
            ? `받은 임시 파일 ${n}건의 메모리를 비웠습니다.`
            : "비울 임시 파일이 없습니다.",
          "info",
        );
      };

      root.querySelector("#btn-p2p-offer").onclick = () => {
        setUiRole("host");
        p2pCreateOffer();
      };
      copyOfferBtn.onclick = async () => {
        if (!hostOfferCode.value) return;
        await App.copyText(hostOfferCode.value);
        UI.showToast(
          "초대 코드를 복사했습니다! 카톡/메신저로 참여자에게 보내세요.",
          "success",
          3200,
        );
        hostAnswerIn.focus();
      };
      root.querySelector("#btn-p2p-complete").onclick = () => {
        if (!hostAnswerIn.value.trim()) {
          UI.showToast(
            "참여자에게 받은 응답 코드를 먼저 붙여넣으세요.",
            "warn",
          );
          hostAnswerIn.focus();
          return;
        }
        p2pCompleteWithAnswer(hostAnswerIn.value);
      };

      root.querySelector("#btn-p2p-answer").onclick = () => {
        setUiRole("guest");
        if (!guestOfferIn.value.trim()) {
          UI.showToast("방장에게 받은 초대 코드를 먼저 붙여넣으세요.", "warn");
          guestOfferIn.focus();
          return;
        }
        p2pAcceptOffer(guestOfferIn.value);
      };
      copyAnswerBtn.onclick = async () => {
        if (!guestAnswerCode.value) return;
        await App.copyText(guestAnswerCode.value);
        UI.showToast(
          "응답 코드를 복사했습니다! 방장에게 보내면 자동으로 연결됩니다.",
          "success",
          3200,
        );
      };

      const resetWizard = () => {
        hostAnswerIn.value = "";
        guestOfferIn.value = "";
        closeP2p(false);
      };
      root.querySelector("#btn-p2p-reset").onclick = resetWizard;
      root.querySelector("#btn-p2p-close-bar").onclick = resetWizard;

      p2pDropZone.onclick = () => {
        if (p2p.state === "open") p2pFileInput.click();
      };
      p2pFileInput.onchange = (e) => {
        p2pSendFiles(e.target.files);
        p2pFileInput.value = "";
      };
      p2pDropZone.addEventListener("dragover", (e) => {
        e.preventDefault();
        p2pDropZone.classList.add("is-dragging");
      });
      p2pDropZone.addEventListener("dragleave", () =>
        p2pDropZone.classList.remove("is-dragging"),
      );
      p2pDropZone.addEventListener("drop", (e) => {
        e.preventDefault();
        p2pDropZone.classList.remove("is-dragging");
        p2pSendFiles(e.dataTransfer?.files);
      });

      const sendP2pMsg = () => {
        const text = p2pChatInput.value.trim();
        if (!text) return;
        if (p2pSendChat(text)) p2pChatInput.value = "";
      };
      root.querySelector("#btn-p2p-chat-send").onclick = sendP2pMsg;
      p2pChatInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          sendP2pMsg();
        }
      });

      hub.listeners.add(renderHubDrop);
      p2p.listeners.add(renderP2p);
      renderHubDrop();
      renderP2p();
    },
  });

  window.GoodEtcLanHub = { hub, p2p, connectHub, disconnectHub, closeP2p };
})();
