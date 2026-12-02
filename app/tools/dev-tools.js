/* =========================================================================
   Good ETC Studio OS — Core Developer Utilities (Lazy-Mounted Tools)
   1) JSON / XML Formatter & Path Search
   2) Text Diff Comparator
   3) Regular Expression Tester
   4) Date / Unix Timestamp Converter
   5) CharCode / UTF-8 / HEX Spec Inspector
   6) Text Utilities (Case, Dedupe, Sort, Base64, URL, Line Numbers, etc.)
   ========================================================================= */
(function () {
  "use strict";

  const App = window.GoodEtcApp;
  const Icons = window.GoodEtcIcons;
  const UI = window.GoodEtcUI;

  /* ---- 1. JSON / XML Formatter & Search ---- */
  function formatXmlString(xml) {
    const clean = String(xml || "")
      .replace(/>\s*</g, ">\n<")
      .trim();
    const lines = clean.split("\n");
    let indent = 0;
    return lines
      .map((line) => {
        const trimmed = line.trim();
        if (/^<\/.+>/.test(trimmed)) indent = Math.max(0, indent - 1);
        const pad = "  ".repeat(indent);
        if (
          /^<[^!?/][^>]*[^/]>$/.test(trimmed) &&
          !/<\/[^>]+>$/.test(trimmed)
        ) {
          indent += 1;
        }
        return pad + trimmed;
      })
      .join("\n");
  }

  function findJsonMatches(obj, query, path = "$", acc = []) {
    if (!query) return acc;
    const ql = query.toLowerCase();
    if (obj && typeof obj === "object") {
      const entries = Array.isArray(obj)
        ? obj.map((v, i) => [String(i), v])
        : Object.entries(obj);
      for (const [k, v] of entries) {
        const nextPath = Array.isArray(obj) ? `${path}[${k}]` : `${path}.${k}`;
        if (k.toLowerCase().includes(ql)) {
          acc.push(`${nextPath} (key) = ${JSON.stringify(v)?.slice(0, 100)}`);
        }
        findJsonMatches(v, query, nextPath, acc);
      }
    } else if (
      String(obj ?? "")
        .toLowerCase()
        .includes(ql)
    ) {
      acc.push(`${path} = ${JSON.stringify(obj)}`);
    }
    return acc;
  }

  UI.registerTool({
    id: "json",
    title: "JSON · XML 포매터",
    shortTitle: "JSON · XML",
    subtitle: "JSON/XML 자동 정렬, 압축, 유효성 검사 및 키·값 경로 검색",
    group: "dev",
    icon: "braces",
    keywords: ["json", "xml", "format", "minify", "pretty", "포맷"],
    mount(root, { buildToolHeader, wireToolHeader }) {
      const savedInput = App.storage.get(App.STORAGE_KEYS.structuredInput, "");
      const savedSearch = App.storage.get(
        App.STORAGE_KEYS.structuredSearch,
        "",
      );

      root.innerHTML = `
        ${buildToolHeader(this, {
          helpHtml:
            "<div><strong>사용법</strong>: JSON 또는 XML 문자열을 왼쪽에 붙여넣고 <code>정렬</code> / <code>압축</code>을 누르세요. 검색어를 입력하면 JSON 경로(<code>$.a.b[0]</code>)까지 찾아줍니다.</div>",
        })}
        <div class="stat-strip" id="json-stats"></div>
        <div class="split-pane">
          <div class="pane-box">
            <div class="pane-head">
              <strong>원본 입력 (JSON / XML)</strong>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button type="button" class="btn btn-sm btn-primary" id="btn-json-pretty">정렬</button>
                <button type="button" class="btn btn-sm" id="btn-json-minify">압축</button>
                <button type="button" class="btn btn-sm" id="btn-json-sample">샘플</button>
                <button type="button" class="btn btn-sm btn-ghost" id="btn-json-clear">지우기</button>
              </div>
            </div>
            <textarea id="json-input" class="field is-mono" style="flex:1;min-height:300px;" placeholder='{"name":"Good ETC","items":[1,2,3]}'>${App.escapeHtml(savedInput)}</textarea>
            <input type="text" id="json-search" class="field" placeholder="키 또는 값 검색 (JSON 경로 필터)" value="${App.escapeHtml(savedSearch)}" />
          </div>
          <div class="pane-box">
            <div class="pane-head">
              <strong>결과 출력</strong>
              <div style="display:flex;gap:6px;">
                <button type="button" class="btn btn-sm" id="btn-json-copy">${Icons.svg("copy", "svg-ic-sm")} 복사</button>
                <button type="button" class="btn btn-sm" id="btn-json-dl">${Icons.svg("download", "svg-ic-sm")} 저장</button>
              </div>
            </div>
            <pre id="json-output" class="code-output"></pre>
          </div>
        </div>
      `;
      wireToolHeader(root);

      const input = root.querySelector("#json-input");
      const search = root.querySelector("#json-search");
      const output = root.querySelector("#json-output");
      const stats = root.querySelector("#json-stats");
      let lastFormatted = "";

      const run = (mode = "pretty") => {
        const raw = input.value.trim();
        App.storage.set(App.STORAGE_KEYS.structuredInput, input.value);
        App.storage.set(App.STORAGE_KEYS.structuredSearch, search.value);
        if (!raw) {
          output.textContent = "";
          stats.innerHTML = `<span class="badge">대기 중</span>`;
          lastFormatted = "";
          return;
        }
        if (raw.startsWith("<")) {
          try {
            const parser = new DOMParser();
            const doc = parser.parseFromString(raw, "application/xml");
            const errNode = doc.querySelector("parsererror");
            if (errNode) throw new Error(errNode.textContent.trim());
            const result =
              mode === "minify"
                ? raw.replace(/>\s+</g, "><").trim()
                : formatXmlString(raw);
            lastFormatted = result;
            output.textContent = result;
            stats.innerHTML = `<span class="badge badge-ok">XML 유효</span><span class="badge">${result.length.toLocaleString()}자</span>`;
          } catch (err) {
            stats.innerHTML = `<span class="badge badge-danger">XML 오류</span>`;
            output.textContent = `파싱 오류: ${err.message}`;
          }
          return;
        }
        try {
          const parsed = JSON.parse(raw);
          const result =
            mode === "minify"
              ? JSON.stringify(parsed)
              : JSON.stringify(parsed, null, 2);
          lastFormatted = result;
          const q = search.value.trim();
          if (q) {
            const matches = findJsonMatches(parsed, q);
            output.textContent = matches.length
              ? `[검색 결과 ${matches.length}건]\n${matches.join("\n")}\n\n---\n${result}`
              : `[검색 결과 없음: "${q}"]\n\n${result}`;
            stats.innerHTML = `<span class="badge badge-ok">JSON 유효</span><span class="badge badge-info">검색 ${matches.length}건</span><span class="badge">${result.length.toLocaleString()}자</span>`;
          } else {
            output.textContent = result;
            const kind = Array.isArray(parsed)
              ? `배열 (${parsed.length})`
              : typeof parsed === "object" && parsed !== null
                ? `객체 (${Object.keys(parsed).length}키)`
                : typeof parsed;
            stats.innerHTML = `<span class="badge badge-ok">JSON 유효</span><span class="badge">${kind}</span><span class="badge">${result.length.toLocaleString()}자</span>`;
          }
        } catch (err) {
          stats.innerHTML = `<span class="badge badge-danger">JSON 오류</span>`;
          output.textContent = `파싱 오류: ${err.message}`;
        }
      };

      root.querySelector("#btn-json-pretty").onclick = () => run("pretty");
      root.querySelector("#btn-json-minify").onclick = () => run("minify");
      root.querySelector("#btn-json-sample").onclick = () => {
        input.value = JSON.stringify(
          {
            app: "Good ETC Studio",
            version: "3.0",
            features: ["Bento Home", "LAN Hub", "Arcade 2.0", "WPF Workbench"],
            status: { ok: true, latencyMs: 12 },
          },
          null,
          2,
        );
        run("pretty");
      };
      root.querySelector("#btn-json-clear").onclick = () => {
        input.value = "";
        search.value = "";
        run("pretty");
      };
      root.querySelector("#btn-json-copy").onclick = async () => {
        if (!lastFormatted) return;
        await App.copyText(lastFormatted);
        UI.showToast("결과를 클립보드에 복사했습니다.", "success");
      };
      root.querySelector("#btn-json-dl").onclick = () => {
        if (!lastFormatted) return;
        const ext = lastFormatted.startsWith("<") ? "xml" : "json";
        App.downloadFile(`formatted.${ext}`, lastFormatted);
      };
      search.addEventListener(
        "input",
        App.debounce(() => run("pretty"), 180),
      );
      if (savedInput) run("pretty");
    },
  });

  /* ---- 2. Text Diff Comparator ---- */
  function computeLineDiff(leftText, rightText) {
    const a = String(leftText || "")
      .replace(/\r\n?/g, "\n")
      .split("\n");
    const b = String(rightText || "")
      .replace(/\r\n?/g, "\n")
      .split("\n");
    const m = a.length;
    const n = b.length;
    if (m * n > 250000) {
      // Fast fallback for huge texts
      const maxLen = Math.max(m, n);
      const out = [];
      for (let i = 0; i < maxLen; i += 1) {
        if (a[i] === b[i]) out.push({ type: "same", text: a[i] ?? "" });
        else {
          if (i < m) out.push({ type: "del", text: a[i] });
          if (i < n) out.push({ type: "add", text: b[i] });
        }
      }
      return out;
    }
    const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
    for (let i = m - 1; i >= 0; i -= 1) {
      for (let j = n - 1; j >= 0; j -= 1) {
        dp[i][j] =
          a[i] === b[j]
            ? dp[i + 1][j + 1] + 1
            : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    const out = [];
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (a[i] === b[j]) {
        out.push({ type: "same", text: a[i] });
        i += 1;
        j += 1;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        out.push({ type: "del", text: a[i] });
        i += 1;
      } else {
        out.push({ type: "add", text: b[j] });
        j += 1;
      }
    }
    while (i < m) out.push({ type: "del", text: a[i++] });
    while (j < n) out.push({ type: "add", text: b[j++] });
    return out;
  }

  UI.registerTool({
    id: "diff",
    title: "텍스트 Diff 비교",
    shortTitle: "Diff 비교",
    subtitle: "두 텍스트의 추가/삭제 줄을 LCS 알고리즘으로 즉시 비교",
    group: "dev",
    icon: "diff",
    keywords: ["diff", "compare", "비교", "차이"],
    mount(root, { buildToolHeader, wireToolHeader }) {
      root.innerHTML = `
        ${buildToolHeader(this, {
          helpHtml:
            "<div>원본(A)과 수정본(B)을 입력하고 <code>비교 실행</code>을 누르면 추가된 줄(초록)과 삭제된 줄(빨강)을 한눈에 확인할 수 있습니다.</div>",
        })}
        <div class="stat-strip" id="diff-stats"></div>
        <div class="split-pane">
          <div class="pane-box">
            <div class="pane-head"><strong>원본 (A)</strong></div>
            <textarea id="diff-a" class="field is-mono" style="min-height:190px;" placeholder="원본 텍스트"></textarea>
          </div>
          <div class="pane-box">
            <div class="pane-head">
              <strong>수정본 (B)</strong>
              <div style="display:flex;gap:6px;">
                <button type="button" class="btn btn-sm btn-primary" id="btn-diff-run">비교 실행</button>
                <button type="button" class="btn btn-sm" id="btn-diff-swap">좌우 교대</button>
                <button type="button" class="btn btn-sm btn-ghost" id="btn-diff-clear">지우기</button>
              </div>
            </div>
            <textarea id="diff-b" class="field is-mono" style="min-height:190px;" placeholder="수정본 텍스트"></textarea>
          </div>
        </div>
        <div class="pane-box">
          <div class="pane-head">
            <strong>비교 결과</strong>
            <button type="button" class="btn btn-sm" id="btn-diff-copy">${Icons.svg("copy", "svg-ic-sm")} 패치 복사</button>
          </div>
          <pre id="diff-out" class="code-output"></pre>
        </div>
      `;
      wireToolHeader(root);

      const aEl = root.querySelector("#diff-a");
      const bEl = root.querySelector("#diff-b");
      const outEl = root.querySelector("#diff-out");
      const statsEl = root.querySelector("#diff-stats");
      let lastPatch = "";

      const run = () => {
        const diff = computeLineDiff(aEl.value, bEl.value);
        let added = 0;
        let removed = 0;
        let same = 0;
        const patchLines = [];
        outEl.innerHTML = diff
          .map((d) => {
            if (d.type === "add") {
              added += 1;
              patchLines.push(`+ ${d.text}`);
              return `<span class="diff-line diff-add">+ ${App.escapeHtml(d.text)}</span>`;
            }
            if (d.type === "del") {
              removed += 1;
              patchLines.push(`- ${d.text}`);
              return `<span class="diff-line diff-del">- ${App.escapeHtml(d.text)}</span>`;
            }
            same += 1;
            patchLines.push(`  ${d.text}`);
            return `<span class="diff-line">  ${App.escapeHtml(d.text)}</span>`;
          })
          .join("");
        lastPatch = patchLines.join("\n");
        statsEl.innerHTML = `<span class="badge badge-ok">+${added} 추가</span><span class="badge badge-danger">-${removed} 삭제</span><span class="badge">${same} 동일</span>`;
      };

      root.querySelector("#btn-diff-run").onclick = run;
      root.querySelector("#btn-diff-swap").onclick = () => {
        [aEl.value, bEl.value] = [bEl.value, aEl.value];
        run();
      };
      root.querySelector("#btn-diff-clear").onclick = () => {
        aEl.value = "";
        bEl.value = "";
        outEl.innerHTML = "";
        statsEl.innerHTML = "";
        lastPatch = "";
      };
      root.querySelector("#btn-diff-copy").onclick = async () => {
        if (!lastPatch) return;
        await App.copyText(lastPatch);
        UI.showToast("Diff 결과를 복사했습니다.", "success");
      };
    },
  });

  /* ---- 3. Regular Expression Tester ---- */
  UI.registerTool({
    id: "regex",
    title: "정규식 테스터",
    shortTitle: "정규식",
    subtitle: "실시간 매치 하이라이트, 캡처 그룹 확인 및 치환 미리보기",
    group: "dev",
    icon: "regex",
    keywords: ["regex", "regexp", "정규식", "패턴"],
    mount(root, { buildToolHeader, wireToolHeader }) {
      root.innerHTML = `
        ${buildToolHeader(this, {
          helpHtml:
            "<div>패턴과 플래그(<code>g</code>, <code>i</code>, <code>m</code>)를 입력하면 실시간으로 일치 항목과 캡처 그룹, 치환 결과를 보여줍니다.</div>",
        })}
        <div class="form-grid-2">
          <input id="rx-pattern" class="field is-mono" placeholder="정규식 패턴 (예: (\\d{4})-(\\d{2})-(\\d{2}))" value="(\\d{4})-(\\d{2})-(\\d{2})" />
          <div style="display:flex;gap:8px;">
            <input id="rx-flags" class="field is-mono" style="width:96px;" placeholder="플래그" value="gm" />
            <input id="rx-replace" class="field is-mono" placeholder="치환 패턴 (선택, 예: $1/$2/$3)" />
          </div>
        </div>
        <div class="stat-strip" id="rx-stats"></div>
        <div class="split-pane">
          <div class="pane-box">
            <div class="pane-head"><strong>테스트 문자열</strong></div>
            <textarea id="rx-input" class="field is-mono" style="flex:1;min-height:240px;" placeholder="테스트할 문자열을 입력하세요.">배포일: 2026-12-02\n검증일: 2026-12-05</textarea>
          </div>
          <div class="pane-box">
            <div class="pane-head">
              <strong>매치 · 치환 결과</strong>
              <button type="button" class="btn btn-sm" id="btn-rx-copy">${Icons.svg("copy", "svg-ic-sm")} 복사</button>
            </div>
            <pre id="rx-output" class="code-output"></pre>
          </div>
        </div>
      `;
      wireToolHeader(root);

      const patEl = root.querySelector("#rx-pattern");
      const flagEl = root.querySelector("#rx-flags");
      const repEl = root.querySelector("#rx-replace");
      const inEl = root.querySelector("#rx-input");
      const outEl = root.querySelector("#rx-output");
      const statsEl = root.querySelector("#rx-stats");

      const run = () => {
        const pat = patEl.value;
        const flags = flagEl.value.replace(/[^gimsuyd]/g, "");
        if (!pat) {
          outEl.textContent = "";
          statsEl.innerHTML = `<span class="badge">패턴 입력 대기</span>`;
          return;
        }
        try {
          const re = new RegExp(pat, flags.includes("g") ? flags : `${flags}g`);
          const text = inEl.value;
          const matches = [...text.matchAll(re)];
          statsEl.innerHTML = `<span class="badge badge-ok">매치 ${matches.length}건</span><span class="badge">/${App.escapeHtml(pat)}/${App.escapeHtml(flags)}</span>`;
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
          outEl.textContent = out;
        } catch (err) {
          statsEl.innerHTML = `<span class="badge badge-danger">정규식 문법 오류</span>`;
          outEl.textContent = err.message;
        }
      };

      [patEl, flagEl, repEl, inEl].forEach((el) =>
        el.addEventListener("input", run),
      );
      root.querySelector("#btn-rx-copy").onclick = async () => {
        await App.copyText(outEl.textContent);
        UI.showToast("결과를 복사했습니다.", "success");
      };
      run();
    },
  });

  /* ---- 4. Date / Unix Timestamp Converter ---- */
  UI.registerTool({
    id: "date",
    title: "날짜 · 타임스탬프 계산기",
    shortTitle: "날짜 · 시간",
    subtitle: "Unix Epoch ↔ ISO/KST 변환 및 두 날짜 간 일수·시간 차이 계산",
    group: "dev",
    icon: "calendar",
    keywords: ["date", "timestamp", "epoch", "날짜", "시간", "디데이"],
    mount(root, { buildToolHeader, wireToolHeader }) {
      const now = new Date();
      const pad = (n) => String(n).padStart(2, "0");
      const localNow = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;

      root.innerHTML = `
        ${buildToolHeader(this, {
          helpHtml:
            "<div>Unix 초/밀리초 타임스탬프 또는 ISO 날짜를 넣으면 KST/UTC로 변환하며, 오른쪽에서 두 날짜 간 차이를 계산합니다.</div>",
        })}
        <div class="split-pane">
          <div class="pane-box">
            <div class="pane-head">
              <strong>타임스탬프 · 날짜 변환</strong>
              <button type="button" class="btn btn-sm btn-primary" id="btn-dt-now">현재 시각</button>
            </div>
            <input id="dt-input" class="field is-mono" placeholder="예: 1735689600 또는 2026-12-02T09:00:00" value="${Math.floor(Date.now() / 1000)}" />
            <pre id="dt-output" class="code-output"></pre>
          </div>
          <div class="pane-box">
            <div class="pane-head"><strong>날짜 차이 / D-Day 계산</strong></div>
            <label class="setting-label"><span>시작 일시</span></label>
            <input type="datetime-local" id="dt-a" class="field" value="${localNow}" />
            <label class="setting-label"><span>종료 일시</span></label>
            <input type="datetime-local" id="dt-b" class="field" value="${localNow}" />
            <pre id="dt-diff-out" class="code-output" style="min-height:140px;"></pre>
          </div>
        </div>
      `;
      wireToolHeader(root);

      const inEl = root.querySelector("#dt-input");
      const outEl = root.querySelector("#dt-output");
      const aEl = root.querySelector("#dt-a");
      const bEl = root.querySelector("#dt-b");
      const diffEl = root.querySelector("#dt-diff-out");

      const convert = () => {
        const raw = inEl.value.trim();
        if (!raw) {
          outEl.textContent = "";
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
          outEl.textContent = "유효한 날짜 또는 타임스탬프가 아닙니다.";
          return;
        }
        outEl.textContent = [
          `로컬(KST) : ${d.toLocaleString("ko-KR", { hour12: false })}`,
          `ISO 8601  : ${d.toISOString()}`,
          `UTC       : ${d.toUTCString()}`,
          `Unix (초) : ${Math.floor(d.getTime() / 1000)}`,
          `Unix (ms) : ${d.getTime()}`,
        ].join("\n");
      };

      const calcDiff = () => {
        const da = new Date(aEl.value);
        const db = new Date(bEl.value);
        if (Number.isNaN(da.getTime()) || Number.isNaN(db.getTime())) return;
        const ms = db.getTime() - da.getTime();
        const abs = Math.abs(ms);
        const days = Math.floor(abs / 86400000);
        const hours = Math.floor((abs % 86400000) / 3600000);
        const mins = Math.floor((abs % 3600000) / 60000);
        const sign = ms < 0 ? "-" : "+";
        diffEl.textContent = [
          `차이      : ${sign}${days}일 ${hours}시간 ${mins}분`,
          `총 일수   : ${(ms / 86400000).toFixed(2)} 일`,
          `총 시간   : ${(ms / 3600000).toFixed(2)} 시간`,
          `총 분     : ${Math.round(ms / 60000).toLocaleString()} 분`,
          `총 초     : ${Math.round(ms / 1000).toLocaleString()} 초`,
        ].join("\n");
      };

      root.querySelector("#btn-dt-now").onclick = () => {
        inEl.value = String(Math.floor(Date.now() / 1000));
        convert();
      };
      inEl.addEventListener("input", convert);
      aEl.addEventListener("input", calcDiff);
      bEl.addEventListener("input", calcDiff);
      convert();
      calcDiff();
    },
  });

  /* ---- 5. CharCode / UTF-8 / HEX Packet Inspector ---- */
  UI.registerTool({
    id: "charCode",
    title: "문자코드 · HEX 패킷 분석",
    shortTitle: "문자 · HEX",
    subtitle: "유니코드·UTF-8 바이트 분해 및 프로토콜 HEX 필드 파서",
    group: "dev",
    icon: "hash",
    keywords: ["hex", "ascii", "utf8", "unicode", "패킷", "문자코드"],
    mount(root, { buildToolHeader, wireToolHeader }) {
      const savedChar = App.storage.get(
        App.STORAGE_KEYS.charInput,
        "Hello 안녕",
      );
      const savedHex = App.storage.get(
        App.STORAGE_KEYS.hexSpec,
        "header:2, cmd:1, length:2, payload:4",
      );

      root.innerHTML = `
        ${buildToolHeader(this, {
          helpHtml:
            "<div>왼쪽에서 문자열의 유니코드/UTF-8 HEX를 분석하고, 오른쪽에서 <code>필드명:바이트수</code> 규격으로 HEX 패킷을 슬라이싱합니다.</div>",
        })}
        <div class="split-pane">
          <div class="pane-box">
            <div class="pane-head"><strong>문자열 → Unicode / UTF-8 HEX</strong></div>
            <textarea id="cc-input" class="field is-mono" style="min-height:110px;">${App.escapeHtml(savedChar)}</textarea>
            <pre id="cc-out" class="code-output"></pre>
          </div>
          <div class="pane-box">
            <div class="pane-head"><strong>HEX 패킷 필드 분해</strong></div>
            <input id="hx-data" class="field is-mono" placeholder="HEX 바이트 (예: AA 55 01 00 04 12 34 56 78)" value="AA 55 01 00 04 12 34 56 78" />
            <input id="hx-spec" class="field is-mono" placeholder="규격 (예: header:2, cmd:1, len:2, data:4)" value="${App.escapeHtml(savedHex)}" />
            <pre id="hx-out" class="code-output"></pre>
          </div>
        </div>
      `;
      wireToolHeader(root);

      const ccIn = root.querySelector("#cc-input");
      const ccOut = root.querySelector("#cc-out");
      const hxData = root.querySelector("#hx-data");
      const hxSpec = root.querySelector("#hx-spec");
      const hxOut = root.querySelector("#hx-out");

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
        const specs = hxSpec.value
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        let offset = 0;
        const lines = [`총 ${bytes.length} 바이트`];
        for (const sp of specs) {
          const [name, lenStr] = sp.split(":").map((x) => x.trim());
          const len = Math.max(1, parseInt(lenStr, 10) || 1);
          const slice = bytes.slice(offset, offset + len);
          const hexStr = slice
            .map((b) => b.toString(16).toUpperCase().padStart(2, "0"))
            .join(" ");
          const bigEndian = slice.reduce((acc, b) => acc * 256 + b, 0);
          lines.push(
            `[${String(offset).padStart(2, "0")}..${String(offset + len - 1).padStart(2, "0")}] ${name.padEnd(12, " ")} (${len}B) : ${hexStr.padEnd(16, " ")} | BE=${bigEndian}`,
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
        hxOut.textContent = lines.join("\n");
      };

      ccIn.addEventListener("input", runChar);
      hxData.addEventListener("input", runHex);
      hxSpec.addEventListener("input", runHex);
      runChar();
      runHex();
    },
  });

  /* ---- 6. Text Utilities Workbench ---- */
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

  UI.registerTool({
    id: "textTool",
    title: "텍스트 변환 유틸리티",
    shortTitle: "텍스트 도구",
    subtitle:
      "중복 제거, 정렬, 공백 정리, Base64/URL 인코딩·디코딩, 대소문자 변환",
    group: "dev",
    icon: "type",
    keywords: ["text", "base64", "urlencode", "sort", "dedupe", "텍스트"],
    mount(root, { buildToolHeader, wireToolHeader }) {
      const modes = [
        ["dedupe", "중복 줄 제거"],
        ["sortAsc", "오름차순 정렬"],
        ["sortDesc", "내림차순 정렬"],
        ["trimLines", "빈 줄·공백 제거"],
        ["lineNumbers", "줄 번호 붙이기"],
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
            "<div>원하는 변환 모드를 선택한 뒤 <code>변환 실행</code>을 누르면 즉시 결과를 생성하고 복사/저장할 수 있습니다.</div>",
        })}
        <div class="pill-tabs" id="tt-modes">
          ${modes
            .map(
              ([id, label], idx) =>
                `<button type="button" class="pill-tab ${idx === 0 ? "is-active" : ""}" data-tt-mode="${id}">${label}</button>`,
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
            <textarea id="tt-input" class="field is-mono" style="flex:1;min-height:260px;" placeholder="변환할 텍스트를 입력하세요."></textarea>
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
      `;
      wireToolHeader(root);

      let textToolMode = "dedupe";
      const inEl = root.querySelector("#tt-input");
      const outEl = root.querySelector("#tt-output");
      const statsEl = root.querySelector("#tt-stats");

      const exec = () => {
        try {
          const res = runTextTool(textToolMode, inEl.value);
          outEl.textContent = res;
          const inLines = inEl.value ? inEl.value.split(/\r\n?|\n/).length : 0;
          const outLines = res ? res.split(/\r\n?|\n/).length : 0;
          statsEl.innerHTML = `<span class="badge">입력 ${inEl.value.length}자 · ${inLines}줄</span><span class="badge badge-ok">출력 ${res.length}자 · ${outLines}줄</span>`;
        } catch (err) {
          outEl.textContent = `변환 오류: ${err.message}`;
          statsEl.innerHTML = `<span class="badge badge-danger">오류</span>`;
        }
      };

      root.querySelectorAll("[data-tt-mode]").forEach((btn) => {
        btn.onclick = () => {
          textToolMode = btn.dataset.ttMode;
          root
            .querySelectorAll("[data-tt-mode]")
            .forEach((b) => b.classList.toggle("is-active", b === btn));
          exec();
        };
      });
      root.querySelector("#btn-tt-run").onclick = exec;
      root.querySelector("#btn-tt-clear").onclick = () => {
        inEl.value = "";
        outEl.textContent = "";
        statsEl.innerHTML = "";
      };
      root.querySelector("#btn-tt-copy").onclick = async () => {
        await App.copyText(outEl.textContent);
        UI.showToast("변환 결과를 복사했습니다.", "success");
      };
      root.querySelector("#btn-tt-dl").onclick = () => {
        App.downloadFile("text-output.txt", outEl.textContent);
      };
    },
  });

  window.GoodEtcDevTools = { runTextTool };
})();
