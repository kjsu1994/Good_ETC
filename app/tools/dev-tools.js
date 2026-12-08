/* =========================================================================
   Good ETC Studio OS — Developer All-in-One Toolkit (v4)
   Consolidates 4 utility panels into 4 high-speed tabs with pro features:
   1) Regex Lab (Live inline highlight, capture groups, replace, 8 presets)
   2) Text · Encoding · JWT Decoder · SHA-256/512 Hash · Batch UUID v4
   3) Date · Timestamp · Korean Cron Expression Explainer & Next 5 Runs
   4) CharCode · UTF-8 · HEX Packet Analyzer (LE/BE, XOR/Sum8/CRC16, ASCII)
   ========================================================================= */
(function () {
  "use strict";

  const App = window.GoodEtcApp;
  const Icons = window.GoodEtcIcons;
  const UI = window.GoodEtcUI;

  /* ---- Shared Pure Helpers (also exported for unit tests) ---- */
  function runTextTool(mode, raw) {
    const text = String(raw ?? "");
    const lines = text.replace(/\r\n?/g, "\n").split("\n");
    switch (mode) {
      case "dedupe":
        return Array.from(new Set(lines)).join("\n");
      case "sortAsc":
        return [...lines].sort((a, b) => a.localeCompare(b, "ko")).join("\n");
      case "sortDesc":
        return [...lines].sort((a, b) => b.localeCompare(a, "ko")).join("\n");
      case "trimLines":
        return lines
          .map((l) => l.trim())
          .filter(Boolean)
          .join("\n");
      case "lineNumbers":
        return lines.map((l, i) => `${i + 1}. ${l}`).join("\n");
      case "upper":
        return text.toUpperCase();
      case "lower":
        return text.toLowerCase();
      case "b64Encode":
        return App.encodeBase64Text(text);
      case "b64Decode":
        return App.decodeBase64Text(text);
      case "urlEncode":
        return encodeURIComponent(text);
      case "urlDecode":
        return decodeURIComponent(text);
      case "jsonString":
        return JSON.stringify(text);
      default:
        return text;
    }
  }

  function base64UrlDecode(seg) {
    const clean = String(seg || "")
      .replace(/-/g, "+")
      .replace(/_/g, "/");
    const pad = clean.length % 4 ? "=".repeat(4 - (clean.length % 4)) : "";
    return App.decodeBase64Text(clean + pad);
  }

  function decodeJwtToken(rawToken) {
    const token = String(rawToken || "")
      .trim()
      .replace(/^Bearer\s+/i, "");
    const parts = token.split(".");
    if (parts.length < 2) {
      throw new Error("유효한 JWT 형식(header.payload.signature)이 아닙니다.");
    }
    const header = JSON.parse(base64UrlDecode(parts[0]));
    const payload = JSON.parse(base64UrlDecode(parts[1]));
    const nowSec = Math.floor(Date.now() / 1000);
    let expStatus = "만료 시간(exp) 없음";
    let isExpired = false;
    if (typeof payload.exp === "number") {
      const diff = payload.exp - nowSec;
      const expDate = new Date(payload.exp * 1000).toLocaleString("ko-KR", {
        hour12: false,
      });
      if (diff <= 0) {
        isExpired = true;
        expStatus = `만료됨 (${expDate}, exp=${payload.exp})`;
      } else {
        const hrs = Math.floor(diff / 3600);
        const mins = Math.floor((diff % 3600) / 60);
        const secs = diff % 60;
        expStatus = `유효 · ${hrs}시간 ${mins}분 ${secs}초 남음 (${expDate}, exp=${payload.exp})`;
      }
    }
    return {
      header,
      payload,
      signature: parts[2] || "",
      expStatus,
      isExpired,
    };
  }

  function parseCronField(expr, min, max) {
    const set = new Set();
    const parts = String(expr || "")
      .trim()
      .split(",");
    for (const part of parts) {
      if (!part) continue;
      let range = part;
      let step = 1;
      if (part.includes("/")) {
        const [r, s] = part.split("/");
        range = r || "*";
        step = parseInt(s, 10);
        if (!Number.isFinite(step) || step <= 0) {
          throw new Error(`잘못된 간격 값: ${part}`);
        }
      }
      let start = min;
      let end = max;
      if (range !== "*") {
        if (range.includes("-")) {
          const [a, b] = range.split("-").map((n) => parseInt(n, 10));
          start = a;
          end = b;
        } else {
          start = parseInt(range, 10);
          end = part.includes("/") ? max : start;
        }
      }
      if (
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        start < min ||
        end > max ||
        start > end
      ) {
        throw new Error(`허용 범위(${min}~${max}) 초과: ${part}`);
      }
      for (let v = start; v <= end; v += step) {
        set.add(v);
      }
    }
    if (!set.size) throw new Error("유효한 값이 없습니다.");
    return set;
  }

  function explainCronExpression(expr) {
    const fields = String(expr || "")
      .trim()
      .split(/\s+/);
    if (fields.length !== 5) {
      throw new Error(
        "5자리 표준 Cron 형식(분 시 일 월 요일)으로 입력하세요. 예: 0 9 * * 1-5",
      );
    }
    const [minF, hourF, domF, monF, dowF] = fields;
    // Validate ranges
    parseCronField(minF, 0, 59);
    parseCronField(hourF, 0, 23);
    parseCronField(domF, 1, 31);
    parseCronField(monF, 1, 12);
    parseCronField(dowF.replace(/7/g, "0"), 0, 6);

    const dowNames = ["일", "월", "화", "수", "목", "금", "토"];
    const fmtDow = (raw) => {
      if (raw === "*") return "";
      if (raw === "1-5") return "평일(월~금)";
      if (raw === "0,6" || raw === "6,0" || raw === "6-7") return "주말(토·일)";
      return (
        "매주 " +
        raw
          .replace(/7/g, "0")
          .split(",")
          .map((seg) =>
            seg.includes("-")
              ? seg
                  .split("-")
                  .map((n) => dowNames[Number(n)] || n)
                  .join("~")
              : dowNames[Number(seg)] || seg,
          )
          .join("·") +
        "요일"
      );
    };

    const parts = [];
    if (monF !== "*") parts.push(`${monF}월`);
    if (domF !== "*") parts.push(`매월 ${domF}일`);
    const dowText = fmtDow(dowF);
    if (dowText) parts.push(dowText);
    if (!parts.length) parts.push("매일");

    if (hourF === "*" && minF === "*") {
      parts.push("매분마다");
    } else if (hourF === "*" && minF.startsWith("*/")) {
      parts.push(`${minF.slice(2)}분 간격으로`);
    } else if (hourF.startsWith("*/")) {
      parts.push(`${hourF.slice(2)}시간 간격 ${minF}분에`);
    } else if (hourF === "*") {
      parts.push(`매시간 ${minF}분에`);
    } else {
      parts.push(`${hourF}시 ${minF}분에`);
    }
    return `${parts.join(" ")} 실행`;
  }

  function getNextCronRuns(expr, count = 5, fromDate = new Date()) {
    const fields = String(expr || "")
      .trim()
      .split(/\s+/);
    if (fields.length !== 5) return [];
    const mins = parseCronField(fields[0], 0, 59);
    const hours = parseCronField(fields[1], 0, 23);
    const doms = parseCronField(fields[2], 1, 31);
    const mons = parseCronField(fields[3], 1, 12);
    const dows = parseCronField(fields[4].replace(/7/g, "0"), 0, 6);
    const domAny = fields[2] === "*";
    const dowAny = fields[4] === "*";

    const cur = new Date(fromDate.getTime());
    cur.setSeconds(0, 0);
    cur.setMinutes(cur.getMinutes() + 1);

    const results = [];
    let guard = 0;
    while (results.length < count && guard < 525600) {
      guard += 1;
      if (!mons.has(cur.getMonth() + 1)) {
        cur.setMonth(cur.getMonth() + 1, 1);
        cur.setHours(0, 0, 0, 0);
        continue;
      }
      const domMatch = doms.has(cur.getDate());
      const dowMatch = dows.has(cur.getDay());
      const dayOk =
        domAny && dowAny
          ? true
          : domAny
            ? dowMatch
            : dowAny
              ? domMatch
              : domMatch || dowMatch;
      if (!dayOk) {
        cur.setDate(cur.getDate() + 1);
        cur.setHours(0, 0, 0, 0);
        continue;
      }
      if (!hours.has(cur.getHours())) {
        cur.setHours(cur.getHours() + 1, 0, 0, 0);
        continue;
      }
      if (!mins.has(cur.getMinutes())) {
        cur.setMinutes(cur.getMinutes() + 1, 0, 0);
        continue;
      }
      results.push(new Date(cur.getTime()));
      cur.setMinutes(cur.getMinutes() + 1, 0, 0);
    }
    return results;
  }

  function computeChecksums(bytes) {
    let xor = 0;
    let sum = 0;
    let crc = 0xffff;
    for (const b of bytes) {
      xor ^= b;
      sum = (sum + b) & 0xff;
      crc ^= b;
      for (let bit = 0; bit < 8; bit += 1) {
        if (crc & 1) crc = (crc >>> 1) ^ 0xa001;
        else crc >>>= 1;
      }
    }
    return {
      xor: xor.toString(16).toUpperCase().padStart(2, "0"),
      sum8: sum.toString(16).toUpperCase().padStart(2, "0"),
      crc16: crc.toString(16).toUpperCase().padStart(4, "0"),
    };
  }

  function hexToAscii(rawHex) {
    const clean = String(rawHex || "").replace(/[^0-9a-fA-F]/g, "");
    const bytes = [];
    for (let i = 0; i + 1 < clean.length; i += 2) {
      bytes.push(parseInt(clean.slice(i, i + 2), 16));
    }
    try {
      return new TextDecoder("utf-8", { fatal: false }).decode(
        new Uint8Array(bytes),
      );
    } catch (_e) {
      return bytes
        .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : "."))
        .join("");
    }
  }

  function asciiToHex(text) {
    const bytes = new TextEncoder().encode(String(text || ""));
    return Array.from(bytes)
      .map((b) => b.toString(16).toUpperCase().padStart(2, "0"))
      .join(" ");
  }

  async function computeHashHex(algo, text) {
    const data = new TextEncoder().encode(String(text || ""));
    if (window.crypto && window.crypto.subtle) {
      const buf = await window.crypto.subtle.digest(algo, data);
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    }
    throw new Error(
      "현재 보안 컨텍스트(HTTP 원격 등)에서는 Web Crypto API를 사용할 수 없습니다.",
    );
  }

  function genUuidV4() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === "x" ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  const REGEX_PRESETS = [
    ["이메일", "[\\w.+-]+@[\\w-]+\\.[\\w.-]+", "gm"],
    ["휴대폰", "01[016789]-?\\d{3,4}-?\\d{4}", "gm"],
    ["IPv4", "\\b(?:\\d{1,3}\\.){3}\\d{1,3}\\b", "gm"],
    ["URL", "https?:\\/\\/[^\\s\"'<>]+", "gm"],
    ["ISO 날짜", "(\\d{4})-(\\d{2})-(\\d{2})", "gm"],
    [
      "UUID",
      "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}",
      "gi",
    ],
    ["한글 추출", "[가-힣]+", "gm"],
    ["로그 레벨", "\\b(ERROR|FATAL|WARN|WARNING|INFO|DEBUG)\\b", "gm"],
  ];

  const CRON_PRESETS = [
    ["평일 오전 9시", "0 9 * * 1-5"],
    ["매 5분마다", "*/5 * * * *"],
    ["매일 자정", "0 0 * * *"],
    ["매주 월 08:30", "30 8 * * 1"],
    ["매월 1일 09:00", "0 9 1 * *"],
  ];

  UI.registerTool({
    id: "devToolkit",
    title: "개발자 만능 툴킷",
    shortTitle: "개발자 툴킷",
    subtitle:
      "정규식 랩(실시간 하이라이트) · 텍스트/JWT/SHA 해시 · 날짜/Cron 해석 · HEX/패킷 체크섬",
    group: "dev",
    icon: "wrench",
    keywords: [
      "regex",
      "정규식",
      "text",
      "base64",
      "urlencode",
      "jwt",
      "sha256",
      "hash",
      "uuid",
      "date",
      "timestamp",
      "epoch",
      "cron",
      "hex",
      "crc16",
      "패킷",
      "툴킷",
    ],
    mount(root, { buildToolHeader, wireToolHeader }) {
      const now = new Date();
      const pad = (n) => String(n).padStart(2, "0");
      const localNow = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
      const savedChar = App.storage.get(
        App.STORAGE_KEYS.charInput,
        "Hello 안녕",
      );
      const savedHex = App.storage.get(
        App.STORAGE_KEYS.hexSpec,
        "header:2, cmd:1, length:2, payload:4",
      );

      const textModes = [
        ["dedupe", "중복 줄 제거"],
        ["sortAsc", "오름차순 정렬"],
        ["sortDesc", "내림차순 정렬"],
        ["trimLines", "빈 줄·공백 정리"],
        ["lineNumbers", "줄 번호"],
        ["upper", "대문자"],
        ["lower", "소문자"],
        ["b64Encode", "Base64 인코드"],
        ["b64Decode", "Base64 디코드"],
        ["urlEncode", "URL 인코드"],
        ["urlDecode", "URL 디코드"],
        ["jsonString", "JSON 문자열화"],
      ];

      root.innerHTML = `
        ${buildToolHeader(this, {
          helpHtml:
            "<div><strong>개발자 만능 툴킷</strong>: 자주 쓰는 개발 유틸 4종을 한 화면에 탭으로 통합했습니다. 상단 탭으로 <strong>정규식 랩</strong>, <strong>텍스트·JWT·해시</strong>, <strong>날짜·Cron</strong>, <strong>문자·HEX 패킷</strong>을 즉시 전환하세요.</div>",
        })}

        <div class="pill-tabs" id="dtk-main-tabs">
          <button type="button" class="pill-tab is-active" data-dtk-tab="regex">${Icons.svg("regex", "svg-ic-sm")} 정규식 랩</button>
          <button type="button" class="pill-tab" data-dtk-tab="text">${Icons.svg("lock", "svg-ic-sm")} 텍스트 · JWT · 해시</button>
          <button type="button" class="pill-tab" data-dtk-tab="date">${Icons.svg("calendar", "svg-ic-sm")} 날짜 · 타임스탬프 · Cron</button>
          <button type="button" class="pill-tab" data-dtk-tab="hex">${Icons.svg("hash", "svg-ic-sm")} 문자 · HEX · 패킷</button>
        </div>

        <!-- TAB 1: Regex Lab -->
        <div data-dtk-pane="regex" class="anim-panel" style="display:flex;flex-direction:column;gap:12px;flex:1;">
          <div class="preset-chips" aria-label="정규식 프리셋">
            <span class="badge">프리셋</span>
            ${REGEX_PRESETS.map(
              ([label], i) =>
                `<button type="button" class="preset-chip" data-rx-preset="${i}">${App.escapeHtml(label)}</button>`,
            ).join("")}
          </div>
          <div class="form-grid-2">
            <input id="rx-pattern" class="field is-mono" placeholder="정규식 패턴" value="(\\d{4})-(\\d{2})-(\\d{2})" />
            <div style="display:flex;gap:8px;">
              <input id="rx-flags" class="field is-mono" style="width:92px;" placeholder="플래그" value="gm" />
              <input id="rx-replace" class="field is-mono" placeholder="치환 패턴 (선택, 예: $1/$2/$3)" />
              <button type="button" class="btn btn-sm btn-bridge" id="btn-rx-to-ai" title="AI에게 정규식 설명/생성 요청">${Icons.svg("bot", "svg-ic-sm")} AI</button>
            </div>
          </div>
          <div class="stat-strip" id="rx-stats"></div>
          <div class="split-pane">
            <div class="pane-box" id="rx-in-pane">
              <div class="pane-head"><strong>테스트 문자열</strong></div>
              <textarea id="rx-input" class="field is-mono" style="flex:1;min-height:170px;" placeholder="테스트할 문자열을 입력하세요.">배포일: 2026-12-02
검증일: 2026-12-05
문의: dev@goodetc.io / 010-1234-5678 / 192.168.0.10</textarea>
              <div class="pane-head" style="margin-top:4px;"><strong>실시간 매치 하이라이트</strong></div>
              <div id="rx-highlight" class="regex-highlight-box"></div>
            </div>
            <div class="pane-box">
              <div class="pane-head">
                <strong>매치 상세 · 캡처 그룹 · 치환</strong>
                <button type="button" class="btn btn-sm" id="btn-rx-copy">${Icons.svg("copy", "svg-ic-sm")} 복사</button>
              </div>
              <pre id="rx-output" class="code-output"></pre>
            </div>
          </div>
        </div>

        <!-- TAB 2: Text · Encoding · JWT · Hash · UUID -->
        <div data-dtk-pane="text" class="hidden anim-panel" style="display:flex;flex-direction:column;gap:12px;flex:1;">
          <div class="pill-tabs" id="dtk-text-subtabs">
            <button type="button" class="pill-tab is-active" data-tsub="transform">텍스트 · Base64 · URL</button>
            <button type="button" class="pill-tab" data-tsub="jwt">JWT 디코더</button>
            <button type="button" class="pill-tab" data-tsub="crypto">SHA 해시 · UUID 생성</button>
          </div>

          <!-- 2-A Text Transform -->
          <div data-tsub-pane="transform" class="anim-panel" style="display:flex;flex-direction:column;gap:10px;">
            <div class="preset-chips" id="tt-modes">
              ${textModes
                .map(
                  ([id, label], idx) =>
                    `<button type="button" class="preset-chip ${idx === 0 ? "is-active" : ""}" data-tt-mode="${id}">${label}</button>`,
                )
                .join("")}
            </div>
            <div class="stat-strip" id="tt-stats"></div>
            <div class="split-pane">
              <div class="pane-box">
                <div class="pane-head">
                  <strong>입력 텍스트</strong>
                  <div style="display:flex;gap:6px;">
                    <button type="button" class="btn btn-sm btn-primary" id="btn-tt-run">변환 실행</button>
                    <button type="button" class="btn btn-sm btn-ghost" id="btn-tt-clear">지우기</button>
                  </div>
                </div>
                <textarea id="tt-input" class="field is-mono" style="flex:1;min-height:230px;" placeholder="변환할 텍스트를 입력하세요."></textarea>
              </div>
              <div class="pane-box">
                <div class="pane-head">
                  <strong>출력 결과</strong>
                  <div style="display:flex;gap:6px;">
                    <button type="button" class="btn btn-sm" id="btn-tt-copy">${Icons.svg("copy", "svg-ic-sm")} 복사</button>
                    <button type="button" class="btn btn-sm" id="btn-tt-dl">${Icons.svg("download", "svg-ic-sm")} 저장</button>
                  </div>
                </div>
                <pre id="tt-output" class="code-output"></pre>
              </div>
            </div>
          </div>

          <!-- 2-B JWT Decoder -->
          <div data-tsub-pane="jwt" class="hidden anim-panel" style="display:flex;flex-direction:column;gap:10px;">
            <div class="pane-box">
              <div class="pane-head">
                <strong>JWT 토큰 입력 (브라우저 로컬 디코딩 · 외부 전송 없음)</strong>
                <div style="display:flex;gap:6px;">
                  <button type="button" class="btn btn-sm" id="btn-jwt-sample">샘플 토큰</button>
                  <button type="button" class="btn btn-sm btn-ghost" id="btn-jwt-clear">지우기</button>
                </div>
              </div>
              <textarea id="jwt-input" class="field is-mono" style="min-height:76px;" placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."></textarea>
              <div class="stat-strip" id="jwt-status"><span class="badge">토큰을 붙여넣으면 즉시 분석됩니다</span></div>
            </div>
            <div class="jwt-grid">
              <div class="jwt-card jwt-header">
                <div class="pane-head"><strong>HEADER (알고리즘 · 타입)</strong><button type="button" class="btn btn-sm" id="btn-jwt-copy-h">복사</button></div>
                <pre id="jwt-header-out" class="code-output" style="min-height:150px;"></pre>
              </div>
              <div class="jwt-card jwt-payload">
                <div class="pane-head"><strong>PAYLOAD (클레임 · 만료시각)</strong><button type="button" class="btn btn-sm" id="btn-jwt-copy-p">복사</button></div>
                <pre id="jwt-payload-out" class="code-output" style="min-height:150px;"></pre>
              </div>
            </div>
          </div>

          <!-- 2-C Hash & UUID -->
          <div data-tsub-pane="crypto" class="hidden anim-panel split-pane">
            <div class="pane-box">
              <div class="pane-head"><strong>SHA-256 / SHA-512 / SHA-1 해시 계산</strong></div>
              <textarea id="hash-input" class="field is-mono" style="min-height:110px;" placeholder="해시를 계산할 문자열을 입력하세요.">Good ETC Studio</textarea>
              <div style="display:flex;flex-direction:column;gap:8px;" id="hash-outputs"></div>
            </div>
            <div class="pane-box">
              <div class="pane-head">
                <strong>UUID v4 일괄 생성기</strong>
                <div style="display:flex;gap:6px;align-items:center;">
                  <select id="uuid-count" class="field" style="width:76px;min-height:30px;padding:2px 6px;">
                    <option value="1">1개</option>
                    <option value="5" selected>5개</option>
                    <option value="10">10개</option>
                    <option value="20">20개</option>
                  </select>
                  <button type="button" class="btn btn-sm btn-primary" id="btn-uuid-gen">생성</button>
                  <button type="button" class="btn btn-sm" id="btn-uuid-copy">${Icons.svg("copy", "svg-ic-sm")} 복사</button>
                </div>
              </div>
              <pre id="uuid-out" class="code-output" style="min-height:200px;"></pre>
            </div>
          </div>
        </div>

        <!-- TAB 3: Date · Timestamp · Cron -->
        <div data-dtk-pane="date" class="hidden anim-panel" style="display:flex;flex-direction:column;gap:12px;flex:1;">
          <div class="split-pane">
            <div class="pane-box">
              <div class="pane-head">
                <strong>타임스탬프 · 날짜 변환</strong>
                <button type="button" class="btn btn-sm btn-primary" id="btn-dt-now">현재 시각</button>
              </div>
              <input id="dt-input" class="field is-mono" placeholder="예: 1735689600 또는 2026-12-02T09:00:00" value="${Math.floor(Date.now() / 1000)}" />
              <pre id="dt-output" class="code-output" style="min-height:150px;"></pre>
            </div>
            <div class="pane-box">
              <div class="pane-head"><strong>날짜 차이 / D-Day 계산</strong></div>
              <div class="form-grid-2">
                <div>
                  <label class="setting-label"><span>시작 일시</span></label>
                  <input type="datetime-local" id="dt-a" class="field" value="${localNow}" />
                </div>
                <div>
                  <label class="setting-label"><span>종료 일시</span></label>
                  <input type="datetime-local" id="dt-b" class="field" value="${localNow}" />
                </div>
              </div>
              <pre id="dt-diff-out" class="code-output" style="min-height:130px;"></pre>
            </div>
          </div>
          <div class="pane-box">
            <div class="pane-head">
              <strong>Cron 표현식 한국어 해석기 &amp; 다음 실행 예정 5회</strong>
              <div class="preset-chips">
                ${CRON_PRESETS.map(
                  ([label, val]) =>
                    `<button type="button" class="preset-chip" data-cron-preset="${App.escapeHtml(val)}">${App.escapeHtml(label)}</button>`,
                ).join("")}
              </div>
            </div>
            <input id="cron-input" class="field is-mono" value="0 9 * * 1-5" placeholder="분 시 일 월 요일 (예: 0 9 * * 1-5)" />
            <div id="cron-summary" class="cron-summary-card"></div>
            <div id="cron-runs" class="cron-runs-grid"></div>
          </div>
        </div>

        <!-- TAB 4: CharCode · HEX · Packet -->
        <div data-dtk-pane="hex" class="hidden anim-panel" style="display:flex;flex-direction:column;gap:12px;flex:1;">
          <div class="split-pane">
            <div class="pane-box">
              <div class="pane-head">
                <strong>문자열 ↔ Unicode / UTF-8 HEX</strong>
                <button type="button" class="btn btn-sm" id="btn-cc-to-hex">패킷 창으로 보내기</button>
              </div>
              <textarea id="cc-input" class="field is-mono" style="min-height:90px;">${App.escapeHtml(savedChar)}</textarea>
              <pre id="cc-out" class="code-output"></pre>
            </div>
            <div class="pane-box">
              <div class="pane-head">
                <strong>HEX 패킷 분해 · LE/BE · 체크섬(XOR/Sum8/CRC16)</strong>
                <button type="button" class="btn btn-sm" id="btn-hx-to-ascii">HEX → 텍스트</button>
              </div>
              <input id="hx-data" class="field is-mono" placeholder="HEX 바이트 (예: AA 55 01 00 04 12 34 56 78)" value="AA 55 01 00 04 12 34 56 78" />
              <input id="hx-spec" class="field is-mono" placeholder="규격 (예: header:2, cmd:1, len:2, data:4)" value="${App.escapeHtml(savedHex)}" />
              <div class="stat-strip" id="hx-checksums"></div>
              <pre id="hx-out" class="code-output"></pre>
            </div>
          </div>
        </div>
      `;
      wireToolHeader(root);

      /* ---- Main Tab Switching ---- */
      function switchMainTab(name) {
        root
          .querySelectorAll("[data-dtk-tab]")
          .forEach((b) =>
            b.classList.toggle("is-active", b.dataset.dtkTab === name),
          );
        root
          .querySelectorAll("[data-dtk-pane]")
          .forEach((p) =>
            p.classList.toggle("hidden", p.dataset.dtkPane !== name),
          );
      }
      root.querySelectorAll("[data-dtk-tab]").forEach((btn) => {
        btn.onclick = () => switchMainTab(btn.dataset.dtkTab);
      });

      /* ---- TAB 1: Regex Lab ---- */
      const patEl = root.querySelector("#rx-pattern");
      const flagEl = root.querySelector("#rx-flags");
      const repEl = root.querySelector("#rx-replace");
      const rxInEl = root.querySelector("#rx-input");
      const rxOutEl = root.querySelector("#rx-output");
      const rxHlEl = root.querySelector("#rx-highlight");
      const rxStatsEl = root.querySelector("#rx-stats");

      function runRegex() {
        const pat = patEl.value;
        const flags = flagEl.value.replace(/[^gimsuyd]/g, "");
        const text = rxInEl.value;
        if (!pat) {
          rxOutEl.textContent = "";
          rxHlEl.textContent = text;
          rxStatsEl.innerHTML = `<span class="badge">패턴 입력 대기</span>`;
          return;
        }
        try {
          const re = new RegExp(pat, flags.includes("g") ? flags : `${flags}g`);
          const matches = [...text.matchAll(re)];
          rxStatsEl.innerHTML = `<span class="badge badge-ok">매치 ${matches.length}건</span><span class="badge">/${App.escapeHtml(pat)}/${App.escapeHtml(flags)}</span>`;

          // Live inline highlight
          let cursor = 0;
          let hlHtml = "";
          matches.forEach((m, idx) => {
            const start = m.index ?? 0;
            const len = m[0].length;
            if (start < cursor) return;
            hlHtml += App.escapeHtml(text.slice(cursor, start));
            const cls = idx % 2 === 1 ? "regex-mark alt" : "regex-mark";
            hlHtml += `<mark class="${cls}" title="매치 #${idx + 1}">${App.escapeHtml(m[0] || "∅")}</mark>`;
            cursor = start + len;
          });
          hlHtml += App.escapeHtml(text.slice(cursor));
          rxHlEl.innerHTML = hlHtml || "(빈 문자열)";

          const lines = matches.map((m, idx) => {
            const groups = m.slice(1).length
              ? ` | groups: ${JSON.stringify(m.slice(1))}`
              : "";
            return `#${idx + 1} [idx:${m.index}] "${m[0]}"${groups}`;
          });
          let out = lines.length
            ? lines.join("\n")
            : "일치하는 항목이 없습니다.";
          if (repEl.value !== "") {
            const repRe = new RegExp(pat, flags);
            out += `\n\n--- 치환 결과 ---\n${text.replace(repRe, repEl.value)}`;
          }
          rxOutEl.textContent = out;
        } catch (err) {
          rxStatsEl.innerHTML = `<span class="badge badge-danger">정규식 문법 오류</span>`;
          rxHlEl.textContent = text;
          rxOutEl.textContent = err.message;
        }
      }

      root.querySelectorAll("[data-rx-preset]").forEach((btn) => {
        btn.onclick = () => {
          const preset = REGEX_PRESETS[Number(btn.dataset.rxPreset)];
          if (!preset) return;
          patEl.value = preset[1];
          flagEl.value = preset[2];
          runRegex();
          UI.showToast(`'${preset[0]}' 정규식 프리셋을 적용했습니다.`, "info");
        };
      });
      [patEl, flagEl, repEl, rxInEl].forEach((el) =>
        el.addEventListener("input", runRegex),
      );
      root.querySelector("#btn-rx-copy").onclick = async () => {
        await App.copyText(rxOutEl.textContent);
        UI.showToast("매치 결과를 복사했습니다.", "success");
      };
      root.querySelector("#btn-rx-to-ai").onclick = () => {
        UI.sendToTool("ai", {
          role: "regex",
          prompt: `다음 정규식 패턴을 쉽게 설명하고 엣지 케이스/개선안을 알려주세요:\n패턴: /${patEl.value}/${flagEl.value}\n샘플 텍스트:\n${rxInEl.value.slice(0, 1500)}`,
          toast: "정규식 패턴을 AI 어시스턴트로 전달했습니다.",
        });
      };
      runRegex();

      /* ---- TAB 2: Text · JWT · Hash ---- */
      root.querySelectorAll("[data-tsub]").forEach((btn) => {
        btn.onclick = () => {
          const target = btn.dataset.tsub;
          root
            .querySelectorAll("[data-tsub]")
            .forEach((b) => b.classList.toggle("is-active", b === btn));
          root
            .querySelectorAll("[data-tsub-pane]")
            .forEach((p) =>
              p.classList.toggle("hidden", p.dataset.tsubPane !== target),
            );
        };
      });

      let textToolMode = "dedupe";
      const ttInEl = root.querySelector("#tt-input");
      const ttOutEl = root.querySelector("#tt-output");
      const ttStatsEl = root.querySelector("#tt-stats");

      const execText = () => {
        try {
          const res = runTextTool(textToolMode, ttInEl.value);
          ttOutEl.textContent = res;
          const inLines = ttInEl.value
            ? ttInEl.value.split(/\r\n?|\n/).length
            : 0;
          const outLines = res ? res.split(/\r\n?|\n/).length : 0;
          ttStatsEl.innerHTML = `<span class="badge">입력 ${ttInEl.value.length}자 · ${inLines}줄</span><span class="badge badge-ok">출력 ${res.length}자 · ${outLines}줄</span>`;
        } catch (err) {
          ttOutEl.textContent = `변환 오류: ${err.message}`;
          ttStatsEl.innerHTML = `<span class="badge badge-danger">오류</span>`;
        }
      };

      root.querySelectorAll("[data-tt-mode]").forEach((btn) => {
        btn.onclick = () => {
          textToolMode = btn.dataset.ttMode;
          root
            .querySelectorAll("[data-tt-mode]")
            .forEach((b) => b.classList.toggle("is-active", b === btn));
          execText();
        };
      });
      root.querySelector("#btn-tt-run").onclick = execText;
      root.querySelector("#btn-tt-clear").onclick = () => {
        ttInEl.value = "";
        ttOutEl.textContent = "";
        ttStatsEl.innerHTML = "";
      };
      root.querySelector("#btn-tt-copy").onclick = async () => {
        await App.copyText(ttOutEl.textContent);
        UI.showToast("변환 결과를 복사했습니다.", "success");
      };
      root.querySelector("#btn-tt-dl").onclick = () => {
        App.downloadFile("text-output.txt", ttOutEl.textContent);
      };

      // JWT Decoder
      const jwtInput = root.querySelector("#jwt-input");
      const jwtStatus = root.querySelector("#jwt-status");
      const jwtHeadOut = root.querySelector("#jwt-header-out");
      const jwtPayOut = root.querySelector("#jwt-payload-out");

      function runJwt() {
        const raw = jwtInput.value.trim();
        if (!raw) {
          jwtStatus.innerHTML = `<span class="badge">토큰을 붙여넣으면 즉시 분석됩니다</span>`;
          jwtHeadOut.textContent = "";
          jwtPayOut.textContent = "";
          return;
        }
        try {
          const decoded = decodeJwtToken(raw);
          jwtHeadOut.textContent = JSON.stringify(decoded.header, null, 2);
          jwtPayOut.textContent = JSON.stringify(decoded.payload, null, 2);
          jwtStatus.innerHTML = `
            <span class="badge badge-ok">JWT 디코딩 성공</span>
            <span class="badge">alg: ${App.escapeHtml(decoded.header.alg || "-")}</span>
            <span class="badge ${decoded.isExpired ? "badge-danger" : "badge-info"}">${App.escapeHtml(decoded.expStatus)}</span>
          `;
        } catch (err) {
          jwtStatus.innerHTML = `<span class="badge badge-danger">${App.escapeHtml(err.message)}</span>`;
          jwtHeadOut.textContent = "";
          jwtPayOut.textContent = "";
        }
      }
      jwtInput.addEventListener("input", runJwt);
      root.querySelector("#btn-jwt-sample").onclick = () => {
        const b64u = (obj) =>
          App.encodeBase64Text(JSON.stringify(obj))
            .replace(/\+/g, "-")
            .replace(/\//g, "_")
            .replace(/=+$/, "");
        const h = b64u({ alg: "HS256", typ: "JWT" });
        const nowSec = Math.floor(Date.now() / 1000);
        const p = b64u({
          sub: "user_1024",
          name: "Good ETC Dev",
          role: "admin",
          iat: nowSec,
          exp: nowSec + 7200,
        });
        jwtInput.value = `${h}.${p}.sample_signature_placeholder`;
        runJwt();
      };
      root.querySelector("#btn-jwt-clear").onclick = () => {
        jwtInput.value = "";
        runJwt();
      };
      root.querySelector("#btn-jwt-copy-h").onclick = async () => {
        await App.copyText(jwtHeadOut.textContent);
        UI.showToast("JWT Header를 복사했습니다.", "success");
      };
      root.querySelector("#btn-jwt-copy-p").onclick = async () => {
        await App.copyText(jwtPayOut.textContent);
        UI.showToast("JWT Payload를 복사했습니다.", "success");
      };

      // Hash & UUID
      const hashIn = root.querySelector("#hash-input");
      const hashOutputs = root.querySelector("#hash-outputs");
      let hashSeq = 0;
      async function runHashes() {
        const seq = ++hashSeq;
        const txt = hashIn.value;
        const algos = ["SHA-256", "SHA-512", "SHA-1"];
        try {
          const rows = await Promise.all(
            algos.map(async (a) => [a, await computeHashHex(a, txt)]),
          );
          if (seq !== hashSeq) return;
          hashOutputs.innerHTML = rows
            .map(
              ([algo, hex]) => `
            <div class="api-history-row">
              <span class="badge badge-info">${algo}</span>
              <code title="${hex}">${hex}</code>
              <button type="button" class="btn btn-sm" data-copy-hash="${hex}">복사</button>
            </div>
          `,
            )
            .join("");
          hashOutputs.querySelectorAll("[data-copy-hash]").forEach((btn) => {
            btn.onclick = async () => {
              await App.copyText(btn.dataset.copyHash);
              UI.showToast("해시 값을 복사했습니다.", "success");
            };
          });
        } catch (err) {
          hashOutputs.innerHTML = `<div class="badge badge-warn">${App.escapeHtml(err.message)}</div>`;
        }
      }
      hashIn.addEventListener(
        "input",
        App.debounce(() => {
          runHashes().catch(() => {});
        }, 120),
      );
      runHashes();

      const uuidCount = root.querySelector("#uuid-count");
      const uuidOut = root.querySelector("#uuid-out");
      const genUuids = () => {
        const n = Math.max(1, Math.min(50, Number(uuidCount.value) || 5));
        uuidOut.textContent = Array.from({ length: n }, () => genUuidV4()).join(
          "\n",
        );
      };
      root.querySelector("#btn-uuid-gen").onclick = genUuids;
      root.querySelector("#btn-uuid-copy").onclick = async () => {
        await App.copyText(uuidOut.textContent);
        UI.showToast("UUID 목록을 복사했습니다.", "success");
      };
      genUuids();

      /* ---- TAB 3: Date · Timestamp · Cron ---- */
      const dtInEl = root.querySelector("#dt-input");
      const dtOutEl = root.querySelector("#dt-output");
      const dtAEl = root.querySelector("#dt-a");
      const dtBEl = root.querySelector("#dt-b");
      const dtDiffEl = root.querySelector("#dt-diff-out");

      const convertDate = () => {
        const raw = dtInEl.value.trim();
        if (!raw) {
          dtOutEl.textContent = "";
          return;
        }
        let d;
        if (/^-?\d+(\.\d+)?$/.test(raw)) {
          const num = Number(raw);
          d = new Date(Math.abs(num) < 1e12 ? num * 1000 : num);
        } else {
          d = new Date(raw);
        }
        if (Number.isNaN(d.getTime())) {
          dtOutEl.textContent = "유효한 날짜 또는 타임스탬프가 아닙니다.";
          return;
        }
        dtOutEl.textContent = [
          `로컬(KST) : ${d.toLocaleString("ko-KR", { hour12: false })}`,
          `ISO 8601  : ${d.toISOString()}`,
          `UTC       : ${d.toUTCString()}`,
          `Unix (초) : ${Math.floor(d.getTime() / 1000)}`,
          `Unix (ms) : ${d.getTime()}`,
        ].join("\n");
      };

      const calcDiff = () => {
        const da = new Date(dtAEl.value);
        const db = new Date(dtBEl.value);
        if (Number.isNaN(da.getTime()) || Number.isNaN(db.getTime())) return;
        const ms = db.getTime() - da.getTime();
        const abs = Math.abs(ms);
        const days = Math.floor(abs / 86400000);
        const hours = Math.floor((abs % 86400000) / 3600000);
        const mins = Math.floor((abs % 3600000) / 60000);
        const sign = ms < 0 ? "-" : "+";
        dtDiffEl.textContent = [
          `차이      : ${sign}${days}일 ${hours}시간 ${mins}분`,
          `총 일수   : ${(ms / 86400000).toFixed(2)} 일`,
          `총 시간   : ${(ms / 3600000).toFixed(2)} 시간`,
          `총 분     : ${Math.round(ms / 60000).toLocaleString()} 분`,
          `총 초     : ${Math.round(ms / 1000).toLocaleString()} 초`,
        ].join("\n");
      };

      root.querySelector("#btn-dt-now").onclick = () => {
        dtInEl.value = String(Math.floor(Date.now() / 1000));
        convertDate();
      };
      dtInEl.addEventListener("input", convertDate);
      dtAEl.addEventListener("input", calcDiff);
      dtBEl.addEventListener("input", calcDiff);
      convertDate();
      calcDiff();

      // Cron Explainer
      const cronIn = root.querySelector("#cron-input");
      const cronSummary = root.querySelector("#cron-summary");
      const cronRuns = root.querySelector("#cron-runs");

      const runCron = () => {
        try {
          const text = explainCronExpression(cronIn.value);
          const nextRuns = getNextCronRuns(cronIn.value, 5);
          cronSummary.innerHTML = `
            <span class="badge badge-ok" style="align-self:flex-start;">유효한 Cron 표현식</span>
            <strong>${App.escapeHtml(text)}</strong>
          `;
          cronRuns.innerHTML = nextRuns
            .map(
              (d, idx) => `
            <div class="cron-run-chip">
              <span class="badge">#${idx + 1}</span>
              <span>${App.escapeHtml(d.toLocaleString("ko-KR", { hour12: false }))}</span>
            </div>
          `,
            )
            .join("");
        } catch (err) {
          cronSummary.innerHTML = `
            <span class="badge badge-danger" style="align-self:flex-start;">Cron 형식 오류</span>
            <strong>${App.escapeHtml(err.message)}</strong>
          `;
          cronRuns.innerHTML = "";
        }
      };
      cronIn.addEventListener("input", runCron);
      root.querySelectorAll("[data-cron-preset]").forEach((btn) => {
        btn.onclick = () => {
          cronIn.value = btn.dataset.cronPreset;
          runCron();
        };
      });
      runCron();

      /* ---- TAB 4: CharCode · HEX · Packet ---- */
      const ccIn = root.querySelector("#cc-input");
      const ccOut = root.querySelector("#cc-out");
      const hxData = root.querySelector("#hx-data");
      const hxSpec = root.querySelector("#hx-spec");
      const hxOut = root.querySelector("#hx-out");
      const hxChecksums = root.querySelector("#hx-checksums");

      const runChar = () => {
        const str = ccIn.value;
        App.storage.set(App.STORAGE_KEYS.charInput, str);
        const enc = new TextEncoder();
        const fullBytes = enc.encode(str);
        const hexAll = Array.from(fullBytes)
          .map((b) => b.toString(16).toUpperCase().padStart(2, "0"))
          .join(" ");
        const rows = Array.from(str).map((ch, idx) => {
          const cp = ch.codePointAt(0);
          const u = `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;
          const b = Array.from(enc.encode(ch))
            .map((x) => x.toString(16).toUpperCase().padStart(2, "0"))
            .join(" ");
          const safeCh = ch === "\n" ? "\\n" : ch === "\t" ? "\\t" : ch;
          return `${String(idx).padStart(3, " ")} | ${safeCh.padEnd(4, " ")} | ${u.padEnd(8, " ")} | dec:${String(cp).padEnd(6, " ")} | UTF8: ${b}`;
        });
        ccOut.textContent = `총 ${Array.from(str).length}문자 / ${fullBytes.length}바이트\nUTF-8 HEX: ${hexAll}\n\n${rows.join("\n")}`;
      };

      const runHex = () => {
        App.storage.set(App.STORAGE_KEYS.hexSpec, hxSpec.value);
        const cleanHex = hxData.value.replace(/[^0-9a-fA-F]/g, "");
        const bytes = [];
        for (let i = 0; i + 1 < cleanHex.length; i += 2) {
          bytes.push(parseInt(cleanHex.slice(i, i + 2), 16));
        }
        const cs = computeChecksums(bytes);
        hxChecksums.innerHTML = `
          <span class="badge">${bytes.length} 바이트</span>
          <span class="badge badge-info">XOR: 0x${cs.xor}</span>
          <span class="badge badge-info">Sum8: 0x${cs.sum8}</span>
          <span class="badge badge-ok">CRC16(Modbus): 0x${cs.crc16}</span>
        `;

        const specs = hxSpec.value
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        let offset = 0;
        const lines = [];
        for (const sp of specs) {
          const [name, lenStr] = sp.split(":").map((x) => x.trim());
          const len = Math.max(1, parseInt(lenStr, 10) || 1);
          const slice = bytes.slice(offset, offset + len);
          const hexStr = slice
            .map((b) => b.toString(16).toUpperCase().padStart(2, "0"))
            .join(" ");
          const be = slice.reduce((acc, b) => acc * 256 + b, 0);
          const le = slice.reduce((acc, b, i) => acc + b * Math.pow(256, i), 0);
          const ascii = slice
            .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : "."))
            .join("");
          lines.push(
            `[${String(offset).padStart(2, "0")}..${String(offset + len - 1).padStart(2, "0")}] ${name.padEnd(10, " ")} (${len}B) : ${hexStr.padEnd(14, " ")} | BE=${be} | LE=${le} | "${ascii}"`,
          );
          offset += len;
        }
        if (offset < bytes.length) {
          const rest = bytes
            .slice(offset)
            .map((b) => b.toString(16).toUpperCase().padStart(2, "0"))
            .join(" ");
          lines.push(`[잔여 ${bytes.length - offset}B] : ${rest}`);
        }
        hxOut.textContent = lines.join("\n") || "HEX 데이터를 입력하세요.";
      };

      root.querySelector("#btn-cc-to-hex").onclick = () => {
        hxData.value = asciiToHex(ccIn.value);
        runHex();
        UI.flashElement(hxData);
        UI.showToast("UTF-8 HEX를 패킷 입력창에 반영했습니다.", "success");
      };
      root.querySelector("#btn-hx-to-ascii").onclick = () => {
        ccIn.value = hexToAscii(hxData.value);
        runChar();
        UI.flashElement(ccIn);
        UI.showToast("HEX를 UTF-8/ASCII 텍스트로 변환했습니다.", "success");
      };

      ccIn.addEventListener("input", runChar);
      hxData.addEventListener("input", runHex);
      hxSpec.addEventListener("input", runHex);
      runChar();
      runHex();

      root._dtkApi = {
        handleOpts(opts) {
          if (!opts) return;
          if (opts.tab) switchMainTab(opts.tab);
          if (opts.tab === "regex" || opts.pattern || opts.content) {
            if (typeof opts.pattern === "string") patEl.value = opts.pattern;
            if (typeof opts.content === "string") rxInEl.value = opts.content;
            runRegex();
            UI.flashElement(root.querySelector("#rx-in-pane"));
          }
          if (typeof opts.cron === "string") {
            switchMainTab("date");
            cronIn.value = opts.cron;
            runCron();
            UI.flashElement(cronIn);
          }
          if (typeof opts.hex === "string") {
            switchMainTab("hex");
            hxData.value = opts.hex;
            runHex();
            UI.flashElement(hxData);
          }
        },
      };
    },
    onActivate(section, opts) {
      if (section._dtkApi && opts) section._dtkApi.handleOpts(opts);
    },
  });

  // Silent programmatic aliases (not duplicated in Ctrl+K search)
  UI.registerToolAlias("regex", "devToolkit", { tab: "regex" });
  UI.registerToolAlias("textTool", "devToolkit", { tab: "text" });
  UI.registerToolAlias("date", "devToolkit", { tab: "date" });
  UI.registerToolAlias("charCode", "devToolkit", { tab: "hex" });

  window.GoodEtcDevTools = {
    runTextTool,
    decodeJwtToken,
    explainCronExpression,
    getNextCronRuns,
    computeChecksums,
    hexToAscii,
    asciiToHex,
  };
})();
