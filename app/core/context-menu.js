/* =========================================================================
   Good ETC Studio OS — Global Context Menu Engine v2 (Zero-Build)
   Features:
   - Single delegated contextmenu listener + Priority Registry Pattern
   - Smart Content Sniffer v2 (9 types): Color Swatch, cURL, JWT, JSON,
     Cron, Unix Timestamp, URL, IPv4, HEX Byte Stream, Base64
   - Inline Quick-Pick Chips Row (4-col & 5-col) + Selection Preview Header
   - Viewport Boundary Collision Clamping + max-height safe scroll
   - Target Anchor Ring (.ctx-target-ring) + ARIA Keyboard (↑/↓/Home/End/Enter/Esc)
   - Global UI Settings ON/OFF Toggle + Native Coexistence (Shift+Right-Click)
   ========================================================================= */
(function () {
  "use strict";

  const App = window.GoodEtcApp;
  const Icons = window.GoodEtcIcons;
  const UI = window.GoodEtcUI;

  const rules = [];
  let menuEl = null;
  let activeTargetEl = null;
  let activeButtons = [];
  let focusedIdx = -1;
  let isOpen = false;

  /* ---- Color Helper ---- */
  function parseColorToHex(text) {
    const t = String(text || "").trim();
    const hexMatch = t.match(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);
    if (hexMatch) {
      const h = hexMatch[1];
      if (h.length === 3) {
        return `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`.toLowerCase();
      }
      return `#${h.toLowerCase()}`;
    }
    const rgbMatch = t.match(
      /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i,
    );
    if (rgbMatch) {
      const [r, g, b] = [
        Number(rgbMatch[1]),
        Number(rgbMatch[2]),
        Number(rgbMatch[3]),
      ];
      if (r <= 255 && g <= 255 && b <= 255) {
        return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
      }
    }
    return null;
  }

  /* ---- Pure Helpers (Exported for Unit Tests) ---- */
  function sniffSelection(rawText) {
    const text = String(rawText || "").trim();
    if (!text || text.length > 100000) return null;

    // 1. HEX / RGB Color
    const hexColor = parseColorToHex(text);
    if (hexColor) {
      return {
        kind: "color",
        value: hexColor,
        label: `포인트 컬러로 적용 (${hexColor.toUpperCase()})`,
      };
    }

    // 2. cURL Command
    if (/^curl\s+/i.test(text) && text.length >= 10) {
      return {
        kind: "curl",
        value: text,
        label: "API 스튜디오에 cURL 자동 파싱 적용",
      };
    }

    // 3. JWT Token
    const cleanJwt = text.replace(/^Bearer\s+/i, "");
    if (
      /^eyJ[A-Za-z0-9_-]{4,}\.eyJ[A-Za-z0-9_-]{4,}(?:\.[A-Za-z0-9_-]*)?$/.test(
        cleanJwt,
      )
    ) {
      return { kind: "jwt", value: cleanJwt, label: "JWT 토큰 디코딩" };
    }

    // 4. Valid JSON Object / Array
    if (
      (text.startsWith("{") && text.endsWith("}")) ||
      (text.startsWith("[") && text.endsWith("]"))
    ) {
      try {
        JSON.parse(text);
        return {
          kind: "json",
          value: text,
          label: "JSON 트리 · 코드 변환에서 열기",
        };
      } catch (_e) {
        // not valid json
      }
    }

    // 5. Unix Timestamp (10-digit sec or 13-digit ms)
    if (/^\d{10}$/.test(text) || /^\d{13}$/.test(text)) {
      const num = Number(text);
      const ms = text.length === 10 ? num * 1000 : num;
      const d = new Date(ms);
      if (
        !Number.isNaN(d.getTime()) &&
        d.getFullYear() >= 1990 &&
        d.getFullYear() <= 2100
      ) {
        const kst = d.toLocaleString("ko-KR", { hour12: false });
        return {
          kind: "timestamp",
          value: text,
          preview: kst,
          label: `KST 변환: ${kst}`,
        };
      }
    }

    // 6. HTTP / HTTPS URL
    if (/^https?:\/\/[^\s"'<>]+$/i.test(text)) {
      return { kind: "url", value: text, label: "선택 URL 새 탭에서 열기" };
    }

    // 7. IPv4 Address
    const ipMatch = text.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipMatch && ipMatch.slice(1).every((n) => Number(n) <= 255)) {
      return {
        kind: "ipv4",
        value: text,
        label: `통합 입장 센터 호스트 연결 (${text})`,
      };
    }

    // 8. 5-Field Cron Expression
    const cronParts = text.split(/\s+/);
    if (
      cronParts.length === 5 &&
      cronParts.every((p) => /^[\d*/,-]+$/.test(p)) &&
      cronParts.some(
        (p) => p.includes("*") || p.includes("/") || p.includes("-"),
      )
    ) {
      try {
        const expFn = window.GoodEtcDevTools?.explainCronExpression;
        const desc = typeof expFn === "function" ? expFn(text) : text;
        return {
          kind: "cron",
          value: text,
          preview: desc,
          label: `Cron: ${desc}`,
        };
      } catch (_e) {
        // invalid cron range
      }
    }

    // 9. HEX Byte Stream (e.g. "AA 55 01 00 04" or "AA:55:01")
    if (/^(?:[0-9a-fA-F]{2}[\s:]+){2,}[0-9a-fA-F]{2}$/.test(text)) {
      return {
        kind: "hexBytes",
        value: text,
        label: "HEX 패킷 · 체크섬 분석기에서 열기",
      };
    }

    // 10. Printable Base64 string (length >= 8, multiple of 4, contains non-pure-word hint or =)
    if (
      text.length >= 8 &&
      text.length <= 2048 &&
      text.length % 4 === 0 &&
      /^[A-Za-z0-9+/]+={0,2}$/.test(text) &&
      (text.endsWith("=") || /[+/]/.test(text) || text.length >= 16)
    ) {
      try {
        const decoded = App.decodeBase64Text ? App.decodeBase64Text(text) : "";
        if (
          decoded &&
          decoded.length >= 3 &&
          !/[\x00-\x08\x0E-\x1F\uFFFD]/.test(decoded) &&
          decoded !== text
        ) {
          const shortDec =
            decoded.length > 26 ? `${decoded.slice(0, 26)}…` : decoded;
          return {
            kind: "base64",
            value: text,
            preview: decoded,
            label: `Base64 디코드: "${shortDec}"`,
          };
        }
      } catch (_e) {
        // ignore invalid base64
      }
    }

    return null;
  }

  function clampPosition(x, y, menuW, menuH, viewW, viewH, pad = 8) {
    let left = x;
    let top = y;
    let originX = "left";
    let originY = "top";

    if (left + menuW + pad > viewW) {
      left = x - menuW;
      originX = "right";
    }
    if (top + menuH + pad > viewH) {
      top = y - menuH;
      originY = "bottom";
    }
    left = Math.max(pad, Math.min(left, Math.max(pad, viewW - menuW - pad)));
    top = Math.max(pad, Math.min(top, Math.max(pad, viewH - menuH - pad)));
    return {
      left: Math.round(left),
      top: Math.round(top),
      origin: `${originX} ${originY}`,
    };
  }

  function isEditableInput(el) {
    if (!el || !el.tagName) return false;
    const tag = el.tagName.toUpperCase();
    if (tag === "TEXTAREA") return true;
    if (tag === "INPUT") {
      const type = String(el.type || "text").toLowerCase();
      return ![
        "checkbox",
        "radio",
        "range",
        "color",
        "file",
        "button",
        "submit",
        "reset",
      ].includes(type);
    }
    return Boolean(el.isContentEditable);
  }

  function getSelectedText(target) {
    if (isEditableInput(target) && typeof target.selectionStart === "number") {
      const s = target.selectionStart;
      const e = target.selectionEnd;
      if (e > s) return String(target.value || "").slice(s, e);
    }
    const sel = window.getSelection ? window.getSelection() : null;
    return sel ? String(sel.toString() || "") : "";
  }

  function appendToHomeMemo(text, titleHint = "") {
    const clean = String(text || "").trim();
    if (!clean) return;
    const notes = App.storage.getJson(App.STORAGE_KEYS.memoNotes, []);
    const list =
      Array.isArray(notes) && notes.length
        ? notes
        : [{ id: "memo_default", title: "기본 메모", content: "" }];
    if (titleHint) {
      const next = {
        id: `memo_${Date.now()}`,
        title: titleHint,
        content: clean,
      };
      list.unshift(next);
      App.storage.setJson(App.STORAGE_KEYS.memoNotes, list);
      App.storage.set(App.STORAGE_KEYS.memoActive, next.id);
      window.dispatchEvent(new CustomEvent("goodetc:memos-changed"));
      UI.showToast(`홈 Memo '${titleHint}'로 저장했습니다.`, "success");
      return;
    }
    const activeId = App.storage.get(App.STORAGE_KEYS.memoActive, "");
    const active = list.find((n) => n.id === activeId) || list[0];
    active.content = active.content ? `${active.content}\n\n${clean}` : clean;
    App.storage.setJson(App.STORAGE_KEYS.memoNotes, list);
    App.storage.set(App.STORAGE_KEYS.memoActive, active.id);
    window.dispatchEvent(new CustomEvent("goodetc:memos-changed"));
    UI.showToast(`홈 Memo('${active.title}')에 추가했습니다.`, "success");
  }

  function addFavoriteQuick(title, url) {
    const cleanUrl = App.normalizeUrl(url);
    const cleanTitle =
      String(title || "").trim() ||
      cleanUrl.replace(/^https?:\/\//i, "").split("/")[0];
    const favs = App.storage.getJson(App.STORAGE_KEYS.favorites, null);
    const list = Array.isArray(favs) ? favs : [];
    list.push({
      id: `fav_${Date.now()}`,
      key: "",
      title: cleanTitle.slice(0, 24),
      url: cleanUrl,
      icon: "link",
    });
    App.storage.setJson(App.STORAGE_KEYS.favorites, list);
    window.GoodEtcDashboard?.renderQuickLaunch();
    UI.showToast(`'${cleanTitle}' 즐겨찾기에 추가했습니다.`, "success");
  }

  /* ---- Registry API ---- */
  function register(rule) {
    if (!rule || typeof rule.build !== "function") return;
    rules.push(
      Object.assign(
        {
          id: `rule_${rules.length}`,
          priority: 50,
          selector: null,
          match: null,
        },
        rule,
      ),
    );
    rules.sort((a, b) => (b.priority || 0) - (a.priority || 0));
  }

  /* ---- DOM Lifecycle ---- */
  function ensureMenuEl() {
    if (!menuEl) {
      menuEl = document.createElement("div");
      menuEl.id = "goodetc-ctx-menu";
      menuEl.className = "ctx-menu hidden";
      menuEl.setAttribute("role", "menu");
      menuEl.setAttribute("aria-label", "빠른 작업 메뉴");
      document.body.appendChild(menuEl);
    }
    return menuEl;
  }

  function clearTargetRing() {
    if (activeTargetEl) {
      activeTargetEl.classList.remove("ctx-target-ring");
      activeTargetEl = null;
    }
  }

  function close() {
    if (!isOpen && !activeTargetEl) return;
    isOpen = false;
    focusedIdx = -1;
    activeButtons = [];
    clearTargetRing();
    if (menuEl) {
      menuEl.classList.add("hidden");
      menuEl.classList.remove("is-open");
      menuEl.innerHTML = "";
    }
  }

  function setFocusIndex(idx) {
    if (!activeButtons.length) return;
    const len = activeButtons.length;
    focusedIdx = ((idx % len) + len) % len;
    activeButtons.forEach((btn, i) => {
      btn.classList.toggle("is-focused", i === focusedIdx);
    });
    activeButtons[focusedIdx]?.focus({ preventScroll: true });
  }

  function normalizeItems(rawItems) {
    const cleaned = [];
    for (const item of rawItems || []) {
      if (!item) continue;
      if (item.type === "separator") {
        if (!cleaned.length || cleaned[cleaned.length - 1].type === "separator")
          continue;
      }
      cleaned.push(item);
    }
    while (cleaned.length && cleaned[cleaned.length - 1].type === "separator") {
      cleaned.pop();
    }
    return cleaned;
  }

  function openAt(x, y, rawItems, anchorEl = null) {
    const items = normalizeItems(rawItems);
    if (!items.length) {
      close();
      return;
    }

    const host = ensureMenuEl();
    clearTargetRing();
    if (anchorEl && anchorEl.classList && anchorEl !== document.body) {
      activeTargetEl = anchorEl;
      activeTargetEl.classList.add("ctx-target-ring");
    }

    const frag = document.createDocumentFragment();
    activeButtons = [];

    items.forEach((it) => {
      if (it.type === "preview") {
        const head = document.createElement("div");
        head.className = "ctx-preview-head";
        head.innerHTML = `
          <span class="ctx-preview-text">"${App.escapeHtml(it.text || "")}"</span>
          <span>${App.escapeHtml(it.meta || "")}</span>
        `;
        frag.appendChild(head);
        return;
      }
      if (it.type === "separator") {
        const hr = document.createElement("div");
        hr.className = "ctx-sep";
        hr.setAttribute("role", "separator");
        frag.appendChild(hr);
        return;
      }
      if (it.type === "label") {
        const lbl = document.createElement("div");
        lbl.className = "ctx-label";
        lbl.textContent = it.label || "";
        frag.appendChild(lbl);
        return;
      }
      if (it.type === "chips" && Array.isArray(it.chips)) {
        const wrap = document.createElement("div");
        wrap.className = "ctx-chips-wrap";
        if (it.label) {
          const title = document.createElement("div");
          title.className = "ctx-label";
          title.textContent = it.label;
          wrap.appendChild(title);
        }
        const row = document.createElement("div");
        row.className = `ctx-chips-row ${it.chips.length === 5 ? "cols-5" : ""}`;
        it.chips.forEach((ch) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = `ctx-chip ${ch.active ? "is-active" : ""} ${ch.tone ? `tone-${ch.tone}` : ""}`;
          btn.textContent = ch.label || "";
          if (ch.title) btn.title = ch.title;
          if (ch.disabled) btn.disabled = true;
          btn.onclick = (ev) => {
            ev.stopPropagation();
            close();
            if (typeof ch.run === "function") ch.run();
          };
          row.appendChild(btn);
        });
        wrap.appendChild(row);
        frag.appendChild(wrap);
        return;
      }

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `ctx-item ${it.magic ? "is-magic" : ""} ${it.danger ? "is-danger" : ""}`;
      btn.setAttribute("role", "menuitem");
      if (it.disabled) btn.disabled = true;
      const iconHtml = it.swatchHex
        ? `<span class="ctx-swatch" style="background:${App.escapeHtml(it.swatchHex)}"></span>`
        : it.icon
          ? Icons.svg(it.icon, "svg-ic-sm")
          : "";
      btn.innerHTML = `
        <span class="ctx-item-ic">${iconHtml}</span>
        <span class="ctx-item-label">${App.escapeHtml(it.label || "")}</span>
        ${it.shortcut ? `<kbd class="ctx-shortcut">${App.escapeHtml(it.shortcut)}</kbd>` : ""}
      `;
      if (!it.disabled) {
        btn.addEventListener("mouseenter", () => {
          const idx = activeButtons.indexOf(btn);
          if (idx >= 0) {
            focusedIdx = idx;
            activeButtons.forEach((b, i) =>
              b.classList.toggle("is-focused", i === idx),
            );
          }
        });
        btn.onclick = (ev) => {
          ev.stopPropagation();
          close();
          if (typeof it.run === "function") it.run();
        };
        activeButtons.push(btn);
      }
      frag.appendChild(btn);
    });

    const foot = document.createElement("div");
    foot.className = "ctx-foot-hint";
    foot.textContent = "Shift+우클릭: 브라우저 기본 메뉴";
    frag.appendChild(foot);

    host.innerHTML = "";
    host.appendChild(frag);
    host.classList.remove("hidden");
    host.style.left = "0px";
    host.style.top = "0px";

    const rect = host.getBoundingClientRect();
    const pos = clampPosition(
      x,
      y,
      rect.width || 236,
      rect.height || 220,
      window.innerWidth,
      window.innerHeight,
    );
    host.style.left = `${pos.left}px`;
    host.style.top = `${pos.top}px`;
    host.style.transformOrigin = pos.origin;
    host.classList.remove("is-open");
    void host.offsetWidth;
    host.classList.add("is-open");
    isOpen = true;
    focusedIdx = -1;
  }

  /* ---- Smart Selection Magic Action Builder (9 Types) ---- */
  function buildMagicItemForSelection(selText) {
    const trimmed = String(selText || "").trim();
    if (!trimmed) return null;
    const sniffed = sniffSelection(trimmed);
    if (!sniffed) return null;

    if (sniffed.kind === "color") {
      return {
        swatchHex: sniffed.value,
        label: sniffed.label,
        magic: true,
        run: () => {
          App.applyUiPrefs({ accent: sniffed.value });
          UI.showToast(
            `포인트 컬러를 ${sniffed.value.toUpperCase()}로 적용했습니다.`,
            "success",
          );
        },
      };
    }
    if (sniffed.kind === "curl") {
      return {
        icon: "plug",
        label: sniffed.label,
        magic: true,
        run: () =>
          UI.sendToTool("api", {
            curl: sniffed.value,
            toast: "cURL 명령을 API 스튜디오에 파싱 적용했습니다.",
          }),
      };
    }
    if (sniffed.kind === "jwt") {
      return {
        icon: "lock",
        label: sniffed.label,
        magic: true,
        run: () => {
          UI.sendToTool("devToolkit", {
            tab: "text",
            toast: "선택한 JWT를 개발자 툴킷으로 전달했습니다.",
          });
          setTimeout(() => {
            document.querySelector('[data-tsub="jwt"]')?.click();
            const jwtEl = document.getElementById("jwt-input");
            if (jwtEl) {
              jwtEl.value = sniffed.value;
              jwtEl.dispatchEvent(new Event("input"));
              UI.flashElement(jwtEl);
            }
          }, 40);
        },
      };
    }
    if (sniffed.kind === "json") {
      return {
        icon: "braces",
        label: sniffed.label,
        magic: true,
        run: () =>
          UI.sendToTool("dataStudio", {
            tab: "json",
            content: sniffed.value,
            toast: "선택한 JSON을 데이터 · 비교 스튜디오로 열었습니다.",
          }),
      };
    }
    if (sniffed.kind === "cron") {
      return {
        icon: "calendar",
        label: sniffed.label,
        magic: true,
        run: () =>
          UI.sendToTool("devToolkit", {
            tab: "date",
            cron: sniffed.value,
            toast: "Cron 표현식을 날짜·Cron 해석기에 열었습니다.",
          }),
      };
    }
    if (sniffed.kind === "timestamp") {
      return {
        icon: "clock",
        label: sniffed.label,
        magic: true,
        run: async () => {
          await App.copyText(sniffed.preview);
          UI.showToast(`변환 시각 복사 완료: ${sniffed.preview}`, "success");
        },
      };
    }
    if (sniffed.kind === "url") {
      return {
        icon: "externalLink",
        label: sniffed.label,
        magic: true,
        run: () => window.open(sniffed.value, "_blank", "noopener,noreferrer"),
      };
    }
    if (sniffed.kind === "ipv4") {
      return {
        icon: "wifi",
        label: sniffed.label,
        magic: true,
        run: () =>
          UI.sendToTool("lanCenter", {
            host: sniffed.value,
            toast: `호스트 IP(${sniffed.value})를 통합 입장 센터에 입력했습니다.`,
          }),
      };
    }
    if (sniffed.kind === "hexBytes") {
      return {
        icon: "hash",
        label: sniffed.label,
        magic: true,
        run: () =>
          UI.sendToTool("devToolkit", {
            tab: "hex",
            hex: sniffed.value,
            toast: "HEX 바이트를 패킷 분석기로 전달했습니다.",
          }),
      };
    }
    if (sniffed.kind === "base64") {
      return {
        icon: "code",
        label: sniffed.label,
        magic: true,
        run: async () => {
          await App.copyText(sniffed.preview);
          UI.showToast("Base64 디코딩 결과를 복사했습니다.", "success");
        },
      };
    }
    return null;
  }

  function buildSelectionItems(selText) {
    const trimmed = String(selText || "").trim();
    if (!trimmed) return [];
    const oneLine = trimmed.replace(/\s+/g, " ");
    const items = [
      {
        type: "preview",
        text: oneLine.slice(0, 28) + (oneLine.length > 28 ? "…" : ""),
        meta: `${trimmed.length.toLocaleString()}자`,
      },
    ];
    const magic = buildMagicItemForSelection(trimmed);
    if (magic) items.push(magic);

    items.push(
      {
        icon: "copy",
        label: "선택 텍스트 복사",
        shortcut: "Ctrl+C",
        run: async () => {
          await App.copyText(selText);
          UI.showToast("선택한 텍스트를 복사했습니다.", "success");
        },
      },
      {
        icon: "bot",
        label: "AI 어시스턴트에게 묻기",
        run: () =>
          UI.sendToTool("ai", {
            prompt: `다음 내용을 쉽게 설명하거나 분석해 주세요:\n\n${trimmed.slice(0, 4000)}`,
            toast: "선택한 내용을 AI 어시스턴트로 전달했습니다.",
          }),
      },
      {
        icon: "regex",
        label: "정규식 랩에서 테스트",
        run: () =>
          UI.sendToTool("devToolkit", {
            tab: "regex",
            content: trimmed.slice(0, 4000),
            toast: "선택한 텍스트를 정규식 랩으로 전달했습니다.",
          }),
      },
      {
        icon: "stickyNote",
        label: "홈 Memo에 추가",
        run: () => appendToHomeMemo(trimmed),
      },
      {
        icon: "search",
        label: "Google에서 검색",
        run: () =>
          window.open(
            `https://www.google.com/search?q=${encodeURIComponent(trimmed.slice(0, 200))}`,
            "_blank",
            "noopener,noreferrer",
          ),
      },
    );
    return items;
  }

  /* ---- Built-in Core Rules ---- */
  function registerBuiltInRules() {
    // 1. Topbar Clock Right-Click
    register({
      id: "core-topbar-clock",
      priority: 92,
      selector: "#topbar-clock",
      build({ matchedEl }) {
        const now = new Date();
        const kst = now.toLocaleString("ko-KR", { hour12: false });
        const iso = now.toISOString();
        const epochSec = String(Math.floor(now.getTime() / 1000));
        return {
          anchor: matchedEl,
          items: [
            {
              icon: "clock",
              label: `현재 KST 복사 (${kst})`,
              magic: true,
              run: async () => {
                await App.copyText(kst);
                UI.showToast("현재 시각(KST)을 복사했습니다.", "success");
              },
            },
            {
              icon: "copy",
              label: `ISO 8601 복사`,
              run: async () => {
                await App.copyText(iso);
                UI.showToast(`ISO 복사: ${iso}`, "success");
              },
            },
            {
              icon: "hash",
              label: `Unix 타임스탬프 복사 (${epochSec})`,
              run: async () => {
                await App.copyText(epochSec);
                UI.showToast(`타임스탬프 복사: ${epochSec}`, "success");
              },
            },
            { type: "separator" },
            {
              icon: "calendar",
              label: "날짜 · 타임스탬프 · Cron 열기",
              run: () => UI.openTool("devToolkit", { tab: "date" }),
            },
          ],
        };
      },
    });

    // 2. Topbar Weather Right-Click
    register({
      id: "core-topbar-weather",
      priority: 92,
      selector: "#topbar-weather",
      build({ matchedEl }) {
        const prefs = App.loadUiPrefs();
        const city = App.WEATHER_REGIONS?.[prefs.weatherCity]?.name || "서울";
        return {
          anchor: matchedEl,
          items: [
            {
              icon: "refresh",
              label: `${city} 날씨 즉시 새로고침`,
              magic: true,
              run: () => {
                window.dispatchEvent(
                  new CustomEvent("goodetc:weather-refresh"),
                );
                UI.showToast(`${city} 날씨를 새로고침했습니다.`, "info");
              },
            },
            {
              icon: "bot",
              label: `AI에게 ${city} 상세 날씨·옷차림 묻기`,
              run: () =>
                UI.sendToTool("ai", {
                  role: "chat",
                  prompt: `오늘 ${city} 날씨 어때? 옷차림도 추천해 줘.`,
                  toast: `${city} 날씨 질문을 AI에 입력했습니다.`,
                }),
            },
            {
              icon: "sliders",
              label: "날씨 지역 변경 (UI 설정)",
              run: () => UI.openSettingsDrawer(),
            },
          ],
        };
      },
    });

    // 3. Open Workspace Tabs
    register({
      id: "core-ws-tab",
      priority: 90,
      selector: ".ws-tab[data-tab-tool]",
      build({ matchedEl }) {
        const toolId = matchedEl.dataset.tabTool;
        const tabs = UI.getOpenTabs ? UI.getOpenTabs() : [];
        const idx = tabs.indexOf(toolId);
        return {
          anchor: matchedEl,
          items: [
            {
              icon: "x",
              label: "이 탭 닫기",
              run: () => UI.closeToolTab(toolId),
            },
            {
              icon: "layers",
              label: "다른 탭 모두 닫기",
              disabled: tabs.length <= 1,
              run: () => UI.closeOtherTabs?.(toolId),
            },
            {
              icon: "chevronRight",
              label: "오른쪽 탭 모두 닫기",
              disabled: idx < 0 || idx >= tabs.length - 1,
              run: () => UI.closeTabsToRight?.(toolId),
            },
            { type: "separator" },
            {
              icon: "home",
              label: "홈 대시보드로 이동",
              run: () => UI.goHome(),
            },
          ],
        };
      },
    });

    // 4. Left Rail Navigation Tool Item
    register({
      id: "core-rail-tool",
      priority: 85,
      selector: ".rail-item[data-nav-tool]",
      build({ matchedEl }) {
        const toolId = matchedEl.dataset.navTool;
        const tabs = UI.getOpenTabs ? UI.getOpenTabs() : [];
        const isTabOpen = tabs.includes(toolId);
        return {
          anchor: matchedEl,
          items: [
            {
              icon: "externalLink",
              label: "워크스페이스 열기",
              run: () => UI.openTool(toolId),
            },
            ...(isTabOpen
              ? [
                  {
                    icon: "x",
                    label: "열린 탭 닫기",
                    danger: true,
                    run: () => UI.closeToolTab(toolId),
                  },
                ]
              : []),
          ],
        };
      },
    });

    // 5. Generic Editable Input / Textarea
    register({
      id: "core-editable",
      priority: 30,
      match: ({ target }) => isEditableInput(target),
      build({ target, selection }) {
        const hasSel = Boolean(selection);
        const val = String(target.value ?? "");
        const items = [];
        if (hasSel) {
          const magic = buildMagicItemForSelection(selection);
          if (magic) {
            items.push(magic, { type: "separator" });
          }
        }
        items.push(
          {
            icon: "copy",
            label: hasSel ? "복사" : "전체 복사",
            shortcut: "Ctrl+C",
            disabled: !hasSel && !val,
            run: async () => {
              await App.copyText(hasSel ? selection : val);
              UI.showToast("클립보드에 복사했습니다.", "success");
            },
          },
          {
            icon: "edit",
            label: "잘라내기",
            shortcut: "Ctrl+X",
            disabled: !hasSel || target.readOnly || target.disabled,
            run: async () => {
              await App.copyText(selection);
              const s = target.selectionStart;
              const e = target.selectionEnd;
              target.value = target.value.slice(0, s) + target.value.slice(e);
              target.setSelectionRange(s, s);
              target.dispatchEvent(new Event("input", { bubbles: true }));
              target.focus();
            },
          },
          {
            icon: "fileText",
            label: "붙여넣기",
            shortcut: "Ctrl+V",
            disabled: target.readOnly || target.disabled,
            run: async () => {
              try {
                const clip = await navigator.clipboard.readText();
                const s = target.selectionStart ?? target.value.length;
                const e = target.selectionEnd ?? s;
                target.value =
                  target.value.slice(0, s) + clip + target.value.slice(e);
                target.setSelectionRange(s + clip.length, s + clip.length);
                target.dispatchEvent(new Event("input", { bubbles: true }));
                target.focus();
              } catch (_err) {
                UI.showToast(
                  "브라우저 권한상 Ctrl+V 단축키로 붙여넣어 주세요.",
                  "info",
                );
              }
            },
          },
          {
            icon: "checkSquare",
            label: "전체 선택",
            shortcut: "Ctrl+A",
            disabled: !val,
            run: () => {
              target.focus();
              target.select?.();
            },
          },
        );
        if (hasSel) {
          items.push(
            { type: "separator" },
            {
              icon: "bot",
              label: "선택 내용 AI에게 묻기",
              run: () =>
                UI.sendToTool("ai", {
                  prompt: `다음 내용을 분석해 주세요:\n\n${selection.slice(0, 4000)}`,
                  toast: "선택 내용을 AI 어시스턴트로 전달했습니다.",
                }),
            },
          );
        }
        return { anchor: null, items };
      },
    });

    // 6. Global Fallback
    register({
      id: "core-global-fallback",
      priority: 1,
      match: () => true,
      build() {
        const isDark = App.getTheme() === "dark";
        return {
          anchor: null,
          items: [
            {
              icon: "home",
              label: "홈 대시보드",
              run: () => UI.goHome(),
            },
            {
              icon: "search",
              label: "명령 팔레트 열기",
              shortcut: "Ctrl+K",
              run: () => UI.openCommandPalette(),
            },
            {
              icon: isDark ? "sun" : "moon",
              label: isDark ? "라이트 모드로 전환" : "다크 모드로 전환",
              shortcut: "Alt+T",
              run: () => App.toggleTheme(),
            },
            { type: "separator" },
            {
              icon: "sliders",
              label: "UI 설정 · 백업 열기",
              run: () => UI.openSettingsDrawer(),
            },
          ],
        };
      },
    });
  }

  /* ---- Global Event Wiring ---- */
  function initContextMenu() {
    registerBuiltInRules();

    document.addEventListener("contextmenu", (e) => {
      if (App.loadUiPrefs?.().customContextMenu === false) return;
      if (e.shiftKey) return;
      const target = e.target;
      if (
        !target ||
        target.closest?.("canvas, [data-native-context], #goodetc-ctx-menu")
      ) {
        return;
      }

      const selection = getSelectedText(target);
      const selTrimmed = selection.trim();

      if (selTrimmed && !isEditableInput(target)) {
        e.preventDefault();
        openAt(e.clientX, e.clientY, buildSelectionItems(selection), null);
        return;
      }

      const ctx = {
        event: e,
        target,
        selection,
        matchedEl: null,
      };

      for (const rule of rules) {
        let matched = false;
        let matchedEl = null;
        if (rule.selector && target.closest) {
          matchedEl = target.closest(rule.selector);
          matched = Boolean(matchedEl);
        } else if (typeof rule.match === "function") {
          matched = Boolean(rule.match(ctx));
          matchedEl = target;
        }
        if (!matched) continue;
        ctx.matchedEl = matchedEl;
        const built = rule.build(ctx);
        if (!built) continue;
        const items = Array.isArray(built) ? built : built.items;
        const anchor = Array.isArray(built) ? matchedEl : built.anchor;
        if (items && items.length) {
          e.preventDefault();
          openAt(e.clientX, e.clientY, items, anchor);
          return;
        }
      }
    });

    document.addEventListener("pointerdown", (e) => {
      if (!isOpen) return;
      if (menuEl && menuEl.contains(e.target)) return;
      close();
    });

    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    document.addEventListener("scroll", close, true);

    document.addEventListener("keydown", (e) => {
      if (!isOpen) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setFocusIndex(focusedIdx + 1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setFocusIndex(
          focusedIdx <= 0 ? activeButtons.length - 1 : focusedIdx - 1,
        );
      } else if (e.key === "Home") {
        e.preventDefault();
        setFocusIndex(0);
      } else if (e.key === "End") {
        e.preventDefault();
        setFocusIndex(activeButtons.length - 1);
      } else if (e.key === "Enter" && focusedIdx >= 0) {
        e.preventDefault();
        activeButtons[focusedIdx]?.click();
      }
    });
  }

  window.GoodEtcContextMenu = {
    register,
    openAt,
    close,
    sniffSelection,
    clampPosition,
    appendToHomeMemo,
    addFavoriteQuick,
    buildMagicItemForSelection,
    buildSelectionItems,
    initContextMenu,
  };
})();
