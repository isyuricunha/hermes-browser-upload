import importlib.util
import sys
from pathlib import Path
import unittest
from unittest.mock import Mock, patch
ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("plugin_under_test", ROOT / "__init__.py", submodule_search_locations=[str(ROOT)])
plugin = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = plugin
spec.loader.exec_module(plugin)

import json
class BrowserTests(unittest.TestCase):
    def test_register(self):
        ctx=Mock()
        plugin.register(ctx)
        self.assertEqual(ctx.register_tool.call_args.kwargs["name"],"browser_upload")
        self.assertTrue(ctx.register_skill.call_args.args[1].is_file())
    def test_malformed_arguments_blocked(self):
        for args in (None, [], {"action":"inspect","target_origin":1}, {"action":"attach","target_url":"https://example.com","files":[]},
                     {"action":"inspect","target_url":"https://example.com","files":["/tmp/a"]}, {"action":"inspect","target_url":"https://example.com","unknown":True}):
            self.assertFalse(json.loads(plugin.handle(args))["success"])
    def test_no_roots_rejects_attach(self):
        with patch.object(plugin,"_cdp_url",return_value="http://127.0.0.1:9222"), patch.object(plugin.shutil,"which",return_value="/usr/bin/node"), patch.object(plugin.subprocess,"run") as run:
            result=json.loads(plugin.handle({"action":"attach","target_url":"https://example.com","files":["/tmp/test.txt"]},allowed_roots=[]))
            self.assertFalse(result["success"])
            self.assertIn("allowed_roots",result["error"])
            run.assert_not_called()
    def test_worker_receives_request_over_stdin(self):
        with patch.object(plugin,"_cdp_url",return_value="http://127.0.0.1:9222"), patch.object(plugin.shutil,"which",return_value="/usr/bin/node"), patch.object(plugin.subprocess,"run",return_value=Mock(returncode=0,stdout='{"success":true}\n')) as run:
            out=json.loads(plugin.handle({"action":"inspect","target_url":"https://example.com"}))
            self.assertTrue(out["success"])
            self.assertEqual(len(run.call_args.args[0]),2)
            self.assertEqual(json.loads(run.call_args.kwargs["input"])["args"]["url"],"https://example.com")
            self.assertNotIn("BROWSER_CDP_URL",run.call_args.kwargs["env"])
