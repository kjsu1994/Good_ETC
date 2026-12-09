# tests/unit/test_target_crawler.py
import json
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from pylauncher.activeauto.target_crawler import CrawlConfig, TargetCrawler


class _MockTargetHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        return  # 테스트 로그 노이즈 억제

    def do_GET(self):
        if self.path == "/":
            html = """
            <html><body>
              <a href="/items?category=bag&page=1">Items</a>
              <form action="/login" method="post">
                <input type="text" name="username" required />
                <input type="password" name="password" />
              </form>
              <script src="/static/app.js"></script>
              <script>
                $.ajax({ url: '/api/order/check.do', type: 'post', data: { orderNo: '100' } });
              </script>
            </body></html>
            """
            self._send(200, "text/html; charset=utf-8", html)
        elif self.path.startswith("/items"):
            self._send(200, "text/html; charset=utf-8", "<a href='/items?category=bag&page=2'>Next</a>")
        elif self.path == "/static/app.js":
            js = """
            fetch('/api/user?id=1', { method: 'GET' });
            axios.delete('/api/user/1');
            """
            self._send(200, "application/javascript", js)
        elif self.path == "/openapi.json":
            spec = {
                "openapi": "3.0.0",
                "paths": {
                    "/api/v1/profile": {
                        "put": {
                            "parameters": [{"name": "lang", "in": "query"}],
                            "requestBody": {
                                "content": {
                                    "application/json": {
                                        "schema": {"properties": {"nickname": {}, "role": {}}}
                                    }
                                }
                            },
                        }
                    }
                },
            }
            self._send(200, "application/json", json.dumps(spec))
        else:
            self._send(404, "text/plain", "not found")

    def _send(self, code: int, ctype: str, body: str):
        raw = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


class TestTargetCrawler(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = HTTPServer(("127.0.0.1", 0), _MockTargetHandler)
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def test_crawls_forms_params_js_and_openapi(self):
        base = f"http://127.0.0.1:{self.port}"
        res = TargetCrawler(CrawlConfig(start_url=base, delay_ms=0)).run()

        by_key = {(t["method"], t["path"]): t for t in res["targets"]}

        # 1) URL 쿼리 파라미터 병합 확인
        self.assertIn(("GET", "/items"), by_key)
        self.assertEqual(set(by_key[("GET", "/items")]["query_params"]["page"]), {"1", "2"})

        # 2) Form 필드 수집 확인
        self.assertIn(("POST", "/login"), by_key)
        self.assertEqual(set(by_key[("POST", "/login")]["body_params"]), {"username", "password"})

        # 3) 인라인/외부 JS API 추출 확인
        self.assertIn(("POST", "/api/order/check.do"), by_key)
        self.assertIn("orderNo", by_key[("POST", "/api/order/check.do")]["body_params"])
        self.assertIn(("GET", "/api/user"), by_key)
        self.assertIn("id", by_key[("GET", "/api/user")]["query_params"])
        self.assertIn(("DELETE", "/api/user/1"), by_key)

        # 4) OpenAPI 명세 추출 확인
        self.assertIn(("PUT", "/api/v1/profile"), by_key)
        self.assertIn("lang", by_key[("PUT", "/api/v1/profile")]["query_params"])
        self.assertIn("role", by_key[("PUT", "/api/v1/profile")]["body_params"])


if __name__ == "__main__":
    unittest.main()