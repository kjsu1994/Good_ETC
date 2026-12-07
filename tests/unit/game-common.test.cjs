const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..", "..");

function loadGameCommon(urlStr = "http://192.168.1.72:8085/game/index.html") {
  const url = new URL(urlStr);
  const sandbox = {
    console,
    URL,
    URLSearchParams,
    location: {
      href: url.href,
      protocol: url.protocol,
      hostname: url.hostname,
      host: url.host,
      port: url.port,
      pathname: url.pathname,
      search: url.search,
      origin: url.origin,
    },
    document: {
      createElement: () => ({}),
      getElementById: () => null,
    },
    localStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const src = fs.readFileSync(path.join(ROOT, "game", "common.js"), "utf8");
  vm.runInContext(src, sandbox, { filename: "game/common.js" });
  return sandbox.GoodEtcGame;
}

test("GAME_CATALOG defines all 8 playable games", () => {
  const Game = loadGameCommon();
  assert.ok(Array.isArray(Game.GAME_CATALOG));
  assert.equal(Game.GAME_CATALOG.length, 8);
  const ids = Game.GAME_CATALOG.map((g) => g.id);
  for (const required of [
    "arena",
    "fortress",
    "defense",
    "kart",
    "bomb",
    "snake",
    "coin",
    "rpg",
  ]) {
    assert.ok(ids.includes(required), `Missing game id: ${required}`);
  }
});

test("buildGameWsUrl builds ws:// for LAN hosts and wss:// for HTTPS cloud hosts", () => {
  const lanGame = loadGameCommon("http://192.168.1.72:8085/game/index.html");
  assert.equal(
    lanGame.buildGameWsUrl(
      new URLSearchParams({ host: "192.168.1.72", port: "7000" }),
      "/ws",
    ),
    "ws://192.168.1.72:7000/ws",
  );
  assert.equal(
    lanGame.buildGameWsUrl(
      new URLSearchParams({ server: "https://good-etc-hub.onrender.com" }),
      "/hub",
    ),
    "wss://good-etc-hub.onrender.com/hub",
  );

  const pagesGame = loadGameCommon(
    "https://kjsu1994.github.io/Good_ETC/game/index.html",
  );
  assert.equal(
    pagesGame.buildGameWsUrl(new URLSearchParams(), "/fortress"),
    "wss://good-etc-hub.onrender.com/fortress",
  );
});

test("detectEnvironment distinguishes LAN HTTP and GitHub Pages HTTPS", () => {
  const lanEnv = loadGameCommon(
    "http://192.168.1.72:8085/game/index.html",
  ).detectEnvironment();
  assert.equal(lanEnv.isHttps, false);

  const httpsEnv = loadGameCommon(
    "https://kjsu1994.github.io/Good_ETC/game/index.html",
  ).detectEnvironment();
  assert.equal(httpsEnv.isHttps, true);
});
