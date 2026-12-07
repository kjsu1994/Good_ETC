const fs = require("fs");
const path = require("path");

const rootDir = path.resolve(__dirname, "..");
const homePath = path.join(rootDir, "index.html");
const html = fs.readFileSync(homePath, "utf8");

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

// 1. Validate index.html zero-build & offline safety rules
assert(
  !/<script\s+[^>]*src="https?:\/\//i.test(html),
  "index.html must not contain blocking external CDN <script> tags.",
);
assert(
  !/<link\s+[^>]*href="https?:\/\//i.test(html),
  "index.html must not contain blocking external CDN <link> tags.",
);
assert(
  !/type="module"/i.test(html),
  "index.html must not use ES module scripts so file:// works cleanly.",
);
assert(
  !/\b(PIXI|gsap)\b/.test(html),
  "Stale PixiJS/GSAP references remain in index.html.",
);
assert(
  html.includes('GAME_ASSET_VERSION = "20260601storage"'),
  "index.html must keep GAME_ASSET_VERSION synced with game/rpg.js.",
);

// 2. Validate required App-Shell markup IDs
[
  "rail-scroll",
  "topbar-clock",
  "topbar-weather",
  "btn-open-cmd",
  "btn-theme-toggle",
  "btn-open-settings",
  "workspace-tabs",
  "app-stage",
  "home-stage",
  "bento-home",
  "tool-stage",
  "section-search",
  "section-todo",
  "section-memo",
  "quick-search-form",
  "fav-grid",
  "todo-list",
  "memo-textarea",
  "settings-drawer",
  "mobile-hub-sheet",
  "cmd-backdrop",
  "toast-host",
].forEach((id) =>
  assert(
    new RegExp(`\\bid="${id}"`).test(html),
    `Missing required shell element id in index.html: ${id}`,
  ),
);

// 3. Validate all CSS & JS modular assets exist and compile cleanly
const appCssFiles = [
  "app/styles/tokens.css",
  "app/styles/shell.css",
  "app/styles/widgets.css",
  "app/styles/tools.css",
  "app/styles/uiverse-kit.css",
];
appCssFiles.forEach((rel) => {
  const full = path.join(rootDir, rel);
  assert(fs.existsSync(full), `Missing stylesheet: ${rel}`);
  assert(
    html.includes(`href="${rel}"`),
    `index.html does not load stylesheet: ${rel}`,
  );
});

const appJsFiles = [
  "app/core/icons.js",
  "app/core/state.js",
  "app/core/ui.js",
  "app/core/context-menu.js",
  "app/widgets/dashboard.js",
  "app/tools/lan-center.js",
  "app/tools/game-launcher.js",
  "app/tools/screensaver.js",
  "app/tools/markdown.js",
  "app/tools/api-tester.js",
  "app/tools/data-studio.js",
  "app/tools/dev-tools.js",
  "app/tools/wpf-workbench.js",
  "app/tools/log-workbench.js",
  "app/tools/ollama-chat.js",
];

let combinedAppSource = "";
appJsFiles.forEach((rel) => {
  const full = path.join(rootDir, rel);
  assert(fs.existsSync(full), `Missing app module: ${rel}`);
  assert(
    html.includes(`src="${rel}"`),
    `index.html does not load module: ${rel}`,
  );
  const src = fs.readFileSync(full, "utf8");
  new Function(src);
  combinedAppSource += `\n${src}`;
});

// 4. Validate game runtime files
const storageSource = fs.readFileSync(
  path.join(rootDir, "game", "storage.js"),
  "utf8",
);
assert(
  !/\.open\(\s*["']GET["']\s*,\s*storageApi\s*,\s*false\s*\)/.test(
    storageSource,
  ),
  "game/storage.js must not use synchronous GET XHR.",
);

const commonSource = fs.readFileSync(
  path.join(rootDir, "game", "common.js"),
  "utf8",
);
new Function(commonSource);
assert(
  commonSource.includes("window.GoodEtcGame") &&
    commonSource.includes("buildGameWsUrl") &&
    commonSource.includes("buildGameShareUrl") &&
    commonSource.includes("detectEnvironment") &&
    commonSource.includes("GAME_CATALOG"),
  "game/common.js must export GoodEtcGame network and arcade helpers.",
);

for (const [fileName, marker] of [
  ["fx.js", "window.GoodEtcFx"],
  ["hud.js", "window.GoodEtcHud"],
  ["lobby.js", "arcade-lobby"],
]) {
  const src = fs.readFileSync(path.join(rootDir, "game", fileName), "utf8");
  new Function(src);
  assert(
    src.includes(marker),
    `game/${fileName} missing required marker: ${marker}`,
  );
}

// 5. Validate all 36 legacy STORAGE_KEYS are preserved
const stateSource = fs.readFileSync(
  path.join(rootDir, "app", "core", "state.js"),
  "utf8",
);
[
  "theme",
  "ui_prefs_v1",
  "ui_section_hidden_v1",
  "ui_custom_preset_v1",
  "collapsed_v5",
  "section_order_v5",
  "smart_todo_v5",
  "smart_memo_notes_v32",
  "smart_memo_active_v32",
  "ollama_chat_messages_v1",
  "markdown_viewer_draft_v1",
  "api_request_history_v1",
  "lan_socket_name_v1",
  "lan_socket_last_room_v1",
  "favorite_links_v1",
  "analysis_error_kb_v1",
  "analysis_log_input",
  "analysis_log_keyword",
  "analysis_pattern_keywords",
  "analysis_char_input",
  "analysis_hex_spec",
  "analysis_structured_input",
  "analysis_structured_search",
  "wpf_binding_input_v1",
  "wpf_resource_input_v1",
  "wpf_layout_columns_v1",
  "wpf_layout_rows_v1",
  "wpf_layout_width_v1",
  "wpf_layout_height_v1",
  "wpf_layout_auto_v1",
  "wpf_layout_dpi_v1",
  "wpf_project_input_v1",
  "wpf_snippet_class_v1",
  "wpf_snippet_style_v1",
  "wpf_snippet_properties_v1",
  "wpf_snippet_commands_v1",
  "analysis_log_",
  "analysis_pattern_",
  "analysis_timeline_",
].forEach((key) =>
  assert(
    stateSource.includes(`"${key}"`),
    `Missing legacy storage key in app/core/state.js: ${key}`,
  ),
);

// 6. Execute offline Markdown XSS safety suite against app/tools/markdown.js
const markdownSource = fs.readFileSync(
  path.join(rootDir, "app", "tools", "markdown.js"),
  "utf8",
);
const mockWindow = {
  GoodEtcApp: {
    escapeHtml: (value) =>
      String(value ?? "").replace(
        /[&<>"']/g,
        (ch) =>
          ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;",
          })[ch],
      ),
  },
  GoodEtcIcons: { svg: () => "" },
  GoodEtcUI: { registerTool: () => {} },
};
new Function("window", markdownSource)(mockWindow);
const { renderMarkdownOffline } = mockWindow.GoodEtcMarkdown || {};
assert(
  typeof renderMarkdownOffline === "function",
  "app/tools/markdown.js must export GoodEtcMarkdown.renderMarkdownOffline.",
);
const markdownFixture = renderMarkdownOffline(`# 제목

| 항목 | 상태 |
| --- | --- |
| 오프라인 | 완료 |

- [x] 작업 완료

<script>alert(1)</script>

[위험](javascript:alert(1))`);
assert(markdownFixture.includes("<h1>제목</h1>"), "Markdown heading failed.");
assert(markdownFixture.includes("<table>"), "Markdown table failed.");
assert(
  markdownFixture.includes('type="checkbox" disabled checked'),
  "Markdown task list failed.",
);
assert(
  markdownFixture.includes("&lt;script&gt;alert(1)&lt;/script&gt;"),
  "Markdown HTML escaping failed.",
);
assert(
  !markdownFixture.includes('href="javascript:'),
  "Unsafe Markdown URL allowed.",
);

// 7. Execute Studio Tools v4 unit tests (cURL, Data Studio, JWT/Cron/HEX, Log Top Errors, WPF XAML/MVVM)
const v4Win = {
  GoodEtcApp: {
    escapeHtml: mockWindow.GoodEtcApp.escapeHtml,
    normalizeUrl: (u) => (/^https?:\/\//i.test(u) ? u : `https://${u}`),
    encodeBase64Text: (s) => Buffer.from(String(s), "utf8").toString("base64"),
    decodeBase64Text: (s) => Buffer.from(String(s), "base64").toString("utf8"),
  },
  GoodEtcIcons: { svg: () => "" },
  GoodEtcUI: { registerTool: () => {}, registerToolAlias: () => {} },
};
for (const rel of [
  "app/tools/api-tester.js",
  "app/tools/data-studio.js",
  "app/tools/dev-tools.js",
  "app/tools/log-workbench.js",
  "app/tools/wpf-workbench.js",
]) {
  new Function("window", fs.readFileSync(path.join(rootDir, rel), "utf8"))(
    v4Win,
  );
}

// 7a. cURL parser
const parsedCurl = v4Win.GoodEtcApi.parseCurlCommand(
  `curl 'https://api.example.com/v1/users?page=2' -X POST -H 'Authorization: Bearer tok123' -H 'X-App: GoodETC' --data-raw '{"ok":true}'`,
);
assert(parsedCurl.method === "POST", "cURL method parse failed.");
assert(
  parsedCurl.url === "https://api.example.com/v1/users",
  "cURL URL parse failed.",
);
assert(parsedCurl.query === "page=2", "cURL query parse failed.");
assert(
  parsedCurl.authType === "bearer" && parsedCurl.bearer === "tok123",
  "cURL Bearer parse failed.",
);
assert(parsedCurl.headers["X-App"] === "GoodETC", "cURL header parse failed.");

// 7b. Data Studio (JSON -> C#, TS, CSV, sorted diff)
const csOut = v4Win.GoodEtcDataStudio.jsonToCSharp({
  user_id: 1,
  name: "Kim",
  tags: ["a"],
});
assert(
  csOut.includes("public class RootDto") &&
    csOut.includes('[JsonPropertyName("user_id")]') &&
    csOut.includes("public List<string> Tags"),
  "JSON to C# generator failed.",
);
const tsOut = v4Win.GoodEtcDataStudio.jsonToTypeScript({
  id: 1,
  active: true,
});
assert(
  tsOut.includes("export interface RootData") &&
    tsOut.includes("active: boolean;"),
  "JSON to TypeScript generator failed.",
);
const csvOut = v4Win.GoodEtcDataStudio.jsonToCsv([
  { a: 1, b: "x,y" },
  { a: 2, b: "z" },
]);
assert(csvOut.includes('"x,y"'), "JSON to CSV escaping failed.");

// 7c. Dev Toolkit (JWT, Cron, Checksums)
const b64u = (o) =>
  Buffer.from(JSON.stringify(o))
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
const jwtDec = v4Win.GoodEtcDevTools.decodeJwtToken(
  `${b64u({ alg: "HS256", typ: "JWT" })}.${b64u({ sub: "42", exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`,
);
assert(
  jwtDec.header.alg === "HS256" &&
    jwtDec.payload.sub === "42" &&
    !jwtDec.isExpired,
  "JWT decoder failed.",
);
const cronTxt = v4Win.GoodEtcDevTools.explainCronExpression("0 9 * * 1-5");
assert(
  cronTxt.includes("평일") && cronTxt.includes("9시"),
  "Cron explainer failed.",
);
const cronRuns = v4Win.GoodEtcDevTools.getNextCronRuns("*/15 * * * *", 5);
assert(cronRuns.length === 5, "Cron next runs generator failed.");
const csHex = v4Win.GoodEtcDevTools.computeChecksums([0xaa, 0x55, 0x01]);
assert(
  csHex.xor === "FE" && csHex.sum8 === "00",
  "HEX checksum calculation failed.",
);

// 7d. Log Top Errors grouping
const topErrs = v4Win.GoodEtcLogWorkbench.groupTopErrors([
  "2026-12-02 09:00:01 [ERROR] Timeout req=550e8400-e29b-41d4-a716-446655440000",
  "2026-12-02 09:00:05 [ERROR] Timeout req=6ba7b810-9dad-11d1-80b4-00c04fd430c8",
]);
assert(
  topErrs.length === 1 && topErrs[0].count === 2,
  "Log Top Errors deduplication failed.",
);

// 7e. WPF Grid XAML + MVVM Async/ObservableCollection
const gridXaml = v4Win.GoodEtcWpf.generateGridXaml("240, *", "56, *");
assert(
  gridXaml.includes('<ColumnDefinition Width="240" />') &&
    gridXaml.includes('<RowDefinition Height="56" />'),
  "WPF Grid XAML generator failed.",
);
const mvvmCode = v4Win.GoodEtcWpf.generateMvvmSnippet(
  "OrderVM",
  "toolkit",
  "ObservableCollection<string> Orders",
  "async Load",
);
assert(
  mvvmCode.includes("ObservableCollection<string> Orders { get; } = new();") &&
    mvvmCode.includes("private async Task LoadAsync()"),
  "WPF MVVM ObservableCollection/async generator failed.",
);

// 7f. AI Assistant Mini-Agent & Tool Routing
const memStore = new Map();
const aiWin = {
  GoodEtcApp: {
    escapeHtml: mockWindow.GoodEtcApp.escapeHtml,
    STORAGE_KEYS: {
      todos: "smart_todo_v5",
      memoNotes: "smart_memo_notes_v32",
      memoActive: "smart_memo_active_v32",
      ollamaMessages: "ollama_chat_messages_v1",
    },
    storage: {
      get: (k, d = "") => (memStore.has(k) ? memStore.get(k) : d),
      set: (k, v) => memStore.set(k, String(v)),
      getJson: (k, d = null) =>
        memStore.has(k) ? JSON.parse(memStore.get(k)) : d,
      setJson: (k, v) => memStore.set(k, JSON.stringify(v)),
    },
  },
  GoodEtcIcons: { svg: () => "" },
  GoodEtcUI: {
    registerTool: () => {},
    registerToolAlias: () => {},
    openTool: () => {},
  },
};
new Function(
  "window",
  fs.readFileSync(path.join(rootDir, "app/tools/ollama-chat.js"), "utf8"),
)(aiWin);
assert(
  aiWin.GoodEtcAi.shouldPreferAgentTool("내일 회의 할 일에 추가해줘") ===
    true &&
    aiWin.GoodEtcAi.shouldPreferAgentTool("오늘 세종 날씨 어때?") === true &&
    aiWin.GoodEtcAi.shouldPreferAgentTool("오늘 코스피 지수 알려줘") === false,
  "AI Gemini tool routing failed.",
);
const errParsed = aiWin.GoodEtcAi.parseGeminiError(
  429,
  JSON.stringify({
    error: {
      code: 429,
      message: "You exceeded your current quota, limit: 0, please retry in 28s",
      details: [{ retryDelay: "28s" }],
    },
  }),
);
assert(
  errParsed.isZeroQuota === true && errParsed.retryDelay === "28s",
  "Gemini 429 error parser failed.",
);

// 7g. Global Context Menu Engine v2 (Smart Content Sniffing 10 types & Viewport Clamping)
const ctxWin = {
  GoodEtcApp: Object.assign({}, mockWindow.GoodEtcApp, {
    decodeBase64Text: (s) => Buffer.from(String(s), "base64").toString("utf8"),
  }),
  GoodEtcIcons: { svg: () => "" },
  GoodEtcUI: {},
  GoodEtcDevTools: v4Win.GoodEtcDevTools,
};
new Function(
  "window",
  fs.readFileSync(path.join(rootDir, "app/core/context-menu.js"), "utf8"),
)(ctxWin);
const Ctx = ctxWin.GoodEtcContextMenu;
assert(
  Ctx.sniffSelection("#8b5cf6")?.kind === "color" &&
    Ctx.sniffSelection("rgb(16, 185, 129)")?.value === "#10b981",
  "ContextMenu Color sniffer failed.",
);
assert(
  Ctx.sniffSelection("curl -X GET https://api.example.com/health")?.kind ===
    "curl",
  "ContextMenu cURL sniffer failed.",
);
assert(
  Ctx.sniffSelection("eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sig")?.kind ===
    "jwt",
  "ContextMenu JWT sniffer failed.",
);
assert(
  Ctx.sniffSelection('{"ok":true}')?.kind === "json",
  "ContextMenu JSON sniffer failed.",
);
assert(
  Ctx.sniffSelection("0 9 * * 1-5")?.kind === "cron",
  "ContextMenu Cron sniffer failed.",
);
assert(
  Ctx.sniffSelection("1735689600")?.kind === "timestamp",
  "ContextMenu Timestamp sniffer failed.",
);
assert(
  Ctx.sniffSelection("https://github.com/kjsu1994/Good_ETC")?.kind === "url",
  "ContextMenu URL sniffer failed.",
);
assert(
  Ctx.sniffSelection("192.168.0.10")?.kind === "ipv4",
  "ContextMenu IPv4 sniffer failed.",
);
assert(
  Ctx.sniffSelection("AA 55 01 00 04")?.kind === "hexBytes",
  "ContextMenu HEX bytes sniffer failed.",
);
assert(
  Ctx.sniffSelection(Buffer.from("Hello GoodETC").toString("base64"))?.kind ===
    "base64",
  "ContextMenu Base64 sniffer failed.",
);
const clamped = Ctx.clampPosition(1420, 880, 240, 220, 1440, 900);
assert(
  clamped.left + 240 <= 1440 &&
    clamped.top + 220 <= 900 &&
    clamped.origin === "right bottom",
  "ContextMenu viewport clamping failed.",
);
const addRes = aiWin.GoodEtcAi.executeAgentTool("add_todo", {
  text: "배포 점검",
  priority: "high",
  due: "2026-12-08",
});
assert(addRes.ok === true, "AI add_todo tool failed.");
const listRes = aiWin.GoodEtcAi.executeAgentTool("list_todos", {
  filter: "active",
});
assert(
  listRes.ok && listRes.total === 1 && listRes.items[0].text === "배포 점검",
  "AI list_todos tool failed.",
);
const doneRes = aiWin.GoodEtcAi.executeAgentTool("complete_todo", {
  keyword: "배포",
});
assert(doneRes.ok === true, "AI complete_todo tool failed.");
const memoRes = aiWin.GoodEtcAi.executeAgentTool("create_memo", {
  title: "릴리즈 노트",
  content: "Gemini 웹검색 추가",
});
assert(memoRes.ok === true, "AI create_memo tool failed.");
const searchRes = aiWin.GoodEtcAi.executeAgentTool("search_memos", {
  query: "웹검색",
});
assert(
  searchRes.ok && searchRes.notes.length === 1,
  "AI search_memos tool failed.",
);

// 7h. Zero-Conf Ethernet LAN Mesh & Cloud Auto-Connect helpers (real state.js VM)
const stateStore = new Map();
const stateWin = {
  location: {
    protocol: "http:",
    hostname: "127.0.0.1",
    port: "7000",
    origin: "http://127.0.0.1:7000",
    href: "http://127.0.0.1:7000/index.html",
    search: "",
  },
  localStorage: {
    getItem: (k) => (stateStore.has(k) ? stateStore.get(k) : null),
    setItem: (k, v) => stateStore.set(k, String(v)),
    removeItem: (k) => stateStore.delete(k),
  },
  addEventListener: () => {},
  dispatchEvent: () => {},
  matchMedia: () => ({ matches: false }),
};
const stateDoc = {
  documentElement: {
    setAttribute: () => {},
    style: { setProperty: () => {} },
  },
  body: { classList: { toggle: () => {} } },
};
new Function("window", "document", "localStorage", "CustomEvent", stateSource)(
  stateWin,
  stateDoc,
  stateWin.localStorage,
  function CustomEvent(type, init) {
    this.type = type;
    this.detail = init?.detail;
  },
);
assert(
  stateWin.GoodEtcApp.isPrivateLanHost("169.254.12.34") === true &&
    stateWin.GoodEtcApp.isPrivateLanHost("192.168.0.14") === true &&
    stateWin.GoodEtcApp.isPrivateLanHost("10.0.1.5") === true &&
    stateWin.GoodEtcApp.isPrivateLanHost("good-etc-hub.onrender.com") === false,
  "isPrivateLanHost APIPA/RFC1918/Cloud classification failed.",
);
assert(
  stateWin.GoodEtcApp.getCloudHubHost() === "good-etc-hub.onrender.com",
  "Default cloud hub host mismatch.",
);
assert(
  stateWin.GoodEtcApp.getLanAutoConnect() === true,
  "Default lanAutoConnect should be true.",
);
stateWin.GoodEtcApp.setLanAutoConnect(false);
assert(
  stateWin.GoodEtcApp.getLanAutoConnect() === false,
  "setLanAutoConnect(false) failed.",
);
stateWin.GoodEtcApp.setLanAutoConnect(true);
const activeSaved = stateWin.GoodEtcApp.setActiveLanHub({
  host: "192.168.0.14",
  port: "7000",
  hostName: "DEV-PC-A",
  isSecure: false,
  connected: true,
  source: "ethernet-auto",
});
assert(
  activeSaved &&
    activeSaved.wsOrigin === "ws://192.168.0.14:7000" &&
    stateWin.GoodEtcApp.getActiveLanHub().hostName === "DEV-PC-A",
  "setActiveLanHub/getActiveLanHub failed.",
);
const fwBat = stateWin.GoodEtcApp.buildFirewallBatScript(
  "7000",
  "GoodETC_LAN",
  "",
  "47000",
  "8085",
);
assert(
  fwBat.includes("protocol=TCP localport=7000") &&
    fwBat.includes("protocol=TCP localport=8085") &&
    fwBat.includes("protocol=UDP localport=47000") &&
    fwBat.includes("portproxy add v4tov4"),
  "buildFirewallBatScript must include TCP 7000, TCP 8085, UDP 47000, and auto-IP 8085 portproxy.",
);

// 7i. Papertrails 3D Screensaver bundle & prefs
assert(
  fs.existsSync(
    path.join(rootDir, "screensaver", "papertrails", "index.html"),
  ) &&
    fs.existsSync(path.join(rootDir, "screensaver", "papertrails", "LICENSE")),
  "Papertrails screensaver static build or MIT LICENSE missing.",
);
const ssPrefs = stateWin.GoodEtcApp.getScreensaverPrefs();
assert(
  ssPrefs.autoWalk === true && ssPrefs.showClock === true,
  "Default screensaverPrefs mismatch.",
);
stateWin.GoodEtcApp.setScreensaverPrefs({
  scene: "boilerRoom",
  night: true,
  idleMinutes: 5,
});
assert(
  stateWin.GoodEtcApp.getScreensaverPrefs().scene === "boilerRoom" &&
    stateWin.GoodEtcApp.getScreensaverPrefs().night === true &&
    stateWin.GoodEtcApp.getScreensaverPrefs().idleMinutes === 5,
  "setScreensaverPrefs failed.",
);
assert(
  fs.existsSync(
    path.join(rootDir, "screensaver", "boiler-room", "index.html"),
  ) &&
    fs.existsSync(path.join(rootDir, "screensaver", "boiler-room", "LICENSE")),
  "Missing Boiler Room screensaver static build or MIT LICENSE.",
);

// 8. Verify key runtime & environment-guide markers exist across app modules
[
  "detectAppEnvironment",
  "parseNetworkEndpoint",
  "goodetc:storage-synced",
  "goodetc:lan-hub-changed",
  "ensureAutoConnect",
  "refreshLanPeers",
  "scanEthernetSubnet",
  "env-guide-grid",
  "cloudflared tunnel",
  "apiDirectRequest",
  "apiProxyRequest",
  "apiHistorySafeHeaders",
  "showToast",
  "showConfirm",
  "showPrompt",
  "sendToTool",
  "registerToolAlias",
  "ensureMarkdownLibs",
].forEach((marker) =>
  assert(
    combinedAppSource.includes(marker),
    `Missing required app feature marker: ${marker}`,
  ),
);

console.log("index.html and modular app/ validation passed");
