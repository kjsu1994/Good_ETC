/* =========================================================================
   Good ETC Studio OS — API Studio (v4)
   Features: Direct/Proxy auto-routing, cURL Import/Export, Saved Collections,
   Auth/Headers/Query/Body tabs, Response size/timing badges, and 1-click
   Cross-Tool Pipeline to Data Studio / Smart Diff / AI Assistant.
   ========================================================================= */
(function () {
  "use strict";

  const App = window.GoodEtcApp;
  const Icons = window.GoodEtcIcons;
  const UI = window.GoodEtcUI;
  const COLLECTION_KEY = "api_saved_collections_v1";

  function parseKeyValueLines(raw) {
    const out = {};
    String(raw || "")
      .split(/\r?\n/)
      .forEach((line) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) return;
        const sep = trimmed.includes(":")
          ? ":"
          : trimmed.includes("=")
            ? "="
            : "";
        if (!sep) return;
        const idx = trimmed.indexOf(sep);
        const k = trimmed.slice(0, idx).trim();
        const v = trimmed.slice(idx + 1).trim();
        if (k) out[k] = v;
      });
    return out;
  }

  function apiHistorySafeHeaders(headers) {
    const masked = {};
    Object.entries(headers || {}).forEach(([k, v]) => {
      if (/^(authorization|x-api-key|cookie|proxy-authorization)$/i.test(k)) {
        masked[k] = "***MASKED***";
      } else {
        masked[k] = v;
      }
    });
    return masked;
  }

  function tokenizeShell(input) {
    const normalized = String(input || "")
      .replace(/\\\r?\n/g, " ")
      .replace(/\^\r?\n/g, " ")
      .trim();
    const tokens = [];
    let cur = "";
    let quote = "";
    for (let i = 0; i < normalized.length; i += 1) {
      const ch = normalized[i];
      if (quote) {
        if (ch === "\\" && quote === '"' && i + 1 < normalized.length) {
          cur += normalized[i + 1];
          i += 1;
        } else if (ch === quote) {
          quote = "";
        } else {
          cur += ch;
        }
      } else if (ch === "'" || ch === '"') {
        quote = ch;
      } else if (/\s/.test(ch)) {
        if (cur) {
          tokens.push(cur);
          cur = "";
        }
      } else {
        cur += ch;
      }
    }
    if (cur) tokens.push(cur);
    return tokens;
  }

  function parseKeyValuePairs(text) {
    const pairs = [];
    String(text || "")
      .split(/\r?\n/)
      .forEach((line) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) return;
        const eq = trimmed.indexOf("=");
        const colon = trimmed.indexOf(":");
        let idx = -1;
        if (eq > 0 && (colon < 0 || eq < colon)) idx = eq;
        else if (colon > 0) idx = colon;
        if (idx <= 0) return;
        const k = trimmed.slice(0, idx).trim();
        const v = trimmed.slice(idx + 1).trim();
        if (k) pairs.push([k, v]);
      });
    return pairs;
  }

  function parseCurlCommand(raw) {
    const tokens = tokenizeShell(raw);
    if (!tokens.length) throw new Error("cURL 명령어가 비어 있습니다.");
    let method = "";
    let url = "";
    const headers = {};
    const dataParts = [];
    let authType = "none";
    let bearer = "";
    let basicUser = "";
    let basicPass = "";

    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (i === 0 && tok.toLowerCase() === "curl") continue;
      if ((tok === "-X" || tok === "--request") && tokens[i + 1]) {
        method = tokens[++i].toUpperCase();
      } else if ((tok === "-H" || tok === "--header") && tokens[i + 1]) {
        const hdr = tokens[++i];
        const colon = hdr.indexOf(":");
        if (colon > 0) {
          const k = hdr.slice(0, colon).trim();
          const v = hdr.slice(colon + 1).trim();
          if (k.toLowerCase() === "authorization" && /^bearer\s+/i.test(v)) {
            authType = "bearer";
            bearer = v.replace(/^bearer\s+/i, "").trim();
          } else {
            headers[k] = v;
          }
        }
      } else if (tok === "--data-urlencode" && tokens[i + 1]) {
        const rawPart = tokens[++i];
        const eq = rawPart.indexOf("=");
        if (eq > 0) {
          const k = rawPart.slice(0, eq);
          const v = rawPart.slice(eq + 1);
          dataParts.push({
            raw: `${encodeURIComponent(k)}=${encodeURIComponent(v)}`,
            isUrlEncoded: true,
          });
        } else {
          dataParts.push({
            raw: encodeURIComponent(rawPart),
            isUrlEncoded: true,
          });
        }
      } else if (
        ["-d", "--data", "--data-raw", "--data-binary"].includes(tok) &&
        tokens[i + 1]
      ) {
        dataParts.push({ raw: tokens[++i], isUrlEncoded: false });
      } else if ((tok === "-u" || tok === "--user") && tokens[i + 1]) {
        const pair = tokens[++i];
        const idx = pair.indexOf(":");
        authType = "basic";
        basicUser = idx >= 0 ? pair.slice(0, idx) : pair;
        basicPass = idx >= 0 ? pair.slice(idx + 1) : "";
      } else if (tok === "--url" && tokens[i + 1]) {
        url = tokens[++i];
      } else if (
        !tok.startsWith("-") &&
        !url &&
        /^(https?:\/\/|[a-z0-9.-]+\.[a-z]{2,})/i.test(tok)
      ) {
        url = tok;
      }
    }

    if (!url) throw new Error("cURL 명령어에서 요청 URL을 찾지 못했습니다.");
    const hasJsonPart = dataParts.some((p) => {
      const t = p.raw.trim();
      return t.startsWith("{") || t.startsWith("[");
    });
    const body =
      dataParts.length === 1
        ? dataParts[0].raw
        : hasJsonPart
          ? dataParts.map((p) => p.raw).join("\n")
          : dataParts.map((p) => p.raw).join("&");
    if (!method) method = body ? "POST" : "GET";

    let cleanUrl = url;
    const queryLines = [];
    try {
      const parsed = new URL(App.normalizeUrl(url));
      parsed.searchParams.forEach((v, k) => queryLines.push(`${k}=${v}`));
      if (queryLines.length) {
        parsed.search = "";
        cleanUrl = parsed.toString();
      }
    } catch (_err) {
      // keep raw URL
    }

    return {
      method,
      url: cleanUrl,
      query: queryLines.join("\n"),
      headers,
      body,
      authType,
      bearer,
      basicUser,
      basicPass,
    };
  }

  function buildCurlCommand(req) {
    const esc = (s) => String(s || "").replace(/'/g, "'\\''");
    let finalUrl = String(req.url || "");
    if (req.query && String(req.query).trim()) {
      try {
        const u = new URL(App.normalizeUrl(finalUrl));
        parseKeyValuePairs(req.query).forEach(([k, v]) =>
          u.searchParams.append(k, v),
        );
        finalUrl = u.toString();
      } catch (_err) {
        // keep original URL
      }
    }
    const parts = [`curl -X ${req.method || "GET"} '${esc(finalUrl)}'`];
    Object.entries(req.headers || {}).forEach(([k, v]) => {
      parts.push(`  -H '${esc(`${k}: ${v}`)}'`);
    });
    if (req.body) {
      parts.push(`  --data-raw '${esc(req.body)}'`);
    }
    return parts.join(" \\\n");
  }

  function formatBytes(bytes) {
    const b = Number(bytes) || 0;
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${(b / (1024 * 1024)).toFixed(2)} MB`;
  }

  UI.registerTool({
    id: "api",
    title: "API 스튜디오",
    shortTitle: "API 스튜디오",
    subtitle:
      "HTTP 요청 테스트, cURL 가져오기/복사, 요청 컬렉션 저장, Direct/Proxy 자동 라우팅",
    group: "dev",
    icon: "plug",
    keywords: [
      "api",
      "http",
      "rest",
      "fetch",
      "postman",
      "curl",
      "요청",
      "컬렉션",
    ],
    mount(root, { buildToolHeader, wireToolHeader }) {
      const env = App.detectAppEnvironment();
      const canProxy = env.mode === "lan-http" || env.mode === "launcher-exe";

      root.innerHTML = `
        ${buildToolHeader(this, {
          helpHtml:
            "<div><strong>실무 팁</strong>: Chrome DevTools(Network 탭)에서 <code>Copy as cURL</code>한 명령어를 <strong>cURL 붙여넣기</strong>로 바로 불러올 수 있습니다. 응답 JSON은 상단 버튼으로 <strong>데이터 트리·Diff·AI</strong>에 즉시 넘기세요.</div>",
        })}
        <div class="md-toolbar">
          <div class="stat-strip">
            <span class="badge ${env.badgeClass}">환경: ${App.escapeHtml(env.label)}</span>
            <span class="badge">${canProxy ? "Proxy(/api/http-request) 가능" : "Direct Fetch 모드"}</span>
          </div>
          <div class="bridge-bar">
            <button type="button" class="btn btn-sm" id="btn-api-curl-toggle">${Icons.svg("terminal", "svg-ic-sm")} cURL 붙여넣기</button>
            <button type="button" class="btn btn-sm" id="btn-api-curl-copy">${Icons.svg("copy", "svg-ic-sm")} cURL 복사</button>
            <button type="button" class="btn btn-sm btn-bridge" id="btn-api-save-col">${Icons.svg("bookmark", "svg-ic-sm")} 요청 저장</button>
          </div>
        </div>

        <div id="api-curl-drawer" class="pane-box hidden anim-panel" style="padding:12px;">
          <div class="pane-head">
            <strong>cURL 명령어 자동 파싱</strong>
            <div style="display:flex;gap:6px;">
              <button type="button" class="btn btn-sm btn-primary" id="btn-api-curl-apply">파싱 후 적용</button>
              <button type="button" class="btn btn-sm" id="btn-api-curl-close">닫기</button>
            </div>
          </div>
          <textarea id="api-curl-input" class="field is-mono" style="min-height:84px;" placeholder="curl 'https://api.example.com/v1/items?page=1' -X POST -H 'Authorization: Bearer ...' --data-raw '{&quot;name&quot;:&quot;test&quot;}'"></textarea>
        </div>

        <div class="api-url-bar">
          <select id="api-method" class="field" style="font-weight:800;">
            <option>GET</option><option>POST</option><option>PUT</option><option>PATCH</option><option>DELETE</option><option>HEAD</option>
          </select>
          <input id="api-url" class="field is-mono" placeholder="https://jsonplaceholder.typicode.com/todos/1" value="https://jsonplaceholder.typicode.com/todos/1" />
          <select id="api-mode" class="field">
            <option value="auto">자동(Auto)</option>
            <option value="direct">직접(Direct)</option>
            <option value="proxy" ${canProxy ? "" : "disabled"}>프록시(Proxy)</option>
          </select>
          <button type="button" class="btn btn-primary" id="btn-api-send" title="요청 전송 (Ctrl+Enter)">${Icons.svg("send", "svg-ic-sm")} 전송</button>
        </div>

        <div class="split-pane">
          <div class="pane-box">
            <div class="pill-tabs" id="api-req-tabs">
              <button type="button" class="pill-tab is-active" data-rtab="query">Query</button>
              <button type="button" class="pill-tab" data-rtab="headers">Headers</button>
              <button type="button" class="pill-tab" data-rtab="auth">Auth</button>
              <button type="button" class="pill-tab" data-rtab="body">Body</button>
              <button type="button" class="pill-tab" data-rtab="collections">저장됨</button>
              <button type="button" class="pill-tab" data-rtab="history">히스토리</button>
            </div>
            <div data-rpane="query" class="anim-panel">
              <textarea id="api-query" class="field is-mono" style="min-height:190px;" placeholder="한 줄에 하나씩 key=value 또는 key: value"></textarea>
            </div>
            <div data-rpane="headers" class="hidden anim-panel">
              <textarea id="api-headers" class="field is-mono" style="min-height:190px;" placeholder="Accept: application/json"></textarea>
            </div>
            <div data-rpane="auth" class="hidden anim-panel" style="display:flex;flex-direction:column;gap:8px;">
              <select id="api-auth-type" class="field">
                <option value="none">인증 없음</option>
                <option value="bearer">Bearer Token</option>
                <option value="basic">Basic Auth</option>
              </select>
              <div id="api-auth-bearer" class="hidden">
                <input id="api-bearer-token" class="field is-mono" placeholder="Bearer 토큰 입력" />
              </div>
              <div id="api-auth-basic" class="hidden form-grid-2">
                <input id="api-basic-user" class="field" placeholder="사용자명" />
                <input id="api-basic-pass" type="password" class="field" placeholder="비밀번호" />
              </div>
            </div>
            <div data-rpane="body" class="hidden anim-panel" style="display:flex;flex-direction:column;gap:8px;">
              <div style="display:flex;gap:8px;align-items:center;">
                <select id="api-body-type" class="field" style="flex:1;">
                  <option value="json">JSON (application/json)</option>
                  <option value="text">Plain Text</option>
                  <option value="form">Form URL Encoded</option>
                </select>
                <button type="button" class="btn btn-sm" id="btn-api-format-body">JSON 정렬</button>
              </div>
              <textarea id="api-body" class="field is-mono" style="min-height:160px;" placeholder='{"key":"value"}'></textarea>
            </div>
            <div data-rpane="collections" class="hidden anim-panel" style="display:flex;flex-direction:column;gap:8px;">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <span class="badge">자주 쓰는 요청 컬렉션 (로컬 저장)</span>
                <button type="button" class="btn btn-sm btn-primary" id="btn-api-save-col-inline">+ 현재 요청 저장</button>
              </div>
              <div id="api-col-list" class="api-history-list" style="max-height:240px;"></div>
            </div>
            <div data-rpane="history" class="hidden anim-panel" style="display:flex;flex-direction:column;gap:8px;">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <span class="badge">최근 요청 (민감 헤더 마스킹)</span>
                <button type="button" class="btn btn-sm btn-danger" id="btn-api-clear-hist">기록 비우기</button>
              </div>
              <div id="api-history-list" class="api-history-list" style="max-height:240px;"></div>
            </div>
          </div>

          <div class="pane-box">
            <div class="pane-head">
              <strong>응답 (Response)</strong>
              <div class="stat-strip">
                <span id="api-status-badge" class="badge">대기 중</span>
                <span id="api-size-badge" class="badge hidden">0 B</span>
              </div>
            </div>
            <div class="md-toolbar">
              <div class="pill-tabs" id="api-res-tabs">
                <button type="button" class="pill-tab is-active" data-restab="body">Body</button>
                <button type="button" class="pill-tab" data-restab="headers">Headers</button>
              </div>
              <div class="bridge-bar">
                <button type="button" class="btn btn-sm btn-bridge" id="btn-api-to-json" title="응답을 데이터·비교 스튜디오 JSON 트리에서 보기">${Icons.svg("braces", "svg-ic-sm")} 트리 보기</button>
                <button type="button" class="btn btn-sm btn-bridge" id="btn-api-to-diff" title="응답을 스마트 Diff 비교창으로 보내기">${Icons.svg("diff", "svg-ic-sm")} Diff 비교</button>
                <button type="button" class="btn btn-sm btn-bridge" id="btn-api-to-ai" title="요청과 응답 전체를 AI 어시스턴트에게 원인 분석 요청">${Icons.svg("bot", "svg-ic-sm")} AI 분석</button>
                <button type="button" class="btn btn-sm" id="btn-api-copy-res">${Icons.svg("copy", "svg-ic-sm")} 복사</button>
              </div>
            </div>
            <pre id="api-res-body" class="code-output"></pre>
            <pre id="api-res-headers" class="code-output hidden"></pre>
          </div>
        </div>
      `;
      wireToolHeader(root);

      const methodEl = root.querySelector("#api-method");
      const urlEl = root.querySelector("#api-url");
      const modeEl = root.querySelector("#api-mode");
      const queryEl = root.querySelector("#api-query");
      const headersEl = root.querySelector("#api-headers");
      const authTypeEl = root.querySelector("#api-auth-type");
      const bearerEl = root.querySelector("#api-bearer-token");
      const basicUserEl = root.querySelector("#api-basic-user");
      const basicPassEl = root.querySelector("#api-basic-pass");
      const bodyTypeEl = root.querySelector("#api-body-type");
      const bodyEl = root.querySelector("#api-body");
      const resBodyEl = root.querySelector("#api-res-body");
      const resHeadersEl = root.querySelector("#api-res-headers");
      const statusBadge = root.querySelector("#api-status-badge");
      const sizeBadge = root.querySelector("#api-size-badge");
      const histListEl = root.querySelector("#api-history-list");
      const colListEl = root.querySelector("#api-col-list");
      const curlDrawer = root.querySelector("#api-curl-drawer");
      const curlInput = root.querySelector("#api-curl-input");

      const sendBtn = root.querySelector("#btn-api-send");
      const aiBtn = root.querySelector("#btn-api-to-ai");
      const tabQueryBtn = root.querySelector('[data-rtab="query"]');
      const tabHeadersBtn = root.querySelector('[data-rtab="headers"]');
      const tabAuthBtn = root.querySelector('[data-rtab="auth"]');
      const tabBodyBtn = root.querySelector('[data-rtab="body"]');

      let lastResponse = null;
      let activeController = null;

      function setAiBtnEmphasis(isError) {
        if (!aiBtn) return;
        aiBtn.classList.toggle("btn-primary", Boolean(isError));
        aiBtn.classList.toggle("btn-bridge", !isError);
        aiBtn.innerHTML = isError
          ? `${Icons.svg("bot", "svg-ic-sm")} AI 원인 분석`
          : `${Icons.svg("bot", "svg-ic-sm")} AI 분석`;
      }

      function resetResponseView() {
        lastResponse = null;
        statusBadge.className = "badge";
        statusBadge.textContent = "대기 중";
        sizeBadge.classList.add("hidden");
        sizeBadge.textContent = "0 B";
        resBodyEl.textContent = "";
        resHeadersEl.textContent = "";
        setAiBtnEmphasis(false);
      }

      function updateReqTabBadges() {
        const qCount = parseKeyValuePairs(queryEl.value).length;
        const hCount = Object.keys(parseKeyValueLines(headersEl.value)).length;
        const hasAuth =
          (authTypeEl.value === "bearer" && Boolean(bearerEl.value.trim())) ||
          (authTypeEl.value === "basic" && Boolean(basicUserEl.value.trim()));
        const hasBody = Boolean(bodyEl.value.trim());
        if (tabQueryBtn)
          tabQueryBtn.textContent = qCount ? `Query (${qCount})` : "Query";
        if (tabHeadersBtn)
          tabHeadersBtn.textContent = hCount ? `Headers (${hCount})` : "Headers";
        if (tabAuthBtn)
          tabAuthBtn.textContent = hasAuth ? "Auth ●" : "Auth";
        if (tabBodyBtn)
          tabBodyBtn.textContent = hasBody ? "Body ●" : "Body";
      }

      function autoSelectRelevantTab() {
        if (bodyEl.value.trim()) switchReqTab("body");
        else if (queryEl.value.trim()) switchReqTab("query");
        else if (headersEl.value.trim()) switchReqTab("headers");
        else switchReqTab("query");
      }

      function applyLoadedRequest(data, { autoSwitchTab = true } = {}) {
        methodEl.value = String(data.method || "GET").toUpperCase();
        urlEl.value = data.url || "";
        queryEl.value = data.query || "";
        headersEl.value =
          typeof data.headers === "string"
            ? data.headers
            : Object.entries(data.headers || {})
                .map(([k, v]) => `${k}: ${v}`)
                .join("\n");
        bodyEl.value = data.body || "";
        if (data.bodyType) {
          bodyTypeEl.value = data.bodyType;
        }
        authTypeEl.value = data.authType || "none";
        bearerEl.value = data.bearer || "";
        basicUserEl.value = data.basicUser || "";
        basicPassEl.value = data.basicPass || "";
        syncAuthVisibility();
        resetResponseView();
        updateReqTabBadges();
        if (autoSwitchTab) autoSelectRelevantTab();
        UI.flashElement(urlEl);
      }

      function switchReqTab(target) {
        root
          .querySelectorAll("[data-rtab]")
          .forEach((b) =>
            b.classList.toggle("is-active", b.dataset.rtab === target),
          );
        root
          .querySelectorAll("[data-rpane]")
          .forEach((p) =>
            p.classList.toggle("hidden", p.dataset.rpane !== target),
          );
      }

      root.querySelectorAll("[data-rtab]").forEach((btn) => {
        btn.onclick = () => switchReqTab(btn.dataset.rtab);
      });

      root.querySelectorAll("[data-restab]").forEach((btn) => {
        btn.onclick = () => {
          const target = btn.dataset.restab;
          root
            .querySelectorAll("[data-restab]")
            .forEach((b) => b.classList.toggle("is-active", b === btn));
          resBodyEl.classList.toggle("hidden", target !== "body");
          resHeadersEl.classList.toggle("hidden", target !== "headers");
        };
      });

      function syncAuthVisibility() {
        root
          .querySelector("#api-auth-bearer")
          .classList.toggle("hidden", authTypeEl.value !== "bearer");
        root
          .querySelector("#api-auth-basic")
          .classList.toggle("hidden", authTypeEl.value !== "basic");
      }
      authTypeEl.onchange = () => {
        syncAuthVisibility();
        updateReqTabBadges();
      };
      [queryEl, headersEl, bodyEl, bearerEl, basicUserEl].forEach((el) => {
        el.addEventListener("input", updateReqTabBadges);
      });
      [urlEl, queryEl, headersEl, bodyEl].forEach((el) => {
        el.addEventListener("keydown", (e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
            e.preventDefault();
            sendBtn.click();
          }
        });
      });

      root.querySelector("#btn-api-format-body").onclick = () => {
        try {
          bodyEl.value = JSON.stringify(JSON.parse(bodyEl.value), null, 2);
          UI.showToast("Body JSON을 정렬했습니다.", "success");
        } catch (err) {
          UI.showToast(`JSON 형식 오류: ${err.message}`, "warn");
        }
      };

      // cURL Drawer
      root.querySelector("#btn-api-curl-toggle").onclick = () => {
        curlDrawer.classList.toggle("hidden");
        if (!curlDrawer.classList.contains("hidden")) curlInput.focus();
      };
      root.querySelector("#btn-api-curl-close").onclick = () => {
        curlDrawer.classList.add("hidden");
      };
      root.querySelector("#btn-api-curl-apply").onclick = () => {
        try {
          const parsed = parseCurlCommand(curlInput.value);
          applyLoadedRequest(parsed, { autoSwitchTab: true });
          curlDrawer.classList.add("hidden");
          UI.showToast(
            `cURL 파싱 완료 (${parsed.method} ${parsed.url})`,
            "success",
          );
        } catch (err) {
          UI.showToast(err.message, "warn");
        }
      };

      root.querySelector("#btn-api-curl-copy").onclick = async () => {
        try {
          const req = apiBuildRequest();
          await App.copyText(buildCurlCommand(req));
          UI.showToast("현재 요청을 cURL 명령어로 복사했습니다.", "success");
        } catch (err) {
          UI.showToast(err.message, "warn");
        }
      };

      // Saved Collections
      function loadCollections() {
        const list = App.storage.getJson(COLLECTION_KEY, []);
        return Array.isArray(list) ? list : [];
      }

      function saveCollections(list) {
        App.storage.setJson(COLLECTION_KEY, list);
      }

      async function saveCurrentToCollection() {
        const rawUrl = urlEl.value.trim();
        if (!rawUrl) {
          UI.showToast("먼저 요청 URL을 입력하세요.", "warn");
          return;
        }
        const defaultName = `${methodEl.value} ${rawUrl.replace(/^https?:\/\//, "").slice(0, 32)}`;
        const name = await UI.showPrompt(
          "요청 컬렉션 저장",
          "저장할 프리셋 이름을 입력하세요. (Authorization 등 민감 헤더는 마스킹됩니다)",
          defaultName,
        );
        if (!name || !name.trim()) return;
        const list = loadCollections();
        list.unshift({
          id: `col_${Date.now()}`,
          name: name.trim(),
          method: methodEl.value,
          url: rawUrl,
          query: queryEl.value,
          headers: apiHistorySafeHeaders(parseKeyValueLines(headersEl.value)),
          bodyType: bodyTypeEl.value,
          body: bodyEl.value,
          authType: authTypeEl.value,
          basicUser: authTypeEl.value === "basic" ? basicUserEl.value : "",
        });
        saveCollections(list.slice(0, 30));
        renderCollections();
        switchReqTab("collections");
        UI.showToast(`'${name.trim()}' 요청을 저장했습니다.`, "success");
      }

      root.querySelector("#btn-api-save-col").onclick = saveCurrentToCollection;
      root.querySelector("#btn-api-save-col-inline").onclick =
        saveCurrentToCollection;

      function renderCollections() {
        const list = loadCollections();
        if (!list.length) {
          colListEl.innerHTML = `<div class="todo-empty">저장된 요청 프리셋이 없습니다. 상단 '요청 저장'으로 자주 쓰는 API를 등록해 보세요.</div>`;
          return;
        }
        colListEl.innerHTML = list
          .map(
            (c, idx) => `
          <div class="api-history-row">
            <span class="badge badge-ok">${App.escapeHtml(c.method)}</span>
            <code title="${App.escapeHtml(c.url)}"><strong>${App.escapeHtml(c.name)}</strong> · ${App.escapeHtml(c.url)}</code>
            <button type="button" class="btn btn-sm" data-col-load="${idx}">불러오기</button>
            <button type="button" class="btn btn-sm btn-icon btn-ghost" data-col-del="${idx}" title="삭제">${Icons.svg("trash", "svg-ic-sm")}</button>
          </div>
        `,
          )
          .join("");
        colListEl.querySelectorAll("[data-col-load]").forEach((btn) => {
          btn.onclick = () => {
            const item = list[Number(btn.dataset.colLoad)];
            if (!item) return;
            applyLoadedRequest(
              {
                method: item.method || "GET",
                url: item.url || "",
                query: item.query || "",
                headers: item.headers || {},
                bodyType: item.bodyType || "json",
                body: item.body || "",
                authType: item.authType || "none",
                bearer: "",
                basicUser: item.basicUser || "",
                basicPass: "",
              },
              { autoSwitchTab: true },
            );
            const authHint =
              authTypeEl.value !== "none"
                ? " (보안상 토큰/비밀번호는 다시 입력해 주세요)"
                : "";
            UI.showToast(
              `'${item.name}' 프리셋을 불러왔습니다.${authHint}`,
              "info",
            );
          };
        });
        colListEl.querySelectorAll("[data-col-del]").forEach((btn) => {
          btn.onclick = () => {
            const idx = Number(btn.dataset.colDel);
            list.splice(idx, 1);
            saveCollections(list);
            renderCollections();
            UI.showToast("저장된 요청을 삭제했습니다.", "info");
          };
        });
      }

      // History
      function loadHistory() {
        const list = App.storage.getJson(App.STORAGE_KEYS.apiHistory, []);
        return Array.isArray(list) ? list : [];
      }

      function renderHistory() {
        const list = loadHistory();
        if (!list.length) {
          histListEl.innerHTML = `<div class="todo-empty">저장된 요청 기록이 없습니다.</div>`;
          return;
        }
        histListEl.innerHTML = list
          .map(
            (h, idx) => `
          <div class="api-history-row">
            <span class="badge badge-info">${App.escapeHtml(h.method)}</span>
            <code title="${App.escapeHtml(h.url)}">${App.escapeHtml(h.url)}</code>
            <button type="button" class="btn btn-sm" data-hist-load="${idx}">불러오기</button>
          </div>
        `,
          )
          .join("");
        histListEl.querySelectorAll("[data-hist-load]").forEach((btn) => {
          btn.onclick = () => {
            const item = list[Number(btn.dataset.histLoad)];
            if (!item) return;
            applyLoadedRequest(
              {
                method: item.method || "GET",
                url: item.url || "",
                query: "",
                headers: item.headers || {},
                body: item.body || "",
                authType: "none",
              },
              { autoSwitchTab: true },
            );
            UI.showToast("히스토리 요청을 불러왔습니다.", "info");
          };
        });
      }

      function apiBuildRequest() {
        const rawUrl = urlEl.value.trim();
        if (!rawUrl) throw new Error("요청 URL을 입력해주세요.");
        const url = new URL(App.normalizeUrl(rawUrl));
        parseKeyValuePairs(queryEl.value).forEach(([k, v]) =>
          url.searchParams.append(k, v),
        );

        const headers = parseKeyValueLines(headersEl.value);
        if (authTypeEl.value === "bearer" && bearerEl.value.trim()) {
          headers.Authorization = `Bearer ${bearerEl.value.trim()}`;
        } else if (authTypeEl.value === "basic") {
          headers.Authorization = `Basic ${App.encodeBase64Text(`${basicUserEl.value}:${basicPassEl.value}`)}`;
        }

        const method = methodEl.value;
        let body = undefined;
        if (!["GET", "HEAD"].includes(method) && bodyEl.value.trim()) {
          body = bodyEl.value;
          if (!headers["Content-Type"] && !headers["content-type"]) {
            if (bodyTypeEl.value === "json")
              headers["Content-Type"] = "application/json";
            else if (bodyTypeEl.value === "form")
              headers["Content-Type"] = "application/x-www-form-urlencoded";
            else headers["Content-Type"] = "text/plain";
          }
        }
        return { method, url: url.toString(), headers, body };
      }

      async function apiDirectRequest(req, signal) {
        const t0 = performance.now();
        const res = await fetch(req.url, {
          method: req.method,
          headers: req.headers,
          body: req.body,
          signal,
        });
        const text = await res.text();
        const headers = {};
        res.headers.forEach((v, k) => {
          headers[k] = v;
        });
        return {
          status: res.status,
          statusText: res.statusText,
          headers,
          body: text,
          elapsed: Math.round(performance.now() - t0),
          via: "Direct",
        };
      }

      async function apiProxyRequest(req, signal) {
        const t0 = performance.now();
        const res = await fetch("/api/http-request", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(req),
          signal,
        });
        const data = await res.json();
        if (!res.ok && data.error) throw new Error(data.error);
        return {
          status: data.status ?? res.status,
          statusText: data.statusText || "",
          headers: data.headers || {},
          body: data.body ?? "",
          elapsed: Math.round(performance.now() - t0),
          via: "Proxy",
        };
      }

      function setSendBusy(busy) {
        if (!sendBtn) return;
        sendBtn.classList.toggle("btn-danger", busy);
        sendBtn.classList.toggle("btn-primary", !busy);
        sendBtn.innerHTML = busy
          ? `${Icons.svg("x", "svg-ic-sm")} 취소`
          : `${Icons.svg("send", "svg-ic-sm")} 전송`;
      }

      sendBtn.onclick = async () => {
        if (activeController) {
          activeController.abort();
          return;
        }
        let req = null;
        const controller = new AbortController();
        activeController = controller;
        try {
          req = apiBuildRequest();
          lastResponse = null;
          setAiBtnEmphasis(false);
          setSendBusy(true);
          statusBadge.className = "badge badge-warn";
          statusBadge.textContent = "요청 중...";
          sizeBadge.classList.add("hidden");
          resBodyEl.textContent = "응답을 기다리는 중입니다...";
          resHeadersEl.textContent = "";

          let result;
          if (modeEl.value === "proxy") {
            result = await apiProxyRequest(req, controller.signal);
          } else if (modeEl.value === "direct") {
            result = await apiDirectRequest(req, controller.signal);
          } else {
            try {
              result = await apiDirectRequest(req, controller.signal);
            } catch (directErr) {
              if (controller.signal.aborted) throw directErr;
              if (canProxy)
                result = await apiProxyRequest(req, controller.signal);
              else throw directErr;
            }
          }

          const ok = result.status >= 200 && result.status < 400;
          statusBadge.className = `badge ${ok ? "badge-ok" : "badge-danger"}`;
          statusBadge.textContent = `${result.status} ${result.statusText} · ${result.elapsed}ms (${result.via})`;
          setAiBtnEmphasis(!ok);

          const byteLen = new TextEncoder().encode(result.body || "").length;
          sizeBadge.textContent = formatBytes(byteLen);
          sizeBadge.classList.remove("hidden");

          let formattedBody = result.body;
          try {
            formattedBody = JSON.stringify(JSON.parse(result.body), null, 2);
          } catch (_e) {
            // keep plain text
          }
          lastResponse = {
            req,
            reqMeta: {
              query: queryEl.value.trim(),
              bodyType: bodyTypeEl.value,
              authType: authTypeEl.value,
              mode: modeEl.value,
            },
            result,
            formattedBody,
            error: null,
          };
          resBodyEl.textContent = formattedBody || "(빈 응답 본문)";
          resHeadersEl.textContent = Object.entries(result.headers || {})
            .map(([k, v]) => `${k}: ${v}`)
            .join("\n");

          const hist = loadHistory();
          hist.unshift({
            method: req.method,
            url: req.url,
            headers: apiHistorySafeHeaders(req.headers),
            body: req.body || "",
            at: Date.now(),
          });
          App.storage.setJson(App.STORAGE_KEYS.apiHistory, hist.slice(0, 20));
          renderHistory();
        } catch (err) {
          if (controller.signal.aborted) {
            statusBadge.className = "badge badge-warn";
            statusBadge.textContent = "취소됨";
            resBodyEl.textContent = "사용자가 요청을 취소했습니다.";
            resHeadersEl.textContent = "";
            setAiBtnEmphasis(false);
            return;
          }
          lastResponse = req
            ? {
                req,
                reqMeta: {
                  query: queryEl.value.trim(),
                  bodyType: bodyTypeEl.value,
                  authType: authTypeEl.value,
                  mode: modeEl.value,
                },
                result: null,
                formattedBody: "",
                error: err.message,
              }
            : null;
          statusBadge.className = "badge badge-danger";
          statusBadge.textContent = "오류";
          resBodyEl.textContent = `요청 실패: ${err.message}\n\nCORS 오류가 발생했다면 로컬 Python 서버/EXE 환경에서 '프록시(Proxy)' 모드를 사용해 보세요.`;
          resHeadersEl.textContent = "";
          setAiBtnEmphasis(true);
        } finally {
          if (activeController === controller) {
            activeController = null;
          }
          setSendBusy(false);
        }
      };

      // Cross-Tool Bridge Buttons
      root.querySelector("#btn-api-to-json").onclick = () => {
        const text = lastResponse?.formattedBody || resBodyEl.textContent || "";
        if (!text.trim()) {
          UI.showToast("먼저 API 요청을 실행해 응답을 받아주세요.", "warn");
          return;
        }
        UI.sendToTool("dataStudio", {
          tab: "json",
          content: text,
          toast: "API 응답을 데이터 · 비교 스튜디오로 전달했습니다.",
        });
      };

      root.querySelector("#btn-api-to-diff").onclick = () => {
        const text = lastResponse?.formattedBody || resBodyEl.textContent || "";
        if (!text.trim()) {
          UI.showToast("먼저 API 요청을 실행해 응답을 받아주세요.", "warn");
          return;
        }
        UI.sendToTool("dataStudio", {
          tab: "diff",
          diffTarget: "b",
          content: text,
          toast: "API 응답을 스마트 Diff(오른쪽)로 전달했습니다.",
        });
      };

      root.querySelector("#btn-api-to-ai").onclick = () => {
        let req = lastResponse?.req || null;
        let reqMeta = lastResponse?.reqMeta || null;
        if (!req) {
          try {
            req = apiBuildRequest();
            reqMeta = {
              query: queryEl.value.trim(),
              bodyType: bodyTypeEl.value,
              authType: authTypeEl.value,
              mode: modeEl.value,
            };
          } catch (_err) {
            req = null;
          }
        }
        const resText = lastResponse?.error
          ? `요청 실패: ${lastResponse.error}`
          : lastResponse?.formattedBody || resBodyEl.textContent || "";

        if (!req && !resText.trim()) {
          UI.showToast("분석할 API 요청 또는 응답이 없습니다.", "warn");
          return;
        }

        const safeReqHeaders = req
          ? apiHistorySafeHeaders(req.headers || {})
          : {};
        const reqHeaderLines = Object.entries(safeReqHeaders)
          .map(([k, v]) => `${k}: ${v}`)
          .join("\n");

        let reqBodyFormatted = req?.body ? String(req.body) : "";
        if (reqBodyFormatted) {
          try {
            reqBodyFormatted = JSON.stringify(
              JSON.parse(reqBodyFormatted),
              null,
              2,
            );
          } catch (_e) {
            // keep raw request body
          }
        }

        const sections = [
          "다음 API 요청과 응답 전체를 함께 분석해 주세요.",
          "- 오류/실패가 있다면 요청(메서드, URL, 쿼리, 헤더, 인증, 바디)과 응답(상태 코드, 헤더, 본문)을 대조해 정확한 원인과 수정 방법을 알려주세요.",
          "- 정상 응답이라면 요청 의도, 응답 데이터 구조 요약, 잠재적 개선 사항을 정리해 주세요.",
          "",
          "=== [요청 (Request)] ===",
          `Method & URL: ${req ? `${req.method} ${req.url}` : `${methodEl.value} ${urlEl.value}`}`,
          `Mode / Auth / BodyType: ${reqMeta?.mode || modeEl.value} / ${reqMeta?.authType || authTypeEl.value} / ${reqMeta?.bodyType || bodyTypeEl.value}`,
        ];
        if (reqMeta?.query) {
          sections.push(`[Query Params]\n${reqMeta.query}`);
        }
        sections.push(
          `[Request Headers (민감 값 마스킹)]\n${reqHeaderLines || "(없음)"}`,
        );
        sections.push(
          `[Request Body]\n${reqBodyFormatted ? reqBodyFormatted.slice(0, 4000) : "(없음)"}`,
        );

        sections.push("", "=== [응답 (Response)] ===");
        if (lastResponse?.result) {
          const r = lastResponse.result;
          sections.push(
            `Status: HTTP ${r.status} ${r.statusText || ""} (${r.elapsed}ms, ${r.via})`,
          );
          const resHeaderLines = Object.entries(r.headers || {})
            .map(([k, v]) => `${k}: ${v}`)
            .join("\n");
          sections.push(
            `[Response Headers]\n${resHeaderLines ? resHeaderLines.slice(0, 2000) : "(없음)"}`,
          );
          sections.push(
            `[Response Body]\n${resText ? resText.slice(0, 5000) : "(빈 응답 본문)"}`,
          );
        } else if (lastResponse?.error) {
          sections.push(`Status: 요청 실패 (네트워크/CORS/프록시 오류)`);
          sections.push(`[Error]\n${lastResponse.error}`);
        } else if (resText.trim()) {
          sections.push(`[Response Body]\n${resText.slice(0, 5000)}`);
        } else {
          sections.push("(아직 전송하지 않음 — 요청 구성 자체를 검토해 주세요)");
        }

        UI.sendToTool("ai", {
          role: "code",
          prompt: sections.join("\n"),
          autoSend: true,
          toast: "API 요청·응답 전체를 AI 어시스턴트로 전달해 분석을 시작합니다.",
        });
      };

      root.querySelector("#btn-api-copy-res").onclick = async () => {
        await App.copyText(resBodyEl.textContent || "");
        UI.showToast("응답 본문을 복사했습니다.", "success");
      };

      root.querySelector("#btn-api-clear-hist").onclick = () => {
        App.storage.setJson(App.STORAGE_KEYS.apiHistory, []);
        renderHistory();
        UI.showToast("API 요청 히스토리를 비웠습니다.", "info");
      };

      root._apiApplyCurl = (rawCurl) => {
        try {
          const parsed = parseCurlCommand(rawCurl);
          applyLoadedRequest(parsed, { autoSwitchTab: true });
        } catch (err) {
          UI.showToast(`cURL 파싱 오류: ${err.message}`, "warn");
        }
      };

      root._apiApplyExternalRequest = (d) => {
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

        const bodyStr = String(d.body || "").trim();
        let bodyType = "json";
        if (contentType.includes("x-www-form-urlencoded")) {
          bodyType = "form";
        } else if (
          contentType.includes("json") ||
          bodyStr.startsWith("{") ||
          bodyStr.startsWith("[")
        ) {
          bodyType = "json";
        } else if (bodyStr) {
          bodyType = "text";
        }

        applyLoadedRequest(
          {
            method: d.method || "GET",
            url: cleanUrl,
            query: queryLines.join("\n"),
            headers: keptHeaders.join("\n"),
            bodyType,
            body: typeof d.body === "string" ? d.body : "",
            authType: bearerToken ? "bearer" : "none",
            bearer: bearerToken,
            basicUser: "",
            basicPass: "",
          },
          { autoSwitchTab: true },
        );
      };

      renderCollections();
      renderHistory();
      updateReqTabBadges();

      if (window.GoodEtcContextMenu && !root._apiCtxWired) {
        root._apiCtxWired = true;
        window.GoodEtcContextMenu.register({
          id: "api-response-body",
          priority: 75,
          selector: "#api-res-body",
          build({ matchedEl }) {
            const text = String(matchedEl.textContent || "").trim();
            if (!text) return null;
            return {
              anchor: matchedEl,
              items: [
                {
                  icon: "copy",
                  label: "응답 전체 복사",
                  run: async () => {
                    await App.copyText(text);
                    UI.showToast("응답 본문을 복사했습니다.", "success");
                  },
                },
                {
                  icon: "braces",
                  label: "데이터 트리 · 코드 변환에서 보기",
                  magic: true,
                  run: () => root.querySelector("#btn-api-to-json")?.click(),
                },
                {
                  icon: "diff",
                  label: "스마트 Diff 비교로 보내기",
                  run: () => root.querySelector("#btn-api-to-diff")?.click(),
                },
                {
                  icon: "bot",
                  label: "AI 요청·응답 전체 분석",
                  run: () => root.querySelector("#btn-api-to-ai")?.click(),
                },
              ],
            };
          },
        });

        window.GoodEtcContextMenu.register({
          id: "api-saved-or-history-row",
          priority: 76,
          selector:
            "#api-col-list .api-history-row, #api-history-list .api-history-row",
          build({ matchedEl }) {
            const loadBtn = matchedEl.querySelector(
              "[data-col-load], [data-hist-load]",
            );
            const delBtn = matchedEl.querySelector("[data-col-del]");
            const isCol = Boolean(matchedEl.querySelector("[data-col-load]"));
            const idx = Number(
              loadBtn?.dataset.colLoad ?? loadBtn?.dataset.histLoad ?? -1,
            );
            const item = isCol ? loadCollections()[idx] : loadHistory()[idx];
            if (!item) return null;
            return {
              anchor: matchedEl,
              items: [
                {
                  icon: "play",
                  label: "이 요청 불러오기",
                  magic: true,
                  run: () => loadBtn?.click(),
                },
                {
                  icon: "copy",
                  label: "URL 복사",
                  run: async () => {
                    await App.copyText(item.url || "");
                    UI.showToast("요청 URL을 복사했습니다.", "success");
                  },
                },
                {
                  icon: "terminal",
                  label: "cURL 명령으로 복사",
                  run: async () => {
                    await App.copyText(
                      buildCurlCommand({
                        method: item.method,
                        url: item.url,
                        headers: item.headers,
                        body: item.body,
                      }),
                    );
                    UI.showToast("cURL 명령을 복사했습니다.", "success");
                  },
                },
                ...(delBtn
                  ? [
                      { type: "separator" },
                      {
                        icon: "trash",
                        label: "저장된 요청 삭제",
                        danger: true,
                        run: () => delBtn.click(),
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
      if (!opts) return;
      if (opts.request && section._apiApplyExternalRequest) {
        section._apiApplyExternalRequest(opts.request);
      } else if (typeof opts.curl === "string" && section._apiApplyCurl) {
        section._apiApplyCurl(opts.curl);
      }
    },
  });

  window.GoodEtcApi = {
    parseKeyValueLines,
    apiHistorySafeHeaders,
    parseCurlCommand,
    buildCurlCommand,
  };
})();
