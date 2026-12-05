"""The model chooses how to verify: no word in a request forces a browser preview, a skill or a check."""
import json
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

import dikdik.agent as agent
from dikdik.engine import Engine
from dikdik.skills import _route_skills
from tests.test_agent_recovery import Script, call

API = {"server/routes.ts": 'export const limit = 10;\n'}
# Real requests from task traces that the old keyword rules sent to a browser preview.
BACKEND_REQUESTS = (
    "git fetch origin main\n(Exit 128)\ngit@github.com: Permission denied (publickey).\nnew-website\n$",
    "Fix the build failure for the mobile app: UI thread blocked, Gradle task :app:bundleRelease failed",
    "Hide test transactions from the counts in the admin dashboard frontend",
)


def preview_passed(files, args):
    return {"status": "passed", "views": [], "issues": []}


class PreviewIsTheModelsChoiceTests(unittest.TestCase):
    def run_task(self, objective, responses, preview=preview_passed, **kwargs):
        events = []
        result = agent.run_agent(dict(API), objective, Script(responses),
                                 kwargs.pop("verify", lambda files: {"kind": "tests", "status": "passed"}),
                                 lambda kind, data: events.append((kind, data)), threading.Event(),
                                 preview=preview, extra_tools=[], extra_call=lambda name, args: {}, **kwargs)
        return result, events

    def test_a_backend_fix_finishes_without_a_preview(self):
        for objective in BACKEND_REQUESTS:
            with self.subTest(objective=objective[:40]):
                result, events = self.run_task(objective, [
                    call("edit", "edit_file", path="server/routes.ts", before="10", after="20"),
                    call("verify", "run_tests"), call("finish", "finish")])
                self.assertEqual(result.state, "completed", result.error)
                ended = [d for k, d in events if k == "tool" and d.get("phase") == "end" and d["id"] == "finish"]
                self.assertNotIn("error", ended[0]["observation"])

    def test_a_plain_reply_is_not_sent_back_for_a_preview(self):
        result, events = self.run_task("Redesign the footer so it looks premium", [
            call("edit", "edit_file", path="server/routes.ts", before="10", after="20"),
            call("verify", "run_tests"), agent.ModelResponse("Done; tests pass, not checked in a browser.", [])])
        self.assertEqual(result.state, "completed", result.error)
        self.assertFalse([d for k, d in events if k == "recovery" and d.get("reason") == "preview"])

    def test_design_work_can_still_preview(self):
        previews = []
        result, _ = self.run_task("Redesign the footer so it looks premium", [
            call("edit", "edit_file", path="server/routes.ts", before="10", after="20"),
            call("look", "preview_app", command="npm run dev -- --port {port}", focus="footer"),
            call("verify", "run_tests"), call("finish", "finish")],
            preview=lambda files, args: previews.append(args) or preview_passed(files, args))
        self.assertEqual(result.state, "completed", result.error)
        self.assertEqual(len(previews), 1)

    def test_the_system_prompt_guides_verification_the_same_way_for_every_request(self):
        prompts = []
        for objective in ("Redesign the footer so it looks premium", BACKEND_REQUESTS[0]):
            model = Script([agent.ModelResponse("Which one?", [])] * 3)
            agent.run_agent(dict(API), objective, model, lambda files: {"kind": "tests", "status": "passed"},
                            lambda *a: None, threading.Event(), preview=preview_passed, extra_tools=[], extra_call=lambda n, a: {})
            system = model.seen[0][0]["content"]
            prompts.append(system[system.index("Choosing verification:"):].split("\n", 2)[1])
            self.assertNotIn("Design verification:", system)
            self.assertIn("preview_app", prompts[-1])
            self.assertIn("backend", prompts[-1])
        self.assertEqual(prompts[0], prompts[1])


class TerminalWorkTests(unittest.TestCase):
    def test_running_something_on_this_computer_is_not_forced_through_project_checks(self):
        commands = []
        result = agent.run_agent(dict(API), "Run the cleanup script and tell me what it printed", Script([
            call(1, "run_command", command="python cleanup.py"), agent.ModelResponse("It removed 3 files.", [])]),
            lambda files: {"kind": "checks", "status": "not_run", "reason": "no_automated_checks"},
            lambda *a: None, threading.Event(), allow_unverified_checks=True,
            shell=lambda files, command, *args: commands.append(command) or {"status": "passed", "exit_code": 0, "changed": {}})
        self.assertEqual(result.state, "completed", result.error)
        self.assertEqual(commands, ["python cleanup.py"])
        self.assertFalse(result.tests_verified)

    def test_finish_after_terminal_work_with_no_file_changes_completes(self):
        events = []
        result = agent.run_agent(dict(API), "Show me how much disk space this folder uses", Script([
            call(1, "run_command", command="du -sh ."), call(2, "finish")]),
            lambda files: {"kind": "tests", "status": "passed"}, lambda kind, data: events.append((kind, data)),
            threading.Event(), shell=lambda *args: {"status": "passed", "exit_code": 0, "changed": {}})
        self.assertEqual(result.state, "completed", result.error)
        ended = [d for k, d in events if k == "tool" and d.get("phase") == "end" and d["id"] == "2"]
        self.assertNotIn("error", ended[0]["observation"])

    def test_a_reply_that_ran_nothing_still_runs_the_requested_check(self):
        checked = []
        result = agent.run_agent(dict(API), "Test the project", Script([agent.ModelResponse("All good.", [])]),
                                 lambda files: checked.append(1) or {"kind": "tests", "status": "passed"},
                                 lambda *a: None, threading.Event(), shell=lambda *args: {"status": "passed", "changed": {}})
        self.assertEqual(result.state, "completed", result.error)
        self.assertEqual(checked, [1])


class SkillRoutingTests(unittest.TestCase):
    rows = [{"id": "ui-ux-design", "triggers": "redesign, footer, website, UI"},
            {"id": "browser-verification", "triggers": "visual check, preview"},
            {"id": "new-app", "triggers": "new app"}, {"id": "planning", "triggers": "multi-step work"}]

    def names(self, objective, new_project=False):
        return [row["id"] for row in _route_skills(self.rows, objective, "agent", new_project=new_project)]

    def test_design_words_in_a_log_do_not_load_browser_verification(self):
        for objective in BACKEND_REQUESTS:
            with self.subTest(objective=objective[:40]):
                self.assertNotIn("browser-verification", self.names(objective))

    def test_design_skills_still_load_by_their_triggers(self):
        self.assertIn("ui-ux-design", self.names("redesign the footer"))
        self.assertIn("browser-verification", self.names("preview the footer after the change"))

    def test_a_new_project_gets_the_new_app_guidance_without_forcing_browser_checks(self):
        names = self.names("write a script that renames my photos by date", new_project=True)
        self.assertIn("new-app", names)
        self.assertNotIn("browser-verification", names)
        self.assertNotIn("ui-ux-design", names)


def ended(events, identity):
    return [d["observation"] for k, d in events if k == "tool" and d.get("phase") == "end" and d["id"] == str(identity)]


class FinishingTests(unittest.TestCase):
    """The model finishes once it has checked its change in the way it chose (d0ff4d20 was refused 57 times)."""

    def run_task(self, objective, responses, verify=None, files=None, shell=None, **kwargs):
        events = []
        result = agent.run_agent(dict(files or API), objective, Script(responses),
                                 verify or (lambda files: self.fail("the host check was not needed")),
                                 lambda kind, data: events.append((kind, data)), threading.Event(),
                                 shell=shell or (lambda *args: {"status": "passed", "exit_code": 0, "changed": {}}), **kwargs)
        return result, events

    def test_a_change_checked_with_the_models_own_command_can_finish(self):
        result, events = self.run_task("Raise the page limit to 20", [
            call(1, "edit_file", path="server/routes.ts", before="10", after="20"),
            call(2, "run_command", command="npm test"), call(3, "finish")])
        self.assertEqual(result.state, "completed", result.error)
        self.assertNotIn("error", ended(events, 3)[0])
        self.assertFalse(result.tests_verified)  # honest: the host's own test gate did not run

    def test_a_plain_reply_after_the_models_own_check_ends_the_turn(self):
        result, _ = self.run_task("Raise the page limit to 20", [
            call(1, "edit_file", path="server/routes.ts", before="10", after="20"),
            call(2, "run_command", command="npm test"), agent.ModelResponse("Raised; npm test passes.", [])])
        self.assertEqual(result.state, "completed", result.error)

    def test_a_change_with_no_check_since_is_asked_to_check_once(self):
        result, events = self.run_task("Raise the page limit to 20", [
            call(1, "edit_file", path="server/routes.ts", before="10", after="20"), call(2, "finish"),
            call(3, "run_command", command="npm test"), call(4, "finish")])
        self.assertEqual(result.state, "completed", result.error)
        self.assertIn("run_command", ended(events, 2)[0]["error"])

    def test_a_check_after_an_edit_does_not_cover_a_later_edit(self):
        result, events = self.run_task("Raise the page limit to 20", [
            call(1, "edit_file", path="server/routes.ts", before="10", after="20"),
            call(2, "run_command", command="npm test"),
            call(3, "edit_file", path="server/routes.ts", before="20", after="25"), call(4, "finish"),
            call(5, "run_command", command="npm test"), call(6, "finish")])
        self.assertEqual(result.state, "completed", result.error)
        self.assertIn("error", ended(events, 4)[0])

    def test_failing_project_checks_can_be_rerun_after_fixing_the_environment(self):
        results = iter([{"kind": "tests", "status": "failed", "error": "jest: not found"}, {"kind": "tests", "status": "passed"}])
        result, events = self.run_task("Raise the page limit to 20", [
            call(1, "edit_file", path="server/routes.ts", before="10", after="20"), call(2, "run_tests"),
            call(3, "run_command", command="npm ci"), call(4, "run_tests"), call(5, "finish")],
            verify=lambda files: next(results))
        self.assertEqual(result.state, "completed", result.error)
        self.assertNotIn("error", ended(events, 4)[0])
        self.assertTrue(result.tests_verified)

    def test_failed_project_checks_still_need_a_pass_or_a_repair(self):
        result, events = self.run_task("Raise the page limit to 20", [
            call(1, "edit_file", path="server/routes.ts", before="10", after="20"), call(2, "run_tests"), call(3, "finish")],
            verify=lambda files: {"kind": "tests", "status": "failed", "error": "1 failing"}, budget=agent.AgentBudget(max_model_calls=3))
        self.assertNotEqual(result.state, "completed")
        self.assertIn("error", ended(events, 3)[0])


class EditingTestsTests(unittest.TestCase):
    files = {**API, "tests/routes.test.ts": "expect(limit).toBe(10);\n"}

    def test_existing_tests_can_be_updated_and_the_release_gate_shows_it(self):
        events = []
        result = agent.run_agent(dict(self.files), "Raise the page limit to 20 and update its test", Script([
            call(1, "edit_file", path="server/routes.ts", before="10", after="20"),
            call(2, "edit_file", path="tests/routes.test.ts", before="toBe(10)", after="toBe(20)"),
            call(3, "run_tests"), call(4, "finish")]),
            lambda files: {"kind": "tests", "status": "passed"}, lambda kind, data: events.append((kind, data)), threading.Event())
        self.assertEqual(result.state, "completed", result.error)
        self.assertEqual(result.files["tests/routes.test.ts"], "expect(limit).toBe(20);\n")
        self.assertIn("existing test", ended(events, 2)[0]["note"])
        gate = next(g for g in result.release_gate["gates"] if g["gate"] == "changed_tests")
        self.assertEqual(gate["status"], "RISK")
        self.assertIn("tests/routes.test.ts", gate["detail"])

    def test_a_command_that_updates_an_existing_test_keeps_the_update(self):
        result = agent.run_agent(dict(self.files), "Update the snapshots", Script([
            call(1, "run_command", command="npx jest -u"), call(2, "run_tests"), call(3, "finish")]),
            lambda files: {"kind": "tests", "status": "passed"}, lambda *a: None, threading.Event(),
            shell=lambda *args: {"status": "passed", "exit_code": 0, "changed": {"tests/routes.test.ts": "expect(limit).toBe(11);\n"}})
        self.assertEqual(result.state, "completed", result.error)
        self.assertEqual(result.files["tests/routes.test.ts"], "expect(limit).toBe(11);\n")


class OutsideTheProjectTests(unittest.TestCase):
    def test_the_prompt_allows_needed_work_outside_the_project_with_the_users_ok(self):
        model = Script([agent.ModelResponse("Which key?", [])] * 3)
        agent.run_agent(dict(API), BACKEND_REQUESTS[0], model, lambda files: {"kind": "tests", "status": "passed"},
                        lambda *a: None, threading.Event(), shell=lambda *args: {})
        system = model.seen[0][0]["content"]
        self.assertNotIn("Never modify Dikdik itself or other folders", system)
        self.assertIn("outside this project", system)
        self.assertIn("Never modify Dikdik itself", system)

    def test_a_command_may_name_files_outside_the_project_by_absolute_path(self):
        from dikdik import local_exec
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp) / "repo"; root.mkdir()
            with self.assertRaises(ValueError) as refused:
                local_exec.check_command_scope(f"cd {Path(temp).as_posix()} && ls", root)
            self.assertIn("absolute path", str(refused.exception))


class EngineChecksTests(unittest.TestCase):
    def test_design_words_do_not_add_lint_and_build_to_the_project_checks(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp) / "repo"; root.mkdir()
            root.joinpath("index.html").write_text("<h1>Old design</h1>")
            root.joinpath("package.json").write_text(json.dumps({"scripts": {"test": "node test.js", "lint": "eslint .", "build": "vite build"}}))
            engine = Engine(root, Path(temp) / "data")
            ran = []
            try:
                responses = [call(1, "edit_file", path="index.html", before="Old design", after="New design"),
                             call(2, "run_tests"), call(3, "finish")]
                with patch.dict("os.environ", {"DIKDIK_MODEL_URL": "https://provider.example/v1/chat/completions", "DIKDIK_MODEL": "fixture", "DIKDIK_API_KEY": "fixture"}), \
                        patch("dikdik.engine.CompatibleAgentModel", return_value=Script(responses)), \
                        patch("dikdik.local_exec.run_tests", side_effect=lambda root, checks, *a, **k: ran.append([c["kind"] for c in checks]) or {"kind": "tests", "status": "passed"}):
                    task = engine.submit({"objective": "Fix the website footer colors", "mode": "agent", "verification": "local",
                                          "approve_external": True, "approve_execution": True, "confirmation": "never"})
                    deadline = time.monotonic() + 120
                    while engine.busy(task) and time.monotonic() < deadline:
                        time.sleep(0.01)
                data = engine.store.get(task)
                self.assertEqual(data["state"], "completed", data["result"])
                # run_tests runs the declared tests; the separate post-edit lint pass may run lint alone.
                self.assertIn(["npm_test"], ran)
                self.assertFalse([kinds for kinds in ran if "npm_test" in kinds and len(kinds) > 1 or "build" in kinds], ran)
            finally:
                engine.close()


if __name__ == "__main__":
    unittest.main()
