# Changelog

## 0.1.3

- Add CLI commands that print the flow schema, display schema, and complete example as JSON.
- Add a standards-compliant Agent Skill and a CLI command that prints it.

## 0.1.2

- Replace the dark default border on untyped modules with theme-specific border colors.
- Verify dark-to-light theme transitions restore all module colors.

## 0.1.1

- Fix dark-theme card and header colors for modules without a type accent.
- Continue requested target and view switches without saving when the save prompt is declined.

## 0.1.0

- Add the Node 20 ESM library and `flowjob` CLI.
- Generate deterministic, standalone, offline HTML flows.
- Add versioned flow and display schemas with validation diagnostics.
- Add canonical SHA-256 flow fingerprints.
- Support pre-baked displays and fingerprint-scoped browser persistence.
- Export and import display JSON from generated flows.
- Export the current browser display as a new standalone flow.
- Add the `window.flowjob` browser API for agents and scripts.
- Fix unsupported filter normalization and virtualized sidebar boundary focus.
- Automate the complete in-browser function suite in `test:all`.
- Run every browser test against generated standalone flows and remove the parallel development HTML page.
- Embed local View documents with `iframe.srcdoc` so generated flows remain offline.
