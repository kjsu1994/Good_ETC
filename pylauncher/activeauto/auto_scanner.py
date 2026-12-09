from __future__ import annotations

from dataclasses import dataclass, field
import logging
from typing import Any, Callable, Dict, List, Optional
import urllib.parse
import requests

try:
    from pylauncher.activeauto.discovery import discover_surface
    from pylauncher.activeauto.target_crawler import CrawlConfig, TargetCrawler
    from pylauncher.security_audit import audit_http_entry
except ImportError:
    from activeauto.discovery import discover_surface  # type: ignore
    from activeauto.target_crawler import CrawlConfig, TargetCrawler  # type: ignore
    from security_audit import audit_http_entry  # type: ignore

logger = logging.getLogger(__name__)


@dataclass
class SurfaceAuditConfig:
    target_url: str
    max_pages: int = 25
    max_depth: int = 2
    delay_ms: int = 100
    probe_openapi: bool = True
    verify_ssl: bool = True
    headers: Dict[str, str] = field(default_factory=dict)


@dataclass
class ActiveProbeConfig:
    enabled: bool = True
    timeout: float = 5.0
    # 1. SQL Injection: 인증 우회, 에러 유발, 주석 종결뿐만 아니라 WAF/필터링 우회 패턴 포함
    sqli_payloads: List[str] = field(default_factory=lambda: [
        # 기본 에러 유발 및 구문 탈출
        "'",
        "''",
        "' OR '1'='1",
        "'; --",
        "1' AND '1'='1",

        # SQL 주석 및 공백 우회 (WAF 우회용)
        "'/**/OR/**/'1'='1",
        "' UNION SELECT NULL, NULL--",

        # 숫자형 인젝션 테스트
        " OR 1=1--",
        " AND 1=1",
        " 1' ORDER BY 1--+",
        " 1' ORDER BY 99--+", # 컬럼 수 에러 유발용
    ])

    # 2. XSS (Cross-Site Scripting): 다양한 컨텍스트(HTML 태그 속성, 자바스크립트 블록 등) 탈출용
    xss_payloads: List[str] = field(default_factory=lambda: [
        # 기본 태그 주입
        "<script>alert(1)</script>",

        # 큰따옴표/속성 탈출형 (input, textarea 등에 들어갈 때 유효)
        "\"><script>alert(1)</script>",
        "'\"><svg/onload=alert(1)>",

        # 이벤트 핸들러 활용 (WAF가 <script> 태그를 막을 때 우회)
        "<img src=x onerror=alert(1)>",
        "<svg onload=alert(1)>",

        # 자바스크립트 슈도 프로토콜
        "javascript:alert(1)",

        # 대소문자 섞기 및 인코딩 우회 테스트
        "<ScRiPt>alert(1)</ScRiPt>",
    ])


class ActiveVulnProbeEngine:
    """서버에 직접 페이로드를 주입하며 취약점을 검사하는 액티브 프로빙 엔진"""

    def __init__(self, config: SurfaceAuditConfig, probe_config: ActiveProbeConfig, cancel_flag: Callable[[], bool]) -> None:
        self.config = config
        self.probe_config = probe_config
        self.cancel_flag = cancel_flag

    def _test_sql_injection(self, target_url: str) -> List[Dict[str, Any]]:
        findings = []
        parsed_url = urllib.parse.urlparse(target_url)
        query_params = urllib.parse.parse_qs(parsed_url.query)

        if not query_params:
            return findings # 파라미터가 없으면 GET 방식 인젝션 테스트 스킵

        for param in query_params:
            for payload in self.probe_config.sqli_payloads:
                if self.cancel_flag():
                    return findings

                # 기존 파라미터에 페이로드 주입
                test_params = query_params.copy()
                test_params[param] = [payload]

                query_string = urllib.parse.urlencode(test_params, doseq=True)
                test_url = urllib.parse.urlunparse((
                    parsed_url.scheme, parsed_url.netloc, parsed_url.path,
                    parsed_url.params, query_string, parsed_url.fragment
                ))

                try:
                    resp = requests.get(
                        test_url,
                        headers=self.config.headers,
                        verify=self.config.verify_ssl,
                        timeout=self.probe_config.timeout
                    )

                    # 간단한 DB 에러 시그니처 매칭 탐지
                    db_errors = ["sql syntax", "mysql_fetch", "syntax error", "ora-01756", "unclosed quotation mark"]
                    if any(err in resp.text.lower() for err in db_errors):
                        findings.append({
                            "type": "SQL Injection",
                            "parameter": param,
                            "payload": payload,
                            "url": test_url,
                            "severity": "High"
                        })
                except requests.RequestException as e:
                    logger.debug(f"Active probe request failed for {test_url}: {e}")

        return findings

    def _test_xss(self, target_url: str) -> List[Dict[str, Any]]:
        findings = []
        parsed_url = urllib.parse.urlparse(target_url)
        query_params = urllib.parse.parse_qs(parsed_url.query)

        if not query_params:
            return findings

        for param in query_params:
            for payload in self.probe_config.xss_payloads:
                if self.cancel_flag():
                    return findings

                test_params = query_params.copy()
                test_params[param] = [payload]
                query_string = urllib.parse.urlencode(test_params, doseq=True)
                test_url = urllib.parse.urlunparse((
                    parsed_url.scheme, parsed_url.netloc, parsed_url.path,
                    parsed_url.params, query_string, parsed_url.fragment
                ))

                try:
                    resp = requests.get(
                        test_url,
                        headers=self.config.headers,
                        verify=self.config.verify_ssl,
                        timeout=self.probe_config.timeout
                    )
                    # 응답 본문에 페이로드가 필터링(인코딩)되지 않고 그대로 반영되는지 확인
                    if payload in resp.text:
                        findings.append({
                            "type": "Cross-Site Scripting (XSS)",
                            "parameter": param,
                            "payload": payload,
                            "url": test_url,
                            "severity": "Medium"
                        })
                except requests.RequestException as e:
                    logger.debug(f"XSS probe failed for {test_url}: {e}")

        return findings

    def _test_post_injection(
            self,
            target_url: str,
            post_data: Dict[str, Any],
            *,
            as_json: bool = False,
    ) -> List[Dict[str, Any]]:
        findings: List[Dict[str, Any]] = []
        if not isinstance(post_data, dict) or not post_data:
            return findings

        headers = dict(self.config.headers or {})
        ct_val = str(headers.get("Content-Type") or headers.get("content-type") or "").lower()
        use_json = as_json or ("application/json" in ct_val)

        db_errors = [
            "sql syntax",
            "mysql_fetch",
            "syntax error",
            "ora-01756",
            "unclosed quotation mark",
        ]

        for param in post_data:
            for payload in self.probe_config.sqli_payloads:
                if self.cancel_flag():
                    return findings

                test_data = dict(post_data)
                test_data[param] = payload

                try:
                    resp = requests.post(
                        target_url,
                        json=test_data if use_json else None,
                        data=None if use_json else test_data,
                        headers=headers,
                        verify=self.config.verify_ssl,
                        timeout=self.probe_config.timeout,
                    )

                    body_low = (resp.text or "").lower()
                    if any(err in body_low for err in db_errors):
                        findings.append({
                            "type": "SQL Injection (POST)",
                            "parameter": param,
                            "payload": payload,
                            "url": target_url,
                            "severity": "High",
                        })
                except requests.RequestException as e:
                    logger.debug(f"POST active probe failed for {target_url}: {e}")

        return findings

def _test_post_injection(
        self,
        target_url: str,
        post_data: Dict[str, Any],
        *,
        as_json: bool = False,
) -> List[Dict[str, Any]]:
    findings: List[Dict[str, Any]] = []
    if not isinstance(post_data, dict) or not post_data:
        return findings

    headers = dict(self.config.headers or {})
    ct_val = str(headers.get("Content-Type") or headers.get("content-type") or "").lower()
    use_json = as_json or ("application/json" in ct_val)

    db_errors = [
        "sql syntax",
        "mysql_fetch",
        "syntax error",
        "ora-01756",
        "unclosed quotation mark",
    ]

    for param in post_data:
        for payload in self.probe_config.sqli_payloads:
            if self.cancel_flag():
                return findings

            test_data = dict(post_data)
            test_data[param] = payload

            try:
                resp = requests.post(
                    target_url,
                    json=test_data if use_json else None,
                    data=None if use_json else test_data,
                    headers=headers,
                    verify=self.config.verify_ssl,
                    timeout=self.probe_config.timeout,
                )

                body_low = (resp.text or "").lower()
                if any(err in body_low for err in db_errors):
                    findings.append({
                        "type": "SQL Injection (POST)",
                        "parameter": param,
                        "payload": payload,
                        "url": target_url,
                        "severity": "High",
                    })
            except requests.RequestException as e:
                logger.debug(f"POST active probe failed for {target_url}: {e}")

    return findings

def run_probes(
        self,
        crawl_results: Dict[str, Any],
        on_progress: Optional[Callable[[str, int, str], None]] = None,
) -> Dict[str, Any]:
    if not self.probe_config.enabled:
        return {"status": "disabled", "findings": []}

    if on_progress:
        on_progress("active_probe", 0, "Starting advanced active vulnerability scanning (GET & POST)...")

    all_findings: List[Dict[str, Any]] = []

    targets = crawl_results.get("targets") or []
    if not targets:
        targets = [{"url": self.config.target_url, "method": "GET"}]

    for t in targets:
        if self.cancel_flag():
            break

        base_u = str(t.get("url") or "").strip()
        method = str(t.get("method") or "GET").upper()
        q_params = t.get("query_params") or {}
        raw_post = t.get("form_data")
        if raw_post is None:
            raw_post = t.get("body_params")

        if not base_u:
            continue

        # 1. GET 방식 프로빙
        if method == "GET" or q_params:
            if q_params:
                qs = urllib.parse.urlencode(
                    {k: (v[0] if isinstance(v, list) and v else "1") for k, v in q_params.items()}
                )
                sep = "&" if "?" in base_u else "?"
                test_url = f"{base_u}{sep}{qs}"
            else:
                test_url = base_u

            all_findings.extend(self._test_sql_injection(test_url))
            all_findings.extend(self._test_xss(test_url))

        # 2. POST 방식 프로빙
        if method == "POST" or raw_post:
            if isinstance(raw_post, dict):
                post_payload = {k: (v if v else "test") for k, v in raw_post.items()}
            elif isinstance(raw_post, (list, tuple)):
                post_payload = {str(k): "test" for k in raw_post if str(k).strip()}
            else:
                post_payload = {}

            if post_payload:
                c_type = str(t.get("content_type") or "")
                all_findings.extend(
                    self._test_post_injection(
                        base_u,
                        post_payload,
                        as_json=("application/json" in c_type.lower()),
                    )
                )

    if on_progress:
        on_progress(
            "active_probe",
            100,
            f"Active probe completed. Found {len(all_findings)} potential issues.",
        )

    return {
        "status": "completed",
        "findings": all_findings,
    }

class SurfaceAuditOrchestrator:
    """Combines read-only discovery, passive auditing, and active vulnerability fuzzing."""

    def __init__(
            self,
            config: SurfaceAuditConfig,
            active_config: Optional[ActiveProbeConfig] = None,
            cancel_flag: Optional[Callable[[], bool]] = None,
    ) -> None:
        self.config = config
        self.active_config = active_config or ActiveProbeConfig()
        self.cancel_flag = cancel_flag or (lambda: False)

    def _collect_baseline(
            self, on_progress: Optional[Callable[[str, int, str], None]] = None
    ) -> Dict[str, Any]:
        return discover_surface(
            root_url=self.config.target_url,
            headers=self.config.headers,
            cancel_flag=self.cancel_flag,
            on_progress=on_progress,
        )

    def run(
            self, on_progress: Optional[Callable[[str, int, str], None]] = None
    ) -> Dict[str, Any]:
        # 1. Baseline 수집
        baseline = self._collect_baseline(on_progress=on_progress)

        # 2. 웹 크롤링을 통한 서피스 확장
        crawler = TargetCrawler(
            CrawlConfig(
                start_url=self.config.target_url,
                max_pages=self.config.max_pages,
                max_depth=self.config.max_depth,
                delay_ms=self.config.delay_ms,
                headers=self.config.headers,
                probe_openapi=self.config.probe_openapi,
                verify_ssl=self.config.verify_ssl,
            ),
            cancel_flag=self.cancel_flag,
        )
        crawl_res = crawler.run(on_progress=on_progress)

        # 3. 패시브 감사 수행
        snap = baseline.get("baseline") or {}
        passive = audit_http_entry(
            {
                "url": snap.get("final_url") or self.config.target_url,
                "status": snap.get("status") or 0,
                "mime_type": snap.get("content_type") or "",
                "response_headers": snap.get("headers") or {},
            }
        )

        # 4. 액티브 취약점 프로빙 (신규 추가)
        active_engine = ActiveVulnProbeEngine(self.config, self.active_config, self.cancel_flag)
        active_audit = active_engine.run_probes(crawl_res, on_progress=on_progress)

        return {
            "baseline": baseline,
            "crawl": crawl_res,
            "passive_audit": passive,
            "active_audit": active_audit, # 결과에 액티브 프로빙 리포트 병합
        }