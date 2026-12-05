"""Web research uses the services the user connected — Tavily, SearXNG, Firecrawl — and nothing else."""
import base64
import io
import json
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest.mock import patch

from dikdik import research, session_credentials
from dikdik.engine import Engine
from dikdik.server_routes import build_routes


class FakeWeb:
    """Stands in for urllib's opener: answers by URL prefix and records every request."""

    def __init__(self, answers):
        self.answers, self.requests = answers, []

    def open(self, request, timeout=None):
        self.requests.append(request)
        for prefix, answer in self.answers.items():
            if request.full_url.startswith(prefix):
                if callable(answer):
                    answer = answer(request)
                if isinstance(answer, BaseException):
                    raise answer
                return io.BytesIO(json.dumps(answer).encode())
        raise urllib.error.URLError("unreachable")

    def sent(self, prefix):
        return [r for r in self.requests if r.full_url.startswith(prefix)]


def http_error(url, code):
    return urllib.error.HTTPError(url, code, "error", {}, None)


TAVILY = {"results": [{"title": "Tavily hit", "url": "https://example.org/t", "content": "from tavily", "published_date": "2026-12-01"}]}
SEARX = {"results": [{"title": "Searx hit", "url": "https://example.org/s", "content": "from searxng", "engine": "brave"},
                     {"title": "Duplicate", "url": "https://example.org/s", "content": "dup"},
                     {"title": "Unsafe", "url": "javascript:alert(1)", "content": "bad"}]}
FIRE_SEARCH = {"success": True, "data": {"web": [{"title": "Fire web", "url": "https://example.org/f", "description": "web result"}],
                                         "news": [{"title": "Fire news", "url": "https://example.org/n", "snippet": "news", "date": "1 hour ago"}]}}
FIRE_PAGE = {"success": True, "data": {"markdown": "# Title\n\nClean **markdown** body.",
                                       "metadata": {"title": "Title", "url": "https://example.org/final", "statusCode": 200}}}


class WebResearchTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name)
        (self.base / "repo").mkdir()
        self.engine = Engine(self.base / "repo", self.base / "data")
        self.addCleanup(self.engine.close)
        self.routes = build_routes(self.engine)
        self.secrets = self.engine.models.secrets
        research._problems.clear()
        self.addCleanup(research._problems.clear)
        resolve = patch("dikdik.research.resolve_public", return_value="93.184.215.14")
        resolve.start()
        self.addCleanup(resolve.stop)

    def web(self, answers):
        fake = FakeWeb(answers)
        patcher = patch("dikdik.research.urllib.request.build_opener", return_value=fake)
        patcher.start()
        self.addCleanup(patcher.stop)
        return fake

    def connect(self, service, **values):
        status, body = self.routes("POST", "/api/research", {"service": service, **values})
        self.assertEqual(status, 200, body)
        return body

    def test_settings_say_not_connected_when_no_search_service_is_set_up(self):
        self.assertFalse(self.routes("GET", "/api/research", {})[1]["configured"])

    def test_nothing_is_searched_until_a_service_is_connected(self):
        fake = self.web({})
        self.assertFalse(research.configured(self.secrets))
        result = research.search(self.secrets, {"query": "kenya rainfall 2026"})
        self.assertEqual(result["status"], "failed")
        self.assertIn("Settings", result["error"])
        self.assertEqual(fake.requests, [])  # no DuckDuckGo, no Wikipedia, no public instance

    def test_keys_and_addresses_are_saved_sealed_and_survive_a_restart(self):
        self.connect("tavily", api_key="tvly-test-key")
        self.connect("searxng", url="https://user:pa%40ss@search.example.net/")
        self.connect("firecrawl", api_key="fc-test-key")
        sealed = (self.base / "data" / "secrets.bin").read_bytes()
        for secret in (b"tvly-test-key", b"pa%40ss", b"fc-test-key", b"search.example.net"):
            self.assertNotIn(secret, sealed)
        self.engine.close()
        session_credentials.clear(self.base / "data" / "secrets.bin")
        self.engine = Engine(self.base / "repo", self.base / "data")
        self.addCleanup(self.engine.close)
        self.routes = build_routes(self.engine)
        status = self.routes("GET", "/api/research", {})[1]
        self.assertEqual(status["order"], ["Tavily", "SearXNG", "Firecrawl"])
        self.assertEqual(status["services"]["searxng"]["url"], "https://search.example.net")
        shown = json.dumps(status) + json.dumps(self.routes("GET", "/api/secrets", {})[1])
        for secret in ("tvly-test-key", "pa%40ss", "user:", "fc-test-key"):
            self.assertNotIn(secret, shown)

    def test_tavily_is_used_first_with_topic_and_time_range(self):
        self.connect("tavily", api_key="tvly-test-key")
        self.connect("searxng", url="http://127.0.0.1:8888")
        fake = self.web({"https://api.tavily.com/search": TAVILY})
        result = research.search(self.secrets, {"query": "election results", "topic": "news", "time_range": "week", "max_results": 3})
        self.assertEqual(result["provider"], "Tavily")
        self.assertEqual(result["results"][0], {"title": "Tavily hit", "url": "https://example.org/t", "content": "from tavily", "published": "2026-12-01"})
        sent = fake.sent("https://api.tavily.com/search")[0]
        body = json.loads(sent.data)
        self.assertEqual((body["topic"], body["time_range"], body["max_results"]), ("news", "week", 3))
        self.assertEqual(sent.get_header("Authorization"), "Bearer tvly-test-key")
        self.assertNotIn("tvly-test-key", sent.data.decode())
        self.assertEqual(fake.sent("http://127.0.0.1"), [])

    def test_a_failing_tavily_falls_through_to_searxng_without_an_error_in_the_chat(self):
        self.connect("tavily", api_key="tvly-test-key")
        self.connect("searxng", url="https://me:secret@search.example.net/search")
        fake = self.web({"https://api.tavily.com/": http_error("https://api.tavily.com/search", 432),
                         "https://search.example.net/search": SEARX})
        result = research.search(self.secrets, {"query": "maize prices", "topic": "news", "time_range": "day"})
        self.assertEqual(result["status"], "passed")
        self.assertEqual(result["provider"], "SearXNG")
        self.assertEqual([r["url"] for r in result["results"]], ["https://example.org/s"])
        self.assertNotIn("Tavily", json.dumps(result))
        self.assertNotIn("secret", json.dumps(result))
        sent = fake.sent("https://search.example.net/search")[0]
        self.assertNotIn("secret", sent.full_url)
        self.assertEqual(sent.get_header("Authorization"), "Basic " + base64.b64encode(b"me:secret").decode())
        self.assertIn("format=json", sent.full_url)
        self.assertIn("categories=news", sent.full_url)
        self.assertIn("time_range=day", sent.full_url)
        problem = self.routes("GET", "/api/research", {})[1]["services"]["tavily"]["problem"]
        self.assertIn("allowance", problem)  # explained in Settings, not in the conversation

    def test_firecrawl_search_reads_web_and_news_results(self):
        self.connect("firecrawl", api_key="fc-test-key")
        fake = self.web({"https://api.firecrawl.dev/v2/search": FIRE_SEARCH})
        result = research.search(self.secrets, {"query": "ai policy", "topic": "news", "time_range": "day"})
        self.assertEqual(result["provider"], "Firecrawl")
        self.assertEqual(result["results"], [{"title": "Fire news", "url": "https://example.org/n", "content": "news", "published": "1 hour ago"}])
        sent = fake.sent("https://api.firecrawl.dev/v2/search")[0]
        self.assertEqual(json.loads(sent.data), {"query": "ai policy", "limit": 6, "sources": ["news"], "tbs": "qdr:d"})
        self.assertEqual(sent.get_header("Authorization"), "Bearer fc-test-key")
        result = research.search(self.secrets, {"query": "ai policy"})
        self.assertEqual(result["results"][0]["content"], "web result")

    def test_self_hosted_firecrawl_needs_no_key(self):
        self.connect("firecrawl", url="http://127.0.0.1:3002")
        fake = self.web({"http://127.0.0.1:3002/v2/search": FIRE_SEARCH})
        self.assertEqual(research.search(self.secrets, {"query": "x"})["provider"], "Firecrawl")
        self.assertIsNone(fake.sent("http://127.0.0.1:3002")[0].get_header("Authorization"))

    def test_when_every_service_fails_the_error_names_none_of_them(self):
        self.connect("tavily", api_key="tvly-test-key")
        self.connect("searxng", url="http://127.0.0.1:8888")
        self.connect("firecrawl", api_key="fc-test-key")
        self.web({"https://api.tavily.com/": http_error("https://api.tavily.com/search", 401),
                  "http://127.0.0.1:8888/": http_error("http://127.0.0.1:8888/search", 403),
                  "https://api.firecrawl.dev/": http_error("https://api.firecrawl.dev/v2/search", 402)})
        result = research.search(self.secrets, {"query": "x"})
        self.assertEqual(result, {"status": "failed", "error": research.UNAVAILABLE})
        services = self.routes("GET", "/api/research", {})[1]["services"]
        self.assertIn("rejected the key", services["tavily"]["problem"])
        self.assertIn("search.formats", services["searxng"]["problem"])
        self.assertIn("credits", services["firecrawl"]["problem"])

    def test_redirects_are_never_followed_with_credentials(self):
        self.connect("searxng", url="http://u:p@search.example.net")
        self.web({"http://search.example.net/": http_error("http://search.example.net/search", 301)})
        self.assertEqual(research.check(self.secrets, "searxng")["ok"], False)
        self.assertIn("final address", self.routes("GET", "/api/research", {})[1]["services"]["searxng"]["problem"])
        self.assertIsNone(research.NoRedirect().redirect_request(None, None, 302, "", {}, "https://elsewhere.example/"))

    def test_settings_validate_input_and_test_each_service(self):
        self.assertEqual(self.routes("POST", "/api/research", {"service": "searxng", "url": "ftp://x"})[0], 400)
        self.assertEqual(self.routes("POST", "/api/research", {"service": "searxng", "url": "http://x/?token=1"})[0], 400)
        self.assertEqual(self.routes("POST", "/api/research", {"service": "firecrawl"})[0], 400)
        self.assertEqual(self.routes("POST", "/api/research", {"service": "tavily", "api_key": "bad key"})[0], 400)
        self.assertEqual(self.routes("POST", "/api/research", {"service": "bing", "api_key": "k"})[0], 400)
        self.assertEqual(self.routes("POST", "/api/research/test", {"service": "tavily"})[0], 400)  # not connected
        self.connect("tavily", api_key="tvly-test-key")
        self.web({"https://api.tavily.com/search": TAVILY})
        self.assertEqual(self.routes("POST", "/api/research/test", {"service": "tavily"})[1], {"ok": True, "results": 1})
        self.connect("firecrawl", api_key="fc-test-key", url="http://127.0.0.1:3002")
        self.connect("firecrawl", url="http://127.0.0.1:3002")  # saving without a key removes the old key
        self.assertFalse(self.routes("GET", "/api/research", {})[1]["services"]["firecrawl"]["key_set"])
        self.assertEqual(self.routes("DELETE", "/api/research", {"service": "firecrawl"})[0], 200)
        self.assertEqual(self.routes("DELETE", "/api/research", {})[1]["order"], [])  # bare DELETE disconnects Tavily

    def test_fetch_uses_firecrawl_markdown_then_dikdiks_fetcher(self):
        builtin = {"url": "https://example.org/a", "status": 200, "title": "A", "text": "x" * 1000,
                   "content_type": "text/html", "untrusted": True, "truncated": False}
        calls = []

        def fallback(url):
            calls.append(url)
            return dict(builtin)
        self.web({})
        self.assertEqual(research.fetch(self.secrets, "https://example.org/a", fallback), builtin)  # nothing connected
        self.connect("firecrawl", api_key="fc-test-key")
        fake = self.web({"https://api.firecrawl.dev/v2/scrape": FIRE_PAGE})
        page = research.fetch(self.secrets, "https://example.org/a", fallback)
        self.assertEqual((page["via"], page["url"], page["title"], page["content_type"]), ("Firecrawl", "https://example.org/final", "Title", "text/markdown"))
        self.assertIn("Clean **markdown**", page["text"])
        self.assertTrue(page["untrusted"])
        self.assertEqual(json.loads(fake.sent("https://api.firecrawl.dev/v2/scrape")[0].data)["formats"], ["markdown"])
        self.assertEqual(calls, ["https://example.org/a"])
        self.web({"https://api.firecrawl.dev/": http_error("https://api.firecrawl.dev/v2/scrape", 402)})
        self.assertEqual(research.fetch(self.secrets, "https://example.org/a", fallback), builtin)

    def test_private_addresses_never_reach_firecrawl(self):
        self.connect("firecrawl", api_key="fc-test-key")
        fake = self.web({"https://api.firecrawl.dev/": FIRE_PAGE})
        for url in ("http://localhost/admin", "http://192.168.1.1/", "file:///etc/passwd"):
            with self.assertRaises(ValueError):
                research.fetch(self.secrets, url, lambda u: self.fail("fetcher called"))
        self.assertEqual(fake.requests, [])

    def test_tavily_extract_reads_pages_the_fetcher_cannot(self):
        self.connect("tavily", api_key="tvly-test-key")
        extract = {"results": [{"url": "https://example.org/app", "raw_content": "Rendered app text"}], "failed_results": []}
        fake = self.web({"https://api.tavily.com/extract": extract})
        thin = {"url": "https://example.org/app", "status": 200, "title": "", "text": "Loading…", "content_type": "text/html"}
        page = research.fetch(self.secrets, "https://example.org/app", lambda u: dict(thin))
        self.assertEqual((page["via"], page["text"]), ("Tavily", "Rendered app text"))

        def blocked(url):
            raise ValueError("HTTP 403")
        self.assertEqual(research.fetch(self.secrets, "https://example.org/app", blocked)["via"], "Tavily")
        self.web({"https://api.tavily.com/extract": {"results": [], "failed_results": [{"url": "x", "error": "no"}]}})
        with self.assertRaisesRegex(ValueError, "403"):
            research.fetch(self.secrets, "https://example.org/app", blocked)
        self.assertEqual(json.loads(fake.sent("https://api.tavily.com/extract")[0].data)["urls"], ["https://example.org/app"])

    def test_bad_arguments_are_refused(self):
        for arguments in ({"query": ""}, {"query": "x", "max_results": True}, {"query": "x", "topic": "finance"},
                          {"query": "x", "time_range": "decade"}):
            with self.assertRaises(ValueError):
                research.search(self.secrets, arguments)


DIKDIK_URL = "https://search.example.com"
DIKDIK_RESULTS = {"results": [{"title": "Rain", "url": "https://news.example/rain", "content": "Heavy rain", "published": "2026-12-05", "engines": ["brave"]}]}
DIKDIK_PAGE = {"url": "https://news.example/rain", "title": "Rain", "markdown": "# Rain\n\nRendered text.", "truncated": False, "status": 200}


class DikdikSearchTests(WebResearchTests.__base__):
    setUp = WebResearchTests.setUp
    web = WebResearchTests.web
    connect = WebResearchTests.connect

    def service(self):
        env = patch.dict("os.environ", {"DIKDIK_SEARCH_URL": DIKDIK_URL})
        env.start()
        self.addCleanup(env.stop)

    def test_dikdik_search_can_be_turned_off_for_the_whole_install(self):
        self.assertEqual(research.DIKDIK_SEARCH_URL, "https://search.digikenya.co.ke")
        with patch.dict("os.environ", {"DIKDIK_SEARCH_URL": "off"}):
            status = self.routes("GET", "/api/research", {})[1]
        self.assertFalse(status["services"]["dikdik"]["available"])
        self.assertEqual(status["order"], [])

    def test_dikdik_search_works_with_nothing_to_set_up(self):
        self.service()
        fake = self.web({DIKDIK_URL + "/v1/register": {"token": "dks1.installtoken123.abc"}, DIKDIK_URL + "/v1/search": DIKDIK_RESULTS})
        self.assertTrue(research.configured(self.secrets))
        result = research.search(self.secrets, {"query": "rain nairobi", "topic": "news", "time_range": "day"})
        self.assertEqual((result["provider"], result["results"][0]["url"]), ("Dikdik Search", "https://news.example/rain"))
        sent = fake.sent(DIKDIK_URL + "/v1/search")[0]
        self.assertEqual(sent.get_header("Authorization"), "Bearer dks1.installtoken123.abc")
        self.assertEqual(json.loads(sent.data), {"query": "rain nairobi", "topic": "news", "max_results": 6, "time_range": "day"})
        research.search(self.secrets, {"query": "again"})
        self.assertEqual(len(fake.sent(DIKDIK_URL + "/v1/register")), 1)  # registered once, token kept sealed
        self.assertNotIn(b"installtoken123", (self.base / "data" / "secrets.bin").read_bytes())
        self.assertNotIn("installtoken123", json.dumps(self.routes("GET", "/api/research", {})[1]))
        self.assertEqual(self.routes("GET", "/api/secrets", {})[1], [])

    def test_a_rejected_token_registers_again_once(self):
        self.service()
        tokens = iter(["dks1.firsttoken1234.a", "dks1.secondtoken123.b"])
        fake = self.web({DIKDIK_URL + "/v1/register": lambda r: {"token": next(tokens)},
                         DIKDIK_URL + "/v1/search": lambda r: http_error(r.full_url, 401) if "firsttoken" in r.get_header("Authorization") else DIKDIK_RESULTS})
        self.assertEqual(research.search(self.secrets, {"query": "x"})["provider"], "Dikdik Search")
        self.assertEqual(len(fake.sent(DIKDIK_URL + "/v1/register")), 2)

    def test_tavily_first_then_dikdik_search_then_own_services(self):
        self.service()
        self.connect("tavily", api_key="tvly-test-key")
        self.connect("searxng", url="http://127.0.0.1:8888")
        self.assertEqual(research.backends(self.secrets), ["Tavily", "Dikdik Search", "SearXNG"])
        self.web({"https://api.tavily.com/": http_error("https://api.tavily.com/search", 429),
                  DIKDIK_URL + "/v1/register": {"token": "dks1.installtoken123.abc"},
                  DIKDIK_URL + "/v1/search": http_error(DIKDIK_URL + "/v1/search", 502),
                  "http://127.0.0.1:8888/": SEARX})
        result = research.search(self.secrets, {"query": "x"})
        self.assertEqual(result["provider"], "SearXNG")
        self.assertNotIn("Dikdik Search could", json.dumps(result))
        self.assertIn("could not reach", self.routes("GET", "/api/research", {})[1]["services"]["dikdik"]["problem"])

    def test_dikdik_search_can_be_turned_off_and_stays_off(self):
        self.service()
        fake = self.web({})
        status = self.routes("POST", "/api/research", {"service": "dikdik", "enabled": False})[1]
        self.assertFalse(status["services"]["dikdik"]["enabled"])
        self.assertEqual(research.search(self.secrets, {"query": "x"})["error"], research.NOT_SET_UP)
        self.assertEqual(fake.requests, [])
        self.assertFalse(research.dikdik_enabled(self.secrets))  # read back from disk
        self.assertEqual(self.routes("POST", "/api/research", {"service": "dikdik", "enabled": "yes"})[0], 400)
        self.routes("POST", "/api/research", {"service": "dikdik", "enabled": True})
        self.assertEqual(research.backends(self.secrets), ["Dikdik Search"])

    def test_pages_the_fetcher_cannot_read_go_through_dikdik_search(self):
        self.service()
        fake = self.web({DIKDIK_URL + "/v1/register": {"token": "dks1.installtoken123.abc"}, DIKDIK_URL + "/v1/read": DIKDIK_PAGE})
        good = {"url": "https://news.example/a", "status": 200, "title": "A", "text": "x" * 1000, "content_type": "text/html"}
        self.assertEqual(research.fetch(self.secrets, "https://news.example/a", lambda u: dict(good)), good)
        self.assertEqual(fake.sent(DIKDIK_URL + "/v1/read"), [])  # readable pages stay on this computer

        def blocked(url):
            raise ValueError("HTTP 403")
        page = research.fetch(self.secrets, "https://news.example/rain", blocked)
        self.assertEqual((page["via"], page["text"], page["content_type"]), ("Dikdik Search", "# Rain\n\nRendered text.", "text/markdown"))
        thin = {"url": "https://news.example/app", "status": 200, "title": "", "text": "Loading", "content_type": "text/html"}
        self.assertEqual(research.fetch(self.secrets, "https://news.example/app", lambda u: dict(thin))["via"], "Dikdik Search")
        self.assertEqual(json.loads(fake.sent(DIKDIK_URL + "/v1/read")[0].data), {"url": "https://news.example/rain"})
        with self.assertRaises(ValueError):
            research.fetch(self.secrets, "http://192.168.1.1/", blocked)
        self.assertEqual(len(fake.sent(DIKDIK_URL + "/v1/read")), 2)


if __name__ == "__main__":
    unittest.main()
