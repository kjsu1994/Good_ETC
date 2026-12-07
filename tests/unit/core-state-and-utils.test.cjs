const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..", "..");

function createStorageMock() {
  const store = new Map();
  return {
    get length() {
      return store.size;
    },
    key(i) {
      return Array.from(store.keys())[i] ?? null;
    },
    getItem(k) {
      return store.has(String(k)) ? store.get(String(k)) : null;
    },
    setItem(k, v) {
      store.set(String(k), String(v));
    },
    removeItem(k) {
      store.delete(String(k));
    },
    clear() {
      store.clear();
    },
  };
}

function loadStateSandbox(urlStr = "http://localhost:8085/index.html") {
  const localStorage = createStorageMock();
  const sessionStorage = createStorageMock();
  const styleProps = new Map();
  const docAttrs = new Map();
  const bodyClasses = new Set();
  const listeners = new Map();

  const url = new URL(urlStr);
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
    CustomEvent: class CustomEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
      }
    },
    document: {
      documentElement: {
        setAttribute: (k, v) => docAttrs.set(k, String(v)),
        getAttribute: (k) => docAttrs.get(k) ?? null,
        style: {
          setProperty: (k, v) => styleProps.set(k, String(v)),
          getPropertyValue: (k) => styleProps.get(k) || "",
        },
      },
      body: {
        classList: {
          toggle: (c, force) => {
            if (force) bodyClasses.add(c);
            else bodyClasses.delete(c);
          },
          contains: (c) => bodyClasses.has(c),
        },
      },
    },
    location: {
      href: url.href,
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port,
      search: url.search,
      origin: url.origin,
    },
    matchMedia: () => ({ matches: false }),
    addEventListener: (ev, fn) => {
      if (!listeners.has(ev)) listeners.set(ev, []);
      listeners.get(ev).push(fn);
    },
    dispatchEvent: (ev) => {
      (listeners.get(ev.type) || []).forEach((fn) => fn(ev));
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const code = fs.readFileSync(
    path.join(ROOT, "app", "core", "state.js"),
    "utf8",
  );
  vm.runInContext(code, sandbox, { filename: "app/core/state.js" });
  return { sandbox, App: sandbox.GoodEtcApp, localStorage, styleProps };
}

test("normalizeUrl adds https:// and blocks javascript: URLs", () => {
  const { App } = loadStateSandbox();
  assert.equal(App.normalizeUrl("example.com"), "https://example.com");
  assert.equal(
    App.normalizeUrl("http://192.168.1.10:8085"),
    "http://192.168.1.10:8085",
  );
  assert.equal(App.normalizeUrl("javascript:alert(1)"), "");
  assert.equal(App.normalizeUrl("  "), "");
});

test("escapeHtml escapes special HTML characters", () => {
  const { App } = loadStateSandbox();
  assert.equal(
    App.escapeHtml("<script>\"a\" & 'b'</script>"),
    "&lt;script&gt;&quot;a&quot; &amp; &#39;b&#39;&lt;/script&gt;",
  );
});

test("Base64 UTF-8 encode/decode handles Korean text losslessly", () => {
  const { App } = loadStateSandbox();
  const sample = "Good ETC 스튜디오 2026 🚀";
  const encoded = App.encodeBase64Text(sample);
  assert.equal(App.decodeBase64Text(encoded), sample);
});

test("screensaver preferences default to low quality and persist updates", () => {
  const { App } = loadStateSandbox();
  const init = App.getScreensaverPrefs();
  assert.equal(init.quality, "low");
  assert.equal(init.autoWalk, true);
  assert.equal(init.mute, true);

  const updated = App.setScreensaverPrefs({ night: true, idleMinutes: 5 });
  assert.equal(updated.night, true);
  assert.equal(updated.idleMinutes, 5);
  assert.equal(App.getScreensaverPrefs().night, true);
});

test("default cloud hub host falls back to official Render hub and supports overrides", () => {
  const { App } = loadStateSandbox();
  assert.equal(App.getCloudHubHost(), "good-etc-hub.onrender.com");
  App.setCloudHubHost("https://custom-hub.example.com/");
  assert.equal(App.getCloudHubHost(), "custom-hub.example.com");
});

test("backup export and import round-trips user data cleanly", () => {
  const { App } = loadStateSandbox();
  App.storage.setJson(App.STORAGE_KEYS.todos, [
    { id: "1", text: "단위 테스트 작성", completed: false, priority: "high" },
  ]);
  const payload = App.exportBackupPayload();
  assert.equal(payload.version, 3);
  assert.ok(payload.data && typeof payload.data === "object");

  App.storage.remove(App.STORAGE_KEYS.todos);
  assert.deepEqual(App.storage.getJson(App.STORAGE_KEYS.todos, []), []);

  const restored = App.importBackupPayload(payload);
  assert.ok(restored >= 1);
  const todos = App.storage.getJson(App.STORAGE_KEYS.todos, []);
  assert.equal(todos.length, 1);
  assert.equal(todos[0].text, "단위 테스트 작성");
});
