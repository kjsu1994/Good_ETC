/* =========================================================================
   Good ETC Studio OS — AI Assistant Workbench (v4)
   Preserves ollama_chat_messages_v1 storage key.
   Upgrades:
   - Multi-Provider: Local Ollama (/api/tags auto-discovery + streaming),
     OpenAI-compatible API (SSE streaming), Google Gemini API (SSE streaming)
   - 6 Developer Role Presets (General, Error/Log, Code Review, Regex/SQL, WPF/C#, Doc)
   - Real-time Streaming + Stop(AbortController) + Animated Typing Indicator
   - Per-bubble Copy & Send-to-Markdown Studio + Cross-Tool Context Receiver
   ========================================================================= */
(function () {
  "use strict";

  const App = window.GoodEtcApp;
  const Icons = window.GoodEtcIcons;
  const UI = window.GoodEtcUI;

  const AI_PREFS_KEY = "goodetc_ai_prefs_v1";
  const AI_LOCAL_KEY_STORAGE = "goodetc_ai_apikey_local_v1";
  const AI_SESSION_KEY_STORAGE = "goodetc_ai_apikey_session_v1";

  const ROLE_PRESETS = [
    {
      id: "chat",
      label: "일상 대화",
      system:
        "당신은 친근하고 센스 있는 AI 대화 상대입니다. 개발이나 기술 용어에 얽매이지 말고 일상 이야기, 아이디어, 생활 정보 등을 자연스럽고 편안한 한국어로 대화해 주세요.",
    },
    {
      id: "general",
      label: "일반 개발",
      system:
        "당신은 실용적이고 간결한 시니어 소프트웨어 엔지니어입니다. 한국어로 명확하게 답변하고, 코드 예시는 바로 실행 가능하게 작성하세요.",
    },
    {
      id: "error",
      label: "에러·로그 분석",
      system:
        "당신은 장애 분석 전문가입니다. 주어진 로그/예외에서 1) 근본 원인, 2) 즉시 점검할 체크리스트, 3) 수정 코드 예시를 한국어로 핵심만 정리하세요.",
    },
    {
      id: "code",
      label: "코드·API 리뷰",
      system:
        "당신은 코드 및 API 설계 리뷰어입니다. 버그 위험, 보안/성능 이슈, 타입 안정성 및 더 깔끔한 리팩터링 제안을 한국어로 구체적으로 제시하세요.",
    },
    {
      id: "regex",
      label: "정규식·SQL",
      system:
        "당신은 정규식과 SQL 쿼리 최적화 전문가입니다. 패턴/쿼리를 단계별로 해설하고 엣지 케이스와 테스트 예시를 함께 제공하세요.",
    },
    {
      id: "wpf",
      label: "WPF·C#",
      system:
        "당신은 .NET/WPF 및 MVVM(CommunityToolkit.Mvvm) 아키텍트입니다. UI 스레드 데드락 방지, 바인딩 최적화, 클린 XAML/C# 코드를 한국어로 작성하세요.",
    },
    {
      id: "doc",
      label: "문서 요약·교정",
      system:
        "당신은 테크니컬 라이터입니다. 주어진 문서를 핵심 불릿 포인트로 구조화해 요약하고 가독성 개선 포인트를 제안하세요.",
    },
  ];

  const PROVIDER_DEFAULTS = {
    ollama: {
      endpoint: "http://localhost:11434",
      model: "llama3.2",
      endpointPlaceholder: "http://localhost:11434 (Ollama 기본 주소)",
      modelPlaceholder: "설치된 모델명 (예: llama3.2, qwen2.5, gemma3)",
    },
    openai: {
      endpoint: "https://api.openai.com/v1/chat/completions",
      model: "gpt-4o-mini",
      endpointPlaceholder: "https://api.openai.com/v1/chat/completions",
      modelPlaceholder: "gpt-4o-mini / deepseek-chat / llama-3.3-70b",
    },
    gemini: {
      endpoint: "https://generativelanguage.googleapis.com/v1beta/models",
      model: "gemini-2.5-flash",
      endpointPlaceholder:
        "https://generativelanguage.googleapis.com/v1beta/models",
      modelPlaceholder: "gemini-2.5-flash / gemini-2.0-flash",
    },
  };

  function getApiKey(provider) {
    try {
      const sess = sessionStorage.getItem(
        `${AI_SESSION_KEY_STORAGE}_${provider}`,
      );
      if (sess) return sess;
      return localStorage.getItem(`${AI_LOCAL_KEY_STORAGE}_${provider}`) || "";
    } catch (_e) {
      return "";
    }
  }

  function setApiKey(provider, key, persistLocal) {
    try {
      sessionStorage.setItem(
        `${AI_SESSION_KEY_STORAGE}_${provider}`,
        key || "",
      );
      if (persistLocal && key) {
        localStorage.setItem(`${AI_LOCAL_KEY_STORAGE}_${provider}`, key);
      } else {
        localStorage.removeItem(`${AI_LOCAL_KEY_STORAGE}_${provider}`);
      }
    } catch (_e) {
      // ignore storage quota errors
    }
  }

  function hasLocalPersistedKey(provider) {
    try {
      return Boolean(
        localStorage.getItem(`${AI_LOCAL_KEY_STORAGE}_${provider}`),
      );
    } catch (_e) {
      return false;
    }
  }

  UI.registerTool({
    id: "ai",
    title: "AI 어시스턴트",
    shortTitle: "AI 어시스턴트",
    subtitle:
      "로컬 Ollama 모델 자동 탐색·스트리밍 및 OpenAI/Gemini API 지원 · 타 도구 컨텍스트 연동",
    group: "analysis",
    icon: "bot",
    keywords: [
      "ai",
      "assistant",
      "ollama",
      "openai",
      "gemini",
      "chat",
      "llm",
      "챗봇",
      "어시스턴트",
    ],
    mount(root, { buildToolHeader, wireToolHeader }) {
      const savedPrefs = App.storage.getJson(AI_PREFS_KEY, {
        provider: "ollama",
        ollamaEndpoint: PROVIDER_DEFAULTS.ollama.endpoint,
        ollamaModel: PROVIDER_DEFAULTS.ollama.model,
        openaiEndpoint: PROVIDER_DEFAULTS.openai.endpoint,
        openaiModel: PROVIDER_DEFAULTS.openai.model,
        geminiEndpoint: PROVIDER_DEFAULTS.gemini.endpoint,
        geminiModel: PROVIDER_DEFAULTS.gemini.model,
        role: "general",
      });

      root.innerHTML = `
        ${buildToolHeader(this, {
          helpHtml:
            "<div><strong>멀티 프로바이더 AI</strong>: 로컬 <strong>Ollama</strong>(<code>/api/tags</code> 모델 자동 조회 + 실시간 스트리밍)를 기본 지원하며, GitHub Pages 등 외부 PC에서는 <strong>OpenAI 호환</strong> 또는 <strong>Google Gemini API</strong>를 선택해 바로 쓸 수 있습니다. API 키는 브라우저에만 보관됩니다.</div>",
        })}
        <div class="pane-box" style="flex:1;gap:10px;">
          <!-- Provider & Model Control Bar -->
          <div class="ai-provider-bar">
            <select id="ai-provider" class="field" style="font-weight:800;">
              <option value="ollama">로컬 Ollama</option>
              <option value="openai">OpenAI 호환 API</option>
              <option value="gemini">Google Gemini API</option>
            </select>
            <input id="ai-endpoint" class="field is-mono" placeholder="API Endpoint" />
            <div style="display:flex;gap:6px;min-width:0;">
              <input id="ai-model" class="field is-mono" list="ai-model-list" placeholder="모델명" style="flex:1;min-width:0;" />
              <datalist id="ai-model-list"></datalist>
              <button type="button" class="btn btn-sm" id="btn-ai-discover" title="Ollama 설치 모델 자동 탐색">${Icons.svg("refresh", "svg-ic-sm")} 탐색</button>
            </div>
            <div style="display:flex;align-items:center;gap:6px;">
              <span class="badge" id="ai-conn-badge"><span class="status-dot" id="ai-status-dot"></span> 대기</span>
              <button type="button" class="btn btn-sm btn-danger" id="btn-ai-clear">대화 비우기</button>
            </div>
          </div>

          <!-- API Key Bar (Only for OpenAI / Gemini) -->
          <div id="ai-key-row" class="hidden" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 10px;border-radius:var(--radius-sm);border:1px solid var(--border-1);background:var(--surface-solid);">
            <span class="badge badge-info">${Icons.svg("lock", "svg-ic-sm")} API Key</span>
            <input id="ai-apikey" type="password" class="field is-mono" style="flex:1;min-width:200px;" placeholder="sk-... 또는 AIza... (외부 서버 전송 없음)" />
            <label style="display:inline-flex;align-items:center;gap:5px;font-size:0.76rem;font-weight:700;cursor:pointer;">
              <input type="checkbox" id="ai-key-persist" /> 이 브라우저에 기억
            </label>
          </div>

          <!-- Role Preset Chips -->
          <div class="preset-chips" id="ai-role-chips" aria-label="AI 역할 프리셋">
            <span class="badge">역할</span>
            ${ROLE_PRESETS.map(
              (r) =>
                `<button type="button" class="preset-chip ${r.id === (savedPrefs.role || "general") ? "is-active" : ""}" data-ai-role="${r.id}" title="${App.escapeHtml(r.system)}">${App.escapeHtml(r.label)}</button>`,
            ).join("")}
          </div>

          <!-- Chat Feed -->
          <div id="ai-feed" class="chat-feed" style="min-height:300px;"></div>

          <!-- Composer -->
          <div id="ai-composer-wrap" style="display:flex;gap:8px;align-items:flex-end;">
            <textarea id="ai-input" class="field" style="min-height:60px;max-height:160px;flex:1;" placeholder="질문이나 코드·로그를 입력하세요 (Enter 전송, Shift+Enter 줄바꿈)"></textarea>
            <button type="button" class="btn btn-primary" id="btn-ai-send" style="height:60px;min-width:84px;">${Icons.svg("send", "svg-ic-sm")} 전송</button>
            <button type="button" class="btn btn-danger hidden" id="btn-ai-stop" style="height:60px;min-width:84px;">${Icons.svg("stop", "svg-ic-sm")} 중단</button>
          </div>
        </div>
      `;
      wireToolHeader(root);

      const providerEl = root.querySelector("#ai-provider");
      const endpointEl = root.querySelector("#ai-endpoint");
      const modelEl = root.querySelector("#ai-model");
      const modelListEl = root.querySelector("#ai-model-list");
      const discoverBtn = root.querySelector("#btn-ai-discover");
      const connBadge = root.querySelector("#ai-conn-badge");
      const keyRow = root.querySelector("#ai-key-row");
      const keyInput = root.querySelector("#ai-apikey");
      const keyPersist = root.querySelector("#ai-key-persist");
      const feedEl = root.querySelector("#ai-feed");
      const inputEl = root.querySelector("#ai-input");
      const composerWrap = root.querySelector("#ai-composer-wrap");
      const sendBtn = root.querySelector("#btn-ai-send");
      const stopBtn = root.querySelector("#btn-ai-stop");

      let prefs = Object.assign(
        {
          provider: "ollama",
          ollamaEndpoint: PROVIDER_DEFAULTS.ollama.endpoint,
          ollamaModel: PROVIDER_DEFAULTS.ollama.model,
          openaiEndpoint: PROVIDER_DEFAULTS.openai.endpoint,
          openaiModel: PROVIDER_DEFAULTS.openai.model,
          geminiEndpoint: PROVIDER_DEFAULTS.gemini.endpoint,
          geminiModel: PROVIDER_DEFAULTS.gemini.model,
          role: "general",
        },
        savedPrefs || {},
      );
      let activeAbort = null;

      function savePrefs() {
        const p = providerEl.value;
        prefs.provider = p;
        prefs[`${p}Endpoint`] = endpointEl.value.trim();
        prefs[`${p}Model`] = modelEl.value.trim();
        App.storage.setJson(AI_PREFS_KEY, prefs);
      }

      function setStatus(state, label) {
        const dotCls =
          state === "ok"
            ? "is-ok"
            : state === "warn"
              ? "is-warn"
              : state === "err"
                ? "is-err"
                : "";
        connBadge.innerHTML = `<span class="status-dot ${dotCls}"></span> ${App.escapeHtml(label)}`;
      }

      function applyProviderUi(p) {
        providerEl.value = p;
        const def = PROVIDER_DEFAULTS[p] || PROVIDER_DEFAULTS.ollama;
        endpointEl.value = prefs[`${p}Endpoint`] || def.endpoint;
        endpointEl.placeholder = def.endpointPlaceholder;
        modelEl.value = prefs[`${p}Model`] || def.model;
        modelEl.placeholder = def.modelPlaceholder;
        const isOllama = p === "ollama";
        discoverBtn.classList.toggle("hidden", !isOllama);
        keyRow.classList.toggle("hidden", isOllama);
        if (!isOllama) {
          keyInput.value = getApiKey(p);
          keyPersist.checked = hasLocalPersistedKey(p);
          setStatus(
            keyInput.value ? "ok" : "warn",
            keyInput.value ? "키 설정됨" : "API 키 필요",
          );
          modelListEl.innerHTML =
            p === "gemini"
              ? `<option value="gemini-2.5-flash"></option><option value="gemini-2.0-flash"></option><option value="gemini-2.5-pro"></option>`
              : `<option value="gpt-4o-mini"></option><option value="gpt-4o"></option><option value="deepseek-chat"></option>`;
        } else {
          setStatus("", "Ollama 대기");
        }
      }

      function selectRole(roleId) {
        if (!ROLE_PRESETS.some((r) => r.id === roleId)) return;
        prefs.role = roleId;
        root
          .querySelectorAll("[data-ai-role]")
          .forEach((b) =>
            b.classList.toggle("is-active", b.dataset.aiRole === roleId),
          );
        savePrefs();
      }

      root.querySelectorAll("[data-ai-role]").forEach((btn) => {
        btn.onclick = () => selectRole(btn.dataset.aiRole);
      });

      providerEl.onchange = () => {
        prefs.provider = providerEl.value;
        applyProviderUi(providerEl.value);
        savePrefs();
        if (providerEl.value === "ollama") discoverOllamaModels(true);
      };
      endpointEl.addEventListener("change", savePrefs);
      modelEl.addEventListener("change", savePrefs);
      keyInput.addEventListener("input", () => {
        const p = providerEl.value;
        setApiKey(p, keyInput.value.trim(), keyPersist.checked);
        setStatus(
          keyInput.value.trim() ? "ok" : "warn",
          keyInput.value.trim() ? "키 설정됨" : "API 키 필요",
        );
      });
      keyPersist.addEventListener("change", () => {
        setApiKey(providerEl.value, keyInput.value.trim(), keyPersist.checked);
      });

      function normalizeOllamaBase(raw) {
        return String(raw || "http://localhost:11434")
          .trim()
          .replace(/\/api\/(chat|generate|tags)\/?$/i, "")
          .replace(/\/+$/, "");
      }

      async function discoverOllamaModels(silent = false) {
        if (providerEl.value !== "ollama") return;
        const base = normalizeOllamaBase(endpointEl.value);
        setStatus("warn", "탐색 중...");
        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 3500);
          const res = await fetch(`${base}/api/tags`, { signal: ctrl.signal });
          clearTimeout(timer);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = await res.json();
          const names = (data.models || []).map((m) => m.name).filter(Boolean);
          modelListEl.innerHTML = names
            .map((n) => `<option value="${App.escapeHtml(n)}"></option>`)
            .join("");
          if (names.length && !names.includes(modelEl.value.trim())) {
            modelEl.value = names[0];
            savePrefs();
          }
          setStatus("ok", `연결됨 (${names.length}모델)`);
          if (!silent) {
            UI.showToast(
              names.length
                ? `Ollama 모델 ${names.length}개를 불러왔습니다.`
                : "Ollama에 연결되었으나 설치된 모델이 없습니다.",
              "success",
            );
          }
        } catch (_err) {
          setStatus("err", "미연결");
          if (!silent) {
            UI.showToast(
              "로컬 Ollama(11434)에 연결할 수 없습니다. 실행 여부 및 OLLAMA_ORIGINS=*를 확인하세요.",
              "warn",
            );
          }
        }
      }
      discoverBtn.onclick = () => discoverOllamaModels(false);

      /* ---- Messages Persistence & Rich Rendering ---- */
      function loadMsgs() {
        const list = App.storage.getJson(App.STORAGE_KEYS.ollamaMessages, []);
        return Array.isArray(list) ? list : [];
      }

      function saveMsgs(list) {
        App.storage.setJson(App.STORAGE_KEYS.ollamaMessages, list.slice(-40));
      }

      function renderMarkdownSafe(text) {
        const fn = window.GoodEtcMarkdown?.renderMarkdownHtml;
        if (typeof fn === "function") return fn(text || "");
        return App.escapeHtml(text || "").replace(/\n/g, "<br>");
      }

      function renderFeed(streamingText = null) {
        const msgs = loadMsgs();
        if (!msgs.length && streamingText === null) {
          feedEl.innerHTML = `
            <div class="todo-empty" style="padding:26px 12px;">
              <strong>AI 어시스턴트 준비 완료</strong><br />
              <span style="font-size:0.8rem;color:var(--text-3);">
                위 역할 프리셋을 선택해 질문하거나, 로그·API·WPF·데이터 스튜디오의 <code>AI 분석</code> 버튼으로 데이터를 바로 넘겨보세요.
              </span>
            </div>`;
          return;
        }
        let html = msgs
          .map((m, idx) => {
            const isUser = m.role === "user";
            const body = isUser
              ? App.escapeHtml(m.content || "").replace(/\n/g, "<br>")
              : renderMarkdownSafe(m.content || "");
            const actions = !isUser
              ? `<div class="ai-bubble-actions">
                  <button type="button" class="btn btn-sm btn-ghost" data-ai-copy="${idx}">${Icons.svg("copy", "svg-ic-sm")} 복사</button>
                  <button type="button" class="btn btn-sm btn-ghost" data-ai-md="${idx}">${Icons.svg("fileText", "svg-ic-sm")} 마크다운으로</button>
                </div>`
              : "";
            return `<div class="chat-msg ${isUser ? "is-user" : ""}"><div class="chat-bubble md-body" style="${isUser ? "background:var(--accent);color:var(--text-on-accent);border-color:transparent;" : "max-height:none;padding:10px 14px;"}">${body}</div>${actions}</div>`;
          })
          .join("");

        if (streamingText !== null) {
          const inner = streamingText
            ? renderMarkdownSafe(streamingText)
            : `<span class="ai-typing-dots"><span></span><span></span><span></span></span>`;
          html += `<div class="chat-msg is-streaming"><div class="chat-bubble md-body" id="ai-stream-bubble" style="max-height:none;padding:10px 14px;">${inner}</div></div>`;
        }

        feedEl.innerHTML = html;
        feedEl.scrollTop = feedEl.scrollHeight;

        feedEl.querySelectorAll("[data-ai-copy]").forEach((btn) => {
          btn.onclick = async () => {
            const item = msgs[Number(btn.dataset.aiCopy)];
            if (!item) return;
            await App.copyText(item.content || "");
            UI.showToast("AI 답변을 복사했습니다.", "success");
          };
        });
        feedEl.querySelectorAll("[data-ai-md]").forEach((btn) => {
          btn.onclick = () => {
            const item = msgs[Number(btn.dataset.aiMd)];
            if (!item) return;
            UI.sendToTool("markdown", {
              content: item.content || "",
              title: "ai-answer.md",
              toast: "AI 답변을 마크다운 스튜디오로 보냈습니다.",
            });
          };
        });
      }

      /* ---- Streaming Clients ---- */
      async function streamOllama(msgs, systemPrompt, signal, onChunk) {
        const base = normalizeOllamaBase(endpointEl.value);
        const res = await fetch(`${base}/api/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal,
          body: JSON.stringify({
            model: modelEl.value.trim() || "llama3.2",
            messages: [
              { role: "system", content: systemPrompt },
              ...msgs.slice(-12),
            ],
            stream: true,
          }),
        });
        if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
        if (!res.body) {
          const data = await res.json();
          onChunk(data.message?.content || data.response || "");
          return;
        }
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop() || "";
          for (const line of lines) {
            if (!line.trim()) continue;
            try {
              const obj = JSON.parse(line);
              const piece = obj.message?.content || obj.response || "";
              if (piece) onChunk(piece);
            } catch (_e) {
              // ignore partial line
            }
          }
        }
      }

      async function streamOpenAi(msgs, systemPrompt, signal, onChunk) {
        const key = keyInput.value.trim();
        const url =
          endpointEl.value.trim() || PROVIDER_DEFAULTS.openai.endpoint;
        const headers = { "Content-Type": "application/json" };
        if (key) headers.Authorization = `Bearer ${key}`;
        const res = await fetch(url, {
          method: "POST",
          headers,
          signal,
          body: JSON.stringify({
            model: modelEl.value.trim() || "gpt-4o-mini",
            messages: [
              { role: "system", content: systemPrompt },
              ...msgs.slice(-12),
            ],
            stream: true,
          }),
        });
        if (!res.ok) {
          const errText = await res.text().catch(() => "");
          throw new Error(`API HTTP ${res.status} ${errText.slice(0, 140)}`);
        }
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop() || "";
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith("data:")) continue;
            const payload = line.slice(5).trim();
            if (payload === "[DONE]") return;
            try {
              const obj = JSON.parse(payload);
              const delta = obj.choices?.[0]?.delta?.content || "";
              if (delta) onChunk(delta);
            } catch (_e) {
              // ignore keep-alive chunk
            }
          }
        }
      }

      async function streamGemini(msgs, systemPrompt, signal, onChunk) {
        const key = keyInput.value.trim();
        if (!key) throw new Error("Google Gemini API 키를 입력해 주세요.");
        const base = (
          endpointEl.value.trim() || PROVIDER_DEFAULTS.gemini.endpoint
        ).replace(/\/+$/, "");
        const model = modelEl.value.trim() || "gemini-2.5-flash";
        const url = `${base}/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(key)}`;
        const contents = msgs.slice(-12).map((m) => ({
          role: m.role === "assistant" ? "model" : "user",
          parts: [{ text: m.content || "" }],
        }));
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal,
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents,
          }),
        });
        if (!res.ok) {
          const errText = await res.text().catch(() => "");
          throw new Error(`Gemini HTTP ${res.status} ${errText.slice(0, 140)}`);
        }
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop() || "";
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith("data:")) continue;
            try {
              const obj = JSON.parse(line.slice(5).trim());
              const parts = obj.candidates?.[0]?.content?.parts || [];
              parts.forEach((pt) => {
                if (pt.text) onChunk(pt.text);
              });
            } catch (_e) {
              // ignore non-json SSE line
            }
          }
        }
      }

      async function send() {
        const text = inputEl.value.trim();
        if (!text || activeAbort) return;
        savePrefs();

        const msgs = loadMsgs();
        msgs.push({ role: "user", content: text });
        saveMsgs(msgs);
        inputEl.value = "";
        renderFeed("");

        const roleObj =
          ROLE_PRESETS.find((r) => r.id === prefs.role) || ROLE_PRESETS[0];
        activeAbort = new AbortController();
        sendBtn.classList.add("hidden");
        stopBtn.classList.remove("hidden");
        setStatus("warn", "응답 생성 중...");

        let acc = "";
        let lastRenderAt = 0;
        const onChunk = (piece) => {
          acc += piece;
          const now = performance.now();
          if (now - lastRenderAt > 45) {
            lastRenderAt = now;
            const bubble = root.querySelector("#ai-stream-bubble");
            if (bubble) {
              bubble.innerHTML = renderMarkdownSafe(acc);
              feedEl.scrollTop = feedEl.scrollHeight;
            }
          }
        };

        try {
          const p = providerEl.value;
          if (p === "openai") {
            await streamOpenAi(
              msgs,
              roleObj.system,
              activeAbort.signal,
              onChunk,
            );
          } else if (p === "gemini") {
            await streamGemini(
              msgs,
              roleObj.system,
              activeAbort.signal,
              onChunk,
            );
          } else {
            await streamOllama(
              msgs,
              roleObj.system,
              activeAbort.signal,
              onChunk,
            );
          }
          msgs.push({
            role: "assistant",
            content: acc || "(응답 내용이 비어 있습니다)",
          });
          saveMsgs(msgs);
          setStatus("ok", "완료");
        } catch (err) {
          if (err.name === "AbortError") {
            msgs.push({
              role: "assistant",
              content: acc
                ? `${acc}\n\n*(사용자가 응답 생성을 중단했습니다)*`
                : "*(응답 생성을 중단했습니다)*",
            });
            saveMsgs(msgs);
            setStatus("warn", "중단됨");
          } else {
            const hint =
              providerEl.value === "ollama"
                ? "로컬 Ollama가 실행 중인지(http://localhost:11434)와 CORS 설정(OLLAMA_ORIGINS=*)을 확인하거나, 상단에서 OpenAI/Gemini API로 전환해 보세요."
                : "엔드포인트 URL, 모델명 및 API 키가 유효한지 확인해 주세요.";
            msgs.push({
              role: "assistant",
              content: `**연결 오류**: ${err.message}\n\n${hint}`,
            });
            saveMsgs(msgs);
            setStatus("err", "오류");
          }
        } finally {
          activeAbort = null;
          sendBtn.classList.remove("hidden");
          stopBtn.classList.add("hidden");
          renderFeed(null);
          inputEl.focus();
        }
      }

      sendBtn.onclick = send;
      stopBtn.onclick = () => {
        if (activeAbort) activeAbort.abort();
      };
      inputEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          send();
        }
      });

      root.querySelector("#btn-ai-clear").onclick = async () => {
        const ok = await UI.showConfirm(
          "대화 기록 삭제",
          "저장된 AI 대화 기록을 모두 비울까요?",
          { danger: true, okText: "비우기" },
        );
        if (!ok) return;
        saveMsgs([]);
        renderFeed(null);
      };

      root._aiApi = {
        handleOpts(opts) {
          if (!opts) return;
          if (opts.role) selectRole(opts.role);
          if (typeof opts.prompt === "string" && opts.prompt.trim()) {
            inputEl.value = opts.prompt;
            inputEl.focus();
            UI.flashElement(composerWrap);
          }
        },
      };

      applyProviderUi(prefs.provider || "ollama");
      renderFeed(null);
      if ((prefs.provider || "ollama") === "ollama") {
        discoverOllamaModels(true);
      }
    },
    onActivate(section, opts) {
      if (section._aiApi && opts) section._aiApi.handleOpts(opts);
    },
  });

  // Silent programmatic alias (not duplicated in Ctrl+K search)
  UI.registerToolAlias("ollama", "ai");
})();
