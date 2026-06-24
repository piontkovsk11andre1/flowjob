# Flow Map Explorer Test Specification

This document describes the in-browser unit/integration suite in `index.test.js`, the Playwright end-to-end suite in `playwright/flow-map.spec.js`, the dedicated fixture data in `test-data.js`, and the expected outcomes.

## Scope

The combined suites verify:

1. Pure helper functions.
2. State and layout behavior.
3. Branch creation, merge, detach, promotion, and removal logic.
4. Submodule ownership and split behavior.
5. Module and message ordering behavior.
6. DOM rendering and menu behavior.
7. Frame view URL resolution and right-side panel behavior.
8. Storage, theme, toolbar, command behavior, temporary detail filtering, and read/edit interaction mode.
9. Full exported-function coverage through the browser test API.
10. Fixture-backed browser regressions that reproduce duplicate-pill, incoming-grouping, and branch-move scenarios without depending on the demo graph in `data.js`.
11. End-to-end browser behavior in desktop and mobile viewports, including keyboard-only operation paths, long-press and pan gesture handling, large-data responsiveness, virtualization behavior, import/export flows, storage/snapshot recovery paths, and persistence across reload.

## How To Run

### In-browser suite (`index.test.js`)

1. Open `index.html` in a browser.
2. Open DevTools.
3. Run `runIndexTests()` in the console.
4. Expected result: all tests pass, zero failures, and exported function coverage is complete.

### Playwright suite (`playwright/flow-map.spec.js`)

1. Run `npm test` (or `npx playwright test`).
2. Optional focused runs:
   - `npm run test:desktop`
   - `npm run test:mobile`
3. Expected result: all Playwright tests pass in configured projects and the command exits with status code `0`.

## Expected Overall Outcome

- `runIndexTests()` returns a summary object.
- In-browser expected summary status: `failed = 0`.
- In-browser expected coverage status: all exported functions are exercised.
- Current in-browser expected coverage value: `160 / 160` exported functions covered.
- `playwright test` passes with no failed tests.

`160 / 160` coverage applies to the `index.js` exported-function instrumentation used by `index.test.js`; Playwright coverage is scenario-based end-to-end behavior coverage.

The `160` total is derived from the instrumented function registry in `index.js` (`Object.keys({...})` wiring into `testApi.functionNames`), and the in-browser suite computes `covered/total` from that runtime list. Keep this value synchronized when that registry changes.

## Playwright End-To-End Coverage Areas

`playwright/flow-map.spec.js` covers regression and usability behavior that the in-browser function suite does not fully simulate, including:

1. Pointer and touch interaction reliability (long-press, pointer cancel, drag-pan thresholds, synthetic delayed click suppression).
2. Keyboard-only operation for module/submodule/flow actions and context-menu navigation (`Arrow`, `Enter`/`Space`, `Escape`) across top and sidebar layouts.
3. Responsive behavior across desktop, mobile portrait/landscape, and tiny viewport scenarios.
4. Large-data and stress behavior for root option chunking, module chunking, deferred line drawing, and row/column/pill virtualization.
5. Persistence and file operations (reload persistence, save/save as/delete, import/export round-trip, malformed/recoverable JSON handling, large snapshot hydration lock behavior).
6. Recovery behavior under unreliable stored/input data (corrupted saved-path storage, malformed snapshots, duplicate-id normalization, mixed numeric/string endpoint and flow ids).
7. Read-mode vs edit-mode behavior for frame panel opening and non-mutating interactions.
8. Large-data UX under stress (chunked module/pill rendering, row/column/pill virtualization, latency budgets, repeated rerender lifecycle stability).
9. Connections filter UX parity across top and sidebar surfaces (sync, keyboard toggling, open/close behavior, empty-state hinting).

## Fixture-Backed Browser Regressions

The suite now uses `window.TEST_MAP_DATA_FIXTURES` from `test-data.js` for scenario-specific browser regressions. These fixture datasets are intentionally smaller than the demo graph so each regression can assert one behavior in isolation.

Current dedicated fixture scenarios:

1. `minimal`: proves the test API can swap datasets with `setData()` and restore the demo graph with `resetData()`.
2. `incomingReadGroups`: verifies incoming read groups remain separated by source submodule rather than collapsing into a single pill.
3. `reverseEdgeReadVisibility`: verifies an already connected reverse-edge read stays picked, renders only once, and does not expose a stale selectable duplicate.
4. `branchMoveOrdering`: verifies a branch-backed `CheckoutController` card can move upward and that the rendered browser order changes accordingly.
5. `partialGroupedEntry`: verifies clicking a partially covered grouped pill adds the missing flow while preserving the already connected flow.
6. `largeGraphStress`: verifies the UI keeps expected interactions available when many modules and flows are rendered from one target.
7. `malformedImportData`: verifies malformed imported module/submodule/flow records are sanitized while valid entries remain usable.
8. `duplicateIdNormalization`: verifies duplicate module/submodule/flow ids are deterministically deduped.
9. `mixedEndpointIds`: verifies numeric/string endpoint id mixtures resolve to canonical module/submodule records.
10. `mixedFlowIds`: verifies numeric/string flow ids behave identically across create/find/toggle/render paths.
11. `customDetailOrder`: verifies custom detail option ordering is respected by normalization and effective-level resolution.
12. `customDetailMissingLevels`: verifies unavailable legacy detail levels are remapped to supported fixture levels.
13. `customDetailNonLegacyOptions`: verifies non-legacy detail options remain first-class and legacy levels are excluded/remapped.

### Browser Regression Section Layout

The fixture-backed scenarios are grouped under a dedicated `browser regressions` section inside `index.test.js`. It includes data-swap sanity checks plus targeted regressions for:

1. Incoming grouping and incoming-pill deduping.
2. Branch order movement in rendered browser layout.
3. Partial grouped-flow open behavior.
4. Reverse-edge visibility and picked-state correctness.
5. Snapshot/data normalization for malformed, duplicate-id, and mixed-id payloads.
6. Detail-level normalization parity for custom, missing, and non-legacy filter-option fixtures.
7. Large-graph stress and deferred/chunked render behavior.
8. Touch long-press and background-pan guard behavior.
9. Sidebar usability with realistic large counts.

This structure is intentional: helper, state, and render assertions stay in their original sections, while multi-step browser regressions that depend on fixture swapping stay isolated in one block.

## Test Cases

### Helpers

| Test Case | Expected Result |
| --- | --- |
| `getModule` | Returns the `orders` module and its `name` is `CheckoutController`. |
| `getFlow` | Returns flow `f1` and its `type` is `placeOrder()`. |
| `getSubmodule` | Returns `orders.submit` and its `name` is `submitOrder()`. |
| `flowsForSubmodule` | `flowsForSubmodule("orders", "submit", "out")` returns 4 flows. |
| `sortedJoin` | `sortedJoin(["b", "a"])` returns `a|b`. |
| `cssEscape` | `cssEscape('a"b\\c')` returns `a\\"b\\\\c`. |
| `getModuleTypeDef` | `getModuleTypeDef("domain")` returns a definition whose `label` is `Application class`. |
| `getRelationTypeDef` | `getRelationTypeDef("event")` returns a definition whose `label` is `Event`. |
| `hexToRgba` | `hexToRgba("#abc", 0.5)` returns `rgba(170,187,204,0.5)`. |
| `colorWithAlpha` | `colorWithAlpha("#000000", 0.25)` returns `rgba(0,0,0,0.25)`. |
| `normalizeViewUrl` | Trims surrounding whitespace from a configured frame URL string. |
| `normalizeDetailLevel` | Unknown values normalize to `event`. |
| `detailLevelLabel` | `detailLevelLabel("call")` returns `Calls`. |
| `effectiveDetailLevel` | Flow `f4` resolves to `call`, and an explicit override can force `read`. |
| `normalizeDetailFilterLevels` | Normalizes and deduplicates the selected connection categories to `event`, `call`, `read`, `write` order. |
| `currentDetailFilter` | Defaults to `[`event`, `call`, `read`, `write`]`. |
| `matchesDetailFilter` | A `write` flow does not match the filter `[`call`]`. |
| `filterFlowsByDetail` | Filtering `[f4, f4b]` by `write` returns only `f4b`. |
| `selectedValuesFromSelect` | Reads the selected values from the multi-select Connections list. |
| `ensureSortKeys` | Produces `{ x: 0, y: 1 }` for two entries keyed by `id`. |
| `currentTheme` | After applying light theme, `currentTheme()` returns `light`. |
| `moduleStyle` | Style string contains `--module-accent` for the `orders` module. |
| `relationTone` | `relationTone("event")` returns a tone whose `label` is `Event`. |
| `flowPillStyle` | Style string contains `--pill-bg` for an event pill. |
| `lineStyleForRelation` | Picked event relation uses `endPlug = arrow2`. |
| `moduleViewData` | Returns a non-null view descriptor for the `orders` module. |
| `submoduleViewData` | Returns a non-null view descriptor for `orders.submit`. |
| `flowGroupViewData` | Returns a shared descriptor for grouped `OrderPlaced` flows and `null` when grouped URLs disagree. |
| `setData fixture module count` | Swapping to the minimal fixture exposes exactly 2 modules in the active dataset. |
| `setData fixture target` | Swapping to the minimal fixture resets the target module to `fixture_target`. |
| `setData getModule` | After fixture swap, `getModule("fixture_target")` returns `Fixture Target`. |
| `setData getFlow` | After fixture swap, `getFlow("fixture_f1")` returns the fixture flow `load()`. |
| `setData target select options` | After fixture swap, the target dropdown contains only `fixture_target` and `fixture_store`. |
| `setData detail filter selection` | After fixture swap, the active Connections filter matches the fixture’s only option, `call`. |
| `setData detail filter summary` | After fixture swap, the top Connections trigger summary becomes `Calls`. |
| `resetData restores demo module` | Resetting fixture data restores the demo `orders` module named `CheckoutController`. |
| `defaultColumnState` | `defaultColumnState(true).expanded` is `true`. |
| `defaultState` | `defaultState("payments").targetModuleId` is `payments`. |
| `cloneData` | Deep clone of `{ a: { b: 1 } }` matches the original structure. |
| `nodeKeyForBranch` | `nodeKeyForBranch(7)` returns `B7`. |
| `targetKey` | `targetKey()` returns `T`. |

### State And Layout

| Test Case | Expected Result |
| --- | --- |
| `findBranchById` | A created branch can be found and its destination module is `payments`. |
| `primaryBranchId` | A non-merged branch resolves to its own id as the primary id. |
| `visualNodeKeyForBranchId` | Returns `B<branchId>` for a primary branch. |
| `parentKeyOf` | A branch created from the target has parent key `T`. |
| `branchSignature` | `branchSignature("T", "out", "submit", ["f3", "f2"])` returns `T|out|submit|f2|f3`. |
| `buildLayout` | Layout contains both the target node and the created branch node. |
| `getColState` | Returns a non-null column state for `T`. |
| `anchorSubmodulesFor` | Target anchors include `submit` after creating a branch from `submit`. |
| `findBranchBySig` | Finds the branch created from `T -> submit -> f3`. |
| `edgeContextKey` | `edgeContextKey("T", "B1", ["f3", "f2"])` returns `T>B1|f2|f3`. |
| `branchEdgeContextKey` | Branch edge context matches `T>B<branchId>|f3`. |
| `findBranchByEdgeContext` | Finds the created branch by its source, destination, and flow ids. |
| `adjacentNodeKeysForEntry` | Returns the branch node adjacent to the target for the selected flow. |
| `findExistingRenderedEdgeBranch` | Finds the already rendered branch for the selected flow group. |
| `prospectiveEdgeContextKey` | Returns the same edge-context key as the matching rendered branch. |
| `groupEntryIdentityFromContext` | Returns `G|T|submit|payments|OrderPlaced|event|message` for the selected entry. |
| `groupEntryIdentity` | Returns the same grouped identity for the equivalent entry object. |
| `findExistingBranchForEntry` | Resolves the existing branch for the selected outgoing entry. |
| `findExistingBranchesCoveringFlowIds` | For `f4` and `f4b`, returns 2 matching branches. |
| `canonicalDestinationModuleId` | For `f3`, the canonical destination module id is `payments`. |
| `groupedEntryBranchIds` | Combines destination-group ids into `[1, 2, 3]`. |
| `groupedEntryCoveredFlowIds` | Combines covered flow ids into `["f3", "f4"]`. |
| `removeBranchCascade` | Removing a branch cascades and leaves `findBranchById(branchId) === null`. |
| `togglePick remove` | Toggling an already picked branch removes it. |
| `openGroupedEntry` | Opening a partial grouped entry produces 2 matching covering branches. |

### Branch Operations

| Test Case | Expected Result |
| --- | --- |
| `siblingBranchesInColumn` | Two same-column branches are returned for the inventory column. |
| `canMoveBranch` | A branch with a sibling below can move downward. |
| `mergeableSiblingBranch` | Adjacent same-destination branch is returned as merge candidate. |
| `canMergeBranch` | Merge eligibility returns `true` for adjacent same-destination branches. |
| `moveBranch` | After moving down, the branch appears at index `1` within siblings. |
| `mergeColumnStateInto` | Target merged column state remains present after merge-state copy. |
| `matchingChildBranch` | Returns `null` when the candidate child branch does not match an existing child. |
| `removeBranchWithoutCascade` | Removes only the selected branch, leaving `findBranchById` as `null`. |
| `mergeBranchTree` | Merged group for the primary branch contains at least 2 branches. |
| `mergedBranchGroup` | Merged follower resolves to the primary branch id. |
| `mergeBranch` | Merging another same-destination branch resolves its primary id to the existing primary branch. |
| `detachBranchFromMergedGroup` | Detaching a follower returns that follower id as `detachedBranchId`. |
| `placeBranchAfter` | Reordering after an anchor leaves at least 2 siblings in the same column. |
| `promoteMergedBranch` | Promoting a merged branch returns the follower branch id as the new primary. |
| `removeBranchPreservingMerged` | Removing a merged branch leaves `findBranchById` as `null` for that branch. |
| `checkout branch can move up` | In the `branchMoveOrdering` fixture, the `CheckoutController` branch can move upward within its sibling column. |
| `checkout starts below payments in browser` | Before moving, the rendered `CheckoutController` card appears below `PaymentsGateway`. |
| `checkout move up menu enabled` | The module-card context menu enables `Move up` for the fixture `CheckoutController` branch. |
| `checkout moves above payments in browser` | After `moveBranch(-1)`, the rendered `CheckoutController` card appears above `PaymentsGateway`. |
| `checkout branch reaches top after move up` | After moving up once, the fixture `CheckoutController` branch can no longer move further upward. |

### Submodule Ownership And Splitting

| Test Case | Expected Result |
| --- | --- |
| `branchAnchorsSubmodule` | Branch anchored to inventory returns `true` for submodule `reserve`. |
| `branchOwnsSubmodule` | Branch ownership for `inventory.reserve` returns `true`. |
| `flowIdsForSubmoduleOnBranch` | Returns `["f4"]` for `inventory.reserve` on the branch. |
| `ownedSubmoduleIdsForBranch` | Owned submodule map contains `reserve`. |
| `ownedSubmoduleIdsForGroup` | Group-owned submodule map contains `projection`. |
| `applyMergedStateToOwnedSubmodules` | Open-state for `reserve` is restored to `true` on the target merged node. |
| `splitCandidateBranchForSubmodule` | Returns the branch that owns `projection` within the merged inventory node. |
| `splitContextForSubmodule` | Returns a context whose `ownerBranchId` matches the branch owning `projection`. |
| `splitBranchOffSubmodule` | Splitting a combined branch by `inventory.reserve` returns a non-null split result. |
| `moveSubmoduleToModuleCopy` | Moving `projection` to a module copy completes and leaves a valid merged-group state. |

### Module And Message Ordering

| Test Case | Expected Result |
| --- | --- |
| `removeModuleGroupByBranch` | Removing a module group deletes the primary branch. |
| `removeModuleGroupByBranch cascade` | Descendant branches of the removed group are also deleted. |
| `removeModuleByBranch` | Removing a single module branch deletes that branch. |
| `ensureSubmoduleSortKeys` | Generated sort-key map gives `submit` index `0`. |
| `moveSubmoduleInView` | Moving `submit` down updates its sort key to `1`. |
| `messageEntryKey` | Entry key for the test message is `O|T|out|submit|f3`. |
| `naturalMessageEntryCompare` | Picked entry sorts before the non-picked comparison entry. |
| `ensureMessageSortKeys` | Message sort keys are assigned for the test entry. |
| `messageEntryCompare` | Explicit compare keeps the first entry ahead of the second. |
| `moveMessageInView` | Moving the first message down results in its stored sort key becoming greater than the second entry's key. |

### DOM And Render

| Test Case | Expected Result |
| --- | --- |
| `toggleSubmodule` | Toggling `T.submit` marks it as open in column state. |
| `toggleModuleExpansion` | Toggling expansion flips the `expanded` flag for the target column. |
| `nodeKeyForBranchObj` | Returns `B<branchId>` for the rendered payments branch. |
| `branchTouchesSubmoduleOnNode` | Returns `true` for the payments branch touching `orders.submit` on the target node. |
| `hideSubmodule` | Hiding `orders.submit` sets `hiddenSubmoduleIds.submit` to `true`. |
| `showContextMenu` | Creates a non-null context menu element. |
| `openContextMenuForEvent` | Opens a non-null context menu from event coordinates. |
| `showAnchoredMenu` | Opens a non-null anchored menu. |
| `closeContextMenu` | Clears the active menu so `menuEl` becomes `null`. |
| `withLongPress` | Returns and executes a touch-wrapper safely without throwing for non-touch input. |
| `makeLine` | Returns a non-null line object when LeaderLine is stubbed. |
| `repositionLines` | Calling `repositionLines` increments the stub line's `positionCount`. |
| `scroll line reposition throttled` | A burst of scroll events schedules at most one immediate line-reposition frame update. |
| `resize line reposition debounced` | A burst of resize events collapses line-reposition work to a single delayed update window. |
| `highlightLinesForSubmodule` | Highlighting adds at least one options update to the stub line. |
| `dimColor` | `dimColor("#ffffff")` returns `rgba(255,255,255,0.3)`. |
| `clearLines` | Clears tracked active lines so count becomes `0`. |
| `el` | Creates an element whose `className` is `demo`. |
| `openFramePanel` | Opening a configured view marks the side panel as open. |
| `renderFramePanel` | Rendering panel state writes the expected iframe `src`. |
| `closeFramePanel` | Closing the side panel restores `aria-hidden="true"`. |
| `render` | Rendering produces children inside the diagram element. |
| `centerTarget` | Completing target-centering should not throw. |
| `renderModuleNode` | Returns an element whose class includes `module-card`. |
| `renderSubmodule` | Returns an element whose class includes `submodule`. |
| `renderGapColumn` | Returns a non-null gap column element for the active layout. |
| `groupFlows` | Grouping outgoing flows from `orders.submit` produces 4 grouped entries because `event`, `call`, and `write` variants stay separate. |
| `groupFlows incoming separates sources` | In the `incomingReadGroups` fixture, incoming `findOrder()` flows remain split into 3 groups because source submodules stay distinct. |
| `renderFlowPill` | Returns an element whose class includes `flow-pill`, writes `data-detail-level`, and keeps only the flow name in visible text. |
| `call filter hides write option` | With the filter set to `[`call`]`, the `f4b` option pill is not rendered for new selection. |
| `write filter shows write pill` | With the filter set to `[`write`]`, the `f4b` option pill is rendered. |
| `filtered write branch stays visible` | A picked write branch still renders when the filter switches back to `[`call`]`. |
| `buildDataSelector` | Returns `.flow-pill[data-node-key="T"][data-side="out"]` for the supplied selector data. |
| `findDiagramEl` | Finds the rendered target module card element. |
| `findSubmoduleEl` | Finds the rendered `T.submit` submodule element. |
| `findPillEl` | Finds the rendered pill element for the `f3` branch. |
| `module context View item` | Right-clicking a rendered module exposes a `View` menu item. |
| `module context View first edit mode` | In edit mode, `View` is the first module context-menu item. |
| `submodule context View item` | Right-clicking a rendered submodule exposes a `View` menu item. |
| `submodule context View first edit mode` | In edit mode, `View` is the first submodule context-menu item. |
| `message context View item` | Right-clicking a rendered grouped message pill exposes a `View` menu item. |
| `message context View first edit mode` | In edit mode, `View` is the first message context-menu item. |
| `module context View only read mode` | In read mode, the module context menu contains only `View`. |
| `submodule context View only read mode` | In read mode, the submodule context menu contains only `View`. |
| `message context View only read mode` | In read mode, the message context menu contains only `View`. |
| `read mode module click view` | Clicking the target module header in read mode opens its configured view without mutating diagram state. |
| `read mode submodule click view` | Clicking a submodule in read mode opens its configured view without mutating diagram state. |
| `read mode message click view` | Clicking a message pill in read mode opens its configured view without mutating diagram state. |
| `edit mode module click toggles` | Clicking the target module header in edit mode still toggles expansion. |
| `edit mode submodule click toggles` | Clicking a submodule in edit mode still opens that submodule branch slot. |
| `edit mode message click opens branch` | Clicking a message pill in edit mode still opens the grouped entry branch. |
| `partial grouped pill renders` | In the `partialGroupedEntry` fixture, a grouped read pill renders for the two same-type reads into one destination module while only one flow is currently connected. |
| `partial grouped click keeps existing branch` | Clicking the partially covered grouped pill does not remove the already selected branch. |
| `partial grouped click adds missing branch` | Clicking the partially covered grouped pill creates the missing branch rather than removing the current connection. |
| `partial grouped click preserves both connections` | After the click, both grouped flow ids are covered by existing branches. |
| `partial grouped pill becomes picked after click` | After the click, the grouped pill is rendered in a picked state rather than remaining partial or disappearing. |
| `selected read pill stays on source submodule` | In the `reverseEdgeReadVisibility` fixture, the picked read connection remains visible on the source-side submodule after opening the child node. |
| `sibling source options stay visible after selecting read pill` | In the `reverseEdgeReadVisibility` fixture, the source-side write option remains visible after the read branch is selected. |
| `opening child submodule keeps source node open` | In the `reverseEdgeReadVisibility` fixture, opening the child read submodule does not close the source node’s selected submodule. |
| `child node submodule remains open` | In the `reverseEdgeReadVisibility` fixture, the child node keeps its read submodule open after render. |
| `reverse connected read pill renders once` | In the `reverseEdgeReadVisibility` fixture, the connected read flow appears only once in the rendered diagram. |
| `reverse connected read pill has no duplicate selectable option` | In the `reverseEdgeReadVisibility` fixture, there is no unpicked duplicate pill for the already connected read flow. |
| `reverse connected read pill stays picked` | In the `reverseEdgeReadVisibility` fixture, the rendered read pill remains marked as picked. |
| `render preserves scroll` | A normal edit-triggered render preserves the current horizontal diagram scroll position. |
| `resize preserves manual pan` | After the user manually pans the diagram, a browser `resize` event keeps the current horizontal scroll position instead of re-centering the target. |
| `drawLines` | Drawing lines should complete without throwing. |
| `large graph root groups` | In the `largeGraphStress` fixture, opening the target source submodule yields 18 grouped outgoing options. |
| `large graph renders many modules` | In the `largeGraphStress` fixture, creating one branch per group renders at least 19 module cards (target + branches). |
| `large graph expands grid` | In the `largeGraphStress` fixture, the computed layout spans multiple grid columns. |
| `large graph chain pill visible` | In the `largeGraphStress` fixture, after opening a branch submodule, the chain continuation pill is visible. |

### Frame Panel, Storage, Theme, Menus, And Toolbar

| Test Case | Expected Result |
| --- | --- |
| `saveStored and loadStored` | Saving `{ demo: { ok: true } }` and reloading returns the same object. |
| `saveThemePreference and loadThemePreference` | Saving `dark` reloads as `dark`. |
| `saveLayoutPreference and loadLayoutPreference` | Saving `sidebar` reloads as `sidebar`. |
| `loadInteractionModePreference default` | When no interaction-mode preference is stored, loading defaults to `edit`. |
| `saveInteractionModePreference and loadInteractionModePreference` | Saving `read` reloads as `read`. |
| `resolveTheme` | Resolving `system` returns either `light` or `dark`. |
| `setSavedPathSelection and selectedSavedPathName` | Selecting `demo` results in `selectedSavedPathName()` returning `demo`. |
| `updateThemeButton` | Updating theme display state should complete without throwing. |
| `applyThemePreference` | Applying `light` results in `currentTheme()` returning `light`. |
| `refreshSavedPathsDropdown` | The saved-path dropdown contains `alpha` and the sidebar saved-path list also shows it. |
| `snapshotState and restoreState` | Restoring a snapshot resets `targetModuleId` to the snapshot value. |
| `detail filter excluded from snapshotState` | The active `Connections` filter does not appear in a saved snapshot. |
| `detail filter excluded from restoreState` | Restoring a snapshot does not overwrite the active temporary `Connections` filter selection. |
| `frame panel excluded from snapshotState` | Restoring a saved snapshot does not reopen the transient frame panel. |
| `centerDiagramTarget` | Completing center logic for the diagram should not throw. |
| `getFileMenuItems` | File menu contains `New Path`, `Save`, `Save As...`, `Delete Saved Path`, `Import JSON...`, and `Export JSON`. |
| `getEditMenuItems` | Edit menu contains `Edit Mode: On` and `Edit Mode: Off`. |
| `getViewMenuItems` | View menu includes layout options and theme options. |
| `getThemeMenuItems` | Theme menu item count is exactly 3. |
| `toolbar mode indicator read` | Switching to read mode updates the top toolbar mode indicator to `Readonly Mode`. |
| `sidebar mode indicator read` | Switching to read mode updates the sidebar mode indicator to `Readonly Mode`. |
| `toolbar mode indicator edit` | Switching back to edit mode updates the top toolbar mode indicator to `Edit Mode`. |
| `syncDetailFilterUi` | Syncing the UI writes the active filter selection into the multi-select controls. |
| `setDetailFilter` | Setting the filter changes `currentDetailFilter()`. |
| `bindToolbarMenu` | Binding a toolbar menu should complete without throwing. |
| `openToolbarMenu` | Opening a toolbar menu creates a non-null menu element. |
| `initToolbar` | Target select contains at least as many options as there are modules, both `Connections` filter controls are synced, the top Edit trigger and top mode indicator exist, and the sidebar target list is populated. |
| `toolbar detail filter change` | Changing the top `Connections` control updates the active filter and syncs the sidebar list. |
| `sidebar detail filter change` | Changing the sidebar `Connections` list updates the active filter and syncs the top control. |
| `initToolbar sidebar edit menu trigger` | Sidebar layout exposes its own `Edit` menu trigger. |
| `initToolbar sidebar mode indicator` | Sidebar layout exposes its own visible mode indicator. |
| `commands.savePath` | Saving a path via the command creates stored entry `spec-path` and overwrites the active saved path without prompting again. |
| `sidebar header new title` | With no saved path selected, the sidebar title shows `New`. |
| `sidebar header saved path title` | After saving to `spec-path`, the sidebar title shows `spec-path`. |
| `sidebar header dirty title` | After an edit-mode modification, the sidebar title shows the current path name with ` *`, such as `spec-path *`. |
| `commands.selectTarget confirm save` | Canceling the save confirmation prevents a dirty target switch. |
| `commands.selectTarget blocked` | After canceling the save confirmation, the current target remains unchanged. |
| `sidebar header dirty title blocked` | Canceling the target switch keeps the dirty current-path title visible, such as `spec-path *`. |
| `commands.selectTarget saved switch` | Accepting the save confirmation saves the current path and switches to the selected target. |
| `commands.selectTarget switched` | After confirming save, the current target changes to the selected module. |
| `commands.selectTarget clears saved path` | After switching targets, the active saved-path selection is cleared. |
| `sidebar header title clean` | After saving and switching targets, the sidebar title returns to `New`. |
| `commands.selectTarget saved before switch` | Saving during target switch preserves the previous target in the saved path snapshot. |
| `commands.savePathAs` | Saving as creates a separate stored entry such as `spec-path-copy`. |
| `commands.loadPath` | Loading `spec-path` restores the saved target module id. |
| `sidebar header loaded path title` | Loading `spec-path` updates the sidebar title to `spec-path`. |
| `commands.deletePath` | Deleting `spec-path` removes it from stored paths. |
| `commands.exportPath` | Export command completes without throwing. |
| `commands.exportPath filename` | Export downloads the current path as a `.json` file named from the active saved path, or falls back to the current target id when no saved path is selected. |
| `commands.exportPath revoke` | Export revokes the temporary blob URL after the download is triggered. |
| `commands.importPath` | Import command triggers the file input click handler. |
| `commands.interactionMode` | Switching to read mode sets `data-edit-mode="read"` on the document body. |
| `commands.interactionMode persist` | Switching interaction mode stores the selected mode in local storage. |
| `commands.interactionMode clears submodule selection` | Switching to read mode clears any open submodule selection so the diagram no longer shows an active submodule. |
| `commands.interactionMode target selected only` | Switching to read mode forces the target module into the existing selected-only submodule view. |
| `commands.interactionMode branch selected only` | Switching to read mode forces branch modules into the existing selected-only submodule view. |
| `commands.layoutMode` | Switching to sidebar mode sets the app layout to `sidebar` and makes the sidebar visible. |
| `commands.layoutMode persist` | Switching layout stores the selected mode in local storage. |
| `sidebar hides top toolbar` | In sidebar mode, the full-width top toolbar is hidden. |
| `sidebar header title` | In sidebar mode with no saved path selected, the sidebar header title remains `New`. |
| `sidebar shows sidebar menu` | In sidebar mode, the sidebar displays its own `File` and `View` menu triggers. |
| `commands.showSidebarPanel` | Switching to the saved-paths sidebar panel makes that panel active. |
| `commands misc` | `selectTarget`, `newPath`, `centerTarget`, and `theme` complete without throwing. |

### Coverage And Runner Availability

| Test Case | Expected Result |
| --- | --- |
| `all exported functions covered` | No exported function is missing from the test coverage list. |
| `browser test runner ready` | Console shows that `runIndexTests()` is available for manual invocation. |

## Acceptance Criteria

The specification is satisfied when:

1. `runIndexTests()` completes with zero failures.
2. Every test case listed above reports the expected result.
3. Exported function coverage remains complete (`160 / 160`) for the in-browser API suite.
4. `playwright test` completes with zero failures.
5. The browser UI still loads and remains usable after the suites finish.
