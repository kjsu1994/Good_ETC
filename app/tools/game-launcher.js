/* =========================================================================
   Good ETC Studio OS — Arcade 2.0 Game Launcher
   Reuses window.GoodEtcGame.GAME_CATALOG (single source of truth) and
   provides Solo/Host/Join launch, Local IP vs GitHub Pages awareness,
   and collapsible Windows Firewall .bat helper.
   ========================================================================= */
(function () {
  "use strict";

  const App = window.GoodEtcApp;
  const Icons = window.GoodEtcIcons;
  const UI = window.GoodEtcUI;

  const FALLBACK_CATALOG = [
    {
      id: "arena",
      title: "네온 아레나",
      tag: "탑다운 슈터",
      mode: "솔로/멀티",
    },
    {
      id: "fortress",
      title: "포트리스 포격전",
      tag: "턴제 포물선",
      mode: "솔로/멀티",
    },
    {
      id: "defense",
      title: "웨이브 디펜스",
      tag: "타워/협동",
      mode: "솔로/멀티",
    },
    { id: "rpg", title: "크로니클 RPG", tag: "모험/전투", mode: "솔로" },
    { id: "omok", title: "오목", tag: "보드 대전", mode: "AI/멀티" },
    { id: "tetris", title: "테트리스", tag: "퍼즐 배틀", mode: "솔로/멀티" },
    { id: "chess", title: "체스", tag: "전략 보드", mode: "AI/멀티" },
    { id: "janggi", title: "장기", tag: "전통 전략", mode: "AI/멀티" },
  ];

  function getCatalog() {
    const raw = window.GoodEtcGame?.GAME_CATALOG;
    if (Array.isArray(raw) && raw.length) {
      return raw.map((g) => ({
        id: g.id || g.key,
        title: g.title || g.name || g.id,
        tag: g.genre || g.subtitle || g.tagline || "아케이드",
        mode: g.soloOnly ? "솔로" : "솔로 · 멀티",
      }));
    }
    return FALLBACK_CATALOG;
  }

  UI.registerTool({
    id: "game",
    title: "게임 아케이드 런처",
    shortTitle: "게임 아케이드",
    subtitle:
      "8종 웹 게임 즉시 실행, 호스트/참가 링크 생성 및 로컬 방화벽 도우미",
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
    mount(root, { buildToolHeader, wireToolHeader }) {
      const env = App.detectAppEnvironment();
      const savedCloud = App.getCloudHubHost();
      const catalog = getCatalog();
      let selectedGame = catalog[0]?.id || "arena";

      root.innerHTML = `
        ${buildToolHeader(this, {
          extraActionsHtml: `<button type="button" class="btn btn-sm" id="btn-game-goto-lan">${Icons.svg("wifi", "svg-ic-sm")} 통합 입장 센터</button>`,
          helpHtml:
            "<div><strong>솔로 플레이</strong>는 서버 없이 어디서나(파일·로컬·GitHub Pages) 즉시 실행됩니다. <strong>멀티 플레이</strong>는 로컬 PC IP 접속 시 <code>game/server.py</code>(포트 7000)로, GitHub Pages 접속 시 기본 클라우드 서버(<code>good-etc-hub.onrender.com</code>)로 자동 연결되며 필요 시 주소를 직접 수정할 수 있습니다.</div>",
        })}

        <div class="game-hero-strip">
          <div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;">
              <strong style="font-size:1.05rem;">Good ETC Arcade 2.0</strong>
              <span class="badge ${env.badgeClass}">${App.escapeHtml(env.label)}</span>
              <span class="badge badge-ok">8종 게임 준비 완료</span>
              ${env.needsWss ? `<span class="badge badge-info">클라우드 기본: ${App.escapeHtml(savedCloud)}</span>` : ""}
            </div>
            <div style="font-size:0.84rem;color:var(--text-2);">로비에서 원하는 게임을 고르거나, 아래 덱에서 솔로/멀티로 바로 입장하세요.</div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-primary" id="btn-open-arcade">${Icons.svg("play", "svg-ic-sm")} 아케이드 로비 열기</button>
          </div>
        </div>

        <div class="game-deck-grid" id="game-deck-grid"></div>

        <div class="pane-box">
          <div class="pane-head">
            <strong>선택한 게임 실행 (<span id="game-selected-name"></span>)</strong>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="btn btn-sm btn-primary" id="btn-game-solo">${Icons.svg("play", "svg-ic-sm")} 혼자하기 (솔로)</button>
              <button type="button" class="btn btn-sm" id="btn-game-host">방 만들기 (호스트)</button>
              <button type="button" class="btn btn-sm" id="btn-game-join">서버 입장하기</button>
              <button type="button" class="btn btn-sm" id="btn-game-wake">${Icons.svg("activity", "svg-ic-sm")} 서버 확인</button>
              <button type="button" class="btn btn-sm" id="btn-game-save-host">${Icons.svg("cloud", "svg-ic-sm")} 기본값 저장</button>
            </div>
          </div>
          <div class="form-grid-2">
            <div>
              <label class="setting-label"><span>멀티 서버 호스트 (${env.needsWss ? "기본 클라우드 · 필요 시 수정" : "로컬 PC IP 또는 클라우드 도메인"})</span></label>
              <input id="game-host-in" class="field is-mono" value="${App.escapeHtml(env.needsWss ? savedCloud : env.defaultHost || "127.0.0.1")}" placeholder="${env.needsWss ? "good-etc-hub.onrender.com" : "예: 192.168.1.50"}" />
            </div>
            <div>
              <label class="setting-label"><span>포트 (로컬 7000, 클라우드 HTTPS는 443)</span></label>
              <input id="game-port-in" class="field is-mono" value="${App.escapeHtml(env.needsWss ? "443" : env.defaultPort || "7000")}" />
            </div>
          </div>
          <div id="game-status-msg" style="font-size:0.8rem;color:var(--text-3);"></div>
        </div>

        <details class="details-card">
          <summary>로컬 멀티용 Windows 방화벽 허용 명령 (.bat 다운로드)</summary>
          <div style="display:flex;flex-direction:column;gap:8px;">
            <div class="form-grid-2">
              <input id="fw-rule-name" class="field" value="GoodETC_Game_7000" placeholder="방화벽 규칙명" />
              <input id="fw-remote-ip" class="field is-mono" placeholder="허용 IP 제한 (비우면 전체 허용)" />
            </div>
            <pre id="fw-cmd-out" class="code-output" style="min-height:92px;"></pre>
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
      const hostEl = root.querySelector("#game-host-in");
      const portEl = root.querySelector("#game-port-in");
      const statusEl = root.querySelector("#game-status-msg");
      const ruleEl = root.querySelector("#fw-rule-name");
      const remoteIpEl = root.querySelector("#fw-remote-ip");
      const fwOut = root.querySelector("#fw-cmd-out");

      function renderDeck() {
        deckEl.innerHTML = catalog
          .map(
            (g) => `
          <button type="button" class="game-deck-card ${g.id === selectedGame ? "is-active" : ""}" data-game-id="${App.escapeHtml(g.id)}">
            <strong>${App.escapeHtml(g.title)}</strong>
            <small>${App.escapeHtml(g.tag)} · ${App.escapeHtml(g.mode)}</small>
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
        const cur = catalog.find((g) => g.id === selectedGame);
        nameSpan.textContent = cur ? cur.title : selectedGame;
      }

      function openGameUrl(url) {
        statusEl.textContent = `실행 URL: ${url}`;
        window.open(url, "_blank", "noopener,noreferrer");
      }

      function buildGameHref(mode) {
        const base = `${App.gameBaseDirHref()}index.html`;
        const params = new URLSearchParams();
        if (selectedGame && selectedGame !== "arena") {
          params.set("game", selectedGame);
        }
        if (mode === "solo" || selectedGame === "rpg") {
          params.set("mode", "solo");
        } else {
          params.set("mode", "multi");
          if (mode === "host" && selectedGame === "fortress") {
            params.set("role", "host");
          }
          const ep = App.parseNetworkEndpoint(hostEl.value, portEl.value, {
            path: "/ws",
          });
          if (ep.host) params.set("host", ep.host);
          if (ep.port) params.set("port", ep.port);
          if (ep.isSecure) {
            params.set(
              "server",
              `wss://${ep.host}${ep.port === "443" ? "" : `:${ep.port}`}`,
            );
          }
          params.set("auto", "1");
        }
        return `${base}?${params.toString()}`;
      }

      function updateFirewallCmd() {
        const port = portEl.value.trim() || "7000";
        const rule = ruleEl.value.trim() || `GoodETC_Game_${port}`;
        const rip = remoteIpEl.value.trim();
        const ipClause = rip ? ` remoteip=${rip}` : "";
        fwOut.textContent = `@echo off\nnetsh advfirewall firewall delete rule name="${rule}" >nul 2>&1\nnetsh advfirewall firewall add rule name="${rule}" dir=in action=allow protocol=TCP localport=${port}${ipClause}\necho 방화벽 규칙 [${rule}] (TCP ${port}) 적용 완료!\npause`;
      }

      root.querySelector("#btn-open-arcade").onclick = () => {
        const ep = App.parseNetworkEndpoint(hostEl.value, portEl.value, {
          path: "/hub",
        });
        const qs =
          ep.host && env.needsWss
            ? `?server=${encodeURIComponent(`wss://${ep.host}${ep.port === "443" ? "" : `:${ep.port}`}`)}`
            : "";
        openGameUrl(`${App.gameBaseDirHref()}index.html${qs}`);
      };
      root.querySelector("#btn-game-solo").onclick = () =>
        openGameUrl(buildGameHref("solo"));
      root.querySelector("#btn-game-host").onclick = () =>
        openGameUrl(buildGameHref("host"));
      root.querySelector("#btn-game-join").onclick = () =>
        openGameUrl(buildGameHref("join"));
      root.querySelector("#btn-game-wake").onclick = async () => {
        const ep = App.parseNetworkEndpoint(hostEl.value, portEl.value, {
          path: "/hub",
        });
        statusEl.textContent = `서버 확인 중... (${ep.display})`;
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
      root.querySelector("#btn-game-goto-lan").onclick = () =>
        UI.openTool("lanCenter");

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
      renderDeck();
      updateFirewallCmd();
    },
  });
})();
