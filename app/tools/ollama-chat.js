/* =========================================================================
   Good ETC Studio OS — AI Assistant Workbench (v4.1)
   Preserves ollama_chat_messages_v1 storage key.
   Capabilities:
   - Multi-Provider: Local Ollama (/api/tags auto-discovery + streaming),
     OpenAI-compatible API (SSE streaming + Vision), Google Gemini API
   - Gemini Pro Extensions:
     1) Live Google Search Grounding (`google_search`) + clickable citations
     2) Multimodal Attachments (Ctrl+V screenshot, image/PDF/text drag&drop)
     3) Good ETC Mini-Agent via Function Calling (Todo, Memo, Workbench control)
   - 7 Role Presets + Cross-Tool Context Receiver
   ========================================================================= */
(function () {
  "use strict";

  const App = window.GoodEtcApp;
  const Icons = window.GoodEtcIcons;
  const UI = window.GoodEtcUI;

  const AI_PREFS_KEY = "goodetc_ai_prefs_v1";
  const AI_LOCAL_KEY_STORAGE = "goodetc_ai_apikey_local_v1";
  const AI_SESSION_KEY_STORAGE = "goodetc_ai_apikey_session_v1";
  const MAX_ATTACH_FILES = 5;
  const MAX_ATTACH_BYTES = 12 * 1024 * 1024;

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

  /* ---- Good ETC Mini-Agent Tool Declarations (Gemini Function Calling) ---- */
  const AGENT_TOOL_DECLARATIONS = [
    {
      name: "add_todo",
      description:
        "Good ETC 대시보드의 오늘 할 일(Todo) 목록에 새 항목을 추가합니다.",
      parameters: {
        type: "OBJECT",
        properties: {
          text: { type: "STRING", description: "할 일 내용" },
          priority: {
            type: "STRING",
            description: "우선순위: low, normal, high, urgent 중 하나",
          },
          due: {
            type: "STRING",
            description: "마감일 (YYYY-MM-DD 형식, 선택)",
          },
        },
        required: ["text"],
      },
    },
    {
      name: "list_todos",
      description: "Good ETC 대시보드의 현재 할 일 목록을 조회합니다.",
      parameters: {
        type: "OBJECT",
        properties: {
          filter: {
            type: "STRING",
            description: "필터: all, active, completed 중 하나",
          },
        },
      },
    },
    {
      name: "complete_todo",
      description: "키워드와 일치하는 할 일을 완료 처리합니다.",
      parameters: {
        type: "OBJECT",
        properties: {
          keyword: {
            type: "STRING",
            description: "완료 처리할 할 일의 키워드",
          },
        },
        required: ["keyword"],
      },
    },
    {
      name: "create_memo",
      description: "Good ETC 홈 Memo에 새 메모를 저장합니다.",
      parameters: {
        type: "OBJECT",
        properties: {
          title: { type: "STRING", description: "메모 제목" },
          content: { type: "STRING", description: "메모 본문" },
        },
        required: ["title", "content"],
      },
    },
    {
      name: "search_memos",
      description: "저장된 모든 홈 메모에서 키워드를 검색합니다.",
      parameters: {
        type: "OBJECT",
        properties: {
          query: {
            type: "STRING",
            description: "검색 키워드 (비어 있으면 전체 목록 요약)",
          },
        },
      },
    },
    {
      name: "open_workbench",
      description:
        "Good ETC의 특정 도구 워크벤치를 엽니다. toolId: markdown, api, dataStudio, devToolkit, log, wpf, lanCenter, game",
      parameters: {
        type: "OBJECT",
        properties: {
          toolId: { type: "STRING", description: "열 도구 ID" },
        },
        required: ["toolId"],
      },
    },
  ];

  function shouldPreferAgentTool(text) {
    return /(할\s*일|투두|todo|메모|memo|저장해|추가해|기록해|완료\s*처리|완료해|체크리스트|워크벤치|열어\s*줘|일정\s*추가)/i.test(
      String(text || ""),
    );
  }

  function executeAgentTool(name, args = {}) {
    const K = App.STORAGE_KEYS;
    if (name === "add_todo") {
      const text = String(args.text || "").trim();
      if (!text) return { ok: false, error: "할 일 내용이 비어 있습니다." };
      const priority = ["low", "normal", "high", "urgent"].includes(
        args.priority,
      )
        ? args.priority
        : "normal";
      const due = /^\d{4}-\d{2}-\d{2}$/.test(String(args.due || ""))
        ? String(args.due)
        : "";
      const list = App.storage.getJson(K.todos, []);
      const next = Array.isArray(list) ? list : [];
      const item = {
        id: `todo_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`,
        text,
        completed: false,
        due,
        priority,
      };
      next.unshift(item);
      App.storage.setJson(K.todos, next);
      if (typeof window.dispatchEvent === "function") {
        window.dispatchEvent(new CustomEvent("goodetc:todos-changed"));
      }
      return {
        ok: true,
        summary: `할 일 추가: "${text}"${due ? ` (${due})` : ""}`,
        item,
      };
    }

    if (name === "list_todos") {
      const filter = String(args.filter || "all");
      const list = App.storage.getJson(K.todos, []);
      const arr = Array.isArray(list) ? list : [];
      const filtered = arr.filter((t) => {
        if (filter === "active") return !t.completed;
        if (filter === "completed") return Boolean(t.completed);
        return true;
      });
      return {
        ok: true,
        summary: `할 일 조회 (${filtered.length}건)`,
        total: filtered.length,
        items: filtered.slice(0, 30).map((t) => ({
          text: t.text,
          completed: Boolean(t.completed),
          priority: t.priority || "normal",
          due: t.due || "",
        })),
      };
    }

    if (name === "complete_todo") {
      const kw = String(args.keyword || "")
        .trim()
        .toLowerCase();
      const list = App.storage.getJson(K.todos, []);
      const arr = Array.isArray(list) ? list : [];
      const target = arr.find(
        (t) =>
          !t.completed &&
          String(t.text || "")
            .toLowerCase()
            .includes(kw),
      );
      if (!target) {
        return {
          ok: false,
          summary: `일치하는 미완료 할 일 없음 ("${kw}")`,
          error: "일치하는 미완료 할 일을 찾지 못했습니다.",
        };
      }
      target.completed = true;
      App.storage.setJson(K.todos, arr);
      if (typeof window.dispatchEvent === "function") {
        window.dispatchEvent(new CustomEvent("goodetc:todos-changed"));
      }
      return {
        ok: true,
        summary: `할 일 완료: "${target.text}"`,
        completedText: target.text,
      };
    }

    if (name === "create_memo") {
      const title = String(args.title || "AI 메모").trim();
      const content = String(args.content || "");
      const list = App.storage.getJson(K.memoNotes, []);
      const notes = Array.isArray(list) ? list : [];
      const next = {
        id: `memo_${Date.now()}`,
        title,
        content,
      };
      notes.unshift(next);
      App.storage.setJson(K.memoNotes, notes);
      App.storage.set(K.memoActive, next.id);
      if (typeof window.dispatchEvent === "function") {
        window.dispatchEvent(new CustomEvent("goodetc:memos-changed"));
      }
      return {
        ok: true,
        summary: `새 메모 저장: "${title}"`,
        id: next.id,
        title,
      };
    }

    if (name === "search_memos") {
      const q = String(args.query || "")
        .trim()
        .toLowerCase();
      const list = App.storage.getJson(K.memoNotes, []);
      const notes = Array.isArray(list) ? list : [];
      const hits = q
        ? notes.filter(
            (n) =>
              String(n.title || "")
                .toLowerCase()
                .includes(q) ||
              String(n.content || "")
                .toLowerCase()
                .includes(q),
          )
        : notes;
      return {
        ok: true,
        summary: `메모 검색 (${hits.length}건)`,
        notes: hits.slice(0, 10).map((n) => ({
          title: n.title,
          content: String(n.content || "").slice(0, 800),
        })),
      };
    }

    if (name === "open_workbench") {
      const toolId = String(args.toolId || "").trim();
      const allowed = [
        "markdown",
        "api",
        "dataStudio",
        "devToolkit",
        "log",
        "wpf",
        "lanCenter",
        "game",
      ];
      if (!allowed.includes(toolId)) {
        return {
          ok: false,
          summary: `알 수 없는 도구: ${toolId}`,
          error: `허용 도구 ID: ${allowed.join(", ")}`,
        };
      }
      setTimeout(() => UI.openTool(toolId), 450);
      return {
        ok: true,
        summary: `도구 열기: ${toolId}`,
        opened: toolId,
      };
    }

    return { ok: false, error: `지원하지 않는 도구: ${name}` };
  }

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

  function formatFileSize(bytes) {
    const b = Number(bytes) || 0;
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${(b / (1024 * 1024)).toFixed(2)} MB`;
  }

  function isTextLikeFile(file) {
    const name = String(file.name || "").toLowerCase();
    const type = String(file.type || "").toLowerCase();
    return (
      type.startsWith("text/") ||
      type === "application/json" ||
      /\.(txt|md|markdown|json|csv|log|xml|yaml|yml|js|ts|cs|xaml|py|html|css|sql)$/i.test(
        name,
      )
    );
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("파일을 읽을 수 없습니다."));
      reader.readAsDataURL(file);
    });
  }

  UI.registerTool({
    id: "ai",
    title: "AI 어시스턴트",
    shortTitle: "AI 어시스턴트",
    subtitle:
      "Google 실시간 웹 검색 · 스크린샷/PDF 첨부 · 할 일/메모 미니 에이전트 · Ollama/OpenAI/Gemini 스트리밍",
    group: "analysis",
    icon: "bot",
    keywords: [
      "ai",
      "assistant",
      "ollama",
      "openai",
      "gemini",
      "search",
      "agent",
      "chat",
      "llm",
      "챗봇",
      "어시스턴트",
      "검색",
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
        geminiSearch: true,
        geminiAgent: true,
      });

      root.innerHTML = `
        ${buildToolHeader(this, {
          helpHtml:
            "<div><strong>Gemini 확장 기능</strong>: <strong>🌐 Google 웹 검색</strong>을 켜면 실시간 검색 + 출처 링크가 표시되며, <strong>🤖 대시보드 제어</strong>를 켜면 채팅으로 <em>할 일 추가·완료, 메모 저장·검색, 도구 열기</em>를 바로 실행할 수 있습니다. 채팅창에 <strong>스크린샷 <code>Ctrl+V</code></strong> 또는 <strong>이미지·PDF·텍스트 파일 드래그&amp;드롭</strong>도 지원합니다.</div>",
        })}
        <div class="pane-box" id="ai-drop-panel" style="flex:1;gap:10px;">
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

          <!-- Gemini Smart Capabilities Bar -->
          <div id="ai-gemini-caps" class="ai-cap-bar hidden">
            <span class="badge">Gemini 기능</span>
            <button type="button" class="ai-cap-toggle" id="btn-ai-cap-search" title="Google 실시간 웹 검색(Grounding) 및 출처 링크 표시">
              ${Icons.svg("globe", "svg-ic-sm")} Google 웹 검색 <strong id="ai-cap-search-state">ON</strong>
            </button>
            <button type="button" class="ai-cap-toggle" id="btn-ai-cap-agent" title="채팅으로 오늘 할 일 추가/조회/완료, 홈 Memo 저장/검색, 워크벤치 열기 실행">
              ${Icons.svg("bolt", "svg-ic-sm")} 대시보드 제어(할 일·메모) <strong id="ai-cap-agent-state">ON</strong>
            </button>
            <span class="badge" style="font-size:0.72rem;">스크린샷 Ctrl+V · 이미지/PDF 드래그 지원</span>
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
          <div id="ai-feed" class="chat-feed" style="min-height:280px;"></div>

          <!-- Pending Attachments Preview Strip -->
          <div id="ai-attach-strip" class="ai-attach-strip hidden"></div>

          <!-- Composer -->
          <div id="ai-composer-wrap" style="display:flex;gap:8px;align-items:flex-end;">
            <input type="file" id="ai-file-input" class="hidden" multiple accept="image/*,.pdf,.txt,.md,.json,.csv,.log,.xml,.js,.ts,.cs,.xaml,.py,.html,.css,.sql" />
            <button type="button" class="btn" id="btn-ai-attach" style="height:60px;" title="이미지 · PDF · 텍스트 파일 첨부 (Ctrl+V 스크린샷 붙여넣기 지원)">
              ${Icons.svg("paperclip", "svg-ic-sm")}
            </button>
            <textarea id="ai-input" class="field" style="min-height:60px;max-height:160px;flex:1;" placeholder="질문, 스크린샷 Ctrl+V, 또는 '내일 10시 회의 할 일에 추가해줘' 입력 (Enter 전송)"></textarea>
            <button type="button" class="btn btn-primary" id="btn-ai-send" style="height:60px;min-width:84px;">${Icons.svg("send", "svg-ic-sm")} 전송</button>
            <button type="button" class="btn btn-danger hidden" id="btn-ai-stop" style="height:60px;min-width:84px;">${Icons.svg("stop", "svg-ic-sm")} 중단</button>
          </div>
        </div>
      `;
      wireToolHeader(root);

      const dropPanel = root.querySelector("#ai-drop-panel");
      const providerEl = root.querySelector("#ai-provider");
      const endpointEl = root.querySelector("#ai-endpoint");
      const modelEl = root.querySelector("#ai-model");
      const modelListEl = root.querySelector("#ai-model-list");
      const discoverBtn = root.querySelector("#btn-ai-discover");
      const connBadge = root.querySelector("#ai-conn-badge");
      const keyRow = root.querySelector("#ai-key-row");
      const keyInput = root.querySelector("#ai-apikey");
      const keyPersist = root.querySelector("#ai-key-persist");
      const geminiCapsBar = root.querySelector("#ai-gemini-caps");
      const capSearchBtn = root.querySelector("#btn-ai-cap-search");
      const capSearchState = root.querySelector("#ai-cap-search-state");
      const capAgentBtn = root.querySelector("#btn-ai-cap-agent");
      const capAgentState = root.querySelector("#ai-cap-agent-state");
      const feedEl = root.querySelector("#ai-feed");
      const attachStrip = root.querySelector("#ai-attach-strip");
      const fileInput = root.querySelector("#ai-file-input");
      const attachBtn = root.querySelector("#btn-ai-attach");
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
          geminiSearch: true,
          geminiAgent: true,
        },
        savedPrefs || {},
      );
      let activeAbort = null;
      let pendingAttachments = [];
      // Session-only thumbnail previews keyed by message index
      const sessionThumbMap = new Map();

      function savePrefs() {
        const p = providerEl.value;
        prefs.provider = p;
        prefs[`${p}Endpoint`] = endpointEl.value.trim();
        prefs[`${p}Model`] = modelEl.value.trim();
        App.storage.setJson(AI_PREFS_KEY, prefs);
      }

      function syncCapToggles() {
        capSearchBtn.classList.toggle("is-on", Boolean(prefs.geminiSearch));
        capSearchState.textContent = prefs.geminiSearch ? "ON" : "OFF";
        capAgentBtn.classList.toggle("is-on", Boolean(prefs.geminiAgent));
        capAgentState.textContent = prefs.geminiAgent ? "ON" : "OFF";
      }

      capSearchBtn.onclick = () => {
        prefs.geminiSearch = !prefs.geminiSearch;
        syncCapToggles();
        savePrefs();
        UI.showToast(
          prefs.geminiSearch
            ? "Google 실시간 웹 검색을 켰습니다."
            : "Google 웹 검색을 껐습니다.",
          "info",
        );
      };
      capAgentBtn.onclick = () => {
        prefs.geminiAgent = !prefs.geminiAgent;
        syncCapToggles();
        savePrefs();
        UI.showToast(
          prefs.geminiAgent
            ? "대시보드 제어(할 일·메모 미니 에이전트)를 켰습니다."
            : "대시보드 제어를 껐습니다.",
          "info",
        );
      };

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
        const isGemini = p === "gemini";
        discoverBtn.classList.toggle("hidden", !isOllama);
        keyRow.classList.toggle("hidden", isOllama);
        geminiCapsBar.classList.toggle("hidden", !isGemini);
        syncCapToggles();
        if (!isOllama) {
          keyInput.value = getApiKey(p);
          keyPersist.checked = hasLocalPersistedKey(p);
          setStatus(
            keyInput.value ? "ok" : "warn",
            keyInput.value ? "키 설정됨" : "API 키 필요",
          );
          modelListEl.innerHTML = isGemini
            ? `<option value="gemini-2.5-flash"></option><option value="gemini-2.5-flash-lite"></option><option value="gemini-2.5-pro"></option><option value="gemini-2.0-flash"></option>`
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

      /* ---- Multimodal Attachments (Picker, Ctrl+V Paste, Drag & Drop) ---- */
      function renderAttachments() {
        if (!pendingAttachments.length) {
          attachStrip.classList.add("hidden");
          attachStrip.innerHTML = "";
          return;
        }
        attachStrip.classList.remove("hidden");
        attachStrip.innerHTML = pendingAttachments
          .map((att, idx) => {
            const thumb = att.isImage
              ? `<img src="${att.dataUrl}" alt="${App.escapeHtml(att.name)}" class="ai-attach-thumb" />`
              : `<span class="badge">${att.mimeType === "application/pdf" ? "PDF" : "FILE"}</span>`;
            return `
            <div class="ai-attach-chip">
              ${thumb}
              <div class="ai-attach-meta">
                <strong title="${App.escapeHtml(att.name)}">${App.escapeHtml(att.name)}</strong>
                <small>${formatFileSize(att.size)}</small>
              </div>
              <button type="button" class="btn btn-sm btn-icon btn-ghost" data-att-rm="${idx}" title="첨부 제거">${Icons.svg("x", "svg-ic-sm")}</button>
            </div>
          `;
          })
          .join("");
        attachStrip.querySelectorAll("[data-att-rm]").forEach((btn) => {
          btn.onclick = () => {
            pendingAttachments.splice(Number(btn.dataset.attRm), 1);
            renderAttachments();
          };
        });
      }

      async function addAttachmentFiles(fileList) {
        const files = Array.from(fileList || []);
        for (const file of files) {
          if (pendingAttachments.length >= MAX_ATTACH_FILES) {
            UI.showToast(
              `파일은 한 번에 최대 ${MAX_ATTACH_FILES}개까지 첨부할 수 있습니다.`,
              "warn",
            );
            break;
          }
          if (file.size > MAX_ATTACH_BYTES) {
            UI.showToast(
              `'${file.name}'은 12MB를 초과해 첨부할 수 없습니다.`,
              "warn",
            );
            continue;
          }
          const isImage = String(file.type || "").startsWith("image/");
          const isPdf =
            file.type === "application/pdf" || /\.pdf$/i.test(file.name || "");
          if (isImage || isPdf) {
            const dataUrl = await readFileAsDataUrl(file);
            const commaIdx = dataUrl.indexOf(",");
            const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : "";
            pendingAttachments.push({
              name: file.name || (isImage ? "image.png" : "document.pdf"),
              mimeType: file.type || (isPdf ? "application/pdf" : "image/png"),
              size: file.size,
              isImage,
              isPdf,
              dataUrl,
              base64,
            });
          } else if (isTextLikeFile(file)) {
            const textContent = (await file.text()).slice(0, 40000);
            pendingAttachments.push({
              name: file.name || "file.txt",
              mimeType: "text/plain",
              size: file.size,
              isImage: false,
              isPdf: false,
              textContent,
            });
          } else {
            UI.showToast(
              `이미지, PDF, 텍스트/코드 파일만 첨부할 수 있습니다. (${file.name})`,
              "warn",
            );
          }
        }
        renderAttachments();
      }

      attachBtn.onclick = () => fileInput.click();
      fileInput.onchange = async (e) => {
        await addAttachmentFiles(e.target.files);
        fileInput.value = "";
      };

      inputEl.addEventListener("paste", async (e) => {
        const items = Array.from(e.clipboardData?.items || []);
        const imageItems = items.filter(
          (it) => it.kind === "file" && it.type.startsWith("image/"),
        );
        if (!imageItems.length) return;
        e.preventDefault();
        const now = new Date();
        const stamp = `${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}${String(now.getSeconds()).padStart(2, "0")}`;
        const files = imageItems
          .map((it, idx) => {
            const blob = it.getAsFile();
            if (!blob) return null;
            const ext = (blob.type.split("/")[1] || "png").replace(
              "jpeg",
              "jpg",
            );
            return new File(
              [blob],
              `screenshot-${stamp}${idx ? `-${idx}` : ""}.${ext}`,
              { type: blob.type },
            );
          })
          .filter(Boolean);
        await addAttachmentFiles(files);
        UI.showToast("클립보드 스크린샷을 첨부했습니다.", "success");
      });

      dropPanel.addEventListener("dragover", (e) => {
        e.preventDefault();
        dropPanel.classList.add("ai-drop-active");
      });
      dropPanel.addEventListener("dragleave", (e) => {
        if (!dropPanel.contains(e.relatedTarget)) {
          dropPanel.classList.remove("ai-drop-active");
        }
      });
      dropPanel.addEventListener("drop", async (e) => {
        e.preventDefault();
        dropPanel.classList.remove("ai-drop-active");
        if (e.dataTransfer?.files?.length) {
          await addAttachmentFiles(e.dataTransfer.files);
          UI.showToast("파일을 첨부했습니다.", "success");
        }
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

      function renderSourcesHtml(sources) {
        if (!Array.isArray(sources) || !sources.length) return "";
        const valid = sources.filter((s) => /^https?:\/\//i.test(s.uri || ""));
        if (!valid.length) return "";
        return `
          <div class="ai-sources-box">
            <span class="badge badge-info">${Icons.svg("globe", "svg-ic-sm")} 웹 검색 출처</span>
            ${valid
              .slice(0, 8)
              .map(
                (s) =>
                  `<a class="ai-source-link" href="${App.escapeHtml(s.uri)}" target="_blank" rel="noopener noreferrer" title="${App.escapeHtml(s.uri)}">${App.escapeHtml(s.title || s.uri)}</a>`,
              )
              .join("")}
          </div>
        `;
      }

      function renderAgentActionsHtml(actions) {
        if (!Array.isArray(actions) || !actions.length) return "";
        return `
          <div class="ai-agent-log">
            ${actions
              .map(
                (a) =>
                  `<span class="ai-agent-pill">${Icons.svg("bolt", "svg-ic-sm")} ${App.escapeHtml(a)}</span>`,
              )
              .join("")}
          </div>
        `;
      }

      function renderFeed(streamState = null) {
        const msgs = loadMsgs();
        if (!msgs.length && streamState === null) {
          feedEl.innerHTML = `
            <div class="todo-empty" style="padding:26px 12px;">
              <strong>AI 어시스턴트 준비 완료</strong><br />
              <span style="font-size:0.8rem;color:var(--text-3);">
                Gemini 사용 시 <strong>🌐 Google 웹 검색</strong>, <strong>🖼️ 스크린샷 Ctrl+V·PDF 첨부</strong>, <strong>🤖 할 일/메모 미니 에이전트</strong>를 바로 이용할 수 있습니다.
              </span>
            </div>`;
          return;
        }
        let html = msgs
          .map((m, idx) => {
            const isUser = m.role === "user";
            const thumbs = sessionThumbMap.get(m.id) || [];
            const attachBadges =
              isUser && Array.isArray(m.attachments) && m.attachments.length
                ? `<div class="ai-msg-attach-row">
                    ${thumbs
                      .map(
                        (u) =>
                          `<img src="${u}" alt="첨부 이미지" class="ai-msg-thumb" />`,
                      )
                      .join("")}
                    ${m.attachments
                      .map(
                        (a) =>
                          `<span class="badge" style="background:rgba(255,255,255,0.18);color:inherit;border-color:rgba(255,255,255,0.28);">📎 ${App.escapeHtml(a.name)}</span>`,
                      )
                      .join("")}
                  </div>`
                : "";
            const body = isUser
              ? `${attachBadges}${App.escapeHtml(m.content || "").replace(/\n/g, "<br>")}`
              : `${renderAgentActionsHtml(m.agentActions)}${renderMarkdownSafe(m.content || "")}${renderSourcesHtml(m.sources)}`;
            const actions = !isUser
              ? `<div class="ai-bubble-actions">
                  <button type="button" class="btn btn-sm btn-ghost" data-ai-copy="${idx}">${Icons.svg("copy", "svg-ic-sm")} 복사</button>
                  <button type="button" class="btn btn-sm btn-ghost" data-ai-md="${idx}">${Icons.svg("fileText", "svg-ic-sm")} 마크다운으로</button>
                </div>`
              : "";
            return `<div class="chat-msg ${isUser ? "is-user" : ""}"><div class="chat-bubble md-body" style="${isUser ? "background:var(--accent);color:var(--text-on-accent);border-color:transparent;" : "max-height:none;padding:10px 14px;"}">${body}</div>${actions}</div>`;
          })
          .join("");

        if (streamState !== null) {
          const inner =
            streamState.text || (streamState.agentActions || []).length
              ? `${renderAgentActionsHtml(streamState.agentActions)}${renderMarkdownSafe(streamState.text || "")}${renderSourcesHtml(streamState.sources)}`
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
      function buildTextAttachmentBlock(attachments) {
        const texts = (attachments || []).filter((a) => a.textContent);
        if (!texts.length) return "";
        return (
          "\n\n" +
          texts
            .map(
              (a) => `[첨부 파일: ${a.name}]\n\`\`\`\n${a.textContent}\n\`\`\``,
            )
            .join("\n\n")
        );
      }

      async function streamOllama(
        msgs,
        attachments,
        systemPrompt,
        signal,
        onChunk,
      ) {
        const base = normalizeOllamaBase(endpointEl.value);
        const recent = msgs.slice(-12).map((m, idx, arr) => {
          const isLastUser = idx === arr.length - 1 && m.role === "user";
          const entry = {
            role: m.role,
            content:
              (m.content || "") +
              (isLastUser ? buildTextAttachmentBlock(attachments) : ""),
          };
          if (isLastUser) {
            const imgs = (attachments || [])
              .filter((a) => a.isImage && a.base64)
              .map((a) => a.base64);
            if (imgs.length) entry.images = imgs;
          }
          return entry;
        });

        const res = await fetch(`${base}/api/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal,
          body: JSON.stringify({
            model: modelEl.value.trim() || "llama3.2",
            messages: [{ role: "system", content: systemPrompt }, ...recent],
            stream: true,
          }),
        });
        if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
        if (!res.body) {
          const data = await res.json();
          onChunk(data.message?.content || data.response || "");
          return {};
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
        return {};
      }

      async function streamOpenAi(
        msgs,
        attachments,
        systemPrompt,
        signal,
        onChunk,
      ) {
        const key = keyInput.value.trim();
        const url =
          endpointEl.value.trim() || PROVIDER_DEFAULTS.openai.endpoint;
        const headers = { "Content-Type": "application/json" };
        if (key) headers.Authorization = `Bearer ${key}`;

        const recent = msgs.slice(-12).map((m, idx, arr) => {
          const isLastUser = idx === arr.length - 1 && m.role === "user";
          const txt =
            (m.content || "") +
            (isLastUser ? buildTextAttachmentBlock(attachments) : "");
          if (isLastUser && (attachments || []).some((a) => a.isImage)) {
            const parts = [
              { type: "text", text: txt || "이미지를 분석해 주세요." },
            ];
            attachments
              .filter((a) => a.isImage && a.dataUrl)
              .forEach((a) => {
                parts.push({
                  type: "image_url",
                  image_url: { url: a.dataUrl },
                });
              });
            return { role: "user", content: parts };
          }
          return { role: m.role, content: txt };
        });

        const res = await fetch(url, {
          method: "POST",
          headers,
          signal,
          body: JSON.stringify({
            model: modelEl.value.trim() || "gpt-4o-mini",
            messages: [{ role: "system", content: systemPrompt }, ...recent],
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
            if (payload === "[DONE]") return {};
            try {
              const obj = JSON.parse(payload);
              const delta = obj.choices?.[0]?.delta?.content || "";
              if (delta) onChunk(delta);
            } catch (_e) {
              // ignore keep-alive
            }
          }
        }
        return {};
      }

      async function geminiStreamOnce(url, body, signal, onText) {
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal,
          body: JSON.stringify(body),
        });
        if (!res.ok) {
          const errText = await res.text().catch(() => "");
          const err = new Error(
            `Gemini HTTP ${res.status} ${errText.slice(0, 180)}`,
          );
          err.status = res.status;
          err.rawBody = errText;
          throw err;
        }
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        const functionCalls = [];
        const sourcesMap = new Map();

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
              const cand = obj.candidates?.[0];
              const parts = cand?.content?.parts || [];
              parts.forEach((pt) => {
                if (pt.text) onText(pt.text);
                if (pt.functionCall) functionCalls.push(pt.functionCall);
              });
              const chunks = cand?.groundingMetadata?.groundingChunks || [];
              chunks.forEach((ch) => {
                if (ch.web?.uri) {
                  sourcesMap.set(ch.web.uri, {
                    uri: ch.web.uri,
                    title: ch.web.title || ch.web.uri,
                  });
                }
              });
            } catch (_e) {
              // ignore non-JSON SSE chunk
            }
          }
        }
        return {
          functionCalls,
          sources: Array.from(sourcesMap.values()),
        };
      }

      async function streamGemini(
        msgs,
        attachments,
        systemPrompt,
        signal,
        onChunk,
        onMeta,
      ) {
        const key = keyInput.value.trim();
        if (!key) throw new Error("Google Gemini API 키를 입력해 주세요.");
        const base = (
          endpointEl.value.trim() || PROVIDER_DEFAULTS.gemini.endpoint
        ).replace(/\/+$/, "");
        const model = modelEl.value.trim() || "gemini-2.5-flash";
        const url = `${base}/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(key)}`;

        const contents = msgs.slice(-12).map((m, idx, arr) => {
          const isLastUser = idx === arr.length - 1 && m.role === "user";
          const parts = [];
          const txt =
            (m.content || "") +
            (isLastUser ? buildTextAttachmentBlock(attachments) : "");
          if (txt) parts.push({ text: txt });
          if (isLastUser) {
            (attachments || [])
              .filter((a) => (a.isImage || a.isPdf) && a.base64)
              .forEach((a) => {
                parts.push({
                  inlineData: { mimeType: a.mimeType, data: a.base64 },
                });
              });
          }
          if (!parts.length)
            parts.push({ text: "첨부한 파일을 분석해 주세요." });
          return {
            role: m.role === "assistant" ? "model" : "user",
            parts,
          };
        });

        const lastUserText = msgs[msgs.length - 1]?.content || "";
        const wantAgent = Boolean(prefs.geminiAgent);
        const wantSearch = Boolean(prefs.geminiSearch);

        // Gemini models generally reject mixing google_search + functionDeclarations simultaneously;
        // smartly route dashboard commands to Mini-Agent, general/live queries to Google Search.
        let activeToolMode = "none";
        if (wantAgent && (!wantSearch || shouldPreferAgentTool(lastUserText))) {
          activeToolMode = "agent";
        } else if (wantSearch) {
          activeToolMode = "search";
        }

        const todayStr = new Date().toISOString().slice(0, 10);
        const fullSystem = `${systemPrompt}\n오늘 날짜는 ${todayStr}입니다.${
          activeToolMode === "agent"
            ? " 사용자가 할 일(Todo), 메모(Memo), 워크벤치 실행을 요청하면 제공된 함수 도구를 호출해 직접 처리하고 결과를 한국어로 안내하세요."
            : ""
        }`;

        const allSources = new Map();
        const agentActions = [];

        for (let round = 0; round < 3; round += 1) {
          const body = {
            systemInstruction: { parts: [{ text: fullSystem }] },
            contents,
          };
          if (activeToolMode === "search") {
            body.tools = [{ google_search: {} }];
          } else if (activeToolMode === "agent") {
            body.tools = [{ functionDeclarations: AGENT_TOOL_DECLARATIONS }];
          }

          let turn;
          try {
            turn = await geminiStreamOnce(url, body, signal, onChunk);
          } catch (err) {
            // Graceful fallback if specific model does not support the chosen tool
            if (err.status === 400 && activeToolMode !== "none") {
              activeToolMode = "none";
              delete body.tools;
              turn = await geminiStreamOnce(url, body, signal, onChunk);
            } else {
              throw err;
            }
          }

          turn.sources.forEach((s) => allSources.set(s.uri, s));
          if (turn.sources.length) {
            onMeta({ sources: Array.from(allSources.values()), agentActions });
          }

          if (!turn.functionCalls.length) break;

          // Execute local Good ETC Mini-Agent tools
          contents.push({
            role: "model",
            parts: turn.functionCalls.map((fc) => ({ functionCall: fc })),
          });
          const responseParts = turn.functionCalls.map((fc) => {
            const result = executeAgentTool(fc.name, fc.args || {});
            if (result.summary) agentActions.push(result.summary);
            return {
              functionResponse: {
                name: fc.name,
                response: result,
              },
            };
          });
          onMeta({ sources: Array.from(allSources.values()), agentActions });
          contents.push({ role: "user", parts: responseParts });
        }

        return {
          sources: Array.from(allSources.values()),
          agentActions,
        };
      }

      async function send() {
        const text = inputEl.value.trim();
        if ((!text && !pendingAttachments.length) || activeAbort) return;
        savePrefs();

        const attachmentsToSend = [...pendingAttachments];
        pendingAttachments = [];
        renderAttachments();

        const msgId = `m_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`;
        const thumbs = attachmentsToSend
          .filter((a) => a.isImage && a.dataUrl)
          .map((a) => a.dataUrl);
        if (thumbs.length) sessionThumbMap.set(msgId, thumbs);

        const msgs = loadMsgs();
        msgs.push({
          id: msgId,
          role: "user",
          content: text || "(첨부 파일 분석 요청)",
          attachments: attachmentsToSend.map((a) => ({
            name: a.name,
            mimeType: a.mimeType,
            size: a.size,
          })),
        });
        saveMsgs(msgs);
        inputEl.value = "";

        const streamState = { text: "", sources: [], agentActions: [] };
        renderFeed(streamState);

        const roleObj =
          ROLE_PRESETS.find((r) => r.id === prefs.role) || ROLE_PRESETS[0];
        activeAbort = new AbortController();
        sendBtn.classList.add("hidden");
        stopBtn.classList.remove("hidden");
        setStatus("warn", "응답 생성 중...");

        let lastRenderAt = 0;
        const refreshStreamBubble = (force = false) => {
          const now = performance.now();
          if (!force && now - lastRenderAt < 45) return;
          lastRenderAt = now;
          const bubble = root.querySelector("#ai-stream-bubble");
          if (bubble) {
            bubble.innerHTML = `${renderAgentActionsHtml(streamState.agentActions)}${renderMarkdownSafe(streamState.text)}${renderSourcesHtml(streamState.sources)}`;
            feedEl.scrollTop = feedEl.scrollHeight;
          }
        };
        const onChunk = (piece) => {
          streamState.text += piece;
          refreshStreamBubble(false);
        };
        const onMeta = (meta) => {
          if (meta.sources) streamState.sources = meta.sources;
          if (meta.agentActions) streamState.agentActions = meta.agentActions;
          refreshStreamBubble(true);
        };

        try {
          const p = providerEl.value;
          let meta = {};
          if (p === "openai") {
            meta = await streamOpenAi(
              msgs,
              attachmentsToSend,
              roleObj.system,
              activeAbort.signal,
              onChunk,
            );
          } else if (p === "gemini") {
            meta = await streamGemini(
              msgs,
              attachmentsToSend,
              roleObj.system,
              activeAbort.signal,
              onChunk,
              onMeta,
            );
          } else {
            meta = await streamOllama(
              msgs,
              attachmentsToSend,
              roleObj.system,
              activeAbort.signal,
              onChunk,
            );
          }
          msgs.push({
            id: `a_${Date.now()}`,
            role: "assistant",
            content: streamState.text || "(응답 내용이 비어 있습니다)",
            sources: meta.sources || streamState.sources || [],
            agentActions: meta.agentActions || streamState.agentActions || [],
          });
          saveMsgs(msgs);
          setStatus("ok", "완료");
        } catch (err) {
          if (err.name === "AbortError") {
            msgs.push({
              id: `a_${Date.now()}`,
              role: "assistant",
              content: streamState.text
                ? `${streamState.text}\n\n*(사용자가 응답 생성을 중단했습니다)*`
                : "*(응답 생성을 중단했습니다)*",
              sources: streamState.sources || [],
              agentActions: streamState.agentActions || [],
            });
            saveMsgs(msgs);
            setStatus("warn", "중단됨");
          } else {
            const hint =
              providerEl.value === "ollama"
                ? "로컬 Ollama가 실행 중인지(http://localhost:11434)와 CORS 설정(OLLAMA_ORIGINS=*)을 확인하거나, 상단에서 OpenAI/Gemini API로 전환해 보세요."
                : "엔드포인트 URL, 모델명 및 API 키가 유효한지 확인해 주세요.";
            msgs.push({
              id: `a_${Date.now()}`,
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
        sessionThumbMap.clear();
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

  window.GoodEtcAi = {
    AGENT_TOOL_DECLARATIONS,
    shouldPreferAgentTool,
    executeAgentTool,
  };
})();
