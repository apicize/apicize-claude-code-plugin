# Apicize plugin for Claude Code

A Claude Code plugin that automates the [Apicize](https://www.apicize.com) HTTP testing tool:

- Create and edit Apicize workbooks (`.apicize`), private parameter files (`.apicize-priv`), and global parameters (`globals.json`) — including listing and searching entries, and reading/writing AES-256-GCM encrypted parameter values.
- Import an OpenAPI specification into a workbook with default requests and tests.
- Author Chai tests on requests.
- Run workbooks with `apicize-run` and report results.

> Requires Claude Code (filesystem-based). It runs the local `apicize-run` CLI and reads/writes local Apicize files, so it does **not** work in the cloud Claude app sandbox.

## Repository layout

```
.claude-plugin/
  marketplace.json            # marketplace manifest (lists the apicize plugin)
plugins/
  apicize/
    .claude-plugin/
      plugin.json             # plugin manifest
    skills/
      apicize/
        SKILL.md              # the skill
        apicize-schema.json   # full workbook JSON schema
        scripts/
          crypto.mjs          # AES-256-GCM encrypt/decrypt helper (Node, no deps)
```

This repo is both a plugin and a single-plugin marketplace.

## Install

Publish this repo to git (e.g. GitHub), then in Claude Code:

```
/plugin marketplace add apicize/apicize-claude-code-plugin
/plugin install apicize@apicize-marketplace
```

To verify: `/plugin list` should show `apicize`, and the `apicize` skill becomes available.

### Team / non-interactive install

Add to project `.claude/settings.json` (shared via version control):

```json
{
  "extraKnownMarketplaces": {
    "apicize-marketplace": {
      "source": { "source": "github", "repo": "apicize/apicize-claude-code-plugin" }
    }
  },
  "enabledPlugins": {
    "apicize@apicize-marketplace": true
  }
}
```

## Requirements

- Claude Code.
- [`apicize-run`](https://www.github.com/apicize/cli/releases/latest) on `PATH` (the skill prompts for its location otherwise).
- Node.js (for the bundled `crypto.mjs` encryption helper).

## Updating

Bump `version` in `plugins/apicize/.claude-plugin/plugin.json` on each release; users get the update via `/plugin update apicize@apicize-marketplace`. (If you omit `version`, every new commit is treated as an update.)
