"""Browser file attachments as a first-class Hermes browser-cdp tool.

Playwright is a pinned npm dependency installed under this plugin. A Node worker exists only as an
internal implementation detail, not as an agent-managed script dependency.
"""
from __future__ import annotations

import json
import logging
import os
from pathlib import Path
import shutil
import subprocess
from typing import Any

logger = logging.getLogger(__name__)
PLUGIN_DIR = Path(__file__).resolve().parent
ENGINE = PLUGIN_DIR / "engine.mjs"
PLAYWRIGHT = PLUGIN_DIR / "node_modules" / "playwright-core" / "index.mjs"

TOOL_SCHEMA = {
    "name": "browser_upload",
    "description": (
        "Inspect file-upload controls or attach user-authorized local files to an existing browser tab "
        "using the configured Chromium/CDP connection. No SCP, browser OS picker or Docker mount needed. "
        "Works with remote Docker browsers and file inputs hidden by React. "
        "Action inspect identifies matching tabs and enabled file input selectors; action attach transfers "
        "1-20 absolute local paths to a uniquely selected file input. Requires target_origin or exact "
        "target_url; prefer exact target_url if multiple tabs are open. "
        "It never sends chat messages, submits forms, clicks Send, navigates or reloads. "
        "Attaching may already transmit file contents to the destination site. "
        "Verify site-side acceptance and only report a sent message if separately sent."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "action": {
                "type": "string",
                "enum": ["inspect", "attach"],
                "description": "Inspect an existing tab, or attach files to it.",
            },
            "target_origin": {
                "type": "string",
                "description": "Browser origin, e.g. https://chatgpt.com; matches existing open tabs only.",
            },
            "target_url": {
                "type": "string",
                "description": "Exact URL of one existing open tab, instead of target_origin.",
            },
            "selector": {
                "type": "string",
                "description": "CSS selector for exactly one input[type=file]. Get it from inspect first.",
            },
            "files": {
                "type": "array",
                "items": {"type": "string"},
                "maxItems": 20,
                "description": "Absolute user-authorized paths on the agent machine; approved workspace folders only.",
            },
        },
        "required": ["action"],
        "additionalProperties": False,
    },
}


def _json_error(error: str) -> str:
    return json.dumps({"success": False, "error": error[:1000]}, ensure_ascii=False)


def _cdp_url() -> str:
    configured = os.environ.get("BROWSER_CDP_URL", "").strip()
    if configured:
        return configured
    try:
        from hermes_cli.config import load_config_readonly
        raw = load_config_readonly()
    except ImportError:
        return ""
    except Exception as exc:
        logger.warning("browser_upload could not read Hermes config: %s", type(exc).__name__)
        return ""
    browser = raw.get("browser") if isinstance(raw, dict) else None
    return str(browser.get("cdp_url") or "").strip() if isinstance(browser, dict) else ""


def handle(args: dict, *, allowed_roots=None, **_: Any) -> str:
    if not isinstance(args, dict) or set(args) - {"action", "target_origin", "target_url", "selector", "files"}:
        return _json_error("Invalid arguments")
    a = args
    action = a.get("action")
    if action not in ("inspect", "attach"):
        return _json_error("action must be inspect or attach")
    origin, url = a.get("target_origin"), a.get("target_url")
    if any(v is not None and not isinstance(v, str) for v in (origin, url)) or bool(origin) == bool(url):
        return _json_error("Provide exactly one non-empty target_origin or target_url")
    files = a.get("files") or []
    if not isinstance(files, list) or any(not isinstance(item, str) for item in files):
        return _json_error("files must be a list of absolute paths")
    if action == "attach" and not 1 <= len(files) <= 20:
        return _json_error("attach expects between 1 and 20 files")
    if action == "inspect" and files:
        return _json_error("inspect must not contain files")
    if a.get("selector") is not None and not isinstance(a.get("selector"), str):
        return _json_error("selector must be a string")
    if not ENGINE.is_file() or not PLAYWRIGHT.is_file():
        return _json_error("Bundled Chromium upload engine or Playwright is unavailable")
    cdp = _cdp_url()
    if not cdp:
        return _json_error("No Chromium/CDP endpoint configured in Hermes")
    node = shutil.which("node")
    if not node:
        return _json_error("Node.js runtime is unavailable")

    roots = []
    if action == "attach":
        if not isinstance(allowed_roots, list) or not allowed_roots:
            return _json_error("Configure explicit allowed_roots before attaching files")
        try:
            from agent.redact import _is_secret_file_arg
            from tools.path_security import has_unsafe_path_chars, has_traversal_component
            for value in allowed_roots:
                if not isinstance(value, str) or not Path(value).expanduser().is_absolute():
                    return _json_error("Allowed roots must be absolute directories")
                p = Path(value).expanduser().resolve(strict=True)
                if not p.is_dir() or p in (Path("/"), Path.home()) or any(x.startswith(".") for x in p.parts):
                    return _json_error("Unsafe allowed root")
                roots.append(str(p))
            for filename in files:
                p = Path(filename)
                if not p.is_absolute() or has_unsafe_path_chars(filename) or has_traversal_component(filename):
                    return _json_error("Unsafe file path")
                resolved = p.resolve(strict=True)
                if any(x.startswith(".") for x in p.parts + resolved.parts) or not any(resolved.is_relative_to(Path(r)) for r in roots):
                    return _json_error("File is outside allowed roots or hidden")
                if _is_secret_file_arg(filename) or _is_secret_file_arg(str(resolved)):
                    return _json_error("Credential paths are blocked")
        except Exception:
            return _json_error("Native path security validation failed")
    # Pass messages and paths over stdin; do not inherit the host's credentials.
    env = {"HOME": str(Path.home()), "PATH": os.environ.get("PATH", "/usr/bin:/bin")}
    argv = [node, str(ENGINE)]
    payload = {"args": {"command": action, "origin": origin, "url": url,
                        "selector": a.get("selector"), "files": files},
               "cdp": cdp, "roots": roots}
    try:
        result = subprocess.run(
            argv, env=env, cwd=str(PLUGIN_DIR), input=json.dumps(payload, ensure_ascii=False),
            stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            text=True, timeout=65, check=False,
        )
    except subprocess.TimeoutExpired:
        return _json_error("Browser upload timed out")
    except (OSError, ValueError) as exc:
        return _json_error(f"Upload engine failed to start: {type(exc).__name__}")
    replies = []
    for row in result.stdout.splitlines():
        try:
            item = json.loads(row)
        except ValueError:
            continue
        if isinstance(item, dict):
            replies.append(item)
    ok = result.returncode == 0 and bool(replies) and all(x.get("success") is True for x in replies)
    response = {"success": ok, "results": replies[:10]}
    if not ok:
        response["error"] = "Browser upload failed; inspect results for details"
    return json.dumps(response, ensure_ascii=False)


def register(ctx: Any) -> None:
    ctx.register_skill('attaching-browser-files', Path(__file__).resolve().parent / "skills" / 'attaching-browser-files' / "SKILL.md", description='Inspect and attach authorized files to an existing browser tab.')
    ctx.register_tool(
        name="browser_upload",
        toolset="browser-cdp",
        schema=TOOL_SCHEMA,
        handler=lambda args, **kw: handle(args, allowed_roots=ctx.get_config("allowed_roots", []), **kw),
        is_async=False,
        description=TOOL_SCHEMA["description"],
        emoji="📎",
    )
