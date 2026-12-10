"""Offline regression checks for the installed Hermes plugin contract."""
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch
import tempfile
import os

spec = importlib.util.spec_from_file_location("compat_plugin", Path(__file__).resolve().parents[1] / "__init__.py")
plugin = importlib.util.module_from_spec(spec)
spec.loader.exec_module(plugin)

class CompatibilityTests(unittest.TestCase):
    def test_empty_request_fails_without_browser(self):
        import json
        result = json.loads(plugin.handle({}))
        self.assertFalse(result.get("success"))
