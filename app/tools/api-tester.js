/* =========================================================================
   Good ETC Studio OS — 2-Pane API Request/Response Studio
   Supports Auto Direct/Proxy (/api/http-request), Query/Headers/Auth/Body,
   Pretty JSON response viewer, and masked request history persistence.
   ========================================================================= */
(function () {
  "use strict";

  const App = window.GoodEtcApp;
  const Icons = window.GoodEtcIcons;
  const UI = window.GoodEtcUI;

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

  UI.registerTool({
    id: "api",
    title: "API 테스트 스튜디오",
    shortTitle: "API 테스터",
    subtitle:
      "HTTP 요청 구성, Direct/Proxy 자동 라우팅, 인증 헤더 마스킹 히스토리",
    group: "dev",
    icon: "plug",
    keywords: ["api", "http", "rest", "fetch", "postman", "curl"],
    mount(root, { buildToolHeader, wireToolHeader }) {
      const env = App.detectAppEnvironment();
      const canProxy = env.mode === "lan-http" || env.mode === "launcher-exe";

      root.innerHTML = `
        ${buildToolHeader(this, {
          helpHtml:
            "<div><strong>Direct vs Proxy</strong>: 로컬 Python 서버(<code>game/server.py</code>)나 EXE 런처에서 열었을 때 <code>Proxy</code> 모드를 사용하면 CORS 제한 없이 내부/외부 API를 호출할 수 있습니다.</div>",
        })}
        <div class="stat-strip">
          <span class="badge ${env.badgeClass}">현재 환경: ${App.escapeHtml(env.label)}</span>
          <span class="badge">${canProxy ? "서버 프록시(/api/http-request) 사용 가능" : "브라우저 Direct Fetch 모드"}</span>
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
          <button type="button" class="btn btn-primary" id="btn-api-send">${Icons.svg("send", "svg-ic-sm")} 전송</button>
        </div>

        <div class="split-pane">
          <div class="pane-box">
            <div class="pill-tabs" id="api-req-tabs">
              <button type="button" class="pill-tab is-active" data-rtab="query">Query</button>
              <button type="button" class="pill-tab" data-rtab="headers">Headers</button>
              <button type="button" class="pill-tab" data-rtab="auth">Auth</button>
              <button type="button" class="pill-tab" data-rtab="body">Body</button>
              <button type="button" class="pill-tab" data-rtab="history">히스토리</button>
            </div>
            <div data-rpane="query">
              <textarea id="api-query" class="field is-mono" style="min-height:170px;" placeholder="한 줄에 하나씩 key=value 또는 key: value"></textarea>
            </div>
            <div data-rpane="headers" class="hidden">
              <textarea id="api-headers" class="field is-mono" style="min-height:170px;" placeholder="Accept: application/json"></textarea>
            </div>
            <div data-rpane="auth" class="hidden" style="display:flex;flex-direction:column;gap:8px;">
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
            <div data-rpane="body" class="hidden" style="display:flex;flex-direction:column;gap:8px;">
              <select id="api-body-type" class="field">
                <option value="json">JSON (application/json)</option>
                <option value="text">Plain Text</option>
                <option value="form">Form URL Encoded</option>
              </select>
              <textarea id="api-body" class="field is-mono" style="min-height:150px;" placeholder='{"key":"value"}'></textarea>
            </div>
            <div data-rpane="history" class="hidden" style="display:flex;flex-direction:column;gap:8px;">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <span class="badge">최근 요청 (민감 헤더 마스킹)</span>
                <button type="button" class="btn btn-sm btn-danger" id="btn-api-clear-hist">기록 비우기</button>
              </div>
              <div id="api-history-list" class="api-history-list"></div>
            </div>
          </div>

          <div class="pane-box">
            <div class="pane-head">
              <strong>응답 (Response)</strong>
              <div style="display:flex;align-items:center;gap:6px;">
                <span id="api-status-badge" class="badge">대기 중</span>
                <button type="button" class="btn btn-sm" id="btn-api-copy-res">${Icons.svg("copy", "svg-ic-sm")} 복사</button>
              </div>
            </div>
            <div class="pill-tabs" id="api-res-tabs">
              <button type="button" class="pill-tab is-active" data-restab="body">Body</button>
              <button type="button" class="pill-tab" data-restab="headers">Headers</button>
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
      const histListEl = root.querySelector("#api-history-list");

      root.querySelectorAll("[data-rtab]").forEach((btn) => {
        btn.onclick = () => {
          const target = btn.dataset.rtab;
          root
            .querySelectorAll("[data-rtab]")
            .forEach((b) => b.classList.toggle("is-active", b === btn));
          root
            .querySelectorAll("[data-rpane]")
            .forEach((p) =>
              p.classList.toggle("hidden", p.dataset.rpane !== target),
            );
        };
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

      authTypeEl.onchange = () => {
        root
          .querySelector("#api-auth-bearer")
          .classList.toggle("hidden", authTypeEl.value !== "bearer");
        root
          .querySelector("#api-auth-basic")
          .classList.toggle("hidden", authTypeEl.value !== "basic");
      };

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
            methodEl.value = item.method || "GET";
            urlEl.value = item.url || "";
            bodyEl.value = item.body || "";
            if (item.headers) {
              headersEl.value = Object.entries(item.headers)
                .map(([k, v]) => `${k}: ${v}`)
                .join("\n");
            }
            UI.showToast("히스토리 요청을 불러왔습니다.", "info");
          };
        });
      }

      function apiBuildRequest() {
        const rawUrl = urlEl.value.trim();
        if (!rawUrl) throw new Error("요청 URL을 입력해주세요.");
        const url = new URL(App.normalizeUrl(rawUrl));
        const qObj = parseKeyValueLines(queryEl.value);
        Object.entries(qObj).forEach(([k, v]) => url.searchParams.set(k, v));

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

      async function apiDirectRequest(req) {
        const t0 = performance.now();
        const res = await fetch(req.url, {
          method: req.method,
          headers: req.headers,
          body: req.body,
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

      async function apiProxyRequest(req) {
        const t0 = performance.now();
        const res = await fetch("/api/http-request", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(req),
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

      root.querySelector("#btn-api-send").onclick = async () => {
        try {
          const req = apiBuildRequest();
          statusBadge.className = "badge badge-warn";
          statusBadge.textContent = "요청 중...";
          resBodyEl.textContent = "응답을 기다리는 중입니다...";

          let result;
          if (modeEl.value === "proxy") {
            result = await apiProxyRequest(req);
          } else if (modeEl.value === "direct") {
            result = await apiDirectRequest(req);
          } else {
            try {
              result = await apiDirectRequest(req);
            } catch (directErr) {
              if (canProxy) result = await apiProxyRequest(req);
              else throw directErr;
            }
          }

          const ok = result.status >= 200 && result.status < 400;
          statusBadge.className = `badge ${ok ? "badge-ok" : "badge-danger"}`;
          statusBadge.textContent = `${result.status} ${result.statusText} · ${result.elapsed}ms (${result.via})`;

          let formattedBody = result.body;
          try {
            formattedBody = JSON.stringify(JSON.parse(result.body), null, 2);
          } catch (_e) {
            // keep plain text
          }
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
          statusBadge.className = "badge badge-danger";
          statusBadge.textContent = "요청 실패";
          resBodyEl.textContent = `오류: ${err.message}\n\n(브라우저 CORS 정책으로 차단된 경우 로컬 서버의 Proxy 모드를 사용하세요.)`;
        }
      };

      root.querySelector("#btn-api-copy-res").onclick = async () => {
        await App.copyText(resBodyEl.textContent);
        UI.showToast("응답 본문을 복사했습니다.", "success");
      };
      root.querySelector("#btn-api-clear-hist").onclick = () => {
        App.storage.setJson(App.STORAGE_KEYS.apiHistory, []);
        renderHistory();
        UI.showToast("요청 히스토리를 비웠습니다.", "info");
      };

      renderHistory();
    },
  });
})();
