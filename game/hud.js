(() => {
  const { escapeHtml, buildLobbyUrl } = window.GoodEtcGame || {};

  function isTouchEnvironment() {
    return (
      window.matchMedia?.("(pointer: coarse)").matches ||
      "ontouchstart" in window ||
      (navigator.maxTouchPoints || 0) > 0
    );
  }

  // =========================================================================
  // 1. Exclusive Single-Drawer Manager (Zero Overlapping Popups)
  // =========================================================================
  function createDrawerManager({ closeOnCanvasSelector = "canvas" } = {}) {
    const entries = new Map();
    let activeKey = "";

    function closeAll() {
      entries.forEach((entry, key) => {
        entry.setOpen(false);
        if (entry.button) {
          entry.button.classList.remove("is-active");
          entry.button.setAttribute("aria-expanded", "false");
        }
        if (activeKey === key) activeKey = "";
      });
      activeKey = "";
    }

    function open(key) {
      if (!entries.has(key)) return;
      entries.forEach((entry, k) => {
        const shouldOpen = k === key;
        entry.setOpen(shouldOpen);
        if (entry.button) {
          entry.button.classList.toggle("is-active", shouldOpen);
          entry.button.setAttribute("aria-expanded", String(shouldOpen));
        }
      });
      activeKey = key;
    }

    function toggle(key) {
      if (activeKey === key) {
        closeAll();
      } else {
        open(key);
      }
    }

    function register(key, { button = null, setOpen }) {
      entries.set(key, { button, setOpen });
      if (button) {
        button.addEventListener("click", (event) => {
          event.stopPropagation();
          window.GoodEtcFx?.audio.play("click", 0.7);
          toggle(key);
        });
      }
    }

    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && activeKey) {
        closeAll();
      }
    });

    if (closeOnCanvasSelector) {
      document.addEventListener("pointerdown", (event) => {
        if (!activeKey) return;
        const target = event.target;
        if (
          target instanceof Element &&
          target.closest(closeOnCanvasSelector) &&
          !target.closest(".hud, .game-topbar, .touch-layer")
        ) {
          closeAll();
        }
      });
    }

    return {
      register,
      open,
      toggle,
      closeAll,
      getActive: () => activeKey,
    };
  }

  // =========================================================================
  // 2. Unified Slim Topbar (Lobby Nav, Live Stats, Sound, Drawers, Fullscreen)
  // =========================================================================
  function mountTopbar(
    container,
    {
      title = "게임",
      accent = "#53e2a8",
      stats = [],
      actions = [],
      landscapeHint = false,
      onLobby = null,
    } = {},
  ) {
    const existing = container.querySelector(".game-topbar");
    if (existing) existing.remove();

    const bar = document.createElement("header");
    bar.className = "game-topbar";
    bar.style.setProperty("--bar-accent", accent);
    const esc = escapeHtml || ((v) => String(v ?? ""));

    const statsMarkup = stats
      .map(
        (item) =>
          `<span class="topbar-stat"><small>${esc(item.label)}</small><strong id="${esc(item.id)}">${esc(item.value ?? "-")}</strong></span>`,
      )
      .join("");

    const actionsMarkup = actions
      .map(
        (act) =>
          `<button type="button" class="topbar-btn" id="${esc(act.id)}" title="${esc(act.title || act.label)}" aria-label="${esc(act.title || act.label)}" aria-expanded="false">${esc(act.icon || act.label)}</button>`,
      )
      .join("");

    const canFullscreen = Boolean(document.documentElement.requestFullscreen);
    const params = new URLSearchParams(window.location.search);
    const isMultiMode = params.get("mode") === "multi";
    const inviteMarkup = isMultiMode
      ? `<button type="button" class="topbar-btn topbar-invite-btn" id="topbarInviteBtn" title="친구 초대 링크 복사" aria-label="초대 링크 복사">🔗 초대</button>`
      : "";

    bar.innerHTML = `
      <div class="topbar-left">
        <button type="button" class="topbar-btn topbar-lobby-btn" id="topbarLobbyBtn" title="아케이드 로비로 이동" aria-label="아케이드 로비">◀ 로비</button>
        <span class="topbar-title"><i class="topbar-dot"></i>${esc(title)}</span>
        <div class="topbar-stats">${statsMarkup}</div>
      </div>
      <div class="topbar-right">
        ${inviteMarkup}
        ${actionsMarkup}
        <button type="button" class="topbar-btn" id="topbarMuteBtn" title="효과음 켜기/끄기" aria-label="효과음 토글">🔊</button>
        ${canFullscreen ? `<button type="button" class="topbar-btn" id="topbarFullscreenBtn" data-topbar-fullscreen="1" title="전체화면" aria-label="전체화면">⛶</button>` : ""}
      </div>
    `;
    container.appendChild(bar);

    const inviteBtn = bar.querySelector("#topbarInviteBtn");
    if (inviteBtn) {
      inviteBtn.addEventListener("click", () => {
        window.GoodEtcFx?.audio.play("click", 0.8);
        const copyTarget = document.getElementById("netInfoCopy");
        if (copyTarget) {
          copyTarget.click();
          inviteBtn.textContent = "✓ 복사됨";
          setTimeout(() => {
            inviteBtn.textContent = "🔗 초대";
          }, 1800);
        } else if (window.GoodEtcGame?.copyText) {
          window.GoodEtcGame.copyText(window.location.href).then(() => {
            inviteBtn.textContent = "✓ 복사됨";
            setTimeout(() => {
              inviteBtn.textContent = "🔗 초대";
            }, 1800);
          });
        }
      });
    }

    const lobbyBtn = bar.querySelector("#topbarLobbyBtn");
    if (lobbyBtn) {
      lobbyBtn.addEventListener("click", () => {
        window.GoodEtcFx?.audio.play("click", 0.8);
        if (onLobby) {
          onLobby();
        } else if (buildLobbyUrl) {
          window.location.href = buildLobbyUrl();
        } else {
          window.location.href = "./index.html?lobby=1";
        }
      });
    }

    const muteBtn = bar.querySelector("#topbarMuteBtn");
    function syncMuteIcon() {
      if (!muteBtn) return;
      const isMuted = window.GoodEtcFx?.audio.isMuted() || false;
      muteBtn.textContent = isMuted ? "🔇" : "🔊";
      muteBtn.classList.toggle("is-muted", isMuted);
    }
    syncMuteIcon();
    if (muteBtn) {
      muteBtn.addEventListener("click", () => {
        window.GoodEtcFx?.audio.toggleMute();
        syncMuteIcon();
      });
      window.GoodEtcFx?.audio.onMuteChange(syncMuteIcon);
    }

    const fsBtn = bar.querySelector("#topbarFullscreenBtn");
    if (fsBtn) {
      fsBtn.addEventListener("click", () => {
        if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        } else {
          document.documentElement.requestFullscreen().catch(() => {});
        }
      });
    }

    let hintEl = null;
    if (landscapeHint) {
      hintEl = document.createElement("div");
      hintEl.className = "portrait-hint";
      hintEl.innerHTML = `
        <span>가로 화면으로 돌리면 전장이 훨씬 넓게 보입니다.</span>
        <button type="button" aria-label="안내 닫기">×</button>
      `;
      hintEl.querySelector("button").addEventListener("click", () => {
        hintEl.classList.add("dismissed");
      });
      container.appendChild(hintEl);
    }

    return {
      bar,
      getAction: (id) => bar.querySelector(`#${id}`),
      setStat: (id, value) => {
        const el = bar.querySelector(`#${id}`);
        if (el && el.textContent !== String(value)) {
          el.textContent = String(value);
        }
      },
    };
  }

  // =========================================================================
  // 3. Multi-Touch Dual-Thumb Controller (Independent PointerIds)
  // =========================================================================
  function createTouchController(
    container,
    {
      accent = "#53e2a8",
      leftStick = true,
      rightStick = false,
      buttons = [],
      onLeftChange = null,
      onRightChange = null,
      onButtonChange = null,
    } = {},
  ) {
    const layer = document.createElement("div");
    layer.className = "touch-layer";
    layer.style.setProperty("--touch-accent", accent);
    const esc = escapeHtml || ((v) => String(v ?? ""));

    const buttonsMarkup = buttons
      .map(
        (btn) =>
          `<button type="button" class="touch-btn ${btn.primary ? "is-primary" : ""}" data-touch-btn="${esc(btn.id)}" aria-label="${esc(btn.label)}"><strong>${esc(btn.icon || btn.label)}</strong>${btn.icon ? `<small>${esc(btn.label)}</small>` : ""}</button>`,
      )
      .join("");

    layer.innerHTML = `
      <div class="touch-zone-left">
        ${
          leftStick
            ? `<div class="touch-stick" data-stick="left" aria-label="이동 조이스틱"><div class="touch-stick-base"><div class="touch-stick-knob"></div></div></div>`
            : ""
        }
      </div>
      <div class="touch-zone-right">
        <div class="touch-actions">${buttonsMarkup}</div>
        ${
          rightStick
            ? `<div class="touch-stick touch-stick-aim" data-stick="right" aria-label="조준 및 발사 스틱"><div class="touch-stick-base"><div class="touch-stick-knob"></div><span class="touch-stick-label">조준·발사</span></div></div>`
            : ""
        }
      </div>
    `;
    container.appendChild(layer);

    let enabled = isTouchEnvironment();
    function syncVisibility() {
      layer.classList.toggle("is-visible", enabled);
    }
    syncVisibility();

    window.addEventListener(
      "touchstart",
      () => {
        if (!enabled) {
          enabled = true;
          syncVisibility();
        }
      },
      { passive: true, once: true },
    );

    function bindStick(stickEl, onChange) {
      if (!stickEl || !onChange) return;
      const knob = stickEl.querySelector(".touch-stick-knob");
      let activeId = null;
      let centerX = 0;
      let centerY = 0;
      const maxRadius = 42;

      function emit(nx, ny, active) {
        const mag = Math.min(1, Math.hypot(nx, ny));
        const angle = mag > 0.08 ? Math.atan2(ny, nx) : 0;
        const dead = 0.24;
        onChange({
          active,
          x: mag > 0.08 ? nx : 0,
          y: mag > 0.08 ? ny : 0,
          mag,
          angle,
          left: nx < -dead,
          right: nx > dead,
          up: ny < -dead,
          down: ny > dead,
        });
      }

      function updateFromEvent(ev) {
        const dx = ev.clientX - centerX;
        const dy = ev.clientY - centerY;
        const dist = Math.hypot(dx, dy);
        const clamped = Math.min(maxRadius, dist);
        const ang = dist > 0 ? Math.atan2(dy, dx) : 0;
        const kx = Math.cos(ang) * clamped;
        const ky = Math.sin(ang) * clamped;
        if (knob) {
          knob.style.transform = `translate(${kx}px, ${ky}px)`;
        }
        emit(kx / maxRadius, ky / maxRadius, true);
      }

      function reset() {
        activeId = null;
        stickEl.classList.remove("is-active");
        if (knob) knob.style.transform = "translate(0px, 0px)";
        emit(0, 0, false);
      }

      stickEl.addEventListener("pointerdown", (ev) => {
        if (activeId !== null) return;
        ev.preventDefault();
        ev.stopPropagation();
        activeId = ev.pointerId;
        stickEl.setPointerCapture?.(ev.pointerId);
        const rect = stickEl.getBoundingClientRect();
        centerX = rect.left + rect.width / 2;
        centerY = rect.top + rect.height / 2;
        stickEl.classList.add("is-active");
        updateFromEvent(ev);
      });

      stickEl.addEventListener("pointermove", (ev) => {
        if (ev.pointerId !== activeId) return;
        ev.preventDefault();
        updateFromEvent(ev);
      });

      const endStick = (ev) => {
        if (ev.pointerId !== activeId) return;
        ev.preventDefault();
        reset();
      };
      stickEl.addEventListener("pointerup", endStick);
      stickEl.addEventListener("pointercancel", endStick);
      stickEl.addEventListener("lostpointercapture", () => {
        if (activeId !== null) reset();
      });
    }

    bindStick(layer.querySelector('[data-stick="left"]'), onLeftChange);
    bindStick(layer.querySelector('[data-stick="right"]'), onRightChange);

    layer.querySelectorAll("[data-touch-btn]").forEach((btn) => {
      const id = btn.getAttribute("data-touch-btn");
      let activeId = null;
      const setPressed = (pressed) => {
        btn.classList.toggle("is-active", pressed);
        if (onButtonChange) onButtonChange(id, pressed);
      };
      btn.addEventListener("pointerdown", (ev) => {
        if (activeId !== null) return;
        ev.preventDefault();
        ev.stopPropagation();
        activeId = ev.pointerId;
        btn.setPointerCapture?.(ev.pointerId);
        setPressed(true);
      });
      const release = (ev) => {
        if (ev.pointerId !== activeId) return;
        ev.preventDefault();
        activeId = null;
        setPressed(false);
      };
      btn.addEventListener("pointerup", release);
      btn.addEventListener("pointercancel", release);
      btn.addEventListener("lostpointercapture", () => {
        if (activeId !== null) {
          activeId = null;
          setPressed(false);
        }
      });
    });

    return {
      layer,
      setVisible: (flag) => {
        enabled = Boolean(flag);
        syncVisibility();
      },
      destroy: () => layer.remove(),
    };
  }

  function renderCenterOverlay(
    el,
    {
      text = "",
      isError = false,
      onRetry = null,
      onSettings = null,
      onSolo = null,
    } = {},
  ) {
    if (!el) return;
    const msg = String(text || "").trim();
    if (!msg) {
      el.textContent = "";
      el.classList.remove("has-actions");
      el.classList.add("hidden");
      return;
    }
    el.classList.remove("hidden");
    const hasActions = Boolean(isError && (onRetry || onSettings || onSolo));
    el.classList.toggle("has-actions", hasActions);
    if (!hasActions) {
      el.textContent = msg;
      return;
    }
    const esc = escapeHtml || ((v) => String(v ?? ""));
    el.innerHTML = `
      <div class="center-msg-text">${esc(msg)}</div>
      <div class="center-msg-actions">
        ${onRetry ? '<button type="button" class="center-msg-btn is-primary" data-cm-act="retry">🔄 다시 연결</button>' : ""}
        ${onSettings ? '<button type="button" class="center-msg-btn" data-cm-act="settings">⚙ 서버 설정</button>' : ""}
        ${onSolo ? '<button type="button" class="center-msg-btn" data-cm-act="solo">▶ 혼자하기</button>' : ""}
      </div>
    `;
    el.querySelector('[data-cm-act="retry"]')?.addEventListener(
      "click",
      onRetry,
    );
    el.querySelector('[data-cm-act="settings"]')?.addEventListener(
      "click",
      onSettings,
    );
    el.querySelector('[data-cm-act="solo"]')?.addEventListener("click", onSolo);
  }

  window.GoodEtcHud = Object.freeze({
    isTouchEnvironment,
    createDrawerManager,
    mountTopbar,
    createTouchController,
    renderCenterOverlay,
  });
})();
