# pylauncher/active_auto/target_crawler.py
from __future__ import annotations

import json
import re
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import deque
from dataclasses import dataclass, field, asdict
from html.parser import HTMLParser
from typing import Any, Callable, Dict, List, Optional, Set, Tuple


SKIP_EXTENSIONS = {
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".svg", ".bmp",
    ".css", ".woff", ".woff2", ".ttf", ".eot", ".otf",
    ".mp3", ".mp4", ".wav", ".ogg", ".webm", ".avi",
    ".pdf", ".zip", ".gz", ".tar", ".7z", ".rar",
    ".glb", ".gltf", ".bin", ".rad",
}

OPENAPI_CANDIDATES = (
    "/openapi.json",
    "/swagger.json",
    "/v3/api-docs",
    "/v2/api-docs",
    "/api-docs",
)


@dataclass
class CrawlConfig:
    start_url: str
    max_pages: int = 40
    max_depth: int = 3
    max_js_files: int = 25
    delay_ms: int = 100
    timeout_sec: float = 5.0
    same_origin_only: bool = True
    probe_openapi: bool = True
    verify_ssl: bool = True
    headers: Dict[str, str] = field(default_factory=dict)
    user_agent: str = "GoodETC-TargetCrawler/1.0"


@dataclass
class FormField:
    name: str
    tag: str
    input_type: str = "text"
    value: str = ""
    required: bool = False


@dataclass
class DiscoveredForm:
    page_url: str
    action: str
    method: str
    enctype: str
    fields: List[FormField] = field(default_factory=list)


@dataclass
class DiscoveredTarget:
    method: str
    url: str
    path: str
    query_params: Dict[str, List[str]] = field(default_factory=dict)
    body_params: List[str] = field(default_factory=list)
    sources: List[str] = field(default_factory=list)
    content_type: str = ""


class _PageHTMLParser(HTMLParser):
    """HTML에서 링크, 스크립트, 폼/입력 필드, 인라인 스크립트를 한 번의 패스로 추출."""

    def __init__(self, base_url: str):
        super().__init__(convert_charrefs=True)
        self.base_url = base_url
        self.links: Set[str] = set()
        self.script_urls: Set[str] = set()
        self.inline_scripts: List[str] = []
        self.forms: List[DiscoveredForm] = []

        self._current_form: Optional[DiscoveredForm] = None
        self._in_script = False
        self._script_buf: List[str] = []

    def handle_starttag(self, tag: str, attrs: List[Tuple[str, Optional[str]]]) -> None:
        tag = tag.lower()
        attr_map = {k.lower(): (v or "") for k, v in attrs}

        if tag in ("a", "area", "link"):
            href = attr_map.get("href", "").strip()
            rel = attr_map.get("rel", "").lower()
            if href and not href.startswith(("javascript:", "mailto:", "tel:", "#")):
                if tag != "link" or "stylesheet" not in rel:
                    self.links.add(urllib.parse.urljoin(self.base_url, href))

        elif tag in ("iframe", "frame"):
            src = attr_map.get("src", "").strip()
            if src and not src.startswith("javascript:"):
                self.links.add(urllib.parse.urljoin(self.base_url, src))

        elif tag == "script":
            src = attr_map.get("src", "").strip()
            if src:
                self.script_urls.add(urllib.parse.urljoin(self.base_url, src))
            else:
                self._in_script = True
                self._script_buf = []

        elif tag == "form":
            action = attr_map.get("action", "").strip()
            resolved_action = urllib.parse.urljoin(self.base_url, action) if action else self.base_url
            method = (attr_map.get("method") or "GET").strip().upper()
            enctype = (attr_map.get("enctype") or "application/x-www-form-urlencoded").strip()
            self._current_form = DiscoveredForm(
                page_url=self.base_url,
                action=resolved_action,
                method=method,
                enctype=enctype,
            )

        elif tag in ("input", "textarea", "select", "button") and self._current_form is not None:
            name = (attr_map.get("name") or attr_map.get("id") or "").strip()
            if name:
                self._current_form.fields.append(
                    FormField(
                        name=name,
                        tag=tag,
                        input_type=attr_map.get("type", "text" if tag == "input" else tag).lower(),
                        value=attr_map.get("value", ""),
                        required="required" in attr_map,
                    )
                )

        # HTML 이벤트 속성(onclick 등) 안의 URL/API 패턴도 인라인 스크립트로 취급
        for evt_attr in ("onclick", "onsubmit", "onchange", "data-url", "data-endpoint"):
            val = attr_map.get(evt_attr, "").strip()
            if val:
                self.inline_scripts.append(val)

    def handle_endtag(self, tag: str) -> None:
        tag = tag.lower()
        if tag == "form" and self._current_form is not None:
            self.forms.append(self._current_form)
            self._current_form = None
        elif tag == "script" and self._in_script:
            code = "".join(self._script_buf).strip()
            if code:
                self.inline_scripts.append(code)
            self._script_buf = []
            self._in_script = False

    def handle_data(self, data: str) -> None:
        if self._in_script:
            self._script_buf.append(data)


# JS 코드에서 API 호출 패턴을 추출하는 정규식
_RE_FETCH = re.compile(
    r"""fetch\(\s*['"`]([^'"`\s]+)['"`](?:\s*,\s*\{([^}]{0,400})\})?""",
    re.IGNORECASE,
)
_RE_METHOD_OPT = re.compile(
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
_RE_JQ_AJAX = re.compile(
    r"""\$\.ajax\(\s*\{((?:[^{}]|\{[^{}]*\}){0,800})\}""",
    re.IGNORECASE | re.DOTALL,
)
_RE_URL_OPT = re.compile(r"""\burl\s*:\s*['"`]([^'"`\s]+)['"`]""", re.IGNORECASE)
_RE_DATA_KEYS = re.compile(r"""\bdata\s*:\s*\{([^}]{0,300})\}""", re.IGNORECASE | re.DOTALL)
_RE_JS_OBJ_KEY = re.compile(r"""['"]?([A-Za-z_][\w$-]*)['"]?\s*:""")
_RE_XHR_OPEN = re.compile(
    r"""\.open\(\s*['"](GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)['"]\s*,\s*['"`]([^'"`\s]+)['"`]""",
    re.IGNORECASE,
)
_RE_GENERIC_PATH = re.compile(
    r"""['"`]((?:/[\w.-]+)+\.(?:do|action|json)(?:\?[^'"`\s]*)?|/(?:api|v[0-9]+|rest|graphql)(?:/[\w.{}:$-]+)*(?:\?[^'"`\s]*)?)['"`]""",
    re.IGNORECASE,
)


class TargetCrawler:
    """웹사이트 크롤링 및 입력 표면(Form / Query Param / API Endpoint) 자동 수집기."""

    def __init__(
            self,
            config: CrawlConfig,
            cancel_flag: Optional[Callable[[], bool]] = None,
    ):
        self.config = config
        self.cancel_flag = cancel_flag or (lambda: False)

        parsed_start = urllib.parse.urlsplit(config.start_url)
        if parsed_start.scheme not in ("http", "https") or not parsed_start.netloc:
            raise ValueError(f"유효하지 않은 시작 URL입니다: {config.start_url}")

        self.origin = f"{parsed_start.scheme}://{parsed_start.netloc}"
        self.visited_pages: Set[str] = set()
        self.visited_js: Set[str] = set()
        self.forms: List[DiscoveredForm] = []
        self._targets: Dict[Tuple[str, str], DiscoveredTarget] = {}
        self.errors: List[Dict[str, str]] = []

    def run(
            self,
            on_progress: Optional[Callable[[str, int, str], None]] = None,
    ) -> Dict[str, Any]:
        started = time.time()
        queue: deque[Tuple[str, int]] = deque([(self._strip_fragment(self.config.start_url), 0)])
        js_queue: deque[str] = deque()

        # 1) HTML 페이지 BFS 크롤링
        while queue and len(self.visited_pages) < self.config.max_pages:
            if self.cancel_flag():
                break

            url, depth = queue.popleft()
            if url in self.visited_pages or not self._is_in_scope(url):
                continue
            if self._should_skip_asset(url):
                continue

            self.visited_pages.add(url)
            self._record_url_target("GET", url, source="crawl")

            if on_progress:
                pct = min(60, int((len(self.visited_pages) / max(1, self.config.max_pages)) * 60))
                on_progress("CRAWL", pct, f"페이지 수집 중 ({len(self.visited_pages)}/{self.config.max_pages}): {url}")

            status, content_type, body = self._fetch(url)
            if body is None:
                continue

            if "html" in content_type or body.lstrip().startswith(("<", "<!DOCTYPE")):
                parser = _PageHTMLParser(url)
                try:
                    parser.feed(body)
                except Exception as exc:
                    self.errors.append({"url": url, "error": f"HTML 파싱 오류: {exc}"})

                # Form 수집
                for form in parser.forms:
                    self.forms.append(form)
                    body_keys = [f.name for f in form.fields]
                    self._record_url_target(
                        form.method,
                        form.action,
                        source=f"form:{url}",
                        body_params=body_keys if form.method != "GET" else [],
                        extra_query_keys=body_keys if form.method == "GET" else [],
                        content_type=form.enctype,
                    )

                # 인라인 JS 분석
                for script_code in parser.inline_scripts:
                    self._extract_api_from_js(script_code, base_url=url, source=f"inline-js:{url}")

                # 외부 JS 큐 적재
                for js_url in parser.script_urls:
                    clean_js = self._strip_fragment(js_url)
                    if self._is_in_scope(clean_js) and clean_js not in self.visited_js:
                        js_queue.append(clean_js)

                # 하위 링크 큐 적재
                if depth < self.config.max_depth:
                    for link in parser.links:
                        clean_link = self._strip_fragment(link)
                        if (
                                clean_link not in self.visited_pages
                                and self._is_in_scope(clean_link)
                                and not self._should_skip_asset(clean_link)
                        ):
                            queue.append((clean_link, depth + 1))

            elif "javascript" in content_type:
                self._extract_api_from_js(body, base_url=url, source=f"js:{url}")

            self._sleep()

        # 2) 외부 JS 파일 내 API 엔드포인트 추출
        while js_queue and len(self.visited_js) < self.config.max_js_files:
            if self.cancel_flag():
                break
            js_url = js_queue.popleft()
            if js_url in self.visited_js:
                continue
            self.visited_js.add(js_url)

            if on_progress:
                on_progress("JS_SCAN", 75, f"JS 엔드포인트 분석 중: {js_url}")

            _, _, js_body = self._fetch(js_url)
            if js_body:
                self._extract_api_from_js(js_body, base_url=self.origin + "/", source=f"js:{js_url}")
            self._sleep()

        # 3) OpenAPI / Swagger 자동 탐지
        openapi_found: List[str] = []
        if self.config.probe_openapi and not self.cancel_flag():
            if on_progress:
                on_progress("OPENAPI", 90, "OpenAPI/Swagger 명세 탐색 중")
            openapi_found = self._probe_openapi_specs()

        if on_progress:
            on_progress("DONE", 100, "타겟 수집 완료")

        targets_list = [asdict(t) for t in self._targets.values()]
        parameterized = [t for t in targets_list if t["query_params"] or t["body_params"]]

        return {
            "origin": self.origin,
            "start_url": self.config.start_url,
            "elapsed_sec": round(time.time() - started, 2),
            "stats": {
                "pages_crawled": len(self.visited_pages),
                "js_scanned": len(self.visited_js),
                "forms_found": len(self.forms),
                "endpoints_found": len(targets_list),
                "parameterized_endpoints": len(parameterized),
                "openapi_specs": openapi_found,
                "errors": len(self.errors),
            },
            "targets": targets_list,
            "forms": [asdict(f) for f in self.forms],
            "errors": self.errors,
        }

    def _fetch(self, url: str) -> Tuple[int, str, Optional[str]]:
        headers = {"User-Agent": self.config.user_agent, **self.config.headers}
        req = urllib.request.Request(url, headers=headers, method="GET")
        ctx = None
        if url.startswith("https://") and not self.config.verify_ssl:
            ctx = ssl._create_unverified_context()

        try:
            with urllib.request.urlopen(req, timeout=self.config.timeout_sec, context=ctx) as resp:
                status = getattr(resp, "status", 200)
                ctype = (resp.headers.get("Content-Type") or "").lower()
                raw = resp.read(2 * 1024 * 1024)  # 단일 응답 최대 2MB 제한
                charset = resp.headers.get_content_charset() or "utf-8"
                text = raw.decode(charset, errors="replace")
                return status, ctype, text
        except urllib.error.HTTPError as err:
            return err.code, (err.headers.get("Content-Type") or "").lower(), None
        except Exception as exc:
            self.errors.append({"url": url, "error": str(exc)})
            return 0, "", None

    def _extract_api_from_js(self, code: str, base_url: str, source: str) -> None:
        # fetch(url, { method })
        for match in _RE_FETCH.finditer(code):
            raw_url, opts = match.group(1), match.group(2) or ""
            m_match = _RE_METHOD_OPT.search(opts)
            method = m_match.group(1).upper() if m_match else "GET"
            self._record_js_endpoint(method, raw_url, base_url, source)

        # axios.post(url, ...)
        for match in _RE_AXIOS.finditer(code):
            method, raw_url = match.group(1).upper(), match.group(2)
            self._record_js_endpoint(method, raw_url, base_url, source)

        # $.get / $.post / $.getJSON
        for match in _RE_JQ_SHORT.finditer(code):
            fn, raw_url = match.group(1).lower(), match.group(2)
            method = "POST" if fn == "post" else "GET"
            self._record_js_endpoint(method, raw_url, base_url, source)

        # $.ajax({ url, type/method, data: { k: v } })
        for match in _RE_JQ_AJAX.finditer(code):
            block = match.group(1)
            u_match = _RE_URL_OPT.search(block)
            if not u_match:
                continue
            m_match = _RE_METHOD_OPT.search(block)
            method = m_match.group(1).upper() if m_match else "GET"
            body_keys: List[str] = []
            d_match = _RE_DATA_KEYS.search(block)
            if d_match:
                body_keys = _RE_JS_OBJ_KEY.findall(d_match.group(1))
            self._record_js_endpoint(method, u_match.group(1), base_url, source, body_params=body_keys)

        # xhr.open("POST", url)
        for match in _RE_XHR_OPEN.finditer(code):
            self._record_js_endpoint(match.group(1).upper(), match.group(2), base_url, source)

        # 일반 /api/..., *.do, *.json 경로 문자열
        for match in _RE_GENERIC_PATH.finditer(code):
            self._record_js_endpoint("GET", match.group(1), base_url, source)

    def _record_js_endpoint(
            self,
            method: str,
            raw_url: str,
            base_url: str,
            source: str,
            body_params: Optional[List[str]] = None,
    ) -> None:
        if "${" in raw_url:
            # 템플릿 리터럴 변수 치환 (예: /api/users/${id} -> /api/users/{id})
            raw_url = re.sub(r"\$\{([^}]+)\}", r"{\1}", raw_url)
        resolved = urllib.parse.urljoin(base_url, raw_url)
        if not self._is_in_scope(resolved):
            return
        self._record_url_target(method, resolved, source=source, body_params=body_params or [])

    def _probe_openapi_specs(self) -> List[str]:
        found: List[str] = []
        for path in OPENAPI_CANDIDATES:
            spec_url = urllib.parse.urljoin(self.origin + "/", path)
            status, _, body = self._fetch(spec_url)
            if status != 200 or not body:
                continue
            try:
                spec = json.loads(body)
            except ValueError:
                continue
            paths = spec.get("paths")
            if not isinstance(paths, dict):
                continue

            found.append(spec_url)
            for ep_path, methods_obj in paths.items():
                if not isinstance(methods_obj, dict):
                    continue
                for method_name, meta in methods_obj.items():
                    m_upper = method_name.upper()
                    if m_upper not in ("GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"):
                        continue
                    q_keys: List[str] = []
                    b_keys: List[str] = []
                    if isinstance(meta, dict):
                        for p in meta.get("parameters", []):
                            if isinstance(p, dict) and p.get("name"):
                                if p.get("in") == "query":
                                    q_keys.append(p["name"])
                        # OpenAPI 3 requestBody JSON properties 추출
                        req_body = meta.get("requestBody", {})
                        if isinstance(req_body, dict):
                            content = req_body.get("content", {})
                            app_json = content.get("application/json", {})
                            props = app_json.get("schema", {}).get("properties", {})
                            if isinstance(props, dict):
                                b_keys.extend(props.keys())

                    full_url = urllib.parse.urljoin(self.origin + "/", ep_path.lstrip("/"))
                    self._record_url_target(
                        m_upper,
                        full_url,
                        source=f"openapi:{spec_url}",
                        body_params=b_keys,
                        extra_query_keys=q_keys,
                        content_type="application/json" if b_keys else "",
                    )
        return found

    def _record_url_target(
            self,
            method: str,
            url: str,
            source: str,
            body_params: Optional[List[str]] = None,
            extra_query_keys: Optional[List[str]] = None,
            content_type: str = "",
    ) -> None:
        parts = urllib.parse.urlsplit(url)
        normalized_url = urllib.parse.urlunsplit((parts.scheme, parts.netloc, parts.path or "/", "", ""))
        key = (method.upper(), normalized_url)

        if key not in self._targets:
            self._targets[key] = DiscoveredTarget(
                method=method.upper(),
                url=normalized_url,
                path=parts.path or "/",
                content_type=content_type,
            )

        target = self._targets[key]
        if source not in target.sources:
            target.sources.append(source)
        if content_type and not target.content_type:
            target.content_type = content_type

        # 쿼리 파라미터 병합 (샘플 값 최대 5개 유지)
        parsed_qs = urllib.parse.parse_qs(parts.query, keep_blank_values=True)
        for k, vals in parsed_qs.items():
            bucket = target.query_params.setdefault(k, [])
            for v in vals:
                if v not in bucket and len(bucket) < 5:
                    bucket.append(v)

        for k in (extra_query_keys or []):
            target.query_params.setdefault(k, [])

        for k in (body_params or []):
            if k not in target.body_params:
                target.body_params.append(k)

    def _is_in_scope(self, url: str) -> bool:
        parts = urllib.parse.urlsplit(url)
        if parts.scheme not in ("http", "https"):
            return False
        if self.config.same_origin_only:
            return f"{parts.scheme}://{parts.netloc}" == self.origin
        return True

    @staticmethod
    def _strip_fragment(url: str) -> str:
        return urllib.parse.urldefrag(url)[0]

    @staticmethod
    def _should_skip_asset(url: str) -> bool:
        path = urllib.parse.urlsplit(url).path.lower()
        return any(path.endswith(ext) for ext in SKIP_EXTENSIONS)

    def _sleep(self) -> None:
        if self.config.delay_ms > 0:
            time.sleep(self.config.delay_ms / 1000.0)


if __name__ == "__main__":
    import sys

    if len(sys.argv) < 2:
        print("Usage: python pylauncher/target_crawler.py <start_url>")
        sys.exit(1)

    cfg = CrawlConfig(start_url=sys.argv[1], max_pages=20, max_depth=2)
    crawler = TargetCrawler(cfg)
    result = crawler.run(on_progress=lambda stage, pct, msg: print(f"[{stage} {pct}%] {msg}", file=sys.stderr))
    print(json.dumps(result, ensure_ascii=False, indent=2))