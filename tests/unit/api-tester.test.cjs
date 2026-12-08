const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..", "..");

function loadApiSandbox() {
  const registered = [];
  const sandbox = {
    console,
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    btoa: (str) => Buffer.from(str, "binary").toString("base64"),
    atob: (b64) => Buffer.from(b64, "binary").toString("binary"),
    GoodEtcApp: {
      normalizeUrl: (raw) =>
        /^https?:\/\//i.test(raw) ? raw : `https://${raw}`,
      encodeBase64Text: (str) => Buffer.from(str, "utf8").toString("base64"),
      decodeBase64Text: (b64) => Buffer.from(b64, "base64").toString("utf8"),
      escapeHtml: (s) => String(s || ""),
      STORAGE_KEYS: { apiHistory: "api_hist" },
      storage: { getJson: () => [], setJson: () => {} },
    },
    GoodEtcIcons: { svg: () => "" },
    GoodEtcUI: {
      registerTool: (def) => registered.push(def),
      showToast: () => {},
      sendToTool: () => {},
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const code = fs.readFileSync(
    path.join(ROOT, "app", "tools", "api-tester.js"),
    "utf8",
  );
  vm.runInContext(code, sandbox, { filename: "app/tools/api-tester.js" });
  return { Api: sandbox.GoodEtcApi, registered };
}

test("cloneRequestDraft returns an independent normalized copy", () => {
  const { Api } = loadApiSandbox();
  const original = {
    method: "patch",
    url: "http://127.0.0.1:8080/api/items/42",
    query: "lang=ko",
    headers: "Accept: application/json",
    contentType: "application/json",
    body: '{"name":"a"}',
  };
  const copy = Api.cloneRequestDraft(original);
  assert.equal(copy.method, "PATCH");
  assert.equal(copy.url, original.url);
  assert.equal(copy.query, "lang=ko");
  assert.notEqual(copy, original);

  copy.url = "http://127.0.0.1:8080/api/items/43";
  assert.equal(original.url, "http://127.0.0.1:8080/api/items/42");

  const invalidMethodCopy = Api.cloneRequestDraft({ method: "INVALID" });
  assert.equal(invalidMethodCopy.method, "GET");
});

test("composeSingleRequest merges query, content-type override, and omits body for GET/HEAD/OPTIONS", () => {
  const { Api } = loadApiSandbox();

  const req1 = Api.composeSingleRequest({
    method: "POST",
    url: "http://localhost:8085/api/orders",
    query: "page=2\nlimit=10",
    headers: "content-type: text/plain\nX-Custom: ok",
    contentType: "application/json; charset=utf-8",
    body: '{"item":"book"}',
  });
  assert.equal(req1.method, "POST");
  assert.equal(req1.url, "http://localhost:8085/api/orders?page=2&limit=10");
  assert.equal(req1.headers["Content-Type"], "application/json; charset=utf-8");
  assert.equal(req1.headers["content-type"], undefined);
  assert.equal(req1.headers["X-Custom"], "ok");
  assert.equal(req1.body, '{"item":"book"}');

  for (const m of ["GET", "HEAD", "OPTIONS"]) {
    const req = Api.composeSingleRequest({
      method: m,
      url: "http://localhost:8085/api/health",
      body: '{"ignored":true}',
    });
    assert.equal(req.method, m);
    assert.equal(req.body, undefined);
  }
});

test("compareApiResponses computes status, byte delta, JSON field diff, and side-by-side lines", () => {
  const { Api } = loadApiSandbox();
  const baseline = {
    status: 200,
    statusText: "OK",
    body: JSON.stringify({ id: 100, status: "paid", meta: { owner: "alice" } }),
  };
  const current = {
    status: 404,
    statusText: "Not Found",
    body: JSON.stringify({ id: 100, error: "not_found" }),
  };

  const diff = Api.compareApiResponses(baseline, current);
  assert.equal(diff.statusChanged, true);
  assert.equal(diff.baselineStatus, 200);
  assert.equal(diff.currentStatus, 404);
  assert.equal(diff.identical, false);
  assert.equal(diff.jsonDiff.comparable, true);
  assert.deepEqual(
    Array.from(diff.jsonDiff.added, (x) => x.key),
    ["error"],
  );
  assert.deepEqual(
    Array.from(diff.jsonDiff.removed, (x) => x.key),
    ["meta.owner", "status"],
  );
  assert.ok(diff.summaryText.includes("상태 200 → 404"));
  assert.ok(diff.summaryText.includes("필드 차이 3건"));
  assert.ok(diff.sideBySide.length > 0);
});

test("compareApiResponses marks identical responses cleanly and masks sensitive headers", () => {
  const { Api } = loadApiSandbox();
  const same = Api.compareApiResponses(
    { status: 200, body: "hello\nworld" },
    { status: 200, body: "hello\nworld" },
  );
  assert.equal(same.identical, true);
  assert.equal(same.sizeDelta, 0);
  assert.equal(same.sizeDeltaLabel, "0 B");
  assert.equal(same.diffLineCount, 0);

  const masked = Api.apiHistorySafeHeaders({
    Authorization: "Bearer secret-token",
    Cookie: "sid=123",
    Accept: "application/json",
  });
  assert.equal(masked.Authorization, "***MASKED***");
  assert.equal(masked.Cookie, "***MASKED***");
  assert.equal(masked.Accept, "application/json");
});

test("normalizeExternalRequest parses URL query, object/string headers, Bearer/Basic auth, and object body", () => {
  const { Api } = loadApiSandbox();

  const bearerReq = Api.normalizeExternalRequest({
    method: "post",
    url: "http://127.0.0.1:8080/api/items?page=1&sort=desc",
    headers: {
      Authorization: "Bearer my-jwt-token",
      "Content-Type": "application/json",
      Host: "127.0.0.1:8080",
      "X-Trace": "t-1",
    },
    body: { hello: "world" },
  });
  assert.equal(bearerReq.method, "POST");
  assert.equal(bearerReq.url, "http://127.0.0.1:8080/api/items");
  assert.equal(bearerReq.query, "page=1\nsort=desc");
  assert.equal(bearerReq.authType, "bearer");
  assert.equal(bearerReq.bearer, "my-jwt-token");
  assert.equal(bearerReq.bodyType, "json");
  assert.ok(bearerReq.body.includes('"hello": "world"'));
  assert.ok(!bearerReq.headers.includes("Host:"));
  assert.ok(bearerReq.headers.includes("X-Trace: t-1"));

  const basicB64 = Buffer.from("dev:pass123", "utf8").toString("base64");
  const basicReq = Api.normalizeExternalRequest({
    method: "GET",
    url: "http://localhost:8085/api/me",
    headers: `Authorization: Basic ${basicB64}\nX-Custom: ok`,
  });
  assert.equal(basicReq.authType, "basic");
  assert.equal(basicReq.basicUser, "dev");
  assert.equal(basicReq.basicPass, "pass123");

  const maskedReq = Api.normalizeExternalRequest({
    method: "GET",
    url: "http://localhost:8085/api/me",
    headers: "Authorization: Bearer {{token}}",
  });
  assert.equal(maskedReq.hasMaskedHeader, true);
});

test("buildAiAnalysisPrompt masks sensitive request/response headers and includes compare summary", () => {
  const { Api } = loadApiSandbox();
  const prompt = Api.buildAiAnalysisPrompt({
    req: {
      method: "GET",
      url: "http://localhost:8085/api/orders/1",
      headers: { Authorization: "Bearer top-secret", Accept: "application/json" },
    },
    reqMeta: { query: "lang=ko", bodyType: "json", authType: "bearer", mode: "auto" },
    result: {
      status: 200,
      statusText: "OK",
      elapsed: 18,
      via: "Direct",
      headers: { "set-cookie": "sid=very-secret", "content-type": "application/json" },
      body: '{"ok":true}',
    },
    formattedBody: '{\n  "ok": true\n}',
    compareSummary: "상태 200 → 200 · 크기 11 B → 11 B (0 B) · JSON 필드 동일",
  });
  assert.ok(prompt.includes("Authorization: ***MASKED***"));
  assert.ok(prompt.includes("set-cookie: ***MASKED***"));
  assert.ok(!prompt.includes("top-secret"));
  assert.ok(!prompt.includes("very-secret"));
  assert.ok(prompt.includes("기준 응답과 비교 요약"));
  assert.ok(prompt.includes("JSON 필드 동일"));
});

test("quick path segment/JSON field helpers and includeAuth toggle work safely", () => {
  const { Api } = loadApiSandbox();

  const segs = Array.from(
    Api.extractUrlPathSegments("http://127.0.0.1:8080/api/orders/1042?lang=ko"),
  );
  assert.deepEqual(segs, ["api", "orders", "1042"]);

  const replaced = Api.replaceUrlPathSegment(
    "http://127.0.0.1:8080/api/orders/1042?lang=ko",
    2,
    "1043",
  );
  assert.equal(replaced, "http://127.0.0.1:8080/api/orders/1043?lang=ko");

  const updatedJson = Api.setJsonBodyField('{"limit": 10, "active": true}', "limit", "25");
  assert.equal(JSON.parse(updatedJson).limit, 25);
  assert.equal(JSON.parse(updatedJson).active, true);

  const reqWithAuth = Api.composeSingleRequest({
    method: "GET",
    url: "http://127.0.0.1:8080/api/me",
    headers: "X-Api-Key: k1\nAccept: application/json",
    authType: "bearer",
    bearerToken: "tok123",
    includeAuth: true,
  });
  assert.equal(reqWithAuth.headers.Authorization, "Bearer tok123");
  assert.equal(reqWithAuth.headers["X-Api-Key"], "k1");

  const reqWithoutAuth = Api.composeSingleRequest({
    method: "GET",
    url: "http://127.0.0.1:8080/api/me",
    headers: "X-Api-Key: k1\nCookie: sid=abc\nAccept: application/json",
    authType: "bearer",
    bearerToken: "tok123",
    includeAuth: false,
  });
  assert.equal(reqWithoutAuth.headers.Authorization, undefined);
  assert.equal(reqWithoutAuth.headers["X-Api-Key"], undefined);
  assert.equal(reqWithoutAuth.headers.Cookie, undefined);
  assert.equal(reqWithoutAuth.headers.Accept, "application/json");
});

test("compareApiResponses computes response headerDiff and formats compare history markdown", () => {
  const { Api } = loadApiSandbox();
  const cmp = Api.compareApiResponses(
    {
      status: 200,
      headers: {
        "Access-Control-Allow-Origin": "https://docky.co.kr",
        "Set-Cookie": "sid=secret1",
        "Content-Type": "application/json",
      },
      body: '{"ok":true}',
    },
    {
      status: 200,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Credentials": "true",
        "Set-Cookie": "sid=secret2",
        "Content-Type": "application/json",
      },
      body: '{"ok":true}',
    },
  );
  assert.deepEqual(
    Array.from(cmp.headerDiff.added, (x) => x.key),
    ["access-control-allow-credentials"],
  );
  assert.deepEqual(
    Array.from(cmp.headerDiff.changed, (x) => x.key),
    ["access-control-allow-origin"],
  );
  // Set-Cookie is masked on both sides so raw values never leak into diff
  assert.ok(!JSON.stringify(cmp.headerDiff).includes("secret1"));
  assert.ok(!JSON.stringify(cmp.headerDiff).includes("secret2"));

  const md = Api.formatCompareHistoryMarkdown(
    {
      req: { method: "GET", url: "https://docky.co.kr/api/me" },
      result: { status: 200 },
    },
    [
      {
        req: { method: "GET", url: "https://docky.co.kr/api/me" },
        includeAuth: false,
        cmp,
      },
    ],
  );
  assert.ok(md.includes("# Good ETC API 단건 비교 리포트"));
  assert.ok(md.includes("| 1 | `GET https://docky.co.kr/api/me` | 제외 |"));
});

test("shouldPreferProxy routes Cookie/Origin/Referer requests through Proxy and detects masked placeholders", () => {
  const { Api } = loadApiSandbox();
  assert.equal(
    Api.shouldPreferProxy({ headers: { Cookie: "sid=123", Accept: "*/*" } }, true),
    true,
  );
  assert.equal(
    Api.shouldPreferProxy({ headers: { Origin: "https://example.com" } }, true),
    true,
  );
  assert.equal(
    Api.shouldPreferProxy({ headers: { Accept: "application/json" } }, true),
    false,
  );
  assert.equal(
    Api.shouldPreferProxy({ headers: { Cookie: "sid=123" } }, false),
    false,
  );
  assert.equal(
    Api.hasMaskedHeaderPlaceholder({ headers: { Cookie: "{{cookie}}" } }),
    true,
  );
  assert.equal(
    Api.hasMaskedHeaderPlaceholder({ headers: { Cookie: "sid=real_value" } }),
    false,
  );
});
