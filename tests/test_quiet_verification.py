"""Replies answer the request; verification evidence stays on the result card."""

import threading
import unittest

from dikdik.agent import ModelResponse, ToolCall, run_agent


def call(identity, name, **args):
    return ModelResponse("", [ToolCall(str(identity), name, args)])


class Recorder:
    def __init__(self, *replies):
        self.replies = iter(replies)
        self.seen = []

    def respond(self, messages, _tools):
        self.seen.append(messages)
        return next(self.replies)


class QuietVerificationPromptTests(unittest.TestCase):
    def run_unverified(self):
        unavailable = {"kind": "checks", "status": "not_run", "reason": "no_automated_checks", "note": "No automated checks are configured"}
        model = Recorder(call(1, "edit_file", path="README.md", before="old", after="new"), call(2, "run_tests"), call(3, "finish"))
        result = run_agent({"README.md": "old"}, "Add the latest release to README.md", model, lambda _: unavailable,
                           lambda *_: None, threading.Event(), allow_unverified_checks=True)
        return result, model

    def test_prompt_keeps_honesty_but_does_not_ask_for_a_verification_caveat(self):
        result, model = self.run_unverified()
        self.assertEqual(result.state, "completed")
        self.assertFalse(result.tests_verified)
        system = model.seen[0][0]["content"]
        self.assertNotIn("explicit unverified limitation", system)
        self.assertIn("Never describe missing validation as a passed test or check", system)
        self.assertIn("documentation, text or data", system)
        self.assertIn("one short sentence", system)
        self.assertNotIn("what actually ran", system)

    def test_unavailable_check_note_does_not_invite_a_limitation_paragraph(self):
        _, model = self.run_unverified()
        notes = [m["content"] for m in model.seen[-1] if m.get("role") == "tool"]
        self.assertTrue(any("do not claim tests or checks passed" in str(n) for n in notes))
        self.assertFalse(any("finish with this limitation" in str(n) for n in notes))


if __name__ == "__main__":
    unittest.main()
