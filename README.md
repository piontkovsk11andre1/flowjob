# Flow Map Explorer

This project is a small interactive UI for exploring class, method, event, and database-table relationships as a directional map.

The idea is to model:

- modules
- submodules or methods inside each module
- typed relations between methods
- events, method calls, and database reads/writes in the same map

The UI renders a target module in the center and lets the user expand handlers, inspect incoming and outgoing relations, and grow the diagram left or right as connections are selected.

## What We Are Building

We are building a visual flow explorer for architecture and integration maps.

The format supports:

- a JSON data source
- modules with submodules
- absolute direction: incoming on the left, outgoing on the right
- multiple simultaneously selected branches
- message grouping by type and destination module
- connection-aware grouping so `event`, `call`, `read`, and `write` variants stay separate
- storage-style read and write connections in the same view
- module and relation typing for visual styling

The goal is to make it easy to inspect how handlers communicate across modules without reading a static document or manually tracing arrows.

## What Has Been Achieved

The current prototype already includes:

- a tree-based branching layout instead of a single linear chain
- a centered target module with horizontally growing columns
- a desktop-style top menu with `File` and `View` sections
- two app layouts: a `Top Panel` layout and a `Sidebar` layout
- in `Sidebar` layout, the `File` and `View` menu lives inside the sidebar instead of spanning the full top width
- a right-side frame panel opened from per-element `View` context-menu actions
- persistent path state with new, save, save as, delete, load, export JSON, and import JSON actions
- theme switching under the `View` menu with `Light`, `Dark`, and `System` modes
- persisted layout mode so the app reopens in the last selected layout
- JSON export as a downloaded `.json` file
- a left sidebar mode with switchable `Target` and `Saved Paths` lists
- flow pills grouped by flow name within the same destination module
- a temporary `Connections` filter list that lets you include `Event`, `Calls`, `Reads (database)`, and `Writes (database)` in new selection
- a compact count on a pill when the same message fans into multiple submodules of that one destination module
- separate pills when the same destination module receives different connection categories from the same source submodule
- LeaderLine-based visual connections between handlers and message pills
- Opening the same direct connection from both sides creates only one visible connection
- hover highlighting that keeps only the selected handler's lines fully visible
- context menus on modules, handlers, and messages
- merge actions for duplicate same-module cards, plus submodule-level split to a new module copy
- sorting for modules, handlers, and message pills with disabled move actions at boundaries
- hide/remove actions with cascade cleanup of dependent branches
- preserved sort state in exported/imported JSON
- typed module styling with configurable colors and optional emoji in module headers
- typed relation styling with configurable pill and line colors
- a more realistic sample architecture showing controller methods, service calls, emitted events, and database-table access

## Current Interaction Model

1. Use `View` to switch between the `Top Panel` and `Sidebar` layouts.
2. In the `Top Panel` layout, choose a target module from the visible selector and load saved paths from the saved-path selector.
3. In the `Sidebar` layout, the `File` and `View` menu is part of the left sidebar, and the top header is hidden.
4. In the `Sidebar` layout, switch between the `Target` and `Saved Paths` lists on the left side and choose the item you want to open.
5. Use `File` for new, save, save as, delete, import JSON, and export JSON actions.
6. Click a handler or method to open its available relations.
7. Click a connection pill to add the connected destination module as a new branch.
8. When the same event reaches multiple submodules inside that one destination module, the pill shows a count such as `OrderPlaced (2)`.
9. Use the `Connections` filter list to choose which connection categories are available for new selection.
10. The visible pill label stays as the flow name; connection category is part of filtering, not the pill text.
11. If the same flow reaches two different destination modules, each module is shown as a separate pill.
12. Keep multiple branches open to compare flows.
13. Picked branches stay visible even when their connection category is filtered out from new selection.
14. Use right-click or long press for sorting, merge, split, and cleanup actions. Any connected submodule on a non-target module card can be moved into its own module copy, whether that card came from grouping or from a previous merge.
15. Use `View` on a module, handler, or message context menu to open its configured page in a frame that slides in from the right.
16. Use the `View` menu to switch between `Light`, `Dark`, and `System` display modes.
17. Save, delete, or export the current exploration state when needed.

## Data Model

The demo data is exposed through `window.MAP_DATA` and currently contains:

- `moduleTypes`: visual configuration for module categories
- `relationTypes`: visual configuration for relation categories
- `detailFilterOptions`: connection categories available in the temporary filter UI
- `detailLevelLabels`: visible labels for those connection categories
- `modules`: modules with ids, names, types, `viewUrl`, and submodules
- `submodules`: method definitions inside each module, each with its own `viewUrl`
- `flows`: directional links between submodules with a visible `type`, a `relationType`, an optional per-flow `detailLevel` override, and a `viewUrl`

## Why This Exists

Architecture diagrams usually go stale quickly and are hard to explore when they flatten multiple interaction types into one picture.

This explorer is intended to make those relationships inspectable, sortable, and exportable while staying simple enough to run as a static HTML/CSS/JS prototype.