/* =========================================================================
   Good ETC Studio OS — Multi-Scene 3D Screensaver
   Scenes:
     1) papertrails — Papertrails 3D Pop-up Village (MIT by xikhar)
     2) boilerRoom  — The Boiler Room 3D Gaussian Splat (MIT by Isaac Mason)
   - Zero-Double-WebGL: swaps single iframe on scene change
   - Hot-pause on tab switch (GPU 0% + 0.1s instant resume) & full about:blank
     unload on tab close
   - Adaptive Auto-Hide Glass HUD (3.2s), Clock/Weather Overlay, Fullscreen
     Immersion (ESC return), and Idle Auto-Start Watcher
   ========================================================================= */
(function () {
  "use strict";

  const App = window.GoodEtcApp;
  const Icons = window.GoodEtcIcons;
  const UI = window.GoodEtcUI;

  const HUD_HIDE_DELAY_MS = 3200;

  const SCREENSAVER_SCENES = {
    papertrails: {
      id: "papertrails",
      label: "종이 마을",
      fullTitle: "Papertrails 3D 팝업북",
      icon: "compass",
      onlineUrl: "https://xikhar.github.io/papertrails/",
      loadingText: "종이 세계를 펼치는 중...",
      buildUrl(prefs, seedOverride = null) {
        const base = new URL(
          "screensaver/papertrails/index.html",
          window.location.href,
        );
        const params = new URLSearchParams();
        params.set("autowalk", prefs.autoWalk !== false ? "1" : "0");
        params.set("hint", "0");
        params.set("quality", prefs.quality || "low");
        params.set("mute", prefs.mute === false ? "0" : "1");
        if (prefs.night) params.set("night", "1");
        if (seedOverride !== null && Number.isFinite(seedOverride)) {
          params.set("seed", String(seedOverride));
        }
        base.search = params.toString();
        return base.toString();
      },
    },
    boilerRoom: {
      id: "boilerRoom",
      label: "보일러실",
      fullTitle: "The Boiler Room 3D 스플랫",
      icon: "flame",
      onlineUrl: "https://isaac-mason.github.io/the-boiler-room/",
      loadingText: "보일러실 불씨를 피우는 중...",
      buildUrl(prefs) {
        const base = new URL(
          "screensaver/boiler-room/index.html",
          window.location.href,
        );
        const params = new URLSearchParams();
        params.set("embed", "1");
        params.set("quality", prefs.quality || "low");
        params.set("autoorbit", prefs.autoOrbit !== false ? "1" : "0");
        if (prefs.boilerBlaze) params.set("blaze", "1");
        base.search = params.toString();
        return base.toString();
      },
    },
  };

  let activeSection = null;
  let idleLastActivity = Date.now();
  let idleTimerId = null;
  let returnView = null;
  let topbarPopoverOpen = false;
  let syncTopbarUi = null;

  const QUICK_IDLE_OPTIONS = [
    { mins: 0, label: "끔" },
    { mins: 3, label: "3분" },
    { mins: 5, label: "5분" },
    { mins: 10, label: "10분" },
    { mins: 15, label: "15분" },
  ];

  function resolveScene(id) {
    return SCREENSAVER_SCENES[id] || SCREENSAVER_SCENES.papertrails;
  }

  function buildPapertrailsUrl(prefs, seedOverride = null) {
    return SCREENSAVER_SCENES.papertrails.buildUrl(prefs, seedOverride);
  }

  function buildSceneUrl(prefs, seedOverride = null) {
    const scene = resolveScene(prefs?.scene);
    return scene.buildUrl(prefs || {}, seedOverride);
  }

  function formatScreensaverClock() {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, "0");
    const mm = String(now.getMinutes()).padStart(2, "0");
    const days = ["일", "월", "화", "수", "목", "금", "토"];
    const dateStr = `${now.getMonth() + 1}월 ${now.getDate()}일 (${days[now.getDay()]})`;
    const weatherEl = document.getElementById("topbar-weather");
    const weatherText = weatherEl ? weatherEl.textContent.trim() : "";
    const cleanWeather =
      weatherText && !weatherText.includes("불러오는 중") ? weatherText : "";
    return { timeStr: `${hh}:${mm}`, dateStr, weatherStr: cleanWeather };
  }

  function closeTopbarPopover() {
    topbarPopoverOpen = false;
    const pop = document.getElementById("topbar-ss-popover");
    const menuBtn = document.getElementById("btn-topbar-ss-menu");
    if (pop) pop.classList.add("hidden");
    if (menuBtn) menuBtn.setAttribute("aria-expanded", "false");
  }

  function launchQuick(opts = {}) {
    closeTopbarPopover();
    const curView =
      typeof UI.getActiveView === "function" ? UI.getActiveView() : "home";
    if (curView && curView !== "screensaver") {
      returnView = curView;
    } else if (opts.fromIdle && !returnView) {
      returnView = "home";
    }
    idleLastActivity = Date.now();
    const openOpts = {
      fullscreen: true,
      fromIdle: Boolean(opts.fromIdle),
    };
    if (opts.scene && SCREENSAVER_SCENES[opts.scene]) {
      openOpts.scene = opts.scene;
    }
    UI.openTool("screensaver", openOpts);
  }

  function initTopbarQuickScreensaver() {
    const wrap = document.getElementById("topbar-ss-wrap");
    const launchBtn = document.getElementById("btn-topbar-screensaver");
    const menuBtn = document.getElementById("btn-topbar-ss-menu");
    const popover = document.getElementById("topbar-ss-popover");
    const dotEl = document.getElementById("topbar-ss-dot");
    if (!wrap || !launchBtn || !menuBtn || !popover) return;

    const renderPopover = () => {
      const prefs = App.getScreensaverPrefs();
      const curScene = resolveScene(prefs.scene);
      const idleMins = Number(prefs.idleMinutes || 0);

      if (dotEl) dotEl.classList.toggle("hidden", idleMins <= 0);
      const tipText =
        idleMins > 0
          ? `화면보호기 바로 실행 · ${curScene.label} · ${idleMins}분 자동 (Alt+S)`
          : `화면보호기 바로 실행 · ${curScene.label} (Alt+S)`;
      launchBtn.setAttribute("data-tip", tipText);
      launchBtn.setAttribute("aria-label", tipText);

      const sceneRows = Object.values(SCREENSAVER_SCENES)
        .map((sc) => {
          const isCur = sc.id === curScene.id;
          return `
            <button type="button" class="topbar-ss-scene-item ${isCur ? "is-active" : ""}" data-top-ss-launch="${sc.id}" role="menuitem">
              <span class="topbar-ss-scene-main">
                ${Icons.svg(sc.icon, "svg-ic-sm")}
                <span>${App.escapeHtml(sc.label)}</span>
              </span>
              <span class="topbar-ss-scene-sub">${isCur ? "기본 · 실행" : "실행"}</span>
            </button>
          `;
        })
        .join("");

      const idleChips = QUICK_IDLE_OPTIONS.map(
        (opt) => `
          <button type="button" class="topbar-ss-idle-chip ${idleMins === opt.mins ? "is-active" : ""}" data-top-ss-idle="${opt.mins}">
            ${opt.label}
          </button>
        `,
      ).join("");

      popover.innerHTML = `
        <div class="topbar-ss-pop-head">
          <span>화면보호기 바로 실행</span>
          <kbd>Alt+S</kbd>
        </div>
        <div class="topbar-ss-scene-list">${sceneRows}</div>
        <div class="topbar-ss-idle-block">
          <div class="topbar-ss-pop-head">
            <span>자리비움 자동실행</span>
            <span>${idleMins > 0 ? `${idleMins}분` : "꺼짐"}</span>
          </div>
          <div class="topbar-ss-idle-chips">${idleChips}</div>
        </div>
        <div class="topbar-ss-pop-foot">
          <button type="button" class="btn btn-sm" id="btn-top-ss-open-tab">
            ${Icons.svg("monitor", "svg-ic-sm")} <span>화면보호기 탭에서 열기</span>
          </button>
        </div>
      `;

      popover.querySelectorAll("[data-top-ss-launch]").forEach((btn) => {
        btn.onclick = () => launchQuick({ scene: btn.dataset.topSsLaunch });
      });

      popover.querySelectorAll("[data-top-ss-idle]").forEach((btn) => {
        btn.onclick = () => {
          const mins = Number(btn.dataset.topSsIdle) || 0;
          App.setScreensaverPrefs({ idleMinutes: mins });
          idleLastActivity = Date.now();
          UI.showToast(
            mins
              ? `${mins}분 동안 자리 비움 시 화면보호기가 자동 실행됩니다.`
              : "자리 비움 자동 실행을 껐습니다.",
            "info",
          );
          renderPopover();
        };
      });

      const openTabBtn = popover.querySelector("#btn-top-ss-open-tab");
      if (openTabBtn) {
        openTabBtn.onclick = () => {
          closeTopbarPopover();
          returnView = null;
          UI.openTool("screensaver");
        };
      }
    };

    syncTopbarUi = renderPopover;

    const togglePopover = () => {
      if (topbarPopoverOpen) {
        closeTopbarPopover();
        return;
      }
      UI.closeOverlays();
      renderPopover();
      topbarPopoverOpen = true;
      popover.classList.remove("hidden");
      menuBtn.setAttribute("aria-expanded", "true");
    };

    launchBtn.addEventListener("click", () => launchQuick());
    launchBtn.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      togglePopover();
    });
    menuBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      togglePopover();
    });

    document.addEventListener("pointerdown", (e) => {
      if (topbarPopoverOpen && !wrap.contains(e.target)) {
        closeTopbarPopover();
      }
    });

    window.addEventListener("goodetc:screensaver-prefs-changed", renderPopover);
    renderPopover();
  }

  function initIdleWatcher() {
    if (idleTimerId) return;
    const markActive = () => {
      idleLastActivity = Date.now();
    };
    ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"].forEach(
      (evt) => {
        window.addEventListener(evt, markActive, { passive: true });
      },
    );
    idleTimerId = setInterval(() => {
      if (document.hidden) return;
      const prefs = App.getScreensaverPrefs();
      const mins = Number(prefs.idleMinutes || 0);
      if (!mins || mins <= 0) return;
      if (activeSection && !activeSection.classList.contains("hidden")) return;
      const elapsedMin = (Date.now() - idleLastActivity) / 60000;
      if (elapsedMin >= mins) {
        launchQuick({ fromIdle: true });
      }
    }, 10000);
  }

  UI.registerTool({
    id: "screensaver",
    title: "화면보호기",
    shortTitle: "화면보호기",
    subtitle:
      "종이 마을 · 보일러실 3D 힐링 씬 · 감성 시계 · 전체화면 몰입 모드",
    group: "network",
    icon: "monitor",
    keywords: [
      "screensaver",
      "papertrails",
      "boiler",
      "3d",
      "wallpaper",
      "idle",
      "clock",
      "화면보호기",
      "종이",
      "보일러",
      "불멍",
      "휴식",
      "시계",
    ],
    mount(root, { buildToolHeader, wireToolHeader }) {
      const env = App.detectAppEnvironment();
      let prefs = App.getScreensaverPrefs();
      let currentSceneId = resolveScene(prefs.scene).id;
      let currentSeed = null;
      let isFullscreen = false;
      let hudHideTimer = null;
      let hudHovering = false;
      let clockTimer = null;
      let liveState = {
        autoWalk: prefs.autoWalk !== false,
        night: Boolean(prefs.night),
        musicOn: prefs.mute === false,
        autoOrbit: prefs.autoOrbit !== false,
        blaze: Boolean(prefs.boilerBlaze),
      };

      const sceneSwitchHtml = Object.values(SCREENSAVER_SCENES)
        .map(
          (sc) => `
          <button type="button" class="ss-scene-btn ${sc.id === currentSceneId ? "is-active" : ""}" data-ss-scene="${sc.id}">
            ${Icons.svg(sc.icon, "svg-ic-sm")} <span>${sc.label}</span>
          </button>
        `,
        )
        .join("");

      root.innerHTML = `
        ${buildToolHeader(this, {
          extraActionsHtml: `
            <div class="ss-scene-switch" role="group" aria-label="화면보호기 테마 선택">${sceneSwitchHtml}</div>
            <button type="button" class="btn btn-sm btn-primary" id="btn-ss-fullscreen-top">${Icons.svg("maximize", "svg-ic-sm")} 전체화면</button>
          `,
          helpHtml:
            "<div><strong>멀티 3D 화면보호기</strong> — <strong>종이 마을</strong>(Papertrails · MIT): 자동 산책 · 클릭/WASD 탐험 · <code>N</code> 낮/밤 · <code>V</code> 시점 · <code>M</code> 피아노 음악. <strong>보일러실</strong>(The Boiler Room · MIT): 검댕이들이 석탄을 나르는 3D Gaussian Splat 화덕 · 드래그로 시점 회전 · 생명체/석탄 톡 클릭 가능. 다른 탭으로 이동하면 GPU 루프가 즉시 일시정지됩니다.</div>",
        })}

        <div class="ss-stage" id="ss-stage" data-native-context="1">
          ${
            env.isFile
              ? `
            <div class="ss-file-fallback">
              <div class="ss-fallback-ic">${Icons.svg("monitor", "svg-ic-lg")}</div>
              <h3>로컬 파일(file://)에서는 브라우저 보안상 3D 에셋 로딩이 제한됩니다</h3>
              <p>Docker(<code>localhost:8085</code>) · <code>GoodETC_Launcher.exe</code> · <code>python game/server.py</code> · GitHub Pages 환경에서는 100% 오프라인으로 즉시 실행됩니다.</p>
              <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;">
                <a class="btn btn-primary" href="${SCREENSAVER_SCENES.papertrails.onlineUrl}" target="_blank" rel="noopener noreferrer">${Icons.svg("externalLink", "svg-ic-sm")} 종이 마을 온라인</a>
                <a class="btn" href="${SCREENSAVER_SCENES.boilerRoom.onlineUrl}" target="_blank" rel="noopener noreferrer">${Icons.svg("externalLink", "svg-ic-sm")} 보일러실 온라인</a>
              </div>
            </div>
          `
              : `
            <iframe
              id="ss-iframe"
              class="ss-iframe"
              title="Good ETC 3D 화면보호기"
              allow="autoplay; fullscreen"
              data-native-context="1"
            ></iframe>

            <div class="ss-loading" id="ss-loading">
              <span class="u-loader-dots" aria-hidden="true"><span></span><span></span><span></span></span>
              <span id="ss-loading-text">${resolveScene(currentSceneId).loadingText}</span>
            </div>

            <!-- Minimalist Aesthetic Clock / Date / Weather Overlay -->
            <div class="ss-clock-overlay ${prefs.showClock === false ? "hidden" : ""}" id="ss-clock-overlay">
              <div class="ss-clock-time" id="ss-clock-time">--:--</div>
              <div class="ss-clock-meta">
                <span id="ss-clock-date"></span>
                <span id="ss-clock-weather"></span>
              </div>
            </div>

            <!-- Fullscreen ESC Exit Hint -->
            <div class="ss-esc-hint" id="ss-esc-hint">ESC 또는 닫기 버튼으로 작업 화면으로 돌아갑니다</div>

            <!-- Auto-Hiding Context-Aware Glass HUD -->
            <div class="ss-hud" id="ss-hud">
              <button type="button" class="ss-hud-btn" id="btn-ss-hud-scene" title="화면보호기 테마 전환">
                ${Icons.svg(currentSceneId === "boilerRoom" ? "compass" : "flame", "svg-ic-sm")}
                <span id="ss-hud-scene-label">${currentSceneId === "boilerRoom" ? "종이 마을로" : "보일러실로"}</span>
              </button>
              <span class="ss-hud-sep"></span>

              <!-- Papertrails-Only Controls -->
              <button type="button" class="ss-hud-btn ss-ctrl-papertrails ${liveState.autoWalk ? "is-on" : ""}" id="btn-ss-autowalk" title="자동 산책 ON/OFF">
                ${Icons.svg("compass", "svg-ic-sm")} <span>자동 산책</span>
              </button>
              <button type="button" class="ss-hud-btn ss-ctrl-papertrails ${liveState.night ? "is-on" : ""}" id="btn-ss-night" title="낮 / 밤 전환 (N)">
                ${Icons.svg(liveState.night ? "sun" : "moon", "svg-ic-sm")} <span>${liveState.night ? "낮" : "밤"}</span>
              </button>
              <button type="button" class="ss-hud-btn ss-ctrl-papertrails" id="btn-ss-view" title="카메라 시점 전환 (V)">
                ${Icons.svg("eye", "svg-ic-sm")} <span>시점</span>
              </button>
              <button type="button" class="ss-hud-btn ss-ctrl-papertrails ${liveState.musicOn ? "is-on" : ""}" id="btn-ss-music" title="피아노 음악 ON/OFF (M)">
                ${Icons.svg(liveState.musicOn ? "volume2" : "volumeX", "svg-ic-sm")} <span>음악</span>
              </button>
              <button type="button" class="ss-hud-btn ss-ctrl-papertrails" id="btn-ss-seed" title="새로운 종이 세계 생성">
                ${Icons.svg("refresh", "svg-ic-sm")} <span>새 세계</span>
              </button>

              <!-- Boiler Room-Only Controls -->
              <button type="button" class="ss-hud-btn ss-ctrl-boiler ${liveState.autoOrbit ? "is-on" : ""}" id="btn-ss-autoorbit" title="부드러운 자동 카메라 ON/OFF">
                ${Icons.svg("eye", "svg-ic-sm")} <span>자동 카메라</span>
              </button>
              <button type="button" class="ss-hud-btn ss-ctrl-boiler ${liveState.blaze ? "is-on" : ""}" id="btn-ss-blaze" title="화덕 불꽃 화력 부스트">
                ${Icons.svg("flame", "svg-ic-sm")} <span>불꽃 부스트</span>
              </button>
              <button type="button" class="ss-hud-btn ss-ctrl-boiler" id="btn-ss-resetcam" title="기본 시점으로 되돌리기">
                ${Icons.svg("refresh", "svg-ic-sm")} <span>시점 리셋</span>
              </button>

              <!-- Common Controls -->
              <button type="button" class="ss-hud-btn ${prefs.showClock !== false ? "is-on" : ""}" id="btn-ss-clock" title="시계 오버레이 표시/숨김">
                ${Icons.svg("clock", "svg-ic-sm")} <span>시계</span>
              </button>
              <span class="ss-hud-sep"></span>
              <select id="sel-ss-quality" class="ss-hud-select" title="렌더링 품질">
                <option value="low" ${prefs.quality === "low" || !prefs.quality ? "selected" : ""}>화질: 저전력 (권장)</option>
                <option value="med" ${prefs.quality === "med" ? "selected" : ""}>화질: 균형</option>
                <option value="high" ${prefs.quality === "high" ? "selected" : ""}>화질: 고품질</option>
              </select>
              <select id="sel-ss-idle" class="ss-hud-select" title="자리 비움 시 화면보호기 자동 실행">
                <option value="0" ${Number(prefs.idleMinutes) === 0 ? "selected" : ""}>자동실행: 끔</option>
                <option value="3" ${Number(prefs.idleMinutes) === 3 ? "selected" : ""}>자리비움 3분</option>
                <option value="5" ${Number(prefs.idleMinutes) === 5 ? "selected" : ""}>자리비움 5분</option>
                <option value="10" ${Number(prefs.idleMinutes) === 10 ? "selected" : ""}>자리비움 10분</option>
                <option value="15" ${Number(prefs.idleMinutes) === 15 ? "selected" : ""}>자리비움 15분</option>
                <option value="30" ${Number(prefs.idleMinutes) === 30 ? "selected" : ""}>자리비움 30분</option>
              </select>
              <button type="button" class="ss-hud-btn is-accent" id="btn-ss-fullscreen" title="전체화면 전환">
                ${Icons.svg("maximize", "svg-ic-sm")} <span>전체화면</span>
              </button>
            </div>
          `
          }
        </div>
      `;
      wireToolHeader(root);

      const stage = root.querySelector("#ss-stage");
      const iframe = root.querySelector("#ss-iframe");
      const loadingEl = root.querySelector("#ss-loading");
      const loadingTextEl = root.querySelector("#ss-loading-text");
      const hudEl = root.querySelector("#ss-hud");
      const escHintEl = root.querySelector("#ss-esc-hint");
      const clockOverlay = root.querySelector("#ss-clock-overlay");
      const clockTimeEl = root.querySelector("#ss-clock-time");
      const clockDateEl = root.querySelector("#ss-clock-date");
      const clockWeatherEl = root.querySelector("#ss-clock-weather");
      const btnHudScene = root.querySelector("#btn-ss-hud-scene");
      const btnAutoWalk = root.querySelector("#btn-ss-autowalk");
      const btnNight = root.querySelector("#btn-ss-night");
      const btnView = root.querySelector("#btn-ss-view");
      const btnMusic = root.querySelector("#btn-ss-music");
      const btnSeed = root.querySelector("#btn-ss-seed");
      const btnAutoOrbit = root.querySelector("#btn-ss-autoorbit");
      const btnBlaze = root.querySelector("#btn-ss-blaze");
      const btnResetCam = root.querySelector("#btn-ss-resetcam");
      const btnClock = root.querySelector("#btn-ss-clock");
      const btnFs = root.querySelector("#btn-ss-fullscreen");
      const btnFsTop = root.querySelector("#btn-ss-fullscreen-top");
      const selQuality = root.querySelector("#sel-ss-quality");
      const selIdle = root.querySelector("#sel-ss-idle");

      function sendCmd(cmd, value) {
        if (!iframe || !iframe.contentWindow) return;
        const msgType =
          currentSceneId === "papertrails"
            ? "papertrails:cmd"
            : "screensaver:cmd";
        try {
          iframe.contentWindow.postMessage({ type: msgType, cmd, value }, "*");
        } catch (_err) {
          // ignore
        }
      }

      function syncHudButtons() {
        const isPaper = currentSceneId === "papertrails";
        root.querySelectorAll("[data-ss-scene]").forEach((btn) => {
          btn.classList.toggle(
            "is-active",
            btn.dataset.ssScene === currentSceneId,
          );
        });
        root.querySelectorAll(".ss-ctrl-papertrails").forEach((el) => {
          el.classList.toggle("hidden", !isPaper);
        });
        root.querySelectorAll(".ss-ctrl-boiler").forEach((el) => {
          el.classList.toggle("hidden", isPaper);
        });
        if (btnHudScene) {
          const other = isPaper
            ? SCREENSAVER_SCENES.boilerRoom
            : SCREENSAVER_SCENES.papertrails;
          btnHudScene.innerHTML = `${Icons.svg(other.icon, "svg-ic-sm")} <span>${other.label}</span>`;
          btnHudScene.title = `${other.label} 화면보호기로 전환`;
        }
        if (btnAutoWalk) {
          btnAutoWalk.classList.toggle("is-on", Boolean(liveState.autoWalk));
        }
        if (btnNight) {
          btnNight.classList.toggle("is-on", Boolean(liveState.night));
          btnNight.innerHTML = `${Icons.svg(liveState.night ? "sun" : "moon", "svg-ic-sm")} <span>${liveState.night ? "낮" : "밤"}</span>`;
        }
        if (btnMusic) {
          btnMusic.classList.toggle("is-on", Boolean(liveState.musicOn));
          btnMusic.innerHTML = `${Icons.svg(liveState.musicOn ? "volume2" : "volumeX", "svg-ic-sm")} <span>음악</span>`;
        }
        if (btnAutoOrbit) {
          btnAutoOrbit.classList.toggle("is-on", Boolean(liveState.autoOrbit));
        }
        if (btnBlaze) {
          btnBlaze.classList.toggle("is-on", Boolean(liveState.blaze));
        }
        if (btnClock) {
          btnClock.classList.toggle("is-on", prefs.showClock !== false);
        }
        if (clockOverlay) {
          clockOverlay.classList.toggle("hidden", prefs.showClock === false);
        }
        if (btnFs) {
          btnFs.innerHTML = isFullscreen
            ? `${Icons.svg("minimize", "svg-ic-sm")} <span>닫기 (ESC)</span>`
            : `${Icons.svg("maximize", "svg-ic-sm")} <span>전체화면</span>`;
        }
      }

      function updateClock() {
        if (!clockTimeEl) return;
        const { timeStr, dateStr, weatherStr } = formatScreensaverClock();
        clockTimeEl.textContent = timeStr;
        if (clockDateEl) clockDateEl.textContent = dateStr;
        if (clockWeatherEl) {
          clockWeatherEl.textContent = weatherStr ? `· ${weatherStr}` : "";
        }
      }

      function wakeHud() {
        if (!hudEl) return;
        hudEl.classList.remove("is-hidden");
        if (hudHideTimer) clearTimeout(hudHideTimer);
        hudHideTimer = setTimeout(() => {
          if (!hudHovering && hudEl) {
            hudEl.classList.add("is-hidden");
          }
        }, HUD_HIDE_DELAY_MS);
      }

      function loadCurrentScene(seedOverride = currentSeed) {
        if (!iframe || env.isFile) return;
        prefs = App.getScreensaverPrefs();
        const scene = resolveScene(prefs.scene);
        currentSceneId = scene.id;
        liveState = {
          autoWalk: prefs.autoWalk !== false,
          night: Boolean(prefs.night),
          musicOn: prefs.mute === false,
          autoOrbit: prefs.autoOrbit !== false,
          blaze: Boolean(prefs.boilerBlaze),
        };
        if (loadingTextEl) loadingTextEl.textContent = scene.loadingText;
        if (loadingEl) loadingEl.classList.remove("hidden");
        iframe.title = `${scene.fullTitle} 화면보호기`;
        iframe.src = scene.buildUrl(prefs, seedOverride);
        syncHudButtons();
        wakeHud();
      }

      function switchScene(sceneId) {
        const next = resolveScene(sceneId);
        if (
          next.id === currentSceneId &&
          iframe?.src &&
          !iframe.src.endsWith("about:blank")
        ) {
          return;
        }
        prefs = App.setScreensaverPrefs({ scene: next.id });
        currentSceneId = next.id;
        loadCurrentScene(currentSeed);
      }

      function pauseScene() {
        if (clockTimer) {
          clearInterval(clockTimer);
          clockTimer = null;
        }
        if (hudHideTimer) {
          clearTimeout(hudHideTimer);
          hudHideTimer = null;
        }
        if (isFullscreen) exitFullscreen(false);
        sendCmd("pause");
      }

      function unloadScene() {
        pauseScene();
        if (iframe && iframe.getAttribute("src")) {
          iframe.src = "about:blank";
        }
      }

      function enterFullscreen() {
        if (!stage) return;
        isFullscreen = true;
        stage.classList.add("is-fullscreen");
        document.body.classList.add("ss-fullscreen-open");
        if (stage.requestFullscreen) {
          stage.requestFullscreen().catch(() => {});
        }
        if (escHintEl) {
          escHintEl.classList.add("is-show");
          setTimeout(() => escHintEl.classList.remove("is-show"), 2600);
        }
        syncHudButtons();
        wakeHud();
      }

      function exitFullscreen(returnToOrigin = true) {
        isFullscreen = false;
        stage?.classList.remove("is-fullscreen");
        document.body.classList.remove("ss-fullscreen-open");
        if (document.fullscreenElement && document.exitFullscreen) {
          document.exitFullscreen().catch(() => {});
        }
        syncHudButtons();
        idleLastActivity = Date.now();
        const targetView = returnView;
        returnView = null;
        if (returnToOrigin && targetView && targetView !== "screensaver") {
          if (targetView === "home") {
            UI.goHome();
          } else {
            UI.openTool(targetView);
          }
        }
      }

      iframe?.addEventListener("load", () => {
        if (iframe.src && !iframe.src.endsWith("about:blank")) {
          if (loadingEl) loadingEl.classList.add("hidden");
          sendCmd("getState");
        }
      });

      root.querySelectorAll("[data-ss-scene]").forEach((btn) => {
        btn.addEventListener("click", () => switchScene(btn.dataset.ssScene));
      });
      btnHudScene?.addEventListener("click", () => {
        switchScene(
          currentSceneId === "papertrails" ? "boilerRoom" : "papertrails",
        );
      });

      hudEl?.addEventListener("pointerenter", () => {
        hudHovering = true;
        hudEl.classList.remove("is-hidden");
        if (hudHideTimer) clearTimeout(hudHideTimer);
      });
      hudEl?.addEventListener("pointerleave", () => {
        hudHovering = false;
        wakeHud();
      });
      stage?.addEventListener("pointermove", wakeHud, { passive: true });

      btnAutoWalk?.addEventListener("click", () => {
        liveState.autoWalk = !liveState.autoWalk;
        prefs = App.setScreensaverPrefs({ autoWalk: liveState.autoWalk });
        sendCmd("setAutoWalk", liveState.autoWalk);
        syncHudButtons();
      });

      btnNight?.addEventListener("click", () => {
        liveState.night = !liveState.night;
        prefs = App.setScreensaverPrefs({ night: liveState.night });
        sendCmd("toggleNight");
        syncHudButtons();
      });

      btnView?.addEventListener("click", () => {
        sendCmd("nextView");
      });

      btnMusic?.addEventListener("click", () => {
        liveState.musicOn = !liveState.musicOn;
        prefs = App.setScreensaverPrefs({ mute: !liveState.musicOn });
        sendCmd("toggleMusic");
        syncHudButtons();
      });

      btnSeed?.addEventListener("click", () => {
        currentSeed = Math.floor(1000 + Math.random() * 899999);
        loadCurrentScene(currentSeed);
        UI.showToast(`새로운 종이 세계 (#${currentSeed})를 펼칩니다.`, "info");
      });

      btnAutoOrbit?.addEventListener("click", () => {
        liveState.autoOrbit = !liveState.autoOrbit;
        prefs = App.setScreensaverPrefs({ autoOrbit: liveState.autoOrbit });
        sendCmd("setAutoOrbit", liveState.autoOrbit);
        syncHudButtons();
      });

      btnBlaze?.addEventListener("click", () => {
        liveState.blaze = !liveState.blaze;
        prefs = App.setScreensaverPrefs({ boilerBlaze: liveState.blaze });
        sendCmd("toggleBlaze");
        syncHudButtons();
      });

      btnResetCam?.addEventListener("click", () => {
        sendCmd("resetCamera");
      });

      btnClock?.addEventListener("click", () => {
        prefs = App.setScreensaverPrefs({
          showClock: prefs.showClock === false,
        });
        syncHudButtons();
      });

      selQuality?.addEventListener("change", () => {
        prefs = App.setScreensaverPrefs({ quality: selQuality.value });
        loadCurrentScene(currentSeed);
      });

      selIdle?.addEventListener("change", () => {
        const mins = Number(selIdle.value) || 0;
        prefs = App.setScreensaverPrefs({ idleMinutes: mins });
        idleLastActivity = Date.now();
        UI.showToast(
          mins
            ? `${mins}분 동안 자리 비움 시 화면보호기가 자동 실행됩니다.`
            : "자리 비움 자동 실행을 껐습니다.",
          "info",
        );
      });

      const toggleFs = () => {
        if (isFullscreen) exitFullscreen(true);
        else enterFullscreen();
      };
      btnFs?.addEventListener("click", toggleFs);
      btnFsTop?.addEventListener("click", enterFullscreen);

      document.addEventListener("fullscreenchange", () => {
        if (!document.fullscreenElement && isFullscreen) {
          exitFullscreen(true);
        }
      });

      window.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && isFullscreen) {
          e.preventDefault();
          exitFullscreen(true);
        }
      });

      window.addEventListener("message", (ev) => {
        if (!iframe || ev.source !== iframe.contentWindow) return;
        const msg = ev.data;
        if (!msg || typeof msg !== "object") return;
        if (
          msg.type === "papertrails:activity" ||
          msg.type === "screensaver:activity"
        ) {
          idleLastActivity = Date.now();
          wakeHud();
        } else if (
          msg.type === "papertrails:escape" ||
          msg.type === "screensaver:escape"
        ) {
          if (isFullscreen) exitFullscreen(true);
        } else if (msg.type === "papertrails:state") {
          liveState.autoWalk = Boolean(msg.autoWalk);
          liveState.night = Boolean(msg.night);
          liveState.musicOn = Boolean(msg.musicOn);
          syncHudButtons();
        } else if (msg.type === "screensaver:state") {
          if (typeof msg.autoOrbit === "boolean")
            liveState.autoOrbit = msg.autoOrbit;
          if (typeof msg.blaze === "boolean") liveState.blaze = msg.blaze;
          syncHudButtons();
        }
      });

      root._ssActivate = (opts = {}) => {
        activeSection = root;
        updateClock();
        if (!clockTimer) clockTimer = setInterval(updateClock, 1000);
        if (opts && opts.scene && SCREENSAVER_SCENES[opts.scene]) {
          prefs = App.setScreensaverPrefs({ scene: opts.scene });
          currentSceneId = opts.scene;
          loadCurrentScene(currentSeed);
        } else if (
          !iframe ||
          !iframe.src ||
          iframe.src.endsWith("about:blank")
        ) {
          loadCurrentScene(currentSeed);
        } else {
          sendCmd("resume");
          wakeHud();
        }
        if (opts && opts.fullscreen) {
          enterFullscreen();
        }
      };
      root._ssDeactivate = (opts = {}) => {
        if (opts && opts.closed) {
          unloadScene();
        } else {
          pauseScene();
        }
      };

      window.addEventListener("goodetc:screensaver-prefs-changed", () => {
        prefs = App.getScreensaverPrefs();
        if (selIdle) selIdle.value = String(Number(prefs.idleMinutes || 0));
        if (selQuality) selQuality.value = prefs.quality || "low";
        syncHudButtons();
      });

      syncHudButtons();
    },
    onActivate(section, opts) {
      section._ssActivate?.(opts);
    },
    onDeactivate(section, opts) {
      section._ssDeactivate?.(opts);
    },
  });

  // Start global idle watcher & topbar quick switcher once shell is ready
  function bootScreensaverShell() {
    initIdleWatcher();
    initTopbarQuickScreensaver();
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootScreensaverShell);
  } else {
    bootScreensaverShell();
  }

  window.GoodEtcScreensaver = {
    SCREENSAVER_SCENES,
    buildPapertrailsUrl,
    buildSceneUrl,
    launchQuick,
    closeTopbarPopover,
    syncTopbarUi: () => syncTopbarUi?.(),
  };
})();
