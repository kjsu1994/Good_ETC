from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable, Dict, Optional

try:
    from pylauncher.activeauto.discovery import discover_surface
    from pylauncher.activeauto.target_crawler import CrawlConfig, TargetCrawler
    from pylauncher.security_audit import audit_http_entry
except ImportError:
    from activeauto.discovery import discover_surface  # type: ignore
    from activeauto.target_crawler import CrawlConfig, TargetCrawler  # type: ignore
    from security_audit import audit_http_entry  # type: ignore


@dataclass
class SurfaceAuditConfig:
    target_url: str
    max_pages: int = 25
    max_depth: int = 2
    delay_ms: int = 100
    probe_openapi: bool = True
    verify_ssl: bool = True
    headers: Dict[str, str] = field(default_factory=dict)


class PassiveSurfaceOrchestrator:
    """Combines read-only surface discovery with passive security auditing."""

    def __init__(
        self,
        config: SurfaceAuditConfig,
        cancel_flag: Optional[Callable[[], bool]] = None,
    ) -> None:
        self.config = config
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
        baseline = self._collect_baseline(on_progress=on_progress)
        crawl_res = TargetCrawler(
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
        ).run(on_progress=on_progress)

        snap = baseline.get("baseline") or {}
        passive = audit_http_entry(
            {
                "url": snap.get("final_url") or self.config.target_url,
                "status": snap.get("status") or 0,
                "mime_type": snap.get("content_type") or "",
                "response_headers": snap.get("headers") or {},
            }
        )
        return {
            "baseline": baseline,
            "crawl": crawl_res,
            "passive_audit": passive,
        }
