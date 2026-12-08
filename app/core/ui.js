/* =========================================================================
   Good ETC Studio OS — Workspace Router, Navigation, Command Palette & UI
   ========================================================================= */
(function () {
  "use strict";

  const App = window.GoodEtcApp;
  const Icons = window.GoodEtcIcons;

  const TOOL_GROUPS = [
    { id: "network", label: "네트워크 · 플레이" },
    { id: "dev", label: "개발 · 문서" },
    { id: "analysis", label: "분석 · AI" },
  ];

  const tools = new Map();
  const toolOrder = [];
  const toolAliases = new Map();
  const mountedTools = new Map();
  const openTabs = [];
  let activeView = "home";
  let toastHost = null;
  let cmdState = { open: false, items: [], selected: 0 };

  function ensureToastHost() {
    if (!toastHost) {
      toastHost = document.getElementById("toast-host");
      if (!toastHost) {
        toastHost = document.createElement("div");
        toastHost.id = "toast-host";
        toastHost.className = "toast-host";
        document.body.appendChild(toastHost);
      }
    }
    return toastHost;
  }

  function showToast(message, type = "info", duration = 2600) {
    const host = ensureToastHost();
    const iconSvg =
      type === "success"
        ? '<svg class="svg-ic-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>'
        : type === "warn"
          ? '<svg class="svg-ic-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M12 9v4m0 4h.01M10.3 3.9 1.8 18.4A2 2 0 0 0 3.5 21h17a2 2 0 0 0 1.7-2.6L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>'
          : type === "error"
            ? '<svg class="svg-ic-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m15 9-6 6m0-6 6 6"/></svg>'
            : '<svg class="svg-ic-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 16v-4m0-4h.01"/></svg>';
    const item = document.createElement("div");
    item.className = `toast-item toast-${type}`;
    item.style.setProperty(
      "--toast-ms",
      `${Math.max(600, Number(duration) || 2600)}ms`,
    );
    item.innerHTML = `<span class="toast-ic" aria-hidden="true">${iconSvg}</span><span class="toast-msg">${App.escapeHtml(String(message || ""))}</span><span class="toast-bar" aria-hidden="true"></span>`;
    host.appendChild(item);
    requestAnimationFrame(() => item.classList.add("show"));
    setTimeout(() => {
      item.classList.remove("show");
      setTimeout(() => item.remove(), 220);
    }, duration);
  }

  function showConfirm(title, message, options = {}) {
    return new Promise((resolve) => {
      const backdrop = document.createElement("div");
      backdrop.className = "dialog-backdrop";
      backdrop.innerHTML = `
        <div class="dialog-box" role="dialog" aria-modal="true">
          <h3>${App.escapeHtml(title || "확인")}</h3>
          <p>${App.escapeHtml(message || "")}</p>
          <div class="dialog-actions">
            <button type="button" class="btn" data-act="cancel">${App.escapeHtml(options.cancelText || "취소")}</button>
            <button type="button" class="btn ${options.danger ? "btn-danger" : "btn-primary"}" data-act="ok">${App.escapeHtml(options.okText || "확인")}</button>
          </div>
        </div>
      `;
      const done = (val) => {
        document.removeEventListener("keydown", onKey);
        backdrop.remove();
        resolve(val);
      };
      const onKey = (e) => {
        if (e.key === "Escape") done(false);
        if (e.key === "Enter") done(true);
      };
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) done(false);
      });
      backdrop.querySelector('[data-act="cancel"]').onclick = () => done(false);
      backdrop.querySelector('[data-act="ok"]').onclick = () => done(true);
      document.addEventListener("keydown", onKey);
      document.body.appendChild(backdrop);
      backdrop.querySelector('[data-act="ok"]').focus();
    });
  }

  function showPrompt(title, message, defaultValue = "", options = {}) {
    return new Promise((resolve) => {
      const backdrop = document.createElement("div");
      backdrop.className = "dialog-backdrop";
      backdrop.innerHTML = `
        <div class="dialog-box u-form-card" role="dialog" aria-modal="true">
          <h3>${App.escapeHtml(title || "입력")}</h3>
          ${message ? `<p>${App.escapeHtml(message)}</p>` : ""}
          <div class="u-float-field">
            <input type="text" class="field ${options.pin ? "u-pin-field" : ""}" id="dialog-prompt-input" value="${App.escapeHtml(defaultValue)}" placeholder=" " />
            <label for="dialog-prompt-input">${App.escapeHtml(options.placeholder || "값을 입력하세요")}</label>
          </div>
          <div class="dialog-actions">
            <button type="button" class="btn" data-act="cancel">취소</button>
            <button type="button" class="btn btn-primary" data-act="ok">${App.escapeHtml(options.okText || "확인")}</button>
          </div>
        </div>
      `;
      const input = backdrop.querySelector("#dialog-prompt-input");
      const done = (val) => {
        document.removeEventListener("keydown", onKey);
        backdrop.remove();
        resolve(val);
      };
      const onKey = (e) => {
        if (e.key === "Escape") done(null);
        if (e.key === "Enter") done(input.value);
      };
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) done(null);
      });
      backdrop.querySelector('[data-act="cancel"]').onclick = () => done(null);
      backdrop.querySelector('[data-act="ok"]').onclick = () =>
        done(input.value);
      document.addEventListener("keydown", onKey);
      document.body.appendChild(backdrop);
      input.focus();
      input.select();
    });
  }

  /* ---- Tool Registry & Workspace Router ---- */
  function registerTool(def) {
    if (!def || !def.id) return;
    if (!tools.has(def.id)) toolOrder.push(def.id);
    tools.set(def.id, def);
  }

  function registerToolAlias(aliasId, targetToolId, defaultOpts = {}) {
    if (!aliasId || !targetToolId) return;
    toolAliases.set(aliasId, { targetToolId, defaultOpts });
  }

  function resolveToolTarget(id, opts = {}) {
    const alias = toolAliases.get(id);
    if (alias) {
      return {
        id: alias.targetToolId,
        opts: Object.assign({}, alias.defaultOpts, opts),
      };
    }
    return { id, opts };
  }

  function getTool(id) {
    const resolved = resolveToolTarget(id);
    return tools.get(resolved.id) || null;
  }

  function getAllTools() {
    return toolOrder.map((id) => tools.get(id)).filter(Boolean);
  }

  function flashElement(el) {
    if (!el) return;
    el.classList.remove("bridge-flash");
    void el.offsetWidth;
    el.classList.add("bridge-flash");
    setTimeout(() => el.classList.remove("bridge-flash"), 950);
  }

  function buildToolHeader(def, options = {}) {
    const helpBtn = options.helpHtml
      ? `<button type="button" class="btn btn-sm btn-icon" data-tool-help-toggle title="도움말" aria-label="도움말">${Icons.svg("help", "svg-ic-sm")}</button>`
      : "";
    return `
      <header class="tool-head">
        <div class="tool-head-left">
          <span class="widget-title-icon">${Icons.svg(def.icon || "grid")}</span>
          <div>
            <h2 class="tool-head-title">${App.escapeHtml(def.title)}</h2>
            ${def.subtitle ? `<p class="tool-head-sub">${App.escapeHtml(def.subtitle)}</p>` : ""}
          </div>
        </div>
        <div class="tool-head-actions">
          ${options.extraActionsHtml || ""}
          ${helpBtn}
          <button type="button" class="btn btn-sm" data-tool-go-home title="홈으로 돌아가기">${Icons.svg("home", "svg-ic-sm")} <span>홈</span></button>
        </div>
      </header>
      ${options.helpHtml ? `<div class="help-box hidden" data-tool-help-box>${options.helpHtml}</div>` : ""}
    `;
  }

  function wireToolHeader(container) {
    const homeBtn = container.querySelector("[data-tool-go-home]");
    if (homeBtn) homeBtn.addEventListener("click", () => goHome());
    const helpBtn = container.querySelector("[data-tool-help-toggle]");
    const helpBox = container.querySelector("[data-tool-help-box]");
    if (helpBtn && helpBox) {
      helpBtn.addEventListener("click", () => {
        const hidden = helpBox.classList.toggle("hidden");
        helpBtn.classList.toggle("is-active", !hidden);
      });
    }
  }

  function renderNavAndTabs() {
    // 1. Left Rail
    const railScroll = document.getElementById("rail-scroll");
    if (railScroll) {
      let html = `
        <div>
          <div class="rail-list">
            <button type="button" class="rail-item ${activeView === "home" ? "is-active" : ""}" data-nav-view="home" data-tip="홈 대시보드" data-tip-pos="right">
              ${Icons.svg("home")}
              <span class="rail-item-label">홈 대시보드</span>
            </button>
          </div>
        </div>
      `;
      for (const grp of TOOL_GROUPS) {
        const grpTools = getAllTools().filter((t) => t.group === grp.id);
        if (!grpTools.length) continue;
        html += `<div><div class="rail-group-label">${App.escapeHtml(grp.label)}</div><div class="rail-list">`;
        for (const t of grpTools) {
          const isActive = activeView === t.id;
          const isOpen = openTabs.includes(t.id);
          html += `
            <button type="button" class="rail-item ${isActive ? "is-active" : ""}" data-nav-tool="${t.id}" data-tip="${App.escapeHtml(t.shortTitle || t.title)}" data-tip-pos="right">
              ${Icons.svg(t.icon)}
              <span class="rail-item-label">${App.escapeHtml(t.shortTitle || t.title)}</span>
              ${isOpen && !isActive ? '<span class="rail-item-dot" title="열린 탭"></span>' : ""}
            </button>
          `;
        }
        html += "</div></div>";
      }
      railScroll.innerHTML = html;
      railScroll.querySelectorAll("[data-nav-view='home']").forEach((btn) => {
        btn.onclick = () => goHome();
      });
      railScroll.querySelectorAll("[data-nav-tool]").forEach((btn) => {
        btn.onclick = () => openTool(btn.dataset.navTool);
      });
    }

    // 2. Open Workspace Tabs Strip (shown whenever at least 1 tool tab is open)
    const tabBar = document.getElementById("workspace-tabs");
    if (tabBar) {
      if (openTabs.length === 0) {
        tabBar.classList.add("hidden");
        tabBar.innerHTML = "";
      } else {
        tabBar.classList.remove("hidden");
        let html = `
          <button type="button" class="ws-tab ${activeView === "home" ? "is-active" : ""}" data-tab-home>
            ${Icons.svg("home", "svg-ic-sm")} <span>홈</span>
          </button>
        `;
        for (const id of openTabs) {
          const t = tools.get(id);
          if (!t) continue;
          html += `
            <div class="ws-tab ${activeView === id ? "is-active" : ""}" data-tab-tool="${id}" role="tab" tabindex="0">
              ${Icons.svg(t.icon, "svg-ic-sm")}
              <span>${App.escapeHtml(t.shortTitle || t.title)}</span>
              <button type="button" class="ws-tab-close" data-tab-close="${id}" title="탭 닫기" aria-label="탭 닫기">${Icons.svg("x", "svg-ic-sm")}</button>
            </div>
          `;
        }
        tabBar.innerHTML = html;
        const homeTab = tabBar.querySelector("[data-tab-home]");
        if (homeTab) homeTab.onclick = () => goHome();
        tabBar.querySelectorAll("[data-tab-tool]").forEach((el) => {
          el.onclick = (e) => {
            if (e.target.closest("[data-tab-close]")) return;
            openTool(el.dataset.tabTool);
          };
        });
        tabBar.querySelectorAll("[data-tab-close]").forEach((btn) => {
          btn.onclick = (e) => {
            e.stopPropagation();
            closeToolTab(btn.dataset.tabClose);
          };
        });
      }
    }

    // 3. Mobile Bottom 5-Tab Bar Active Highlight
    document.querySelectorAll("[data-mobile-tab]").forEach((btn) => {
      const tab = btn.dataset.mobileTab;
      const isMatch =
        (tab === "home" && activeView === "home") ||
        (tab === "lanCenter" &&
          (activeView === "lanCenter" || activeView === "lanDrop")) ||
        (tab === "game" && activeView === "game") ||
        (tab === "tools" &&
          activeView !== "home" &&
          activeView !== "lanCenter" &&
          activeView !== "lanDrop" &&
          activeView !== "game");
      btn.classList.toggle("is-active", isMatch);
    });

    // 4. Mobile Tool Sheet Grid
    const sheetBody = document.getElementById("mobile-hub-body");
    if (sheetBody) {
      let html = "";
      for (const grp of TOOL_GROUPS) {
        const grpTools = getAllTools().filter((t) => t.group === grp.id);
        if (!grpTools.length) continue;
        html += `<div class="setting-group"><div class="setting-label"><span>${App.escapeHtml(grp.label)}</span></div><div class="mobile-tool-grid">`;
        for (const t of grpTools) {
          html += `
            <button type="button" class="mobile-tool-card ${activeView === t.id ? "is-active" : ""}" data-sheet-tool="${t.id}">
              ${Icons.svg(t.icon)}
              <span>${App.escapeHtml(t.shortTitle || t.title)}</span>
            </button>
          `;
        }
        html += "</div></div>";
      }
      sheetBody.innerHTML = html;
      sheetBody.querySelectorAll("[data-sheet-tool]").forEach((btn) => {
        btn.onclick = () => {
          closeOverlays();
          openTool(btn.dataset.sheetTool);
        };
      });
    }
  }

  function deactivateTool(id, opts = {}) {
    if (!id || id === "home") return;
    const prevDef = tools.get(id);
    const prevSection = mountedTools.get(id);
    if (prevDef && prevSection && typeof prevDef.onDeactivate === "function") {
      try {
        prevDef.onDeactivate(prevSection, opts);
      } catch (err) {
        console.error(`[GoodETC] onDeactivate error (${id}):`, err);
      }
    }
  }

  function openTool(rawId, rawOpts = {}) {
    const resolved = resolveToolTarget(rawId, rawOpts);
    const id = resolved.id;
    const opts = resolved.opts || {};
    const def = tools.get(id);
    if (!def) {
      showToast("해당 도구를 찾을 수 없습니다.", "warn");
      return;
    }
    const prevActive = activeView;
    if (prevActive && prevActive !== id) {
      deactivateTool(prevActive);
    }
    closeOverlays();

    const homeStage = document.getElementById("home-stage");
    const toolStage = document.getElementById("tool-stage");
    const appStage = document.getElementById("app-stage");
    if (homeStage) homeStage.classList.add("hidden");
    if (toolStage) toolStage.classList.remove("hidden");
    if (appStage) appStage.classList.add("is-tool-view");

    // Hide all mounted tools
    mountedTools.forEach((el) => el.classList.add("hidden"));

    // Lazy mount on first visit
    let section = mountedTools.get(id);
    if (!section) {
      section = document.createElement("section");
      section.className = "tool-workspace anim-enter";
      section.dataset.toolId = id;
      if (toolStage) toolStage.appendChild(section);
      mountedTools.set(id, section);
      try {
        def.mount(section, { buildToolHeader, wireToolHeader });
      } catch (err) {
        console.error(`[GoodETC] Failed to mount tool ${id}:`, err);
        section.innerHTML = `
          ${buildToolHeader(def)}
          <div class="help-box">도구를 불러오는 중 오류가 발생했습니다: ${App.escapeHtml(err.message)}</div>
        `;
        wireToolHeader(section);
      }
    } else {
      section.classList.remove("hidden");
      section.classList.remove("anim-enter");
      void section.offsetWidth;
      section.classList.add("anim-enter");
    }

    if (!openTabs.includes(id)) {
      openTabs.push(id);
    }
    activeView = id;
    renderNavAndTabs();

    if (typeof def.onActivate === "function") {
      try {
        def.onActivate(section, opts);
      } catch (err) {
        console.error(`[GoodETC] onActivate error (${id}):`, err);
      }
    }
    if (!opts.keepScroll) {
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  }

  function sendToTool(targetId, payload = {}) {
    const opts = Object.assign({ fromBridge: true }, payload);
    openTool(targetId, opts);
    if (payload.toast) {
      showToast(payload.toast, payload.toastType || "success");
    }
  }

  function closeToolTab(id) {
    deactivateTool(id, { closed: true });
    const idx = openTabs.indexOf(id);
    if (idx >= 0) openTabs.splice(idx, 1);
    if (activeView === id) {
      if (openTabs.length > 0) {
        openTool(openTabs[Math.min(idx, openTabs.length - 1)]);
      } else {
        goHome();
      }
    } else {
      renderNavAndTabs();
    }
  }

  function getOpenTabs() {
    return [...openTabs];
  }

  function getActiveView() {
    return activeView;
  }

  function closeOtherTabs(keepId) {
    if (!openTabs.includes(keepId)) return;
    openTabs.splice(0, openTabs.length, keepId);
    if (activeView !== keepId) {
      openTool(keepId);
    } else {
      renderNavAndTabs();
    }
  }

  function closeTabsToRight(id) {
    const idx = openTabs.indexOf(id);
    if (idx < 0 || idx >= openTabs.length - 1) return;
    openTabs.splice(idx + 1);
    if (activeView !== "home" && !openTabs.includes(activeView)) {
      openTool(id);
    } else {
      renderNavAndTabs();
    }
  }

  function goHome() {
    if (activeView && activeView !== "home") {
      deactivateTool(activeView);
    }
    closeOverlays();
    activeView = "home";
    const homeStage = document.getElementById("home-stage");
    const toolStage = document.getElementById("tool-stage");
    const appStage = document.getElementById("app-stage");
    if (homeStage) {
      homeStage.classList.remove("hidden");
      homeStage.classList.remove("anim-enter");
      void homeStage.offsetWidth;
      homeStage.classList.add("anim-enter");
    }
    if (toolStage) toolStage.classList.add("hidden");
    if (appStage) appStage.classList.remove("is-tool-view");
    renderNavAndTabs();
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  /* ---- Overlays: Settings Drawer & Mobile Tool Sheet ---- */
  function openSettingsDrawer() {
    closeOverlays();
    syncSettingsDrawerInputs();
    document.getElementById("drawer-backdrop")?.classList.add("is-open");
    document.getElementById("settings-drawer")?.classList.add("is-open");
  }

  function openMobileToolSheet() {
    closeOverlays();
    renderNavAndTabs();
    document.getElementById("drawer-backdrop")?.classList.add("is-open");
    document.getElementById("mobile-hub-sheet")?.classList.add("is-open");
  }

  function closeOverlays() {
    document.getElementById("drawer-backdrop")?.classList.remove("is-open");
    document.getElementById("settings-drawer")?.classList.remove("is-open");
    document.getElementById("mobile-hub-sheet")?.classList.remove("is-open");
    closeCommandPalette();
    window.GoodEtcContextMenu?.close();
    window.GoodEtcScreensaver?.closeTopbarPopover?.();
  }

  /* ---- UI Settings Drawer Wiring ---- */
  function syncSettingsDrawerInputs() {
    const prefs = App.loadUiPrefs();
    const theme = App.getTheme();
    const hidden = App.storage.getJson(App.STORAGE_KEYS.sectionHidden, {});

    document.querySelectorAll("[data-set-theme]").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.setTheme === theme);
    });
    document.querySelectorAll("[data-set-density]").forEach((btn) => {
      btn.classList.toggle(
        "is-active",
        btn.dataset.setDensity === prefs.density,
      );
    });
    document.querySelectorAll("[data-set-layout]").forEach((btn) => {
      btn.classList.toggle(
        "is-active",
        btn.dataset.setLayout === prefs.layoutMode,
      );
    });
    document.querySelectorAll("[data-swatch-hex]").forEach((btn) => {
      btn.classList.toggle(
        "is-active",
        btn.dataset.swatchHex.toLowerCase() ===
          String(prefs.accent).toLowerCase(),
      );
    });

    const colorInput = document.getElementById("setting-accent-custom");
    if (colorInput) colorInput.value = prefs.accent;

    const setRangeFill = (el) => {
      if (!el) return;
      const min = Number(el.min || 0);
      const max = Number(el.max || 100);
      const val = Number(el.value || 0);
      const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
      el.style.setProperty(
        "--range-pct",
        `${Math.max(0, Math.min(100, pct))}%`,
      );
    };

    const fontInput = document.getElementById("setting-font-scale");
    const fontVal = document.getElementById("setting-font-scale-val");
    if (fontInput) {
      fontInput.value = String(Math.round((prefs.fontScale || 1) * 100));
      setRangeFill(fontInput);
    }
    if (fontVal)
      fontVal.textContent = `${Math.round((prefs.fontScale || 1) * 100)}%`;

    const ambInput = document.getElementById("setting-ambient");
    const ambVal = document.getElementById("setting-ambient-val");
    if (ambInput) {
      ambInput.value = String(prefs.ambient ?? 75);
      setRangeFill(ambInput);
    }
    if (ambVal) ambVal.textContent = `${prefs.ambient ?? 75}%`;

    const widthInput = document.getElementById("setting-content-width");
    const widthVal = document.getElementById("setting-content-width-val");
    if (widthInput) {
      widthInput.value = String(prefs.contentWidth || 1240);
      setRangeFill(widthInput);
    }
    if (widthVal) widthVal.textContent = `${prefs.contentWidth || 1240}px`;

    const weatherSelect = document.getElementById("setting-weather-city");
    if (weatherSelect) weatherSelect.value = prefs.weatherCity || "seoul";

    const ctxToggle = document.getElementById("setting-custom-ctx");
    if (ctxToggle) ctxToggle.checked = prefs.customContextMenu !== false;

    document.querySelectorAll("[data-toggle-section]").forEach((cb) => {
      cb.checked = !hidden[cb.dataset.toggleSection];
    });
  }

  function initSettingsDrawer() {
    const body = document.getElementById("settings-drawer-body");
    if (!body) return;

    const swatchHtml = App.ACCENT_SWATCHES.map(
      (s) =>
        `<button type="button" class="swatch-btn" data-swatch-hex="${s.hex}" style="background:${s.hex}" title="${s.name}" aria-label="${s.name}"></button>`,
    ).join("");

    const presetHtml = Object.entries(App.UI_PRESETS)
      .map(
        ([key, p]) =>
          `<button type="button" class="btn btn-sm" data-apply-preset="${key}">${App.escapeHtml(p.label)}</button>`,
      )
      .join("");

    const weatherOptions = Object.entries(App.WEATHER_REGIONS)
      .map(
        ([k, v]) => `<option value="${k}">${App.escapeHtml(v.name)}</option>`,
      )
      .join("");

    body.innerHTML = `
      <div class="setting-group">
        <div class="setting-label"><span>테마 모드</span><span class="badge">Alt+T</span></div>
        <div class="seg-control">
          <button type="button" data-set-theme="light">${Icons.svg("sun", "svg-ic-sm")} 라이트</button>
          <button type="button" data-set-theme="dark">${Icons.svg("moon", "svg-ic-sm")} 다크</button>
        </div>
      </div>

      <div class="setting-group">
        <div class="setting-label"><span>포인트 컬러</span></div>
        <div class="swatch-row">
          ${swatchHtml}
          <input type="color" id="setting-accent-custom" class="swatch-btn" title="직접 색상 선택" style="padding:0;background:transparent;" />
        </div>
      </div>

      <div class="setting-group">
        <div class="setting-label"><span>글자 크기</span><strong id="setting-font-scale-val">100%</strong></div>
        <input type="range" id="setting-font-scale" class="range-input" min="85" max="115" step="1" value="100" />
      </div>

      <div class="setting-group">
        <div class="setting-label"><span>화면 밀도</span></div>
        <div class="seg-control cols-3">
          <button type="button" data-set-density="compact">컴팩트</button>
          <button type="button" data-set-density="normal">표준</button>
          <button type="button" data-set-density="comfy">여유</button>
        </div>
      </div>

      <div class="setting-group">
        <div class="setting-label"><span>홈 레이아웃 (PC)</span></div>
        <div class="seg-control">
          <button type="button" data-set-layout="bento">2열 Bento</button>
          <button type="button" data-set-layout="single">1열 스택</button>
        </div>
      </div>

      <div class="setting-group">
        <div class="setting-label"><span>배경 오로라 강도</span><strong id="setting-ambient-val">75%</strong></div>
        <input type="range" id="setting-ambient" class="range-input" min="0" max="100" step="5" value="75" />
      </div>

      <div class="setting-group">
        <div class="setting-label"><span>최대 콘텐츠 폭</span><strong id="setting-content-width-val">1240px</strong></div>
        <input type="range" id="setting-content-width" class="range-input" min="960" max="1460" step="20" value="1240" />
      </div>

      <div class="setting-group">
        <div class="setting-label"><span>빠른 프리셋</span></div>
        <div class="preset-grid">${presetHtml}</div>
        <div class="preset-grid">
          <button type="button" class="btn btn-sm" id="btn-save-custom-preset">내 프리셋 저장</button>
          <button type="button" class="btn btn-sm" id="btn-load-custom-preset">내 프리셋 적용</button>
        </div>
      </div>

      <div class="setting-group">
        <div class="setting-label"><span>홈 섹션 표시</span></div>
        <label class="u-switch-row">
          <span>빠른 실행</span>
          <span class="u-switch"><input type="checkbox" data-toggle-section="section-search" checked /><span class="u-switch-track"></span></span>
        </label>
        <label class="u-switch-row">
          <span>오늘 할 일</span>
          <span class="u-switch"><input type="checkbox" data-toggle-section="section-todo" checked /><span class="u-switch-track"></span></span>
        </label>
        <label class="u-switch-row">
          <span>Memo</span>
          <span class="u-switch"><input type="checkbox" data-toggle-section="section-memo" checked /><span class="u-switch-track"></span></span>
        </label>
      </div>

      <div class="setting-group">
        <div class="setting-label"><span>조작 편의성</span></div>
        <label class="u-switch-row">
          <span>커스텀 우클릭 메뉴 사용</span>
          <span class="u-switch"><input type="checkbox" id="setting-custom-ctx" checked /><span class="u-switch-track"></span></span>
        </label>
      </div>

      <div class="setting-group">
        <div class="setting-label"><span>날씨 지역</span></div>
        <select id="setting-weather-city" class="field">${weatherOptions}</select>
      </div>

      <div class="setting-group">
        <div class="setting-label"><span>데이터 백업 · 복원</span></div>
        <div class="preset-grid">
          <button type="button" class="btn btn-sm" id="btn-export-backup">${Icons.svg("download", "svg-ic-sm")} 백업 저장</button>
          <button type="button" class="btn btn-sm" id="btn-import-backup">${Icons.svg("upload", "svg-ic-sm")} 백업 복원</button>
        </div>
        <input type="file" id="input-import-backup" accept=".json,application/json" class="hidden" />
        <button type="button" class="btn btn-sm btn-danger" id="btn-reset-ui">UI 설정 초기화</button>
      </div>
    `;

    body.querySelectorAll("[data-set-theme]").forEach((btn) => {
      btn.onclick = () => {
        App.applyTheme(btn.dataset.setTheme);
        syncSettingsDrawerInputs();
      };
    });
    body.querySelectorAll("[data-set-density]").forEach((btn) => {
      btn.onclick = () => {
        App.applyUiPrefs({ density: btn.dataset.setDensity });
        syncSettingsDrawerInputs();
      };
    });
    body.querySelectorAll("[data-set-layout]").forEach((btn) => {
      btn.onclick = () => {
        App.applyUiPrefs({ layoutMode: btn.dataset.setLayout });
        syncSettingsDrawerInputs();
      };
    });
    body.querySelectorAll("[data-swatch-hex]").forEach((btn) => {
      btn.onclick = () => {
        App.applyUiPrefs({ accent: btn.dataset.swatchHex });
        syncSettingsDrawerInputs();
      };
    });

    const colorInput = document.getElementById("setting-accent-custom");
    if (colorInput) {
      colorInput.oninput = (e) => {
        App.applyUiPrefs({ accent: e.target.value });
        syncSettingsDrawerInputs();
      };
    }

    const fontInput = document.getElementById("setting-font-scale");
    if (fontInput) {
      fontInput.oninput = (e) => {
        App.applyUiPrefs({ fontScale: Number(e.target.value) / 100 });
        syncSettingsDrawerInputs();
      };
    }

    const ambInput = document.getElementById("setting-ambient");
    if (ambInput) {
      ambInput.oninput = (e) => {
        App.applyUiPrefs({ ambient: Number(e.target.value) });
        syncSettingsDrawerInputs();
      };
    }

    const widthInput = document.getElementById("setting-content-width");
    if (widthInput) {
      widthInput.oninput = (e) => {
        App.applyUiPrefs({ contentWidth: Number(e.target.value) });
        syncSettingsDrawerInputs();
      };
    }

    body.querySelectorAll("[data-apply-preset]").forEach((btn) => {
      btn.onclick = () => {
        const preset = App.UI_PRESETS[btn.dataset.applyPreset];
        if (!preset) return;
        App.applyUiPrefs(preset);
        syncSettingsDrawerInputs();
        showToast(`'${preset.label}' 프리셋 적용 완료`, "success");
      };
    });

    document.getElementById("btn-save-custom-preset").onclick = () => {
      App.storage.setJson(App.STORAGE_KEYS.customPreset, App.loadUiPrefs());
      showToast("현재 UI 설정을 내 프리셋으로 저장했습니다.", "success");
    };
    document.getElementById("btn-load-custom-preset").onclick = () => {
      const saved = App.storage.getJson(App.STORAGE_KEYS.customPreset, null);
      if (!saved) {
        showToast("저장된 내 프리셋이 없습니다.", "warn");
        return;
      }
      App.applyUiPrefs(saved);
      syncSettingsDrawerInputs();
      showToast("저장된 내 프리셋을 적용했습니다.", "success");
    };

    body.querySelectorAll("[data-toggle-section]").forEach((cb) => {
      cb.onchange = () => {
        const hidden = App.storage.getJson(App.STORAGE_KEYS.sectionHidden, {});
        hidden[cb.dataset.toggleSection] = !cb.checked;
        App.storage.setJson(App.STORAGE_KEYS.sectionHidden, hidden);
        window.dispatchEvent(new CustomEvent("goodetc:sections-changed"));
      };
    });

    document.getElementById("setting-weather-city").onchange = (e) => {
      App.applyUiPrefs({ weatherCity: e.target.value });
      window.dispatchEvent(new CustomEvent("goodetc:weather-refresh"));
    };

    const ctxToggle = document.getElementById("setting-custom-ctx");
    if (ctxToggle) {
      ctxToggle.onchange = (e) => {
        App.applyUiPrefs({ customContextMenu: e.target.checked });
        if (!e.target.checked) window.GoodEtcContextMenu?.close();
        showToast(
          e.target.checked
            ? "커스텀 우클릭 메뉴를 켰습니다."
            : "브라우저 기본 우클릭 모드로 전환했습니다.",
          "info",
        );
      };
    }

    document.getElementById("btn-export-backup").onclick = () => {
      const payload = App.exportBackupPayload();
      const stamp = new Date().toISOString().slice(0, 10);
      App.downloadFile(
        `good-etc-backup-${stamp}.json`,
        JSON.stringify(payload, null, 2),
        "application/json;charset=utf-8",
      );
      showToast("백업 JSON 파일을 저장했습니다.", "success");
    };

    const fileInput = document.getElementById("input-import-backup");
    document.getElementById("btn-import-backup").onclick = () =>
      fileInput.click();
    fileInput.onchange = async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        const count = App.importBackupPayload(JSON.parse(text));
        syncSettingsDrawerInputs();
        showToast(`백업 데이터 ${count}개 항목을 복원했습니다.`, "success");
      } catch (err) {
        showToast(`복원 실패: ${err.message}`, "error");
      } finally {
        fileInput.value = "";
      }
    };

    document.getElementById("btn-reset-ui").onclick = async () => {
      const ok = await showConfirm(
        "UI 설정 초기화",
        "테마·색상·글자 크기·섹션 표시 설정을 기본값으로 되돌릴까요? (할 일·메모·즐겨찾기는 유지됩니다)",
        { danger: true, okText: "초기화" },
      );
      if (!ok) return;
      App.storage.remove(App.STORAGE_KEYS.uiPrefs);
      App.storage.remove(App.STORAGE_KEYS.sectionHidden);
      App.applyUiPrefs(App.DEFAULT_UI_PREFS);
      syncSettingsDrawerInputs();
      window.dispatchEvent(new CustomEvent("goodetc:sections-changed"));
      showToast("UI 설정을 초기화했습니다.", "success");
    };

    syncSettingsDrawerInputs();
  }

  /* ---- Enhanced Command Palette (Ctrl+K) ---- */
  function generateUuid() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === "x" ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function buildCommandItems(rawQuery) {
    const q = String(rawQuery || "").trim();
    const ql = q.toLowerCase();
    const items = [];

    // Direct smart commands
    if (/^todo\s+.+/i.test(q)) {
      const text = q.replace(/^todo\s+/i, "").trim();
      items.push({
        icon: "checkSquare",
        title: `할 일 바로 추가: "${text}"`,
        sub: "오늘 할 일 목록에 즉시 등록",
        badge: "Enter",
        run: () => {
          window.dispatchEvent(
            new CustomEvent("goodetc:quick-add-todo", { detail: { text } }),
          );
          showToast(`할 일을 추가했습니다: ${text}`, "success");
        },
      });
    }

    if (/^uuid$/i.test(q)) {
      items.push({
        icon: "hash",
        title: "UUID v4 생성 및 복사",
        sub: "무작위 UUID를 생성해 클립보드에 복사합니다.",
        badge: "복사",
        run: async () => {
          const id = generateUuid();
          await App.copyText(id);
          showToast(`UUID 복사 완료: ${id}`, "success");
        },
      });
    }

    if (/^(timestamp|now)$/i.test(q)) {
      const now = Date.now();
      items.push({
        icon: "clock",
        title: `현재 타임스탬프 복사 (${Math.floor(now / 1000)})`,
        sub: new Date(now).toISOString(),
        badge: "복사",
        run: async () => {
          await App.copyText(String(Math.floor(now / 1000)));
          showToast("Unix 타임스탬프를 복사했습니다.", "success");
        },
      });
    }

    if (/^(b64|base64)\s+.+/i.test(q)) {
      const payload = q.replace(/^(b64|base64)\s+/i, "");
      const encoded = App.encodeBase64Text(payload);
      items.push({
        icon: "code",
        title: "Base64 인코딩 결과 복사",
        sub: encoded,
        badge: "복사",
        run: async () => {
          await App.copyText(encoded);
          showToast("Base64 인코딩 결과를 복사했습니다.", "success");
        },
      });
    }

    if (/^b64d\s+.+/i.test(q)) {
      const payload = q.replace(/^b64d\s+/i, "");
      try {
        const decoded = App.decodeBase64Text(payload);
        items.push({
          icon: "code",
          title: "Base64 디코딩 결과 복사",
          sub: decoded,
          badge: "복사",
          run: async () => {
            await App.copyText(decoded);
            showToast("Base64 디코딩 결과를 복사했습니다.", "success");
          },
        });
      } catch (_err) {
        // Ignore invalid base64
      }
    }

    if (/^urlencode\s+.+/i.test(q)) {
      const payload = q.replace(/^urlencode\s+/i, "");
      const encoded = encodeURIComponent(payload);
      items.push({
        icon: "link",
        title: "URL 인코딩 결과 복사",
        sub: encoded,
        badge: "복사",
        run: async () => {
          await App.copyText(encoded);
          showToast("URL 인코딩 결과를 복사했습니다.", "success");
        },
      });
    }

    // Home & Theme actions
    const baseActions = [
      {
        icon: "home",
        title: "홈 대시보드",
        sub: "빠른 실행 · 오늘 할 일 · Memo",
        keywords: "home 대시보드 홈",
        badge: "이동",
        run: () => goHome(),
      },
      {
        icon: App.getTheme() === "dark" ? "sun" : "moon",
        title:
          App.getTheme() === "dark" ? "라이트 테마로 전환" : "다크 테마로 전환",
        sub: "단축키 Alt+T",
        keywords: "theme 다크 라이트 dark light 테마",
        badge: "Alt+T",
        run: () => {
          const next = App.toggleTheme();
          showToast(
            next === "dark"
              ? "다크 모드로 전환했습니다."
              : "라이트 모드로 전환했습니다.",
            "info",
          );
        },
      },
      {
        icon: "monitor",
        title: "화면보호기 바로 실행 (전체화면)",
        sub: "현재 선택된 3D 씬으로 즉시 전환 · ESC로 복귀 (Alt+S)",
        keywords: "screensaver 화면보호기 전체화면 종이마을 보일러실 불멍 휴식",
        badge: "Alt+S",
        run: () => window.GoodEtcScreensaver?.launchQuick?.(),
      },
      {
        icon: "sliders",
        title: "UI 설정 · 백업 열기",
        sub: "테마, 포인트 컬러, 폰트 크기, 레이아웃, 백업/복원",
        keywords: "settings 설정 ui 프리셋 백업",
        badge: "설정",
        run: () => openSettingsDrawer(),
      },
    ];

    for (const act of baseActions) {
      if (
        !ql ||
        act.title.toLowerCase().includes(ql) ||
        act.sub.toLowerCase().includes(ql) ||
        act.keywords.toLowerCase().includes(ql)
      ) {
        items.push(act);
      }
    }

    // Registered Tools
    for (const t of getAllTools()) {
      const hay =
        `${t.title} ${t.shortTitle || ""} ${t.subtitle || ""} ${(t.keywords || []).join(" ")}`.toLowerCase();
      if (!ql || hay.includes(ql)) {
        items.push({
          icon: t.icon,
          title: t.title,
          sub: t.subtitle || "도구 워크스페이스 열기",
          badge: "도구",
          run: () => openTool(t.id),
        });
      }
    }

    // Favorites
    if (ql) {
      const favs = App.storage.getJson(App.STORAGE_KEYS.favorites, []);
      if (Array.isArray(favs)) {
        for (const f of favs) {
          const name = String(f.title || f.name || "");
          const url = String(f.url || "");
          if (
            name.toLowerCase().includes(ql) ||
            url.toLowerCase().includes(ql)
          ) {
            items.push({
              icon: f.icon || "link",
              title: name || url,
              sub: url,
              badge: "즐겨찾기",
              run: () =>
                window.open(
                  App.normalizeUrl(url),
                  "_blank",
                  "noopener,noreferrer",
                ),
            });
          }
        }
      }

      // Memos
      const memos = App.storage.getJson(App.STORAGE_KEYS.memoNotes, []);
      if (Array.isArray(memos)) {
        for (const m of memos) {
          const title = String(m.title || "제목 없음");
          const content = String(m.content || "");
          if (
            title.toLowerCase().includes(ql) ||
            content.toLowerCase().includes(ql)
          ) {
            items.push({
              icon: "stickyNote",
              title: `메모: ${title}`,
              sub: content.slice(0, 72) || "(빈 메모)",
              badge: "메모",
              run: () => {
                goHome();
                window.dispatchEvent(
                  new CustomEvent("goodetc:select-memo", {
                    detail: { id: m.id },
                  }),
                );
              },
            });
          }
        }
      }

      // Web search fallbacks
      items.push({
        icon: "search",
        title: `Google에서 "${q}" 검색`,
        sub: "새 탭에서 Google 검색 열기",
        badge: "웹",
        run: () =>
          window.open(
            `https://www.google.com/search?q=${encodeURIComponent(q)}`,
            "_blank",
            "noopener,noreferrer",
          ),
      });
      items.push({
        icon: "search",
        title: `Naver에서 "${q}" 검색`,
        sub: "새 탭에서 Naver 검색 열기",
        badge: "웹",
        run: () =>
          window.open(
            `https://search.naver.com/search.naver?query=${encodeURIComponent(q)}`,
            "_blank",
            "noopener,noreferrer",
          ),
      });
    }

    return items.slice(0, 24);
  }

  function renderCmdList() {
    const list = document.getElementById("cmd-list");
    if (!list) return;
    if (!cmdState.items.length) {
      list.innerHTML = `<div class="todo-empty">일치하는 명령이나 도구가 없습니다.</div>`;
      return;
    }
    list.innerHTML = cmdState.items
      .map(
        (it, idx) => `
      <button type="button" class="cmd-item ${idx === cmdState.selected ? "is-selected" : ""}" data-cmd-idx="${idx}">
        ${Icons.svg(it.icon || "search")}
        <span class="cmd-item-text">
          <strong>${App.escapeHtml(it.title)}</strong>
          <small>${App.escapeHtml(it.sub || "")}</small>
        </span>
        ${it.badge ? `<kbd>${App.escapeHtml(it.badge)}</kbd>` : ""}
      </button>
    `,
      )
      .join("");
    list.querySelectorAll("[data-cmd-idx]").forEach((btn) => {
      btn.onclick = () => runCmdItem(Number(btn.dataset.cmdIdx));
    });
    const selectedEl = list.querySelector(".cmd-item.is-selected");
    if (selectedEl) selectedEl.scrollIntoView({ block: "nearest" });
  }

  function runCmdItem(idx) {
    const item = cmdState.items[idx];
    if (!item) return;
    closeCommandPalette();
    item.run();
  }

  function openCommandPalette() {
    closeOverlays();
    const modal = document.getElementById("cmd-backdrop");
    const input = document.getElementById("cmd-input");
    if (!modal || !input) return;
    modal.classList.remove("hidden");
    cmdState.open = true;
    input.value = "";
    cmdState.items = buildCommandItems("");
    cmdState.selected = 0;
    renderCmdList();
    setTimeout(() => input.focus(), 10);
  }

  function closeCommandPalette() {
    const modal = document.getElementById("cmd-backdrop");
    if (modal) modal.classList.add("hidden");
    cmdState.open = false;
  }

  function initShell() {
    App.applyTheme(App.getTheme());
    App.applyUiPrefs(App.loadUiPrefs());

    // Topbar theme toggle button
    const themeBtn = document.getElementById("btn-theme-toggle");
    const syncThemeIcon = (animate = false) => {
      if (!themeBtn) return;
      const isDark = App.getTheme() === "dark";
      themeBtn.innerHTML = Icons.svg(isDark ? "sun" : "moon");
      const label = isDark
        ? "라이트 모드로 전환 (Alt+T)"
        : "다크 모드로 전환 (Alt+T)";
      themeBtn.setAttribute("data-tip", label);
      themeBtn.setAttribute("aria-label", label);
      if (animate) {
        themeBtn.classList.remove("is-morphing");
        void themeBtn.offsetWidth;
        themeBtn.classList.add("is-morphing");
        setTimeout(() => themeBtn.classList.remove("is-morphing"), 380);
      }
    };
    syncThemeIcon(false);
    window.addEventListener("goodetc:theme-changed", () => syncThemeIcon(true));
    if (themeBtn) {
      themeBtn.onclick = () => App.toggleTheme();
    }

    // Rail collapse button & brand click
    document
      .getElementById("btn-rail-collapse")
      ?.addEventListener("click", () => {
        const prefs = App.loadUiPrefs();
        App.applyUiPrefs({ railCollapsed: !prefs.railCollapsed });
      });
    document
      .getElementById("btn-rail-expand")
      ?.addEventListener("click", () => {
        const prefs = App.loadUiPrefs();
        App.applyUiPrefs({ railCollapsed: !prefs.railCollapsed });
      });
    document
      .getElementById("btn-brand-home")
      ?.addEventListener("click", () => goHome());

    // Settings drawer buttons
    document
      .getElementById("btn-open-settings")
      ?.addEventListener("click", openSettingsDrawer);
    document
      .getElementById("btn-close-settings")
      ?.addEventListener("click", closeOverlays);
    document
      .getElementById("btn-close-mobile-hub")
      ?.addEventListener("click", closeOverlays);
    document
      .getElementById("drawer-backdrop")
      ?.addEventListener("click", closeOverlays);

    // Command palette triggers
    document
      .getElementById("btn-open-cmd")
      ?.addEventListener("click", openCommandPalette);
    const cmdBackdrop = document.getElementById("cmd-backdrop");
    const cmdInput = document.getElementById("cmd-input");
    cmdBackdrop?.addEventListener("click", (e) => {
      if (e.target === cmdBackdrop) closeCommandPalette();
    });
    cmdInput?.addEventListener("input", () => {
      cmdState.items = buildCommandItems(cmdInput.value);
      cmdState.selected = 0;
      renderCmdList();
    });
    cmdInput?.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        cmdState.selected = Math.min(
          cmdState.items.length - 1,
          cmdState.selected + 1,
        );
        renderCmdList();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        cmdState.selected = Math.max(0, cmdState.selected - 1);
        renderCmdList();
      } else if (e.key === "Enter") {
        e.preventDefault();
        runCmdItem(cmdState.selected);
      } else if (e.key === "Escape") {
        e.preventDefault();
        closeCommandPalette();
      }
    });

    // Mobile Bottom 5-Tab Bar
    document.querySelectorAll("[data-mobile-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tab = btn.dataset.mobileTab;
        if (tab === "home") goHome();
        else if (tab === "tools") openMobileToolSheet();
        else if (tab === "lanCenter") openTool("lanCenter");
        else if (tab === "game") openTool("game");
        else if (tab === "settings") openSettingsDrawer();
      });
    });

    // Global Keyboard Shortcuts
    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (cmdState.open) closeCommandPalette();
        else openCommandPalette();
      } else if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === "t") {
        e.preventDefault();
        App.toggleTheme();
      } else if (e.altKey && !e.ctrlKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        window.GoodEtcScreensaver?.launchQuick?.();
      } else if (e.key === "Escape") {
        if (cmdState.open) closeCommandPalette();
        else closeOverlays();
      }
    });

    initSettingsDrawer();
    renderNavAndTabs();
  }

  window.GoodEtcUI = {
    showToast,
    showConfirm,
    showPrompt,
    registerTool,
    registerToolAlias,
    getTool,
    getAllTools,
    openTool,
    sendToTool,
    flashElement,
    closeToolTab,
    closeOtherTabs,
    closeTabsToRight,
    getOpenTabs,
    getActiveView,
    goHome,
    openSettingsDrawer,
    openMobileToolSheet,
    closeOverlays,
    openCommandPalette,
    closeCommandPalette,
    renderNavAndTabs,
    buildToolHeader,
    wireToolHeader,
    initShell,
  };
})();
