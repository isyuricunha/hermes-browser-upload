---
name: attaching-browser-files
description: Inspect and attach authorized files to an existing browser tab.
---

# Attaching browser files

Use browser_upload when the user authorizes attaching local files to an existing remote Chromium tab. Attaching may already transmit file contents to a website, even before any message is sent.

1. Identify the intended open tab and destination. Prefer its exact target_url rather than a broad target_origin.
2. Call action=inspect with the target. Use the returned selector for a unique enabled file input. Do not guess selectors or open unrelated tabs.
3. Call action=attach with the same target, selector and files (absolute authorized local paths, 1–20). The plugin enforces allowed roots, non-hidden paths, and size limits. Its current limits are 25 MiB/file and 80 MiB total.
4. Check the returned result and the destination UI. On ChatGPT, the tool checks removable attachment chips; elsewhere, a file input transfer is not proof that the remote site accepted the upload.

The tool never clicks Send, submits a form, navigates, or reloads. Send only through a separate authorized action. Never work around a path or destination guard by copying confidential files, using a shell upload, or modifying the browser configuration. If the tab or selector is ambiguous, stop and resolve it. For chatgpt_chat, use use_attached=true only for the correct already-staged conversation.
