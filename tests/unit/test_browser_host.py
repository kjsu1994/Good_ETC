import os
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from pylauncher.browser_host import (
    PasswordVault,
    build_api_spec_markdown,
    build_curl_command,
    build_multi_curl_script,
    build_postman_collection_v21,
    build_ytdlp_command,
    classify_credential_change,
    classify_media_content_type,
    dpapi_decrypt,
    dpapi_encrypt,
    extract_media_kind,
    find_ffmpeg_binary,
    format_netscape_cookies,
    format_ram_mb,
    format_request_detail_text,
    get_process_tree_ram_bytes,
    is_blocked_resource,
    is_local_or_private_host,
    is_relevant_dev_request,
    is_suspicious_redirect,
    is_youtube_ad_request,
    normalize_credential_origin,
    normalize_media_url,
    normalize_navigation_input,
    parse_hls_master_best_variant,
    parse_hls_segments,
    parse_ytdlp_metadata,
    parse_ytdlp_progress,
    sanitize_headers_for_export,
    suggest_media_filename,
    summarize_ytdlp_error,
    upsert_credential,
)


class BrowserHostHelpersTest(unittest.TestCase):
    def test_normalize_navigation_input_urls_and_queries(self) -> None:
        self.assertEqual(
            normalize_navigation_input("https://github.com/kjsu1994/Good_ETC"),
            "https://github.com/kjsu1994/Good_ETC",
        )
        self.assertEqual(
            normalize_navigation_input("naver.com"),
            "https://naver.com",
        )
        self.assertEqual(
            normalize_navigation_input("localhost:8085/index.html"),
            "http://localhost:8085/index.html",
        )
        self.assertEqual(
            normalize_navigation_input("192.168.1.74:8080/redmine"),
            "http://192.168.1.74:8080/redmine",
        )
        self.assertIn(
            "google.com/search?q=",
            normalize_navigation_input("파이썬 경량 브라우저"),
        )
        self.assertIn(
            "search.naver.com/search.naver?query=",
            normalize_navigation_input("오늘 서울 날씨", search_engine="naver"),
        )

    def test_ad_and_tracker_blocking_preserves_local_and_first_party(self) -> None:
        self.assertTrue(
            is_blocked_resource("https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js", "news.naver.com")
        )
        self.assertTrue(
            is_blocked_resource("https://cdn.doubleclick.net/pixel.gif", "example.com")
        )
        self.assertTrue(
            is_blocked_resource("https://siape.veta.naver.com/fxshow", "www.naver.com")
        )
        # Never block local / LAN / same-host first-party assets
        self.assertFalse(
            is_blocked_resource("http://127.0.0.1:7000/app/core/ui.js", "127.0.0.1")
        )
        self.assertFalse(
            is_blocked_resource("http://192.168.1.146/Git/app.js", "192.168.1.146")
        )
        self.assertFalse(
            is_blocked_resource("https://github.com/assets/app.js", "github.com")
        )

    def test_suspicious_redirect_guard(self) -> None:
        # Disallowed schemes blocked even if user initiated
        self.assertTrue(is_suspicious_redirect("vbscript:msgbox(1)", "https://a.com", is_user_initiated=True))
        self.assertTrue(is_suspicious_redirect("ms-msdt:/id", "https://a.com", is_user_initiated=True))
        # Non-user-initiated hijack to ad network blocked
        self.assertTrue(
            is_suspicious_redirect("https://popads.net/click", "https://news.example.com", is_user_initiated=False)
        )
        # Normal OAuth / login redirect allowed
        self.assertFalse(
            is_suspicious_redirect("https://accounts.google.com/o/oauth2", "https://github.com", is_user_initiated=False)
        )
        # User-initiated click always allowed for http/https
        self.assertFalse(
            is_suspicious_redirect("https://www.naver.com", "https://github.com", is_user_initiated=True)
        )

    def test_ram_formatting_and_measurement(self) -> None:
        self.assertEqual(format_ram_mb(150 * 1024 * 1024), "150MB")
        self.assertEqual(format_ram_mb(1536 * 1024 * 1024), "1.5GB")
        self.assertTrue(is_local_or_private_host("127.0.0.1"))
        self.assertTrue(is_local_or_private_host("192.168.0.10"))
        self.assertFalse(is_local_or_private_host("google.com"))
        if os.name == "nt":
            self.assertGreater(get_process_tree_ram_bytes(), 5 * 1024 * 1024)

    def test_dpapi_vault_and_password_change_detection(self) -> None:
        self.assertEqual(
            normalize_credential_origin("https://NID.Naver.com/nidlogin.login?mode=form"),
            "https://nid.naver.com",
        )
        # Round-trip DPAPI encryption on Windows
        secret = b'{"user":"alice","pw":"S3cr3t!"}'
        enc = dpapi_encrypt(secret)
        if os.name == "nt":
            self.assertNotEqual(enc, secret)
        self.assertEqual(dpapi_decrypt(enc), secret)

        # Classify new -> unchanged -> updated (password changed)
        with tempfile.TemporaryDirectory() as tmp:
            vault_path = Path(tmp) / "vault.dpapi"
            vault = PasswordVault(vault_path)
            self.assertEqual(vault.classify("https://example.com/login", "alice", "pw1"), "new")
            vault.save_credential("https://example.com/login", "alice", "pw1")
            self.assertEqual(vault.classify("https://example.com/signin", "alice", "pw1"), "unchanged")
            self.assertEqual(vault.classify("https://example.com/signin", "alice", "pw2_new"), "updated")

            # Re-load from encrypted disk file & verify updated password persists
            vault.save_credential("https://example.com/signin", "alice", "pw2_new")
            reloaded = PasswordVault(vault_path)
            found = reloaded.find_for_origin("https://example.com/dashboard")
            self.assertEqual(len(found), 1)
            self.assertEqual(found[0]["password"], "pw2_new")
            reloaded.delete_credential("https://example.com", "alice")
            self.assertEqual(reloaded.find_for_origin("https://example.com"), [])

    def test_media_sniffer_and_hls_parsers(self) -> None:
        self.assertEqual(extract_media_kind("https://cdn.example.com/v/clip.mp4?token=1"), "VIDEO")
        self.assertEqual(extract_media_kind("https://cdn.example.com/live/master.m3u8"), "HLS")
        self.assertEqual(extract_media_kind("https://cdn.example.com/audio/bgm.mp3"), "AUDIO")
        self.assertEqual(extract_media_kind("https://cdn.example.com/live/seg001.ts"), "")
        self.assertEqual(extract_media_kind("blob:https://example.com/1234"), "")

        fname = suggest_media_filename("https://cdn.example.com/movie.mp4", 'My:Clip/Test?', "VIDEO")
        self.assertTrue(fname.endswith(".mp4"))
        self.assertNotIn(":", fname)
        self.assertNotIn("/", fname)

        master = (
            "#EXTM3U\n"
            "#EXT-X-STREAM-INF:BANDWIDTH=800000\n"
            "low/index.m3u8\n"
            "#EXT-X-STREAM-INF:BANDWIDTH=4500000\n"
            "hd/index.m3u8\n"
        )
        self.assertEqual(
            parse_hls_master_best_variant(master, "https://cdn.example.com/live/master.m3u8"),
            "https://cdn.example.com/live/hd/index.m3u8",
        )
        media_pl = "#EXTM3U\n#EXTINF:6.0,\nseg1.ts\n#EXTINF:6.0,\nseg2.ts\n"
        self.assertEqual(
            parse_hls_segments(media_pl, "https://cdn.example.com/live/hd/index.m3u8"),
            [
                "https://cdn.example.com/live/hd/seg1.ts",
                "https://cdn.example.com/live/hd/seg2.ts",
            ],
        )

    def test_dev_network_inspector_helpers_and_masking(self) -> None:
        raw_headers = {
            "Content-Type": "application/json",
            "Cookie": "JSESSIONID=secret123",
            "Authorization": "Bearer super-secret-jwt",
            "X-Custom": "hello",
            ":authority": "example.com",
        }
        safe = sanitize_headers_for_export(raw_headers)
        self.assertEqual(safe["Content-Type"], "application/json")
        self.assertEqual(safe["X-Custom"], "hello")
        self.assertEqual(safe["Cookie"], "{{cookie}}")
        self.assertEqual(safe["Authorization"], "{{auth_token}}")
        self.assertNotIn(":authority", safe)

        raw_unmasked = sanitize_headers_for_export(raw_headers, mask_sensitive=False)
        self.assertEqual(raw_unmasked["Cookie"], "JSESSIONID=secret123")
        self.assertEqual(raw_unmasked["Authorization"], "Bearer super-secret-jwt")

        self.assertTrue(is_relevant_dev_request("https://api.example.com/v1/items", "Fetch", "application/json"))
        self.assertFalse(is_relevant_dev_request("https://cdn.example.com/logo.png", "Image", "image/png"))

        entry = {
            "method": "POST",
            "status": 200,
            "url": "https://api.example.com/v1/items?page=2&sort=asc",
            "mime_type": "application/json",
            "request_headers": raw_headers,
            "request_body": '{"name":"GoodETC","qty":3}',
            "response_headers": {"Content-Type": "application/json"},
            "response_body": '{"ok":true}',
        }
        detail = format_request_detail_text(entry)
        self.assertIn("page = 2", detail)
        self.assertIn("{{cookie}}", detail)
        self.assertNotIn("secret123", detail)
        self.assertIn('"name": "GoodETC"', detail)

        curl = build_curl_command(entry)
        self.assertIn("curl -X POST", curl)
        self.assertIn("--data-raw", curl)
        self.assertNotIn("super-secret-jwt", curl)

        col = build_postman_collection_v21([entry], name="LocalTest")
        self.assertEqual(col["info"]["name"], "LocalTest")
        self.assertEqual(len(col["item"]), 1)
        req = col["item"][0]["request"]
        self.assertEqual(req["method"], "POST")
        self.assertEqual(req["url"]["query"][0]["key"], "page")
        self.assertEqual(req["body"]["mode"], "raw")

        # Scenario foldered Postman v2.1 + multi-cURL + API spec Markdown
        step_entries = [
            {**entry, "action_id": "act_1", "action_label": '🖱 클릭: "검색"'},
            {
                **entry,
                "method": "GET",
                "url": "https://api.example.com/v1/count",
                "action_id": "act_1",
                "action_label": '🖱 클릭: "검색"',
            },
            {
                **entry,
                "method": "PUT",
                "url": "https://api.example.com/v1/items/1",
                "action_id": "act_2",
                "action_label": '🖱 클릭: "저장"',
            },
        ]
        foldered = build_postman_collection_v21(step_entries, name="ScenarioTest")
        self.assertEqual(len(foldered["item"]), 2)
        self.assertIn("검색", foldered["item"][0]["name"])
        self.assertEqual(len(foldered["item"][0]["item"]), 2)
        self.assertIn("저장", foldered["item"][1]["name"])

        mcurl = build_multi_curl_script(step_entries)
        self.assertIn("# === Step 1:", mcurl)
        self.assertIn("# === Step 2:", mcurl)

        md = build_api_spec_markdown(step_entries)
        self.assertIn("## Step 1.", md)
        self.assertIn("### `PUT`", md)

    def test_youtube_first_party_ad_blocking_preserves_video_playback(self) -> None:
        # YouTube first-party ad/tracking endpoints should be blocked even on youtube.com
        self.assertTrue(
            is_youtube_ad_request("https://www.youtube.com/api/stats/ads?adunit=1")
        )
        self.assertTrue(
            is_blocked_resource("https://www.youtube.com/pagead/adview?ai=123", "www.youtube.com")
        )
        self.assertTrue(
            is_blocked_resource("https://www.youtube.com/ptracking?video_id=abc", "www.youtube.com")
        )
        self.assertTrue(
            is_blocked_resource("https://www.youtube.com/get_midroll_info?v=abc", "www.youtube.com")
        )
        # Actual video stream & player API must NOT be blocked at network level
        self.assertFalse(
            is_blocked_resource("https://rr1---sn-123.googlevideo.com/videoplayback?id=1", "www.youtube.com")
        )
        self.assertFalse(
            is_blocked_resource("https://www.youtube.com/youtubei/v1/player?key=abc", "www.youtube.com")
        )
        self.assertFalse(
            is_blocked_resource("https://www.youtube.com/watch?v=dQw4w9WgXcQ", "www.youtube.com")
        )

    def test_ytdlp_command_builder_cookies_and_error_summary(self) -> None:
        txt = format_netscape_cookies(
            [
                {
                    "domain": ".youtube.com",
                    "path": "/",
                    "secure": True,
                    "expires": 1893456000,
                    "name": "SID",
                    "value": "abc123",
                },
                {"domain": "", "name": "skip", "value": "x"},
            ]
        )
        self.assertIn("# Netscape HTTP Cookie File", txt)
        self.assertIn(".youtube.com\tTRUE\t/\tTRUE\t1893456000\tSID\tabc123", txt)
        self.assertNotIn("skip", txt)

        cmd_no_ffmpeg = build_ytdlp_command(
            "yt-dlp.exe",
            "https://www.youtube.com/watch?v=test123",
            "out.%(ext)s",
            ffmpeg_path=None,
            js_runtime="node",
            cookies_file="cookies.txt",
            referer="https://www.youtube.com/watch?v=test123",
            fallback_mode=False,
        )
        self.assertIn("--cookies", cmd_no_ffmpeg)
        self.assertIn("--js-runtimes", cmd_no_ffmpeg)
        self.assertIn("node", cmd_no_ffmpeg)
        self.assertIn("b[ext=mp4]/b/best", cmd_no_ffmpeg)

        cmd_ffmpeg = build_ytdlp_command(
            "yt-dlp.exe",
            "https://www.youtube.com/watch?v=test123",
            "out.%(ext)s",
            ffmpeg_path="C:\\ffmpeg\\ffmpeg.exe",
            fallback_mode=False,
        )
        self.assertIn("--merge-output-format", cmd_ffmpeg)
        self.assertIn("bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b", cmd_ffmpeg)

        cmd_fallback = build_ytdlp_command(
            "yt-dlp.exe",
            "https://www.youtube.com/watch?v=test123",
            "out.%(ext)s",
            ffmpeg_path="C:\\ffmpeg\\ffmpeg.exe",
            fallback_mode=True,
        )
        self.assertIn("--no-check-certificates", cmd_fallback)
        self.assertIn("youtube:player_client=android,web", cmd_fallback)
        self.assertIn("b[ext=mp4]/b/best", cmd_fallback)
        self.assertNotIn("--ffmpeg-location", cmd_fallback)

        self.assertIn(
            "봇 확인",
            summarize_ytdlp_error(["ERROR: [youtube] Sign in to confirm you're not a bot"], 1),
        )
        self.assertIn(
            "로그인/권한",
            summarize_ytdlp_error(["ERROR: [Instagram] Login required to view this video"], 1),
        )

    def test_ytdlp_metadata_and_progress_parsers(self) -> None:
        meta = parse_ytdlp_metadata(
            {
                "title": "Sample YouTube Video",
                "uploader": "TestChannel",
                "duration": 185,
                "thumbnail": "https://i.ytimg.com/vi/abc/hqdefault.jpg",
                "extractor_key": "Youtube",
                "webpage_url": "https://www.youtube.com/watch?v=abc",
                "formats": [
                    {"height": 1080, "vcodec": "avc1", "acodec": "none"},
                    {"height": 720, "vcodec": "avc1", "acodec": "mp4a"},
                    {"height": 360, "vcodec": "avc1", "acodec": "mp4a"},
                ],
            },
            ffmpeg_available=False,
        )
        self.assertEqual(meta["title"], "Sample YouTube Video")
        self.assertEqual(meta["duration"], "3:05")
        q_ids = [q["id"] for q in meta["qualities"]]
        self.assertIn("best", q_ids)
        self.assertIn("720p", q_ids)
        self.assertNotIn("1080p", q_ids)  # video-only skipped without ffmpeg
        self.assertIn("audio", q_ids)

        meta_ff = parse_ytdlp_metadata(
            {
                "title": "4K Video",
                "duration": 3661,
                "formats": [{"height": 1080, "vcodec": "avc1", "acodec": "none"}],
            },
            ffmpeg_available=True,
        )
        self.assertEqual(meta_ff["duration"], "1:01:01")
        self.assertIn("1080p", [q["id"] for q in meta_ff["qualities"]])

        prog = parse_ytdlp_progress("[download]  42.5% of 18.40MiB at 3.20MiB/s ETA 00:04")
        self.assertIsNotNone(prog)
        self.assertAlmostEqual(prog["percent"], 42.5)
        self.assertIsNone(parse_ytdlp_progress("[info] Extracting URL"))

        ff = find_ffmpeg_binary()
        if (ROOT / "pylauncher" / "bin" / "ffmpeg.exe").is_file():
            self.assertIsNotNone(ff)
            self.assertTrue(Path(ff).is_file())

    def test_normalize_media_url_strips_cdn_byte_ranges(self) -> None:
        raw = "https://scontent-gmp1-1.cdninstagram.com/o1/v/t16/f2/m86/vid.mp4?efg=abc&bytestart=0&byteend=524287&oe=1234"
        norm = normalize_media_url(raw)
        self.assertNotIn("bytestart=", norm)
        self.assertNotIn("byteend=", norm)
        self.assertIn("efg=abc", norm)
        self.assertIn("oe=1234", norm)
        self.assertEqual(
            normalize_media_url("https://cdn.example.com/movie.mp4?token=1"),
            "https://cdn.example.com/movie.mp4?token=1",
        )

    def test_classify_media_content_type_detects_extensionless_streams(self) -> None:
        self.assertEqual(
            classify_media_content_type(
                "application/vnd.apple.mpegurl; charset=utf-8",
                "https://cdn.example.com/stream/abc123?token=xyz",
            ),
            "HLS",
        )
        self.assertEqual(
            classify_media_content_type(
                "application/dash+xml",
                "https://cdn.example.com/manifest?id=1",
            ),
            "DASH",
        )
        self.assertEqual(
            classify_media_content_type(
                "video/mp4",
                "https://cdn.example.com/play?id=42",
            ),
            "VIDEO",
        )
        # Individual TS/M4S segments must be skipped
        self.assertEqual(
            classify_media_content_type(
                "video/mp2t",
                "https://cdn.example.com/seg01.ts",
            ),
            "",
        )
        self.assertEqual(
            classify_media_content_type(
                "video/mp4",
                "https://cdn.example.com/chunk01.m4s",
            ),
            "",
        )


if __name__ == "__main__":
    unittest.main()
