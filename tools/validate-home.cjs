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
  "app/widgets/dashboard.js",
  "app/tools/lan-center.js",
  "app/tools/game-launcher.js",
  "app/tools/markdown.js",
  "app/tools/api-tester.js",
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

// 7. Verify key runtime & environment-guide markers exist across app modules
[
  "detectAppEnvironment",
  "parseNetworkEndpoint",
  "goodetc:storage-synced",
  "env-guide-grid",
  "cloudflared tunnel",
  "apiDirectRequest",
  "apiProxyRequest",
  "apiHistorySafeHeaders",
  "showToast",
  "showConfirm",
  "showPrompt",
  "ensureMarkdownLibs",
].forEach((marker) =>
  assert(
    combinedAppSource.includes(marker),
    `Missing required app feature marker: ${marker}`,
  ),
);

console.log("index.html and modular app/ validation passed");
