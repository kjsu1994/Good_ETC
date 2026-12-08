"""Passive (non-destructive) HTTP/HTTPS Web Security Audit Engine for Good ETC.

Strictly defensive & observational:
- Inspects captured HTTP/HTTPS headers, cookie attribute flags (NEVER stores or
  returns raw cookie/token values), CORS policies, URL query hygiene, error/stack
  trace leakage, JWT hygiene, and passive DOM hygiene findings.
- Supports both HTTP (local/private dev vs public HTTP) and HTTPS targets.
"""
from __future__ import annotations

import base64
import ipaddress
import json
import re
import time
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

SEVERITY_ORDER = {"high": 0, "medium": 1, "low": 2, "info": 3}
SEVERITY_PENALTY = {"high": 18, "medium": 10, "low": 4, "info": 0}

_HIGH_CONFIDENCE_QUERY_KEYS = re.compile(
    r"(^|[_\-.])(pass(word|wd)?|pwd|secret|access_?token|refresh_?token|id_?token|api_?key|apikey|credential|session_?id|jsessionid|ssn|resident)($|[_\-.])",
    re.IGNORECASE,
)
_AMBIGUOUS_TOKEN_QUERY_KEYS = re.compile(
    r"(^|[_\-.])(token|auth)($|[_\-.])",
    re.IGNORECASE,
)
_SENSITIVE_QUERY_KEYS = re.compile(
    r"(^|[_\-.])(pass(word|wd)?|pwd|secret|token|access_?token|refresh_?token|id_?token|api_?key|apikey|auth|credential|session_?id|jsessionid|ssn|resident)($|[_\-.])",
    re.IGNORECASE,
)
_BENIGN_CURSOR_QUERY_KEYS = re.compile(
    r"^(next_?page_?token|prev_?page_?token|page_?token|continuation_?token|sync_?token|cursor_?token)$",
    re.IGNORECASE,
)
_SESSION_COOKIE_NAMES = re.compile(
    r"(sess|session|auth|token|jwt|sid|jsessionid|phpsessid|asp\.net_sessionid|connect\.sid|hmail_key|login_?key|access_?key)",
    re.IGNORECASE,
)
_UI_STATE_COOKIE_NAMES = re.compile(
    r"(auto_?save|save_?id|app_?product|theme|lang|locale|layout|menu|popup|banner|notice|sidebar|view_?mode|ui_|pref|^gwv$)",
    re.IGNORECASE,
)
_CSRF_COOKIE_NAMES = re.compile(r"(csrf|xsrf)", re.IGNORECASE)
_STACK_TRACE_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("Python Traceback 노출", re.compile(r"Traceback \(most recent call last\):", re.IGNORECASE)),
    ("Java/Spring 스택트레이스 노출", re.compile(r"\b(java\.lang\.\w+Exception|org\.springframework\.|at\s+[\w$.]+\([\w$]+\.java:\d+\))")),
    ("SQL 오류 메시지 노출", re.compile(r"(SQLSTATE\[\w+\]|You have an error in your SQL syntax|ORA-\d{4,5}:|PSQLException|MySqlException|sqlite3\.OperationalError|Microsoft OLE DB Provider for SQL)", re.IGNORECASE)),
    ("ASP.NET/.NET 예외 스택 노출", re.compile(r"(System\.\w+Exception:|Server Error in '/' Application|Stack Trace:\s*\[)", re.IGNORECASE)),
    ("PHP 오류/경로 노출", re.compile(r"(Fatal error:|Warning:|Notice:).+in\s+[/\\][\w/\\.-]+\.php\s+on line\s+\d+", re.IGNORECASE)),
    ("Node/Express 스택트레이스 노출", re.compile(r"at\s+\S+\s+\((?:/|[A-Za-z]:\\)[^\n)]+\.(?:js|ts|mjs|cjs):\d+:\d+\)")),
]
_JWT_REGEX = re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*\b")


def _is_local_or_private_host(hostname: str) -> bool:
    host = (hostname or "").strip().lower().strip("[]")
    if not host:
        return False
    if host in ("localhost", "localhost.localdomain") or host.endswith(".local") or host.endswith(".localhost"):
        return True
    try:
        ip = ipaddress.ip_address(host)
        return ip.is_private or ip.is_loopback or ip.is_link_local
    except ValueError:
        return False


def _norm_headers(headers: dict[str, Any] | None) -> dict[str, str]:
    if not isinstance(headers, dict):
        return {}
    out: dict[str, str] = {}
    for k, v in headers.items():
        key = str(k or "").strip().lower()
        if not key or key.startswith(":"):
            continue
        out[key] = str(v if v is not None else "").strip()
    return out


def parse_set_cookie_flags(raw_header_values: list[str] | str | None) -> list[dict[str, Any]]:
    """Extract ONLY cookie names and security flags (HttpOnly/Secure/SameSite).

    Raw cookie values are immediately discarded and never returned.
    """
    if not raw_header_values:
        return []
    lines: list[str] = []
    if isinstance(raw_header_values, str):
        lines = [ln.strip() for ln in raw_header_values.splitlines() if ln.strip()]
    elif isinstance(raw_header_values, list):
        for item in raw_header_values:
            for ln in str(item or "").splitlines():
                if ln.strip():
                    lines.append(ln.strip())

    parsed: list[dict[str, Any]] = []
    for line in lines:
        parts = [p.strip() for p in line.split(";") if p.strip()]
        if not parts:
            continue
        first = parts[0]
        eq = first.find("=")
        name = first[:eq].strip() if eq > 0 else first.strip()
        if not name:
            continue
        http_only = False
        secure = False
        same_site = ""
        for attr in parts[1:]:
            low = attr.lower()
            if low == "httponly":
                http_only = True
            elif low == "secure":
                secure = True
            elif low.startswith("samesite="):
                same_site = attr.split("=", 1)[1].strip()
        parsed.append(
            {
                "name": name[:64],
                "http_only": http_only,
                "secure": secure,
                "same_site": same_site,
            }
        )
    return parsed


def _make_finding(
    fid: str,
    category: str,
    severity: str,
    title: str,
    evidence: str,
    remediation: str,
    owasp: str = "",
    url: str = "",
) -> dict[str, Any]:
    return {
        "id": fid,
        "category": category,
        "severity": severity if severity in SEVERITY_ORDER else "info",
        "title": title,
        "evidence": evidence,
        "remediation": remediation,
        "owasp": owasp,
        "url": url,
    }


def _decode_jwt_parts_safely(token: str) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    """Decode JWT header & payload metadata without exposing raw token."""
    parts = token.split(".")
    if len(parts) < 2:
        return None, None
    decoded: list[dict[str, Any] | None] = []
    for part in parts[:2]:
        try:
            padded = part + "=" * ((4 - len(part) % 4) % 4)
            raw = base64.urlsafe_b64decode(padded.encode("ascii"))
            obj = json.loads(raw.decode("utf-8", errors="ignore"))
            decoded.append(obj if isinstance(obj, dict) else None)
        except Exception:
            decoded.append(None)
    return decoded[0], decoded[1]


def _audit_jwt_tokens(entry: dict[str, Any], url: str) -> list[dict[str, Any]]:
    findings: list[dict[str, Any]] = []
    candidates: list[str] = []
    req_hdrs = _norm_headers(entry.get("request_headers"))
    auth_val = req_hdrs.get("authorization", "")
    if auth_val:
        candidates.extend(_JWT_REGEX.findall(auth_val))
    resp_body = str(entry.get("response_body") or "")[:16000]
    if "eyJ" in resp_body:
        candidates.extend(_JWT_REGEX.findall(resp_body)[:2])

    seen_flags: set[str] = set()
    now = int(time.time())
    for tok in candidates[:3]:
        hdr, payload = _decode_jwt_parts_safely(tok)
        if not hdr:
            continue
        alg = str(hdr.get("alg") or "").strip().lower()
        if alg == "none" and "jwt_alg_none" not in seen_flags:
            seen_flags.add("jwt_alg_none")
            findings.append(
                _make_finding(
                    "jwt_alg_none",
                    "JWT 위생",
                    "high",
                    "JWT 서명 알고리즘이 'none'으로 설정됨",
                    "JWT 헤더에서 alg=none이 감지되었습니다.",
                    "HS256/RS256/ES256 등 강력한 서명 알고리즘을 강제하고 서버에서 alg=none을 거부하세요.",
                    "A07:2021 Identification and Authentication Failures",
                    url,
                )
            )
        if payload:
            exp = payload.get("exp")
            if exp is None and "jwt_no_exp" not in seen_flags:
                seen_flags.add("jwt_no_exp")
                findings.append(
                    _make_finding(
                        "jwt_no_exp",
                        "JWT 위생",
                        "medium",
                        "JWT에 만료 시각(exp) 클레임 누락",
                        "JWT 페이로드에 exp 필드가 없어 토큰이 영구 유효할 수 있습니다.",
                        "짧은 만료 시간(예: Access Token 15~60분)의 exp 클레임을 반드시 설정하세요.",
                        "A07:2021 Identification and Authentication Failures",
                        url,
                    )
                )
            elif isinstance(exp, (int, float)) and exp - now > 86400 * 30 and "jwt_long_exp" not in seen_flags:
                seen_flags.add("jwt_long_exp")
                days = int((exp - now) // 86400)
                findings.append(
                    _make_finding(
                        "jwt_long_exp",
                        "JWT 위생",
                        "low",
                        f"JWT 만료 기간이 과도하게 김 (약 {days}일 남음)",
                        "장기 유효 Access Token은 탈취 시 피해 범위가 커집니다.",
                        "Access Token 수명을 짧게 유지하고 Refresh Token 회전(Rotation) 정책을 적용하세요.",
                        "A07:2021 Identification and Authentication Failures",
                        url,
                    )
                )
    return findings


_PASSIVE_HEADER_GROUPS = frozenset(
    {
        "missing_hsts",
        "weak_hsts",
        "missing_nosniff",
        "missing_csp",
        "weak_csp_unsafe",
        "missing_clickjacking_defense",
        "server_version_disclosure",
    }
)
_PASSIVE_HEADER_PENALTY_CAP = 24


def _mask_url_for_display(raw_url: str) -> str:
    """Return URL with sensitive query values replaced by '***' so raw tokens never appear in UI/reports."""
    s = str(raw_url or "").strip()
    if not s or "?" not in s:
        return s
    try:
        p = urlparse(s)
        if not p.query:
            return s
        masked_pairs: list[tuple[str, str]] = []
        changed = False
        for k, v in parse_qsl(p.query, keep_blank_values=True):
            ks = k.strip()
            vs = v.strip()
            is_sensitive = (
                bool(vs)
                and not _BENIGN_CURSOR_QUERY_KEYS.match(ks)
                and (
                    bool(_SENSITIVE_QUERY_KEYS.search(ks))
                    or bool(_JWT_REGEX.search(vs))
                )
            )
            if is_sensitive:
                masked_pairs.append((k, "***"))
                changed = True
            else:
                masked_pairs.append((k, v))
        if not changed:
            return s
        new_query = urlencode(masked_pairs, doseq=True, safe="*")
        return urlunparse((p.scheme, p.netloc, p.path, p.params, new_query, p.fragment))
    except Exception:
        return s


def _rule_group_key(finding_id: str) -> str:
    fid = str(finding_id or "").lower()
    for prefix in (
        "cookie_no_httponly_",
        "cookie_no_secure_",
        "cookie_no_samesite_",
        "cookie_samesite_none_no_secure_",
        "error_leak_",
    ):
        if fid.startswith(prefix):
            return prefix.rstrip("_")
    return fid


def score_findings_detail(findings: list[dict[str, Any]]) -> tuple[int, str, dict[str, int], str]:
    """Compute security score, grade, counts, and a concise breakdown string.

    Prevents both per-rule-group duplicate inflation and passive security header
    accumulation from dropping a site to F solely due to missing response headers.
    """
    counts = {"high": 0, "medium": 0, "low": 0, "info": 0}
    group_max_penalty: dict[str, int] = {}
    group_max_sev: dict[str, str] = {}
    high_groups: set[str] = set()

    for f in findings:
        sev = str(f.get("severity") or "info").lower()
        if sev not in counts:
            sev = "info"
        counts[sev] += 1
        grp = _rule_group_key(str(f.get("id") or ""))
        pen = SEVERITY_PENALTY.get(sev, 0)
        if pen > group_max_penalty.get(grp, 0):
            group_max_penalty[grp] = pen
            group_max_sev[grp] = sev
        if sev == "high":
            high_groups.add(grp)

    header_raw_pen = sum(
        pen for grp, pen in group_max_penalty.items() if grp in _PASSIVE_HEADER_GROUPS
    )
    header_pen = min(_PASSIVE_HEADER_PENALTY_CAP, header_raw_pen)
    header_grp_cnt = sum(
        1 for grp, pen in group_max_penalty.items() if grp in _PASSIVE_HEADER_GROUPS and pen > 0
    )

    other_high_pen = sum(
        pen
        for grp, pen in group_max_penalty.items()
        if grp not in _PASSIVE_HEADER_GROUPS and group_max_sev.get(grp) == "high"
    )
    other_high_cnt = sum(
        1
        for grp, pen in group_max_penalty.items()
        if grp not in _PASSIVE_HEADER_GROUPS and group_max_sev.get(grp) == "high" and pen > 0
    )
    other_non_high_pen = sum(
        pen
        for grp, pen in group_max_penalty.items()
        if grp not in _PASSIVE_HEADER_GROUPS and group_max_sev.get(grp) != "high"
    )
    other_non_high_cnt = sum(
        1
        for grp, pen in group_max_penalty.items()
        if grp not in _PASSIVE_HEADER_GROUPS and group_max_sev.get(grp) != "high" and pen > 0
    )

    total_pen = header_pen + other_high_pen + other_non_high_pen
    score = max(0, min(100, 100 - total_pen))
    if len(high_groups) >= 2 or score < 50:
        grade = "F"
    elif len(high_groups) == 1 or score < 65:
        grade = "D"
    elif score < 78:
        grade = "C"
    elif score < 90:
        grade = "B"
    else:
        grade = "A"

    parts: list[str] = []
    if other_high_cnt:
        parts.append(f"High {other_high_cnt}그룹(-{other_high_pen})")
    if header_grp_cnt:
        cap_note = f", 상한 -{_PASSIVE_HEADER_PENALTY_CAP}" if header_raw_pen > _PASSIVE_HEADER_PENALTY_CAP else ""
        parts.append(f"보안헤더 {header_grp_cnt}종(-{header_pen}{cap_note})")
    if other_non_high_cnt:
        parts.append(f"기타 {other_non_high_cnt}그룹(-{other_non_high_pen})")
    if parts:
        breakdown = f"기본 100 − {' − '.join(parts)} = {score}점"
    else:
        breakdown = "감점 항목 없음 (100점)"
    return score, grade, counts, breakdown


def score_findings(findings: list[dict[str, Any]]) -> tuple[int, str, dict[str, int]]:
    """Compute security score/grade while preventing duplicate penalty inflation per rule group."""
    score, grade, counts, _ = score_findings_detail(findings)
    return score, grade, counts


def audit_http_entry(entry: dict[str, Any]) -> dict[str, Any]:
    """Passively audit a single captured HTTP/HTTPS request+response entry."""
    raw_url = str(entry.get("url") or "").strip()
    url = _mask_url_for_display(raw_url)
    parsed = urlparse(raw_url)
    scheme = (parsed.scheme or "").lower()
    is_https = scheme == "https"
    is_local = _is_local_or_private_host(parsed.hostname or "")
    status = int(entry.get("status") or 0)
    mime = str(entry.get("mime_type") or "").lower()
    resp_hdrs = _norm_headers(entry.get("response_headers"))
    is_html = "html" in mime or "html" in resp_hdrs.get("content-type", "").lower()
    findings: list[dict[str, Any]] = []

    # 1. Protocol & Transport (HTTP vs HTTPS)
    if scheme == "http":
        if is_local:
            findings.append(
                _make_finding(
                    "http_local_dev",
                    "전송 보안",
                    "info",
                    "로컬/사설 HTTP 개발 환경에서 실행 중",
                    f"현재 요청 프로토콜이 HTTP({parsed.hostname})입니다.",
                    "운영 배포 시에는 반드시 HTTPS(TLS 1.2+)와 HSTS를 적용하세요.",
                    "A02:2021 Cryptographic Failures",
                    url,
                )
            )
        else:
            findings.append(
                _make_finding(
                    "http_cleartext",
                    "전송 보안",
                    "high",
                    "외부 호스트에 암호화되지 않은 HTTP 통신 사용",
                    f"평문 HTTP 요청: {parsed.hostname}",
                    "모든 외부 요청과 로그인/API 엔드포인트를 HTTPS로 전환하고 HTTP→HTTPS 301 리다이렉트를 설정하세요.",
                    "A02:2021 Cryptographic Failures",
                    url,
                )
            )

    # 2. URL Query Sensitive Parameter Exposure (differentiates clear secrets vs ambiguous token names)
    if parsed.query:
        high_keys: list[str] = []
        high_reasons: list[str] = []
        ambiguous_keys: list[str] = []
        for k, v in parse_qsl(parsed.query, keep_blank_values=True):
            ks = k.strip()
            vs = v.strip()
            if not vs or _BENIGN_CURSOR_QUERY_KEYS.match(ks):
                continue
            is_jwt = bool(_JWT_REGEX.search(vs))
            if _HIGH_CONFIDENCE_QUERY_KEYS.search(ks):
                high_keys.append(ks)
                if is_jwt:
                    high_reasons.append(f"{ks}(JWT 형식 eyJ... 감지)")
                else:
                    high_reasons.append(f"{ks}(민감 키명·길이 {len(vs)}자)")
            elif _AMBIGUOUS_TOKEN_QUERY_KEYS.search(ks):
                looks_like_secret = is_jwt or (
                    len(vs) >= 24 and bool(re.search(r"[A-Za-z]", vs)) and bool(re.search(r"\d", vs))
                )
                if looks_like_secret:
                    high_keys.append(ks)
                    if is_jwt:
                        high_reasons.append(f"{ks}(JWT 형식 eyJ... 감지)")
                    else:
                        high_reasons.append(f"{ks}(길이 {len(vs)}자 영숫자 토큰 형태 감지)")
                else:
                    ambiguous_keys.append(ks)
        if high_keys:
            uniq_keys = ", ".join(dict.fromkeys(high_keys))
            uniq_reasons = ", ".join(dict.fromkeys(high_reasons))
            findings.append(
                _make_finding(
                    "query_sensitive_param",
                    "정보 노출",
                    "high",
                    f"URL 쿼리스트링에 민감 파라미터 포함 ({uniq_keys})",
                    f"판정 근거: {uniq_reasons} — 단순 이름 매칭이 아닌 토큰/민감 값 형태로 감지됨 (서버 로그·브라우저 히스토리·Referer 유출 위험)",
                    "비밀번호·인증 토큰·API 키는 URL 쿼리가 아닌 POST Body 또는 Authorization 헤더로 전달하세요.",
                    "A02:2021 Cryptographic Failures",
                    url,
                )
            )
        if ambiguous_keys:
            uniq_amb = ", ".join(dict.fromkeys(ambiguous_keys))
            findings.append(
                _make_finding(
                    "query_ambiguous_token_param",
                    "정보 노출",
                    "medium",
                    f"확인 필요 — URL 쿼리에 '{uniq_amb}' 파라미터 포함",
                    "실제 로그인/세션 인증 토큰이라면 유출 위험이 높지만, 단순 페이지 상태값·일회성 nonce·캐시 방지용 파라미터라면 실질 위험은 낮습니다.",
                    "인증/권한 용도의 토큰이라면 POST Body 또는 Authorization 헤더로 옮기고, 단순 상태값/nonce라면 조치하지 않아도 됩니다.",
                    "A02:2021 Cryptographic Failures",
                    url,
                )
            )

    # Only check response headers if we actually received a response
    if status > 0:
        # 3. Security Headers
        if is_https:
            hsts = resp_hdrs.get("strict-transport-security", "")
            if not hsts:
                findings.append(
                    _make_finding(
                        "missing_hsts",
                        "보안 헤더",
                        "medium",
                        "Strict-Transport-Security (HSTS) 헤더 누락",
                        "HTTPS 응답에 HSTS 헤더가 없어 다운그레이드 공격에 노출될 수 있습니다.",
                        "Strict-Transport-Security: max-age=31536000; includeSubDomains 헤더를 추가하세요.",
                        "A05:2021 Security Misconfiguration",
                        url,
                    )
                )
            else:
                m_age = re.search(r"max-age=(\d+)", hsts, re.IGNORECASE)
                if m_age and int(m_age.group(1)) < 15552000:
                    findings.append(
                        _make_finding(
                            "weak_hsts",
                            "보안 헤더",
                            "low",
                            "HSTS max-age 기간이 권장치(180일)보다 짧음",
                            f"현재 설정: {hsts}",
                            "max-age를 최소 15552000(180일) 또는 31536000(1년) 이상으로 권장합니다.",
                            "A05:2021 Security Misconfiguration",
                            url,
                        )
                    )

        if resp_hdrs.get("x-content-type-options", "").lower() != "nosniff":
            findings.append(
                _make_finding(
                    "missing_nosniff",
                    "보안 헤더",
                    "low",
                    "X-Content-Type-Options: nosniff 헤더 누락",
                    "브라우저 MIME 스니핑으로 인한 XSS 위험이 증가합니다.",
                    "모든 응답에 X-Content-Type-Options: nosniff 헤더를 추가하세요.",
                    "A05:2021 Security Misconfiguration",
                    url,
                )
            )

        csp = resp_hdrs.get("content-security-policy", "")
        xfo = resp_hdrs.get("x-frame-options", "")
        if is_html:
            if not csp:
                findings.append(
                    _make_finding(
                        "missing_csp",
                        "보안 헤더",
                        "medium",
                        "Content-Security-Policy (CSP) 헤더 누락",
                        "HTML 문서 응답에 CSP 정책이 설정되지 않았습니다.",
                        "default-src 'self' 기반의 CSP를 단계적으로 적용(Report-Only로 시작 권장)하세요.",
                        "A03:2021 Injection / XSS 방어",
                        url,
                    )
                )
            elif "'unsafe-inline'" in csp.lower() or "'unsafe-eval'" in csp.lower():
                findings.append(
                    _make_finding(
                        "weak_csp_unsafe",
                        "보안 헤더",
                        "medium",
                        "CSP에 'unsafe-inline' 또는 'unsafe-eval' 허용 포함",
                        f"CSP: {csp[:180]}",
                        "인라인 스크립트 대신 nonce 또는 hash 기반 CSP로 전환하는 것을 권장합니다.",
                        "A03:2021 Injection / XSS 방어",
                        url,
                    )
                )

            has_frame_ancestors = "frame-ancestors" in csp.lower()
            if not xfo and not has_frame_ancestors:
                findings.append(
                    _make_finding(
                        "missing_clickjacking_defense",
                        "보안 헤더",
                        "medium",
                        "클릭재킹 방어 헤더(X-Frame-Options / frame-ancestors) 누락",
                        "X-Frame-Options와 CSP frame-ancestors가 모두 없습니다.",
                        "X-Frame-Options: SAMEORIGIN 또는 CSP frame-ancestors 'self'를 설정하세요.",
                        "A05:2021 Security Misconfiguration",
                        url,
                    )
                )

            if not resp_hdrs.get("referrer-policy"):
                findings.append(
                    _make_finding(
                        "missing_referrer_policy",
                        "보안 헤더",
                        "info",
                        "Referrer-Policy 헤더 누락",
                        "외부 링크 이동 시 내부 URL 경로가 Referer 헤더로 전달될 수 있습니다.",
                        "Referrer-Policy: strict-origin-when-cross-origin 설정을 권장합니다.",
                        "A05:2021 Security Misconfiguration",
                        url,
                    )
                )

        # Server / framework version disclosure
        disclosed = []
        for hdr_name in ("server", "x-powered-by", "x-aspnet-version", "x-aspnetmvc-version"):
            val = resp_hdrs.get(hdr_name, "")
            if val and (re.search(r"\d+\.\d+", val) or hdr_name != "server"):
                disclosed.append(f"{hdr_name}: {val}")
        if disclosed:
            findings.append(
                _make_finding(
                    "server_version_disclosure",
                    "정보 노출",
                    "low",
                    "서버/프레임워크 버전 정보 헤더 노출",
                    ", ".join(disclosed[:3]),
                    "웹서버/프레임워크 설정에서 Server 버전 및 X-Powered-By 헤더를 제거하세요.",
                    "A05:2021 Security Misconfiguration",
                    url,
                )
            )

        # 4. CORS Misconfiguration
        acao = resp_hdrs.get("access-control-allow-origin", "")
        acac = resp_hdrs.get("access-control-allow-credentials", "").lower()
        if acao == "*" and acac == "true":
            findings.append(
                _make_finding(
                    "cors_wildcard_credentials",
                    "CORS 정책",
                    "high",
                    "위험한 CORS 조합 (Allow-Origin: * + Allow-Credentials: true)",
                    "모든 출처에서 인증 쿠키/자격증명 포함 요청이 허용되도록 잘못 구성되었습니다.",
                    "Access-Control-Allow-Origin을 신뢰할 수 있는 특정 도메인 화이트리스트로 제한하세요.",
                    "A05:2021 Security Misconfiguration",
                    url,
                )
            )
        elif acao.lower() == "null":
            findings.append(
                _make_finding(
                    "cors_null_origin",
                    "CORS 정책",
                    "medium",
                    "CORS에서 'null' 출처 허용",
                    "Access-Control-Allow-Origin: null 은 샌드박스 iframe 등에서 악용될 수 있습니다.",
                    "신뢰된 명시적 Origin만 허용하도록 CORS 화이트리스트를 수정하세요.",
                    "A05:2021 Security Misconfiguration",
                    url,
                )
            )

        # 5. Cookie Flags Audit (Metadata only — values NEVER stored)
        # Differentiates session/auth cookies vs UI/preference cookies to avoid score inflation
        cookie_flags = entry.get("cookie_flags")
        if not isinstance(cookie_flags, list):
            cookie_flags = parse_set_cookie_flags(resp_hdrs.get("set-cookie", ""))
        for ck in cookie_flags:
            cname = str(ck.get("name") or "cookie")
            is_csrf = bool(_CSRF_COOKIE_NAMES.search(cname))
            is_ui_pref = bool(_UI_STATE_COOKIE_NAMES.search(cname))
            is_sess = bool(_SESSION_COOKIE_NAMES.search(cname)) and not is_csrf and not is_ui_pref
            if not ck.get("http_only") and not is_csrf:
                findings.append(
                    _make_finding(
                        f"cookie_no_httponly_{cname.lower()}",
                        "쿠키 보안",
                        "high" if is_sess else "info",
                        f"쿠키 '{cname}'에 HttpOnly 속성 누락" + ("" if is_sess else " (일반/UI 쿠키 참고)"),
                        (
                            "세션/인증 쿠키에 HttpOnly가 없어 XSS 발생 시 JavaScript로 탈취될 위험이 있습니다."
                            if is_sess
                            else "프론트엔드 UI/상태용 쿠키라면 JavaScript 접근을 위해 의도적으로 HttpOnly를 제외하는 경우가 많습니다."
                        ),
                        (
                            f"Set-Cookie 응답 시 '{cname}' 쿠키에 HttpOnly 플래그를 추가하세요."
                            if is_sess
                            else "민감한 인증 정보가 담기지 않은 UI/상태 쿠키라면 그대로 두어도 무방합니다."
                        ),
                        "A07:2021 Identification and Authentication Failures",
                        url,
                    )
                )
            if not ck.get("secure"):
                findings.append(
                    _make_finding(
                        f"cookie_no_secure_{cname.lower()}",
                        "쿠키 보안",
                        ("high" if is_https else "info") if is_sess else "info",
                        f"쿠키 '{cname}'에 Secure 속성 누락" + ("" if is_sess else " (일반/UI 쿠키 참고)"),
                        (
                            "HTTPS가 아닌 평문 연결에서도 세션 쿠키가 전송될 수 있습니다."
                            if (is_https and is_sess)
                            else "HTTPS 환경에서는 일반 쿠키에도 Secure 플래그 추가가 권장됩니다(점수 감점 제외 참고 항목)."
                        ),
                        f"HTTPS 배포 시 '{cname}' 쿠키에 Secure 플래그 설정을 권장합니다.",
                        "A02:2021 Cryptographic Failures",
                        url,
                    )
                )
            ss = str(ck.get("same_site") or "").strip().lower()
            if not ss:
                findings.append(
                    _make_finding(
                        f"cookie_no_samesite_{cname.lower()}",
                        "쿠키 보안",
                        "medium" if is_sess else "info",
                        f"쿠키 '{cname}'에 SameSite 속성 누락" + ("" if is_sess else " (일반/UI 쿠키 참고)"),
                        "CSRF(교차 사이트 요청 위조) 방어를 위해 SameSite 명시가 권장됩니다.",
                        f"'{cname}' 쿠키에 SameSite=Lax 또는 SameSite=Strict를 설정하세요.",
                        "A01:2021 Broken Access Control",
                        url,
                    )
                )
            elif ss == "none" and not ck.get("secure"):
                findings.append(
                    _make_finding(
                        f"cookie_samesite_none_no_secure_{cname.lower()}",
                        "쿠키 보안",
                        "high" if is_sess else "medium",
                        f"쿠키 '{cname}'가 SameSite=None이지만 Secure 누락",
                        "최신 브라우저는 Secure 없는 SameSite=None 쿠키를 차단합니다.",
                        "SameSite=None 사용 시 반드시 Secure 속성을 함께 지정하세요.",
                        "A05:2021 Security Misconfiguration",
                        url,
                    )
                )

        # 6. Error / Stack Trace Leakage in Response Body
        resp_body = str(entry.get("response_body") or "")[:20000]
        if resp_body:
            for label, pat in _STACK_TRACE_PATTERNS:
                if pat.search(resp_body):
                    findings.append(
                        _make_finding(
                            f"error_leak_{label}",
                            "정보 노출",
                            "high",
                            label,
                            f"HTTP {status} 응답 본문에서 내부 예외/스택트레이스 패턴이 감지되었습니다.",
                            "운영/스테이징 환경에서 디버그 모드를 끄고, 사용자에게는 일반화된 오류 메시지만 반환하세요.",
                            "A05:2021 Security Misconfiguration",
                            url,
                        )
                    )
                    break

    # 7. JWT Hygiene (Passive)
    findings.extend(_audit_jwt_tokens(entry, url))

    findings.sort(key=lambda x: SEVERITY_ORDER.get(x["severity"], 9))
    score, grade, counts, breakdown = score_findings_detail(findings)
    return {
        "score": score,
        "grade": grade,
        "counts": counts,
        "score_breakdown": breakdown,
        "protocol": scheme.upper() or "UNKNOWN",
        "is_local": is_local,
        "findings": findings,
    }


_MULTI_LABEL_TLDS = frozenset(
    {"co.kr", "or.kr", "go.kr", "ac.kr", "ne.kr", "re.kr", "co.jp", "ne.jp", "co.uk", "org.uk", "com.au"}
)


def _registrable_domain(hostname: str) -> str:
    host = (hostname or "").strip().lower().strip("[]")
    if not host or "." not in host:
        return host
    try:
        ipaddress.ip_address(host)
        return host
    except ValueError:
        pass
    parts = [p for p in host.split(".") if p]
    if len(parts) <= 2:
        return ".".join(parts)
    last2 = ".".join(parts[-2:])
    if last2 in _MULTI_LABEL_TLDS and len(parts) >= 3:
        return ".".join(parts[-3:])
    return last2


def is_same_site_url(req_url: str, page_url: str) -> bool:
    """Return True if req_url belongs to the same registrable site as page_url."""
    page_host = (urlparse(str(page_url or "")).hostname or "").strip().lower()
    req_host = (urlparse(str(req_url or "")).hostname or "").strip().lower()
    if not page_host or not req_host:
        return True
    return _registrable_domain(page_host) == _registrable_domain(req_host)


def summarize_session_audit(
    entries: list[dict[str, Any]],
    dom_findings: list[dict[str, Any]] | None = None,
    page_url: str = "",
) -> dict[str, Any]:
    """Aggregate & deduplicate passive findings separated into 1st-party vs 3rd-party."""
    base_page_url = str(page_url or "").strip()
    if not base_page_url:
        for ent in entries or []:
            pu = str(ent.get("page_url") or ent.get("url") or "").strip()
            if pu.startswith(("http://", "https://")):
                base_page_url = pu
                break

    merged_first: dict[str, dict[str, Any]] = {}
    merged_third: dict[str, dict[str, Any]] = {}
    first_req_count = 0
    third_req_count = 0

    for ent in entries or []:
        ent_url = str(ent.get("url") or "")
        is_first = is_same_site_url(ent_url, base_page_url) if base_page_url else True
        if is_first:
            first_req_count += 1
        else:
            third_req_count += 1
        target_map = merged_first if is_first else merged_third
        res = audit_http_entry(ent)
        for f in res["findings"]:
            key = f"{f['id']}::{f['category']}"
            if key not in target_map:
                item = dict(f)
                item["scope"] = "first_party" if is_first else "third_party"
                item["affected_urls"] = [f["url"]] if f.get("url") else []
                target_map[key] = item
            else:
                if f.get("url") and f["url"] not in target_map[key]["affected_urls"] and len(target_map[key]["affected_urls"]) < 5:
                    target_map[key]["affected_urls"].append(f["url"])

    for df in dom_findings or []:
        key = f"dom::{df.get('id', df.get('title', ''))}"
        if key not in merged_first:
            item = _make_finding(
                str(df.get("id") or "dom_finding"),
                str(df.get("category") or "DOM 위생"),
                str(df.get("severity") or "info").lower(),
                str(df.get("title") or "DOM 보안 항목"),
                str(df.get("evidence") or ""),
                str(df.get("remediation") or ""),
                str(df.get("owasp") or ""),
                str(df.get("url") or ""),
            )
            item["scope"] = "first_party"
            item["affected_urls"] = [item["url"]] if item["url"] else []
            merged_first[key] = item

    first_findings = sorted(
        merged_first.values(),
        key=lambda x: (SEVERITY_ORDER.get(x["severity"], 9), x["category"], x["title"]),
    )
    third_findings = sorted(
        merged_third.values(),
        key=lambda x: (SEVERITY_ORDER.get(x["severity"], 9), x["category"], x["title"]),
    )
    score, grade, counts, breakdown = score_findings_detail(first_findings)
    _, _, third_counts = score_findings(third_findings)
    return {
        "score": score,
        "grade": grade,
        "counts": counts,
        "score_breakdown": breakdown,
        "third_party_counts": third_counts,
        "total_requests": len(entries or []),
        "first_party_requests": first_req_count,
        "third_party_requests": third_req_count,
        "findings": first_findings,
        "third_party_findings": third_findings,
    }


def format_security_report_markdown(summary: dict[str, Any], page_url: str = "") -> str:
    """Format a shareable Markdown security audit report (sensitive values excluded)."""
    counts = summary.get("counts") or {}
    tp_counts = summary.get("third_party_counts") or {}
    tp_findings = summary.get("third_party_findings") or []
    lines = [
        "# Good ETC 패시브 웹 보안 진단 리포트",
        "",
        f"- **대상 페이지**: {page_url or '(미지정)'}",
        f"- **내 도메인 보안 등급**: **{summary.get('grade', 'A')}** ({summary.get('score', 100)} / 100점)",
        *(
            [f"- **점수 산출 내역**: {summary['score_breakdown']} (패시브 설정 점검 기준)"]
            if summary.get("score_breakdown")
            else []
        ),
        f"- **분석 요청 수**: 총 {summary.get('total_requests', 0)}건 (내 도메인 {summary.get('first_party_requests', summary.get('total_requests', 0))}건 · 외부 리소스 {summary.get('third_party_requests', 0)}건)",
        f"- **내 도메인 탐지 요약**: High {counts.get('high', 0)} · Medium {counts.get('medium', 0)} · Low {counts.get('low', 0)} · Info {counts.get('info', 0)}",
    ]
    if tp_findings:
        lines.append(
            f"- **외부 리소스(3rd-Party) 참고**: {len(tp_findings)}건 (High {tp_counts.get('high', 0)} · Medium {tp_counts.get('medium', 0)} · Low {tp_counts.get('low', 0)} — 등급 산정 제외)"
        )
    lines.append("")

    findings = summary.get("findings") or []
    if not findings:
        lines.append("✅ 내 도메인(1st-Party)에서 탐지된 주요 패시브 보안 취약점이 없습니다.")
    else:
        lines.append("## 1. 내 도메인(1st-Party) 탐지 항목 — 직접 수정 대상")
        lines.append("")
        for idx, f in enumerate(findings, 1):
            sev = str(f.get("severity") or "info").upper()
            lines.append(f"### {idx}. [{sev}] {f.get('title', '')}")
            lines.append(f"- **분류**: {f.get('category', '')}" + (f" ({f.get('owasp')})" if f.get("owasp") else ""))
            if f.get("evidence"):
                lines.append(f"- **근거**: {f['evidence']}")
            if f.get("remediation"):
                lines.append(f"- **권장 조치**: {f['remediation']}")
            urls = f.get("affected_urls") or ([f["url"]] if f.get("url") else [])
            if urls:
                lines.append(f"- **관련 URL**: {', '.join(urls[:3])}")
            lines.append("")

    if tp_findings:
        lines.append("## 2. 외부 리소스(3rd-Party) 참고 항목 — 타사 SDK/CDN (연동 방식 점검용)")
        lines.append("")
        for idx, f in enumerate(tp_findings, 1):
            sev = str(f.get("severity") or "info").upper()
            urls = f.get("affected_urls") or ([f["url"]] if f.get("url") else [])
            url_txt = f" — `{urls[0]}`" if urls else ""
            lines.append(f"- [{sev}] **{f.get('title', '')}** ({f.get('category', '')}){url_txt}")
        lines.append("")
    return "\n".join(lines)
