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

test("parseCandidateValues deduplicates, trims, and enforces max 30 candidate limit", () => {
  const { Api } = loadApiSandbox();
  const parsed = Api.parseCandidateValues(" 1, 2, 2,\n3\n, , 4 ");
  assert.deepEqual(Array.from(parsed.values), ["1", "2", "3", "4"]);
  assert.equal(parsed.truncatedCount, 0);

  const many = Array.from({ length: 35 }, (_, i) => `val-${i + 1}`);
  const capped = Api.parseCandidateValues(many);
  assert.equal(capped.values.length, 30);
  assert.equal(capped.truncatedCount, 5);
  assert.equal(capped.values[0], "val-1");
  assert.equal(capped.values[29], "val-30");
});

test("buildCandidateComparisonRequests generates path and query QA requests with default 10ms / min 1ms pacing", () => {
  const { Api } = loadApiSandbox();
  const baseDraft = {
    method: "GET",
    url: "http://127.0.0.1:8080/api/orders/100?status=open&page=1",
    query: "sort=desc",
    headers: "Accept: application/json",
    includeAuth: true,
  };

  // 1) Path segment substitution (omitted interval defaults to 10ms)
  const pathPlan = Api.buildCandidateComparisonRequests(baseDraft, {
    targetType: "path",
    pathIndex: 2,
    values: "101, 102, 103",
  });
  assert.equal(pathPlan.intervalMs, 10);
  assert.equal(pathPlan.items.length, 3);
  assert.equal(pathPlan.items[0].label, "경로[2]=101");
  assert.equal(
    pathPlan.items[0].request.url,
    "http://127.0.0.1:8080/api/orders/101?status=open&page=1&sort=desc",
  );
  assert.equal(
    pathPlan.items[2].request.url,
    "http://127.0.0.1:8080/api/orders/103?status=open&page=1&sort=desc",
  );

  // 2) Query parameter substitution (clamps negative interval to min 1ms)
  const queryPlan = Api.buildCandidateComparisonRequests(baseDraft, {
    targetType: "query",
    queryKey: "status",
    values: ["pending", "closed"],
    intervalMs: -5,
  });
  assert.equal(queryPlan.intervalMs, 1);
  assert.equal(queryPlan.items.length, 2);
  assert.equal(queryPlan.items[0].label, "status=pending");
  const u0 = new URL(queryPlan.items[0].request.url);
  assert.deepEqual(u0.searchParams.getAll("status"), ["pending"]);
  assert.equal(u0.searchParams.get("page"), "1");
  assert.equal(u0.searchParams.get("sort"), "desc");

  // 3) Validation errors for missing values / invalid target
  assert.throws(() => {
    Api.buildCandidateComparisonRequests(baseDraft, {
      targetType: "query",
      queryKey: "",
      values: "a, b",
    });
  });
  assert.throws(() => {
    Api.buildCandidateComparisonRequests(baseDraft, {
      targetType: "path",
      pathIndex: 9,
      values: "a, b",
    });
  });
  assert.throws(() => {
    Api.buildCandidateComparisonRequests(baseDraft, {
      targetType: "query",
      queryKey: "status",
      values: "   ",
    });
  });
});

test("buildCompatibilityMatrixRequests combines methods, content-types, and auth modes safely", () => {
  const { Api } = loadApiSandbox();
  const baseDraft = {
    method: "POST",
    url: "http://127.0.0.1:8080/api/items",
    headers: "Accept: application/json\nCookie: sid=abc",
    body: '{"name":"sample"}',
    authType: "bearer",
    bearerToken: "tok_test",
    includeAuth: true,
  };

  // 2 methods x 2 content-types x 2 authModes = 8 combinations
  const plan = Api.buildCompatibilityMatrixRequests(baseDraft, {
    methods: ["POST", "OPTIONS", "INVALID_VERB"],
    contentTypes: ["application/json", "text/plain"],
    authModes: [true, false],
    intervalMs: 10,
  });
  assert.equal(plan.intervalMs, 10);
  assert.equal(plan.totalCombinations, 8);
  assert.equal(plan.truncatedCount, 0);
  assert.equal(plan.items.length, 8);

  const postJsonAuth = plan.items.find(
    (x) => x.method === "POST" && x.contentType === "application/json" && x.includeAuth,
  );
  assert.ok(postJsonAuth);
  assert.equal(postJsonAuth.label, "POST · json · Auth");
  assert.equal(postJsonAuth.request.headers["Content-Type"], "application/json");
  assert.equal(postJsonAuth.request.headers.Authorization, "Bearer tok_test");
  assert.equal(postJsonAuth.request.body, '{"name":"sample"}');

  const optionsTextNoAuth = plan.items.find(
    (x) => x.method === "OPTIONS" && x.contentType === "text/plain" && !x.includeAuth,
  );
  assert.ok(optionsTextNoAuth);
  assert.equal(optionsTextNoAuth.label, "OPTIONS · text · NoAuth");
  assert.equal(optionsTextNoAuth.request.headers.Authorization, undefined);
  assert.equal(optionsTextNoAuth.request.headers.Cookie, undefined);
  assert.equal(optionsTextNoAuth.request.body, undefined);

  // Exceeding 30 combinations must cap at 30 and report truncatedCount
  // 6 methods x 3 contentTypes x 2 authModes = 36 -> 30 + 6 truncated
  const capped = Api.buildCompatibilityMatrixRequests(baseDraft, {
    methods: ["GET", "POST", "PUT", "PATCH", "HEAD", "OPTIONS"],
    contentTypes: [
      "application/json",
      "application/x-www-form-urlencoded",
      "text/plain",
    ],
    authModes: [true, false],
  });
  assert.equal(capped.totalCombinations, 36);
  assert.equal(capped.items.length, 30);
  assert.equal(capped.truncatedCount, 6);

  // No valid methods throws
  assert.throws(() => {
    Api.buildCompatibilityMatrixRequests(baseDraft, {
      methods: ["BOGUS"],
    });
  });
});

test("evaluateResponseExpectations checks JSON key paths, body substrings, and response headers", () => {
  const { Api } = loadApiSandbox();
  const sampleRes = {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-Request-Id": "req-9981",
    },
    body: JSON.stringify({
      success: true,
      message: "Login successfully!",
      data: {
        user: { id: "dev01", roles: ["admin", "qa"] },
      },
    }),
  };

  const ev = Api.evaluateResponseExpectations(
    sampleRes,
    "success, data.user.id, json:data.user.roles.0, Login successfully!, header:content-type=json, header:x-request-id, data.missingKey, header:x-missing",
  );
  assert.equal(ev.total, 8);
  assert.equal(ev.passedCount, 6);
  assert.equal(ev.failedCount, 2);
  assert.equal(ev.allPassed, false);
  assert.ok(ev.summaryText.includes("6/8"));
  assert.ok(ev.summaryText.includes("미포함 2건"));

  const byRaw = Object.fromEntries(ev.items.map((it) => [it.raw, it]));
  assert.equal(byRaw["success"].statusLabel, "포함");
  assert.equal(byRaw["success"].scope, "json");
  assert.equal(byRaw["data.user.id"].statusLabel, "포함");
  assert.equal(byRaw["json:data.user.roles.0"].statusLabel, "포함");
  assert.equal(byRaw["Login successfully!"].statusLabel, "포함");
  assert.equal(byRaw["Login successfully!"].scope, "body");
  assert.equal(byRaw["header:content-type=json"].statusLabel, "포함");
  assert.equal(byRaw["header:x-request-id"].statusLabel, "포함");
  assert.equal(byRaw["data.missingKey"].statusLabel, "미포함");
  assert.equal(byRaw["header:x-missing"].statusLabel, "미포함");

  // Plain text (non-JSON) response should handle json: rules cleanly without throwing
  const plainEv = Api.evaluateResponseExpectations(
    { status: 200, headers: { "Content-Type": "text/plain" }, body: "OK: ready" },
    ["OK: ready", "json:data.id", "header:content-type=plain"],
  );
  assert.equal(plainEv.passedCount, 2);
  assert.equal(plainEv.failedCount, 1);
  assert.equal(plainEv.items[1].statusLabel, "미포함");
});

test("suggestExpectationSpecsFromResponse and suggestQaCandidateValues minimize manual input", () => {
  const { Api } = loadApiSandbox();
  const suggested = Api.suggestExpectationSpecsFromResponse({
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      extra: 1,
      message: "ok",
      data: { id: 10 },
      success: true,
    }),
  });
  assert.deepEqual(Array.from(suggested), [
    "success",
    "message",
    "data",
    "extra",
    "header:content-type=json",
  ]);

  assert.deepEqual(Array.from(Api.suggestQaCandidateValues("100")), [
    "99",
    "100",
    "101",
    "0",
    "-1",
    "999999",
  ]);
  assert.deepEqual(Array.from(Api.suggestQaCandidateValues("open")), [
    "open",
    "pending",
    "closed",
    "invalid_value",
  ]);
  assert.deepEqual(Array.from(Api.suggestQaCandidateValues("true")), [
    "true",
    "false",
    "invalid",
  ]);
});

test("runQaTasks supports both sequential and bounded parallel execution", async () => {
  const { Api } = loadApiSandbox();
  const seqOrder = [];
  const seqRes = await Api.runQaTasks(
    ["a", "b", "c"],
    { executionMode: "sequential", intervalMs: 1, waitFn: async () => {} },
    async (item) => {
      seqOrder.push(item);
      return item.toUpperCase();
    },
  );
  assert.deepEqual(seqOrder, ["a", "b", "c"]);
  assert.deepEqual(Array.from(seqRes), ["A", "B", "C"]);

  let inFlight = 0;
  let peakInFlight = 0;
  const parRes = await Api.runQaTasks(
    [1, 2, 3, 4, 5, 6, 7, 8],
    { executionMode: "parallel", concurrency: 10 }, // must clamp to max 4
    async (n) => {
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight -= 1;
      return n * 2;
    },
  );
  assert.ok(peakInFlight >= 2 && peakInFlight <= 4);
  assert.deepEqual(Array.from(parRes), [2, 4, 6, 8, 10, 12, 14, 16]);
});
