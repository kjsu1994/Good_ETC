/* =========================================================================
   Good ETC Studio OS — API Studio (v4)
   Features: Direct/Proxy auto-routing, cURL Import/Export, Saved Collections,
   Auth/Headers/Query/Body tabs, Response size/timing badges, and 1-click
   Cross-Tool Pipeline to Data Studio / Smart Diff / AI Assistant.
   ========================================================================= */
(function () {
  "use strict";

  const App = window.GoodEtcApp;
  const Icons = window.GoodEtcIcons;
  const UI = window.GoodEtcUI;
  const COLLECTION_KEY = "api_saved_collections_v1";

  function parseKeyValueLines(raw) {
    const out = {};
    String(raw || "")
      .split(/\r?\n/)
      .forEach((line) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) return;
        const sep = trimmed.includes(":")
          ? ":"
          : trimmed.includes("=")
            ? "="
            : "";
        if (!sep) return;
        const idx = trimmed.indexOf(sep);
        const k = trimmed.slice(0, idx).trim();
        const v = trimmed.slice(idx + 1).trim();
        if (k) out[k] = v;
      });
    return out;
  }

  function apiHistorySafeHeaders(headers) {
    const masked = {};
    Object.entries(headers || {}).forEach(([k, v]) => {
      if (/^(authorization|x-api-key|cookie|proxy-authorization)$/i.test(k)) {
        masked[k] = "***MASKED***";
      } else {
        masked[k] = v;
      }
    });
    return masked;
  }

  function tokenizeShell(input) {
    const normalized = String(input || "")
      .replace(/\\\r?\n/g, " ")
      .replace(/\^\r?\n/g, " ")
      .trim();
    const tokens = [];
    let cur = "";
    let quote = "";
    for (let i = 0; i < normalized.length; i += 1) {
      const ch = normalized[i];
      if (quote) {
        if (ch === "\\" && quote === '"' && i + 1 < normalized.length) {
          cur += normalized[i + 1];
          i += 1;
        } else if (ch === quote) {
          quote = "";
        } else {
          cur += ch;
        }
      } else if (ch === "'" || ch === '"') {
        quote = ch;
      } else if (/\s/.test(ch)) {
        if (cur) {
          tokens.push(cur);
          cur = "";
        }
      } else {
        cur += ch;
      }
    }
    if (cur) tokens.push(cur);
    return tokens;
  }

  function parseKeyValuePairs(text) {
    const pairs = [];
    String(text || "")
      .split(/\r?\n/)
      .forEach((line) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) return;
        const eq = trimmed.indexOf("=");
        const colon = trimmed.indexOf(":");
        let idx = -1;
        if (eq > 0 && (colon < 0 || eq < colon)) idx = eq;
        else if (colon > 0) idx = colon;
        if (idx <= 0) return;
        const k = trimmed.slice(0, idx).trim();
        const v = trimmed.slice(idx + 1).trim();
        if (k) pairs.push([k, v]);
      });
    return pairs;
  }

  function parseCurlCommand(raw) {
    const tokens = tokenizeShell(raw);
    if (!tokens.length) throw new Error("cURL 명령어가 비어 있습니다.");
    let method = "";
    let url = "";
    const headers = {};
    const dataParts = [];
    let authType = "none";
    let bearer = "";
    let basicUser = "";
    let basicPass = "";

    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (i === 0 && tok.toLowerCase() === "curl") continue;
      if ((tok === "-X" || tok === "--request") && tokens[i + 1]) {
        method = tokens[++i].toUpperCase();
      } else if ((tok === "-H" || tok === "--header") && tokens[i + 1]) {
        const hdr = tokens[++i];
        const colon = hdr.indexOf(":");
        if (colon > 0) {
          const k = hdr.slice(0, colon).trim();
          const v = hdr.slice(colon + 1).trim();
          if (k.toLowerCase() === "authorization" && /^bearer\s+/i.test(v)) {
            authType = "bearer";
            bearer = v.replace(/^bearer\s+/i, "").trim();
          } else {
            headers[k] = v;
          }
        }
      } else if (tok === "--data-urlencode" && tokens[i + 1]) {
        const rawPart = tokens[++i];
        const eq = rawPart.indexOf("=");
        if (eq > 0) {
          const k = rawPart.slice(0, eq);
          const v = rawPart.slice(eq + 1);
          dataParts.push({
            raw: `${encodeURIComponent(k)}=${encodeURIComponent(v)}`,
            isUrlEncoded: true,
          });
        } else {
          dataParts.push({
            raw: encodeURIComponent(rawPart),
            isUrlEncoded: true,
          });
        }
      } else if (
        ["-d", "--data", "--data-raw", "--data-binary"].includes(tok) &&
        tokens[i + 1]
      ) {
        dataParts.push({ raw: tokens[++i], isUrlEncoded: false });
      } else if ((tok === "-u" || tok === "--user") && tokens[i + 1]) {
        const pair = tokens[++i];
        const idx = pair.indexOf(":");
        authType = "basic";
        basicUser = idx >= 0 ? pair.slice(0, idx) : pair;
        basicPass = idx >= 0 ? pair.slice(idx + 1) : "";
      } else if (tok === "--url" && tokens[i + 1]) {
        url = tokens[++i];
      } else if (
        !tok.startsWith("-") &&
        !url &&
        /^(https?:\/\/|[a-z0-9.-]+\.[a-z]{2,})/i.test(tok)
      ) {
        url = tok;
      }
    }

    if (!url) throw new Error("cURL 명령어에서 요청 URL을 찾지 못했습니다.");
    const hasJsonPart = dataParts.some((p) => {
      const t = p.raw.trim();
      return t.startsWith("{") || t.startsWith("[");
    });
    const body =
      dataParts.length === 1
        ? dataParts[0].raw
        : hasJsonPart
          ? dataParts.map((p) => p.raw).join("\n")
          : dataParts.map((p) => p.raw).join("&");
    if (!method) method = body ? "POST" : "GET";

    let cleanUrl = url;
    const queryLines = [];
    try {
      const parsed = new URL(App.normalizeUrl(url));
      parsed.searchParams.forEach((v, k) => queryLines.push(`${k}=${v}`));
      if (queryLines.length) {
        parsed.search = "";
        cleanUrl = parsed.toString();
      }
    } catch (_err) {
      // keep raw URL
    }

    return {
      method,
      url: cleanUrl,
      query: queryLines.join("\n"),
      headers,
      body,
      authType,
      bearer,
      basicUser,
      basicPass,
    };
  }

  function buildCurlCommand(req) {
    const esc = (s) => String(s || "").replace(/'/g, "'\\''");
    let finalUrl = String(req.url || "");
    if (req.query && String(req.query).trim()) {
      try {
        const u = new URL(App.normalizeUrl(finalUrl));
        parseKeyValuePairs(req.query).forEach(([k, v]) =>
          u.searchParams.append(k, v),
        );
        finalUrl = u.toString();
      } catch (_err) {
        // keep original URL
      }
    }
    const parts = [`curl -X ${req.method || "GET"} '${esc(finalUrl)}'`];
    Object.entries(req.headers || {}).forEach(([k, v]) => {
      parts.push(`  -H '${esc(`${k}: ${v}`)}'`);
    });
    if (req.body) {
      parts.push(`  --data-raw '${esc(req.body)}'`);
    }
    return parts.join(" \\\n");
  }

  const FORBIDDEN_FETCH_HEADERS = /^(cookie|origin|referer|user-agent|sec-fetch-|sec-ch-ua)/i;

  function shouldPreferProxy(req, canProxy) {
    if (!canProxy || !req || !req.headers) return false;
    return Object.keys(req.headers).some((k) =>
      FORBIDDEN_FETCH_HEADERS.test(String(k || "").trim()),
    );
  }

  function hasMaskedHeaderPlaceholder(req) {
    if (!req || !req.headers) return false;
    return Object.values(req.headers).some((v) =>
      /\{\{(cookie|token|secret|auth)[^}]*\}\}|\*\*\*MASKED\*\*\*/i.test(
        String(v || ""),
      ),
    );
  }

  function formatBytes(bytes) {
    const b = Number(bytes) || 0;
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${(b / (1024 * 1024)).toFixed(2)} MB`;
  }

  const ALLOWED_REPLAY_METHODS = [
    "GET",
    "POST",
    "PUT",
    "PATCH",
    "DELETE",
    "HEAD",
    "OPTIONS",
  ];

  function cloneRequestDraft(draft = {}) {
    const method = String(draft.method || "GET").toUpperCase();
    return {
      method: ALLOWED_REPLAY_METHODS.includes(method) ? method : "GET",
      url: String(draft.url || ""),
      query: String(draft.query || ""),
      headers: String(draft.headers || ""),
      contentType: String(draft.contentType || ""),
      bodyType: String(draft.bodyType || "json"),
      body: String(draft.body || ""),
      authType: String(draft.authType || "none"),
      bearerToken: String(draft.bearerToken || ""),
      basicUser: String(draft.basicUser || ""),
      basicPass: String(draft.basicPass || ""),
      includeAuth: draft.includeAuth !== false,
    };
  }

  function extractUrlPathSegments(urlStr) {
    try {
      const norm = /^https?:\/\//i.test(String(urlStr || "").trim())
        ? String(urlStr).trim()
        : `https://${String(urlStr || "").trim()}`;
      const u = new URL(norm);
      return u.pathname
        .split("/")
        .filter((seg) => seg.length > 0)
        .map((seg) => {
          try {
            return decodeURIComponent(seg);
          } catch (_e) {
            return seg;
          }
        });
    } catch (_e) {
      return [];
    }
  }

  function replaceUrlPathSegment(urlStr, index, newVal) {
    const raw = String(urlStr || "").trim();
    if (!raw || index < 0) return raw;
    try {
      const hasScheme = /^https?:\/\//i.test(raw);
      const u = new URL(hasScheme ? raw : `https://${raw}`);
      const segs = u.pathname.split("/").filter((s) => s.length > 0);
      if (index >= segs.length) return raw;
      segs[index] = encodeURIComponent(String(newVal ?? "").trim());
      u.pathname = "/" + segs.join("/");
      return u.toString();
    } catch (_e) {
      return raw;
    }
  }

  function setJsonBodyField(rawBody, key, rawVal) {
    const k = String(key || "").trim();
    if (!k) throw new Error("수정할 JSON 필드 키를 선택해 주세요.");
    const parsed = JSON.parse(String(rawBody || "{}"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("JSON 객체 형태의 바디만 필드 편집을 지원합니다.");
    }
    const vText = String(rawVal ?? "").trim();
    let typedVal = vText;
    if (vText === "true") typedVal = true;
    else if (vText === "false") typedVal = false;
    else if (vText === "null") typedVal = null;
    else if (vText !== "" && /^-?\d+(\.\d+)?$/.test(vText)) {
      typedVal = Number(vText);
    }
    parsed[k] = typedVal;
    return JSON.stringify(parsed, null, 2);
  }

  function composeSingleRequest(draft = {}, normalizeUrlFn) {
    const rawUrl = String(draft.url || "").trim();
    if (!rawUrl) throw new Error("요청 URL을 입력해주세요.");
    const norm =
      typeof normalizeUrlFn === "function"
        ? normalizeUrlFn(rawUrl)
        : /^https?:\/\//i.test(rawUrl)
          ? rawUrl
          : `https://${rawUrl}`;
    const url = new URL(norm);
    parseKeyValuePairs(draft.query || "").forEach(([k, v]) => {
      url.searchParams.append(k, v);
    });

    const headers = parseKeyValueLines(draft.headers || "");
    const ctOverride = String(draft.contentType || "").trim();
    if (ctOverride) {
      Object.keys(headers).forEach((k) => {
        if (k.toLowerCase() === "content-type") delete headers[k];
      });
      headers["Content-Type"] = ctOverride;
    }

    const includeAuth = draft.includeAuth !== false;
    if (includeAuth) {
      if (
        draft.authType === "bearer" &&
        String(draft.bearerToken || "").trim()
      ) {
        headers.Authorization = `Bearer ${String(draft.bearerToken).trim()}`;
      } else if (draft.authType === "basic") {
        const creds = `${draft.basicUser || ""}:${draft.basicPass || ""}`;
        const encoded =
          App && typeof App.encodeBase64Text === "function"
            ? App.encodeBase64Text(creds)
            : btoa(unescape(encodeURIComponent(creds)));
        headers.Authorization = `Basic ${encoded}`;
      }
    } else {
      Object.keys(headers).forEach((k) => {
        if (/^(authorization|proxy-authorization|x-api-key|cookie)$/i.test(k)) {
          delete headers[k];
        }
      });
    }

    const rawMethod = String(draft.method || "GET").toUpperCase();
    const method = ALLOWED_REPLAY_METHODS.includes(rawMethod)
      ? rawMethod
      : "GET";
    let body = undefined;
    if (
      !["GET", "HEAD", "OPTIONS"].includes(method) &&
      String(draft.body || "").trim()
    ) {
      body = String(draft.body);
      const hasCt = Object.keys(headers).some(
        (k) => k.toLowerCase() === "content-type",
      );
      if (!hasCt) {
        if (draft.bodyType === "form") {
          headers["Content-Type"] = "application/x-www-form-urlencoded";
        } else if (draft.bodyType === "text") {
          headers["Content-Type"] = "text/plain";
        } else {
          headers["Content-Type"] = "application/json";
        }
      }
    }
    return { method, url: url.toString(), headers, body };
  }

  // 한도설정
  const MAX_QA_CANDIDATES = 1000;
  const MIN_QA_INTERVAL_MS = 0;
  const DEFAULT_QA_INTERVAL_MS = 0;
  const QA_PARALLEL_CONCURRENCY = 10;

  function normalizeQaInterval(rawVal) {
    if (rawVal === undefined || rawVal === null || String(rawVal).trim() === "") {
      return DEFAULT_QA_INTERVAL_MS;
    }
    const n = Number(rawVal);
    if (!Number.isFinite(n)) return DEFAULT_QA_INTERVAL_MS;
    return Math.max(MIN_QA_INTERVAL_MS, Math.floor(n));
  }

  async function runQaTasks(items, options = {}, workerFn) {
    const list = Array.isArray(items) ? items : [];
    const mode = options.executionMode === "parallel" ? "parallel" : "sequential";
    const intervalMs = normalizeQaInterval(options.intervalMs);
    const concurrency = Math.max(
      1,
      Math.min(
        QA_PARALLEL_CONCURRENCY,
        Number(options.concurrency) || QA_PARALLEL_CONCURRENCY,
      ),
    );
    const signal = options.signal;
    const waitFn =
      typeof options.waitFn === "function"
        ? options.waitFn
        : (ms) => new Promise((r) => setTimeout(r, ms));
    const results = new Array(list.length);

    if (mode === "parallel") {
      let nextIdx = 0;
      const workerCount = Math.min(concurrency, list.length);
      const workers = Array.from({ length: workerCount }, async () => {
        while (nextIdx < list.length) {
          if (signal?.aborted) break;
          const idx = nextIdx++;
          results[idx] = await workerFn(list[idx], idx);
        }
      });
      await Promise.all(workers);
      return results;
    }

    for (let i = 0; i < list.length; i++) {
      if (signal?.aborted) break;
      results[i] = await workerFn(list[i], i);
      if (intervalMs > 0 && i < list.length - 1 && !signal?.aborted) {
        await waitFn(intervalMs, signal);
      }
    }
    return results;
  }

  function parseCandidateValues(rawInput, maxCount = MAX_QA_CANDIDATES) {
    const limit = Math.max(
      1,
      Math.min(MAX_QA_CANDIDATES, Number(maxCount) || MAX_QA_CANDIDATES),
    );
    const rawList = Array.isArray(rawInput)
      ? rawInput
      : String(rawInput ?? "").split(/[\r\n,]+/);
    const unique = [];
    const seen = new Set();
    for (const item of rawList) {
      const v = String(item ?? "").trim();
      if (!v || seen.has(v)) continue;
      seen.add(v);
      unique.push(v);
    }
    const truncatedCount = Math.max(0, unique.length - limit);
    return {
      values: unique.slice(0, limit),
      truncatedCount,
    };
  }

  function buildCandidateComparisonRequests(
    baselineDraft = {},
    options = {},
    normalizeUrlFn,
  ) {
    const base = cloneRequestDraft(baselineDraft);
    const rawUrl = String(base.url || "").trim();
    if (!rawUrl) {
      throw new Error("기준 요청 URL을 먼저 입력해 주세요.");
    }
    const targetType = options.targetType === "path" ? "path" : "query";
    const { values, truncatedCount } = parseCandidateValues(
      options.values,
      MAX_QA_CANDIDATES,
    );
    if (!values.length) {
      throw new Error("비교할 후보 값을 1개 이상 입력해 주세요.");
    }
    const intervalMs = normalizeQaInterval(options.intervalMs);

    const segs = extractUrlPathSegments(rawUrl);
    const pathIndex = Number(options.pathIndex);
    const queryKey = String(options.queryKey || "").trim();

    if (targetType === "path") {
      if (
        !Number.isInteger(pathIndex) ||
        pathIndex < 0 ||
        pathIndex >= segs.length
      ) {
        throw new Error("치환할 경로 세그먼트를 선택해 주세요.");
      }
    } else if (!queryKey) {
      throw new Error("비교할 쿼리 파라미터 키를 입력해 주세요.");
    }

    const items = values.map((val, idx) => {
      const draft = cloneRequestDraft(base);
      let label = "";
      let targetKey = "";

      if (targetType === "path") {
        draft.url = replaceUrlPathSegment(draft.url, pathIndex, val);
        targetKey = `path[${pathIndex}]`;
        label = `경로[${pathIndex}]=${val}`;
      } else {
        targetKey = queryKey;
        label = `${queryKey}=${val}`;
        try {
          const norm =
            typeof normalizeUrlFn === "function"
              ? normalizeUrlFn(draft.url)
              : /^https?:\/\//i.test(draft.url)
                ? draft.url
                : `https://${draft.url}`;
          const u = new URL(norm);
          u.searchParams.delete(queryKey);
          draft.url = u.toString();
        } catch (_e) {
          // keep draft.url as-is; composeSingleRequest will validate
        }
        const filteredPairs = parseKeyValuePairs(draft.query || "").filter(
          ([k]) => k !== queryKey,
        );
        filteredPairs.push([queryKey, val]);
        draft.query = filteredPairs.map(([k, v]) => `${k}=${v}`).join("\n");
      }

      const request = composeSingleRequest(draft, normalizeUrlFn);
      return {
        index: idx,
        label,
        targetType,
        targetKey,
        value: val,
        draft,
        request,
      };
    });

    return {
      items,
      intervalMs,
      truncatedCount,
    };
  }

  const COMPAT_CONTENT_TYPE_SHORT = {
    "": "원본",
    "application/json": "json",
    "application/x-www-form-urlencoded": "form",
    "text/plain": "text",
  };

  function buildCompatibilityMatrixRequests(
    baselineDraft = {},
    options = {},
    normalizeUrlFn,
  ) {
    const base = cloneRequestDraft(baselineDraft);
    const rawUrl = String(base.url || "").trim();
    if (!rawUrl) {
      throw new Error("기준 요청 URL을 먼저 입력해 주세요.");
    }
    const rawMethods = Array.isArray(options.methods) ? options.methods : [];
    const methods = [];
    const seenMethods = new Set();
    for (const m of rawMethods) {
      const upper = String(m || "").trim().toUpperCase();
      if (!ALLOWED_REPLAY_METHODS.includes(upper) || seenMethods.has(upper)) {
        continue;
      }
      seenMethods.add(upper);
      methods.push(upper);
    }
    if (!methods.length) {
      throw new Error("비교할 HTTP 메서드를 1개 이상 선택해 주세요.");
    }

    const rawCts = Array.isArray(options.contentTypes)
      ? options.contentTypes
      : [""];
    const contentTypes = [];
    const seenCts = new Set();
    for (const ct of rawCts) {
      const val = String(ct ?? "").trim();
      if (seenCts.has(val)) continue;
      seenCts.add(val);
      contentTypes.push(val);
    }
    if (!contentTypes.length) contentTypes.push("");

    const rawAuthModes = Array.isArray(options.authModes)
      ? options.authModes
      : [true];
    const authModes = [];
    const seenAuth = new Set();
    for (const a of rawAuthModes) {
      const b = Boolean(a);
      if (seenAuth.has(b)) continue;
      seenAuth.add(b);
      authModes.push(b);
    }
    if (!authModes.length) authModes.push(true);

    const intervalMs = normalizeQaInterval(options.intervalMs);

    const combos = [];
    for (const method of methods) {
      for (const contentType of contentTypes) {
        for (const includeAuth of authModes) {
          combos.push({ method, contentType, includeAuth });
        }
      }
    }

    const totalCombinations = combos.length;
    const truncatedCount = Math.max(0, totalCombinations - MAX_QA_CANDIDATES);
    const selected = combos.slice(0, MAX_QA_CANDIDATES);

    const items = selected.map((combo, idx) => {
      const draft = cloneRequestDraft({
        ...base,
        method: combo.method,
        contentType: combo.contentType,
        includeAuth: combo.includeAuth,
      });
      const request = composeSingleRequest(draft, normalizeUrlFn);
      const ctLabel =
        COMPAT_CONTENT_TYPE_SHORT[combo.contentType] || combo.contentType;
      const authLabel = combo.includeAuth ? "Auth" : "NoAuth";
      return {
        index: idx,
        label: `${combo.method} · ${ctLabel} · ${authLabel}`,
        method: combo.method,
        contentType: combo.contentType,
        includeAuth: combo.includeAuth,
        draft,
        request,
      };
    });

    return {
      items,
      intervalMs,
      truncatedCount,
      totalCombinations,
    };
  }

  function hasJsonKeyPath(obj, pathStr) {
    if (obj === null || typeof obj !== "object") return { found: false, type: "" };
    const clean = String(pathStr || "")
      .trim()
      .replace(/^\$\.?/, "");
    if (!clean) return { found: false, type: "" };
    const parts = clean.split(".").filter(Boolean);
    if (!parts.length) return { found: false, type: "" };
    let cur = obj;
    for (const part of parts) {
      if (cur === null || typeof cur !== "object") {
        return { found: false, type: "" };
      }
      if (Array.isArray(cur)) {
        const idx = Number(part);
        if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) {
          return { found: false, type: "" };
        }
        cur = cur[idx];
      } else if (Object.prototype.hasOwnProperty.call(cur, part)) {
        cur = cur[part];
      } else {
        return { found: false, type: "" };
      }
    }
    const valType =
      cur === null ? "null" : Array.isArray(cur) ? "array" : typeof cur;
    return { found: true, type: valType };
  }

  function parseExpectationSpecs(rawInput, maxCount = 20) {
    const limit = Math.max(1, Math.min(20, Number(maxCount) || 20));
    const rawList = Array.isArray(rawInput)
      ? rawInput
      : String(rawInput ?? "").split(/[\r\n,]+/);
    const out = [];
    const seen = new Set();
    for (const item of rawList) {
      const s = String(item ?? "").trim();
      if (!s || seen.has(s)) continue;
      seen.add(s);
      out.push(s);
      if (out.length >= limit) break;
    }
    return out;
  }

  function evaluateResponseExpectations(response = {}, expectationsInput) {
    const specs = parseExpectationSpecs(expectationsInput);
    const bodyText = String(response?.body ?? "");
    const rawHeaders = response?.headers && typeof response.headers === "object"
      ? response.headers
      : {};
    const lowerHeaders = {};
    Object.entries(rawHeaders).forEach(([k, v]) => {
      lowerHeaders[String(k || "").trim().toLowerCase()] = String(v ?? "");
    });

    let parsedJson = null;
    let isJson = false;
    try {
      const trimmed = bodyText.trim();
      if (trimmed && (trimmed.startsWith("{") || trimmed.startsWith("["))) {
        parsedJson = JSON.parse(trimmed);
        isJson = parsedJson !== null && typeof parsedJson === "object";
      }
    } catch (_e) {
      isJson = false;
    }

    const items = specs.map((spec) => {
      const headerMatch = spec.match(/^(?:header|h)\s*:\s*(.+)$/i);
      if (headerMatch) {
        const expr = headerMatch[1].trim();
        const eqIdx = expr.indexOf("=");
        if (eqIdx > 0) {
          const hk = expr.slice(0, eqIdx).trim().toLowerCase();
          const hv = expr.slice(eqIdx + 1).trim();
          const actual = lowerHeaders[hk];
          const matched =
            typeof actual === "string" &&
            actual.toLowerCase().includes(hv.toLowerCase());
          return {
            raw: spec,
            scope: "header",
            matched,
            statusLabel: matched ? "포함" : "미포함",
            detail: matched
              ? `응답 헤더 '${hk}'에 기대 값 포함`
              : typeof actual === "string"
                ? `응답 헤더 '${hk}'에 '${hv}' 미포함`
                : `응답 헤더 '${hk}' 없음`,
          };
        }
        const hk = expr.toLowerCase();
        const matched = Object.prototype.hasOwnProperty.call(lowerHeaders, hk);
        return {
          raw: spec,
          scope: "header",
          matched,
          statusLabel: matched ? "포함" : "미포함",
          detail: matched
            ? `응답 헤더 '${hk}' 존재`
            : `응답 헤더 '${hk}' 없음`,
        };
      }

      const jsonMatch = spec.match(/^(?:json\s*:\s*|\$\.)(.+)$/i);
      if (jsonMatch) {
        const pathExpr = jsonMatch[1].trim();
        if (!isJson) {
          return {
            raw: spec,
            scope: "json",
            matched: false,
            statusLabel: "미포함",
            detail: "응답 본문이 JSON 형식이 아님",
          };
        }
        const res = hasJsonKeyPath(parsedJson, pathExpr);
        return {
          raw: spec,
          scope: "json",
          matched: res.found,
          statusLabel: res.found ? "포함" : "미포함",
          detail: res.found
            ? `JSON 키 '${pathExpr}' 존재 (${res.type})`
            : `JSON 키 '${pathExpr}' 없음`,
        };
      }

      // Smart plain mode: check JSON key path first if JSON, otherwise body substring
      if (isJson && /^[A-Za-z0-9_$.-]+$/.test(spec)) {
        const res = hasJsonKeyPath(parsedJson, spec);
        if (res.found) {
          return {
            raw: spec,
            scope: "json",
            matched: true,
            statusLabel: "포함",
            detail: `JSON 키 '${spec}' 존재 (${res.type})`,
          };
        }
      }

      const bodyMatched = bodyText.includes(spec);
      return {
        raw: spec,
        scope: "body",
        matched: bodyMatched,
        statusLabel: bodyMatched ? "포함" : "미포함",
        detail: bodyMatched
          ? "응답 본문에 문자열 포함"
          : "응답 본문(및 JSON 키)에 미포함",
      };
    });

    const passedCount = items.filter((it) => it.matched).length;
    const failedCount = items.length - passedCount;
    const allPassed = items.length > 0 && failedCount === 0;
    const summaryText = !items.length
      ? "검증 조건 없음"
      : failedCount === 0
        ? `기대 검증 ${passedCount}/${items.length} 포함`
        : `기대 검증 ${passedCount}/${items.length} (미포함 ${failedCount}건)`;

    return {
      total: items.length,
      passedCount,
      failedCount,
      allPassed,
      items,
      summaryText,
    };
  }

  function suggestExpectationSpecsFromResponse(response = {}, maxKeys = 4) {
    const limit = Math.max(1, Math.min(8, Number(maxKeys) || 4));
    const specs = [];
    const bodyText = String(response?.body ?? "").trim();
    const rawHeaders =
      response?.headers && typeof response.headers === "object"
        ? response.headers
        : {};
    const lowerHeaders = {};
    Object.entries(rawHeaders).forEach(([k, v]) => {
      lowerHeaders[String(k || "").trim().toLowerCase()] = String(v ?? "");
    });

    if (bodyText && bodyText.startsWith("{")) {
      try {
        const parsed = JSON.parse(bodyText);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          const priority = [
            "success",
            "ok",
            "code",
            "status",
            "message",
            "msg",
            "data",
            "result",
            "items",
            "user",
            "id",
          ];
          const allKeys = Object.keys(parsed);
          const ordered = [
            ...priority.filter((k) => allKeys.includes(k)),
            ...allKeys.filter((k) => !priority.includes(k)),
          ];
          ordered.slice(0, limit).forEach((k) => specs.push(k));
        }
      } catch (_e) {
        // non-JSON body
      }
    }

    const ct = lowerHeaders["content-type"] || "";
    if (ct.toLowerCase().includes("json")) {
      specs.push("header:content-type=json");
    } else if (ct.toLowerCase().includes("html")) {
      specs.push("header:content-type=html");
    }
    return specs;
  }

  function suggestQaCandidateValues(currentVal = "") {
    const cur = String(currentVal ?? "").trim();
    const out = [];
    const pushUniq = (v) => {
      const s = String(v ?? "").trim();
      if (s && !out.includes(s)) out.push(s);
    };

    if (!cur) {
      return ["1", "2", "0", "invalid"];
    }
    if (/^-?\d+$/.test(cur)) {
      const n = Number(cur);
      if (Number.isSafeInteger(n)) {
        if (n > 0) pushUniq(n - 1);
        pushUniq(n);
        pushUniq(n + 1);
        pushUniq(0);
        pushUniq(-1);
        pushUniq(999999);
        return out;
      }
    }
    if (
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cur)
    ) {
      pushUniq(cur);
      pushUniq("00000000-0000-0000-0000-000000000000");
      pushUniq("invalid-uuid");
      return out;
    }
    if (/^(true|false)$/i.test(cur)) {
      return ["true", "false", "invalid"];
    }
    const low = cur.toLowerCase();
    const stateGroups = [
      ["open", "pending", "closed"],
      ["active", "inactive", "pending"],
      ["ko", "en", "ja"],
      ["asc", "desc"],
    ];
    for (const grp of stateGroups) {
      if (grp.includes(low)) {
        grp.forEach(pushUniq);
        pushUniq("invalid_value");
        return out;
      }
    }
    pushUniq(cur);
    pushUniq(`${cur}_test`);
    pushUniq("invalid_value");
    return out;
  }

  function tryPrettyBody(raw) {
    const text = String(raw ?? "");
    try {
      const parsed = JSON.parse(text);
      return { isJson: true, parsed, pretty: JSON.stringify(parsed, null, 2) };
    } catch (_e) {
      return { isJson: false, parsed: null, pretty: text };
    }
  }

  function flattenJsonFields(obj, prefix = "", out = {}, depth = 0) {
    if (depth > 6 || obj === null || typeof obj !== "object") {
      if (prefix) out[prefix] = JSON.stringify(obj);
      return out;
    }
    if (Array.isArray(obj)) {
      out[prefix || "$"] = `[Array(${obj.length})]`;
      obj.slice(0, 20).forEach((item, idx) => {
        flattenJsonFields(item, `${prefix}[${idx}]`, out, depth + 1);
      });
      return out;
    }
    const keys = Object.keys(obj);
    if (!keys.length && prefix) {
      out[prefix] = "{}";
      return out;
    }
    keys.forEach((k) => {
      const nextKey = prefix ? `${prefix}.${k}` : k;
      const val = obj[k];
      if (val !== null && typeof val === "object") {
        flattenJsonFields(val, nextKey, out, depth + 1);
      } else {
        out[nextKey] = JSON.stringify(val);
      }
    });
    return out;
  }

  function formatSignedBytes(delta) {
    if (delta === 0) return "0 B";
    const sign = delta > 0 ? "+" : "-";
    return `${sign}${formatBytes(Math.abs(delta))}`;
  }

  function compareApiResponses(baseline, current) {
    const baseBody = String(baseline?.body ?? "");
    const currBody = String(current?.body ?? "");
    const enc = new TextEncoder();
    const baselineBytes = enc.encode(baseBody).length;
    const currentBytes = enc.encode(currBody).length;
    const sizeDelta = currentBytes - baselineBytes;

    const baseStatus = Number(baseline?.status ?? 0);
    const currStatus = Number(current?.status ?? 0);
    const statusChanged = baseStatus !== currStatus;

    const baseFmt = tryPrettyBody(baseBody);
    const currFmt = tryPrettyBody(currBody);
    const jsonDiff = {
      comparable: baseFmt.isJson && currFmt.isJson,
      added: [],
      removed: [],
      changed: [],
    };
    if (jsonDiff.comparable) {
      const baseMap = flattenJsonFields(baseFmt.parsed);
      const currMap = flattenJsonFields(currFmt.parsed);
      const allKeys = Array.from(
        new Set([...Object.keys(baseMap), ...Object.keys(currMap)]),
      ).sort();
      allKeys.forEach((key) => {
        const inBase = Object.prototype.hasOwnProperty.call(baseMap, key);
        const inCurr = Object.prototype.hasOwnProperty.call(currMap, key);
        if (!inBase && inCurr) {
          jsonDiff.added.push({ key, current: currMap[key] });
        } else if (inBase && !inCurr) {
          jsonDiff.removed.push({ key, baseline: baseMap[key] });
        } else if (baseMap[key] !== currMap[key]) {
          jsonDiff.changed.push({
            key,
            baseline: baseMap[key],
            current: currMap[key],
          });
        }
      });
    }

    const baseLines = baseFmt.pretty.split(/\r?\n/);
    const currLines = currFmt.pretty.split(/\r?\n/);
    const maxLen = Math.max(baseLines.length, currLines.length);
    let diffLineCount = 0;
    const sideBySide = [];
    for (let i = 0; i < Math.min(maxLen, 300); i += 1) {
      const left = i < baseLines.length ? baseLines[i] : "";
      const right = i < currLines.length ? currLines[i] : "";
      const changed = left !== right;
      if (changed) diffLineCount += 1;
      sideBySide.push({ line: i + 1, left, right, changed });
    }

    const fieldChanges =
      jsonDiff.added.length + jsonDiff.removed.length + jsonDiff.changed.length;
    const summaryParts = [
      `상태 ${baseStatus || "-"} → ${currStatus || "-"}`,
      `크기 ${formatBytes(baselineBytes)} → ${formatBytes(currentBytes)} (${formatSignedBytes(sizeDelta)})`,
    ];
    if (jsonDiff.comparable) {
      summaryParts.push(
        fieldChanges > 0 ? `필드 차이 ${fieldChanges}건` : "JSON 필드 동일",
      );
    } else {
      summaryParts.push(
        diffLineCount > 0 ? `변경 줄 ${diffLineCount}줄` : "본문 동일",
      );
    }

    const baseHdrMap = {};
    const currHdrMap = {};
    const normResHdrs = (hdrs, out) => {
      Object.entries(hdrs || {}).forEach(([k, v]) => {
        const lk = String(k || "").trim().toLowerCase();
        if (!lk) return;
        out[lk] = /^(set-cookie|authorization|x-api-key|cookie)$/i.test(lk)
          ? "***MASKED***"
          : String(v ?? "");
      });
    };
    normResHdrs(baseline?.headers, baseHdrMap);
    normResHdrs(current?.headers, currHdrMap);
    const headerDiff = { added: [], removed: [], changed: [] };
    const allHdrKeys = Array.from(
      new Set([...Object.keys(baseHdrMap), ...Object.keys(currHdrMap)]),
    ).sort();
    allHdrKeys.forEach((k) => {
      const inB = Object.prototype.hasOwnProperty.call(baseHdrMap, k);
      const inC = Object.prototype.hasOwnProperty.call(currHdrMap, k);
      if (!inB && inC) headerDiff.added.push({ key: k, current: currHdrMap[k] });
      else if (inB && !inC) headerDiff.removed.push({ key: k, baseline: baseHdrMap[k] });
      else if (baseHdrMap[k] !== currHdrMap[k]) {
        headerDiff.changed.push({ key: k, baseline: baseHdrMap[k], current: currHdrMap[k] });
      }
    });

    return {
      baselineStatus: baseStatus,
      currentStatus: currStatus,
      statusChanged,
      baselineBytes,
      currentBytes,
      sizeDelta,
      sizeDeltaLabel: formatSignedBytes(sizeDelta),
      baselinePretty: baseFmt.pretty,
      currentPretty: currFmt.pretty,
      jsonDiff,
      headerDiff,
      sideBySide,
      diffLineCount,
      identical: !statusChanged && baseBody === currBody,
      summaryText: summaryParts.join(" · "),
    };
  }

  function formatCompareHistoryMarkdown(baselineSnap, historyList = []) {
    const baseMethod = baselineSnap?.req?.method || baselineSnap?.draft?.method || "GET";
    const baseUrl = baselineSnap?.req?.url || baselineSnap?.draft?.url || "(미지정)";
    const baseStatus = baselineSnap?.result?.status ?? "-";
    const lines = [
      "# Good ETC API 단건 비교 리포트",
      "",
      `- **기준 요청(Baseline)**: \`${baseMethod} ${baseUrl}\` (HTTP ${baseStatus})`,
      `- **비교 건수**: ${historyList.length}건`,
      "",
      "| # | 요청 | Auth | 상태 | 크기 변화 | 요약 |",
      "| --- | --- | --- | --- | --- | --- |",
    ];
    historyList.forEach((item, idx) => {
      const method = item.req?.method || "GET";
      const url = item.req?.url || "";
      const auth = item.includeAuth === false ? "제외" : "포함";
      const st = `${item.cmp?.baselineStatus ?? "-"} → ${item.cmp?.currentStatus ?? "-"}`;
      const sz = item.cmp?.sizeDeltaLabel || "0 B";
      const sum = String(item.cmp?.summaryText || "").replace(/\|/g, "\\|");
      lines.push(
        `| ${historyList.length - idx} | \`${method} ${url}\` | ${auth} | ${st} | ${sz} | ${sum} |`,
      );
    });
    return lines.join("\n");
  }

  function normalizeExternalRequest(d = {}, normalizeUrlFn) {
    const rawMethod = String(d.method || "GET").trim().toUpperCase();
    const method = ALLOWED_REPLAY_METHODS.includes(rawMethod)
      ? rawMethod
      : "GET";
    const rawUrl = String(d.url || "").trim();
    let cleanUrl = rawUrl;
    const queryLines = [];
    if (rawUrl) {
      try {
        const normalized =
          typeof normalizeUrlFn === "function"
            ? normalizeUrlFn(rawUrl)
            : /^https?:\/\//i.test(rawUrl)
              ? rawUrl
              : `https://${rawUrl}`;
        const parsed = new URL(normalized);
        parsed.searchParams.forEach((v, k) => queryLines.push(`${k}=${v}`));
        if (queryLines.length) {
          parsed.search = "";
          cleanUrl = parsed.toString();
        }
      } catch (_err) {
        // keep raw URL
      }
    }

    let rawHdrLines = [];
    if (d.headers && typeof d.headers === "object" && !Array.isArray(d.headers)) {
      rawHdrLines = Object.entries(d.headers).map(([k, v]) => `${k}: ${v}`);
    } else {
      rawHdrLines = String(d.headers || "").split(/\r?\n/);
    }

    const keptHeaders = [];
    let authType = "none";
    let bearer = "";
    let basicUser = "";
    let basicPass = "";
    let contentType = "";
    let hasMaskedHeader = Boolean(d.headers_masked);

    for (const line of rawHdrLines) {
      const trimmed = String(line || "").trim();
      if (!trimmed) continue;
      const colon = trimmed.indexOf(":");
      if (colon > 0) {
        const k = trimmed.slice(0, colon).trim();
        const v = trimmed.slice(colon + 1).trim();
        const lowK = k.toLowerCase();
        if (lowK === "content-length" || lowK === "host") continue;
        if (/\{\{[^}]+\}\}|\*\*\*MASKED\*\*\*/i.test(v)) {
          hasMaskedHeader = true;
        }
        if (lowK === "content-type") contentType = v.toLowerCase();
        if (lowK === "authorization" && /^bearer\s+/i.test(v)) {
          authType = "bearer";
          bearer = v.replace(/^bearer\s+/i, "").trim();
          continue;
        }
        if (lowK === "authorization" && /^basic\s+/i.test(v)) {
          const b64 = v.replace(/^basic\s+/i, "").trim();
          try {
            const decoded =
              App && typeof App.decodeBase64Text === "function"
                ? App.decodeBase64Text(b64)
                : decodeURIComponent(escape(atob(b64)));
            const idx = decoded.indexOf(":");
            authType = "basic";
            basicUser = idx >= 0 ? decoded.slice(0, idx) : decoded;
            basicPass = idx >= 0 ? decoded.slice(idx + 1) : "";
            continue;
          } catch (_e) {
            // keep raw Authorization header if not valid base64
          }
        }
      }
      keptHeaders.push(trimmed);
    }

    let bodyStr = "";
    if (d.body !== null && d.body !== undefined) {
      if (typeof d.body === "object") {
        try {
          bodyStr = JSON.stringify(d.body, null, 2);
        } catch (_e) {
          bodyStr = String(d.body);
        }
      } else {
        bodyStr = String(d.body);
      }
    }
    const trimmedBody = bodyStr.trim();
    let bodyType = "json";
    if (contentType.includes("x-www-form-urlencoded")) {
      bodyType = "form";
    } else if (
      contentType.includes("json") ||
      trimmedBody.startsWith("{") ||
      trimmedBody.startsWith("[")
    ) {
      bodyType = "json";
    } else if (trimmedBody) {
      bodyType = "text";
    }

    return {
      method,
      url: cleanUrl,
      query: queryLines.join("\n"),
      headers: keptHeaders.join("\n"),
      bodyType,
      body: bodyStr,
      authType,
      bearer,
      basicUser,
      basicPass,
      hasMaskedHeader,
    };
  }

  function buildAiAnalysisPrompt({
    req,
    reqMeta,
    result,
    error,
    formattedBody,
    compareSummary,
    fallbackMethod = "GET",
    fallbackUrl = "",
    fallbackMode = "auto",
    fallbackAuth = "none",
    fallbackBodyType = "json",
  } = {}) {
    const safeReqHeaders = req
      ? apiHistorySafeHeaders(req.headers || {})
      : {};
    const reqHeaderLines = Object.entries(safeReqHeaders)
      .map(([k, v]) => `${k}: ${v}`)
      .join("\n");

    const reqBodyFormatted = req?.body ? tryPrettyBody(req.body).pretty : "";
    const resText = error
      ? `요청 실패: ${error}`
      : String(formattedBody || result?.body || "");

    const sections = [
      "다음 API 요청과 응답 전체를 함께 분석해 주세요.",
      "- 오류/실패가 있다면 요청(메서드, URL, 쿼리, 헤더, 인증, 바디)과 응답(상태 코드, 헤더, 본문)을 대조해 정확한 원인과 수정 방법을 알려주세요.",
      "- 정상 응답이라면 요청 의도, 응답 데이터 구조 요약, 잠재적 개선 사항을 정리해 주세요.",
      "",
      "=== [요청 (Request)] ===",
      `Method & URL: ${req ? `${req.method} ${req.url}` : `${fallbackMethod} ${fallbackUrl}`}`,
      `Mode / Auth / BodyType: ${reqMeta?.mode || fallbackMode} / ${reqMeta?.authType || fallbackAuth} / ${reqMeta?.bodyType || fallbackBodyType}`,
    ];
    if (reqMeta?.query) {
      sections.push(`[Query Params]\n${reqMeta.query}`);
    }
    sections.push(
      `[Request Headers (민감 값 마스킹)]\n${reqHeaderLines || "(없음)"}`,
    );
    sections.push(
      `[Request Body]\n${reqBodyFormatted ? reqBodyFormatted.slice(0, 4000) : "(없음)"}`,
    );

    sections.push("", "=== [응답 (Response)] ===");
    if (result) {
      sections.push(
        `Status: HTTP ${result.status} ${result.statusText || ""} (${result.elapsed ?? 0}ms, ${result.via || "Direct"})`,
      );
      const safeResHeaders = apiHistorySafeHeaders(result.headers || {});
      Object.keys(safeResHeaders).forEach((k) => {
        if (/^set-cookie$/i.test(k)) safeResHeaders[k] = "***MASKED***";
      });
      const resHeaderLines = Object.entries(safeResHeaders)
        .map(([k, v]) => `${k}: ${v}`)
        .join("\n");
      sections.push(
        `[Response Headers (민감 값 마스킹)]\n${resHeaderLines ? resHeaderLines.slice(0, 2000) : "(없음)"}`,
      );
      sections.push(
        `[Response Body]\n${resText ? resText.slice(0, 5000) : "(빈 응답 본문)"}`,
      );
    } else if (error) {
      sections.push("Status: 요청 실패 (네트워크/CORS/프록시 오류)");
      sections.push(`[Error]\n${error}`);
    } else if (resText.trim()) {
      sections.push(`[Response Body]\n${resText.slice(0, 5000)}`);
    } else {
      sections.push("(아직 전송하지 않음 — 요청 구성 자체를 검토해 주세요)");
    }

    if (compareSummary) {
      sections.push("", "=== [기준 응답과 비교 요약] ===", compareSummary);
    }
    return sections.join("\n");
  }

  function isLocalHostName(host) {
    const h = String(host || "").toLowerCase();
    return (
      h === "localhost" ||
      h === "127.0.0.1" ||
      h === "::1" ||
      h.endsWith(".local") ||
      /^10\./.test(h) ||
      /^192\.168\./.test(h) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h)
    );
  }

  function auditApiExchange(req, result) {
    const findings = [];
    const add = (severity, category, title, evidence, remediation, owasp) => {
      findings.push({ severity, category, title, evidence, remediation, owasp });
    };
    let parsedUrl = null;
    try {
      parsedUrl = new URL(req.url);
    } catch (_e) {
      // ignore invalid URL
    }
    const isHttps = parsedUrl?.protocol === "https:";
    const isHttp = parsedUrl?.protocol === "http:";
    const isLocal = isLocalHostName(parsedUrl?.hostname || "");

    if (isHttp) {
      if (isLocal) {
        add(
          "info",
          "전송 보안",
          "로컬/사설 HTTP 개발 환경 요청",
          `현재 요청 프로토콜이 HTTP(${parsedUrl.hostname})입니다.`,
          "운영 배포 시 HTTPS(TLS 1.2+) 및 HSTS를 반드시 적용하세요.",
          "A02:2021 Cryptographic Failures",
        );
      } else {
        add(
          "high",
          "전송 보안",
          "외부 호스트에 암호화되지 않은 HTTP 통신 사용",
          `평문 HTTP 요청: ${parsedUrl.hostname}`,
          "HTTPS로 전환하고 HTTP→HTTPS 리다이렉트를 적용하세요.",
          "A02:2021 Cryptographic Failures",
        );
      }
    }

    if (parsedUrl?.search) {
      const risky = [];
      const keyRe =
        /(^|[_\-.])(pass(word|wd)?|pwd|secret|token|access_?token|refresh_?token|api_?key|apikey|auth|session_?id|jsessionid)($|[_\-.])/i;
      parsedUrl.searchParams.forEach((_v, k) => {
        if (keyRe.test(k) && !risky.includes(k)) risky.push(k);
      });
      if (risky.length) {
        add(
          "high",
          "정보 노출",
          `URL 쿼리스트링에 민감 파라미터 포함 (${risky.join(", ")})`,
          "URL 파라미터는 서버 액세스 로그·브라우저 히스토리에 평문 기록될 수 있습니다.",
          "비밀번호·토큰·API 키는 POST Body 또는 Authorization 헤더로 전달하세요.",
          "A02:2021 Cryptographic Failures",
        );
      }
    }

    const respHdrs = {};
    Object.entries(result?.headers || {}).forEach(([k, v]) => {
      respHdrs[String(k || "").toLowerCase()] = String(v ?? "");
    });
    const ct = (respHdrs["content-type"] || "").toLowerCase();
    const isHtml = ct.includes("html");

    if (isHttps && !respHdrs["strict-transport-security"]) {
      add(
        "medium",
        "보안 헤더",
        "Strict-Transport-Security (HSTS) 헤더 누락",
        "HTTPS 응답에 HSTS 헤더가 설정되지 않았습니다.",
        "Strict-Transport-Security: max-age=31536000; includeSubDomains 헤더를 추가하세요.",
        "A05:2021 Security Misconfiguration",
      );
    }
    if ((respHdrs["x-content-type-options"] || "").toLowerCase() !== "nosniff") {
      add(
        "low",
        "보안 헤더",
        "X-Content-Type-Options: nosniff 헤더 누락",
        "브라우저 MIME 스니핑으로 인한 콘텐츠 해석 오류 위험이 있습니다.",
        "X-Content-Type-Options: nosniff 헤더를 모든 응답에 추가하세요.",
        "A05:2021 Security Misconfiguration",
      );
    }
    if (isHtml) {
      const csp = respHdrs["content-security-policy"] || "";
      if (!csp) {
        add(
          "medium",
          "보안 헤더",
          "Content-Security-Policy (CSP) 헤더 누락",
          "HTML 응답에 CSP 정책이 없습니다.",
          "default-src 'self' 기반 CSP 정책 적용을 권장합니다.",
          "A03:2021 Injection / XSS 방어",
        );
      } else if (
        csp.toLowerCase().includes("'unsafe-inline'") ||
        csp.toLowerCase().includes("'unsafe-eval'")
      ) {
        add(
          "medium",
          "보안 헤더",
          "CSP에 'unsafe-inline' 또는 'unsafe-eval' 포함",
          csp.slice(0, 140),
          "nonce 또는 hash 기반 CSP로 강화하세요.",
          "A03:2021 Injection / XSS 방어",
        );
      }
      if (
        !respHdrs["x-frame-options"] &&
        !csp.toLowerCase().includes("frame-ancestors")
      ) {
        add(
          "medium",
          "보안 헤더",
          "클릭재킹 방어 헤더(X-Frame-Options / frame-ancestors) 누락",
          "외부 사이트 iframe 삽입 공격에 노출될 수 있습니다.",
          "X-Frame-Options: SAMEORIGIN 또는 CSP frame-ancestors 'self'를 설정하세요.",
          "A05:2021 Security Misconfiguration",
        );
      }
    }

    const disclosed = [];
    ["server", "x-powered-by", "x-aspnet-version"].forEach((h) => {
      if (respHdrs[h] && (/\d+\.\d+/.test(respHdrs[h]) || h !== "server")) {
        disclosed.push(`${h}: ${respHdrs[h]}`);
      }
    });
    if (disclosed.length) {
      add(
        "low",
        "정보 노출",
        "서버/프레임워크 버전 정보 헤더 노출",
        disclosed.join(", "),
        "웹서버·프레임워크 설정에서 Server 버전 및 X-Powered-By 헤더를 제거하세요.",
        "A05:2021 Security Misconfiguration",
      );
    }

    const acao = respHdrs["access-control-allow-origin"] || "";
    const acac = (respHdrs["access-control-allow-credentials"] || "").toLowerCase();
    if (acao === "*" && acac === "true") {
      add(
        "high",
        "CORS 정책",
        "위험한 CORS 조합 (Allow-Origin: * + Allow-Credentials: true)",
        "모든 출처에서 인증 자격증명 요청이 허용되도록 잘못 설정되었습니다.",
        "Access-Control-Allow-Origin을 신뢰된 특정 도메인으로 제한하세요.",
        "A05:2021 Security Misconfiguration",
      );
    } else if (acao.toLowerCase() === "null") {
      add(
        "medium",
        "CORS 정책",
        "CORS에서 'null' 출처 허용",
        "Access-Control-Allow-Origin: null 설정이 감지되었습니다.",
        "명시적인 신뢰 도메인 화이트리스트만 허용하세요.",
        "A05:2021 Security Misconfiguration",
      );
    }

    // Passive Set-Cookie flag check (never stores raw cookie values)
    const rawCookie = respHdrs["set-cookie"] || "";
    if (rawCookie) {
      rawCookie
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .forEach((line) => {
          const parts = line.split(";").map((p) => p.trim());
          const cname = (parts[0] || "").split("=")[0].trim() || "cookie";
          const attrs = parts.slice(1).map((a) => a.toLowerCase());
          const hasHttpOnly = attrs.includes("httponly");
          const hasSecure = attrs.includes("secure");
          const hasSameSite = attrs.some((a) => a.startsWith("samesite="));
          const isSess = /(sess|auth|token|jwt|sid|csrf|login)/i.test(cname);
          if (!hasHttpOnly) {
            add(
              isSess ? "high" : "medium",
              "쿠키 보안",
              `쿠키 '${cname}'에 HttpOnly 속성 누락`,
              "XSS 발생 시 스크립트에서 쿠키에 접근할 수 있습니다.",
              `'${cname}' 쿠키에 HttpOnly 플래그를 추가하세요.`,
              "A07:2021 Identification and Authentication Failures",
            );
          }
          if (!hasSecure) {
            add(
              isHttps ? "high" : "info",
              "쿠키 보안",
              `쿠키 '${cname}'에 Secure 속성 누락`,
              isHttps
                ? "HTTPS 응답 쿠키에 Secure 플래그가 누락되었습니다."
                : "HTTPS 운영 배포 시 Secure 플래그가 필수입니다.",
              `'${cname}' 쿠키에 Secure 속성을 설정하세요.`,
              "A02:2021 Cryptographic Failures",
            );
          }
          if (!hasSameSite) {
            add(
              isSess ? "medium" : "low",
              "쿠키 보안",
              `쿠키 '${cname}'에 SameSite 속성 누락`,
              "CSRF 방어를 위해 SameSite 지정이 권장됩니다.",
              `'${cname}' 쿠키에 SameSite=Lax 또는 Strict를 지정하세요.`,
              "A01:2021 Broken Access Control",
            );
          }
        });
    }

    // Error / stack trace leakage check
    const bodyStr = String(result?.body || "").slice(0, 16000);
    const leakPatterns = [
      ["Python Traceback 노출", /Traceback \(most recent call last\):/i],
      ["Java/Spring 스택트레이스 노출", /\b(java\.lang\.\w+Exception|org\.springframework\.|at\s+[\w$.]+\([\w$]+\.java:\d+\))/],
      ["SQL 오류 메시지 노출", /(SQLSTATE\[\w+\]|You have an error in your SQL syntax|ORA-\d{4,5}:|PSQLException|MySqlException|sqlite3\.OperationalError)/i],
      [".NET 예외 스택 노출", /(System\.\w+Exception:|Server Error in '\/' Application)/i],
      ["Node/Express 스택트레이스 노출", /at\s+\S+\s+\((?:\/|[A-Za-z]:\\)[^\n)]+\.(?:js|ts):\d+:\d+\)/],
    ];
    for (const [label, re] of leakPatterns) {
      if (re.test(bodyStr)) {
        add(
          "high",
          "정보 노출",
          label,
          `HTTP ${result.status} 응답 본문에 내부 스택트레이스/오류 상세가 노출되었습니다.`,
          "운영 환경에서 디버그 모드를 끄고 일반화된 오류 응답만 반환하세요.",
          "A05:2021 Security Misconfiguration",
        );
        break;
      }
    }

    const order = { high: 0, medium: 1, low: 2, info: 3 };
    const penalty = { high: 18, medium: 10, low: 4, info: 0 };
    findings.sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9));
    const counts = { high: 0, medium: 0, low: 0, info: 0 };
    let score = 100;
    findings.forEach((f) => {
      counts[f.severity] = (counts[f.severity] || 0) + 1;
      score -= penalty[f.severity] || 0;
    });
    score = Math.max(0, Math.min(100, score));
    const grade =
      counts.high >= 2 || score < 50
        ? "F"
        : counts.high === 1 || score < 65
          ? "D"
          : score < 78
            ? "C"
            : score < 90
              ? "B"
              : "A";
    return { score, grade, counts, findings };
  }

  UI.registerTool({
    id: "api",
    title: "API 스튜디오",
    shortTitle: "API 스튜디오",
    subtitle:
      "HTTP 요청 테스트, cURL 가져오기/복사, 요청 컬렉션 저장, Direct/Proxy 자동 라우팅",
    group: "dev",
    icon: "plug",
    keywords: [
      "api",
      "http",
      "rest",
      "fetch",
      "postman",
      "curl",
      "요청",
      "컬렉션",
    ],
    mount(root, { buildToolHeader, wireToolHeader }) {
      const env = App.detectAppEnvironment();
      const canProxy = env.mode === "lan-http" || env.mode === "launcher-exe";

      root.innerHTML = `
        ${buildToolHeader(this, {
          helpHtml:
            "<div><strong>실무 팁</strong>: Chrome DevTools(Network 탭)에서 <code>Copy as cURL</code>한 명령어를 <strong>cURL 붙여넣기</strong>로 바로 불러올 수 있습니다. 응답 JSON은 상단 버튼으로 <strong>데이터 트리·Diff·AI</strong>에 즉시 넘기세요.</div>",
        })}
        <div class="md-toolbar">
          <div class="stat-strip">
            <span class="badge ${env.badgeClass}">환경: ${App.escapeHtml(env.label)}</span>
            <span class="badge">${canProxy ? "Proxy(/api/http-request) 가능" : "Direct Fetch 모드"}</span>
          </div>
          <div class="bridge-bar">
            <button type="button" class="btn btn-sm" id="btn-api-clone-toggle" title="현재 요청을 복제해 필드 수정 후 단건 재전송 및 기준 응답과 비교">${Icons.svg("diff", "svg-ic-sm")} 요청 복제 · 비교</button>
            <button type="button" class="btn btn-sm" id="btn-api-curl-toggle">${Icons.svg("terminal", "svg-ic-sm")} cURL 붙여넣기</button>
            <button type="button" class="btn btn-sm" id="btn-api-curl-copy">${Icons.svg("copy", "svg-ic-sm")} cURL 복사</button>
            <button type="button" class="btn btn-sm btn-bridge" id="btn-api-save-col">${Icons.svg("bookmark", "svg-ic-sm")} 요청 저장</button>
          </div>
        </div>

        <div id="api-clone-drawer" class="pane-box hidden anim-panel" style="padding:12px;display:flex;flex-direction:column;gap:10px;">
          <div class="pane-head" style="flex-wrap:wrap;gap:8px;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <strong>요청 복제 & 단건 재전송 비교</strong>
              <span id="api-clone-base-badge" class="badge">기준 응답 미설정</span>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
              <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;cursor:pointer;padding:2px 6px;border:1px solid var(--border);border-radius:6px;" title="체크 해제 시 Authorization/Cookie/X-Api-Key 헤더를 이번 단건 전송에서만 제외 (원본 토큰은 유지)">
                <input type="checkbox" id="chk-api-clone-auth" checked /> 인증 헤더 포함
              </label>
              <button type="button" class="btn btn-sm" id="btn-api-clone-pin" title="마지막 정상 응답을 기준 응답으로 고정">📌 현재 응답 기준 고정</button>
              <button type="button" class="btn btn-sm" id="btn-api-clone-reset" title="편집 내용을 기준 요청으로 복원">↺ 기준 복원</button>
              <button type="button" class="btn btn-sm btn-primary" id="btn-api-clone-send" title="수정한 요청을 1회 전송하고 기준 응답과 비교 (Ctrl+Enter)">${Icons.svg("send", "svg-ic-sm")} 단건 재전송 & 비교</button>
              <button type="button" class="btn btn-sm" id="btn-api-clone-close">닫기</button>
            </div>
          </div>
          <div style="display:grid;grid-template-columns:110px 1fr 220px;gap:8px;">
            <select id="api-clone-method" class="field" style="font-weight:800;">
              <option>GET</option><option>POST</option><option>PUT</option><option>PATCH</option><option>DELETE</option><option>HEAD</option><option>OPTIONS</option>
            </select>
            <input id="api-clone-url" class="field is-mono" placeholder="복제된 URL 경로 또는 파라미터를 수정하세요" />
            <input id="api-clone-ct" class="field is-mono" list="api-clone-ct-list" placeholder="Content-Type (비우면 원본)" />
            <datalist id="api-clone-ct-list">
              <option value="application/json"></option>
              <option value="application/x-www-form-urlencoded"></option>
              <option value="text/plain"></option>
              <option value="application/xml"></option>
            </datalist>
          </div>
          <div id="api-clone-quick-bar" style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:11.5px;padding:6px 8px;border:1px dashed var(--border);border-radius:8px;background:var(--surface-2);">
            <span class="muted">빠른 경로 편집:</span>
            <div id="api-clone-seg-chips" style="display:inline-flex;flex-wrap:wrap;gap:4px;"></div>
            <div id="api-clone-seg-editor" class="hidden" style="display:inline-flex;gap:4px;align-items:center;">
              <input id="api-clone-seg-val" class="field is-mono" style="width:120px;padding:3px 6px;font-size:11.5px;" placeholder="새 값" />
              <button type="button" class="btn btn-sm" id="btn-api-clone-seg-apply">경로 반영</button>
            </div>
            <div id="api-clone-json-quick" class="hidden" style="display:inline-flex;gap:4px;align-items:center;margin-left:auto;">
              <span class="muted">JSON 키:</span>
              <select id="api-clone-json-key" class="field is-mono" style="width:120px;padding:3px 6px;font-size:11.5px;"></select>
              <input id="api-clone-json-val" class="field is-mono" style="width:110px;padding:3px 6px;font-size:11.5px;" placeholder="새 값" />
              <button type="button" class="btn btn-sm" id="btn-api-clone-json-apply">필드 반영</button>
            </div>
          </div>
          <div class="form-grid-2" style="gap:8px;">
            <textarea id="api-clone-query" class="field is-mono" style="min-height:108px;" placeholder="Query (한 줄에 하나씩 key=value)"></textarea>
            <textarea id="api-clone-headers" class="field is-mono" style="min-height:108px;" placeholder="Headers (Key: Value)"></textarea>
          </div>
          <textarea id="api-clone-body" class="field is-mono" style="min-height:110px;" placeholder="Body (GET/HEAD/OPTIONS 전송 시 자동 생략)"></textarea>
          <details id="api-qa-batch-box" class="api-qa-box">
            <summary class="api-qa-summary">
              <span>🧪 QA 비교 (경로·쿼리 후보 값 / 메서드·헤더 호환성 · 최대 ${MAX_QA_CANDIDATES}건)</span>
              <span style="display:inline-flex;align-items:center;gap:8px;">
                <span id="api-qa-progress-badge" class="badge">대기 중</span>
                <span class="api-qa-chevron"></span>
              </span>
            </summary>
            <div class="api-qa-body">
              <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;">
                <div class="pill-tabs" id="api-qa-mode-tabs">
                  <button type="button" class="pill-tab is-active" data-qamode="candidate" style="min-height:26px;padding:0 10px;font-size:11.5px;">경로·쿼리 후보 값</button>
                  <button type="button" class="pill-tab" data-qamode="compat" style="min-height:26px;padding:0 10px;font-size:11.5px;">메서드·헤더 호환성</button>
                </div>
                <div style="display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <span id="api-qa-count-badge" class="muted" style="font-size:11.5px;">0 / ${MAX_QA_CANDIDATES}개</span>
                  <select id="api-qa-exec-mode" class="field" style="width:142px;padding:3px 6px;min-height:28px;font-size:11.5px;" title="순차 실행 또는 최대 ${QA_PARALLEL_CONCURRENCY}건 동시 병렬 실행 선택">
                    <option value="sequential">순차 실행</option>
                    <option value="parallel">병렬 실행 (동시 ${QA_PARALLEL_CONCURRENCY})</option>
                  </select>
                  <label id="api-qa-interval-wrap" style="display:inline-flex;align-items:center;gap:4px;color:var(--muted);font-size:11.5px;" title="순차 요청 간 간격 (기본 ${DEFAULT_QA_INTERVAL_MS}ms, 최소 ${MIN_QA_INTERVAL_MS}ms)">
                    간격(ms)
                    <input id="api-qa-interval" type="number" class="field is-mono" min="${MIN_QA_INTERVAL_MS}" max="5000" step="1" value="${DEFAULT_QA_INTERVAL_MS}" style="width:70px;padding:3px 6px;font-size:11.5px;" />
                  </label>
                </div>
              </div>

              <div id="api-qa-pane-candidate" style="display:flex;flex-direction:column;gap:8px;">
                <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
                  <span class="badge">1. 대상 선택</span>
                  <select id="api-qa-target-type" class="field" style="width:140px;padding:4px 8px;font-size:12px;">
                    <option value="path">경로 세그먼트</option>
                    <option value="query">쿼리 파라미터</option>
                  </select>
                  <select id="api-qa-path-index" class="field is-mono" style="min-width:170px;flex:1;padding:4px 8px;font-size:12px;"></select>
                  <input id="api-qa-query-key" class="field is-mono hidden" list="api-qa-query-keys" style="min-width:170px;flex:1;padding:4px 8px;font-size:12px;" placeholder="쿼리 키 입력 (예: status, id, page)" />
                  <datalist id="api-qa-query-keys"></datalist>
                </div>
                <div style="display:flex;flex-direction:column;gap:4px;">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
                    <span class="badge">2. 후보 값 입력 (쉼표 또는 줄바꿈 구분 · 최대 ${MAX_QA_CANDIDATES}개)</span>
                    <div style="display:inline-flex;gap:5px;">
                      <button type="button" class="btn btn-sm" id="btn-api-qa-autofill" style="padding:2px 8px;font-size:11px;" title="현재 선택된 경로/쿼리 값의 타입을 분석해 정상·경계 QA 후보 값을 자동 입력합니다">✨ 경계값 자동 채우기</button>
                      <button type="button" class="btn btn-sm btn-bridge" id="btn-api-qa-ai-suggest" style="padding:2px 8px;font-size:11px;" title="AI 어시스턴트에게 이 API의 회귀 테스트용 후보 값과 기대 응답 키 제안을 요청합니다">🤖 AI 케이스 제안</button>
                    </div>
                  </div>
                  <textarea id="api-qa-values" class="field is-mono" style="min-height:66px;font-size:12px;" placeholder="예: 1, 2, 3 또는 한 줄에 하나씩 입력 (예: active, pending, archived)"></textarea>
                </div>
              </div>

              <div id="api-qa-pane-compat" class="hidden" style="display:flex;flex-direction:column;gap:7px;">
                <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
                  <span class="badge">1. HTTP 메서드</span>
                  ${["GET", "POST", "PUT", "PATCH", "HEAD", "OPTIONS"]
                    .map(
                      (m) =>
                        `<label style="display:inline-flex;align-items:center;gap:3px;padding:2px 7px;border:1px solid var(--border);border-radius:6px;cursor:pointer;font-family:var(--font-mono);font-size:11.5px;"><input type="checkbox" data-qa-method="${m}" ${m === "GET" || m === "POST" || m === "OPTIONS" ? "checked" : ""} /> ${m}</label>`,
                    )
                    .join("")}
                </div>
                <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
                  <span class="badge">2. Content-Type</span>
                  <label style="display:inline-flex;align-items:center;gap:3px;padding:2px 7px;border:1px solid var(--border);border-radius:6px;cursor:pointer;font-size:11.5px;"><input type="checkbox" data-qa-ct="" checked /> 원본 유지</label>
                  <label style="display:inline-flex;align-items:center;gap:3px;padding:2px 7px;border:1px solid var(--border);border-radius:6px;cursor:pointer;font-family:var(--font-mono);font-size:11.5px;"><input type="checkbox" data-qa-ct="application/json" /> application/json</label>
                  <label style="display:inline-flex;align-items:center;gap:3px;padding:2px 7px;border:1px solid var(--border);border-radius:6px;cursor:pointer;font-family:var(--font-mono);font-size:11.5px;"><input type="checkbox" data-qa-ct="application/x-www-form-urlencoded" /> form-urlencoded</label>
                  <label style="display:inline-flex;align-items:center;gap:3px;padding:2px 7px;border:1px solid var(--border);border-radius:6px;cursor:pointer;font-family:var(--font-mono);font-size:11.5px;"><input type="checkbox" data-qa-ct="text/plain" /> text/plain</label>
                </div>
                <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
                  <span class="badge">3. 인증 헤더</span>
                  <label style="display:inline-flex;align-items:center;gap:3px;padding:2px 7px;border:1px solid var(--border);border-radius:6px;cursor:pointer;font-size:11.5px;"><input type="checkbox" data-qa-auth="true" checked /> 인증 포함 (Auth)</label>
                  <label style="display:inline-flex;align-items:center;gap:3px;padding:2px 7px;border:1px solid var(--border);border-radius:6px;cursor:pointer;font-size:11.5px;"><input type="checkbox" data-qa-auth="false" /> 인증 제외 (NoAuth)</label>
                </div>
              </div>

              <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;">
                <div id="api-qa-preview" class="muted is-mono" style="font-size:11px;flex:1;min-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                  대상과 조건을 선택하면 실행될 요청 미리보기가 표시됩니다.
                </div>
                <div style="display:flex;gap:6px;align-items:center;">
                  <button type="button" class="btn btn-sm btn-primary" id="btn-api-qa-run">▶ 순차 비교 실행</button>
                  <button type="button" class="btn btn-sm btn-danger hidden" id="btn-api-qa-stop">■ 중지</button>
                </div>
              </div>
            </div>
          </details>
        </div>

        <div id="api-curl-drawer" class="pane-box hidden anim-panel" style="padding:12px;">
          <div class="pane-head">
            <strong>cURL 명령어 자동 파싱</strong>
            <div style="display:flex;gap:6px;">
              <button type="button" class="btn btn-sm btn-primary" id="btn-api-curl-apply">파싱 후 적용</button>
              <button type="button" class="btn btn-sm" id="btn-api-curl-close">닫기</button>
            </div>
          </div>
          <textarea id="api-curl-input" class="field is-mono" style="min-height:130px;" placeholder="curl 'https://api.example.com/v1/items?page=1' -X POST -H 'Authorization: Bearer ...' --data-raw '{&quot;name&quot;:&quot;test&quot;}'"></textarea>
        </div>

        <div class="api-url-bar">
          <select id="api-method" class="field" style="font-weight:800;">
            <option>GET</option><option>POST</option><option>PUT</option><option>PATCH</option><option>DELETE</option><option>HEAD</option><option>OPTIONS</option>
          </select>
          <input id="api-url" class="field is-mono" placeholder="https://jsonplaceholder.typicode.com/todos/1" value="https://jsonplaceholder.typicode.com/todos/1" />
          <select id="api-mode" class="field">
            <option value="auto">자동(Auto)</option>
            <option value="direct">직접(Direct)</option>
            <option value="proxy" ${canProxy ? "" : "disabled"}>프록시(Proxy)</option>
          </select>
          <button type="button" class="btn btn-primary" id="btn-api-send" title="요청 전송 (Ctrl+Enter)">${Icons.svg("send", "svg-ic-sm")} 전송</button>
        </div>

        <div class="split-pane api-split-pane" id="api-split-pane">
          <div class="pane-box api-req-box">
            <div class="pill-tabs" id="api-req-tabs">
              <button type="button" class="pill-tab is-active" data-rtab="query">Query</button>
              <button type="button" class="pill-tab" data-rtab="headers">Headers</button>
              <button type="button" class="pill-tab" data-rtab="auth">Auth</button>
              <button type="button" class="pill-tab" data-rtab="body">Body</button>
              <button type="button" class="pill-tab" data-rtab="collections">저장됨</button>
              <button type="button" class="pill-tab" data-rtab="history">히스토리</button>
            </div>
            <div data-rpane="query" class="api-req-pane anim-panel">
              <textarea id="api-query" class="field is-mono" placeholder="한 줄에 하나씩 key=value 또는 key: value"></textarea>
            </div>
            <div data-rpane="headers" class="api-req-pane hidden anim-panel">
              <textarea id="api-headers" class="field is-mono" placeholder="Accept: application/json"></textarea>
            </div>
            <div data-rpane="auth" class="api-req-pane hidden anim-panel">
              <select id="api-auth-type" class="field">
                <option value="none">인증 없음</option>
                <option value="bearer">Bearer Token</option>
                <option value="basic">Basic Auth</option>
              </select>
              <div id="api-auth-bearer" class="hidden">
                <input id="api-bearer-token" class="field is-mono" placeholder="Bearer 토큰 입력" />
              </div>
              <div id="api-auth-basic" class="hidden form-grid-2">
                <input id="api-basic-user" class="field" placeholder="사용자명" />
                <input id="api-basic-pass" type="password" class="field" placeholder="비밀번호" />
              </div>
            </div>
            <div data-rpane="body" class="api-req-pane hidden anim-panel">
              <div style="display:flex;gap:8px;align-items:center;">
                <select id="api-body-type" class="field" style="flex:1;">
                  <option value="json">JSON (application/json)</option>
                  <option value="text">Plain Text</option>
                  <option value="form">Form URL Encoded</option>
                </select>
                <button type="button" class="btn btn-sm" id="btn-api-format-body">JSON 정렬</button>
              </div>
              <textarea id="api-body" class="field is-mono" placeholder='{"key":"value"}'></textarea>
            </div>
            <div data-rpane="collections" class="api-req-pane hidden anim-panel">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <span class="badge">자주 쓰는 요청 컬렉션 (로컬 저장)</span>
                <button type="button" class="btn btn-sm btn-primary" id="btn-api-save-col-inline">+ 현재 요청 저장</button>
              </div>
              <div id="api-col-list" class="api-history-list"></div>
            </div>
            <div data-rpane="history" class="api-req-pane hidden anim-panel">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <span class="badge">최근 요청 (민감 헤더 마스킹)</span>
                <button type="button" class="btn btn-sm btn-danger" id="btn-api-clear-hist">기록 비우기</button>
              </div>
              <div id="api-history-list" class="api-history-list"></div>
            </div>
          </div>

          <div class="pane-box">
            <div class="pane-head">
              <strong>응답 (Response)</strong>
              <div class="stat-strip">
                <span id="api-status-badge" class="badge">대기 중</span>
                <span id="api-size-badge" class="badge hidden">0 B</span>
                <button type="button" class="btn btn-sm" id="btn-api-res-expand" title="응답·기준 비교 영역을 전체 너비로 넓게 보기">⤢ 넓게 보기</button>
              </div>
            </div>
            <div class="md-toolbar">
              <div class="pill-tabs" id="api-res-tabs">
                <button type="button" class="pill-tab is-active" data-restab="body">Body</button>
                <button type="button" class="pill-tab" data-restab="headers">Headers</button>
                <button type="button" class="pill-tab" data-restab="compare" id="tab-api-res-compare">기준 비교</button>
                <button type="button" class="pill-tab" data-restab="security" id="tab-api-res-sec">보안 점검</button>
              </div>
              <div class="bridge-bar">
                <button type="button" class="btn btn-sm btn-bridge" id="btn-api-to-json" title="응답을 데이터·비교 스튜디오 JSON 트리에서 보기">${Icons.svg("braces", "svg-ic-sm")} 트리 보기</button>
                <button type="button" class="btn btn-sm btn-bridge" id="btn-api-to-diff" title="응답을 스마트 Diff 비교창으로 보내기">${Icons.svg("diff", "svg-ic-sm")} Diff 비교</button>
                <button type="button" class="btn btn-sm btn-bridge" id="btn-api-to-ai" title="요청과 응답 전체를 AI 어시스턴트에게 원인 분석 요청">${Icons.svg("bot", "svg-ic-sm")} AI 분석</button>
                <button type="button" class="btn btn-sm" id="btn-api-copy-res">${Icons.svg("copy", "svg-ic-sm")} 복사</button>
              </div>
            </div>
            <div id="api-expect-bar" style="display:flex;flex-direction:column;gap:6px;padding:7px 9px;border:1px solid var(--border);border-radius:8px;background:var(--surface-2);">
              <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                <span class="badge" title="쉼표로 여러 기대 조건 입력: JSON 키(data.user.id), 본문 문구, 또는 header:content-type=json">✅ 응답 검증</span>
                <input id="api-expect-input" class="field is-mono" style="flex:1;min-width:180px;padding:4px 8px;min-height:30px;font-size:11.5px;" placeholder="기대 키/문자열 입력 (예: success, data.user.id, header:content-type=json)" />
                <span id="api-expect-badge" class="badge">미설정</span>
              </div>
              <div id="api-expect-results" class="hidden" style="display:flex;flex-wrap:wrap;gap:5px;align-items:center;font-size:11px;"></div>
            </div>
            <pre id="api-res-body" class="code-output"></pre>
            <pre id="api-res-headers" class="code-output hidden"></pre>
            <div id="api-res-compare" class="api-compare-pane hidden"></div>
            <div id="api-res-security" class="code-output hidden" style="white-space:normal;font-family:inherit;"></div>
          </div>
        </div>
      `;
      wireToolHeader(root);

      const methodEl = root.querySelector("#api-method");
      const urlEl = root.querySelector("#api-url");
      const modeEl = root.querySelector("#api-mode");
      const queryEl = root.querySelector("#api-query");
      const headersEl = root.querySelector("#api-headers");
      const authTypeEl = root.querySelector("#api-auth-type");
      const bearerEl = root.querySelector("#api-bearer-token");
      const basicUserEl = root.querySelector("#api-basic-user");
      const basicPassEl = root.querySelector("#api-basic-pass");
      const bodyTypeEl = root.querySelector("#api-body-type");
      const bodyEl = root.querySelector("#api-body");
      const resBodyEl = root.querySelector("#api-res-body");
      const resHeadersEl = root.querySelector("#api-res-headers");
      const resCompareEl = root.querySelector("#api-res-compare");
      const resCompareTabBtn = root.querySelector("#tab-api-res-compare");
      const resSecurityEl = root.querySelector("#api-res-security");
      const resSecTabBtn = root.querySelector("#tab-api-res-sec");
      const splitPaneEl = root.querySelector("#api-split-pane");
      const resExpandBtn = root.querySelector("#btn-api-res-expand");
      const expectInputEl = root.querySelector("#api-expect-input");
      const expectBadgeEl = root.querySelector("#api-expect-badge");
      const expectResultsEl = root.querySelector("#api-expect-results");
      const statusBadge = root.querySelector("#api-status-badge");
      const sizeBadge = root.querySelector("#api-size-badge");
      const histListEl = root.querySelector("#api-history-list");
      const colListEl = root.querySelector("#api-col-list");
      const curlDrawer = root.querySelector("#api-curl-drawer");
      const curlInput = root.querySelector("#api-curl-input");
      const cloneDrawer = root.querySelector("#api-clone-drawer");
      const cloneBaseBadge = root.querySelector("#api-clone-base-badge");
      const cloneMethodEl = root.querySelector("#api-clone-method");
      const cloneUrlEl = root.querySelector("#api-clone-url");
      const cloneCtEl = root.querySelector("#api-clone-ct");
      const cloneQueryEl = root.querySelector("#api-clone-query");
      const cloneHeadersEl = root.querySelector("#api-clone-headers");
      const cloneBodyEl = root.querySelector("#api-clone-body");
      const cloneAuthChk = root.querySelector("#chk-api-clone-auth");
      const cloneSegChipsEl = root.querySelector("#api-clone-seg-chips");
      const cloneSegEditorEl = root.querySelector("#api-clone-seg-editor");
      const cloneSegValEl = root.querySelector("#api-clone-seg-val");
      const cloneJsonQuickEl = root.querySelector("#api-clone-json-quick");
      const cloneJsonKeyEl = root.querySelector("#api-clone-json-key");
      const cloneJsonValEl = root.querySelector("#api-clone-json-val");
      const cloneSendBtn = root.querySelector("#btn-api-clone-send");
      const qaModeTabsEl = root.querySelector("#api-qa-mode-tabs");
      const qaPaneCandidateEl = root.querySelector("#api-qa-pane-candidate");
      const qaPaneCompatEl = root.querySelector("#api-qa-pane-compat");
      const qaTargetTypeEl = root.querySelector("#api-qa-target-type");
      const qaPathIndexEl = root.querySelector("#api-qa-path-index");
      const qaQueryKeyEl = root.querySelector("#api-qa-query-key");
      const qaQueryKeysListEl = root.querySelector("#api-qa-query-keys");
      const qaExecModeEl = root.querySelector("#api-qa-exec-mode");
      const qaIntervalWrapEl = root.querySelector("#api-qa-interval-wrap");
      const qaIntervalEl = root.querySelector("#api-qa-interval");
      const qaValuesEl = root.querySelector("#api-qa-values");
      const qaCountBadgeEl = root.querySelector("#api-qa-count-badge");
      const qaPreviewEl = root.querySelector("#api-qa-preview");
      const qaProgressBadgeEl = root.querySelector("#api-qa-progress-badge");
      const qaBatchBoxEl = root.querySelector("#api-qa-batch-box");
      const qaAutofillBtn = root.querySelector("#btn-api-qa-autofill");
      const qaAiSuggestBtn = root.querySelector("#btn-api-qa-ai-suggest");
      const qaRunBtn = root.querySelector("#btn-api-qa-run");
      const qaStopBtn = root.querySelector("#btn-api-qa-stop");

      const sendBtn = root.querySelector("#btn-api-send");
      const aiBtn = root.querySelector("#btn-api-to-ai");
      const tabQueryBtn = root.querySelector('[data-rtab="query"]');
      const tabHeadersBtn = root.querySelector('[data-rtab="headers"]');
      const tabAuthBtn = root.querySelector('[data-rtab="auth"]');
      const tabBodyBtn = root.querySelector('[data-rtab="body"]');

      let lastResponse = null;
      let baselineSnapshot = null;
      let lastCompareSummary = "";
      let lastCompareRenderArgs = null;
      let compareDiffOnly = false;
      let compareHistChangedOnly = false;
      let compareHistory = [];
      let activeCompareId = "";
      let selectedSegIndex = -1;
      let activeController = null;
      let qaBatchMode = "candidate";
      let qaBatchRunning = false;
      let qaBatchCancelled = false;

      if (resExpandBtn && splitPaneEl) {
        resExpandBtn.onclick = () => {
          const isWide = splitPaneEl.classList.toggle("is-res-wide");
          resExpandBtn.textContent = isWide ? "⤡ 기본 보기" : "⤢ 넓게 보기";
        };
      }

      function setAiBtnEmphasis(isError) {
        if (!aiBtn) return;
        aiBtn.classList.toggle("btn-primary", Boolean(isError));
        aiBtn.classList.toggle("btn-bridge", !isError);
        aiBtn.innerHTML = isError
          ? `${Icons.svg("bot", "svg-ic-sm")} AI 원인 분석`
          : `${Icons.svg("bot", "svg-ic-sm")} AI 분석`;
      }

      function renderExpectationResults(resultObj) {
        if (!expectBadgeEl || !expectResultsEl) return null;
        const specText = expectInputEl ? expectInputEl.value : "";
        const specs = parseExpectationSpecs(specText);
        if (!specs.length) {
          expectBadgeEl.className = "badge";
          expectBadgeEl.textContent = "미설정";
          expectResultsEl.classList.add("hidden");
          expectResultsEl.innerHTML = "";
          return null;
        }
        if (!resultObj) {
          expectBadgeEl.className = "badge";
          expectBadgeEl.textContent = `조건 ${specs.length}건 대기`;
          expectResultsEl.classList.add("hidden");
          expectResultsEl.innerHTML = "";
          return null;
        }
        const ev = evaluateResponseExpectations(resultObj, specs);
        expectBadgeEl.className = `badge ${ev.failedCount === 0 ? "badge-ok" : "badge-danger"}`;
        expectBadgeEl.textContent =
          ev.failedCount === 0
            ? `${ev.passedCount}/${ev.total} 포함 ✓`
            : `${ev.passedCount}/${ev.total} · 미포함 ${ev.failedCount}건`;

        const chips = ev.items
          .map(
            (it) =>
              `<span class="badge ${it.matched ? "badge-ok" : "badge-danger"}" title="${App.escapeHtml(it.detail)}">${it.matched ? "✓" : "✗"} ${App.escapeHtml(it.raw)} (${it.statusLabel})</span>`,
          )
          .join("");
        const quickActions =
          ev.failedCount > 0
            ? `<span style="margin-left:auto;display:inline-flex;gap:4px;">
                 <button type="button" class="btn btn-sm" id="btn-api-expect-diff" style="padding:2px 7px;font-size:11px;">Diff 비교</button>
                 <button type="button" class="btn btn-sm btn-primary" id="btn-api-expect-ai" style="padding:2px 7px;font-size:11px;">AI 원인 분석</button>
               </span>`
            : "";
        expectResultsEl.innerHTML = chips + quickActions;
        expectResultsEl.classList.remove("hidden");

        expectResultsEl.querySelector("#btn-api-expect-diff")?.addEventListener("click", () => {
          root.querySelector("#btn-api-to-diff")?.click();
        });
        expectResultsEl.querySelector("#btn-api-expect-ai")?.addEventListener("click", () => {
          if (!lastResponse) return;
          const missing = ev.items
            .filter((x) => !x.matched)
            .map((x) => `- ${x.raw}: ${x.detail}`)
            .join("\n");
          const prompt = buildAiAnalysisPrompt({
            req: lastResponse.req,
            result: lastResponse.result,
            error: lastResponse.error,
            compareSummary: `${ev.summaryText}\n미포함 항목:\n${missing}`,
          });
          UI.sendToTool("ai", {
            role: "code",
            prompt,
            autoSend: true,
          });
        });
        return ev;
      }

      expectInputEl?.addEventListener("input", () => {
        renderExpectationResults(lastResponse?.result || null);
        if (lastCompareRenderArgs) {
          renderCompareView(
            lastCompareRenderArgs.baseSnap,
            lastCompareRenderArgs.currentReq,
            lastCompareRenderArgs.currentResult,
          );
        }
      });

      function renderSecurityAudit(audit) {
        if (!resSecurityEl) return;
        if (!audit) {
          resSecurityEl.innerHTML = `<div class="todo-empty">API 요청을 전송하면 응답 보안 헤더·쿠키 속성·CORS·정보 노출 여부를 패시브 진단합니다.</div>`;
          if (resSecTabBtn) resSecTabBtn.textContent = "보안 점검";
          return;
        }
        const warnCnt = (audit.counts.high || 0) + (audit.counts.medium || 0);
        if (resSecTabBtn) {
          resSecTabBtn.textContent = warnCnt
            ? `보안 점검 (${warnCnt})`
            : "보안 점검 ✓";
        }
        const gradeBadge =
          audit.grade === "A" || audit.grade === "B"
            ? "badge-ok"
            : audit.grade === "C"
              ? "badge-warn"
              : "badge-danger";
        const rows = audit.findings.length
          ? audit.findings
              .map((f) => {
                const cls =
                  f.severity === "high"
                    ? "badge-danger"
                    : f.severity === "medium"
                      ? "badge-warn"
                      : f.severity === "low"
                        ? "badge-info"
                        : "";
                return `
                  <div style="border:1px solid var(--border);border-radius:8px;padding:8px 10px;margin-bottom:8px;background:var(--surface-2,transparent);">
                    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:4px;">
                      <span class="badge ${cls}">${App.escapeHtml(f.severity.toUpperCase())}</span>
                      <span class="badge">${App.escapeHtml(f.category)}</span>
                      <strong>${App.escapeHtml(f.title)}</strong>
                    </div>
                    <div style="font-size:12px;opacity:.85;margin-bottom:2px;">근거: ${App.escapeHtml(f.evidence)}</div>
                    <div style="font-size:12px;opacity:.9;">조치: ${App.escapeHtml(f.remediation)}</div>
                  </div>`;
              })
              .join("")
          : `<div class="todo-empty">✅ 탐지된 주요 패시브 보안 취약점이 없습니다.</div>`;

        resSecurityEl.innerHTML = `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <span class="badge ${gradeBadge}">보안 등급 ${App.escapeHtml(audit.grade)} (${audit.score}점)</span>
              <span class="badge badge-danger">High ${audit.counts.high}</span>
              <span class="badge badge-warn">Medium ${audit.counts.medium}</span>
              <span class="badge badge-info">Low ${audit.counts.low}</span>
              <span class="badge">Info ${audit.counts.info}</span>
            </div>
            <button type="button" class="btn btn-sm btn-primary" id="btn-api-sec-ai">${Icons.svg("bot", "svg-ic-sm")} AI 보안 수정 가이드</button>
          </div>
          ${rows}`;

        const secAiBtn = resSecurityEl.querySelector("#btn-api-sec-ai");
        if (secAiBtn) {
          secAiBtn.onclick = () => {
            const req = lastResponse?.req;
            const summaryLines = audit.findings.map(
              (f, idx) =>
                `${idx + 1}. [${f.severity.toUpperCase()}] (${f.category}) ${f.title}\n   - 근거: ${f.evidence}\n   - 권장 조치: ${f.remediation}`,
            );
            const prompt = [
              "아래는 개발 중인 웹 API의 패시브 보안 진단 결과입니다(민감 토큰/쿠키 값은 마스킹됨).",
              "각 항목의 보안 위험을 쉽게 설명하고, 실무에서 바로 적용할 수 있는 백엔드/웹서버 설정 수정 코드를 우선순위(High → Medium → Low) 순으로 제안해 주세요.",
              "",
              `대상: ${req ? `${req.method} ${req.url}` : `${methodEl.value} ${urlEl.value}`}`,
              `보안 등급: ${audit.grade} (${audit.score} / 100점)`,
              "",
              summaryLines.length
                ? summaryLines.join("\n")
                : "탐지된 취약점이 없습니다. 추가 보안 강화 체크리스트를 제안해 주세요.",
            ].join("\n");
            UI.sendToTool("ai", {
              role: "code",
              prompt,
              autoSend: true,
              toast: "보안 진단 결과를 AI 어시스턴트로 전달해 수정 가이드를 생성합니다.",
            });
          };
        }
      }

      function resetResponseView() {
        lastResponse = null;
        statusBadge.className = "badge";
        statusBadge.textContent = "대기 중";
        sizeBadge.classList.add("hidden");
        sizeBadge.textContent = "0 B";
        resBodyEl.textContent = "";
        resHeadersEl.textContent = "";
        renderSecurityAudit(null);
        setAiBtnEmphasis(false);
      }

      function updateReqTabBadges() {
        const qCount = parseKeyValuePairs(queryEl.value).length;
        const hCount = Object.keys(parseKeyValueLines(headersEl.value)).length;
        const hasAuth =
          (authTypeEl.value === "bearer" && Boolean(bearerEl.value.trim())) ||
          (authTypeEl.value === "basic" && Boolean(basicUserEl.value.trim()));
        const hasBody = Boolean(bodyEl.value.trim());
        if (tabQueryBtn)
          tabQueryBtn.textContent = qCount ? `Query (${qCount})` : "Query";
        if (tabHeadersBtn)
          tabHeadersBtn.textContent = hCount ? `Headers (${hCount})` : "Headers";
        if (tabAuthBtn)
          tabAuthBtn.textContent = hasAuth ? "Auth ●" : "Auth";
        if (tabBodyBtn)
          tabBodyBtn.textContent = hasBody ? "Body ●" : "Body";
      }

      function autoSelectRelevantTab() {
        if (bodyEl.value.trim()) switchReqTab("body");
        else if (queryEl.value.trim()) switchReqTab("query");
        else if (headersEl.value.trim()) switchReqTab("headers");
        else switchReqTab("query");
      }

      function applyLoadedRequest(data, { autoSwitchTab = true } = {}) {
        methodEl.value = String(data.method || "GET").toUpperCase();
        urlEl.value = data.url || "";
        queryEl.value = data.query || "";
        headersEl.value =
          typeof data.headers === "string"
            ? data.headers
            : Object.entries(data.headers || {})
                .map(([k, v]) => `${k}: ${v}`)
                .join("\n");
        bodyEl.value = data.body || "";
        if (data.bodyType) {
          bodyTypeEl.value = data.bodyType;
        }
        authTypeEl.value = data.authType || "none";
        bearerEl.value = data.bearer || "";
        basicUserEl.value = data.basicUser || "";
        basicPassEl.value = data.basicPass || "";
        syncAuthVisibility();
        resetResponseView();
        updateReqTabBadges();
        if (autoSwitchTab) autoSelectRelevantTab();
        UI.flashElement(urlEl);
      }

      function switchReqTab(target) {
        root
          .querySelectorAll("[data-rtab]")
          .forEach((b) =>
            b.classList.toggle("is-active", b.dataset.rtab === target),
          );
        root
          .querySelectorAll("[data-rpane]")
          .forEach((p) =>
            p.classList.toggle("hidden", p.dataset.rpane !== target),
          );
      }

      root.querySelectorAll("[data-rtab]").forEach((btn) => {
        btn.onclick = () => switchReqTab(btn.dataset.rtab);
      });

      function switchResTab(target) {
        root.querySelectorAll("[data-restab]").forEach((b) => {
          b.classList.toggle("is-active", b.dataset.restab === target);
        });
        resBodyEl.classList.toggle("hidden", target !== "body");
        resHeadersEl.classList.toggle("hidden", target !== "headers");
        resCompareEl?.classList.toggle("hidden", target !== "compare");
        resSecurityEl?.classList.toggle("hidden", target !== "security");
      }

      root.querySelectorAll("[data-restab]").forEach((btn) => {
        btn.onclick = () => switchResTab(btn.dataset.restab);
      });

      function captureCurrentDraft() {
        return cloneRequestDraft({
          method: methodEl.value,
          url: urlEl.value.trim(),
          query: queryEl.value,
          headers: headersEl.value,
          contentType: "",
          bodyType: bodyTypeEl.value,
          body: bodyEl.value,
          authType: authTypeEl.value,
          bearerToken: bearerEl.value,
          basicUser: basicUserEl.value,
          basicPass: basicPassEl.value,
        });
      }

      function refreshQuickEditors() {
        if (cloneSegChipsEl) {
          const segs = extractUrlPathSegments(cloneUrlEl.value);
          if (!segs.length) {
            cloneSegChipsEl.innerHTML = '<span class="muted">(경로 없음)</span>';
            cloneSegEditorEl?.classList.add("hidden");
          } else {
            cloneSegChipsEl.innerHTML = segs
              .map(
                (seg, idx) =>
                  `<button type="button" class="btn btn-sm ${idx === selectedSegIndex ? "btn-primary" : ""}" data-seg-idx="${idx}" style="padding:2px 7px;font-family:var(--font-mono);font-size:11px;" title="클릭해 세그먼트 값 빠르게 교체">/${App.escapeHtml(seg)}</button>`,
              )
              .join("");
          }
        }
        if (cloneJsonQuickEl && cloneJsonKeyEl) {
          let keys = [];
          try {
            const parsed = JSON.parse(cloneBodyEl.value || "");
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              keys = Object.keys(parsed);
            }
          } catch (_e) {
            keys = [];
          }
          if (!keys.length) {
            cloneJsonQuickEl.classList.add("hidden");
          } else {
            const prevKey = cloneJsonKeyEl.value;
            cloneJsonKeyEl.innerHTML = keys
              .map(
                (k) =>
                  `<option value="${App.escapeHtml(k)}">${App.escapeHtml(k)}</option>`,
              )
              .join("");
            if (prevKey && keys.includes(prevKey)) cloneJsonKeyEl.value = prevKey;
            cloneJsonQuickEl.classList.remove("hidden");
          }
        }
      }

      if (cloneSegChipsEl) {
        cloneSegChipsEl.onclick = (e) => {
          const btn = e.target.closest("[data-seg-idx]");
          if (!btn) return;
          const idx = Number(btn.dataset.segIdx);
          const segs = extractUrlPathSegments(cloneUrlEl.value);
          if (idx < 0 || idx >= segs.length) return;
          selectedSegIndex = idx;
          cloneSegValEl.value = segs[idx];
          cloneSegEditorEl?.classList.remove("hidden");
          if (qaTargetTypeEl) qaTargetTypeEl.value = "path";
          refreshQuickEditors();
          refreshQaBatchControls();
          cloneSegValEl.focus();
          cloneSegValEl.select();
        };
      }
      root.querySelector("#btn-api-clone-seg-apply")?.addEventListener("click", () => {
        if (selectedSegIndex < 0) return;
        cloneUrlEl.value = replaceUrlPathSegment(
          cloneUrlEl.value,
          selectedSegIndex,
          cloneSegValEl.value,
        );
        selectedSegIndex = -1;
        cloneSegEditorEl?.classList.add("hidden");
        refreshQuickEditors();
        UI.flashElement(cloneUrlEl);
      });
      root.querySelector("#btn-api-clone-json-apply")?.addEventListener("click", () => {
        try {
          cloneBodyEl.value = setJsonBodyField(
            cloneBodyEl.value,
            cloneJsonKeyEl.value,
            cloneJsonValEl.value,
          );
          refreshQuickEditors();
          UI.flashElement(cloneBodyEl);
        } catch (err) {
          UI.showToast(err.message, "warn");
        }
      });
      cloneUrlEl?.addEventListener("input", () => {
        selectedSegIndex = -1;
        cloneSegEditorEl?.classList.add("hidden");
        refreshQuickEditors();
        refreshQaBatchControls();
      });
      cloneQueryEl?.addEventListener("input", refreshQaBatchControls);
      cloneBodyEl?.addEventListener("input", refreshQuickEditors);

      function buildCurrentCloneDraft() {
        const baseAuth = baselineSnapshot?.draft || captureCurrentDraft();
        const includeAuth = cloneAuthChk ? Boolean(cloneAuthChk.checked) : true;
        return cloneRequestDraft({
          method: cloneMethodEl.value,
          url: cloneUrlEl.value.trim(),
          query: cloneQueryEl.value,
          headers: cloneHeadersEl.value,
          contentType: cloneCtEl.value.trim(),
          bodyType: baseAuth.bodyType,
          body: cloneBodyEl.value,
          authType: baseAuth.authType,
          bearerToken: baseAuth.bearerToken,
          basicUser: baseAuth.basicUser,
          basicPass: baseAuth.basicPass,
          includeAuth,
        });
      }

      function readCompatOptions() {
        const methods = Array.from(
          root.querySelectorAll("[data-qa-method]:checked"),
        ).map((el) => el.dataset.qaMethod);
        const contentTypes = Array.from(
          root.querySelectorAll("[data-qa-ct]:checked"),
        ).map((el) => el.dataset.qaCt);
        const authModes = Array.from(
          root.querySelectorAll("[data-qa-auth]:checked"),
        ).map((el) => el.dataset.qaAuth === "true");
        return {
          methods,
          contentTypes: contentTypes.length ? contentTypes : [""],
          authModes: authModes.length ? authModes : [true],
          intervalMs: normalizeQaInterval(qaIntervalEl?.value),
        };
      }

      function buildActiveQaPlan() {
        const draft = buildCurrentCloneDraft();
        if (qaBatchMode === "compat") {
          return buildCompatibilityMatrixRequests(
            draft,
            readCompatOptions(),
            App.normalizeUrl,
          );
        }
        return buildCandidateComparisonRequests(
          draft,
          {
            targetType: qaTargetTypeEl?.value === "query" ? "query" : "path",
            pathIndex: Number(qaPathIndexEl?.value),
            queryKey: qaQueryKeyEl?.value.trim() || "",
            values: qaValuesEl?.value || "",
            intervalMs: normalizeQaInterval(qaIntervalEl?.value),
          },
          App.normalizeUrl,
        );
      }

      function refreshQaBatchControls() {
        if (!qaTargetTypeEl || !qaPathIndexEl || !qaQueryKeyEl) return;
        const isParallel = qaExecModeEl?.value === "parallel";
        qaIntervalWrapEl?.classList.toggle("hidden", isParallel);
        qaPaneCandidateEl?.classList.toggle("hidden", qaBatchMode !== "candidate");
        qaPaneCompatEl?.classList.toggle("hidden", qaBatchMode !== "compat");

        const targetType = qaTargetTypeEl.value === "query" ? "query" : "path";
        qaPathIndexEl.classList.toggle("hidden", targetType !== "path");
        qaQueryKeyEl.classList.toggle("hidden", targetType !== "query");

        const segs = extractUrlPathSegments(cloneUrlEl?.value || "");
        const prevIdx =
          selectedSegIndex >= 0 && selectedSegIndex < segs.length
            ? selectedSegIndex
            : Number(qaPathIndexEl.value);
        if (!segs.length) {
          qaPathIndexEl.innerHTML = `<option value="-1">(치환 가능한 경로 세그먼트 없음)</option>`;
        } else {
          qaPathIndexEl.innerHTML = segs
            .map(
              (seg, i) =>
                `<option value="${i}">[${i}] /${App.escapeHtml(seg)}</option>`,
            )
            .join("");
          const nextIdx =
            Number.isInteger(prevIdx) && prevIdx >= 0 && prevIdx < segs.length
              ? prevIdx
              : segs.length - 1;
          qaPathIndexEl.value = String(nextIdx);
        }

        if (qaQueryKeysListEl) {
          const keys = new Set();
          try {
            const raw = String(cloneUrlEl?.value || "").trim();
            if (raw) {
              const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
              u.searchParams.forEach((_v, k) => {
                if (k) keys.add(k);
              });
            }
          } catch (_e) {}
          parseKeyValuePairs(cloneQueryEl?.value || "").forEach(([k]) => {
            if (k) keys.add(k);
          });
          qaQueryKeysListEl.innerHTML = Array.from(keys)
            .map((k) => `<option value="${App.escapeHtml(k)}"></option>`)
            .join("");
          if (targetType === "query" && !qaQueryKeyEl.value.trim() && keys.size) {
            qaQueryKeyEl.value = Array.from(keys)[0];
          }
        }

        if (qaBatchMode === "compat") {
          try {
            const plan = buildActiveQaPlan();
            if (qaCountBadgeEl) {
              qaCountBadgeEl.textContent = plan.truncatedCount
                ? `${plan.items.length} / ${MAX_QA_CANDIDATES}건 (${plan.truncatedCount}건 초과 생략)`
                : `${plan.items.length} / ${MAX_QA_CANDIDATES}건`;
            }
            if (qaRunBtn && !qaBatchRunning) {
              qaRunBtn.textContent = isParallel
                ? `▶ ${plan.items.length}건 병렬 호환성 실행`
                : `▶ ${plan.items.length}건 순차 호환성 실행`;
            }
            if (qaPreviewEl) {
              const samples = plan.items.slice(0, 3).map((it) => it.label);
              const extra =
                plan.items.length > 3 ? ` 외 ${plan.items.length - 3}건` : "";
              const modeSuffix = isParallel
                ? `병렬 · 최대 ${QA_PARALLEL_CONCURRENCY}건 동시`
                : `순차 · 간격 ${plan.intervalMs}ms`;
              qaPreviewEl.textContent = `미리보기: ${samples.join(" | ")}${extra} (${modeSuffix})`;
            }
          } catch (err) {
            if (qaCountBadgeEl) qaCountBadgeEl.textContent = `0 / ${MAX_QA_CANDIDATES}건`;
            if (qaRunBtn && !qaBatchRunning) qaRunBtn.textContent = "▶ 호환성 비교 실행";
            if (qaPreviewEl) qaPreviewEl.textContent = `안내: ${err.message}`;
          }
          return;
        }

        const parsed = parseCandidateValues(
          qaValuesEl?.value || "",
          MAX_QA_CANDIDATES,
        );
        if (qaCountBadgeEl) {
          qaCountBadgeEl.textContent = parsed.truncatedCount
            ? `${parsed.values.length} / ${MAX_QA_CANDIDATES}개 (${parsed.truncatedCount}개 초과 생략)`
            : `${parsed.values.length} / ${MAX_QA_CANDIDATES}개`;
        }
        if (qaRunBtn && !qaBatchRunning) {
          qaRunBtn.textContent = parsed.values.length
            ? isParallel
              ? `▶ ${parsed.values.length}건 병렬 비교 실행`
              : `▶ ${parsed.values.length}건 순차 비교 실행`
            : isParallel
              ? "▶ 병렬 비교 실행"
              : "▶ 순차 비교 실행";
        }
        if (qaPreviewEl) {
          if (!parsed.values.length) {
            qaPreviewEl.textContent =
              "대상과 후보 값을 입력하면 실행될 요청 미리보기가 표시됩니다.";
            return;
          }
          try {
            const plan = buildActiveQaPlan();
            const samples = plan.items.slice(0, 2).map((it) => {
              try {
                const u = new URL(it.request.url);
                return `${it.request.method} ${u.pathname}${u.search}`;
              } catch (_e) {
                return `${it.request.method} ${it.request.url}`;
              }
            });
            const extra =
              plan.items.length > 2 ? ` 외 ${plan.items.length - 2}건` : "";
            const modeSuffix = isParallel
              ? `병렬 · 최대 ${QA_PARALLEL_CONCURRENCY}건 동시`
              : `순차 · 간격 ${plan.intervalMs}ms`;
            qaPreviewEl.textContent = `미리보기: ${samples.join(" · ")}${extra} (${modeSuffix})`;
          } catch (err) {
            qaPreviewEl.textContent = `안내: ${err.message}`;
          }
        }
      }

      if (qaModeTabsEl) {
        qaModeTabsEl.onclick = (e) => {
          const btn = e.target.closest("[data-qamode]");
          if (!btn) return;
          qaBatchMode = btn.dataset.qamode === "compat" ? "compat" : "candidate";
          qaModeTabsEl.querySelectorAll("[data-qamode]").forEach((b) => {
            b.classList.toggle("is-active", b === btn);
          });
          refreshQaBatchControls();
        };
      }

      [qaTargetTypeEl, qaPathIndexEl, qaQueryKeyEl, qaExecModeEl, qaIntervalEl, qaValuesEl].forEach(
        (el) => {
          el?.addEventListener("input", refreshQaBatchControls);
          el?.addEventListener("change", refreshQaBatchControls);
        },
      );
      function getCurrentQaTargetSampleValue() {
        const targetType = qaTargetTypeEl?.value === "query" ? "query" : "path";
        if (targetType === "path") {
          const segs = extractUrlPathSegments(cloneUrlEl?.value || "");
          const idx = Number(qaPathIndexEl?.value);
          return Number.isInteger(idx) && idx >= 0 && idx < segs.length
            ? segs[idx]
            : "";
        }
        const key = String(qaQueryKeyEl?.value || "").trim();
        if (!key) return "";
        const pairs = parseKeyValuePairs(cloneQueryEl?.value || "");
        const hit = pairs.find(([k]) => k === key);
        if (hit) return hit[1];
        try {
          const raw = String(cloneUrlEl?.value || "").trim();
          if (raw) {
            const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
            return u.searchParams.get(key) || "";
          }
        } catch (_e) {}
        return "";
      }

      if (qaAutofillBtn) {
        qaAutofillBtn.onclick = () => {
          const curVal = getCurrentQaTargetSampleValue();
          const suggested = suggestQaCandidateValues(curVal);
          if (qaValuesEl) {
            qaValuesEl.value = suggested.join(", ");
            refreshQaBatchControls();
            UI.flashElement(qaValuesEl);
          }
          UI.showToast(
            `QA 경계 후보 값 ${suggested.length}건을 자동으로 채웠습니다.`,
            "ok",
          );
        };
      }

      if (qaAiSuggestBtn) {
        qaAiSuggestBtn.onclick = () => {
          const draft = buildCurrentCloneDraft();
          const safeHeaders = apiHistorySafeHeaders(
            parseKeyValueLines(draft.headers || ""),
          );
          const prompt = [
            "개발 중인 로컬/스테이징 API의 회귀 QA 비교 테스트 케이스를 제안해 주세요.",
            `- 요청: ${draft.method} ${draft.url}`,
            draft.query ? `- Query:\n${draft.query}` : "",
            Object.keys(safeHeaders).length
              ? `- Headers (민감 값 마스킹):\n${Object.entries(safeHeaders).map(([k, v]) => `${k}: ${v}`).join("\n")}`
              : "",
            draft.body ? `- Body:\n${draft.body.slice(0, 800)}` : "",
            "",
            "다음 2가지를 바로 복사해 붙여넣을 수 있도록 쉼표 구분 한 줄로 각각 제안해 주세요:",
            "1) 정상/경계/에러(400·404) 응답 일관성 확인용 경로 또는 쿼리 후보 값 (최대 8개)",
            "2) 응답 검증 바에 넣을 기대 JSON 키·헤더 목록 (예: success, data.id, header:content-type=json)",
          ]
            .filter(Boolean)
            .join("\n");
          UI.sendToTool("ai", {
            role: "code",
            prompt,
            autoSend: true,
          });
        };
      }

      qaPaneCompatEl?.addEventListener("change", refreshQaBatchControls);

      function populateCloneEditor(draft) {
        const d = cloneRequestDraft(draft);
        cloneMethodEl.value = d.method;
        cloneUrlEl.value = d.url;
        cloneCtEl.value = d.contentType || "";
        cloneQueryEl.value = d.query;
        cloneHeadersEl.value = d.headers;
        cloneBodyEl.value = d.body;
        if (cloneAuthChk) cloneAuthChk.checked = d.includeAuth !== false;
        selectedSegIndex = -1;
        cloneSegEditorEl?.classList.add("hidden");
        refreshQuickEditors();
        refreshQaBatchControls();
      }

      function updateBaselineBadge() {
        if (!cloneBaseBadge) return;
        if (!baselineSnapshot) {
          cloneBaseBadge.className = "badge";
          cloneBaseBadge.textContent = "기준 응답 미설정";
          return;
        }
        const st = baselineSnapshot.result?.status ?? "-";
        const bytes = new TextEncoder().encode(
          baselineSnapshot.result?.body || "",
        ).length;
        const ok = st >= 200 && st < 400;
        cloneBaseBadge.className = `badge ${ok ? "badge-ok" : "badge-warn"}`;
        cloneBaseBadge.textContent = `기준: ${baselineSnapshot.draft.method} · ${st} · ${formatBytes(bytes)}`;
      }

      function renderCompareView(baseSnap, currentReq, currentRes) {
        if (!resCompareEl) return;
        if (!baseSnap || !baseSnap.result) {
          resCompareEl.innerHTML =
            '<div class="muted" style="padding:12px;">먼저 요청을 1회 전송한 뒤 <strong>요청 복제 · 비교</strong>로 기준 응답을 고정해 주세요.</div>';
          if (resCompareTabBtn) resCompareTabBtn.textContent = "기준 비교";
          return;
        }
        if (!currentRes) {
          resCompareEl.innerHTML = `<div class="muted" style="padding:12px;">기준 응답(<strong>${baseSnap.result.status}</strong>)이 고정되어 있습니다. 복제 편집기에서 값을 수정한 뒤 <strong>단건 재전송 & 비교</strong>를 눌러주세요.</div>`;
          if (resCompareTabBtn) resCompareTabBtn.textContent = "기준 비교 (대기)";
          return;
        }

        const cmp = compareApiResponses(baseSnap.result, currentRes);
        lastCompareSummary = cmp.summaryText;
        lastCompareRenderArgs = { baseSnap, currentReq, currentRes };
        if (resCompareTabBtn) {
          resCompareTabBtn.textContent = cmp.identical
            ? "기준 비교 (동일)"
            : "기준 비교 (차이)";
        }

        const statusBadgeCls = cmp.statusChanged ? "badge-warn" : "badge-ok";
        const sizeBadgeCls = cmp.sizeDelta !== 0 ? "badge-warn" : "badge-ok";

        let fieldHtml = "";
        if (cmp.jsonDiff.comparable) {
          const rows = [
            ...cmp.jsonDiff.added.map((x) => ({
              kind: "+",
              cls: "badge-ok",
              key: x.key,
              before: "(없음)",
              after: x.current,
            })),
            ...cmp.jsonDiff.removed.map((x) => ({
              kind: "-",
              cls: "badge-danger",
              key: x.key,
              before: x.baseline,
              after: "(없음)",
            })),
            ...cmp.jsonDiff.changed.map((x) => ({
              kind: "~",
              cls: "badge-warn",
              key: x.key,
              before: x.baseline,
              after: x.current,
            })),
          ];
          if (rows.length) {
            fieldHtml = `
              <div style="margin-top:10px;border:1px solid var(--border);border-radius:8px;overflow:hidden;">
                <div style="padding:6px 10px;font-size:12px;font-weight:700;background:var(--surface-2);border-bottom:1px solid var(--border);">JSON 필드 차이 (${rows.length}건)</div>
                <div style="max-height:150px;overflow:auto;">
                  <table style="width:100%;border-collapse:collapse;font-size:11.5px;font-family:var(--font-mono);">
                    <thead>
                      <tr style="text-align:left;border-bottom:1px solid var(--border);">
                        <th style="padding:5px 8px;width:36px;">유형</th>
                        <th style="padding:5px 8px;">필드 경로</th>
                        <th style="padding:5px 8px;">기준 응답</th>
                        <th style="padding:5px 8px;">재전송 응답</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${rows
                        .slice(0, 40)
                        .map(
                          (r) => `
                        <tr style="border-bottom:1px solid var(--border);">
                          <td style="padding:4px 8px;"><span class="badge ${r.cls}">${r.kind}</span></td>
                          <td style="padding:4px 8px;font-weight:700;">${App.escapeHtml(r.key)}</td>
                          <td style="padding:4px 8px;color:var(--muted);word-break:break-all;">${App.escapeHtml(String(r.before).slice(0, 90))}</td>
                          <td style="padding:4px 8px;word-break:break-all;">${App.escapeHtml(String(r.after).slice(0, 90))}</td>
                        </tr>`,
                        )
                        .join("")}
                    </tbody>
                  </table>
                </div>
              </div>`;
          }
        }

        const visibleSideRows = compareDiffOnly
          ? cmp.sideBySide.filter((r) => r.changed)
          : cmp.sideBySide;
        const sideRows = visibleSideRows.length
          ? visibleSideRows
              .map(
                (r) => `
            <tr style="${r.changed ? "background:rgba(245,158,11,0.12);" : ""}">
              <td style="padding:2px 6px;color:var(--muted);width:34px;text-align:right;user-select:none;border-right:1px solid var(--border);">${r.line}</td>
              <td style="padding:2px 8px;width:50%;white-space:pre-wrap;word-break:break-all;border-right:1px solid var(--border);">${App.escapeHtml(r.left)}</td>
              <td style="padding:2px 8px;width:50%;white-space:pre-wrap;word-break:break-all;">${App.escapeHtml(r.right)}</td>
            </tr>`,
              )
              .join("")
          : `<tr><td colspan="3" style="padding:12px;text-align:center;color:var(--muted);">본문에 달라진 줄이 없습니다.</td></tr>`;

        const hdrRows = [
          ...(cmp.headerDiff?.added || []).map((x) => ({
            kind: "+",
            cls: "badge-ok",
            key: x.key,
            before: "(없음)",
            after: x.current,
          })),
          ...(cmp.headerDiff?.removed || []).map((x) => ({
            kind: "-",
            cls: "badge-danger",
            key: x.key,
            before: x.baseline,
            after: "(없음)",
          })),
          ...(cmp.headerDiff?.changed || []).map((x) => ({
            kind: "~",
            cls: "badge-warn",
            key: x.key,
            before: x.baseline,
            after: x.current,
          })),
        ];
        const headerDiffHtml = hdrRows.length
          ? `
            <div style="border:1px solid var(--border);border-radius:8px;overflow:hidden;">
              <div style="padding:6px 10px;font-size:12px;font-weight:700;background:var(--surface-2);border-bottom:1px solid var(--border);">응답 헤더 차이 (${hdrRows.length}건 · CORS/Content-Type 등)</div>
              <div style="max-height:130px;overflow:auto;">
                <table style="width:100%;border-collapse:collapse;font-size:11.5px;font-family:var(--font-mono);">
                  <thead>
                    <tr style="text-align:left;border-bottom:1px solid var(--border);">
                      <th style="padding:4px 8px;width:36px;">유형</th>
                      <th style="padding:4px 8px;width:190px;">헤더</th>
                      <th style="padding:4px 8px;">기준 응답</th>
                      <th style="padding:4px 8px;">재전송 응답</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${hdrRows
                      .slice(0, 30)
                      .map(
                        (r) => `
                      <tr style="border-bottom:1px solid var(--border);">
                        <td style="padding:3px 8px;"><span class="badge ${r.cls}">${r.kind}</span></td>
                        <td style="padding:3px 8px;font-weight:700;">${App.escapeHtml(r.key)}</td>
                        <td style="padding:3px 8px;color:var(--muted);word-break:break-all;">${App.escapeHtml(String(r.before).slice(0, 90))}</td>
                        <td style="padding:3px 8px;word-break:break-all;">${App.escapeHtml(String(r.after).slice(0, 90))}</td>
                      </tr>`,
                      )
                      .join("")}
                  </tbody>
                </table>
              </div>
            </div>`
          : "";

        const activeSpecs = expectInputEl ? parseExpectationSpecs(expectInputEl.value) : [];
        const visibleHistory = compareHistChangedOnly
          ? compareHistory.filter((item) => {
              const rowExp = activeSpecs.length
                ? evaluateResponseExpectations(item.result, activeSpecs)
                : null;
              return (
                item.cmp.statusChanged ||
                !item.cmp.bodyEqual ||
                (rowExp && rowExp.failedCount > 0)
              );
            })
          : compareHistory;

        const historyHtml = compareHistory.length
          ? `
            <div style="border:1px solid var(--border-1);border-radius:8px;overflow:hidden;">
              <div style="padding:8px 12px;font-size:12.5px;font-weight:700;background:var(--surface-2);border-bottom:1px solid var(--border-1);display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                <span>단건 비교 누적 이력 (${visibleHistory.length}${compareHistChangedOnly ? ` / 전체 ${compareHistory.length}` : ""}건)</span>
                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                  <label style="display:inline-flex;align-items:center;gap:4px;font-size:11.5px;font-weight:500;cursor:pointer;">
                    <input type="checkbox" id="chk-api-compare-hist-changed" ${compareHistChangedOnly ? "checked" : ""} /> 변화·미포함만
                  </label>
                  <button type="button" class="btn btn-sm" id="btn-api-compare-export-md">📋 MD 복사</button>
                  <button type="button" class="btn btn-sm" id="btn-api-compare-export-json">💾 JSON 저장</button>
                  <button type="button" class="btn btn-sm" id="btn-api-compare-clear-hist">이력 비우기</button>
                </div>
              </div>
              <div style="max-height:240px;overflow:auto;">
                <table class="api-cmp-table">
                  <thead>
                    <tr>
                      <th style="width:38px;">#</th>
                      <th>요청</th>
                      <th style="width:104px;">상태</th>
                      <th style="width:155px;">크기 / 변화</th>
                      <th style="width:162px;">동작</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${visibleHistory
                      .map((item, idx) => {
                        const isCur = item.id === activeCompareId;
                        let shortPath = item.req?.url || "";
                        try {
                          const u = new URL(shortPath);
                          shortPath = u.pathname + (u.search || "");
                        } catch (_e) {}
                        const hd = item.cmp.headerDiff || { added: [], removed: [], changed: [] };
                        const hdCnt = hd.added.length + hd.removed.length + hd.changed.length;
                        const rowExp = activeSpecs.length
                          ? evaluateResponseExpectations(item.result, activeSpecs)
                          : null;
                        return `
                        <tr style="${isCur ? "background:rgba(16,185,129,0.14);" : ""}">
                          <td style="color:var(--muted);">${visibleHistory.length - idx}</td>
                          <td style="max-width:340px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${App.escapeHtml(item.req?.url || "")}">
                            <strong>${App.escapeHtml(item.req?.method || "GET")}</strong> ${App.escapeHtml(shortPath)}
                            ${item.candidateLabel ? `<span class="badge" style="margin-left:5px;font-size:10.5px;">${App.escapeHtml(item.candidateLabel)}</span>` : ""}
                            ${item.includeAuth === false ? '<span class="badge badge-warn" style="margin-left:5px;">NoAuth</span>' : ""}
                            ${hdCnt ? `<span class="badge badge-info" style="margin-left:5px;font-size:10.5px;" title="응답 헤더 변화 ${hdCnt}건">헤더Δ${hdCnt}</span>` : ""}
                            ${rowExp ? `<span class="badge ${rowExp.failedCount === 0 ? "badge-ok" : "badge-danger"}" style="margin-left:5px;font-size:10.5px;" title="${App.escapeHtml(rowExp.summaryText)}">검증 ${rowExp.passedCount}/${rowExp.total}</span>` : ""}
                          </td>
                          <td><span class="badge ${item.cmp.statusChanged ? "badge-warn" : "badge-ok"}">${item.cmp.baselineStatus}→${item.cmp.currentStatus}</span></td>
                          <td>${formatBytes(item.cmp.currentBytes)} <span class="muted">(${App.escapeHtml(item.cmp.sizeDeltaLabel)})</span></td>
                          <td style="display:flex;gap:4px;">
                            <button type="button" class="btn btn-sm" data-cmp-view="${item.id}" style="padding:3px 7px;font-size:11.5px;">상세</button>
                            <button type="button" class="btn btn-sm" data-cmp-diff="${item.id}" style="padding:3px 7px;font-size:11.5px;">Diff</button>
                            <button type="button" class="btn btn-sm" data-cmp-ai="${item.id}" style="padding:3px 7px;font-size:11.5px;">AI</button>
                          </td>
                        </tr>`;
                      })
                      .join("")}
                  </tbody>
                </table>
              </div>
            </div>`
          : "";

        const bodyTableHtml = `
          <div class="api-cmp-table-wrap api-cmp-body-wrap">
            <table class="api-cmp-table" style="table-layout:fixed;">
              <thead>
                <tr>
                  <th style="width:42px;">#</th>
                  <th style="width:50%;">기준 응답 본문</th>
                  <th style="width:50%;">재전송 응답 본문</th>
                </tr>
              </thead>
              <tbody>${sideRows}</tbody>
            </table>
          </div>`;

        const bodySectionHtml = cmp.bodyEqual
          ? `<details class="api-qa-box">
               <summary class="api-qa-summary">
                 <span>✅ 기준 응답과 재전송 응답 본문이 100% 동일합니다 (${formatBytes(cmp.currentBytes)})</span>
                 <span class="api-qa-chevron"></span>
               </summary>
               <div class="api-qa-body" style="padding:8px;">${bodyTableHtml}</div>
             </details>`
          : bodyTableHtml;

        resCompareEl.innerHTML = `
          <div style="display:flex;flex-direction:column;gap:12px;">
            ${historyHtml}
            <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between;">
              <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                <span class="badge ${statusBadgeCls}">상태 ${cmp.baselineStatus} → ${cmp.currentStatus}</span>
                <span class="badge ${sizeBadgeCls}">크기 ${formatBytes(cmp.baselineBytes)} → ${formatBytes(cmp.currentBytes)} (${cmp.sizeDeltaLabel})</span>
                <span class="badge">${App.escapeHtml(cmp.summaryText)}</span>
              </div>
              <div style="display:flex;gap:8px;align-items:center;">
                <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;cursor:pointer;">
                  <input type="checkbox" id="chk-api-compare-diff-only" ${compareDiffOnly ? "checked" : ""} /> 달라진 줄만
                </label>
                <button type="button" class="btn btn-sm" id="btn-api-compare-copy">요약 복사</button>
              </div>
            </div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(220px, 1fr));gap:8px;font-size:12px;color:var(--muted);">
              <div style="padding:7px 10px;border:1px solid var(--border-1);border-radius:6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${App.escapeHtml(baseSnap.req?.url || baseSnap.draft.url)}">
                <strong>기준:</strong> ${App.escapeHtml(baseSnap.req?.method || baseSnap.draft.method)} ${App.escapeHtml(baseSnap.req?.url || baseSnap.draft.url)}
              </div>
              <div style="padding:7px 10px;border:1px solid var(--border-1);border-radius:6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${App.escapeHtml(currentReq?.url || "")}">
                <strong>재전송:</strong> ${App.escapeHtml(currentReq?.method || "")} ${App.escapeHtml(currentReq?.url || "")}
              </div>
            </div>
            ${headerDiffHtml}
            ${fieldHtml}
            ${bodySectionHtml}
          </div>`;

        const histChangedChk = resCompareEl.querySelector("#chk-api-compare-hist-changed");
        if (histChangedChk) {
          histChangedChk.onchange = () => {
            compareHistChangedOnly = Boolean(histChangedChk.checked);
            if (lastCompareRenderArgs) {
              renderCompareView(
                lastCompareRenderArgs.baseSnap,
                lastCompareRenderArgs.currentReq,
                lastCompareRenderArgs.currentRes,
              );
            }
          };
        }
        const diffOnlyChk = resCompareEl.querySelector("#chk-api-compare-diff-only");
        if (diffOnlyChk) {
          diffOnlyChk.onchange = () => {
            compareDiffOnly = Boolean(diffOnlyChk.checked);
            if (lastCompareRenderArgs) {
              renderCompareView(
                lastCompareRenderArgs.baseSnap,
                lastCompareRenderArgs.currentReq,
                lastCompareRenderArgs.currentRes,
              );
            }
          };
        }
        const copySummaryBtn = resCompareEl.querySelector("#btn-api-compare-copy");
        if (copySummaryBtn) {
          copySummaryBtn.onclick = async () => {
            const report = [
              `[API 응답 비교 요약] ${cmp.summaryText}`,
              `- 기준: ${baseSnap.req?.method || baseSnap.draft.method} ${baseSnap.req?.url || baseSnap.draft.url}`,
              `- 재전송: ${currentReq?.method || ""} ${currentReq?.url || ""}`,
            ].join("\n");
            await App.copyText(report);
            UI.showToast("비교 요약을 클립보드에 복사했습니다.", "success");
          };
        }
        const expMdBtn = resCompareEl.querySelector("#btn-api-compare-export-md");
        if (expMdBtn) {
          expMdBtn.onclick = async () => {
            const md = formatCompareHistoryMarkdown(baseSnap, compareHistory);
            await App.copyText(md);
            UI.showToast("누적 비교 리포트(Markdown)를 클립보드에 복사했습니다.", "success");
          };
        }
        const expJsonBtn = resCompareEl.querySelector("#btn-api-compare-export-json");
        if (expJsonBtn) {
          expJsonBtn.onclick = () => {
            const payload = {
              exportedAt: new Date().toISOString(),
              baseline: {
                method: baseSnap.req?.method || baseSnap.draft.method,
                url: baseSnap.req?.url || baseSnap.draft.url,
                status: baseSnap.result?.status ?? 0,
              },
              comparisons: compareHistory.map((it) => ({
                at: new Date(it.at).toISOString(),
                method: it.req?.method || "GET",
                url: it.req?.url || "",
                includeAuth: it.includeAuth !== false,
                baselineStatus: it.cmp.baselineStatus,
                currentStatus: it.cmp.currentStatus,
                sizeDelta: it.cmp.sizeDelta,
                summary: it.cmp.summaryText,
              })),
            };
            const blob = new Blob([JSON.stringify(payload, null, 2)], {
              type: "application/json;charset=utf-8",
            });
            const dlUrl = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = dlUrl;
            a.download = `goodetc-api-compare-${Date.now()}.json`;
            a.click();
            URL.revokeObjectURL(dlUrl);
            UI.showToast("누적 비교 이력을 JSON 파일로 저장했습니다.", "success");
          };
        }
        const clearCmpHistBtn = resCompareEl.querySelector("#btn-api-compare-clear-hist");
        if (clearCmpHistBtn) {
          clearCmpHistBtn.onclick = () => {
            compareHistory = [];
            activeCompareId = "";
            if (lastCompareRenderArgs) {
              renderCompareView(
                lastCompareRenderArgs.baseSnap,
                lastCompareRenderArgs.currentReq,
                lastCompareRenderArgs.currentRes,
              );
            }
          };
        }
        resCompareEl.querySelectorAll("[data-cmp-view]").forEach((btn) => {
          btn.onclick = () => {
            const target = compareHistory.find((x) => x.id === btn.dataset.cmpView);
            if (!target) return;
            activeCompareId = target.id;
            renderCompareView(baseSnap, target.req, target.result);
          };
        });
        resCompareEl.querySelectorAll("[data-cmp-diff]").forEach((btn) => {
          btn.onclick = () => {
            const target = compareHistory.find((x) => x.id === btn.dataset.cmpDiff);
            if (!target) return;
            UI.sendToTool("dataStudio", {
              tab: "diff",
              diffA: tryPrettyBody(baseSnap.result.body).pretty,
              diffB: tryPrettyBody(target.result.body).pretty,
              toast: "기준 응답(A)과 선택한 비교 응답(B)을 스마트 Diff로 전달했습니다.",
            });
          };
        });
        resCompareEl.querySelectorAll("[data-cmp-ai]").forEach((btn) => {
          btn.onclick = () => {
            const target = compareHistory.find((x) => x.id === btn.dataset.cmpAi);
            if (!target) return;
            const prompt = buildAiAnalysisPrompt({
              req: target.req,
              reqMeta: { mode: modeEl.value },
              result: target.result,
              formattedBody: tryPrettyBody(target.result.body).pretty,
              compareSummary: target.cmp.summaryText,
            });
            UI.sendToTool("ai", {
              role: "code",
              prompt,
              autoSend: true,
              toast: "선택한 비교 항목을 AI 어시스턴트로 전달했습니다.",
            });
          };
        });
      }

      function pinLastAsBaseline({ openDrawer = false } = {}) {
        const draft = captureCurrentDraft();
        if (lastResponse && lastResponse.result) {
          baselineSnapshot = {
            draft,
            req: lastResponse.req,
            result: lastResponse.result,
          };
        } else {
          baselineSnapshot = {
            draft,
            req: null,
            result: null,
          };
        }
        populateCloneEditor(draft);
        updateBaselineBadge();
        renderCompareView(baselineSnapshot, null, null);
        if (openDrawer) {
          cloneDrawer.classList.remove("hidden");
        }
      }

      root.querySelector("#btn-api-clone-toggle").onclick = () => {
        const willOpen = cloneDrawer.classList.contains("hidden");
        if (willOpen) {
          if (!baselineSnapshot || !baselineSnapshot.result) {
            pinLastAsBaseline({ openDrawer: true });
          } else {
            cloneDrawer.classList.remove("hidden");
          }
          UI.flashElement(cloneUrlEl);
        } else {
          cloneDrawer.classList.add("hidden");
        }
      };
      root.querySelector("#btn-api-clone-close").onclick = () => {
        cloneDrawer.classList.add("hidden");
      };
      root.querySelector("#btn-api-clone-pin").onclick = () => {
        if (!lastResponse || !lastResponse.result) {
          UI.showToast("먼저 요청을 1회 전송해 기준 응답을 받아주세요.", "warn");
          return;
        }
        pinLastAsBaseline({ openDrawer: true });
        UI.showToast("현재 응답을 기준(Baseline)으로 고정했습니다.", "ok");
      };
      [cloneUrlEl, cloneCtEl, cloneQueryEl, cloneHeadersEl, cloneBodyEl].forEach(
        (el) => {
          el?.addEventListener("keydown", (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
              e.preventDefault();
              cloneSendBtn?.click();
            }
          });
        },
      );

      root.querySelector("#btn-api-clone-reset").onclick = () => {
        if (baselineSnapshot) {
          populateCloneEditor(baselineSnapshot.draft);
        } else {
          populateCloneEditor(captureCurrentDraft());
        }
        UI.showToast("복제 편집기를 기준 요청으로 복원했습니다.");
      };

      function syncAuthVisibility() {
        root
          .querySelector("#api-auth-bearer")
          .classList.toggle("hidden", authTypeEl.value !== "bearer");
        root
          .querySelector("#api-auth-basic")
          .classList.toggle("hidden", authTypeEl.value !== "basic");
      }
      authTypeEl.onchange = () => {
        syncAuthVisibility();
        updateReqTabBadges();
      };
      [queryEl, headersEl, bodyEl, bearerEl, basicUserEl].forEach((el) => {
        el.addEventListener("input", updateReqTabBadges);
      });
      [urlEl, queryEl, headersEl, bodyEl].forEach((el) => {
        el.addEventListener("keydown", (e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
            e.preventDefault();
            sendBtn.click();
          }
        });
      });

      root.querySelector("#btn-api-format-body").onclick = () => {
        try {
          bodyEl.value = JSON.stringify(JSON.parse(bodyEl.value), null, 2);
          UI.showToast("Body JSON을 정렬했습니다.", "success");
        } catch (err) {
          UI.showToast(`JSON 형식 오류: ${err.message}`, "warn");
        }
      };

      // cURL Drawer
      root.querySelector("#btn-api-curl-toggle").onclick = () => {
        curlDrawer.classList.toggle("hidden");
        if (!curlDrawer.classList.contains("hidden")) curlInput.focus();
      };
      root.querySelector("#btn-api-curl-close").onclick = () => {
        curlDrawer.classList.add("hidden");
      };
      root.querySelector("#btn-api-curl-apply").onclick = () => {
        try {
          const parsed = parseCurlCommand(curlInput.value);
          applyLoadedRequest(parsed, { autoSwitchTab: true });
          curlDrawer.classList.add("hidden");
          UI.showToast(
            `cURL 파싱 완료 (${parsed.method} ${parsed.url})`,
            "success",
          );
        } catch (err) {
          UI.showToast(err.message, "warn");
        }
      };

      root.querySelector("#btn-api-curl-copy").onclick = async () => {
        try {
          const req = apiBuildRequest();
          await App.copyText(buildCurlCommand(req));
          UI.showToast("현재 요청을 cURL 명령어로 복사했습니다.", "success");
        } catch (err) {
          UI.showToast(err.message, "warn");
        }
      };

      // Saved Collections
      function loadCollections() {
        const list = App.storage.getJson(COLLECTION_KEY, []);
        return Array.isArray(list) ? list : [];
      }

      function saveCollections(list) {
        App.storage.setJson(COLLECTION_KEY, list);
      }

      async function saveCurrentToCollection() {
        const rawUrl = urlEl.value.trim();
        if (!rawUrl) {
          UI.showToast("먼저 요청 URL을 입력하세요.", "warn");
          return;
        }
        const defaultName = `${methodEl.value} ${rawUrl.replace(/^https?:\/\//, "").slice(0, 32)}`;
        const name = await UI.showPrompt(
          "요청 컬렉션 저장",
          "저장할 프리셋 이름을 입력하세요. (Authorization 등 민감 헤더는 마스킹됩니다)",
          defaultName,
        );
        if (!name || !name.trim()) return;
        const list = loadCollections();
        list.unshift({
          id: `col_${Date.now()}`,
          name: name.trim(),
          method: methodEl.value,
          url: rawUrl,
          query: queryEl.value,
          headers: apiHistorySafeHeaders(parseKeyValueLines(headersEl.value)),
          bodyType: bodyTypeEl.value,
          body: bodyEl.value,
          authType: authTypeEl.value,
          basicUser: authTypeEl.value === "basic" ? basicUserEl.value : "",
        });
        saveCollections(list.slice(0, 30));
        renderCollections();
        switchReqTab("collections");
        UI.showToast(`'${name.trim()}' 요청을 저장했습니다.`, "success");
      }

      root.querySelector("#btn-api-save-col").onclick = saveCurrentToCollection;
      root.querySelector("#btn-api-save-col-inline").onclick =
        saveCurrentToCollection;

      function renderCollections() {
        const list = loadCollections();
        if (!list.length) {
          colListEl.innerHTML = `<div class="todo-empty">저장된 요청 프리셋이 없습니다. 상단 '요청 저장'으로 자주 쓰는 API를 등록해 보세요.</div>`;
          return;
        }
        colListEl.innerHTML = list
          .map(
            (c, idx) => `
          <div class="api-history-row">
            <span class="badge badge-ok">${App.escapeHtml(c.method)}</span>
            <code title="${App.escapeHtml(c.url)}"><strong>${App.escapeHtml(c.name)}</strong> · ${App.escapeHtml(c.url)}</code>
            <button type="button" class="btn btn-sm" data-col-load="${idx}">불러오기</button>
            <button type="button" class="btn btn-sm btn-icon btn-ghost" data-col-del="${idx}" title="삭제">${Icons.svg("trash", "svg-ic-sm")}</button>
          </div>
        `,
          )
          .join("");
        colListEl.querySelectorAll("[data-col-load]").forEach((btn) => {
          btn.onclick = () => {
            const item = list[Number(btn.dataset.colLoad)];
            if (!item) return;
            applyLoadedRequest(
              {
                method: item.method || "GET",
                url: item.url || "",
                query: item.query || "",
                headers: item.headers || {},
                bodyType: item.bodyType || "json",
                body: item.body || "",
                authType: item.authType || "none",
                bearer: "",
                basicUser: item.basicUser || "",
                basicPass: "",
              },
              { autoSwitchTab: true },
            );
            const authHint =
              authTypeEl.value !== "none"
                ? " (보안상 토큰/비밀번호는 다시 입력해 주세요)"
                : "";
            UI.showToast(
              `'${item.name}' 프리셋을 불러왔습니다.${authHint}`,
              "info",
            );
          };
        });
        colListEl.querySelectorAll("[data-col-del]").forEach((btn) => {
          btn.onclick = () => {
            const idx = Number(btn.dataset.colDel);
            list.splice(idx, 1);
            saveCollections(list);
            renderCollections();
            UI.showToast("저장된 요청을 삭제했습니다.", "info");
          };
        });
      }

      // History
      function loadHistory() {
        const list = App.storage.getJson(App.STORAGE_KEYS.apiHistory, []);
        return Array.isArray(list) ? list : [];
      }

      function renderHistory() {
        const list = loadHistory();
        if (!list.length) {
          histListEl.innerHTML = `<div class="todo-empty">저장된 요청 기록이 없습니다.</div>`;
          return;
        }
        histListEl.innerHTML = list
          .map(
            (h, idx) => `
          <div class="api-history-row">
            <span class="badge badge-info">${App.escapeHtml(h.method)}</span>
            <code title="${App.escapeHtml(h.url)}">${App.escapeHtml(h.url)}</code>
            <button type="button" class="btn btn-sm" data-hist-load="${idx}">불러오기</button>
          </div>
        `,
          )
          .join("");
        histListEl.querySelectorAll("[data-hist-load]").forEach((btn) => {
          btn.onclick = () => {
            const item = list[Number(btn.dataset.histLoad)];
            if (!item) return;
            applyLoadedRequest(
              {
                method: item.method || "GET",
                url: item.url || "",
                query: "",
                headers: item.headers || {},
                body: item.body || "",
                authType: "none",
              },
              { autoSwitchTab: true },
            );
            UI.showToast("히스토리 요청을 불러왔습니다.", "info");
          };
        });
      }

      function apiBuildRequest() {
        const rawUrl = urlEl.value.trim();
        if (!rawUrl) throw new Error("요청 URL을 입력해주세요.");
        const url = new URL(App.normalizeUrl(rawUrl));
        parseKeyValuePairs(queryEl.value).forEach(([k, v]) =>
          url.searchParams.append(k, v),
        );

        const headers = parseKeyValueLines(headersEl.value);
        if (authTypeEl.value === "bearer" && bearerEl.value.trim()) {
          headers.Authorization = `Bearer ${bearerEl.value.trim()}`;
        } else if (authTypeEl.value === "basic") {
          headers.Authorization = `Basic ${App.encodeBase64Text(`${basicUserEl.value}:${basicPassEl.value}`)}`;
        }

        const method = methodEl.value;
        let body = undefined;
        if (!["GET", "HEAD"].includes(method) && bodyEl.value.trim()) {
          body = bodyEl.value;
          if (!headers["Content-Type"] && !headers["content-type"]) {
            if (bodyTypeEl.value === "json")
              headers["Content-Type"] = "application/json";
            else if (bodyTypeEl.value === "form")
              headers["Content-Type"] = "application/x-www-form-urlencoded";
            else headers["Content-Type"] = "text/plain";
          }
        }
        return { method, url: url.toString(), headers, body };
      }

      async function apiDirectRequest(req, signal) {
        const t0 = performance.now();
        const res = await fetch(req.url, {
          method: req.method,
          headers: req.headers,
          body: req.body,
          signal,
        });
        const text = await res.text();
        const headers = {};
        res.headers.forEach((v, k) => {
          headers[k] = v;
        });
        return {
          status: res.status,
          statusText: res.statusText,
          headers,
          body: text,
          elapsed: Math.round(performance.now() - t0),
          via: "Direct",
        };
      }

      async function apiProxyRequest(req, signal) {
        const t0 = performance.now();
        const res = await fetch("/api/http-request", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(req),
          signal,
        });
        const data = await res.json();
        if (!res.ok && data.error) throw new Error(data.error);
        return {
          status: data.status ?? res.status,
          statusText: data.statusText || "",
          headers: data.headers || {},
          body: data.body ?? "",
          elapsed: Math.round(performance.now() - t0),
          via: "Proxy",
        };
      }

      function setSendBusy(busy) {
        if (!sendBtn) return;
        sendBtn.classList.toggle("btn-danger", busy);
        sendBtn.classList.toggle("btn-primary", !busy);
        sendBtn.innerHTML = busy
          ? `${Icons.svg("x", "svg-ic-sm")} 취소`
          : `${Icons.svg("send", "svg-ic-sm")} 전송`;
      }

      async function executeSingleRequest(req, signal) {
        if (hasMaskedHeaderPlaceholder(req)) {
          UI.showToast(
            "요청 헤더에 마스킹 값({{cookie}}/{{token}})이 포함되어 있습니다. 실제 세션 전송 시 인스펙터의 '헤더 보호'를 끄고 다시 보내세요.",
            "warn",
          );
        }
        if (modeEl.value === "proxy") {
          return apiProxyRequest(req, signal);
        }
        if (modeEl.value === "direct") {
          return apiDirectRequest(req, signal);
        }
        if (shouldPreferProxy(req, canProxy)) {
          return apiProxyRequest(req, signal);
        }
        try {
          return await apiDirectRequest(req, signal);
        } catch (directErr) {
          if (signal.aborted) throw directErr;
          if (canProxy) return apiProxyRequest(req, signal);
          throw directErr;
        }
      }

      if (cloneSendBtn) {
        cloneSendBtn.onclick = async () => {
          if (activeController) {
            UI.showToast("이미 진행 중인 요청이 있습니다.", "warn");
            return;
          }
          const controller = new AbortController();
          activeController = controller;
          cloneSendBtn.disabled = true;
          try {
            const baseAuth = baselineSnapshot?.draft || captureCurrentDraft();
            const includeAuth = cloneAuthChk ? Boolean(cloneAuthChk.checked) : true;
            const cloneDraft = cloneRequestDraft({
              method: cloneMethodEl.value,
              url: cloneUrlEl.value.trim(),
              query: cloneQueryEl.value,
              headers: cloneHeadersEl.value,
              contentType: cloneCtEl.value.trim(),
              bodyType: baseAuth.bodyType,
              body: cloneBodyEl.value,
              authType: baseAuth.authType,
              bearerToken: baseAuth.bearerToken,
              basicUser: baseAuth.basicUser,
              basicPass: baseAuth.basicPass,
              includeAuth,
            });
            const req = composeSingleRequest(cloneDraft, App.normalizeUrl);
            statusBadge.className = "badge badge-warn";
            statusBadge.textContent = "단건 재전송 중...";
            const result = await executeSingleRequest(req, controller.signal);

            const ok = result.status >= 200 && result.status < 400;
            statusBadge.className = `badge ${ok ? "badge-ok" : "badge-danger"}`;
            statusBadge.textContent = `[비교] ${result.status} ${result.statusText} · ${result.elapsed}ms (${result.via})`;
            const byteLen = new TextEncoder().encode(result.body || "").length;
            sizeBadge.textContent = formatBytes(byteLen);
            sizeBadge.classList.remove("hidden");

            const formattedBody = tryPrettyBody(result.body).pretty;
            resBodyEl.textContent = formattedBody || "(빈 응답 본문)";
            resHeadersEl.textContent = Object.entries(result.headers || {})
              .map(([k, v]) => `${k}: ${v}`)
              .join("\n");
            renderSecurityAudit(auditApiExchange(req, result));
            renderExpectationResults(result);

            if (!baselineSnapshot || !baselineSnapshot.result) {
              if (lastResponse && lastResponse.result) {
                baselineSnapshot = {
                  draft: captureCurrentDraft(),
                  req: lastResponse.req,
                  result: lastResponse.result,
                };
                updateBaselineBadge();
              }
            }
            lastResponse = {
              req,
              reqMeta: {
                query: cloneQueryEl.value.trim(),
                bodyType: baseAuth.bodyType,
                authType: baseAuth.authType,
                mode: modeEl.value,
              },
              result,
              formattedBody,
              error: null,
            };
            if (baselineSnapshot && baselineSnapshot.result) {
              const cmpEntry = {
                id: `cmp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                at: Date.now(),
                req,
                result,
                includeAuth,
                cmp: compareApiResponses(baselineSnapshot.result, result),
              };
              compareHistory.unshift(cmpEntry);
              compareHistory = compareHistory.slice(0, MAX_QA_CANDIDATES);
              activeCompareId = cmpEntry.id;
            }
            renderCompareView(baselineSnapshot, req, result);
            switchResTab("compare");

            const hist = loadHistory();
            hist.unshift({
              method: req.method,
              url: req.url,
              headers: apiHistorySafeHeaders(req.headers),
              body: req.body || "",
              at: Date.now(),
            });
            App.storage.setJson(App.STORAGE_KEYS.apiHistory, hist.slice(0, 20));
            renderHistory();
            UI.showToast("단건 재전송 완료 — 기준 응답과 비교 결과를 표시했습니다.", "ok");
          } catch (err) {
            statusBadge.className = "badge badge-danger";
            statusBadge.textContent = "재전송 오류";
            UI.showToast(`단건 재전송 실패: ${err.message}`, "error");
          } finally {
            if (activeController === controller) {
              activeController = null;
            }
            cloneSendBtn.disabled = false;
          }
        };
      }

      function waitMsWithAbort(ms, signal) {
        return new Promise((resolve) => {
          if (signal?.aborted) {
            resolve();
            return;
          }
          const timer = setTimeout(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
          }, ms);
          function onAbort() {
            clearTimeout(timer);
            resolve();
          }
          signal?.addEventListener("abort", onAbort, { once: true });
        });
      }

      if (qaStopBtn) {
        qaStopBtn.onclick = () => {
          qaBatchCancelled = true;
          if (activeController) {
            activeController.abort();
          }
        };
      }

      if (qaRunBtn) {
        qaRunBtn.onclick = async () => {
          if (qaBatchRunning || activeController) {
            UI.showToast("이미 진행 중인 요청이 있습니다.", "warn");
            return;
          }
          if (!baselineSnapshot || !baselineSnapshot.result) {
            if (lastResponse && lastResponse.result) {
              baselineSnapshot = {
                draft: captureCurrentDraft(),
                req: lastResponse.req,
                result: lastResponse.result,
              };
              updateBaselineBadge();
            } else {
              UI.showToast(
                "먼저 기준 요청을 1회 전송해 기준 응답을 만든 뒤 순차 비교를 실행해 주세요.",
                "warn",
              );
              return;
            }
          }

          let plan;
          try {
            plan = buildActiveQaPlan();
          } catch (err) {
            UI.showToast(err.message, "warn");
            return;
          }

          qaBatchRunning = true;
          qaBatchCancelled = false;
          qaRunBtn.disabled = true;
          if (cloneSendBtn) cloneSendBtn.disabled = true;
          qaStopBtn?.classList.remove("hidden");
          switchResTab("compare");

          const fallbackAuth = cloneAuthChk ? Boolean(cloneAuthChk.checked) : true;
          const executionMode =
            qaExecModeEl?.value === "parallel" ? "parallel" : "sequential";
          const modeLabel = executionMode === "parallel" ? "병렬" : "순차";
          const batchController = new AbortController();
          activeController = batchController;
          let completed = 0;

          if (qaProgressBadgeEl) {
            qaProgressBadgeEl.className = "badge badge-warn";
            qaProgressBadgeEl.textContent = `${modeLabel} 실행 중 0/${plan.items.length}`;
          }
          statusBadge.className = "badge badge-warn";
          statusBadge.textContent = `[QA ${modeLabel}] 0/${plan.items.length} 실행 시작...`;

          try {
            await runQaTasks(
              plan.items,
              {
                executionMode,
                intervalMs: plan.intervalMs,
                concurrency: QA_PARALLEL_CONCURRENCY,
                signal: batchController.signal,
                waitFn: waitMsWithAbort,
              },
              async (item, idx) => {
                if (qaBatchCancelled || batchController.signal.aborted) return;
                const itemIncludeAuth =
                  typeof item.includeAuth === "boolean"
                    ? item.includeAuth
                    : fallbackAuth;

                let result;
                try {
                  result = await executeSingleRequest(
                    item.request,
                    batchController.signal,
                  );
                } catch (err) {
                  if (qaBatchCancelled || batchController.signal.aborted) {
                    return;
                  }
                  result = {
                    status: 0,
                    statusText: "Network Error",
                    headers: {},
                    body: String(err?.message || "요청 실패"),
                    elapsed: 0,
                    via: modeEl.value,
                  };
                }

                completed += 1;
                if (qaProgressBadgeEl) {
                  qaProgressBadgeEl.className = "badge badge-warn";
                  qaProgressBadgeEl.textContent = `${modeLabel} 실행 중 ${completed}/${plan.items.length}`;
                }
                statusBadge.className = "badge badge-warn";
                statusBadge.textContent = `[QA ${modeLabel} ${completed}/${plan.items.length}] ${item.label}`;

                const cmpEntry = {
                  id: `cmp_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
                  at: Date.now(),
                  req: item.request,
                  result,
                  includeAuth: itemIncludeAuth,
                  candidateLabel: item.label,
                  cmp: compareApiResponses(baselineSnapshot.result, result),
                };
                compareHistory.unshift(cmpEntry);
                compareHistory = compareHistory.slice(0, MAX_QA_CANDIDATES);
                activeCompareId = cmpEntry.id;

                const formattedBody = tryPrettyBody(result.body).pretty;
                resBodyEl.textContent = formattedBody || "(빈 응답 본문)";
                resHeadersEl.textContent = Object.entries(result.headers || {})
                  .map(([k, v]) => `${k}: ${v}`)
                  .join("\n");
                lastResponse = {
                  req: item.request,
                  reqMeta: {
                    query: item.draft.query,
                    bodyType: item.draft.bodyType,
                    authType: item.draft.authType,
                    mode: modeEl.value,
                  },
                  result,
                  formattedBody,
                  error: result.status === 0 ? result.body : null,
                };
                renderCompareView(baselineSnapshot, item.request, result);
                renderExpectationResults(result);
              },
            );

            const doneText = qaBatchCancelled
              ? `중지됨 (${completed}/${plan.items.length}건 완료)`
              : `완료 (${completed}/${plan.items.length}건)`;
            if (qaProgressBadgeEl) {
              qaProgressBadgeEl.className = qaBatchCancelled
                ? "badge badge-warn"
                : "badge badge-ok";
              qaProgressBadgeEl.textContent = doneText;
            }
            statusBadge.className = qaBatchCancelled
              ? "badge badge-warn"
              : "badge badge-ok";
            statusBadge.textContent = `[QA ${modeLabel} 비교] ${doneText}`;
            UI.showToast(
              `QA ${modeLabel} 비교 ${doneText} — 비교 누적 이력에서 각 행의 [상세], [Diff], [AI]로 확인할 수 있습니다.`,
              qaBatchCancelled ? "warn" : "ok",
            );
          } finally {
            qaBatchRunning = false;
            qaBatchCancelled = false;
            activeController = null;
            qaRunBtn.disabled = false;
            if (cloneSendBtn) cloneSendBtn.disabled = false;
            qaStopBtn?.classList.add("hidden");
            refreshQaBatchControls();
          }
        };
      }

      sendBtn.onclick = async () => {
        if (activeController) {
          activeController.abort();
          return;
        }
        let req = null;
        const controller = new AbortController();
        activeController = controller;
        try {
          req = apiBuildRequest();
          lastResponse = null;
          setAiBtnEmphasis(false);
          setSendBusy(true);
          statusBadge.className = "badge badge-warn";
          statusBadge.textContent = "요청 중...";
          sizeBadge.classList.add("hidden");
          resBodyEl.textContent = "응답을 기다리는 중입니다...";
          resHeadersEl.textContent = "";

          const result = await executeSingleRequest(req, controller.signal);

          const ok = result.status >= 200 && result.status < 400;
          statusBadge.className = `badge ${ok ? "badge-ok" : "badge-danger"}`;
          statusBadge.textContent = `${result.status} ${result.statusText} · ${result.elapsed}ms (${result.via})`;
          setAiBtnEmphasis(!ok);

          const byteLen = new TextEncoder().encode(result.body || "").length;
          sizeBadge.textContent = formatBytes(byteLen);
          sizeBadge.classList.remove("hidden");

          let formattedBody = result.body;
          try {
            formattedBody = JSON.stringify(JSON.parse(result.body), null, 2);
          } catch (_e) {
            // keep plain text
          }
          lastResponse = {
            req,
            reqMeta: {
              query: queryEl.value.trim(),
              bodyType: bodyTypeEl.value,
              authType: authTypeEl.value,
              mode: modeEl.value,
            },
            result,
            formattedBody,
            error: null,
          };
          resBodyEl.textContent = formattedBody || "(빈 응답 본문)";
          resHeadersEl.textContent = Object.entries(result.headers || {})
            .map(([k, v]) => `${k}: ${v}`)
            .join("\n");
          renderSecurityAudit(auditApiExchange(req, result));
          renderExpectationResults(result);
          if (baselineSnapshot && baselineSnapshot.result) {
            renderCompareView(baselineSnapshot, req, result);
          }

          const hist = loadHistory();
          hist.unshift({
            method: req.method,
            url: req.url,
            headers: apiHistorySafeHeaders(req.headers),
            body: req.body || "",
            at: Date.now(),
          });
          App.storage.setJson(App.STORAGE_KEYS.apiHistory, hist.slice(0, 20));
          renderHistory();
        } catch (err) {
          if (controller.signal.aborted) {
            statusBadge.className = "badge badge-warn";
            statusBadge.textContent = "취소됨";
            resBodyEl.textContent = "사용자가 요청을 취소했습니다.";
            resHeadersEl.textContent = "";
            setAiBtnEmphasis(false);
            return;
          }
          lastResponse = req
            ? {
                req,
                reqMeta: {
                  query: queryEl.value.trim(),
                  bodyType: bodyTypeEl.value,
                  authType: authTypeEl.value,
                  mode: modeEl.value,
                },
                result: null,
                formattedBody: "",
                error: err.message,
              }
            : null;
          statusBadge.className = "badge badge-danger";
          statusBadge.textContent = "오류";
          resBodyEl.textContent = `요청 실패: ${err.message}\n\nCORS 오류가 발생했다면 로컬 Python 서버/EXE 환경에서 '프록시(Proxy)' 모드를 사용해 보세요.`;
          resHeadersEl.textContent = "";
          setAiBtnEmphasis(true);
        } finally {
          if (activeController === controller) {
            activeController = null;
          }
          setSendBusy(false);
        }
      };

      // Cross-Tool Bridge Buttons
      root.querySelector("#btn-api-to-json").onclick = () => {
        const text = lastResponse?.result ? lastResponse.formattedBody || "" : "";
        if (!text.trim()) {
          UI.showToast("먼저 API 요청을 실행해 응답 본문을 받아주세요.", "warn");
          return;
        }
        UI.sendToTool("dataStudio", {
          tab: "json",
          content: text,
          toast: "API 응답을 데이터 · 비교 스튜디오로 전달했습니다.",
        });
      };

      root.querySelector("#btn-api-to-diff").onclick = () => {
        const text = lastResponse?.result ? lastResponse.formattedBody || "" : "";
        if (!text.trim()) {
          UI.showToast("먼저 API 요청을 실행해 응답 본문을 받아주세요.", "warn");
          return;
        }
        if (baselineSnapshot && baselineSnapshot.result) {
          const basePretty = tryPrettyBody(baselineSnapshot.result.body).pretty;
          UI.sendToTool("dataStudio", {
            tab: "diff",
            diffA: basePretty,
            diffB: text,
            toast: "기준 응답(A)과 현재 응답(B)을 스마트 Diff로 전달했습니다.",
          });
          return;
        }
        UI.sendToTool("dataStudio", {
          tab: "diff",
          diffTarget: "b",
          content: text,
          toast: "API 응답을 스마트 Diff(오른쪽)로 전달했습니다.",
        });
      };

      root.querySelector("#btn-api-to-ai").onclick = () => {
        let req = lastResponse?.req || null;
        let reqMeta = lastResponse?.reqMeta || null;
        if (!req) {
          try {
            req = apiBuildRequest();
            reqMeta = {
              query: queryEl.value.trim(),
              bodyType: bodyTypeEl.value,
              authType: authTypeEl.value,
              mode: modeEl.value,
            };
          } catch (_err) {
            req = null;
          }
        }
        if (!req && !lastResponse?.result && !lastResponse?.error) {
          UI.showToast("분석할 API 요청 또는 응답이 없습니다.", "warn");
          return;
        }

        const prompt = buildAiAnalysisPrompt({
          req,
          reqMeta,
          result: lastResponse?.result || null,
          error: lastResponse?.error || null,
          formattedBody: lastResponse?.formattedBody || "",
          compareSummary: lastCompareSummary || "",
          fallbackMethod: methodEl.value,
          fallbackUrl: urlEl.value,
          fallbackMode: modeEl.value,
          fallbackAuth: authTypeEl.value,
          fallbackBodyType: bodyTypeEl.value,
        });

        UI.sendToTool("ai", {
          role: "code",
          prompt,
          autoSend: true,
          toast: "API 요청·응답 전체를 AI 어시스턴트로 전달해 분석을 시작합니다.",
        });
      };

      root.querySelector("#btn-api-copy-res").onclick = async () => {
        await App.copyText(resBodyEl.textContent || "");
        UI.showToast("응답 본문을 복사했습니다.", "success");
      };

      root.querySelector("#btn-api-clear-hist").onclick = () => {
        App.storage.setJson(App.STORAGE_KEYS.apiHistory, []);
        renderHistory();
        UI.showToast("API 요청 히스토리를 비웠습니다.", "info");
      };

      root._apiApplyCurl = (rawCurl) => {
        try {
          const parsed = parseCurlCommand(rawCurl);
          applyLoadedRequest(parsed, { autoSwitchTab: true });
        } catch (err) {
          UI.showToast(`cURL 파싱 오류: ${err.message}`, "warn");
        }
      };

      root._apiApplyExternalRequest = (d) => {
        const normalized = normalizeExternalRequest(d, App.normalizeUrl);
        lastCompareSummary = "";
        applyLoadedRequest(normalized, { autoSwitchTab: true });

        const baseResRaw = d && (d.baseline_response || d.baselineResponse);
        if (baseResRaw && Number(baseResRaw.status) > 0) {
          const baseResult = {
            status: Number(baseResRaw.status) || 0,
            statusText: String(baseResRaw.statusText || ""),
            headers:
              baseResRaw.headers && typeof baseResRaw.headers === "object"
                ? { ...baseResRaw.headers }
                : {},
            body: String(baseResRaw.body || ""),
            elapsed: Number(baseResRaw.elapsed) || 0,
            via: String(baseResRaw.via || "Inspector"),
          };
          const draft = captureCurrentDraft();
          let composedReq = null;
          try {
            composedReq = composeSingleRequest(draft, App.normalizeUrl);
          } catch (_e) {
            composedReq = {
              method: draft.method,
              url: draft.url,
              headers: parseKeyValueLines(draft.headers || ""),
              body: draft.body || undefined,
            };
          }
          const ok = baseResult.status >= 200 && baseResult.status < 400;
          statusBadge.className = `badge ${ok ? "badge-ok" : "badge-danger"}`;
          statusBadge.textContent = `${baseResult.status} ${baseResult.statusText} · ${baseResult.elapsed}ms (${baseResult.via})`;
          const byteLen = new TextEncoder().encode(baseResult.body || "").length;
          sizeBadge.textContent = formatBytes(byteLen);
          sizeBadge.classList.remove("hidden");

          const formattedBody = tryPrettyBody(baseResult.body).pretty;
          resBodyEl.textContent = formattedBody || "(빈 응답 본문)";
          resHeadersEl.textContent = Object.entries(baseResult.headers || {})
            .map(([k, v]) => `${k}: ${v}`)
            .join("\n");

          lastResponse = {
            req: composedReq,
            reqMeta: {
              query: draft.query,
              bodyType: draft.bodyType,
              authType: draft.authType,
              mode: modeEl.value,
            },
            result: baseResult,
            formattedBody,
            error: null,
          };
          baselineSnapshot = {
            draft,
            req: composedReq,
            result: baseResult,
          };
          updateBaselineBadge();
          renderSecurityAudit(auditApiExchange(composedReq, baseResult));

          const suggestedExpect = suggestExpectationSpecsFromResponse(baseResult);
          if (expectInputEl && suggestedExpect.length) {
            expectInputEl.value = suggestedExpect.join(", ");
          }
          renderExpectationResults(baseResult);
        }

        if (d && (d.open_qa || d.openQa)) {
          populateCloneEditor(captureCurrentDraft());
          cloneDrawer?.classList.remove("hidden");
          if (qaBatchBoxEl) qaBatchBoxEl.open = true;

          // Smart target auto-selection: query if query params exist, else numeric/last path segment
          const qPairs = parseKeyValuePairs(cloneQueryEl?.value || "");
          let urlHasQuery = qPairs.length > 0;
          try {
            const u = new URL(
              /^https?:\/\//i.test(cloneUrlEl.value)
                ? cloneUrlEl.value
                : `https://${cloneUrlEl.value}`,
            );
            if (Array.from(u.searchParams.keys()).length > 0) {
              urlHasQuery = true;
            }
          } catch (_e) {}

          const segs = extractUrlPathSegments(cloneUrlEl?.value || "");
          const numericSegIdx = segs.findIndex((s) => /^\d+$/.test(s));
          if (qaTargetTypeEl) {
            qaTargetTypeEl.value =
              numericSegIdx >= 0 ? "path" : urlHasQuery ? "query" : "path";
          }
          if (numericSegIdx >= 0) {
            selectedSegIndex = numericSegIdx;
          }
          refreshQaBatchControls();
          if (qaValuesEl) {
            const sample = getCurrentQaTargetSampleValue();
            qaValuesEl.value = suggestQaCandidateValues(sample).join(", ");
            refreshQaBatchControls();
          }
          UI.showToast(
            "인스펙터 캡처 응답을 기준으로 고정하고 QA 후보 값·기대 키를 자동 채웠습니다.",
            "ok",
          );
        }
      };

      renderCollections();
      renderHistory();
      updateReqTabBadges();
      renderSecurityAudit(null);

      if (window.GoodEtcContextMenu && !root._apiCtxWired) {
        root._apiCtxWired = true;
        window.GoodEtcContextMenu.register({
          id: "api-response-body",
          priority: 75,
          selector: "#api-res-body",
          build({ matchedEl }) {
            const text = String(matchedEl.textContent || "").trim();
            if (!text) return null;
            return {
              anchor: matchedEl,
              items: [
                {
                  icon: "copy",
                  label: "응답 전체 복사",
                  run: async () => {
                    await App.copyText(text);
                    UI.showToast("응답 본문을 복사했습니다.", "success");
                  },
                },
                {
                  icon: "braces",
                  label: "데이터 트리 · 코드 변환에서 보기",
                  magic: true,
                  run: () => root.querySelector("#btn-api-to-json")?.click(),
                },
                {
                  icon: "diff",
                  label: "스마트 Diff 비교로 보내기",
                  run: () => root.querySelector("#btn-api-to-diff")?.click(),
                },
                {
                  icon: "bot",
                  label: "AI 요청·응답 전체 분석",
                  run: () => root.querySelector("#btn-api-to-ai")?.click(),
                },
              ],
            };
          },
        });

        window.GoodEtcContextMenu.register({
          id: "api-saved-or-history-row",
          priority: 76,
          selector:
            "#api-col-list .api-history-row, #api-history-list .api-history-row",
          build({ matchedEl }) {
            const loadBtn = matchedEl.querySelector(
              "[data-col-load], [data-hist-load]",
            );
            const delBtn = matchedEl.querySelector("[data-col-del]");
            const isCol = Boolean(matchedEl.querySelector("[data-col-load]"));
            const idx = Number(
              loadBtn?.dataset.colLoad ?? loadBtn?.dataset.histLoad ?? -1,
            );
            const item = isCol ? loadCollections()[idx] : loadHistory()[idx];
            if (!item) return null;
            return {
              anchor: matchedEl,
              items: [
                {
                  icon: "play",
                  label: "이 요청 불러오기",
                  magic: true,
                  run: () => loadBtn?.click(),
                },
                {
                  icon: "copy",
                  label: "URL 복사",
                  run: async () => {
                    await App.copyText(item.url || "");
                    UI.showToast("요청 URL을 복사했습니다.", "success");
                  },
                },
                {
                  icon: "terminal",
                  label: "cURL 명령으로 복사",
                  run: async () => {
                    await App.copyText(
                      buildCurlCommand({
                        method: item.method,
                        url: item.url,
                        headers: item.headers,
                        body: item.body,
                      }),
                    );
                    UI.showToast("cURL 명령을 복사했습니다.", "success");
                  },
                },
                ...(delBtn
                  ? [
                      { type: "separator" },
                      {
                        icon: "trash",
                        label: "저장된 요청 삭제",
                        danger: true,
                        run: () => delBtn.click(),
                      },
                    ]
                  : []),
              ],
            };
          },
        });
      }
    },
    onActivate(section, opts) {
      if (!opts) return;
      if (opts.request && section._apiApplyExternalRequest) {
        section._apiApplyExternalRequest(opts.request);
      } else if (typeof opts.curl === "string" && section._apiApplyCurl) {
        section._apiApplyCurl(opts.curl);
      }
    },
  });

  window.GoodEtcApi = {
    parseKeyValueLines,
    apiHistorySafeHeaders,
    parseCurlCommand,
    buildCurlCommand,
    cloneRequestDraft,
    extractUrlPathSegments,
    replaceUrlPathSegment,
    setJsonBodyField,
    composeSingleRequest,
    parseCandidateValues,
    buildCandidateComparisonRequests,
    buildCompatibilityMatrixRequests,
    runQaTasks,
    parseExpectationSpecs,
    evaluateResponseExpectations,
    suggestExpectationSpecsFromResponse,
    suggestQaCandidateValues,
    shouldPreferProxy,
    hasMaskedHeaderPlaceholder,
    compareApiResponses,
    formatCompareHistoryMarkdown,
    normalizeExternalRequest,
    buildAiAnalysisPrompt,
  };
})();
