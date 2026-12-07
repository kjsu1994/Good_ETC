/* =========================================================================
   Good ETC Studio OS — Log Inspector & Error Knowledge Base (v4)
   Preserves analysis_log_*, analysis_pattern_*, analysis_timeline_*,
   and analysis_error_kb_v1 storage keys.
   Upgrades: Color-coded Level Chips, Include/Exclude/Regex Filter,
   Deduplicated Top Errors Grouping, Interactive KB CRUD, Sample Loader,
   and Cross-Tool Pipeline to Regex Lab & AI Assistant.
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

  const SAMPLE_LOG = `2026-12-02 09:00:01 [INFO] GoodETC.Hub Server started on port 7000
2026-12-02 09:00:03 [DEBUG] Healthcheck ping received from 127.0.0.1
2026-12-02 09:01:12 [INFO] Client connected id=user_1042 room=ALPHA
2026-12-02 09:01:18 [WARN] CORS preflight missing Access-Control-Allow-Origin for https://kjsu1994.github.io
2026-12-02 09:02:04 [ERROR] System.TimeoutException: Upstream API timed out after 5000ms (reqId=550e8400-e29b-41d4-a716-446655440000)
2026-12-02 09:02:09 [ERROR] System.TimeoutException: Upstream API timed out after 5000ms (reqId=6ba7b810-9dad-11d1-80b4-00c04fd430c8)
2026-12-02 09:02:14 [ERROR] System.NullReferenceException: Object reference not set to an instance of an object at OrderService.cs:142
2026-12-02 09:02:19 [ERROR] System.TimeoutException: Upstream API timed out after 5000ms (reqId=7c9e6679-7425-40de-944b-e07fc1f90ae7)
2026-12-02 09:02:25 [WARN] Retry attempt #3 succeeded for room=ALPHA (latency=842ms)
2026-12-02 09:03:00 [INFO] Snapshot saved successfully (42 items)`;

  function detectLogLevel(line) {
    const s = String(line || "");
    if (/\b(FATAL|ERROR|ERR|EXCEPTION|CRITICAL)\b/i.test(s)) return "ERROR";
    if (/\b(WARN|WARNING)\b/i.test(s)) return "WARN";
    if (/\b(INFO)\b/i.test(s)) return "INFO";
    if (/\b(DEBUG|TRACE)\b/i.test(s)) return "DEBUG";
    return "OTHER";
  }

  function normalizeErrorSignature(line) {
    return String(line || "")
      .replace(/\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?/g, "<TS>")
      .replace(/\b\d{2}:\d{2}:\d{2}(?:\.\d+)?\b/g, "<TIME>")
      .replace(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
        "<UUID>",
      )
      .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "<IP>")
      .replace(/\b\d{2,}\b/g, "<N>")
      .trim();
  }

  function groupTopErrors(lines) {
    const map = new Map();
    lines.forEach((line, idx) => {
      const lv = detectLogLevel(line);
      if (lv !== "ERROR" && lv !== "WARN") return;
      const sig = normalizeErrorSignature(line);
      if (!map.has(sig)) {
        map.set(sig, {
          sig,
          level: lv,
          count: 0,
          sample: line,
          firstLine: idx + 1,
        });
      }
      map.get(sig).count += 1;
    });
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }

  UI.registerTool({
    id: "log",
    title: "로그 인스펙터 · 에러 KB",
    shortTitle: "로그 분석",
    subtitle:
      "레벨 컬러 필터, 포함/제외/정규식 검색, 중복 에러 그룹화(Top Errors) 및 에러 지식베이스",
    group: "analysis",
    icon: "activity",
    keywords: [
      "log",
      "error",
      "timeline",
      "pattern",
      "로그",
      "분석",
      "에러",
      "스택트레이스",
    ],
    mount(root, { buildToolHeader, wireToolHeader }) {
      const s = App.storage;
      const K = App.STORAGE_KEYS;

      const savedLog = s.get(K.logInput, "");
      const savedKw = s.get(K.logKeyword, "");
      const savedPat = s.get(
        K.patternKeywords,
        "ERROR, WARN, Exception, Timeout",
      );

      root.innerHTML = `
        ${buildToolHeader(this, {
          helpHtml:
            "<div><strong>로그 인스펙터</strong>: 로그를 붙여넣거나 파일을 열면 레벨별 자동 집계(<code>ERROR/WARN/INFO/DEBUG</code>), 중복 에러 그룹화(<code>Top 에러</code>), 타임라인, 에러 KB 매칭을 즉시 실행합니다.</div>",
        })}
        <div class="md-toolbar">
          <div class="level-chips" id="log-level-chips">
            <button type="button" class="level-chip is-active" data-lv="ALL">전체 <span class="lv-cnt" id="lv-cnt-ALL">0</span></button>
            <button type="button" class="level-chip" data-lv="ERROR">ERROR <span class="lv-cnt" id="lv-cnt-ERROR">0</span></button>
            <button type="button" class="level-chip" data-lv="WARN">WARN <span class="lv-cnt" id="lv-cnt-WARN">0</span></button>
            <button type="button" class="level-chip" data-lv="INFO">INFO <span class="lv-cnt" id="lv-cnt-INFO">0</span></button>
            <button type="button" class="level-chip" data-lv="DEBUG">DEBUG <span class="lv-cnt" id="lv-cnt-DEBUG">0</span></button>
          </div>
          <div class="bridge-bar">
            <button type="button" class="btn btn-sm btn-bridge" id="btn-log-to-rx">${Icons.svg("regex", "svg-ic-sm")} 정규식 랩</button>
            <button type="button" class="btn btn-sm btn-bridge" id="btn-log-to-ai">${Icons.svg("bot", "svg-ic-sm")} AI 원인 분석</button>
          </div>
        </div>

        <div class="split-pane ratio-4-6">
          <div class="pane-box">
            <div class="pane-head">
              <strong>원본 로그 입력</strong>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button type="button" class="btn btn-sm" id="btn-log-sample">샘플 로그</button>
                <button type="button" class="btn btn-sm" id="btn-log-open">${Icons.svg("folder", "svg-ic-sm")} 파일</button>
                <input type="file" id="log-file-input" accept=".log,.txt,.json" class="hidden" />
                <button type="button" class="btn btn-sm btn-ghost" id="btn-log-clear">지우기</button>
              </div>
            </div>
            <textarea id="log-input" class="field is-mono" style="flex:1;min-height:240px;" placeholder="서버/앱 로그를 붙여넣거나 상단 '샘플 로그'를 눌러보세요.">${App.escapeHtml(savedLog)}</textarea>
            <div class="form-grid-2">
              <input id="log-keyword" class="field" placeholder="포함 키워드 (쉼표 구분)" value="${App.escapeHtml(savedKw)}" />
              <input id="log-exclude" class="field" placeholder="제외 키워드 (예: healthcheck)" />
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
              <input id="log-patterns" class="field" style="flex:1;" placeholder="패턴 집계 키워드 (쉼표 구분)" value="${App.escapeHtml(savedPat)}" />
              <label style="display:inline-flex;align-items:center;gap:5px;font-size:0.78rem;font-weight:700;cursor:pointer;">
                <input type="checkbox" id="log-use-regex" /> 정규식
              </label>
              <button type="button" class="btn btn-primary btn-sm" id="btn-log-run">분석 실행</button>
            </div>
          </div>

          <div class="pane-box">
            <div class="pane-head">
              <div class="pill-tabs" id="log-tabs">
                <button type="button" class="pill-tab is-active" data-ltab="filter">필터 결과</button>
                <button type="button" class="pill-tab" data-ltab="top">Top 에러 그룹</button>
                <button type="button" class="pill-tab" data-ltab="pattern">패턴 통계</button>
                <button type="button" class="pill-tab" data-ltab="timeline">타임라인</button>
                <button type="button" class="pill-tab" data-ltab="kb">에러 KB</button>
              </div>
              <button type="button" class="btn btn-sm" id="btn-log-copy">${Icons.svg("copy", "svg-ic-sm")} 복사</button>
            </div>
            <div id="log-out-filter" class="code-output anim-panel" data-lpane="filter"></div>
            <div id="log-out-top" class="hidden anim-panel" data-lpane="top" style="display:flex;flex-direction:column;gap:8px;max-height:56dvh;overflow-y:auto;"></div>
            <pre id="log-out-pattern" class="code-output hidden anim-panel" data-lpane="pattern"></pre>
            <pre id="log-out-timeline" class="code-output hidden anim-panel" data-lpane="timeline"></pre>
            <div class="hidden anim-panel" data-lpane="kb" style="display:flex;flex-direction:column;gap:8px;flex:1;">
              <div class="form-grid-2">
                <input id="kb-pattern" class="field is-mono" placeholder="매칭 패턴 (정규식)" />
                <input id="kb-title" class="field" placeholder="에러 제목" />
              </div>
              <div style="display:flex;gap:8px;">
                <input id="kb-solution" class="field" placeholder="원인 및 해결 방법" />
                <button type="button" class="btn btn-primary btn-sm" id="btn-kb-add">KB 추가</button>
                <button type="button" class="btn btn-sm" id="btn-kb-export">${Icons.svg("download", "svg-ic-sm")} JSON</button>
              </div>
              <div id="log-out-kb" style="display:flex;flex-direction:column;gap:8px;max-height:44dvh;overflow-y:auto;"></div>
            </div>
          </div>
        </div>
      `;
      wireToolHeader(root);

      const logIn = root.querySelector("#log-input");
      const kwIn = root.querySelector("#log-keyword");
      const exIn = root.querySelector("#log-exclude");
      const patIn = root.querySelector("#log-patterns");
      const useRegexEl = root.querySelector("#log-use-regex");
      const outFilter = root.querySelector("#log-out-filter");
      const outTop = root.querySelector("#log-out-top");
      const outPattern = root.querySelector("#log-out-pattern");
      const outTimeline = root.querySelector("#log-out-timeline");
      const outKb = root.querySelector("#log-out-kb");

      let activeTab = "filter";
      let activeLevel = "ALL";
      let lastFilteredText = "";

      function loadKb() {
        const list = s.getJson(K.errorKb, null);
        return Array.isArray(list) && list.length ? list : [...DEFAULT_KB];
      }

      root.querySelectorAll("[data-lv]").forEach((chip) => {
        chip.onclick = () => {
          activeLevel = chip.dataset.lv;
          root
            .querySelectorAll("[data-lv]")
            .forEach((c) => c.classList.toggle("is-active", c === chip));
          analyze();
        };
      });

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

      function matchesTerm(line, terms, isRegex) {
        if (!terms.length) return true;
        if (isRegex) {
          return terms.some((t) => {
            try {
              return new RegExp(t, "i").test(line);
            } catch (_e) {
              return false;
            }
          });
        }
        const low = line.toLowerCase();
        return terms.some((t) => low.includes(t.toLowerCase()));
      }

      const analyze = () => {
        const raw = logIn.value;
        s.set(K.logInput, raw);
        s.set(K.logKeyword, kwIn.value);
        s.set(K.patternKeywords, patIn.value);
        s.set(`${K.logPrefix}last_ts`, String(Date.now()));
        s.set(`${K.patternPrefix}last_ts`, String(Date.now()));
        s.set(`${K.timelinePrefix}last_ts`, String(Date.now()));

        const lines = raw ? raw.replace(/\r\n?/g, "\n").split("\n") : [];
        const counts = {
          ALL: lines.length,
          ERROR: 0,
          WARN: 0,
          INFO: 0,
          DEBUG: 0,
        };
        const tagged = lines.map((line, idx) => {
          const lv = detectLogLevel(line);
          if (counts[lv] !== undefined) counts[lv] += 1;
          return { idx: idx + 1, line, lv };
        });

        Object.entries(counts).forEach(([k, v]) => {
          const el = root.querySelector(`#lv-cnt-${k}`);
          if (el) el.textContent = String(v);
        });

        const incTerms = kwIn.value
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean);
        const excTerms = exIn.value
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean);
        const isRegex = useRegexEl.checked;

        const filtered = tagged.filter((row) => {
          if (activeLevel !== "ALL" && row.lv !== activeLevel) return false;
          if (incTerms.length && !matchesTerm(row.line, incTerms, isRegex))
            return false;
          if (excTerms.length && matchesTerm(row.line, excTerms, isRegex))
            return false;
          return true;
        });

        lastFilteredText = filtered
          .map((x) => `[L${x.idx}] ${x.line}`)
          .join("\n");
        if (!filtered.length) {
          outFilter.innerHTML = `<span class="badge">조건에 일치하는 로그 줄이 없습니다.</span>`;
        } else {
          outFilter.innerHTML = filtered
            .slice(0, 1000)
            .map((x) => {
              const cls =
                x.lv === "ERROR"
                  ? "lv-error"
                  : x.lv === "WARN"
                    ? "lv-warn"
                    : x.lv === "INFO"
                      ? "lv-info"
                      : "";
              return `<span class="log-line ${cls}">[L${x.idx}] ${App.escapeHtml(x.line)}</span>`;
            })
            .join("");
        }

        // Top Errors grouping
        const topGroups = groupTopErrors(lines);
        if (!topGroups.length) {
          outTop.innerHTML = `<div class="todo-empty">감지된 ERROR/WARN 중복 그룹이 없습니다.</div>`;
        } else {
          outTop.innerHTML = topGroups
            .slice(0, 30)
            .map(
              (g, idx) => `
            <div class="top-err-card">
              <div style="display:flex;flex-direction:column;gap:4px;min-width:0;flex:1;">
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                  <span class="badge ${g.level === "ERROR" ? "badge-danger" : "badge-warn"}">${g.level} × ${g.count}</span>
                  <span class="badge">최초 L${g.firstLine}</span>
                </div>
                <code>${App.escapeHtml(g.sample)}</code>
              </div>
              <button type="button" class="btn btn-sm btn-bridge" data-top-ai="${idx}">AI 분석</button>
            </div>
          `,
            )
            .join("");
          outTop.querySelectorAll("[data-top-ai]").forEach((btn) => {
            btn.onclick = () => {
              const g = topGroups[Number(btn.dataset.topAi)];
              if (!g) return;
              UI.sendToTool("ai", {
                role: "error",
                prompt: `다음 로그 에러가 ${g.count}회 반복 발생했습니다. 근본 원인과 우선 확인해야 할 체크리스트, 수정 코드 예시를 알려주세요:\n\n${g.sample}`,
                toast: "선택한 에러를 AI 어시스턴트로 전달했습니다.",
              });
            };
          });
        }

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

        // Timeline extraction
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

        // Error KB matching cards with delete support
        const kb = loadKb();
        outKb.innerHTML = kb
          .map((entry, idx) => {
            let hitCount = 0;
            let errFlag = false;
            try {
              const re = new RegExp(entry.pattern, "i");
              hitCount = lines.filter((l) => re.test(l)).length;
            } catch (_e) {
              errFlag = true;
            }
            return `
            <div class="api-history-row" style="flex-direction:column;align-items:stretch;gap:6px;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                  <span class="badge ${errFlag ? "badge-danger" : hitCount > 0 ? "badge-danger" : ""}">${errFlag ? "패턴 오류" : hitCount > 0 ? `감지 ${hitCount}건` : "미감지"}</span>
                  <strong>${App.escapeHtml(entry.title)}</strong>
                  <code>${App.escapeHtml(entry.pattern)}</code>
                </div>
                <button type="button" class="btn btn-sm btn-icon btn-ghost" data-kb-del="${idx}" title="삭제">${Icons.svg("trash", "svg-ic-sm")}</button>
              </div>
              <div style="font-size:0.8rem;color:var(--text-2);">→ ${App.escapeHtml(entry.solution)}</div>
            </div>
          `;
          })
          .join("");
        outKb.querySelectorAll("[data-kb-del]").forEach((btn) => {
          btn.onclick = () => {
            const idx = Number(btn.dataset.kbDel);
            const next = loadKb();
            next.splice(idx, 1);
            s.setJson(K.errorKb, next);
            analyze();
            UI.showToast("KB 항목을 삭제했습니다.", "info");
          };
        });
      };

      root.querySelector("#btn-log-run").onclick = analyze;
      root.querySelector("#btn-log-sample").onclick = () => {
        logIn.value = SAMPLE_LOG;
        kwIn.value = "";
        exIn.value = "";
        activeLevel = "ALL";
        root
          .querySelectorAll("[data-lv]")
          .forEach((c) =>
            c.classList.toggle("is-active", c.dataset.lv === "ALL"),
          );
        analyze();
        UI.showToast("실전 샘플 로그를 불러왔습니다.", "success");
      };
      root.querySelector("#btn-log-clear").onclick = () => {
        logIn.value = "";
        analyze();
      };
      [logIn, kwIn, exIn, patIn].forEach((el) =>
        el.addEventListener("input", App.debounce(analyze, 200)),
      );
      useRegexEl.onchange = analyze;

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

      root.querySelector("#btn-kb-export").onclick = () => {
        App.downloadFile(
          "error-kb.json",
          JSON.stringify(loadKb(), null, 2),
          "application/json",
        );
        UI.showToast("에러 KB를 JSON으로 내보냈습니다.", "success");
      };

      root.querySelector("#btn-log-to-rx").onclick = () => {
        const text = lastFilteredText || logIn.value;
        if (!text.trim()) {
          UI.showToast("전달할 로그가 비어 있습니다.", "warn");
          return;
        }
        UI.sendToTool("devToolkit", {
          tab: "regex",
          pattern: "\\b(ERROR|WARN|Exception)\\b.*",
          content: text.slice(0, 6000),
          toast: "로그를 정규식 랩으로 전달했습니다.",
        });
      };

      root.querySelector("#btn-log-to-ai").onclick = () => {
        const text = lastFilteredText || logIn.value;
        if (!text.trim()) {
          UI.showToast("분석할 로그가 비어 있습니다.", "warn");
          return;
        }
        UI.sendToTool("ai", {
          role: "error",
          prompt: `다음 서버/애플리케이션 로그에서 핵심 장애 원인, 우선순위별 조치 방법, 재발 방지 대책을 정리해 주세요:\n\n${text.slice(0, 5000)}`,
          toast: "필터된 로그를 AI 어시스턴트로 전달했습니다.",
        });
      };

      root.querySelector("#btn-log-copy").onclick = async () => {
        const map = {
          filter: lastFilteredText,
          top: outTop.textContent,
          pattern: outPattern.textContent,
          timeline: outTimeline.textContent,
          kb: JSON.stringify(loadKb(), null, 2),
        };
        await App.copyText(map[activeTab] || "");
        UI.showToast("현재 탭 결과를 복사했습니다.", "success");
      };

      analyze();

      if (window.GoodEtcContextMenu && !root._logCtxWired) {
        root._logCtxWired = true;
        window.GoodEtcContextMenu.register({
          id: "log-line-menu",
          priority: 75,
          selector: "#log-out-filter .log-line, #log-out-top .top-err-card",
          build({ matchedEl }) {
            const rawLine = String(matchedEl.textContent || "")
              .replace(/^\[L\d+\]\s*/, "")
              .trim();
            if (!rawLine) return null;
            const snippet = rawLine.slice(0, 60);
            return {
              anchor: matchedEl,
              items: [
                {
                  icon: "copy",
                  label: "이 로그 줄 복사",
                  run: async () => {
                    await App.copyText(rawLine);
                    UI.showToast("로그 줄을 복사했습니다.", "success");
                  },
                },
                {
                  icon: "bot",
                  label: "AI 원인 분석 요청",
                  magic: true,
                  run: () =>
                    UI.sendToTool("ai", {
                      role: "error",
                      prompt: `다음 로그 라인의 원인과 조치 방법을 알려주세요:\n\n${rawLine}`,
                      toast: "로그 라인을 AI 어시스턴트로 전달했습니다.",
                    }),
                },
                {
                  icon: "regex",
                  label: "정규식 랩에서 테스트",
                  run: () =>
                    UI.sendToTool("devToolkit", {
                      tab: "regex",
                      content: rawLine,
                      toast: "로그 라인을 정규식 랩으로 전달했습니다.",
                    }),
                },
                { type: "separator" },
                {
                  icon: "x",
                  label: "제외 필터에 키워드 추가",
                  run: () => {
                    const token =
                      rawLine.match(/\b[A-Za-z_][A-Za-z0-9_.-]{3,}\b/)?.[0] ||
                      snippet.slice(0, 20);
                    const cur = exIn.value.trim();
                    exIn.value = cur ? `${cur}, ${token}` : token;
                    analyze();
                    UI.showToast(`제외 필터에 '${token}' 추가`, "info");
                  },
                },
                {
                  icon: "bookmark",
                  label: "에러 KB 패턴에 채우기",
                  run: () => {
                    root.querySelector('[data-ltab="kb"]')?.click();
                    const kbPat = root.querySelector("#kb-pattern");
                    if (kbPat) {
                      kbPat.value = snippet.replace(
                        /[.*+?^${}()|[\]\\]/g,
                        "\\$&",
                      );
                      kbPat.focus();
                      UI.flashElement(kbPat);
                    }
                    UI.showToast("에러 KB 패턴란에 채웠습니다.", "info");
                  },
                },
              ],
            };
          },
        });
      }
    },
  });

  window.GoodEtcLogWorkbench = {
    detectLogLevel,
    normalizeErrorSignature,
    groupTopErrors,
  };
})();
