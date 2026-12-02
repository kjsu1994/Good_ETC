/* =========================================================================
   Good ETC Studio OS — Log Analysis & Error Knowledge Base Workbench
   Preserves analysis_log_*, analysis_pattern_*, analysis_timeline_*,
   and analysis_error_kb_v1 storage keys.
   ========================================================================= */
(function () {
  "use strict";

  const App = window.GoodEtcApp;
  const Icons = window.GoodEtcIcons;
  const UI = window.GoodEtcUI;

  const DEFAULT_KB = [
    {
      id: "kb_timeout",
      pattern: "TimeoutException|timed out|ETIMEDOUT",
      title: "네트워크/응답 타임아웃",
      solution:
        "대상 서버 포트 방화벽, 타임아웃 설정 및 네트워크 지연(ping/tracert)을 확인하세요.",
    },
    {
      id: "kb_nullref",
      pattern: "NullReferenceException|Cannot read propert",
      title: "Null 참조 예외",
      solution:
        "객체 초기화 순서와 API 응답 누락 필드에 대한 null 가드를 추가하세요.",
    },
    {
      id: "kb_cors",
      pattern: "CORS|Access-Control-Allow-Origin",
      title: "브라우저 CORS 차단",
      solution:
        "서버 응답 헤더에 Access-Control-Allow-Origin을 추가하거나 로컬 Proxy 모드를 사용하세요.",
    },
  ];

  UI.registerTool({
    id: "log",
    title: "로그 분석 · 에러 KB",
    shortTitle: "로그 분석",
    subtitle:
      "키워드·레벨 필터링, 패턴 빈도 통계, 타임라인 추출 및 에러 지식베이스 매칭",
    group: "analysis",
    icon: "activity",
    keywords: ["log", "error", "timeline", "pattern", "로그", "분석"],
    mount(root, { buildToolHeader, wireToolHeader }) {
      const s = App.storage;
      const K = App.STORAGE_KEYS;

      const savedLog = s.get(K.logInput, "");
      const savedKw = s.get(K.logKeyword, "ERROR, WARN");
      const savedPat = s.get(
        K.patternKeywords,
        "ERROR, WARN, Exception, Timeout",
      );

      root.innerHTML = `
        ${buildToolHeader(this, {
          helpHtml:
            "<div>대용량 서버/앱 로그를 붙여넣거나 파일로 열면 <strong>키워드 필터</strong>, <strong>패턴 빈도</strong>, <strong>타임스탬프 타임라인</strong>, <strong>에러 KB 자동 매칭</strong>을 한 번에 수행합니다.</div>",
        })}
        <div class="stat-strip" id="log-stats"></div>
        <div class="split-pane ratio-4-6">
          <div class="pane-box">
            <div class="pane-head">
              <strong>원본 로그 입력</strong>
              <div style="display:flex;gap:6px;">
                <button type="button" class="btn btn-sm" id="btn-log-open">${Icons.svg("folder", "svg-ic-sm")} 파일 열기</button>
                <input type="file" id="log-file-input" accept=".log,.txt,.json" class="hidden" />
                <button type="button" class="btn btn-sm btn-ghost" id="btn-log-clear">지우기</button>
              </div>
            </div>
            <textarea id="log-input" class="field is-mono" style="flex:1;min-height:280px;" placeholder="로그 텍스트를 붙여넣으세요.">${App.escapeHtml(savedLog)}</textarea>
            <input id="log-keyword" class="field" placeholder="필터 키워드 (쉼표 구분, 예: ERROR, WARN)" value="${App.escapeHtml(savedKw)}" />
            <input id="log-patterns" class="field" placeholder="패턴 집계 키워드 (쉼표 구분)" value="${App.escapeHtml(savedPat)}" />
            <button type="button" class="btn btn-primary" id="btn-log-run">분석 실행</button>
          </div>

          <div class="pane-box">
            <div class="pane-head">
              <div class="pill-tabs" id="log-tabs">
                <button type="button" class="pill-tab is-active" data-ltab="filter">필터 결과</button>
                <button type="button" class="pill-tab" data-ltab="pattern">패턴 통계</button>
                <button type="button" class="pill-tab" data-ltab="timeline">타임라인</button>
                <button type="button" class="pill-tab" data-ltab="kb">에러 KB</button>
              </div>
              <button type="button" class="btn btn-sm" id="btn-log-copy">${Icons.svg("copy", "svg-ic-sm")} 복사</button>
            </div>
            <pre id="log-out-filter" class="code-output" data-lpane="filter"></pre>
            <pre id="log-out-pattern" class="code-output hidden" data-lpane="pattern"></pre>
            <pre id="log-out-timeline" class="code-output hidden" data-lpane="timeline"></pre>
            <div class="hidden" data-lpane="kb" style="display:flex;flex-direction:column;gap:8px;flex:1;">
              <div class="form-grid-2">
                <input id="kb-pattern" class="field is-mono" placeholder="매칭 패턴 (정규식)" />
                <input id="kb-title" class="field" placeholder="에러 제목" />
              </div>
              <div style="display:flex;gap:8px;">
                <input id="kb-solution" class="field" placeholder="원인 및 해결 방법" />
                <button type="button" class="btn btn-primary" id="btn-kb-add">KB 추가</button>
              </div>
              <pre id="log-out-kb" class="code-output"></pre>
            </div>
          </div>
        </div>
      `;
      wireToolHeader(root);

      const logIn = root.querySelector("#log-input");
      const kwIn = root.querySelector("#log-keyword");
      const patIn = root.querySelector("#log-patterns");
      const statsEl = root.querySelector("#log-stats");
      const outFilter = root.querySelector("#log-out-filter");
      const outPattern = root.querySelector("#log-out-pattern");
      const outTimeline = root.querySelector("#log-out-timeline");
      const outKb = root.querySelector("#log-out-kb");
      let activeTab = "filter";

      function loadKb() {
        const list = s.getJson(K.errorKb, null);
        return Array.isArray(list) && list.length ? list : [...DEFAULT_KB];
      }

      root.querySelectorAll("[data-ltab]").forEach((btn) => {
        btn.onclick = () => {
          activeTab = btn.dataset.ltab;
          root
            .querySelectorAll("[data-ltab]")
            .forEach((b) => b.classList.toggle("is-active", b === btn));
          root
            .querySelectorAll("[data-lpane]")
            .forEach((p) =>
              p.classList.toggle("hidden", p.dataset.lpane !== activeTab),
            );
        };
      });

      const analyze = () => {
        const raw = logIn.value;
        s.set(K.logInput, raw);
        s.set(K.logKeyword, kwIn.value);
        s.set(K.patternKeywords, patIn.value);
        s.set(`${K.logPrefix}last_ts`, String(Date.now()));
        s.set(`${K.patternPrefix}last_ts`, String(Date.now()));
        s.set(`${K.timelinePrefix}last_ts`, String(Date.now()));

        const lines = raw ? raw.replace(/\r\n?/g, "\n").split("\n") : [];
        const kws = kwIn.value
          .split(",")
          .map((x) => x.trim().toLowerCase())
          .filter(Boolean);
        const filtered = kws.length
          ? lines
              .map((l, idx) => ({ idx: idx + 1, line: l }))
              .filter((x) => kws.some((k) => x.line.toLowerCase().includes(k)))
          : lines.map((l, idx) => ({ idx: idx + 1, line: l }));

        outFilter.textContent = filtered.length
          ? filtered.map((x) => `[L${x.idx}] ${x.line}`).join("\n")
          : "필터 조건에 일치하는 로그 줄이 없습니다.";

        // Pattern counts
        const pats = patIn.value
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean);
        const patRows = pats.map((p) => {
          const pl = p.toLowerCase();
          const count = lines.filter((l) =>
            l.toLowerCase().includes(pl),
          ).length;
          const bar = "█".repeat(Math.min(24, count));
          return `${p.padEnd(16)} : ${String(count).padStart(5)}건  ${bar}`;
        });
        outPattern.textContent =
          patRows.join("\n") || "패턴 키워드를 입력하세요.";

        // Timeline extraction (ISO / HH:MM:SS)
        const timeRe =
          /(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}|\d{2}:\d{2}:\d{2})/;
        const timeline = [];
        lines.forEach((l, idx) => {
          const m = l.match(timeRe);
          if (m) timeline.push(`${m[1]}  [L${idx + 1}]  ${l.slice(0, 140)}`);
        });
        outTimeline.textContent = timeline.length
          ? timeline.slice(0, 400).join("\n")
          : "타임스탬프(HH:MM:SS 또는 YYYY-MM-DD HH:MM:SS)를 포함한 로그가 없습니다.";

        // Error KB matching
        const kb = loadKb();
        const kbMatches = [];
        for (const entry of kb) {
          try {
            const re = new RegExp(entry.pattern, "i");
            const hitCount = lines.filter((l) => re.test(l)).length;
            kbMatches.push(
              `[${hitCount > 0 ? `감지 ${hitCount}건` : "미감지"}] ${entry.title} (패턴: ${entry.pattern})\n  → 해결: ${entry.solution}`,
            );
          } catch (_e) {
            kbMatches.push(`[패턴 오류] ${entry.title}: ${entry.pattern}`);
          }
        }
        outKb.textContent = kbMatches.join("\n\n");

        statsEl.innerHTML = `<span class="badge">전체 ${lines.length.toLocaleString()}줄</span><span class="badge badge-ok">필터 ${filtered.length.toLocaleString()}줄</span><span class="badge badge-info">타임라인 ${timeline.length.toLocaleString()}건</span>`;
      };

      root.querySelector("#btn-log-run").onclick = analyze;
      root.querySelector("#btn-log-clear").onclick = () => {
        logIn.value = "";
        analyze();
      };

      const fileIn = root.querySelector("#log-file-input");
      root.querySelector("#btn-log-open").onclick = () => fileIn.click();
      fileIn.onchange = async (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        logIn.value = await f.text();
        analyze();
        UI.showToast(`'${f.name}' 로그를 불러왔습니다.`, "success");
        fileIn.value = "";
      };

      root.querySelector("#btn-kb-add").onclick = () => {
        const pattern = root.querySelector("#kb-pattern").value.trim();
        const title = root.querySelector("#kb-title").value.trim();
        const solution = root.querySelector("#kb-solution").value.trim();
        if (!pattern || !title) {
          UI.showToast("패턴과 제목을 입력해주세요.", "warn");
          return;
        }
        const kb = loadKb();
        kb.unshift({ id: `kb_${Date.now()}`, pattern, title, solution });
        s.setJson(K.errorKb, kb);
        root.querySelector("#kb-pattern").value = "";
        root.querySelector("#kb-title").value = "";
        root.querySelector("#kb-solution").value = "";
        analyze();
        UI.showToast("에러 KB 항목을 추가했습니다.", "success");
      };

      root.querySelector("#btn-log-copy").onclick = async () => {
        const map = {
          filter: outFilter,
          pattern: outPattern,
          timeline: outTimeline,
          kb: outKb,
        };
        await App.copyText(map[activeTab]?.textContent || "");
        UI.showToast("현재 탭 결과를 복사했습니다.", "success");
      };

      analyze();
    },
  });
})();
