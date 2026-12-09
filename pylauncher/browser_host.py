#!/usr/bin/env python3
"""Good ETC Lightweight Native Multi-Tab WebView2 Browser Host.

Uses Windows built-in Microsoft Edge WebView2 via pythonnet/WinForms so every
website (Google, Naver, YouTube, GitHub, enterprise groupware/ERP) works with
full compatibility while eliminating Chrome's background bloat via:
  - Native CoreWebView2.TrySuspendAsync() auto-sleep for inactive tabs
  - One-click Memory Sweep + live process-tree RAM readout
  - Engine-level WebResourceRequested ad/tracker blocking
  - Non-user-initiated forced-redirect & popup spam protection
  - Per-tab InPrivate (Incognito) mode, drag-and-drop & clean downloads
  - Good ETC pinned home tab with live Dark/Light theme & favorites bridge
"""

from __future__ import annotations

import base64
import contextlib
import ctypes
import ctypes.wintypes as wintypes
import json
import os
import re
import sys
import threading
import time
import traceback
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Optional
from urllib.parse import parse_qsl, quote_plus, urljoin, urlparse

try:
    from pylauncher.security_audit import (
        audit_http_entry,
        format_security_report_markdown,
        parse_set_cookie_flags,
        summarize_session_audit,
    )
except ImportError:
    from security_audit import (  # type: ignore
        audit_http_entry,
        format_security_report_markdown,
        parse_set_cookie_flags,
        summarize_session_audit,
    )


DOM_SECURITY_AUDIT_JS = r"""
(function () {
  try {
    const findings = [];
    const loc = window.location;
    const isHttps = loc.protocol === "https:";
    const isHttp = loc.protocol === "http:";
    const pageUrl = loc.href;

    function scanDoc(doc, docUrl) {
      if (!doc) return;
      // 1. Password inputs on cleartext HTTP
      if (isHttp) {
        const pwInputs = doc.querySelectorAll('input[type="password"]');
        if (pwInputs.length > 0) {
          findings.push({
            id: "dom_http_password_form",
            category: "전송 보안",
            severity: "high",
            title: "평문 HTTP 페이지에 비밀번호 입력 폼 존재 (" + pwInputs.length + "개)",
            evidence: "HTTP 환경(" + docUrl + ")에서 비밀번호 입력 필드가 평문 전송될 위험이 있습니다.",
            remediation: "로그인·회원가입·비밀번호 변경 페이지는 반드시 HTTPS로 제공하세요.",
            owasp: "A02:2021 Cryptographic Failures",
            url: docUrl
          });
        }
      }
      // 2. Mixed Content on HTTPS pages
      if (isHttps) {
        const mixed = [];
        doc.querySelectorAll("script[src], img[src], iframe[src], link[href], form[action]").forEach(function (el) {
          const attr = el.getAttribute("src") || el.getAttribute("href") || el.getAttribute("action") || "";
          if (/^http:\/\//i.test(attr.trim())) {
            mixed.push(el.tagName.toLowerCase() + ": " + attr.trim().slice(0, 90));
          }
        });
        if (mixed.length > 0) {
          findings.push({
            id: "dom_mixed_content",
            category: "전송 보안",
            severity: "high",
            title: "HTTPS 페이지 내 HTTP 리소스 혼용 (Mixed Content " + mixed.length + "건)",
            evidence: mixed.slice(0, 3).join(", "),
            remediation: "모든 외부 스크립트·이미지·iframe·form 주소를 HTTPS로 통일하고 CSP upgrade-insecure-requests를 적용하세요.",
            owasp: "A02:2021 Cryptographic Failures",
            url: docUrl
          });
        }
      }
      // 3. target="_blank" without rel="noopener"
      let unsafeBlank = 0;
      doc.querySelectorAll('a[target="_blank"]').forEach(function (a) {
        const rel = (a.getAttribute("rel") || "").toLowerCase();
        if (!rel.includes("noopener") && !rel.includes("noreferrer")) {
          unsafeBlank += 1;
        }
      });
      if (unsafeBlank > 0) {
        findings.push({
          id: "dom_target_blank_noopener",
          category: "DOM 위생",
          severity: "low",
          title: 'target="_blank" 링크에 rel="noopener noreferrer" 누락 (' + unsafeBlank + "개)",
          evidence: "구형 브라우저 환경에서 역탭내빙(Reverse Tabnabbing) 위험이 있을 수 있습니다.",
          remediation: '새 탭으로 열리는 외부 링크에 rel="noopener noreferrer" 속성을 추가하세요.',
          owasp: "A05:2021 Security Misconfiguration",
          url: docUrl
        });
      }
      // 4. External scripts without SRI integrity
      let noSri = 0;
      doc.querySelectorAll("script[src]").forEach(function (s) {
        const src = (s.getAttribute("src") || "").trim();
        if (/^https?:\/\//i.test(src) && !src.startsWith(loc.origin) && !s.getAttribute("integrity")) {
          noSri += 1;
        }
      });
      if (noSri > 0) {
        findings.push({
          id: "dom_external_script_no_sri",
          category: "DOM 위생",
          severity: "info",
          title: "외부 CDN 스크립트에 SRI(integrity) 속성 미적용 (" + noSri + "개)",
          evidence: "외부 도메인 스크립트가 변조될 경우를 대비한 무결성 검증(Subresource Integrity)이 없습니다.",
          remediation: "고정 버전 CDN 스크립트에는 integrity 및 crossorigin 속성을 추가하는 것을 권장합니다.",
          owasp: "A08:2021 Software and Data Integrity Failures",
          url: docUrl
        });
      }
    }

    scanDoc(document, pageUrl);
    document.querySelectorAll("iframe").forEach(function (fr) {
      try {
        if (fr.contentDocument) scanDoc(fr.contentDocument, fr.src || pageUrl);
      } catch (_e) {}
    });

    if (window.chrome && window.chrome.webview) {
      window.chrome.webview.postMessage(JSON.stringify({
        type: "goodetc:dom-security-result",
        url: pageUrl,
        findings: findings
      }));
    }
  } catch (_e) {}
})();
"""


# =========================================================================
# Pure, GUI-Independent Helpers (100% Unit-Testable)
# =========================================================================

AD_TRACKER_DOMAINS: frozenset[str] = frozenset(
    {
        "doubleclick.net",
        "googlesyndication.com",
        "googleadservices.com",
        "adservice.google.com",
        "pagead2.googlesyndication.com",
        "tpc.googlesyndication.com",
        "google-analytics.com",
        "googletagmanager.com",
        "taboola.com",
        "outbrain.com",
        "criteo.com",
        "criteo.net",
        "adnxs.com",
        "pubmatic.com",
        "rubiconproject.com",
        "openx.net",
        "casalemedia.com",
        "scorecardresearch.com",
        "quantserve.com",
        "hotjar.com",
        "clarity.ms",
        "ads-twitter.com",
        "ad.doubleclick.net",
        "ads.naver.com",
        "adcr.naver.com",
        "veta.naver.com",
        "siape.veta.naver.com",
        "gfp.veta.naver.com",
        "ad.daum.net",
        "display.ad.daum.net",
        "adex.ednplus.com",
        "realclick.co.kr",
        "mobon.net",
        "mediacategory.com",
        "popads.net",
        "popcash.net",
        "propellerads.com",
        "exoclick.com",
        "mgid.com",
        "revcontent.com",
        "zedo.com",
        "adroll.com",
        "moatads.com",
        "adsrvr.org",
        "amazon-adsystem.com",
        "bing.com/bat.js",
        "bat.bing.com",
        "analytics.tiktok.com",
        "pixel.facebook.com",
        "static.doubleclick.net",
        "googleads.g.doubleclick.net",
        "s0.2mdn.net",
    }
)

YOUTUBE_HOSTS: frozenset[str] = frozenset(
    {
        "youtube.com",
        "www.youtube.com",
        "m.youtube.com",
        "music.youtube.com",
        "youtube-nocookie.com",
        "www.youtube-nocookie.com",
    }
)

YOUTUBE_AD_PATH_PREFIXES: tuple[str, ...] = (
    "/api/stats/ads",
    "/pagead/",
    "/ptracking",
    "/get_midroll_info",
    "/pcs/activeview",
    "/youtubei/v1/log_event",
    "/api/stats/qoe?adformat=",
)

YOUTUBE_ADBLOCK_JS = r"""
(function () {
  if (window.__GOOD_ETC_YT_ADBLOCK_INSTALLED__) return;
  window.__GOOD_ETC_YT_ADBLOCK_INSTALLED__ = true;
  if (typeof window.__GOOD_ETC_ADBLOCK__ === "undefined") {
    window.__GOOD_ETC_ADBLOCK__ = true;
  }

  const host = (window.location && window.location.hostname || "").toLowerCase();
  const isYouTube =
    host === "youtube.com" ||
    host.endsWith(".youtube.com") ||
    host === "youtube-nocookie.com" ||
    host.endsWith(".youtube-nocookie.com");
  if (!isYouTube) return;

  const STYLE_ID = "goodetc-yt-adblock-style";
  const COSMETIC_CSS = `
    ytd-ad-slot-renderer,
    ytd-in-feed-ad-layout-renderer,
    ytd-promoted-sparkles-web-renderer,
    ytd-promoted-sparkles-text-search-renderer,
    ytd-promoted-video-renderer,
    ytd-display-ad-renderer,
    ytd-banner-promo-renderer,
    ytd-banner-promo-renderer-background,
    ytd-companion-slot-renderer,
    ytd-player-legacy-desktop-watch-ads-renderer,
    ytd-action-companion-ad-renderer,
    ytd-merch-shelf-renderer,
    ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-ads"],
    ytd-reel-video-renderer:has(ytd-ad-slot-renderer),
    #masthead-ad,
    #player-ads,
    #offer-module,
    .ytp-ad-module,
    .ytp-ad-overlay-container,
    .ytp-ad-message-container,
    .ytp-ad-image-overlay,
    .ytp-ad-text-overlay,
    .ytd-mealbar-promo-renderer,
    yt-mealbar-promo-renderer,
    tp-yt-paper-dialog:has(ytd-enforcement-message-view-model),
    ytd-enforcement-message-view-model {
      display: none !important;
      visibility: hidden !important;
    }
  `;

  function syncStyle() {
    const enabled = window.__GOOD_ETC_ADBLOCK__ !== false;
    let styleEl = document.getElementById(STYLE_ID);
    if (enabled) {
      if (!styleEl && (document.head || document.documentElement)) {
        styleEl = document.createElement("style");
        styleEl.id = STYLE_ID;
        styleEl.textContent = COSMETIC_CSS;
        (document.head || document.documentElement).appendChild(styleEl);
      }
    } else if (styleEl) {
      styleEl.remove();
    }
  }

  function stripYouTubeAdFields(obj) {
    if (!obj || typeof obj !== "object") return obj;
    try {
      delete obj.adPlacements;
      delete obj.playerAds;
      delete obj.adSlots;
      delete obj.adBreakHeartbeatParams;
      if (obj.auxiliaryUi && obj.auxiliaryUi.messageRenderers && obj.auxiliaryUi.messageRenderers.bkaEnforcementMessageViewModel) {
        delete obj.auxiliaryUi.messageRenderers.bkaEnforcementMessageViewModel;
      }
    } catch (_e) {}
    return obj;
  }

  // Layer 2: Strip ad payloads from YouTube API responses (fetch)
  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = function (input, init) {
      const p = origFetch.apply(this, arguments);
      if (window.__GOOD_ETC_ADBLOCK__ === false) return p;
      const url = typeof input === "string" ? input : (input && input.url) || "";
      if (!/\/youtubei\/v1\/(player|next|browse|search)/i.test(url)) return p;
      return p.then(function (resp) {
        try {
          const ct = (resp.headers && resp.headers.get("content-type")) || "";
          if (!ct.includes("application/json")) return resp;
          return resp.clone().json().then(function (data) {
            stripYouTubeAdFields(data);
            const headers = new Headers(resp.headers);
            headers.delete("content-length");
            return new Response(JSON.stringify(data), {
              status: resp.status,
              statusText: resp.statusText,
              headers: headers,
            });
          }).catch(function () { return resp; });
        } catch (_e) {
          return resp;
        }
      });
    };
  }

  // Strip initial player response if already defined
  try {
    if (window.ytInitialPlayerResponse) {
      stripYouTubeAdFields(window.ytInitialPlayerResponse);
    }
  } catch (_e) {}

  // Layer 3: Auto-skip / fast-forward in-player video ads & restore audio/speed
  let adWasActive = false;
  let savedMuted = false;
  let savedRate = 1.0;

  function sweepAds() {
    syncStyle();
    if (window.__GOOD_ETC_ADBLOCK__ === false) {
      if (adWasActive) {
        const v = document.querySelector("video.html5-main-video");
        if (v) {
          v.muted = savedMuted;
          v.playbackRate = savedRate || 1.0;
        }
        adWasActive = false;
      }
      return;
    }

    // Dismiss YouTube anti-adblock enforcement popup if present
    const enforce = document.querySelector("ytd-enforcement-message-view-model");
    if (enforce) {
      const dlg = enforce.closest("tp-yt-paper-dialog") || enforce;
      try { dlg.remove(); } catch (_e) {}
      const backdrop = document.querySelector("tp-yt-iron-overlay-backdrop");
      if (backdrop) {
        try { backdrop.remove(); } catch (_e) {}
      }
      const vPlay = document.querySelector("video.html5-main-video");
      if (vPlay && vPlay.paused) {
        try { vPlay.play().catch(function () {}); } catch (_e) {}
      }
    }

    const player = document.querySelector("#movie_player");
    const video = document.querySelector("video.html5-main-video");
    const isAdShowing = !!(
      player &&
      (player.classList.contains("ad-showing") ||
        player.classList.contains("ad-interrupting") ||
        document.querySelector(".ytp-ad-player-overlay, .ytp-ad-player-overlay-layout"))
    );

    if (isAdShowing) {
      if (!adWasActive && video) {
        adWasActive = true;
        savedMuted = !!video.muted;
        savedRate = video.playbackRate && video.playbackRate <= 4 ? video.playbackRate : 1.0;
      }
      const skipSelectors = [
        ".ytp-skip-ad-button",
        ".ytp-ad-skip-button",
        ".ytp-ad-skip-button-modern",
        ".ytp-ad-skip-button-slot button",
        "button.ytp-ad-overlay-close-button",
      ];
      for (let i = 0; i < skipSelectors.length; i++) {
        const btn = document.querySelector(skipSelectors[i]);
        if (btn && btn.offsetParent !== null) {
          try { btn.click(); } catch (_e) {}
        }
      }
      if (video) {
        try { video.muted = true; } catch (_e) {}
        if (Number.isFinite(video.duration) && video.duration > 0.2 && video.currentTime < video.duration - 0.1) {
          try { video.currentTime = Math.max(0, video.duration - 0.05); } catch (_e) {}
        }
        try { video.playbackRate = 16; } catch (_e) {}
      }
    } else if (adWasActive) {
      adWasActive = false;
      if (video) {
        try {
          video.muted = savedMuted;
          video.playbackRate = savedRate || 1.0;
        } catch (_e) {}
      }
    }
  }

  window.__goodEtcSyncAdblock = sweepAds;
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", sweepAds, { once: true });
  } else {
    sweepAds();
  }
  setInterval(sweepAds, 250);
})();
"""

DISALLOWED_REDIRECT_SCHEMES: frozenset[str] = frozenset(
    {"vbscript", "ms-msdt", "search-ms", "ms-officecmd", "javascript"}
)

_IP_HOST_RE = re.compile(
    r"^(localhost|\d{1,3}(?:\.\d{1,3}){3})(:\d+)?(/.*)?$", re.IGNORECASE
)
_DOMAIN_LIKE_RE = re.compile(
    r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9-]{2,})+(?::\d+)?(?:/.*)?$",
    re.IGNORECASE,
)


def normalize_navigation_input(raw: str, search_engine: str = "google") -> str:
    """Turn an omnibox entry into a valid URL or search query URL."""
    text = str(raw or "").strip()
    if not text:
        return "about:blank"

    low = text.lower()
    if low.startswith(("http://", "https://", "about:", "file://")):
        return text

    if " " not in text:
        if _IP_HOST_RE.match(text):
            return f"http://{text}"
        if _DOMAIN_LIKE_RE.match(text):
            return f"https://{text}"

    q = quote_plus(text)
    if search_engine == "naver":
        return f"https://search.naver.com/search.naver?query={q}"
    return f"https://www.google.com/search?q={q}"


def _extract_host(url: str) -> str:
    try:
        return (urlparse(str(url or "")).hostname or "").lower()
    except Exception:
        return ""


def _host_matches_domain_set(host: str, domain_set: frozenset[str]) -> bool:
    if not host:
        return False
    if host in domain_set:
        return True
    parts = host.split(".")
    for i in range(1, len(parts) - 1):
        suffix = ".".join(parts[i:])
        if suffix in domain_set:
            return True
    return False


def is_local_or_private_host(host: str) -> bool:
    if not host:
        return False
    h = host.lower()
    if h in {"localhost", "127.0.0.1", "::1"}:
        return True
    if h.startswith(("192.168.", "10.")):
        return True
    if h.startswith("172."):
        parts = h.split(".")
        if len(parts) >= 2 and parts[1].isdigit() and 16 <= int(parts[1]) <= 31:
            return True
    return False


def is_youtube_ad_request(url: str) -> bool:
    """Return True for YouTube first-party ad/tracking endpoints while preserving playback."""
    try:
        parsed = urlparse(str(url or ""))
    except Exception:
        return False
    host = (parsed.hostname or "").lower()
    if host not in YOUTUBE_HOSTS and not host.endswith(".youtube.com"):
        return False
    path_and_query = (parsed.path or "").lower()
    if parsed.query:
        path_and_query = f"{path_and_query}?{parsed.query.lower()}"
    return any(path_and_query.startswith(prefix) for prefix in YOUTUBE_AD_PATH_PREFIXES)


def is_blocked_resource(url: str, page_host: str = "") -> bool:
    """Return True if a sub-resource URL matches the lightweight ad/tracker list."""
    host = _extract_host(url)
    if not host or is_local_or_private_host(host):
        return False
    if is_youtube_ad_request(url):
        return True
    if page_host and host == page_host.lower():
        return False
    return _host_matches_domain_set(host, AD_TRACKER_DOMAINS)


def is_suspicious_redirect(
    target_url: str,
    current_url: str = "",
    *,
    is_user_initiated: bool = True,
) -> bool:
    """Detect malicious/ad-hijack automatic redirects while allowing normal browsing."""
    raw = str(target_url or "").strip()
    if not raw:
        return False
    try:
        parsed = urlparse(raw)
    except Exception:
        return False

    scheme = (parsed.scheme or "").lower()
    if scheme in DISALLOWED_REDIRECT_SCHEMES:
        return True

    if is_user_initiated:
        return False

    target_host = (parsed.hostname or "").lower()
    current_host = _extract_host(current_url)
    if not target_host or target_host == current_host:
        return False
    if is_local_or_private_host(target_host):
        return False

    # Block automatic non-user-initiated redirects to ad/hijack domains
    return _host_matches_domain_set(target_host, AD_TRACKER_DOMAINS)


def format_ram_mb(byte_count: int) -> str:
    mb = max(0, int(byte_count)) / (1024 * 1024)
    if mb >= 1024:
        return f"{mb / 1024:.1f}GB"
    return f"{int(round(mb))}MB"


def get_process_tree_ram_bytes() -> int:
    """Measure Working Set RAM of this process + child WebView2 processes on Windows."""
    if os.name != "nt":
        return 0
    try:
        kernel32 = ctypes.windll.kernel32
        psapi = ctypes.windll.psapi

        TH32CS_SNAPPROCESS = 0x00000002
        PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
        PROCESS_VM_READ = 0x0010

        class PROCESSENTRY32W(ctypes.Structure):
            _fields_ = [
                ("dwSize", wintypes.DWORD),
                ("cntUsage", wintypes.DWORD),
                ("th32ProcessID", wintypes.DWORD),
                ("th32DefaultHeapID", ctypes.POINTER(ctypes.c_ulong)),
                ("th32ModuleID", wintypes.DWORD),
                ("cntThreads", wintypes.DWORD),
                ("th32ParentProcessID", wintypes.DWORD),
                ("pcPriClassBase", wintypes.LONG),
                ("dwFlags", wintypes.DWORD),
                ("szExeFile", wintypes.WCHAR * 260),
            ]

        class PROCESS_MEMORY_COUNTERS(ctypes.Structure):
            _fields_ = [
                ("cb", wintypes.DWORD),
                ("PageFaultCount", wintypes.DWORD),
                ("PeakWorkingSetSize", ctypes.c_size_t),
                ("WorkingSetSize", ctypes.c_size_t),
                ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                ("PagefileUsage", ctypes.c_size_t),
                ("PeakPagefileUsage", ctypes.c_size_t),
            ]

        snap = kernel32.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)
        if snap == wintypes.HANDLE(-1).value:
            return 0

        children_map: dict[int, list[int]] = {}
        try:
            entry = PROCESSENTRY32W()
            entry.dwSize = ctypes.sizeof(PROCESSENTRY32W)
            ok = kernel32.Process32FirstW(snap, ctypes.byref(entry))
            while ok:
                children_map.setdefault(entry.th32ParentProcessID, []).append(
                    entry.th32ProcessID
                )
                ok = kernel32.Process32NextW(snap, ctypes.byref(entry))
        finally:
            kernel32.CloseHandle(snap)

        my_pid = os.getpid()
        tree_pids: set[int] = set()
        stack = [my_pid]
        while stack:
            pid = stack.pop()
            if pid in tree_pids:
                continue
            tree_pids.add(pid)
            stack.extend(children_map.get(pid, ()))

        total = 0
        pmc = PROCESS_MEMORY_COUNTERS()
        pmc.cb = ctypes.sizeof(PROCESS_MEMORY_COUNTERS)
        for pid in tree_pids:
            handle = kernel32.OpenProcess(
                PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_VM_READ, False, pid
            )
            if not handle:
                continue
            try:
                if psapi.GetProcessMemoryInfo(handle, ctypes.byref(pmc), pmc.cb):
                    total += int(pmc.WorkingSetSize)
            finally:
                kernel32.CloseHandle(handle)
        return total
    except Exception:
        return 0


def _apply_windows_dark_titlebar(hwnd: int, dark: bool) -> None:
    if os.name != "nt" or not hwnd:
        return
    try:
        dwmapi = ctypes.windll.dwmapi
        val = ctypes.c_int(1 if dark else 0)
        # DWMWA_USE_IMMERSIVE_DARK_MODE = 20 (Win10 2004+ / Win11)
        res = dwmapi.DwmSetWindowAttribute(
            wintypes.HWND(hwnd), 20, ctypes.byref(val), ctypes.sizeof(val)
        )
        if res != 0:
            dwmapi.DwmSetWindowAttribute(
                wintypes.HWND(hwnd), 19, ctypes.byref(val), ctypes.sizeof(val)
            )
    except Exception:
        pass


def _enable_high_dpi() -> None:
    if os.name != "nt":
        return
    try:
        # DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
        ctypes.windll.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
    except Exception:
        try:
            ctypes.windll.shcore.SetProcessDpiAwareness(2)
        except Exception:
            pass


def _default_profile_dir() -> Path:
    base = os.environ.get("APPDATA") or str(Path.home())
    path = Path(base) / "GoodETC" / "BrowserProfile"
    path.mkdir(parents=True, exist_ok=True)
    return path


def _default_downloads_dir() -> Path:
    dl = Path.home() / "Downloads"
    dl.mkdir(parents=True, exist_ok=True)
    return dl


# =========================================================================
# Windows DPAPI Encrypted Local Password Vault (0 MB idle overhead)
# =========================================================================

class _DATA_BLOB(ctypes.Structure):
    _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_byte))]


def dpapi_encrypt(plaintext: bytes) -> bytes:
    """Encrypt bytes bound to the current Windows user account via DPAPI."""
    if os.name != "nt" or not plaintext:
        return plaintext
    buf = ctypes.create_string_buffer(plaintext, len(plaintext))
    in_blob = _DATA_BLOB(len(plaintext), ctypes.cast(buf, ctypes.POINTER(ctypes.c_byte)))
    out_blob = _DATA_BLOB()
    ok = ctypes.windll.crypt32.CryptProtectData(
        ctypes.byref(in_blob),
        "GoodETC_Vault",
        None,
        None,
        None,
        0x01,  # CRYPTPROTECT_UI_FORBIDDEN
        ctypes.byref(out_blob),
    )
    if not ok:
        raise OSError("CryptProtectData failed")
    try:
        return ctypes.string_at(out_blob.pbData, out_blob.cbData)
    finally:
        ctypes.windll.kernel32.LocalFree(out_blob.pbData)


def dpapi_decrypt(blob: bytes) -> bytes:
    """Decrypt bytes previously protected by dpapi_encrypt."""
    if os.name != "nt" or not blob:
        return blob
    buf = ctypes.create_string_buffer(blob, len(blob))
    in_blob = _DATA_BLOB(len(blob), ctypes.cast(buf, ctypes.POINTER(ctypes.c_byte)))
    out_blob = _DATA_BLOB()
    ok = ctypes.windll.crypt32.CryptUnprotectData(
        ctypes.byref(in_blob),
        None,
        None,
        None,
        None,
        0x01,  # CRYPTPROTECT_UI_FORBIDDEN
        ctypes.byref(out_blob),
    )
    if not ok:
        raise OSError("CryptUnprotectData failed")
    try:
        return ctypes.string_at(out_blob.pbData, out_blob.cbData)
    finally:
        ctypes.windll.kernel32.LocalFree(out_blob.pbData)


def normalize_credential_origin(url: str) -> str:
    try:
        p = urlparse((url or "").strip())
        if p.scheme in ("http", "https") and p.netloc:
            return f"{p.scheme.lower()}://{p.netloc.lower()}"
    except Exception:
        pass
    return ""


def classify_credential_change(
    entries: list[dict[str, Any]],
    origin: str,
    username: str,
    password: str,
) -> str:
    """Classify a submitted login as 'new', 'updated' (password changed), or 'unchanged'."""
    norm_origin = normalize_credential_origin(origin)
    norm_user = (username or "").strip()
    if not norm_origin or not norm_user or not password:
        return "unchanged"
    for item in entries:
        if (
            str(item.get("origin") or "").lower() == norm_origin
            and str(item.get("username") or "").strip() == norm_user
        ):
            if str(item.get("password") or "") == password:
                return "unchanged"
            return "updated"
    return "new"


def upsert_credential(
    entries: list[dict[str, Any]],
    origin: str,
    username: str,
    password: str,
) -> list[dict[str, Any]]:
    """Insert or update a saved credential entry for (origin, username)."""
    norm_origin = normalize_credential_origin(origin)
    norm_user = (username or "").strip()
    if not norm_origin or not norm_user or not password:
        return list(entries)
    now_ts = int(time.time())
    updated_list: list[dict[str, Any]] = []
    replaced = False
    for item in entries:
        if (
            str(item.get("origin") or "").lower() == norm_origin
            and str(item.get("username") or "").strip() == norm_user
        ):
            updated_list.append(
                {
                    "origin": norm_origin,
                    "host": _extract_host(norm_origin),
                    "username": norm_user,
                    "password": password,
                    "updated_at": now_ts,
                }
            )
            replaced = True
        else:
            updated_list.append(dict(item))
    if not replaced:
        updated_list.append(
            {
                "origin": norm_origin,
                "host": _extract_host(norm_origin),
                "username": norm_user,
                "password": password,
                "updated_at": now_ts,
            }
        )
    return updated_list


class PasswordVault:
    """DPAPI-encrypted local credential store."""

    def __init__(self, path: Optional[Path] = None) -> None:
        self._path = path or (_default_profile_dir().parent / "vault.dpapi")
        self._entries: list[dict[str, Any]] = self._load()

    def _load(self) -> list[dict[str, Any]]:
        try:
            if not self._path.is_file():
                return []
            raw = self._path.read_bytes()
            if not raw:
                return []
            plain = dpapi_decrypt(raw)
            data = json.loads(plain.decode("utf-8"))
            return data if isinstance(data, list) else []
        except Exception:
            return []

    def _save(self) -> None:
        try:
            self._path.parent.mkdir(parents=True, exist_ok=True)
            payload = json.dumps(self._entries, ensure_ascii=False).encode("utf-8")
            self._path.write_bytes(dpapi_encrypt(payload))
        except Exception:
            pass

    def all_entries(self) -> list[dict[str, Any]]:
        return [dict(e) for e in self._entries]

    def find_for_origin(self, url: str) -> list[dict[str, Any]]:
        norm = normalize_credential_origin(url)
        if not norm:
            return []
        matches = [
            dict(e)
            for e in self._entries
            if str(e.get("origin") or "").lower() == norm
        ]
        matches.sort(key=lambda x: int(x.get("updated_at") or 0), reverse=True)
        return matches

    def classify(self, origin: str, username: str, password: str) -> str:
        return classify_credential_change(self._entries, origin, username, password)

    def save_credential(self, origin: str, username: str, password: str) -> None:
        self._entries = upsert_credential(self._entries, origin, username, password)
        self._save()

    def delete_credential(self, origin: str, username: str) -> None:
        norm = normalize_credential_origin(origin)
        norm_user = (username or "").strip()
        self._entries = [
            e
            for e in self._entries
            if not (
                str(e.get("origin") or "").lower() == norm
                and str(e.get("username") or "").strip() == norm_user
            )
        ]
        self._save()

    def clear_all(self) -> None:
        self._entries = []
        self._save()


PASSWORD_BRIDGE_JS = r"""
(() => {
  if (window.__GOOD_ETC_PW_BRIDGE__) return;
  window.__GOOD_ETC_PW_BRIDGE__ = true;

  function isVisible(el) {
    if (!el || el.disabled || el.readOnly) return false;
    const style = window.getComputedStyle(el);
    if (!style || style.display === 'none' || style.visibility === 'hidden') return false;
    const r = el.getBoundingClientRect();
    return r.width > 4 && r.height > 4;
  }

  function findUsernameInput(pwInput) {
    const scope = pwInput.form || pwInput.closest('form') || document;
    const candidates = Array.from(scope.querySelectorAll(
      'input[type="text"], input[type="email"], input[type="tel"], input:not([type])'
    )).filter(isVisible);
    let best = null;
    for (const el of candidates) {
      if (el === pwInput) break;
      const hint = ((el.name || '') + ' ' + (el.id || '') + ' ' + (el.autocomplete || '') + ' ' + (el.placeholder || '')).toLowerCase();
      if (/(user|id|login|email|mail|account|member|아이디|이메일|사번)/.test(hint)) {
        best = el;
      } else if (!best) {
        best = el;
      }
    }
    return best;
  }

  function reportCredentials(scopeEl) {
    try {
      const root = scopeEl || document;
      const pwInputs = Array.from(root.querySelectorAll('input[type="password"]')).filter(
        (el) => el && el.value && el.value.length >= 1
      );
      if (!pwInputs.length) return;
      const pwInput = pwInputs[pwInputs.length - 1];
      const userInput = findUsernameInput(pwInput);
      const username = userInput ? String(userInput.value || '').trim() : '';
      const password = String(pwInput.value || '');
      if (!username || !password) return;
      if (window.chrome && window.chrome.webview && window.chrome.webview.postMessage) {
        window.chrome.webview.postMessage(JSON.stringify({
          type: 'goodetc:cred-submit',
          origin: window.location.origin,
          username,
          password,
        }));
      }
    } catch (_e) {}
  }

  document.addEventListener('submit', (ev) => {
    reportCredentials(ev.target);
  }, true);

  document.addEventListener('click', (ev) => {
    const btn = ev.target && ev.target.closest && ev.target.closest('button, input[type="submit"], a[role="button"]');
    if (!btn) return;
    const form = btn.form || btn.closest('form') || document;
    if (form && form.querySelector('input[type="password"]')) {
      setTimeout(() => reportCredentials(form), 20);
    }
  }, true);

  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && ev.target && ev.target.type === 'password') {
      reportCredentials(ev.target.form || document);
    }
  }, true);

  function setNativeValue(el, value) {
    const proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
    if (proto && proto.set) {
      proto.set.call(el, value);
    } else {
      el.value = value;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  window.__goodEtcFillCred = function(username, password) {
    const pwInputs = Array.from(document.querySelectorAll('input[type="password"]')).filter(isVisible);
    if (!pwInputs.length) return false;
    const pwInput = pwInputs[0];
    const userInput = findUsernameInput(pwInput);
    if (userInput && (!userInput.value || userInput.value === username)) {
      setNativeValue(userInput, username);
    }
    if (pwInput && !pwInput.value) {
      setNativeValue(pwInput, password);
    }
    return true;
  };
})();
"""


# =========================================================================
# Web Page Media Sniffer & Video Downloader (Direct / HLS / yt-dlp)
# =========================================================================

MEDIA_VIDEO_EXTS = (".mp4", ".webm", ".m4v", ".mov", ".mkv", ".ogv")
MEDIA_AUDIO_EXTS = (".mp3", ".m4a", ".ogg", ".wav", ".aac", ".flac")
MEDIA_STREAM_EXTS = (".m3u8", ".mpd")
YTDLP_RELEASE_URL = (
    "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe"
)
BROWSER_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0"
)

CONTEXT_VIDEO_TRACKER_JS = r"""
(function () {
  if (window.__GOOD_ETC_CTX_TRACKER__) return;
  window.__GOOD_ETC_CTX_TRACKER__ = true;
  window.__GOOD_ETC_LAST_CTX__ = { x: -1, y: -1, ts: 0 };
  window.addEventListener("contextmenu", function (e) {
    window.__GOOD_ETC_LAST_CTX__ = { x: e.clientX, y: e.clientY, ts: Date.now() };
  }, true);
})();
"""

FIND_TARGET_VIDEO_JS = r"""
(() => {
  const ctx = window.__GOOD_ETC_LAST_CTX__ || { x: -1, y: -1, ts: 0 };
  const videos = Array.from(document.querySelectorAll('video'));
  const fmtDur = (sec) => {
    if (!Number.isFinite(sec) || sec <= 0) return '';
    const s = Math.floor(sec);
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, '0')}`;
  };
  const extractMetaFromVideo = (v) => {
    const src = (v.currentSrc || v.src || '').trim();
    const directUrl = src && !src.startsWith('blob:') && !src.startsWith('data:') ? src : '';
    let postUrl = '';
    let poster = (v.poster || '').trim();
    let title = (v.getAttribute('aria-label') || v.title || '').trim();
    let node = v;
    for (let depth = 0; depth < 12 && node && node !== document.body; depth++) {
      if (!postUrl && node.querySelectorAll) {
        const links = Array.from(node.querySelectorAll('a[href]'));
        for (const a of links) {
          const href = a.href || '';
          if (!href || href.startsWith('javascript:')) continue;
          if (/\/(reel|reels|p|watch|shorts|status|video|videos|tv)\b/i.test(href) || a.querySelector('time')) {
            postUrl = href;
            break;
          }
        }
      }
      if (!poster && node.querySelector) {
        const img = node.querySelector('img[src^="http"]');
        if (img && img.src && img.naturalWidth >= 80) poster = img.src;
      }
      if (!title && node.querySelector) {
        const cap = node.querySelector('h1, h2, [dir="auto"], span[dir="auto"]');
        const t = (cap && cap.textContent || '').replace(/\s+/g, ' ').trim();
        if (t && t.length >= 3) title = t.slice(0, 80);
      }
      if (postUrl && poster && title) break;
      node = node.parentElement;
    }
    return {
      directUrl,
      postUrl,
      poster,
      title,
      duration: fmtDur(v.duration),
      playing: !v.paused && !v.ended && v.readyState >= 2,
    };
  };

  let picked = null;
  if (ctx.x >= 0 && ctx.y >= 0 && (Date.now() - ctx.ts) < 15000) {
    for (const v of videos) {
      const r = v.getBoundingClientRect();
      if (r.width >= 40 && r.height >= 40 && ctx.x >= r.left - 24 && ctx.x <= r.right + 24 && ctx.y >= r.top - 24 && ctx.y <= r.bottom + 24) {
        picked = v;
        break;
      }
    }
  }
  if (!picked) {
    picked = videos.find((v) => !v.paused && !v.ended && v.readyState >= 2) || videos[0] || null;
  }
  if (!picked) return null;
  return extractMetaFromVideo(picked);
})();
"""

DOM_MEDIA_SCAN_JS = r"""
(() => {
  const direct = [];
  const feedVideos = [];
  const seenDirect = new Set();
  const seenPosts = new Set();
  const fmtDur = (sec) => {
    if (!Number.isFinite(sec) || sec <= 0) return '';
    const s = Math.floor(sec);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  const addDirect = (u, kind, title, poster, duration, playing) => {
    if (!u || typeof u !== 'string') return;
    const clean = u.trim();
    if (!clean || clean.startsWith('blob:') || clean.startsWith('data:') || seenDirect.has(clean)) return;
    seenDirect.add(clean);
    direct.push({ url: clean, kind, title: title || '', poster: poster || '', duration: duration || '', playing: !!playing });
  };
  document.querySelectorAll('video').forEach((v, idx) => {
    const playing = !v.paused && !v.ended && v.readyState >= 2;
    const dur = fmtDur(v.duration);
    let poster = (v.poster || '').trim();
    let title = (v.getAttribute('aria-label') || v.title || '').trim();
    let postUrl = '';
    let node = v;
    for (let d = 0; d < 12 && node && node !== document.body; d++) {
      if (!postUrl && node.querySelectorAll) {
        for (const a of node.querySelectorAll('a[href]')) {
          const href = a.href || '';
          if (/\/(reel|reels|p|watch|shorts|status|video|videos|tv)\b/i.test(href) || a.querySelector('time')) {
            postUrl = href;
            break;
          }
        }
      }
      if (!poster && node.querySelector) {
        const img = node.querySelector('img[src^="http"]');
        if (img && img.src && img.naturalWidth >= 80) poster = img.src;
      }
      if (!title && node.querySelector) {
        const cap = node.querySelector('h1, h2, [dir="auto"]');
        const t = (cap && cap.textContent || '').replace(/\s+/g, ' ').trim();
        if (t && t.length >= 3) title = t.slice(0, 72);
      }
      if (postUrl && poster && title) break;
      node = node.parentElement;
    }
    addDirect(v.currentSrc || v.src, 'VIDEO', title, poster, dur, playing);
    v.querySelectorAll('source').forEach((s) => addDirect(s.src, 'VIDEO', title, poster, dur, playing));
    if (postUrl && !seenPosts.has(postUrl)) {
      seenPosts.add(postUrl);
      feedVideos.push({
        url: postUrl,
        title: title || `화면 영상 #${idx + 1}`,
        poster,
        duration: dur,
        playing,
      });
    }
  });
  document.querySelectorAll('audio').forEach((a) => {
    addDirect(a.currentSrc || a.src, 'AUDIO', '', '', '', false);
    a.querySelectorAll('source').forEach((s) => addDirect(s.src, 'AUDIO', '', '', '', false));
  });
  feedVideos.sort((a, b) => (b.playing ? 1 : 0) - (a.playing ? 1 : 0));
  return { direct, feedVideos: feedVideos.slice(0, 12) };
})();
"""


def normalize_media_url(url: str) -> str:
    """Strip byte-range query params (e.g. bytestart/byteend on Instagram/Facebook CDN) so the full stream is saved."""
    raw = (url or "").strip()
    if not raw or "?" not in raw:
        return raw
    try:
        from urllib.parse import parse_qsl, urlencode, urlunparse

        parsed = urlparse(raw)
        pairs = parse_qsl(parsed.query, keep_blank_values=True)
        filtered = [
            (k, v)
            for k, v in pairs
            if k.lower() not in ("bytestart", "byteend", "range")
        ]
        if len(filtered) == len(pairs):
            return raw
        return urlunparse(
            (
                parsed.scheme,
                parsed.netloc,
                parsed.path,
                parsed.params,
                urlencode(filtered, doseq=True),
                parsed.fragment,
            )
        )
    except Exception:
        return raw


def extract_media_kind(url: str) -> str:
    """Classify a URL as VIDEO, HLS, DASH, AUDIO, or '' if not a downloadable media stream."""
    raw = (url or "").strip()
    if not raw or raw.startswith(("blob:", "data:", "javascript:")):
        return ""
    try:
        parsed = urlparse(raw)
        if parsed.scheme not in ("http", "https"):
            return ""
        path_lower = (parsed.path or "").lower()
    except Exception:
        return ""

    # Skip individual MPEG-TS chunks so the user sees the master/media .m3u8 cleanly
    if path_lower.endswith(".ts") or path_lower.endswith(".m4s"):
        return ""
    if any(path_lower.endswith(ext) for ext in MEDIA_STREAM_EXTS):
        return "HLS" if path_lower.endswith(".m3u8") else "DASH"
    if any(path_lower.endswith(ext) for ext in MEDIA_VIDEO_EXTS):
        return "VIDEO"
    if any(path_lower.endswith(ext) for ext in MEDIA_AUDIO_EXTS):
        return "AUDIO"
    return ""


def classify_media_content_type(content_type: str, url: str = "") -> str:
    """Classify an HTTP response Content-Type as HLS, DASH, VIDEO, AUDIO, or ''."""
    ct = (content_type or "").split(";", 1)[0].strip().lower()
    if not ct:
        return ""
    raw_url = (url or "").strip()
    if raw_url and raw_url.startswith(("blob:", "data:", "javascript:")):
        return ""
    path_lower = ""
    if raw_url:
        try:
            path_lower = (urlparse(raw_url).path or "").lower()
        except Exception:
            path_lower = ""
    # Skip individual transport segments (.ts / .m4s) so only playlists or full videos appear
    if path_lower.endswith(".ts") or path_lower.endswith(".m4s") or ct == "video/mp2t":
        return ""
    if ct in (
        "application/vnd.apple.mpegurl",
        "application/x-mpegurl",
        "audio/mpegurl",
        "audio/x-mpegurl",
    ):
        return "HLS"
    if ct == "application/dash+xml":
        return "DASH"
    if ct in (
        "video/mp4",
        "video/webm",
        "video/ogg",
        "video/quicktime",
        "video/x-matroska",
        "video/x-m4v",
    ):
        return "VIDEO"
    if ct in (
        "audio/mpeg",
        "audio/mp4",
        "audio/aac",
        "audio/ogg",
        "audio/webm",
        "audio/wav",
        "audio/flac",
    ):
        return "AUDIO"
    return ""


def suggest_media_filename(url: str, page_title: str = "", kind: str = "VIDEO") -> str:
    """Create a clean Windows-safe filename for a detected media item."""
    parsed = urlparse(url or "")
    raw_name = Path(parsed.path or "").name
    ext = Path(raw_name).suffix.lower() if raw_name else ""
    if kind == "HLS":
        ext = ".ts"
    elif not ext or len(ext) > 6:
        ext = ".mp3" if kind == "AUDIO" else ".mp4"

    stem_src = (page_title or Path(raw_name).stem or "video").strip()
    safe_stem = re.sub(r'[\\/:*?"<>|\r\n\t]+', "_", stem_src).strip(" ._")
    if not safe_stem:
        safe_stem = "video"
    safe_stem = safe_stem[:60]
    stamp = time.strftime("%Y%m%d_%H%M%S")
    return f"{safe_stem}_{stamp}{ext}"


def parse_hls_master_best_variant(playlist_text: str, base_url: str) -> Optional[str]:
    """If playlist_text is an HLS master playlist, return the highest-bandwidth variant URL."""
    lines = [ln.strip() for ln in (playlist_text or "").splitlines() if ln.strip()]
    best_bw = -1
    best_url: Optional[str] = None
    i = 0
    while i < len(lines):
        line = lines[i]
        if line.startswith("#EXT-X-STREAM-INF:"):
            m = re.search(r"BANDWIDTH=(\d+)", line)
            bw = int(m.group(1)) if m else 0
            if i + 1 < len(lines) and not lines[i + 1].startswith("#"):
                cand = urljoin(base_url, lines[i + 1])
                if bw >= best_bw:
                    best_bw = bw
                    best_url = cand
                i += 2
                continue
        i += 1
    return best_url


def parse_hls_segments(playlist_text: str, base_url: str) -> list[str]:
    """Extract ordered segment URLs from an HLS media playlist."""
    segments: list[str] = []
    for raw in (playlist_text or "").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        segments.append(urljoin(base_url, line))
    return segments


def _build_ssl_context() -> Any:
    import ssl

    try:
        import certifi  # type: ignore

        cafile = certifi.where()
        if cafile and os.path.isfile(cafile):
            return ssl.create_default_context(cafile=cafile)
    except Exception:
        pass
    return ssl.create_default_context()


def _http_open_media(url: str, referer: str = "", timeout: int = 30) -> Any:
    from urllib.request import Request, urlopen

    headers = {"User-Agent": BROWSER_UA}
    if referer:
        headers["Referer"] = referer
    ctx = _build_ssl_context()
    return urlopen(Request(url, headers=headers), timeout=timeout, context=ctx)


def download_direct_media(
    url: str,
    dest_path: Path,
    *,
    referer: str = "",
    timeout: int = 45,
    on_status: Optional[Callable[[str], None]] = None,
) -> Path:
    """Download a direct video/audio URL with Referer/User-Agent headers."""
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest_path.with_suffix(dest_path.suffix + ".part")
    try:
        with _http_open_media(url, referer=referer, timeout=timeout) as resp, tmp.open("wb") as out:
            total = int(resp.headers.get("Content-Length") or 0)
            done = 0
            last_report = 0.0
            while True:
                chunk = resp.read(131072)
                if not chunk:
                    break
                out.write(chunk)
                done += len(chunk)
                now = time.monotonic()
                if on_status and (now - last_report) >= 0.25:
                    last_report = now
                    if total > 0:
                        pct = min(100, int(done * 100 / total))
                        on_status(f"다운로드 중... {pct}% ({done / (1024 * 1024):.1f} MB)")
                    else:
                        on_status(f"다운로드 중... {done / (1024 * 1024):.1f} MB")
        os.replace(tmp, dest_path)
    except Exception:
        with contextlib.suppress(Exception):
            tmp.unlink(missing_ok=True)
        raise
    return dest_path


def download_hls_media(
    m3u8_url: str,
    dest_path: Path,
    *,
    referer: str = "",
    on_status: Optional[Callable[[str], None]] = None,
) -> Path:
    """Download and merge an HLS (.m3u8) stream into a local video file (remuxing to .mp4 if ffmpeg exists)."""
    import shutil
    import subprocess

    if on_status:
        on_status("HLS 플레이리스트 분석 중...")
    with _http_open_media(m3u8_url, referer=referer) as resp:
        text = resp.read().decode("utf-8", errors="replace")

    active_url = m3u8_url
    variant = parse_hls_master_best_variant(text, m3u8_url)
    if variant:
        active_url = variant
        with _http_open_media(active_url, referer=referer) as resp:
            text = resp.read().decode("utf-8", errors="replace")

    segments = parse_hls_segments(text, active_url)
    if not segments:
        raise ValueError("HLS 세그먼트를 찾을 수 없습니다.")

    dest_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_ts = dest_path.with_suffix(".ts.part")
    total = len(segments)
    with tmp_ts.open("wb") as out:
        for idx, seg_url in enumerate(segments, 1):
            if on_status and (idx == 1 or idx == total or idx % 3 == 0):
                pct = int(idx * 100 / total)
                on_status(f"HLS 세그먼트 병합 중... {pct}% ({idx}/{total})")
            with _http_open_media(seg_url, referer=referer) as sresp:
                out.write(sresp.read())

    ffmpeg = find_ffmpeg_binary()
    if ffmpeg:
        mp4_path = dest_path.with_suffix(".mp4")
        if on_status:
            on_status("ffmpeg로 MP4 무손실 변환 중...")
        proc = subprocess.run(
            [ffmpeg, "-y", "-i", str(tmp_ts), "-c", "copy", str(mp4_path)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=0x08000000 if os.name == "nt" else 0,
        )
        if proc.returncode == 0 and mp4_path.is_file():
            try:
                tmp_ts.unlink(missing_ok=True)
            except Exception:
                pass
            return mp4_path

    os.replace(tmp_ts, dest_path)
    return dest_path


def _append_launcher_log(message: str, *, error: bool = False) -> None:
    try:
        log_path = _default_profile_dir().parent / "launcher.log"
        level = "ERROR" if error else "INFO"
        with log_path.open("a", encoding="utf-8") as fh:
            fh.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] [{level}] {message}\n")
    except Exception:
        pass


def _remove_zone_identifier(path: Path) -> None:
    if os.name != "nt":
        return
    ads = f"{path}:Zone.Identifier"
    with contextlib.suppress(Exception):
        if os.path.exists(ads):
            os.remove(ads)


def ensure_ytdlp_binary(on_status: Optional[Callable[[str], None]] = None) -> Path:
    """Locate system yt-dlp or download official yt-dlp.exe into %APPDATA%\\GoodETC\\bin."""
    import shutil
    import subprocess

    sys_bin = shutil.which("yt-dlp")
    if sys_bin:
        return Path(sys_bin)
    local_bin = _default_profile_dir().parent / "bin" / "yt-dlp.exe"
    if local_bin.is_file() and local_bin.stat().st_size > 1_000_000:
        _remove_zone_identifier(local_bin)
        return local_bin

    local_bin.parent.mkdir(parents=True, exist_ok=True)
    tmp_bin = local_bin.with_suffix(".exe.part")
    errors: list[str] = []

    if on_status:
        on_status("최초 1회 yt-dlp 공식 엔진 준비 중...")

    # 1. Python urllib with certifi CA bundle
    try:
        download_direct_media(
            YTDLP_RELEASE_URL,
            local_bin,
            timeout=90,
            on_status=on_status,
        )
    except Exception as exc:
        errors.append(f"urllib: {exc}")
        _append_launcher_log(f"yt-dlp urllib download failed: {exc}", error=True)

    # 2. Fallback: Windows built-in curl.exe (uses Windows Schannel/system proxy)
    if not (local_bin.is_file() and local_bin.stat().st_size > 1_000_000):
        curl_exe = shutil.which("curl.exe") or shutil.which("curl")
        if curl_exe:
            if on_status:
                on_status("yt-dlp 엔진 다운로드 재시도 중... (curl)")
            try:
                with contextlib.suppress(Exception):
                    tmp_bin.unlink(missing_ok=True)
                res = subprocess.run(
                    [
                        curl_exe,
                        "-fL",
                        "--retry",
                        "2",
                        "--connect-timeout",
                        "20",
                        "-A",
                        BROWSER_UA,
                        "-o",
                        str(tmp_bin),
                        YTDLP_RELEASE_URL,
                    ],
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    timeout=120,
                    creationflags=0x08000000 if os.name == "nt" else 0,
                )
                if res.returncode == 0 and tmp_bin.is_file() and tmp_bin.stat().st_size > 1_000_000:
                    os.replace(tmp_bin, local_bin)
                else:
                    errors.append(f"curl(rc={res.returncode}): {(res.stderr or '').strip()[:120]}")
            except Exception as exc:
                errors.append(f"curl: {exc}")

    # 3. Fallback: PowerShell Invoke-WebRequest
    if not (local_bin.is_file() and local_bin.stat().st_size > 1_000_000) and os.name == "nt":
        if on_status:
            on_status("yt-dlp 엔진 다운로드 재시도 중... (PowerShell)")
        try:
            with contextlib.suppress(Exception):
                tmp_bin.unlink(missing_ok=True)
            ps_cmd = (
                "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; "
                f"Invoke-WebRequest -Uri '{YTDLP_RELEASE_URL}' -OutFile '{tmp_bin}' -UseBasicParsing"
            )
            res = subprocess.run(
                ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps_cmd],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=120,
                creationflags=0x08000000,
            )
            if res.returncode == 0 and tmp_bin.is_file() and tmp_bin.stat().st_size > 1_000_000:
                os.replace(tmp_bin, local_bin)
            else:
                errors.append(f"powershell(rc={res.returncode}): {(res.stderr or '').strip()[:120]}")
        except Exception as exc:
            errors.append(f"powershell: {exc}")

    with contextlib.suppress(Exception):
        tmp_bin.unlink(missing_ok=True)

    if local_bin.is_file() and local_bin.stat().st_size > 1_000_000:
        _remove_zone_identifier(local_bin)
        return local_bin

    detail = " | ".join(errors) or "다운로드된 파일이 유효하지 않습니다."
    _append_launcher_log(f"ensure_ytdlp_binary failed: {detail}", error=True)
    raise RuntimeError(f"yt-dlp 엔진 자동 다운로드 실패 ({detail[:160]})")


def format_netscape_cookies(cookies: list[dict[str, Any]]) -> str:
    """Convert a list of cookie dicts into Netscape cookies.txt format for yt-dlp."""
    lines = ["# Netscape HTTP Cookie File", "# Generated by Good ETC Browser"]
    for c in cookies:
        domain = str(c.get("domain") or "").strip()
        name = str(c.get("name") or "").strip()
        value = str(c.get("value") or "")
        if not domain or not name:
            continue
        include_sub = "TRUE" if domain.startswith(".") else "FALSE"
        path = str(c.get("path") or "/") or "/"
        secure = "TRUE" if c.get("secure") else "FALSE"
        try:
            expires = max(0, int(float(c.get("expires") or 0)))
        except Exception:
            expires = 0
        lines.append(f"{domain}\t{include_sub}\t{path}\t{secure}\t{expires}\t{name}\t{value}")
    return "\n".join(lines) + "\n"


def find_ffmpeg_binary() -> Optional[str]:
    """Locate bundled ffmpeg.exe first, then local/system PATH/AppData ffmpeg."""
    import shutil

    candidates: list[Path] = []
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        candidates.append(Path(meipass) / "bin" / "ffmpeg.exe")
        candidates.append(Path(meipass) / "ffmpeg.exe")
    try:
        exe_dir = Path(sys.executable).resolve().parent
        candidates.append(exe_dir / "bin" / "ffmpeg.exe")
        candidates.append(exe_dir / "_internal" / "bin" / "ffmpeg.exe")
    except Exception:
        pass
    candidates.append(Path(__file__).resolve().parent / "bin" / "ffmpeg.exe")
    candidates.append(_default_profile_dir().parent / "bin" / "ffmpeg.exe")

    for path in candidates:
        if path.is_file() and path.stat().st_size > 1_000_000:
            _remove_zone_identifier(path)
            return str(path)

    sys_ffmpeg = shutil.which("ffmpeg")
    if sys_ffmpeg:
        return sys_ffmpeg
    return None


def detect_js_runtime() -> Optional[str]:
    """Return available JS runtime name ('deno' or 'node') for yt-dlp YouTube EJS solving."""
    import shutil

    if shutil.which("deno"):
        return "deno"
    if shutil.which("node"):
        return "node"
    return None


def build_ytdlp_command(
    ytdlp_bin: Path | str,
    page_url: str,
    out_tpl: str,
    *,
    ffmpeg_path: Optional[str] = None,
    js_runtime: Optional[str] = None,
    cookies_file: Optional[Path | str] = None,
    referer: str = "",
    fallback_mode: bool = False,
    format_spec: Optional[str] = None,
    audio_only: bool = False,
) -> list[str]:
    """Build a resilient yt-dlp CLI command adapted to available tools and site type."""
    host = _extract_host(page_url)
    is_youtube = host in YOUTUBE_HOSTS or host.endswith(".youtube.com") or host == "youtu.be"

    cmd: list[str] = [
        str(ytdlp_bin),
        "--no-playlist",
        "--newline",
        "--user-agent",
        BROWSER_UA,
    ]
    if referer:
        cmd.extend(["--referer", referer])
    if cookies_file:
        cmd.extend(["--cookies", str(cookies_file)])
    if js_runtime:
        cmd.extend(["--js-runtimes", js_runtime])

    use_ffmpeg = bool(ffmpeg_path) and not fallback_mode
    if fallback_mode:
        cmd.append("--no-check-certificates")
        if is_youtube:
            cmd.extend(["--extractor-args", "youtube:player_client=android,web"])
        fmt = "ba[ext=m4a]/ba/b/best" if audio_only else "b[ext=mp4]/b/best"
    elif format_spec:
        fmt = format_spec
    elif audio_only:
        fmt = "ba[ext=m4a]/ba/bestaudio/best"
    elif use_ffmpeg:
        fmt = "bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b"
    else:
        fmt = "b[ext=mp4]/b/best"

    cmd.extend(["-f", fmt])
    if use_ffmpeg and not audio_only:
        cmd.extend(["--ffmpeg-location", str(ffmpeg_path), "--merge-output-format", "mp4"])
    elif use_ffmpeg and audio_only:
        cmd.extend(["--ffmpeg-location", str(ffmpeg_path)])
    cmd.extend(["-o", out_tpl, page_url])
    return cmd


def parse_ytdlp_metadata(
    info: dict[str, Any],
    *,
    ffmpeg_available: bool = False,
) -> dict[str, Any]:
    """Normalize yt-dlp --dump-single-json output into clean UI card metadata and quality options."""
    if not isinstance(info, dict):
        return {}
    title = str(info.get("title") or "").strip()
    if not title:
        return {}
    duration = int(info.get("duration") or 0)
    if duration >= 3600:
        dur_text = f"{duration // 3600}:{(duration % 3600) // 60:02d}:{duration % 60:02d}"
    elif duration > 0:
        dur_text = f"{duration // 60}:{duration % 60:02d}"
    else:
        dur_text = ""

    raw_formats = info.get("formats") or []
    heights: set[int] = set()
    for f in raw_formats:
        if not isinstance(f, dict):
            continue
        vcodec = str(f.get("vcodec") or "none")
        acodec = str(f.get("acodec") or "none")
        h = int(f.get("height") or 0)
        if vcodec == "none" or h < 240:
            continue
        if ffmpeg_available or acodec != "none":
            heights.add(h)

    qualities: list[dict[str, Any]] = [
        {
            "id": "best",
            "label": "최고 화질 (자동)",
            "format_spec": "",
            "audio_only": False,
        }
    ]
    for h in sorted(heights, reverse=True):
        if h not in (2160, 1440, 1080, 720, 480, 360) and len(qualities) >= 4:
            continue
        if ffmpeg_available:
            fspec = f"bv*[height<={h}][ext=mp4]+ba[ext=m4a]/b[height<={h}][ext=mp4]/bv*[height<={h}]+ba/b[height<={h}]/best"
        else:
            fspec = f"b[height<={h}][ext=mp4]/b[height<={h}]/b[ext=mp4]/b/best"
        qualities.append(
            {
                "id": f"{h}p",
                "label": f"{h}p MP4",
                "format_spec": fspec,
                "audio_only": False,
            }
        )
        if len(qualities) >= 5:
            break

    qualities.append(
        {
            "id": "audio",
            "label": "음원만 (M4A)",
            "format_spec": "ba[ext=m4a]/ba/bestaudio/best",
            "audio_only": True,
        }
    )

    return {
        "source": "ytdlp",
        "kind": str(info.get("extractor_key") or info.get("extractor") or "VIDEO").upper(),
        "title": title,
        "uploader": str(info.get("uploader") or info.get("channel") or "").strip(),
        "duration": dur_text,
        "thumbnail": str(info.get("thumbnail") or "").strip(),
        "url": str(info.get("webpage_url") or info.get("original_url") or "").strip(),
        "qualities": qualities,
    }


def parse_ytdlp_progress(line: str) -> Optional[dict[str, Any]]:
    """Parse percentage/speed/eta from a yt-dlp [download] progress line."""
    if not line or "[download]" not in line:
        return None
    m = re.search(r"(\d+(?:\.\d+)?)%", line)
    if not m:
        return None
    pct = max(0.0, min(100.0, float(m.group(1))))
    return {"percent": pct, "text": line.strip()[:100]}


def summarize_ytdlp_error(output_lines: list[str], rc: int) -> str:
    """Extract the most informative yt-dlp error line and attach an actionable Korean hint."""
    err_lines = [ln.strip() for ln in output_lines if "ERROR:" in ln]
    raw = err_lines[-1] if err_lines else (output_lines[-1].strip() if output_lines else f"exit {rc}")
    low = raw.lower()
    if "sign in to confirm" in low or "not a bot" in low:
        return "유튜브 봇 확인 차단 — 브라우저에서 유튜브 로그인 후 다시 시도해 주세요."
    if "login required" in low or "cookies" in low or "private" in low or "age" in low:
        return f"로그인/권한 필요 영상입니다 (브라우저 로그인 후 재시도): {raw[:80]}"
    if "unsupported url" in low:
        return "지원하지 않는 영상 페이지 주소입니다 (영상 재생 후 [새로 스캔] 사용)."
    if "requested format is not available" in low:
        return "요청한 화질 포맷을 찾지 못했습니다 (자동 재시도 실패)."
    if "ssl" in low or "certificate" in low or "timed out" in low or "urlopen" in low:
        return f"네트워크/SSL 차단 오류: {raw[:85]}"
    return raw[:110]


# =========================================================================
# Developer Network Inspector Helpers (100% Local HTTP/HTTPS, Zero Deps)
# =========================================================================

SENSITIVE_HEADER_KEYS = {
    "cookie",
    "set-cookie",
    "authorization",
    "proxy-authorization",
    "x-api-key",
    "x-auth-token",
    "x-access-token",
}
STATIC_ASSET_EXTS = (
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".webp",
    ".svg",
    ".ico",
    ".woff",
    ".woff2",
    ".ttf",
    ".eot",
    ".css",
    ".map",
    ".mp4",
    ".webm",
    ".mp3",
)


def sanitize_headers_for_export(
    headers: dict[str, Any] | None, *, mask_sensitive: bool = True
) -> dict[str, str]:
    """Normalize headers and optionally mask sensitive auth/session headers."""
    if not isinstance(headers, dict):
        return {}
    clean: dict[str, str] = {}
    for k, v in headers.items():
        key = str(k or "").strip()
        if not key or key.startswith(":"):
            continue
        low = key.lower()
        if mask_sensitive and low in ("cookie", "set-cookie"):
            clean[key] = "{{cookie}}"
        elif mask_sensitive and (
            low in SENSITIVE_HEADER_KEYS or "token" in low or "secret" in low
        ):
            clean[key] = "{{auth_token}}"
        else:
            clean[key] = str(v if v is not None else "")
    return clean


def is_relevant_dev_request(
    url: str, resource_type: str = "", mime_type: str = ""
) -> bool:
    """Filter out noisy static image/font/CSS requests for API/XHR view."""
    raw = (url or "").strip()
    if not raw.startswith(("http://", "https://")):
        return False
    rt = (resource_type or "").lower()
    if rt in ("xhr", "fetch", "document"):
        return True
    mt = (mime_type or "").lower()
    if any(t in mt for t in ("json", "xml", "form-urlencoded", "graphql")):
        return True
    try:
        path_lower = (urlparse(raw).path or "").lower()
        if any(path_lower.endswith(ext) for ext in STATIC_ASSET_EXTS):
            return False
    except Exception:
        pass
    return rt in ("", "other")


def pretty_format_body(text: str) -> str:
    """Pretty-print JSON bodies; return raw text otherwise."""
    raw = (text or "").strip()
    if not raw:
        return ""
    if raw.startswith(("{", "[")):
        try:
            return json.dumps(json.loads(raw), ensure_ascii=False, indent=2)
        except Exception:
            pass
    return raw


def format_request_detail_text(
    entry: dict[str, Any], *, mask_sensitive: bool = True
) -> str:
    """Build a complete, selectable, copy-ready text summary of a captured request."""
    method = str(entry.get("method") or "GET").upper()
    status = entry.get("status")
    status_str = str(status) if status else "대기 중"
    url = str(entry.get("url") or "")
    page_url = str(entry.get("page_url") or "")
    ts = str(entry.get("ts") or "")
    mime = str(entry.get("mime_type") or "")
    parsed = urlparse(url)
    query_pairs = parse_qsl(parsed.query, keep_blank_values=True)
    req_headers = sanitize_headers_for_export(
        entry.get("request_headers"), mask_sensitive=mask_sensitive
    )
    resp_headers = sanitize_headers_for_export(
        entry.get("response_headers"), mask_sensitive=mask_sensitive
    )
    req_body = pretty_format_body(str(entry.get("request_body") or ""))
    resp_body = pretty_format_body(str(entry.get("response_body") or ""))

    lines = [
        f"=== 요청 요약 ===",
        f"Method   : {method}",
        f"Status   : {status_str}",
        f"URL      : {url}",
    ]
    if page_url:
        lines.append(f"Page URL : {page_url}")
    if ts:
        lines.append(f"Time     : {ts}")
    if mime:
        lines.append(f"MIME     : {mime}")
    if query_pairs:
        lines.append("")
        lines.append("=== Query Parameters ===")
        for k, v in query_pairs:
            lines.append(f"{k} = {v}")
    lines.append("")
    hdr_tag = "민감 헤더 보호됨" if mask_sensitive else "원본 표시 중"
    lines.append(f"=== Request Headers ({hdr_tag}) ===")
    if req_headers:
        for k, v in req_headers.items():
            lines.append(f"{k}: {v}")
    else:
        lines.append("(없음)")

    if req_body:
        lines.append("")
        lines.append("=== Request Body ===")
        lines.append(req_body)

    lines.append("")
    lines.append("=== Response Headers ===")
    if resp_headers:
        for k, v in resp_headers.items():
            lines.append(f"{k}: {v}")
    else:
        lines.append("(없음)")

    lines.append("")
    lines.append("=== Response Body ===")
    lines.append(resp_body if resp_body else "(응답 본문 없음 또는 바이너리)")
    return "\r\n".join(lines)


def build_curl_command(
    entry: dict[str, Any], *, mask_sensitive: bool = True
) -> str:
    """Generate a standard cURL command compatible with terminal, Postman, Insomnia, etc."""
    method = str(entry.get("method") or "GET").upper()
    url = str(entry.get("url") or "")
    headers = sanitize_headers_for_export(
        entry.get("request_headers"), mask_sensitive=mask_sensitive
    )
    body = str(entry.get("request_body") or "")

    def _q(s: str) -> str:
        return "'" + s.replace("'", "'\\''") + "'"

    parts = ["curl", "-X", method, _q(url)]
    skip_curl = {"content-length", "host", "connection", "accept-encoding"}
    for k, v in headers.items():
        if k.lower() in skip_curl:
            continue
        parts.extend(["-H", _q(f"{k}: {v}")])
    if body:
        parts.extend(["--data-raw", _q(body)])
    return " ".join(parts)


def build_postman_collection_v21(
    entries: list[dict[str, Any]],
    name: str = "Good ETC Network Capture",
    *,
    mask_sensitive: bool = True,
) -> dict[str, Any]:
    """Export captured requests as a standard Postman Collection v2.1 JSON dict.
    Groups requests into folders by action_label when scenario steps are present.
    """
    def _build_item(idx: int, entry: dict[str, Any]) -> Optional[dict[str, Any]]:
        method = str(entry.get("method") or "GET").upper()
        url = str(entry.get("url") or "")
        if not url.startswith(("http://", "https://")):
            return None
        parsed = urlparse(url)
        host_parts = [p for p in (parsed.hostname or "").split(".") if p]
        path_parts = [p for p in (parsed.path or "").split("/") if p]
        query_list = [
            {"key": k, "value": v}
            for k, v in parse_qsl(parsed.query, keep_blank_values=True)
        ]
        url_obj: dict[str, Any] = {
            "raw": url,
            "protocol": parsed.scheme,
            "host": host_parts,
            "path": path_parts,
        }
        if parsed.port:
            url_obj["port"] = str(parsed.port)
        if query_list:
            url_obj["query"] = query_list

        headers = sanitize_headers_for_export(
            entry.get("request_headers"), mask_sensitive=mask_sensitive
        )
        header_list = [
            {"key": k, "value": v, "type": "text"}
            for k, v in headers.items()
            if k.lower() not in ("content-length", "host")
        ]
        req_obj: dict[str, Any] = {
            "method": method,
            "header": header_list,
            "url": url_obj,
        }
        body = str(entry.get("request_body") or "")
        if body:
            ct = next(
                (v.lower() for k, v in headers.items() if k.lower() == "content-type"),
                "",
            )
            if "application/x-www-form-urlencoded" in ct:
                req_obj["body"] = {
                    "mode": "urlencoded",
                    "urlencoded": [
                        {"key": k, "value": v, "type": "text"}
                        for k, v in parse_qsl(body, keep_blank_values=True)
                    ],
                }
            else:
                req_obj["body"] = {
                    "mode": "raw",
                    "raw": body,
                    "options": {
                        "raw": {
                            "language": "json"
                            if "json" in ct or body.strip().startswith(("{", "["))
                            else "text"
                        }
                    },
                }

        short_path = parsed.path or "/"
        return {"name": f"{idx}. [{method}] {short_path}", "request": req_obj}

    has_actions = any(str(e.get("action_label") or "").strip() for e in entries)
    if not has_actions:
        flat_items = [
            it for idx, e in enumerate(entries, 1) if (it := _build_item(idx, e)) is not None
        ]
        return {
            "info": {
                "name": name,
                "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
            },
            "item": flat_items,
        }

    folders: list[dict[str, Any]] = []
    by_key: dict[str, dict[str, Any]] = {}
    for e in entries:
        key = str(e.get("action_id") or "init")
        label = str(e.get("action_label") or "초기 페이지 로드").strip()
        if key not in by_key:
            folder = {"name": f"{len(folders) + 1}. {label}", "item": []}
            by_key[key] = folder
            folders.append(folder)
        it = _build_item(len(by_key[key]["item"]) + 1, e)
        if it is not None:
            by_key[key]["item"].append(it)

    return {
        "info": {
            "name": name,
            "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
        },
        "item": [f for f in folders if f["item"]],
    }


def build_multi_curl_script(
    entries: list[dict[str, Any]], *, mask_sensitive: bool = True
) -> str:
    """Build a multi-step commented cURL script grouped by scenario action steps."""
    lines = ["# Good ETC Scenario cURL Script", ""]
    last_key: Optional[str] = None
    step_no = 0
    for entry in entries:
        key = str(entry.get("action_id") or "init")
        if key != last_key:
            step_no += 1
            label = str(entry.get("action_label") or "초기 페이지 로드")
            lines.append(f"# === Step {step_no}: {label} ===")
            last_key = key
        lines.append(build_curl_command(entry, mask_sensitive=mask_sensitive))
        lines.append("")
    return "\n".join(lines).strip()


def build_api_spec_markdown(
    entries: list[dict[str, Any]], *, mask_sensitive: bool = True
) -> str:
    """Build a concise Markdown API specification grouped by user action steps."""
    lines = ["# Good ETC API 시나리오 명세", ""]
    last_key: Optional[str] = None
    step_no = 0
    for entry in entries:
        key = str(entry.get("action_id") or "init")
        if key != last_key:
            step_no += 1
            label = str(entry.get("action_label") or "초기 페이지 로드")
            lines.append(f"## Step {step_no}. {label}")
            lines.append("")
            last_key = key
        method = str(entry.get("method") or "GET").upper()
        url = str(entry.get("url") or "")
        status = entry.get("status") or "-"
        lines.append(f"### `{method}` `{url}` (HTTP {status})")
        req_body = pretty_format_body(str(entry.get("request_body") or ""))
        if req_body:
            lines.append("- **Request Body**:")
            lines.append("```json")
            lines.append(req_body[:2000])
            lines.append("```")
        resp_body = pretty_format_body(str(entry.get("response_body") or ""))
        if resp_body:
            lines.append("- **Response Preview**:")
            lines.append("```json")
            lines.append(resp_body[:2000])
            lines.append("```")
        lines.append("")
    return "\n".join(lines).strip()


ACTION_TRACKER_JS = r"""
(() => {
  function describeEl(el) {
    if (!el) return '';
    const txt = (el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('title') || el.id || '').trim();
    return txt.replace(/\s+/g, ' ').slice(0, 36);
  }

  function postAction(kind, el) {
    try {
      const label = describeEl(el) || (el && el.tagName ? el.tagName.toLowerCase() : 'element');
      if (window.chrome && window.chrome.webview && window.chrome.webview.postMessage) {
        window.chrome.webview.postMessage(JSON.stringify({
          type: 'goodetc:dev-action',
          label: `${kind} "${label}"`,
          page_url: window.location.href,
          ts: new Date().toTimeString().slice(0, 8),
        }));
      }
    } catch (_e) {}
  }

  function attachDoc(doc, win) {
    if (!doc || doc.__GOOD_ETC_ACTION_BOUND__) return;
    doc.__GOOD_ETC_ACTION_BOUND__ = true;

    doc.addEventListener('click', (ev) => {
      const raw = ev.target && ev.target.nodeType === 1 ? ev.target : (ev.target && ev.target.parentElement);
      if (!raw) return;
      let target = raw.closest
        ? raw.closest('button, a, input[type="submit"], input[type="button"], [role="button"], [role="tab"], [role="menuitem"], [ng-click], [onclick], label')
        : null;
      if (!target) {
        // Also capture modern SPA clickable div/span/li elements (cursor: pointer)
        let cur = raw;
        for (let d = 0; d < 4 && cur && cur !== doc.body; d += 1) {
          try {
            const cs = win.getComputedStyle(cur);
            if (cs && cs.cursor === 'pointer') {
              target = cur;
              break;
            }
          } catch (_e) {}
          cur = cur.parentElement;
        }
      }
      if (target) postAction('🖱 클릭:', target);
    }, true);

    doc.addEventListener('submit', (ev) => {
      postAction('⌨ 폼 제출:', ev.target);
    }, true);

    // Attach to same-origin iframes (e.g. groupware / ERP)
    try {
      doc.querySelectorAll('iframe, frame').forEach((fr) => {
        try {
          if (fr.contentDocument && fr.contentWindow) {
            attachDoc(fr.contentDocument, fr.contentWindow);
          }
        } catch (_e) {}
      });
    } catch (_e) {}
  }

  attachDoc(document, window);
})();
"""


# =========================================================================
# Native WinForms + WebView2 Multi-Tab Browser Host
# =========================================================================

THEMES: dict[str, dict[str, tuple[int, int, int]]] = {
    "dark": {
        "strip_bg": (11, 18, 34),
        "nav_bg": (17, 26, 46),
        "tab_active": (24, 38, 66),
        "tab_hover": (20, 31, 54),
        "tab_idle": (11, 18, 34),
        "border": (38, 52, 82),
        "omni_bg": (11, 18, 34),
        "omni_border": (44, 60, 92),
        "text": (241, 245, 249),
        "text_muted": (148, 163, 184),
        "text_sleep": (100, 116, 139),
        "accent": (52, 211, 153),
        "accent_soft": (18, 58, 52),
        "incognito": (167, 139, 250),
        "danger": (239, 68, 68),
        "btn_hover": (30, 44, 74),
        "toast_bg": (15, 23, 42),
    },
    "light": {
        "strip_bg": (232, 238, 248),
        "nav_bg": (248, 250, 253),
        "tab_active": (255, 255, 255),
        "tab_hover": (240, 245, 252),
        "tab_idle": (232, 238, 248),
        "border": (209, 219, 234),
        "omni_bg": (255, 255, 255),
        "omni_border": (203, 213, 225),
        "text": (15, 23, 42),
        "text_muted": (71, 85, 105),
        "text_sleep": (148, 163, 184),
        "accent": (16, 185, 129),
        "accent_soft": (219, 246, 236),
        "incognito": (124, 58, 237),
        "danger": (239, 68, 68),
        "btn_hover": (226, 234, 246),
        "toast_bg": (15, 23, 42),
    },
}


@dataclass
class BrowserTab:
    tab_id: int
    title: str
    url: str
    pinned: bool = False
    incognito: bool = False
    webview: Any = None
    core: Any = None
    ready: bool = False
    loading: bool = False
    suspended: bool = False
    muted: bool = False
    can_go_back: bool = False
    can_go_forward: bool = False
    last_active: float = field(default_factory=time.monotonic)
    rect_x: int = 0
    rect_w: int = 0
    close_x: int = 0
    media_items: list[dict[str, str]] = field(default_factory=list)
    force_dark: bool = False
    copy_unlocked: bool = False
    reveal_hidden_ui: bool = False
    auto_refresh_sec: int = 0
    next_refresh_at: float = 0.0
    dev_cdp_enabled: bool = False
    dev_requests: list[dict[str, Any]] = field(default_factory=list)
    dev_req_by_id: dict[str, dict[str, Any]] = field(default_factory=dict)
    dev_actions: list[dict[str, str]] = field(default_factory=list)
    dev_dom_findings: list[dict[str, Any]] = field(default_factory=list)
    dev_action_seq: int = 0
    dev_cur_action_id: str = "init"
    dev_cur_action_label: str = "초기 페이지 로드"
    dev_cur_action_ts: str = ""


def run_browser_host(
    home_url: str,
    *,
    app_title: str = "Good ETC Studio Browser",
    width: int = 1360,
    height: int = 900,
    sleep_after_seconds: int = 180,
    icon_path: Optional[str] = None,
) -> None:
    """Launch the native WinForms multi-tab WebView2 lightweight browser."""
    _enable_high_dpi()

    import clr  # type: ignore
    import webview as _pywebview  # type: ignore

    webview_pkg_dir = Path(_pywebview.__file__).resolve().parent
    lib_dir = webview_pkg_dir / "lib"

    # Ensure native WebView2Loader.dll is discoverable on any Windows PC (portable/frozen)
    arch_folder = "win-x64" if ctypes.sizeof(ctypes.c_void_p) == 8 else "win-x86"
    native_dir = lib_dir / "runtimes" / arch_folder / "native"
    for dll_dir in (native_dir, lib_dir):
        if dll_dir.is_dir():
            dll_dir_str = str(dll_dir)
            try:
                os.add_dll_directory(dll_dir_str)
            except Exception:
                pass
            if dll_dir_str not in os.environ.get("PATH", ""):
                os.environ["PATH"] = dll_dir_str + os.pathsep + os.environ.get("PATH", "")
    loader_dll = native_dir / "WebView2Loader.dll"
    if loader_dll.is_file():
        with contextlib.suppress(Exception):
            ctypes.WinDLL(str(loader_dll))

    clr.AddReference("System")
    clr.AddReference("System.Drawing")
    clr.AddReference("System.Windows.Forms")
    clr.AddReference(str(lib_dir / "Microsoft.Web.WebView2.Core.dll"))
    clr.AddReference(str(lib_dir / "Microsoft.Web.WebView2.WinForms.dll"))

    import System  # type: ignore
    from System import Uri  # type: ignore
    from System.Drawing import (  # type: ignore
        Bitmap,
        Brush,
        Color,
        Font,
        FontStyle,
        Graphics,
        Icon,
        Image,
        Pen,
        Point,
        PointF,
        Rectangle,
        RectangleF,
        Size,
        SolidBrush,
        StringAlignment,
        StringFormat,
        StringTrimming,
    )
    from System.Drawing.Drawing2D import GraphicsPath, SmoothingMode  # type: ignore
    from System.IO import MemoryStream  # type: ignore
    from System.Windows.Forms import (  # type: ignore
        Application,
        BorderStyle,
        Button,
        Clipboard,
        ComboBox,
        ComboBoxStyle,
        ContextMenuStrip,
        Cursors,
        DialogResult,
        DockStyle,
        FolderBrowserDialog,
        Form,
        FormBorderStyle,
        FormStartPosition,
        Keys,
        Label,
        ListBox,
        MouseButtons,
        Padding,
        Panel,
        ScrollBars,
        TextBox,
        Timer as WinTimer,
        ToolStripMenuItem,
        ToolStripSeparator,
        ToolTip,
    )
    from Microsoft.Web.WebView2.Core import (  # type: ignore
        CoreWebView2CapturePreviewImageFormat,
        CoreWebView2ContextMenuItemKind,
        CoreWebView2Environment,
        CoreWebView2EnvironmentOptions,
        CoreWebView2WebResourceContext,
    )
    from Microsoft.Web.WebView2.WinForms import WebView2  # type: ignore

    Application.EnableVisualStyles()
    try:
        Application.SetCompatibleTextRenderingDefault(False)
    except Exception:
        pass

    def rgb(key: str, theme_name: str) -> Any:
        r, g, b = THEMES[theme_name][key]
        return Color.FromArgb(r, g, b)

    def _hwnd_int(ctrl: Any) -> int:
        try:
            h = ctrl.Handle
            return h.ToInt64() if hasattr(h, "ToInt64") else int(h)
        except Exception:
            return 0

    @contextlib.contextmanager
    def rounded_path(rect: Any, radius: int) -> Any:
        path = GraphicsPath()
        try:
            d = max(2, radius * 2)
            x, y, w, h = rect.X, rect.Y, rect.Width, rect.Height
            path.AddArc(x, y, d, d, 180, 90)
            path.AddArc(x + w - d, y, d, d, 270, 90)
            path.AddArc(x + w - d, y + h - d, d, d, 0, 90)
            path.AddArc(x, y + h - d, d, d, 90, 90)
            path.CloseFigure()
            yield path
        finally:
            try:
                path.Dispose()
            except Exception:
                pass

    @contextlib.contextmanager
    def top_rounded_path(rect: Any, radius: int) -> Any:
        path = GraphicsPath()
        try:
            d = max(2, radius * 2)
            x, y, w, h = rect.X, rect.Y, rect.Width, rect.Height
            path.AddArc(x, y, d, d, 180, 90)
            path.AddArc(x + w - d, y, d, d, 270, 90)
            path.AddLine(x + w, y + h, x, y + h)
            path.CloseFigure()
            yield path
        finally:
            try:
                path.Dispose()
            except Exception:
                pass

    class DoubleBufferedPanel(Panel):
        def __init__(self) -> None:
            super().__init__()
            self.DoubleBuffered = True
            self.ResizeRedraw = True

    class PillIconButton(DoubleBufferedPanel):
        def __init__(
            self,
            label: str,
            on_click: Callable[[], None],
            *,
            width_px: int = 32,
            height_px: int = 28,
            pill: bool = False,
            font_size: float = 9.5,
        ) -> None:
            super().__init__()
            self._label = label
            self._on_click = on_click
            self._hover = False
            self._enabled = True
            self._active = False
            self._pill = pill
            self._theme = "dark"
            self._accent_override: str | None = None
            self.Size = Size(width_px, height_px)
            self.Cursor = Cursors.Hand
            self._font = Font("Segoe UI Emoji", font_size, FontStyle.Bold)
            self.Paint += self._on_paint
            self.MouseEnter += self._on_enter
            self.MouseLeave += self._on_leave
            self.MouseClick += self._on_mouse_click

        def set_state(
            self,
            *,
            label: str | None = None,
            enabled: bool | None = None,
            active: bool | None = None,
            theme: str | None = None,
            accent_key: str | None = None,
        ) -> None:
            if label is not None:
                self._label = label
            if enabled is not None:
                self._enabled = enabled
                self.Cursor = Cursors.Hand if enabled else Cursors.Default
            if active is not None:
                self._active = active
            if theme is not None:
                self._theme = theme
            if accent_key is not None:
                self._accent_override = accent_key
            self.Invalidate()

        def _on_enter(self, _s: Any, _e: Any) -> None:
            self._hover = True
            self.Invalidate()

        def _on_leave(self, _s: Any, _e: Any) -> None:
            self._hover = False
            self.Invalidate()

        def _on_mouse_click(self, _s: Any, e: Any) -> None:
            if self._enabled and e.Button == MouseButtons.Left:
                self._on_click()

        def _on_paint(self, _s: Any, e: Any) -> None:
            g = e.Graphics
            g.SmoothingMode = SmoothingMode.AntiAlias
            rect = Rectangle(1, 1, self.Width - 2, self.Height - 2)
            radius = (self.Height - 2) // 2 if self._pill else 7

            if self._active:
                bg_color = rgb("accent_soft", self._theme)
                border_key = self._accent_override or "accent"
                with rounded_path(rect, radius) as path:
                    g.FillPath(SolidBrush(bg_color), path)
                    g.DrawPath(Pen(rgb(border_key, self._theme), 1.0), path)
            elif self._hover and self._enabled:
                with rounded_path(rect, radius) as path:
                    g.FillPath(SolidBrush(rgb("btn_hover", self._theme)), path)

            if not self._enabled:
                fg = rgb("text_sleep", self._theme)
            elif self._active:
                fg = rgb(self._accent_override or "accent", self._theme)
            else:
                fg = rgb("text", self._theme)

            sf = StringFormat()
            sf.Alignment = StringAlignment.Center
            sf.LineAlignment = StringAlignment.Center
            g.DrawString(
                self._label,
                self._font,
                SolidBrush(fg),
                RectangleF(0, 0, float(self.Width), float(self.Height)),
                sf,
            )

    class GoodEtcBrowserForm(Form):
        def __init__(self) -> None:
            super().__init__()
            self.Text = app_title
            self.Width = width
            self.Height = height
            self.MinimumSize = Size(720, 520)
            self.StartPosition = FormStartPosition.CenterScreen
            self.KeyPreview = True
            try:
                if icon_path and Path(icon_path).is_file():
                    self.Icon = Icon(str(icon_path))
                elif getattr(sys, "frozen", False):
                    extracted = Icon.ExtractAssociatedIcon(sys.executable)
                    if extracted is not None:
                        self.Icon = extracted
            except Exception:
                pass

            self._theme = "dark"
            self._adblock_on = True
            self._blocked_count = 0
            self._redirect_blocked_count = 0
            self._tabs: list[BrowserTab] = []
            self._closed_urls: list[str] = []
            self._active_tab_id: int = -1
            self._next_tab_id = 1
            self._hover_tab_id: int = -1
            self._hover_close_id: int = -1
            self._hover_add_btn = False
            self._add_btn_rect = Rectangle(0, 0, 28, 28)
            self._omni_focused = False
            self._env: Any = None
            self._env_ready = False
            self._pending_inits: list[BrowserTab] = []
            self._loading_progress = 0.0
            self._toast_text = ""
            self._toast_until = 0.0
            self._ram_label = "RAM ..."
            self._bookmarks: list[dict[str, str]] = self._load_cached_bookmarks()
            self._bookmark_rects: list[tuple[Any, dict[str, str]]] = []
            self._bookmark_overflow: list[dict[str, str]] = []
            self._bookmark_overflow_rect = Rectangle(0, 0, 0, 0)
            self._hover_bookmark_idx: int = -1
            self._hover_bookmark_overflow = False
            self._last_bookmark_tip = ""
            self._drag_bookmark_idx: int = -1
            self._drag_start_x: int = 0
            self._dragging_bookmark: bool = False
            self._drag_drop_idx: int = -1
            self._favicon_bitmaps: dict[str, Any] = {}
            self._favicon_fetching: set[str] = set()
            self._download_dir: Path = self._load_download_dir()
            self._custom_home_url: str = self._load_custom_home_url()
            self._allow_popups: bool = self._load_allow_popups()
            self._global_zoom: float = self._load_zoom_factor()
            self._syncing_zoom: bool = False
            self._always_on_top: bool = False
            self._opacity_pct: int = 100
            self._vault = PasswordVault()
            self._pending_cred: Optional[dict[str, str]] = None

            self._tooltip = ToolTip()
            self._tooltip.AutoPopDelay = 4000
            self._tooltip.InitialDelay = 350

            self._font_tab = Font("Malgun Gothic", 9.0, FontStyle.Regular)
            self._font_tab_bold = Font("Malgun Gothic", 9.0, FontStyle.Bold)
            self._font_small = Font("Malgun Gothic", 8.2, FontStyle.Bold)
            self._font_omni = Font("Malgun Gothic", 9.8, FontStyle.Regular)

            self._build_ui()
            self._build_tab_context_menu()
            self._apply_theme("dark")

            self.Load += self._on_form_load
            self.KeyDown += self._on_key_down
            self.FormClosing += self._on_form_closing

            # Periodic timers (all on UI thread via WinForms Timer)
            self._sleep_timer = WinTimer()
            self._sleep_timer.Interval = 5000
            self._sleep_timer.Tick += self._on_sleep_tick
            self._sleep_timer.Start()

            self._ram_timer = WinTimer()
            self._ram_timer.Interval = 4000
            self._ram_timer.Tick += self._on_ram_tick
            self._ram_timer.Start()

            self._anim_timer = WinTimer()
            self._anim_timer.Interval = 35
            self._anim_timer.Tick += self._on_anim_tick
            self._anim_timer.Start()

        # ---- UI Construction ----
        def _build_ui(self) -> None:
            # 1. Main Content Host (Dock.Fill — added first so Top controls stack above cleanly)
            self._content_host = DoubleBufferedPanel()
            self._content_host.Dock = DockStyle.Fill

            # Floating toast banner inside content host bottom-right
            self._toast_panel = DoubleBufferedPanel()
            self._toast_panel.Visible = False
            self._toast_panel.Size = Size(320, 34)
            self._toast_panel.Paint += self._paint_toast

            # 2. 2px Emerald Loading Bar
            self._progress_bar = DoubleBufferedPanel()
            self._progress_bar.Dock = DockStyle.Top
            self._progress_bar.Height = 2
            self._progress_bar.Paint += self._paint_progress

            # 3. Navigation & Omnibox Bar (42px)
            self._nav_bar = DoubleBufferedPanel()
            self._nav_bar.Dock = DockStyle.Top
            self._nav_bar.Height = 42
            self._nav_bar.Paint += self._paint_nav_bar
            self._nav_bar.Resize += self._layout_nav_bar

            self._btn_back = PillIconButton("←", self._go_back, width_px=30)
            self._btn_fwd = PillIconButton("→", self._go_forward, width_px=30)
            self._btn_reload = PillIconButton("↻", self._reload_or_stop, width_px=30)
            self._btn_home = PillIconButton("🏠", self._go_custom_home, width_px=30)
            self._btn_home.MouseDown += self._on_home_btn_mouse_down

            self._omni_box = DoubleBufferedPanel()
            self._omni_box.Height = 30
            self._omni_box.Paint += self._paint_omni_box
            self._omni_box.MouseDown += self._on_omni_box_mouse_down

            self._omni_input = TextBox()
            self._omni_input.BorderStyle = getattr(BorderStyle, "None")
            self._omni_input.Font = self._font_omni
            self._omni_input.GotFocus += self._on_omni_focus
            self._omni_input.LostFocus += self._on_omni_blur
            self._omni_input.KeyDown += self._on_omni_keydown
            self._omni_input.MouseUp += self._on_omni_mouseup
            self._omni_just_focused = False
            self._omni_box.Controls.Add(self._omni_input)

            self._btn_fav = PillIconButton("☆", self._add_current_to_favorites, width_px=30)
            self._btn_fav.MouseDown += self._on_fav_btn_mouse_down
            self._btn_adblock = PillIconButton(
                "🛡", self._toggle_adblock, width_px=32, pill=True
            )
            self._btn_ram = PillIconButton(
                "🧹 ...", self._sweep_memory, width_px=84, pill=True, font_size=8.2
            )
            self._btn_media = PillIconButton(
                "🎬", self._open_media_downloader, width_px=42, pill=True, font_size=8.4
            )
            self._btn_studio = PillIconButton(
                "⚡", self._open_studio_hub, width_px=32, pill=True, font_size=9.2
            )
            self._btn_dl = PillIconButton("↓", self._open_downloads, width_px=30)

            self._tooltip.SetToolTip(self._btn_back, "뒤로 (Alt+←)")
            self._tooltip.SetToolTip(self._btn_fwd, "앞으로 (Alt+→)")
            self._tooltip.SetToolTip(self._btn_reload, "새로고침 / 중지 (Ctrl+R)")
            self._tooltip.SetToolTip(
                self._btn_home,
                f"홈 페이지 이동: {self._custom_home_url} (우클릭: 홈 주소 변경)",
            )
            self._tooltip.SetToolTip(self._btn_fav, "Good ETC 즐겨찾기에 추가")
            self._tooltip.SetToolTip(
                self._btn_adblock, "광고·트래커 및 강제 리다이렉트 차단 ON/OFF"
            )
            self._tooltip.SetToolTip(
                self._btn_ram, "원클릭 메모리 정리 (비활성 탭 즉시 절전)"
            )
            self._tooltip.SetToolTip(
                self._btn_media, "페이지 영상 감지 · PIP · 4배속 · 다운로드"
            )
            self._tooltip.SetToolTip(
                self._btn_studio,
                "Good ETC 스튜디오 도구 (항상 위 · 투명도 · 전체 캡처/PDF · 메모/AI · 다크 · 비밀번호 · 시크릿)",
            )
            self._tooltip.SetToolTip(self._btn_dl, "다운로드 목록 / 저장 경로 변경")

            for ctrl in (
                self._btn_back,
                self._btn_fwd,
                self._btn_reload,
                self._btn_home,
                self._omni_box,
                self._btn_fav,
                self._btn_adblock,
                self._btn_ram,
                self._btn_media,
                self._btn_studio,
                self._btn_dl,
            ):
                self._nav_bar.Controls.Add(ctrl)

            # 3b. Single-Row Bookmarks Bar (30px, right below address bar)
            self._bookmarks_bar = DoubleBufferedPanel()
            self._bookmarks_bar.Dock = DockStyle.Top
            self._bookmarks_bar.Height = 30
            self._bookmarks_bar.Cursor = Cursors.Hand
            self._bookmarks_bar.Paint += self._paint_bookmarks_bar
            self._bookmarks_bar.MouseMove += self._on_bookmarks_mouse_move
            self._bookmarks_bar.MouseLeave += self._on_bookmarks_mouse_leave
            self._bookmarks_bar.MouseDown += self._on_bookmarks_mouse_down
            self._bookmarks_bar.MouseUp += self._on_bookmarks_mouse_up
            self._bookmarks_overflow_menu = ContextMenuStrip()

            # 3c. Password Save / Update Prompt Bar (Docked Top so it is NEVER behind WebView2)
            self._cred_banner = DoubleBufferedPanel()
            self._cred_banner.Dock = DockStyle.Top
            self._cred_banner.Height = 40
            self._cred_banner.Visible = False
            self._cred_banner.Paint += self._paint_cred_banner
            self._cred_banner.Resize += self._layout_cred_banner

            self._cred_label = Label()
            self._cred_label.AutoSize = False
            self._cred_label.Font = self._font_tab_bold
            self._cred_label.TextAlign = getattr(
                System.Drawing.ContentAlignment, "MiddleLeft"
            )
            self._cred_btn_accept = PillIconButton(
                "저장", self._accept_pending_cred, width_px=76, height_px=26, pill=True, font_size=8.6
            )
            self._cred_btn_accept.set_state(active=True)
            self._cred_btn_dismiss = PillIconButton(
                "안 함", self._dismiss_pending_cred, width_px=64, height_px=26, pill=True, font_size=8.6
            )
            self._cred_btn_close = PillIconButton(
                "×", self._dismiss_pending_cred, width_px=26, height_px=26, font_size=9.5
            )
            for ctrl in (
                self._cred_label,
                self._cred_btn_accept,
                self._cred_btn_dismiss,
                self._cred_btn_close,
            ):
                self._cred_banner.Controls.Add(ctrl)

            # 4. Top Tab Strip (38px)
            self._tab_strip = DoubleBufferedPanel()
            self._tab_strip.Dock = DockStyle.Top
            self._tab_strip.Height = 38
            self._tab_strip.Paint += self._paint_tab_strip
            self._tab_strip.MouseMove += self._on_tab_mouse_move
            self._tab_strip.MouseLeave += self._on_tab_mouse_leave
            self._tab_strip.MouseDown += self._on_tab_mouse_down

            self.Controls.Add(self._content_host)
            self.Controls.Add(self._progress_bar)
            self.Controls.Add(self._cred_banner)
            self.Controls.Add(self._bookmarks_bar)
            self.Controls.Add(self._nav_bar)
            self.Controls.Add(self._tab_strip)
            self._content_host.Controls.Add(self._toast_panel)
            self._layout_nav_bar(None, None)
            self._layout_cred_banner(None, None)

        def _build_tab_context_menu(self) -> None:
            self._ctx_tab_id = -1
            menu = ContextMenuStrip()
            self._mi_sleep = ToolStripMenuItem("이 탭 절전 (메모리 절약)")
            self._mi_sleep.Click += lambda _s, _e: self._suspend_tab_by_id(self._ctx_tab_id)
            self._mi_mute = ToolStripMenuItem("탭 소리 끄기 / 켜기")
            self._mi_mute.Click += lambda _s, _e: self._toggle_mute_tab(self._ctx_tab_id)

            self._mi_auto_refresh = ToolStripMenuItem("자동 새로고침 감시")
            for label_ar, sec_ar in (
                ("끄기", 0),
                ("30초마다", 30),
                ("1분마다", 60),
                ("5분마다", 300),
            ):
                sub_mi = ToolStripMenuItem(label_ar)
                sub_mi.Click += lambda _s, _e, _sec=sec_ar: self._set_tab_auto_refresh(
                    self._ctx_tab_id, _sec
                )
                self._mi_auto_refresh.DropDownItems.Add(sub_mi)

            self._mi_force_dark = ToolStripMenuItem("강제 다크모드 ON/OFF")
            self._mi_force_dark.Click += lambda _s, _e: self._toggle_force_dark(
                self._find_tab(self._ctx_tab_id)
            )
            self._mi_pdf = ToolStripMenuItem("이 탭 PDF로 저장")
            self._mi_pdf.Click += lambda _s, _e: self._save_tab_pdf(
                self._find_tab(self._ctx_tab_id)
            )

            self._mi_reload = ToolStripMenuItem("새로고침")
            self._mi_reload.Click += lambda _s, _e: self._reload_tab_by_id(self._ctx_tab_id)
            self._mi_dup = ToolStripMenuItem("탭 복제")
            self._mi_dup.Click += lambda _s, _e: self._duplicate_tab_by_id(self._ctx_tab_id)
            self._mi_close_others = ToolStripMenuItem("다른 일반 탭 모두 닫기")
            self._mi_close_others.Click += lambda _s, _e: self._close_other_tabs(
                self._ctx_tab_id
            )
            self._mi_close = ToolStripMenuItem("탭 닫기")
            self._mi_close.Click += lambda _s, _e: self._close_tab(self._ctx_tab_id)

            for item in (
                self._mi_sleep,
                self._mi_mute,
                self._mi_auto_refresh,
                self._mi_force_dark,
                self._mi_pdf,
                ToolStripSeparator(),
                self._mi_reload,
                self._mi_dup,
                self._mi_close_others,
                self._mi_close,
            ):
                menu.Items.Add(item)
            self._tab_ctx_menu = menu

        def _layout_nav_bar(self, _s: Any, _e: Any) -> None:
            w = max(400, self._nav_bar.Width)
            y = 7
            x = 10
            for btn in (self._btn_back, self._btn_fwd, self._btn_reload, self._btn_home):
                btn.Location = Point(x, y)
                x += btn.Width + 4
            left_end = x + 6

            right_btns = (
                self._btn_dl,
                self._btn_studio,
                self._btn_media,
                self._btn_ram,
                self._btn_adblock,
                self._btn_fav,
            )
            rx = w - 10
            for btn in right_btns:
                rx -= btn.Width
                btn.Location = Point(rx, y)
                rx -= 5
            right_start = rx - 4

            omni_w = max(160, right_start - left_end)
            self._omni_box.Location = Point(left_end, 6)
            self._omni_box.Size = Size(omni_w, 30)
            zoom_reserve = 48 if abs(self._global_zoom - 1.0) >= 0.01 else 12
            self._omni_input.Location = Point(30, 6)
            self._omni_input.Size = Size(max(100, omni_w - 30 - zoom_reserve), 20)

        def _apply_theme(self, theme_name: str) -> None:
            self._theme = "light" if theme_name == "light" else "dark"
            _apply_windows_dark_titlebar(_hwnd_int(self), self._theme == "dark")
            self.BackColor = rgb("strip_bg", self._theme)
            self._tab_strip.BackColor = rgb("strip_bg", self._theme)
            self._nav_bar.BackColor = rgb("nav_bg", self._theme)
            self._bookmarks_bar.BackColor = rgb("nav_bg", self._theme)
            self._cred_banner.BackColor = rgb("accent_soft", self._theme)
            self._cred_label.BackColor = rgb("accent_soft", self._theme)
            self._cred_label.ForeColor = rgb("text", self._theme)
            self._content_host.BackColor = rgb("strip_bg", self._theme)
            self._omni_input.BackColor = rgb("omni_bg", self._theme)
            self._omni_input.ForeColor = rgb("text", self._theme)
            for btn in (
                self._btn_back,
                self._btn_fwd,
                self._btn_reload,
                self._btn_home,
                self._btn_fav,
                self._btn_adblock,
                self._btn_ram,
                self._btn_media,
                self._btn_studio,
                self._btn_dl,
                self._cred_btn_accept,
                self._cred_btn_dismiss,
                self._cred_btn_close,
            ):
                btn.set_state(theme=self._theme)
            self._sync_nav_buttons()
            self._tab_strip.Invalidate()
            self._nav_bar.Invalidate()
            self._bookmarks_bar.Invalidate()
            self._cred_banner.Invalidate()
            self._omni_box.Invalidate()

        # ---- Custom Painting ----
        def _paint_tab_strip(self, _s: Any, e: Any) -> None:
            g = e.Graphics
            g.SmoothingMode = SmoothingMode.AntiAlias
            g.Clear(rgb("strip_bg", self._theme))

            # Bottom divider
            g.DrawLine(
                Pen(rgb("border", self._theme), 1.0),
                0,
                self._tab_strip.Height - 1,
                self._tab_strip.Width,
                self._tab_strip.Height - 1,
            )

            count = len(self._tabs)
            if count == 0:
                return

            avail = max(200, self._tab_strip.Width - 52)
            pinned_w = 46
            other_count = max(0, count - 1)
            other_w = (
                min(206, max(92, (avail - pinned_w - 8) // max(1, other_count)))
                if other_count > 0
                else 0
            )

            x = 8
            for tab in self._tabs:
                tw = pinned_w if tab.pinned else other_w
                tab.rect_x = x
                tab.rect_w = tw
                is_active = tab.tab_id == self._active_tab_id
                is_hover = tab.tab_id == self._hover_tab_id
                rect = Rectangle(x, 5, tw - 4, self._tab_strip.Height - 5)

                if is_active:
                    with top_rounded_path(rect, 8) as path:
                        g.FillPath(SolidBrush(rgb("tab_active", self._theme)), path)
                    accent_key = "incognito" if tab.incognito else "accent"
                    bar_inset = 8 if tab.pinned else 10
                    bar_w = max(14, (tw - 4) - bar_inset * 2)
                    g.FillRectangle(
                        SolidBrush(rgb(accent_key, self._theme)),
                        Rectangle(x + bar_inset, self._tab_strip.Height - 3, bar_w, 2),
                    )
                elif is_hover:
                    with top_rounded_path(rect, 8) as path:
                        g.FillPath(SolidBrush(rgb("tab_hover", self._theme)), path)

                if tab.pinned:
                    psf = StringFormat()
                    psf.Alignment = StringAlignment.Center
                    psf.LineAlignment = StringAlignment.Center
                    g.DrawString(
                        "✦",
                        self._font_tab_bold,
                        SolidBrush(
                            rgb("accent", self._theme)
                            if is_active
                            else rgb("text_muted", self._theme)
                        ),
                        RectangleF(
                            float(x),
                            5.0,
                            float(tw - 4),
                            float(self._tab_strip.Height - 6),
                        ),
                        psf,
                    )
                    tab.close_x = -1
                    x += tw
                    continue

                prefix = ""
                if tab.incognito:
                    prefix = "◈ "
                elif tab.auto_refresh_sec > 0:
                    prefix = "↻ "
                elif tab.suspended:
                    prefix = "☾ "
                elif tab.muted:
                    prefix = "✕ "

                label = f"{prefix}{tab.title or '새 탭'}"
                fg = (
                    rgb("text", self._theme)
                    if is_active
                    else rgb("text_sleep", self._theme)
                    if tab.suspended
                    else rgb("text_muted", self._theme)
                )
                sf = StringFormat()
                sf.Trimming = StringTrimming.EllipsisCharacter
                sf.LineAlignment = StringAlignment.Center
                sf.FormatFlags = System.Drawing.StringFormatFlags.NoWrap

                text_right_pad = 10 if tab.pinned else 26
                text_rect = RectangleF(
                    float(x + 10),
                    6.0,
                    float(max(24, tw - 4 - 10 - text_right_pad)),
                    float(self._tab_strip.Height - 8),
                )
                g.DrawString(
                    label,
                    self._font_tab_bold if is_active else self._font_tab,
                    SolidBrush(fg),
                    text_rect,
                    sf,
                )

                if not tab.pinned:
                    cx = x + tw - 24
                    tab.close_x = cx
                    c_rect = Rectangle(cx, 11, 16, 16)
                    if self._hover_close_id == tab.tab_id:
                        with rounded_path(c_rect, 8) as cp:
                            g.FillPath(SolidBrush(rgb("danger", self._theme)), cp)
                        cf = Color.White
                    else:
                        cf = rgb("text_muted", self._theme)
                    csf = StringFormat()
                    csf.Alignment = StringAlignment.Center
                    csf.LineAlignment = StringAlignment.Center
                    g.DrawString(
                        "×",
                        self._font_small,
                        SolidBrush(cf),
                        RectangleF(float(cx), 10.0, 16.0, 17.0),
                        csf,
                    )
                else:
                    tab.close_x = -1

                x += tw

            # '+' New Tab Button
            add_rect = Rectangle(x + 4, 7, 26, 26)
            self._add_btn_rect = add_rect
            if self._hover_add_btn:
                with rounded_path(add_rect, 13) as ap:
                    g.FillPath(SolidBrush(rgb("btn_hover", self._theme)), ap)
            asf = StringFormat()
            asf.Alignment = StringAlignment.Center
            asf.LineAlignment = StringAlignment.Center
            g.DrawString(
                "+",
                self._font_tab_bold,
                SolidBrush(rgb("text", self._theme)),
                RectangleF(
                    float(add_rect.X),
                    float(add_rect.Y - 1),
                    float(add_rect.Width),
                    float(add_rect.Height),
                ),
                asf,
            )

        def _paint_nav_bar(self, _s: Any, e: Any) -> None:
            g = e.Graphics
            g.Clear(rgb("nav_bg", self._theme))
            g.DrawLine(
                Pen(rgb("border", self._theme), 1.0),
                0,
                self._nav_bar.Height - 1,
                self._nav_bar.Width,
                self._nav_bar.Height - 1,
            )

        def _paint_omni_box(self, _s: Any, e: Any) -> None:
            g = e.Graphics
            g.SmoothingMode = SmoothingMode.AntiAlias
            rect = Rectangle(1, 1, self._omni_box.Width - 2, self._omni_box.Height - 2)
            radius = rect.Height // 2
            with rounded_path(rect, radius) as path:
                g.FillPath(SolidBrush(rgb("omni_bg", self._theme)), path)
                border_key = "accent" if self._omni_focused else "omni_border"
                pen_w = 1.6 if self._omni_focused else 1.0
                g.DrawPath(Pen(rgb(border_key, self._theme), pen_w), path)

            tab = self._active_tab()
            url = (tab.url if tab else "") or ""
            glyph_color_key = "text_muted"
            if tab and tab.pinned:
                glyph = "✦"
                glyph_color_key = "accent"
            elif tab and tab.incognito:
                glyph = "◈"
                glyph_color_key = "incognito"
            elif url.startswith("https://"):
                glyph = "●"
                glyph_color_key = "accent"
            else:
                glyph = "○"
            sf = StringFormat()
            sf.Alignment = StringAlignment.Center
            sf.LineAlignment = StringAlignment.Center
            g.DrawString(
                glyph,
                self._font_small,
                SolidBrush(rgb(glyph_color_key, self._theme)),
                RectangleF(7.0, 0.0, 20.0, float(self._omni_box.Height)),
                sf,
            )

            # Live global zoom % pill on right side of omnibox when zoom != 100%
            if abs(self._global_zoom - 1.0) >= 0.01:
                pct = int(round(self._global_zoom * 100))
                z_rect = Rectangle(self._omni_box.Width - 46, 4, 40, 22)
                with rounded_path(z_rect, 10) as zp:
                    g.FillPath(SolidBrush(rgb("accent_soft", self._theme)), zp)
                zsf = StringFormat()
                zsf.Alignment = StringAlignment.Center
                zsf.LineAlignment = StringAlignment.Center
                g.DrawString(
                    f"{pct}%",
                    self._font_small,
                    SolidBrush(rgb("accent", self._theme)),
                    RectangleF(float(z_rect.X), float(z_rect.Y), float(z_rect.Width), float(z_rect.Height)),
                    zsf,
                )

        def _on_omni_box_mouse_down(self, _s: Any, e: Any) -> None:
            if abs(self._global_zoom - 1.0) >= 0.01 and e.X >= self._omni_box.Width - 48:
                self._set_global_zoom(1.0)
                return
            self._omni_input.Focus()

        def _paint_progress(self, _s: Any, e: Any) -> None:
            g = e.Graphics
            g.Clear(rgb("nav_bg", self._theme))
            if self._loading_progress > 0.01:
                pw = int(self._progress_bar.Width * min(1.0, self._loading_progress))
                g.FillRectangle(
                    SolidBrush(rgb("accent", self._theme)),
                    Rectangle(0, 0, pw, self._progress_bar.Height),
                )

        def _paint_toast(self, _s: Any, e: Any) -> None:
            g = e.Graphics
            g.SmoothingMode = SmoothingMode.AntiAlias
            rect = Rectangle(1, 1, self._toast_panel.Width - 2, self._toast_panel.Height - 2)
            with rounded_path(rect, 10) as path:
                g.FillPath(SolidBrush(rgb("toast_bg", self._theme)), path)
                g.DrawPath(Pen(rgb("accent", self._theme), 1.2), path)
            sf = StringFormat()
            sf.Alignment = StringAlignment.Center
            sf.LineAlignment = StringAlignment.Center
            g.DrawString(
                self._toast_text,
                self._font_small,
                SolidBrush(Color.White),
                RectangleF(
                    8.0, 0.0, float(self._toast_panel.Width - 16), float(self._toast_panel.Height)
                ),
                sf,
            )

        def _show_toast(self, msg: str, seconds: float = 2.4) -> None:
            self._toast_text = str(msg or "")
            self._toast_until = time.monotonic() + seconds
            tw = min(420, max(200, len(self._toast_text) * 9 + 44))
            self._toast_panel.Size = Size(tw, 34)
            self._toast_panel.Location = Point(
                max(12, self._content_host.Width - tw - 18),
                max(12, self._content_host.Height - 50),
            )
            self._toast_panel.Visible = True
            self._toast_panel.BringToFront()
            self._toast_panel.Invalidate()

        # ---- WebView2 Environment & Tab Lifecycle ----
        def _on_form_load(self, _s: Any, _e: Any) -> None:
            _apply_windows_dark_titlebar(_hwnd_int(self), self._theme == "dark")
            # Create pinned Good ETC Home tab first
            self._create_tab(home_url, title="Good ETC", pinned=True, activate=True)
            self._init_shared_environment()

        def _init_shared_environment(self) -> None:
            options = CoreWebView2EnvironmentOptions()
            # Keep WebView2 ultra-light: disable background sync/networking & cap renderer count
            options.AdditionalBrowserArguments = (
                "--disable-background-networking "
                "--disable-sync "
                "--disable-default-apps "
                "--disable-extensions "
                "--renderer-process-limit=4 "
                "--disable-features=msEdgeSidebarV2,msEdgeShoppingAssistant"
            )
            profile_dir = str(_default_profile_dir())
            task = CoreWebView2Environment.CreateAsync(None, profile_dir, options)
            awaiter = task.GetAwaiter()

            def _on_env_ready() -> None:
                try:
                    self._env = awaiter.GetResult()
                    self._env_ready = True
                    pending = list(self._pending_inits)
                    self._pending_inits.clear()
                    for tab in pending:
                        self._attach_webview(tab)
                except Exception as exc:
                    self._show_toast(f"WebView2 초기화 오류: {exc}", 5.0)

            awaiter.OnCompleted(System.Action(_on_env_ready))

        def _create_tab(
            self,
            url: str,
            *,
            title: str = "새 탭",
            pinned: bool = False,
            incognito: bool = False,
            activate: bool = True,
        ) -> BrowserTab:
            tab = BrowserTab(
                tab_id=self._next_tab_id,
                title=title,
                url=url,
                pinned=pinned,
                incognito=incognito,
            )
            self._next_tab_id += 1
            self._tabs.append(tab)

            wv = WebView2()
            wv.Dock = DockStyle.Fill
            wv.Visible = False
            try:
                wv.AllowExternalDrop = True
            except Exception:
                pass
            tab.webview = wv
            self._content_host.Controls.Add(wv)

            if self._env_ready:
                self._attach_webview(tab)
            else:
                self._pending_inits.append(tab)

            if activate:
                self._activate_tab(tab.tab_id)
            else:
                self._tab_strip.Invalidate()
            return tab

        def _attach_webview(self, tab: BrowserTab) -> None:
            if not self._env or not tab.webview:
                return
            try:
                if tab.incognito and hasattr(
                    self._env, "CreateCoreWebView2ControllerOptions"
                ):
                    ctrl_opts = self._env.CreateCoreWebView2ControllerOptions()
                    ctrl_opts.IsInPrivateModeEnabled = True
                    task = tab.webview.EnsureCoreWebView2Async(self._env, ctrl_opts)
                else:
                    task = tab.webview.EnsureCoreWebView2Async(self._env)
            except Exception:
                task = tab.webview.EnsureCoreWebView2Async(self._env)

            awaiter = task.GetAwaiter()

            def _on_core_ready() -> None:
                try:
                    awaiter.GetResult()
                except Exception:
                    return
                core = tab.webview.CoreWebView2
                if core is None:
                    return
                tab.core = core
                tab.ready = True

                settings = core.Settings
                settings.AreDefaultContextMenusEnabled = True
                settings.AreBrowserAcceleratorKeysEnabled = True
                settings.IsStatusBarEnabled = False
                settings.IsZoomControlEnabled = True
                # Apply global zoom factor to every new tab & sync Ctrl+Scroll across all tabs
                try:
                    if abs(self._global_zoom - 1.0) >= 0.01:
                        tab.webview.ZoomFactor = float(self._global_zoom)
                    tab.webview.ZoomFactorChanged += (
                        lambda s, ev, _t=tab: self._on_tab_zoom_changed(_t)
                    )
                except Exception:
                    pass
                # Native webpage right-click context menu integration
                if not tab.pinned:
                    try:
                        core.ContextMenuRequested += (
                            lambda s, ev, _t=tab: self._on_web_context_menu(_t, ev)
                        )
                    except Exception:
                        pass
                # Native lightweight password autosave & autofill (ON for normal tabs, OFF for Incognito)
                try:
                    allow_save = not tab.incognito
                    settings.IsPasswordAutosaveEnabled = allow_save
                    settings.IsGeneralAutofillEnabled = allow_save
                except Exception:
                    pass

                # Engine-level Ad & Tracker Resource Filter (skip pinned local Good ETC tab)
                if not tab.pinned:
                    try:
                        core.AddWebResourceRequestedFilter(
                            "*", CoreWebView2WebResourceContext.All
                        )
                        core.WebResourceRequested += (
                            lambda s, ev, _t=tab: self._on_web_resource_requested(_t, ev)
                        )
                        core.WebResourceResponseReceived += (
                            lambda s, ev, _t=tab: self._on_web_resource_response(_t, ev)
                        )
                    except Exception:
                        pass

                core.NavigationStarting += (
                    lambda s, ev, _t=tab: self._on_navigation_starting(_t, ev)
                )
                core.NavigationCompleted += (
                    lambda s, ev, _t=tab: self._on_navigation_completed(_t, ev)
                )
                core.DocumentTitleChanged += (
                    lambda s, ev, _t=tab: self._on_title_changed(_t)
                )
                core.SourceChanged += (
                    lambda s, ev, _t=tab: self._on_source_changed(_t)
                )
                core.HistoryChanged += (
                    lambda s, ev, _t=tab: self._on_history_changed(_t)
                )
                core.NewWindowRequested += (
                    lambda s, ev, _t=tab: self._on_new_window_requested(_t, ev)
                )
                core.DownloadStarting += (
                    lambda s, ev, _t=tab: self._on_download_starting(_t, ev)
                )
                if tab.pinned:
                    try:
                        core.AddScriptToExecuteOnDocumentCreatedAsync(
                            "window.__GOOD_ETC_NATIVE_BROWSER__ = true;"
                        )
                    except Exception:
                        pass
                    core.WebMessageReceived += (
                        lambda s, ev, _t=tab: self._on_home_web_message(ev)
                    )
                else:
                    try:
                        ad_flag = "true" if self._adblock_on else "false"
                        core.AddScriptToExecuteOnDocumentCreatedAsync(
                            f"window.__GOOD_ETC_ADBLOCK__ = {ad_flag};\n{YOUTUBE_ADBLOCK_JS}\n{CONTEXT_VIDEO_TRACKER_JS}"
                        )
                    except Exception:
                        pass
                    if not tab.incognito:
                        try:
                            core.AddScriptToExecuteOnDocumentCreatedAsync(PASSWORD_BRIDGE_JS)
                        except Exception:
                            pass
                        core.WebMessageReceived += (
                            lambda s, ev, _t=tab: self._on_web_tab_message(_t, ev)
                        )

                if tab.url and tab.url != "about:blank":
                    try:
                        core.Navigate(tab.url)
                    except Exception:
                        pass

            awaiter.OnCompleted(System.Action(_on_core_ready))

        # ---- WebView2 Event Handlers ----
        def _record_media_item(
            self,
            tab: BrowserTab,
            url: str,
            kind: str,
            *,
            title: str = "",
            poster: str = "",
            duration: str = "",
            playing: bool = False,
        ) -> None:
            if not url or not kind:
                return
            norm_url = normalize_media_url(url)
            for existing in tab.media_items:
                if existing.get("url") == norm_url:
                    if title and not existing.get("title"):
                        existing["title"] = title
                    if poster and not existing.get("poster"):
                        existing["poster"] = poster
                    if duration and not existing.get("duration"):
                        existing["duration"] = duration
                    if playing:
                        existing["playing"] = True
                    return
            if len(tab.media_items) >= 40:
                return
            tab.media_items.append(
                {
                    "url": norm_url,
                    "kind": kind,
                    "referer": tab.url or "",
                    "name": title or Path(urlparse(norm_url).path or "").name or kind.lower(),
                    "title": title,
                    "poster": poster,
                    "duration": duration,
                    "playing": playing,
                }
            )
            if tab.tab_id == self._active_tab_id:
                self._sync_nav_buttons()

        def _on_web_resource_response(self, tab: BrowserTab, ev: Any) -> None:
            """Detect extension-less or iframe-embedded HLS/DASH/MP4 streams via HTTP Content-Type."""
            try:
                if tab.pinned:
                    return
                resp = getattr(ev, "Response", None)
                req = getattr(ev, "Request", None)
                if resp is None or req is None:
                    return
                status = int(getattr(resp, "StatusCode", 0) or 0)
                if status < 200 or status >= 400:
                    return
                req_url = str(getattr(req, "Uri", "") or "").strip()
                if not req_url.startswith(("http://", "https://")):
                    return
                headers = getattr(resp, "Headers", None)
                if headers is None:
                    return
                ctype = ""
                try:
                    ctype = str(headers.GetHeader("Content-Type") or "")
                except Exception:
                    ctype = ""
                kind = classify_media_content_type(ctype, req_url)
                if not kind:
                    return
                if kind == "VIDEO":
                    try:
                        clen = int(str(headers.GetHeader("Content-Length") or "0") or 0)
                        if 0 < clen < 4096:
                            return
                    except Exception:
                        pass
                self._record_media_item(tab, req_url, kind)
            except Exception:
                pass

        def _on_web_resource_requested(self, tab: BrowserTab, ev: Any) -> None:
            try:
                req_url = str(ev.Request.Uri or "")
                kind = extract_media_kind(req_url)
                if kind:
                    self._record_media_item(tab, req_url, kind)
                if not self._adblock_on or not self._env:
                    return
                page_host = _extract_host(tab.url)
                if is_blocked_resource(req_url, page_host):
                    ev.Response = self._env.CreateWebResourceResponse(
                        MemoryStream(), 204, "No Content", ""
                    )
                    self._blocked_count += 1
                    self._tooltip.SetToolTip(
                        self._btn_adblock,
                        f"광고·트래커 차단 켜짐 (총 {self._blocked_count}건 차단)",
                    )
            except Exception:
                pass

        def _on_navigation_starting(self, tab: BrowserTab, ev: Any) -> None:
            try:
                uri = str(ev.Uri or "")
                is_user = bool(getattr(ev, "IsUserInitiated", True))
                if not tab.pinned and self._adblock_on and is_suspicious_redirect(
                    uri, tab.url, is_user_initiated=is_user
                ):
                    ev.Cancel = True
                    self._redirect_blocked_count += 1
                    self._show_toast("강제 리다이렉트 차단됨")
                    return
                tab.loading = True
                if normalize_credential_origin(uri) != normalize_credential_origin(tab.url):
                    tab.media_items = []
                if tab.tab_id == self._active_tab_id:
                    self._loading_progress = 0.18
                    self._sync_nav_buttons()
            except Exception:
                pass

        def _on_navigation_completed(self, tab: BrowserTab, _ev: Any) -> None:
            tab.loading = False
            if tab.tab_id == self._active_tab_id:
                self._loading_progress = 1.0
                self._sync_nav_buttons()
                self._sync_omnibox()
            if not tab.pinned and not tab.incognito and tab.core:
                self._try_autofill_tab(tab)
            if tab.dev_cdp_enabled and tab.core:
                try:
                    tab.core.ExecuteScriptAsync(ACTION_TRACKER_JS)
                except Exception:
                    pass

        def _on_title_changed(self, tab: BrowserTab) -> None:
            if not tab.core:
                return
            if not tab.pinned:
                title = str(tab.core.DocumentTitle or "").strip()
                tab.title = title or _extract_host(tab.url) or "새 탭"
                self._tab_strip.Invalidate()

        def _on_source_changed(self, tab: BrowserTab) -> None:
            if not tab.core:
                return
            tab.url = str(tab.core.Source or tab.url)
            if tab.tab_id == self._active_tab_id:
                if not self._omni_focused:
                    self._sync_omnibox()
                self._sync_nav_buttons()

        def _on_history_changed(self, tab: BrowserTab) -> None:
            if not tab.core:
                return
            tab.can_go_back = bool(tab.core.CanGoBack)
            tab.can_go_forward = bool(tab.core.CanGoForward)
            if tab.tab_id == self._active_tab_id:
                self._sync_nav_buttons()

        def _on_new_window_requested(self, tab: BrowserTab, ev: Any) -> None:
            try:
                uri = str(ev.Uri or "")
                is_user = bool(getattr(ev, "IsUserInitiated", True))
                if self._allow_popups:
                    # Allow native WebView2 popup window (preserves window.opener & session cookies)
                    ev.Handled = False
                    return
                ev.Handled = True
                if not uri:
                    return
                # Block non-user-initiated ad popup spam
                if not is_user and self._adblock_on and (
                    is_blocked_resource(uri, _extract_host(tab.url))
                    or is_suspicious_redirect(uri, tab.url, is_user_initiated=False)
                ):
                    self._blocked_count += 1
                    self._show_toast("자동 팝업 차단됨 (⚡ 메뉴에서 팝업 허용 가능)")
                    return
                self._create_tab(
                    uri,
                    title=_extract_host(uri) or "새 탭",
                    incognito=tab.incognito,
                    activate=True,
                )
            except Exception:
                pass

        def _on_download_starting(self, _tab: BrowserTab, ev: Any) -> None:
            try:
                orig = str(ev.ResultFilePath or "")
                fname = Path(orig).name if orig else f"download_{int(time.time())}"
                dl_dir = self._get_download_dir()
                target = dl_dir / fname
                ev.ResultFilePath = str(target)
                self._show_toast(f"다운로드 시작: {fname} ({dl_dir.name})")
            except Exception:
                pass

        def _on_home_web_message(self, ev: Any) -> None:
            try:
                raw = str(ev.TryGetWebMessageAsString() or "")
                msg = json.loads(raw)
                if not isinstance(msg, dict):
                    return
                mtype = msg.get("type")
                if mtype == "goodetc:open-tab":
                    url = normalize_navigation_input(str(msg.get("url") or ""))
                    title = str(msg.get("title") or _extract_host(url) or "새 탭")
                    if url and url != "about:blank":
                        self._create_tab(url, title=title, activate=True)
                elif mtype == "goodetc:theme":
                    self._apply_theme(str(msg.get("theme") or "dark"))
                elif mtype == "goodetc:favorites-sync":
                    raw_items = msg.get("items")
                    if isinstance(raw_items, list):
                        cleaned: list[dict[str, str]] = []
                        for item in raw_items:
                            if not isinstance(item, dict):
                                continue
                            t = str(item.get("title") or "").strip()
                            u = normalize_navigation_input(str(item.get("url") or ""))
                            if t and u and u != "about:blank":
                                cleaned.append({"title": t, "url": u})
                        self._bookmarks = cleaned
                        self._save_cached_bookmarks(cleaned)
                        self._bookmarks_bar.Invalidate()
                        self._sync_nav_buttons()
            except Exception:
                pass

        # ---- Single-Row Bookmarks Bar ----
        def _bookmarks_cache_path(self) -> Path:
            return _default_profile_dir().parent / "bookmarks_cache.json"

        def _favicons_cache_dir(self) -> Path:
            d = _default_profile_dir().parent / "favicons"
            d.mkdir(parents=True, exist_ok=True)
            return d

        def _decode_favicon_bytes(self, raw: bytes) -> Any:
            if not raw or len(raw) < 32:
                return None
            # Try standard PNG/JPG/GIF/BMP via Image.FromStream first
            try:
                ms = MemoryStream(raw)
                img = Image.FromStream(ms)
                bmp = Bitmap(img, Size(16, 16))
                img.Dispose()
                ms.Dispose()
                return bmp
            except Exception:
                pass
            # Fallback for Windows .ico files via Icon(stream)
            try:
                ms = MemoryStream(raw)
                ico = Icon(ms)
                bmp = Bitmap(ico.ToBitmap(), Size(16, 16))
                ico.Dispose()
                ms.Dispose()
                return bmp
            except Exception:
                return None

        def _get_or_fetch_favicon(self, url: str) -> Any:
            origin = normalize_credential_origin(url)
            host = _extract_host(url)
            if not host or not origin:
                return None
            if host in self._favicon_bitmaps:
                return self._favicon_bitmaps[host]
            if host in self._favicon_fetching:
                return None
            self._favicon_fetching.add(host)

            safe_name = re.sub(r"[^a-zA-Z0-9._-]+", "_", host)[:80]
            cache_file = self._favicons_cache_dir() / f"{safe_name}.img"

            def _fetch() -> None:
                raw: bytes = b""
                try:
                    if cache_file.is_file() and cache_file.stat().st_size > 32:
                        raw = cache_file.read_bytes()
                except Exception:
                    raw = b""

                if not raw:
                    candidates = [f"{origin}/favicon.ico"]
                    if not is_local_or_private_host(host):
                        candidates.append(
                            f"https://www.google.com/s2/favicons?domain={quote_plus(host)}&sz=32"
                        )
                    for cand in candidates:
                        try:
                            with _http_open_media(cand, timeout=6) as resp:
                                data = resp.read(262144)
                            if data and len(data) >= 32:
                                raw = data
                                try:
                                    cache_file.write_bytes(data)
                                except Exception:
                                    pass
                                break
                        except Exception:
                            continue

                bmp = self._decode_favicon_bytes(raw) if raw else None
                self._favicon_bitmaps[host] = bmp
                if bmp is not None:
                    try:
                        if not self.IsDisposed and self.IsHandleCreated:
                            self.BeginInvoke(
                                System.Action(lambda: self._bookmarks_bar.Invalidate())
                            )
                    except Exception:
                        pass

            threading.Thread(target=_fetch, daemon=True).start()
            return None

        def _load_cached_bookmarks(self) -> list[dict[str, str]]:
            try:
                p = self._bookmarks_cache_path()
                if not p.is_file():
                    return []
                data = json.loads(p.read_text(encoding="utf-8"))
                if not isinstance(data, list):
                    return []
                out: list[dict[str, str]] = []
                for item in data:
                    if isinstance(item, dict) and item.get("title") and item.get("url"):
                        out.append({"title": str(item["title"]), "url": str(item["url"])})
                return out
            except Exception:
                return []

        def _save_cached_bookmarks(self, items: list[dict[str, str]]) -> None:
            try:
                self._bookmarks_cache_path().write_text(
                    json.dumps(items, ensure_ascii=False, indent=2),
                    encoding="utf-8",
                )
            except Exception:
                pass

        def _paint_bookmarks_bar(self, _s: Any, e: Any) -> None:
            g = e.Graphics
            g.SmoothingMode = SmoothingMode.AntiAlias
            g.Clear(rgb("nav_bg", self._theme))
            g.DrawLine(
                Pen(rgb("border", self._theme), 1.0),
                0,
                self._bookmarks_bar.Height - 1,
                self._bookmarks_bar.Width,
                self._bookmarks_bar.Height - 1,
            )

            self._bookmark_rects = []
            self._bookmark_overflow = []
            self._bookmark_overflow_rect = Rectangle(0, 0, 0, 0)

            if not self._bookmarks:
                sf = StringFormat()
                sf.LineAlignment = StringAlignment.Center
                g.DrawString(
                    "☆ 즐겨찾기 바 — Good ETC 빠른 실행 또는 주소창 ☆ 버튼으로 사이트를 추가하세요 (Ctrl+Shift+B 숨기기)",
                    self._font_small,
                    SolidBrush(rgb("text_sleep", self._theme)),
                    RectangleF(12.0, 0.0, float(max(120, self._bookmarks_bar.Width - 24)), float(self._bookmarks_bar.Height)),
                    sf,
                )
                return

            x = 10
            max_x = self._bookmarks_bar.Width - 40
            sf = StringFormat()
            sf.Trimming = StringTrimming.EllipsisCharacter
            sf.LineAlignment = StringAlignment.Center
            sf.FormatFlags = System.Drawing.StringFormatFlags.NoWrap

            for idx, item in enumerate(self._bookmarks):
                title = item["title"]
                measured = g.MeasureString(title, self._font_small)
                chip_w = min(148, max(54, int(measured.Width) + 28))
                if x + chip_w > max_x:
                    self._bookmark_overflow = self._bookmarks[idx:]
                    break

                rect = Rectangle(x, 3, chip_w, 23)
                self._bookmark_rects.append((rect, item))
                is_drag_src = self._dragging_bookmark and idx == self._drag_bookmark_idx
                if is_drag_src:
                    with rounded_path(rect, 7) as path:
                        g.FillPath(SolidBrush(rgb("accent_soft", self._theme)), path)
                        g.DrawPath(Pen(rgb("accent", self._theme), 1.0), path)
                elif idx == self._hover_bookmark_idx:
                    with rounded_path(rect, 7) as path:
                        g.FillPath(SolidBrush(rgb("btn_hover", self._theme)), path)

                # Site favicon (real browser-like icon) with fallback to emerald star dot
                fav_bmp = self._get_or_fetch_favicon(item["url"])
                if fav_bmp is not None:
                    try:
                        g.DrawImage(fav_bmp, Rectangle(x + 5, 7, 15, 15))
                    except Exception:
                        fav_bmp = None
                if fav_bmp is None:
                    dot_sf = StringFormat()
                    dot_sf.Alignment = StringAlignment.Center
                    dot_sf.LineAlignment = StringAlignment.Center
                    g.DrawString(
                        "✦",
                        self._font_small,
                        SolidBrush(rgb("accent", self._theme)),
                        RectangleF(float(x + 4), 3.0, 14.0, 23.0),
                        dot_sf,
                    )
                g.DrawString(
                    title,
                    self._font_small,
                    SolidBrush(rgb("text", self._theme) if (idx == self._hover_bookmark_idx or is_drag_src) else rgb("text_muted", self._theme)),
                    RectangleF(float(x + 23), 3.0, float(chip_w - 27), 23.0),
                    sf,
                )
                x += chip_w + 4

            # Draw crisp 2px emerald insertion guide while dragging
            if self._dragging_bookmark and 0 <= self._drag_drop_idx <= len(self._bookmark_rects):
                if self._drag_drop_idx == len(self._bookmark_rects):
                    ins_x = (
                        self._bookmark_rects[-1][0].Right + 2
                        if self._bookmark_rects
                        else 10
                    )
                else:
                    ins_x = self._bookmark_rects[self._drag_drop_idx][0].X - 2
                g.FillRectangle(
                    SolidBrush(rgb("accent", self._theme)),
                    Rectangle(max(4, ins_x), 4, 2, 21),
                )

            if self._bookmark_overflow:
                ov_rect = Rectangle(self._bookmarks_bar.Width - 34, 3, 24, 23)
                self._bookmark_overflow_rect = ov_rect
                if self._hover_bookmark_overflow:
                    with rounded_path(ov_rect, 7) as path:
                        g.FillPath(SolidBrush(rgb("btn_hover", self._theme)), path)
                osf = StringFormat()
                osf.Alignment = StringAlignment.Center
                osf.LineAlignment = StringAlignment.Center
                g.DrawString(
                    "»",
                    self._font_tab_bold,
                    SolidBrush(rgb("text", self._theme)),
                    RectangleF(float(ov_rect.X), 2.0, float(ov_rect.Width), 23.0),
                    osf,
                )

        def _on_bookmarks_mouse_move(self, _s: Any, e: Any) -> None:
            if self._drag_bookmark_idx >= 0 and e.Button == MouseButtons.Left:
                if not self._dragging_bookmark and abs(e.X - self._drag_start_x) >= 6:
                    self._dragging_bookmark = True
                if self._dragging_bookmark:
                    drop_idx = len(self._bookmark_rects)
                    for idx, (rect, _item) in enumerate(self._bookmark_rects):
                        mid = rect.X + rect.Width // 2
                        if e.X < mid:
                            drop_idx = idx
                            break
                    if drop_idx != self._drag_drop_idx:
                        self._drag_drop_idx = drop_idx
                        self._bookmarks_bar.Invalidate()
                    return

            new_idx = -1
            tip = ""
            for idx, (rect, item) in enumerate(self._bookmark_rects):
                if rect.Contains(e.X, e.Y):
                    new_idx = idx
                    tip = f"{item['title']}\n{item['url']} (드래그: 순서 변경 · 우클릭: 메뉴)"
                    break
            new_ov = (
                bool(self._bookmark_overflow)
                and self._bookmark_overflow_rect.Contains(e.X, e.Y)
            )
            if new_ov:
                tip = f"나머지 즐겨찾기 {len(self._bookmark_overflow)}개 더보기"
            if new_idx != self._hover_bookmark_idx or new_ov != self._hover_bookmark_overflow:
                self._hover_bookmark_idx = new_idx
                self._hover_bookmark_overflow = new_ov
                self._bookmarks_bar.Invalidate()
            if tip != self._last_bookmark_tip:
                self._last_bookmark_tip = tip
                self._tooltip.SetToolTip(self._bookmarks_bar, tip)

        def _on_bookmarks_mouse_leave(self, _s: Any, _e: Any) -> None:
            if not self._dragging_bookmark and (
                self._hover_bookmark_idx != -1 or self._hover_bookmark_overflow
            ):
                self._hover_bookmark_idx = -1
                self._hover_bookmark_overflow = False
                self._bookmarks_bar.Invalidate()

        def _on_bookmarks_mouse_down(self, _s: Any, e: Any) -> None:
            if self._bookmark_overflow and self._bookmark_overflow_rect.Contains(e.X, e.Y):
                menu = self._bookmarks_overflow_menu
                menu.Items.Clear()
                for item in self._bookmark_overflow:
                    mi = ToolStripMenuItem(item["title"])
                    mi.ToolTipText = item["url"]
                    mi.Click += lambda _ms, _me, _it=item: self._open_bookmark(_it, force_new_tab=False)
                    menu.Items.Add(mi)
                menu.Show(self._bookmarks_bar, Point(self._bookmark_overflow_rect.X, self._bookmarks_bar.Height))
                return

            for idx, (rect, item) in enumerate(self._bookmark_rects):
                if rect.Contains(e.X, e.Y):
                    if e.Button == MouseButtons.Right:
                        self._show_bookmark_context_menu(item, Point(e.X, e.Y))
                        return
                    if e.Button == MouseButtons.Middle:
                        self._open_bookmark(item, force_new_tab=True)
                        return
                    if e.Button == MouseButtons.Left:
                        self._drag_bookmark_idx = idx
                        self._drag_start_x = e.X
                        self._dragging_bookmark = False
                        self._drag_drop_idx = idx
                    return

            if e.Button == MouseButtons.Right:
                self._show_bookmark_context_menu(None, Point(e.X, e.Y))

        def _on_bookmarks_mouse_up(self, _s: Any, e: Any) -> None:
            src_idx = self._drag_bookmark_idx
            was_dragging = self._dragging_bookmark
            drop_idx = self._drag_drop_idx
            self._drag_bookmark_idx = -1
            self._dragging_bookmark = False
            self._drag_drop_idx = -1

            if src_idx < 0 or src_idx >= len(self._bookmarks):
                self._bookmarks_bar.Invalidate()
                return

            if was_dragging:
                target_idx = drop_idx
                if target_idx > src_idx:
                    target_idx -= 1
                target_idx = max(0, min(len(self._bookmarks) - 1, target_idx))
                if target_idx != src_idx:
                    moved = self._bookmarks.pop(src_idx)
                    self._bookmarks.insert(target_idx, moved)
                    self._save_cached_bookmarks(self._bookmarks)
                    self._dispatch_home_event(
                        "goodetc:browser-reorder-favorites",
                        {"urls": [b["url"] for b in self._bookmarks]},
                    )
                    self._show_toast(f"즐겨찾기 순서 변경됨: {moved['title']}")
                self._bookmarks_bar.Invalidate()
                return

            if e.Button == MouseButtons.Left:
                item = self._bookmarks[src_idx]
                self._open_bookmark(item, force_new_tab=False)

        def _dispatch_home_event(self, event_name: str, detail: dict[str, Any]) -> None:
            home_tab = next((t for t in self._tabs if t.pinned and t.core), None)
            if not home_tab or not home_tab.core:
                return
            payload = json.dumps(detail, ensure_ascii=False)
            home_tab.core.ExecuteScriptAsync(
                f"window.dispatchEvent(new CustomEvent({json.dumps(event_name)}, {{detail: {payload}}}));"
            )

        def _show_bookmark_context_menu(
            self, item: Optional[dict[str, str]], location: Any
        ) -> None:
            menu = ContextMenuStrip()
            if item is not None:
                mi_new = ToolStripMenuItem("새 탭에서 열기")
                mi_new.Click += lambda _s, _e, _it=item: self._open_bookmark(
                    _it, force_new_tab=True
                )
                mi_incog = ToolStripMenuItem("시크릿 탭에서 열기")
                mi_incog.Click += lambda _s, _e, _it=item: self._create_tab(
                    _it["url"],
                    title=_it.get("title") or _extract_host(_it["url"]) or "시크릿 탭",
                    incognito=True,
                    activate=True,
                )
                mi_copy = ToolStripMenuItem("주소 복사")

                def _copy_url(_s: Any, _e: Any, _u: str = item["url"]) -> None:
                    try:
                        Clipboard.SetText(_u)
                        self._show_toast("즐겨찾기 주소를 복사했습니다.")
                    except Exception:
                        pass

                mi_copy.Click += _copy_url

                mi_edit = ToolStripMenuItem("이름 / 주소 수정...")
                mi_edit.Click += lambda _s, _e, _it=item: self._open_bookmark_editor(_it)

                mi_del = ToolStripMenuItem("삭제")
                mi_del.Click += lambda _s, _e, _it=item: self._delete_bookmark(_it)

                menu.Items.Add(mi_new)
                menu.Items.Add(mi_incog)
                menu.Items.Add(ToolStripSeparator())
                menu.Items.Add(mi_copy)
                menu.Items.Add(mi_edit)
                menu.Items.Add(mi_del)
                menu.Items.Add(ToolStripSeparator())
            else:
                mi_add_cur = ToolStripMenuItem("현재 페이지 즐겨찾기에 추가")
                mi_add_cur.Click += lambda _s, _e: self._add_current_to_favorites()
                mi_add_manual = ToolStripMenuItem("새 즐겨찾기 직접 추가...")
                mi_add_manual.Click += lambda _s, _e: self._open_bookmark_editor(None)
                menu.Items.Add(mi_add_cur)
                menu.Items.Add(mi_add_manual)
                menu.Items.Add(ToolStripSeparator())

            mi_hide = ToolStripMenuItem("즐겨찾기 바 숨기기 (Ctrl+Shift+B)")

            def _hide_bar(_s: Any, _e: Any) -> None:
                self._bookmarks_bar.Visible = False
                self._show_toast("즐겨찾기 바 숨김 (Ctrl+Shift+B로 다시 표시)")

            mi_hide.Click += _hide_bar
            menu.Items.Add(mi_hide)
            menu.Show(self._bookmarks_bar, location)

        def _delete_bookmark(self, item: dict[str, str]) -> None:
            target_url = str(item.get("url") or "")
            if not target_url:
                return
            self._bookmarks = [b for b in self._bookmarks if b.get("url") != target_url]
            self._save_cached_bookmarks(self._bookmarks)
            self._bookmarks_bar.Invalidate()
            self._sync_nav_buttons()
            self._dispatch_home_event("goodetc:browser-delete-favorite", {"url": target_url})
            self._show_toast(f"'{item.get('title', '')}' 즐겨찾기에서 삭제됨")

        def _open_bookmark_editor(self, existing: Optional[dict[str, str]]) -> None:
            dlg = Form()
            dlg.Text = "즐겨찾기 수정" if existing else "새 즐겨찾기 추가"
            dlg.Width = 440
            dlg.Height = 225
            dlg.StartPosition = FormStartPosition.CenterParent
            dlg.FormBorderStyle = FormBorderStyle.FixedDialog
            dlg.MaximizeBox = False
            dlg.MinimizeBox = False
            dlg.BackColor = rgb("nav_bg", self._theme)
            dlg.ForeColor = rgb("text", self._theme)
            _apply_windows_dark_titlebar(_hwnd_int(dlg), self._theme == "dark")

            lbl_t = Label()
            lbl_t.Text = "이름"
            lbl_t.Location = Point(16, 18)
            lbl_t.Size = Size(60, 22)
            lbl_t.Font = self._font_small
            lbl_t.ForeColor = rgb("text_muted", self._theme)
            dlg.Controls.Add(lbl_t)

            txt_t = TextBox()
            txt_t.Location = Point(16, 40)
            txt_t.Size = Size(392, 24)
            txt_t.Font = self._font_tab
            txt_t.BackColor = rgb("omni_bg", self._theme)
            txt_t.ForeColor = rgb("text", self._theme)
            txt_t.Text = str(existing.get("title") or "") if existing else ""
            dlg.Controls.Add(txt_t)

            lbl_u = Label()
            lbl_u.Text = "주소 (URL)"
            lbl_u.Location = Point(16, 76)
            lbl_u.Size = Size(100, 22)
            lbl_u.Font = self._font_small
            lbl_u.ForeColor = rgb("text_muted", self._theme)
            dlg.Controls.Add(lbl_u)

            txt_u = TextBox()
            txt_u.Location = Point(16, 98)
            txt_u.Size = Size(392, 24)
            txt_u.Font = self._font_tab
            txt_u.BackColor = rgb("omni_bg", self._theme)
            txt_u.ForeColor = rgb("text", self._theme)
            txt_u.Text = str(existing.get("url") or "") if existing else "https://"
            dlg.Controls.Add(txt_u)

            def _save(_s: Any, _e: Any) -> None:
                title = str(txt_t.Text or "").strip()
                url = normalize_navigation_input(str(txt_u.Text or "").strip())
                if not title or not url or url == "about:blank":
                    return
                if existing:
                    old_url = str(existing.get("url") or "")
                    for b in self._bookmarks:
                        if b.get("url") == old_url:
                            b["title"] = title
                            b["url"] = url
                            break
                    self._save_cached_bookmarks(self._bookmarks)
                    self._bookmarks_bar.Invalidate()
                    self._dispatch_home_event(
                        "goodetc:browser-edit-favorite",
                        {"oldUrl": old_url, "title": title, "url": url},
                    )
                    self._show_toast(f"'{title}' 즐겨찾기 수정됨")
                else:
                    self._bookmarks.append({"title": title, "url": url})
                    self._save_cached_bookmarks(self._bookmarks)
                    self._bookmarks_bar.Invalidate()
                    self._dispatch_home_event(
                        "goodetc:browser-add-favorite",
                        {"title": title, "url": url},
                    )
                    self._show_toast(f"'{title}' 즐겨찾기 추가됨")
                dlg.Close()

            btn_ok = Button()
            btn_ok.Text = "저장"
            btn_ok.Location = Point(242, 140)
            btn_ok.Size = Size(80, 30)
            btn_ok.Font = self._font_small
            btn_ok.BackColor = rgb("accent", self._theme)
            btn_ok.ForeColor = Color.FromArgb(11, 18, 34)
            btn_ok.FlatStyle = getattr(System.Windows.Forms.FlatStyle, "Flat")
            btn_ok.Click += _save
            dlg.Controls.Add(btn_ok)

            btn_cancel = Button()
            btn_cancel.Text = "취소"
            btn_cancel.Location = Point(328, 140)
            btn_cancel.Size = Size(80, 30)
            btn_cancel.Font = self._font_small
            btn_cancel.BackColor = rgb("tab_active", self._theme)
            btn_cancel.ForeColor = rgb("text", self._theme)
            btn_cancel.FlatStyle = getattr(System.Windows.Forms.FlatStyle, "Flat")
            btn_cancel.Click += lambda _s, _e: dlg.Close()
            dlg.Controls.Add(btn_cancel)

            dlg.AcceptButton = btn_ok
            dlg.CancelButton = btn_cancel
            dlg.ShowDialog(self)

        def _navigate_active(self, raw_url: str) -> None:
            url = normalize_navigation_input(raw_url)
            if not url or url == "about:blank":
                return
            tab = self._active_tab()
            if not tab or tab.pinned:
                self._create_tab(url, title=_extract_host(url) or "새 탭", activate=True)
                return
            if tab.suspended and tab.core:
                try:
                    tab.core.Resume()
                except Exception:
                    pass
                tab.suspended = False
            tab.url = url
            tab.last_active = time.monotonic()
            if tab.core:
                try:
                    tab.core.Navigate(url)
                except Exception:
                    pass
            self._sync_omnibox()
            self._tab_strip.Invalidate()

        def _open_bookmark(self, item: dict[str, str], *, force_new_tab: bool = False) -> None:
            url = item.get("url", "")
            title = item.get("title", "") or _extract_host(url) or "새 탭"
            if not url:
                return
            tab = self._active_tab()
            if force_new_tab or not tab or tab.pinned:
                self._create_tab(url, title=title, activate=True)
            else:
                self._navigate_active(url)

        # ---- Password Save / Update Banner & DPAPI Vault Manager ----
        def _layout_cred_banner(self, _s: Any, _e: Any) -> None:
            w = max(400, self._cred_banner.Width)
            y = 7
            rx = w - 12
            for btn in (self._cred_btn_close, self._cred_btn_dismiss, self._cred_btn_accept):
                rx -= btn.Width
                btn.Location = Point(rx, y)
                rx -= 6
            self._cred_label.Location = Point(14, 4)
            self._cred_label.Size = Size(max(120, rx - 20), 32)

        def _paint_cred_banner(self, _s: Any, e: Any) -> None:
            g = e.Graphics
            g.Clear(rgb("accent_soft", self._theme))
            g.DrawLine(
                Pen(rgb("accent", self._theme), 1.5),
                0,
                self._cred_banner.Height - 1,
                self._cred_banner.Width,
                self._cred_banner.Height - 1,
            )

        def _on_web_tab_message(self, tab: BrowserTab, ev: Any) -> None:
            try:
                raw = str(ev.TryGetWebMessageAsString() or "")
                msg = json.loads(raw)
                if not isinstance(msg, dict):
                    return
                mtype = msg.get("type")
                if mtype == "goodetc:dev-action":
                    label = str(msg.get("label") or "").strip()
                    if label:
                        tab.dev_action_seq += 1
                        aid = f"act_{tab.dev_action_seq}"
                        ats = str(msg.get("ts") or time.strftime("%H:%M:%S"))
                        tab.dev_cur_action_id = aid
                        tab.dev_cur_action_label = label[:60]
                        tab.dev_cur_action_ts = ats
                        tab.dev_actions.append(
                            {"id": aid, "label": tab.dev_cur_action_label, "ts": ats}
                        )
                        if len(tab.dev_actions) > 80:
                            tab.dev_actions.pop(0)
                    return
                if mtype == "goodetc:dom-security-result":
                    raw_findings = msg.get("findings")
                    if isinstance(raw_findings, list):
                        tab.dev_dom_findings = [
                            f for f in raw_findings if isinstance(f, dict)
                        ][:40]
                    return
                if tab.incognito or mtype != "goodetc:cred-submit":
                    return
                origin = normalize_credential_origin(str(msg.get("origin") or tab.url))
                username = str(msg.get("username") or "").strip()
                password = str(msg.get("password") or "")
                if not origin or not username or not password:
                    return
                kind = self._vault.classify(origin, username, password)
                if kind == "unchanged":
                    return
                self._show_cred_prompt(kind, origin, username, password)
            except Exception:
                pass

        def _try_autofill_tab(self, tab: BrowserTab) -> None:
            try:
                matches = self._vault.find_for_origin(tab.url)
                if not matches or not tab.core:
                    return
                entry = matches[0]
                u_js = json.dumps(str(entry.get("username") or ""))
                p_js = json.dumps(str(entry.get("password") or ""))
                tab.core.ExecuteScriptAsync(
                    f"window.__goodEtcFillCred && window.__goodEtcFillCred({u_js}, {p_js});"
                )
            except Exception:
                pass

        def _show_cred_prompt(self, kind: str, origin: str, username: str, password: str) -> None:
            host = _extract_host(origin) or origin
            self._pending_cred = {
                "kind": kind,
                "origin": origin,
                "host": host,
                "username": username,
                "password": password,
            }
            if kind == "updated":
                self._cred_label.Text = (
                    f"🔑 [{host}] 비밀번호가 변경되었습니다. 새 비밀번호로 업데이트할까요? (ID: {username})"
                )
                self._cred_btn_accept.set_state(label="업데이트", active=True)
                self._cred_btn_dismiss.set_state(label="유지")
            else:
                self._cred_label.Text = (
                    f"🔑 [{host}] 로그인 정보를 암호화해 기억할까요? (ID: {username})"
                )
                self._cred_btn_accept.set_state(label="저장", active=True)
                self._cred_btn_dismiss.set_state(label="안 함")
            self._cred_banner.Visible = True
            self._layout_cred_banner(None, None)
            self._cred_banner.Invalidate()

        def _accept_pending_cred(self) -> None:
            cred = self._pending_cred
            self._pending_cred = None
            self._cred_banner.Visible = False
            if not cred:
                return
            self._vault.save_credential(cred["origin"], cred["username"], cred["password"])
            action = "업데이트" if cred["kind"] == "updated" else "저장"
            self._show_toast(f"🔑 {cred['host']} 비밀번호 {action} 완료 (DPAPI 암호화)")

        def _dismiss_pending_cred(self) -> None:
            self._pending_cred = None
            self._cred_banner.Visible = False

        def _open_password_manager(self) -> None:
            dlg = Form()
            dlg.Text = "Good ETC 저장된 비밀번호 관리 (Windows DPAPI 암호화)"
            dlg.Width = 540
            dlg.Height = 400
            dlg.StartPosition = FormStartPosition.CenterParent
            dlg.FormBorderStyle = FormBorderStyle.FixedDialog
            dlg.MaximizeBox = False
            dlg.MinimizeBox = False
            dlg.BackColor = rgb("nav_bg", self._theme)
            dlg.ForeColor = rgb("text", self._theme)
            _apply_windows_dark_titlebar(_hwnd_int(dlg), self._theme == "dark")

            info = Label()
            info.Text = "현재 Windows 사용자 계정으로 암호화되어 로컬에만 안전하게 보관됩니다."
            info.Location = Point(16, 12)
            info.Size = Size(495, 22)
            info.Font = self._font_small
            info.ForeColor = rgb("text_muted", self._theme)
            dlg.Controls.Add(info)

            lb = ListBox()
            lb.Location = Point(16, 40)
            lb.Size = Size(495, 220)
            lb.Font = self._font_tab
            lb.BackColor = rgb("omni_bg", self._theme)
            lb.ForeColor = rgb("text", self._theme)
            lb.BorderStyle = BorderStyle.FixedSingle
            dlg.Controls.Add(lb)

            pw_preview = Label()
            pw_preview.Text = "항목을 선택하면 자동완성·비밀번호 확인·삭제가 가능합니다."
            pw_preview.Location = Point(16, 268)
            pw_preview.Size = Size(495, 22)
            pw_preview.Font = self._font_small
            pw_preview.ForeColor = rgb("accent", self._theme)
            dlg.Controls.Add(pw_preview)

            state = {"entries": self._vault.all_entries(), "revealed": False}

            def _refresh() -> None:
                lb.Items.Clear()
                state["entries"] = self._vault.all_entries()
                state["revealed"] = False
                if not state["entries"]:
                    lb.Items.Add("(저장된 로그인 정보가 없습니다)")
                    pw_preview.Text = "웹사이트 로그인 시 상단에 저장/변경 배너가 자동으로 표시됩니다."
                else:
                    for e_item in state["entries"]:
                        lb.Items.Add(f"{e_item.get('host', '')}   |   ID: {e_item.get('username', '')}")

            def _selected() -> Optional[dict[str, Any]]:
                idx = lb.SelectedIndex
                if 0 <= idx < len(state["entries"]):
                    return state["entries"][idx]
                return None

            def _on_fill(_s: Any, _e: Any) -> None:
                item = _selected()
                tab = self._active_tab()
                if not item or not tab or not tab.core:
                    return
                u_js = json.dumps(str(item.get("username") or ""))
                p_js = json.dumps(str(item.get("password") or ""))
                tab.core.ExecuteScriptAsync(
                    f"window.__goodEtcFillCred && window.__goodEtcFillCred({u_js}, {p_js});"
                )
                self._show_toast(f"🔑 {item.get('host', '')} 자동완성 적용됨")
                dlg.Close()

            def _on_reveal(_s: Any, _e: Any) -> None:
                item = _selected()
                if not item:
                    return
                state["revealed"] = not state["revealed"]
                if state["revealed"]:
                    pw_preview.Text = f"ID: {item['username']}   /   PW: {item['password']}"
                else:
                    pw_preview.Text = f"ID: {item['username']}   /   PW: {'•' * len(str(item['password']))}"

            def _on_copy(_s: Any, _e: Any) -> None:
                item = _selected()
                if not item:
                    return
                try:
                    Clipboard.SetText(str(item["password"]))
                    pw_preview.Text = "비밀번호를 클립보드에 복사했습니다."
                except Exception:
                    pass

            def _on_delete(_s: Any, _e: Any) -> None:
                item = _selected()
                if not item:
                    return
                self._vault.delete_credential(str(item["origin"]), str(item["username"]))
                _refresh()

            def _on_clear_all(_s: Any, _e: Any) -> None:
                self._vault.clear_all()
                _refresh()

            btn_specs = [
                ("이 탭 채우기", 16, 94, _on_fill),
                ("비번 보기", 116, 86, _on_reveal),
                ("비번 복사", 208, 86, _on_copy),
                ("선택 삭제", 300, 86, _on_delete),
                ("전체 삭제", 392, 119, _on_clear_all),
            ]
            for label_txt, bx, bw, handler in btn_specs:
                b = Button()
                b.Text = label_txt
                b.Location = Point(bx, 304)
                b.Size = Size(bw, 32)
                b.Font = self._font_small
                b.BackColor = rgb("tab_active", self._theme)
                b.ForeColor = rgb("text", self._theme)
                b.FlatStyle = getattr(System.Windows.Forms.FlatStyle, "Flat")
                b.Click += handler
                dlg.Controls.Add(b)

            _refresh()
            dlg.ShowDialog(self)

        # ---- Tab Management & Memory Suspension ----
        def _active_tab(self) -> BrowserTab | None:
            for t in self._tabs:
                if t.tab_id == self._active_tab_id:
                    return t
            return None

        def _find_tab(self, tab_id: int) -> BrowserTab | None:
            for t in self._tabs:
                if t.tab_id == tab_id:
                    return t
            return None

        def _activate_tab(self, tab_id: int) -> None:
            target = self._find_tab(tab_id)
            if not target:
                return
            self._active_tab_id = tab_id
            target.last_active = time.monotonic()

            for t in self._tabs:
                if t.webview:
                    t.webview.Visible = t.tab_id == tab_id
            if target.webview:
                target.webview.BringToFront()
            if self._toast_panel.Visible:
                self._toast_panel.BringToFront()

            if target.suspended and target.core:
                try:
                    target.core.Resume()
                except Exception:
                    pass
                target.suspended = False

            self._sync_nav_buttons()
            self._sync_omnibox()
            self._tab_strip.Invalidate()

        def _close_tab(self, tab_id: int) -> None:
            idx = next((i for i, t in enumerate(self._tabs) if t.tab_id == tab_id), -1)
            if idx < 0:
                return
            tab = self._tabs[idx]
            if tab.pinned:
                return
            if tab.url and not tab.incognito and tab.url != "about:blank":
                self._closed_urls.append(tab.url)
                if len(self._closed_urls) > 20:
                    self._closed_urls.pop(0)
            self._tabs.pop(idx)
            if tab.webview:
                try:
                    self._content_host.Controls.Remove(tab.webview)
                    tab.webview.Dispose()
                except Exception:
                    pass
            if self._active_tab_id == tab_id and self._tabs:
                next_tab = self._tabs[min(idx, len(self._tabs) - 1)]
                self._activate_tab(next_tab.tab_id)
            else:
                self._tab_strip.Invalidate()

        def _close_other_tabs(self, keep_id: int) -> None:
            to_close = [
                t.tab_id for t in self._tabs if not t.pinned and t.tab_id != keep_id
            ]
            for tid in to_close:
                self._close_tab(tid)

        def _suspend_tab(self, tab: BrowserTab) -> bool:
            if tab.pinned or tab.tab_id == self._active_tab_id or tab.suspended:
                return False
            if not tab.core or not tab.ready:
                return False
            try:
                if tab.webview:
                    tab.webview.Visible = False
                task = tab.core.TrySuspendAsync()
                awaiter = task.GetAwaiter()

                def _done() -> None:
                    try:
                        if awaiter.GetResult():
                            tab.suspended = True
                            self._tab_strip.Invalidate()
                    except Exception:
                        pass

                awaiter.OnCompleted(System.Action(_done))
                return True
            except Exception:
                return False

        def _suspend_tab_by_id(self, tab_id: int) -> None:
            t = self._find_tab(tab_id)
            if t and self._suspend_tab(t):
                self._show_toast(f"'{t.title}' 탭 절전 완료")

        def _toggle_mute_tab(self, tab_id: int) -> None:
            t = self._find_tab(tab_id)
            if not t or not t.core:
                return
            try:
                t.muted = not t.muted
                t.core.IsMuted = t.muted
                self._tab_strip.Invalidate()
            except Exception:
                pass

        def _reload_tab_by_id(self, tab_id: int) -> None:
            t = self._find_tab(tab_id)
            if t and t.core:
                try:
                    t.core.Reload()
                except Exception:
                    pass

        def _duplicate_tab_by_id(self, tab_id: int) -> None:
            t = self._find_tab(tab_id)
            if t and t.url:
                self._create_tab(
                    t.url, title=t.title, incognito=t.incognito, activate=True
                )

        def _sweep_memory(self) -> None:
            count = 0
            for t in self._tabs:
                if self._suspend_tab(t):
                    count += 1
            if count > 0:
                self._show_toast(f"비활성 탭 {count}개 절전 완료 (메모리 절약)")
            else:
                self._show_toast("이미 모든 비활성 탭이 절전 상태입니다")

        # ---- Navigation & Toolbar Actions ----
        def _norm_fav_url(self, url: str) -> str:
            return normalize_navigation_input(url or "").rstrip("/").lower()

        def _is_url_bookmarked(self, url: str) -> bool:
            target = self._norm_fav_url(url)
            if not target or target == "about:blank":
                return False
            return any(self._norm_fav_url(b.get("url", "")) == target for b in self._bookmarks)

        def _prefs_path(self) -> Path:
            return _default_profile_dir().parent / "browser_prefs.json"

        def _load_download_dir(self) -> Path:
            try:
                p = self._prefs_path()
                if p.is_file():
                    data = json.loads(p.read_text(encoding="utf-8"))
                    custom = str(data.get("download_dir") or "").strip()
                    if custom:
                        cp = Path(custom)
                        if cp.exists() and cp.is_dir():
                            return cp
            except Exception:
                pass
            return _default_downloads_dir()

        def _get_download_dir(self) -> Path:
            try:
                if self._download_dir and self._download_dir.exists():
                    return self._download_dir
            except Exception:
                pass
            return _default_downloads_dir()

        def _set_download_dir(self, new_dir: Path) -> None:
            new_dir.mkdir(parents=True, exist_ok=True)
            self._download_dir = new_dir
            try:
                p = self._prefs_path()
                data = {}
                if p.is_file():
                    data = json.loads(p.read_text(encoding="utf-8")) or {}
                data["download_dir"] = str(new_dir)
                p.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
            except Exception:
                pass
            self._tooltip.SetToolTip(
                self._btn_dl, f"다운로드 관리 / 경로 변경 (현재: {new_dir})"
            )

        def _load_allow_popups(self) -> bool:
            try:
                p = self._prefs_path()
                if p.is_file():
                    data = json.loads(p.read_text(encoding="utf-8"))
                    return bool(data.get("allow_popups", False))
            except Exception:
                pass
            return False

        def _toggle_allow_popups(self) -> None:
            self._allow_popups = not self._allow_popups
            try:
                p = self._prefs_path()
                data = {}
                if p.is_file():
                    data = json.loads(p.read_text(encoding="utf-8"))
                data["allow_popups"] = bool(self._allow_popups)
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
            except Exception:
                pass
            self._show_toast(
                "🪟 팝업 창 허용 ON (window.open 팝업 허용)"
                if self._allow_popups
                else "🪟 팝업 창 허용 OFF (광고 팝업 차단 · 새 탭 열기)",
                2.6,
            )

        def _load_custom_home_url(self) -> str:
            try:
                p = self._prefs_path()
                if p.is_file():
                    data = json.loads(p.read_text(encoding="utf-8")) or {}
                    saved = normalize_navigation_input(str(data.get("home_url") or "").strip())
                    if saved and saved != "about:blank":
                        return saved
            except Exception:
                pass
            return "https://www.google.com"

        def _set_custom_home_url(self, raw_url: str) -> None:
            url = normalize_navigation_input((raw_url or "").strip())
            if not url or url == "about:blank":
                return
            self._custom_home_url = url
            try:
                p = self._prefs_path()
                data = {}
                if p.is_file():
                    data = json.loads(p.read_text(encoding="utf-8")) or {}
                data["home_url"] = url
                p.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
            except Exception:
                pass
            self._tooltip.SetToolTip(
                self._btn_home,
                f"홈 페이지 이동: {self._custom_home_url} (우클릭: 홈 주소 변경)",
            )
            self._show_toast(f"🏠 홈 페이지 설정됨: {url}", 2.6)

        def _go_custom_home(self) -> None:
            url = self._custom_home_url or "https://www.google.com"
            tab = self._active_tab()
            if not tab or tab.pinned:
                self._create_tab(url, title=_extract_host(url) or "홈", activate=True)
            else:
                self._navigate_active(url)

        def _on_home_btn_mouse_down(self, _s: Any, e: Any) -> None:
            if e.Button != MouseButtons.Right:
                return
            tab = self._active_tab()
            can_cur = bool(tab and not tab.pinned and tab.url and tab.url.startswith(("http://", "https://")))
            menu = ContextMenuStrip()

            mi_cur = ToolStripMenuItem("현재 페이지를 홈으로 설정")
            mi_cur.Enabled = can_cur
            mi_cur.Click += lambda _ms, _me: self._set_custom_home_url(tab.url if tab else "")
            menu.Items.Add(mi_cur)

            mi_edit = ToolStripMenuItem("홈 페이지 주소 직접 설정...")
            mi_edit.Click += lambda _ms, _me: self._open_custom_home_dialog()
            menu.Items.Add(mi_edit)

            menu.Items.Add(ToolStripSeparator())

            mi_g = ToolStripMenuItem("Google로 설정 (google.com)")
            mi_g.Click += lambda _ms, _me: self._set_custom_home_url("https://www.google.com")
            menu.Items.Add(mi_g)

            mi_n = ToolStripMenuItem("Naver로 설정 (naver.com)")
            mi_n.Click += lambda _ms, _me: self._set_custom_home_url("https://www.naver.com")
            menu.Items.Add(mi_n)

            menu.Items.Add(ToolStripSeparator())
            mi_ge = ToolStripMenuItem("✦ Good ETC 홈 탭으로 이동 (Ctrl+1)")
            mi_ge.Click += lambda _ms, _me: self._focus_home_tab()
            menu.Items.Add(mi_ge)

            menu.Show(self._btn_home, Point(0, self._btn_home.Height))

        def _open_custom_home_dialog(self) -> None:
            dlg = Form()
            dlg.Text = "홈 버튼(🏠) 시작 페이지 설정"
            dlg.Width = 450
            dlg.Height = 185
            dlg.StartPosition = FormStartPosition.CenterParent
            dlg.FormBorderStyle = FormBorderStyle.FixedDialog
            dlg.MaximizeBox = False
            dlg.MinimizeBox = False
            dlg.BackColor = rgb("nav_bg", self._theme)
            dlg.ForeColor = rgb("text", self._theme)
            _apply_windows_dark_titlebar(_hwnd_int(dlg), self._theme == "dark")

            lbl = Label()
            lbl.Text = "🏠 홈 버튼을 눌렀을 때 이동할 주소를 입력하세요:"
            lbl.Location = Point(16, 18)
            lbl.Size = Size(405, 22)
            lbl.Font = self._font_small
            lbl.ForeColor = rgb("text_muted", self._theme)
            dlg.Controls.Add(lbl)

            txt = TextBox()
            txt.Location = Point(16, 46)
            txt.Size = Size(402, 24)
            txt.Font = self._font_tab
            txt.BackColor = rgb("omni_bg", self._theme)
            txt.ForeColor = rgb("text", self._theme)
            txt.Text = self._custom_home_url
            dlg.Controls.Add(txt)

            def _save(_s: Any, _e: Any) -> None:
                val = str(txt.Text or "").strip()
                if val:
                    self._set_custom_home_url(val)
                dlg.Close()

            btn_ok = Button()
            btn_ok.Text = "저장"
            btn_ok.Location = Point(252, 92)
            btn_ok.Size = Size(80, 30)
            btn_ok.Font = self._font_small
            btn_ok.BackColor = rgb("accent", self._theme)
            btn_ok.ForeColor = Color.FromArgb(11, 18, 34)
            btn_ok.FlatStyle = getattr(System.Windows.Forms.FlatStyle, "Flat")
            btn_ok.Click += _save
            dlg.Controls.Add(btn_ok)

            btn_cancel = Button()
            btn_cancel.Text = "취소"
            btn_cancel.Location = Point(338, 92)
            btn_cancel.Size = Size(80, 30)
            btn_cancel.Font = self._font_small
            btn_cancel.BackColor = rgb("tab_active", self._theme)
            btn_cancel.ForeColor = rgb("text", self._theme)
            btn_cancel.FlatStyle = getattr(System.Windows.Forms.FlatStyle, "Flat")
            btn_cancel.Click += lambda _s, _e: dlg.Close()
            dlg.Controls.Add(btn_cancel)

            dlg.AcceptButton = btn_ok
            dlg.CancelButton = btn_cancel
            dlg.ShowDialog(self)

        def _load_zoom_factor(self) -> float:
            try:
                p = self._prefs_path()
                if p.is_file():
                    data = json.loads(p.read_text(encoding="utf-8")) or {}
                    val = float(data.get("zoom_factor", 1.0))
                    return max(0.5, min(2.5, round(val, 2)))
            except Exception:
                pass
            return 1.0

        def _save_zoom_factor(self, factor: float) -> None:
            try:
                p = self._prefs_path()
                data = {}
                if p.is_file():
                    data = json.loads(p.read_text(encoding="utf-8")) or {}
                data["zoom_factor"] = round(float(factor), 2)
                p.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
            except Exception:
                pass

        def _set_global_zoom(self, factor: float, *, show_toast: bool = True) -> None:
            clamped = max(0.5, min(2.5, round(float(factor), 2)))
            self._global_zoom = clamped
            self._save_zoom_factor(clamped)
            self._syncing_zoom = True
            try:
                for t in self._tabs:
                    if t.webview is not None:
                        try:
                            if abs(float(t.webview.ZoomFactor) - clamped) >= 0.005:
                                t.webview.ZoomFactor = float(clamped)
                        except Exception:
                            pass
            finally:
                self._syncing_zoom = False
            self._layout_nav_bar(None, None)
            self._omni_box.Invalidate()
            if show_toast:
                pct = int(round(clamped * 100))
                hint = " (Ctrl+0 초기화)" if pct != 100 else ""
                self._show_toast(f"🔍 전체 화면 배율: {pct}%{hint}", 1.8)

        def _on_tab_zoom_changed(self, tab: BrowserTab) -> None:
            if self._syncing_zoom or not tab.webview:
                return
            try:
                new_z = round(float(tab.webview.ZoomFactor), 2)
            except Exception:
                return
            if abs(new_z - self._global_zoom) < 0.005:
                return
            self._set_global_zoom(new_z, show_toast=True)

        # ---- Native Webpage Right-Click Context Menu ----
        def _on_web_context_menu(self, tab: BrowserTab, ev: Any) -> None:
            if not self._env or not tab.core:
                return
            try:
                target = ev.ContextMenuTarget
                sel_text = ""
                try:
                    if getattr(target, "HasSelection", False):
                        sel_text = str(getattr(target, "SelectionText", "") or "").strip()
                except Exception:
                    sel_text = ""

                items = ev.MenuItems

                def _mk_cmd(label: str, cb: Callable[[], None]) -> Any:
                    mi = self._env.CreateContextMenuItem(
                        label, None, CoreWebView2ContextMenuItemKind.Command
                    )
                    mi.CustomItemSelected += lambda _s, _e: cb()
                    return mi

                def _mk_sep() -> Any:
                    return self._env.CreateContextMenuItem(
                        "", None, CoreWebView2ContextMenuItemKind.Separator
                    )

                insert_at = 0
                # Generic right-click video download (guarded so it can never disrupt existing menu items)
                try:
                    target_kind_str = str(getattr(target, "Kind", "") or "")
                    target_src = ""
                    if getattr(target, "HasSourceUri", False):
                        target_src = str(getattr(target, "SourceUri", "") or "").strip()
                    target_link = ""
                    if getattr(target, "HasLinkUri", False):
                        target_link = str(getattr(target, "LinkUri", "") or "").strip()
                    is_video_ctx = (
                        "video" in target_kind_str.lower()
                        or bool(extract_media_kind(target_src))
                        or bool(tab.media_items)
                        or any(
                            h in (_extract_host(tab.url) or "")
                            for h in ("instagram.com", "youtube.com", "youtu.be", "tiktok.com", "x.com", "twitter.com", "facebook.com", "vimeo.com")
                        )
                    )
                    if not tab.pinned and is_video_ctx:
                        items.Insert(
                            insert_at,
                            _mk_cmd(
                                "🎬 이 영상 다운로드 (미디어 스튜디오)",
                                lambda _t=tab, _src=target_src, _lnk=target_link: self._download_context_video(_t, _src, _lnk),
                            ),
                        )
                        insert_at += 1
                        items.Insert(insert_at, _mk_sep())
                        insert_at += 1
                except Exception as ctx_exc:
                    _append_launcher_log(f"video context menu check skipped: {ctx_exc}", error=True)

                if sel_text:
                    items.Insert(
                        insert_at,
                        _mk_cmd(
                            "✂ 선택한 내용 → Good ETC 메모 저장",
                            lambda _txt=sel_text: self._clip_to_memo(tab, selected_text=_txt),
                        ),
                    )
                    insert_at += 1
                    items.Insert(
                        insert_at,
                        _mk_cmd(
                            "✨ 선택한 내용 → Good ETC AI 요약",
                            lambda _txt=sel_text: self._summarize_with_ai(tab, selected_text=_txt),
                        ),
                    )
                    insert_at += 1
                    items.Insert(insert_at, _mk_sep())
                    insert_at += 1

                sub = self._env.CreateContextMenuItem(
                    "✦ Good ETC 스튜디오 도구",
                    None,
                    CoreWebView2ContextMenuItemKind.Submenu,
                )
                sub_items = sub.Children
                sub_items.Add(
                    _mk_cmd(
                        "📸 현재 화면 캡처 (클립보드 복사)",
                        lambda: self._capture_viewport_clipboard(tab),
                    )
                )
                sub_items.Add(
                    _mk_cmd(
                        "📸 스크롤 전체 페이지 캡처 (PNG)",
                        lambda: self._capture_full_page_png(tab),
                    )
                )
                sub_items.Add(
                    _mk_cmd("📄 이 페이지 PDF로 저장", lambda: self._save_tab_pdf(tab))
                )
                sub_items.Add(_mk_sep())
                sub_items.Add(
                    _mk_cmd(
                        "✂ 이 페이지 → Good ETC 메모 클립",
                        lambda: self._clip_to_memo(tab),
                    )
                )
                sub_items.Add(
                    _mk_cmd(
                        "✨ 이 페이지 → Good ETC AI 3줄 요약",
                        lambda: self._summarize_with_ai(tab),
                    )
                )
                sub_items.Add(_mk_sep())
                dark_lbl = (
                    "🌙 강제 다크모드 끄기" if tab.force_dark else "🌙 강제 다크모드 켜기"
                )
                sub_items.Add(_mk_cmd(dark_lbl, lambda: self._toggle_force_dark(tab)))
                copy_lbl = (
                    "🔓 복사·우클릭 방지 해제 (적용됨)"
                    if tab.copy_unlocked
                    else "🔓 복사·우클릭 방지 해제"
                )
                sub_items.Add(_mk_cmd(copy_lbl, lambda: self._toggle_copy_unlock(tab)))
                sub_items.Add(
                    _mk_cmd(
                        "👁 숨김 UI 요소 한 번에 표시 (1회 실행)",
                        lambda: self._reveal_hidden_ui_once(tab),
                    )
                )
                sub_items.Add(
                    _mk_cmd(
                        "🎬 영상 PIP · 4배속 · 다운로드...",
                        lambda: self._open_media_downloader(),
                    )
                )
                sub_items.Add(
                    _mk_cmd(
                        "🛠 개발자 네트워크 인스펙터 (Ctrl+Shift+D)",
                        lambda: self._open_dev_inspector(),
                    )
                )
                items.Insert(insert_at, sub)
                items.Insert(insert_at + 1, _mk_sep())
            except Exception:
                pass

        # ---- Studio Power Hub (⚡) & Exclusive Browser Features ----
        def _open_studio_hub(self) -> None:
            tab = self._active_tab()
            is_web = bool(tab and not tab.pinned and tab.core)
            menu = ContextMenuStrip()

            mi_top = ToolStripMenuItem(
                f"{'✓ ' if self._always_on_top else ''}📌 항상 위 고정 (Ctrl+Shift+P)"
            )
            mi_top.Click += lambda _s, _e: self._toggle_always_on_top()
            menu.Items.Add(mi_top)

            mi_op = ToolStripMenuItem(f"🪟 창 투명도 (현재 {self._opacity_pct}%)")
            for pct in (100, 90, 80, 70):
                sub = ToolStripMenuItem(
                    f"{'✓ ' if self._opacity_pct == pct else ''}{pct}%"
                    + (" (불투명)" if pct == 100 else "")
                )
                sub.Click += lambda _s, _e, _p=pct: self._set_opacity(_p)
                mi_op.DropDownItems.Add(sub)
            menu.Items.Add(mi_op)

            cur_zoom_pct = int(round(self._global_zoom * 100))
            mi_zoom = ToolStripMenuItem(
                f"🔍 전체 화면 배율: {cur_zoom_pct}% (클릭 시 100% 초기화)"
            )
            mi_zoom.Click += lambda _s, _e: self._set_global_zoom(1.0)
            menu.Items.Add(mi_zoom)

            mi_bbar = ToolStripMenuItem(
                f"{'✓ ' if self._bookmarks_bar.Visible else ''}☆ 즐겨찾기 바 표시 (Ctrl+Shift+B)"
            )
            mi_bbar.Click += lambda _s, _e: self._toggle_bookmarks_bar()
            menu.Items.Add(mi_bbar)

            mi_popup = ToolStripMenuItem(
                f"{'✓ ' if self._allow_popups else ''}🪟 팝업 창 허용 (SSO·결제·그룹웨어 팝업)"
            )
            mi_popup.Click += lambda _s, _e: self._toggle_allow_popups()
            menu.Items.Add(mi_popup)

            menu.Items.Add(ToolStripSeparator())

            mi_cap_view = ToolStripMenuItem("📸 현재 화면 캡처 (클립보드 복사)")
            mi_cap_view.Enabled = bool(tab and tab.core)
            mi_cap_view.Click += lambda _s, _e: self._capture_viewport_clipboard(tab)
            menu.Items.Add(mi_cap_view)

            mi_cap_full = ToolStripMenuItem("📸 스크롤 전체 페이지 캡처 (PNG 저장)")
            mi_cap_full.Enabled = bool(tab and tab.core)
            mi_cap_full.Click += lambda _s, _e: self._capture_full_page_png(tab)
            menu.Items.Add(mi_cap_full)

            mi_pdf = ToolStripMenuItem("📄 현재 페이지 PDF로 저장")
            mi_pdf.Enabled = bool(tab and tab.core)
            mi_pdf.Click += lambda _s, _e: self._save_tab_pdf(tab)
            menu.Items.Add(mi_pdf)

            menu.Items.Add(ToolStripSeparator())

            mi_memo = ToolStripMenuItem("✂ 현재 페이지 → Good ETC 메모 클립")
            mi_memo.Enabled = is_web
            mi_memo.Click += lambda _s, _e: self._clip_to_memo(tab)
            menu.Items.Add(mi_memo)

            mi_ai = ToolStripMenuItem("✨ 현재 페이지 → Good ETC AI 3줄 요약")
            mi_ai.Enabled = is_web
            mi_ai.Click += lambda _s, _e: self._summarize_with_ai(tab)
            menu.Items.Add(mi_ai)

            menu.Items.Add(ToolStripSeparator())

            mi_dark = ToolStripMenuItem(
                f"{'✓ ' if (tab and tab.force_dark) else ''}🌙 이 탭 강제 다크모드"
            )
            mi_dark.Enabled = is_web
            mi_dark.Click += lambda _s, _e: self._toggle_force_dark(tab)
            menu.Items.Add(mi_dark)

            mi_copy = ToolStripMenuItem(
                f"{'✓ ' if (tab and tab.copy_unlocked) else ''}🔓 복사·우클릭 방지 해제"
            )
            mi_copy.Enabled = is_web
            mi_copy.Click += lambda _s, _e: self._toggle_copy_unlock(tab)
            menu.Items.Add(mi_copy)

            mi_xray = ToolStripMenuItem("👁 숨김 UI 요소 한 번에 표시 (1회 실행)")
            mi_xray.Enabled = is_web
            mi_xray.Click += lambda _s, _e: self._reveal_hidden_ui_once(tab)
            menu.Items.Add(mi_xray)

            menu.Items.Add(ToolStripSeparator())

            mi_incog = ToolStripMenuItem("🕵 시크릿 탭 열기 (Ctrl+Shift+N)")
            mi_incog.Click += lambda _s, _e: self._open_incognito_tab()
            menu.Items.Add(mi_incog)

            mi_pw = ToolStripMenuItem("🔑 저장된 비밀번호 관리 (DPAPI)")
            mi_pw.Click += lambda _s, _e: self._open_password_manager()
            menu.Items.Add(mi_pw)

            menu.Items.Add(ToolStripSeparator())

            mi_dev = ToolStripMenuItem("🛠 개발자 시나리오 · API 인스펙터 (Ctrl+Shift+D)")
            mi_dev.Click += lambda _s, _e: self._open_dev_inspector()
            menu.Items.Add(mi_dev)

            mi_wall = ToolStripMenuItem("🖥 멀티 관제 보드 (독립 WebView2 그리드)")
            mi_w2 = ToolStripMenuItem("2분할 관제 보드 (좌 / 우)")
            mi_w2.Click += lambda _s, _e: self._open_monitor_wall(2, 1)
            mi_w4 = ToolStripMenuItem("4분할 관제 보드 (2 × 2)")
            mi_w4.Click += lambda _s, _e: self._open_monitor_wall(2, 2)
            mi_wall.DropDownItems.Add(mi_w2)
            mi_wall.DropDownItems.Add(mi_w4)
            menu.Items.Add(mi_wall)

            mi_f12 = ToolStripMenuItem("⚙ Chromium 기본 DevTools 열기 (F12)")
            mi_f12.Enabled = bool(tab and tab.core)
            mi_f12.Click += lambda _s, _e: self._open_builtin_devtools()
            menu.Items.Add(mi_f12)

            menu.Show(self._btn_studio, Point(0, self._btn_studio.Height))

        def _toggle_bookmarks_bar(self) -> None:
            self._bookmarks_bar.Visible = not self._bookmarks_bar.Visible
            self._show_toast(
                "☆ 즐겨찾기 바 표시됨"
                if self._bookmarks_bar.Visible
                else "☆ 즐겨찾기 바 숨김 (☆ 우클릭 또는 Ctrl+Shift+B로 다시 표시)"
            )

        def _on_fav_btn_mouse_down(self, _s: Any, e: Any) -> None:
            if e.Button != MouseButtons.Right:
                return
            menu = ContextMenuStrip()
            mi_bar = ToolStripMenuItem(
                "✓ 즐겨찾기 바 숨기기 (Ctrl+Shift+B)"
                if self._bookmarks_bar.Visible
                else "☆ 즐겨찾기 바 다시 보이기 (Ctrl+Shift+B)"
            )
            mi_bar.Click += lambda _ms, _me: self._toggle_bookmarks_bar()
            mi_add = ToolStripMenuItem("새 즐겨찾기 직접 추가...")
            mi_add.Click += lambda _ms, _me: self._open_bookmark_editor(None)
            menu.Items.Add(mi_bar)
            menu.Items.Add(ToolStripSeparator())
            menu.Items.Add(mi_add)
            menu.Show(self._btn_fav, Point(0, self._btn_fav.Height))

        def _toggle_always_on_top(self) -> None:
            self._always_on_top = not self._always_on_top
            self.TopMost = self._always_on_top
            self._sync_nav_buttons()
            self._show_toast(
                "📌 항상 위 고정 ON (Ctrl+Shift+P로 해제)"
                if self._always_on_top
                else "📌 항상 위 고정 해제"
            )

        def _set_opacity(self, pct: int) -> None:
            clamped = max(50, min(100, int(pct)))
            self._opacity_pct = clamped
            self.Opacity = clamped / 100.0
            self._sync_nav_buttons()
            self._show_toast(f"🪟 창 투명도 {clamped}% 적용")

        def _capture_viewport_clipboard(self, tab: Optional[BrowserTab]) -> None:
            if not tab or not tab.core:
                return
            try:
                ms = MemoryStream()
                task = tab.core.CapturePreviewAsync(
                    CoreWebView2CapturePreviewImageFormat.Png, ms
                )
                awaiter = task.GetAwaiter()

                def _on_done() -> None:
                    try:
                        awaiter.GetResult()
                        ms.Position = 0
                        img = Image.FromStream(ms)
                        Clipboard.SetImage(img)
                        img.Dispose()
                        ms.Dispose()
                        self._show_toast("📸 현재 화면을 클립보드에 복사했습니다 (Ctrl+V 붙여넣기)", 2.8)
                    except Exception as exc:
                        self._show_toast(f"캡처 실패: {exc}")

                awaiter.OnCompleted(System.Action(_on_done))
            except Exception as exc:
                self._show_toast(f"캡처 오류: {exc}")

        def _capture_full_page_png(self, tab: Optional[BrowserTab]) -> None:
            if not tab or not tab.core:
                return
            self._show_toast("📸 스크롤 전체 페이지 캡처 중...", 2.0)
            try:
                params = json.dumps(
                    {
                        "format": "png",
                        "captureBeyondViewport": True,
                        "fromSurface": True,
                    }
                )
                task = tab.core.CallDevToolsProtocolMethodAsync(
                    "Page.captureScreenshot", params
                )
                awaiter = task.GetAwaiter()

                def _on_done() -> None:
                    try:
                        raw_json = str(awaiter.GetResult() or "")
                        parsed = json.loads(raw_json)
                        b64_data = str(parsed.get("data") or "")
                        if not b64_data:
                            self._show_toast("전체 캡처 데이터를 받지 못했습니다.")
                            return
                        png_bytes = base64.b64decode(b64_data)
                        safe_title = re.sub(
                            r'[\\/:*?"<>|\r\n\t]+', "_", (tab.title or "page")
                        ).strip(" ._")[:45] or "page"
                        fname = f"{safe_title}_full_{time.strftime('%Y%m%d_%H%M%S')}.png"
                        out_path = self._get_download_dir() / fname
                        out_path.write_bytes(png_bytes)
                        self._show_toast(f"📸 전체 페이지 저장 완료: {fname}", 3.5)
                    except Exception as exc:
                        self._show_toast(f"전체 캡처 실패: {exc}")

                awaiter.OnCompleted(System.Action(_on_done))
            except Exception as exc:
                self._show_toast(f"전체 캡처 오류: {exc}")

        def _save_tab_pdf(self, tab: Optional[BrowserTab]) -> None:
            if not tab or not tab.core:
                return
            try:
                safe_title = re.sub(
                    r'[\\/:*?"<>|\r\n\t]+', "_", (tab.title or "page")
                ).strip(" ._")[:45] or "page"
                fname = f"{safe_title}_{time.strftime('%Y%m%d_%H%M%S')}.pdf"
                out_path = self._get_download_dir() / fname
                task = tab.core.PrintToPdfAsync(str(out_path), None)
                awaiter = task.GetAwaiter()

                def _on_done() -> None:
                    try:
                        ok = bool(awaiter.GetResult())
                        if ok:
                            self._show_toast(f"📄 PDF 저장 완료: {fname}", 3.5)
                        else:
                            self._show_toast("PDF 저장에 실패했습니다.")
                    except Exception as exc:
                        self._show_toast(f"PDF 저장 오류: {exc}")

                awaiter.OnCompleted(System.Action(_on_done))
            except Exception as exc:
                self._show_toast(f"PDF 저장 오류: {exc}")

        def _extract_page_text_and_dispatch(
            self,
            tab: Optional[BrowserTab],
            event_name: str,
            *,
            selected_text: str = "",
            toast_msg: str = "",
            focus_home: bool = True,
        ) -> None:
            if not tab or not tab.core:
                return
            title = tab.title or _extract_host(tab.url) or "웹 페이지"
            url = tab.url or ""
            if selected_text.strip():
                self._dispatch_home_event(
                    event_name,
                    {"title": title, "url": url, "text": selected_text.strip()[:6000]},
                )
                if focus_home:
                    self._focus_home_tab()
                if toast_msg:
                    self._show_toast(toast_msg, 3.0)
                return

            js = (
                "(() => {"
                "  const sel = (window.getSelection && window.getSelection().toString() || '').trim();"
                "  if (sel) return sel.slice(0, 6000);"
                "  const root = document.querySelector('article, main') || document.body;"
                "  return (root && root.innerText ? root.innerText : '').replace(/\\n{3,}/g, '\\n\\n').trim().slice(0, 6000);"
                "})()"
            )
            try:
                task = tab.core.ExecuteScriptAsync(js)
                awaiter = task.GetAwaiter()

                def _on_done() -> None:
                    try:
                        raw = str(awaiter.GetResult() or "")
                        extracted = json.loads(raw) if raw else ""
                        text_str = str(extracted or "").strip()
                        self._dispatch_home_event(
                            event_name,
                            {"title": title, "url": url, "text": text_str[:6000]},
                        )
                        if focus_home:
                            self._focus_home_tab()
                        if toast_msg:
                            self._show_toast(toast_msg, 3.0)
                    except Exception as exc:
                        self._show_toast(f"텍스트 추출 오류: {exc}")

                awaiter.OnCompleted(System.Action(_on_done))
            except Exception:
                pass

        def _clip_to_memo(
            self, tab: Optional[BrowserTab], *, selected_text: str = ""
        ) -> None:
            self._extract_page_text_and_dispatch(
                tab,
                "goodetc:browser-clip-memo",
                selected_text=selected_text,
                toast_msg="✂ Good ETC 메모에 저장했습니다!",
                focus_home=False,
            )

        def _summarize_with_ai(
            self, tab: Optional[BrowserTab], *, selected_text: str = ""
        ) -> None:
            self._extract_page_text_and_dispatch(
                tab,
                "goodetc:browser-ai-summarize",
                selected_text=selected_text,
                toast_msg="✨ Good ETC AI 어시스턴트로 요약 요청 중...",
                focus_home=True,
            )

        def _toggle_force_dark(self, tab: Optional[BrowserTab]) -> None:
            if not tab or tab.pinned or not tab.core:
                return
            tab.force_dark = not tab.force_dark
            try:
                params = json.dumps({"enabled": tab.force_dark})
                tab.core.CallDevToolsProtocolMethodAsync(
                    "Emulation.setAutoDarkModeOverride", params
                )
            except Exception:
                pass
            self._sync_nav_buttons()
            self._show_toast(
                "🌙 이 탭 강제 다크모드 ON" if tab.force_dark else "🌙 강제 다크모드 OFF"
            )

        def _toggle_copy_unlock(self, tab: Optional[BrowserTab]) -> None:
            if not tab or tab.pinned or not tab.core:
                return
            tab.copy_unlocked = True
            unlock_js = r"""
(() => {
  let st = document.getElementById('__goodetc_unlock_css');
  if (!st) {
    st = document.createElement('style');
    st.id = '__goodetc_unlock_css';
    st.textContent = '* { user-select: text !important; -webkit-user-select: text !important; }';
    document.head && document.head.appendChild(st);
  }
  ['contextmenu', 'copy', 'cut', 'selectstart', 'dragstart'].forEach((evName) => {
    window.addEventListener(evName, (e) => { e.stopPropagation(); }, true);
    document['on' + evName] = null;
    if (document.body) document.body['on' + evName] = null;
  });
})();
"""
            try:
                tab.core.ExecuteScriptAsync(unlock_js)
            except Exception:
                pass
            self._sync_nav_buttons()
            self._show_toast("🔓 이 페이지 드래그·복사·우클릭 제한을 해제했습니다")

        def _reveal_hidden_ui_once(self, tab: Optional[BrowserTab]) -> None:
            if not tab or tab.pinned or not tab.core:
                return
            js = r"""
(() => {
  const skipTags = new Set(['SCRIPT','STYLE','META','LINK','TITLE','HEAD','NOSCRIPT','TEMPLATE','BASE','BR','HR','SOURCE','TRACK','PARAM','SLOT','IFRAME']);
  const interactiveSel = 'button, a, input:not([type="hidden"]), select, textarea, [role="button"], [role="menuitem"], [role="tab"], [onclick], [ng-click]';
  const overlayRe = /(backdrop|overlay|dimmed|dimmer|mask|loading|spinner|loader|curtain|blocker|splash|modal-bg)/i;

  function isBlockingOverlay(el, cs) {
    if (!el || el.nodeType !== 1) return false;
    const idCls = ((el.id || '') + ' ' + (typeof el.className === 'string' ? el.className : '')).trim();
    if (overlayRe.test(idCls)) return true;
    const pos = cs.position || '';
    if (pos === 'fixed' || pos === 'absolute') {
      const z = parseInt(cs.zIndex || '0', 10);
      if (z >= 100 && el.tagName === 'DIV') {
        const w = parseFloat(cs.width || '0');
        const h = parseFloat(cs.height || '0');
        if (w >= window.innerWidth * 0.65 && h >= window.innerHeight * 0.65) return true;
      }
    }
    return false;
  }

  function ensureStyle(doc) {
    if (!doc || !doc.createElement) return;
    if (doc.getElementById('__goodetc_xray_css')) return;
    const st = doc.createElement('style');
    st.id = '__goodetc_xray_css';
    st.textContent = [
      '[data-goodetc-xray="1"] { outline: 2px dashed #f59e0b; outline-offset: 1px; }',
      '[data-goodetc-xray-disabled="1"] { outline: 2px dotted #38bdf8; outline-offset: 1px; }'
    ].join('\n');
    (doc.head || doc.documentElement).appendChild(st);
  }

  function revealEl(el, win, asAncestor) {
    if (!el || el.nodeType !== 1 || skipTags.has(el.tagName)) return false;
    if (el === el.ownerDocument.body || el === el.ownerDocument.documentElement) return false;
    if (el.closest && el.closest('head, script, style, template')) return false;
    const cs = win.getComputedStyle(el);
    if (asAncestor && isBlockingOverlay(el, cs)) return false;
    const hiddenByStyle = (
      el.hidden ||
      cs.display === 'none' ||
      cs.visibility === 'hidden' ||
      parseFloat(cs.opacity || '1') === 0 ||
      (el.classList && (el.classList.contains('ng-hide') || el.classList.contains('hidden') || el.classList.contains('d-none')))
    );
    if (!hiddenByStyle) return false;
    if (!asAncestor) el.dataset.goodetcXray = '1';
    if (el.hidden) el.hidden = false;
    if (el.getAttribute('aria-hidden') === 'true') el.setAttribute('aria-hidden', 'false');
    if (el.classList) {
      el.classList.remove('ng-hide', 'hidden', 'd-none', 'invisible', 'sr-only');
    }
    if (win.getComputedStyle(el).display === 'none') {
      const inlineTags = new Set(['BUTTON','A','INPUT','SELECT','SPAN','LABEL']);
      el.style.display = inlineTags.has(el.tagName) ? 'inline-flex' : 'block';
    }
    if (win.getComputedStyle(el).visibility === 'hidden') el.style.visibility = 'visible';
    if (parseFloat(win.getComputedStyle(el).opacity || '1') === 0) el.style.opacity = '1';
    return true;
  }

  function scanDoc(root, win) {
    let count = 0;
    if (!root || !root.querySelectorAll) return 0;
    if (root.nodeType === 9) ensureStyle(root);
    const controls = root.querySelectorAll(interactiveSel);
    controls.forEach((el) => {
      const cs = win.getComputedStyle(el);
      if (isBlockingOverlay(el, cs)) return;
      let revealed = revealEl(el, win, false);
      // Safely reveal non-overlay ancestor chain if control is hidden inside a container
      let p = el.parentElement;
      let chain = [];
      let blockedByOverlay = false;
      while (p && p !== root.body && p !== root.documentElement) {
        const pcs = win.getComputedStyle(p);
        if (isBlockingOverlay(p, pcs)) {
          blockedByOverlay = true;
          break;
        }
        chain.push(p);
        p = p.parentElement;
      }
      if (!blockedByOverlay) {
        let ancRevealed = false;
        chain.forEach((anc) => {
          if (revealEl(anc, win, true)) ancRevealed = true;
        });
        if (ancRevealed && !revealed) {
          el.dataset.goodetcXray = '1';
          revealed = true;
        }
      }
      if (revealed) count += 1;
      if ('disabled' in el && el.disabled) {
        el.dataset.goodetcXrayDisabled = '1';
      }
    });

    // Traverse open Shadow DOMs
    root.querySelectorAll('*').forEach((el) => {
      if (el.shadowRoot) count += scanDoc(el.shadowRoot, win);
    });
    // Traverse same-origin iframes (common in groupware / ERP)
    root.querySelectorAll('iframe, frame').forEach((fr) => {
      try {
        if (fr.contentDocument && fr.contentWindow) {
          count += scanDoc(fr.contentDocument, fr.contentWindow);
        }
      } catch (_e) {}
    });
    return count;
  }

  return scanDoc(document, window);
})()
"""
            try:
                task = tab.core.ExecuteScriptAsync(js)
                awaiter = task.GetAwaiter()

                def _on_done() -> None:
                    try:
                        raw = str(awaiter.GetResult() or "0")
                        cnt = int(json.loads(raw)) if raw else 0
                    except Exception:
                        cnt = 0
                    self._show_toast(
                        f"👁 숨김 UI 요소 {cnt}개 표시 완료 (이후 닫기·클릭 정상 작동)",
                        3.0,
                    )

                awaiter.OnCompleted(System.Action(_on_done))
            except Exception:
                pass

        def _set_tab_auto_refresh(self, tab_id: int, seconds: int) -> None:
            tab = self._find_tab(tab_id)
            if not tab or tab.pinned:
                return
            tab.auto_refresh_sec = max(0, int(seconds))
            tab.next_refresh_at = (
                time.monotonic() + tab.auto_refresh_sec if tab.auto_refresh_sec > 0 else 0.0
            )
            self._tab_strip.Invalidate()
            self._sync_nav_buttons()
            if tab.auto_refresh_sec > 0:
                self._show_toast(f"🔄 자동 새로고침 설정: {tab.auto_refresh_sec}초마다")
            else:
                self._show_toast("🔄 자동 새로고침 해제됨")

        def _sync_nav_buttons(self) -> None:
            tab = self._active_tab()
            self._btn_back.set_state(enabled=bool(tab and tab.can_go_back))
            self._btn_fwd.set_state(enabled=bool(tab and tab.can_go_forward))
            self._btn_reload.set_state(label="✕" if (tab and tab.loading) else "↻")
            can_fav = bool(tab and not tab.pinned and tab.url and tab.url != "about:blank")
            is_saved = can_fav and self._is_url_bookmarked(tab.url if tab else "")
            self._btn_fav.set_state(
                label="★" if is_saved else "☆",
                active=is_saved,
                enabled=can_fav,
            )
            self._tooltip.SetToolTip(
                self._btn_fav,
                "즐겨찾기에 저장됨 (클릭: 해제 · 우클릭: 즐겨찾기 바 표시/숨기기)"
                if is_saved
                else "Good ETC 즐겨찾기에 추가 (우클릭: 즐겨찾기 바 표시/숨기기)",
            )
            self._btn_adblock.set_state(active=self._adblock_on)
            media_cnt = len(tab.media_items) if (tab and not tab.pinned) else 0
            self._btn_media.set_state(
                label=f"🎬{media_cnt}" if media_cnt > 0 else "🎬",
                active=media_cnt > 0,
                enabled=bool(tab and not tab.pinned),
            )
            studio_active = bool(
                self._always_on_top
                or self._opacity_pct < 100
                or (
                    tab
                    and (
                        tab.force_dark
                        or tab.copy_unlocked
                        or tab.reveal_hidden_ui
                        or tab.auto_refresh_sec > 0
                    )
                )
            )
            self._btn_studio.set_state(
                label="📌" if self._always_on_top else "⚡",
                active=studio_active,
            )
            self._btn_ram.set_state(label=f"🧹 {self._ram_label}")

        def _sync_omnibox(self) -> None:
            tab = self._active_tab()
            if not tab:
                self._omni_input.Text = ""
            elif tab.pinned:
                self._omni_input.Text = "good-etc://home"
            else:
                self._omni_input.Text = tab.url if tab.url != "about:blank" else ""
            self._omni_box.Invalidate()

        def _go_back(self) -> None:
            t = self._active_tab()
            if t and t.core and t.core.CanGoBack:
                t.core.GoBack()

        def _go_forward(self) -> None:
            t = self._active_tab()
            if t and t.core and t.core.CanGoForward:
                t.core.GoForward()

        def _reload_or_stop(self) -> None:
            t = self._active_tab()
            if not t or not t.core:
                return
            if t.loading:
                t.core.Stop()
            else:
                t.core.Reload()

        def _focus_home_tab(self) -> None:
            if self._tabs:
                self._activate_tab(self._tabs[0].tab_id)

        def _toggle_adblock(self) -> None:
            self._adblock_on = not self._adblock_on
            self._sync_nav_buttons()
            ad_flag = "true" if self._adblock_on else "false"
            sync_js = (
                f"window.__GOOD_ETC_ADBLOCK__ = {ad_flag};"
                "if (typeof window.__goodEtcSyncAdblock === 'function') window.__goodEtcSyncAdblock();"
            )
            for t in self._tabs:
                if not t.pinned and t.core:
                    try:
                        t.core.ExecuteScriptAsync(sync_js)
                    except Exception:
                        pass
            self._show_toast(
                "유튜브·광고·트래커·강제 리다이렉트 차단 ON"
                if self._adblock_on
                else "유튜브·광고·트래커 차단 OFF"
            )

        def _open_incognito_tab(self) -> None:
            self._create_tab(
                "https://www.google.com",
                title="시크릿 탭",
                incognito=True,
                activate=True,
            )
            self._focus_omnibox()

        def _open_builtin_devtools(self) -> None:
            tab = self._active_tab()
            if tab and tab.core:
                try:
                    tab.core.OpenDevToolsWindow()
                except Exception:
                    pass

        def _enable_dev_network_capture(self, tab: BrowserTab) -> None:
            if not tab.core or tab.dev_cdp_enabled:
                return
            tab.dev_cdp_enabled = True
            try:
                tab.core.CallDevToolsProtocolMethodAsync("Network.enable", "{}")
                try:
                    tab.core.AddScriptToExecuteOnDocumentCreatedAsync(ACTION_TRACKER_JS)
                    tab.core.ExecuteScriptAsync(ACTION_TRACKER_JS)
                except Exception:
                    pass

                rx_req = tab.core.GetDevToolsProtocolEventReceiver("Network.requestWillBeSent")

                def _on_req(_s: Any, ev: Any, _t: BrowserTab = tab) -> None:
                    try:
                        payload = json.loads(str(ev.ParameterObjectAsJson or "{}"))
                        req_id = str(payload.get("requestId") or "")
                        req = payload.get("request") or {}
                        url = str(req.get("url") or "")
                        if not req_id or not url.startswith(("http://", "https://")):
                            return
                        entry: dict[str, Any] = {
                            "request_id": req_id,
                            "method": str(req.get("method") or "GET").upper(),
                            "url": url,
                            "page_url": str(payload.get("documentURL") or _t.url or ""),
                            "resource_type": str(payload.get("type") or ""),
                            "request_headers": dict(req.get("headers") or {}),
                            "request_body": str(req.get("postData") or ""),
                            "status": 0,
                            "mime_type": "",
                            "response_headers": {},
                            "response_body": "",
                            "body_loaded": False,
                            "ts": time.strftime("%Y-%m-%d %H:%M:%S"),
                            "action_id": _t.dev_cur_action_id or "init",
                            "action_label": _t.dev_cur_action_label or "초기 페이지 로드",
                            "action_ts": _t.dev_cur_action_ts or time.strftime("%H:%M:%S"),
                        }
                        _t.dev_req_by_id[req_id] = entry
                        _t.dev_requests.append(entry)
                        if len(_t.dev_requests) > 200:
                            old = _t.dev_requests.pop(0)
                            _t.dev_req_by_id.pop(str(old.get("request_id") or ""), None)

                        # If Chromium omitted large/FormData POST payload, fetch full body via CDP Network.getRequestPostData
                        if not entry["request_body"] and bool(req.get("hasPostData")) and _t.core:
                            try:
                                pt_task = _t.core.CallDevToolsProtocolMethodAsync(
                                    "Network.getRequestPostData",
                                    json.dumps({"requestId": req_id}),
                                )
                                pt_awaiter = pt_task.GetAwaiter()

                                def _on_post_data(_aw: Any = pt_awaiter, _ent: dict[str, Any] = entry) -> None:
                                    try:
                                        res = json.loads(str(_aw.GetResult() or "{}"))
                                        pd = str(res.get("postData") or "")
                                        if pd:
                                            _ent["request_body"] = pd[:80000]
                                    except Exception:
                                        pass

                                pt_awaiter.OnCompleted(System.Action(_on_post_data))
                            except Exception:
                                pass
                    except Exception:
                        pass

                rx_req.DevToolsProtocolEventReceived += _on_req

                rx_extra = tab.core.GetDevToolsProtocolEventReceiver(
                    "Network.requestWillBeSentExtraInfo"
                )

                def _on_req_extra(_s: Any, ev: Any, _t: BrowserTab = tab) -> None:
                    try:
                        payload = json.loads(str(ev.ParameterObjectAsJson or "{}"))
                        req_id = str(payload.get("requestId") or "")
                        entry = _t.dev_req_by_id.get(req_id)
                        if not entry:
                            return
                        extra_headers = payload.get("headers") or {}
                        if isinstance(extra_headers, dict):
                            merged = dict(entry.get("request_headers") or {})
                            for ek, ev_val in extra_headers.items():
                                if ek and not str(ek).startswith(":"):
                                    merged[str(ek)] = str(ev_val)
                            entry["request_headers"] = merged
                    except Exception:
                        pass

                rx_extra.DevToolsProtocolEventReceived += _on_req_extra

                rx_resp = tab.core.GetDevToolsProtocolEventReceiver("Network.responseReceived")

                def _on_resp(_s: Any, ev: Any, _t: BrowserTab = tab) -> None:
                    try:
                        payload = json.loads(str(ev.ParameterObjectAsJson or "{}"))
                        req_id = str(payload.get("requestId") or "")
                        resp = payload.get("response") or {}
                        entry = _t.dev_req_by_id.get(req_id)
                        if not entry:
                            return
                        entry["status"] = int(resp.get("status") or 0)
                        entry["mime_type"] = str(resp.get("mimeType") or "")
                        entry["response_headers"] = resp.get("headers") or {}
                    except Exception:
                        pass

                rx_resp.DevToolsProtocolEventReceived += _on_resp

                rx_resp_extra = tab.core.GetDevToolsProtocolEventReceiver(
                    "Network.responseReceivedExtraInfo"
                )

                def _on_resp_extra(_s: Any, ev: Any, _t: BrowserTab = tab) -> None:
                    try:
                        payload = json.loads(str(ev.ParameterObjectAsJson or "{}"))
                        req_id = str(payload.get("requestId") or "")
                        entry = _t.dev_req_by_id.get(req_id)
                        if not entry:
                            return
                        extra_hdrs = payload.get("headers") or {}
                        if isinstance(extra_hdrs, dict):
                            merged = dict(entry.get("response_headers") or {})
                            raw_cookies: list[str] = []
                            for ek, ev_val in extra_hdrs.items():
                                k_str = str(ek or "").strip()
                                if not k_str or k_str.startswith(":"):
                                    continue
                                if k_str.lower() == "set-cookie":
                                    raw_cookies.append(str(ev_val or ""))
                                else:
                                    merged[k_str] = str(ev_val or "")
                            entry["response_headers"] = merged
                            if raw_cookies:
                                # Store ONLY cookie names & security attribute flags (never values)
                                entry["cookie_flags"] = parse_set_cookie_flags(raw_cookies)
                    except Exception:
                        pass

                rx_resp_extra.DevToolsProtocolEventReceived += _on_resp_extra
            except Exception:
                tab.dev_cdp_enabled = False

        def _resolve_inspector_html(self) -> str:
            candidates = []
            meipass = getattr(sys, "_MEIPASS", None)
            if meipass:
                candidates.append(Path(meipass) / "pylauncher" / "assets" / "inspector.html")
            candidates.append(Path(__file__).resolve().parent / "assets" / "inspector.html")
            for cand in candidates:
                if cand.is_file():
                    return cand.read_text(encoding="utf-8")
            return "<html><body style='background:#0b1222;color:#f1f5f9;font-family:sans-serif;padding:24px'>inspector.html not found</body></html>"

        def _open_dev_inspector(self) -> None:
            tab = self._active_tab()
            if not tab or not tab.core:
                self._show_toast("활성 탭이 준비된 뒤 개발자 인스펙터를 열어주세요.")
                return
            self._enable_dev_network_capture(tab)

            dlg = Form()
            dlg.Text = f"Good ETC 시나리오 · API 인스펙터 — {tab.title or tab.url}"
            dlg.Width = 1080
            dlg.Height = 680
            dlg.MinimumSize = Size(820, 520)
            dlg.StartPosition = FormStartPosition.CenterParent
            dlg.BackColor = rgb("strip_bg", self._theme)
            try:
                if self.Icon is not None:
                    dlg.Icon = self.Icon
            except Exception:
                pass
            _apply_windows_dark_titlebar(_hwnd_int(dlg), self._theme == "dark")

            wv = WebView2()
            wv.Dock = DockStyle.Fill
            dlg.Controls.Add(wv)

            state: dict[str, Any] = {
                "recording": True,
                "mask_sensitive": True,
                "ready": False,
                "last_sig": None,
                "target_tab_id": str(tab.tab_id) if tab else "",
            }

            def _resolve_target_tab() -> Optional[BrowserTab]:
                tid = str(state.get("target_tab_id") or "")
                for t in self._tabs:
                    if not t.pinned and str(t.tab_id) == tid:
                        return t
                for t in self._tabs:
                    if not t.pinned:
                        state["target_tab_id"] = str(t.tab_id)
                        return t
                return tab

            def _serialize_requests(cur_tab: BrowserTab) -> list[dict[str, Any]]:
                mask = bool(state["mask_sensitive"])
                out: list[dict[str, Any]] = []
                for e in list(cur_tab.dev_requests):
                    parsed = urlparse(str(e.get("url") or ""))
                    out.append(
                        {
                            "request_id": str(e.get("request_id") or ""),
                            "method": str(e.get("method") or "GET"),
                            "url": str(e.get("url") or ""),
                            "page_url": str(e.get("page_url") or ""),
                            "status": int(e.get("status") or 0),
                            "mime_type": str(e.get("mime_type") or ""),
                            "ts": str(e.get("ts") or ""),
                            "action_id": str(e.get("action_id") or "init"),
                            "action_label": str(e.get("action_label") or "초기 페이지 로드"),
                            "action_ts": str(e.get("action_ts") or ""),
                            "is_api": is_relevant_dev_request(
                                str(e.get("url") or ""),
                                str(e.get("resource_type") or ""),
                                str(e.get("mime_type") or ""),
                            ),
                            "query_pairs": list(parse_qsl(parsed.query, keep_blank_values=True)),
                            "request_headers": sanitize_headers_for_export(
                                e.get("request_headers"), mask_sensitive=mask
                            ),
                            "response_headers": sanitize_headers_for_export(
                                e.get("response_headers"), mask_sensitive=mask
                            ),
                            "request_body": pretty_format_body(str(e.get("request_body") or "")),
                            "response_body": pretty_format_body(str(e.get("response_body") or "")),
                            "curl": build_curl_command(e, mask_sensitive=mask),
                            "full_text": format_request_detail_text(e, mask_sensitive=mask),
                            "security": audit_http_entry(e),
                        }
                    )
                return out

            def _push_ui(payload: dict[str, Any]) -> None:
                if not state["ready"] or dlg.IsDisposed or not wv.CoreWebView2:
                    return
                js = f"window.__inspectorReceive && window.__inspectorReceive({json.dumps(payload, ensure_ascii=False)});"
                try:
                    wv.CoreWebView2.ExecuteScriptAsync(js)
                except Exception:
                    pass

            def _sync_requests(force: bool = False) -> None:
                if not state["ready"] or dlg.IsDisposed:
                    return
                if not state["recording"] and not force:
                    return
                cur_tab = _resolve_target_tab()
                if cur_tab and cur_tab.core and not cur_tab.dev_cdp_enabled:
                    self._enable_dev_network_capture(cur_tab)
                reqs = list(cur_tab.dev_requests if cur_tab else [])
                acts = list(cur_tab.dev_actions if cur_tab else [])
                dom_f = list(cur_tab.dev_dom_findings if cur_tab else [])

                web_tabs = [t for t in self._tabs if not t.pinned]
                tabs_payload = [
                    {
                        "tab_id": str(t.tab_id),
                        "title": (t.title or _extract_host(t.url) or "새 탭")[:32],
                        "url": t.url or "",
                        "req_count": len(t.dev_requests),
                        "inspecting": bool(cur_tab and t.tab_id == cur_tab.tab_id),
                        "active_in_browser": bool(t.tab_id == self._active_tab_id),
                        "color_idx": idx % 6,
                    }
                    for idx, t in enumerate(web_tabs)
                ]
                tabs_sig = tuple(
                    (x["tab_id"], x["title"], x["req_count"], x["inspecting"], x["active_in_browser"])
                    for x in tabs_payload
                )
                sig = (
                    cur_tab.tab_id if cur_tab else "",
                    tabs_sig,
                    len(reqs),
                    len(acts),
                    len(dom_f),
                    acts[-1]["id"] if acts else "",
                    reqs[-1]["request_id"] if reqs else "",
                    reqs[-1]["status"] if reqs else 0,
                    len(reqs[-1].get("response_body") or "") if reqs else 0,
                    len(reqs[-1].get("cookie_flags") or []) if reqs else 0,
                    state["mask_sensitive"],
                    state["recording"],
                )
                if not force and sig == state["last_sig"]:
                    return
                state["last_sig"] = sig
                _push_ui(
                    {
                        "theme": self._theme,
                        "recording": state["recording"],
                        "mask": state["mask_sensitive"],
                        "target_tab_id": str(cur_tab.tab_id) if cur_tab else "",
                        "tabs": tabs_payload,
                        "page_url": cur_tab.url if cur_tab else "",
                        "actions": acts,
                        "requests": _serialize_requests(cur_tab) if cur_tab else [],
                        "security_summary": summarize_session_audit(
                            reqs, dom_f, page_url=cur_tab.url if cur_tab else ""
                        ),
                    }
                )

            def _find_entry(req_id: str) -> Optional[dict[str, Any]]:
                cur_tab = _resolve_target_tab()
                if not cur_tab:
                    return None
                return cur_tab.dev_req_by_id.get(req_id)

            def _load_resp_body(req_id: str) -> None:
                cur_tab = _resolve_target_tab()
                entry = _find_entry(req_id)
                if not entry or entry.get("body_loaded") or not cur_tab or not cur_tab.core:
                    return
                entry["body_loaded"] = True
                try:
                    t_body = cur_tab.core.CallDevToolsProtocolMethodAsync(
                        "Network.getResponseBody",
                        json.dumps({"requestId": req_id}),
                    )
                    aw = t_body.GetAwaiter()

                    def _on_done() -> None:
                        try:
                            res = json.loads(str(aw.GetResult() or "{}"))
                            body_str = str(res.get("body") or "")
                            if res.get("base64Encoded"):
                                body_str = "(바이너리 Base64 응답)"
                            elif len(body_str) > 80000:
                                body_str = body_str[:80000] + "\n... (80KB 초과 생략)"
                            entry["response_body"] = body_str
                            if not dlg.IsDisposed:
                                dlg.BeginInvoke(System.Action(lambda: _sync_requests(force=True)))
                        except Exception:
                            pass

                    aw.OnCompleted(System.Action(_on_done))
                except Exception:
                    pass

            def _replay_entry(req_id: str) -> None:
                entry = _find_entry(req_id)
                if not entry:
                    return
                mask = bool(state["mask_sensitive"])
                url = str(entry.get("url") or "")
                method = str(entry.get("method") or "GET").upper()
                headers = sanitize_headers_for_export(
                    entry.get("request_headers"), mask_sensitive=mask
                )
                body_str = str(entry.get("request_body") or "")

                def _worker() -> None:
                    from urllib.error import HTTPError
                    from urllib.request import Request, urlopen

                    t0 = time.monotonic()
                    status_code = 0
                    resp_text = ""
                    try:
                        send_hdrs = {
                            k: v
                            for k, v in headers.items()
                            if k.lower() not in ("host", "content-length", "accept-encoding", "connection")
                        }
                        data_bytes = body_str.encode("utf-8") if body_str else None
                        req = Request(url, data=data_bytes, headers=send_hdrs, method=method)
                        with urlopen(req, timeout=20) as resp:
                            status_code = int(getattr(resp, "status", 200) or 200)
                            resp_text = resp.read(131072).decode("utf-8", errors="replace")
                    except HTTPError as he:
                        status_code = int(he.code or 0)
                        try:
                            resp_text = he.read(131072).decode("utf-8", errors="replace")
                        except Exception:
                            resp_text = str(he)
                    except Exception as exc:
                        resp_text = f"로컬 HTTP 재실행 오류: {exc}"
                    elapsed = int((time.monotonic() - t0) * 1000)
                    if not dlg.IsDisposed:
                        dlg.BeginInvoke(
                            System.Action(
                                lambda: _push_ui(
                                    {
                                        "replayResult": {
                                            "request_id": req_id,
                                            "status": status_code,
                                            "elapsed_ms": elapsed,
                                            "body": resp_text,
                                        },
                                        "toast": f"▶ 재실행 완료: HTTP {status_code} ({elapsed}ms)",
                                    }
                                )
                            )
                        )

                threading.Thread(target=_worker, daemon=True).start()

            crawl_state = {"running": False, "cancelled": False}

            # 👇 여기서부터 추가 (들여쓰기 12칸)
            def _extract_tab_auth_headers(cur_tab: Optional[BrowserTab], target_url: str) -> dict[str, str]:
                """워커 스레드에서 안전하게 현재 탭의 Cookie 및 Authorization 헤더를 추출."""
                headers: dict[str, str] = {"User-Agent": BROWSER_UA}
                if not cur_tab or not cur_tab.core or cur_tab.incognito:
                    return headers

                # 1. 캡처된 트래픽에서 동일 호스트의 Authorization 헤더 추출 (JWT/Bearer 대응)
                target_host = _extract_host(target_url)
                for req in reversed(cur_tab.dev_requests):
                    if _extract_host(str(req.get("url") or "")) != target_host:
                        continue
                    req_hdrs = req.get("request_headers") or {}
                    for k, v in req_hdrs.items():
                        if k.lower() == "authorization" and v:
                            headers["Authorization"] = str(v)
                            break
                    if "Authorization" in headers:
                        break

                # 2. UI(STA) 스레드에 위임해 WebView2 CookieManager에서 비동기 쿠키 추출
                done_ev = threading.Event()
                cookie_pairs: list[str] = []

                def _fetch_on_ui() -> None:
                    try:
                        cm = getattr(cur_tab.core, "CookieManager", None)
                        if cm is None:
                            done_ev.set()
                            return
                        task = cm.GetCookiesAsync(target_url or cur_tab.url)
                        awaiter = task.GetAwaiter()

                        def _on_done() -> None:
                            try:
                                raw_list = awaiter.GetResult()
                                if raw_list is not None:
                                    for ck in raw_list:
                                        name = str(getattr(ck, "Name", "") or "")
                                        val = str(getattr(ck, "Value", "") or "")
                                        if name:
                                            cookie_pairs.append(f"{name}={val}")
                            except Exception:
                                pass
                            finally:
                                done_ev.set()

                        awaiter.OnCompleted(System.Action(_on_done))
                    except Exception:
                        done_ev.set()

                try:
                    if not dlg.IsDisposed and dlg.IsHandleCreated:
                        dlg.BeginInvoke(System.Action(_fetch_on_ui))
                        done_ev.wait(timeout=3.0)
                except Exception:
                    pass

                if cookie_pairs:
                    headers["Cookie"] = "; ".join(cookie_pairs)
                return headers
            # 👆 여기까지 추가

            def _start_crawl_job(payload: dict[str, Any]) -> None:
                if crawl_state["running"]:
                    _push_ui({"toast": "이미 사이트 탐색/자동 점검이 진행 중입니다"})
                    return
                target_url = str(payload.get("target_url") or "").strip()
                if not target_url.startswith(("http://", "https://")):
                    _push_ui({"toast": "http:// 또는 https:// 주소를 입력해 주세요"})
                    return
                crawl_state["running"] = True
                crawl_state["cancelled"] = False
                cur_tab = _resolve_target_tab()

                def _push_async(data: dict[str, Any]) -> None:
                    if not dlg.IsDisposed:
                        try:
                            dlg.BeginInvoke(System.Action(lambda _d=data: _push_ui(_d)))
                        except Exception:
                            pass

                def _worker() -> None:
                    try:
                        # 현재 탭에 캡처된 쿠키/인증 헤더가 있으면 전달 (요청 payload 우선)
                        req_payload = dict(payload)
                        req_payload.setdefault("active_probe", True)
                        # 현재 탭의 로그인 쿠키 + Authorization 헤더 자동 주입 (명시 헤더 우선)
                        auto_headers = _extract_tab_auth_headers(cur_tab, target_url)
                        merged_headers = dict(auto_headers)
                        merged_headers.update(req_payload.get("headers") or {})
                        req_payload["headers"] = merged_headers

                        full_res = handle_auto_audit_request(
                            req_payload,
                            cancel_flag=lambda: bool(crawl_state["cancelled"] or dlg.IsDisposed),
                            on_progress=lambda stg, pct, msg_txt: _push_async(
                                {
                                    "crawlProgress": {
                                        "running": True,
                                        "stage": stg,
                                        "pct": int(pct),
                                        "message": str(msg_txt),
                                    }
                                }
                            ),
                        )

                        crawl_res = dict(full_res.get("crawl") or {})
                        crawl_res["cancelled"] = bool(crawl_state["cancelled"])
                        crawl_res["baseline"] = full_res.get("baseline")
                        crawl_res["passive_audit"] = full_res.get("passive_audit")
                        crawl_res["active_audit"] = full_res.get("active_audit")

                        active_findings = list(
                            (full_res.get("active_audit") or {}).get("findings") or []
                        )
                        ep_cnt = int((crawl_res.get("stats") or {}).get("endpoints_found", 0))

                        # 액티브 프로빙 탐지 결과를 인스펙터 보안 탭에 자동 병합
                        if cur_tab and active_findings:
                            normalized = _normalize_active_findings_for_inspector(active_findings)
                            existing = [
                                f for f in cur_tab.dev_dom_findings
                                if not str(f.get("id") or "").startswith("active_probe_")
                            ]
                            cur_tab.dev_dom_findings = (existing + normalized)[:60]

                        def _finish_on_ui() -> None:
                            _push_ui(
                                {
                                    "crawlProgress": {
                                        "running": False,
                                        "stage": "CANCELLED" if crawl_res["cancelled"] else "DONE",
                                        "pct": 100,
                                        "message": (
                                            f"탐색 {'중지됨' if crawl_res['cancelled'] else '완료'} · "
                                            f"엔드포인트 {ep_cnt}건 · 액티브 탐지 {len(active_findings)}건"
                                        ),
                                    },
                                    "crawlResult": crawl_res,
                                    "autoAuditResult": full_res,
                                    "toast": (
                                        f"🛡 자동 분석 완료 (엔드포인트 {ep_cnt}개, "
                                        f"액티브 이슈 {len(active_findings)}건)"
                                    ),
                                }
                            )
                            _sync_requests(force=True)

                        if not dlg.IsDisposed:
                            dlg.BeginInvoke(System.Action(_finish_on_ui))
                    except Exception as exc:
                        _push_async(
                            {
                                "crawlProgress": {
                                    "running": False,
                                    "stage": "ERROR",
                                    "pct": 0,
                                    "message": f"자동 분석 오류: {exc}",
                                },
                                "toast": f"자동 분석 오류: {exc}",
                            }
                        )
                    finally:
                        crawl_state["running"] = False

                threading.Thread(target=_worker, daemon=True).start()

            def _on_ui_msg(_s: Any, ev: Any) -> None:
                try:
                    msg = json.loads(str(ev.TryGetWebMessageAsString() or "{}"))
                    mtype = msg.get("type")
                    cur_tab = _resolve_target_tab()
                    if mtype == "ready":
                        state["ready"] = True
                        _sync_requests(force=True)
                    elif mtype == "select-tab":
                        new_tid = str(msg.get("tab_id") or "")
                        if new_tid:
                            state["target_tab_id"] = new_tid
                            chosen = _resolve_target_tab()
                            if chosen and chosen.core and not chosen.dev_cdp_enabled:
                                self._enable_dev_network_capture(chosen)
                            _sync_requests(force=True)
                            if chosen:
                                _push_ui(
                                    {
                                        "toast": f"🔍 인스펙터 대상 탭 전환: {(chosen.title or _extract_host(chosen.url) or '탭')[:28]}"
                                    }
                                )
                    elif mtype == "toggle-rec":
                        state["recording"] = not state["recording"]
                        _sync_requests(force=True)
                    elif mtype == "toggle-mask":
                        state["mask_sensitive"] = not state["mask_sensitive"]
                        _sync_requests(force=True)
                    elif mtype == "add-step" and cur_tab:
                        lbl = str(msg.get("label") or "수동 스텝").strip()
                        cur_tab.dev_action_seq += 1
                        aid = f"act_{cur_tab.dev_action_seq}"
                        ats = time.strftime("%H:%M:%S")
                        cur_tab.dev_cur_action_id = aid
                        cur_tab.dev_cur_action_label = f"📌 {lbl[:50]}"
                        cur_tab.dev_cur_action_ts = ats
                        cur_tab.dev_actions.append(
                            {"id": aid, "label": cur_tab.dev_cur_action_label, "ts": ats}
                        )
                        _sync_requests(force=True)
                        _push_ui({"toast": f"새 시나리오 스텝 추가: {lbl}"})
                    elif mtype == "clear" and cur_tab:
                        cur_tab.dev_requests.clear()
                        cur_tab.dev_req_by_id.clear()
                        cur_tab.dev_actions.clear()
                        cur_tab.dev_dom_findings.clear()
                        cur_tab.dev_cur_action_id = "init"
                        cur_tab.dev_cur_action_label = "초기 페이지 로드"
                        _sync_requests(force=True)
                    elif mtype == "select-req":
                        _load_resp_body(str(msg.get("request_id") or ""))
                    elif mtype == "replay-req":
                        _replay_entry(str(msg.get("request_id") or ""))
                    elif mtype == "copy-text":
                        Clipboard.SetText(str(msg.get("text") or ""))
                        _push_ui({"toast": f"📋 {msg.get('msg') or '복사 완료'}"})
                    elif mtype == "copy-all":
                        ent = _find_entry(str(msg.get("request_id") or ""))
                        if ent:
                            Clipboard.SetText(
                                format_request_detail_text(
                                    ent, mask_sensitive=bool(state["mask_sensitive"])
                                )
                            )
                            _push_ui({"toast": "📋 요청/응답 전체 정보를 복사했습니다"})
                    elif mtype == "send-api":
                        ent = _find_entry(str(msg.get("request_id") or ""))
                        if ent:
                            # Local API Studio stays strictly on this PC and masks on history/AI export;
                            # send unmasked headers so session/cookie requests work immediately.
                            hdrs = sanitize_headers_for_export(
                                ent.get("request_headers"),
                                mask_sensitive=False,
                            )
                            header_lines = "\n".join(
                                f"{k}: {v}"
                                for k, v in hdrs.items()
                                if k.lower() not in ("content-length", "host", "accept-encoding")
                            )
                            open_qa = bool(msg.get("open_qa"))
                            captured_status = int(ent.get("status") or 0)
                            baseline_resp = (
                                {
                                    "status": captured_status,
                                    "statusText": str(ent.get("status_text") or ""),
                                    "headers": dict(ent.get("response_headers") or {}),
                                    "body": str(ent.get("response_body") or "")[:60000],
                                    "elapsed": int(ent.get("elapsed_ms") or 0),
                                    "via": "Inspector",
                                }
                                if captured_status > 0
                                else None
                            )
                            self._dispatch_home_event(
                                "goodetc:browser-send-api",
                                {
                                    "method": ent.get("method", "GET"),
                                    "url": ent.get("url", ""),
                                    "headers": header_lines,
                                    "body": pretty_format_body(str(ent.get("request_body") or "")),
                                    "headers_masked": False,
                                    "source": "inspector",
                                    "open_qa": open_qa,
                                    "baseline_response": baseline_resp,
                                },
                            )
                            self._focus_home_tab()
                            try:
                                self.Activate()
                                self.BringToFront()
                            except Exception:
                                pass
                            _push_ui(
                                {
                                    "toast": (
                                        "🧪 API 스튜디오 QA 비교 모드로 이동 완료 (기준 응답 자동 고정)"
                                        if open_qa
                                        else "🚀 Good ETC API 스튜디오로 이동 및 입력 완료"
                                    )
                                }
                            )
                    elif mtype == "ai-explain":
                        ent = _find_entry(str(msg.get("request_id") or ""))
                        if ent:
                            # Always mask sensitive headers before sending to AI
                            safe_text = format_request_detail_text(ent, mask_sensitive=True)
                            self._dispatch_home_event(
                                "goodetc:browser-ai-explain-api",
                                {
                                    "action": ent.get("action_label", ""),
                                    "method": ent.get("method", "GET"),
                                    "url": ent.get("url", ""),
                                    "status": ent.get("status", 0),
                                    "detail": safe_text[:4500],
                                },
                            )
                            self._focus_home_tab()
                            try:
                                self.Activate()
                                self.BringToFront()
                            except Exception:
                                pass
                            _push_ui({"toast": "✨ AI 어시스턴트에서 쉬운 설명을 생성합니다"})
                    elif mtype == "open-f12":
                        self._open_builtin_devtools()
                    elif mtype == "toggle-topmost":
                        dlg.TopMost = not bool(dlg.TopMost)
                        _push_ui(
                            {
                                "topmost": bool(dlg.TopMost),
                                "toast": (
                                    "📌 인스펙터 창을 항상 위에 고정했습니다"
                                    if dlg.TopMost
                                    else "📌 인스펙터 항상 위 고정을 해제했습니다"
                                ),
                            }
                        )
                    elif mtype == "run-security-scan" and cur_tab:
                        if cur_tab.core:
                            try:
                                cur_tab.core.ExecuteScriptAsync(DOM_SECURITY_AUDIT_JS)
                            except Exception:
                                pass
                        _sync_requests(force=True)
                        _push_ui({"toast": "🛡 현재 페이지 DOM 및 트래픽 보안 스캔 완료"})
                    elif mtype == "export-security-md" and cur_tab:
                        summary = summarize_session_audit(
                            list(cur_tab.dev_requests),
                            list(cur_tab.dev_dom_findings),
                            page_url=cur_tab.url,
                        )
                        md = format_security_report_markdown(summary, cur_tab.url)
                        Clipboard.SetText(md)
                        _push_ui({"toast": "📋 보안 진단 리포트(Markdown)를 복사했습니다"})
                    elif mtype == "ai-security-fix" and cur_tab:
                        summary = summarize_session_audit(
                            list(cur_tab.dev_requests),
                            list(cur_tab.dev_dom_findings),
                            page_url=cur_tab.url,
                        )
                        md = format_security_report_markdown(summary, cur_tab.url)
                        self._dispatch_home_event(
                            "goodetc:browser-ai-security-fix",
                            {
                                "page_url": cur_tab.url,
                                "grade": summary.get("grade", "A"),
                                "score": summary.get("score", 100),
                                "report": md[:5000],
                            },
                        )
                        self._focus_home_tab()
                        try:
                            self.Activate()
                            self.BringToFront()
                        except Exception:
                            pass
                        _push_ui({"toast": "✨ AI 어시스턴트에서 보안 수정 가이드를 생성합니다"})
                    elif mtype in ("start-crawl", "start-auto-audit"):
                        _start_crawl_job(msg)
                    elif mtype in ("cancel-crawl", "cancel-auto-audit"):
                        crawl_state["cancelled"] = True
                        _push_ui({"toast": "⏹ 자동 분석 중지를 요청했습니다"})
                    elif mtype == "send-discovered-api":
                        t_url = str(msg.get("url") or "").strip()
                        t_method = str(msg.get("method") or "GET").upper()
                        q_params = msg.get("query_params") or {}
                        b_params = msg.get("body_params") or []
                        c_type = str(msg.get("content_type") or "")
                        if t_url:
                            if isinstance(q_params, dict) and q_params:
                                q_parts = []
                                for qk, qvals in q_params.items():
                                    val0 = qvals[0] if isinstance(qvals, list) and qvals else ""
                                    q_parts.append(f"{qk}={val0}")
                                sep = "&" if "?" in t_url else "?"
                                t_url = t_url + sep + "&".join(q_parts)
                            sample_body = ""
                            hdr_lines = ""
                            if b_params and t_method not in ("GET", "HEAD"):
                                if "x-www-form-urlencoded" in c_type.lower():
                                    hdr_lines = "Content-Type: application/x-www-form-urlencoded"
                                    sample_body = "&".join(f"{k}=" for k in b_params)
                                else:
                                    hdr_lines = "Content-Type: application/json"
                                    sample_body = json.dumps(
                                        {str(k): "" for k in b_params},
                                        ensure_ascii=False,
                                        indent=2,
                                    )
                            self._dispatch_home_event(
                                "goodetc:browser-send-api",
                                {
                                    "method": t_method,
                                    "url": t_url,
                                    "headers": hdr_lines,
                                    "body": sample_body,
                                },
                            )
                            self._focus_home_tab()
                            try:
                                self.Activate()
                                self.BringToFront()
                            except Exception:
                                pass
                            _push_ui({"toast": f"🚀 {t_method} 엔드포인트를 API 스튜디오로 전송했습니다"})
                    elif mtype in ("export-postman", "copy-multi-curl", "copy-api-md") and cur_tab:
                        id_set = set(str(x) for x in (msg.get("ids") or []))
                        selected = [r for r in cur_tab.dev_requests if str(r.get("request_id") or "") in id_set]
                        if not selected:
                            _push_ui({"toast": "선택된 요청이 없습니다"})
                            return
                        mask = bool(state["mask_sensitive"])
                        if mtype == "export-postman":
                            col = build_postman_collection_v21(
                                selected,
                                name=f"GoodETC_Scenario_{time.strftime('%Y%m%d_%H%M%S')}",
                                mask_sensitive=mask,
                            )
                            fname = f"goodetc_scenario_{time.strftime('%Y%m%d_%H%M%S')}.postman_collection.json"
                            out_path = self._get_download_dir() / fname
                            out_path.write_text(
                                json.dumps(col, ensure_ascii=False, indent=2), encoding="utf-8"
                            )
                            _push_ui({"toast": f"📦 Postman 폴더형 JSON 저장: {fname}"})
                        elif mtype == "copy-multi-curl":
                            Clipboard.SetText(build_multi_curl_script(selected, mask_sensitive=mask))
                            _push_ui({"toast": f"📋 {len(selected)}개 요청 멀티 cURL 복사 완료"})
                        elif mtype == "copy-api-md":
                            Clipboard.SetText(build_api_spec_markdown(selected, mask_sensitive=mask))
                            _push_ui({"toast": f"📝 {len(selected)}개 요청 API 명세 Markdown 복사 완료"})
                except Exception:
                    pass

            if self._env:
                init_task = wv.EnsureCoreWebView2Async(self._env)
                init_aw = init_task.GetAwaiter()

                def _on_wv_ready() -> None:
                    try:
                        init_aw.GetResult()
                        if not wv.CoreWebView2:
                            return
                        wv.CoreWebView2.Settings.AreDefaultContextMenusEnabled = True
                        wv.CoreWebView2.WebMessageReceived += _on_ui_msg
                        wv.CoreWebView2.NavigateToString(self._resolve_inspector_html())
                    except Exception:
                        pass

                init_aw.OnCompleted(System.Action(_on_wv_ready))

            poll_timer = WinTimer()
            poll_timer.Interval = 500
            poll_timer.Tick += lambda _s, _e: _sync_requests(force=False)
            poll_timer.Start()
            dlg.FormClosing += lambda _s, _e: (poll_timer.Stop(), wv.Dispose())
            self._register_aux_window(dlg)
            dlg.Show()

        def _open_monitor_wall(self, cols: int = 2, rows: int = 1) -> None:
            """Open a native multi-WebView2 Monitoring Wall (no iframes, no security-header bypass)."""
            if not self._env:
                self._show_toast("브라우저 엔진 초기화 후 다시 시도해 주세요.")
                return
            total = cols * rows
            saved_urls: list[str] = []
            try:
                p = self._prefs_path()
                if p.is_file():
                    data = json.loads(p.read_text(encoding="utf-8")) or {}
                    saved_urls = list(data.get(f"monitor_urls_{total}") or [])
            except Exception:
                saved_urls = []
            defaults = [
                self._custom_home_url or "https://www.google.com",
                home_url,
                "https://github.com",
                "https://www.naver.com",
            ]
            while len(saved_urls) < total:
                saved_urls.append(defaults[len(saved_urls) % len(defaults)])

            wall = Form()
            wall.Text = f"Good ETC 멀티 관제 보드 ({cols}×{rows} 독립 WebView2)"
            wall.Width = 1400
            wall.Height = 860
            wall.StartPosition = FormStartPosition.CenterScreen
            wall.BackColor = rgb("strip_bg", self._theme)
            try:
                if self.Icon is not None:
                    wall.Icon = self.Icon
            except Exception:
                pass
            _apply_windows_dark_titlebar(_hwnd_int(wall), self._theme == "dark")

            panes: list[dict[str, Any]] = []

            def _save_wall_urls() -> None:
                try:
                    p = self._prefs_path()
                    data = json.loads(p.read_text(encoding="utf-8")) if p.is_file() else {}
                    data[f"monitor_urls_{total}"] = [str(item["input"].Text or "") for item in panes]
                    p.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
                except Exception:
                    pass

            for idx in range(total):
                cell = Panel()
                cell.BackColor = rgb("nav_bg", self._theme)
                bar = Panel()
                bar.Dock = DockStyle.Top
                bar.Height = 32
                bar.BackColor = rgb("strip_bg", self._theme)

                txt_u = TextBox()
                txt_u.Location = Point(8, 5)
                txt_u.Height = 22
                txt_u.Font = self._font_small
                txt_u.BackColor = rgb("omni_bg", self._theme)
                txt_u.ForeColor = rgb("text", self._theme)
                txt_u.Text = saved_urls[idx]

                btn_go = Button()
                btn_go.Text = "이동"
                btn_go.Size = Size(48, 22)
                btn_go.Font = self._font_small
                btn_go.BackColor = rgb("accent", self._theme)
                btn_go.ForeColor = Color.FromArgb(11, 18, 34)
                btn_go.FlatStyle = getattr(System.Windows.Forms.FlatStyle, "Flat")

                btn_rel = Button()
                btn_rel.Text = "↻"
                btn_rel.Size = Size(28, 22)
                btn_rel.Font = self._font_small
                btn_rel.BackColor = rgb("tab_active", self._theme)
                btn_rel.ForeColor = rgb("text", self._theme)
                btn_rel.FlatStyle = getattr(System.Windows.Forms.FlatStyle, "Flat")

                bar.Controls.Add(txt_u)
                bar.Controls.Add(btn_go)
                bar.Controls.Add(btn_rel)

                wv_cell = WebView2()
                wv_cell.Dock = DockStyle.Fill
                cell.Controls.Add(wv_cell)
                cell.Controls.Add(bar)
                wall.Controls.Add(cell)

                item = {"cell": cell, "bar": bar, "input": txt_u, "go": btn_go, "rel": btn_rel, "wv": wv_cell}
                panes.append(item)

                def _nav(_it: dict[str, Any] = item) -> None:
                    u = normalize_navigation_input(str(_it["input"].Text or ""))
                    if u and _it["wv"].CoreWebView2:
                        _it["wv"].CoreWebView2.Navigate(u)
                        _save_wall_urls()

                btn_go.Click += lambda _s, _e, _fn=_nav: _fn()
                btn_rel.Click += lambda _s, _e, _w=wv_cell: (_w.CoreWebView2.Reload() if _w.CoreWebView2 else None)

                def _on_u_key(_s: Any, ev: Any, _fn=_nav) -> None:
                    if ev.KeyCode == Keys.Enter:
                        ev.SuppressKeyPress = True
                        _fn()

                txt_u.KeyDown += _on_u_key

                t_init = wv_cell.EnsureCoreWebView2Async(self._env)
                aw = t_init.GetAwaiter()

                def _on_ready(_aw: Any = aw, _w: Any = wv_cell, _u: str = saved_urls[idx]) -> None:
                    try:
                        _aw.GetResult()
                        if _w.CoreWebView2:
                            _w.CoreWebView2.Navigate(normalize_navigation_input(_u))
                    except Exception:
                        pass

                aw.OnCompleted(System.Action(_on_ready))

            def _layout_wall(_s: Any = None, _e: Any = None) -> None:
                cw = max(400, wall.ClientSize.Width)
                ch = max(300, wall.ClientSize.Height)
                gap = 4
                cell_w = (cw - gap * (cols + 1)) // cols
                cell_h = (ch - gap * (rows + 1)) // rows
                for idx, it in enumerate(panes):
                    r = idx // cols
                    c = idx % cols
                    it["cell"].Location = Point(gap + c * (cell_w + gap), gap + r * (cell_h + gap))
                    it["cell"].Size = Size(cell_w, cell_h)
                    bw = max(120, cell_w - 94)
                    it["input"].Size = Size(bw, 22)
                    it["go"].Location = Point(bw + 14, 5)
                    it["rel"].Location = Point(bw + 66, 5)

            wall.Resize += _layout_wall
            wall.FormClosing += lambda _s, _e: (_save_wall_urls(), [it["wv"].Dispose() for it in panes])
            _layout_wall()
            self._register_aux_window(wall)
            wall.Show()

        def _resolve_media_studio_html(self) -> str:
            candidates = []
            meipass = getattr(sys, "_MEIPASS", None)
            if meipass:
                candidates.append(Path(meipass) / "pylauncher" / "assets" / "media_studio.html")
            candidates.append(Path(__file__).resolve().parent / "assets" / "media_studio.html")
            for path in candidates:
                if path.is_file():
                    return path.read_text(encoding="utf-8")
            return "<html><body style='background:#0b1222;color:#f1f5f9;font-family:sans-serif;padding:24px'>media_studio.html not found</body></html>"

        def _download_context_video(
            self, tab: BrowserTab, target_src: str = "", target_link: str = ""
        ) -> None:
            """Generic right-click video handler: detects the exact <video> under cursor and opens Media Studio for it."""
            if not tab or tab.pinned or not tab.core:
                self._open_media_downloader()
                return

            def _launch_with_meta(meta: Optional[dict[str, Any]]) -> None:
                direct_u = str((meta or {}).get("directUrl") or target_src or "").strip()
                post_u = str((meta or {}).get("postUrl") or "").strip()
                title = str((meta or {}).get("title") or "").strip()
                poster = str((meta or {}).get("poster") or "").strip()
                dur = str((meta or {}).get("duration") or "").strip()
                if direct_u and extract_media_kind(direct_u):
                    self._record_media_item(
                        tab,
                        direct_u,
                        extract_media_kind(direct_u),
                        title=title,
                        poster=poster,
                        duration=dur,
                        playing=True,
                    )
                chosen_url = post_u
                if not chosen_url and target_link and re.search(
                    r"/(reel|reels|p|watch|shorts|status|video|videos|tv)\b",
                    target_link,
                    re.IGNORECASE,
                ):
                    chosen_url = target_link
                self._open_media_downloader(
                    override_url=chosen_url,
                    override_title=title,
                )

            try:
                task = tab.core.ExecuteScriptAsync(FIND_TARGET_VIDEO_JS)
                awaiter = task.GetAwaiter()

                def _on_done() -> None:
                    meta_obj = None
                    try:
                        raw = str(awaiter.GetResult() or "")
                        parsed = json.loads(raw) if raw else None
                        if isinstance(parsed, dict):
                            meta_obj = parsed
                    except Exception:
                        meta_obj = None
                    try:
                        self.BeginInvoke(System.Action(lambda: _launch_with_meta(meta_obj)))
                    except Exception:
                        pass

                awaiter.OnCompleted(System.Action(_on_done))
            except Exception:
                _launch_with_meta(None)

        def _open_media_downloader(
            self, override_url: str = "", override_title: str = ""
        ) -> None:
            tab = self._active_tab()
            if not tab or tab.pinned:
                self._show_toast("웹 페이지 탭에서 영상 스튜디오를 실행해 주세요.")
                return
            if not self._env:
                self._show_toast("브라우저 엔진 초기화 후 다시 시도해 주세요.")
                return

            dlg = Form()
            dlg.Text = "Good ETC 미디어 스튜디오 (PIP · 배속 · 자동 영상 추출)"
            dlg.Width = 700
            dlg.Height = 560
            dlg.StartPosition = FormStartPosition.CenterParent
            dlg.BackColor = rgb("nav_bg", self._theme)
            dlg.ForeColor = rgb("text", self._theme)
            try:
                if self.Icon is not None:
                    dlg.Icon = self.Icon
            except Exception:
                pass
            _apply_windows_dark_titlebar(_hwnd_int(dlg), self._theme == "dark")

            wv = WebView2()
            wv.Dock = DockStyle.Fill
            dlg.Controls.Add(wv)

            state: dict[str, Any] = {
                "ready": False,
                "busy": False,
                "scanning": False,
                "last_url": "",
                "last_direct_count": -1,
                "ytdlp_item": None,
                "direct_items": list(tab.media_items),
                "feed_items": [],
                "override_url": str(override_url or "").strip(),
                "override_title": str(override_title or "").strip(),
            }

            def _push_ui(payload: dict[str, Any]) -> None:
                def _apply() -> None:
                    try:
                        if not state["ready"] or dlg.IsDisposed or not wv.CoreWebView2:
                            return
                        js = f"window.__mediaStudioUpdate && window.__mediaStudioUpdate({json.dumps(payload, ensure_ascii=False)});"
                        wv.CoreWebView2.ExecuteScriptAsync(js)
                    except Exception:
                        pass

                try:
                    if not dlg.IsDisposed and dlg.IsHandleCreated:
                        dlg.BeginInvoke(System.Action(_apply))
                except Exception:
                    pass

            def _set_status(msg: str, *, kind: str = "", progress: Any = None) -> None:
                payload: dict[str, Any] = {"status": msg, "statusKind": kind}
                if progress is not None:
                    payload["progress"] = progress
                _push_ui(payload)

            def _export_tab_cookies_async(target_url: str) -> Optional[Path]:
                """Export current WebView2 tab cookies to a temporary Netscape file (skipped in Incognito)."""
                if tab.incognito or not tab.core:
                    return None
                done_ev = threading.Event()
                collected: list[dict[str, Any]] = []

                def _fetch_on_ui() -> None:
                    try:
                        cm = getattr(tab.core, "CookieManager", None)
                        if cm is None:
                            done_ev.set()
                            return
                        task = cm.GetCookiesAsync(target_url)
                        awaiter = task.GetAwaiter()

                        def _on_cookies_ready() -> None:
                            try:
                                raw_list = awaiter.GetResult()
                                if raw_list is not None:
                                    for ck in raw_list:
                                        try:
                                            exp_val = 0
                                            exp_obj = getattr(ck, "Expires", None)
                                            if exp_obj is not None:
                                                try:
                                                    from System import DateTimeOffset  # type: ignore

                                                    exp_val = int(DateTimeOffset(exp_obj).ToUnixTimeSeconds())
                                                except Exception:
                                                    exp_val = 0
                                            collected.append(
                                                {
                                                    "domain": str(getattr(ck, "Domain", "") or ""),
                                                    "path": str(getattr(ck, "Path", "/") or "/"),
                                                    "secure": bool(getattr(ck, "IsSecure", False)),
                                                    "expires": max(0, exp_val),
                                                    "name": str(getattr(ck, "Name", "") or ""),
                                                    "value": str(getattr(ck, "Value", "") or ""),
                                                }
                                            )
                                        except Exception:
                                            pass
                            except Exception:
                                pass
                            finally:
                                done_ev.set()

                        awaiter.OnCompleted(System.Action(_on_cookies_ready))
                    except Exception:
                        done_ev.set()

                try:
                    if not dlg.IsDisposed and dlg.IsHandleCreated:
                        dlg.BeginInvoke(System.Action(_fetch_on_ui))
                        done_ev.wait(timeout=3.0)
                except Exception:
                    return None

                if not collected:
                    return None
                try:
                    import tempfile

                    fd, tmp_name = tempfile.mkstemp(prefix="goodetc_cookies_", suffix=".txt")
                    os.close(fd)
                    cookie_path = Path(tmp_name)
                    cookie_path.write_text(format_netscape_cookies(collected), encoding="utf-8")
                    return cookie_path
                except Exception:
                    return None

            def _scan_all() -> None:
                if state["scanning"]:
                    return
                page_url = state["override_url"] or (tab.url or "")
                page_title = state["override_title"] or tab.title or "현재 웹 페이지"
                state["scanning"] = True
                state["last_url"] = tab.url or ""
                state["direct_items"] = list(tab.media_items)
                state["last_direct_count"] = len(state["direct_items"])
                _push_ui(
                    {
                        "theme": self._theme,
                        "pageTitle": page_title,
                        "pageUrl": page_url,
                        "dlDir": str(self._get_download_dir()),
                        "scanning": True,
                        "directItems": state["direct_items"],
                        "feedItems": state["feed_items"],
                        "status": "현재 페이지의 영상을 자동으로 분석하고 있습니다...",
                        "statusKind": "",
                        "progress": -1,
                    }
                )

                # 1. DOM media scan (direct mp4/m3u8/audio + visible feed video cards with thumbnails)
                dom_done_ev = threading.Event()
                if tab.core:
                    try:
                        task = tab.core.ExecuteScriptAsync(DOM_MEDIA_SCAN_JS)
                        awaiter = task.GetAwaiter()

                        def _on_dom_done() -> None:
                            try:
                                raw_res = str(awaiter.GetResult() or "")
                                parsed = json.loads(raw_res) if raw_res else {}
                                direct_list = (
                                    parsed.get("direct", [])
                                    if isinstance(parsed, dict)
                                    else (parsed if isinstance(parsed, list) else [])
                                )
                                feed_list = (
                                    parsed.get("feedVideos", [])
                                    if isinstance(parsed, dict)
                                    else []
                                )
                                for entry in direct_list:
                                    if isinstance(entry, dict) and entry.get("url"):
                                        u = str(entry["url"])
                                        k = extract_media_kind(u) or str(entry.get("kind") or "VIDEO")
                                        self._record_media_item(
                                            tab,
                                            u,
                                            k,
                                            title=str(entry.get("title") or ""),
                                            poster=str(entry.get("poster") or ""),
                                            duration=str(entry.get("duration") or ""),
                                            playing=bool(entry.get("playing", False)),
                                        )
                                if isinstance(feed_list, list):
                                    state["feed_items"] = [
                                        it for it in feed_list if isinstance(it, dict) and it.get("url")
                                    ]
                            except Exception:
                                pass
                            finally:
                                state["direct_items"] = list(tab.media_items)
                                _push_ui(
                                    {
                                        "directItems": state["direct_items"],
                                        "feedItems": state["feed_items"],
                                    }
                                )
                                dom_done_ev.set()

                        awaiter.OnCompleted(System.Action(_on_dom_done))
                    except Exception:
                        dom_done_ev.set()
                else:
                    dom_done_ev.set()

                # 2. Background yt-dlp metadata auto-probe (YouTube / SNS / embedded players)
                def _probe_worker() -> None:
                    import subprocess

                    dom_done_ev.wait(timeout=2.0)
                    cookie_file: Optional[Path] = None
                    found_item: Optional[dict[str, Any]] = None
                    last_probe_err = ""
                    probe_url = page_url
                    # If on an SNS feed root (e.g. instagram.com/ or /reels/), auto-pick the currently playing/top visible post URL
                    if state["feed_items"] and not state["override_url"]:
                        p_path = (urlparse(probe_url).path or "/").rstrip("/")
                        if p_path in ("", "/reels", "/explore", "/home"):
                            probe_url = str(state["feed_items"][0].get("url") or probe_url)
                            state["override_url"] = probe_url
                    try:
                        if probe_url.startswith(("http://", "https://")):
                            ytdlp_bin = ensure_ytdlp_binary(
                                on_status=lambda m: _set_status(m)
                            )
                            cookie_file = _export_tab_cookies_async(probe_url)
                            js_rt = detect_js_runtime()
                            ffmpeg_ok = bool(find_ffmpeg_binary())

                            def _probe_once(fallback: bool) -> Optional[dict[str, Any]]:
                                nonlocal last_probe_err
                                cmd = [
                                    str(ytdlp_bin),
                                    "--dump-single-json",
                                    "--no-playlist",
                                    "--no-warnings",
                                    "--skip-download",
                                    "--user-agent",
                                    BROWSER_UA,
                                    "--referer",
                                    probe_url,
                                ]
                                if cookie_file:
                                    cmd.extend(["--cookies", str(cookie_file)])
                                if js_rt:
                                    cmd.extend(["--js-runtimes", js_rt])
                                if fallback:
                                    cmd.append("--no-check-certificates")
                                    host = _extract_host(probe_url)
                                    if host in YOUTUBE_HOSTS or host.endswith(".youtube.com") or host == "youtu.be":
                                        cmd.extend(["--extractor-args", "youtube:player_client=android,web"])
                                cmd.append(probe_url)
                                res = subprocess.run(
                                    cmd,
                                    capture_output=True,
                                    text=True,
                                    encoding="utf-8",
                                    errors="replace",
                                    timeout=25,
                                    creationflags=0x08000000 if os.name == "nt" else 0,
                                )
                                if res.returncode == 0 and res.stdout.strip():
                                    for ln in reversed(res.stdout.splitlines()):
                                        ln = ln.strip()
                                        if ln.startswith("{") and ln.endswith("}"):
                                            data = json.loads(ln)
                                            meta = parse_ytdlp_metadata(data, ffmpeg_available=ffmpeg_ok)
                                            if meta:
                                                return meta
                                elif res.stderr.strip():
                                    err_lines = [l.strip() for l in res.stderr.splitlines() if l.strip()]
                                    last_probe_err = summarize_ytdlp_error(err_lines, res.returncode)
                                    _append_launcher_log(
                                        f"yt-dlp probe failed ({probe_url}): {' | '.join(err_lines[-3:])}",
                                        error=True,
                                    )
                                return None

                            found_item = _probe_once(False)
                            if not found_item:
                                found_item = _probe_once(True)
                    except Exception as exc:
                        last_probe_err = str(exc)
                        _append_launcher_log(f"yt-dlp auto-probe error: {exc}", error=True)
                    finally:
                        if cookie_file:
                            with contextlib.suppress(Exception):
                                cookie_file.unlink(missing_ok=True)
                        state["ytdlp_item"] = found_item
                        state["direct_items"] = list(tab.media_items)
                        state["scanning"] = False
                        total = (1 if found_item else 0) + len(state["feed_items"]) + len(state["direct_items"])
                        if total > 0:
                            status_msg = f"총 {total}개의 영상을 감지했습니다. 원하는 영상을 선택해 다운로드하세요."
                            status_kind = "ok"
                        elif last_probe_err:
                            status_msg = f"자동 추출 실패: {last_probe_err} (영상 위에서 우클릭 → '🎬 이 영상 다운로드'를 사용해 보세요)"
                            status_kind = "error"
                        else:
                            status_msg = "감지된 영상이 없습니다. 영상을 재생하거나 영상 위에서 우클릭 → '🎬 이 영상 다운로드'를 눌러보세요."
                            status_kind = ""
                        _push_ui(
                            {
                                "scanning": False,
                                "pageUrl": probe_url,
                                "ytdlpItem": found_item,
                                "feedItems": state["feed_items"],
                                "directItems": state["direct_items"],
                                "status": status_msg,
                                "statusKind": status_kind,
                            }
                        )

                threading.Thread(target=_probe_worker, daemon=True).start()

            def _download_direct(index: int) -> None:
                if state["busy"] or index < 0 or index >= len(state["direct_items"]):
                    return
                item = state["direct_items"][index]
                state["busy"] = True
                _push_ui({"busy": True, "progress": 5, "status": "직접 미디어 다운로드 시작...", "statusKind": ""})
                dl_dir = self._get_download_dir()
                fname = suggest_media_filename(item["url"], tab.title, item["kind"])
                dest = dl_dir / fname

                def _worker() -> None:
                    try:
                        def _on_st(msg: str) -> None:
                            m = re.search(r"(\d+)%", msg)
                            pct = int(m.group(1)) if m else None
                            _set_status(msg, progress=pct)

                        if item["kind"] in ("HLS", "DASH"):
                            # Prefer yt-dlp + embedded ffmpeg so HLS/DASH converts cleanly into a playable MP4
                            saved = None
                            cookie_file: Optional[Path] = None
                            try:
                                import subprocess

                                ytdlp_bin = ensure_ytdlp_binary(on_status=_on_st)
                                ffmpeg_path = find_ffmpeg_binary()
                                ref_url = item.get("referer") or tab.url or ""
                                cookie_file = _export_tab_cookies_async(ref_url or item["url"])
                                out_tpl = str(dl_dir / f"{dest.stem}.%(ext)s")
                                cmd = [
                                    str(ytdlp_bin),
                                    "--newline",
                                    "--no-playlist",
                                    "--no-check-certificates",
                                    "--user-agent",
                                    BROWSER_UA,
                                    "-o",
                                    out_tpl,
                                ]
                                if ref_url:
                                    cmd.extend(["--referer", ref_url])
                                if cookie_file:
                                    cmd.extend(["--cookies", str(cookie_file)])
                                if ffmpeg_path:
                                    cmd.extend(
                                        [
                                            "--ffmpeg-location",
                                            str(ffmpeg_path.parent),
                                            "--merge-output-format",
                                            "mp4",
                                            "--remux-video",
                                            "mp4",
                                        ]
                                    )
                                cmd.append(item["url"])
                                _set_status("HLS/DASH 스트림을 MP4로 변환 다운로드 중...", progress=10)
                                proc = subprocess.Popen(
                                    cmd,
                                    stdout=subprocess.PIPE,
                                    stderr=subprocess.STDOUT,
                                    text=True,
                                    encoding="utf-8",
                                    errors="replace",
                                    creationflags=0x08000000 if os.name == "nt" else 0,
                                )
                                if proc.stdout:
                                    for ln in proc.stdout:
                                        clean = ln.strip()
                                        prog = parse_ytdlp_progress(clean)
                                        if prog:
                                            _set_status(prog["text"], progress=prog["percent"])
                                if proc.wait() == 0:
                                    mp4_cand = dl_dir / f"{dest.stem}.mp4"
                                    saved = mp4_cand if mp4_cand.is_file() else dest
                            except Exception:
                                saved = None
                            finally:
                                if cookie_file:
                                    with contextlib.suppress(Exception):
                                        cookie_file.unlink(missing_ok=True)
                            if saved is None:
                                if item["kind"] == "HLS":
                                    saved = download_hls_media(
                                        item["url"],
                                        dest,
                                        referer=item.get("referer") or tab.url or "",
                                        on_status=_on_st,
                                    )
                                else:
                                    saved = download_direct_media(
                                        item["url"],
                                        dest,
                                        referer=item.get("referer") or tab.url or "",
                                        on_status=_on_st,
                                    )
                        else:
                            saved = download_direct_media(
                                item["url"],
                                dest,
                                referer=item.get("referer") or tab.url or "",
                                on_status=_on_st,
                            )
                        _set_status(f"완료! 저장 위치: {saved.name}", kind="ok", progress=100)
                        self.BeginInvoke(
                            System.Action(
                                lambda: self._show_toast(f"🎬 영상 저장 완료: {saved.name}", 3.5)
                            )
                        )
                    except Exception as exc:
                        _set_status(f"다운로드 실패: {exc}", kind="error", progress=-1)
                    finally:
                        state["busy"] = False
                        _push_ui({"busy": False})

                threading.Thread(target=_worker, daemon=True).start()

            def _download_ytdlp(
                format_spec: str = "",
                audio_only: bool = False,
                label: str = "",
                target_url: str = "",
            ) -> None:
                if state["busy"]:
                    return
                page_url = str(target_url or state["override_url"] or tab.url or "").strip()
                if not page_url.startswith(("http://", "https://")):
                    _set_status("유효한 웹 페이지 주소가 아닙니다.", kind="error")
                    return
                state["busy"] = True
                dl_dir = self._get_download_dir()
                _push_ui(
                    {
                        "busy": True,
                        "progress": 5,
                        "status": f"다운로드 준비 중... ({label or '최고 화질'})",
                        "statusKind": "",
                    }
                )

                def _run_ytdlp_once(cmd: list[str]) -> tuple[int, list[str]]:
                    import subprocess

                    proc = subprocess.Popen(
                        cmd,
                        stdout=subprocess.PIPE,
                        stderr=subprocess.STDOUT,
                        text=True,
                        encoding="utf-8",
                        errors="replace",
                        creationflags=0x08000000 if os.name == "nt" else 0,
                    )
                    lines: list[str] = []
                    if proc.stdout:
                        for line in proc.stdout:
                            clean = line.strip()
                            if clean:
                                lines.append(clean)
                                prog = parse_ytdlp_progress(clean)
                                if prog:
                                    _set_status(prog["text"], progress=prog["percent"])
                                elif "[info]" in clean or "[Merger]" in clean:
                                    _set_status(clean[:95])
                    return proc.wait(), lines

                def _worker() -> None:
                    import shutil

                    cookie_file: Optional[Path] = None
                    try:
                        ytdlp_bin = ensure_ytdlp_binary(on_status=lambda m: _set_status(m))
                        cookie_file = _export_tab_cookies_async(page_url)
                        ffmpeg_path = find_ffmpeg_binary()
                        js_rt = detect_js_runtime()
                        out_tpl = str(dl_dir / "%(title).60s_%(id)s.%(ext)s")

                        _set_status(f"영상 추출 및 다운로드 중... ({label or '최고 화질'})")
                        cmd1 = build_ytdlp_command(
                            ytdlp_bin,
                            page_url,
                            out_tpl,
                            ffmpeg_path=ffmpeg_path,
                            js_runtime=js_rt,
                            cookies_file=cookie_file,
                            referer=page_url,
                            fallback_mode=False,
                            format_spec=format_spec or None,
                            audio_only=audio_only,
                        )
                        rc, lines = _run_ytdlp_once(cmd1)
                        if rc != 0:
                            _append_launcher_log(
                                f"yt-dlp 1st attempt failed (rc={rc}): {' | '.join(lines[-4:])}",
                                error=True,
                            )
                            _set_status("호환 모드로 자동 재시도 중... (yt-dlp)")
                            cmd2 = build_ytdlp_command(
                                ytdlp_bin,
                                page_url,
                                out_tpl,
                                ffmpeg_path=ffmpeg_path,
                                js_runtime=js_rt,
                                cookies_file=cookie_file,
                                referer=page_url,
                                fallback_mode=True,
                                audio_only=audio_only,
                            )
                            rc, lines = _run_ytdlp_once(cmd2)

                        if rc == 0:
                            _set_status(f"다운로드 완료! 저장 폴더: {dl_dir}", kind="ok", progress=100)
                            self.BeginInvoke(
                                System.Action(
                                    lambda: self._show_toast("🎬 페이지 영상 다운로드 완료!", 3.5)
                                )
                            )
                        else:
                            _append_launcher_log(
                                f"yt-dlp failed for {page_url} (rc={rc}):\n" + "\n".join(lines[-12:]),
                                error=True,
                            )
                            summary = summarize_ytdlp_error(lines, rc)
                            _set_status(f"추출 실패: {summary}", kind="error", progress=-1)
                    except Exception as exc:
                        _append_launcher_log(
                            f"yt-dlp exception for {page_url}: {exc}\n{traceback.format_exc()}",
                            error=True,
                        )
                        _set_status(f"yt-dlp 오류: {exc}", kind="error", progress=-1)
                    finally:
                        if cookie_file:
                            with contextlib.suppress(Exception):
                                cookie_file.unlink(missing_ok=True)
                        state["busy"] = False
                        _push_ui({"busy": False})

                threading.Thread(target=_worker, daemon=True).start()

            def _on_media_ui_msg(_s: Any, ev: Any) -> None:
                try:
                    msg = json.loads(str(ev.TryGetWebMessageAsString() or "{}"))
                    mtype = str(msg.get("type") or "")
                    if mtype == "ready":
                        state["ready"] = True
                        _scan_all()
                    elif mtype == "rescan":
                        _scan_all()
                    elif mtype == "pip" and tab.core:
                        tab.core.ExecuteScriptAsync(
                            "(() => { const v = document.querySelector('video'); "
                            "if (!v) return; if (document.pictureInPictureElement) document.exitPictureInPicture(); "
                            "else if (v.requestPictureInPicture) v.requestPictureInPicture(); })()"
                        )
                        self._show_toast("📺 영상 PIP 모드 전환")
                    elif mtype == "speed" and tab.core:
                        try:
                            rate = max(0.25, min(4.0, float(msg.get("rate") or 1.0)))
                        except Exception:
                            rate = 1.0
                        tab.core.ExecuteScriptAsync(
                            f"document.querySelectorAll('video,audio').forEach(m => {{ m.playbackRate = {rate}; }});"
                        )
                        self._show_toast(f"🎬 영상 재생 배속 {rate}x 적용")
                    elif mtype == "download-ytdlp":
                        _download_ytdlp(
                            format_spec=str(msg.get("format_spec") or ""),
                            audio_only=bool(msg.get("audio_only", False)),
                            label=str(msg.get("label") or ""),
                        )
                    elif mtype == "download-feed-ytdlp":
                        _download_ytdlp(
                            format_spec="",
                            audio_only=False,
                            label=str(msg.get("title") or "선택 영상"),
                            target_url=str(msg.get("url") or ""),
                        )
                    elif mtype == "download-direct":
                        _download_direct(int(msg.get("index", -1)))
                    elif mtype == "copy-url":
                        idx = int(msg.get("index", -1))
                        if 0 <= idx < len(state["direct_items"]):
                            target_u = str(state["direct_items"][idx].get("url") or "")
                        else:
                            target_u = tab.url or ""
                        if target_u:
                            Clipboard.SetText(target_u)
                            _set_status("URL을 클립보드에 복사했습니다.", kind="ok")
                    elif mtype == "open-folder":
                        os.startfile(str(self._get_download_dir()))
                except Exception:
                    pass

            init_task = wv.EnsureCoreWebView2Async(self._env)
            init_aw = init_task.GetAwaiter()

            def _on_wv_ready() -> None:
                try:
                    init_aw.GetResult()
                    if not wv.CoreWebView2:
                        return
                    wv.CoreWebView2.Settings.AreDefaultContextMenusEnabled = False
                    wv.CoreWebView2.WebMessageReceived += _on_media_ui_msg
                    wv.CoreWebView2.NavigateToString(self._resolve_media_studio_html())
                except Exception:
                    pass

            def _auto_sync_tick(_s: Any = None, _e: Any = None) -> None:
                try:
                    if not state["ready"] or dlg.IsDisposed:
                        return
                    cur_url = tab.url or ""
                    cur_direct = list(tab.media_items)
                    # If user navigated to another video/page, auto-rescan
                    if cur_url and cur_url != state["last_url"] and not state["scanning"] and not state["busy"]:
                        state["ytdlp_item"] = None
                        _scan_all()
                        return
                    # If new direct media stream appeared while playing, update immediately
                    if len(cur_direct) != state["last_direct_count"]:
                        state["direct_items"] = cur_direct
                        state["last_direct_count"] = len(cur_direct)
                        _push_ui({"directItems": cur_direct})
                except Exception:
                    pass

            sync_timer = WinTimer()
            sync_timer.Interval = 2500
            sync_timer.Tick += _auto_sync_tick
            sync_timer.Start()

            init_aw.OnCompleted(System.Action(_on_wv_ready))
            dlg.FormClosing += lambda _s, _e: (sync_timer.Stop(), wv.Dispose())
            self._register_aux_window(dlg)
            dlg.Show()

        def _open_downloads(self) -> None:
            dl_dir = self._get_download_dir()
            menu = ContextMenuStrip()

            def _show_list(_s: Any, _e: Any) -> None:
                t = self._active_tab()
                if t and t.core and hasattr(t.core, "OpenDefaultDownloadDialog"):
                    try:
                        t.core.OpenDefaultDownloadDialog()
                        return
                    except Exception:
                        pass
                try:
                    os.startfile(str(dl_dir))
                except Exception:
                    pass

            def _open_folder(_s: Any, _e: Any) -> None:
                try:
                    os.startfile(str(self._get_download_dir()))
                except Exception:
                    pass

            def _change_dir(_s: Any, _e: Any) -> None:
                fbd = FolderBrowserDialog()
                fbd.Description = "다운로드 파일을 저장할 폴더를 선택하세요."
                fbd.SelectedPath = str(self._get_download_dir())
                if fbd.ShowDialog(self) == DialogResult.OK and fbd.SelectedPath:
                    chosen = Path(str(fbd.SelectedPath))
                    self._set_download_dir(chosen)
                    self._show_toast(f"다운로드 경로 변경: {chosen}")

            def _reset_dir(_s: Any, _e: Any) -> None:
                default_dl = _default_downloads_dir()
                self._set_download_dir(default_dl)
                self._show_toast(f"기본 다운로드 경로 복원: {default_dl}")

            mi_list = ToolStripMenuItem("다운로드 목록 보기")
            mi_list.Click += _show_list
            mi_open = ToolStripMenuItem(f"저장 폴더 열기 ({dl_dir.name})")
            mi_open.Click += _open_folder
            mi_change = ToolStripMenuItem("다운로드 저장 경로 변경...")
            mi_change.Click += _change_dir
            mi_reset = ToolStripMenuItem("기본 경로(Downloads)로 초기화")
            mi_reset.Click += _reset_dir

            menu.Items.Add(mi_list)
            menu.Items.Add(mi_open)
            menu.Items.Add(ToolStripSeparator())
            menu.Items.Add(mi_change)
            menu.Items.Add(mi_reset)
            menu.Show(self._btn_dl, Point(0, self._btn_dl.Height))

        def _add_current_to_favorites(self) -> None:
            tab = self._active_tab()
            if not tab or tab.pinned or not tab.url or tab.url == "about:blank":
                return
            if self._is_url_bookmarked(tab.url):
                target = self._norm_fav_url(tab.url)
                matched = next(
                    (b for b in self._bookmarks if self._norm_fav_url(b.get("url", "")) == target),
                    None,
                )
                if matched:
                    self._delete_bookmark(matched)
                    self._sync_nav_buttons()
                return
            title = tab.title or _extract_host(tab.url) or tab.url
            self._bookmarks.append({"title": title, "url": tab.url})
            self._save_cached_bookmarks(self._bookmarks)
            self._bookmarks_bar.Invalidate()
            self._dispatch_home_event(
                "goodetc:browser-add-favorite",
                {"title": title, "url": tab.url},
            )
            self._sync_nav_buttons()
            self._show_toast(f"★ 즐겨찾기 추가: {title[:24]}")

        def _focus_omnibox(self) -> None:
            self._omni_input.Focus()
            self._omni_input.SelectAll()

        # ---- Omnibox & Tab Strip Mouse/Keyboard Events ----
        def _on_omni_focus(self, _s: Any, _e: Any) -> None:
            self._omni_focused = True
            self._omni_just_focused = True
            self._omni_input.SelectAll()
            self._omni_box.Invalidate()

        def _on_omni_mouseup(self, _s: Any, _e: Any) -> None:
            if self._omni_just_focused:
                self._omni_just_focused = False
                self._omni_input.SelectAll()

        def _on_omni_blur(self, _s: Any, _e: Any) -> None:
            self._omni_focused = False
            self._omni_just_focused = False
            self._omni_box.Invalidate()

        def _on_omni_keydown(self, _s: Any, e: Any) -> None:
            if e.KeyCode == Keys.Enter:
                e.SuppressKeyPress = True
                raw = str(self._omni_input.Text or "").strip()
                if raw in {"good-etc://home", "home"}:
                    self._focus_home_tab()
                    return
                url = normalize_navigation_input(raw)
                tab = self._active_tab()
                if not tab or tab.pinned:
                    self._create_tab(url, title=_extract_host(url) or "새 탭", activate=True)
                elif tab.core:
                    tab.url = url
                    tab.core.Navigate(url)
                    tab.webview.Focus()
            elif e.KeyCode == Keys.Escape:
                e.SuppressKeyPress = True
                self._sync_omnibox()
                tab = self._active_tab()
                if tab and tab.webview:
                    tab.webview.Focus()

        def _hit_test_tab(self, x: int, y: int) -> tuple[int, bool]:
            for t in self._tabs:
                if t.rect_x <= x <= t.rect_x + t.rect_w - 4:
                    in_close = (
                        not t.pinned
                        and t.close_x >= 0
                        and t.close_x <= x <= t.close_x + 16
                        and 10 <= y <= 28
                    )
                    return t.tab_id, in_close
            return -1, False

        def _on_tab_mouse_move(self, _s: Any, e: Any) -> None:
            tid, in_close = self._hit_test_tab(e.X, e.Y)
            in_add = self._add_btn_rect.Contains(e.X, e.Y)
            changed = (
                tid != self._hover_tab_id
                or (tid if in_close else -1) != self._hover_close_id
                or in_add != self._hover_add_btn
            )
            if changed:
                self._hover_tab_id = tid
                self._hover_close_id = tid if in_close else -1
                self._hover_add_btn = in_add
                self._tab_strip.Cursor = (
                    Cursors.Hand if (tid != -1 or in_add) else Cursors.Default
                )
                self._tab_strip.Invalidate()

        def _on_tab_mouse_leave(self, _s: Any, _e: Any) -> None:
            self._hover_tab_id = -1
            self._hover_close_id = -1
            self._hover_add_btn = False
            self._tab_strip.Invalidate()

        def _on_tab_mouse_down(self, _s: Any, e: Any) -> None:
            if self._add_btn_rect.Contains(e.X, e.Y) and e.Button == MouseButtons.Left:
                self._create_tab("https://www.google.com", title="새 탭", activate=True)
                self._focus_omnibox()
                return

            tid, in_close = self._hit_test_tab(e.X, e.Y)
            if tid == -1:
                return
            if e.Button == MouseButtons.Left:
                if in_close:
                    self._close_tab(tid)
                else:
                    self._activate_tab(tid)
            elif e.Button == MouseButtons.Middle:
                self._close_tab(tid)
            elif e.Button == MouseButtons.Right:
                tab = self._find_tab(tid)
                if not tab:
                    return
                self._ctx_tab_id = tid
                self._mi_sleep.Enabled = (not tab.pinned) and (tid != self._active_tab_id)
                self._mi_close.Enabled = not tab.pinned
                self._mi_dup.Enabled = not tab.pinned
                self._tab_ctx_menu.Show(self._tab_strip, Point(e.X, e.Y))

        def _on_key_down(self, _s: Any, e: Any) -> None:
            if e.Control and e.Shift and e.KeyCode == Keys.N:
                e.SuppressKeyPress = True
                self._open_incognito_tab()
            elif e.KeyCode == Keys.F12 or (e.Control and e.Shift and e.KeyCode == Keys.I):
                e.SuppressKeyPress = True
                self._open_builtin_devtools()
            elif e.Control and e.Shift and e.KeyCode == Keys.D:
                e.SuppressKeyPress = True
                self._open_dev_inspector()
            elif e.Control and e.Shift and e.KeyCode == Keys.P:
                e.SuppressKeyPress = True
                self._toggle_always_on_top()
            elif e.Control and e.KeyCode == Keys.D0:
                e.SuppressKeyPress = True
                self._set_global_zoom(1.0)
            elif e.Control and e.Shift and e.KeyCode == Keys.B:
                e.SuppressKeyPress = True
                self._bookmarks_bar.Visible = not self._bookmarks_bar.Visible
                self._show_toast(
                    "즐겨찾기 바 표시" if self._bookmarks_bar.Visible else "즐겨찾기 바 숨김 (Ctrl+Shift+B)"
                )
            elif e.Control and e.Shift and e.KeyCode == Keys.T:
                e.SuppressKeyPress = True
                if self._closed_urls:
                    url = self._closed_urls.pop()
                    self._create_tab(url, title=_extract_host(url) or "새 탭", activate=True)
            elif e.Control and e.KeyCode == Keys.T:
                e.SuppressKeyPress = True
                self._create_tab("https://www.google.com", title="새 탭", activate=True)
                self._focus_omnibox()
            elif e.Control and e.KeyCode == Keys.W:
                e.SuppressKeyPress = True
                if self._active_tab_id != -1:
                    self._close_tab(self._active_tab_id)
            elif e.Control and e.KeyCode == Keys.L:
                e.SuppressKeyPress = True
                self._focus_omnibox()
            elif (e.Control and e.KeyCode == Keys.R) or e.KeyCode == Keys.F5:
                e.SuppressKeyPress = True
                self._reload_or_stop()
            elif e.Control and e.KeyCode == Keys.Tab and len(self._tabs) > 1:
                e.SuppressKeyPress = True
                idx = next(
                    (i for i, t in enumerate(self._tabs) if t.tab_id == self._active_tab_id),
                    0,
                )
                delta = -1 if e.Shift else 1
                nxt = self._tabs[(idx + delta) % len(self._tabs)]
                self._activate_tab(nxt.tab_id)
            elif e.Alt and e.KeyCode == Keys.Left:
                e.SuppressKeyPress = True
                self._go_back()
            elif e.Alt and e.KeyCode == Keys.Right:
                e.SuppressKeyPress = True
                self._go_forward()
            elif e.Alt and e.KeyCode == Keys.D:
                e.SuppressKeyPress = True
                self._focus_omnibox()
            elif e.Control and Keys.D1 <= e.KeyCode <= Keys.D9:
                idx = int(e.KeyCode) - int(Keys.D1)
                if 0 <= idx < len(self._tabs):
                    e.SuppressKeyPress = True
                    self._activate_tab(self._tabs[idx].tab_id)

        # ---- Periodic Timers ----
        def _on_sleep_tick(self, _s: Any, _e: Any) -> None:
            now = time.monotonic()
            for t in self._tabs:
                if (
                    t.auto_refresh_sec > 0
                    and not t.pinned
                    and t.core
                    and now >= t.next_refresh_at
                ):
                    t.next_refresh_at = now + t.auto_refresh_sec
                    try:
                        if t.suspended:
                            t.core.Resume()
                            t.suspended = False
                        t.core.Reload()
                    except Exception:
                        pass
                    continue
                if (
                    not t.pinned
                    and t.tab_id != self._active_tab_id
                    and not t.suspended
                    and t.auto_refresh_sec == 0
                    and (now - t.last_active) >= sleep_after_seconds
                ):
                    self._suspend_tab(t)

        def _on_ram_tick(self, _s: Any, _e: Any) -> None:
            def _measure() -> None:
                val = format_ram_mb(get_process_tree_ram_bytes())
                self._ram_label = val
                try:
                    if not self.IsDisposed and self.IsHandleCreated:
                        self.BeginInvoke(
                            System.Action(
                                lambda: self._btn_ram.set_state(label=f"🧹 {self._ram_label}")
                            )
                        )
                except Exception:
                    pass

            threading.Thread(target=_measure, daemon=True).start()

        def _on_anim_tick(self, _s: Any, _e: Any) -> None:
            tab = self._active_tab()
            if tab and tab.loading:
                if self._loading_progress < 0.88:
                    self._loading_progress += (0.88 - self._loading_progress) * 0.12
                self._progress_bar.Invalidate()
            elif self._loading_progress > 0.0:
                self._loading_progress = 0.0
                self._progress_bar.Invalidate()

            if self._toast_panel.Visible and time.monotonic() >= self._toast_until:
                self._toast_panel.Visible = False

        def _register_aux_window(self, win: Any) -> None:
            """Show auxiliary tool windows independently (not pinned above main browser)."""
            if not hasattr(self, "_aux_windows"):
                self._aux_windows = []
            try:
                win.TopMost = False
                win.ShowInTaskbar = True
            except Exception:
                pass
            self._aux_windows.append(win)

            def _cleanup(_s: Any, _e: Any) -> None:
                try:
                    if win in self._aux_windows:
                        self._aux_windows.remove(win)
                except Exception:
                    pass

            try:
                win.FormClosed += _cleanup
            except Exception:
                pass

        def _on_form_closing(self, _s: Any, _e: Any) -> None:
            self._sleep_timer.Stop()
            self._ram_timer.Stop()
            self._anim_timer.Stop()
            for aux in list(getattr(self, "_aux_windows", [])):
                try:
                    if aux and not aux.IsDisposed:
                        aux.Close()
                except Exception:
                    pass
            for t in self._tabs:
                if t.webview:
                    try:
                        t.webview.Dispose()
                    except Exception:
                        pass

    from System.Threading import ApartmentState, Thread as DotNetThread, ThreadStart  # type: ignore

    sta_error: list[BaseException] = []

    def _log_ui_exception(exc: Any) -> None:
        try:
            log_path = _default_profile_dir().parent / "browser_error.log"
            with log_path.open("a", encoding="utf-8") as f:
                f.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {exc}\n")
                if isinstance(exc, BaseException):
                    f.write(traceback.format_exc() + "\n")
        except Exception:
            pass

    def _run_on_sta() -> None:
        try:
            Application.ThreadException += lambda _s, ev: _log_ui_exception(
                getattr(ev, "Exception", ev)
            )
            form = GoodEtcBrowserForm()
            Application.Run(form)
        except BaseException as exc:
            _log_ui_exception(exc)
            sta_error.append(exc)

    if DotNetThread.CurrentThread.GetApartmentState() == ApartmentState.STA:
        _run_on_sta()
    else:
        t = DotNetThread(ThreadStart(_run_on_sta))
        t.SetApartmentState(ApartmentState.STA)
        t.Start()
        t.Join()

    if sta_error:
        raise sta_error[0]


try:
    from pylauncher.activeauto.target_crawler import CrawlConfig, TargetCrawler
    from pylauncher.activeauto.auto_scanner import (
        ActiveProbeConfig,
        SurfaceAuditConfig,
        SurfaceAuditOrchestrator,
    )
except ImportError:
    from activeauto.target_crawler import CrawlConfig, TargetCrawler  # type: ignore
    from activeauto.auto_scanner import (  # type: ignore
        ActiveProbeConfig,
        SurfaceAuditConfig,
        SurfaceAuditOrchestrator,
    )


def handle_crawl_request(
        payload: dict,
        *,
        cancel_flag: Optional[Callable[[], bool]] = None,
        on_progress: Optional[Callable[[str, int, str], None]] = None,
) -> dict:
    config = CrawlConfig(
        start_url=payload["target_url"],
        max_pages=int(payload.get("max_pages", 30)),
        max_depth=int(payload.get("max_depth", 2)),
        delay_ms=int(payload.get("delay_ms", 100)),
        headers=payload.get("headers") or {},
        probe_openapi=bool(payload.get("probe_openapi", True)),
        verify_ssl=bool(payload.get("verify_ssl", True)),
    )
    crawler = TargetCrawler(config, cancel_flag=cancel_flag)
    return crawler.run(on_progress=on_progress)


def handle_auto_audit_request(
        payload: dict,
        *,
        cancel_flag: Optional[Callable[[], bool]] = None,
        on_progress: Optional[Callable[[str, int, str], None]] = None,
) -> dict:
    """auto_scanner.SurfaceAuditOrchestrator 실행 브리지 (Discovery + Passive + Active)."""
    surface_cfg = SurfaceAuditConfig(
        target_url=payload["target_url"],
        max_pages=max(1, min(100, int(payload.get("max_pages", 25)))),
        max_depth=max(1, min(5, int(payload.get("max_depth", 2)))),
        delay_ms=max(0, min(2000, int(payload.get("delay_ms", 100)))),
        probe_openapi=bool(payload.get("probe_openapi", True)),
        verify_ssl=bool(payload.get("verify_ssl", True)),
        headers=payload.get("headers") or {},
    )
    active_cfg = ActiveProbeConfig(
        enabled=bool(payload.get("active_probe", True)),
        timeout=float(payload.get("probe_timeout", 5.0)),
    )
    orchestrator = SurfaceAuditOrchestrator(
        config=surface_cfg,
        active_config=active_cfg,
        cancel_flag=cancel_flag,
    )
    return orchestrator.run(on_progress=on_progress)


def _normalize_active_findings_for_inspector(
        active_findings: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """ActiveVulnProbeEngine 결과를 인스펙터 보안 탭(summarize_session_audit) 포맷으로 변환."""
    normalized: list[dict[str, Any]] = []
    for idx, f in enumerate(active_findings):
        vuln_type = str(f.get("type") or "Active Vulnerability")
        param = str(f.get("parameter") or "")
        payload_val = str(f.get("payload") or "")
        url = str(f.get("url") or "")
        sev = str(f.get("severity") or "high").lower()
        normalized.append(
            {
                "id": f"active_probe_{idx}_{param}",
                "category": "액티브 취약점 점검",
                "severity": sev if sev in ("critical", "high", "medium", "low", "info") else "high",
                "title": f"[{vuln_type}] 파라미터 '{param}' 취약점 의심",
                "evidence": f"Payload: {payload_val} | URL: {url}",
                "remediation": "파라미터 바인딩(Prepared Statement) 및 서버 측 입력값 검증/이스케이프를 적용하세요.",
                "owasp": "A03:2021 Injection",
                "url": url,
            }
        )
    return normalized