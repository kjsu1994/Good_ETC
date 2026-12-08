/* =========================================================================
   Good ETC Studio OS — Bento Home Dashboard Widgets
   Clock & Weather + Quick Launch (Search + Favorites) + Smart Todo + Memo
   ========================================================================= */
(function () {
  "use strict";

  const App = window.GoodEtcApp;
  const Icons = window.GoodEtcIcons;
  const UI = window.GoodEtcUI;

  const DEFAULT_FAVORITES = [
    ["groupware", "그룹웨어", "https://imtplus.hanbiro.net", "fa-home"],
    ["gemini", "Gemini", "https://gemini.google.com/app", "fa-robot"],
    ["git", "Git", "http://192.168.1.146/Git", "fa-code-branch"],
    [
      "redmine",
      "일일보고",
      "http://192.168.1.74:8080/redmine/projects/satellite_division_mm/issues",
      "fa-file-invoice",
    ],
    [
      "erp",
      "SystemEver(erp)",
      "https://pms.systemevererp.com/",
      "fa-user-shield",
    ],
    [
      "sema",
      "과기공제회",
      "https://www.sema.or.kr/sema/main/main.do",
      "fa-microchip",
    ],
    ["sms", "문자전송", "https://messageme.co.kr/", "fa-sms"],
  ];

  const DEFAULT_SECTION_ORDER = [
    "section-search",
    "section-todo",
    "section-memo",
  ];

  let weatherCache = { city: "", fetchedAt: 0 };
  let favMode = ""; // "" | "edit" | "delete"
  let favEditingId = "";
  let todoFilter = "all"; // all | active | completed
  let memoSearchTerm = "";

  /* ---- Topbar Clock & Weather ---- */
  function startClock() {
    const el = document.getElementById("topbar-clock");
    if (!el) return;
    const days = ["일", "월", "화", "수", "목", "금", "토"];
    const tick = () => {
      const now = new Date();
      const mm = now.getMonth() + 1;
      const dd = now.getDate();
      const day = days[now.getDay()];
      const hh = String(now.getHours()).padStart(2, "0");
      const mi = String(now.getMinutes()).padStart(2, "0");
      el.textContent = `${mm}/${dd} (${day}) ${hh}:${mi}`;
    };
    tick();
    setInterval(tick, 10000);
  }

  async function refreshWeather(force = false) {
    const box = document.getElementById("topbar-weather");
    if (!box) return;
    const prefs = App.loadUiPrefs();
    const cityKey = prefs.weatherCity || "seoul";
    const city = App.WEATHER_REGIONS[cityKey] || App.WEATHER_REGIONS.seoul;
    const now = Date.now();
    if (
      !force &&
      weatherCache.city === cityKey &&
      now - weatherCache.fetchedAt < 15 * 60 * 1000
    ) {
      return;
    }
    box.innerHTML = `${Icons.svg("cloud", "svg-ic-sm")} <span>${App.escapeHtml(city.name)} ...</span>`;
    try {
      const url = `https://api.openweathermap.org/data/2.5/weather?lat=${city.lat}&lon=${city.lon}&appid=${App.WEATHER_API_KEY}&units=metric&lang=kr`;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const temp = Math.round(data.main?.temp ?? 0);
      const desc = data.weather?.[0]?.description || "";
      const mainCond = String(data.weather?.[0]?.main || "").toLowerCase();
      const iconCode = data.weather?.[0]?.icon || "";
      weatherCache = { city: cityKey, fetchedAt: now };
      window.GoodEtcWeatherState = {
        cityKey,
        cityName: city.name,
        temp,
        desc,
        main: mainCond,
        iconCode,
        fetchedAt: now,
      };
      window.dispatchEvent(
        new CustomEvent("goodetc:weather-updated", {
          detail: window.GoodEtcWeatherState,
        }),
      );
      box.title = `${city.name} 현재 날씨: ${desc} (${temp}°C)`;
      box.innerHTML = iconCode
        ? `<img src="https://openweathermap.org/img/wn/${App.escapeHtml(iconCode)}.png" alt="" /> <span>${App.escapeHtml(city.name)} ${temp}°C</span>`
        : `${Icons.svg("cloud", "svg-ic-sm")} <span>${App.escapeHtml(city.name)} ${temp}°C</span>`;
    } catch (_err) {
      box.title = "오프라인 또는 날씨 응답 지연";
      box.innerHTML = `${Icons.svg("cloud", "svg-ic-sm")} <span>${App.escapeHtml(city.name)}</span>`;
    }
  }

  /* ---- Section Ordering, Visibility & Collapse ---- */
  function applySectionLayout() {
    const grid = document.getElementById("bento-home");
    if (!grid) return;
    const savedOrder = App.storage.getJson(
      App.STORAGE_KEYS.sectionOrder,
      DEFAULT_SECTION_ORDER,
    );
    const order = Array.isArray(savedOrder)
      ? savedOrder.filter((id) => DEFAULT_SECTION_ORDER.includes(id))
      : [...DEFAULT_SECTION_ORDER];
    for (const id of DEFAULT_SECTION_ORDER) {
      if (!order.includes(id)) order.push(id);
    }
    const hidden = App.storage.getJson(App.STORAGE_KEYS.sectionHidden, {});
    const collapsed = App.storage.getJson(App.STORAGE_KEYS.collapsed, {});

    order.forEach((id) => {
      const card = document.getElementById(id);
      if (!card) return;
      grid.appendChild(card);
      card.classList.toggle("is-hidden", Boolean(hidden[id]));
      card.classList.toggle("is-collapsed", Boolean(collapsed[id]));
      const colBtn = card.querySelector("[data-card-collapse]");
      if (colBtn) {
        colBtn.innerHTML = Icons.svg(
          collapsed[id] ? "chevronDown" : "chevronUp",
          "svg-ic-sm",
        );
      }
    });
  }

  function moveSection(id, dir) {
    const saved = App.storage.getJson(
      App.STORAGE_KEYS.sectionOrder,
      DEFAULT_SECTION_ORDER,
    );
    const order = Array.isArray(saved)
      ? [...saved]
      : [...DEFAULT_SECTION_ORDER];
    for (const key of DEFAULT_SECTION_ORDER) {
      if (!order.includes(key)) order.push(key);
    }
    const idx = order.indexOf(id);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= order.length) return;
    [order[idx], order[target]] = [order[target], order[idx]];
    App.storage.setJson(App.STORAGE_KEYS.sectionOrder, order);
    applySectionLayout();
  }

  function toggleSectionCollapse(id) {
    const collapsed = App.storage.getJson(App.STORAGE_KEYS.collapsed, {});
    collapsed[id] = !collapsed[id];
    App.storage.setJson(App.STORAGE_KEYS.collapsed, collapsed);
    applySectionLayout();
  }

  /* ---- Widget 1: Quick Launch (Search + Favorites) ---- */
  function loadFavorites() {
    const saved = App.storage.getJson(App.STORAGE_KEYS.favorites, null);
    const list = Array.isArray(saved)
      ? saved
      : DEFAULT_FAVORITES.map(([id, title, url, icon]) => ({
          id,
          key: id,
          title,
          url,
          icon,
        }));
    return list
      .map((item) => ({
        id: String(
          item.id || `fav_${Date.now()}_${Math.random().toString(16).slice(2)}`,
        ),
        key: String(item.key || ""),
        title: String(item.title || item.name || "").trim(),
        url: String(item.url || "").trim(),
        icon: String(item.icon || "link").trim() || "link",
      }))
      .filter((x) => x.title && x.url);
  }

  function saveFavorites(list) {
    App.storage.setJson(App.STORAGE_KEYS.favorites, list);
  }

  function getFaviconCandidates(rawUrl) {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      return [];
    }
    try {
      const normalized = App.normalizeUrl(rawUrl);
      if (!normalized) return [];
      const u = new URL(normalized);
      if (u.protocol !== "http:" && u.protocol !== "https:") return [];
      const host = u.hostname;
      if (!host) return [];
      const direct = `${u.origin}/favicon.ico`;
      if (App.isPrivateLanHost?.(host)) {
        return [direct];
      }
      return [
        `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`,
        direct,
      ];
    } catch (_err) {
      return [];
    }
  }

  function renderQuickLaunch() {
    const grid = document.getElementById("fav-grid");
    if (!grid) return;
    const favs = loadFavorites();
    App.postToNativeBrowser?.({
      type: "goodetc:favorites-sync",
      items: favs.map((x) => ({ title: x.title, url: x.url })),
    });

    document
      .getElementById("btn-fav-edit-mode")
      ?.classList.toggle("is-active", favMode === "edit");
    document
      .getElementById("btn-fav-del-mode")
      ?.classList.toggle("is-active", favMode === "delete");

    const hint = document.getElementById("fav-mode-hint");
    if (hint) {
      if (favMode === "edit") {
        hint.textContent = "수정할 즐겨찾기 카드를 클릭하세요.";
        hint.classList.remove("hidden");
      } else if (favMode === "delete") {
        hint.textContent = "삭제할 즐겨찾기 카드를 클릭하세요.";
        hint.classList.remove("hidden");
      } else {
        hint.classList.add("hidden");
      }
    }

    grid.innerHTML = favs
      .map((f) => {
        const candidates = getFaviconCandidates(f.url);
        const firstSrc = candidates[0] || "";
        const secondSrc = candidates[1] || "";
        const imgTag = firstSrc
          ? `<img class="fav-card-favicon" src="${App.escapeHtml(firstSrc)}" data-fallback-src="${App.escapeHtml(secondSrc)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" />`
          : "";
        return `
      <a class="fav-card ${favMode ? "is-selecting" : ""}" draggable="${favMode ? "false" : "true"}" href="${App.escapeHtml(App.normalizeUrl(f.url))}" target="_blank" rel="noopener noreferrer" data-fav-id="${App.escapeHtml(f.id)}" title="${App.escapeHtml(f.title)} (${App.escapeHtml(f.url)})">
        <span class="fav-card-ic">
          <span class="fav-card-ic-fallback">${Icons.svg(f.icon)}</span>
          ${imgTag}
        </span>
        <span class="fav-card-name">${App.escapeHtml(f.title)}</span>
      </a>
    `;
      })
      .join("");

    grid.querySelectorAll(".fav-card-favicon").forEach((img) => {
      const wrap = img.closest(".fav-card-ic");
      const tryNextOrRemove = () => {
        const nextSrc = img.dataset.fallbackSrc || "";
        if (nextSrc) {
          img.dataset.fallbackSrc = "";
          img.src = nextSrc;
          return;
        }
        wrap?.classList.remove("has-favicon");
        img.remove();
      };
      const markLoaded = () => {
        if (img.naturalWidth >= 12 && img.naturalHeight >= 12) {
          img.classList.add("is-loaded");
          wrap?.classList.add("has-favicon");
        } else {
          tryNextOrRemove();
        }
      };
      img.addEventListener("load", markLoaded);
      img.addEventListener("error", tryNextOrRemove);
      if (img.complete) {
        if (img.naturalWidth > 0) markLoaded();
        else tryNextOrRemove();
      }
    });

    let dragFavId = "";
    grid.querySelectorAll("[data-fav-id]").forEach((card) => {
      card.addEventListener("dragstart", (e) => {
        if (favMode) return;
        dragFavId = card.dataset.favId || "";
        card.style.opacity = "0.45";
        e.dataTransfer?.setData("text/plain", dragFavId);
      });
      card.addEventListener("dragend", () => {
        dragFavId = "";
        card.style.opacity = "";
        grid.querySelectorAll("[data-fav-id]").forEach((el) => {
          el.style.outline = "";
        });
      });
      card.addEventListener("dragover", (e) => {
        if (!dragFavId || dragFavId === card.dataset.favId) return;
        e.preventDefault();
        card.style.outline = "2px solid var(--accent)";
      });
      card.addEventListener("dragleave", () => {
        card.style.outline = "";
      });
      card.addEventListener("drop", (e) => {
        e.preventDefault();
        card.style.outline = "";
        const targetId = card.dataset.favId || "";
        if (!dragFavId || !targetId || dragFavId === targetId) return;
        const list = loadFavorites();
        const fromIdx = list.findIndex((x) => x.id === dragFavId);
        const toIdx = list.findIndex((x) => x.id === targetId);
        if (fromIdx < 0 || toIdx < 0) return;
        const [moved] = list.splice(fromIdx, 1);
        list.splice(toIdx, 0, moved);
        saveFavorites(list);
        renderQuickLaunch();
      });

      card.addEventListener("click", async (e) => {
        if (!favMode) {
          if (
            window.chrome &&
            window.chrome.webview &&
            typeof window.chrome.webview.postMessage === "function"
          ) {
            e.preventDefault();
            const href = card.getAttribute("href") || "";
            const name =
              card.querySelector(".fav-card-name")?.textContent?.trim() || "";
            App.openExternalUrl(href, name);
          }
          return;
        }
        e.preventDefault();
        const id = card.dataset.favId;
        const list = loadFavorites();
        const target = list.find((x) => x.id === id);
        if (!target) return;

        if (favMode === "edit") {
          openFavEditor(target);
        } else if (favMode === "delete") {
          const ok = await UI.showConfirm(
            "즐겨찾기 삭제",
            `'${target.title}' 즐겨찾기를 삭제할까요?`,
            { danger: true, okText: "삭제" },
          );
          if (!ok) return;
          saveFavorites(list.filter((x) => x.id !== id));
          favMode = "";
          renderQuickLaunch();
          UI.showToast(`'${target.title}' 삭제 완료`, "info");
        }
      });
    });
  }

  function openFavEditor(existing = null) {
    const wrap = document.getElementById("fav-editor-wrap");
    if (!wrap) return;
    favEditingId = existing ? existing.id : "";
    let selectedIcon = existing ? Icons.resolveName(existing.icon) : "link";

    const renderPicker = () =>
      Icons.PICKER_ICONS.map(
        (name) =>
          `<button type="button" class="btn btn-sm btn-icon ${name === selectedIcon ? "is-active" : ""}" data-pick-ic="${name}" title="${name}">${Icons.svg(name, "svg-ic-sm")}</button>`,
      ).join("");

    wrap.classList.remove("hidden");
    wrap.innerHTML = `
      <div class="fav-editor u-form-card">
        <div class="u-float-field">
          <input type="text" class="field" id="fav-ed-title" placeholder=" " value="${App.escapeHtml(existing?.title || "")}" />
          <label for="fav-ed-title">이름 (예: GitHub)</label>
        </div>
        <div class="u-float-field">
          <input type="text" class="field" id="fav-ed-url" placeholder=" " value="${App.escapeHtml(existing?.url || "")}" />
          <label for="fav-ed-url">URL (예: https://github.com)</label>
        </div>
        <div class="icon-picker-grid" id="fav-ed-icons">${renderPicker()}</div>
        <div class="fav-editor-actions">
          <span class="badge">${existing ? "즐겨찾기 수정" : "새 즐겨찾기 추가"}</span>
          <div style="display:flex;gap:6px;">
            <button type="button" class="btn btn-sm" id="fav-ed-cancel">취소</button>
            <button type="button" class="btn btn-sm btn-primary" id="fav-ed-save">저장</button>
          </div>
        </div>
      </div>
    `;

    const iconBox = wrap.querySelector("#fav-ed-icons");
    iconBox.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-pick-ic]");
      if (!btn) return;
      selectedIcon = btn.dataset.pickIc;
      iconBox.innerHTML = renderPicker();
    });

    wrap.querySelector("#fav-ed-cancel").onclick = () => {
      wrap.classList.add("hidden");
      favEditingId = "";
      favMode = "";
      renderQuickLaunch();
    };

    wrap.querySelector("#fav-ed-save").onclick = () => {
      const title = wrap.querySelector("#fav-ed-title").value.trim();
      const url = App.normalizeUrl(
        wrap.querySelector("#fav-ed-url").value.trim(),
      );
      if (!title || !url) {
        UI.showToast("이름과 URL을 모두 입력해주세요.", "warn");
        return;
      }
      const list = loadFavorites();
      if (favEditingId) {
        const idx = list.findIndex((x) => x.id === favEditingId);
        if (idx >= 0) {
          list[idx] = { ...list[idx], title, url, icon: selectedIcon };
        }
      } else {
        list.push({
          id: `fav_${Date.now()}`,
          key: "",
          title,
          url,
          icon: selectedIcon,
        });
      }
      saveFavorites(list);
      wrap.classList.add("hidden");
      favEditingId = "";
      favMode = "";
      renderQuickLaunch();
      UI.showToast(
        existing ? "즐겨찾기를 수정했습니다." : "즐겨찾기를 추가했습니다.",
        "success",
      );
    };
    wrap.querySelector("#fav-ed-title").focus();
  }

  function initQuickLaunch() {
    const form = document.getElementById("quick-search-form");
    const engine = document.getElementById("quick-search-engine");
    const input = document.getElementById("quick-search-input");
    form?.addEventListener("submit", (e) => {
      e.preventDefault();
      const q = input.value.trim();
      if (!q) return;
      const url =
        engine.value === "naver"
          ? `https://search.naver.com/search.naver?query=${encodeURIComponent(q)}`
          : `https://www.google.com/search?q=${encodeURIComponent(q)}`;
      App.openExternalUrl(url, q);
    });

    window.addEventListener("goodetc:browser-add-favorite", (ev) => {
      const detail = ev.detail || {};
      const url = App.normalizeUrl(detail.url || "");
      if (!url) return;
      const title =
        String(detail.title || url)
          .trim()
          .slice(0, 40) || url;
      const list = loadFavorites();
      if (list.some((x) => App.normalizeUrl(x.url) === url)) {
        UI.showToast(`이미 즐겨찾기에 있는 주소입니다.`, "info");
        return;
      }
      list.push({
        id: `fav_${Date.now()}`,
        title,
        url,
        icon: "globe",
      });
      saveFavorites(list);
      renderQuickLaunch();
      UI.showToast(`'${title}' 즐겨찾기에 추가했습니다.`, "success");
    });

    window.addEventListener("goodetc:browser-edit-favorite", (ev) => {
      const detail = ev.detail || {};
      const oldUrl = App.normalizeUrl(detail.oldUrl || "");
      const url = App.normalizeUrl(detail.url || "");
      const title =
        String(detail.title || url)
          .trim()
          .slice(0, 40) || url;
      if (!oldUrl || !url) return;
      const list = loadFavorites();
      const idx = list.findIndex((x) => App.normalizeUrl(x.url) === oldUrl);
      if (idx >= 0) {
        list[idx] = { ...list[idx], title, url };
        saveFavorites(list);
        renderQuickLaunch();
      }
    });

    window.addEventListener("goodetc:browser-delete-favorite", (ev) => {
      const detail = ev.detail || {};
      const targetUrl = App.normalizeUrl(detail.url || "");
      if (!targetUrl) return;
      const list = loadFavorites().filter(
        (x) => App.normalizeUrl(x.url) !== targetUrl,
      );
      saveFavorites(list);
      renderQuickLaunch();
    });

    window.addEventListener("goodetc:browser-reorder-favorites", (ev) => {
      const urls = Array.isArray(ev.detail?.urls) ? ev.detail.urls : [];
      if (!urls.length) return;
      const list = loadFavorites();
      const norm = (u) =>
        App.normalizeUrl(u || "")
          .replace(/\/+$/, "")
          .toLowerCase();
      const byUrl = new Map(list.map((item) => [norm(item.url), item]));
      const reordered = [];
      for (const u of urls) {
        const key = norm(u);
        if (byUrl.has(key)) {
          reordered.push(byUrl.get(key));
          byUrl.delete(key);
        }
      }
      for (const rem of byUrl.values()) {
        reordered.push(rem);
      }
      saveFavorites(reordered);
      renderQuickLaunch();
    });

    document.getElementById("btn-fav-add")?.addEventListener("click", () => {
      favMode = "";
      openFavEditor(null);
    });
    document
      .getElementById("btn-fav-edit-mode")
      ?.addEventListener("click", () => {
        document.getElementById("fav-editor-wrap")?.classList.add("hidden");
        favMode = favMode === "edit" ? "" : "edit";
        renderQuickLaunch();
      });
    document
      .getElementById("btn-fav-del-mode")
      ?.addEventListener("click", () => {
        document.getElementById("fav-editor-wrap")?.classList.add("hidden");
        favMode = favMode === "delete" ? "" : "delete";
        renderQuickLaunch();
      });
    document
      .getElementById("btn-fav-reset")
      ?.addEventListener("click", async () => {
        const ok = await UI.showConfirm(
          "즐겨찾기 초기화",
          "즐겨찾기 목록을 기본값으로 되돌릴까요?",
          { danger: true, okText: "초기화" },
        );
        if (!ok) return;
        App.storage.remove(App.STORAGE_KEYS.favorites);
        favMode = "";
        document.getElementById("fav-editor-wrap")?.classList.add("hidden");
        renderQuickLaunch();
        UI.showToast("기본 즐겨찾기로 복원했습니다.", "success");
      });

    renderQuickLaunch();
  }

  /* ---- Widget 2: Smart Todo ---- */
  function loadTodos() {
    const list = App.storage.getJson(App.STORAGE_KEYS.todos, []);
    if (!Array.isArray(list)) return [];
    return list.map((t, idx) => ({
      id: t.id || `todo_${Date.now()}_${idx}`,
      text: String(t.text || ""),
      completed: Boolean(t.completed),
      due: String(t.due || ""),
      priority: ["low", "normal", "high", "urgent"].includes(t.priority)
        ? t.priority
        : "normal",
    }));
  }

  function saveTodos(list) {
    App.storage.setJson(App.STORAGE_KEYS.todos, list);
  }

  function addTodoItem(text, due = "", priority = "normal") {
    const clean = String(text || "").trim();
    if (!clean) return false;
    const list = loadTodos();
    list.unshift({
      id: `todo_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`,
      text: clean,
      completed: false,
      due,
      priority,
    });
    saveTodos(list);
    renderTodos();
    return true;
  }

  function renderTodos() {
    const listEl = document.getElementById("todo-list");
    const barFill = document.getElementById("todo-progress-fill");
    const barLabel = document.getElementById("todo-progress-label");
    if (!listEl) return;

    const all = loadTodos();
    const doneCount = all.filter((t) => t.completed).length;
    const pct = all.length ? Math.round((doneCount / all.length) * 100) : 0;
    if (barFill) barFill.style.width = `${pct}%`;
    if (barLabel)
      barLabel.textContent = `${doneCount}/${all.length} 완료 (${pct}%)`;

    document.querySelectorAll("[data-todo-filter]").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.todoFilter === todoFilter);
    });

    const priorityRank = { urgent: 0, high: 1, normal: 2, low: 3 };
    const filtered = all
      .filter((t) => {
        if (todoFilter === "active") return !t.completed;
        if (todoFilter === "completed") return t.completed;
        return true;
      })
      .sort((a, b) => {
        if (a.completed !== b.completed) return a.completed ? 1 : -1;
        return (
          (priorityRank[a.priority] ?? 2) - (priorityRank[b.priority] ?? 2)
        );
      });

    if (!filtered.length) {
      listEl.innerHTML = `<li class="todo-empty">${all.length ? "해당 필터에 표시할 항목이 없습니다." : "오늘 할 일을 추가해 하루를 시작해보세요."}</li>`;
      return;
    }

    const prioLabel = {
      urgent: ["긴급", "badge-danger"],
      high: ["높음", "badge-warn"],
      normal: ["보통", "badge-ok"],
      low: ["낮음", ""],
    };
    const today = new Date().toISOString().slice(0, 10);

    listEl.innerHTML = filtered
      .map((t) => {
        const [pText, pCls] = prioLabel[t.priority] || prioLabel.normal;
        const overdue = t.due && !t.completed && t.due < today;
        return `
        <li class="todo-item priority-${t.priority} ${t.completed ? "completed" : ""}" data-todo-id="${App.escapeHtml(t.id)}">
          <label class="u-check" aria-label="완료 표시">
            <input type="checkbox" ${t.completed ? "checked" : ""} data-todo-toggle />
            <span class="u-check-box"><svg viewBox="0 0 16 16"><path d="M3.2 8.4 6.5 11.7 12.8 4.8"/></svg></span>
          </label>
          <div class="todo-item-main">
            <span class="todo-item-text">${App.escapeHtml(t.text)}</span>
            <div class="todo-item-meta">
              <span class="badge ${pCls}">${pText}</span>
              ${t.due ? `<span class="badge ${overdue ? "badge-danger" : ""}">${overdue ? "지남 " : ""}${App.escapeHtml(t.due)}</span>` : ""}
            </div>
          </div>
          <div class="todo-item-controls">
            <select class="field" data-todo-prio style="min-height:30px;padding:2px 6px;width:auto;font-size:0.75rem;">
              <option value="urgent" ${t.priority === "urgent" ? "selected" : ""}>긴급</option>
              <option value="high" ${t.priority === "high" ? "selected" : ""}>높음</option>
              <option value="normal" ${t.priority === "normal" ? "selected" : ""}>보통</option>
              <option value="low" ${t.priority === "low" ? "selected" : ""}>낮음</option>
            </select>
            <button type="button" class="btn btn-sm btn-icon btn-ghost" data-todo-del title="삭제" aria-label="삭제">${Icons.svg("trash", "svg-ic-sm")}</button>
          </div>
        </li>
      `;
      })
      .join("");
  }

  function initTodos() {
    const input = document.getElementById("todo-input");
    const due = document.getElementById("todo-due");
    const prio = document.getElementById("todo-prio");
    const addBtn = document.getElementById("btn-todo-add");

    const submit = () => {
      if (!input) return;
      if (addTodoItem(input.value, due?.value || "", prio?.value || "normal")) {
        input.value = "";
        input.focus();
      }
    };
    addBtn?.addEventListener("click", submit);
    input?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        submit();
      }
    });

    document.querySelectorAll("[data-todo-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        todoFilter = btn.dataset.todoFilter;
        renderTodos();
      });
    });

    document
      .getElementById("btn-todo-clear-done")
      ?.addEventListener("click", () => {
        const list = loadTodos();
        const remaining = list.filter((t) => !t.completed);
        if (remaining.length === list.length) {
          UI.showToast("삭제할 완료 항목이 없습니다.", "info");
          return;
        }
        saveTodos(remaining);
        renderTodos();
        UI.showToast("완료된 할 일을 정리했습니다.", "success");
      });

    const listEl = document.getElementById("todo-list");
    listEl?.addEventListener("change", (e) => {
      const li = e.target.closest("[data-todo-id]");
      if (!li) return;
      const id = li.dataset.todoId;
      const list = loadTodos();
      const item = list.find((t) => t.id === id);
      if (!item) return;
      if (e.target.matches("[data-todo-toggle]")) {
        item.completed = e.target.checked;
        saveTodos(list);
        renderTodos();
      } else if (e.target.matches("[data-todo-prio]")) {
        item.priority = e.target.value;
        saveTodos(list);
        renderTodos();
      }
    });

    listEl?.addEventListener("click", (e) => {
      const delBtn = e.target.closest("[data-todo-del]");
      if (!delBtn) return;
      const li = delBtn.closest("[data-todo-id]");
      if (!li) return;
      const list = loadTodos().filter((t) => t.id !== li.dataset.todoId);
      saveTodos(list);
      renderTodos();
    });

    window.addEventListener("goodetc:quick-add-todo", (e) => {
      if (e.detail?.text) addTodoItem(e.detail.text);
    });
    window.addEventListener("goodetc:todos-changed", () => {
      renderTodos();
    });

    renderTodos();
  }

  /* ---- Widget 3: Multi-Note Memo ---- */
  function loadMemos() {
    let notes = App.storage.getJson(App.STORAGE_KEYS.memoNotes, null);
    if (!Array.isArray(notes) || !notes.length) {
      notes = [{ id: "memo_default", title: "기본 메모", content: "" }];
      App.storage.setJson(App.STORAGE_KEYS.memoNotes, notes);
    }
    return notes.map((n, idx) => ({
      id: String(n.id || `memo_${idx}`),
      title: String(n.title || `메모 ${idx + 1}`),
      content: String(n.content || ""),
    }));
  }

  function saveMemos(notes, activeId) {
    App.storage.setJson(App.STORAGE_KEYS.memoNotes, notes);
    if (activeId) App.storage.set(App.STORAGE_KEYS.memoActive, activeId);
  }

  function getActiveMemo(notes) {
    const activeId = App.storage.get(App.STORAGE_KEYS.memoActive, "");
    return notes.find((n) => n.id === activeId) || notes[0];
  }

  function updateMemoStats(text) {
    const stats = document.getElementById("memo-stats");
    if (!stats) return;
    const str = String(text || "");
    const lines = str ? str.split("\n").length : 0;
    stats.textContent = `${str.length.toLocaleString()}자 · ${lines}줄`;
  }

  function renderMemoHits(notes) {
    const box = document.getElementById("memo-hits");
    if (!box) return;
    const q = memoSearchTerm.trim().toLowerCase();
    if (!q) {
      box.classList.add("hidden");
      box.innerHTML = "";
      return;
    }
    const hits = notes.filter(
      (n) =>
        n.title.toLowerCase().includes(q) ||
        n.content.toLowerCase().includes(q),
    );
    box.classList.remove("hidden");
    if (!hits.length) {
      box.innerHTML = `<div class="badge">일치하는 메모 없음</div>`;
      return;
    }
    box.innerHTML = hits
      .slice(0, 6)
      .map((n) => {
        const idx = n.content.toLowerCase().indexOf(q);
        const snippet =
          idx >= 0
            ? n.content.slice(Math.max(0, idx - 18), idx + q.length + 42)
            : n.content.slice(0, 60);
        return `
        <button type="button" class="memo-hit-btn" data-hit-memo="${App.escapeHtml(n.id)}">
          <strong>${App.escapeHtml(n.title)}</strong>
          <small>${App.escapeHtml(snippet || "(내용 없음)")}</small>
        </button>
      `;
      })
      .join("");
    box.querySelectorAll("[data-hit-memo]").forEach((btn) => {
      btn.onclick = () => {
        App.storage.set(App.STORAGE_KEYS.memoActive, btn.dataset.hitMemo);
        renderMemos();
      };
    });
  }

  function renderMemos() {
    const select = document.getElementById("memo-select");
    const textarea = document.getElementById("memo-textarea");
    if (!select || !textarea) return;
    const notes = loadMemos();
    const active = getActiveMemo(notes);
    App.storage.set(App.STORAGE_KEYS.memoActive, active.id);

    select.innerHTML = notes
      .map(
        (n) =>
          `<option value="${App.escapeHtml(n.id)}" ${n.id === active.id ? "selected" : ""}>${App.escapeHtml(n.title)}</option>`,
      )
      .join("");
    if (textarea.value !== active.content) {
      textarea.value = active.content;
    }
    updateMemoStats(active.content);
    renderMemoHits(notes);
  }

  function initMemos() {
    const select = document.getElementById("memo-select");
    const textarea = document.getElementById("memo-textarea");
    const search = document.getElementById("memo-search");

    select?.addEventListener("change", () => {
      App.storage.set(App.STORAGE_KEYS.memoActive, select.value);
      renderMemos();
    });

    const persistDraft = App.debounce(() => {
      const notes = loadMemos();
      const active = getActiveMemo(notes);
      active.content = textarea.value;
      saveMemos(notes, active.id);
    }, 180);

    textarea?.addEventListener("input", () => {
      updateMemoStats(textarea.value);
      persistDraft();
    });

    search?.addEventListener("input", () => {
      memoSearchTerm = search.value;
      renderMemoHits(loadMemos());
    });

    document
      .getElementById("btn-memo-new")
      ?.addEventListener("click", async () => {
        const title = await UI.showPrompt(
          "새 메모 만들기",
          "메모 제목을 입력하세요.",
          `메모 ${loadMemos().length + 1}`,
        );
        if (!title || !title.trim()) return;
        const notes = loadMemos();
        const next = {
          id: `memo_${Date.now()}`,
          title: title.trim(),
          content: "",
        };
        notes.unshift(next);
        saveMemos(notes, next.id);
        renderMemos();
        textarea?.focus();
      });

    document
      .getElementById("btn-memo-rename")
      ?.addEventListener("click", async () => {
        const notes = loadMemos();
        const active = getActiveMemo(notes);
        const nextTitle = await UI.showPrompt(
          "메모 이름 변경",
          "",
          active.title,
        );
        if (!nextTitle || !nextTitle.trim()) return;
        active.title = nextTitle.trim();
        saveMemos(notes, active.id);
        renderMemos();
      });

    document.getElementById("btn-memo-dup")?.addEventListener("click", () => {
      const notes = loadMemos();
      const active = getActiveMemo(notes);
      const copy = {
        id: `memo_${Date.now()}`,
        title: `${active.title} (사본)`,
        content: active.content,
      };
      notes.unshift(copy);
      saveMemos(notes, copy.id);
      renderMemos();
      UI.showToast("메모를 복제했습니다.", "success");
    });

    document
      .getElementById("btn-memo-del")
      ?.addEventListener("click", async () => {
        const notes = loadMemos();
        if (notes.length <= 1) {
          UI.showToast("마지막 메모는 삭제할 수 없습니다.", "warn");
          return;
        }
        const active = getActiveMemo(notes);
        const ok = await UI.showConfirm(
          "메모 삭제",
          `'${active.title}' 메모를 삭제할까요?`,
          { danger: true, okText: "삭제" },
        );
        if (!ok) return;
        const next = notes.filter((n) => n.id !== active.id);
        saveMemos(next, next[0].id);
        renderMemos();
        UI.showToast("메모를 삭제했습니다.", "info");
      });

    document.getElementById("btn-memo-stamp")?.addEventListener("click", () => {
      if (!textarea) return;
      const stamp = `[${new Date().toLocaleString("ko-KR")}] `;
      const start = textarea.selectionStart ?? textarea.value.length;
      const end = textarea.selectionEnd ?? start;
      textarea.value =
        textarea.value.slice(0, start) + stamp + textarea.value.slice(end);
      textarea.selectionStart = textarea.selectionEnd = start + stamp.length;
      textarea.dispatchEvent(new Event("input"));
      textarea.focus();
    });

    document.getElementById("btn-memo-check")?.addEventListener("click", () => {
      if (!textarea) return;
      const prefix =
        textarea.value && !textarea.value.endsWith("\n")
          ? "\n- [ ] "
          : "- [ ] ";
      textarea.value += prefix;
      textarea.dispatchEvent(new Event("input"));
      textarea.focus();
    });

    document
      .getElementById("btn-memo-export")
      ?.addEventListener("click", () => {
        const active = getActiveMemo(loadMemos());
        App.downloadFile(`${active.title || "memo"}.txt`, active.content);
        UI.showToast("메모를 TXT 파일로 저장했습니다.", "success");
      });

    document.getElementById("btn-memo-md")?.addEventListener("click", () => {
      const active = getActiveMemo(loadMemos());
      UI.sendToTool("markdown", {
        content: active.content,
        title: `${active.title || "memo"}.md`,
        toast: `'${active.title || "메모"}'를 마크다운 스튜디오로 불러왔습니다.`,
      });
    });

    window.addEventListener("goodetc:memos-changed", () => {
      renderMemos();
    });

    window.addEventListener("goodetc:browser-clip-memo", (ev) => {
      const d = ev.detail || {};
      const title =
        String(d.title || "웹 클립")
          .trim()
          .slice(0, 40) || "웹 클립";
      const url = String(d.url || "").trim();
      const text = String(d.text || "").trim();
      const stamp = new Date().toLocaleString("ko-KR");
      const body = [
        `# ${title}`,
        url ? `> 출처: ${url}` : "",
        `> 저장 시각: ${stamp}`,
        "",
        text || "(본문 내용 없음)",
      ]
        .filter((line) => line !== "")
        .join("\n");
      const notes = loadMemos();
      const next = {
        id: `memo_${Date.now()}`,
        title: `✂ ${title}`,
        content: body,
      };
      notes.unshift(next);
      saveMemos(notes, next.id);
      renderMemos();
      UI.showToast(`'${title}' 웹 클립을 메모에 저장했습니다.`, "success");
    });

    window.addEventListener("goodetc:browser-ai-summarize", (ev) => {
      const d = ev.detail || {};
      const title = String(d.title || "웹 페이지").trim();
      const url = String(d.url || "").trim();
      const text = String(d.text || "")
        .trim()
        .slice(0, 4500);
      if (typeof UI.openTool === "function") {
        UI.openTool("ollama");
      } else {
        document.querySelector('[data-nav-tool="ollama"]')?.click();
      }
      setTimeout(() => {
        const inputEl = document.getElementById("ai-input");
        const sendBtn = document.getElementById("btn-ai-send");
        if (!inputEl) return;
        inputEl.value = `다음 웹 페이지 내용을 한국어로 핵심 3줄 요약하고 중요한 포인트가 있으면 불릿으로 정리해줘.\n\n제목: ${title}\nURL: ${url}\n\n내용:\n${text}`;
        inputEl.dispatchEvent(new Event("input", { bubbles: true }));
        sendBtn?.click();
      }, 220);
    });

    window.addEventListener("goodetc:browser-send-api", (ev) => {
      const d = ev.detail || {};
      if (typeof UI.openTool === "function") {
        UI.openTool("api");
      } else {
        document.querySelector('[data-nav-tool="api"]')?.click();
      }
      setTimeout(() => {
        const methodEl = document.getElementById("api-method");
        const urlEl = document.getElementById("api-url");
        const queryEl = document.getElementById("api-query");
        const headersEl = document.getElementById("api-headers");
        const authTypeEl = document.getElementById("api-auth-type");
        const bearerEl = document.getElementById("api-bearer-token");
        const bodyTypeEl = document.getElementById("api-body-type");
        const bodyEl = document.getElementById("api-body");

        const rawUrl = String(d.url || "").trim();
        let cleanUrl = rawUrl;
        const queryLines = [];
        try {
          const parsed = new URL(App.normalizeUrl(rawUrl));
          parsed.searchParams.forEach((v, k) => queryLines.push(`${k}=${v}`));
          if (queryLines.length) {
            parsed.search = "";
            cleanUrl = parsed.toString();
          }
        } catch (_err) {
          // keep raw URL
        }

        if (methodEl && d.method) {
          methodEl.value = String(d.method).toUpperCase();
        }
        if (urlEl && cleanUrl) {
          urlEl.value = cleanUrl;
        }
        if (queryEl) {
          queryEl.value = queryLines.join("\n");
        }

        const rawHdrLines = String(d.headers || "").split(/\r?\n/);
        const keptHeaders = [];
        let bearerToken = "";
        let contentType = "";
        for (const line of rawHdrLines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          const colon = trimmed.indexOf(":");
          if (colon > 0) {
            const k = trimmed.slice(0, colon).trim();
            const v = trimmed.slice(colon + 1).trim();
            if (k.toLowerCase() === "content-type")
              contentType = v.toLowerCase();
            if (k.toLowerCase() === "authorization" && /^bearer\s+/i.test(v)) {
              bearerToken = v.replace(/^bearer\s+/i, "").trim();
              continue;
            }
          }
          keptHeaders.push(trimmed);
        }
        if (headersEl) {
          headersEl.value = keptHeaders.join("\n");
        }
        if (authTypeEl && bearerEl) {
          if (bearerToken) {
            authTypeEl.value = "bearer";
            bearerEl.value = bearerToken;
          } else {
            authTypeEl.value = "none";
            bearerEl.value = "";
          }
          authTypeEl.dispatchEvent(new Event("change", { bubbles: true }));
        }
        if (bodyEl && typeof d.body === "string") {
          bodyEl.value = d.body;
        }
        if (bodyTypeEl) {
          const bodyStr = String(d.body || "").trim();
          if (contentType.includes("x-www-form-urlencoded")) {
            bodyTypeEl.value = "form";
          } else if (
            contentType.includes("json") ||
            bodyStr.startsWith("{") ||
            bodyStr.startsWith("[")
          ) {
            bodyTypeEl.value = "json";
          } else if (bodyStr) {
            bodyTypeEl.value = "text";
          }
        }
        UI.flashElement?.(urlEl);
        UI.showToast(
          "개발자 인스펙터에서 API 스튜디오로 모든 요청 정보를 불러왔습니다.",
          "success",
        );
      }, 220);
    });

    window.addEventListener("goodetc:browser-ai-explain-api", (ev) => {
      const d = ev.detail || {};
      if (typeof UI.openTool === "function") {
        UI.openTool("ollama");
      } else {
        document.querySelector('[data-nav-tool="ollama"]')?.click();
      }
      setTimeout(() => {
        const inputEl = document.getElementById("ai-input");
        const sendBtn = document.getElementById("btn-ai-send");
        if (!inputEl) return;
        inputEl.value = [
          "개발 초보자도 한눈에 이해할 수 있도록 아래 웹 API 요청과 응답을 쉬운 한국어로 설명해줘.",
          "1) 이 API가 하는 일 한 줄 요약",
          "2) 화면에서 보낸 요청 파라미터·바디 항목별 쉬운 풀이",
          "3) 서버 응답 상태코드와 응답 데이터 해석",
          "4) 오류가 있다면 초보자 눈높이 해결 방법",
          "",
          d.action ? `발생 동작: ${d.action}` : "",
          String(d.detail || "").slice(0, 4200),
        ]
          .filter(Boolean)
          .join("\n");
        inputEl.dispatchEvent(new Event("input", { bubbles: true }));
        sendBtn?.click();
      }, 220);
    });

    const wideBtn = document.getElementById("btn-memo-wide");
    const focusBtn = document.getElementById("btn-memo-focus");
    wideBtn?.addEventListener("click", () => {
      const next = document.body.classList.toggle("memo-wide");
      if (next) {
        document.body.classList.remove("memo-focus");
        focusBtn?.classList.remove("is-active");
      }
      wideBtn.classList.toggle("is-active", next);
    });
    focusBtn?.addEventListener("click", () => {
      const next = document.body.classList.toggle("memo-focus");
      if (next) {
        document.body.classList.remove("memo-wide");
        wideBtn?.classList.remove("is-active");
      }
      focusBtn.classList.toggle("is-active", next);
    });

    window.addEventListener("goodetc:select-memo", (e) => {
      if (e.detail?.id) {
        App.storage.set(App.STORAGE_KEYS.memoActive, e.detail.id);
        renderMemos();
        textarea?.focus();
      }
    });

    renderMemos();
  }

  /* ---- Card Shared Chrome (Move Up/Down, Collapse, Help) ---- */
  function wireWidgetChrome() {
    document.querySelectorAll("[data-card-up]").forEach((btn) => {
      btn.onclick = () => moveSection(btn.closest(".widget-card").id, -1);
    });
    document.querySelectorAll("[data-card-down]").forEach((btn) => {
      btn.onclick = () => moveSection(btn.closest(".widget-card").id, 1);
    });
    document.querySelectorAll("[data-card-collapse]").forEach((btn) => {
      btn.onclick = () => toggleSectionCollapse(btn.closest(".widget-card").id);
    });
    document.querySelectorAll("[data-card-help]").forEach((btn) => {
      btn.onclick = () => {
        const card = btn.closest(".widget-card");
        const box = card?.querySelector("[data-card-help-box]");
        if (!box) return;
        const hidden = box.classList.toggle("hidden");
        btn.classList.toggle("is-active", !hidden);
      };
    });
  }

  function registerDashboardContextMenus() {
    const Ctx = window.GoodEtcContextMenu;
    if (!Ctx) return;

    // 1. Favorite Card Right-Click (with Inline Order Reordering Chips!)
    Ctx.register({
      id: "dash-fav-card",
      priority: 85,
      selector: ".fav-card[data-fav-id]",
      build({ matchedEl }) {
        const id = matchedEl.dataset.favId;
        const list = loadFavorites();
        const idx = list.findIndex((x) => x.id === id);
        const target = list[idx];
        if (!target) return null;

        const moveFav = (mode) => {
          const cur = loadFavorites();
          const i = cur.findIndex((x) => x.id === id);
          if (i < 0) return;
          const [moved] = cur.splice(i, 1);
          if (mode === "first") cur.unshift(moved);
          else if (mode === "last") cur.push(moved);
          else if (mode === "prev") cur.splice(Math.max(0, i - 1), 0, moved);
          else if (mode === "next")
            cur.splice(Math.min(cur.length, i + 1), 0, moved);
          saveFavorites(cur);
          renderQuickLaunch();
          UI.showToast(`'${moved.title}' 순서를 이동했습니다.`, "success");
        };

        return {
          anchor: matchedEl,
          items: [
            {
              icon: "externalLink",
              label: "새 탭에서 열기",
              run: () =>
                window.open(
                  App.normalizeUrl(target.url),
                  "_blank",
                  "noopener,noreferrer",
                ),
            },
            {
              icon: "copy",
              label: "URL 복사",
              run: async () => {
                await App.copyText(App.normalizeUrl(target.url));
                UI.showToast("URL을 복사했습니다.", "success");
              },
            },
            {
              type: "chips",
              label: "카드 순서 이동",
              chips: [
                {
                  label: "맨 앞",
                  disabled: idx <= 0,
                  run: () => moveFav("first"),
                },
                {
                  label: "←",
                  title: "왼쪽으로 이동",
                  disabled: idx <= 0,
                  run: () => moveFav("prev"),
                },
                {
                  label: "→",
                  title: "오른쪽으로 이동",
                  disabled: idx >= list.length - 1,
                  run: () => moveFav("next"),
                },
                {
                  label: "맨 뒤",
                  disabled: idx >= list.length - 1,
                  run: () => moveFav("last"),
                },
              ],
            },
            { type: "separator" },
            {
              icon: "edit",
              label: "즐겨찾기 수정",
              run: () => {
                favMode = "";
                openFavEditor(target);
              },
            },
            {
              icon: "trash",
              label: "삭제",
              danger: true,
              run: async () => {
                const ok = await UI.showConfirm(
                  "즐겨찾기 삭제",
                  `'${target.title}' 즐겨찾기를 삭제할까요?`,
                  { danger: true, okText: "삭제" },
                );
                if (!ok) return;
                saveFavorites(loadFavorites().filter((x) => x.id !== id));
                renderQuickLaunch();
                UI.showToast(`'${target.title}' 삭제 완료`, "info");
              },
            },
          ],
        };
      },
    });

    // 2. Todo Item Right-Click (Inline Priority Chips + Inline Due-Date Chips + Duplicate!)
    Ctx.register({
      id: "dash-todo-item",
      priority: 85,
      selector: ".todo-item[data-todo-id]",
      build({ matchedEl }) {
        const id = matchedEl.dataset.todoId;
        const list = loadTodos();
        const item = list.find((t) => t.id === id);
        if (!item) return null;
        const setPriority = (prio) => {
          const cur = loadTodos();
          const hit = cur.find((t) => t.id === id);
          if (!hit) return;
          hit.priority = prio;
          saveTodos(cur);
          renderTodos();
          UI.showToast("우선순위를 변경했습니다.", "success");
        };
        const offsetDateStr = (days) => {
          const d = new Date();
          d.setDate(d.getDate() + days);
          const pad = (n) => String(n).padStart(2, "0");
          return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
        };
        const todayStr = offsetDateStr(0);
        const tomorrowStr = offsetDateStr(1);
        const weekStr = offsetDateStr(7);
        const setDue = (dueVal, label) => {
          const cur = loadTodos();
          const hit = cur.find((t) => t.id === id);
          if (!hit) return;
          hit.due = dueVal;
          saveTodos(cur);
          renderTodos();
          UI.showToast(
            dueVal
              ? `마감일을 ${label}(${dueVal})로 설정했습니다.`
              : "마감일을 해제했습니다.",
            "success",
          );
        };
        return {
          anchor: matchedEl,
          items: [
            {
              icon: "check",
              label: item.completed ? "미완료로 되돌리기" : "완료 처리",
              run: () => {
                const cur = loadTodos();
                const hit = cur.find((t) => t.id === id);
                if (!hit) return;
                hit.completed = !hit.completed;
                saveTodos(cur);
                renderTodos();
              },
            },
            {
              type: "chips",
              label: "우선순위",
              chips: [
                {
                  label: "긴급",
                  tone: "danger",
                  active: item.priority === "urgent",
                  run: () => setPriority("urgent"),
                },
                {
                  label: "높음",
                  tone: "warn",
                  active: item.priority === "high",
                  run: () => setPriority("high"),
                },
                {
                  label: "보통",
                  active: item.priority === "normal",
                  run: () => setPriority("normal"),
                },
                {
                  label: "낮음",
                  active: item.priority === "low",
                  run: () => setPriority("low"),
                },
              ],
            },
            {
              type: "chips",
              label: "마감일 빠른 설정",
              chips: [
                {
                  label: "오늘",
                  active: item.due === todayStr,
                  run: () => setDue(todayStr, "오늘"),
                },
                {
                  label: "내일",
                  active: item.due === tomorrowStr,
                  run: () => setDue(tomorrowStr, "내일"),
                },
                {
                  label: "+7일",
                  active: item.due === weekStr,
                  run: () => setDue(weekStr, "+7일"),
                },
                {
                  label: "해제",
                  active: !item.due,
                  run: () => setDue("", "해제"),
                },
              ],
            },
            { type: "separator" },
            {
              icon: "copy",
              label: "복사 · 복제",
              run: async () => {
                await App.copyText(item.text);
                UI.showToast("할 일을 복사했습니다.", "success");
              },
            },
            {
              icon: "plus",
              label: "할 일 복제",
              run: () => {
                addTodoItem(item.text, item.due, item.priority);
                UI.showToast("할 일을 복제했습니다.", "success");
              },
            },
            {
              icon: "bot",
              label: "AI에게 실행 계획 묻기",
              run: () =>
                UI.sendToTool("ai", {
                  role: "general",
                  prompt: `다음 할 일을 효율적으로 끝내기 위한 단계별 체크리스트를 간결하게 짜 주세요:\n- ${item.text}${item.due ? ` (마감: ${item.due})` : ""}`,
                  toast: "할 일을 AI 어시스턴트로 전달했습니다.",
                }),
            },
            { type: "separator" },
            {
              icon: "trash",
              label: "삭제",
              danger: true,
              run: () => {
                saveTodos(loadTodos().filter((t) => t.id !== id));
                renderTodos();
                UI.showToast("할 일을 삭제했습니다.", "info");
              },
            },
          ],
        };
      },
    });

    // 3. Home Widget Card Header Right-Click
    Ctx.register({
      id: "dash-widget-head",
      priority: 72,
      selector: ".widget-card .widget-head",
      build({ matchedEl }) {
        const card = matchedEl.closest(".widget-card");
        if (!card || !card.id) return null;
        const secId = card.id;
        const isCollapsed = card.classList.contains("is-collapsed");
        return {
          anchor: matchedEl,
          items: [
            {
              icon: "chevronUp",
              label: "위젯 위로 이동",
              run: () => moveSection(secId, -1),
            },
            {
              icon: "chevronDown",
              label: "위젯 아래로 이동",
              run: () => moveSection(secId, 1),
            },
            {
              icon: isCollapsed ? "maximize" : "minimize",
              label: isCollapsed ? "위젯 펼치기" : "위젯 접기",
              run: () => toggleSectionCollapse(secId),
            },
            {
              icon: "help",
              label: "도움말 보기/숨기기",
              run: () => card.querySelector("[data-card-help]")?.click(),
            },
            { type: "separator" },
            {
              icon: "x",
              label: "이 위젯 숨기기",
              danger: true,
              run: () => {
                const hidden = App.storage.getJson(
                  App.STORAGE_KEYS.sectionHidden,
                  {},
                );
                hidden[secId] = true;
                App.storage.setJson(App.STORAGE_KEYS.sectionHidden, hidden);
                applySectionLayout();
                UI.showToast(
                  "위젯을 숨겼습니다. 우상단 'UI 설정'에서 언제든 다시 표시할 수 있습니다.",
                  "info",
                );
              },
            },
          ],
        };
      },
    });

    // 3. Home Memo Textarea Right-Click
    Ctx.register({
      id: "dash-memo-textarea",
      priority: 80,
      selector: "#memo-textarea",
      build({ matchedEl, selection }) {
        const ta = matchedEl;
        const hasSel = Boolean(selection);
        const text = ta.value || "";
        const items = [];
        if (hasSel) {
          const trimmed = selection.trim();
          if (trimmed) {
            const oneLine = trimmed.replace(/\s+/g, " ");
            items.push({
              type: "preview",
              text: oneLine.slice(0, 28) + (oneLine.length > 28 ? "…" : ""),
              meta: `${trimmed.length.toLocaleString()}자`,
            });
            const magic = Ctx.buildMagicItemForSelection?.(trimmed);
            if (magic) items.push(magic);
            items.push({ type: "separator" });
          }
        }
        items.push(
          {
            icon: "copy",
            label: hasSel ? "선택 복사" : "메모 전체 복사",
            shortcut: "Ctrl+C",
            disabled: !text,
            run: async () => {
              await App.copyText(hasSel ? selection : text);
              UI.showToast("메모를 복사했습니다.", "success");
            },
          },
          {
            icon: "fileText",
            label: "마크다운 미리보기",
            run: () => document.getElementById("btn-memo-md")?.click(),
          },
          {
            icon: "bot",
            label: hasSel ? "선택 영역 AI 요약·교정" : "메모 AI 요약·교정",
            disabled: !text.trim(),
            run: () =>
              UI.sendToTool("ai", {
                role: "doc",
                prompt: `다음 메모 내용을 핵심 위주로 깔끔하게 요약·정리해 주세요:\n\n${(hasSel ? selection : text).slice(0, 5000)}`,
                toast: "메모를 AI 어시스턴트로 전달했습니다.",
              }),
          },
          { type: "separator" },
          {
            icon: "clock",
            label: "현재 시간 삽입",
            run: () => document.getElementById("btn-memo-stamp")?.click(),
          },
          {
            icon: "checkSquare",
            label: "체크박스 삽입",
            run: () => document.getElementById("btn-memo-check")?.click(),
          },
          {
            icon: "download",
            label: "TXT 파일로 저장",
            disabled: !text,
            run: () => document.getElementById("btn-memo-export")?.click(),
          },
        );
        return { anchor: null, items };
      },
    });
  }

  function initDashboard() {
    startClock();
    refreshWeather(false);
    wireWidgetChrome();
    applySectionLayout();
    initQuickLaunch();
    initTodos();
    initMemos();
    registerDashboardContextMenus();

    window.addEventListener("goodetc:sections-changed", applySectionLayout);
    window.addEventListener("goodetc:weather-refresh", () =>
      refreshWeather(true),
    );
    window.addEventListener("goodetc:app-refresh", () => {
      applySectionLayout();
      renderQuickLaunch();
      renderTodos();
      renderMemos();
      refreshWeather(false);
    });
  }

  window.GoodEtcDashboard = {
    initDashboard,
    renderQuickLaunch,
    renderTodos,
    renderMemos,
  };
})();
