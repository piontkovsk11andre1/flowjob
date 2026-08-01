(function () {
    "use strict";

    function nextFrame() {
        return new Promise(function (resolve) {
            requestAnimationFrame(function () {
                resolve();
            });
        });
    }
    function waitMs(ms) {
        return new Promise(function (resolve) {
            setTimeout(resolve, ms);
        });
    }

    function clone(value) {
        return JSON.parse(JSON.stringify(value));
    }

    function createAsserter(summary) {
        function pass(name, detail) {
            summary.passed += 1;
            console.log("[PASS] " + name + (detail ? " :: " + detail : ""));
        }

        function fail(name, detail) {
            summary.failed += 1;
            summary.failures.push(name + (detail ? " :: " + detail : ""));
            console.error("[FAIL] " + name + (detail ? " :: " + detail : ""));
        }

        return {
            ok: function (value, name, detail) {
                if (value) pass(name, detail);
                else fail(name, detail || "expected truthy value");
            },
            equal: function (actual, expected, name) {
                if (actual === expected) pass(name, String(expected));
                else fail(name, "expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
            },
            deepEqual: function (actual, expected, name) {
                var actualJson = JSON.stringify(actual);
                var expectedJson = JSON.stringify(expected);
                if (actualJson === expectedJson) pass(name, expectedJson);
                else fail(name, "expected " + expectedJson + ", got " + actualJson);
            },
            notNull: function (value, name) {
                if (value != null) pass(name);
                else fail(name, "expected non-null value");
            },
        };
    }

    window.runIndexTests = async function runIndexTests() {
        var api = window.__FLOW_MAP_TEST_API__;
        if (!api) {
            console.error("[FAIL] test api is not available");
            return { passed: 0, failed: 1, failures: ["test api is not available"], missing: [], covered: 0, total: 0 };
        }

        var f = api.functions;
        var summary = {
            passed: 0,
            failed: 0,
            failures: [],
            missing: [],
            covered: 0,
            total: api.functionNames.length,
        };
        var assert = createAsserter(summary);
        var storageKey = api.constants.STORAGE_KEY;
        var themeStorageKey = api.constants.THEME_STORAGE_KEY;
        var layoutStorageKey = api.constants.LAYOUT_STORAGE_KEY;
        var interactionModeStorageKey = api.constants.INTERACTION_MODE_STORAGE_KEY;
        var detailFilterStorageKey = api.constants.DETAIL_FILTER_STORAGE_KEY;
        var targetSelect = document.getElementById("target-select");
        var savedPathsSelect = document.getElementById("saved-paths");
        var detailFilterTrigger = document.getElementById("detail-filter-trigger");
        var detailFilterPanel = document.getElementById("detail-filter-panel");
        var toolbarTargetField = document.getElementById("toolbar-target-field");
        var toolbarDetailFilterField = document.getElementById("toolbar-detail-filter-field");
        var menuEdit = document.getElementById("menu-edit");
        var toolbarModeIndicator = document.getElementById("toolbar-mode-indicator");
        var toolbar = document.querySelector(".toolbar");
        var sidebar = document.getElementById("view-sidebar");
        var sidebarHeader = document.querySelector(".view-sidebar-header");
        var sidebarModeIndicator = document.getElementById("sidebar-mode-indicator");
        var sidebarDetailFilterField = document.getElementById("sidebar-detail-filter-field");
        var sidebarDetailFilterSelect = document.getElementById("sidebar-detail-filter");
        var sidebarSectionSwitch = document.getElementById("sidebar-section-switch");
        var sidebarDetailFilterPanel = document.getElementById("sidebar-detail-filter-panel");
        var sidebarTitle = document.querySelector(".view-sidebar-title");
        var sidebarMenuFile = document.getElementById("sidebar-menu-file");
        var sidebarMenuEdit = document.getElementById("sidebar-menu-edit");
        var sidebarMenuView = document.getElementById("sidebar-menu-view");
        var sidebarTargetList = document.getElementById("sidebar-target-list");
        var sidebarSavedPathsList = document.getElementById("sidebar-saved-paths-list");
        var sidebarTargetToggle = document.getElementById("sidebar-show-target");
        var sidebarPathsToggle = document.getElementById("sidebar-show-paths");
        var sidebarPathsPanel = document.getElementById("sidebar-panel-paths");
        var importFile = document.getElementById("import-file");
        var originalData = clone(api.data);
        var originalState = clone(f.snapshotState());
        var originalThemePreference = api.getThemePreference();
        var originalStorage = localStorage.getItem(storageKey);
        var originalThemeStorage = localStorage.getItem(themeStorageKey);
        var originalLayoutStorage = localStorage.getItem(layoutStorageKey);
        var originalInteractionModeStorage = localStorage.getItem(interactionModeStorageKey);
        var originalLeaderLine = window.LeaderLine;
        var originalPrompt = window.prompt;
        var originalConfirm = window.confirm;
        var originalAlert = window.alert;
        var originalOpen = window.open;
        var originalFileReader = window.FileReader;
        var originalCreateObjectURL = window.URL && window.URL.createObjectURL;
        var originalRevokeObjectURL = window.URL && window.URL.revokeObjectURL;
        var originalImportClick = importFile.click;
        var originalTargetInnerHtml = targetSelect.innerHTML;
        var originalTargetValue = targetSelect.value;
        var originalSavedPathsInnerHtml = savedPathsSelect.innerHTML;
        var originalSavedPathsValue = savedPathsSelect.value;
        var originalDiagramEl = api.getDiagramEl();
        var originalFrameState = api.getFrameState();
        var originalInteractionMode = document.body.getAttribute("data-edit-mode") || "edit";
        var originalDetailFilter = clone(f.currentDetailFilter());
        var tempNodes = [];

        function addTempNode(node) {
            tempNodes.push(node);
            document.body.appendChild(node);
            return node;
        }

        function resetForOrders() {
            api.resetState("orders");
            f.getColState("T", true);
            f.render();
        }
        function fixtureData(name) {
            return window.TEST_MAP_DATA_FIXTURES[name]();
        }
        async function withFixtureData(name, options, runScenario) {
            var previousData = clone(api.data);
            var previousState = clone(f.snapshotState());
            var previousDetailFilter = clone(f.currentDetailFilter());
            var previousInteractionMode = document.body.getAttribute("data-edit-mode") || "edit";
            api.setData(fixtureData(name), options);
            await nextFrame();
            try {
                return await runScenario();
            } finally {
                api.setData(previousData, { targetModuleId: previousState.targetModuleId, preserveDetailFilter: true });
                api.commands.interactionMode(previousInteractionMode, false);
                f.restoreState(previousState);
                f.setDetailFilter(previousDetailFilter);
                await nextFrame();
                await nextFrame();
            }
        }

        function fakeMenuEvent(x, y) {
            return {
                clientX: x,
                clientY: y,
                preventDefault: function () {},
                stopPropagation: function () {},
            };
        }
        async function withFailingStorageSetItem(runScenario) {
            var storageProto = Object.getPrototypeOf(localStorage);
            var originalSetItem = storageProto.setItem;
            storageProto.setItem = function () {
                throw new Error("Synthetic storage failure");
            };
            try {
                return await runScenario();
            } finally {
                storageProto.setItem = originalSetItem;
            }
        }

        function menuLabels() {
            if (!api.getMenuEl()) return [];
            return Array.prototype.map.call(api.getMenuEl().querySelectorAll(".context-menu-label"), function (node) {
                return node.textContent;
            });
        }
        function selectedValues(selectEl) {
            return Array.prototype.filter.call(selectEl.options, function (optionEl) {
                return optionEl.selected;
            }).map(function (optionEl) {
                return optionEl.value;
            });
        }
        function checkedToolbarValues() {
            return Array.prototype.filter.call(detailFilterPanel.querySelectorAll('input[type="checkbox"]'), function (inputEl) {
                return inputEl.checked;
            }).map(function (inputEl) {
                return inputEl.value;
            });
        }
        function checkedSidebarValues() {
            return Array.prototype.filter.call(sidebarDetailFilterPanel.querySelectorAll('input[type="checkbox"]'), function (inputEl) {
                return inputEl.checked;
            }).map(function (inputEl) {
                return inputEl.value;
            });
        }
        function countPills(attrs) {
            return api.getDiagramEl().querySelectorAll(f.buildDataSelector(".flow-pill", attrs)).length;
        }
        function menuItemDisabled(label) {
            if (!api.getMenuEl()) return null;
            var itemEl = Array.prototype.find.call(api.getMenuEl().querySelectorAll(".context-menu-item"), function (node) {
                var labelEl = node.querySelector(".context-menu-label");
                return labelEl && labelEl.textContent === label;
            });
            if (!itemEl) return null;
            return itemEl.classList.contains("is-disabled");
        }
        function moduleCardByTitle(title) {
            return Array.prototype.find.call(api.getDiagramEl().querySelectorAll(".module-card"), function (node) {
                var headerEl = node.querySelector(".module-header");
                var firstText = headerEl && headerEl.firstChild && headerEl.firstChild.nodeType === Node.TEXT_NODE
                    ? headerEl.firstChild.nodeValue.trim()
                    : "";
                return firstText === title;
            }) || null;
        }
        function moduleGridRow(title) {
            var moduleEl = moduleCardByTitle(title);
            return moduleEl ? parseInt(moduleEl.style.gridRow, 10) : null;
        }
        function focusedFlowPillState() {
            var active = document.activeElement;
            if (!active || !active.classList || !active.classList.contains("flow-pill")) return null;
            var diagramRect = api.getDiagramEl().getBoundingClientRect();
            var rect = active.getBoundingClientRect();
            return {
                flowIds: active.getAttribute("data-flow-ids") || "",
                nodeKey: active.getAttribute("data-node-key") || "",
                side: active.getAttribute("data-side") || "",
                picked: active.getAttribute("data-flow-picked") || "",
                visible: rect.right > diagramRect.left
                    && rect.left < diagramRect.right
                    && rect.bottom > diagramRect.top
                    && rect.top < diagramRect.bottom,
            };
        }
        async function assertMinimalFixtureDataSwap() {
            await withFixtureData("minimal", null, async function () {
                assert.equal(api.data.modules.length, 2, "setData fixture module count");
                assert.equal(api.getState().targetModuleId, "fixture_target", "setData fixture target");
                api.setData(fixtureData("minimal"), { targetModuleId: "missing_module_id" });
                await nextFrame();
                assert.equal(api.getState().targetModuleId, "fixture_target", "setData invalid target falls back to first module");
                assert.equal(f.getModule("fixture_target").name, "Fixture Target", "setData getModule");
                assert.equal(f.getFlow("fixture_f1").type, "load()", "setData getFlow");
                assert.deepEqual(Array.prototype.map.call(targetSelect.options, function (optionEl) {
                    return optionEl.value;
                }), ["fixture_target", "fixture_store"], "setData target select options");
                assert.deepEqual(selectedValues(sidebarDetailFilterSelect), ["call"], "setData detail filter selection");
                assert.equal(detailFilterTrigger.textContent, "Calls", "setData detail filter summary");
                f.restoreState({
                    targetModuleId: "still_missing",
                    branches: [],
                    nextBranchId: 1,
                    columnState: {},
                    messageSortKeys: {},
                });
                await nextFrame();
                assert.equal(api.getState().targetModuleId, "fixture_target", "restoreState invalid target falls back to first module");
            });
            assert.equal(f.getModule("orders").name, "CheckoutController", "resetData restores demo module");
        }
        async function assertBranchMoveBrowserRegression() {
            await withFixtureData("branchMoveOrdering", { targetModuleId: "fixture_target" }, async function () {
                api.commands.interactionMode("edit", false);
                f.createBranch("T", "out", "focus", ["move_payment"]);
                var checkoutMoveBranch = f.createBranch("T", "out", "focus", ["move_checkout"]);
                f.createBranch("T", "out", "focus", ["move_inventory"]);
                f.render();
                await nextFrame();
                assert.equal(f.canMoveBranch(checkoutMoveBranch.id, -1), true, "checkout branch can move up");
                assert.ok(moduleGridRow("CheckoutController") > moduleGridRow("PaymentsGateway"), "checkout starts below payments in browser");
                moduleCardByTitle("CheckoutController").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 56, clientY: 56 }));
                assert.equal(menuItemDisabled("Move up"), false, "checkout move up menu enabled");
                f.closeContextMenu();
                f.moveBranch(checkoutMoveBranch.id, -1);
                await nextFrame();
                assert.ok(moduleGridRow("CheckoutController") < moduleGridRow("PaymentsGateway"), "checkout moves above payments in browser");
                assert.equal(f.canMoveBranch(checkoutMoveBranch.id, -1), false, "checkout branch reaches top after move up");
            });
        }
        async function assertIncomingReadGroupsRegression() {
            await withFixtureData("incomingReadGroups", { targetModuleId: "fixture_store" }, async function () {
                assert.equal(f.groupFlows(f.flowsForSubmodule("fixture_store", "read_order", "in"), "in").length, 3, "groupFlows incoming separates sources");
            });
        }
        async function assertDetailFilterStartupRestoreRegression() {
            var storedBefore = localStorage.getItem(detailFilterStorageKey);
            var filterBefore = clone(f.currentDetailFilter());
            try {
                localStorage.setItem(detailFilterStorageKey, JSON.stringify(["read", "write"]));
                f.setDetailFilter(["event"]);
                f.initToolbar();
                api.commands.detailFilter(f.loadDetailFilterPreference());
                await nextFrame();
                assert.deepEqual(f.currentDetailFilter(), ["read", "write"], "startup detail filter restores stored selection");
                assert.deepEqual(checkedToolbarValues(), ["read", "write"], "startup detail filter syncs top panel");
                assert.deepEqual(selectedValues(sidebarDetailFilterSelect), ["read", "write"], "startup detail filter syncs sidebar select");
                assert.deepEqual(checkedSidebarValues(), ["read", "write"], "startup detail filter syncs sidebar panel");
                assert.equal(detailFilterTrigger.textContent, "Reads (database), Writes (database)", "startup detail filter restores summary");
            } finally {
                if (storedBefore == null) localStorage.removeItem(detailFilterStorageKey);
                else localStorage.setItem(detailFilterStorageKey, storedBefore);
                f.setDetailFilter(filterBefore);
            }
        }
        async function assertBuildLayoutOrderIndependentRegression() {
            resetForOrders();
            var parentBranch = f.createBranch("T", "out", "submit", ["f3"]);
            var childBranch = f.createBranch("B" + parentBranch.id, "out", "capture", ["f7"]);
            f.render();
            await nextFrame();

            var orderedSnapshot = f.snapshotState();
            var shuffledSnapshot = clone(orderedSnapshot);
            shuffledSnapshot.branches = [
                clone(orderedSnapshot.branches.find(function (branch) { return branch.id === childBranch.id; })),
                clone(orderedSnapshot.branches.find(function (branch) { return branch.id === parentBranch.id; })),
            ];
            f.restoreState(shuffledSnapshot);
            await nextFrame();

            var shuffledLayout = f.buildLayout();
            assert.equal(!!shuffledLayout.nodes["B" + parentBranch.id], true, "buildLayout shuffled snapshot keeps parent node");
            assert.equal(!!shuffledLayout.nodes["B" + childBranch.id], true, "buildLayout shuffled snapshot keeps child node");
            assert.equal(shuffledLayout.nodes["B" + childBranch.id].parentKey, "B" + parentBranch.id, "buildLayout shuffled snapshot preserves child parent key");
            assert.notNull(f.findDiagramEl('.module-card .module-header', {}), "buildLayout shuffled snapshot renders module cards");
            assert.notNull(moduleCardByTitle("PaymentGateway"), "buildLayout shuffled snapshot renders parent module card");
            assert.ok(Array.prototype.filter.call(api.getDiagramEl().querySelectorAll(".module-card .module-header"), function (node) {
                return node.textContent.indexOf("PaymentGateway") !== -1;
            }).length >= 2, "buildLayout shuffled snapshot renders child module card");
        }
        async function assertMalformedSnapshotNormalizationRegression() {
            await withFixtureData("minimal", { targetModuleId: "fixture_target" }, async function () {
                f.restoreState({
                    targetModuleId: "fixture_target",
                    branches: [
                        {
                            id: 1,
                            parentBranchId: null,
                            side: "out",
                            fromSubmoduleId: "start",
                            flowIds: ["fixture_f1", "missing_flow"],
                            destModuleId: "fixture_wrong",
                            sortKey: "9",
                        },
                        {
                            id: 2,
                            parentBranchId: null,
                            side: "out",
                            fromSubmoduleId: "start",
                            flowIds: ["fixture_f1"],
                            mergedIntoBranchId: 1,
                        },
                        {
                            id: 3,
                            parentBranchId: null,
                            side: "out",
                            fromSubmoduleId: "missing_submodule",
                            flowIds: ["fixture_f1"],
                        },
                        {
                            id: 4,
                            parentBranchId: 1,
                            side: "out",
                            fromSubmoduleId: "start",
                            flowIds: ["fixture_f1"],
                        },
                        {
                            id: "invalid-id",
                            parentBranchId: null,
                            side: "out",
                            fromSubmoduleId: "start",
                            flowIds: ["fixture_f1"],
                        },
                    ],
                    nextBranchId: "1",
                    columnState: {
                        T: {
                            expanded: 1,
                            openSubmoduleIds: { start: true, missing_submodule: true },
                            hiddenSubmoduleIds: { start: 1, missing_submodule: true },
                            submoduleSortKeys: { start: "2", missing_submodule: "x" },
                        },
                        B1: {
                            expanded: true,
                            openSubmoduleIds: { load: true, missing_submodule: true },
                            hiddenSubmoduleIds: { load: true, missing_submodule: true },
                            submoduleSortKeys: { load: "4", missing_submodule: "x" },
                        },
                        B999: {
                            expanded: true,
                            openSubmoduleIds: { load: true },
                            hiddenSubmoduleIds: { load: true },
                            submoduleSortKeys: { load: 0 },
                        },
                        bad_node_key: {
                            expanded: true,
                        },
                    },
                    messageSortKeys: {
                        "O|T|out|start|fixture_f1": "7",
                        "": 2,
                        invalid: "NaN",
                    },
                });
                await nextFrame();
                assert.equal(api.getState().branches.length, 2, "restoreState malformed snapshot keeps only valid branches");
                assert.deepEqual(api.getState().branches.map(function (branch) {
                    return branch.id;
                }), [1, 2], "restoreState malformed snapshot keeps deterministic branch ids");
                assert.deepEqual(api.getState().branches[0].flowIds, ["fixture_f1"], "restoreState malformed snapshot filters unknown flow ids");
                assert.equal(api.getState().branches[0].destModuleId, "fixture_store", "restoreState malformed snapshot recomputes destination module");
                assert.equal(api.getState().branches[1].mergedIntoBranchId, 1, "restoreState malformed snapshot keeps valid merged relation");
                assert.equal(api.getState().nextBranchId, 3, "restoreState malformed snapshot normalizes nextBranchId");
                assert.deepEqual(Object.keys(api.getState().columnState).sort(), ["B1", "T"], "restoreState malformed snapshot drops unknown column nodes");
                assert.deepEqual(Object.keys(api.getState().columnState.T.openSubmoduleIds), ["start"], "restoreState malformed snapshot normalizes target open submodules");
                assert.deepEqual(Object.keys(api.getState().columnState.B1.openSubmoduleIds), ["load"], "restoreState malformed snapshot normalizes branch open submodules");
                assert.equal(api.getState().messageSortKeys["O|T|out|start|fixture_f1"], 7, "restoreState malformed snapshot keeps valid message sort key");
                assert.equal(Object.prototype.hasOwnProperty.call(api.getState().messageSortKeys, ""), false, "restoreState malformed snapshot drops blank message sort key");
                assert.equal(Object.prototype.hasOwnProperty.call(api.getState().messageSortKeys, "invalid"), false, "restoreState malformed snapshot drops invalid message sort key");
                assert.notNull(f.findPillEl("T", "out", "start", ["fixture_f1"], 1, f.buildLayout()), "restoreState malformed snapshot renders picked branch cleanly");
            });
        }
        async function assertMalformedImportDataRegression() {
            await withFixtureData("malformedImportData", { targetModuleId: "fixture_source" }, async function () {
                assert.equal(api.data.flows.length, 1, "malformed import drops invalid flows");
                assert.equal(f.getModule("fixture_broken_module").submodules.length, 0, "malformed import normalizes null submodules");
                assert.equal(f.getModule("fixture_partial_module").submodules.length, 0, "malformed import drops invalid submodule entries");
                assert.equal(f.flowsForSubmodule("fixture_source", "start", "out").length, 1, "malformed import keeps valid flow");
                f.getColState("T", true).openSubmoduleIds.start = true;
                f.render();
                await nextFrame();
                assert.notNull(f.findPillEl("T", "out", "start", ["fixture_valid"], null, f.buildLayout()), "malformed import renders valid pill");
                f.createBranch("T", "out", "start", ["fixture_valid"]);
                f.render();
                await nextFrame();
                assert.notNull(f.findDiagramEl('.module-card .module-header', {}), "malformed import render remains stable");
            });
        }
        async function assertDuplicateIdNormalizationRegression() {
            await withFixtureData("duplicateIdNormalization", { targetModuleId: "dup_target" }, async function () {
                assert.equal(api.data.modules.length, 2, "duplicate module id keeps first module only");
                assert.equal(f.getModule("dup_target").name, "Fixture Target First", "duplicate module id keeps first module data");
                assert.equal(f.getModule("dup_target").submodules.length, 2, "duplicate submodule id dedupes by first occurrence");
                assert.deepEqual(f.getModule("dup_target").submodules.map(function (sub) {
                    return sub.id;
                }), ["start", "audit"], "duplicate submodule id keeps deterministic order");
                assert.equal(api.data.flows.length, 2, "duplicate flow id keeps first flow only");
                assert.equal(f.getFlow("dup_flow").type, "loadFirst()", "duplicate flow id keeps first flow payload");
                assert.equal(f.getFlow("dup_flow_ghost"), undefined, "duplicate module removal drops invalid ghost flow");
                f.getColState("T", true).openSubmoduleIds.start = true;
                f.render();
                await nextFrame();
                assert.notNull(f.findPillEl("T", "out", "start", ["dup_flow"], null, f.buildLayout()), "duplicate normalization renders first flow pill");
                assert.equal(f.flowsForSubmodule("dup_target", "audit", "out").length, 1, "duplicate normalization keeps second unique flow");
            });
        }
        async function assertMixedEndpointIdsRegression() {
            await withFixtureData("mixedEndpointIds", { targetModuleId: "101" }, async function () {
                assert.equal(api.getState().targetModuleId, 101, "mixed endpoint ids target normalization keeps canonical module id");
                assert.equal(f.getModule("101").name, "Numeric Source", "mixed endpoint ids getModule supports string module id");
                assert.equal(f.getModule(202).name, "String Destination", "mixed endpoint ids getModule supports numeric module id");
                assert.equal(f.getSubmodule("101", "1").name, "start()", "mixed endpoint ids getSubmodule supports string submodule id");
                assert.equal(f.getSubmodule("202", 2).name, "load()", "mixed endpoint ids getSubmodule supports numeric submodule id");
                assert.equal(f.flowsForSubmodule(101, 1, "out").length, 1, "mixed endpoint ids keeps source flow by numeric endpoint lookup");
                assert.equal(f.flowsForSubmodule("202", "2", "in").length, 1, "mixed endpoint ids keeps destination flow by string endpoint lookup");
                f.restoreState({
                    targetModuleId: "101",
                    branches: [
                        {
                            id: 1,
                            parentBranchId: null,
                            side: "out",
                            fromSubmoduleId: "1",
                            flowIds: ["mixed_f1"],
                            destModuleId: "202",
                            sortKey: 1,
                        },
                    ],
                    nextBranchId: 2,
                    columnState: {
                        T: {
                            expanded: true,
                            openSubmoduleIds: { "1": true, "999": true },
                            hiddenSubmoduleIds: { "1": true, "999": true },
                            submoduleSortKeys: { "1": 7, "999": 3 },
                        },
                    },
                    messageSortKeys: {},
                });
                await nextFrame();
                assert.equal(api.getState().branches.length, 1, "mixed endpoint ids restoreState keeps branch when submodule id is string");
                assert.equal(api.getState().branches[0].fromSubmoduleId, 1, "mixed endpoint ids restoreState canonicalizes source submodule id");
                assert.deepEqual(Object.keys(api.getState().columnState.T.openSubmoduleIds), ["1"], "mixed endpoint ids restoreState keeps only known open submodule ids for string-key maps");
                assert.deepEqual(Object.keys(api.getState().columnState.T.hiddenSubmoduleIds), ["1"], "mixed endpoint ids restoreState keeps only known hidden submodule ids for string-key maps");
                assert.deepEqual(Object.keys(api.getState().columnState.T.submoduleSortKeys), ["1"], "mixed endpoint ids restoreState keeps only known submodule sort keys for string-key maps");
                f.restoreState({
                    targetModuleId: "101",
                    branches: [
                        {
                            id: 1,
                            parentBranchId: null,
                            side: "out",
                            fromSubmoduleId: 1,
                            flowIds: ["mixed_f1"],
                            destModuleId: 202,
                            sortKey: 1,
                        },
                    ],
                    nextBranchId: 2,
                    columnState: {
                        T: {
                            expanded: true,
                            openSubmoduleIds: { 1: true, 999: true },
                            hiddenSubmoduleIds: { 1: true, 999: true },
                            submoduleSortKeys: { 1: 5, 999: 1 },
                        },
                    },
                    messageSortKeys: {},
                });
                await nextFrame();
                assert.equal(api.getState().branches.length, 1, "mixed endpoint ids restoreState keeps branch when submodule id is numeric");
                assert.equal(api.getState().branches[0].fromSubmoduleId, 1, "mixed endpoint ids restoreState keeps numeric source submodule id");
                assert.deepEqual(Object.keys(api.getState().columnState.T.openSubmoduleIds), ["1"], "mixed endpoint ids restoreState keeps only known open submodule ids for numeric-key maps");
                assert.deepEqual(Object.keys(api.getState().columnState.T.hiddenSubmoduleIds), ["1"], "mixed endpoint ids restoreState keeps only known hidden submodule ids for numeric-key maps");
                assert.deepEqual(Object.keys(api.getState().columnState.T.submoduleSortKeys), ["1"], "mixed endpoint ids restoreState keeps only known submodule sort keys for numeric-key maps");
                f.getColState("T", true).openSubmoduleIds[1] = true;
                f.render();
                await nextFrame();
                assert.notNull(f.findPillEl("T", "out", 1, ["mixed_f1"], null, f.buildLayout()), "mixed endpoint ids renders outgoing flow pill");
            });
        }
        async function assertMixedFlowIdsRegression() {
            await withFixtureData("mixedFlowIds", { targetModuleId: "flow_fixture_source" }, async function () {
                assert.equal(f.getFlow(501).type, "load()", "mixed flow ids getFlow supports numeric id");
                assert.equal(f.getFlow("501").type, "load()", "mixed flow ids getFlow supports string id");
                assert.equal(f.findBranchBySig("T", "out", "start", [501]) == null, true, "mixed flow ids findBranchBySig has no branch before create");
                var created = f.createBranch("T", "out", "start", ["501", 501, "missing"]);
                assert.notNull(created, "mixed flow ids createBranch accepts string flow id");
                assert.deepEqual(created.flowIds.map(String), ["501"], "mixed flow ids createBranch stores canonical flow ids");
                assert.notNull(f.findBranchBySig("T", "out", "start", [501]), "mixed flow ids findBranchBySig matches numeric flow ids");
                assert.notNull(f.findBranchByEdgeContext("T", "B" + created.id, [501]), "mixed flow ids findBranchByEdgeContext matches numeric flow ids");
                assert.equal(f.findExistingBranchesCoveringFlowIds("T", "out", "start", [501]).length, 1, "mixed flow ids branch coverage lookup matches numeric flow ids");
                f.togglePick("T", "out", "start", [501]);
                assert.equal(f.findBranchBySig("T", "out", "start", ["501"]), null, "mixed flow ids togglePick removes branch across id types");
                f.getColState("T", true).openSubmoduleIds.start = true;
                f.render();
                await nextFrame();
                assert.notNull(f.findPillEl("T", "out", "start", [501], null, f.buildLayout()), "mixed flow ids render and lookup support numeric flow ids");
            });
        }
        async function assertCustomDetailOrderFixtureRegression() {
            await withFixtureData("customDetailOrder", { targetModuleId: "fixture_detail_source" }, async function () {
                assert.deepEqual(f.normalizeDetailFilterLevels(["read", "write", "call", "event"]), ["write", "event", "call", "read"], "custom detail order normalizeDetailFilterLevels keeps fixture order");
                assert.equal(f.normalizeDetailLevel("unknown_detail"), "write", "custom detail order normalizeDetailLevel fallback uses fixture first option");
                assert.equal(f.normalizeDetailLevel("call"), "call", "custom detail order normalizeDetailLevel keeps known level");
                assert.equal(f.effectiveDetailLevel(f.getFlow("detail_call")), "call", "custom detail order effectiveDetailLevel keeps call flow category");
                assert.equal(f.effectiveDetailLevel(f.getFlow("detail_write")), "write", "custom detail order effectiveDetailLevel keeps write flow category");
            });
        }
        async function assertCustomDetailMissingLevelsFixtureRegression() {
            await withFixtureData("customDetailMissingLevels", { targetModuleId: "fixture_detail_source" }, async function () {
                assert.deepEqual(f.normalizeDetailFilterLevels(["call", "write", "read", "event"]), ["read", "event"], "custom detail missing levels normalizeDetailFilterLevels excludes unavailable options");
                assert.deepEqual(f.normalizeDetailFilterLevels(["call"]), [], "custom detail missing levels normalizeDetailFilterLevels keeps missing level unselected");
                assert.equal(f.normalizeDetailLevel("call"), "read", "custom detail missing levels normalizeDetailLevel remaps call to first available option");
                assert.equal(f.normalizeDetailLevel("write"), "read", "custom detail missing levels normalizeDetailLevel remaps write to first available option");
                assert.equal(f.effectiveDetailLevel(f.getFlow("missing_call_type")), "read", "custom detail missing levels effectiveDetailLevel remaps flowType call category");
                assert.equal(f.effectiveDetailLevel(f.getFlow("missing_read_type")), "read", "custom detail missing levels effectiveDetailLevel keeps flowType read category");
                assert.equal(f.effectiveDetailLevel(f.getFlow("missing_write_override")), "read", "custom detail missing levels effectiveDetailLevel remaps explicit write override");
            });
        }
        async function assertCustomDetailNonLegacyOptionsFixtureRegression() {
            await withFixtureData("customDetailNonLegacyOptions", { targetModuleId: "fixture_detail_source" }, async function () {
                assert.deepEqual(f.currentDetailFilter(), ["signal", "batch"], "custom detail non legacy options currentDetailFilter honors available options only");
                assert.deepEqual(f.normalizeDetailFilterLevels(["event", "call", "read", "write", "signal"]), ["signal"], "custom detail non legacy options normalizeDetailFilterLevels excludes legacy values");
                assert.equal(f.normalizeDetailLevel("call"), "signal", "custom detail non legacy options normalizeDetailLevel remaps legacy call");
                assert.equal(f.normalizeDetailLevel("write"), "signal", "custom detail non legacy options normalizeDetailLevel remaps legacy write");
                assert.equal(f.effectiveDetailLevel(f.getFlow("nonlegacy_call_type")), "signal", "custom detail non legacy options effectiveDetailLevel remaps flowType call category");
                assert.equal(f.effectiveDetailLevel(f.getFlow("nonlegacy_signal_type")), "signal", "custom detail non legacy options effectiveDetailLevel keeps supported signal category");
                assert.equal(f.effectiveDetailLevel(f.getFlow("nonlegacy_write_override")), "signal", "custom detail non legacy options effectiveDetailLevel remaps unsupported detail override");
            });
        }
        async function assertIncomingBranchPillDedupesRegression() {
            await withFixtureData("incomingReadGroups", { targetModuleId: "fixture_orders" }, async function () {
                api.commands.interactionMode("edit", false);
                var rootBranch = f.createBranch("T", "out", "refresh_timeline", ["fixture_read_c"]);
                f.createBranch("B" + rootBranch.id, "in", "read_order", ["fixture_read_a"]);
                f.getColState("B" + rootBranch.id, false).openSubmoduleIds.read_order = true;
                f.render();
                await nextFrame();
                assert.equal(countPills({ "flow-ids": "fixture_read_c" }), 1, "incoming branch flow pill dedupes against source branch");
                assert.equal(countPills({ "flow-ids": "fixture_read_a" }), 1, "picked incoming sibling pill remains visible");
                assert.equal(countPills({ "flow-ids": "fixture_read_b" }), 1, "unpicked incoming sibling pill remains visible");
            });
        }
        async function assertPartialGroupedClickRegression() {
            await withFixtureData("partialGroupedEntry", { targetModuleId: "fixture_orders" }, async function () {
                f.getColState("T", true).openSubmoduleIds.validate_payment = true;
                var partialExistingBranch = f.createBranch("T", "out", "validate_payment", ["partial_read_a"]);
                f.render();
                await nextFrame();
                var partialPill = f.findPillEl("T", "out", "validate_payment", ["partial_read_a", "partial_read_b"], null, f.buildLayout());
                assert.notNull(partialPill, "partial grouped pill renders");
                var partialBranchCountBeforeClick = api.getState().branches.length;
                partialPill.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
                await nextFrame();
                assert.equal(f.findBranchById(partialExistingBranch.id) != null, true, "partial grouped click keeps existing branch");
                assert.ok(api.getState().branches.length > partialBranchCountBeforeClick, "partial grouped click adds missing branch");
                assert.equal(f.findExistingBranchesCoveringFlowIds("T", "out", "validate_payment", ["partial_read_a", "partial_read_b"]).length, 2, "partial grouped click preserves both connections");
                assert.equal(f.findPillEl("T", "out", "validate_payment", ["partial_read_a", "partial_read_b"], null, f.buildLayout()).getAttribute("data-flow-picked"), "1", "partial grouped pill becomes picked after click");
            });
        }
        async function assertReverseEdgeVisibilityRegression() {
            await withFixtureData("reverseEdgeReadVisibility", { targetModuleId: "fixture_orders" }, async function () {
                f.getColState("T", true).openSubmoduleIds.validate_payment = true;
                var orderStoreBranch = f.createBranch("T", "out", "validate_payment", ["fixture_read"]);
                f.toggleSubmodule("B" + orderStoreBranch.id, "read_order");
                f.render();
                await nextFrame();
                assert.notNull(f.findPillEl("T", "out", "validate_payment", ["fixture_read"], orderStoreBranch.id, f.buildLayout()), "selected read pill stays on source submodule");
                assert.notNull(f.findPillEl("T", "out", "validate_payment", ["fixture_write"], null, f.buildLayout()), "sibling source options stay visible after selecting read pill");
                assert.equal(!!f.getColState("T", true).openSubmoduleIds.validate_payment, true, "opening child submodule keeps source node open");
                assert.equal(!!f.getColState("B" + orderStoreBranch.id, false).openSubmoduleIds.read_order, true, "child node submodule remains open");
                assert.equal(countPills({
                    "flow-ids": "fixture_read",
                }), 1, "reverse connected read pill renders once");
                assert.equal(countPills({
                    "flow-ids": "fixture_read",
                    "flow-picked": "0",
                }), 0, "reverse connected read pill has no duplicate selectable option");
                assert.equal(f.findPillEl("B" + orderStoreBranch.id, "in", "read_order", ["fixture_read"], orderStoreBranch.id, f.buildLayout()).getAttribute("data-flow-picked"), "1", "reverse connected read pill stays picked");
            });
        }
        async function assertLargeGraphStressRegression() {
            await withFixtureData("largeGraphStress", { targetModuleId: "stress_target" }, async function () {
                api.commands.interactionMode("edit", false);
                f.getColState("T", true).openSubmoduleIds.orchestrate = true;
                f.render();
                await nextFrame();
                var rootGroups = f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out");
                assert.equal(rootGroups.length, 18, "large graph root groups");
                rootGroups.forEach(function (group) {
                    f.createBranch("T", "out", "orchestrate", group.flowIds);
                });
                f.render();
                await nextFrame();
                assert.ok(api.getDiagramEl().querySelectorAll(".module-card").length >= 19, "large graph renders many modules");
                var stressLayout = f.buildLayout();
                assert.ok(stressLayout.totalGridCols >= 3, "large graph expands grid");
                var firstBranch = api.getState().branches[0];
                f.toggleSubmodule("B" + firstBranch.id, "work");
                await nextFrame();
                assert.notNull(f.findPillEl("B" + firstBranch.id, "out", "work", ["stress_chain_1"], null, f.buildLayout()), "large graph chain pill visible");
            });
        }
        async function assertLargeRootOptionChunkingRegression() {
            await withFixtureData("largeGraphStress", { targetModuleId: "stress_target" }, async function () {
                api.commands.interactionMode("edit", false);
                api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: 180 }), { targetModuleId: "stress_target", preserveDetailFilter: true });
                f.getColState("T", true).openSubmoduleIds.orchestrate = true;
                var rootPillSelector = '.flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]';
                var rootGapSelector = '.gap-column[data-pill-count]';
                var allRootGroups = f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out");
                var totalGroups = allRootGroups.length;
                assert.equal(totalGroups, 180, "large graph chunking fixture group count");
                var renderStart = performance.now();
                f.render();
                var renderSyncMs = performance.now() - renderStart;
                assert.ok(renderSyncMs < 320, "large graph chunking sync render budget");
                var immediateCount = api.getDiagramEl().querySelectorAll(rootPillSelector).length;
                assert.ok(immediateCount > 0 && immediateCount < totalGroups, "large graph chunking starts partial");
                assert.ok(immediateCount <= 32, "large graph chunking first batch capped");
                var chunkedGap = Array.prototype.find.call(api.getDiagramEl().querySelectorAll(rootGapSelector), function (node) {
                    return node.getAttribute("data-pill-count") === String(totalGroups);
                });
                assert.equal(chunkedGap && chunkedGap.getAttribute("data-chunked"), "1", "large graph chunking gap marked");
                var settledCount = immediateCount;
                var settleFrames = 0;
                while (settledCount < totalGroups && settleFrames < 8) {
                    await nextFrame();
                    settleFrames += 1;
                    settledCount = api.getDiagramEl().querySelectorAll(rootPillSelector).length;
                }
                assert.equal(settledCount, totalGroups, "large graph chunking settles full count");
                assert.ok(settleFrames <= 8, "large graph chunking settles within bounded frames");
                await nextFrame();
                assert.equal(api.getDiagramEl().querySelectorAll(rootPillSelector).length, totalGroups, "large graph chunking stays stable after settle");
                f.getColState("T", true).openSubmoduleIds.orchestrate = false;
                f.render();
                await nextFrame();
                await nextFrame();
                assert.equal(api.getDiagramEl().querySelectorAll(rootPillSelector).length, 0, "large graph chunking cancels stale batches after rerender");
            });
        }
        async function assertLargeModuleRenderChunkingRegression() {
            await withFixtureData("largeGraphStress", { targetModuleId: "stress_target" }, async function () {
                api.commands.interactionMode("edit", false);
                api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: 140 }), { targetModuleId: "stress_target", preserveDetailFilter: true });
                f.getColState("T", true).openSubmoduleIds.orchestrate = true;
                var allRootGroups = f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out");
                allRootGroups.forEach(function (group) {
                    f.createBranch("T", "out", "orchestrate", group.flowIds);
                });
                var expectedModuleCards = api.getState().branches.length + 1;
                var renderStart = performance.now();
                f.render();
                var renderSyncMs = performance.now() - renderStart;
                var immediateModuleCount = api.getDiagramEl().querySelectorAll(".module-card").length;
                assert.ok(renderSyncMs < 420, "large module chunking sync render budget");
                assert.ok(immediateModuleCount > 0 && immediateModuleCount < expectedModuleCards, "large module chunking starts partial");
                var settledModuleCount = immediateModuleCount;
                var settleFrames = 0;
                while (settledModuleCount < expectedModuleCards && settleFrames < 10) {
                    await nextFrame();
                    settleFrames += 1;
                    settledModuleCount = api.getDiagramEl().querySelectorAll(".module-card").length;
                }
                assert.equal(settledModuleCount, expectedModuleCards, "large module chunking settles full module count");
                assert.ok(settleFrames <= 10, "large module chunking settles within bounded frames");
                var toggleStart = performance.now();
                f.toggleModuleExpansion("T", true);
                await nextFrame();
                var toggleMs = performance.now() - toggleStart;
                assert.ok(toggleMs < 220, "large module chunking keeps toggle latency budget");
            });
        }
        async function assertFlowPillKeyboardFocusRetentionRegression() {
            await withFixtureData("largeGraphStress", { targetModuleId: "stress_target" }, async function () {
                api.commands.interactionMode("edit", false);
                api.commands.detailFilter(["event", "call", "read", "write"]);
                api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: 720 }), {
                    targetModuleId: "stress_target",
                    preserveDetailFilter: true,
                });
                f.getColState("T", true).openSubmoduleIds.orchestrate = true;
                f.render();
                await nextFrame();
                await nextFrame();

                var firstVirtualPill = api.getDiagramEl().querySelector('.flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]');
                assert.notNull(firstVirtualPill, "virtualized focus retention initial pill");
                firstVirtualPill.focus();
                var focusedInitial = focusedFlowPillState();
                assert.ok(!!focusedInitial && focusedInitial.visible, "virtualized focus retention initial focus visible");

                api.getDiagramEl().scrollTop = Math.max(0, api.getDiagramEl().scrollHeight - api.getDiagramEl().clientHeight - 8);
                api.getDiagramEl().dispatchEvent(new Event("scroll", { bubbles: true }));
                await nextFrame();
                await nextFrame();

                var focusedAfterScroll = focusedFlowPillState();
                assert.ok(!!focusedAfterScroll, "virtualized focus retention after scroll keeps focused pill");
                assert.equal(focusedAfterScroll.picked, "0", "virtualized focus retention after scroll keeps unpicked focus");
                assert.equal(focusedAfterScroll.visible, true, "virtualized focus retention after scroll keeps focus visible");

                api.commands.detailFilter(["call"]);
                await nextFrame();
                await nextFrame();

                var focusedAfterFilter = focusedFlowPillState();
                assert.ok(!!focusedAfterFilter, "virtualized focus retention after filter keeps focused pill");
                assert.equal(focusedAfterFilter.picked, "0", "virtualized focus retention after filter keeps unpicked focus");
                assert.equal(focusedAfterFilter.visible, true, "virtualized focus retention after filter keeps focus visible");

                f.toggleSubmodule("T", "orchestrate");
                await nextFrame();
                f.toggleSubmodule("T", "orchestrate");
                await nextFrame();
                await nextFrame();

                var focusedAfterReopen = focusedFlowPillState();
                assert.ok(!!focusedAfterReopen, "virtualized focus retention after reopen keeps focused pill");
                assert.equal(focusedAfterReopen.picked, "0", "virtualized focus retention after reopen keeps unpicked focus");
                assert.equal(focusedAfterReopen.visible, true, "virtualized focus retention after reopen keeps focus visible");
            });

            await withFixtureData("largeGraphStress", { targetModuleId: "stress_target" }, async function () {
                api.commands.interactionMode("edit", false);
                api.commands.detailFilter(["event", "call", "read", "write"]);
                api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: 180 }), {
                    targetModuleId: "stress_target",
                    preserveDetailFilter: true,
                });
                f.getColState("T", true).openSubmoduleIds.orchestrate = true;
                f.render();
                await nextFrame();

                var firstChunkedPill = api.getDiagramEl().querySelector('.flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]');
                assert.notNull(firstChunkedPill, "chunked focus retention initial pill");
                firstChunkedPill.focus();
                assert.equal(!!focusedFlowPillState(), true, "chunked focus retention starts focused");

                f.toggleSubmodule("T", "orchestrate");
                await nextFrame();
                f.toggleSubmodule("T", "orchestrate");
                await nextFrame();
                await nextFrame();

                var focusedChunkedAfterReopen = focusedFlowPillState();
                assert.ok(!!focusedChunkedAfterReopen, "chunked focus retention after reopen keeps focused pill");
                assert.equal(focusedChunkedAfterReopen.visible, true, "chunked focus retention after reopen keeps focus visible");

                api.commands.detailFilter(["call", "write"]);
                await nextFrame();
                var focusedChunkedAfterFilter = focusedFlowPillState();
                assert.ok(!!focusedChunkedAfterFilter, "chunked focus retention after filter keeps focused pill");
                assert.equal(focusedChunkedAfterFilter.visible, true, "chunked focus retention after filter keeps focus visible");
            });
        }
        async function assertLargeGraphBuildLayoutTraversalRegression() {
            await withFixtureData("largeGraphStress", { targetModuleId: "stress_target" }, async function () {
                api.commands.interactionMode("edit", false);
                api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: 260 }), { targetModuleId: "stress_target", preserveDetailFilter: true });
                f.getColState("T", true).openSubmoduleIds.orchestrate = true;
                var rootGroups = f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out");
                rootGroups.forEach(function (group) {
                    f.createBranch("T", "out", "orchestrate", group.flowIds);
                });
                var directParentBranches = api.getState().branches.slice();
                var maxChainDepth = Math.min(220, directParentBranches.length);
                for (var depth = 0; depth < maxChainDepth; depth++) {
                    var parentBranch = directParentBranches[depth];
                    var parentKey = "B" + parentBranch.id;
                    var childSourceSubmodule = "work";
                    f.getColState(parentKey, false).openSubmoduleIds[childSourceSubmodule] = true;
                    var parentDestIndex = parseInt(String(parentBranch.destModuleId || "").replace("stress_mod_", ""), 10);
                    if (!isFinite(parentDestIndex) || parentDestIndex >= 260) break;
                    var chainFlowId = "stress_chain_" + parentDestIndex;
                    if (!f.getFlow(chainFlowId)) continue;
                    f.createBranch(parentKey, "out", childSourceSubmodule, [chainFlowId]);
                }
                var totalBranches = api.getState().branches.length;
                assert.ok(totalBranches >= 420, "large graph buildLayout traversal branch count");
                var baselineLayout = f.buildLayout();
                var baselineNodeCount = Object.keys(baselineLayout.nodes).length;
                var shuffledState = clone(f.snapshotState());
                shuffledState.branches = shuffledState.branches.slice().reverse();
                f.restoreState(shuffledState);
                var buildStart = performance.now();
                var shuffledLayout = f.buildLayout();
                var buildMs = performance.now() - buildStart;
                assert.ok(buildMs < 220, "large graph buildLayout traversal latency budget");
                assert.equal(Object.keys(shuffledLayout.nodes).length, baselineNodeCount, "large graph buildLayout traversal node count stable");
                assert.equal(!!shuffledLayout.nodes.B1, true, "large graph buildLayout traversal keeps first root branch");
                assert.equal(!!shuffledLayout.nodes.B261, true, "large graph buildLayout traversal keeps first chain child");
                assert.equal(shuffledLayout.nodes.B261.parentKey, "B1", "large graph buildLayout traversal keeps chain parent link");
            });
        }
        async function assertLargeGraphLineRenderLatencyRegression() {
            await withFixtureData("largeGraphStress", { targetModuleId: "stress_target" }, async function () {
                api.commands.interactionMode("edit", false);
                api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: 140 }), { targetModuleId: "stress_target", preserveDetailFilter: true });
                f.getColState("T", true).openSubmoduleIds.orchestrate = true;
                var lineGroups = f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out");
                lineGroups.forEach(function (group) {
                    f.createBranch("T", "out", "orchestrate", group.flowIds);
                });
                f.render();
                var expectedModuleCards = lineGroups.length + 1;
                var renderedModuleCards = api.getDiagramEl().querySelectorAll(".module-card").length;
                var moduleSettleFrames = 0;
                while (renderedModuleCards < expectedModuleCards && moduleSettleFrames < 18) {
                    await nextFrame();
                    moduleSettleFrames += 1;
                    renderedModuleCards = api.getDiagramEl().querySelectorAll(".module-card").length;
                }
                assert.equal(renderedModuleCards, expectedModuleCards, "large graph line latency modules settled");

                f.clearLines();
                var drawStart = performance.now();
                f.drawLines(f.buildLayout());
                var drawSyncMs = performance.now() - drawStart;
                assert.ok(drawSyncMs < 120, "large graph line latency sync budget");
                assert.equal(api.getActiveLines().length, 0, "large graph line latency starts deferred");

                var firstFrameLineCount = 0;
                var firstFrameIndex = 0;
                while (!firstFrameLineCount && firstFrameIndex < 3) {
                    await nextFrame();
                    firstFrameIndex += 1;
                    firstFrameLineCount = api.getActiveLines().length;
                }
                assert.ok(firstFrameLineCount > 0, "large graph line latency first frame draws lines");

                var settleStart = performance.now();
                var settledLineCount = firstFrameLineCount;
                var stableFrames = 0;
                var settleFrames = 0;
                while (stableFrames < 2 && settleFrames < 16) {
                    await nextFrame();
                    settleFrames += 1;
                    var currentLineCount = api.getActiveLines().length;
                    if (currentLineCount === settledLineCount) {
                        stableFrames += 1;
                    } else {
                        stableFrames = 0;
                        settledLineCount = currentLineCount;
                    }
                }
                var settleMs = performance.now() - settleStart;
                assert.ok(settledLineCount >= firstFrameLineCount, "large graph line latency grows to settled count");
                assert.ok(stableFrames >= 2, "large graph line latency reaches stable line count");
                assert.ok(settleFrames <= 16, "large graph line latency settles within frame budget");
                assert.ok(settleMs < 500, "large graph line latency settles within time budget");
            });
        }
        async function assertDeferredLineRenderCancellationRegression() {
            await withFixtureData("largeGraphStress", { targetModuleId: "stress_target" }, async function () {
                api.commands.interactionMode("edit", false);
                api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: 140 }), { targetModuleId: "stress_target", preserveDetailFilter: true });
                f.getColState("T", true).openSubmoduleIds.orchestrate = true;
                var groups = f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out");
                groups.forEach(function (group) {
                    f.createBranch("T", "out", "orchestrate", group.flowIds);
                });
                f.render();
                var expectedModuleCards = groups.length + 1;
                var renderedModuleCards = api.getDiagramEl().querySelectorAll(".module-card").length;
                var moduleSettleFrames = 0;
                while (renderedModuleCards < expectedModuleCards && moduleSettleFrames < 18) {
                    await nextFrame();
                    moduleSettleFrames += 1;
                    renderedModuleCards = api.getDiagramEl().querySelectorAll(".module-card").length;
                }
                assert.equal(renderedModuleCards, expectedModuleCards, "line draw cancellation modules settled");

                f.clearLines();
                f.drawLines(f.buildLayout());
                assert.equal(api.getActiveLines().length, 0, "line draw cancellation starts deferred");
                var oldBatchFirstFrameCount = api.getActiveLines().length;
                var firstBatchFrame = 0;
                while (!oldBatchFirstFrameCount && firstBatchFrame < 3) {
                    await nextFrame();
                    firstBatchFrame += 1;
                    oldBatchFirstFrameCount = api.getActiveLines().length;
                }
                assert.ok(oldBatchFirstFrameCount > 0, "line draw cancellation draws first deferred batch");

                api.resetState("stress_target");
                f.render();
                await nextFrame();
                assert.equal(api.getActiveLines().length, 0, "line draw cancellation clears lines after rerender");
                await nextFrame();
                await nextFrame();
                assert.equal(api.getActiveLines().length, 0, "line draw cancellation prevents stale line append");
            });
        }
        async function assertTouchLongPressNoPrimaryActionRegression() {
            resetForOrders();
            api.commands.interactionMode("edit", false);
            f.getColState("T", true).expanded = false;
            f.render();
            await nextFrame();

            var moduleHeader = f.findDiagramEl(".module-card.is-target .module-header", {});
            moduleHeader.dispatchEvent(new PointerEvent("pointerdown", {
                bubbles: true,
                cancelable: true,
                pointerType: "touch",
                pointerId: 701,
                isPrimary: true,
                clientX: 80,
                clientY: 80,
            }));
            await waitMs(620);
            window.dispatchEvent(new PointerEvent("pointerup", {
                bubbles: true,
                cancelable: true,
                pointerType: "touch",
                pointerId: 701,
                isPrimary: true,
                clientX: 80,
                clientY: 80,
            }));
            assert.notNull(api.getMenuEl(), "touch long-press opens module menu");
            assert.equal(f.getColState("T", true).expanded, false, "touch long-press module avoids primary click");
            await waitMs(320);
            moduleHeader.dispatchEvent(new MouseEvent("click", {
                bubbles: true,
                cancelable: true,
                clientX: 80,
                clientY: 80,
            }));
            assert.equal(f.getColState("T", true).expanded, false, "touch long-press delayed synthetic module click suppressed");
            f.closeContextMenu();

            f.getColState("T", true).expanded = true;
            f.getColState("T", true).openSubmoduleIds = {};
            f.render();
            await nextFrame();

            var submitRow = f.findSubmoduleEl("T", "submit").querySelector(".submodule-row");
            submitRow.dispatchEvent(new PointerEvent("pointerdown", {
                bubbles: true,
                cancelable: true,
                pointerType: "touch",
                pointerId: 702,
                isPrimary: true,
                clientX: 84,
                clientY: 84,
            }));
            await waitMs(620);
            window.dispatchEvent(new PointerEvent("pointerup", {
                bubbles: true,
                cancelable: true,
                pointerType: "touch",
                pointerId: 702,
                isPrimary: true,
                clientX: 84,
                clientY: 84,
            }));
            assert.notNull(api.getMenuEl(), "touch long-press opens submodule menu");
            assert.equal(!!f.getColState("T", true).openSubmoduleIds.submit, false, "touch long-press submodule avoids primary click");
            await waitMs(320);
            submitRow.dispatchEvent(new MouseEvent("click", {
                bubbles: true,
                cancelable: true,
                clientX: 84,
                clientY: 84,
            }));
            assert.equal(!!f.getColState("T", true).openSubmoduleIds.submit, false, "touch long-press delayed synthetic submodule click suppressed");
            f.closeContextMenu();

            f.toggleSubmodule("T", "submit");
            await nextFrame();
            var branchCountBeforeLongPress = api.getState().branches.length;
            var flowPill = f.findPillEl("T", "out", "submit", ["f3"], null, f.buildLayout());
            flowPill.dispatchEvent(new PointerEvent("pointerdown", {
                bubbles: true,
                cancelable: true,
                pointerType: "touch",
                pointerId: 703,
                isPrimary: true,
                clientX: 88,
                clientY: 88,
            }));
            await waitMs(620);
            window.dispatchEvent(new PointerEvent("pointerup", {
                bubbles: true,
                cancelable: true,
                pointerType: "touch",
                pointerId: 703,
                isPrimary: true,
                clientX: 88,
                clientY: 88,
            }));
            assert.notNull(api.getMenuEl(), "touch long-press opens flow menu");
            assert.equal(api.getState().branches.length, branchCountBeforeLongPress, "touch long-press flow avoids primary click");
            await waitMs(320);
            flowPill.dispatchEvent(new MouseEvent("click", {
                bubbles: true,
                cancelable: true,
                clientX: 88,
                clientY: 88,
            }));
            assert.equal(api.getState().branches.length, branchCountBeforeLongPress, "touch long-press delayed synthetic flow click suppressed");
            f.closeContextMenu();
        }
        async function assertBackgroundPanTargetGuardRegression() {
            resetForOrders();
            api.commands.interactionMode("edit", false);
            f.getColState("T", true).expanded = true;
            f.getColState("T", true).openSubmoduleIds.submit = true;
            f.render();
            await nextFrame();

            var flowPill = f.findPillEl("T", "out", "submit", ["f3"], null, f.buildLayout());
            assert.notNull(flowPill, "background pan target guard flow pill exists");
            var beginFromPill = f.beginDiagramBackgroundPan({
                target: flowPill,
                pointerType: "touch",
                pointerId: 3801,
                button: 0,
                clientX: 120,
                clientY: 120,
                preventDefault: function () {},
            });
            assert.equal(beginFromPill, false, "background pan target guard ignores flow pill touch start");

            var moduleHeader = f.findDiagramEl(".module-card.is-target .module-header", {});
            assert.notNull(moduleHeader, "background pan target guard module header exists");
            var beginFromHeader = f.beginDiagramBackgroundPan({
                target: moduleHeader,
                pointerType: "mouse",
                pointerId: 3802,
                button: 0,
                clientX: 130,
                clientY: 130,
                preventDefault: function () {},
            });
            assert.equal(beginFromHeader, false, "background pan target guard ignores module header drag start");

            var gapColumn = f.findDiagramEl(".gap-column", {});
            assert.notNull(gapColumn, "background pan target guard gap exists");
            var beganOnGap = f.beginDiagramBackgroundPan({
                target: gapColumn,
                pointerType: "touch",
                pointerId: 3803,
                button: 0,
                clientX: 200,
                clientY: 200,
                preventDefault: function () {},
            });
            assert.equal(beganOnGap, true, "background pan target guard allows background touch start");
            assert.equal(f.moveDiagramBackgroundPan({
                pointerType: "touch",
                pointerId: 3803,
                clientX: 204,
                clientY: 203,
                preventDefault: function () {},
            }), false, "background pan target guard keeps jitter under threshold inactive");
            assert.equal(f.moveDiagramBackgroundPan({
                pointerType: "touch",
                pointerId: 3803,
                clientX: 180,
                clientY: 180,
                preventDefault: function () {},
            }), true, "background pan target guard activates after threshold move");
            assert.equal(f.endDiagramBackgroundPan({
                pointerType: "touch",
                pointerId: 3803,
            }), true, "background pan target guard ends active pan");
        }
        async function assertSidebarLargeDataListRegression() {
            await withFixtureData("largeGraphStress", { targetModuleId: "stress_target" }, async function () {
                api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: 420 }), {
                    targetModuleId: "stress_target",
                    preserveDetailFilter: true,
                });
                var baseSnapshot = f.snapshotState();
                var storedPaths = {};
                for (var i = 1; i <= 180; i++) {
                    var saved = clone(baseSnapshot);
                    saved.targetModuleId = i % 2 === 0 ? "stress_mod_420" : "stress_target";
                    storedPaths["stress-path-" + i] = saved;
                }
                f.saveStored(storedPaths);
                f.refreshSavedPathsDropdown();
                api.commands.layoutMode("sidebar", false);
                sidebarTargetList.scrollTop = 0;
                sidebarTargetList.dispatchEvent(new Event("scroll", { bubbles: true }));
                sidebarSavedPathsList.scrollTop = 0;
                sidebarSavedPathsList.dispatchEvent(new Event("scroll", { bubbles: true }));
                await nextFrame();
                await nextFrame();

                var targetItems = sidebarTargetList.querySelectorAll(".sidebar-list-item");
                assert.ok(targetItems.length > 0 && targetItems.length < 421, "sidebar target list renders bounded virtualized count");
                assert.equal(sidebarTargetList.getAttribute("data-chunked"), "1", "sidebar target list marks chunked render");
                assert.equal(sidebarTargetList.getAttribute("data-virtualized"), "1", "sidebar target list marks virtualized render");
                assert.equal(Number(sidebarTargetList.getAttribute("data-total-count") || 0), 421, "sidebar target list stores total count");
                var firstTargetButton = sidebarTargetList.querySelector('.sidebar-list-item[data-module-id="stress_target"]');
                assert.notNull(firstTargetButton, "sidebar target list includes first item");
                var targetScrollBefore = sidebarTargetList.scrollTop;
                if (firstTargetButton) {
                    firstTargetButton.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }));
                    sidebarTargetList.dispatchEvent(new Event("scroll", { bubbles: true }));
                }
                await nextFrame();
                await nextFrame();
                assert.ok(sidebarTargetList.scrollTop >= targetScrollBefore, "sidebar target list virtualized scroll advances");
                var bottomTargetButton = sidebarTargetList.querySelector('.sidebar-list-item[data-module-id="stress_mod_420"]');
                assert.notNull(bottomTargetButton, "sidebar target list includes last item after scroll");
                if (bottomTargetButton) {
                    bottomTargetButton.click();
                    await nextFrame();
                    assert.equal(api.getState().targetModuleId, "stress_mod_420", "sidebar target list large selection works");
                }

                api.commands.showSidebarPanel("paths");
                await nextFrame();
                var savedPathItems = sidebarSavedPathsList.querySelectorAll(".sidebar-list-item");
                assert.ok(savedPathItems.length > 0 && savedPathItems.length < 180, "sidebar saved paths renders bounded virtualized count");
                assert.equal(sidebarSavedPathsList.getAttribute("data-chunked"), "1", "sidebar saved paths marks chunked render");
                assert.equal(sidebarSavedPathsList.getAttribute("data-virtualized"), "1", "sidebar saved paths marks virtualized render");
                assert.equal(Number(sidebarSavedPathsList.getAttribute("data-total-count") || 0), 180, "sidebar saved paths stores total count");
                assert.notNull(sidebarSavedPathsList.querySelector('.sidebar-list-item[data-path-name="stress-path-1"]'), "sidebar saved paths includes first item");
                sidebarSavedPathsList.scrollTop = sidebarSavedPathsList.scrollHeight;
                sidebarSavedPathsList.dispatchEvent(new Event("scroll", { bubbles: true }));
                await nextFrame();
                await nextFrame();
                var lastSavedPathName = Object.keys(storedPaths).sort().slice(-1)[0];
                var bottomPathButton = sidebarSavedPathsList.querySelector('.sidebar-list-item[data-path-name="' + lastSavedPathName + '"]');
                assert.notNull(bottomPathButton, "sidebar saved paths includes last item after scroll");
                if (bottomPathButton) {
                    bottomPathButton.click();
                    await nextFrame();
                    assert.equal(f.selectedSavedPathName(), lastSavedPathName, "sidebar saved paths large selection tracks active path");
                    assert.equal(api.getState().targetModuleId, storedPaths[lastSavedPathName].targetModuleId, "sidebar saved paths large selection loads snapshot");
                }
            });
        }
        async function assertLongLabelHighFanoutFixtureRegression() {
            await withFixtureData("longLabelHighFanout", { targetModuleId: "long_target" }, async function () {
                api.commands.interactionMode("edit", false);
                f.getColState("T", true).openSubmoduleIds.orchestrate_long_flow_catalog = true;
                f.render();
                await nextFrame();
                await nextFrame();

                var gapEl = api.getDiagramEl().querySelector('.gap-column[data-pill-virtualized="1"]');
                assert.notNull(gapEl, "long label high fanout virtualized gap present");
                assert.equal(gapEl.getAttribute("data-pill-count"), "560", "long label high fanout root group count");

                var renderedPills = Array.prototype.slice.call(api.getDiagramEl().querySelectorAll('.flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]'));
                var initialOverlapCount = renderedPills.reduce(function (count, pill, index) {
                    if (index === 0) return count;
                    var prevRect = renderedPills[index - 1].getBoundingClientRect();
                    var rect = pill.getBoundingClientRect();
                    return count + (rect.top < prevRect.bottom - 1 ? 1 : 0);
                }, 0);
                assert.equal(initialOverlapCount, 0, "long label high fanout virtualized pills do not overlap at top");
                var longLabelPill = renderedPills.find(function (pill) {
                    var raw = pill.getAttribute("data-flow-label") || "";
                    return raw.indexOf("flowLabelWithLongNameSegment") === 0;
                }) || null;
                assert.notNull(longLabelPill, "long label high fanout long label pill exists");
                var firstLabel = longLabelPill.querySelector(".flow-pill-label");
                assert.notNull(firstLabel, "long label high fanout first label exists");
                assert.ok((firstLabel.textContent || "").length > 40, "long label high fanout visible label keeps long text");
                assert.ok((longLabelPill.getAttribute("title") || "").indexOf("modules:") !== -1, "long label high fanout tooltip includes module context");
                assert.equal(longLabelPill.getAttribute("aria-label"), firstLabel.textContent, "long label high fanout aria-label mirrors visible text");
                assert.equal(longLabelPill.getAttribute("data-flow-label").indexOf("flowLabelWithLongNameSegment") === 0, true, "long label high fanout raw label preserved");

                var firstFlowIds = longLabelPill.getAttribute("data-flow-ids");
                longLabelPill.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
                await nextFrame();
                assert.equal(api.getState().branches.length, 1, "long label high fanout first pill click creates branch");
                assert.equal(api.getState().branches[0].flowIds.join(","), firstFlowIds, "long label high fanout clicked branch keeps flow id");

                api.getDiagramEl().scrollTop = Math.max(0, api.getDiagramEl().scrollHeight - api.getDiagramEl().clientHeight - 8);
                api.getDiagramEl().dispatchEvent(new Event("scroll", { bubbles: true }));
                await nextFrame();
                await nextFrame();

                var visibleAfterScroll = api.getDiagramEl().querySelectorAll('.flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]');
                assert.ok(visibleAfterScroll.length > 0 && visibleAfterScroll.length < 560, "long label high fanout virtualization keeps bounded visible count after scroll");
                var bottomOverlapCount = Array.prototype.slice.call(visibleAfterScroll).reduce(function (count, pill, index, pills) {
                    if (index === 0) return count;
                    var prevRect = pills[index - 1].getBoundingClientRect();
                    var rect = pill.getBoundingClientRect();
                    return count + (rect.top < prevRect.bottom - 1 ? 1 : 0);
                }, 0);
                assert.equal(bottomOverlapCount, 0, "long label high fanout virtualized pills do not overlap after deep scroll");
                var bottomPill = visibleAfterScroll[0];
                var bottomLabel = bottomPill.querySelector(".flow-pill-label");
                assert.notNull(bottomLabel, "long label high fanout bottom label exists");
                assert.equal(bottomPill.getAttribute("aria-label"), bottomLabel.textContent, "long label high fanout bottom aria-label mirrors label");

                var fallbackFlow = f.getFlow("long_flow_40");
                assert.notNull(fallbackFlow, "long label high fanout fallback flow exists");
                assert.equal((fallbackFlow.type || ""), "", "long label high fanout fallback source has blank type");
                f.getColState("T", true).openSubmoduleIds.orchestrate_long_flow_catalog = false;
                f.render();
                await nextFrame();
                f.getColState("T", true).openSubmoduleIds.orchestrate_long_flow_catalog = true;
                f.render();
                await nextFrame();
                var fallbackPill = f.findPillEl("T", "out", "orchestrate_long_flow_catalog", ["long_flow_40"], null, f.buildLayout());
                assert.notNull(fallbackPill, "long label high fanout fallback pill renders");
                assert.equal(fallbackPill.getAttribute("data-flow-label"), "Flow", "long label high fanout fallback pill stores normalized label");
                assert.equal(fallbackPill.getAttribute("aria-label"), "Flow", "long label high fanout fallback pill aria label");
            });
        }
        async function assertResponsiveVirtualizationThresholdsRegression() {
            await withFixtureData("largeGraphStress", { targetModuleId: "stress_target" }, async function () {
                var originalInnerWidth = window.innerWidth;
                var descriptor = Object.getOwnPropertyDescriptor(window, "innerWidth");
                function setInnerWidth(width) {
                    Object.defineProperty(window, "innerWidth", {
                        configurable: true,
                        writable: true,
                        value: width,
                    });
                }
                try {
                    setInnerWidth(1366);
                    api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: 320 }), {
                        targetModuleId: "stress_target",
                        preserveDetailFilter: true,
                    });
                    f.getColState("T", true).openSubmoduleIds.orchestrate = true;
                    f.render();
                    await nextFrame();
                    await nextFrame();
                    var desktopGap = api.getDiagramEl().querySelector('.gap-column[data-pill-count="320"]');
                    assert.notNull(desktopGap, "responsive virtualization desktop gap present");
                    assert.equal(desktopGap.getAttribute("data-pill-virtualized"), null, "responsive virtualization desktop pills not virtualized at 320");
                    assert.equal(desktopGap.getAttribute("data-chunked"), "1", "responsive virtualization desktop pills still chunked");
                    var desktopTargetCard = api.getDiagramEl().querySelector(".module-card.is-target");
                    assert.notNull(desktopTargetCard, "responsive virtualization desktop target card present");
                    assert.equal(parseInt(desktopTargetCard.style.width, 10), 240, "responsive virtualization desktop module width");
                    assert.ok(desktopGap.getBoundingClientRect().width >= 200, "responsive virtualization desktop gap width");

                    api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: 20 }), {
                        targetModuleId: "stress_target",
                        preserveDetailFilter: true,
                    });
                    f.createBranch("T", "out", "orchestrate", ["stress_target_1"]);
                    for (var i = 1; i <= 7; i++) {
                        f.createBranch("B" + i, "out", "work", ["stress_chain_" + i]);
                    }
                    f.render();
                    await nextFrame();
                    assert.ok(api.getDiagramEl().style.gridTemplateColumns.indexOf("repeat(") === 0, "responsive virtualization desktop columns not virtualized at 17 cols");

                    api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: 120 }), {
                        targetModuleId: "stress_target",
                        preserveDetailFilter: true,
                    });
                    f.getColState("T", true).openSubmoduleIds.orchestrate = true;
                    var desktopGroups = f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out");
                    desktopGroups.forEach(function (group) {
                        f.createBranch("T", "out", "orchestrate", group.flowIds);
                    });
                    f.render();
                    await nextFrame();
                    assert.equal(api.getDiagramEl().style.gridTemplateRows, "", "responsive virtualization desktop rows not virtualized at 121 rows");

                    setInnerWidth(390);
                    api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: 320 }), {
                        targetModuleId: "stress_target",
                        preserveDetailFilter: true,
                    });
                    f.getColState("T", true).openSubmoduleIds.orchestrate = true;
                    f.render();
                    await nextFrame();
                    await nextFrame();
                    var mobileGap = api.getDiagramEl().querySelector('.gap-column[data-pill-count="320"]');
                    assert.notNull(mobileGap, "responsive virtualization mobile gap present");
                    assert.equal(mobileGap.getAttribute("data-pill-virtualized"), "1", "responsive virtualization mobile pills virtualized at 320");
                    var mobileTargetCard = api.getDiagramEl().querySelector(".module-card.is-target");
                    assert.notNull(mobileTargetCard, "responsive virtualization mobile target card present");
                    assert.equal(parseInt(mobileTargetCard.style.width, 10), 172, "responsive virtualization mobile module width");
                    assert.equal(mobileGap.classList.contains("is-dense"), true, "responsive virtualization mobile gap uses dense sizing");

                    api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: 120 }), {
                        targetModuleId: "stress_target",
                        preserveDetailFilter: true,
                    });
                    f.getColState("T", true).openSubmoduleIds.orchestrate = true;
                    var mobileDenseGroups = f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out");
                    mobileDenseGroups.forEach(function (group) {
                        f.createBranch("T", "out", "orchestrate", group.flowIds);
                    });
                    f.render();
                    await nextFrame();
                    assert.equal(parseInt(getComputedStyle(api.getDiagramEl()).rowGap, 10), 18, "responsive virtualization mobile row gap");

                    api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: 20 }), {
                        targetModuleId: "stress_target",
                        preserveDetailFilter: true,
                    });
                    f.createBranch("T", "out", "orchestrate", ["stress_target_1"]);
                    for (var j = 1; j <= 7; j++) {
                        f.createBranch("B" + j, "out", "work", ["stress_chain_" + j]);
                    }
                    f.render();
                    await nextFrame();
                    assert.ok(api.getDiagramEl().style.gridTemplateColumns.indexOf("repeat(") === -1, "responsive virtualization mobile columns virtualized at 17 cols");

                    api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: 120 }), {
                        targetModuleId: "stress_target",
                        preserveDetailFilter: true,
                    });
                    f.getColState("T", true).openSubmoduleIds.orchestrate = true;
                    var mobileGroups = f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out");
                    mobileGroups.forEach(function (group) {
                        f.createBranch("T", "out", "orchestrate", group.flowIds);
                    });
                    f.render();
                    await nextFrame();
                    assert.ok(api.getDiagramEl().style.gridTemplateRows.indexOf("repeat(") === 0, "responsive virtualization mobile rows virtualized at 121 rows");
                } finally {
                    if (descriptor) {
                        Object.defineProperty(window, "innerWidth", descriptor);
                    } else {
                        Object.defineProperty(window, "innerWidth", {
                            configurable: true,
                            writable: true,
                            value: originalInnerWidth,
                        });
                    }
                }
            });
        }

        function fakeLeaderLineFactory() {
            return function FakeLeaderLine(from, to, opts) {
                this.from = from;
                this.to = to;
                this.opts = opts;
                this.positionCount = 0;
                this.removed = false;
                this.options = [];
                this.position = function () {
                    this.positionCount += 1;
                };
                this.remove = function () {
                    this.removed = true;
                };
                this.setOptions = function (next) {
                    this.options.push(next);
                };
            };
        }

        api.resetCallCounts();
        console.group("index.js browser tests");

        try {
            console.groupCollapsed("helpers");
            assert.equal(f.getModule("orders").name, "CheckoutController", "getModule");
            assert.equal(f.getFlow("f1").type, "placeOrder()", "getFlow");
            assert.equal(f.getSubmodule("orders", "submit").name, "submitOrder()", "getSubmodule");
            assert.equal(f.flowsForSubmodule("orders", "submit", "out").length, 4, "flowsForSubmodule");
            var invalidDirectionError = null;
            try {
                f.flowsForSubmodule("orders", "submit", "sideways");
            } catch (err) {
                invalidDirectionError = err;
            }
            assert.ok(!!invalidDirectionError, "flowsForSubmodule rejects invalid direction");
            assert.ok(
                invalidDirectionError && /Invalid flow direction "sideways"/.test(String(invalidDirectionError.message || "")),
                "flowsForSubmodule invalid direction message"
            );
            assert.equal(f.sortedJoin(["b", "a"]), "a|b", "sortedJoin");
            assert.equal(f.cssEscape('a"b\\c'), 'a\\"b\\\\c', "cssEscape");
            assert.equal(f.getModuleTypeDef("domain").label, "Application class", "getModuleTypeDef");
            assert.equal(f.getRelationTypeDef("event").label, "Event", "getRelationTypeDef");
            assert.equal(f.hexToRgba("#abc", 0.5), "rgba(170,187,204,0.5)", "hexToRgba");
            assert.equal(f.hexToRgba("#A1B2C3", 0.75), "rgba(161,178,195,0.75)", "hexToRgba 6-digit uppercase");
            assert.equal(f.hexToRgba("#ab", 0.5), null, "hexToRgba reject short hex");
            assert.equal(f.hexToRgba("#abcd", 0.5), null, "hexToRgba reject 4-digit hex");
            assert.equal(f.hexToRgba("#12345", 0.5), null, "hexToRgba reject 5-digit hex");
            assert.equal(f.hexToRgba("#1234567", 0.5), null, "hexToRgba reject long hex");
            assert.equal(f.hexToRgba("#zzzzzz", 0.5), null, "hexToRgba reject non-hex chars");
            assert.equal(f.hexToRgba("123456", 0.5), null, "hexToRgba reject missing hash");
            assert.equal(f.colorWithAlpha("#000000", 0.25), "rgba(0,0,0,0.25)", "colorWithAlpha");
            assert.equal(f.normalizeViewUrl("  view.html?demo=1  "), "view.html?demo=1", "normalizeViewUrl");
            assert.equal(f.normalizeDetailLevel("other"), "event", "normalizeDetailLevel");
            assert.equal(f.detailLevelLabel("call"), "Calls", "detailLevelLabel");
            assert.equal(f.effectiveDetailLevel(f.getFlow("f4")), "call", "effectiveDetailLevel default");
            assert.equal(f.effectiveDetailLevel({ relationType: "write", detailLevel: "read" }), "read", "effectiveDetailLevel override");
            assert.deepEqual(f.normalizeDetailFilterLevels(["write", "event", "write"]), ["event", "write"], "normalizeDetailFilterLevels");
            assert.deepEqual(f.normalizeDetailFilterLevels([]), [], "normalizeDetailFilterLevels empty");
            assert.deepEqual(f.currentDetailFilter(), ["event", "call", "read", "write"], "currentDetailFilter");
            assert.equal(f.detailFilterSummaryLabel(["event", "call", "read", "write"]), "Event, Calls, Reads (database), Writes (database)", "detailFilterSummaryLabel all");
            assert.equal(f.detailFilterSummaryLabel([]), "None", "detailFilterSummaryLabel empty");
            assert.equal(f.matchesDetailFilter(f.getFlow("f4"), ["call"]), true, "matchesDetailFilter call");
            assert.equal(f.matchesDetailFilter(f.getFlow("f4b"), ["call"]), false, "matchesDetailFilter hidden write");
            assert.equal(f.matchesDetailFilter(f.getFlow("f4"), []), false, "matchesDetailFilter empty");
            assert.deepEqual(f.filterFlowsByDetail([f.getFlow("f4"), f.getFlow("f4b")], ["write"]).map(function (flow) { return flow.id; }), ["f4b"], "filterFlowsByDetail");
            f.setDetailFilter(["write"]);
            f.syncDetailFilterUi();
            assert.deepEqual(checkedToolbarValues(), ["write"], "syncDetailFilterUi");
            assert.deepEqual(f.selectedValuesFromToolbarDetailPanel(detailFilterPanel), ["write"], "selectedValuesFromToolbarDetailPanel");
            assert.deepEqual(f.selectedValuesFromSelect(sidebarDetailFilterSelect), ["write"], "selectedValuesFromSelect");
            assert.deepEqual(f.selectedValuesFromDetailFilterPanel(sidebarDetailFilterPanel), ["write"], "selectedValuesFromDetailFilterPanel");
            assert.deepEqual(checkedSidebarValues(), ["write"], "sidebar detail filter panel sync");
            assert.equal(detailFilterTrigger.textContent, "Writes (database)", "syncDetailFilterUi summary");
            assert.deepEqual(f.currentDetailFilter(), ["write"], "setDetailFilter");
            f.setToolbarDetailFilterPanelOpen(true);
            assert.equal(detailFilterPanel.hidden, false, "setToolbarDetailFilterPanelOpen open");
            f.toggleToolbarDetailFilterPanel();
            assert.equal(detailFilterPanel.hidden, true, "toggleToolbarDetailFilterPanel");
            f.setDetailFilter(["event", "call", "read", "write"]);
            assert.deepEqual(f.ensureSortKeys({}, [{ id: "x" }, { id: "y" }], function (entry) { return entry.id; }), { x: 0, y: 1 }, "ensureSortKeys");
            f.applyThemePreference("light", false);
            assert.equal(f.currentTheme(), "light", "currentTheme");
            assert.ok(f.moduleStyle(f.getModule("orders")).indexOf("--module-accent") !== -1, "moduleStyle");
            assert.equal(f.relationTone("event").label, "Event", "relationTone");
            var originalDomainAccent = api.data.moduleTypes.domain.accent;
            api.data.moduleTypes.domain.accent = "#12g45z";
            assert.equal(f.moduleStyle(f.getModule("orders")).indexOf("NaN"), -1, "moduleStyle invalid accent avoids NaN");
            api.data.moduleTypes.domain.accent = originalDomainAccent;
            var originalEventColor = api.data.relationTypes.event.color;
            api.data.relationTypes.event.color = "#xyzxyz";
            assert.equal(f.relationTone("event").preview.indexOf("NaN"), -1, "relationTone invalid color avoids NaN");
            api.data.relationTypes.event.color = originalEventColor;
            assert.ok(f.flowPillStyle("event").indexOf("--pill-bg") !== -1, "flowPillStyle");
            assert.equal(f.lineStyleForRelation("event", true).endPlug, "arrow2", "lineStyleForRelation");
            assert.equal(f.moduleViewData("orders").title, "Module: CheckoutController", "moduleViewData");
            assert.equal(f.submoduleViewData("orders", "submit").title, "Submodule: CheckoutController / submitOrder()", "submoduleViewData");
            assert.ok(f.flowGroupViewData(["f11", "f12"], "OrderPlaced (2)").url.indexOf("view.html?") === 0, "flowGroupViewData");
            var originalGroupedViewUrl = f.getFlow("f12").viewUrl;
            f.getFlow("f12").viewUrl = "view.html?kind=message&id=mismatch";
            assert.equal(f.flowGroupViewData(["f11", "f12"], "OrderPlaced (2)"), null, "flowGroupViewData mismatch");
            f.getFlow("f12").viewUrl = originalGroupedViewUrl;
            assert.equal(f.defaultColumnState(true).expanded, true, "defaultColumnState");
            assert.equal(f.defaultState("payments").targetModuleId, "payments", "defaultState");
            assert.deepEqual(f.cloneData({ a: { b: 1 } }), { a: { b: 1 } }, "cloneData");
            assert.equal(f.nodeKeyForBranch(7), "B7", "nodeKeyForBranch");
            assert.equal(f.targetKey(), "T", "targetKey");
            console.groupEnd();

            console.groupCollapsed("state and layout");
            resetForOrders();
            var firstBranch = f.createBranch("T", "out", "submit", ["f3"]);
            var inventoryBranch = f.createBranch("T", "out", "submit", ["f4"]);
            var inventoryBranchTwo = f.createBranch("T", "out", "submit", ["f4b"]);
            var layout = f.buildLayout();
            assert.equal(f.findBranchById(firstBranch.id).destModuleId, "payments", "findBranchById");
            assert.equal(f.primaryBranchId(firstBranch.id), firstBranch.id, "primaryBranchId");
            assert.equal(f.visualNodeKeyForBranchId(firstBranch.id), "B" + firstBranch.id, "visualNodeKeyForBranchId");
            assert.equal(f.parentKeyOf(firstBranch), "T", "parentKeyOf");
            assert.equal(f.branchSignature("T", "out", "submit", ["f3", "f2"]), "T|out|submit|f2|f3", "branchSignature");
            assert.ok(!!layout.nodes.T && !!layout.nodes["B" + firstBranch.id], "buildLayout");
            assert.notNull(f.getColState("T", true), "getColState");
            assert.ok(f.anchorSubmodulesFor(layout.nodes.T, layout).submit, "anchorSubmodulesFor");
            assert.equal(f.findBranchBySig("T", "out", "submit", ["f3"]).id, firstBranch.id, "findBranchBySig");
            assert.equal(f.edgeContextKey("T", "B1", ["f3", "f2"]), "T>B1|f2|f3", "edgeContextKey");
            assert.equal(f.branchEdgeContextKey(firstBranch), "T>B" + firstBranch.id + "|f3", "branchEdgeContextKey");
            assert.equal(f.findBranchByEdgeContext("T", "B" + firstBranch.id, ["f3"]).id, firstBranch.id, "findBranchByEdgeContext");
            assert.deepEqual(f.adjacentNodeKeysForEntry("T", "out", ["f3"], layout), ["B" + firstBranch.id], "adjacentNodeKeysForEntry");
            assert.equal(f.findExistingRenderedEdgeBranch("T", "out", ["f3"], layout).id, firstBranch.id, "findExistingRenderedEdgeBranch");
            assert.equal(f.prospectiveEdgeContextKey("T", "out", ["f3"], layout), "T>B" + firstBranch.id + "|f3", "prospectiveEdgeContextKey");
            assert.equal(f.groupEntryIdentityFromContext("T", "out", "submit", ["f3"], layout), "G|T|submit|payments|OrderSubmitted|event|event", "groupEntryIdentityFromContext");
            assert.equal(f.groupEntryIdentity({ nodeKey: "T", side: "out", fromSubmoduleId: "submit", flowIds: ["f3"] }, layout), "G|T|submit|payments|OrderSubmitted|event|event", "groupEntryIdentity");
            assert.equal(f.findExistingBranchForEntry("T", "out", "submit", ["f3"], layout).id, firstBranch.id, "findExistingBranchForEntry");
            assert.equal(f.findExistingBranchesCoveringFlowIds("T", "out", "submit", ["f4", "f4b"]).length, 2, "findExistingBranchesCoveringFlowIds");
            assert.equal(f.canonicalDestinationModuleId(["f3"]), "payments", "canonicalDestinationModuleId");
            assert.equal(f.canonicalDestinationModuleId(["f3"], "in"), "orders", "canonicalDestinationModuleId incoming side");
            assert.deepEqual(f.groupedEntryBranchIds({ destinationGroups: [{ branchIds: [1, 2] }, { branchId: 3 }] }), [1, 2, 3], "groupedEntryBranchIds");
            assert.deepEqual(f.groupedEntryCoveredFlowIds({ destinationGroups: [{ coveredFlowIds: ["f3"] }, { coveredFlowIds: ["f4"] }] }), ["f3", "f4"], "groupedEntryCoveredFlowIds");
            f.removeBranchCascade(firstBranch.id);
            assert.equal(f.findBranchById(firstBranch.id), null, "removeBranchCascade");
            resetForOrders();
            var toggleBranch = f.createBranch("T", "out", "submit", ["f3"]);
            f.togglePick("T", "out", "submit", ["f3"], toggleBranch.id);
            assert.equal(f.findBranchById(toggleBranch.id), null, "togglePick remove");
            var partialBranch = f.createBranch("T", "out", "submit", ["f4"]);
            f.openGroupedEntry({
                nodeKey: "T",
                side: "out",
                fromSubmoduleId: "submit",
                flowIds: ["f4", "f4b"],
                isPartial: true,
                destinationGroups: [{ flowIds: ["f4", "f4b"], coveredFlowIds: ["f4"], branchIds: [partialBranch.id], otherModuleId: "inventory" }],
            });
            assert.equal(f.findExistingBranchesCoveringFlowIds("T", "out", "submit", ["f4", "f4b"]).length, 2, "openGroupedEntry");
            console.groupEnd();

            console.groupCollapsed("branch operations");
            resetForOrders();
            var branchA = f.createBranch("T", "out", "submit", ["f4"]);
            var branchB = f.createBranch("T", "out", "submit", ["f4b"]);
            assert.equal(f.siblingBranchesInColumn(branchA.id).length, 2, "siblingBranchesInColumn");
            assert.equal(f.canMoveBranch(branchA.id, 1), true, "canMoveBranch");
            assert.equal(f.mergeableSiblingBranch(branchB.id, -1).id, branchA.id, "mergeableSiblingBranch");
            assert.equal(f.canMergeBranch(branchB.id, -1), true, "canMergeBranch");
            f.moveBranch(branchA.id, 1);
            assert.equal(f.siblingBranchesInColumn(branchA.id)[1].id, branchA.id, "moveBranch");
            f.mergeColumnStateInto("B" + branchA.id, "B" + branchB.id);
            assert.notNull(api.getState().columnState["B" + branchA.id], "mergeColumnStateInto");
            assert.equal(f.matchingChildBranch(branchA.id, { id: 999, parentBranchId: branchA.id, side: "out", fromSubmoduleId: "reserve", destModuleId: "orders", flowIds: ["f10"] }), null, "matchingChildBranch");
            var childBranch = f.createBranch("B" + branchA.id, "out", "reserve", ["f10"]);
            var duplicateChild = f.createBranch("B" + branchB.id, "out", "projection", ["f22"]);
            f.removeBranchWithoutCascade(duplicateChild.id);
            assert.equal(f.findBranchById(duplicateChild.id), null, "removeBranchWithoutCascade");
            f.mergeBranchTree(branchA.id, branchB.id);
            assert.ok(f.mergedBranchGroup(branchA.id).length >= 2, "mergeBranchTree");
            assert.equal(f.primaryBranchId(branchB.id), branchA.id, "mergedBranchGroup");
            var branchC = f.createBranch("T", "out", "submit", ["f4b"]);
            f.mergeBranch(branchC.id, -1);
            assert.equal(f.primaryBranchId(branchC.id), branchA.id, "mergeBranch");
            var detached = f.detachBranchFromMergedGroup(branchB.id);
            assert.equal(detached.detachedBranchId, branchB.id, "detachBranchFromMergedGroup");
            f.placeBranchAfter(branchB.id, branchA.id);
            assert.ok(f.siblingBranchesInColumn(branchA.id).length >= 2, "placeBranchAfter");
            f.mergeBranchTree(branchA.id, branchB.id);
            assert.equal(f.promoteMergedBranch(branchA.id), branchB.id, "promoteMergedBranch");
            f.removeBranchPreservingMerged(branchB.id);
            assert.equal(f.findBranchById(branchB.id), null, "removeBranchPreservingMerged");
            console.groupEnd();

            console.groupCollapsed("submodule ownership and splitting");
            resetForOrders();
            var splitA = f.createBranch("T", "out", "submit", ["f4"]);
            var splitB = f.createBranch("T", "out", "submit", ["f4b"]);
            f.mergeBranchTree(splitA.id, splitB.id);
            var splitLayout = f.buildLayout();
            var inventoryNode = splitLayout.nodes["B" + splitA.id];
            assert.equal(f.branchAnchorsSubmodule(f.findBranchById(splitA.id), "inventory", "reserve"), true, "branchAnchorsSubmodule");
            assert.equal(f.branchOwnsSubmodule(splitA.id, "inventory", "reserve"), true, "branchOwnsSubmodule");
            assert.deepEqual(f.flowIdsForSubmoduleOnBranch(splitA.id, "inventory", "reserve"), ["f4"], "flowIdsForSubmoduleOnBranch");
            assert.ok(f.ownedSubmoduleIdsForBranch(splitA.id, "inventory").reserve, "ownedSubmoduleIdsForBranch");
            assert.ok(f.ownedSubmoduleIdsForGroup(splitA.id, "inventory").projection, "ownedSubmoduleIdsForGroup");
            f.applyMergedStateToOwnedSubmodules("B" + splitA.id, { expanded: true, openSubmoduleIds: { reserve: true, projection: true }, hiddenSubmoduleIds: {}, submoduleSortKeys: { reserve: 0 } }, { reserve: true }, false);
            assert.equal(f.getColState("B" + splitA.id, false).openSubmoduleIds.reserve, true, "applyMergedStateToOwnedSubmodules");
            assert.equal(f.splitCandidateBranchForSubmodule(inventoryNode, "projection").id, splitB.id, "splitCandidateBranchForSubmodule");
            assert.equal(f.splitContextForSubmodule(inventoryNode, "projection").ownerBranchId, splitB.id, "splitContextForSubmodule");
            resetForOrders();
            var combinedBranch = f.createBranch("T", "out", "submit", ["f4", "f4b"]);
            var splitOff = f.splitBranchOffSubmodule(combinedBranch.id, "inventory", "reserve");
            assert.notNull(splitOff, "splitBranchOffSubmodule");
            resetForOrders();
            splitA = f.createBranch("T", "out", "submit", ["f4"]);
            splitB = f.createBranch("T", "out", "submit", ["f4b"]);
            f.mergeBranchTree(splitA.id, splitB.id);
            var refreshedLayout = f.buildLayout();
            f.moveSubmoduleToModuleCopy(refreshedLayout.nodes["B" + splitA.id], "projection");
            assert.ok(f.mergedBranchGroup(splitA.id).length >= 1, "moveSubmoduleToModuleCopy");
            console.groupEnd();

            console.groupCollapsed("module and message ordering");
            resetForOrders();
            var moduleBranch = f.createBranch("T", "out", "submit", ["f4"]);
            var moduleBranchTwo = f.createBranch("T", "out", "submit", ["f4b"]);
            var childForRemove = f.createBranch("B" + moduleBranch.id, "out", "reserve", ["f10"]);
            f.mergeBranchTree(moduleBranch.id, moduleBranchTwo.id);
            f.removeModuleGroupByBranch(moduleBranch.id);
            assert.equal(f.findBranchById(moduleBranch.id), null, "removeModuleGroupByBranch");
            assert.equal(f.findBranchById(childForRemove.id), null, "removeModuleGroupByBranch cascade");
            resetForOrders();
            var removable = f.createBranch("T", "out", "submit", ["f3"]);
            f.removeModuleByBranch(removable.id);
            assert.equal(f.findBranchById(removable.id), null, "removeModuleByBranch");
            var sortKeys = f.ensureSubmoduleSortKeys("T", "orders");
            assert.ok(sortKeys.submit === 0, "ensureSubmoduleSortKeys");
            f.moveSubmoduleInView("T", "orders", ["submit", "validate_payment"], "submit", 1);
            assert.equal(f.getColState("T", true).submoduleSortKeys.submit, 1, "moveSubmoduleInView");
            var entryA = { nodeKey: "T", side: "out", fromSubmoduleId: "submit", flowIds: ["f3"], type: "OrderSubmitted", detailLevel: "event", isPicked: true };
            var entryB = { nodeKey: "T", side: "out", fromSubmoduleId: "submit", flowIds: ["f11"], type: "OrderPlaced", detailLevel: "event", isPicked: false };
            assert.equal(f.messageEntryKey(entryA), "O|T|out|submit|f3", "messageEntryKey");
            assert.ok(f.naturalMessageEntryCompare(entryA, entryB) < 0, "naturalMessageEntryCompare");
            f.ensureMessageSortKeys([entryA, entryB]);
            assert.ok(api.getState().messageSortKeys[f.messageEntryKey(entryA)] != null, "ensureMessageSortKeys");
            assert.ok(f.messageEntryCompare(entryA, entryB) < 0, "messageEntryCompare");
            f.moveMessageInView([entryA, entryB], f.messageEntryKey(entryA), 1);
            assert.ok(api.getState().messageSortKeys[f.messageEntryKey(entryA)] > api.getState().messageSortKeys[f.messageEntryKey(entryB)], "moveMessageInView");
            console.groupEnd();

            console.groupCollapsed("dom and render");
            resetForOrders();
            f.toggleSubmodule("T", "submit");
            assert.equal(!!f.getColState("T", true).openSubmoduleIds.submit, true, "toggleSubmodule");
            f.toggleSubmodule("T", "validate_payment");
            assert.equal(!!f.getColState("T", true).openSubmoduleIds.submit, true, "toggleSubmodule keeps first submodule open");
            assert.equal(!!f.getColState("T", true).openSubmoduleIds.validate_payment, true, "toggleSubmodule opens second submodule");
            f.render();
            await nextFrame();
            var multiOpenLayout = f.buildLayout();
            assert.notNull(f.findPillEl("T", "out", "submit", ["f3"], null, multiOpenLayout), "multi-open submodule submit pills remain visible");
            assert.notNull(f.findPillEl("T", "out", "validate_payment", ["f8"], null, multiOpenLayout), "multi-open submodule validate_payment pills remain visible");
            var expandedBeforeToggle = f.getColState("T", true).expanded;
            f.toggleModuleExpansion("T", true);
            assert.equal(f.getColState("T", true).expanded, !expandedBeforeToggle, "toggleModuleExpansion");
            f.toggleModuleExpansion("T", true);
            f.getColState("T", true).openSubmoduleIds.submit = true;
            var paymentsBranch = f.createBranch("T", "out", "submit", ["f3"]);
            f.render();
            await nextFrame();
            var renderLayout = f.buildLayout();
            assert.equal(f.nodeKeyForBranchObj(paymentsBranch), "B" + paymentsBranch.id, "nodeKeyForBranchObj");
            assert.equal(f.branchTouchesSubmoduleOnNode(paymentsBranch, "T", "orders", "submit"), true, "branchTouchesSubmoduleOnNode");
            var renderStateBeforeHide = clone(f.snapshotState());
            f.hideSubmodule("T", "orders", "submit");
            assert.equal(f.getColState("T", true).hiddenSubmoduleIds.submit, true, "hideSubmodule");
            f.restoreState(renderStateBeforeHide);
            f.render();
            await nextFrame();

            var scrollStateBeforeRender = clone(f.snapshotState());
            f.createBranch("B" + paymentsBranch.id, "out", "capture", ["f7"]);
            f.createBranch("B2", "out", "ship", ["f8"]);
            f.render();
            await nextFrame();
            var scrollMax = Math.max(0, api.getDiagramEl().scrollWidth - api.getDiagramEl().clientWidth);
            api.getDiagramEl().scrollLeft = Math.min(180, scrollMax);
            var scrollBeforeRender = api.getDiagramEl().scrollLeft;
            f.toggleModuleExpansion("T", true);
            await nextFrame();
            assert.equal(api.getDiagramEl().scrollLeft, scrollBeforeRender, "render preserves scroll");
            f.restoreState(scrollStateBeforeRender);
            await nextFrame();

            resetForOrders();
            f.getColState("T", true).openSubmoduleIds.submit = true;
            f.createBranch("T", "out", "submit", ["f3"]);
            f.createBranch("B1", "out", "capture", ["f7"]);
            f.render();
            await nextFrame();
            var resizeScrollMax = Math.max(0, api.getDiagramEl().scrollWidth - api.getDiagramEl().clientWidth);
            api.getDiagramEl().scrollLeft = Math.min(220, resizeScrollMax);
            var scrollBeforeResize = api.getDiagramEl().scrollLeft;
            window.dispatchEvent(new Event("resize"));
            await nextFrame();
            assert.equal(api.getDiagramEl().scrollLeft, scrollBeforeResize, "resize preserves manual pan");

            f.showContextMenu(12, 18, [{ label: "Menu Item", onclick: function () {} }]);
            assert.notNull(api.getMenuEl(), "showContextMenu");
            f.openContextMenuForEvent(fakeMenuEvent(20, 25), [{ label: "Event Item", onclick: function () {} }]);
            assert.notNull(api.getMenuEl(), "openContextMenuForEvent");
            var anchor = addTempNode(document.createElement("button"));
            anchor.textContent = "Anchor";
            f.showAnchoredMenu(anchor, [{ label: "Anchored", onclick: function () {} }], { align: "right" });
            assert.notNull(api.getMenuEl(), "showAnchoredMenu");
            f.closeContextMenu();
            assert.equal(api.getMenuEl(), null, "closeContextMenu");

            var longPressHandler = f.withLongPress(function () {}, 10);
            longPressHandler({ pointerType: "mouse", clientX: 0, clientY: 0 });
            assert.ok(true, "withLongPress");

            var panDiagramEl = addTempNode(document.createElement("div"));
            panDiagramEl.className = "diagram-row";
            panDiagramEl.style.width = "240px";
            panDiagramEl.style.height = "80px";
            panDiagramEl.scrollLeft = 45;
            panDiagramEl.scrollTop = 25;
            var panBackgroundEl = panDiagramEl.appendChild(document.createElement("div"));
            panBackgroundEl.className = "gap-column";
            panBackgroundEl.style.minWidth = "600px";
            panBackgroundEl.style.minHeight = "320px";
            var panInteractiveEl = panDiagramEl.appendChild(document.createElement("div"));
            panInteractiveEl.className = "submodule";
            api.setDiagramEl(panDiagramEl);
            var panStartScrollLeft = api.getDiagramEl().scrollLeft;
            var panStartScrollTop = api.getDiagramEl().scrollTop;
            assert.equal(f.isDiagramBackgroundPanTarget(panBackgroundEl), true, "isDiagramBackgroundPanTarget background");
            assert.equal(f.isDiagramBackgroundPanTarget(panInteractiveEl), false, "isDiagramBackgroundPanTarget interactive");
            f.beginDiagramBackgroundPan({
                target: panBackgroundEl,
                button: 0,
                pointerId: 1,
                pointerType: "mouse",
                clientX: 120,
                clientY: 70,
                preventDefault: function () {},
            });
            f.moveDiagramBackgroundPan({
                pointerId: 1,
                pointerType: "mouse",
                buttons: 1,
                clientX: 90,
                clientY: 45,
                preventDefault: function () {},
            });
            assert.equal(api.getDiagramEl().scrollLeft, panStartScrollLeft + 30, "moveDiagramBackgroundPan mouse");
            assert.equal(api.getDiagramEl().scrollTop, panStartScrollTop + 25, "moveDiagramBackgroundPan mouse vertical");
            f.moveDiagramBackgroundPan({
                pointerId: 1,
                pointerType: "mouse",
                buttons: 0,
                clientX: 60,
                clientY: 30,
                preventDefault: function () {},
            });
            assert.equal(api.getDiagramEl().scrollLeft, panStartScrollLeft + 30, "moveDiagramBackgroundPan stops without mouse button");
            assert.equal(api.getDiagramEl().scrollTop, panStartScrollTop + 25, "moveDiagramBackgroundPan vertical stops without mouse button");
            f.beginDiagramBackgroundPan({
                target: panBackgroundEl,
                pointerId: 2,
                pointerType: "touch",
                clientX: 80,
                clientY: 62,
                preventDefault: function () {},
            });
            f.moveDiagramBackgroundPan({
                pointerId: 2,
                pointerType: "touch",
                clientX: 50,
                clientY: 44,
                preventDefault: function () {},
            });
            assert.equal(api.getDiagramEl().scrollLeft, panStartScrollLeft + 60, "moveDiagramBackgroundPan touch");
            assert.equal(api.getDiagramEl().scrollTop, panStartScrollTop + 43, "moveDiagramBackgroundPan touch vertical");
            f.moveDiagramBackgroundPan({
                pointerId: 4,
                pointerType: "touch",
                clientX: 40,
                clientY: 20,
                preventDefault: function () {},
            });
            assert.equal(api.getDiagramEl().scrollLeft, panStartScrollLeft + 60, "moveDiagramBackgroundPan ignores mismatched touch pointer");
            assert.equal(api.getDiagramEl().scrollTop, panStartScrollTop + 43, "moveDiagramBackgroundPan ignores mismatched touch pointer vertical");
            f.endDiagramBackgroundPan({ pointerId: 2 });
            f.moveDiagramBackgroundPan({
                pointerId: 2,
                pointerType: "touch",
                clientX: 20,
                clientY: 10,
                preventDefault: function () {},
            });
            assert.equal(api.getDiagramEl().scrollLeft, panStartScrollLeft + 60, "moveDiagramBackgroundPan ignores touch move after end");
            assert.equal(api.getDiagramEl().scrollTop, panStartScrollTop + 43, "moveDiagramBackgroundPan ignores touch move after end vertical");
            f.beginDiagramBackgroundPan({
                target: panInteractiveEl,
                button: 0,
                pointerId: 3,
                pointerType: "mouse",
                clientX: 120,
                clientY: 72,
                preventDefault: function () {},
            });
            assert.equal(api.getDiagramEl().scrollLeft, panStartScrollLeft + 60, "beginDiagramBackgroundPan ignores interactive target");
            assert.equal(api.getDiagramEl().scrollTop, panStartScrollTop + 43, "beginDiagramBackgroundPan ignores interactive target vertical");
            api.setDiagramEl(originalDiagramEl);

            window.LeaderLine = fakeLeaderLineFactory();
            api.setActiveLines([]);
            var fromEl = addTempNode(document.createElement("div"));
            fromEl.setAttribute("data-node-key", "T");
            fromEl.setAttribute("data-submodule-id", "submit");
            var toEl = addTempNode(document.createElement("div"));
            toEl.setAttribute("data-node-key", "B1");
            toEl.setAttribute("data-submodule-id", "capture");
            assert.notNull(f.makeLine(fromEl, toEl, { color: "#123456" }, ["T|submit"]), "makeLine");
            f.repositionLines();
            assert.ok(api.getActiveLines()[0].line.positionCount > 0, "repositionLines");
            var positionCountBeforeScrollBurst = api.getActiveLines()[0].line.positionCount;
            for (var scrollBurstIndex = 0; scrollBurstIndex < 20; scrollBurstIndex++) {
                api.getDiagramEl().dispatchEvent(new Event("scroll"));
            }
            await nextFrame();
            var positionCountAfterScrollBurst = api.getActiveLines()[0].line.positionCount;
            assert.ok(positionCountAfterScrollBurst - positionCountBeforeScrollBurst <= 2, "scroll line reposition throttled");
            var positionCountBeforeResizeBurst = api.getActiveLines()[0].line.positionCount;
            for (var resizeBurstIndex = 0; resizeBurstIndex < 8; resizeBurstIndex++) {
                window.dispatchEvent(new Event("resize"));
            }
            await waitMs(180);
            await nextFrame();
            var positionCountAfterResizeBurst = api.getActiveLines()[0].line.positionCount;
            assert.ok(positionCountAfterResizeBurst - positionCountBeforeResizeBurst <= 2, "resize line reposition debounced");
            f.highlightLinesForSubmodule("T|submit");
            assert.ok(api.getActiveLines()[0].line.options.length > 0, "highlightLinesForSubmodule");
            assert.equal(f.dimColor("#ffffff"), "rgba(255,255,255,0.3)", "dimColor");
            f.clearLines();
            assert.equal(api.getActiveLines().length, 0, "clearLines");

            var built = f.el("div", { class: "demo", "data-id": "1" }, ["text"]);
            assert.equal(built.className, "demo", "el");
            f.render();
            await nextFrame();
            assert.ok(api.getDiagramEl().children.length > 0, "render");
            api.commands.layoutMode("top", false);
            await nextFrame();
            f.openFramePanel(f.moduleViewData("orders"));
            assert.equal(api.getFramePanelEl().classList.contains("is-open"), true, "openFramePanel");
            assert.ok(api.getFramePanelEl().getBoundingClientRect().top >= toolbar.getBoundingClientRect().bottom - 1, "openFramePanel top inset");
            f.renderFramePanel();
            assert.ok(api.getFramePanelIframeEl().srcdoc.indexOf("Flow Map View") !== -1, "renderFramePanel");
            f.closeFramePanel();
            assert.equal(api.getFramePanelEl().getAttribute("aria-hidden"), "true", "closeFramePanel");
            f.centerTarget();
            assert.ok(true, "centerTarget");
            var targetNode = f.buildLayout().nodes.T;
            var targetAnchors = f.anchorSubmodulesFor(targetNode, f.buildLayout());
            var renderedModuleNode = f.renderModuleNode(targetNode, f.buildLayout());
            assert.ok(renderedModuleNode.className.indexOf("module-card") !== -1, "renderModuleNode");
            var targetModule = f.getModule(targetNode.moduleId);
            var targetColState = f.getColState("T", true);
            var renderedSubmodule = f.renderSubmodule(targetNode, targetModule.submodules[0], targetAnchors, targetColState, targetModule.submodules);
            assert.ok(renderedSubmodule.className.indexOf("submodule") !== -1, "renderSubmodule");
            assert.notNull(f.renderGapColumn(0, f.buildLayout()), "renderGapColumn");
            assert.equal(f.groupFlows(f.flowsForSubmodule("orders", "submit", "out"), "out").length, 4, "groupFlows");
            var pill = f.renderFlowPill({ nodeKey: "T", side: "out", fromSubmoduleId: "submit", flowIds: ["f3"], type: "OrderSubmitted", relationType: "event", detailLevel: "event", destinationGroups: [{ otherModuleId: "payments", flowIds: ["f3"] }], isPicked: false }, []);
            assert.ok(pill.className.indexOf("flow-pill") !== -1, "renderFlowPill");
            assert.equal(pill.getAttribute("data-detail-level"), "event", "renderFlowPill detail level");
            assert.equal(pill.textContent, "OrderSubmitted", "renderFlowPill label only");
            assert.equal(f.buildDataSelector(".flow-pill", { "node-key": "T", side: "out" }), '.flow-pill[data-node-key="T"][data-side="out"]', "buildDataSelector");
            f.render();
            await nextFrame();
            assert.notNull(f.findDiagramEl(".module-card.is-target", {}), "findDiagramEl");
            assert.notNull(f.findSubmoduleEl("T", "submit"), "findSubmoduleEl");
            assert.notNull(f.findPillEl("T", "out", "submit", ["f3"], paymentsBranch.id, f.buildLayout()), "findPillEl");

            resetForOrders();
            f.getColState("T", true).expanded = true;
            f.getColState("T", true).openSubmoduleIds.submit = true;
            delete f.getColState("T", true).hiddenSubmoduleIds.submit;
            f.render();
            await nextFrame();
            api.commands.detailFilter(["call"]);
            f.render();
            await nextFrame();
            assert.notNull(f.findPillEl("T", "out", "submit", ["f4"], null, f.buildLayout()), "call filter shows call pill");
            assert.equal(f.findPillEl("T", "out", "submit", ["f4b"], null, f.buildLayout()), null, "call filter hides write option");
            api.commands.detailFilter(["write"]);
            f.render();
            await nextFrame();
            assert.notNull(f.findPillEl("T", "out", "submit", ["f4b"], null, f.buildLayout()), "write filter shows write pill");
            assert.equal(f.findPillEl("T", "out", "submit", ["f4"], null, f.buildLayout()), null, "write filter hides call option");
            api.commands.detailFilter([]);
            f.render();
            await nextFrame();
            assert.deepEqual(f.currentDetailFilter(), ["event", "call", "read", "write"], "empty detail filter falls back to all levels");
            assert.notNull(f.findPillEl("T", "out", "submit", ["f4"], null, f.buildLayout()), "empty detail filter fallback shows call option");
            assert.notNull(f.findPillEl("T", "out", "submit", ["f4b"], null, f.buildLayout()), "empty detail filter fallback shows write option");
            assert.equal(f.findDiagramEl('.gap-empty-state', {}), null, "empty detail filter fallback hides gap hint");
            api.commands.detailFilter(["event", "call", "read", "write"]);
            f.render();
            await nextFrame();
            f.findDiagramEl(".module-card.is-target", {}).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 40 }));
            assert.ok(menuLabels().indexOf("View") !== -1, "module context View item");
            assert.equal(menuLabels()[0], "View", "module context View first edit mode");
            f.closeContextMenu();
            f.findSubmoduleEl("T", "submit").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 44, clientY: 44 }));
            assert.ok(menuLabels().indexOf("View") !== -1, "submodule context View item");
            assert.equal(menuLabels()[0], "View", "submodule context View first edit mode");
            f.closeContextMenu();
            f.findPillEl("T", "out", "submit", ["f4b"], null, f.buildLayout()).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 48, clientY: 48 }));
            assert.ok(menuLabels().indexOf("View") !== -1, "message context View item");
            assert.equal(menuLabels()[0], "View", "message context View first edit mode");
            f.closeContextMenu();

            resetForOrders();
            f.getColState("T", true).openSubmoduleIds.submit = true;
            var readModeBranch = f.createBranch("T", "out", "submit", ["f3"]);
            f.render();
            await nextFrame();

            f.saveStored({});
            f.setSavedPathSelection("");
            f.refreshSavedPathsDropdown();
            api.commands.interactionMode("read", false);
            f.getColState("T", true).expanded = true;
            f.render();
            await nextFrame();

            f.findDiagramEl(".module-card.is-target", {}).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 52, clientY: 52 }));
            assert.deepEqual(menuLabels(), ["View"], "module context View only read mode");
            f.closeContextMenu();
            f.findSubmoduleEl("T", "submit").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 56, clientY: 56 }));
            assert.deepEqual(menuLabels(), ["View"], "submodule context View only read mode");
            f.closeContextMenu();
            f.findPillEl("T", "out", "submit", ["f3"], readModeBranch.id, f.buildLayout()).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 60, clientY: 60 }));
            assert.deepEqual(menuLabels(), ["View"], "message context View only read mode");
            f.closeContextMenu();

            var beforeModuleClickState = clone(api.getState());
            f.findDiagramEl(".module-card.is-target", {}).querySelector(".module-header").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
            assert.equal(api.getFrameState().title, "Module: CheckoutController", "read mode module click view");
            assert.deepEqual(api.getState(), beforeModuleClickState, "read mode module click state");
            f.closeFramePanel();

            var beforeSubmoduleClickState = clone(api.getState());
            f.findSubmoduleEl("T", "submit").querySelector(".submodule-row").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
            assert.equal(api.getFrameState().title, "Submodule: CheckoutController / submitOrder()", "read mode submodule click view");
            assert.deepEqual(api.getState(), beforeSubmoduleClickState, "read mode submodule click state");
            f.closeFramePanel();

            var beforeMessageClickState = clone(api.getState());
            f.findPillEl("T", "out", "submit", ["f3"], readModeBranch.id, f.buildLayout()).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
            assert.ok(api.getFrameState().title.indexOf("Flow: OrderSubmitted") === 0, "read mode message click view");
            assert.deepEqual(api.getState(), beforeMessageClickState, "read mode message click state");
            f.closeFramePanel();

            api.commands.interactionMode("edit", false);
            resetForOrders();
            await nextFrame();
            var expandedBeforeClick = f.getColState("T", true).expanded;
            f.findDiagramEl(".module-card.is-target", {}).querySelector(".module-header").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
            assert.equal(f.getColState("T", true).expanded, !expandedBeforeClick, "edit mode module click toggles");

            resetForOrders();
            await nextFrame();
            f.findSubmoduleEl("T", "submit").querySelector(".submodule-row").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
            assert.equal(!!api.getState().columnState.T.openSubmoduleIds.submit, true, "edit mode submodule click toggles");

            resetForOrders();
            await nextFrame();
            f.findSubmoduleEl("T", "submit").querySelector(".submodule-row").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
            await nextFrame();
            var branchCountBeforeClick = api.getState().branches.length;
            f.findPillEl("T", "out", "submit", ["f4b"], null, f.buildLayout()).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
            assert.ok(api.getState().branches.length > branchCountBeforeClick, "edit mode message click opens branch");

            resetForOrders();
            f.getColState("T", true).openSubmoduleIds.submit = true;
            var detailBranch = f.createBranch("T", "out", "submit", ["f4b"]);
            api.commands.detailFilter(["call"]);
            f.render();
            await nextFrame();
            assert.notNull(f.findPillEl("T", "out", "submit", ["f4b"], detailBranch.id, f.buildLayout()), "filtered write branch stays visible");
            api.commands.detailFilter(["event", "call", "read", "write"]);

            resetForOrders();
            await nextFrame();
            f.drawLines(f.buildLayout());
            assert.ok(true, "drawLines");
            console.groupEnd();

            console.groupCollapsed("browser regressions");
            await assertMinimalFixtureDataSwap();
            await assertCustomDetailOrderFixtureRegression();
            await assertCustomDetailMissingLevelsFixtureRegression();
            await assertCustomDetailNonLegacyOptionsFixtureRegression();
            await assertDetailFilterStartupRestoreRegression();
            await assertIncomingReadGroupsRegression();
            await assertMalformedSnapshotNormalizationRegression();
            await assertMalformedImportDataRegression();
            await assertDuplicateIdNormalizationRegression();
            await assertMixedEndpointIdsRegression();
            await assertMixedFlowIdsRegression();
            await assertIncomingBranchPillDedupesRegression();
            await assertBuildLayoutOrderIndependentRegression();
            await assertBranchMoveBrowserRegression();
            await assertPartialGroupedClickRegression();
            await assertReverseEdgeVisibilityRegression();
            await assertLargeRootOptionChunkingRegression();
            await assertLargeModuleRenderChunkingRegression();
            await assertFlowPillKeyboardFocusRetentionRegression();
            await assertLargeGraphStressRegression();
            await assertLargeGraphBuildLayoutTraversalRegression();
            await assertLargeGraphLineRenderLatencyRegression();
            await assertDeferredLineRenderCancellationRegression();
            await assertTouchLongPressNoPrimaryActionRegression();
            await assertBackgroundPanTargetGuardRegression();
            await assertSidebarLargeDataListRegression();
            await assertLongLabelHighFanoutFixtureRegression();
            await assertResponsiveVirtualizationThresholdsRegression();
            console.groupEnd();

            console.groupCollapsed("storage, theme, menus, and toolbar");
            localStorage.removeItem(storageKey);
            f.saveStored({ demo: { ok: true } });
            assert.deepEqual(f.loadStored(), { demo: { ok: true } }, "saveStored and loadStored");
            await withFailingStorageSetItem(async function () {
                assert.equal(f.saveStored({ broken: { ok: true } }), false, "saveStored returns false on storage failure");
                var statusEl = document.getElementById("app-status");
                assert.notNull(statusEl, "saveStored failure creates non-blocking status element");
                assert.equal(statusEl.textContent.indexOf("Could not save in browser storage") !== -1, true, "saveStored failure status message");
            });
            assert.equal(f.loadStored().broken, undefined, "saveStored failure does not persist invalid write");
            localStorage.setItem(storageKey, "null");
            assert.deepEqual(f.loadStored(), {}, "loadStored null snapshot fallback");
            localStorage.setItem(storageKey, "[]");
            assert.deepEqual(f.loadStored(), {}, "loadStored array snapshot fallback");
            localStorage.setItem(storageKey, "123");
            assert.deepEqual(f.loadStored(), {}, "loadStored primitive snapshot fallback");
            localStorage.setItem(storageKey, JSON.stringify({
                "  trimmed-name  ": { targetModuleId: "orders", branches: [] },
                "": { targetModuleId: "payments", branches: [] },
                "   ": { targetModuleId: "payments", branches: [] },
                keep: { targetModuleId: "payments", branches: [] },
                KEEP: { targetModuleId: "inventory", branches: [] },
                invalidArrayEntry: [],
                invalidNumericEntry: 2,
                invalidBoolEntry: true,
            }));
            assert.deepEqual(Object.keys(f.loadStored()).sort(), ["KEEP", "keep", "trimmed-name"], "loadStored trims keys and drops malformed-but-parseable entries");
            assert.equal(localStorage.getItem(storageKey), JSON.stringify({
                "trimmed-name": { targetModuleId: "orders", branches: [] },
                keep: { targetModuleId: "payments", branches: [] },
                KEEP: { targetModuleId: "inventory", branches: [] },
            }), "loadStored rewrites normalized stored payload");
            localStorage.setItem(storageKey, JSON.stringify({
                "dupe": { targetModuleId: "orders", branches: [] },
                "  dupe  ": { targetModuleId: "payments", branches: [] },
            }));
            assert.deepEqual(Object.keys(f.loadStored()), ["dupe"], "loadStored keeps first entry for trim-colliding keys");
            assert.equal(f.loadStored().dupe.targetModuleId, "orders", "loadStored trim-collision winner is deterministic");
            localStorage.setItem(storageKey, JSON.stringify({
                valid: { targetModuleId: "orders", branches: [] },
                invalidNull: null,
                invalidArray: [],
                invalidPrimitive: 1,
            }));
            assert.deepEqual(Object.keys(f.loadStored()).sort(), ["valid"], "loadStored keeps only plain-object path entries");
            localStorage.removeItem(themeStorageKey);
            f.saveThemePreference("dark");
            assert.equal(f.loadThemePreference(), "dark", "saveThemePreference and loadThemePreference");
            localStorage.removeItem(layoutStorageKey);
            f.saveLayoutPreference("sidebar");
            assert.equal(f.loadLayoutPreference(), "sidebar", "saveLayoutPreference and loadLayoutPreference");
            localStorage.removeItem(interactionModeStorageKey);
            assert.equal(f.loadInteractionModePreference(), "edit", "loadInteractionModePreference default");
            f.saveInteractionModePreference("read");
            assert.equal(f.loadInteractionModePreference(), "read", "saveInteractionModePreference and loadInteractionModePreference");
            localStorage.removeItem(detailFilterStorageKey);
            api.commands.detailFilter(["call", "write"]);
            assert.equal(localStorage.getItem(detailFilterStorageKey), JSON.stringify(["call", "write"]), "commands.detailFilter persist");
            assert.deepEqual(f.loadDetailFilterPreference(), ["call", "write"], "loadDetailFilterPreference reads stored filter");
            api.commands.detailFilter([]);
            assert.equal(localStorage.getItem(detailFilterStorageKey), JSON.stringify(["event", "call", "read", "write"]), "commands.detailFilter empty persist falls back to all");
            assert.deepEqual(f.loadDetailFilterPreference(), ["event", "call", "read", "write"], "loadDetailFilterPreference reads empty fallback filter");
            localStorage.setItem(detailFilterStorageKey, "{not-json");
            assert.equal(f.loadDetailFilterPreference(), null, "loadDetailFilterPreference malformed json");
            localStorage.setItem(detailFilterStorageKey, JSON.stringify({ levels: ["call"] }));
            assert.equal(f.loadDetailFilterPreference(), null, "loadDetailFilterPreference non-array");
            assert.equal(localStorage.getItem(detailFilterStorageKey), null, "loadDetailFilterPreference clears non-array payload");
            localStorage.setItem(detailFilterStorageKey, JSON.stringify(["write", "call", "write", "unknown", 2, null, {}, "read"]));
            assert.deepEqual(f.loadDetailFilterPreference(), ["call", "read", "write"], "loadDetailFilterPreference normalizes malformed-but-parseable array payload");
            assert.equal(localStorage.getItem(detailFilterStorageKey), JSON.stringify(["call", "read", "write"]), "loadDetailFilterPreference rewrites normalized filter payload");
            localStorage.setItem(detailFilterStorageKey, JSON.stringify([2, null, {}, false]));
            assert.equal(f.loadDetailFilterPreference(), null, "loadDetailFilterPreference empty normalized selection fallback");
            assert.equal(localStorage.getItem(detailFilterStorageKey), null, "loadDetailFilterPreference clears empty normalized payload");
            localStorage.setItem(detailFilterStorageKey, JSON.stringify(["read", "write"]));
            api.commands.detailFilter(f.loadDetailFilterPreference());
            assert.deepEqual(f.currentDetailFilter(), ["read", "write"], "commands.detailFilter restore stored preference");
            assert.deepEqual(checkedToolbarValues(), ["read", "write"], "commands.detailFilter restore sync top panel");
            assert.deepEqual(selectedValues(sidebarDetailFilterSelect), ["read", "write"], "commands.detailFilter restore sync sidebar select");
            assert.deepEqual(checkedSidebarValues(), ["read", "write"], "commands.detailFilter restore sync sidebar panel");
            assert.equal(detailFilterTrigger.textContent, "Reads (database), Writes (database)", "commands.detailFilter restore sync summary label");
            localStorage.setItem(detailFilterStorageKey, JSON.stringify(["write", "call", "write", "unknown"]));
            api.commands.detailFilter(f.loadDetailFilterPreference());
            assert.deepEqual(f.currentDetailFilter(), ["call", "write"], "commands.detailFilter restore normalizes stored values");
            assert.equal(localStorage.getItem(detailFilterStorageKey), JSON.stringify(["call", "write"]), "commands.detailFilter restore rewrites normalized storage");
            assert.deepEqual(checkedSidebarValues(), ["call", "write"], "commands.detailFilter restore normalized sync sidebar panel");
            assert.equal(detailFilterTrigger.textContent, "Calls, Writes (database)", "commands.detailFilter restore normalized summary label");
            f.saveDetailFilterPreference(["call", "write"]);
            assert.equal(localStorage.getItem(detailFilterStorageKey), JSON.stringify(["call", "write"]), "saveDetailFilterPreference");
            assert.ok(f.resolveTheme("system") === "light" || f.resolveTheme("system") === "dark", "resolveTheme");
            savedPathsSelect.innerHTML = '<option value="">-- Saved paths --</option><option value="demo">demo</option>';
            f.setSavedPathSelection("demo");
            assert.equal(f.selectedSavedPathName(), "demo", "setSavedPathSelection and selectedSavedPathName");
            f.updateThemeButton();
            assert.ok(true, "updateThemeButton");
            f.applyThemePreference("light", false);
            assert.equal(f.currentTheme(), "light", "applyThemePreference");
            localStorage.setItem(storageKey, JSON.stringify({ alpha: originalState }));
            f.refreshSavedPathsDropdown();
            assert.ok(Array.prototype.slice.call(savedPathsSelect.options).some(function (option) { return option.value === "alpha"; }), "refreshSavedPathsDropdown");
            assert.ok(sidebarSavedPathsList.textContent.indexOf("alpha") !== -1, "refreshSavedPathsDropdown sidebar");
            var snapshot = f.snapshotState();
            f.setTarget("payments");
            f.restoreState(snapshot);
            assert.equal(api.getState().targetModuleId, snapshot.targetModuleId, "snapshotState and restoreState");
            api.commands.detailFilter(["write"]);
            var snapshotWithoutDetailFilter = f.snapshotState();
            api.commands.detailFilter(["event"]);
            f.restoreState(snapshotWithoutDetailFilter);
            assert.equal(snapshotWithoutDetailFilter.detailFilter, undefined, "detail filter excluded from snapshotState");
            assert.deepEqual(f.currentDetailFilter(), ["event"], "detail filter excluded from restoreState");
            f.openFramePanel(f.moduleViewData("orders"));
            var snapshotWithoutFrame = f.snapshotState();
            f.closeFramePanel();
            f.restoreState(snapshotWithoutFrame);
            assert.equal(api.getFrameState().isOpen, false, "frame panel excluded from snapshotState");
            f.centerDiagramTarget();
            assert.ok(true, "centerDiagramTarget");
            assert.deepEqual(f.getFileMenuItems().filter(function (item) { return !!item.label; }).map(function (item) { return item.label; }), ["New Path", "Save", "Save As...", "Delete Saved Path", "Import JSON...", "Export JSON"], "getFileMenuItems");
            assert.deepEqual(f.getEditMenuItems().filter(function (item) { return !!item.label; }).map(function (item) { return item.label; }), ["Edit Mode: On", "Edit Mode: Off"], "getEditMenuItems");
            assert.ok(f.getViewMenuItems().filter(function (item) { return !!item.label; }).some(function (item) { return item.label === "Layout: Top Panel"; }), "getViewMenuItems");
            assert.equal(f.getThemeMenuItems().length, 3, "getThemeMenuItems");

            var modeBranch = f.createBranch("T", "out", "submit", ["f3"]);
            f.getColState("T", true).expanded = true;
            f.getColState("B" + modeBranch.id, false).expanded = true;
            f.getColState("T", true).openSubmoduleIds.submit = true;
            assert.equal(!!f.getColState("T", true).openSubmoduleIds.submit, true, "commands.interactionMode setup submodule open");
            var alphaState = clone(originalState);
            alphaState.targetModuleId = "payments";
            alphaState.branches = [];
            alphaState.nextBranchId = 1;
            alphaState.columnState = {};
            alphaState.messageSortKeys = {};
            f.saveStored({ alpha: alphaState, beta: clone(originalState) });
            f.setSavedPathSelection("");
            f.refreshSavedPathsDropdown();
            api.commands.interactionMode("read");
            assert.equal(document.body.getAttribute("data-edit-mode"), "read", "commands.interactionMode");
            assert.equal(localStorage.getItem(interactionModeStorageKey), "read", "commands.interactionMode persist");
            assert.equal(!!f.getColState("T", true).openSubmoduleIds.submit, false, "commands.interactionMode clears submodule selection");
            assert.equal(f.getColState("T", true).expanded, false, "commands.interactionMode target selected only");
            assert.equal(f.getColState("B" + modeBranch.id, false).expanded, false, "commands.interactionMode branch selected only");
            assert.equal(f.selectedSavedPathName(), "alpha", "commands.interactionMode selects first saved path");
            assert.equal(api.getState().targetModuleId, "payments", "commands.interactionMode loads first saved path");
            assert.equal(f.getEditMenuItems()[1].checked, true, "getEditMenuItems checked read");
            assert.equal(toolbarModeIndicator.textContent, "Readonly Mode", "toolbar mode indicator read");
            assert.equal(sidebarModeIndicator.textContent, "Readonly Mode", "sidebar mode indicator read");
            assert.equal(savedPathsSelect.options[0].value, "alpha", "readonly saved path selector omits blank option");
            assert.equal(window.getComputedStyle(toolbarTargetField).display, "none", "readonly hides header target");
            assert.equal(window.getComputedStyle(toolbarDetailFilterField).display, "none", "readonly hides header connections");
            assert.equal(window.getComputedStyle(sidebarDetailFilterField).display, "none", "readonly hides sidebar connections");
            assert.equal(window.getComputedStyle(sidebarSectionSwitch).display, "none", "readonly hides sidebar tabs");
            api.commands.showSidebarPanel("target");
            assert.equal(sidebarPathsPanel.hidden, false, "readonly keeps saved paths panel open");
            api.commands.interactionMode("edit", false);
            assert.equal(toolbarModeIndicator.textContent, "Edit Mode", "toolbar mode indicator edit");

            var tempTrigger = addTempNode(document.createElement("button"));
            tempTrigger.id = "test-toolbar-trigger";
            tempTrigger.textContent = "Toolbar";
            f.bindToolbarMenu("test-toolbar-trigger", function () {
                return [{ label: "Toolbar Item", onclick: function () {} }];
            }, false);
            assert.ok(true, "bindToolbarMenu");
            f.openToolbarMenu(tempTrigger, [{ label: "Open", onclick: function () {} }], false);
            assert.notNull(api.getMenuEl(), "openToolbarMenu");
            f.closeContextMenu();

            targetSelect.innerHTML = "";
            savedPathsSelect.innerHTML = '<option value="">-- Saved paths --</option>';
            f.initToolbar();
            assert.ok(targetSelect.options.length >= api.data.modules.length, "initToolbar");
            assert.deepEqual(checkedToolbarValues(), ["event"], "initToolbar detail filter sync");
            assert.equal(detailFilterTrigger.textContent, "Event", "initToolbar detail filter summary");
            assert.deepEqual(selectedValues(sidebarDetailFilterSelect), ["event"], "initToolbar sidebar detail filter sync");
            assert.deepEqual(checkedSidebarValues(), ["event"], "initToolbar sidebar panel detail filter sync");
            var initSidebarRenderedCount = sidebarTargetList.querySelectorAll(".sidebar-list-item").length;
            var initSidebarTotalCount = Number(sidebarTargetList.getAttribute("data-total-count") || 0);
            var initSidebarVirtualized = sidebarTargetList.getAttribute("data-virtualized");
            if (api.data.modules.length >= 180) {
                assert.ok(initSidebarRenderedCount > 0 && initSidebarRenderedCount < api.data.modules.length, "initToolbar sidebar list virtualized count");
                assert.equal(initSidebarVirtualized, "1", "initToolbar sidebar list virtualized flag");
                assert.equal(initSidebarTotalCount, api.data.modules.length, "initToolbar sidebar list virtualized total count");
            } else {
                assert.ok(initSidebarRenderedCount >= api.data.modules.length, "initToolbar sidebar list");
                assert.equal(initSidebarVirtualized, null, "initToolbar sidebar list non-virtualized flag");
            }
            assert.notNull(menuEdit, "initToolbar edit menu trigger");
            assert.notNull(toolbarModeIndicator, "initToolbar toolbar mode indicator");
            assert.notNull(sidebarMenuFile, "initToolbar sidebar file menu trigger");
            assert.notNull(sidebarMenuEdit, "initToolbar sidebar edit menu trigger");
            assert.notNull(sidebarMenuView, "initToolbar sidebar view menu trigger");
            assert.notNull(sidebarModeIndicator, "initToolbar sidebar mode indicator");
            assert.notNull(sidebarDetailFilterPanel, "initToolbar sidebar detail filter panel");
            document.getElementById("menu-file").click();
            assert.ok(menuLabels().indexOf("New Path") !== -1, "header file menu opens");
            f.closeContextMenu();
            api.commands.layoutMode("sidebar", false);
            sidebarMenuEdit.click();
            assert.ok(menuLabels().indexOf("Edit Mode: On") !== -1, "sidebar edit menu opens");
            f.closeContextMenu();
            sidebarMenuView.click();
            assert.ok(menuLabels().indexOf("Center Target") !== -1, "sidebar view menu opens");
            f.closeContextMenu();
            api.commands.layoutMode("top", false);
            detailFilterTrigger.click();
            assert.equal(detailFilterPanel.hidden, false, "toolbar detail panel opens");
            Array.prototype.forEach.call(detailFilterPanel.querySelectorAll('input[type="checkbox"]'), function (inputEl) {
                inputEl.checked = inputEl.value === "write";
            });
            detailFilterPanel.querySelector('input[value="write"]').dispatchEvent(new Event("change", { bubbles: true }));
            assert.deepEqual(f.currentDetailFilter(), ["write"], "toolbar detail filter change");
            assert.deepEqual(selectedValues(sidebarDetailFilterSelect), ["write"], "toolbar detail filter sync");
            assert.equal(detailFilterTrigger.textContent, "Writes (database)", "toolbar detail filter summary sync");
            Array.prototype.forEach.call(detailFilterPanel.querySelectorAll('input[type="checkbox"]'), function (inputEl) {
                inputEl.checked = false;
            });
            detailFilterPanel.querySelector('input[value="write"]').dispatchEvent(new Event("change", { bubbles: true }));
            assert.deepEqual(f.currentDetailFilter(), ["event", "call", "read", "write"], "toolbar detail filter empty change falls back to all");
            assert.deepEqual(selectedValues(sidebarDetailFilterSelect), ["event", "call", "read", "write"], "toolbar detail filter empty sync fallback");
            assert.equal(detailFilterTrigger.textContent, "Event, Calls, Reads (database), Writes (database)", "toolbar detail filter empty summary fallback sync");
            Array.prototype.forEach.call(sidebarDetailFilterSelect.options, function (optionEl) {
                optionEl.selected = true;
            });
            sidebarDetailFilterSelect.dispatchEvent(new Event("change", { bubbles: true }));
            assert.deepEqual(f.currentDetailFilter(), ["event", "call", "read", "write"], "sidebar detail filter change");
            assert.deepEqual(checkedToolbarValues(), ["event", "call", "read", "write"], "sidebar detail filter sync");
            assert.deepEqual(checkedSidebarValues(), ["event", "call", "read", "write"], "sidebar panel detail filter sync");
            assert.equal(detailFilterTrigger.textContent, "Event, Calls, Reads (database), Writes (database)", "sidebar detail filter summary sync");
            Array.prototype.forEach.call(sidebarDetailFilterPanel.querySelectorAll('input[type="checkbox"]'), function (inputEl) {
                inputEl.checked = inputEl.value === "call";
            });
            sidebarDetailFilterPanel.querySelector('input[value="call"]').dispatchEvent(new Event("change", { bubbles: true }));
            assert.deepEqual(f.currentDetailFilter(), ["call"], "sidebar panel detail filter change");
            assert.deepEqual(selectedValues(sidebarDetailFilterSelect), ["call"], "sidebar panel detail filter select sync");
            assert.equal(detailFilterTrigger.textContent, "Calls", "sidebar panel detail filter summary sync");
            api.commands.detailFilter(["call", "write"]);
            assert.equal(detailFilterTrigger.textContent, "Calls, Writes (database)", "detail filter two-item summary stays explicit");

            var importClicked = false;
            var promptCalls = 0;
            var confirmResult = true;
            var confirmCalls = 0;
            var alertCalls = 0;
            var lastAlertMessage = "";
            var downloadedUrl = null;
            var revokedUrl = null;
            var downloadedFilename = null;
            var downloadedHref = null;
            importFile.click = function () {
                importClicked = true;
            };
            window.prompt = function () {
                promptCalls += 1;
                return promptCalls === 1 ? "spec-path" : "spec-path-copy";
            };
            window.confirm = function () {
                confirmCalls += 1;
                return confirmResult;
            };
            window.alert = function (message) {
                alertCalls += 1;
                lastAlertMessage = String(message || "");
            };
            if (window.URL) {
                window.URL.createObjectURL = function () {
                    downloadedUrl = "blob:spec-path";
                    return downloadedUrl;
                };
                window.URL.revokeObjectURL = function (url) {
                    revokedUrl = url;
                };
            }
            var originalAnchorClick = window.HTMLAnchorElement && window.HTMLAnchorElement.prototype.click;
            if (window.HTMLAnchorElement) {
                window.HTMLAnchorElement.prototype.click = function () {
                    downloadedFilename = this.download;
                    downloadedHref = this.href;
                };
            }
            api.commands.selectTarget("orders");
            api.commands.newPath();
            assert.equal(f.selectedSavedPathName(), "", "commands.newPath");
            assert.equal(sidebarTitle.textContent, "New", "sidebar header new title");
            api.commands.savePath();
            assert.ok(!!f.loadStored()["spec-path"], "commands.savePath");
            assert.equal(sidebarTitle.textContent, "spec-path", "sidebar header saved path title");
            api.commands.interactionMode("edit", false);
            api.commands.showSidebarPanel("target");
            f.toggleModuleExpansion("T", true);
            assert.equal(sidebarTitle.textContent, "spec-path *", "sidebar header dirty title");
            confirmResult = false;
            var layoutModeBefore = document.body.getAttribute("data-layout-mode");
            var nextLayoutMode = layoutModeBefore === "sidebar" ? "top" : "sidebar";
            var themePreferenceBefore = document.body.getAttribute("data-theme-preference");
            var nextThemePreference = themePreferenceBefore === "dark" ? "light" : "dark";
            assert.equal(api.commands.layoutMode(nextLayoutMode, false), true, "commands.layoutMode continues without saving");
            assert.equal(document.body.getAttribute("data-layout-mode"), nextLayoutMode, "commands.layoutMode switches without saving");
            assert.equal(api.commands.theme(nextThemePreference), true, "commands.theme continues without saving");
            assert.equal(document.body.getAttribute("data-theme-preference"), nextThemePreference, "commands.theme switches without saving");
            assert.equal(api.commands.showSidebarPanel("paths"), true, "commands.showSidebarPanel continues without saving");
            assert.equal(sidebarPathsToggle.getAttribute("aria-selected"), "true", "commands.showSidebarPanel switches without saving");
            assert.equal(sidebarTitle.textContent, "spec-path *", "sidebar header stays dirty after view switches");
            assert.equal(api.commands.selectTarget("payments"), true, "commands.selectTarget continues without saving");
            assert.equal(api.getState().targetModuleId, "payments", "commands.selectTarget switches without saving");
            assert.equal(f.selectedSavedPathName(), "", "commands.selectTarget clears saved path without saving");
            assert.equal(sidebarTitle.textContent, "New", "sidebar header resets after unsaved target switch");
            assert.equal(f.loadStored()["spec-path"].targetModuleId, "orders", "commands.selectTarget leaves stored path unchanged");
            api.commands.loadPath("spec-path");
            f.toggleModuleExpansion("T", true);
            confirmResult = true;
            assert.equal(api.commands.selectTarget("payments"), true, "commands.selectTarget saved switch");
            assert.equal(api.getState().targetModuleId, "payments", "commands.selectTarget switched");
            assert.equal(f.selectedSavedPathName(), "", "commands.selectTarget clears saved path");
            assert.equal(sidebarTitle.textContent, "New", "sidebar header title clean");
            assert.equal(f.loadStored()["spec-path"].targetModuleId, "orders", "commands.selectTarget saved before switch");
            api.commands.loadPath("spec-path");
            assert.equal(api.getState().targetModuleId, f.loadStored()["spec-path"].targetModuleId, "commands.loadPath");
            assert.equal(sidebarTitle.textContent, "spec-path", "sidebar header loaded path title");
            localStorage.setItem(storageKey, "null");
            f.refreshSavedPathsDropdown();
            assert.equal(api.commands.loadPath("spec-path"), false, "commands.loadPath null storage snapshot returns false");
            localStorage.setItem(storageKey, "[]");
            f.refreshSavedPathsDropdown();
            assert.equal(api.commands.loadPath("spec-path"), false, "commands.loadPath array storage snapshot returns false");
            localStorage.setItem(storageKey, "123");
            f.refreshSavedPathsDropdown();
            assert.equal(api.commands.loadPath("spec-path"), false, "commands.loadPath primitive storage snapshot returns false");
            localStorage.setItem(storageKey, JSON.stringify({ "spec-path": { targetModuleId: "orders", branches: [] } }));
            f.refreshSavedPathsDropdown();
            var malformedStored = f.loadStored();
            malformedStored["malformed-path"] = {
                targetModuleId: "payments",
                branches: [
                    {
                        id: 17,
                        parentBranchId: null,
                        side: "in",
                        fromSubmoduleId: "capture",
                        flowIds: ["f3", "missing"],
                        destModuleId: "wrong-module",
                    },
                    {
                        id: 18,
                        parentBranchId: null,
                        side: "out",
                        fromSubmoduleId: "missing-submodule",
                        flowIds: ["f5"],
                    },
                ],
                nextBranchId: "x",
                columnState: {
                    T: {
                        expanded: true,
                        openSubmoduleIds: { authorize: true, missing: true },
                        hiddenSubmoduleIds: { missing: true },
                        submoduleSortKeys: { authorize: "3", missing: "x" },
                    },
                    B17: {
                        expanded: true,
                        openSubmoduleIds: { capture: true, missing: true },
                        hiddenSubmoduleIds: { capture: true, missing: true },
                        submoduleSortKeys: { capture: "2", missing: "x" },
                    },
                    B999: {
                        expanded: true,
                    },
                },
                messageSortKeys: {
                    "O|T|in|capture|f3": "11",
                    bad: "NaN",
                },
            };
            f.saveStored(malformedStored);
            api.commands.loadPath("malformed-path");
            assert.equal(api.getState().targetModuleId, "payments", "commands.loadPath malformed target kept when valid");
            assert.equal(api.getState().branches.length, 1, "commands.loadPath malformed snapshot keeps valid branch only");
            assert.equal(api.getState().branches[0].id, 17, "commands.loadPath malformed snapshot keeps valid branch id");
            assert.deepEqual(api.getState().branches[0].flowIds, ["f3"], "commands.loadPath malformed snapshot filters unknown flow ids");
            assert.equal(api.getState().branches[0].destModuleId, "orders", "commands.loadPath malformed snapshot recomputes destination module");
            assert.equal(api.getState().nextBranchId, 18, "commands.loadPath malformed snapshot normalizes nextBranchId");
            assert.deepEqual(Object.keys(api.getState().columnState).sort(), ["B17", "T"], "commands.loadPath malformed snapshot drops unknown column nodes");
            assert.equal(api.getState().messageSortKeys["O|T|in|capture|f3"], 11, "commands.loadPath malformed snapshot keeps valid message sort key");
            assert.equal(Object.prototype.hasOwnProperty.call(api.getState().messageSortKeys, "bad"), false, "commands.loadPath malformed snapshot drops invalid message sort key");
            api.commands.savePath();
            assert.equal(promptCalls, 1, "commands.savePath overwrite");
            api.commands.savePathAs();
            assert.ok(!!f.loadStored()["spec-path-copy"], "commands.savePathAs");
            window.prompt = function () {
                promptCalls += 1;
                return "   ";
            };
            var savePathAsBlankResult = api.commands.savePathAs();
            assert.equal(savePathAsBlankResult, false, "commands.savePathAs rejects blank names");
            assert.equal(alertCalls, 1, "commands.savePathAs alerts on blank names");
            assert.equal(lastAlertMessage, "Saved path name cannot be empty.", "commands.savePathAs blank name alert message");
            window.prompt = function () {
                promptCalls += 1;
                return "  spec-path-copy  ";
            };
            var confirmCallsBeforeDuplicateCancel = confirmCalls;
            confirmResult = false;
            var savePathAsDuplicateCancelled = api.commands.savePathAs();
            assert.equal(savePathAsDuplicateCancelled, false, "commands.savePathAs duplicate cancel");
            assert.equal(confirmCalls, confirmCallsBeforeDuplicateCancel + 1, "commands.savePathAs duplicate asks overwrite");
            confirmResult = true;
            var savePathAsDuplicateOverwrite = api.commands.savePathAs();
            assert.equal(savePathAsDuplicateOverwrite, true, "commands.savePathAs duplicate overwrite");
            assert.equal(f.selectedSavedPathName(), "spec-path-copy", "commands.savePathAs trims name");
            window.prompt = function () {
                promptCalls += 1;
                return "  SPEC-PATH-COPY  ";
            };
            var confirmCallsBeforeCaseInsensitiveDuplicate = confirmCalls;
            confirmResult = false;
            var savePathAsCaseInsensitiveDuplicateCancelled = api.commands.savePathAs();
            assert.equal(savePathAsCaseInsensitiveDuplicateCancelled, false, "commands.savePathAs duplicate case-insensitive cancel");
            assert.equal(confirmCalls, confirmCallsBeforeCaseInsensitiveDuplicate + 1, "commands.savePathAs duplicate case-insensitive asks overwrite");
            confirmResult = true;
            var savePathAsCaseInsensitiveDuplicateOverwrite = api.commands.savePathAs();
            assert.equal(savePathAsCaseInsensitiveDuplicateOverwrite, true, "commands.savePathAs duplicate case-insensitive overwrite");
            assert.equal(f.selectedSavedPathName(), "spec-path-copy", "commands.savePathAs duplicate case-insensitive keeps canonical name");
            window.prompt = function () {
                promptCalls += 1;
                return "spec-path-copy-2";
            };
            api.commands.savePathAs();
            assert.ok(!!f.loadStored()["spec-path-copy-2"], "commands.savePathAs creates trimmed name entry");

            f.setSavedPathSelection("spec-path-copy-2");
            await withFailingStorageSetItem(async function () {
                var savePathFailureResult = api.commands.savePath();
                assert.equal(savePathFailureResult, false, "commands.savePath storage failure returns false");
                var statusEl = document.getElementById("app-status");
                assert.notNull(statusEl, "commands.savePath storage failure keeps UI responsive status");
                assert.equal(statusEl.textContent.indexOf("Could not save in browser storage") !== -1, true, "commands.savePath storage failure status message");
            });

            window.prompt = function () {
                promptCalls += 1;
                return "spec-path-storage-fail";
            };
            await withFailingStorageSetItem(async function () {
                var savePathAsFailureResult = api.commands.savePathAs();
                assert.equal(savePathAsFailureResult, false, "commands.savePathAs storage failure returns false");
            });
            assert.equal(!!f.loadStored()["spec-path-storage-fail"], false, "commands.savePathAs storage failure keeps stored paths unchanged");

            f.saveStored({ "delete-fail": clone(originalState) });
            f.refreshSavedPathsDropdown();
            await withFailingStorageSetItem(async function () {
                var deletePathFailureResult = api.commands.deletePath("delete-fail");
                assert.equal(deletePathFailureResult, false, "commands.deletePath storage failure returns false");
            });
            assert.equal(!!f.loadStored()["delete-fail"], true, "commands.deletePath storage failure keeps path intact");

            await withFailingStorageSetItem(async function () {
                api.commands.exportPath();
                api.commands.importPath();
                assert.equal(importClicked, true, "commands.importPath remains responsive during storage failure");
                assert.equal(downloadedFilename.indexOf(".json") !== -1, true, "commands.exportPath remains responsive during storage failure");
            });

            api.commands.deletePath("spec-path");
            assert.equal(!!f.loadStored()["spec-path"], false, "commands.deletePath");
            api.resetState("orders");
            f.setSavedPathSelection("");
            api.commands.exportPath();
            assert.equal(downloadedFilename, "orders.json", "commands.exportPath filename");
            assert.equal(downloadedHref, downloadedUrl, "commands.exportPath href");
            await nextFrame();
            assert.equal(revokedUrl, downloadedUrl, "commands.exportPath revoke");
            api.commands.importPath();
            assert.equal(importClicked, true, "commands.importPath");
            function dispatchImportJson(jsonText, mode, options) {
                var importOptions = options || {};
                window.FileReader = function MockFileReader() {
                    this.result = "";
                    this.onload = null;
                    this.onerror = null;
                    this.onabort = null;
                    this.error = null;
                    this.readyState = 0;
                };
                window.FileReader.prototype.readAsText = function () {
                    this.readyState = 1;
                    if (mode === "read-error") {
                        this.readyState = 2;
                        this.error = { message: "Synthetic read failure" };
                        if (typeof this.onerror === "function") this.onerror();
                        return;
                    }
                    if (mode === "abort") {
                        this.readyState = 2;
                        if (typeof this.onabort === "function") this.onabort();
                        return;
                    }
                    var readerRef = this;
                    function finishLoad() {
                        readerRef.readyState = 2;
                        readerRef.result = jsonText;
                        if (typeof readerRef.onload === "function") readerRef.onload();
                    }
                    if (importOptions.readDelayMs && importOptions.readDelayMs > 0) {
                        setTimeout(finishLoad, importOptions.readDelayMs);
                        return;
                    }
                    finishLoad();
                };
                window.FileReader.prototype.abort = function () {
                    this.readyState = 2;
                    if (typeof this.onabort === "function") this.onabort();
                };
                Object.defineProperty(importFile, "files", {
                    configurable: true,
                    value: [{
                        name: importOptions.fileName || "import.json",
                        size: importOptions.fileSize,
                    }],
                });
                importFile.dispatchEvent(new Event("change", { bubbles: true }));
            }
            var alertCallsBeforeRecoverableImport = alertCalls;
            dispatchImportJson(JSON.stringify({
                branches: [
                    {
                        id: 41,
                        parentBranchId: null,
                        side: "out",
                        fromSubmoduleId: "submit",
                        flowIds: ["f3"],
                        destModuleId: "wrong-destination",
                    },
                ],
                nextBranchId: 1,
                columnState: {},
                messageSortKeys: {},
            }));
            await nextFrame();
            await nextFrame();
            assert.equal(api.getState().targetModuleId, "orders", "commands.importPath missing target normalizes to first module");
            assert.equal(api.getState().branches.length, 1, "commands.importPath missing target keeps recoverable branches");
            assert.equal(api.getState().branches[0].destModuleId, "payments", "commands.importPath missing target normalizes branch destination");
            dispatchImportJson(JSON.stringify({
                targetModuleId: "unknown_target",
                branches: [
                    {
                        id: 42,
                        parentBranchId: null,
                        side: "out",
                        fromSubmoduleId: "submit",
                        flowIds: ["f4"],
                        destModuleId: "wrong-destination",
                    },
                ],
                nextBranchId: 2,
                columnState: {},
                messageSortKeys: {},
            }));
            await nextFrame();
            await nextFrame();
            assert.equal(api.getState().targetModuleId, "orders", "commands.importPath unknown target normalizes to first module");
            assert.equal(api.getState().branches.length, 1, "commands.importPath unknown target keeps recoverable branches");
            assert.equal(api.getState().branches[0].destModuleId, "inventory", "commands.importPath unknown target normalizes destination");
            assert.equal(alertCalls, alertCallsBeforeRecoverableImport, "commands.importPath recoverable malformed json avoids alert");
            var alertCallsBeforeInvalidShapeImport = alertCalls;
            dispatchImportJson(JSON.stringify({
                targetModuleId: "orders",
                branches: {
                    not: "an array",
                },
            }));
            await waitMs(0);
            assert.equal(alertCalls, alertCallsBeforeInvalidShapeImport + 1, "commands.importPath invalid snapshot shape alerts");
            assert.equal(lastAlertMessage.indexOf("branches") !== -1, true, "commands.importPath invalid snapshot shape alert message");
            var stateBeforeReadErrorImport = clone(api.getState());
            var alertCallsBeforeReadErrorImport = alertCalls;
            dispatchImportJson("{}", "read-error");
            assert.equal(alertCalls, alertCallsBeforeReadErrorImport + 1, "commands.importPath file reader error alerts");
            assert.equal(lastAlertMessage.indexOf("Synthetic read failure") !== -1, true, "commands.importPath file reader error message");
            assert.deepEqual(api.getState(), stateBeforeReadErrorImport, "commands.importPath file reader error keeps state");
            var stateBeforeAbortImport = clone(api.getState());
            var alertCallsBeforeAbortImport = alertCalls;
            dispatchImportJson("{}", "abort");
            assert.equal(alertCalls, alertCallsBeforeAbortImport + 1, "commands.importPath file reader abort alerts");
            assert.equal(lastAlertMessage.indexOf("Import canceled") !== -1, true, "commands.importPath file reader abort message");
            assert.deepEqual(api.getState(), stateBeforeAbortImport, "commands.importPath file reader abort keeps state");
            var stateBeforeTooLargeImport = clone(api.getState());
            var alertCallsBeforeTooLargeImport = alertCalls;
            dispatchImportJson("{}", null, {
                fileName: "too-large.json",
                fileSize: 13 * 1024 * 1024,
            });
            assert.equal(alertCalls, alertCallsBeforeTooLargeImport + 1, "commands.importPath too large file alerts");
            assert.equal(lastAlertMessage.indexOf("exceeds") !== -1, true, "commands.importPath too large file message");
            assert.deepEqual(api.getState(), stateBeforeTooLargeImport, "commands.importPath too large file keeps state");
            var statusElAfterTooLargeImport = document.getElementById("app-status");
            assert.notNull(statusElAfterTooLargeImport, "commands.importPath too large file creates status element");
            assert.equal(statusElAfterTooLargeImport.textContent.indexOf("Import failed") !== -1, true, "commands.importPath too large file updates status message");
            var alertCallsBeforeMaxAllowedImport = alertCalls;
            dispatchImportJson(JSON.stringify({
                targetModuleId: "orders",
                branches: [],
                nextBranchId: 1,
                columnState: {},
                messageSortKeys: {},
            }), null, {
                fileName: "max-allowed-size.json",
                fileSize: 12 * 1024 * 1024,
            });
            await nextFrame();
            await nextFrame();
            assert.equal(alertCalls, alertCallsBeforeMaxAllowedImport, "commands.importPath max allowed file size accepted");
            assert.equal(api.getState().targetModuleId, "orders", "commands.importPath max allowed file size applies snapshot");
            assert.equal(api.getState().branches.length, 0, "commands.importPath max allowed file size keeps empty snapshot branches");
            var stateBeforeTooLongTextImport = clone(api.getState());
            var alertCallsBeforeTooLongTextImport = alertCalls;
            dispatchImportJson(new Array((12 * 1024 * 1024) + 2).join("x"), null, {
                fileName: "too-long-text.json",
                fileSize: 1024,
            });
            await waitMs(0);
            assert.equal(alertCalls, alertCallsBeforeTooLongTextImport + 1, "commands.importPath text length over max alerts");
            assert.equal(lastAlertMessage.indexOf("exceeds") !== -1, true, "commands.importPath text length over max message");
            assert.deepEqual(api.getState(), stateBeforeTooLongTextImport, "commands.importPath text length over max keeps state");
            function buildHydrationStressSnapshot(flowId, branchCount) {
                var branches = [];
                for (var i = 1; i <= branchCount; i++) {
                    branches.push({
                        id: i,
                        parentBranchId: null,
                        side: "out",
                        fromSubmoduleId: "submit",
                        flowIds: [flowId],
                        destModuleId: "outdated",
                    });
                }
                return {
                    targetModuleId: "orders",
                    branches: branches,
                    nextBranchId: branchCount + 1,
                    columnState: {},
                    messageSortKeys: {},
                };
            }
            var alertCallsBeforeHydrationRestart = alertCalls;
            dispatchImportJson(JSON.stringify(buildHydrationStressSnapshot("f3", 260)), null, {
                fileName: "hydration-first.json",
                fileSize: 300 * 1024,
            });
            dispatchImportJson(JSON.stringify(buildHydrationStressSnapshot("f4", 1)), null, {
                fileName: "hydration-latest.json",
                fileSize: 32 * 1024,
            });
            await nextFrame();
            await nextFrame();
            await nextFrame();
            assert.equal(alertCalls, alertCallsBeforeHydrationRestart, "commands.importPath repeated import during hydration avoids alert");
            assert.equal(api.getState().branches.length, 1, "commands.importPath repeated import keeps latest branch count");
            assert.deepEqual(api.getState().branches[0].flowIds, ["f4"], "commands.importPath repeated import keeps latest branch flow");
            assert.equal(api.getState().branches[0].destModuleId, "inventory", "commands.importPath repeated import normalizes latest destination");
            var stateBeforeHugeMalformedImport = clone(api.getState());
            var alertCallsBeforeHugeMalformedImport = alertCalls;
            dispatchImportJson("{" + new Array(400000).join("\"x\":") + "}", null, {
                fileName: "huge-malformed.json",
                fileSize: 8 * 1024 * 1024,
            });
            await waitMs(0);
            assert.equal(alertCalls, alertCallsBeforeHugeMalformedImport + 1, "commands.importPath huge malformed json alerts");
            assert.equal(lastAlertMessage.indexOf("Failed to import JSON") !== -1, true, "commands.importPath huge malformed json message");
            assert.deepEqual(api.getState(), stateBeforeHugeMalformedImport, "commands.importPath huge malformed json keeps state");
            window.FileReader = originalFileReader;
            api.commands.centerTarget();
            api.commands.layoutMode("sidebar");
            assert.equal(document.body.getAttribute("data-layout-mode"), "sidebar", "commands.layoutMode");
            assert.equal(localStorage.getItem(layoutStorageKey), "sidebar", "commands.layoutMode persist");
            assert.equal(sidebar.getAttribute("aria-hidden"), "false", "sidebar visible");
            assert.notNull(sidebarHeader, "sidebar header exists");
            assert.equal(sidebarTitle.textContent, "New", "sidebar header title");
            assert.equal(window.getComputedStyle(toolbar).display, "none", "sidebar hides top toolbar");
            assert.ok(window.getComputedStyle(sidebarMenuFile).display !== "none", "sidebar shows sidebar menu");
            api.commands.showSidebarPanel("paths");
            assert.equal(sidebarPathsPanel.hidden, false, "commands.showSidebarPanel");
            assert.equal(sidebarPathsToggle.getAttribute("aria-selected"), "true", "sidebar paths toggle active");
            api.commands.showSidebarPanel("target");
            assert.equal(sidebarTargetToggle.getAttribute("aria-selected"), "true", "sidebar target toggle active");
            api.commands.layoutMode("top");
            assert.equal(document.body.getAttribute("data-layout-mode"), "top", "commands.layoutMode top");
            assert.equal(window.getComputedStyle(toolbar).position, "fixed", "top layout fixes toolbar");
            assert.ok(parseFloat(window.getComputedStyle(document.querySelector(".app-shell")).paddingTop) >= toolbar.getBoundingClientRect().height - 1, "top layout offsets app shell");
            api.commands.theme("system");
            assert.ok(true, "commands misc");
            if (window.HTMLAnchorElement && originalAnchorClick) {
                window.HTMLAnchorElement.prototype.click = originalAnchorClick;
            }
            console.groupEnd();

            summary.missing = api.functionNames.filter(function (name) {
                return !api.callCounts[name];
            });
            if (summary.missing.length === 0) {
                assert.ok(true, "all exported functions covered");
            } else {
                assert.ok(false, "all exported functions covered", summary.missing.join(", "));
            }
        } catch (error) {
            summary.failed += 1;
            summary.failures.push(error && error.stack ? error.stack : String(error));
            console.error("[FAIL] unexpected error", error);
        } finally {
            window.LeaderLine = originalLeaderLine;
            window.prompt = originalPrompt;
            window.confirm = originalConfirm;
            window.alert = originalAlert;
            window.open = originalOpen;
            window.FileReader = originalFileReader;
            if (window.URL) {
                window.URL.createObjectURL = originalCreateObjectURL;
                window.URL.revokeObjectURL = originalRevokeObjectURL;
            }
            importFile.click = originalImportClick;
            localStorage.removeItem(storageKey);
            localStorage.removeItem(themeStorageKey);
            localStorage.removeItem(layoutStorageKey);
            localStorage.removeItem(interactionModeStorageKey);
            localStorage.removeItem(detailFilterStorageKey);
            if (originalStorage != null) localStorage.setItem(storageKey, originalStorage);
            if (originalThemeStorage != null) localStorage.setItem(themeStorageKey, originalThemeStorage);
            if (originalLayoutStorage != null) localStorage.setItem(layoutStorageKey, originalLayoutStorage);
            if (originalInteractionModeStorage != null) localStorage.setItem(interactionModeStorageKey, originalInteractionModeStorage);
            api.setDiagramEl(originalDiagramEl);
            api.setFrameState(originalFrameState);
            api.setActiveLines([]);
            f.closeContextMenu();
            while (tempNodes.length) {
                var node = tempNodes.pop();
                if (node.parentNode) node.parentNode.removeChild(node);
            }
            api.setData(originalData, { targetModuleId: originalState.targetModuleId, preserveDetailFilter: true });
            targetSelect.innerHTML = originalTargetInnerHtml;
            targetSelect.value = originalTargetValue;
            savedPathsSelect.innerHTML = originalSavedPathsInnerHtml;
            savedPathsSelect.value = originalSavedPathsValue;
            f.restoreState(originalState);
            api.commands.detailFilter(originalDetailFilter);
            api.commands.interactionMode(originalInteractionMode, false);
            f.applyThemePreference(originalThemePreference, false);
            f.render();
            await nextFrame();
            console.groupEnd();
        }

        summary.covered = summary.total - summary.missing.length;
        console.log("[index tests] " + summary.passed + " passed, " + summary.failed + " failed; coverage " + summary.covered + "/" + summary.total);
        if (summary.failures.length) console.error("[index tests] failures", summary.failures);
        return summary;
    };

    console.info("Browser test runner ready. Call runIndexTests() in the console.");
})();
