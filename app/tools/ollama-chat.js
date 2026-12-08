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
    {
      name: "get_weather",
      description:
        "실시간 날씨와 3일 예보를 무료 기상 API(Open-Meteo)로 즉시 조회합니다. 한국 도시(세종, 서울, 부산 등) 및 해외 도시 지원.",
      parameters: {
        type: "OBJECT",
        properties: {
          city: {
            type: "STRING",
            description: "조회할 도시 이름 (예: 세종, 서울, 부산, 도쿄)",
          },
        },
        required: ["city"],
      },
    },
    {
      name: "search_wiki",
      description:
        "한국어 위키백과에서 인물·장소·기술·개념 등의 최신 백과사전 정보를 무료로 검색합니다.",
      parameters: {
        type: "OBJECT",
        properties: {
          query: {
            type: "STRING",
            description: "검색할 키워드",
          },
        },
        required: ["query"],
      },
    },
  ];

  const LIVE_INFO_TOOL_NAMES = new Set(["get_weather", "search_wiki"]);
  const LIVE_INFO_TOOL_DECLARATIONS = AGENT_TOOL_DECLARATIONS.filter((t) =>
    LIVE_INFO_TOOL_NAMES.has(t.name),
  );

  function isWeatherQuery(text) {
    return /(날씨|기온|온도|비\s*와|비\s*오|눈\s*와|우산|추워|더워|강수|weather)/i.test(
      String(text || ""),
    );
  }

  async function fetchWikiSearch(queryRaw) {
    const q = String(queryRaw || "").trim();
    if (!q) return { ok: false, error: "검색어가 비어 있습니다." };
    const res = await fetch(
      `https://ko.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=4&utf8=1&format=json&origin=*`,
    );
    if (!res.ok) throw new Error(`위키 검색 실패 (HTTP ${res.status})`);
    const data = await res.json();
    const items = (data.query?.search || []).map((it) => ({
      title: it.title,
      snippet: String(it.snippet || "").replace(/<[^>]+>/g, ""),
      url: `https://ko.wikipedia.org/wiki/${encodeURIComponent(it.title)}`,
    }));
    return {
      ok: true,
      summary: `위키백과 검색: "${q}" (${items.length}건)`,
      results: items,
    };
  }

  const WMO_WEATHER_KO = {
    0: "맑음",
    1: "대체로 맑음",
    2: "구름 조금",
    3: "흐림",
    45: "안개",
    48: "서리 안개",
    51: "가벼운 이슬비",
    53: "이슬비",
    55: "짙은 이슬비",
    61: "약한 비",
    63: "비",
    65: "강한 비",
    71: "약한 눈",
    73: "눈",
    75: "강한 눈",
    80: "약한 소나기",
    81: "소나기",
    82: "강한 소나기",
    95: "뇌우",
  };

  function shouldPreferAgentTool(text) {
    return /(할\s*일|투두|todo|메모|memo|저장해|추가해|기록해|완료\s*처리|완료해|체크리스트|워크벤치|열어\s*줘|일정\s*추가|날씨|기온|온도|비\s*와|비\s*오|눈\s*와|우산|추워|더워|weather)/i.test(
      String(text || ""),
    );
  }

  async function fetchLiveWeather(cityRaw) {
    const city =
      String(cityRaw || "서울")
        .trim()
        .replace(/(특별시|광역시|특별자치시|특별자치도|시|군|구)$/g, "")
        .trim() || "서울";
    const geoRes = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=3&language=ko&format=json`,
    );
    if (!geoRes.ok) throw new Error(`위치 검색 실패 (HTTP ${geoRes.status})`);
    const geoData = await geoRes.json();
    const loc = geoData.results?.[0];
    if (!loc) {
      return {
        ok: false,
        summary: `위치 미발견: ${cityRaw}`,
        error: `'${cityRaw}' 지역을 찾지 못했습니다.`,
      };
    }
    const wRes = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code&timezone=auto&forecast_days=3`,
    );
    if (!wRes.ok) throw new Error(`날씨 조회 실패 (HTTP ${wRes.status})`);
    const w = await wRes.json();
    const cur = w.current || {};
    const cond = WMO_WEATHER_KO[cur.weather_code] || `코드 ${cur.weather_code}`;
    const placeName = loc.admin1 ? `${loc.admin1} (${loc.name})` : loc.name;
    const daily = (w.daily?.time || []).map((date, idx) => ({
      date,
      condition:
        WMO_WEATHER_KO[w.daily?.weather_code?.[idx]] ||
        `코드 ${w.daily?.weather_code?.[idx]}`,
      minC: w.daily?.temperature_2m_min?.[idx],
      maxC: w.daily?.temperature_2m_max?.[idx],
      rainProbPct: w.daily?.precipitation_probability_max?.[idx],
    }));
    return {
      ok: true,
      summary: `실시간 날씨 조회: ${placeName} ${cur.temperature_2m}℃ (${cond})`,
      location: placeName,
      country: loc.country || "",
      observedAt: cur.time || "",
      current: {
        tempC: cur.temperature_2m,
        feelsLikeC: cur.apparent_temperature,
        humidityPct: cur.relative_humidity_2m,
        windKmh: cur.wind_speed_10m,
        condition: cond,
      },
      forecast3Days: daily,
    };
  }

  function resolveGeminiMaxOutputTokens(modelName) {
    const m = String(modelName || "").trim().toLowerCase();
    if (/gemini-(?:2\.5|[3-9](?:\.\d+)?)/i.test(m)) {
      return 65536;
    }
    return 8192;
  }

  function parseGeminiError(status, rawText) {
    let message = String(rawText || "").trim();
    let retryDelay = "";
    let isZeroQuota = false;
    try {
      const obj = JSON.parse(rawText);
      const errObj = obj?.error || obj;
      if (errObj?.message) message = String(errObj.message);
      const details = Array.isArray(errObj?.details) ? errObj.details : [];
      for (const d of details) {
        if (d?.retryDelay) retryDelay = String(d.retryDelay);
        if (Array.isArray(d?.violations)) {
          for (const v of d.violations) {
            if (v?.quotaValue === "0" || v?.quotaValue === 0) {
              isZeroQuota = true;
            }
          }
        }
      }
      if (!retryDelay) {
        const m = message.match(/retry in\s+([\d.]+s)/i);
        if (m) retryDelay = m[1];
      }
      if (/limit:\s*0/i.test(message)) isZeroQuota = true;
    } catch (_e) {
      // keep raw text
    }
    return {
      status,
      message: message.slice(0, 320),
      retryDelay,
      isZeroQuota,
    };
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

  async function executeAgentToolAsync(name, args = {}) {
    if (name === "get_weather") {
      try {
        return await fetchLiveWeather(args.city);
      } catch (err) {
        return {
          ok: false,
          summary: `날씨 조회 오류: ${err.message}`,
          error: err.message,
        };
      }
    }
    if (name === "search_wiki") {
      try {
        return await fetchWikiSearch(args.query);
      } catch (err) {
        return {
          ok: false,
          summary: `위키 검색 오류: ${err.message}`,
          error: err.message,
        };
      }
    }
    return executeAgentTool(name, args);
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

  function createSmoothStreamer(options = {}) {
    const onUpdate =
      typeof options.onUpdate === "function" ? options.onUpdate : () => {};
    const schedule =
      typeof options.scheduleFrame === "function"
        ? options.scheduleFrame
        : (fn) =>
            typeof requestAnimationFrame === "function"
              ? requestAnimationFrame(fn)
              : setTimeout(fn, 16);
    const cancel =
      typeof options.cancelFrame === "function"
        ? options.cancelFrame
        : (id) =>
            typeof cancelAnimationFrame === "function"
              ? cancelAnimationFrame(id)
              : clearTimeout(id);
    const reducedMotion =
      typeof options.reducedMotion === "boolean"
        ? options.reducedMotion
        : Boolean(
            typeof window !== "undefined" &&
              window.matchMedia &&
              window.matchMedia("(prefers-reduced-motion: reduce)").matches,
          );

    let fullText = "";
    let displayed = "";
    let pending = "";
    let frameId = null;
    let ended = false;
    let aborted = false;
    let finishResolve = null;

    const resolveFinishIfReady = () => {
      if (finishResolve && (aborted || (ended && !pending.length))) {
        const res = finishResolve;
        finishResolve = null;
        res(displayed);
      }
    };

    const step = () => {
      frameId = null;
      if (aborted) {
        resolveFinishIfReady();
        return;
      }
      if (!pending.length) {
        resolveFinishIfReady();
        return;
      }
      let take;
      if (reducedMotion) {
        take = pending.length;
      } else if (ended) {
        // After network completes (including non-stream fallback), finish briskly yet smoothly
        take = Math.max(4, Math.ceil(pending.length * 0.16));
      } else if (pending.length > 140) {
        take = Math.max(10, Math.ceil(pending.length * 0.16));
      } else if (pending.length > 32) {
        take = Math.max(3, Math.ceil(pending.length * 0.13));
      } else {
        take = 2;
      }
      displayed += pending.slice(0, take);
      pending = pending.slice(take);
      onUpdate(displayed, !pending.length && ended);
      if (pending.length) {
        frameId = schedule(step);
      } else {
        resolveFinishIfReady();
      }
    };

    return {
      push(chunk) {
        if (aborted || !chunk) return;
        const piece = String(chunk);
        fullText += piece;
        if (reducedMotion) {
          displayed += piece;
          onUpdate(displayed, false);
          return;
        }
        pending += piece;
        if (frameId === null) {
          frameId = schedule(step);
        }
      },
      finish() {
        ended = true;
        if (aborted || !pending.length) {
          onUpdate(displayed, true);
          return Promise.resolve(displayed);
        }
        if (frameId === null) {
          frameId = schedule(step);
        }
        return new Promise((resolve) => {
          finishResolve = resolve;
        });
      },
      abort() {
        aborted = true;
        if (frameId !== null) {
          cancel(frameId);
          frameId = null;
        }
        pending = "";
        resolveFinishIfReady();
        return displayed;
      },
      getDisplayed() {
        return displayed;
      },
      getFullText() {
        return fullText;
      },
    };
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
        geminiSearch: false,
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
          geminiSearch: false,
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
        discoverBtn.classList.toggle("hidden", !isOllama && !isGemini);
        discoverBtn.title = isGemini
          ? "Gemini API에서 사용 가능한 모델 목록 조회"
          : "Ollama 설치 모델 자동 탐색";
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
      async function discoverGeminiModels(silent = false) {
        if (providerEl.value !== "gemini") return;
        const key = keyInput.value.trim();
        if (!key) {
          if (!silent)
            UI.showToast("먼저 Gemini API 키를 입력해 주세요.", "warn");
          return;
        }
        const base = normalizeGeminiBase(endpointEl.value);
        setStatus("warn", "모델 조회 중...");
        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 5000);
          const res = await fetch(`${base}?key=${encodeURIComponent(key)}`, {
            signal: ctrl.signal,
          });
          clearTimeout(timer);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = await res.json();
          const names = (data.models || [])
            .filter((m) =>
              (m.supportedGenerationMethods || []).includes("generateContent"),
            )
            .map((m) => String(m.name || "").replace(/^models\//, ""))
            .filter(Boolean);
          if (names.length) {
            modelListEl.innerHTML = names
              .map((n) => `<option value="${App.escapeHtml(n)}"></option>`)
              .join("");
          }
          setStatus("ok", `조회됨 (${names.length}모델)`);
          if (!silent) {
            UI.showToast(
              `Gemini 사용 가능 모델 ${names.length}개를 불러왔습니다. 모델 입력창에서 선택하세요.`,
              "success",
            );
          }
        } catch (err) {
          setStatus("err", "조회 실패");
          if (!silent) {
            UI.showToast(`Gemini 모델 조회 실패: ${err.message}`, "warn");
          }
        }
      }

      discoverBtn.onclick = () => {
        if (providerEl.value === "gemini") discoverGeminiModels(false);
        else discoverOllamaModels(false);
      };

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
            return `<div class="chat-msg ${isUser ? "is-user" : ""}" data-msg-idx="${idx}"><div class="chat-bubble md-body" style="${isUser ? "background:var(--accent);color:var(--text-on-accent);border-color:transparent;" : "max-height:none;padding:10px 14px;"}">${body}</div>${actions}</div>`;
          })
          .join("");

        if (streamState !== null) {
          const hasText = Boolean(streamState.text);
          const stageHtml = !hasText
            ? `<div class="ai-stream-stage"><span class="u-loader-dots" aria-hidden="true"><span></span><span></span><span></span></span><span>${App.escapeHtml(streamState.stage || "응답 생각하는 중...")}</span></div>`
            : "";
          const inner = `${renderAgentActionsHtml(streamState.agentActions)}${hasText ? `<div class="ai-stream-active">${renderMarkdownSafe(streamState.text)}</div>` : stageHtml}${renderSourcesHtml(streamState.sources)}`;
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

        const openAiPayload = {
          model: modelEl.value.trim() || "gpt-4o-mini",
          messages: [{ role: "system", content: systemPrompt }, ...recent],
          stream: true,
        };
        let res = await fetch(url, {
          method: "POST",
          headers,
          signal,
          body: JSON.stringify(openAiPayload),
        });
        if (!res.ok && res.status === 400) {
          const errText = await res.text().catch(() => "");
          if (/system/i.test(errText) && recent.length) {
            const folded = recent.map((m, i) =>
              i === 0 && typeof m.content === "string"
                ? {
                    role: m.role,
                    content: `[지침]\n${systemPrompt}\n\n${m.content}`,
                  }
                : m,
            );
            res = await fetch(url, {
              method: "POST",
              headers,
              signal,
              body: JSON.stringify({
                model: openAiPayload.model,
                messages: folded,
                stream: true,
              }),
            });
          } else {
            throw new Error(`API HTTP ${res.status} ${errText.slice(0, 140)}`);
          }
        }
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

      function normalizeGeminiBase(raw) {
        const clean = String(raw || PROVIDER_DEFAULTS.gemini.endpoint)
          .trim()
          .split("?")[0]
          .replace(/:(?:streamGenerateContent|generateContent)$/i, "")
          .replace(/\/+$/, "");
        const modelsIdx = clean.indexOf("/models/");
        if (modelsIdx >= 0) {
          return clean.slice(0, modelsIdx + "/models".length);
        }
        return clean || PROVIDER_DEFAULTS.gemini.endpoint;
      }

      function consumeGeminiPayload(
        obj,
        onText,
        functionCalls,
        modelParts,
        sourcesMap,
        stateMeta = null,
      ) {
        const cand = obj?.candidates?.[0];
        if (stateMeta && cand?.finishReason) {
          stateMeta.finishReason = String(cand.finishReason);
        }
        const parts = cand?.content?.parts || [];
        parts.forEach((pt) => {
          const hasSig = Boolean(pt.thoughtSignature || pt.thought_signature);
          if (pt.thought) {
            if (hasSig) modelParts.push(pt);
            return;
          }
          if (pt.text) onText(pt.text);
          if (pt.functionCall) {
            functionCalls.push(pt.functionCall);
            modelParts.push(pt);
          } else if (hasSig) {
            modelParts.push(pt);
          }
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
      }

      async function geminiGenerateFallback(
        nonStreamUrl,
        body,
        signal,
        onText,
      ) {
        const env = App.detectAppEnvironment?.();
        const canProxy =
          env && (env.mode === "lan-http" || env.mode === "launcher-exe");
        let status = 0;
        let rawText = "";
        try {
          const res = await fetch(nonStreamUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal,
            body: JSON.stringify(body),
          });
          status = res.status;
          rawText = await res.text();
        } catch (directErr) {
          if (directErr.name === "AbortError" || !canProxy) throw directErr;
          const pRes = await fetch("/api/http-request", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal,
            body: JSON.stringify({
              method: "POST",
              url: nonStreamUrl,
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }),
          });
          const pData = await pRes.json();
          if (!pRes.ok && pData.error) throw new Error(pData.error);
          status = pData.status ?? pRes.status;
          rawText = String(pData.body ?? "");
        }

        if (status < 200 || status >= 300) {
          const err = new Error(
            `Gemini HTTP ${status} ${rawText.slice(0, 180)}`,
          );
          err.status = status;
          err.rawBody = rawText;
          throw err;
        }

        const functionCalls = [];
        const modelParts = [];
        const sourcesMap = new Map();
        const stateMeta = { finishReason: "" };
        const parsed = JSON.parse(rawText || "{}");
        const list = Array.isArray(parsed) ? parsed : [parsed];
        list.forEach((item) =>
          consumeGeminiPayload(
            item,
            onText,
            functionCalls,
            modelParts,
            sourcesMap,
            stateMeta,
          ),
        );
        return {
          functionCalls,
          modelParts,
          sources: Array.from(sourcesMap.values()),
          finishReason: stateMeta.finishReason,
        };
      }

      async function geminiStreamOnce(
        streamUrl,
        nonStreamUrl,
        body,
        signal,
        onText,
        onStage = () => {},
      ) {
        let emittedAny = false;
        const wrappedOnText = (t) => {
          if (t) emittedAny = true;
          onText(t);
        };
        try {
          const res = await fetch(streamUrl, {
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
          if (!res.body) {
            return await geminiGenerateFallback(
              nonStreamUrl,
              body,
              signal,
              wrappedOnText,
            );
          }
          const reader = res.body.getReader();
          const dec = new TextDecoder();
          let buf = "";
          const functionCalls = [];
          const modelParts = [];
          const sourcesMap = new Map();
          const stateMeta = { finishReason: "" };

          const processSseLine = (rawLine) => {
            const line = String(rawLine || "").trim();
            if (!line.startsWith("data:")) return;
            const payload = line.slice(5).trim();
            if (!payload || payload === "[DONE]") return;
            try {
              const obj = JSON.parse(payload);
              consumeGeminiPayload(
                obj,
                wrappedOnText,
                functionCalls,
                modelParts,
                sourcesMap,
                stateMeta,
              );
            } catch (_e) {
              // ignore non-JSON SSE chunk
            }
          };

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += dec.decode(value, { stream: true });
            const lines = buf.split("\n");
            buf = lines.pop() || "";
            lines.forEach(processSseLine);
          }
          // Flush remaining bytes and trailing SSE line without trailing newline
          buf += dec.decode();
          if (buf.trim()) {
            buf.split("\n").forEach(processSseLine);
          }
          return {
            functionCalls,
            modelParts,
            sources: Array.from(sourcesMap.values()),
            finishReason: stateMeta.finishReason,
          };
        } catch (err) {
          // If SSE stream fails (e.g. HTTP/2 reset, corporate proxy, Google Search stream timeout -> "Failed to fetch"),
          // seamlessly fall back to standard single-response generateContent (+ local proxy if available).
          if (
            err.name !== "AbortError" &&
            !err.status &&
            !emittedAny &&
            nonStreamUrl
          ) {
            onStage("네트워크 폴백으로 응답 수신 중...");
            return await geminiGenerateFallback(
              nonStreamUrl,
              body,
              signal,
              onText,
            );
          }
          throw err;
        }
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
        const base = normalizeGeminiBase(endpointEl.value);
        const model = modelEl.value.trim() || "gemini-2.5-flash";
        const streamUrl = `${base}/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(key)}`;
        const nonStreamUrl = `${base}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;

        const cleanHistory = msgs.filter((m) => !m.isError).slice(-12);
        // Ensure Gemini contents always starts with a "user" turn
        while (cleanHistory.length > 1 && cleanHistory[0].role !== "user") {
          cleanHistory.shift();
        }

        const contents = cleanHistory.map((m, idx, arr) => {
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

        // Smart routing:
        // - Dashboard commands -> "agent" (full Todo/Memo/Workbench + Live Info)
        // - Weather queries (when Search OR Agent is ON) -> "liveInfo" (free Open-Meteo, zero Google Search quota!)
        // - Other web queries (when Search is ON) -> "search" (Google Search Grounding, with 429 fallback to "liveInfo")
        let activeToolMode = "none";
        if (wantAgent && (!wantSearch || shouldPreferAgentTool(lastUserText))) {
          activeToolMode = "agent";
        } else if ((wantSearch || wantAgent) && isWeatherQuery(lastUserText)) {
          activeToolMode = "liveInfo";
        } else if (wantSearch) {
          activeToolMode = "search";
        }

        const todayStr = new Date().toISOString().slice(0, 10);
        const fullSystem = `${systemPrompt}\n오늘 날짜는 ${todayStr}입니다.${
          activeToolMode === "agent"
            ? " 사용자가 할 일(Todo), 메모(Memo), 날씨 조회, 백과사전 검색, 워크벤치 실행을 요청하면 제공된 함수 도구를 호출해 직접 처리하고 결과를 한국어로 안내하세요."
            : activeToolMode === "liveInfo"
              ? " 실시간 날씨나 백과사전 정보가 필요하면 제공된 get_weather 또는 search_wiki 도구를 호출해 정확한 수치로 한국어로 답변하세요."
              : ""
        }`;

        const allSources = new Map();
        const agentActions = [];
        const fallbackModels = [
          "gemini-2.5-flash-lite",
          "gemini-2.5-flash",
          "gemini-2.0-flash-lite",
        ].filter((m) => m !== model);
        let activeModel = model;
        let curStreamUrl = streamUrl;
        let curNonStreamUrl = nonStreamUrl;

        const switchActiveModel = (nextModel) => {
          activeModel = nextModel;
          curStreamUrl = `${base}/${encodeURIComponent(activeModel)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(key)}`;
          curNonStreamUrl = `${base}/${encodeURIComponent(activeModel)}:generateContent?key=${encodeURIComponent(key)}`;
        };

        let useSystemInstruction = true;
        for (let round = 0; round < 3; round += 1) {
          const buildBody = () => {
            const b = {
              contents,
              generationConfig: {
                maxOutputTokens: resolveGeminiMaxOutputTokens(activeModel),
              },
            };
            if (useSystemInstruction) {
              b.systemInstruction = { parts: [{ text: fullSystem }] };
            }
            if (activeToolMode === "search") {
              b.tools = [{ google_search: {} }];
            } else if (activeToolMode === "agent") {
              b.tools = [{ functionDeclarations: AGENT_TOOL_DECLARATIONS }];
            } else if (activeToolMode === "liveInfo") {
              b.tools = [{ functionDeclarations: LIVE_INFO_TOOL_DECLARATIONS }];
            }
            return b;
          };

          let body = buildBody();
          let turn;
          try {
            turn = await geminiStreamOnce(
              curStreamUrl,
              curNonStreamUrl,
              body,
              signal,
              onChunk,
              (stage) => onMeta({ stage }),
            );
          } catch (err) {
            if (round === 0 && err.status === 400) {
              // Graceful fallback for models without tool or systemInstruction support (e.g. Gemma, legacy Gemini)
              const rawErr = String(err.rawBody || err.message || "");
              const sysUnsupported =
                /developer instruction|system.?instruction/i.test(rawErr);
              let retried = false;
              if (sysUnsupported && useSystemInstruction) {
                useSystemInstruction = false;
                if (contents[0]?.parts?.[0]?.text !== undefined) {
                  contents[0].parts[0].text = `[지침]\n${fullSystem}\n\n${contents[0].parts[0].text}`;
                }
                retried = true;
              }
              if (activeToolMode !== "none") {
                activeToolMode = "none";
                retried = true;
              }
              if (retried) {
                body = buildBody();
                turn = await geminiStreamOnce(
                  curStreamUrl,
                  curNonStreamUrl,
                  body,
                  signal,
                  onChunk,
                );
              } else {
                throw err;
              }
            } else if (err.status === 429 || err.status === 503) {
              // Smart 429/503 recovery (works on round 0 AND follow-up tool rounds):
              // 1) If Google Search Grounding caused 429 on round 0, only use liveInfo for
              //    explicit weather/wiki queries; otherwise switch directly to standard response
              //    (1 call, avoiding extra tool-round RPM 429s).
              // 2) If model itself hit quota (429) or temporary high demand (503), try up to 2 fallback Flash models.
              let recovered = null;
              let lastErr = err;
              if (round === 0 && err.status === 429 && activeToolMode === "search") {
                const needsLiveTool =
                  isWeatherQuery(lastUserText) ||
                  /위키|백과사전|인물|역사|누구야|무엇인가/i.test(lastUserText);
                activeToolMode = needsLiveTool ? "liveInfo" : "none";
                try {
                  body = buildBody();
                  recovered = await geminiStreamOnce(
                    curStreamUrl,
                    curNonStreamUrl,
                    body,
                    signal,
                    onChunk,
                  );
                  agentActions.push(
                    needsLiveTool
                      ? "Google 검색 무료 한도 초과 → 무료 내장 조회(날씨·위키) 모드로 전환"
                      : "Google 검색 무료 한도 초과 → 일반 응답으로 자동 전환",
                  );
                } catch (e2) {
                  lastErr = e2;
                  if (needsLiveTool && (e2.status === 400 || e2.status === 429)) {
                    activeToolMode = "none";
                    try {
                      body = buildBody();
                      recovered = await geminiStreamOnce(
                        curStreamUrl,
                        curNonStreamUrl,
                        body,
                        signal,
                        onChunk,
                      );
                      agentActions.push(
                        "Google 검색 무료 한도 초과 → 일반 응답으로 자동 전환",
                      );
                    } catch (e2b) {
                      lastErr = e2b;
                    }
                  }
                }
              }
              if (!recovered && (lastErr.status === 429 || lastErr.status === 503)) {
                for (const altModel of fallbackModels.slice(0, 2)) {
                  switchActiveModel(altModel);
                  try {
                    body = buildBody();
                    recovered = await geminiStreamOnce(
                      curStreamUrl,
                      curNonStreamUrl,
                      body,
                      signal,
                      onChunk,
                    );
                    agentActions.push(
                      lastErr.status === 503
                        ? `${model} 일시 과부하(503) → ${altModel}로 자동 전환`
                        : `${model} 할당량 초과 → ${altModel}로 자동 전환`,
                    );
                    break;
                  } catch (e3) {
                    lastErr = e3;
                    if (e3.status !== 429 && e3.status !== 503 && e3.status !== 404) break;
                  }
                }
              }
              if (recovered) {
                turn = recovered;
                onMeta({
                  sources: Array.from(allSources.values()),
                  agentActions,
                });
              } else {
                throw lastErr;
              }
            } else {
              throw err;
            }
          }

          turn.sources.forEach((s) => allSources.set(s.uri, s));
          const fr = String(turn.finishReason || "").toUpperCase();
          if (fr === "MAX_TOKENS") {
            agentActions.push(
              "응답 최대 길이(MAX_TOKENS) 도달 — '계속'이라고 입력하면 이어서 답변합니다",
            );
            onMeta({ sources: Array.from(allSources.values()), agentActions });
          } else if (
            fr &&
            fr !== "STOP" &&
            !turn.functionCalls.length
          ) {
            agentActions.push(
              `응답이 중간에 종료됨 (${fr}) — 질문을 나누거나 다시 시도해 보세요`,
            );
            onMeta({ sources: Array.from(allSources.values()), agentActions });
          } else if (!fr && !turn.functionCalls.length) {
            agentActions.push(
              "스트림 연결이 중간에 종료되어 답변이 일부 잘렸을 수 있습니다 — '계속'이라고 입력하면 이어서 답변합니다",
            );
            onMeta({ sources: Array.from(allSources.values()), agentActions });
          } else if (turn.sources.length) {
            onMeta({ sources: Array.from(allSources.values()), agentActions });
          }

          if (!turn.functionCalls.length) break;

          // Preserve full model parts (including thoughtSignature for Gemini 2.5/3.x thinking models)
          contents.push({
            role: "model",
            parts: turn.modelParts.length
              ? turn.modelParts
              : turn.functionCalls.map((fc) => ({ functionCall: fc })),
          });
          const responseParts = [];
          onMeta({ stage: "도구 실행 및 결과 정리 중..." });
          for (const fc of turn.functionCalls) {
            const result = await executeAgentToolAsync(fc.name, fc.args || {});
            if (result.summary) agentActions.push(result.summary);
            const fnResp = {
              name: fc.name,
              response: result,
            };
            if (fc.id) fnResp.id = fc.id;
            responseParts.push({ functionResponse: fnResp });
          }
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

        const streamState = {
          text: "",
          sources: [],
          agentActions: [],
          stage:
            providerEl.value === "gemini" && prefs.geminiSearch
              ? "응답 및 웹 검색 준비 중..."
              : "응답 생각하는 중...",
        };
        renderFeed(streamState);

        let userScrolledUp = false;
        const onFeedScroll = () => {
          const gap =
            feedEl.scrollHeight - feedEl.scrollTop - feedEl.clientHeight;
          userScrolledUp = gap > 48;
        };
        feedEl.addEventListener("scroll", onFeedScroll, { passive: true });

        const roleObj =
          ROLE_PRESETS.find((r) => r.id === prefs.role) || ROLE_PRESETS[0];
        activeAbort = new AbortController();
        sendBtn.classList.add("hidden");
        stopBtn.classList.remove("hidden");
        setStatus("warn", "응답 생성 중...");

        const paintStreamBubble = (done = false) => {
          const bubble = root.querySelector("#ai-stream-bubble");
          if (!bubble) return;
          const hasText = Boolean(streamState.text);
          const stageHtml = !hasText
            ? `<div class="ai-stream-stage"><span class="u-loader-dots" aria-hidden="true"><span></span><span></span><span></span></span><span>${App.escapeHtml(streamState.stage || "응답 생각하는 중...")}</span></div>`
            : "";
          const bodyHtml = hasText
            ? `<div class="${done ? "" : "ai-stream-active"}">${renderMarkdownSafe(streamState.text)}</div>`
            : stageHtml;
          bubble.innerHTML = `${renderAgentActionsHtml(streamState.agentActions)}${bodyHtml}${renderSourcesHtml(streamState.sources)}`;
          if (!userScrolledUp) {
            feedEl.scrollTop = feedEl.scrollHeight;
          }
        };

        let firstTokenSeen = false;
        const streamer = createSmoothStreamer({
          onUpdate(displayed, done) {
            streamState.text = displayed;
            if (!firstTokenSeen && displayed) {
              firstTokenSeen = true;
              setStatus("warn", "답변 스트리밍 중...");
            }
            paintStreamBubble(done);
          },
        });
        const onChunk = (piece) => {
          streamer.push(piece);
        };
        const onMeta = (meta) => {
          if (meta.sources) streamState.sources = meta.sources;
          if (meta.agentActions) streamState.agentActions = meta.agentActions;
          if (meta.stage) streamState.stage = meta.stage;
          paintStreamBubble(false);
        };
        const prevStopHandler = stopBtn.onclick;
        stopBtn.onclick = () => {
          streamer.abort();
          if (activeAbort) activeAbort.abort();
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
          await streamer.finish();
          const finalText = streamer.getFullText() || streamState.text;
          msgs.push({
            id: `a_${Date.now()}`,
            role: "assistant",
            content: finalText || "(응답 내용이 비어 있습니다)",
            sources: meta.sources || streamState.sources || [],
            agentActions: meta.agentActions || streamState.agentActions || [],
          });
          saveMsgs(msgs);
          setStatus("ok", "완료");
        } catch (err) {
          const partialDisplayed = streamer.abort();
          if (err.name === "AbortError") {
            msgs.push({
              id: `a_${Date.now()}`,
              role: "assistant",
              content: partialDisplayed
                ? `${partialDisplayed}\n\n*(사용자가 응답 생성을 중단했습니다)*`
                : "*(응답 생성을 중단했습니다)*",
              sources: streamState.sources || [],
              agentActions: streamState.agentActions || [],
            });
            saveMsgs(msgs);
            setStatus("warn", "중단됨");
          } else {
            const isVisionErr = /image|vision|multimodal|inlineData/i.test(
              String(err.message || ""),
            );
            const isQuotaErr =
              err.status === 429 || /HTTP 429|quota/i.test(String(err.message));
            let errDisplay = err.message;
            let hint = "";
            if (isQuotaErr && providerEl.value === "gemini") {
              const parsed = parseGeminiError(429, err.rawBody || err.message);
              errDisplay = `Gemini API 할당량 초과 (HTTP 429)${parsed.retryDelay ? ` · ${parsed.retryDelay} 후 재시도 가능` : ""}`;
              hint = parsed.isZeroQuota
                ? "API 키는 정상이나, 현재 선택된 모델/프로젝트의 무료 등급 할당량이 `0`으로 설정되어 있습니다. Google AI Studio(aistudio.google.com)에서 무료 할당량이 있는 모델(`탐색` 버튼 확인)을 선택하거나, 로컬 Ollama로 전환해 보세요."
                : "API 키는 정상이나, Google AI Studio 무료 분당/일일 호출 한도(또는 Google 웹 검색 한도)에 도달했습니다. 잠시 후 다시 시도하거나 상단의 `Google 웹 검색`을 끄고 이용해 보세요.";
            } else if (isVisionErr) {
              hint =
                "선택한 모델이 이미지/PDF 입력을 지원하지 않을 수 있습니다. 비전 지원 모델(예: gemini-2.5-flash, gpt-4o-mini, gemma3, qwen2.5vl)을 선택해 주세요.";
            } else if (providerEl.value === "ollama") {
              hint =
                "로컬 Ollama가 실행 중인지(http://localhost:11434)와 CORS 설정(OLLAMA_ORIGINS=*)을 확인하거나, 상단에서 OpenAI/Gemini API로 전환해 보세요.";
            } else {
              hint =
                "엔드포인트 URL, 모델명(상단 '탐색' 버튼으로 확인 가능) 및 API 키가 유효한지 확인해 주세요.";
            }
            msgs.push({
              id: `a_${Date.now()}`,
              role: "assistant",
              isError: true,
              content: `**연결 오류**: ${errDisplay}\n\n${hint}`,
            });
            saveMsgs(msgs);
            setStatus("err", "오류");
          }
        } finally {
          feedEl.removeEventListener("scroll", onFeedScroll);
          stopBtn.onclick = prevStopHandler;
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
            inputEl.dispatchEvent(new Event("input", { bubbles: true }));
            inputEl.focus();
            UI.flashElement(composerWrap);
            if (opts.autoSend && !activeAbort) {
              setTimeout(() => {
                if (!activeAbort && inputEl.value.trim()) {
                  sendBtn?.click();
                }
              }, 80);
            }
          }
        },
      };

      applyProviderUi(prefs.provider || "ollama");
      renderFeed(null);
      if ((prefs.provider || "ollama") === "ollama") {
        discoverOllamaModels(true);
      }

      if (window.GoodEtcContextMenu && !root._aiCtxWired) {
        root._aiCtxWired = true;
        window.GoodEtcContextMenu.register({
          id: "ai-chat-bubble",
          priority: 75,
          selector: "#ai-feed .chat-msg[data-msg-idx]",
          build({ matchedEl }) {
            const idx = Number(matchedEl.dataset.msgIdx);
            const item = loadMsgs()[idx];
            if (!item) return null;
            const content = String(item.content || "");
            return {
              anchor: matchedEl.querySelector(".chat-bubble") || matchedEl,
              items: [
                {
                  icon: "copy",
                  label: "원문 복사",
                  run: async () => {
                    await App.copyText(content);
                    UI.showToast("메시지 원문을 복사했습니다.", "success");
                  },
                },
                {
                  icon: "fileText",
                  label: "마크다운 스튜디오로 보내기",
                  run: () =>
                    UI.sendToTool("markdown", {
                      content,
                      title: "ai-answer.md",
                      toast: "메시지를 마크다운 스튜디오로 보냈습니다.",
                    }),
                },
                {
                  icon: "stickyNote",
                  label: "홈 Memo에 새 메모로 저장",
                  run: () =>
                    window.GoodEtcContextMenu.appendToHomeMemo(
                      content,
                      `AI 메모 (${new Date().toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false })})`,
                    ),
                },
              ],
            };
          },
        });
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
    executeAgentToolAsync,
    fetchLiveWeather,
    resolveGeminiMaxOutputTokens,
    parseGeminiError,
    createSmoothStreamer,
  };
})();
