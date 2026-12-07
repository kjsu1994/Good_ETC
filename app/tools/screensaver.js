/* =========================================================================
   Good ETC Studio OS — Papertrails 3D Screensaver (MIT by xikhar)
   - Zero-idle-GPU lifecycle: mounts WebGL iframe only while active, tears down
     immediately on tab switch / close (onDeactivate)
   - Auto-Wander (?autowalk=1), Auto-Hide Glass HUD (3s), Minimal Clock/Weather
     Overlay, Fullscreen Immersion (ESC return), and Idle Auto-Start Watcher
   ========================================================================= */
(function () {
  "use strict";

  const App = window.GoodEtcApp;
  const Icons = window.GoodEtcIcons;
  const UI = window.GoodEtcUI;

  const OFFICIAL_ONLINE_URL = "https://xikhar.github.io/papertrails/";
  const HUD_HIDE_DELAY_MS = 3200;

  let activeSection = null;
  let idleLastActivity = Date.now();
  let idleTimerId = null;
  let isIdleTriggered = false;

  function buildPapertrailsUrl(prefs, seedOverride = null) {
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
        isIdleTriggered = true;
        UI.openTool("screensaver", { fullscreen: true, fromIdle: true });
      }
    }, 10000);
  }

  UI.registerTool({
    id: "screensaver",
    title: "화면보호기",
    shortTitle: "화면보호기",
    subtitle:
      "Papertrails 3D 팝업북 종이 세계 · 자동 산책 · 감성 시계 · 전체화면 몰입 모드",
    group: "network",
    icon: "monitor",
    keywords: [
      "screensaver",
      "papertrails",
      "3d",
      "wallpaper",
      "idle",
      "clock",
      "화면보호기",
      "종이",
      "휴식",
      "시계",
    ],
    mount(root, { buildToolHeader, wireToolHeader }) {
      const env = App.detectAppEnvironment();
      let prefs = App.getScreensaverPrefs();
      let currentSeed = null;
      let isFullscreen = false;
      let hudHideTimer = null;
      let hudHovering = false;
      let clockTimer = null;
      let liveState = {
        autoWalk: prefs.autoWalk !== false,
        night: Boolean(prefs.night),
        musicOn: prefs.mute === false,
      };

      root.innerHTML = `
        ${buildToolHeader(this, {
          extraActionsHtml: `
            <button type="button" class="btn btn-sm btn-primary" id="btn-ss-fullscreen-top">${Icons.svg("maximize", "svg-ic-sm")} 전체화면 시작</button>
          `,
          helpHtml:
            "<div><strong>Papertrails 3D 화면보호기</strong> (MIT License · <code>xikhar/papertrails</code>): 손을 대지 않으면 종이 여행자가 자동으로 세계를 산책하며, <strong>WASD · 클릭</strong>으로 언제든 직접 탐험할 수 있습니다. 단축키: <code>N</code> 낮/밤 · <code>V</code> 카메라 시점 · <code>M</code> 피아노 음악 · <code>Tab</code> 지도 · <code>ESC</code> 전체화면 종료. 다른 탭으로 이동하면 WebGL이 즉시 해제되어 GPU를 사용하지 않습니다.</div>",
        })}

        <div class="ss-stage" id="ss-stage" data-native-context="1">
          ${
            env.isFile
              ? `
            <div class="ss-file-fallback">
              <div class="ss-fallback-ic">${Icons.svg("monitor", "svg-ic-lg")}</div>
              <h3>로컬 파일(file://)에서는 브라우저 보안상 3D 모델 로딩이 제한됩니다</h3>
              <p>Docker(<code>localhost:8085</code>) · <code>GoodETC_Launcher.exe</code> · <code>python game/server.py</code> · GitHub Pages 환경에서는 100% 오프라인으로 즉시 실행됩니다.</p>
              <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;">
                <a class="btn btn-primary" href="${OFFICIAL_ONLINE_URL}" target="_blank" rel="noopener noreferrer">${Icons.svg("externalLink", "svg-ic-sm")} 온라인 공식 버전 열기</a>
              </div>
            </div>
          `
              : `
            <iframe
              id="ss-iframe"
              class="ss-iframe"
              title="Papertrails 3D 화면보호기"
              allow="autoplay; fullscreen"
              data-native-context="1"
            ></iframe>

            <div class="ss-loading" id="ss-loading">
              <span class="u-loader-dots" aria-hidden="true"><span></span><span></span><span></span></span>
              <span>종이 세계를 펼치는 중...</span>
            </div>

            <!-- Minimalist Aesthetic Clock / Date / Weather Overlay -->
            <div class="ss-clock-overlay ${prefs.showClock === false ? "hidden" : ""}" id="ss-clock-overlay">
              <div class="ss-clock-time" id="ss-clock-time">--:--</div>
              <div class="ss-clock-meta">
                <span id="ss-clock-date"></span>
                <span id="ss-clock-weather"></span>
              </div>
            </div>

            <!-- Fullscreen ESC Exit Hint (shows briefly on fullscreen entry) -->
            <div class="ss-esc-hint" id="ss-esc-hint">ESC 또는 닫기 버튼으로 작업 화면으로 돌아갑니다</div>

            <!-- Auto-Hiding Glass HUD Control Pill -->
            <div class="ss-hud" id="ss-hud">
              <button type="button" class="ss-hud-btn ${liveState.autoWalk ? "is-on" : ""}" id="btn-ss-autowalk" title="자동 산책 ON/OFF">
                ${Icons.svg("compass", "svg-ic-sm")} <span>자동 산책</span>
              </button>
              <button type="button" class="ss-hud-btn ${liveState.night ? "is-on" : ""}" id="btn-ss-night" title="낮 / 밤 전환 (N)">
                ${Icons.svg(liveState.night ? "sun" : "moon", "svg-ic-sm")} <span>${liveState.night ? "낮" : "밤"}</span>
              </button>
              <button type="button" class="ss-hud-btn" id="btn-ss-view" title="카메라 시점 전환 (V)">
                ${Icons.svg("eye", "svg-ic-sm")} <span>시점</span>
              </button>
              <button type="button" class="ss-hud-btn ${liveState.musicOn ? "is-on" : ""}" id="btn-ss-music" title="피아노 음악 ON/OFF (M)">
                ${Icons.svg(liveState.musicOn ? "volume2" : "volumeX", "svg-ic-sm")} <span>음악</span>
              </button>
              <button type="button" class="ss-hud-btn" id="btn-ss-seed" title="새로운 종이 세계 생성">
                ${Icons.svg("refresh", "svg-ic-sm")} <span>새 세계</span>
              </button>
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
      const hudEl = root.querySelector("#ss-hud");
      const escHintEl = root.querySelector("#ss-esc-hint");
      const clockOverlay = root.querySelector("#ss-clock-overlay");
      const clockTimeEl = root.querySelector("#ss-clock-time");
      const clockDateEl = root.querySelector("#ss-clock-date");
      const clockWeatherEl = root.querySelector("#ss-clock-weather");
      const btnAutoWalk = root.querySelector("#btn-ss-autowalk");
      const btnNight = root.querySelector("#btn-ss-night");
      const btnView = root.querySelector("#btn-ss-view");
      const btnMusic = root.querySelector("#btn-ss-music");
      const btnSeed = root.querySelector("#btn-ss-seed");
      const btnClock = root.querySelector("#btn-ss-clock");
      const btnFs = root.querySelector("#btn-ss-fullscreen");
      const btnFsTop = root.querySelector("#btn-ss-fullscreen-top");
      const selQuality = root.querySelector("#sel-ss-quality");
      const selIdle = root.querySelector("#sel-ss-idle");

      function sendCmd(cmd, value) {
        if (!iframe || !iframe.contentWindow) return;
        try {
          iframe.contentWindow.postMessage(
            { type: "papertrails:cmd", cmd, value },
            "*",
          );
        } catch (_err) {
          // ignore
        }
      }

      function syncHudButtons() {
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

      function loadPapertrails(seedOverride = currentSeed) {
        if (!iframe || env.isFile) return;
        prefs = App.getScreensaverPrefs();
        liveState = {
          autoWalk: prefs.autoWalk !== false,
          night: Boolean(prefs.night),
          musicOn: prefs.mute === false,
        };
        if (loadingEl) loadingEl.classList.remove("hidden");
        iframe.src = buildPapertrailsUrl(prefs, seedOverride);
        syncHudButtons();
        wakeHud();
      }

      function pausePapertrails() {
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

      function unloadPapertrails() {
        pausePapertrails();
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

      function exitFullscreen(returnHomeIfIdle = true) {
        isFullscreen = false;
        stage?.classList.remove("is-fullscreen");
        document.body.classList.remove("ss-fullscreen-open");
        if (document.fullscreenElement && document.exitFullscreen) {
          document.exitFullscreen().catch(() => {});
        }
        syncHudButtons();
        if (returnHomeIfIdle && isIdleTriggered) {
          isIdleTriggered = false;
          idleLastActivity = Date.now();
          UI.goHome();
        }
      }

      iframe?.addEventListener("load", () => {
        if (iframe.src && !iframe.src.endsWith("about:blank")) {
          if (loadingEl) loadingEl.classList.add("hidden");
          sendCmd("getState");
        }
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
        loadPapertrails(currentSeed);
        UI.showToast(`새로운 종이 세계 (#${currentSeed})를 펼칩니다.`, "info");
      });

      btnClock?.addEventListener("click", () => {
        prefs = App.setScreensaverPrefs({
          showClock: prefs.showClock === false,
        });
        syncHudButtons();
      });

      selQuality?.addEventListener("change", () => {
        prefs = App.setScreensaverPrefs({ quality: selQuality.value });
        loadPapertrails(currentSeed);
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
        if (msg.type === "papertrails:activity") {
          idleLastActivity = Date.now();
          wakeHud();
        } else if (msg.type === "papertrails:escape") {
          if (isFullscreen) exitFullscreen(true);
        } else if (msg.type === "papertrails:state") {
          liveState.autoWalk = Boolean(msg.autoWalk);
          liveState.night = Boolean(msg.night);
          liveState.musicOn = Boolean(msg.musicOn);
          syncHudButtons();
        }
      });

      root._ssActivate = (opts = {}) => {
        activeSection = root;
        updateClock();
        if (!clockTimer) clockTimer = setInterval(updateClock, 1000);
        if (!iframe || !iframe.src || iframe.src.endsWith("about:blank")) {
          loadPapertrails(currentSeed);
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
          unloadPapertrails();
        } else {
          pausePapertrails();
        }
      };
    },
    onActivate(section, opts) {
      section._ssActivate?.(opts);
    },
    onDeactivate(section, opts) {
      section._ssDeactivate?.(opts);
    },
  });

  // Start global idle watcher once shell is ready
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initIdleWatcher);
  } else {
    initIdleWatcher();
  }

  window.GoodEtcScreensaver = { buildPapertrailsUrl };
})();
