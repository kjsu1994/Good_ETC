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
        "'+OR+'1'='1",
        "'%20OR%20'1'='1",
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
                    db_errors = ["sql syntax", "mysql_fetch", "syntax error", "ORA-01756", "unclosed quotation mark"]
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

    def run_probes(
            self,
            crawl_results: Dict[str, Any],
            on_progress: Optional[Callable[[str, int, str], None]] = None,
    ) -> Dict[str, Any]:
        if not self.probe_config.enabled:
            return {"status": "disabled", "findings": []}

        if on_progress:
            on_progress("active_probe", 0, "Starting active vulnerability scanning...")

        all_findings: List[Dict[str, Any]] = []

        # === [교체되는 부분] targets에서 쿼리 파라미터 포함 URL 복원 ===
        discovered_urls: List[str] = []
        for t in crawl_results.get("targets", []):
            base_u = str(t.get("url") or "").strip()
            q_params = t.get("query_params") or {}
            if not base_u:
                continue
            if q_params:
                qs = urllib.parse.urlencode(
                    {k: (v[0] if isinstance(v, list) and v else "1") for k, v in q_params.items()}
                )
                sep = "&" if "?" in base_u else "?"
                discovered_urls.append(f"{base_u}{sep}{qs}")
            else:
                discovered_urls.append(base_u)

        if not discovered_urls:
            discovered_urls = [self.config.target_url]
        # ==========================================================

        # 아래 반복문과 진행률 보고는 기존 그대로 유지
        for url in discovered_urls:
            if self.cancel_flag():
                break

            # SQL 인젝션 프로브 수행
            sqli_results = self._test_sql_injection(url)
            all_findings.extend(sqli_results)

            # XSS 프로브 수행 (추가)
            xss_results = self._test_xss(url)
            all_findings.extend(xss_results)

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