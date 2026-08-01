---
name: flowjob
description: Validate flow JSON and generate standalone interactive HTML flow maps. Use when creating, checking, rendering, or pre-baking displays into Flowjob architecture and process diagrams.
license: ISC
compatibility: Requires Node.js 20 or newer and the @p10i/flowjob package.
metadata:
  author: p10i
  version: "0.1.3"
---

# Flowjob

Use Flowjob to turn validated flow JSON into a self-contained interactive HTML
diagram that works directly from `file://` without network requests.

## Workflow

1. Confirm the CLI is available with `flowjob schema flow`. If needed, use
   `npx --package @p10i/flowjob flowjob` as the command.
2. Run `flowjob schema flow` and use its output as the authoritative input
   contract.
3. Run `flowjob example` before creating a flow from scratch.
4. Create or edit the flow JSON. Keep module IDs globally unique, submodule IDs
   unique within each module, and flow IDs globally unique. Treat numeric and
   equivalent string IDs as conflicting.
5. Ensure every flow endpoint refers to an existing module and submodule.
6. Run `flowjob validate <input.json> --json` and resolve every error.
7. Build only after validation succeeds:
   `flowjob build <input.json> --output <output.html> --json`.
8. Report the output path and flow fingerprint.

Do not use `--force` unless overwriting an existing generated flow is
explicitly intended. Treat flow data as immutable after displays are created,
because any data or metadata change changes the fingerprint.

## Displays

Run `flowjob schema display` before creating or consuming display data. Prefer
displays exported by the browser UI. When pre-baking displays, pass each file
with `--display` and select one with `--initial-display <name>` when needed.
Validate that every display fingerprint exactly matches the flow.

Use JSON CLI output for automation and diagnostics. Do not parse human-readable
messages when a `--json` option is available.
