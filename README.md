# Hermes Browser Upload

A native browser-cdp tool for inspecting file inputs and attaching explicitly authorized local files to an existing Chromium session over CDP. It never navigates, clicks Send, submits forms or reloads pages. Attaching can transmit file contents immediately.

## Purpose and use cases

Provide a native, bounded file-upload workflow for browser-driven tasks without relying on shell snippets, operating-system dialogs, or a second browser. The operator controls allowed roots and file access.

Typical use cases:

- Attach an approved screenshot to a browser-based support conversation.
- Supply a local report to an existing upload form, leaving form submission to a separate authorized action.
- Inspect the available file inputs before choosing a target.

## Requirements and installation

Linux (descriptor verification via procfs), Node.js 22+, and Hermes Agent 1.0.0 or a compatible later 1.x release with native plugin registration and configured `browser.cdp_url`.

    hermes plugins install isyuricunha/hermes-browser-upload --no-enable

Run `npm ci --ignore-scripts` in the installed plugin directory in the target Hermes profile to install the pinned Playwright dependency. Hermes manages Python plugin dependencies, not npm packages. Set explicit private operator-controlled roots before enabling the plugin:

    plugins:
      entries:
        browser-upload:
          settings:
            allowed_roots:
              - /absolute/path/to/approved/uploads

No directories are implicitly authorized. Use a dedicated folder for approved files; do not authorize your whole home, credential stores or system directories. Roots and local files must be absolute, existing paths. Hidden paths, traversal, native credential paths, files outside the approved roots and non-regular files are blocked. Linux file descriptors are verified before bounded reads.

Once the dependencies and allowed roots are configured, run:

```bash
hermes plugins enable browser-upload
hermes plugins doctor browser-upload --ci
```

Follow Hermes' activation report; start a new session if the tool registration is deferred. For a Git-installed plugin, run `hermes plugins update browser-upload`, then refresh the pinned npm dependencies with `npm ci --ignore-scripts` in the installed plugin directory.

## Usage

Use browser_upload with action=inspect and target_url (preferred) or target_origin. Select a unique existing enabled file input using the returned selector. Then use action=attach with the same target, selector and a list of 1–20 absolute file paths. The limits are 25 MiB per file and 80 MiB per operation. On ChatGPT the plugin checks visible removable attachment chips. On other sites input events verify transfer into the browser, not remote processing. Verify the site independently before claiming acceptance. If the target is ambiguous or the operation fails, do not blindly retry: an upload may already have reached the website.

The bundled skill browser-upload:attaching-browser-files is registered automatically. Messages, credentials and files are not committed to this repository. Do not expose the CDP port publicly.

## Tests

npm ci --ignore-scripts; npm test; python -B -m unittest discover -s tests.

## License

MIT.

## Release automation

After the test jobs pass on `main`, the workflow runs `@semantic-release/core` with locked dependencies under `release/`. Conventional Commits determine the next stable version. A release updates the version stamps and changelog, then verifies the Git tag and GitHub release. CI and documentation changes alone do not require a version bump.

Run `node --test release/manifest.test.mjs` from the checkout root with Node.js 26 to check version handling without publishing. After a release, fast-forward a clean development checkout with `git pull --ff-only`. Update the installed plugin separately with `hermes plugins update browser-upload`.

If publication stops after a version commit, compare the tested commit, changelog, tag, Git notes and GitHub release before retrying. Restore only missing artifacts from the verified release commit. Never move a published tag.
