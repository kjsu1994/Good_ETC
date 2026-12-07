const { spawnSync } = require("child_process");
const path = require("path");

const rootDir = path.resolve(__dirname, "..");
const spawnCwd =
  process.platform === "win32"
    ? process.env.SystemRoot || process.env.TEMP || process.cwd()
    : rootDir;
const mode = process.argv[2] || "--check";
const files = [
  "index.html",
  "README.md",
  "tools/validate-home.cjs",
  "tools/prettier.cjs",
  "package.json",
  "app/styles/tokens.css",
  "app/styles/shell.css",
  "app/styles/widgets.css",
  "app/styles/tools.css",
  "app/styles/uiverse-kit.css",
  "app/core/icons.js",
  "app/core/state.js",
  "app/core/ui.js",
  "app/core/context-menu.js",
  "app/widgets/dashboard.js",
  "app/tools/dev-tools.js",
  "app/tools/markdown.js",
  "app/tools/api-tester.js",
  "app/tools/data-studio.js",
  "app/tools/wpf-workbench.js",
  "app/tools/log-workbench.js",
  "app/tools/lan-center.js",
  "app/tools/game-launcher.js",
  "app/tools/screensaver.js",
  "app/tools/ollama-chat.js",
  "game/README.md",
  "game/index.html",
  "game/style.css",
  "game/storage.js",
  "game/common.js",
  "game/fx.js",
  "game/hud.js",
  "game/lobby.js",
  "game/game.js",
  "game/fortress.js",
  "game/defense.js",
  "game/party.js",
  "game/rpg.js",
  "pylauncher/README.md",
  "tests/unit/core-state-and-utils.test.cjs",
  "tests/unit/ai-assistant.test.cjs",
  "tests/unit/game-common.test.cjs",
  "tests/integration/server-http.test.cjs",
  "tests/integration/hub-file-transfer.test.cjs",
].map((file) => path.join(rootDir, file));

const result = spawnSync("npx", ["--yes", "prettier@3.6.2", mode, ...files], {
  cwd: spawnCwd,
  shell: process.platform === "win32",
  stdio: "inherit",
});

process.exit(result.status ?? 1);
