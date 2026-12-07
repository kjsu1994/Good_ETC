/* =========================================================================
   Good ETC Studio OS — WPF Developer Studio (v4 · 5-Tab Suite)
   Preserves all wpf_*_v1 storage keys.
   Upgrades: Per-tab realistic sample loaders, Visual DPI Scale Ruler +
   instant copyable <Grid> XAML generator, AsyncRelayCommand &
   ObservableCollection support in MVVM, and 1-click AI Code Fix bridge.
   ========================================================================= */
(function () {
  "use strict";

  const App = window.GoodEtcApp;
  const Icons = window.GoodEtcIcons;
  const UI = window.GoodEtcUI;

  const SAMPLES = {
    binding: `System.Windows.Data Error: 40 : BindingExpression path error: 'UserName' property not found on 'object' ''MainViewModel' (HashCode=184210)'. BindingExpression:Path=UserName; DataItem='MainViewModel'; target element is 'TextBlock' (Name='TitleText'); target property is 'Text' (type 'String')
System.Windows.Data Error: 4 : Cannot find source for binding with reference 'RelativeSource FindAncestor, AncestorType='System.Windows.Window', AncestorLevel='1''. BindingExpression:Path=DataContext.SaveCommand; DataItem=null; target element is 'Button' (Name='SaveBtn'); target property is 'Command' (type 'ICommand')
System.Windows.Data Warning: 17 : Cannot get 'SelectedOrder' value (type 'OrderDto') from '' (type 'OrderViewModel').`,
    resource: `<ResourceDictionary xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml">
  <SolidColorBrush x:Key="PrimaryBrush" Color="#2563EB" />
  <SolidColorBrush x:Key="UnusedLegacyBrush" Color="#94A3B8" />
  <Style x:Key="PrimaryButton" TargetType="Button">
    <Setter Property="Background" Value="{StaticResource PrimaryBrush}" />
    <Setter Property="BorderBrush" Value="{DynamicResource AccentBorderBrush}" />
  </Style>
</ResourceDictionary>`,
    project: `public async void LoadOrders()
{
    var list = _service.FetchOrdersAsync().Result;
    Dispatcher.Invoke(() => Items = list);
    var img = new BitmapImage(new Uri("pack://application:,,,/logo.png"));
}
<!-- MainView.xaml -->
<ScrollViewer>
  <ListBox ItemsSource="{Binding Orders}" />
</ScrollViewer>`,
  };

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
        return { raw: "Auto", kind: "auto", val: autoEst };
      }
      if (t.endsWith("*")) {
        const w = parseFloat(t.slice(0, -1)) || 1;
        starTotal += w;
        return { raw: t, kind: "star", weight: w };
      }
      const px = parseFloat(t) || 0;
      fixedSum += px;
      return { raw: String(px), kind: "px", val: px };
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

  function generateGridXaml(colsRaw, rowsRaw) {
    const cols = String(colsRaw || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const rows = String(rowsRaw || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const colLines = cols.map((c) => `    <ColumnDefinition Width="${c}" />`);
    const rowLines = rows.map((r) => `    <RowDefinition Height="${r}" />`);
    return [
      "<Grid>",
      "  <Grid.ColumnDefinitions>",
      ...colLines,
      "  </Grid.ColumnDefinitions>",
      "  <Grid.RowDefinitions>",
      ...rowLines,
      "  </Grid.RowDefinitions>",
      "</Grid>",
    ].join("\n");
  }

  function generateMvvmSnippet(className, style, propsRaw, cmdsRaw) {
    const cls = String(className || "MainViewModel").trim() || "MainViewModel";
    const props = String(propsRaw || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const parts = l.split(/\s+/).filter(Boolean);
        return {
          type: parts.length >= 2 ? parts.slice(0, -1).join(" ") : "string",
          name: parts.length >= 2 ? parts[parts.length - 1] : parts[0],
        };
      });
    const cmds = String(cmdsRaw || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const isAsync = /^async\s+/i.test(l);
        const name = l.replace(/^async\s+/i, "").trim();
        return { isAsync, name };
      });

    const needsCollections = props.some((p) =>
      /ObservableCollection/i.test(p.type),
    );
    const needsTasks = cmds.some((c) => c.isAsync);

    if (style === "toolkit") {
      const usings = [
        ...(needsCollections ? ["using System.Collections.ObjectModel;"] : []),
        ...(needsTasks ? ["using System.Threading.Tasks;"] : []),
        "using CommunityToolkit.Mvvm.ComponentModel;",
        "using CommunityToolkit.Mvvm.Input;",
      ];
      const propCode = props
        .map((p) => {
          if (/^ObservableCollection</i.test(p.type)) {
            return `    public ${p.type} ${p.name} { get; } = new();`;
          }
          const field = `_${p.name.charAt(0).toLowerCase()}${p.name.slice(1)}`;
          return `    [ObservableProperty]\n    private ${p.type} ${field};`;
        })
        .join("\n\n");
      const cmdCode = cmds
        .map((c) =>
          c.isAsync
            ? `    [RelayCommand]\n    private async Task ${c.name}Async()\n    {\n        // TODO: ${c.name} 비동기 구현\n        await Task.CompletedTask;\n    }`
            : `    [RelayCommand]\n    private void ${c.name}()\n    {\n        // TODO: ${c.name} 구현\n    }`,
        )
        .join("\n\n");
      return `${usings.join("\n")}\n\npublic partial class ${cls} : ObservableObject\n{\n${propCode}${propCode && cmdCode ? "\n\n" : ""}${cmdCode}\n}`;
    }

    const usings = [
      ...(needsCollections ? ["using System.Collections.ObjectModel;"] : []),
      ...(needsTasks ? ["using System.Threading.Tasks;"] : []),
      "using System.ComponentModel;",
      "using System.Runtime.CompilerServices;",
      "using System.Windows.Input;",
    ];
    const propCode = props
      .map((p) => {
        if (/^ObservableCollection</i.test(p.type)) {
          return `    public ${p.type} ${p.name} { get; } = new();`;
        }
        const field = `_${p.name.charAt(0).toLowerCase()}${p.name.slice(1)}`;
        return `    private ${p.type} ${field};\n    public ${p.type} ${p.name}\n    {\n        get => ${field};\n        set { if (!Equals(${field}, value)) { ${field} = value; OnPropertyChanged(); } }\n    }`;
      })
      .join("\n\n");
    const cmdCode = cmds
      .map((c) =>
        c.isAsync
          ? `    public ICommand ${c.name}Command { get; }\n    private async Task Execute${c.name}Async()\n    {\n        // TODO: ${c.name} 비동기 구현\n        await Task.CompletedTask;\n    }`
          : `    public ICommand ${c.name}Command { get; }\n    private void Execute${c.name}()\n    {\n        // TODO: ${c.name} 구현\n    }`,
      )
      .join("\n\n");
    return `${usings.join("\n")}\n\npublic class ${cls} : INotifyPropertyChanged\n{\n    public event PropertyChangedEventHandler? PropertyChanged;\n    protected void OnPropertyChanged([CallerMemberName] string? name = null)\n        => PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(name));\n\n${propCode}${propCode && cmdCode ? "\n\n" : ""}${cmdCode}\n}`;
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
    title: "WPF 개발 스튜디오",
    shortTitle: "WPF 스튜디오",
    subtitle:
      "Binding 로그 진단 · XAML 리소스 점검 · Grid XAML & DPI 배율 · MVVM 생성 · 정적 감사",
    group: "analysis",
    icon: "layers",
    keywords: ["wpf", "xaml", "mvvm", "binding", "dpi", "c#", "grid"],
    mount(root, { buildToolHeader, wireToolHeader }) {
      const s = App.storage;
      const K = App.STORAGE_KEYS;

      root.innerHTML = `
        ${buildToolHeader(this, {
          helpHtml:
            "<div><strong>WPF 개발 스튜디오</strong>: 5개 WPF 도구를 탭으로 전환하며 모든 입력이 자동 저장됩니다. 각 탭의 <strong>샘플</strong> 버튼으로 예시를 바로 체험하고, Binding/감사 결과는 <strong>AI 수정 요청</strong>으로 바로 넘길 수 있습니다.</div>",
        })}
        <div class="pill-tabs" id="wpf-tabs">
          <button type="button" class="pill-tab is-active" data-wpf-tab="binding">1. Binding 로그</button>
          <button type="button" class="pill-tab" data-wpf-tab="resource">2. XAML 리소스</button>
          <button type="button" class="pill-tab" data-wpf-tab="layout">3. Grid XAML · DPI</button>
          <button type="button" class="pill-tab" data-wpf-tab="mvvm">4. MVVM 생성기</button>
          <button type="button" class="pill-tab" data-wpf-tab="project">5. 프로젝트 감사</button>
        </div>

        <!-- Tab 1: Binding -->
        <div class="split-pane anim-panel" data-wpf-pane="binding">
          <div class="pane-box">
            <div class="pane-head">
              <strong>Visual Studio Output 로그 입력</strong>
              <div style="display:flex;gap:6px;">
                <button type="button" class="btn btn-sm" id="btn-wpf-bind-sample">샘플</button>
                <button type="button" class="btn btn-sm btn-primary" id="btn-wpf-bind-run">분석 실행</button>
              </div>
            </div>
            <textarea id="wpf-bind-in" class="field is-mono" style="flex:1;min-height:260px;" placeholder="System.Windows.Data Error: 40 : BindingExpression path error...">${App.escapeHtml(s.get(K.wpfBindingInput, ""))}</textarea>
          </div>
          <div class="pane-box">
            <div class="pane-head">
              <strong>바인딩 진단 결과</strong>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <span id="wpf-bind-stats" class="badge">대기</span>
                <button type="button" class="btn btn-sm btn-bridge" id="btn-wpf-bind-ai">${Icons.svg("bot", "svg-ic-sm")} AI 수정</button>
                <button type="button" class="btn btn-sm" id="btn-wpf-bind-copy">${Icons.svg("copy", "svg-ic-sm")} 복사</button>
              </div>
            </div>
            <pre id="wpf-bind-out" class="code-output"></pre>
          </div>
        </div>

        <!-- Tab 2: Resource -->
        <div class="split-pane hidden anim-panel" data-wpf-pane="resource">
          <div class="pane-box">
            <div class="pane-head">
              <strong>XAML 코드 입력</strong>
              <div style="display:flex;gap:6px;">
                <button type="button" class="btn btn-sm" id="btn-wpf-res-sample">샘플</button>
                <button type="button" class="btn btn-sm btn-primary" id="btn-wpf-res-run">리소스 점검</button>
              </div>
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

        <!-- Tab 3: Layout & DPI + Instant Grid XAML -->
        <div class="split-pane hidden anim-panel" data-wpf-pane="layout">
          <div class="pane-box">
            <div class="pane-head">
              <strong>Grid 트랙 · DPI 설정</strong>
              <button type="button" class="btn btn-sm btn-primary" id="btn-wpf-lay-run">계산 실행</button>
            </div>
            <div class="dpi-ruler-grid" id="wpf-dpi-cards"></div>
            <div class="form-grid-2">
              <div><label class="setting-label"><span>컨테이너 너비 (DIP)</span></label><input id="wpf-lay-w" type="number" class="field" value="${App.escapeHtml(s.get(K.wpfLayoutWidth, "1280"))}" /></div>
              <div><label class="setting-label"><span>컨테이너 높이 (DIP)</span></label><input id="wpf-lay-h" type="number" class="field" value="${App.escapeHtml(s.get(K.wpfLayoutHeight, "720"))}" /></div>
              <div><label class="setting-label"><span>Auto 추정 크기 (DIP)</span></label><input id="wpf-lay-auto" type="number" class="field" value="${App.escapeHtml(s.get(K.wpfLayoutAuto, "120"))}" /></div>
              <div><label class="setting-label"><span>대상 DPI (96=100%)</span></label><input id="wpf-lay-dpi" type="number" class="field" value="${App.escapeHtml(s.get(K.wpfLayoutDpi, "144"))}" /></div>
            </div>
            <label class="setting-label"><span>ColumnDefinitions (쉼표 구분)</span></label>
            <input id="wpf-lay-cols" class="field is-mono" value="${App.escapeHtml(s.get(K.wpfLayoutColumns, "240, Auto, *, 2*"))}" />
            <label class="setting-label"><span>RowDefinitions (쉼표 구분)</span></label>
            <input id="wpf-lay-rows" class="field is-mono" value="${App.escapeHtml(s.get(K.wpfLayoutRows, "56, *, 32"))}" />
          </div>
          <div class="pane-box">
            <div class="pane-head">
              <strong>DIP · 물리 픽셀 &amp; 생성된 &lt;Grid&gt; XAML</strong>
              <div style="display:flex;gap:6px;">
                <button type="button" class="btn btn-sm btn-bridge" id="btn-wpf-lay-copy-xaml">${Icons.svg("code", "svg-ic-sm")} XAML 복사</button>
                <button type="button" class="btn btn-sm" id="btn-wpf-lay-copy">${Icons.svg("copy", "svg-ic-sm")} 계산 복사</button>
              </div>
            </div>
            <pre id="wpf-lay-out" class="code-output" style="min-height:160px;"></pre>
            <pre id="wpf-lay-xaml" class="code-output" style="min-height:140px;"></pre>
          </div>
        </div>

        <!-- Tab 4: MVVM -->
        <div class="split-pane hidden anim-panel" data-wpf-pane="mvvm">
          <div class="pane-box">
            <div class="pane-head">
              <strong>ViewModel 스펙 (ObservableCollection · async 지원)</strong>
              <button type="button" class="btn btn-sm btn-primary" id="btn-wpf-mvvm-run">코드 생성</button>
            </div>
            <div class="form-grid-2">
              <input id="wpf-sn-cls" class="field is-mono" value="${App.escapeHtml(s.get(K.wpfSnippetClass, "MainViewModel"))}" placeholder="클래스명" />
              <select id="wpf-sn-style" class="field">
                <option value="toolkit" ${s.get(K.wpfSnippetStyle, "toolkit") === "toolkit" ? "selected" : ""}>CommunityToolkit.Mvvm</option>
                <option value="classic" ${s.get(K.wpfSnippetStyle, "") === "classic" ? "selected" : ""}>Classic INotifyPropertyChanged</option>
              </select>
            </div>
            <label class="setting-label"><span>속성 목록 (타입 이름 — ObservableCollection&lt;T&gt; 지원)</span></label>
            <textarea id="wpf-sn-props" class="field is-mono" style="min-height:110px;">${App.escapeHtml(s.get(K.wpfSnippetProperties, "string Title\nbool IsBusy\nObservableCollection<string> Items"))}</textarea>
            <label class="setting-label"><span>커맨드 목록 (앞에 async 붙이면 AsyncRelayCommand 생성)</span></label>
            <textarea id="wpf-sn-cmds" class="field is-mono" style="min-height:90px;">${App.escapeHtml(s.get(K.wpfSnippetCommands, "async Load\nSave\nReset"))}</textarea>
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
        <div class="split-pane hidden anim-panel" data-wpf-pane="project">
          <div class="pane-box">
            <div class="pane-head">
              <strong>XAML / C# 코드 붙여넣기</strong>
              <div style="display:flex;gap:6px;">
                <button type="button" class="btn btn-sm" id="btn-wpf-prj-sample">샘플</button>
                <button type="button" class="btn btn-sm btn-primary" id="btn-wpf-prj-run">정적 감사</button>
              </div>
            </div>
            <textarea id="wpf-prj-in" class="field is-mono" style="flex:1;min-height:260px;" placeholder="검사할 XAML 또는 C# 코드를 붙여넣으세요.">${App.escapeHtml(s.get(K.wpfProjectInput, ""))}</textarea>
          </div>
          <div class="pane-box">
            <div class="pane-head">
              <strong>성능 · 데드락 감사 리포트</strong>
              <div style="display:flex;gap:6px;">
                <button type="button" class="btn btn-sm btn-bridge" id="btn-wpf-prj-ai">${Icons.svg("bot", "svg-ic-sm")} AI 리팩터링</button>
                <button type="button" class="btn btn-sm" id="btn-wpf-prj-copy">${Icons.svg("copy", "svg-ic-sm")} 복사</button>
              </div>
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
        const st = root.querySelector("#wpf-bind-stats");
        st.className = `badge ${r.errors > 0 ? "badge-danger" : r.warns > 0 ? "badge-warn" : "badge-ok"}`;
        st.textContent = `에러 ${r.errors} · 경고 ${r.warns}`;
      };

      const runRes = () => {
        const val = root.querySelector("#wpf-res-in").value;
        s.set(K.wpfResourceInput, val);
        const r = analyzeXamlResources(val);
        root.querySelector("#wpf-res-out").textContent = r.text;
        const st = root.querySelector("#wpf-res-stats");
        st.className = `badge ${r.missing > 0 ? "badge-warn" : "badge-ok"}`;
        st.textContent = `선언 ${r.declared} · 미선언 ${r.missing}`;
      };

      const dpiCardsHost = root.querySelector("#wpf-dpi-cards");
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

        const presets = [
          { pct: 100, dpi: 96 },
          { pct: 125, dpi: 120 },
          { pct: 150, dpi: 144 },
          { pct: 200, dpi: 192 },
        ];
        dpiCardsHost.innerHTML = presets
          .map(
            (p) => `
          <button type="button" class="dpi-scale-card ${dpi === p.dpi ? "is-current" : ""}" data-dpi-preset="${p.dpi}" style="text-align:left;cursor:pointer;">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <strong style="font-size:0.82rem;">${p.pct}%</strong>
              <span class="badge">${p.dpi} DPI</span>
            </div>
            <div class="dpi-bar-track"><div class="dpi-bar-fill" style="width:${Math.min(100, p.pct / 2)}%;"></div></div>
            <small style="font-size:0.7rem;color:var(--text-3);">${Math.round((w * p.dpi) / 96)}×${Math.round((h * p.dpi) / 96)}px</small>
          </button>
        `,
          )
          .join("");
        dpiCardsHost.querySelectorAll("[data-dpi-preset]").forEach((btn) => {
          btn.onclick = () => {
            root.querySelector("#wpf-lay-dpi").value = btn.dataset.dpiPreset;
            runLay();
          };
        });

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
        root.querySelector("#wpf-lay-xaml").textContent = generateGridXaml(
          colsRaw,
          rowsRaw,
        );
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
        const r = auditWpfProject(val);
        root.querySelector("#wpf-prj-out").textContent = r.text;
      };

      // Wire Run & Sample buttons
      root.querySelector("#btn-wpf-bind-run").onclick = runBind;
      root.querySelector("#btn-wpf-bind-sample").onclick = () => {
        root.querySelector("#wpf-bind-in").value = SAMPLES.binding;
        runBind();
      };
      root.querySelector("#btn-wpf-res-run").onclick = runRes;
      root.querySelector("#btn-wpf-res-sample").onclick = () => {
        root.querySelector("#wpf-res-in").value = SAMPLES.resource;
        runRes();
      };
      root.querySelector("#btn-wpf-lay-run").onclick = runLay;
      root.querySelector("#btn-wpf-mvvm-run").onclick = runMvvm;
      root.querySelector("#btn-wpf-prj-run").onclick = runPrj;
      root.querySelector("#btn-wpf-prj-sample").onclick = () => {
        root.querySelector("#wpf-prj-in").value = SAMPLES.project;
        runPrj();
      };

      // AI Bridge buttons
      root.querySelector("#btn-wpf-bind-ai").onclick = () => {
        const raw = root.querySelector("#wpf-bind-in").value.trim();
        if (!raw) {
          UI.showToast("먼저 Binding 로그를 입력하세요.", "warn");
          return;
        }
        UI.sendToTool("ai", {
          role: "wpf",
          prompt: `다음 WPF Binding 로그 오류의 원인과 XAML/ViewModel 수정 코드를 제시해 주세요:\n\n${raw.slice(0, 4000)}`,
          toast: "Binding 로그를 AI 어시스턴트로 전달했습니다.",
        });
      };
      root.querySelector("#btn-wpf-prj-ai").onclick = () => {
        const raw = root.querySelector("#wpf-prj-in").value.trim();
        const report = root.querySelector("#wpf-prj-out").textContent;
        if (!raw) {
          UI.showToast("먼저 검사할 WPF 코드를 입력하세요.", "warn");
          return;
        }
        UI.sendToTool("ai", {
          role: "wpf",
          prompt: `다음 WPF 코드의 감사 결과에 따라 데드락/성능 문제가 없는 안전한 코드로 리팩터링해 주세요.\n\n[감사 리포트]\n${report}\n\n[원본 코드]\n${raw.slice(0, 4000)}`,
          toast: "WPF 감사 내용을 AI 어시스턴트로 전달했습니다.",
        });
      };

      // Copy & Download buttons
      root.querySelector("#btn-wpf-bind-copy").onclick = async () => {
        await App.copyText(root.querySelector("#wpf-bind-out").textContent);
        UI.showToast("바인딩 진단 결과를 복사했습니다.", "success");
      };
      root.querySelector("#btn-wpf-res-copy").onclick = async () => {
        await App.copyText(root.querySelector("#wpf-res-out").textContent);
        UI.showToast("리소스 분석 결과를 복사했습니다.", "success");
      };
      root.querySelector("#btn-wpf-lay-copy").onclick = async () => {
        await App.copyText(root.querySelector("#wpf-lay-out").textContent);
        UI.showToast("Grid/DPI 계산 결과를 복사했습니다.", "success");
      };
      root.querySelector("#btn-wpf-lay-copy-xaml").onclick = async () => {
        await App.copyText(root.querySelector("#wpf-lay-xaml").textContent);
        UI.showToast("<Grid> XAML 코드를 복사했습니다.", "success");
      };
      root.querySelector("#btn-wpf-mvvm-copy").onclick = async () => {
        await App.copyText(root.querySelector("#wpf-sn-out").textContent);
        UI.showToast("MVVM C# 코드를 복사했습니다.", "success");
      };
      root.querySelector("#btn-wpf-mvvm-dl").onclick = () => {
        const cls =
          root.querySelector("#wpf-sn-cls").value.trim() || "MainViewModel";
        App.downloadFile(
          `${cls}.cs`,
          root.querySelector("#wpf-sn-out").textContent,
        );
      };
      root.querySelector("#btn-wpf-prj-copy").onclick = async () => {
        await App.copyText(root.querySelector("#wpf-prj-out").textContent);
        UI.showToast("감사 리포트를 복사했습니다.", "success");
      };

      // Live recalc on layout & mvvm edits
      [
        "#wpf-lay-w",
        "#wpf-lay-h",
        "#wpf-lay-auto",
        "#wpf-lay-dpi",
        "#wpf-lay-cols",
        "#wpf-lay-rows",
      ].forEach((sel) =>
        root.querySelector(sel).addEventListener("input", runLay),
      );
      ["#wpf-sn-cls", "#wpf-sn-style", "#wpf-sn-props", "#wpf-sn-cmds"].forEach(
        (sel) => root.querySelector(sel).addEventListener("input", runMvvm),
      );

      runBind();
      runRes();
      runLay();
      runMvvm();
      runPrj();

      if (window.GoodEtcContextMenu && !root._wpfCtxWired) {
        root._wpfCtxWired = true;
        window.GoodEtcContextMenu.register({
          id: "wpf-output-code",
          priority: 75,
          selector:
            "#wpf-bind-out, #wpf-res-out, #wpf-lay-xaml, #wpf-sn-out, #wpf-prj-out",
          build({ matchedEl }) {
            const text = String(matchedEl.textContent || "").trim();
            if (!text) return null;
            return {
              anchor: matchedEl,
              items: [
                {
                  icon: "copy",
                  label: "결과 전체 복사",
                  magic: true,
                  run: async () => {
                    await App.copyText(text);
                    UI.showToast("WPF 결과를 복사했습니다.", "success");
                  },
                },
                {
                  icon: "bot",
                  label: "AI에게 WPF 개선·리팩터링 묻기",
                  run: () =>
                    UI.sendToTool("ai", {
                      role: "wpf",
                      prompt: `다음 WPF 코드/진단 결과를 검토하고 실무 개선안을 제시해 주세요:\n\n${text.slice(0, 4000)}`,
                      toast: "WPF 결과를 AI 어시스턴트로 전달했습니다.",
                    }),
                },
                {
                  icon: "stickyNote",
                  label: "홈 Memo에 스니펫으로 저장",
                  run: () =>
                    window.GoodEtcContextMenu.appendToHomeMemo(
                      text,
                      "WPF 스니펫",
                    ),
                },
              ],
            };
          },
        });
      }
    },
  });

  window.GoodEtcWpf = {
    analyzeBindingLog,
    analyzeXamlResources,
    calcGridTrack,
    generateGridXaml,
    generateMvvmSnippet,
    auditWpfProject,
  };
})();
