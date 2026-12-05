"""Web pages cost the model only what it reads: main content, a window at a time, shortened once used."""

import base64
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from dikdik import tool_output
from dikdik.agent import WEB_FETCH_TOOL, _model_text
from dikdik.engine import Engine
from dikdik.host_browser import page_text
from dikdik.interactive_browser import web_fetch

ARTICLE = ("<html><head><title>Python 3.14 release</title></head><body>"
           "<div class='cookie-banner'>We use cookies to improve your experience. Accept all cookies</div>"
           "<header><a href='/'>Home</a><a href='/about'>About</a><a href='/downloads'>Downloads</a></header>"
           "<nav><ul><li><a href='/a'>Docs</a></li><li><a href='/b'>Community</a></li></ul></nav>"
           "<main><h1>Python 3.14.0</h1><p>Python 3.14 adds template strings and deferred annotations.</p>"
           "<p>Free-threaded builds are now officially supported.</p></main>"
           "<aside>Sponsored by Example Corp</aside>"
           "<footer>Copyright 2026 Python Software Foundation. Privacy policy</footer></body></html>")


def page(chars: int) -> str:
    line = "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor.\n"
    return (line * (chars // len(line) + 1))[:chars]


class MainContentTests(unittest.TestCase):
    def test_reader_text_drops_navigation_cookie_banners_and_footers(self):
        title, text = page_text(ARTICLE, main=True)
        self.assertEqual(title, "Python 3.14 release")
        self.assertIn("template strings", text)
        self.assertIn("Free-threaded", text)
        for noise in ("cookies", "Downloads", "Community", "Sponsored", "Copyright"):
            self.assertNotIn(noise, text)

    def test_reader_text_without_main_drops_repeated_link_lists(self):
        links = "".join(f"<div><a href='/t{i}'>Topic {i}</a></div>" for i in range(30))
        markup = (f"<body><div class='content'>{links}<h2>Install</h2>"
                  "<p>Run the installer and tick <a href='/path'>Add to PATH</a> before you continue.</p></div></body>")
        _, text = page_text(markup, main=True)
        self.assertNotIn("Topic 7", text)
        self.assertIn("Run the installer and tick Add to PATH before you continue.", text)

    def test_reader_text_keeps_the_whole_page_when_main_content_is_too_small(self):
        markup = ("<body><main><p>Hi</p></main><div><p>" + "The real article body sits outside main. " * 20 + "</p></div></body>")
        _, text = page_text(markup, main=True)
        self.assertIn("The real article body", text)

    def test_main_region_survives_nested_elements_and_unclosed_list_items(self):
        markup = ("<body><div class='related' role='navigation'><a href='/'>Index</a></div>"
                  "<div class='body' role='main'><div class='section'><h1>What's new</h1><p>First part.</p></div>"
                  "<ul><li>Item one<li>Item two</ul><div><p>" + "Later sections stay in the page text. " * 8 + "</p></div></div>"
                  "<div class='footer'>Last updated</div></body>")
        _, text = page_text(markup, main=True)
        self.assertIn("First part.", text)
        self.assertIn("Item two", text)
        self.assertIn("Later sections stay", text)
        self.assertNotIn("Index", text)
        self.assertNotIn("Last updated", text)

    def test_previews_keep_their_navigation_by_default(self):
        _, text = page_text(ARTICLE)
        self.assertIn("Downloads", text)


class FetchWindowTests(unittest.TestCase):
    def test_web_fetch_returns_main_content(self):
        reply = dict(status=200, headers={"content-type": "text/html; charset=utf-8"}, body=base64.b64encode(ARTICLE.encode()).decode())
        with patch("dikdik.interactive_browser.fetch_public", return_value=reply):
            result = web_fetch("https://example.com/")
        self.assertNotIn("cookies", result["text"])
        self.assertIn("template strings", result["text"])

    def test_window_sends_a_part_and_says_where_the_next_starts(self):
        text = page(30000)
        first = tool_output.page_window({"url": "https://example.com/", "title": "T", "text": text, "untrusted": True})
        self.assertLessEqual(len(first["text"]), tool_output.PAGE_CHARS)
        self.assertGreater(len(first["text"]), tool_output.PAGE_CHARS * 0.7)
        self.assertTrue(first["truncated"])
        self.assertEqual(first["total_chars"], 30000)
        self.assertTrue(text.startswith(first["text"]))
        self.assertIn(f"offset={first['next_offset']}", first["more"])
        second = tool_output.page_window({"text": text}, first["next_offset"], 20000)
        self.assertEqual(second["offset"], first["next_offset"])
        self.assertEqual(text[first["next_offset"]:first["next_offset"] + len(second["text"])], second["text"])
        last = tool_output.page_window({"text": text}, 29000)
        self.assertFalse(last["truncated"])
        self.assertNotIn("more", last)

    def test_window_bounds_and_ignores_bad_arguments(self):
        text = page(50000)
        self.assertLessEqual(len(tool_output.page_window({"text": text}, 0, 10**9)["text"]), tool_output.PAGE_CHARS_MAX)
        self.assertEqual(tool_output.page_window({"text": text}, "x", None)["offset"], 0)
        self.assertEqual(tool_output.page_window({"text": text}, -5)["offset"], 0)
        small = {"url": "u", "text": "short page", "untrusted": True}
        self.assertEqual(tool_output.page_window(small)["text"], "short page")
        self.assertEqual(tool_output.page_window({"error": "unreachable"}), {"error": "unreachable"})

    def test_json_and_scripts_keep_the_larger_default(self):
        data = {"text": page(30000), "content_type": "application/json"}
        self.assertGreater(len(tool_output.page_window(data)["text"]), tool_output.PAGE_CHARS)
        from dikdik.code_tool import PYTHON_HELPER
        helper: dict = {}
        exec(PYTHON_HELPER, helper)
        sent = []
        helper["call"] = lambda tool, **arguments: sent.append((tool, arguments))
        helper["web_fetch"]("https://api.crossref.org/works")
        helper["web_fetch"]("https://example.com/", offset=40000, max_chars=4000)
        self.assertEqual(sent, [("web_fetch", {"url": "https://api.crossref.org/works", "max_chars": 20000}),
                                ("web_fetch", {"url": "https://example.com/", "offset": 40000, "max_chars": 4000})])

    def test_tool_schema_offers_offset_and_max_chars(self):
        properties = WEB_FETCH_TOOL["function"]["parameters"]["properties"]
        self.assertEqual(properties["offset"]["type"], "integer")
        self.assertEqual(properties["max_chars"]["type"], "integer")
        self.assertEqual(WEB_FETCH_TOOL["function"]["parameters"]["required"], ["url"])

    def test_page_text_reaches_the_model_as_plain_text(self):
        result = {"url": "https://example.com/", "title": "Café", "text": "Prix: 5 € \"quoted\"\n" * 40, "untrusted": True}
        shown = _model_text("web_fetch", result)
        self.assertIn('Prix: 5 € "quoted"\nPrix', shown)
        self.assertIn('"untrusted": true', shown)
        self.assertLess(len(shown), len(json.dumps(result)))


class ServiceWindowTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        base = Path(self.temp.name)
        project = base / "project"
        project.mkdir()
        self.engine = Engine(project, base / "data")
        self.addCleanup(self.engine.close)
        self.task = self.engine.store.create({"objective": "Read a page"})

    def test_continuations_reuse_the_page_fetched_for_the_task(self):
        full = {"url": "https://example.com/", "status": 200, "title": "T", "text": page(30000), "untrusted": True}
        with patch("dikdik.browser_service.web_fetch", return_value=dict(full)) as fetch:
            first = self.engine.browser.fetch(self.task, "https://example.com/")
            second = self.engine.browser.fetch(self.task, "https://example.com/", first["next_offset"], 4000)
        self.assertEqual(fetch.call_count, 1)
        self.assertEqual(second["offset"], first["next_offset"])
        self.assertLessEqual(len(second["text"]), 4000)
        self.assertTrue(full["text"][first["next_offset"]:].startswith(second["text"]))


def fetch_group(identity, url, text):
    return [{"role": "assistant", "content": "", "tool_calls": [
                {"id": identity, "type": "function", "function": {"name": "web_fetch", "arguments": json.dumps({"url": url})}}]},
            {"role": "tool", "tool_call_id": identity, "content": text}]


def step(identity):
    return [{"role": "assistant", "content": "", "tool_calls": [
                {"id": identity, "type": "function", "function": {"name": "read_file", "arguments": "{}"}}]},
            {"role": "tool", "tool_call_id": identity, "content": "file text"}]


class ShrinkPagesTests(unittest.TestCase):
    def test_pages_read_several_turns_ago_keep_only_their_head(self):
        body = '{"title": "Python 3.14", "untrusted": true, "url": "https://python.org/"}\n\n--- text ---\n' + page(8000)
        messages = [{"role": "system", "content": "s"}, {"role": "user", "content": "q"},
                    *fetch_group("old", "https://python.org/", body)]
        for number in range(tool_output.PAGE_TURNS - 1):
            messages += step(f"s{number}")
        self.assertEqual(tool_output.shrink_pages(messages), 0)
        messages += step("last")
        saved = tool_output.shrink_pages(messages)
        self.assertGreater(saved, 6000)
        shrunk = messages[3]["content"]
        self.assertIn("https://python.org/", shrunk)
        self.assertIn("Python 3.14", shrunk)
        self.assertIn("web_fetch", shrunk)
        self.assertLess(len(shrunk), 2000)
        self.assertEqual(tool_output.shrink_pages(messages), 0)

    def test_recent_pages_and_other_tools_are_untouched(self):
        messages = [{"role": "user", "content": "q"}, *step("r0")]
        messages[-1]["content"] = page(9000)
        messages += fetch_group("new", "https://example.com/", page(9000))
        for number in range(tool_output.PAGE_TURNS + 2):
            messages += step(f"s{number}")
        messages += fetch_group("newer", "https://example.com/2", page(9000))
        before = json.dumps(messages[:3])
        tool_output.shrink_pages(messages)
        self.assertEqual(json.dumps(messages[:3]), before)
        self.assertEqual(len(messages[-1]["content"]), 9000)


class AgentLoopTests(unittest.TestCase):
    def test_the_agent_sends_an_old_page_shortened_and_a_new_page_whole(self):
        import threading
        from dikdik.agent import ModelResponse, ToolCall, run_agent
        seen = []
        replies = [ModelResponse("", [ToolCall("f", "web_fetch", {"url": "https://python.org/"})])]
        replies += [ModelResponse("", [ToolCall(f"d{n}", "read_document", {"path": f"n{n}.txt"})]) for n in range(tool_output.PAGE_TURNS)]
        replies += [ModelResponse("Python 3.14 adds template strings.", [])]

        class Model:
            def respond(self, messages, tools):
                seen.append(json.loads(json.dumps(messages)))
                return replies.pop(0)
        tools = [{"type": "function", "function": {"name": name, "parameters": {"type": "object"}}} for name in ("web_fetch", "read_document")]
        call = lambda name, args: ({"url": args["url"], "title": "Python", "text": page(8000), "untrusted": True}
                                   if name == "web_fetch" else {"text": "note"})
        result = run_agent({}, "Read python.org and my notes, then summarise", Model(), None, lambda kind, data: None,
                           threading.Event(), extra_tools=tools, extra_call=call, read_only=True, conversation=True)
        self.assertEqual(result.state, "completed")
        fetched = lambda messages: next(m["content"] for m in messages if m.get("tool_call_id") == "f")
        self.assertGreater(len(fetched(seen[1])), 8000)
        self.assertGreater(len(fetched(seen[tool_output.PAGE_TURNS - 1])), 8000)
        self.assertTrue(fetched(seen[-1]).startswith(tool_output.PAGE_NOTE))


if __name__ == "__main__":
    unittest.main()
