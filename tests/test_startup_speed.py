"""Opening Dikdik and switching projects do no work that grows with history."""

import tempfile
import unittest
from pathlib import Path

from dikdik.engine import Engine


class EngineStartupTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        base = Path(self.temp.name)
        self.root = base / "repo"
        self.root.mkdir()
        (self.root / "app.py").write_text("value = 1\n", encoding="utf-8")
        self.data = base / "data"

    def engine(self):
        engine = Engine(self.root, self.data)
        self.addCleanup(engine.close)
        return engine

    def test_building_an_engine_reads_no_saved_transcript(self):
        transcripts = self.data / "transcripts"
        transcripts.mkdir(parents=True)
        (transcripts / "partial.json").write_text('{"messages": [', encoding="utf-8")
        (transcripts / "whole.json").write_text('{"messages": []}', encoding="utf-8")
        self.engine()
        self.assertTrue((transcripts / "partial.json").is_file())
        self.assertTrue((transcripts / "whole.json").is_file())

    def test_unfinished_browser_captures_are_found_without_scanning_every_event(self):
        from dikdik.browser_service import UNFINISHED_CAPTURES
        engine = self.engine()
        with engine.store.connect() as db:
            plan = " ".join(str(row[3]) for row in db.execute("EXPLAIN QUERY PLAN " + UNFINISHED_CAPTURES))
        self.assertIn("events_browser", plan)
        self.assertNotIn("events_task_time", plan)

    def test_reopening_a_project_within_the_hour_does_not_sweep_skills_again(self):
        from unittest.mock import patch
        with patch("dikdik.engine.review.sweep_skills", return_value={}) as sweep:
            first = Engine(self.root, self.data)
            first.close()
            second = Engine(self.root, self.data)
            second.close()
        self.assertEqual(sweep.call_count, 1)

    def test_opening_a_project_warms_its_file_cache_in_the_background(self):
        import os
        import time
        from dikdik import repository
        app = self.root / "app.py"
        os.utime(app, (time.time() - 60, time.time() - 60))  # not racy-clean, so the read is cached
        engine = self.engine()
        engine._prewarm.join(10)
        cached = {Path(path).resolve(): entry for path, entry in repository._TEXTS.items()}
        self.assertIn(app.resolve(), cached)
        self.assertEqual(cached[app.resolve()][2].strip(), "value = 1")

    def test_closing_stops_the_background_warm_up_at_once(self):
        import threading
        import time
        from unittest.mock import patch
        from dikdik import repository
        for index in range(40):
            (self.root / f"m{index}.py").write_text("x = 1\n", encoding="utf-8")
        reading = threading.Event()
        original = repository._read_text
        def slow(*args):
            reading.set()
            time.sleep(0.2)
            return original(*args)
        with patch("dikdik.repository._read_text", side_effect=slow):
            engine = Engine(self.root, self.data)
            self.assertTrue(reading.wait(10))
            started = time.monotonic()
            engine.close()
            self.assertLess(time.monotonic() - started, 1.5)
        self.assertFalse(engine._prewarm.is_alive())

    def test_ending_a_turn_stores_only_the_files_it_changed(self):
        import os
        import time
        from unittest.mock import patch
        from dikdik.agent import ModelResponse, ToolCall
        from dikdik.engine import TERMINAL
        (self.root / "calc.py").write_bytes(b"def add(a, b):\n    return a - b\n")
        for index in range(30):
            (self.root / f"m{index}.py").write_bytes(b"x = 1\n")
        engine = self.engine()
        replies = [ModelResponse("", [ToolCall("e1", "edit_file", {"path": "calc.py", "before": "a - b", "after": "a + b"})]),
                   ModelResponse("Fixed add.", [])]
        class Script:
            def respond(self, messages, tools):
                return replies.pop(0)
        env = {"DIKDIK_MODEL_URL": "https://provider.example/v1/chat/completions", "DIKDIK_MODEL": "m", "DIKDIK_API_KEY": "k"}
        with patch.dict(os.environ, env), patch("dikdik.engine.CompatibleAgentModel", return_value=Script()):
            task = engine.submit({"objective": "Fix add", "mode": "agent", "verification": "syntax", "approve_external": True})
            deadline = time.monotonic() + 30
            while time.monotonic() < deadline and (engine.busy(task) or engine.store.status(task) not in TERMINAL):
                time.sleep(0.01)
        self.assertEqual(engine.store.get(task)["result"]["changed_files"], ["calc.py"])
        stored = sorted(p.relative_to(self.data / "artifacts" / task).as_posix()
                        for p in (self.data / "artifacts" / task).rglob("*") if p.is_file())
        self.assertEqual(stored, ["calc.py"])
        self.assertIn("a + b", engine.file_text("calc.py", task)["text"])

    def test_toolchain_detection_runs_once_when_two_callers_ask_together(self):
        import threading
        import time
        from unittest.mock import patch
        from dikdik import code_tool
        calls = []
        def probe(program, path):
            calls.append(program)
            time.sleep(0.01)
            return None
        code_tool.forget()
        self.addCleanup(code_tool.forget)
        with patch("dikdik.code_tool._find", side_effect=probe):
            threads = [threading.Thread(target=code_tool.detect, args=("same-path",)) for _ in range(2)]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join(10)
        self.assertEqual(len(calls), len(set(calls)))

    def test_the_first_engine_warms_the_toolchain_in_the_background(self):
        from unittest.mock import patch
        from dikdik import engine as engine_module
        with patch.object(engine_module, "_TOOLCHAIN_WARMED", False), \
                patch.object(engine_module, "TOOLCHAIN_WARM_DELAY", 0), \
                patch("dikdik.code_tool.detect") as detect, \
                patch("dikdik.local_exec.describe_toolchain") as describe:
            engine = Engine(self.root, self.data)
            engine._toolchain_warm.join(10)
            engine.close()
            second = Engine(self.root, self.data)
            second.close()
        detect.assert_called_once_with()
        describe.assert_called_once()
        self.assertIsNone(second._toolchain_warm)

    def test_a_project_switch_before_the_warm_up_hands_it_to_the_next_engine(self):
        from unittest.mock import patch
        from dikdik import engine as engine_module
        with patch.object(engine_module, "_TOOLCHAIN_WARMED", False), \
                patch.object(engine_module, "TOOLCHAIN_WARM_DELAY", 30), \
                patch("dikdik.code_tool.detect") as detect, \
                patch("dikdik.local_exec.describe_toolchain"):
            first = Engine(self.root, self.data)
            first.close()
            first._toolchain_warm.join(10)
            engine_module.TOOLCHAIN_WARM_DELAY = 0
            second = Engine(self.root, self.data)
            self.assertIsNotNone(second._toolchain_warm)
            second._toolchain_warm.join(10)
            second.close()
        detect.assert_called_once_with()

    def test_an_interrupted_browser_capture_is_still_closed_on_start(self):
        engine = self.engine()
        task = engine.store.create({"objective": "Look"})
        engine.store.event(task, "browser_started", {"url": "https://example.com"})
        engine.close()
        engine = self.engine()
        kinds = [event["kind"] for event in engine.store.get(task)["events"]]
        self.assertEqual(kinds[-1], "browser_result")


if __name__ == "__main__":
    unittest.main()
