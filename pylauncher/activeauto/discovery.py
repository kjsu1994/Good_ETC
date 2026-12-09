# pylauncher/discovery.py
from __future__ import annotations

import json
import re
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import deque
from dataclasses import asdict, dataclass, field
from html.parser import HTMLParser
from typing import Any, Callable, Dict, List, Optional, Set, Tuple


OPENAPI_PATHS = (
    "/openapi.json",
    "/swagger.json",
    "/v3/api-docs",
    "/v2/api-docs",
)

STATIC_ASSET_EXTS = (
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".svg",
    ".css", ".woff", ".woff2", ".ttf", ".eot",
    ".mp3", ".mp4", ".pdf", ".zip", ".glb", ".bin", ".rad",
)


@dataclass
class DiscoveryConfig:
    root_url: str
    max_pages: int = 20
    max_depth: int = 2
    max_js_files: int = 20
    timeout_sec: float = 5.0
    delay_ms: int = 50
    same_origin_only: bool = True
    probe_openapi: bool = True
    verify_ssl: bool = True
    headers: Dict[str, str] = field(default_factory=dict)
    user_agent: str = "GoodETC-Discovery/1.0"


@dataclass
class BaselineSnapshot:
    url: str
    final_url: str
    status: int
    elapsed_ms: int
    content_type: str
    body_length: int
    headers: Dict[str, str] = field(default_factory=dict)
    set_cookies: List[str] = field(default_factory=list)


@dataclass
class FormFieldInfo:
    name: str
    tag: str
    input_type: str = "text"
    default_value: str = ""
    required: bool = False


@dataclass
class FormInfo:
    action: str
    method: str
    enctype: str
    fields: List[FormFieldInfo] = field(default_factory=list)
    hidden_fields: Dict[str, str] = field(default_factory=dict)


@dataclass
class EndpointInfo:
    method: str
    url: str
    path: str
    normalized_path: str
    query_params: Dict[str, List[str]] = field(default_factory=dict)
    body_params: List[str] = field(default_factory=list)
    content_type: str = ""
    sources: List[str] = field(default_factory=list)


class _RootHTMLParser(HTMLParser):
    """루트 HTML에서 링크, 폼(hidden 포함), 외부 JS, 인라인 JS/이벤트 속성을 단일 패스로 추출."""

    def __init__(self, base_url: str):
        super().__init__(convert_charrefs=True)
        self.base_url = base_url
        self.links: Set[str] = set()
        self.script_urls: List[str] = []
        self.inline_scripts: List[str] = []
        self.forms: List[FormInfo] = []

        self._form: Optional[FormInfo] = None
        self._in_script = False
        self._buf: List[str] = []

    def handle_starttag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        tag = tag.lower()
        amap = {k.lower(): (v or "") for k, v in attrs}

        if tag in ("a", "area"):
            href = amap.get("href", "").strip()
            if href and not href.startswith(("javascript:", "mailto:", "tel:", "#")):
                self.links.add(urllib.parse.urljoin(self.base_url, href))

        elif tag == "script":
            src = amap.get("src", "").strip()
            if src:
                full_js = urllib.parse.urljoin(self.base_url, src)
                if full_js not in self.script_urls:
                    self.script_urls.append(full_js)
            else:
                self._in_script = True
                self._buf = []

        elif tag == "form":
            action = amap.get("action", "").strip()
            self._form = FormInfo(
                action=urllib.parse.urljoin(self.base_url, action) if action else self.base_url,
                method=(amap.get("method") or "GET").strip().upper(),
                enctype=(amap.get("enctype") or "application/x-www-form-urlencoded").strip(),
            )

        elif tag in ("input", "textarea", "select", "button") and self._form is not None:
            name = (amap.get("name") or amap.get("id") or "").strip()
            if name:
                itype = amap.get("type", "text" if tag == "input" else tag).lower()
                val = amap.get("value", "")
                self._form.fields.append(
                    FormFieldInfo(
                        name=name,
                        tag=tag,
                        input_type=itype,
                        default_value=val,
                        required="required" in amap,
                    )
                )
                if itype == "hidden":
                    self._form.hidden_fields[name] = val

        # 폼 바깥에 존재하는 hidden 토큰(예: #encData, CSRF 메타/인풋)도 인라인 힌트로 수집
        elif tag == "input" and amap.get("type", "").lower() == "hidden":
            name = (amap.get("name") or amap.get("id") or "").strip()
            if name:
                self.inline_scripts.append(f"__hidden__:{name}={amap.get('value', '')}")

        for evt in ("onclick", "onsubmit", "onchange", "data-url", "data-api", "data-endpoint"):
            val = amap.get(evt, "").strip()
            if val:
                self.inline_scripts.append(val)

    def handle_endtag(self, tag: str) -> None:
        tag = tag.lower()
        if tag == "form" and self._form is not None:
            self.forms.append(self._form)
            self._form = None
        elif tag == "script" and self._in_script:
            code = "".join(self._buf).strip()
            if code:
                self.inline_scripts.append(code)
            self._buf = []
            self._in_script = False

    def handle_data(self, data: str) -> None:
        if self._in_script:
            self._buf.append(data)


# JS 내 API 엔드포인트 및 파라미터 추출 패턴
_RE_FETCH = re.compile(
    r"""fetch\(\s*['"`]([^'"`\s]+)['"`](?:\s*,\s*\{([^}]{0,450})\})?""",
    re.IGNORECASE | re.DOTALL,
    )
_RE_METHOD = re.compile(
    r"""\b(?:method|type)\s*:\s*['"](GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)['"]""",
    re.IGNORECASE,
)
_RE_AXIOS = re.compile(
    r"""\baxios\.(get|post|put|patch|delete|head|options)\(\s*['"`]([^'"`\s]+)['"`]""",
    re.IGNORECASE,
)
_RE_JQ_SHORT = re.compile(
    r"""\$\.(get|post|getJSON)\(\s*['"`]([^'"`\s]+)['"`]""",
    re.IGNORECASE,
)
_RE_JQ_AJAX = re.compile(r"""\$\.ajax\(\s*\{([^}]{0,700})\}""", re.IGNORECASE | re.DOTALL)
_RE_URL_FIELD = re.compile(r"""\burl\s*:\s*['"`]([^'"`\s]+)['"`]""", re.IGNORECASE)
_RE_DATA_OBJ = re.compile(r"""\b(?:data|body|params)\s*:\s*\{([^}]{0,350})\}""", re.IGNORECASE | re.DOTALL)
_RE_OBJ_KEY = re.compile(r"""['"]?([A-Za-z_][\w$-]*)['"]?\s*:""")
_RE_XHR_OPEN = re.compile(
    r"""\.open\(\s*['"](GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)['"]\s*,\s*['"`]([^'"`\s]+)['"`]""",
    re.IGNORECASE,
)
_RE_API_STRING = re.compile(
    r"""['"`]((?:/[\w.-]+)+\.(?:do|action|json)(?:\?[^'"`\s]*)?|/(?:api|v[0-9]+|rest|graphql)(?:/[\w.{}:$-]+)*(?:\?[^'"`\s]*)?)['"`]""",
    re.IGNORECASE,
)
_RE_UUID_SEG = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.IGNORECASE)
_RE_NUM_SEG = re.compile(r"^\d+$")


def normalize_path(path: str) -> str:
    """/api/users/123 -> /api/users/{id}, UUID -> {uuid} 로 정규화해 중복 스캔 방지."""
    if not path or path == "/":
        return "/"
    segments = []
    for seg in path.split("/"):
        if not seg:
            continue
        if _RE_NUM_SEG.match(seg):
            segments.append("{id}")
        elif _RE_UUID_SEG.match(seg):
            segments.append("{uuid}")
        else:
            segments.append(seg)
    return "/" + "/".join(segments)


class SurfaceDiscovery:
    """루트 HTML/JS + OpenAPI에서 엔드포인트·폼·파라미터와 베이스라인을 자동 추출."""

    def __init__(
            self,
            config: DiscoveryConfig,
            cancel_flag: Optional[Callable[[], bool]] = None,
    ):
        self.config = config
        self.cancel_flag = cancel_flag or (lambda: False)

        parsed = urllib.parse.urlsplit(config.root_url)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            raise ValueError(f"유효하지 않은 root_url입니다: {config.root_url}")

        self.origin = f"{parsed.scheme}://{parsed.netloc}"
        self._endpoints: Dict[Tuple[str, str], EndpointInfo] = {}
        self.forms: List[FormInfo] = []
        self.js_scanned: List[str] = []
        self.openapi_specs: List[str] = []
        self.errors: List[Dict[str, str]] = []

    def run(
        self,
        on_progress: Optional[Callable[[str, int, str], None]] = None,
    ) -> Dict[str, Any]:
        started = time.time()
        visited_pages: Set[str] = set()
        page_queue: deque[Tuple[str, int]] = deque(
            [(urllib.parse.urldefrag(self.config.root_url)[0], 0)]
        )
        script_urls: List[str] = []
        baseline: Optional[BaselineSnapshot] = None

        while page_queue and len(visited_pages) < self.config.max_pages:
            if self.cancel_flag():
                break

            cur_url, depth = page_queue.popleft()
            if (
                cur_url in visited_pages
                or not self._in_scope(cur_url)
                or self._is_static_asset(cur_url)
            ):
                continue

            visited_pages.add(cur_url)
            if on_progress:
                pct = min(
                    35,
                    10
                    + int(
                        (len(visited_pages) / max(1, self.config.max_pages))
                        * 25
                    ),
                )
                on_progress("ROOT_FETCH", pct, f"페이지 탐색 중: {cur_url}")

            snap, body = self._fetch_with_baseline(cur_url)
            if baseline is None:
                baseline = snap  # 첫 응답을 패시브 점검용 베이스라인으로 고정

            self._add_endpoint(
                "GET",
                snap.final_url,
                source="root" if depth == 0 else f"crawl:d{depth}",
            )
            if not body:
                self._sleep()
                continue

            if "html" in snap.content_type or body.lstrip().startswith(
                ("<", "<!DOCTYPE")
            ):
                parser = _RootHTMLParser(snap.final_url)
                try:
                    parser.feed(body)
                except Exception as exc:
                    self.errors.append(
                        {"url": snap.final_url, "error": f"HTML 파싱 오류: {exc}"}
                    )

                for form in parser.forms:
                    self.forms.append(form)
                    keys = [f.name for f in form.fields]
                    self._add_endpoint(
                        method=form.method,
                        raw_url=form.action,
                        source=f"form:{snap.final_url}",
                        body_params=keys if form.method != "GET" else [],
                        extra_query_keys=keys if form.method == "GET" else [],
                        content_type=form.enctype,
                    )

                for snippet in parser.inline_scripts:
                    self._scan_js(
                        snippet,
                        base_url=snap.final_url,
                        source=f"inline-js:{snap.final_url}",
                    )

                for js_u in parser.script_urls:
                    clean_js = urllib.parse.urldefrag(js_u)[0]
                    if self._in_scope(clean_js) and clean_js not in script_urls:
                        script_urls.append(clean_js)

                for link in parser.links:
                    clean_link = urllib.parse.urldefrag(link)[0]
                    if self._in_scope(clean_link) and not self._is_static_asset(
                        clean_link
                    ):
                        self._add_endpoint(
                            "GET", clean_link, source=f"link:{snap.final_url}"
                        )
                        if (
                            depth < self.config.max_depth
                            and clean_link not in visited_pages
                        ):
                            page_queue.append((clean_link, depth + 1))
            elif "javascript" in snap.content_type:
                self._scan_js(body, base_url=snap.final_url, source="root-js")

            self._sleep()

        if baseline is None:
            baseline = BaselineSnapshot(
                url=self.config.root_url,
                final_url=self.config.root_url,
                status=0,
                elapsed_ms=0,
                content_type="",
                body_length=0,
            )

        # 4) 외부 JS 파일 스캔
        for idx, js_url in enumerate(script_urls[: self.config.max_js_files]):
            if self.cancel_flag():
                break
            if on_progress:
                pct = 35 + int(((idx + 1) / max(1, min(len(script_urls), self.config.max_js_files))) * 40)
                on_progress("JS_DISCOVERY", pct, f"JS 분석 중: {js_url}")

            self.js_scanned.append(js_url)
            _, js_body = self._fetch_with_baseline(js_url)
            if js_body:
                self._scan_js(js_body, base_url=self.origin + "/", source=f"js:{js_url}")
            self._sleep()

        # 5) OpenAPI / Swagger 자동 탐지
        if self.config.probe_openapi and not self.cancel_flag():
            if on_progress:
                on_progress("OPENAPI_PROBE", 85, "OpenAPI/Swagger 명세 확인 중")
            self._probe_openapi()

        if on_progress:
            on_progress("DISCOVERY_DONE", 100, "자동 탐색 완료")

        endpoints = [asdict(ep) for ep in self._endpoints.values()]
        parameterized = [ep for ep in endpoints if ep["query_params"] or ep["body_params"]]

        return {
            "origin": self.origin,
            "elapsed_sec": round(time.time() - started, 2),
            "baseline": asdict(baseline),
            "stats": {
                "endpoints": len(endpoints),
                "parameterized_endpoints": len(parameterized),
                "forms": len(self.forms),
                "js_scanned": len(self.js_scanned),
                "openapi_specs": len(self.openapi_specs),
                "errors": len(self.errors),
            },
            "endpoints": endpoints,
            "forms": [asdict(f) for f in self.forms],
            "openapi_specs": self.openapi_specs,
            "errors": self.errors,
        }

    def _fetch_with_baseline(self, url: str) -> Tuple[BaselineSnapshot, Optional[str]]:
        headers = {"User-Agent": self.config.user_agent, **self.config.headers}
        req = urllib.request.Request(url, headers=headers, method="GET")
        ctx = ssl._create_unverified_context() if (url.startswith("https://") and not self.config.verify_ssl) else None

        t0 = time.perf_counter()
        try:
            with urllib.request.urlopen(req, timeout=self.config.timeout_sec, context=ctx) as resp:
                elapsed_ms = int((time.perf_counter() - t0) * 1000)
                raw = resp.read(2 * 1024 * 1024)  # 2MB 상한
                charset = resp.headers.get_content_charset() or "utf-8"
                body = raw.decode(charset, errors="replace")
                hdrs = {k.lower(): v for k, v in resp.headers.items()}
                cookies = resp.headers.get_all("Set-Cookie") or []
                snap = BaselineSnapshot(
                    url=url,
                    final_url=resp.geturl(),
                    status=getattr(resp, "status", 200),
                    elapsed_ms=elapsed_ms,
                    content_type=(resp.headers.get("Content-Type") or "").lower(),
                    body_length=len(raw),
                    headers=hdrs,
                    set_cookies=cookies,
                )
                return snap, body
        except urllib.error.HTTPError as err:
            elapsed_ms = int((time.perf_counter() - t0) * 1000)
            raw = err.read(512 * 1024) if err.fp else b""
            body = raw.decode("utf-8", errors="replace") if raw else None
            snap = BaselineSnapshot(
                url=url,
                final_url=err.geturl() or url,
                status=err.code,
                elapsed_ms=elapsed_ms,
                content_type=(err.headers.get("Content-Type") or "").lower() if err.headers else "",
                body_length=len(raw),
                headers={k.lower(): v for k, v in err.headers.items()} if err.headers else {},
                set_cookies=(err.headers.get_all("Set-Cookie") or []) if err.headers else [],
            )
            return snap, body
        except Exception as exc:
            elapsed_ms = int((time.perf_counter() - t0) * 1000)
            self.errors.append({"url": url, "error": str(exc)})
            snap = BaselineSnapshot(
                url=url,
                final_url=url,
                status=0,
                elapsed_ms=elapsed_ms,
                content_type="",
                body_length=0,
            )
            return snap, None

    def _scan_js(self, code: str, base_url: str, source: str) -> None:
        for m in _RE_FETCH.finditer(code):
            raw_url, opts = m.group(1), m.group(2) or ""
            mm = _RE_METHOD.search(opts)
            method = mm.group(1).upper() if mm else "GET"
            dm = _RE_DATA_OBJ.search(opts)
            body_keys = _RE_OBJ_KEY.findall(dm.group(1)) if dm else []
            self._add_js_endpoint(method, raw_url, base_url, source, body_keys)

        for m in _RE_AXIOS.finditer(code):
            self._add_js_endpoint(m.group(1).upper(), m.group(2), base_url, source)

        for m in _RE_JQ_SHORT.finditer(code):
            method = "POST" if m.group(1).lower() == "post" else "GET"
            self._add_js_endpoint(method, m.group(2), base_url, source)

        for m in _RE_JQ_AJAX.finditer(code):
            block = m.group(1)
            um = _RE_URL_FIELD.search(block)
            if not um:
                continue
            mm = _RE_METHOD.search(block)
            method = mm.group(1).upper() if mm else "GET"
            dm = _RE_DATA_OBJ.search(block)
            body_keys = _RE_OBJ_KEY.findall(dm.group(1)) if dm else []
            self._add_js_endpoint(method, um.group(1), base_url, source, body_keys)

        for m in _RE_XHR_OPEN.finditer(code):
            self._add_js_endpoint(m.group(1).upper(), m.group(2), base_url, source)

        for m in _RE_API_STRING.finditer(code):
            self._add_js_endpoint("GET", m.group(1), base_url, source)

    def _add_js_endpoint(
            self,
            method: str,
            raw_url: str,
            base_url: str,
            source: str,
            body_params: Optional[List[str]] = None,
    ) -> None:
        if "${" in raw_url:
            raw_url = re.sub(r"\$\{([^}]+)\}", r"{\1}", raw_url)
        resolved = urllib.parse.urljoin(base_url, raw_url)
        if not self._in_scope(resolved):
            return
        self._add_endpoint(method, resolved, source=source, body_params=body_params or [])

    def _probe_openapi(self) -> None:
        for path in OPENAPI_PATHS:
            spec_url = urllib.parse.urljoin(self.origin + "/", path)
            snap, body = self._fetch_with_baseline(spec_url)
            if snap.status != 200 or not body:
                continue
            try:
                spec = json.loads(body)
            except ValueError:
                continue
            paths = spec.get("paths")
            if not isinstance(paths, dict):
                continue

            self.openapi_specs.append(spec_url)
            for ep_path, methods_obj in paths.items():
                if not isinstance(methods_obj, dict):
                    continue
                for m_name, meta in methods_obj.items():
                    m_upper = m_name.upper()
                    if m_upper not in ("GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"):
                        continue
                    q_keys: List[str] = []
                    b_keys: List[str] = []
                    if isinstance(meta, dict):
                        for p in meta.get("parameters", []):
                            if isinstance(p, dict) and p.get("name") and p.get("in") == "query":
                                q_keys.append(p["name"])
                        req_body = meta.get("requestBody", {})
                        if isinstance(req_body, dict):
                            props = (
                                req_body.get("content", {})
                                .get("application/json", {})
                                .get("schema", {})
                                .get("properties", {})
                            )
                            if isinstance(props, dict):
                                b_keys.extend(props.keys())

                    full_url = urllib.parse.urljoin(self.origin + "/", ep_path.lstrip("/"))
                    self._add_endpoint(
                        method=m_upper,
                        raw_url=full_url,
                        source=f"openapi:{spec_url}",
                        body_params=b_keys,
                        extra_query_keys=q_keys,
                        content_type="application/json" if b_keys else "",
                    )

    def _add_endpoint(
            self,
            method: str,
            raw_url: str,
            source: str,
            body_params: Optional[List[str]] = None,
            extra_query_keys: Optional[List[str]] = None,
            content_type: str = "",
    ) -> None:
        parts = urllib.parse.urlsplit(raw_url)
        path = parts.path or "/"
        norm_path = normalize_path(path)
        base_url = urllib.parse.urlunsplit((parts.scheme, parts.netloc, path, "", ""))
        key = (method.upper(), norm_path)

        if key not in self._endpoints:
            self._endpoints[key] = EndpointInfo(
                method=method.upper(),
                url=base_url,
                path=path,
                normalized_path=norm_path,
                content_type=content_type,
            )

        ep = self._endpoints[key]
        if source not in ep.sources:
            ep.sources.append(source)
        if content_type and not ep.content_type:
            ep.content_type = content_type

        for k, vals in urllib.parse.parse_qs(parts.query, keep_blank_values=True).items():
            bucket = ep.query_params.setdefault(k, [])
            for v in vals:
                if v not in bucket and len(bucket) < 5:
                    bucket.append(v)

        for k in (extra_query_keys or []):
            ep.query_params.setdefault(k, [])

        for k in (body_params or []):
            if k not in ep.body_params:
                ep.body_params.append(k)

    def _in_scope(self, url: str) -> bool:
        parts = urllib.parse.urlsplit(url)
        if parts.scheme not in ("http", "https"):
            return False
        if self.config.same_origin_only:
            return f"{parts.scheme}://{parts.netloc}" == self.origin
        return True

    @staticmethod
    def _is_static_asset(url: str) -> bool:
        path = urllib.parse.urlsplit(url).path.lower()
        return path.endswith(STATIC_ASSET_EXTS)

    def _sleep(self) -> None:
        if self.config.delay_ms > 0:
            time.sleep(self.config.delay_ms / 1000.0)


def discover_surface(
        root_url: str,
        headers: Optional[Dict[str, str]] = None,
        cancel_flag: Optional[Callable[[], bool]] = None,
        on_progress: Optional[Callable[[str, int, str], None]] = None,
) -> Dict[str, Any]:
    """auto_scanner.py에서 한 줄로 호출하기 위한 헬퍼 함수."""
    cfg = DiscoveryConfig(root_url=root_url, headers=headers or {})
    return SurfaceDiscovery(cfg, cancel_flag=cancel_flag).run(on_progress=on_progress)


if __name__ == "__main__":
    import sys

    if len(sys.argv) < 2:
        print("Usage: python pylauncher/discovery.py <root_url>")
        sys.exit(1)

    res = discover_surface(
        sys.argv[1],
        on_progress=lambda stage, pct, msg: print(f"[{stage} {pct}%] {msg}", file=sys.stderr),
    )
    print(json.dumps(res, ensure_ascii=False, indent=2))

    from collections import deque

@dataclass
class DiscoveryConfig:
    root_url: str
    max_pages: int = 25          # 1이면 루트만, 2 이상이면 하위 페이지 BFS 크롤링
    max_depth: int = 2
    max_js_files: int = 20
    timeout_sec: float = 5.0
    delay_ms: int = 50
    same_origin_only: bool = True
    probe_openapi: bool = True
    verify_ssl: bool = True
    headers: Dict[str, str] = field(default_factory=dict)
    user_agent: str = "GoodETC-Discovery/1.0"