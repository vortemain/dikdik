"""What each model request carries: rarely used tools by name, short passing logs, no repeated reads."""
import json
import threading
import unittest

import dikdik.agent as agent
from dikdik import local_preview
from dikdik.agent import ModelResponse, ToolCall
from tests.test_agent_recovery import call

BROWSER = [agent.BROWSER_TOOL, *agent.BROWSER_ACTION_TOOLS]


class Recorder:
    """A scripted model that keeps the tool names each request offered."""

    def __init__(self, responses):
        self.responses = iter(responses)
        self.offered = []
        self.seen = []

    def respond(self, messages, tools):
        if not tools and str(messages[-1].get("content", "")).startswith("You update the working checkpoint"):
            return ModelResponse('{"next_move": "continue"}', [])
        self.offered.append(tools)
        self.seen.append(messages)
        return next(self.responses)

    def names(self, step):
        return {tool["function"]["name"] for tool in self.offered[step]}


def names(tools):
    return {tool["function"]["name"] for tool in tools}


class DeferredToolTests(unittest.TestCase):
    def setUp(self):
        self.events = []
        self.extra_calls = []

    def run_agent(self, responses, objective="Describe the signup page", **kwargs):
        model = Recorder(responses)
        def extra(name, arguments):
            self.extra_calls.append(name)
            return {"status": "passed", "url": "https://example.com/"}
        kwargs.setdefault("extra_tools", list(BROWSER))
        outcome = agent.run_agent({"app.py": "value = 1\n"}, objective, model, None,
                                  lambda kind, data: self.events.append((kind, data)), threading.Event(),
                                  extra_call=extra, **kwargs)
        return outcome, model

    def test_rare_tools_are_listed_by_name_until_the_model_loads_them(self):
        outcome, model = self.run_agent([call("load", "load_tools", names=["browser_click", "browser_wait"]),
                                         ModelResponse("Ready.", [])])
        self.assertEqual(outcome.state, "completed", outcome.error)
        first = model.names(0)
        self.assertIn("browse_url", first)
        self.assertNotIn("browser_click", first)
        listing = next(tool for tool in model.offered[0] if tool["function"]["name"] == "load_tools")["function"]["description"]
        self.assertIn("- browser_click: Click an element", listing)
        self.assertLess(len(json.dumps(model.offered[0])), len(json.dumps(BROWSER)) + len(json.dumps(agent.TOOLS)))
        self.assertTrue({"browser_click", "browser_wait"} <= model.names(1))
        self.assertNotIn("browser_drag", model.names(1))
        self.assertIn(("tools_loaded", {"names": ["browser_click", "browser_wait"], "reason": "requested"}), self.events)

    def test_a_tool_called_by_name_runs_and_comes_with_later_requests(self):
        outcome, model = self.run_agent([call("look", "browser_snapshot"), ModelResponse("Seen.", [])])
        self.assertEqual(outcome.state, "completed", outcome.error)
        self.assertEqual(self.extra_calls, ["browser_snapshot"])
        self.assertIn("browser_snapshot", model.names(1))

    def test_opening_a_page_brings_the_browser_tools(self):
        outcome, model = self.run_agent([call("open", "browse_url", url="https://example.com/"), ModelResponse("Opened.", [])])
        self.assertEqual(outcome.state, "completed", outcome.error)
        self.assertTrue(names(agent.BROWSER_ACTION_TOOLS) <= model.names(1))

    def test_unknown_names_are_refused_with_the_reason(self):
        outcome, model = self.run_agent([call("load", "load_tools", names=["read_file"]), ModelResponse("Ok.", [])])
        self.assertEqual(outcome.state, "completed", outcome.error)
        result = json.loads(model.seen[1][-1]["content"])
        self.assertIn("Not in the load_tools list: read_file", result["error"])

    def test_resuming_keeps_the_tools_already_loaded(self):
        saved = []
        self.run_agent([call("load", "load_tools", names=["browser_click"]), ModelResponse("Ready.", [])],
                       checkpoint=saved.append)
        self.assertEqual(saved[-1]["loaded_tools"], ["browser_click"])
        outcome, model = self.run_agent([ModelResponse("Continuing.", [])], resume=saved[-1])
        self.assertEqual(outcome.state, "completed", outcome.error)
        self.assertIn("browser_click", model.names(0))

    def test_a_small_set_of_rare_tools_is_not_worth_deferring(self):
        outcome, model = self.run_agent([ModelResponse("Hello.", [])], extra_tools=[], objective="hi")
        self.assertEqual(outcome.state, "completed", outcome.error)
        self.assertIn("security_scan", model.names(0))
        self.assertNotIn("load_tools", model.names(0))


class ResultSizeTests(unittest.TestCase):
    def setUp(self):
        self.events = []
        self.original = {"app.py": "value = 1\n", "lib.py": "\n".join(f"line_{i} = {i}" for i in range(80)) + "\n"}

    def run_agent(self, responses, verify):
        model = Recorder(responses)
        outcome = agent.run_agent(self.original, "Change the value to 2 and verify it", model, verify,
                                  lambda kind, data: self.events.append((kind, data)), threading.Event())
        return outcome, model

    def test_a_passing_check_reaches_the_model_without_its_full_log(self):
        log = "\n".join(f"test_case_{i} ... ok" for i in range(400))
        outcome, model = self.run_agent([call("edit", "edit_file", path="app.py", before="1", after="2"),
                                         call("test", "run_tests"), call("finish", "finish")],
                                        lambda files: {"kind": "unittest", "status": "passed", "output": log})
        self.assertEqual(outcome.state, "completed", outcome.error)
        sent = json.loads(model.seen[2][-1]["content"])["checks"][1]["output"]
        self.assertTrue(sent.startswith("[earlier passing output omitted]"))
        self.assertTrue(sent.endswith("test_case_399 ... ok"))
        self.assertLess(len(sent), agent.PASSED_OUTPUT_CHARS + 100)
        recorded = [data for kind, data in self.events if kind == "check" and data.get("kind") == "unittest"]
        self.assertEqual(recorded[0]["output"], log)

    def test_a_failing_check_keeps_its_whole_output(self):
        log = "\n".join(f"test_case_{i} ... FAIL" for i in range(400))
        results = iter([{"kind": "unittest", "status": "failed", "output": log}, {"kind": "unittest", "status": "passed"}])
        _, model = self.run_agent([call("edit", "edit_file", path="app.py", before="1", after="2"),
                                   call("test", "run_tests"), ModelResponse("Stopping.", [])], lambda files: next(results))
        self.assertIn("test_case_0 ... FAIL", model.seen[2][-1]["content"])

    def test_an_identical_reread_is_not_sent_again_until_the_file_changes(self):
        _, model = self.run_agent([call("r1", "read_file", path="lib.py"), call("r2", "read_file", path="lib.py"),
                                   call("edit", "edit_file", path="lib.py", before="line_0 = 0", after="line_0 = 10"),
                                   call("r3", "read_file", path="lib.py"), ModelResponse("Stopping.", [])],
                                  lambda files: {"kind": "unittest", "status": "passed"})
        self.assertIn("line_79 = 79", model.seen[1][-1]["content"])
        self.assertTrue(model.seen[2][-1]["content"].startswith("[Unchanged: the same result as read_file call r1"))
        self.assertIn("line_0 = 10", model.seen[4][-1]["content"])

    def test_one_read_per_step_gets_one_batching_hint(self):
        self.original.update({f"m{i}.py": f"x{i} = {i}\n" for i in range(8)})
        reads = [call(f"r{i}", "read_file", path=f"m{i}.py") for i in range(8)]
        _, model = self.run_agent(reads + [ModelResponse("Stopping.", [])], lambda files: {"kind": "unittest", "status": "passed"})
        hints = [m for m in model.seen[-1] if m.get("role") == "user" and m.get("content") == agent.BATCH_HINT]
        self.assertEqual(len(hints), 1)
        self.assertEqual(model.seen[agent.SINGLE_READ_STEPS][-1]["content"], agent.BATCH_HINT)


class PreviewViewTests(unittest.TestCase):
    def test_later_widths_do_not_repeat_the_first_views_text_and_controls(self):
        controls = [{"selector": f"#b{i}", "tag": "button", "text": f"B{i}"} for i in range(30)]
        views = [{"title": "Shop", "text": "Welcome " * 400, "elements": controls},
                 {"title": "Shop", "text": "Welcome " * 400, "elements": controls},
                 {"title": "Shop", "text": "Menu", "elements": controls[:3]}]
        compact = local_preview._compact_views(views)
        self.assertEqual(len(compact[0]["text"]), 2000)
        self.assertEqual(len(compact[0]["elements"]), 20)
        self.assertEqual(compact[1]["text"], local_preview.SAME_AS_FIRST)
        self.assertTrue(compact[1]["elements_same_as_first"])
        self.assertNotIn("elements", compact[1])
        self.assertEqual((compact[2]["text"], len(compact[2]["elements"])), ("Menu", 3))


if __name__ == "__main__":
    unittest.main()
