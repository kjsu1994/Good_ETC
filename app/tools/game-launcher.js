/* =========================================================================
   Good ETC Studio OS — Streamlined Game Arcade Launcher
   Zero-confusion 2-button play flow:
     1) 혼자하기 (바로 시작)
     2) 함께하기 (멀티 방 만들기 / 참가 — opens guided Arcade Multi Modal)
   Server settings & Windows Firewall .bat tucked cleanly in <details>.
   ========================================================================= */
(function () {
  "use strict";

  const App = window.GoodEtcApp;
  const Icons = window.GoodEtcIcons;
  const UI = window.GoodEtcUI;

  const FALLBACK_CATALOG = [
    {
      id: "arena",
      title: "LAN 아레나",
      tag: "탑다운 슈터",
      multi: true,
    },
    {
      id: "fortress",
      title: "포트리스 포격전",
      tag: "턴제 포물선",
      multi: true,
    },
    {
      id: "defense",
      title: "웨이브 디펜스",
      tag: "타워 디펜스",
      multi: true,
    },
    {
      id: "kart",
      title: "카트 랠리",
      tag: "레이싱",
      multi: true,
    },
    {
      id: "bomb",
      title: "폭탄 그리드",
      tag: "아케이드 배틀",
      multi: true,
    },
    {
      id: "snake",
      title: "스네이크 배틀",
      tag: "서바이벌",
      multi: true,
    },
    {
      id: "coin",
      title: "코인 러시",
      tag: "스코어 어택",
      multi: true,
    },
    {
      id: "rpg",
      title: "서약의 연대기",
      tag: "싱글 RPG",
      multi: false,
    },
  ];

  function getCatalog() {
    const raw = window.GoodEtcGame?.GAME_CATALOG;
    if (Array.isArray(raw) && raw.length) {
      return raw.map((g) => ({
        id: g.id || g.key,
        title: g.name || g.title || g.id,
        tag: g.genre || g.subtitle || "아케이드",
        sub: g.subtitle || "",
        multi: g.multiSupported !== false && g.id !== "rpg",
      }));
    }
    return FALLBACK_CATALOG;
  }

  UI.registerTool({
    id: "game",
    title: "게임 아케이드",
    shortTitle: "게임 아케이드",
    subtitle:
      "원하는 게임을 선택하고 혼자하기 또는 멀티 방으로 바로 입장하세요",
    group: "network",
    icon: "gamepad",
    keywords: [
      "game",
      "arcade",
      "fortress",
      "arena",
      "rpg",
      "게임",
      "포트리스",
      "아케이드",
    ],
    onActivate() {
      window.GoodEtcLanHub?.ensureAutoConnect?.({ force: false });
    },
    mount(root, { buildToolHeader, wireToolHeader }) {
      const env = App.detectAppEnvironment();
      const savedCloud = App.getCloudHubHost();
      const activeHub = App.getActiveLanHub();
      const initHost =
        activeHub && (!env.needsWss || activeHub.isSecure)
          ? activeHub.host
          : env.needsWss
            ? savedCloud
            : env.defaultHost || "127.0.0.1";
      const initPort =
        activeHub && (!env.needsWss || activeHub.isSecure)
          ? activeHub.port
          : env.needsWss
            ? "443"
            : env.defaultPort || "7000";
      const catalog = getCatalog();
      let selectedGame = catalog[0]?.id || "arena";

      root.innerHTML = `
        ${buildToolHeader(this, {
          extraActionsHtml: `
            <button type="button" class="btn btn-sm" id="btn-open-arcade">${Icons.svg("externalLink", "svg-ic-sm")} 전체화면 로비</button>
            <button type="button" class="btn btn-sm" id="btn-game-goto-lan">${Icons.svg("wifi", "svg-ic-sm")} 통합 입장 센터</button>
          `,
          helpHtml:
            "<div><strong>혼자하기</strong>는 서버 없이 지금 바로 시작됩니다. <strong>함께하기(멀티)</strong>는 통합 입장 센터의 <strong>이더넷 자동 합류 허브</strong> 또는 인터넷 <strong>기본 클라우드 서버(<code>good-etc-hub.onrender.com</code>)</strong>를 자동으로 이어받아 방 만들기·참가 화면을 엽니다.</div>",
        })}

        <div class="stat-strip">
          <span class="badge ${env.badgeClass}">${App.escapeHtml(env.label)}</span>
          <span class="badge badge-ok">8종 게임 준비 완료</span>
          <span class="badge badge-info" id="game-hub-badge">${
            env.needsWss
              ? `멀티 기본 서버: ${App.escapeHtml(initHost)}`
              : `멀티 자동 허브: ${App.escapeHtml(initHost)}:${App.escapeHtml(initPort)}`
          }</span>
        </div>

        <div id="game-live-rooms" class="drop-quick-rooms hidden"></div>

        <div class="game-deck-grid" id="game-deck-grid"></div>

        <div class="pane-box">
          <div class="pane-head">
            <div>
              <strong style="font-size:0.96rem;color:var(--text-1);" id="game-selected-name"></strong>
              <div id="game-selected-desc" style="font-size:0.8rem;color:var(--text-3);margin-top:2px;"></div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" class="btn btn-primary" id="btn-game-solo">${Icons.svg("play", "svg-ic-sm")} 혼자하기 (바로 시작)</button>
              <button type="button" class="btn" id="btn-game-multi">${Icons.svg("users", "svg-ic-sm")} 함께하기 (멀티 방)</button>
            </div>
          </div>
          <div id="game-status-msg" style="font-size:0.8rem;color:var(--text-3);"></div>
        </div>

        <details class="details-card">
          <summary>⚙ 멀티 서버 주소 변경 · 로컬 이더넷 방화벽(.bat TCP 7000 + UDP 47000)</summary>
          <div style="display:flex;flex-direction:column;gap:12px;">
            <div class="form-grid-2">
              <div>
                <label class="setting-label"><span>멀티 서버 호스트 (자동 동기화 · 필요 시 수정)</span></label>
                <input id="game-host-in" class="field is-mono" value="${App.escapeHtml(initHost)}" placeholder="good-etc-hub.onrender.com" />
              </div>
              <div>
                <label class="setting-label"><span>포트 (로컬 7000, 클라우드 443)</span></label>
                <input id="game-port-in" class="field is-mono" value="${App.escapeHtml(initPort)}" />
              </div>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="btn btn-sm" id="btn-game-wake">${Icons.svg("activity", "svg-ic-sm")} 서버 상태 확인</button>
              <button type="button" class="btn btn-sm" id="btn-game-save-host">${Icons.svg("cloud", "svg-ic-sm")} 클라우드 기본값 저장</button>
            </div>
            <hr style="border:0;border-top:1px solid var(--border-1);margin:2px 0;" />
            <div style="font-size:0.82rem;font-weight:800;color:var(--text-2);">이더넷 자동 탐지 · 호스팅용 Windows 방화벽 허용 (.bat — TCP 7000 + UDP 47000)</div>
            <div class="form-grid-2">
              <input id="fw-rule-name" class="field" value="GoodETC_LAN" placeholder="방화벽 규칙명" />
              <input id="fw-remote-ip" class="field is-mono" placeholder="허용 IP 제한 (비우면 전체 허용)" />
            </div>
            <pre id="fw-cmd-out" class="code-output" style="min-height:96px;"></pre>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="btn btn-sm" id="btn-fw-copy">${Icons.svg("copy", "svg-ic-sm")} 명령 복사</button>
              <button type="button" class="btn btn-sm" id="btn-fw-dl">${Icons.svg("download", "svg-ic-sm")} .bat 파일 저장</button>
            </div>
          </div>
        </details>
      `;
      wireToolHeader(root);

      const deckEl = root.querySelector("#game-deck-grid");
      const nameSpan = root.querySelector("#game-selected-name");
      const descSpan = root.querySelector("#game-selected-desc");
      const multiBtn = root.querySelector("#btn-game-multi");
      const hubBadge = root.querySelector("#game-hub-badge");
      const liveRoomsEl = root.querySelector("#game-live-rooms");
      const hostEl = root.querySelector("#game-host-in");
      const portEl = root.querySelector("#game-port-in");
      const statusEl = root.querySelector("#game-status-msg");
      const ruleEl = root.querySelector("#fw-rule-name");
      const remoteIpEl = root.querySelector("#fw-remote-ip");
      const fwOut = root.querySelector("#fw-cmd-out");

      function syncFromSharedHub(info) {
        if (!info || !info.host) return;
        if (env.needsWss && !info.isSecure) return;
        if (document.activeElement !== hostEl) hostEl.value = info.host;
        if (document.activeElement !== portEl) portEl.value = info.port;
        if (hubBadge) {
          hubBadge.className = `badge ${info.connected ? "badge-ok" : "badge-info"}`;
          hubBadge.textContent = info.isSecure
            ? `클라우드 허브${info.connected ? " 연결됨" : ""}: ${info.host}`
            : `이더넷 자동 허브${info.connected ? " 연결됨" : ""}: ${info.hostName && info.hostName !== info.host ? `${info.hostName} · ` : ""}${info.host}:${info.port}`;
        }
        updateFirewallCmd();
      }

      function renderLiveGameRooms() {
        if (!liveRoomsEl) return;
        const lanHub = window.GoodEtcLanHub?.hub;
        const gameRooms = (lanHub?.rooms || []).filter(
          (r) => r.feature && r.feature !== "drop",
        );
        if (!lanHub?.connected || !gameRooms.length) {
          liveRoomsEl.classList.add("hidden");
          liveRoomsEl.innerHTML = "";
          return;
        }
        liveRoomsEl.classList.remove("hidden");
        liveRoomsEl.innerHTML =
          '<span class="drop-quick-rooms-label">열린 멀티 게임 방 바로 입장:</span>' +
          gameRooms
            .map((r) => {
              const gInfo = catalog.find((g) => g.id === r.feature);
              const cnt = r.participants?.length ?? r.count ?? 0;
              return `<button type="button" class="btn btn-sm btn-primary" data-quick-game-room="${App.escapeHtml(r.id)}" data-quick-game-feat="${App.escapeHtml(r.feature)}">${App.escapeHtml(gInfo?.title || r.feature)} · ${App.escapeHtml(r.name || r.id)} (${cnt}명)</button>`;
            })
            .join("");
        liveRoomsEl
          .querySelectorAll("[data-quick-game-room]")
          .forEach((btn) => {
            btn.onclick = () => {
              const rid = btn.dataset.quickGameRoom;
              const feat = btn.dataset.quickGameFeat || "arena";
              const base = `${App.gameBaseDirHref()}index.html`;
              const params = new URLSearchParams();
              if (feat !== "arena") params.set("game", feat);
              params.set("mode", "multi");
              if (feat === "fortress") params.set("role", "client");
              params.set("room", rid);
              const srv = getServerParam();
              if (srv) params.set("server", srv);
              params.set("auto", "1");
              openUrl(`${base}?${params.toString()}`);
            };
          });
      }

      function renderDeck() {
        deckEl.innerHTML = catalog
          .map(
            (g) => `
          <button type="button" class="game-deck-card ${g.id === selectedGame ? "is-active" : ""}" data-game-id="${App.escapeHtml(g.id)}">
            <strong>${App.escapeHtml(g.title)}</strong>
            <small>${App.escapeHtml(g.tag)} · ${g.multi ? "솔로 · 멀티" : "싱글 전용"}</small>
          </button>
        `,
          )
          .join("");
        deckEl.querySelectorAll("[data-game-id]").forEach((btn) => {
          btn.onclick = () => {
            selectedGame = btn.dataset.gameId;
            renderDeck();
          };
        });
        const cur = catalog.find((g) => g.id === selectedGame) || catalog[0];
        nameSpan.textContent = cur.title;
        descSpan.textContent =
          cur.sub ||
          (cur.multi
            ? "혼자 AI와 바로 즐기거나 멀티 방을 만들어 친구와 함께 플레이하세요."
            : "서버 없이 혼자 즐기는 스토리 액션 RPG입니다.");
        multiBtn.classList.toggle("hidden", !cur.multi);
      }

      function getServerParam() {
        const ep = App.parseNetworkEndpoint(hostEl.value, portEl.value, {
          path: "/hub",
        });
        if (!ep.host) return "";
        const proto = ep.isSecure ? "wss" : "ws";
        const omitPort =
          (ep.isSecure && ep.port === "443") ||
          (!ep.isSecure && ep.port === "80");
        return `${proto}://${ep.host}${omitPort ? "" : `:${ep.port}`}`;
      }

      function openUrl(url) {
        statusEl.textContent = `열린 화면: ${url}`;
        window.open(url, "_blank", "noopener,noreferrer");
      }

      function updateFirewallCmd() {
        const port = portEl.value.trim() || "7000";
        const rule = ruleEl.value.trim() || `GoodETC_LAN_${port}`;
        const rip = remoteIpEl.value.trim();
        fwOut.textContent = App.buildFirewallBatScript(
          port,
          rule,
          rip,
          String(window.GoodEtcLanHub?.mesh?.udpPort || 47000),
        );
      }

      root.querySelector("#btn-game-solo").onclick = () => {
        const base = `${App.gameBaseDirHref()}index.html`;
        const params = new URLSearchParams();
        if (selectedGame && selectedGame !== "arena") {
          params.set("game", selectedGame);
        }
        params.set("mode", "solo");
        openUrl(`${base}?${params.toString()}`);
      };

      multiBtn.onclick = () => {
        const base = `${App.gameBaseDirHref()}index.html`;
        const params = new URLSearchParams();
        params.set("lobby", "1");
        params.set("multi", selectedGame);
        const srv = getServerParam();
        if (srv) params.set("server", srv);
        openUrl(`${base}?${params.toString()}`);
      };

      root.querySelector("#btn-open-arcade").onclick = () => {
        const base = `${App.gameBaseDirHref()}index.html`;
        const params = new URLSearchParams();
        params.set("lobby", "1");
        const srv = getServerParam();
        if (srv) params.set("server", srv);
        openUrl(`${base}?${params.toString()}`);
      };

      root.querySelector("#btn-game-goto-lan").onclick = () =>
        UI.openTool("lanCenter");

      root.querySelector("#btn-game-wake").onclick = async () => {
        const ep = App.parseNetworkEndpoint(hostEl.value, portEl.value, {
          path: "/hub",
        });
        statusEl.textContent = `서버 상태 확인 중... (${ep.display})`;
        const res = await App.wakeCloudServer(ep);
        if (res.ok) {
          statusEl.textContent = `서버 온라인 (${res.elapsedMs}ms · 열린 방 ${res.rooms}개)`;
          UI.showToast(`게임 서버 응답 정상 (${res.elapsedMs}ms)!`, "success");
        } else {
          statusEl.textContent = `서버 응답 없음 (${res.error})`;
          UI.showToast(`서버 확인 실패: ${res.error}`, "warn");
        }
      };

      root.querySelector("#btn-game-save-host").onclick = () => {
        const saved = App.setCloudHubHost(hostEl.value);
        UI.showToast(
          saved
            ? `기본 서버 주소를 저장했습니다: ${saved}`
            : `기본값(${App.DEFAULT_CLOUD_HUB_HOST})으로 복원했습니다.`,
          "success",
        );
      };

      root.querySelector("#btn-fw-copy").onclick = async () => {
        await App.copyText(fwOut.textContent);
        UI.showToast("방화벽 허용 명령을 복사했습니다.", "success");
      };
      root.querySelector("#btn-fw-dl").onclick = () => {
        App.downloadFile("allow-goodetc-firewall.bat", fwOut.textContent);
        UI.showToast(
          ".bat 파일을 저장했습니다. 우클릭 후 관리자 권한으로 실행하세요.",
          "info",
        );
      };

      [portEl, ruleEl, remoteIpEl].forEach((el) =>
        el.addEventListener("input", updateFirewallCmd),
      );
      window.addEventListener("goodetc:lan-hub-changed", (ev) => {
        if (ev?.detail) syncFromSharedHub(ev.detail);
        renderLiveGameRooms();
      });
      if (window.GoodEtcLanHub?.hub?.listeners) {
        window.GoodEtcLanHub.hub.listeners.add(renderLiveGameRooms);
      }
      renderDeck();
      if (activeHub) syncFromSharedHub(activeHub);
      renderLiveGameRooms();
      updateFirewallCmd();
      window.GoodEtcLanHub?.ensureAutoConnect?.({ force: false });

      if (window.GoodEtcContextMenu && !root._gameCtxWired) {
        root._gameCtxWired = true;
        window.GoodEtcContextMenu.register({
          id: "game-deck-card",
          priority: 75,
          selector: ".game-deck-card[data-game-id]",
          build({ matchedEl }) {
            const gId = matchedEl.dataset.gameId;
            const info = catalog.find((g) => g.id === gId);
            if (!info) return null;
            const selectFirst = () => {
              selectedGame = gId;
              renderDeck();
            };
            return {
              anchor: matchedEl,
              items: [
                {
                  icon: "play",
                  label: `${info.title} · 혼자하기 바로 시작`,
                  magic: true,
                  run: () => {
                    selectFirst();
                    root.querySelector("#btn-game-solo")?.click();
                  },
                },
                ...(info.multi !== false
                  ? [
                      {
                        icon: "users",
                        label: "함께하기 (멀티 방 열기)",
                        run: () => {
                          selectFirst();
                          root.querySelector("#btn-game-multi")?.click();
                        },
                      },
                    ]
                  : []),
              ],
            };
          },
        });
      }
    },
  });
})();
