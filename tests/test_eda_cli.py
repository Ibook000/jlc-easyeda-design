import contextlib
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import eda_cli

IDENT = {"project": "a", "document": "b", "type": 3, "editorVersion": "fixture"}
STEP = "ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n"
HELP = subprocess.CompletedProcess([], 0, "--code-file --session --args --timeout", "")


def reply(value=None, ok=True):
    return subprocess.CompletedProcess([], 0, json.dumps({"ok": ok, "value": value}), "")


class AdapterTests(unittest.TestCase):
    def call(self, argv, *responses):
        with patch("eda_cli.shutil.which", return_value=sys.executable), patch(
            "eda_cli.subprocess.run", side_effect=responses
        ) as run, contextlib.redirect_stdout(io.StringIO()) as out, contextlib.redirect_stderr(io.StringIO()):
            code = eda_cli.main(argv)
            return code, run.call_args_list, out.getvalue()

    def test_doctor_sessions_inspect(self):
        for argv, responses in [
            (["doctor"], [HELP, reply("ready")]),
            (["sessions"], [reply([{"sessionId": "1"}])]),
            (["inspect", "--session", "1"], [HELP, reply(IDENT)]),
        ]:
            code, calls, out = self.call(argv, *responses)
            self.assertEqual(code, 0)
            self.assertTrue(json.loads(out)["ok"])
            self.assertTrue(all(c.kwargs["shell"] is False for c in calls))

    def test_incompatibility_failure_and_malformed_json(self):
        argv = ["inspect", "--session", "1"]
        for responses in [[subprocess.CompletedProcess([], 0, "--code", "")],
                          [HELP, reply(ok=False)],
                          [HELP, subprocess.CompletedProcess([], 0, "not JSON", "")]]:
            self.assertEqual(self.call(argv, *responses)[0], 2)

    def test_wrong_document_blocks_execution_and_confirmed_source_is_utf8(self):
        with tempfile.TemporaryDirectory() as tmp:
            js = Path(tmp, "测试 script.js")
            js.write_text('return "测试";', encoding="utf-8")
            argv = ["run", "--session", "1", "--project", "a", "--document", "b",
                    "--code-file", str(js), "--execute"]
            rc, calls, _ = self.call(argv, HELP, reply({**IDENT, "document": "different"}))
            self.assertEqual((rc, len(calls)), (2, 2))
            rc, calls, _ = self.call(argv, HELP, reply(IDENT), reply("测试"))
            self.assertEqual(rc, 0)
            self.assertIn('return "测试";', calls[2].kwargs["input"])
            self.assertIn("Active document changed", calls[2].kwargs["input"])
            self.assertNotIn(str(js), calls[2].args[0])

    def test_step_hash_and_no_overwrite(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp, "测试 board.step")
            argv = ["export-step", "--session", "1", "--project", "a", "--document", "b", "--out", str(out)]
            valid = [HELP, reply(IDENT), reply({**IDENT, "step": STEP})]
            rc, calls, _ = self.call(argv, *valid)
            self.assertEqual(rc, 0)
            self.assertIn("get3DFile", calls[2].kwargs["input"])
            evidence = json.loads(Path(str(out) + ".json").read_text())
            self.assertEqual(evidence["artifact"]["sha256"], hashlib.sha256(out.read_bytes()).hexdigest())
            self.assertEqual(self.call(argv, *valid)[0], 2)
            self.assertEqual(out.read_bytes(), STEP.encode())

    def test_non_pcb_bad_step_and_wrong_export_uuid(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp, "empty.step")
            argv = ["export-step", "--session", "1", "--project", "a", "--document", "b", "--out", str(out)]
            for responses in [[HELP, reply({**IDENT, "type": 1})],
                              [HELP, reply(IDENT), reply({**IDENT, "step": "bad content"})],
                              [HELP, reply(IDENT), reply({**IDENT, "step": STEP, "project": "wrong"})]]:
                self.assertEqual(self.call(argv, *responses)[0], 2)
                self.assertFalse(out.exists())
