const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..", "..");

function createStorageMock() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(String(k)) ? store.get(String(k)) : null),
    setItem: (k, v) => store.set(String(k), String(v)),
    removeItem: (k) => store.delete(String(k)),
    clear: () => store.clear(),
  };
}

function loadAiSandbox() {
  const localStorage = createStorageMock();
  const sessionStorage = createStorageMock();
  const events = [];
  const openedTools = [];

  const sandbox = {
    console,
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    btoa: (str) => Buffer.from(str, "binary").toString("base64"),
    atob: (b64) => Buffer.from(b64, "base64").toString("binary"),
    localStorage,
    sessionStorage,
    setTimeout,
    clearTimeout,
    CustomEvent: class CustomEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
      }
    },
    document: {
      documentElement: {
        setAttribute: () => {},
        getAttribute: () => "dark",
        style: { setProperty: () => {} },
      },
      body: { classList: { toggle: () => {}, contains: () => false } },
    },
    location: {
      href: "http://localhost:8085/index.html",
      protocol: "http:",
      hostname: "localhost",
      port: "8085",
      search: "",
      origin: "http://localhost:8085",
    },
    matchMedia: () => ({ matches: false }),
    addEventListener: () => {},
    dispatchEvent: (ev) => events.push(ev),
    GoodEtcIcons: { svg: () => "" },
    GoodEtcUI: {
      registerTool: () => {},
      registerToolAlias: () => {},
      openTool: (id) => openedTools.push(id),
      showToast: () => {},
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  for (const rel of ["app/core/state.js", "app/tools/ollama-chat.js"]) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    vm.runInContext(src, sandbox, { filename: rel });
  }
  return {
    Ai: sandbox.GoodEtcAi,
    App: sandbox.GoodEtcApp,
    events,
    openedTools,
  };
}

test("createSmoothStreamer drains large burst/fallback text smoothly across frames", async () => {
  const { Ai } = loadAiSandbox();
  const frames = [];
  const updates = [];
  const streamer = Ai.createSmoothStreamer({
    reducedMotion: false,
    scheduleFrame: (fn) => {
      frames.push(fn);
      return frames.length;
    },
    cancelFrame: () => {},
    onUpdate: (displayed) => updates.push(displayed),
  });

  const payload =
    "안녕하세요! 폴백 응답이 한꺼번에 도착해도 프레임마다 부드럽게 스트리밍 출력됩니다.";
  streamer.push(payload);
  const donePromise = streamer.finish();

  while (frames.length) {
    const fn = frames.shift();
    fn();
  }

  const final = await donePromise;
  assert.equal(final, payload);
  assert.ok(
    updates.length >= 4,
    `Expected smooth multi-frame drain, got ${updates.length} updates`,
  );
  assert.ok(updates[0].length < payload.length);
});

test("createSmoothStreamer abort() halts draining and preserves shown prefix", () => {
  const { Ai } = loadAiSandbox();
  const frames = [];
  let cancelled = 0;
  const streamer = Ai.createSmoothStreamer({
    reducedMotion: false,
    scheduleFrame: (fn) => {
      frames.push(fn);
      return frames.length;
    },
    cancelFrame: () => {
      cancelled += 1;
    },
    onUpdate: () => {},
  });

  streamer.push(
    "긴 답변 테스트 문자열입니다. 중단 버튼을 누르면 즉시 멈춰야 합니다.",
  );
  // Advance 2 frames only
  frames.shift()();
  frames.shift()();
  const shown = streamer.abort();
  assert.ok(shown.length > 0 && shown.length < 20);
  assert.equal(cancelled, 1);
  assert.equal(streamer.getDisplayed(), shown);
});

test("createSmoothStreamer flushes immediately when reducedMotion is enabled", async () => {
  const { Ai } = loadAiSandbox();
  const updates = [];
  const streamer = Ai.createSmoothStreamer({
    reducedMotion: true,
    onUpdate: (displayed) => updates.push(displayed),
  });
  streamer.push("즉시 표시");
  const final = await streamer.finish();
  assert.equal(final, "즉시 표시");
  assert.equal(updates[0], "즉시 표시");
});

test("parseGeminiError extracts retryDelay and zero-quota status cleanly", () => {
  const { Ai } = loadAiSandbox();
  const parsed = Ai.parseGeminiError(
    429,
    JSON.stringify({
      error: {
        message: "Quota exceeded for metric, limit: 0, retry in 28s",
        details: [{ retryDelay: "28s" }],
      },
    }),
  );
  assert.equal(parsed.isZeroQuota, true);
  assert.equal(parsed.retryDelay, "28s");
});

test("shouldPreferAgentTool routes dashboard commands vs normal questions", () => {
  const { Ai } = loadAiSandbox();
  assert.equal(
    Ai.shouldPreferAgentTool("내일 10시 회의 할 일에 추가해줘"),
    true,
  );
  assert.equal(
    Ai.shouldPreferAgentTool("메모에 배포 체크리스트 저장해줘"),
    true,
  );
  assert.equal(
    Ai.shouldPreferAgentTool("JavaScript 클로저 개념 알려줘"),
    false,
  );
});

test("executeAgentTool adds/lists todos and creates/searches memos", () => {
  const { Ai, openedTools } = loadAiSandbox();
  const addRes = Ai.executeAgentTool("add_todo", {
    text: "단위 테스트 통과 확인",
    priority: "urgent",
  });
  assert.equal(addRes.ok, true);

  const listRes = Ai.executeAgentTool("list_todos", { filter: "active" });
  assert.equal(listRes.ok, true);
  assert.equal(listRes.items.length, 1);
  assert.equal(listRes.items[0].text, "단위 테스트 통과 확인");

  const memoRes = Ai.executeAgentTool("create_memo", {
    title: "릴리즈 노트",
    content: "v4.3.0 스무스 스트리밍 적용",
  });
  assert.equal(memoRes.ok, true);

  const searchRes = Ai.executeAgentTool("search_memos", { query: "스트리밍" });
  assert.equal(searchRes.ok, true);
  assert.equal(searchRes.notes.length, 1);

  const openRes = Ai.executeAgentTool("open_workbench", { toolId: "api" });
  assert.equal(openRes.ok, true);
  assert.equal(openRes.opened, "api");
});

test("resolveGeminiMaxOutputTokens allocates 65536 for Gemini 2.5/3.x+ thinking models", () => {
  const { Ai } = loadAiSandbox();
  assert.equal(Ai.resolveGeminiMaxOutputTokens("gemini-2.5-flash"), 65536);
  assert.equal(Ai.resolveGeminiMaxOutputTokens("gemini-3.5-flash-lite"), 65536);
  assert.equal(Ai.resolveGeminiMaxOutputTokens("gemini-2.0-flash"), 8192);
});
