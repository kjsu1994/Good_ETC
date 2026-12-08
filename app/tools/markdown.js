/* =========================================================================
   Good ETC Studio OS — Split-Pane Markdown Viewer & Studio
   Includes XSS-safe offline renderer (`renderMarkdownOffline`), optional
   lazy CDN enhancement (`ensureMarkdownLibs`), TOC, In-doc search,
   Drag&Drop file open, HTML export, Print mode, and Fullscreen reading.
   ========================================================================= */
(function () {
  "use strict";

  const App = window.GoodEtcApp;
  const Icons = window.GoodEtcIcons;
  const UI = window.GoodEtcUI;

  let mdItInstance = null;
  let mdLibsPromise = null;

  function markdownSafeUrl(raw, allowDataImage = false) {
    const url = String(raw || "").trim();
    if (!url) return "";
    if (
      allowDataImage &&
      /^data:image\/(?:png|gif|jpeg|webp);base64,/i.test(url)
    ) {
      return url;
    }
    return /^(?:https?:|mailto:|#|\/|\.\/|\.\.\/)/i.test(url) ? url : "";
  }

  function markdownInline(text) {
    const codeTokens = [];
    let out = App.escapeHtml(text);
    out = out.replace(/`([^`]+)`/g, (_m, code) => {
      const token = `\uE000MDCODE${codeTokens.length}\uE001`;
      codeTokens.push(`<code>${code}</code>`);
      return token;
    });
    out = out.replace(
      /!\[([^\]]*)\]\(([^\s)]+)(?:\s+&quot;.*?&quot;)?\)/g,
      (full, alt, src) => {
        const safe = markdownSafeUrl(src, true);
        return safe ? `<img src="${safe}" alt="${alt}" loading="lazy">` : full;
      },
    );
    out = out.replace(
      /\[([^\]]+)\]\(([^\s)]+)(?:\s+&quot;.*?&quot;)?\)/g,
      (full, label, href) => {
        const safe = markdownSafeUrl(href, false);
        return safe ? `<a href="${safe}">${label}</a>` : full;
      },
    );
    out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    out = out.replace(/__([^_]+)__/g, "<strong>$1</strong>");
    out = out.replace(/~~([^~]+)~~/g, "<del>$1</del>");
    out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
    out = out.replace(/(^|[^_])_([^_\n]+)_/g, "$1<em>$2</em>");
    codeTokens.forEach((html, idx) => {
      out = out.replace(`\uE000MDCODE${idx}\uE001`, () => html);
    });
    return out;
  }

  function markdownTableCells(line) {
    return line
      .trim()
      .replace(/^\||\|$/g, "")
      .split("|")
      .map((c) => c.trim());
  }

  function markdownIsTableDivider(line) {
    const cells = markdownTableCells(line);
    return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
  }

  function markdownIsBlockStart(lines, i) {
    const line = lines[i] || "";
    return (
      !line.trim() ||
      /^\s*```/.test(line) ||
      /^\s{0,3}#{1,6}\s+/.test(line) ||
      /^\s{0,3}(?:[-*_]\s*){3,}$/.test(line) ||
      /^\s{0,3}>\s?/.test(line) ||
      /^\s*[-+*]\s+/.test(line) ||
      /^\s*\d+[.)]\s+/.test(line) ||
      (i + 1 < lines.length &&
        line.includes("|") &&
        markdownIsTableDivider(lines[i + 1]))
    );
  }

  function renderMarkdownOffline(source) {
    const lines = String(source || "")
      .replace(/\r\n?/g, "\n")
      .split("\n");
    const blocks = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) {
        i += 1;
        continue;
      }

      const fence = line.match(/^\s*```\s*([\w-]*)\s*$/);
      if (fence) {
        const codeLines = [];
        const lang = App.escapeHtml(fence[1]);
        for (
          i += 1;
          i < lines.length && !/^\s*```\s*$/.test(lines[i]);
          i += 1
        ) {
          codeLines.push(lines[i]);
        }
        if (i < lines.length) i += 1;
        blocks.push(
          `<pre><code${lang ? ` class="language-${lang}"` : ""}>${App.escapeHtml(codeLines.join("\n"))}</code></pre>`,
        );
        continue;
      }

      const heading = line.match(/^\s{0,3}(#{1,6})\s+(.+)$/);
      if (heading) {
        const lvl = heading[1].length;
        blocks.push(
          `<h${lvl}>${markdownInline(heading[2].replace(/\s+#+\s*$/, ""))}</h${lvl}>`,
        );
        i += 1;
        continue;
      }

      if (/^\s{0,3}(?:[-*_]\s*){3,}$/.test(line)) {
        blocks.push("<hr>");
        i += 1;
        continue;
      }

      if (
        i + 1 < lines.length &&
        line.includes("|") &&
        markdownIsTableDivider(lines[i + 1])
      ) {
        const headCells = markdownTableCells(line);
        i += 2;
        const rows = [];
        for (
          ;
          i < lines.length && lines[i].includes("|") && lines[i].trim();
          i += 1
        ) {
          rows.push(markdownTableCells(lines[i]));
        }
        blocks.push(
          `<table><thead><tr>${headCells.map((c) => `<th>${markdownInline(c)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${headCells.map((_, idx) => `<td>${markdownInline(r[idx] || "")}</td>`).join("")}</tr>`).join("")}</tbody></table>`,
        );
        continue;
      }

      if (/^\s{0,3}>\s?/.test(line)) {
        const quoteLines = [];
        for (; i < lines.length && /^\s{0,3}>\s?/.test(lines[i]); i += 1) {
          quoteLines.push(lines[i].replace(/^\s{0,3}>\s?/, ""));
        }
        blocks.push(
          `<blockquote>${renderMarkdownOffline(quoteLines.join("\n"))}</blockquote>`,
        );
        continue;
      }

      const listMatch = line.match(/^\s*([-+*]|\d+[.)])\s+(.+)$/);
      if (listMatch) {
        const isOrdered = /^\d/.test(listMatch[1]);
        const tag = isOrdered ? "ol" : "ul";
        const items = [];
        for (; i < lines.length; i += 1) {
          const itemMatch = lines[i].match(/^\s*([-+*]|\d+[.)])\s+(.+)$/);
          if (!itemMatch || /^\d/.test(itemMatch[1]) !== isOrdered) break;
          const taskMatch = itemMatch[2].match(/^\[([ xX])\]\s*(.*)$/);
          items.push(
            taskMatch
              ? `<li class="task-list-item"><input type="checkbox" disabled${taskMatch[1] === " " ? "" : " checked"}> ${markdownInline(taskMatch[2])}</li>`
              : `<li>${markdownInline(itemMatch[2])}</li>`,
          );
        }
        blocks.push(`<${tag}>${items.join("")}</${tag}>`);
        continue;
      }

      const para = [line.trim()];
      for (
        i += 1;
        i < lines.length && !markdownIsBlockStart(lines, i);
        i += 1
      ) {
        para.push(lines[i].trim());
      }
      blocks.push(`<p>${para.map(markdownInline).join("<br>")}</p>`);
    }
    return blocks.join("\n");
  }

  function renderMarkdownHtml(source) {
    if (!mdItInstance && window.markdownit) {
      mdItInstance = window.markdownit({
        html: false,
        linkify: true,
        breaks: true,
      });
    }
    if (mdItInstance && window.DOMPurify) {
      return window.DOMPurify.sanitize(
        mdItInstance.render(String(source || "")),
      );
    }
    return renderMarkdownOffline(source);
  }

  function loadScriptOnce(src) {
    return new Promise((resolve) => {
      const s = document.createElement("script");
      s.src = src;
      s.async = true;
      s.onload = () => resolve(true);
      s.onerror = () => resolve(false);
      document.head.appendChild(s);
    });
  }

  function ensureMarkdownLibs() {
    if (window.markdownit && window.DOMPurify) return Promise.resolve(true);
    if (!navigator.onLine || window.location.protocol === "file:") {
      return Promise.resolve(false);
    }
    if (!mdLibsPromise) {
      mdLibsPromise = Promise.all([
        loadScriptOnce(
          "https://cdn.jsdelivr.net/npm/markdown-it@14.1.0/dist/markdown-it.min.js",
        ),
        loadScriptOnce(
          "https://cdn.jsdelivr.net/npm/dompurify@3.1.6/dist/purify.min.js",
        ),
      ]).then(() => Boolean(window.markdownit && window.DOMPurify));
    }
    return mdLibsPromise;
  }

  UI.registerTool({
    id: "markdown",
    title: "마크다운 스튜디오",
    shortTitle: "마크다운",
    subtitle:
      "실시간 분할 미리보기, 서식 툴바, 목차(TOC), 코드 복사, 홈 Memo 양방향 연동 및 HTML 내보내기",
    group: "dev",
    icon: "fileText",
    keywords: [
      "markdown",
      "md",
      "viewer",
      "마크다운",
      "문서",
      "미리보기",
      "메모",
    ],
    mount(root, { buildToolHeader, wireToolHeader }) {
      const draft =
        App.storage.get(App.STORAGE_KEYS.markdownDraft, "") ||
        "# Good ETC 마크다운 스튜디오\n\n왼쪽에서 작성하면 오른쪽에 실시간으로 렌더링됩니다.\n\n```js\nconst studio = 'Good ETC v4';\nconsole.log(studio);\n```\n\n| 기능 | 상태 |\n| --- | --- |\n| 오프라인 XSS 안전 렌더러 | 지원 |\n| 홈 Memo 양방향 연동 · 코드 복사 | 지원 |\n\n- [x] 파일 드래그 앤 드롭 지원\n- [x] 목차(TOC) 자동 생성\n";

      root.innerHTML = `
        ${buildToolHeader(this, {
          helpHtml:
            "<div><strong>팁</strong>: <code>.md</code> 파일을 편집창에 끌어다 놓거나 홈 <code>Memo</code>와 양방향으로 주고받을 수 있습니다. 미리보기 코드블록 우상단의 <code>복사</code> 버튼으로 스니펫을 바로 복사하세요.</div>",
        })}
        <div class="md-toolbar">
          <div class="pill-tabs">
            <button type="button" class="pill-tab is-active" data-md-view="split">분할 보기</button>
            <button type="button" class="pill-tab" data-md-view="edit">편집만</button>
            <button type="button" class="pill-tab" data-md-view="preview">미리보기만</button>
          </div>
          <div class="bridge-bar">
            <button type="button" class="btn btn-sm btn-bridge" id="btn-md-pull-memo" title="홈의 현재 활성 메모 불러오기">${Icons.svg("stickyNote", "svg-ic-sm")} 홈 Memo 불러오기</button>
            <button type="button" class="btn btn-sm btn-bridge" id="btn-md-push-memo" title="현재 문서를 홈 Memo에 새 메모로 저장">${Icons.svg("plus", "svg-ic-sm")} 홈 Memo 저장</button>
            <button type="button" class="btn btn-sm btn-bridge" id="btn-md-to-ai" title="현재 문서를 AI 어시스턴트에게 요약·교정 요청">${Icons.svg("bot", "svg-ic-sm")} AI 요약</button>
            <button type="button" class="btn btn-sm" id="btn-md-open">${Icons.svg("folder", "svg-ic-sm")} 파일</button>
            <input type="file" id="md-file-input" accept=".md,.markdown,.txt" class="hidden" />
            <button type="button" class="btn btn-sm" id="btn-md-export">${Icons.svg("download", "svg-ic-sm")} HTML</button>
            <button type="button" class="btn btn-sm" id="btn-md-print">${Icons.svg("printer", "svg-ic-sm")} 인쇄</button>
            <button type="button" class="btn btn-sm" id="btn-md-fs">${Icons.svg("maximize", "svg-ic-sm")} 전체화면</button>
          </div>
        </div>
        <div class="split-pane" id="md-split">
          <div class="pane-box md-editor-pane" id="md-editor-pane">
            <div class="pane-head">
              <strong>마크다운 편집</strong>
              <div class="stat-strip">
                <span class="badge" id="md-stats-badge">0자 · ~1분 읽기</span>
                <span class="badge" id="md-file-badge">draft.md</span>
              </div>
            </div>
            <div class="md-format-bar" role="toolbar" aria-label="마크다운 빠른 서식">
              <button type="button" class="md-format-btn" data-md-fmt="h1" title="제목 1">H1</button>
              <button type="button" class="md-format-btn" data-md-fmt="h2" title="제목 2">H2</button>
              <button type="button" class="md-format-btn" data-md-fmt="h3" title="제목 3">H3</button>
              <button type="button" class="md-format-btn" data-md-fmt="bold" title="굵게"><strong>B</strong></button>
              <button type="button" class="md-format-btn" data-md-fmt="italic" title="기울임"><em>I</em></button>
              <button type="button" class="md-format-btn" data-md-fmt="code" title="인라인 코드">&lt;/&gt;</button>
              <button type="button" class="md-format-btn" data-md-fmt="codeblock" title="코드 블록">&#96;&#96;&#96;</button>
              <button type="button" class="md-format-btn" data-md-fmt="quote" title="인용구">&gt; 인용</button>
              <button type="button" class="md-format-btn" data-md-fmt="check" title="체크리스트">☑ 체크</button>
              <button type="button" class="md-format-btn" data-md-fmt="table" title="표 삽입">⊞ 표</button>
              <button type="button" class="md-format-btn" data-md-fmt="link" title="링크">🔗 링크</button>
            </div>
            <textarea id="md-input" class="field is-mono" style="flex:1;min-height:420px;">${App.escapeHtml(draft)}</textarea>
          </div>
          <div class="pane-box md-fullscreen-shell" id="md-preview-shell">
            <div class="pane-head">
              <strong>미리보기</strong>
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <input type="text" id="md-search" class="field" style="width:150px;min-height:30px;padding:4px 8px;font-size:0.78rem;" placeholder="문서 내 검색" />
                <span class="badge" id="md-search-count">0/0</span>
                <button type="button" class="btn btn-sm btn-icon" id="btn-md-prev" title="이전">${Icons.svg("chevronUp", "svg-ic-sm")}</button>
                <button type="button" class="btn btn-sm btn-icon" id="btn-md-next" title="다음">${Icons.svg("chevronDown", "svg-ic-sm")}</button>
                <button type="button" class="btn btn-sm hidden" id="btn-md-fs-exit">${Icons.svg("minimize", "svg-ic-sm")} 전체화면 종료</button>
              </div>
            </div>
            <div class="md-preview-layout" id="md-preview-layout">
              <article id="md-preview" class="md-body"></article>
              <nav id="md-toc" class="md-toc" aria-label="문서 목차"></nav>
            </div>
          </div>
        </div>
      `;
      wireToolHeader(root);

      const input = root.querySelector("#md-input");
      const preview = root.querySelector("#md-preview");
      const toc = root.querySelector("#md-toc");
      const layout = root.querySelector("#md-preview-layout");
      const split = root.querySelector("#md-split");
      const editorPane = root.querySelector("#md-editor-pane");
      const previewShell = root.querySelector("#md-preview-shell");
      const searchInput = root.querySelector("#md-search");
      const searchCount = root.querySelector("#md-search-count");
      const fileBadge = root.querySelector("#md-file-badge");
      const statsBadge = root.querySelector("#md-stats-badge");
      const fileInput = root.querySelector("#md-file-input");
      const fsExitBtn = root.querySelector("#btn-md-fs-exit");

      let currentFile = "markdown-preview.md";
      let hits = [];
      let hitIdx = -1;

      function updateStats() {
        const text = input.value || "";
        const words = text.trim() ? text.trim().split(/\s+/).length : 0;
        const mins = Math.max(1, Math.ceil(words / 220));
        if (statsBadge) {
          statsBadge.textContent = `${text.length.toLocaleString()}자 · ${words.toLocaleString()}단어 · ~${mins}분`;
        }
      }

      function attachCodeCopyButtons() {
        preview.querySelectorAll("pre").forEach((pre) => {
          if (pre.parentElement?.classList.contains("md-code-wrap")) return;
          const wrap = document.createElement("div");
          wrap.className = "md-code-wrap";
          pre.parentNode.insertBefore(wrap, pre);
          wrap.appendChild(pre);
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "md-code-copy";
          btn.textContent = "복사";
          btn.onclick = async () => {
            const codeText =
              pre.querySelector("code")?.textContent ?? pre.textContent ?? "";
            await App.copyText(codeText);
            btn.textContent = "복사됨 ✓";
            btn.classList.add("is-copied");
            setTimeout(() => {
              btn.textContent = "복사";
              btn.classList.remove("is-copied");
            }, 1400);
          };
          wrap.appendChild(btn);
        });
      }

      function insertFormat(kind) {
        const start = input.selectionStart ?? input.value.length;
        const end = input.selectionEnd ?? start;
        const sel = input.value.slice(start, end);
        const templates = {
          h1: [`# ${sel || "제목 1"}\n`, 2],
          h2: [`## ${sel || "제목 2"}\n`, 3],
          h3: [`### ${sel || "제목 3"}\n`, 4],
          bold: [`**${sel || "굵은 텍스트"}**`, 2],
          italic: [`*${sel || "기울임"}*`, 1],
          code: [`\`${sel || "code"}\``, 1],
          codeblock: [
            `\n\`\`\`\n${sel || "// 코드를 입력하세요"}\n\`\`\`\n`,
            5,
          ],
          quote: [`\n> ${sel || "인용구"}\n`, 3],
          check: [`\n- [ ] ${sel || "할 일 항목"}\n`, 7],
          table: [`\n| 항목 | 설명 |\n| --- | --- |\n| 값 1 | 내용 |\n`, 3],
          link: [`[${sel || "링크 제목"}](https://example.com)`, 1],
        };
        const [snippet, offset] = templates[kind] || ["", 0];
        if (!snippet) return;
        input.value =
          input.value.slice(0, start) + snippet + input.value.slice(end);
        const pos = start + (sel ? snippet.length : offset);
        input.focus();
        input.setSelectionRange(pos, pos);
        render();
      }

      root.querySelectorAll("[data-md-fmt]").forEach((btn) => {
        btn.onclick = () => insertFormat(btn.dataset.mdFmt);
      });

      function buildMarkdownToc() {
        const headings = preview.querySelectorAll("h1, h2, h3, h4");
        if (!headings.length) {
          toc.classList.add("hidden");
          layout.classList.add("no-toc");
          return;
        }
        toc.classList.remove("hidden");
        layout.classList.remove("no-toc");
        toc.innerHTML = `<div style="font-size:0.74rem;font-weight:800;color:var(--text-3);padding:2px 6px;">목차</div>`;
        headings.forEach((h, idx) => {
          const id = `md-h-${idx}`;
          h.id = id;
          const level = Number(h.tagName.slice(1)) || 1;
          const btn = document.createElement("button");
          btn.type = "button";
          btn.textContent = h.textContent;
          btn.style.paddingLeft = `${(level - 1) * 10 + 6}px`;
          btn.onclick = () =>
            h.scrollIntoView({ behavior: "smooth", block: "start" });
          toc.appendChild(btn);
        });
      }

      function applySearchHighlights() {
        const q = searchInput.value.trim();
        hits = [];
        hitIdx = -1;
        if (!q) {
          searchCount.textContent = "0/0";
          return;
        }
        const walker = document.createTreeWalker(preview, NodeFilter.SHOW_TEXT);
        const nodes = [];
        let node;
        while ((node = walker.nextNode())) {
          if (
            node.parentElement &&
            ["SCRIPT", "STYLE", "BUTTON"].includes(node.parentElement.tagName)
          )
            continue;
          if (node.nodeValue.toLowerCase().includes(q.toLowerCase()))
            nodes.push(node);
        }
        const re = new RegExp(
          `(${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`,
          "gi",
        );
        nodes.forEach((textNode) => {
          const span = document.createElement("span");
          span.innerHTML = App.escapeHtml(textNode.nodeValue).replace(
            re,
            '<mark class="md-hit">$1</mark>',
          );
          textNode.parentNode.replaceChild(span, textNode);
        });
        hits = Array.from(preview.querySelectorAll("mark.md-hit"));
        if (hits.length) {
          hitIdx = 0;
          focusHit();
        } else {
          searchCount.textContent = "0/0";
        }
      }

      function focusHit() {
        hits.forEach((el, idx) =>
          el.classList.toggle("is-active", idx === hitIdx),
        );
        if (hits[hitIdx]) {
          hits[hitIdx].scrollIntoView({ behavior: "smooth", block: "center" });
          searchCount.textContent = `${hitIdx + 1}/${hits.length}`;
        } else {
          searchCount.textContent = "0/0";
        }
      }

      function render() {
        App.storage.set(App.STORAGE_KEYS.markdownDraft, input.value);
        updateStats();
        preview.innerHTML = renderMarkdownHtml(input.value);
        preview.querySelectorAll("a").forEach((a) => {
          a.target = "_blank";
          a.rel = "noopener noreferrer";
        });
        attachCodeCopyButtons();
        buildMarkdownToc();
        if (searchInput.value.trim()) applySearchHighlights();
      }

      const debouncedRender = App.debounce(render, 140);
      input.addEventListener("input", debouncedRender);
      searchInput.addEventListener("input", App.debounce(render, 160));

      root.querySelector("#btn-md-pull-memo").onclick = () => {
        const notes = App.storage.getJson(App.STORAGE_KEYS.memoNotes, []);
        const activeId = App.storage.get(App.STORAGE_KEYS.memoActive, "");
        const active =
          (Array.isArray(notes) && notes.find((n) => n.id === activeId)) ||
          (Array.isArray(notes) && notes[0]);
        if (!active) {
          UI.showToast("불러올 홈 메모가 없습니다.", "warn");
          return;
        }
        input.value = String(active.content || "");
        currentFile = `${active.title || "memo"}.md`;
        fileBadge.textContent = currentFile;
        render();
        UI.flashElement(editorPane);
        UI.showToast(`홈 메모 '${active.title}'를 불러왔습니다.`, "success");
      };

      root.querySelector("#btn-md-push-memo").onclick = async () => {
        const defaultTitle =
          currentFile.replace(/\.(md|markdown|txt)$/i, "") || "마크다운 문서";
        const title = await UI.showPrompt(
          "홈 Memo에 저장",
          "새 메모 제목을 입력하세요.",
          defaultTitle,
        );
        if (!title || !title.trim()) return;
        const notes = App.storage.getJson(App.STORAGE_KEYS.memoNotes, []);
        const list = Array.isArray(notes) ? notes : [];
        const next = {
          id: `memo_${Date.now()}`,
          title: title.trim(),
          content: input.value,
        };
        list.unshift(next);
        App.storage.setJson(App.STORAGE_KEYS.memoNotes, list);
        App.storage.set(App.STORAGE_KEYS.memoActive, next.id);
        window.dispatchEvent(new CustomEvent("goodetc:memos-changed"));
        UI.showToast(`홈 Memo '${next.title}'로 저장했습니다.`, "success");
      };

      root.querySelector("#btn-md-to-ai").onclick = () => {
        const content = input.value.trim();
        if (!content) {
          UI.showToast("요약할 문서 내용이 비어 있습니다.", "warn");
          return;
        }
        UI.sendToTool("ai", {
          role: "doc",
          prompt: `다음 마크다운 문서를 핵심 위주로 간결하게 요약하고 개선 포인트가 있다면 제안해 주세요:\n\n${content.slice(0, 6000)}`,
          toast: "마크다운 문서를 AI 어시스턴트로 전달했습니다.",
        });
      };

      root._mdApi = {
        loadExternal(content, title) {
          input.value = String(content || "");
          if (title) {
            currentFile = title;
            fileBadge.textContent = title;
          }
          render();
          UI.flashElement(editorPane);
        },
      };

      root.querySelector("#btn-md-prev").onclick = () => {
        if (!hits.length) return;
        hitIdx = (hitIdx - 1 + hits.length) % hits.length;
        focusHit();
      };
      root.querySelector("#btn-md-next").onclick = () => {
        if (!hits.length) return;
        hitIdx = (hitIdx + 1) % hits.length;
        focusHit();
      };

      // View mode tabs
      root.querySelectorAll("[data-md-view]").forEach((btn) => {
        btn.onclick = () => {
          const mode = btn.dataset.mdView;
          root
            .querySelectorAll("[data-md-view]")
            .forEach((b) => b.classList.toggle("is-active", b === btn));
          if (mode === "split") {
            editorPane.classList.remove("hidden");
            previewShell.classList.remove("hidden");
            split.style.gridTemplateColumns = "";
          } else if (mode === "edit") {
            editorPane.classList.remove("hidden");
            previewShell.classList.add("hidden");
            split.style.gridTemplateColumns = "1fr";
          } else {
            editorPane.classList.add("hidden");
            previewShell.classList.remove("hidden");
            split.style.gridTemplateColumns = "1fr";
          }
        };
      });

      // File open & drag-drop
      async function loadMarkdownFile(file) {
        if (!file) return;
        currentFile = file.name;
        fileBadge.textContent = file.name;
        input.value = await file.text();
        render();
        UI.showToast(`'${file.name}' 파일을 불러왔습니다.`, "success");
      }

      root.querySelector("#btn-md-open").onclick = () => fileInput.click();
      fileInput.onchange = (e) => {
        loadMarkdownFile(e.target.files?.[0]);
        fileInput.value = "";
      };
      input.addEventListener("dragover", (e) => e.preventDefault());
      input.addEventListener("drop", (e) => {
        const f = e.dataTransfer?.files?.[0];
        if (f) {
          e.preventDefault();
          loadMarkdownFile(f);
        }
      });

      // HTML export & Print & Fullscreen
      root.querySelector("#btn-md-export").onclick = () => {
        const docHtml = `<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8"><title>${App.escapeHtml(currentFile)}</title><style>body{font-family:system-ui,sans-serif;max-width:860px;margin:40px auto;padding:0 20px;line-height:1.7;color:#111}pre{background:#f4f6f9;padding:14px;border-radius:8px;overflow:auto}table{border-collapse:collapse;width:100%}th,td{border:1px solid #d1d5db;padding:8px}</style></head><body>${renderMarkdownHtml(input.value)}</body></html>`;
        const base = currentFile.replace(/\.(md|markdown|txt)$/i, "");
        App.downloadFile(
          `${base || "markdown"}.html`,
          docHtml,
          "text/html;charset=utf-8",
        );
        UI.showToast("HTML 파일로 내보냈습니다.", "success");
      };

      root.querySelector("#btn-md-print").onclick = () => {
        document.body.classList.add("markdown-printing");
        window.print();
        setTimeout(
          () => document.body.classList.remove("markdown-printing"),
          400,
        );
      };

      const toggleFullscreen = (force) => {
        const next =
          typeof force === "boolean"
            ? force
            : !previewShell.classList.contains("is-fullscreen");
        previewShell.classList.toggle("is-fullscreen", next);
        fsExitBtn.classList.toggle("hidden", !next);
      };
      root.querySelector("#btn-md-fs").onclick = () => toggleFullscreen(true);
      fsExitBtn.onclick = () => toggleFullscreen(false);
      document.addEventListener("keydown", (e) => {
        if (
          e.key === "Escape" &&
          previewShell.classList.contains("is-fullscreen")
        ) {
          toggleFullscreen(false);
        }
      });

      render();
      ensureMarkdownLibs().then((loaded) => {
        if (loaded) render();
      });

      if (window.GoodEtcContextMenu && !root._mdCtxWired) {
        root._mdCtxWired = true;
        const Ctx = window.GoodEtcContextMenu;

        // 1. Markdown Editor (#md-input) with 5-chip quick format bar
        Ctx.register({
          id: "md-editor-input",
          priority: 80,
          selector: "#md-input",
          build({ matchedEl, selection }) {
            const hasSel = Boolean(selection);
            const items = [];
            if (hasSel) {
              const magic = Ctx.buildMagicItemForSelection(selection);
              if (magic) items.push(magic, { type: "separator" });
            }
            items.push(
              {
                type: "chips",
                label: "빠른 마크다운 서식",
                chips: [
                  { label: "H2", run: () => insertFormat("h2") },
                  { label: "굵게", run: () => insertFormat("bold") },
                  { label: "코드", run: () => insertFormat("codeblock") },
                  { label: "표", run: () => insertFormat("table") },
                  { label: "체크", run: () => insertFormat("check") },
                ],
              },
              { type: "separator" },
              {
                icon: "copy",
                label: hasSel ? "선택 복사" : "전체 복사",
                shortcut: "Ctrl+C",
                run: async () => {
                  await App.copyText(hasSel ? selection : matchedEl.value);
                  UI.showToast("마크다운을 복사했습니다.", "success");
                },
              },
              {
                icon: "stickyNote",
                label: "홈 Memo에 새 메모로 저장",
                run: () => root.querySelector("#btn-md-push-memo")?.click(),
              },
              {
                icon: "bot",
                label: "AI 문서 요약 · 교정",
                run: () => root.querySelector("#btn-md-to-ai")?.click(),
              },
              {
                icon: "download",
                label: "HTML 파일로 저장",
                run: () => root.querySelector("#btn-md-export")?.click(),
              },
            );
            return { anchor: null, items };
          },
        });

        // 2. Markdown Preview Code Block
        Ctx.register({
          id: "md-preview-code",
          priority: 78,
          selector: "#md-preview pre",
          build({ matchedEl }) {
            const codeText =
              matchedEl.querySelector("code")?.textContent ??
              matchedEl.textContent ??
              "";
            if (!codeText.trim()) return null;
            return {
              anchor: matchedEl,
              items: [
                {
                  icon: "copy",
                  label: "코드 블록 복사",
                  magic: true,
                  run: async () => {
                    await App.copyText(codeText);
                    UI.showToast("코드 블록을 복사했습니다.", "success");
                  },
                },
                {
                  icon: "braces",
                  label: "데이터 스튜디오에서 열기",
                  run: () =>
                    UI.sendToTool("dataStudio", {
                      tab: "json",
                      content: codeText,
                      toast: "코드를 데이터 스튜디오로 보냈습니다.",
                    }),
                },
                {
                  icon: "bot",
                  label: "AI 코드 리뷰 요청",
                  run: () =>
                    UI.sendToTool("ai", {
                      role: "code",
                      prompt: `다음 코드를 리뷰하고 개선점을 알려주세요:\n\n\`\`\`\n${codeText.slice(0, 4000)}\n\`\`\``,
                      toast: "코드를 AI 어시스턴트로 전달했습니다.",
                    }),
                },
              ],
            };
          },
        });

        // 3. Markdown Preview Link -> Bookmark to Home Quick Launch!
        Ctx.register({
          id: "md-preview-link",
          priority: 82,
          selector: "#md-preview a[href]",
          build({ matchedEl }) {
            const href = matchedEl.getAttribute("href") || "";
            if (!/^https?:\/\//i.test(href)) return null;
            const title = (matchedEl.textContent || "").trim();
            return {
              anchor: matchedEl,
              items: [
                {
                  icon: "externalLink",
                  label: "새 탭에서 열기",
                  run: () => window.open(href, "_blank", "noopener,noreferrer"),
                },
                {
                  icon: "copy",
                  label: "링크 주소 복사",
                  run: async () => {
                    await App.copyText(href);
                    UI.showToast("링크를 복사했습니다.", "success");
                  },
                },
                {
                  icon: "star",
                  label: "홈 빠른 실행 즐겨찾기에 추가",
                  magic: true,
                  run: () => Ctx.addFavoriteQuick(title, href),
                },
              ],
            };
          },
        });
      }
    },
    onActivate(section, opts) {
      if (opts && typeof opts.content === "string" && section._mdApi) {
        section._mdApi.loadExternal(opts.content, opts.title);
      }
    },
  });

  window.GoodEtcMarkdown = {
    renderMarkdownOffline,
    renderMarkdownHtml,
    ensureMarkdownLibs,
  };
})();
