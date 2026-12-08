/* =========================================================================
   Good ETC Studio OS — Data & Smart Diff Studio (v4)
   Consolidates JSON/XML Formatter + Interactive Collapsible Tree +
   JSON -> C# / TypeScript / CSV Codegen + Smart LCS & Inline Word Diff
   (including semantic JSON key-sorted comparison).
   ========================================================================= */
(function () {
  "use strict";

  const App = window.GoodEtcApp;
  const Icons = window.GoodEtcIcons;
  const UI = window.GoodEtcUI;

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

  function toPascalCase(name) {
    const clean = String(name || "Item")
      .replace(/[^a-zA-Z0-9_]+/g, " ")
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join("");
    if (!clean) return "Item";
    return /^\d/.test(clean) ? `Item${clean}` : clean;
  }

  function jsonToCSharp(data, rootName = "RootDto") {
    const classes = new Map();
    function inferType(val, hint) {
      if (val === null || val === undefined) return "object?";
      if (typeof val === "boolean") return "bool";
      if (typeof val === "number")
        return Number.isInteger(val) ? "int" : "double";
      if (typeof val === "string") {
        if (/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2})/.test(val))
          return "DateTime";
        return "string";
      }
      if (Array.isArray(val)) {
        if (!val.length) return "List<object>";
        const first = val.find((v) => v !== null && v !== undefined);
        const elemType = inferType(first, `${hint}Item`);
        return `List<${elemType}>`;
      }
      const clsName = toPascalCase(hint);
      buildClass(val, clsName);
      return clsName;
    }

    function buildClass(obj, name) {
      if (classes.has(name)) return;
      const lines = [`public class ${name}`, "{"];
      Object.entries(obj || {}).forEach(([k, v]) => {
        const propName = toPascalCase(k);
        const csType = inferType(v, propName);
        if (propName !== k) {
          lines.push(`    [JsonPropertyName("${k}")]`);
        }
        const init =
          csType === "string"
            ? ' = "";'
            : csType.startsWith("List<")
              ? " = new();"
              : "";
        lines.push(`    public ${csType} ${propName} { get; set; }${init}`);
      });
      lines.push("}");
      classes.set(name, lines.join("\n"));
    }

    if (Array.isArray(data)) {
      const sample = data.find((x) => x && typeof x === "object") || {};
      buildClass(sample, rootName);
    } else if (data && typeof data === "object") {
      buildClass(data, rootName);
    } else {
      return `// Primitive value: ${inferType(data, rootName)}`;
    }
    return `using System;\nusing System.Collections.Generic;\nusing System.Text.Json.Serialization;\n\n${Array.from(classes.values()).join("\n\n")}`;
  }

  function jsonToTypeScript(data, rootName = "RootData") {
    const interfaces = new Map();
    function inferType(val, hint) {
      if (val === null || val === undefined) return "null";
      if (typeof val === "boolean") return "boolean";
      if (typeof val === "number") return "number";
      if (typeof val === "string") return "string";
      if (Array.isArray(val)) {
        if (!val.length) return "unknown[]";
        const first = val.find((v) => v !== null && v !== undefined);
        const t = inferType(first, `${hint}Item`);
        return `${t}[]`;
      }
      const ifName = toPascalCase(hint);
      buildInterface(val, ifName);
      return ifName;
    }

    function buildInterface(obj, name) {
      if (interfaces.has(name)) return;
      const lines = [`export interface ${name} {`];
      Object.entries(obj || {}).forEach(([k, v]) => {
        const safeKey = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(k)
          ? k
          : JSON.stringify(k);
        const tsType = inferType(v, k);
        lines.push(`  ${safeKey}: ${tsType};`);
      });
      lines.push("}");
      interfaces.set(name, lines.join("\n"));
    }

    if (Array.isArray(data)) {
      const sample = data.find((x) => x && typeof x === "object") || {};
      buildInterface(sample, rootName);
    } else if (data && typeof data === "object") {
      buildInterface(data, rootName);
    } else {
      return `export type ${rootName} = ${inferType(data, rootName)};`;
    }
    return Array.from(interfaces.values()).join("\n\n");
  }

  function jsonToCsv(data) {
    const rows = Array.isArray(data)
      ? data
      : data && typeof data === "object"
        ? [data]
        : [];
    if (!rows.length) return "";
    const keySet = new Set();
    rows.forEach((r) => {
      if (r && typeof r === "object" && !Array.isArray(r)) {
        Object.keys(r).forEach((k) => keySet.add(k));
      }
    });
    const keys = Array.from(keySet);
    if (!keys.length) return rows.map((r) => JSON.stringify(r)).join("\n");
    const esc = (v) => {
      const s =
        v === null || v === undefined
          ? ""
          : typeof v === "object"
            ? JSON.stringify(v)
            : String(v);
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    return [
      keys.map(esc).join(","),
      ...rows.map((r) => keys.map((k) => esc(r ? r[k] : "")).join(",")),
    ].join("\n");
  }

  function sortJsonKeys(val) {
    if (Array.isArray(val)) return val.map(sortJsonKeys);
    if (val && typeof val === "object") {
      const sorted = {};
      Object.keys(val)
        .sort()
        .forEach((k) => {
          sorted[k] = sortJsonKeys(val[k]);
        });
      return sorted;
    }
    return val;
  }

  function renderJsonTreeHtml(val, path = "$", keyLabel = null, depth = 0) {
    const isObj = val !== null && typeof val === "object";
    const keyHtml =
      keyLabel !== null
        ? `<span class="jt-key" data-jt-path="${App.escapeHtml(path)}" title="클릭하여 경로 복사: ${App.escapeHtml(path)}">${App.escapeHtml(keyLabel)}</span><span class="jt-meta">:</span>`
        : "";

    if (!isObj) {
      let valHtml = "";
      if (typeof val === "string")
        valHtml = `<span class="jt-str">"${App.escapeHtml(val)}"</span>`;
      else if (typeof val === "number")
        valHtml = `<span class="jt-num">${val}</span>`;
      else if (typeof val === "boolean")
        valHtml = `<span class="jt-bool">${val}</span>`;
      else valHtml = `<span class="jt-null">null</span>`;
      return `<div class="${depth === 0 ? "jt-root" : "jt-node"}"><div class="jt-row">${keyHtml} ${valHtml}</div></div>`;
    }

    const isArr = Array.isArray(val);
    const entries = isArr
      ? val.map((v, i) => [String(i), v])
      : Object.entries(val);
    const collapsed = depth >= 2 && entries.length > 6;
    const summary = isArr
      ? `Array(${entries.length})`
      : `{${entries.length} keys}`;
    const childrenHtml = entries
      .map(([k, v]) => {
        const nextPath = isArr ? `${path}[${k}]` : `${path}.${k}`;
        return renderJsonTreeHtml(v, nextPath, isArr ? `[${k}]` : k, depth + 1);
      })
      .join("");

    return `
      <div class="${depth === 0 ? "jt-root" : "jt-node"}">
        <div class="jt-row">
          <button type="button" class="jt-toggle" data-jt-toggle aria-label="접기/펼치기">${collapsed ? "▸" : "▾"}</button>
          ${keyHtml}
          <span class="jt-meta">${App.escapeHtml(summary)}</span>
        </div>
        <div class="jt-children ${collapsed ? "is-collapsed" : ""}">${childrenHtml}</div>
      </div>
    `;
  }

  function computeLineDiff(leftText, rightText, opts = {}) {
    const normalizeLine = (line) => {
      let s = line;
      if (opts.ignoreSpace) s = s.replace(/\s+/g, " ").trim();
      if (opts.ignoreCase) s = s.toLowerCase();
      return s;
    };
    const a = String(leftText || "")
      .replace(/\r\n?/g, "\n")
      .split("\n");
    const b = String(rightText || "")
      .replace(/\r\n?/g, "\n")
      .split("\n");
    const m = a.length;
    const n = b.length;
    if (m * n > 250000) {
      const maxLen = Math.max(m, n);
      const out = [];
      for (let i = 0; i < maxLen; i += 1) {
        if (i < m && i < n && normalizeLine(a[i]) === normalizeLine(b[i])) {
          out.push({ type: "same", text: a[i] });
        } else {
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
          normalizeLine(a[i]) === normalizeLine(b[j])
            ? dp[i + 1][j + 1] + 1
            : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    const out = [];
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (normalizeLine(a[i]) === normalizeLine(b[j])) {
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

  function highlightInlinePair(delStr, addStr) {
    const aTok = delStr.split(/(\s+|[^\w가-힣]+)/).filter(Boolean);
    const bTok = addStr.split(/(\s+|[^\w가-힣]+)/).filter(Boolean);
    if (aTok.length * bTok.length > 4000) {
      return {
        delHtml: App.escapeHtml(delStr),
        addHtml: App.escapeHtml(addStr),
      };
    }
    const m = aTok.length;
    const n = bTok.length;
    const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
    for (let i = m - 1; i >= 0; i -= 1) {
      for (let j = n - 1; j >= 0; j -= 1) {
        dp[i][j] =
          aTok[i] === bTok[j]
            ? dp[i + 1][j + 1] + 1
            : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    let delHtml = "";
    let addHtml = "";
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (aTok[i] === bTok[j]) {
        const s = App.escapeHtml(aTok[i]);
        delHtml += s;
        addHtml += s;
        i += 1;
        j += 1;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        delHtml += `<span class="diff-word-del">${App.escapeHtml(aTok[i++])}</span>`;
      } else {
        addHtml += `<span class="diff-word-add">${App.escapeHtml(bTok[j++])}</span>`;
      }
    }
    while (i < m)
      delHtml += `<span class="diff-word-del">${App.escapeHtml(aTok[i++])}</span>`;
    while (j < n)
      addHtml += `<span class="diff-word-add">${App.escapeHtml(bTok[j++])}</span>`;
    return { delHtml, addHtml };
  }

  UI.registerTool({
    id: "dataStudio",
    title: "데이터 · 비교 스튜디오",
    shortTitle: "데이터 · Diff",
    subtitle:
      "JSON/XML 트리 탐색, C#·TypeScript·CSV 코드 변환 및 스마트 인라인 Diff 비교",
    group: "dev",
    icon: "braces",
    keywords: [
      "json",
      "xml",
      "diff",
      "compare",
      "tree",
      "csharp",
      "typescript",
      "csv",
      "데이터",
      "비교",
      "포맷",
      "변환",
    ],
    mount(root, { buildToolHeader, wireToolHeader }) {
      const savedInput = App.storage.get(App.STORAGE_KEYS.structuredInput, "");
      const savedSearch = App.storage.get(
        App.STORAGE_KEYS.structuredSearch,
        "",
      );

      root.innerHTML = `
        ${buildToolHeader(this, {
          helpHtml:
            "<div><strong>데이터 · 비교 스튜디오</strong>: JSON/XML 포매팅·접이식 트리(키 클릭 시 <code>$.path</code> 복사)·C#/TypeScript/CSV 코드 변환과 스마트 Diff(단어 단위 강조·JSON 키 정렬 비교)를 한 공간에서 제공합니다.</div>",
        })}
        <div class="pill-tabs" id="ds-main-tabs">
          <button type="button" class="pill-tab is-active" data-ds-tab="json">${Icons.svg("braces", "svg-ic-sm")} JSON · XML · 코드 변환</button>
          <button type="button" class="pill-tab" data-ds-tab="diff">${Icons.svg("diff", "svg-ic-sm")} 스마트 Diff 비교</button>
        </div>

        <!-- TAB 1: JSON / XML / Tree / Codegen -->
        <div data-ds-pane="json" class="anim-panel" style="display:flex;flex-direction:column;gap:12px;flex:1;">
          <div class="md-toolbar">
            <div class="stat-strip" id="ds-json-stats"></div>
            <div class="bridge-bar">
              <button type="button" class="btn btn-sm btn-bridge" id="btn-ds-to-diff-a">Diff A로 보내기</button>
              <button type="button" class="btn btn-sm btn-bridge" id="btn-ds-to-ai">${Icons.svg("bot", "svg-ic-sm")} AI 스키마 분석</button>
            </div>
          </div>
          <div class="split-pane">
            <div class="pane-box" id="ds-json-in-pane">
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
              <input type="text" id="json-search" class="field" placeholder="키 또는 값 검색 (JSON 경로 $.a.b 필터)" value="${App.escapeHtml(savedSearch)}" />
            </div>
            <div class="pane-box">
              <div class="pane-head">
                <div class="pill-tabs" id="ds-out-tabs">
                  <button type="button" class="pill-tab is-active" data-out-mode="pretty">포맷</button>
                  <button type="button" class="pill-tab" data-out-mode="tree">트리 뷰</button>
                  <button type="button" class="pill-tab" data-out-mode="csharp">C# Class</button>
                  <button type="button" class="pill-tab" data-out-mode="ts">TypeScript</button>
                  <button type="button" class="pill-tab" data-out-mode="csv">CSV</button>
                </div>
                <div style="display:flex;gap:6px;">
                  <button type="button" class="btn btn-sm" id="btn-json-copy">${Icons.svg("copy", "svg-ic-sm")} 복사</button>
                  <button type="button" class="btn btn-sm" id="btn-json-dl">${Icons.svg("download", "svg-ic-sm")} 저장</button>
                </div>
              </div>
              <pre id="json-output" class="code-output"></pre>
              <div id="json-tree" class="json-tree-box hidden"></div>
            </div>
          </div>
        </div>

        <!-- TAB 2: Smart Diff -->
        <div data-ds-pane="diff" class="hidden anim-panel" style="display:flex;flex-direction:column;gap:12px;flex:1;">
          <div class="md-toolbar">
            <div class="stat-strip" id="diff-stats"><span class="badge">대기 중</span></div>
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
              <label style="display:inline-flex;align-items:center;gap:5px;font-size:0.78rem;font-weight:700;cursor:pointer;">
                <input type="checkbox" id="diff-opt-space" /> 공백 무시
              </label>
              <label style="display:inline-flex;align-items:center;gap:5px;font-size:0.78rem;font-weight:700;cursor:pointer;">
                <input type="checkbox" id="diff-opt-case" /> 대소문자 무시
              </label>
              <button type="button" class="btn btn-sm btn-bridge" id="btn-diff-json-norm" title="양쪽 JSON의 키 순서를 정렬해 구조 차이만 비교">JSON 키 정렬 비교</button>
              <button type="button" class="btn btn-sm btn-primary" id="btn-diff-run">비교 실행</button>
              <button type="button" class="btn btn-sm" id="btn-diff-swap">좌우 교대</button>
              <button type="button" class="btn btn-sm" id="btn-diff-sample">샘플</button>
              <button type="button" class="btn btn-sm btn-ghost" id="btn-diff-clear">지우기</button>
            </div>
          </div>
          <div class="split-pane">
            <div class="pane-box" id="diff-pane-a">
              <div class="pane-head"><strong>원본 (A)</strong></div>
              <textarea id="diff-a" class="field is-mono" style="min-height:170px;" placeholder="원본 텍스트 또는 JSON"></textarea>
            </div>
            <div class="pane-box" id="diff-pane-b">
              <div class="pane-head"><strong>수정본 (B)</strong></div>
              <textarea id="diff-b" class="field is-mono" style="min-height:170px;" placeholder="수정본 텍스트 또는 JSON"></textarea>
            </div>
          </div>
          <div class="pane-box">
            <div class="pane-head">
              <strong>스마트 비교 결과 (줄 + 인라인 변경 단어 강조)</strong>
              <button type="button" class="btn btn-sm" id="btn-diff-copy">${Icons.svg("copy", "svg-ic-sm")} 패치 복사</button>
            </div>
            <pre id="diff-out" class="code-output"></pre>
          </div>
        </div>
      `;
      wireToolHeader(root);

      const input = root.querySelector("#json-input");
      const search = root.querySelector("#json-search");
      const output = root.querySelector("#json-output");
      const treeBox = root.querySelector("#json-tree");
      const stats = root.querySelector("#ds-json-stats");
      const jsonInPane = root.querySelector("#ds-json-in-pane");

      let outMode = "pretty";
      let formatMode = "pretty";
      let lastOutputText = "";
      let lastParsedJson = null;

      function switchMainTab(tabName) {
        root.querySelectorAll("[data-ds-tab]").forEach((b) => {
          b.classList.toggle("is-active", b.dataset.dsTab === tabName);
        });
        root.querySelectorAll("[data-ds-pane]").forEach((p) => {
          p.classList.toggle("hidden", p.dataset.dsPane !== tabName);
        });
      }

      root.querySelectorAll("[data-ds-tab]").forEach((btn) => {
        btn.onclick = () => switchMainTab(btn.dataset.dsTab);
      });

      root.querySelectorAll("[data-out-mode]").forEach((btn) => {
        btn.onclick = () => {
          outMode = btn.dataset.outMode;
          root
            .querySelectorAll("[data-out-mode]")
            .forEach((b) => b.classList.toggle("is-active", b === btn));
          runStructured(formatMode);
        };
      });

      function renderOutputView() {
        const showTree = outMode === "tree" && lastParsedJson !== null;
        output.classList.toggle("hidden", showTree);
        treeBox.classList.toggle("hidden", !showTree);
        if (showTree) {
          treeBox.innerHTML = renderJsonTreeHtml(lastParsedJson);
        }
      }

      treeBox.addEventListener("click", async (e) => {
        const tog = e.target.closest("[data-jt-toggle]");
        if (tog) {
          const children = tog.closest(".jt-row")?.nextElementSibling;
          if (children) {
            const collapsed = children.classList.toggle("is-collapsed");
            tog.textContent = collapsed ? "▸" : "▾";
          }
          return;
        }
        const keyEl = e.target.closest("[data-jt-path]");
        if (keyEl) {
          const p = keyEl.dataset.jtPath;
          await App.copyText(p);
          UI.showToast(`JSON 경로 복사: ${p}`, "success");
        }
      });

      function runStructured(mode = "pretty") {
        formatMode = mode;
        const raw = input.value.trim();
        App.storage.set(App.STORAGE_KEYS.structuredInput, input.value);
        App.storage.set(App.STORAGE_KEYS.structuredSearch, search.value);
        lastParsedJson = null;

        if (!raw) {
          output.textContent = "";
          treeBox.innerHTML = "";
          stats.innerHTML = `<span class="badge">대기 중</span>`;
          lastOutputText = "";
          renderOutputView();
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
            lastOutputText = result;
            output.textContent =
              outMode === "pretty"
                ? result
                : "// XML 입력입니다. '포맷' 탭에서 정렬된 XML을 확인하세요.\n\n" +
                  result;
            stats.innerHTML = `<span class="badge badge-ok">XML 유효</span><span class="badge">${result.length.toLocaleString()}자</span>`;
          } catch (err) {
            stats.innerHTML = `<span class="badge badge-danger">XML 오류</span>`;
            output.textContent = `파싱 오류: ${err.message}`;
          }
          renderOutputView();
          return;
        }

        try {
          const parsed = JSON.parse(raw);
          lastParsedJson = parsed;
          const formatted =
            mode === "minify"
              ? JSON.stringify(parsed)
              : JSON.stringify(parsed, null, 2);

          if (outMode === "csharp") {
            lastOutputText = jsonToCSharp(parsed);
            output.textContent = lastOutputText;
          } else if (outMode === "ts") {
            lastOutputText = jsonToTypeScript(parsed);
            output.textContent = lastOutputText;
          } else if (outMode === "csv") {
            lastOutputText = jsonToCsv(parsed);
            output.textContent =
              lastOutputText || "// 배열 또는 객체 JSON에서 CSV를 생성합니다.";
          } else {
            lastOutputText = formatted;
            const q = search.value.trim();
            if (q) {
              const matches = findJsonMatches(parsed, q);
              output.textContent = matches.length
                ? `[검색 결과 ${matches.length}건]\n${matches.join("\n")}\n\n---\n${formatted}`
                : `[검색 결과 없음: "${q}"]\n\n${formatted}`;
            } else {
              output.textContent = formatted;
            }
          }

          const kind = Array.isArray(parsed)
            ? `배열 (${parsed.length})`
            : typeof parsed === "object" && parsed !== null
              ? `객체 (${Object.keys(parsed).length}키)`
              : typeof parsed;
          const q = search.value.trim();
          const matchBadge = q
            ? `<span class="badge badge-info">검색 ${findJsonMatches(parsed, q).length}건</span>`
            : "";
          stats.innerHTML = `<span class="badge badge-ok">JSON 유효</span><span class="badge">${kind}</span>${matchBadge}<span class="badge">${formatted.length.toLocaleString()}자</span>`;
        } catch (err) {
          stats.innerHTML = `<span class="badge badge-danger">JSON 오류</span>`;
          output.textContent = `파싱 오류: ${err.message}`;
        }
        renderOutputView();
      }

      root.querySelector("#btn-json-pretty").onclick = () =>
        runStructured("pretty");
      root.querySelector("#btn-json-minify").onclick = () =>
        runStructured("minify");
      root.querySelector("#btn-json-sample").onclick = () => {
        input.value = JSON.stringify(
          {
            app: "Good ETC Studio",
            version: "4.0",
            deployedAt: "2026-12-02T09:00:00Z",
            users: [
              { id: 1, name: "Kim", role: "admin", active: true },
              { id: 2, name: "Lee", role: "dev", active: true },
            ],
            metrics: { latencyMs: 12.4, uptimePct: 99.98 },
          },
          null,
          2,
        );
        runStructured("pretty");
      };
      root.querySelector("#btn-json-clear").onclick = () => {
        input.value = "";
        search.value = "";
        runStructured("pretty");
      };
      root.querySelector("#btn-json-copy").onclick = async () => {
        if (!lastOutputText) return;
        await App.copyText(lastOutputText);
        UI.showToast("결과를 클립보드에 복사했습니다.", "success");
      };
      root.querySelector("#btn-json-dl").onclick = () => {
        if (!lastOutputText) return;
        const extMap = {
          pretty: lastOutputText.startsWith("<") ? "xml" : "json",
          tree: "json",
          csharp: "cs",
          ts: "ts",
          csv: "csv",
        };
        App.downloadFile(`output.${extMap[outMode] || "txt"}`, lastOutputText);
      };

      root.querySelector("#btn-ds-to-diff-a").onclick = () => {
        if (!input.value.trim()) {
          UI.showToast("비교할 입력 데이터가 비어 있습니다.", "warn");
          return;
        }
        aEl.value = lastOutputText || input.value;
        switchMainTab("diff");
        UI.flashElement(root.querySelector("#diff-pane-a"));
        runDiff();
        UI.showToast("현재 데이터를 Diff 원본(A)에 채웠습니다.", "success");
      };

      root.querySelector("#btn-ds-to-ai").onclick = () => {
        const raw = input.value.trim();
        if (!raw) {
          UI.showToast("분석할 JSON/XML 데이터가 비어 있습니다.", "warn");
          return;
        }
        UI.sendToTool("ai", {
          role: "code",
          prompt: `다음 데이터 구조를 분석해 주요 필드 의미, 주의할 타입/Nullable 포인트, 활용 코드를 간결히 설명해 주세요:\n\n${raw.slice(0, 5000)}`,
          toast: "데이터를 AI 어시스턴트로 전달했습니다.",
        });
      };

      input.addEventListener(
        "input",
        App.debounce(() => runStructured(formatMode), 220),
      );
      search.addEventListener(
        "input",
        App.debounce(() => runStructured(formatMode), 180),
      );

      // ---- Tab 2: Smart Diff ----
      const aEl = root.querySelector("#diff-a");
      const bEl = root.querySelector("#diff-b");
      const outEl = root.querySelector("#diff-out");
      const diffStatsEl = root.querySelector("#diff-stats");
      const optSpace = root.querySelector("#diff-opt-space");
      const optCase = root.querySelector("#diff-opt-case");
      let lastPatch = "";

      function runDiff() {
        const diff = computeLineDiff(aEl.value, bEl.value, {
          ignoreSpace: optSpace.checked,
          ignoreCase: optCase.checked,
        });
        let added = 0;
        let removed = 0;
        let same = 0;
        const patchLines = [];
        const htmlLines = [];

        for (let i = 0; i < diff.length; i += 1) {
          const cur = diff[i];
          const next = diff[i + 1];
          // Pair adjacent del + add for inline word diff highlight
          if (cur.type === "del" && next && next.type === "add") {
            removed += 1;
            added += 1;
            patchLines.push(`- ${cur.text}`, `+ ${next.text}`);
            const pair = highlightInlinePair(cur.text, next.text);
            htmlLines.push(
              `<span class="diff-line diff-del">- ${pair.delHtml}</span>`,
              `<span class="diff-line diff-add">+ ${pair.addHtml}</span>`,
            );
            i += 1;
            continue;
          }
          if (cur.type === "add") {
            added += 1;
            patchLines.push(`+ ${cur.text}`);
            htmlLines.push(
              `<span class="diff-line diff-add">+ ${App.escapeHtml(cur.text)}</span>`,
            );
          } else if (cur.type === "del") {
            removed += 1;
            patchLines.push(`- ${cur.text}`);
            htmlLines.push(
              `<span class="diff-line diff-del">- ${App.escapeHtml(cur.text)}</span>`,
            );
          } else {
            same += 1;
            patchLines.push(`  ${cur.text}`);
            htmlLines.push(
              `<span class="diff-line">  ${App.escapeHtml(cur.text)}</span>`,
            );
          }
        }
        outEl.innerHTML = htmlLines.join("");
        lastPatch = patchLines.join("\n");
        diffStatsEl.innerHTML = `<span class="badge badge-ok">+${added} 추가</span><span class="badge badge-danger">-${removed} 삭제</span><span class="badge">${same} 동일</span>`;
      }

      root.querySelector("#btn-diff-run").onclick = runDiff;
      optSpace.onchange = runDiff;
      optCase.onchange = runDiff;
      root.querySelector("#btn-diff-swap").onclick = () => {
        [aEl.value, bEl.value] = [bEl.value, aEl.value];
        runDiff();
      };
      root.querySelector("#btn-diff-json-norm").onclick = () => {
        try {
          if (aEl.value.trim()) {
            aEl.value = JSON.stringify(
              sortJsonKeys(JSON.parse(aEl.value)),
              null,
              2,
            );
          }
          if (bEl.value.trim()) {
            bEl.value = JSON.stringify(
              sortJsonKeys(JSON.parse(bEl.value)),
              null,
              2,
            );
          }
          runDiff();
          UI.showToast("양쪽 JSON 키를 정렬해 비교했습니다.", "success");
        } catch (err) {
          UI.showToast(`JSON 정규화 실패: ${err.message}`, "warn");
        }
      };
      root.querySelector("#btn-diff-sample").onclick = () => {
        aEl.value = JSON.stringify(
          { version: "3.0", mode: "direct", retry: 2, timeoutMs: 3000 },
          null,
          2,
        );
        bEl.value = JSON.stringify(
          {
            version: "4.0",
            mode: "auto",
            retry: 3,
            timeoutMs: 3000,
            stream: true,
          },
          null,
          2,
        );
        runDiff();
      };
      root.querySelector("#btn-diff-clear").onclick = () => {
        aEl.value = "";
        bEl.value = "";
        outEl.innerHTML = "";
        diffStatsEl.innerHTML = `<span class="badge">대기 중</span>`;
        lastPatch = "";
      };
      root.querySelector("#btn-diff-copy").onclick = async () => {
        if (!lastPatch) return;
        await App.copyText(lastPatch);
        UI.showToast("Diff 패치를 복사했습니다.", "success");
      };

      root._dsApi = {
        handleOpts(opts) {
          if (!opts) return;
          if (opts.tab === "diff") {
            switchMainTab("diff");
            if (typeof opts.diffA === "string" || typeof opts.diffB === "string") {
              if (typeof opts.diffA === "string") aEl.value = opts.diffA;
              if (typeof opts.diffB === "string") bEl.value = opts.diffB;
              UI.flashElement(root.querySelector("#diff-pane-a"));
              UI.flashElement(root.querySelector("#diff-pane-b"));
              runDiff();
            } else if (typeof opts.content === "string") {
              if (opts.diffTarget === "a") {
                aEl.value = opts.content;
                UI.flashElement(root.querySelector("#diff-pane-a"));
              } else {
                bEl.value = opts.content;
                UI.flashElement(root.querySelector("#diff-pane-b"));
              }
              runDiff();
            }
          } else if (opts.tab === "json" || typeof opts.content === "string") {
            switchMainTab("json");
            if (typeof opts.content === "string") {
              input.value = opts.content;
              runStructured("pretty");
              UI.flashElement(jsonInPane);
            }
          }
        },
      };

      if (savedInput) runStructured("pretty");

      if (window.GoodEtcContextMenu && !root._dsCtxWired) {
        root._dsCtxWired = true;
        window.GoodEtcContextMenu.register({
          id: "data-studio-output",
          priority: 75,
          selector: "#json-output, #json-tree .jt-key",
          build({ matchedEl }) {
            if (matchedEl.classList.contains("jt-key")) {
              const p = matchedEl.dataset.jtPath || "$";
              return {
                anchor: matchedEl,
                items: [
                  {
                    icon: "copy",
                    label: `경로 복사 (${p})`,
                    magic: true,
                    run: async () => {
                      await App.copyText(p);
                      UI.showToast(`JSON 경로 복사: ${p}`, "success");
                    },
                  },
                  {
                    icon: "search",
                    label: "이 키로 검색 필터",
                    run: () => {
                      search.value = matchedEl.textContent.replace(
                        /^\[|\]$/g,
                        "",
                      );
                      runStructured("pretty");
                    },
                  },
                ],
              };
            }
            const text = String(matchedEl.textContent || "").trim();
            if (!text) return null;
            return {
              anchor: matchedEl,
              items: [
                {
                  icon: "copy",
                  label: "결과 전체 복사",
                  run: async () => {
                    await App.copyText(text);
                    UI.showToast("결과를 복사했습니다.", "success");
                  },
                },
                {
                  icon: "diff",
                  label: "Diff 원본(A)로 보내기",
                  run: () => root.querySelector("#btn-ds-to-diff-a")?.click(),
                },
                {
                  icon: "bot",
                  label: "AI 스키마 분석 요청",
                  run: () => root.querySelector("#btn-ds-to-ai")?.click(),
                },
              ],
            };
          },
        });
      }
    },
    onActivate(section, opts) {
      if (section._dsApi && opts) section._dsApi.handleOpts(opts);
    },
  });

  // Silent programmatic aliases (not duplicated in Ctrl+K search)
  UI.registerToolAlias("json", "dataStudio", { tab: "json" });
  UI.registerToolAlias("diff", "dataStudio", { tab: "diff" });

  window.GoodEtcDataStudio = {
    formatXmlString,
    findJsonMatches,
    jsonToCSharp,
    jsonToTypeScript,
    jsonToCsv,
    sortJsonKeys,
    computeLineDiff,
  };
})();
