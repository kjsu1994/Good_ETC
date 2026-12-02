/* =========================================================================
   Good ETC Studio OS — WPF Developer Workbench (5-Tab Suite)
   1) Binding Log Analyzer      (wpf_binding_input_v1)
   2) XAML Resource Analyzer    (wpf_resource_input_v1)
   3) Grid Layout & DPI Calc    (wpf_layout_*_v1)
   4) MVVM Snippet Generator    (wpf_snippet_*_v1)
   5) WPF Project XAML/CS Audit (wpf_project_input_v1)
   ========================================================================= */
(function () {
  "use strict";

  const App = window.GoodEtcApp;
  const Icons = window.GoodEtcIcons;
  const UI = window.GoodEtcUI;

  function analyzeBindingLog(raw) {
    const lines = String(raw || "")
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .filter((l) => l.trim());
    const entries = [];
    const seen = new Map();

    for (const line of lines) {
      if (!/BindingExpression|System\.Windows\.Data/i.test(line)) continue;
      const code =
        (line.match(/Data (Error|Warning):\s*(\d+)/i) || [])[2] || "-";
      const sev = /Error:/i.test(line) ? "ERROR" : "WARN";
      const path =
        (
          line.match(
            /path error:\s*'([^']+)'|BindingExpression:Path=([^; ]+)/i,
          ) || []
        )
          .slice(1)
          .find(Boolean) || "(경로 미상)";
      const target =
        (line.match(/target element is '([^']+)'|DataItem='([^']+)'/i) || [])
          .slice(1)
          .find(Boolean) || "-";
      const prop =
        (line.match(/target property is '([^']+)'/i) || [])[1] || "-";
      const key = `${sev}|${code}|${path}|${target}|${prop}`;
      seen.set(key, (seen.get(key) || 0) + 1);
      if (seen.get(key) === 1) {
        let hint = "DataContext 및 속성명 오타/대소문자를 확인하세요.";
        if (code === "40")
          hint =
            "ViewModel에 해당 public 속성이 없거나 DataContext가 예상 타입과 다릅니다.";
        else if (code === "4")
          hint =
            "RelativeSource/ElementName 대상 요소를 Visual Tree에서 찾지 못했습니다.";
        else if (code === "5" || code === "6")
          hint = "값 변환(Converter) 또는 타입 불일치 오류입니다.";
        else if (code === "17")
          hint = "TargetNullValue 또는 FallbackValue 지정을 검토하세요.";
        entries.push({ sev, code, path, target, prop, hint, key });
      }
    }

    const errors = entries.filter((e) => e.sev === "ERROR").length;
    const warns = entries.filter((e) => e.sev === "WARN").length;
    const text = entries.length
      ? entries
          .map(
            (e, idx) =>
              `${idx + 1}. [${e.sev} #${e.code}] (x${seen.get(e.key)}) Path=${e.path}\n   Target: ${e.target} -> ${e.prop}\n   권장 조치: ${e.hint}`,
          )
          .join("\n\n")
      : "System.Windows.Data BindingExpression 오류가 발견되지 않았습니다.";
    return { total: entries.length, errors, warns, text };
  }

  function analyzeXamlResources(raw) {
    const src = String(raw || "");
    const declared = new Set();
    const staticRefs = [];
    const dynamicRefs = [];

    for (const m of src.matchAll(/x:Key\s*=\s*"([^"]+)"/g)) declared.add(m[1]);
    for (const m of src.matchAll(/\{StaticResource\s+([^}\s,]+)/g))
      staticRefs.push(m[1]);
    for (const m of src.matchAll(/\{DynamicResource\s+([^}\s,]+)/g))
      dynamicRefs.push(m[1]);

    const allUsed = new Set([...staticRefs, ...dynamicRefs]);
    const missing = [...allUsed].filter((k) => !declared.has(k));
    const unused = [...declared].filter((k) => !allUsed.has(k));

    const lines = [
      `선언된 x:Key 리소스: ${declared.size}개`,
      `StaticResource 참조: ${staticRefs.length}건 | DynamicResource 참조: ${dynamicRefs.length}건`,
      "",
      missing.length
        ? `[미선언/외부 참조 의심 (${missing.length})]\n- ${missing.join("\n- ")}`
        : "[미선언 참조 없음]",
      "",
      unused.length
        ? `[현재 파일 미사용 x:Key (${unused.length})]\n- ${unused.join("\n- ")}`
        : "[미사용 x:Key 없음]",
    ];
    return {
      declared: declared.size,
      missing: missing.length,
      unused: unused.length,
      text: lines.join("\n"),
    };
  }

  function calcGridTrack(spec, total, autoEst) {
    const tokens = String(spec || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    let fixedSum = 0;
    let starTotal = 0;
    const items = tokens.map((t) => {
      if (/^auto$/i.test(t)) {
        fixedSum += autoEst;
        return { raw: t, kind: "auto", val: autoEst };
      }
      if (t.endsWith("*")) {
        const w = parseFloat(t.slice(0, -1)) || 1;
        starTotal += w;
        return { raw: t, kind: "star", weight: w };
      }
      const px = parseFloat(t) || 0;
      fixedSum += px;
      return { raw: t, kind: "px", val: px };
    });
    const remain = Math.max(0, total - fixedSum);
    return items.map((it, idx) => {
      const dip =
        it.kind === "star"
          ? starTotal > 0
            ? (remain * it.weight) / starTotal
            : 0
          : it.val;
      return { idx, raw: it.raw, dip };
    });
  }

  function generateMvvmSnippet(className, style, propsRaw, cmdsRaw) {
    const cls = String(className || "MainViewModel").trim() || "MainViewModel";
    const props = String(propsRaw || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const parts = l.split(/[:\s]+/).filter(Boolean);
        return {
          type: parts.length >= 2 ? parts[0] : "string",
          name: parts.length >= 2 ? parts[1] : parts[0],
        };
      });
    const cmds = String(cmdsRaw || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (style === "toolkit") {
      const propCode = props
        .map((p) => {
          const field = `_${p.name.charAt(0).toLowerCase()}${p.name.slice(1)}`;
          return `    [ObservableProperty]\n    private ${p.type} ${field};`;
        })
        .join("\n\n");
      const cmdCode = cmds
        .map(
          (c) =>
            `    [RelayCommand]\n    private void ${c}()\n    {\n        // TODO: ${c} 구현\n    }`,
        )
        .join("\n\n");
      return `using CommunityToolkit.Mvvm.ComponentModel;\nusing CommunityToolkit.Mvvm.Input;\n\npublic partial class ${cls} : ObservableObject\n{\n${propCode}${propCode && cmdCode ? "\n\n" : ""}${cmdCode}\n}`;
    }

    const propCode = props
      .map((p) => {
        const field = `_${p.name.charAt(0).toLowerCase()}${p.name.slice(1)}`;
        return `    private ${p.type} ${field};\n    public ${p.type} ${p.name}\n    {\n        get => ${field};\n        set { if (!Equals(${field}, value)) { ${field} = value; OnPropertyChanged(); } }\n    }`;
      })
      .join("\n\n");
    const cmdCode = cmds
      .map(
        (c) =>
          `    public ICommand ${c}Command { get; }\n    private void Execute${c}()\n    {\n        // TODO: ${c} 구현\n    }`,
      )
      .join("\n\n");
    return `using System.ComponentModel;\nusing System.Runtime.CompilerServices;\nusing System.Windows.Input;\n\npublic class ${cls} : INotifyPropertyChanged\n{\n    public event PropertyChangedEventHandler? PropertyChanged;\n    protected void OnPropertyChanged([CallerMemberName] string? name = null)\n        => PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(name));\n\n${propCode}${propCode && cmdCode ? "\n\n" : ""}${cmdCode}\n}`;
  }

  function auditWpfProject(raw) {
    const src = String(raw || "");
    const checks = [
      {
        re: /async\s+void\s+(?!On|.*_Click|.*_Loaded)/g,
        sev: "HIGH",
        msg: "이벤트 핸들러 외 async void 사용 감지 — 예외 전파 불가로 크래시 위험 (async Task 권장).",
      },
      {
        re: /\.Result\b|\.Wait\(\)/g,
        sev: "HIGH",
        msg: "UI 스레드에서 .Result / .Wait() 동기 차단 감지 — 데드락 위험 (await 사용 권장).",
      },
      {
        re: /Dispatcher\.Invoke\(/g,
        sev: "MED",
        msg: "동기 Dispatcher.Invoke 사용 — 데드락 방지를 위해 Dispatcher.InvokeAsync 검토.",
      },
      {
        re: /<ListBox(?![^>]*VirtualizingPanel)|<ListView(?![^>]*VirtualizingPanel)/g,
        sev: "MED",
        msg: "대량 데이터 바인딩 시 VirtualizingPanel.IsVirtualizing='True' 및 Recycling 모드 확인.",
      },
      {
        re: /ScrollViewer[^>]*>[\s\S]{0,160}<(?:ListBox|ListView|DataGrid)/g,
        sev: "HIGH",
        msg: "ScrollViewer 내부에 ListBox/DataGrid 중첩 — UI 가상화가 깨져 성능 저하 발생.",
      },
      {
        re: /new\s+BitmapImage\(/g,
        sev: "LOW",
        msg: "BitmapImage 생성 시 CacheOption=OnLoad 및 Freeze() 호출로 메모리 누수 방지 권장.",
      },
    ];
    const findings = [];
    for (const c of checks) {
      const m = src.match(c.re);
      if (m && m.length) {
        findings.push(`[${c.sev}] (${m.length}건) ${c.msg}`);
      }
    }
    return {
      count: findings.length,
      text: findings.length
        ? findings.join("\n\n")
        : "주요 WPF 안티패턴(데드락·가상화 해제·async void 등)이 감지되지 않았습니다.",
    };
  }

  UI.registerTool({
    id: "wpf",
    title: "WPF 워크벤치",
    shortTitle: "WPF 도구",
    subtitle:
      "Binding 로그 분석 · XAML 리소스 점검 · Grid/DPI 계산 · MVVM 코드 생성 · 프로젝트 감사",
    group: "analysis",
    icon: "layers",
    keywords: ["wpf", "xaml", "mvvm", "binding", "dpi", "c#"],
    mount(root, { buildToolHeader, wireToolHeader }) {
      const s = App.storage;
      const K = App.STORAGE_KEYS;

      root.innerHTML = `
        ${buildToolHeader(this, {
          helpHtml:
            "<div>5개 WPF 전용 도구를 탭으로 전환하며 사용할 수 있으며 모든 입력값은 자동 저장됩니다.</div>",
        })}
        <div class="pill-tabs" id="wpf-tabs">
          <button type="button" class="pill-tab is-active" data-wpf-tab="binding">1. Binding 로그</button>
          <button type="button" class="pill-tab" data-wpf-tab="resource">2. XAML 리소스</button>
          <button type="button" class="pill-tab" data-wpf-tab="layout">3. Grid · DPI 계산</button>
          <button type="button" class="pill-tab" data-wpf-tab="mvvm">4. MVVM 생성기</button>
          <button type="button" class="pill-tab" data-wpf-tab="project">5. 프로젝트 감사</button>
        </div>

        <!-- Tab 1: Binding -->
        <div class="split-pane" data-wpf-pane="binding">
          <div class="pane-box">
            <div class="pane-head">
              <strong>Visual Studio Output 로그 입력</strong>
              <button type="button" class="btn btn-sm btn-primary" id="btn-wpf-bind-run">분석 실행</button>
            </div>
            <textarea id="wpf-bind-in" class="field is-mono" style="flex:1;min-height:260px;" placeholder="System.Windows.Data Error: 40 : BindingExpression path error: 'UserName' property not found...">${App.escapeHtml(s.get(K.wpfBindingInput, ""))}</textarea>
          </div>
          <div class="pane-box">
            <div class="pane-head">
              <strong>바인딩 진단 결과</strong>
              <div style="display:flex;gap:6px;">
                <span id="wpf-bind-stats" class="badge">대기</span>
                <button type="button" class="btn btn-sm" id="btn-wpf-bind-copy">${Icons.svg("copy", "svg-ic-sm")} 복사</button>
              </div>
            </div>
            <pre id="wpf-bind-out" class="code-output"></pre>
          </div>
        </div>

        <!-- Tab 2: Resource -->
        <div class="split-pane hidden" data-wpf-pane="resource">
          <div class="pane-box">
            <div class="pane-head">
              <strong>XAML 코드 입력</strong>
              <button type="button" class="btn btn-sm btn-primary" id="btn-wpf-res-run">리소스 점검</button>
            </div>
            <textarea id="wpf-res-in" class="field is-mono" style="flex:1;min-height:260px;" placeholder="<ResourceDictionary>...">${App.escapeHtml(s.get(K.wpfResourceInput, ""))}</textarea>
          </div>
          <div class="pane-box">
            <div class="pane-head">
              <strong>리소스 참조 분석</strong>
              <div style="display:flex;gap:6px;">
                <span id="wpf-res-stats" class="badge">대기</span>
                <button type="button" class="btn btn-sm" id="btn-wpf-res-copy">${Icons.svg("copy", "svg-ic-sm")} 복사</button>
              </div>
            </div>
            <pre id="wpf-res-out" class="code-output"></pre>
          </div>
        </div>

        <!-- Tab 3: Layout & DPI -->
        <div class="split-pane hidden" data-wpf-pane="layout">
          <div class="pane-box">
            <div class="pane-head">
              <strong>Grid 트랙 · DPI 설정</strong>
              <button type="button" class="btn btn-sm btn-primary" id="btn-wpf-lay-run">계산 실행</button>
            </div>
            <div class="form-grid-2">
              <div><label class="setting-label"><span>컨테이너 너비 (DIP)</span></label><input id="wpf-lay-w" type="number" class="field" value="${App.escapeHtml(s.get(K.wpfLayoutWidth, "1280"))}" /></div>
              <div><label class="setting-label"><span>컨테이너 높이 (DIP)</span></label><input id="wpf-lay-h" type="number" class="field" value="${App.escapeHtml(s.get(K.wpfLayoutHeight, "720"))}" /></div>
              <div><label class="setting-label"><span>Auto 추정 크기 (DIP)</span></label><input id="wpf-lay-auto" type="number" class="field" value="${App.escapeHtml(s.get(K.wpfLayoutAuto, "120"))}" /></div>
              <div><label class="setting-label"><span>대상 DPI (96=100%, 144=150%)</span></label><input id="wpf-lay-dpi" type="number" class="field" value="${App.escapeHtml(s.get(K.wpfLayoutDpi, "144"))}" /></div>
            </div>
            <label class="setting-label"><span>ColumnDefinitions (쉼표 구분)</span></label>
            <input id="wpf-lay-cols" class="field is-mono" value="${App.escapeHtml(s.get(K.wpfLayoutColumns, "240, Auto, *, 2*"))}" />
            <label class="setting-label"><span>RowDefinitions (쉼표 구분)</span></label>
            <input id="wpf-lay-rows" class="field is-mono" value="${App.escapeHtml(s.get(K.wpfLayoutRows, "56, *, 32"))}" />
          </div>
          <div class="pane-box">
            <div class="pane-head">
              <strong>DIP · 물리 픽셀 계산 결과</strong>
              <button type="button" class="btn btn-sm" id="btn-wpf-lay-copy">${Icons.svg("copy", "svg-ic-sm")} 복사</button>
            </div>
            <pre id="wpf-lay-out" class="code-output"></pre>
          </div>
        </div>

        <!-- Tab 4: MVVM -->
        <div class="split-pane hidden" data-wpf-pane="mvvm">
          <div class="pane-box">
            <div class="pane-head">
              <strong>ViewModel 스펙</strong>
              <button type="button" class="btn btn-sm btn-primary" id="btn-wpf-mvvm-run">코드 생성</button>
            </div>
            <div class="form-grid-2">
              <input id="wpf-sn-cls" class="field is-mono" value="${App.escapeHtml(s.get(K.wpfSnippetClass, "MainViewModel"))}" placeholder="클래스명" />
              <select id="wpf-sn-style" class="field">
                <option value="toolkit" ${s.get(K.wpfSnippetStyle, "toolkit") === "toolkit" ? "selected" : ""}>CommunityToolkit.Mvvm</option>
                <option value="classic" ${s.get(K.wpfSnippetStyle, "") === "classic" ? "selected" : ""}>Classic INotifyPropertyChanged</option>
              </select>
            </div>
            <label class="setting-label"><span>속성 목록 (타입 이름, 한 줄에 하나)</span></label>
            <textarea id="wpf-sn-props" class="field is-mono" style="min-height:110px;">${App.escapeHtml(s.get(K.wpfSnippetProperties, "string Title\nbool IsBusy\nint SelectedIndex"))}</textarea>
            <label class="setting-label"><span>커맨드 목록 (메서드명, 한 줄에 하나)</span></label>
            <textarea id="wpf-sn-cmds" class="field is-mono" style="min-height:90px;">${App.escapeHtml(s.get(K.wpfSnippetCommands, "Load\nSave\nReset"))}</textarea>
          </div>
          <div class="pane-box">
            <div class="pane-head">
              <strong>생성된 C# ViewModel</strong>
              <div style="display:flex;gap:6px;">
                <button type="button" class="btn btn-sm" id="btn-wpf-mvvm-copy">${Icons.svg("copy", "svg-ic-sm")} 복사</button>
                <button type="button" class="btn btn-sm" id="btn-wpf-mvvm-dl">${Icons.svg("download", "svg-ic-sm")} .cs 저장</button>
              </div>
            </div>
            <pre id="wpf-sn-out" class="code-output"></pre>
          </div>
        </div>

        <!-- Tab 5: Project Audit -->
        <div class="split-pane hidden" data-wpf-pane="project">
          <div class="pane-box">
            <div class="pane-head">
              <strong>XAML / C# 코드 붙여넣기</strong>
              <button type="button" class="btn btn-sm btn-primary" id="btn-wpf-prj-run">정적 감사</button>
            </div>
            <textarea id="wpf-prj-in" class="field is-mono" style="flex:1;min-height:260px;" placeholder="검사할 XAML 또는 C# 코드를 붙여넣으세요.">${App.escapeHtml(s.get(K.wpfProjectInput, ""))}</textarea>
          </div>
          <div class="pane-box">
            <div class="pane-head">
              <strong>성능 · 데드락 감사 리포트</strong>
              <button type="button" class="btn btn-sm" id="btn-wpf-prj-copy">${Icons.svg("copy", "svg-ic-sm")} 복사</button>
            </div>
            <pre id="wpf-prj-out" class="code-output"></pre>
          </div>
        </div>
      `;
      wireToolHeader(root);

      root.querySelectorAll("[data-wpf-tab]").forEach((btn) => {
        btn.onclick = () => {
          const target = btn.dataset.wpfTab;
          root
            .querySelectorAll("[data-wpf-tab]")
            .forEach((b) => b.classList.toggle("is-active", b === btn));
          root
            .querySelectorAll("[data-wpf-pane]")
            .forEach((p) =>
              p.classList.toggle("hidden", p.dataset.wpfPane !== target),
            );
        };
      });

      const runBind = () => {
        const val = root.querySelector("#wpf-bind-in").value;
        s.set(K.wpfBindingInput, val);
        const r = analyzeBindingLog(val);
        root.querySelector("#wpf-bind-out").textContent = r.text;
        root.querySelector("#wpf-bind-stats").textContent =
          `에러 ${r.errors} · 경고 ${r.warns}`;
      };
      const runRes = () => {
        const val = root.querySelector("#wpf-res-in").value;
        s.set(K.wpfResourceInput, val);
        const r = analyzeXamlResources(val);
        root.querySelector("#wpf-res-out").textContent = r.text;
        root.querySelector("#wpf-res-stats").textContent =
          `선언 ${r.declared} · 미선언 ${r.missing}`;
      };
      const runLay = () => {
        const w = Number(root.querySelector("#wpf-lay-w").value) || 1280;
        const h = Number(root.querySelector("#wpf-lay-h").value) || 720;
        const auto = Number(root.querySelector("#wpf-lay-auto").value) || 120;
        const dpi = Number(root.querySelector("#wpf-lay-dpi").value) || 96;
        const colsRaw = root.querySelector("#wpf-lay-cols").value;
        const rowsRaw = root.querySelector("#wpf-lay-rows").value;
        s.set(K.wpfLayoutWidth, w);
        s.set(K.wpfLayoutHeight, h);
        s.set(K.wpfLayoutAuto, auto);
        s.set(K.wpfLayoutDpi, dpi);
        s.set(K.wpfLayoutColumns, colsRaw);
        s.set(K.wpfLayoutRows, rowsRaw);
        const scale = dpi / 96;
        const cols = calcGridTrack(colsRaw, w, auto);
        const rows = calcGridTrack(rowsRaw, h, auto);
        const out = [
          `배율: ${(scale * 100).toFixed(0)}% (DPI ${dpi}, 1 DIP = ${scale.toFixed(2)} px)`,
          `전체 물리 픽셀: ${Math.round(w * scale)} x ${Math.round(h * scale)} px`,
          "",
          "[Columns]",
          ...cols.map(
            (c) =>
              `  Col ${c.idx} (${c.raw.padEnd(5)}): ${c.dip.toFixed(1)} DIP  →  ${Math.round(c.dip * scale)} px`,
          ),
          "",
          "[Rows]",
          ...rows.map(
            (r) =>
              `  Row ${r.idx} (${r.raw.padEnd(5)}): ${r.dip.toFixed(1)} DIP  →  ${Math.round(r.dip * scale)} px`,
          ),
        ].join("\n");
        root.querySelector("#wpf-lay-out").textContent = out;
      };
      const runMvvm = () => {
        const cls = root.querySelector("#wpf-sn-cls").value;
        const style = root.querySelector("#wpf-sn-style").value;
        const props = root.querySelector("#wpf-sn-props").value;
        const cmds = root.querySelector("#wpf-sn-cmds").value;
        s.set(K.wpfSnippetClass, cls);
        s.set(K.wpfSnippetStyle, style);
        s.set(K.wpfSnippetProperties, props);
        s.set(K.wpfSnippetCommands, cmds);
        root.querySelector("#wpf-sn-out").textContent = generateMvvmSnippet(
          cls,
          style,
          props,
          cmds,
        );
      };
      const runPrj = () => {
        const val = root.querySelector("#wpf-prj-in").value;
        s.set(K.wpfProjectInput, val);
        root.querySelector("#wpf-prj-out").textContent =
          auditWpfProject(val).text;
      };

      root.querySelector("#btn-wpf-bind-run").onclick = runBind;
      root.querySelector("#btn-wpf-res-run").onclick = runRes;
      root.querySelector("#btn-wpf-lay-run").onclick = runLay;
      root.querySelector("#btn-wpf-mvvm-run").onclick = runMvvm;
      root.querySelector("#btn-wpf-prj-run").onclick = runPrj;

      const copyOut = (sel) => async () => {
        await App.copyText(root.querySelector(sel).textContent);
        UI.showToast("결과를 복사했습니다.", "success");
      };
      root.querySelector("#btn-wpf-bind-copy").onclick =
        copyOut("#wpf-bind-out");
      root.querySelector("#btn-wpf-res-copy").onclick = copyOut("#wpf-res-out");
      root.querySelector("#btn-wpf-lay-copy").onclick = copyOut("#wpf-lay-out");
      root.querySelector("#btn-wpf-mvvm-copy").onclick = copyOut("#wpf-sn-out");
      root.querySelector("#btn-wpf-prj-copy").onclick = copyOut("#wpf-prj-out");
      root.querySelector("#btn-wpf-mvvm-dl").onclick = () => {
        const cls =
          root.querySelector("#wpf-sn-cls").value.trim() || "ViewModel";
        App.downloadFile(
          `${cls}.cs`,
          root.querySelector("#wpf-sn-out").textContent,
        );
      };

      runLay();
      runMvvm();
    },
  });
})();
