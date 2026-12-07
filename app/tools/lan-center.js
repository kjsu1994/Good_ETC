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
    return !ep.isSecure && App.isPrivateLanHost(ep.host);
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
    hostName: "",
    source: "", // ethernet-auto | local-self | cloud-auto | manual | subnet-scan
    endpoint: null,
    rooms: [],
    currentRoom: null,
    participants: [],
    sendTransfers: new Map(),
    recvTransfers: new Map(),
    chatLog: [],
    listeners: new Set(),
    manualDisconnect: false,
    reconnectAttempt: 0,
    reconnectTimer: null,
    pendingJoinRoomId: "",
    pendingJoinPin: "",
    lastJoinedDropRoomId: "",
    lastJoinedDropPin: "",
  };

  /* ---- Zero-Conf Ethernet Mesh Discovery State ---- */
  const mesh = {
    autoConnect: App.getLanAutoConnect(),
    discoveryActive: false,
    discoveryError: "",
    udpPort: 47000,
    selfNode: null,
    interfaces: [],
    peers: [],
    scannedPeers: [],
    recommendedHub: null,
    probing: false,
    scanning: false,
    scanProgress: 0,
    scanTotal: 0,
    lastUpdatedAt: 0,
    pollTimer: null,
    bootstrapped: false,
    autoConnectPromise: null,
    resolvedApiBase: "",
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

  function hasActiveTransfer() {
    for (const tr of hub.sendTransfers.values()) {
      if (!tr.done) return true;
    }
    for (const tr of hub.recvTransfers.values()) {
      if (!tr.done) return true;
    }
    return false;
  }

  function clearReconnectTimer() {
    if (hub.reconnectTimer) {
      clearTimeout(hub.reconnectTimer);
      hub.reconnectTimer = null;
    }
  }

  function getDisplayHubHost(ep) {
    if (!ep) return "";
    if (
      (ep.host === "127.0.0.1" || ep.host === "localhost") &&
      mesh.selfNode?.ip &&
      mesh.selfNode.ip !== "127.0.0.1"
    ) {
      return mesh.selfNode.ip;
    }
    return ep.host;
  }

  function syncActiveHubStorage(connected) {
    if (!hub.endpoint || !hub.endpoint.host) {
      App.setActiveLanHub(null);
      return;
    }
    const advertiseHost = getDisplayHubHost(hub.endpoint);
    const isSecure = Boolean(hub.endpoint.isSecure);
    const port = String(hub.endpoint.port || (isSecure ? "443" : "7000"));
    const omitPort =
      (isSecure && port === "443") || (!isSecure && port === "80");
    const wsOrigin = `${isSecure ? "wss" : "ws"}://${advertiseHost}${omitPort ? "" : `:${port}`}`;
    const info = {
      host: advertiseHost,
      port,
      hostName: hub.hostName || advertiseHost,
      isSecure,
      wsOrigin,
      connected: Boolean(connected),
      source: hub.source || "manual",
    };
    App.setActiveLanHub(info);
    if (connected && !isSecure) {
      App.setLastLanHub(info);
    }
  }

  function isSameNodeTarget(targetIp, targetPort, isSelfNode = false) {
    if (!hub.endpoint) return false;
    const env = App.detectAppEnvironment();
    const curPort = String(hub.endpoint.port || "7000");
    const nextPort = String(targetPort || "7000");
    if (
      isSelfNode &&
      !env.isFile &&
      env.localApiBase &&
      mesh.resolvedApiBase === env.localApiBase &&
      hub.endpoint.host === env.hostname &&
      curPort === String(env.port || (env.isHttps ? "443" : "80"))
    ) {
      return true;
    }
    if (curPort !== nextPort) return false;
    if (
      isSelfNode &&
      (hub.endpoint.host === "127.0.0.1" ||
        hub.endpoint.host === "localhost" ||
        hub.endpoint.host === targetIp)
    ) {
      return true;
    }
    return hub.endpoint.host === targetIp;
  }

  function getMergedNearbyNodes() {
    const map = new Map();
    if (mesh.selfNode) {
      const k = `${mesh.selfNode.ip}:${mesh.selfNode.port}`;
      map.set(k, Object.assign({}, mesh.selfNode, { isSelf: true }));
    }
    for (const p of mesh.peers) {
      const k = `${p.ip}:${p.port}`;
      map.set(k, Object.assign({}, p, { isSelf: false }));
    }
    for (const p of mesh.scannedPeers) {
      const k = `${p.ip}:${p.port}`;
      if (!map.has(k)) {
        map.set(k, Object.assign({}, p, { isSelf: false, viaScan: true }));
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      if ((b.rooms || 0) !== (a.rooms || 0))
        return (b.rooms || 0) - (a.rooms || 0);
      if ((b.clients || 0) !== (a.clients || 0))
        return (b.clients || 0) - (a.clients || 0);
      if (a.isSelf !== b.isSelf) return a.isSelf ? -1 : 1;
      return String(a.hostName || a.ip).localeCompare(
        String(b.hostName || b.ip),
      );
    });
  }

  async function probeHealthFast(host, port = "7000", timeoutMs = 450) {
    const cleanHost = String(host || "").trim();
    const cleanPort = String(port || "7000").trim() || "7000";
    if (!cleanHost) return null;
    const isSecure = cleanPort === "443" || !App.isPrivateLanHost(cleanHost);
    const url = `${isSecure ? "https" : "http"}://${cleanHost}${cleanPort === "443" || cleanPort === "80" ? "" : `:${cleanPort}`}/health`;
    const ctrl =
      typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await fetch(url, {
        method: "GET",
        mode: "cors",
        cache: "no-store",
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (timer) clearTimeout(timer);
      if (!res.ok) return null;
      const data = await res.json().catch(() => null);
      if (!data || data.service !== "good-etc-hub") return null;
      return {
        nodeId: data.nodeId || `scan_${cleanHost}_${cleanPort}`,
        hostName: data.hostName || cleanHost,
        ip: cleanHost,
        port: Number(data.port || cleanPort),
        startedAt: Number(data.startedAt || Date.now() / 1000),
        rooms: Number(data.rooms || 0),
        dropRooms: Number(data.dropRooms || 0),
        gameRooms: Number(data.gameRooms || 0),
        clients: Number(data.clients || 0),
        isSelf: false,
        viaScan: true,
      };
    } catch (_err) {
      if (timer) clearTimeout(timer);
      return null;
    }
  }

  function getDiscoveryApiCandidates(env) {
    if (env.needsWss) return [];
    const list = [];
    const add = (base) => {
      const clean = String(base || "").replace(/\/+$/, "");
      if (clean && !list.includes(clean)) list.push(clean);
    };
    if (mesh.resolvedApiBase) add(mesh.resolvedApiBase);
    if (env.localApiBase) add(env.localApiBase);
    add("http://127.0.0.1:7000");
    return list;
  }

  async function fetchLanDiscoveryFrom(base, triggerProbe, timeoutMs) {
    const url = `${base}${triggerProbe ? "/api/lan/probe" : "/api/lan/peers"}`;
    const ctrl =
      typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await fetch(url, {
        method: triggerProbe ? "POST" : "GET",
        mode: "cors",
        cache: "no-store",
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (timer) clearTimeout(timer);
      if (!res.ok) return null;
      const data = await res.json().catch(() => null);
      if (!data || !data.ok || !data.self) return null;
      return data;
    } catch (_err) {
      if (timer) clearTimeout(timer);
      return null;
    }
  }

  async function refreshLanPeers(triggerProbe = false) {
    const env = App.detectAppEnvironment();
    const candidates = getDiscoveryApiCandidates(env);
    if (!candidates.length) return null;
    mesh.probing = true;
    emitHub();
    try {
      for (const base of candidates) {
        const isKnown = base === mesh.resolvedApiBase;
        const data = await fetchLanDiscoveryFrom(
          base,
          triggerProbe,
          isKnown ? 3200 : 1200,
        );
        if (data) {
          mesh.resolvedApiBase = base;
          mesh.discoveryActive = Boolean(data.discoveryActive);
          mesh.discoveryError = String(data.discoveryError || "");
          mesh.udpPort = Number(data.udpPort || 47000);
          mesh.selfNode = data.self || null;
          mesh.interfaces = Array.isArray(data.interfaces)
            ? data.interfaces
            : [];
          mesh.peers = Array.isArray(data.peers) ? data.peers : [];
          mesh.recommendedHub = data.recommendedHub || null;
          mesh.lastUpdatedAt = Date.now();
          return data;
        }
      }
      mesh.resolvedApiBase = "";
      mesh.discoveryActive = false;
      return null;
    } finally {
      mesh.probing = false;
      emitHub();
    }
  }

  async function selectLocalLanInterface(ip) {
    const base =
      mesh.resolvedApiBase || App.detectAppEnvironment().localApiBase;
    if (!base) return null;
    try {
      const res = await fetch(`${base}/api/lan/interface`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ip: String(ip || "").trim() }),
      });
      if (!res.ok) return null;
      const data = await res.json().catch(() => null);
      if (data && data.ok) {
        mesh.selfNode = data.self || mesh.selfNode;
        mesh.interfaces = Array.isArray(data.interfaces)
          ? data.interfaces
          : mesh.interfaces;
        mesh.peers = Array.isArray(data.peers) ? data.peers : mesh.peers;
        mesh.recommendedHub = data.recommendedHub || mesh.recommendedHub;
        syncActiveHubStorage(hub.connected);
        emitHub();
      }
      return data;
    } catch (_err) {
      return null;
    }
  }

  async function scanEthernetSubnet(prefixRaw, portRaw = "7000") {
    const env = App.detectAppEnvironment();
    if (env.needsWss) {
      UI.showToast(
        "HTTPS 웹에서는 보안상 로컬 IP 스캔이 차단됩니다. 로컬/EXE에서 사용하세요.",
        "warn",
        3800,
      );
      return [];
    }
    const cleanPrefix = String(prefixRaw || "")
      .trim()
      .replace(/\.$/, "")
      .split(".")
      .slice(0, 3)
      .join(".");
    if (!/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(cleanPrefix)) {
      UI.showToast(
        "스캔할 대역 앞 3자리를 입력하세요 (예: 192.168.0).",
        "warn",
      );
      return [];
    }
    const port = String(portRaw || "7000").trim() || "7000";
    if (mesh.scanning) return mesh.scannedPeers;
    mesh.scanning = true;
    mesh.scanProgress = 0;
    mesh.scanTotal = 254;
    emitHub();

    const ips = [];
    for (let i = 1; i <= 254; i += 1) ips.push(`${cleanPrefix}.${i}`);
    const found = [];
    const concurrency = 36;
    let cursor = 0;

    async function worker() {
      while (cursor < ips.length) {
        const idx = cursor++;
        const ip = ips[idx];
        const hit = await probeHealthFast(ip, port, 420);
        if (hit) found.push(hit);
        mesh.scanProgress += 1;
        if (mesh.scanProgress % 18 === 0 || mesh.scanProgress === ips.length) {
          emitHub();
        }
      }
    }

    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    mesh.scanning = false;
    mesh.scannedPeers = found;
    emitHub();
    if (found.length) {
      UI.showToast(
        `${cleanPrefix}.* 대역에서 Good ETC 허브 ${found.length}대를 찾았습니다!`,
        "success",
      );
    } else {
      UI.showToast(
        `${cleanPrefix}.* 대역에서 응답한 허브가 없습니다. 방화벽 허용(.bat)을 확인하세요.`,
        "info",
        3800,
      );
    }
    return found;
  }

  function connectToNode(node, opts = {}) {
    if (!node || !node.ip) return;
    const env = App.detectAppEnvironment();
    let connectHost = node.isSelf ? "127.0.0.1" : node.ip;
    let connectPort = String(node.port || "7000");

    // Behind Docker/Nginx reverse proxy (e.g. http://192.168.1.72:8085 or http://localhost:8085),
    // connect through the active page origin so both Host and Mac/LAN colleagues work over 1 port!
    if (
      node.isSelf &&
      !env.isFile &&
      env.localApiBase &&
      mesh.resolvedApiBase === env.localApiBase &&
      env.hostname
    ) {
      connectHost = env.hostname;
      connectPort = env.port || (env.isHttps ? "443" : "80");
    }

    return connectHub(connectHost, connectPort, hub.name, {
      hostName: node.hostName || connectHost,
      source: opts.source || (node.isSelf ? "local-self" : "ethernet-auto"),
      silentToast: Boolean(opts.silentToast),
      joinRoomId: opts.joinRoomId || "",
      joinPin: opts.joinPin || "",
    });
  }

  function evaluateAutoMeshSwitch(snapshot) {
    if (!snapshot || !snapshot.recommendedHub) return;
    if (!mesh.autoConnect || hub.manualDisconnect) return;
    // Never interrupt an active room or ongoing file transfer!
    if (hub.currentRoom || hasActiveTransfer()) return;
    const rec = snapshot.recommendedHub;
    if (hub.connected && isSameNodeTarget(rec.ip, rec.port, rec.isSelf)) return;
    if (hub.connecting) return;

    // Auto-switch if disconnected OR if another PC on the Ethernet has active rooms/elected lead
    if (
      !hub.connected ||
      (!rec.isSelf && !isSameNodeTarget(rec.ip, rec.port, false))
    ) {
      connectToNode(rec, {
        source: rec.isSelf ? "local-self" : "ethernet-auto",
        silentToast: Boolean(rec.isSelf && !hub.connected),
      });
    }
  }

  function startMeshPolling() {
    if (!mesh.resolvedApiBase || mesh.pollTimer) return;
    mesh.pollTimer = setInterval(async () => {
      if (document.hidden || !mesh.resolvedApiBase) return;
      const snap = await refreshLanPeers(false);
      if (snap) evaluateAutoMeshSwitch(snap);
    }, 4000);
  }

  async function ensureAutoConnect(opts = {}) {
    if (mesh.autoConnectPromise && !opts.force) {
      return mesh.autoConnectPromise;
    }
    const task = _runEnsureAutoConnect(opts);
    mesh.autoConnectPromise = task;
    try {
      return await task;
    } finally {
      if (mesh.autoConnectPromise === task) mesh.autoConnectPromise = null;
    }
  }

  async function _runEnsureAutoConnect(opts = {}) {
    const env = App.detectAppEnvironment();
    const params = App.gameLauncherParams();
    const force = Boolean(opts.force);

    if (hub.connected && !force) {
      startMeshPolling();
      return true;
    }
    if (hub.connecting && !force) return false;

    // 1. Explicit invite URL (?lanHost=...) always takes top priority
    const urlHost = params.get("lanHost");
    if (urlHost && (!mesh.bootstrapped || force)) {
      mesh.bootstrapped = true;
      await connectHub(urlHost, params.get("lanPort") || "", hub.name, {
        source: "invite-link",
        joinRoomId: params.get("lanRoom") || "",
        joinPin: params.get("lanPin") || "",
      });
      return true;
    }

    if (!force && (!mesh.autoConnect || hub.manualDisconnect)) {
      if (env.localApiBase) {
        await refreshLanPeers(false);
        startMeshPolling();
      }
      return false;
    }

    mesh.bootstrapped = true;

    // 2. Internet HTTPS (GitHub Pages / external web) -> auto-connect to default Render cloud hub
    if (env.needsWss) {
      const cloudHost = App.getCloudHubHost();
      if (cloudHost) {
        await connectHub(cloudHost, "443", hub.name, {
          hostName: cloudHost,
          source: "cloud-auto",
        });
        return true;
      }
      return false;
    }

    // 3. Local EXE / Python HTTP server (current origin OR background 127.0.0.1:7000)
    //    Works seamlessly even when opened via static dev server (e.g. localhost:8085)!
    const snap = await refreshLanPeers(true);
    if (snap && snap.recommendedHub) {
      startMeshPolling();
      await connectToNode(snap.recommendedHub, {
        source: snap.recommendedHub.isSelf ? "local-self" : "ethernet-auto",
        silentToast: Boolean(snap.recommendedHub.isSelf),
      });
      return true;
    }

    // 4. Static local HTTP (e.g. localhost:8085) or file:// without local server.py:
    //    (a) Probe last known Ethernet hub fast (480ms)
    const lastLan = App.getLastLanHub();
    if (lastLan && !lastLan.isSecure && lastLan.host) {
      const hit = await probeHealthFast(lastLan.host, lastLan.port, 480);
      if (hit) {
        mesh.scannedPeers = [hit];
        await connectToNode(hit, { source: "ethernet-auto" });
        return true;
      }
    }
    //    (b) If online, seamlessly auto-connect to default Render cloud hub (good-etc-hub.onrender.com)
    if (typeof navigator === "undefined" || navigator.onLine !== false) {
      const cloudHost = App.getCloudHubHost();
      if (cloudHost) {
        await connectHub(cloudHost, "443", hub.name, {
          hostName: cloudHost,
          source: "cloud-auto",
        });
        return true;
      }
    }
    return false;
  }

  async function connectHub(hostRaw, portRaw, nameRaw, options = {}) {
    clearReconnectTimer();
    disconnectHub(true, { keepReconnectIntent: true });
    hub.manualDisconnect = false;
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
    hub.hostName =
      String(options.hostName || "").trim() || getDisplayHubHost(ep);
    hub.source = String(options.source || "manual");
    hub.endpoint = ep;
    if (options.joinRoomId) {
      hub.pendingJoinRoomId = String(options.joinRoomId).trim();
      hub.pendingJoinPin = String(options.joinPin || "").trim();
    }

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
        if (!options.silentToast) {
          UI.showToast(
            `클라우드 서버 확인 실패: ${wake.error}. 주소가 맞는지 확인 후 다시 시도하세요.`,
            "warn",
            4200,
          );
        }
        return;
      }
    }

    hub.connecting = true;
    hub.statusText = `연결 중... (${hub.hostName || ep.display})`;
    emitHub();

    try {
      const ws = new WebSocket(ep.wsUrl);
      hub.ws = ws;

      ws.onopen = () => {
        if (hub.ws !== ws) return;
        hub.connected = true;
        hub.connecting = false;
        hub.reconnectAttempt = 0;
        const displayHost = getDisplayHubHost(ep);
        const labelPrefix =
          hub.source === "cloud-auto"
            ? "클라우드 자동 연결"
            : hub.source === "ethernet-auto"
              ? "이더넷 자동 합류"
              : hub.source === "local-self"
                ? "내 PC 허브 연결됨"
                : "연결됨";
        hub.statusText = `${labelPrefix} (${hub.hostName && hub.hostName !== displayHost ? `${hub.hostName} · ` : ""}${displayHost})`;
        syncActiveHubStorage(true);
        hubSend({
          type: "hello",
          name: hub.name,
          runtime: env.mode,
          pageHost: env.hostname,
          pagePort: env.port,
          gameHost: displayHost,
          gamePort: ep.port,
        });
        hubSend({ type: "room_list" });
        if (hub.pendingJoinRoomId) {
          const rid = hub.pendingJoinRoomId;
          const pin = hub.pendingJoinPin;
          hub.pendingJoinRoomId = "";
          hub.pendingJoinPin = "";
          hubSend({ type: "join_room", roomId: rid, pin });
        }
        if (!options.silentToast) {
          const toastMsg =
            hub.source === "ethernet-auto"
              ? `같은 이더넷의 '${hub.hostName}' 허브에 자동 연결되었습니다!`
              : hub.source === "cloud-auto"
                ? `기본 클라우드 허브(${displayHost})에 자동 연결되었습니다!`
                : `통합 허브에 연결되었습니다 (${displayHost})`;
          UI.showToast(toastMsg, "success");
        }
        emitHub();
      };

      ws.onmessage = (event) => {
        if (hub.ws !== ws) return;
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch (_err) {
          return;
        }
        handleHubMessage(msg);
      };

      ws.onerror = () => {
        if (hub.ws !== ws) return;
        hub.connecting = false;
        hub.statusText = "연결 실패";
        if (!options.silentToast && hub.reconnectAttempt === 0) {
          UI.showToast(
            `허브 연결 실패 (${ep.wsUrl}) — 서버 실행 여부와 주소를 확인하세요.`,
            "error",
            4200,
          );
        }
        emitHub();
      };

      ws.onclose = () => {
        if (hub.ws !== ws) return;
        const prevDropRoom =
          hub.currentRoom?.feature === "drop"
            ? hub.currentRoom.id
            : hub.lastJoinedDropRoomId;
        const wasConnected = hub.connected;
        hub.connected = false;
        hub.connecting = false;
        hub.currentRoom = null;
        hub.participants = [];
        hub.ws = null;
        syncActiveHubStorage(false);
        if (
          hub.statusText.includes("연결") ||
          hub.statusText.includes("합류")
        ) {
          hub.statusText = "허브 미연결";
        }
        emitHub();

        // Resilient auto-reconnect & Ethernet failover
        if (!hub.manualDisconnect && mesh.autoConnect && wasConnected) {
          hub.reconnectAttempt += 1;
          if (hub.reconnectAttempt <= 3) {
            const delayMs =
              [1200, 2400, 4500][hub.reconnectAttempt - 1] || 4500;
            hub.statusText = `연결 복구 중... (${hub.reconnectAttempt}/3)`;
            emitHub();
            hub.reconnectTimer = setTimeout(async () => {
              if (hub.manualDisconnect || hub.connected) return;
              if (hub.reconnectAttempt >= 2 && env.localApiBase) {
                const snap = await refreshLanPeers(true);
                if (snap?.recommendedHub) {
                  connectToNode(snap.recommendedHub, {
                    source: snap.recommendedHub.isSelf
                      ? "local-self"
                      : "ethernet-auto",
                    silentToast: false,
                    joinRoomId: prevDropRoom || "",
                    joinPin: hub.lastJoinedDropPin || "",
                  });
                  return;
                }
              }
              connectHub(hub.host, hub.port, hub.name, {
                hostName: hub.hostName,
                source: hub.source,
                silentToast: true,
                joinRoomId: prevDropRoom || "",
                joinPin: hub.lastJoinedDropPin || "",
              });
            }, delayMs);
          }
        }
      };
    } catch (err) {
      hub.connecting = false;
      hub.statusText = "연결 오류";
      UI.showToast(`연결 오류: ${err.message}`, "error");
      emitHub();
    }
  }

  function disconnectHub(silent = false, opts = {}) {
    clearReconnectTimer();
    if (!opts.keepReconnectIntent) {
      hub.manualDisconnect = true;
      hub.reconnectAttempt = 0;
    }
    if (hub.ws) {
      const oldWs = hub.ws;
      hub.ws = null;
      try {
        oldWs.close();
      } catch (_err) {
        // ignore
      }
    }
    hub.connected = false;
    hub.connecting = false;
    hub.currentRoom = null;
    hub.participants = [];
    hub.statusText = "허브 미연결";
    if (!opts.keepReconnectIntent) {
      syncActiveHubStorage(false);
    }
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
        if (hub.currentRoom.feature === "drop") {
          hub.lastJoinedDropRoomId = hub.currentRoom.id;
        }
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
      const defaultSubnetPrefix = /^(\d{1,3}\.\d{1,3}\.\d{1,3})\./.test(
        initHost,
      )
        ? initHost.split(".").slice(0, 3).join(".")
        : "192.168.0";

      root.innerHTML = `
        ${buildToolHeader(this, {
          extraActionsHtml: `
            <button type="button" class="btn btn-sm" id="btn-lan-goto-p2p">${Icons.svg("bolt", "svg-ic-sm")} 서버 없는 P2P</button>
            <button type="button" class="btn btn-sm" id="btn-lan-goto-drop">${Icons.svg("share2", "svg-ic-sm")} Share&Drop</button>
          `,
          helpHtml:
            "<div><strong>무설정 자동 연결</strong>: 같은 이더넷·로컬 망에서는 인터넷이 없어도 주변 PC를 1~2초 내 자동 발견해 하나의 공용 허브로 자동 합류합니다. 인터넷(GitHub Pages/온라인) 환경에서는 별도 설정 변경 없이 기본 클라우드 서버(<code>good-etc-hub.onrender.com</code>)로 자동 연결되며, 연결된 허브는 Share&Drop과 게임 아케이드 전체에 자동 공유됩니다.</div>",
        })}

        <!-- Beginner-Friendly Hero Auto-Connect Status Card -->
        <div class="pane-box lan-hero-card">
          <div class="lan-hero-top">
            <div class="lan-hero-status">
              <span class="lan-pulse-dot" id="lan-pulse-dot"></span>
              <div style="min-width:0;">
                <div class="lan-hero-title" id="lan-hero-title">연결 준비 중...</div>
                <div class="lan-hero-sub" id="lan-hero-sub">같은 이더넷 PC 및 기본 허브 상태를 확인하고 있습니다.</div>
              </div>
            </div>
            <div class="lan-hero-actions">
              <label class="lan-auto-toggle" data-tip="이더넷·클라우드 자동 연결" data-tip-pos="bottom">
                <span class="u-switch"><input type="checkbox" id="chk-lan-autoconnect" ${mesh.autoConnect ? "checked" : ""} /><span class="u-switch-track"></span></span>
                <span>자동 연결</span>
              </label>
              ${
                !env.needsWss
                  ? `<button type="button" class="btn btn-sm btn-primary" id="btn-lan-probe">${Icons.svg("refresh", "svg-ic-sm")} 주변 PC 찾기</button>`
                  : ""
              }
              <button type="button" class="btn btn-sm" id="btn-lan-cloud-quick">${Icons.svg("cloud", "svg-ic-sm")} 클라우드 연결</button>
              <button type="button" class="btn btn-sm" id="btn-lan-refresh">${Icons.svg("refresh", "svg-ic-sm")} 방 새로고침</button>
              <button type="button" class="btn btn-sm" id="btn-lan-copy-share">${Icons.svg("copy", "svg-ic-sm")} 초대 링크</button>
            </div>
          </div>
          <div class="stat-strip" style="margin-top:2px;">
            <span class="badge ${env.badgeClass}">${App.escapeHtml(env.label)}</span>
            <span class="badge" id="lan-conn-badge">허브 미연결</span>
            <span class="badge" id="lan-discovery-badge">${env.needsWss ? `기본 클라우드: ${App.escapeHtml(savedCloud)}` : "이더넷 자동 탐지 대기"}</span>
            <span class="badge" id="lan-shared-sync-badge">Share&Drop · 게임 아케이드 자동 연동</span>
          </div>
        </div>

        ${
          !env.needsWss
            ? `
        <!-- Nearby Ethernet PCs Radar -->
        <div class="pane-box">
          <div class="pane-head">
            <div>
              <strong>같은 이더넷 · 로컬 주변 PC 레이더</strong>
              <span class="badge" id="lan-nearby-count" style="margin-left:6px;">0대</span>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="btn btn-sm" id="btn-lan-self-hub">${Icons.svg("home", "svg-ic-sm")} 내 PC 허브</button>
              <button type="button" class="btn btn-sm" id="btn-lan-fw-dl">${Icons.svg("shield", "svg-ic-sm")} 방화벽 허용 .bat</button>
            </div>
          </div>
          <div id="lan-nearby-grid" class="lan-nearby-grid"></div>
          <div id="lan-nearby-hint" class="lan-nearby-hint"></div>
        </div>
        `
            : ""
        }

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

        <!-- Power-user Manual Controls tucked cleanly inside <details> -->
        <details class="details-card">
          <summary>⚙ 고급 연결 설정 (닉네임 · 수동 IP · 대역 스캔 · 이더넷 어댑터 · 클라우드 주소)</summary>
          <div style="display:flex;flex-direction:column;gap:12px;">
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="btn btn-sm btn-primary" id="btn-lan-connect">지정 주소로 연결</button>
              <button type="button" class="btn btn-sm" id="btn-lan-wake">${Icons.svg("activity", "svg-ic-sm")} 서버 확인·깨우기</button>
              <button type="button" class="btn btn-sm" id="btn-lan-save-cloud">${Icons.svg("cloud", "svg-ic-sm")} 클라우드 기본값 저장</button>
              <button type="button" class="btn btn-sm" id="btn-lan-disconnect">연결 해제</button>
            </div>
            <div class="form-grid-2">
              <div>
                <label class="setting-label"><span>표시 닉네임</span></label>
                <input id="lan-name" class="field" value="${App.escapeHtml(initName)}" placeholder="닉네임" />
              </div>
              <div>
                <label class="setting-label"><span>호스트 IP 또는 클라우드 도메인</span></label>
                <input id="lan-host" class="field is-mono" value="${App.escapeHtml(initHost)}" placeholder="${env.needsWss ? "good-etc-hub.onrender.com" : "예: 192.168.0.14 또는 good-etc-hub.onrender.com"}" />
              </div>
            </div>
            <div class="form-grid-2">
              <div>
                <label class="setting-label"><span>포트 (로컬 7000, 클라우드/HTTPS 443)</span></label>
                <input id="lan-port" class="field is-mono" value="${App.escapeHtml(initPort)}" placeholder="7000" />
              </div>
              <div>
                <label class="setting-label"><span>자동 생성 초대 링크</span></label>
                <input id="lan-share-url" class="field is-mono" readonly />
              </div>
            </div>
            ${
              !env.needsWss
                ? `
            <div class="form-grid-2">
              <div>
                <label class="setting-label"><span>이더넷 어댑터(NIC) 선택 (멀티 랜카드용)</span></label>
                <select id="lan-nic-select" class="field is-mono">
                  <option value="">자동 선택 (최적 이더넷 우선)</option>
                </select>
              </div>
              <div>
                <label class="setting-label"><span>수동 서브넷 고속 스캔 (UDP 차단망 · file:// 용)</span></label>
                <div style="display:flex;gap:6px;">
                  <input id="lan-subnet-prefix" class="field is-mono" style="flex:1;" value="${App.escapeHtml(defaultSubnetPrefix)}" placeholder="예: 192.168.0" />
                  <button type="button" class="btn btn-sm" id="btn-lan-subnet-scan">대역 스캔</button>
                </div>
                <div id="lan-scan-status" style="font-size:0.74rem;color:var(--text-3);margin-top:4px;"></div>
              </div>
            </div>
            `
                : ""
            }
          </div>
        </details>

        <details class="details-card">
          <summary>접속 방법 안내 (오프라인 이더넷 자동 연결 · GitHub Pages 클라우드 · 서버 없는 P2P)</summary>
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
      const discoveryBadge = root.querySelector("#lan-discovery-badge");
      const pulseDot = root.querySelector("#lan-pulse-dot");
      const heroTitle = root.querySelector("#lan-hero-title");
      const heroSub = root.querySelector("#lan-hero-sub");
      const autoChk = root.querySelector("#chk-lan-autoconnect");
      const nearbyGrid = root.querySelector("#lan-nearby-grid");
      const nearbyCount = root.querySelector("#lan-nearby-count");
      const nearbyHint = root.querySelector("#lan-nearby-hint");
      const nicSelect = root.querySelector("#lan-nic-select");
      const subnetInput = root.querySelector("#lan-subnet-prefix");
      const scanStatus = root.querySelector("#lan-scan-status");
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
        if (autoChk) autoChk.checked = mesh.autoConnect;
        connBadge.className = `badge ${hub.connected ? "badge-ok" : hub.connecting ? "badge-warn" : ""}`;
        connBadge.textContent = hub.statusText;
        if (hub.connected && hub.endpoint) {
          const displayHost = getDisplayHubHost(hub.endpoint);
          if (document.activeElement !== hostEl) hostEl.value = displayHost;
          if (document.activeElement !== portEl)
            portEl.value = hub.endpoint.port;
        }
        shareEl.value = buildInviteUrl("lanCenter", hub.currentRoom?.id || "");
        roomCountEl.textContent = `${hub.rooms.length}개`;
        peerCountEl.textContent = `${hub.participants.length}명`;

        if (pulseDot) {
          pulseDot.className = `lan-pulse-dot ${hub.connected ? "is-online" : hub.connecting || mesh.probing || mesh.scanning ? "is-busy" : ""}`;
        }
        if (heroTitle && heroSub) {
          if (hub.connected && hub.endpoint) {
            const disp = getDisplayHubHost(hub.endpoint);
            const isCloud = hub.endpoint.isSecure;
            heroTitle.textContent = isCloud
              ? `인터넷 클라우드 허브 연결됨 · ${disp}`
              : `이더넷 허브 연결됨 · ${hub.hostName || disp} (${disp}:${hub.endpoint.port})`;
            heroSub.textContent = isCloud
              ? `별도 설정 없이 기본 클라우드 서버에 연결되었습니다. Share&Drop과 게임 아케이드 멀티가 즉시 연동됩니다.`
              : `같은 이더넷 망의 Share&Drop · 멀티 게임 7종이 이 허브를 자동으로 공유합니다. (열린 방 ${hub.rooms.length}개)`;
          } else if (hub.connecting || mesh.probing || mesh.scanning) {
            heroTitle.textContent = mesh.scanning
              ? `이더넷 대역 스캔 중... (${mesh.scanProgress}/${mesh.scanTotal})`
              : hub.statusText || "허브 연결 중...";
            heroSub.textContent =
              "잠시만 기다려 주세요. 응답하는 허브를 찾으면 자동으로 연결됩니다.";
          } else {
            heroTitle.textContent = "허브 미연결";
            heroSub.textContent = env.needsWss
              ? `기본 클라우드(${App.getCloudHubHost()})에 연결하거나 서버 없는 P2P를 이용하세요.`
              : "상단 '주변 PC 찾기' 또는 '클라우드 연결'을 눌러 바로 시작하세요.";
          }
        }

        if (discoveryBadge && !env.needsWss) {
          if (mesh.resolvedApiBase) {
            discoveryBadge.className = `badge ${mesh.discoveryActive ? "badge-ok" : "badge-warn"}`;
            discoveryBadge.textContent = mesh.discoveryActive
              ? `UDP ${mesh.udpPort} 이더넷 자동 탐지 활성`
              : "UDP 탐지 대기 (로컬 서버)";
          } else {
            discoveryBadge.className = "badge badge-info";
            discoveryBadge.textContent =
              "정적 웹/브라우저 모드 (클라우드 자동 · 대역 스캔 지원)";
          }
        }

        if (nicSelect && mesh.interfaces.length) {
          const curVal = mesh.selfNode?.ip || "";
          const optsHtml =
            '<option value="">자동 선택 (최적 이더넷 우선)</option>' +
            mesh.interfaces
              .map(
                (it) =>
                  `<option value="${App.escapeHtml(it.ip)}" ${it.ip === curVal ? "selected" : ""}>${App.escapeHtml(it.ip)} — ${App.escapeHtml(it.name || it.kind)}${it.virtual ? " (가상)" : ""}</option>`,
              )
              .join("");
          if (nicSelect.dataset.sig !== optsHtml) {
            nicSelect.dataset.sig = optsHtml;
            nicSelect.innerHTML = optsHtml;
          }
        }

        if (scanStatus) {
          scanStatus.textContent = mesh.scanning
            ? `스캔 중... ${mesh.scanProgress}/${mesh.scanTotal}`
            : mesh.scannedPeers.length
              ? `최근 스캔 결과: ${mesh.scannedPeers.length}대 발견`
              : "";
        }

        if (nearbyGrid) {
          const nodes = getMergedNearbyNodes();
          const remoteCount = nodes.filter((n) => !n.isSelf).length;
          if (nearbyCount) nearbyCount.textContent = `${nodes.length}대`;
          if (!nodes.length) {
            nearbyGrid.innerHTML = `<div class="todo-empty">감지된 로컬 PC가 없습니다. 같은 이더넷 PC에서 GoodETC_Launcher.exe를 켜거나, 고급 설정의 '대역 스캔' 또는 '클라우드 연결'을 이용하세요.</div>`;
          } else {
            nearbyGrid.innerHTML = nodes
              .map((node) => {
                const active =
                  hub.connected &&
                  isSameNodeTarget(node.ip, node.port, node.isSelf);
                const isRec =
                  mesh.recommendedHub &&
                  mesh.recommendedHub.nodeId === node.nodeId;
                return `
                <button type="button" class="lan-peer-node ${active ? "is-active-hub" : ""}" data-connect-node="${App.escapeHtml(node.ip)}" data-node-port="${App.escapeHtml(String(node.port || 7000))}" data-node-self="${node.isSelf ? "1" : "0"}" data-node-name="${App.escapeHtml(node.hostName || node.ip)}">
                  <div class="lan-peer-node-head">
                    <strong>${App.escapeHtml(node.hostName || node.ip)}</strong>
                    <div style="display:flex;gap:4px;flex-wrap:wrap;">
                      ${active ? '<span class="badge badge-ok">연결됨</span>' : ""}
                      ${node.isSelf ? '<span class="badge badge-info">내 PC</span>' : '<span class="badge">같은 망</span>'}
                      ${isRec && !active ? '<span class="badge badge-warn">추천</span>' : ""}
                    </div>
                  </div>
                  <div class="lan-peer-node-meta">
                    <code>${App.escapeHtml(node.ip)}:${App.escapeHtml(String(node.port || 7000))}</code>
                    <span>방 ${Number(node.rooms || 0)}개 · ${Number(node.clients || 0)}명</span>
                  </div>
                </button>
              `;
              })
              .join("");

            nearbyGrid
              .querySelectorAll("[data-connect-node]")
              .forEach((btn) => {
                btn.onclick = () => {
                  const isSelf = btn.dataset.nodeSelf === "1";
                  connectToNode(
                    {
                      ip: btn.dataset.connectNode,
                      port: Number(btn.dataset.nodePort || 7000),
                      hostName: btn.dataset.nodeName,
                      isSelf,
                    },
                    { source: isSelf ? "local-self" : "ethernet-auto" },
                  );
                };
              });
          }

          if (nearbyHint) {
            if (remoteCount === 0 && env.localApiBase) {
              nearbyHint.innerHTML = `다른 PC가 아직 안 보이나요? 상대 PC에서도 <code>GoodETC_Launcher.exe</code>를 켜고, 양쪽 PC에서 <strong>방화벽 허용 .bat</strong>(TCP 7000 + UDP ${mesh.udpPort})을 1회 관리자 실행하면 2초 안에 자동 연결됩니다.`;
            } else if (remoteCount > 0) {
              nearbyHint.innerHTML = `같은 이더넷에서 <strong>${remoteCount}대</strong>의 다른 PC를 찾았습니다! 카드를 누르면 해당 PC 허브로 즉시 전환됩니다.`;
            } else {
              nearbyHint.innerHTML = "";
            }
          }
        }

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
                const roomObj = hub.rooms.find((x) => x.id === rid);
                let pin = "";
                if (roomObj?.locked) {
                  const ans = await UI.showPrompt(
                    "PIN 입력",
                    "이 방의 PIN을 입력하세요.",
                    "",
                    { pin: true, placeholder: "방 PIN 코드" },
                  );
                  if (ans === null) return;
                  pin = ans.trim();
                }
                hub.lastJoinedDropPin = pin;
                hubSend({ type: "join_room", roomId: rid, pin });
                UI.openTool("lanDrop", { dropMode: "hub" });
              } else {
                const base = App.gameBaseDirHref();
                const ep =
                  hub.endpoint ||
                  App.parseNetworkEndpoint(hostEl.value, portEl.value);
                const advHost = getDisplayHubHost(ep);
                const qp = new URLSearchParams();
                if (feat && feat !== "arena") qp.set("game", feat);
                qp.set("mode", "multi");
                if (feat === "fortress") qp.set("role", "client");
                qp.set("room", rid);
                if (advHost) qp.set("host", advHost);
                if (ep.port) qp.set("port", ep.port);
                const proto = ep.isSecure ? "wss" : "ws";
                const omitPort =
                  (ep.isSecure && ep.port === "443") ||
                  (!ep.isSecure && ep.port === "80");
                qp.set(
                  "server",
                  `${proto}://${advHost}${omitPort ? "" : `:${ep.port}`}`,
                );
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
            <div class="lan-peer-card u-card-glow">
              <strong>${App.escapeHtml(p.name || p.id)}</strong>
              <span class="badge">${App.escapeHtml(p.runtime || "web")}</span>
            </div>
          `,
            )
            .join("");
        }
      };

      if (autoChk) {
        autoChk.onchange = () => {
          mesh.autoConnect = App.setLanAutoConnect(autoChk.checked);
          UI.showToast(
            mesh.autoConnect
              ? "이더넷·클라우드 자동 연결을 켰습니다."
              : "자동 연결을 껐습니다 (수동 선택 모드).",
            "info",
          );
          if (mesh.autoConnect) ensureAutoConnect({ force: false });
        };
      }

      root
        .querySelector("#btn-lan-probe")
        ?.addEventListener("click", async () => {
          const snap = await refreshLanPeers(true);
          if (snap) {
            startMeshPolling();
            const count = (snap.peers || []).length;
            UI.showToast(
              count
                ? `같은 이더넷에서 다른 PC ${count}대를 찾았습니다!`
                : "주변 탐색 완료 — 같은 망의 다른 PC가 아직 감지되지 않았습니다.",
              count ? "success" : "info",
            );
            evaluateAutoMeshSwitch(snap);
          } else {
            await scanEthernetSubnet(
              subnetInput?.value || defaultSubnetPrefix,
              "7000",
            );
          }
        });

      root.querySelector("#btn-lan-cloud-quick").onclick = () => {
        const cloudHost = App.getCloudHubHost();
        hostEl.value = cloudHost;
        portEl.value = "443";
        connectHub(cloudHost, "443", nameEl.value, {
          hostName: cloudHost,
          source: "cloud-auto",
        });
      };

      root.querySelector("#btn-lan-self-hub")?.addEventListener("click", () => {
        if (mesh.selfNode) {
          connectToNode(mesh.selfNode, { source: "local-self" });
        } else {
          connectHub("127.0.0.1", env.defaultPort || "7000", nameEl.value, {
            hostName: "내 PC",
            source: "local-self",
          });
        }
      });

      root.querySelector("#btn-lan-fw-dl")?.addEventListener("click", () => {
        const script = App.buildFirewallBatScript(
          portEl.value || "7000",
          `GoodETC_LAN_${portEl.value || "7000"}`,
          "",
          String(mesh.udpPort || 47000),
        );
        App.downloadFile("GoodETC_이더넷_방화벽허용.bat", script, "text/plain");
        UI.showToast(
          "방화벽 허용 .bat 파일을 저장했습니다. 우클릭 → '관리자 권한으로 실행'하세요.",
          "success",
          4200,
        );
      });

      nicSelect?.addEventListener("change", async () => {
        await selectLocalLanInterface(nicSelect.value);
        UI.showToast("이더넷 대표 어댑터를 변경했습니다.", "success");
      });

      root
        .querySelector("#btn-lan-subnet-scan")
        ?.addEventListener("click", () => {
          scanEthernetSubnet(
            subnetInput?.value || defaultSubnetPrefix,
            portEl.value || "7000",
          );
        });

      root.querySelector("#btn-lan-connect").onclick = () =>
        connectHub(hostEl.value, portEl.value, nameEl.value, {
          source: "manual",
        });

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
            `서버 응답 정상 (${res.elapsedMs}ms)! 이제 '지정 주소로 연결'을 누르세요.`,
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
          ensureAutoConnect({ force: true });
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
      // Seamless zero-config auto-connect on mount
      ensureAutoConnect({ force: false });

      if (window.GoodEtcContextMenu && !root._lanCtxWired) {
        root._lanCtxWired = true;
        window.GoodEtcContextMenu.register({
          id: "lan-room-card-menu",
          priority: 75,
          selector: ".lan-room-card",
          build({ matchedEl }) {
            const joinBtn = matchedEl.querySelector("[data-join-room]");
            if (!joinBtn) return null;
            return {
              anchor: matchedEl,
              items: [
                {
                  icon: "play",
                  label: "이 방으로 바로 입장",
                  magic: true,
                  run: () => joinBtn.click(),
                },
                {
                  icon: "copy",
                  label: "초대 링크 복사",
                  run: async () => {
                    const url = buildInviteUrl(
                      joinBtn.dataset.joinFeat === "drop"
                        ? "lanDrop"
                        : "lanCenter",
                      joinBtn.dataset.joinRoom,
                    );
                    await App.copyText(url);
                    UI.showToast("방 초대 링크를 복사했습니다.", "success");
                  },
                },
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
      ensureAutoConnect({ force: false });
    },
  });

  /* ---- Tool 2: Share&Drop (Hub Mode + Serverless WebRTC P2P Mode) ---- */
  let switchDropModeFn = null;

  UI.registerTool({
    id: "lanDrop",
    title: "Share&Drop 파일공유",
    shortTitle: "Share&Drop",
    subtitle:
      "이더넷 자동 허브(최대 1GB) · 기본 클라우드(200MB) · 서버 없는 P2P 스트리밍 파일 전송·채팅",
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
      if (!opts || opts.dropMode !== "p2p") {
        ensureAutoConnect({ force: false });
      }
    },
    mount(root, { buildToolHeader, wireToolHeader }) {
      const env = App.detectAppEnvironment();
      const lastRoom = App.storage.get(App.STORAGE_KEYS.lanLastRoom, "");
      const defaultMode = "hub";

      root.innerHTML = `
        ${buildToolHeader(this, {
          extraActionsHtml: `<button type="button" class="btn btn-sm" id="btn-drop-goto-center">${Icons.svg("wifi", "svg-ic-sm")} 통합 입장 센터</button>`,
          helpHtml:
            "<div><strong>자동 연결</strong>: 로컬/이더넷 환경에서는 같은 망 허브로, 인터넷 환경에서는 기본 클라우드(<code>good-etc-hub.onrender.com</code>)로 자동 연결됩니다. 아래 <strong>빠른 공유방 열기</strong> 또는 열린 방 칩을 눌러 바로 파일을 주고받으세요. 서버를 전혀 거치지 않으려면 <strong>서버 없는 P2P</strong> 탭을 이용하세요.</div>",
        })}

        <div class="pill-tabs" id="drop-mode-tabs">
          <button type="button" class="pill-tab ${defaultMode === "hub" ? "is-active" : ""}" data-drop-mode="hub">${Icons.svg("wifi", "svg-ic-sm")} 허브 방 모드 (이더넷 자동 · 클라우드)</button>
          <button type="button" class="pill-tab ${defaultMode === "p2p" ? "is-active" : ""}" data-drop-mode="p2p">${Icons.svg("bolt", "svg-ic-sm")} 서버 없는 P2P 직접 연결 (WebRTC)</button>
        </div>

        <!-- Mode A: Hub Room Share&Drop -->
        <div id="drop-pane-hub" class="${defaultMode === "hub" ? "" : "hidden"}" style="display:flex;flex-direction:column;gap:14px;flex:1;">
          <div class="stat-strip">
            <span class="badge" id="drop-hub-badge">허브 연결 준비 중...</span>
            <span class="badge" id="drop-room-badge">방 미입장</span>
            <button type="button" class="btn btn-sm btn-primary" id="btn-drop-quick-start">${Icons.svg("bolt", "svg-ic-sm")} 1클릭 빠른 공유방 열기</button>
          </div>

          <div id="drop-quick-rooms" class="drop-quick-rooms hidden"></div>

          <div class="pane-box">
            <div class="form-grid-2">
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <input id="drop-room-name" class="field" style="flex:1;min-width:120px;" placeholder="새 방 이름 (예: 팀 공유방)" value="공유방" />
                <input id="drop-room-pin" class="field u-pin-field" style="width:118px;" maxlength="8" placeholder="PIN (선택)" />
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
              <div id="drop-zone" class="drop-zone-box u-dropzone is-disabled">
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
        hubBadge.className = `badge ${hub.connected ? "badge-ok" : hub.connecting ? "badge-warn" : ""}`;
        const dispHost = hub.endpoint ? getDisplayHubHost(hub.endpoint) : "";
        hubBadge.textContent = hub.connected
          ? `허브 연결됨 (${hub.hostName && hub.hostName !== dispHost ? `${hub.hostName} · ` : ""}${dispHost})`
          : hub.connecting
            ? hub.statusText
            : "허브 미연결 (자동 연결 대기)";
        roomBadge.className = `badge ${hub.currentRoom ? "badge-info" : ""}`;
        roomBadge.textContent = hub.currentRoom
          ? `방: ${hub.currentRoom.name} (${hub.currentRoom.id}) · ${hub.participants.length}명`
          : "방 미입장";
        const quickRoomsEl = root.querySelector("#drop-quick-rooms");
        if (quickRoomsEl) {
          const dropRooms = hub.rooms.filter((r) => r.feature === "drop");
          if (hub.connected && dropRooms.length) {
            quickRoomsEl.classList.remove("hidden");
            quickRoomsEl.innerHTML =
              '<span class="drop-quick-rooms-label">열린 공유방 바로 입장:</span>' +
              dropRooms
                .map((r) => {
                  const isCur = hub.currentRoom?.id === r.id;
                  const cnt = r.participants?.length ?? r.count ?? 0;
                  return `<button type="button" class="btn btn-sm ${isCur ? "btn-primary" : ""}" data-quick-drop-join="${App.escapeHtml(r.id)}" data-quick-drop-locked="${r.locked ? "1" : "0"}">${App.escapeHtml(r.name || r.id)} (${cnt}명)${r.locked ? " 🔒" : ""}${isCur ? " · 입장 중" : ""}</button>`;
                })
                .join("");
            quickRoomsEl
              .querySelectorAll("[data-quick-drop-join]")
              .forEach((btn) => {
                btn.onclick = async () => {
                  const rid = btn.dataset.quickDropJoin;
                  if (hub.currentRoom?.id === rid) return;
                  let pin = "";
                  if (btn.dataset.quickDropLocked === "1") {
                    const ans = await UI.showPrompt(
                      "PIN 입력",
                      "이 공유방의 PIN을 입력하세요.",
                      "",
                      { pin: true, placeholder: "공유방 PIN 코드" },
                    );
                    if (ans === null) return;
                    pin = ans.trim();
                  }
                  hub.lastJoinedDropPin = pin;
                  hubSend({ type: "join_room", roomId: rid, pin });
                };
              });
          } else {
            quickRoomsEl.classList.add("hidden");
            quickRoomsEl.innerHTML = "";
          }
        }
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

      const waitForHubReady = async () => {
        if (hub.connected) return true;
        await ensureAutoConnect({ force: true });
        for (let i = 0; i < 30; i += 1) {
          if (hub.connected) return true;
          if (!hub.connecting) break;
          await new Promise((r) => setTimeout(r, 150));
        }
        return hub.connected;
      };

      root
        .querySelector("#btn-drop-quick-start")
        ?.addEventListener("click", async () => {
          const ok = await waitForHubReady();
          if (!ok) {
            UI.showToast(
              "허브에 자동 연결하지 못했습니다. 통합 입장 센터에서 서버를 확인해 주세요.",
              "warn",
            );
            UI.openTool("lanCenter");
            return;
          }
          const openDrop = hub.rooms.find(
            (r) => r.feature === "drop" && !r.locked,
          );
          if (openDrop && hub.currentRoom?.id !== openDrop.id) {
            hubSend({ type: "join_room", roomId: openDrop.id, pin: "" });
            UI.showToast(
              `열려 있는 '${openDrop.name}' 방에 바로 입장했습니다!`,
              "success",
            );
            return;
          }
          const roomName =
            root.querySelector("#drop-room-name").value.trim() || "빠른 공유방";
          hubSend({
            type: "create_room",
            name: roomName,
            pin: "",
            feature: "drop",
          });
        });

      root.querySelector("#btn-drop-create").onclick = async () => {
        const ok = await waitForHubReady();
        if (!ok) {
          UI.showToast(
            "허브에 연결되지 않았습니다. 통합 입장 센터에서 연결을 확인하세요.",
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
      root.querySelector("#btn-drop-join").onclick = async () => {
        const ok = await waitForHubReady();
        if (!ok) {
          UI.showToast(
            "허브에 연결되지 않았습니다. 통합 입장 센터에서 연결을 확인하세요.",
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
        const pin = root.querySelector("#drop-room-pin").value.trim();
        hub.lastJoinedDropPin = pin;
        hubSend({
          type: "join_room",
          roomId: rid,
          pin,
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
      ensureAutoConnect({ force: false });
    },
  });

  window.GoodEtcLanHub = {
    hub,
    mesh,
    p2p,
    connectHub,
    connectToNode,
    disconnectHub,
    closeP2p,
    ensureAutoConnect,
    refreshLanPeers,
    scanEthernetSubnet,
  };
})();
