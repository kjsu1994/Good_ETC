import base64
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from pylauncher.security_audit import (
    audit_http_entry,
    format_security_report_markdown,
    parse_set_cookie_flags,
    summarize_session_audit,
)


def _fake_jwt(header: dict, payload: dict) -> str:
    def _b64(obj: dict) -> str:
        raw = json.dumps(obj, separators=(",", ":")).encode("utf-8")
        return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")

    return f"{_b64(header)}.{_b64(payload)}.sig"


class SecurityAuditTest(unittest.TestCase):
    def test_set_cookie_flags_never_expose_raw_values(self) -> None:
        secret = "SUPER_SECRET_SESSION_VALUE_987654"
        flags = parse_set_cookie_flags(
            [f"JSESSIONID={secret}; Path=/; SameSite=Lax"]
        )
        self.assertEqual(len(flags), 1)
        self.assertEqual(flags[0]["name"], "JSESSIONID")
        self.assertFalse(flags[0]["http_only"])
        self.assertFalse(flags[0]["secure"])
        self.assertEqual(flags[0]["same_site"], "Lax")
        self.assertNotIn(secret, json.dumps(flags))

        res = audit_http_entry(
            {
                "url": "https://dev.example.com/login",
                "status": 200,
                "mime_type": "text/html",
                "response_headers": {"Set-Cookie": f"JSESSIONID={secret}; Path=/"},
            }
        )
        self.assertNotIn(secret, json.dumps(res, ensure_ascii=False))
        ids = {f["id"] for f in res["findings"]}
        self.assertIn("cookie_no_httponly_jsessionid", ids)
        self.assertIn("cookie_no_secure_jsessionid", ids)
        self.assertIn("cookie_no_samesite_jsessionid", ids)

    def test_http_local_dev_reduces_noise_vs_public_http(self) -> None:
        local_res = audit_http_entry(
            {
                "url": "http://127.0.0.1:8080/api/health",
                "status": 200,
                "mime_type": "application/json",
                "response_headers": {"X-Content-Type-Options": "nosniff"},
            }
        )
        local_ids = {f["id"]: f["severity"] for f in local_res["findings"]}
        self.assertEqual(local_ids.get("http_local_dev"), "info")
        self.assertNotIn("http_cleartext", local_ids)
        self.assertNotIn("missing_hsts", local_ids)

        pub_res = audit_http_entry(
            {
                "url": "http://public-site.example.com/api/login",
                "status": 200,
                "mime_type": "application/json",
                "response_headers": {},
            }
        )
        pub_ids = {f["id"]: f["severity"] for f in pub_res["findings"]}
        self.assertEqual(pub_ids.get("http_cleartext"), "high")

    def test_cors_query_leak_stacktrace_and_jwt_detection(self) -> None:
        tok = _fake_jwt({"alg": "none", "typ": "JWT"}, {"sub": "u1"})
        res = audit_http_entry(
            {
                "url": "https://api.example.com/v1/user?api_key=abc123",
                "status": 500,
                "mime_type": "application/json",
                "request_headers": {"Authorization": f"Bearer {tok}"},
                "response_headers": {
                    "Access-Control-Allow-Origin": "*",
                    "Access-Control-Allow-Credentials": "true",
                    "X-Powered-By": "Express",
                },
                "response_body": "Traceback (most recent call last):\n  File 'app.py', line 12",
            }
        )
        ids = {f["id"] for f in res["findings"]}
        self.assertIn("query_sensitive_param", ids)
        self.assertIn("cors_wildcard_credentials", ids)
        self.assertIn("server_version_disclosure", ids)
        self.assertIn("jwt_alg_none", ids)
        self.assertIn("jwt_no_exp", ids)
        self.assertTrue(any(fid.startswith("error_leak_") for fid in ids))
        self.assertEqual(res["grade"], "F")

    def test_session_summary_and_markdown_report(self) -> None:
        summary = summarize_session_audit(
            [
                {
                    "url": "https://app.example.com/",
                    "status": 200,
                    "mime_type": "text/html",
                    "response_headers": {},
                }
            ],
            dom_findings=[
                {
                    "id": "dom_mixed_content",
                    "category": "전송 보안",
                    "severity": "high",
                    "title": "HTTPS 페이지 내 HTTP 리소스 혼용",
                    "evidence": "img: http://cdn.example.com/a.png",
                    "remediation": "HTTPS로 변경",
                    "owasp": "A02:2021",
                    "url": "https://app.example.com/",
                }
            ],
        )
        self.assertGreaterEqual(summary["counts"]["high"], 1)
        md = format_security_report_markdown(summary, "https://app.example.com/")
        self.assertIn("Good ETC 패시브 웹 보안 진단 리포트", md)
        self.assertIn("HTTPS 페이지 내 HTTP 리소스 혼용", md)

    def test_false_positive_reduction_for_csrf_cookie_and_pagination_tokens(self) -> None:
        res = audit_http_entry(
            {
                "url": "https://app.example.com/api/list?nextPageToken=abc123&pageToken=xyz&password=",
                "status": 200,
                "mime_type": "application/json",
                "response_headers": {
                    "Strict-Transport-Security": "max-age=31536000",
                    "X-Content-Type-Options": "nosniff",
                    "Set-Cookie": "XSRF-TOKEN=abc; Path=/; Secure; SameSite=Lax\ntheme=dark; Path=/; Secure; SameSite=Lax",
                },
            }
        )
        ids = {f["id"]: f["severity"] for f in res["findings"]}
        # Pagination cursor tokens and empty query values must not trigger sensitive-query HIGH
        self.assertNotIn("query_sensitive_param", ids)
        # Double-submit CSRF cookie intentionally readable by JS must not be flagged missing HttpOnly
        self.assertNotIn("cookie_no_httponly_xsrf-token", ids)
        # Non-session UI cookie missing HttpOnly should only be info, not medium/high
        self.assertEqual(ids.get("cookie_no_httponly_theme"), "info")
        self.assertEqual(res["grade"], "A")

    def test_first_party_vs_third_party_separation(self) -> None:
        summary = summarize_session_audit(
            [
                {
                    "url": "https://docky.co.kr/app/home",
                    "status": 200,
                    "mime_type": "application/json",
                    "response_headers": {
                        "Strict-Transport-Security": "max-age=31536000",
                        "X-Content-Type-Options": "nosniff",
                    },
                },
                {
                    "url": "https://kr-col-ext.nelo.navercorp.com/_store",
                    "status": 200,
                    "mime_type": "application/json",
                    "response_headers": {
                        "Access-Control-Allow-Origin": "*",
                        "Access-Control-Allow-Credentials": "true",
                    },
                },
            ],
            page_url="https://docky.co.kr/app/home",
        )
        # 3rd-party CORS warning must NOT lower 1st-party grade
        self.assertEqual(summary["grade"], "A")
        self.assertEqual(summary["first_party_requests"], 1)
        self.assertEqual(summary["third_party_requests"], 1)
        self.assertEqual(len(summary["findings"]), 0)
        self.assertTrue(
            any(f["id"] == "cors_wildcard_credentials" for f in summary["third_party_findings"])
        )
        md = format_security_report_markdown(summary, "https://docky.co.kr/app/home")
        self.assertIn("외부 리소스(3rd-Party) 참고 항목", md)

    def test_cookie_dedup_scoring_ui_cookies_and_ambiguous_token_query(self) -> None:
        # Many UI cookies + multiple session cookies should NOT drop score to 0 via duplicate penalty
        res = audit_http_entry(
            {
                "url": "https://gw.example.com/ngw/sign/auth?token=abc123",
                "status": 200,
                "mime_type": "application/json",
                "response_headers": {
                    "Strict-Transport-Security": "max-age=31536000",
                    "X-Content-Type-Options": "nosniff",
                    "Set-Cookie": "\n".join(
                        [
                            "GWV=1; Path=/",
                            "auto_save_id=1; Path=/",
                            "app_product=mail; Path=/",
                            "JSESSIONID=s1; Path=/",
                            "hmail_key=s2; Path=/",
                        ]
                    ),
                },
            }
        )
        ids = {f["id"]: f["severity"] for f in res["findings"]}
        # UI cookies must be info (0 penalty)
        self.assertEqual(ids.get("cookie_no_httponly_gwv"), "info")
        self.assertEqual(ids.get("cookie_no_httponly_auto_save_id"), "info")
        self.assertEqual(ids.get("cookie_no_secure_app_product"), "info")
        # Short ambiguous token is medium (needs verification), not high
        self.assertEqual(ids.get("query_ambiguous_token_param"), "medium")
        self.assertNotIn("query_sensitive_param", ids)
        # Rule-group deduplication keeps score realistic (> 40 instead of 0)
        self.assertGreater(res["score"], 40)

        # Long high-entropy token in query must still be HIGH with masked URL and clear evidence
        secret_tok = "AbCdEf1234567890GhIjKlMnOpQr9999"
        high_tok_res = audit_http_entry(
            {
                "url": f"https://gw.example.com/api?token={secret_tok}",
                "status": 200,
                "mime_type": "application/json",
                "response_headers": {},
            }
        )
        high_ids = {f["id"]: f["severity"] for f in high_tok_res["findings"]}
        self.assertEqual(high_ids.get("query_sensitive_param"), "high")
        q_finding = next(f for f in high_tok_res["findings"] if f["id"] == "query_sensitive_param")
        self.assertIn("영숫자 토큰 형태 감지", q_finding["evidence"])
        self.assertIn("token=***", q_finding["url"])
        self.assertNotIn(secret_tok, json.dumps(high_tok_res, ensure_ascii=False))

    def test_passive_header_penalty_cap_and_score_breakdown(self) -> None:
        # Missing only passive security headers on HTML should not plummet to F
        summary = summarize_session_audit(
            [
                {
                    "url": "https://app.example.com/index.html",
                    "status": 200,
                    "mime_type": "text/html",
                    "response_headers": {"Server": "nginx/1.24.0"},
                }
            ],
            page_url="https://app.example.com/index.html",
        )
        self.assertEqual(summary["counts"]["high"], 0)
        self.assertGreaterEqual(summary["score"], 76)
        self.assertIn("보안헤더", summary["score_breakdown"])
        self.assertIn("상한 -24", summary["score_breakdown"])


if __name__ == "__main__":
    unittest.main()
