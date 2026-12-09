"""Read-only web site & API surface discovery package for Good ETC."""
from .discovery import DiscoveryConfig, discover_surface
from .target_crawler import CrawlConfig, TargetCrawler

__all__ = [
    "CrawlConfig",
    "TargetCrawler",
    "DiscoveryConfig",
    "discover_surface",
]
