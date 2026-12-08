const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..", "..");

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
    srv.on("error", reject);
  });
}

function resolvePythonCmd() {
  return process.platform === "win32"
    ? { bin: "py", args: ["-3", "-u"] }
    : { bin: "python3", args: ["-u"] };
}

test("game/server.py HTTP static serving, MIME types, Cache-Control, LAN info & Storage API", async (t) => {
  const port = await findFreePort();
  const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "goodetc_test_"));
  const py = resolvePythonCmd();
  const proc = spawn(
    py.bin,
    [
      ...py.args,
      path.join(ROOT, "game", "server.py"),
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
    ],
    {
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        DISABLE_LAN_DISCOVERY: "1",
        APPDATA: tempDataDir,
        XDG_DATA_HOME: tempDataDir,
      },
    },
  );

  t.after(() => {
    proc.kill();
    try {
      fs.rmSync(tempDataDir, { recursive: true, force: true });
    } catch (_err) {
      // ignore cleanup lock on Windows
    }
  });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("game/server.py failed to start within 10s")),
      10000,
    );
    proc.stdout.on("data", (chunk) => {
      if (chunk.toString().includes("listening")) {
        clearTimeout(timer);
        resolve();
      }
    });
    proc.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`game/server.py exited early with code ${code}`));
    });
  });

  const base = `http://127.0.0.1:${port}`;

  await t.test(
    "serves index.html and uiverse-kit.css with proper MIME types",
    async () => {
      const htmlRes = await fetch(`${base}/index.html`);
      assert.equal(htmlRes.status, 200);
      assert.match(htmlRes.headers.get("content-type") || "", /text\/html/i);

      const cssRes = await fetch(`${base}/app/styles/uiverse-kit.css`);
      assert.equal(cssRes.status, 200);
      assert.match(cssRes.headers.get("content-type") || "", /text\/css/i);
    },
  );

  await t.test(
    "serves Papertrails screensaver JS & GLB with correct MIME and 24h Cache-Control",
    async () => {
      const glbRes = await fetch(
        `${base}/screensaver/papertrails/models/tiles.glb`,
        { method: "HEAD" },
      );
      assert.equal(glbRes.status, 200);
      assert.match(
        glbRes.headers.get("content-type") || "",
        /model\/gltf-binary/i,
      );
      assert.match(glbRes.headers.get("cache-control") || "", /max-age=86400/i);

      const assetsDir = path.join(ROOT, "screensaver", "papertrails", "assets");
      const jsFile = fs
        .readdirSync(assetsDir)
        .find((name) => name.endsWith(".js"));
      assert.ok(jsFile, "Expected built Papertrails JS bundle");
      const jsRes = await fetch(
        `${base}/screensaver/papertrails/assets/${jsFile}`,
        { method: "HEAD" },
      );
      assert.equal(jsRes.status, 200);
      assert.match(
        jsRes.headers.get("content-type") || "",
        /application\/javascript/i,
      );
    },
  );

  await t.test(
    "serves Boiler Room .rad with HTTP Range (206 Partial Content), Accept-Ranges & 24h Cache-Control",
    async () => {
      const radUrl = `${base}/screensaver/boiler-room/${encodeURIComponent("Spirited Away Boiler Room-lod.rad")}`;
      const headRes = await fetch(radUrl, { method: "HEAD" });
      assert.equal(headRes.status, 200);
      assert.equal(headRes.headers.get("accept-ranges"), "bytes");
      assert.match(
        headRes.headers.get("cache-control") || "",
        /max-age=86400/i,
      );
      const totalLen = Number(headRes.headers.get("content-length") || "0");
      assert.ok(
        totalLen > 10_000_000,
        `Expected >10MB .rad file, got ${totalLen}`,
      );

      const rangeRes = await fetch(radUrl, {
        headers: { Range: "bytes=0-1023" },
      });
      assert.equal(rangeRes.status, 206);
      assert.equal(
        rangeRes.headers.get("content-range"),
        `bytes 0-1023/${totalLen}`,
      );
      const buf = new Uint8Array(await rangeRes.arrayBuffer());
      assert.equal(buf.byteLength, 1024);
    },
  );

  await t.test(
    "serves screensaver MP3 tracks with audio/mpeg MIME, Range 206 & 24h Cache-Control",
    async () => {
      for (const name of ["RaindropFlower.mp3", "Title_2002.mp3"]) {
        const mp3Url = `${base}/screensaver/bgm/${name}`;
        const res = await fetch(mp3Url, {
          headers: { Range: "bytes=0-511" },
        });
        assert.equal(res.status, 206);
        assert.match(res.headers.get("content-type") || "", /audio\/mpeg/i);
        assert.match(res.headers.get("cache-control") || "", /max-age=86400/i);
        const bytes = new Uint8Array(await res.arrayBuffer());
        assert.equal(bytes.byteLength, 512);
      }
    },
  );

  await t.test("returns LAN peers JSON on /api/lan/peers", async () => {
    const res = await fetch(`${base}/api/lan/peers`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.ok(Array.isArray(data.peers));
  });

  await t.test(
    "persists and reads back key/value via /api/storage in isolated temp dir",
    async () => {
      const postRes = await fetch(`${base}/api/storage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: "test_integration_key", value: "ok_v431" }),
      });
      assert.equal(postRes.status, 200);

      const getRes = await fetch(`${base}/api/storage`);
      assert.equal(getRes.status, 200);
      const data = await getRes.json();
      assert.equal(data.items.test_integration_key, "ok_v431");
    },
  );
});
