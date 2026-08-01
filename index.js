/* =====================================================================
 *  Flow Map Explorer
 *  --------------------------------------------------------------------
 *  Tree-structured exploration of a flow map.
 *
 *  The user starts with a target module. From any rendered module they
 *  can open one or more submodules; each open submodule shows option
 *  pills for its incoming/outgoing flow groups in the adjacent gap
 *  column. Picking an option creates a NEW branch that adds another
 *  module to the diagram in the next column. Branches stack vertically
 *  inside their column; the diagram can grow arbitrarily wide and tall.
 *
 *  Direction is absolute: incoming flows live to the LEFT of their
 *  receiver, outgoing flows live to the RIGHT of their sender.
 * ===================================================================== */

(function () {
    "use strict";

    var DEFAULT_MAP_DATA = cloneData(window.MAP_DATA || {});
    var DATA = null;
    var MODULE_TYPES = {};
    var RELATION_TYPES = {};
    var FLOW_TYPE_DETAIL_LEVELS = {};
    var FLOWJOB_META = window.FLOWJOB_META && typeof window.FLOWJOB_META === "object"
        ? window.FLOWJOB_META
        : null;
    var FLOWJOB_PRODUCT_MODE = !!FLOWJOB_META && FLOWJOB_META.testMode !== true;
    var STORAGE_KEY = FLOWJOB_PRODUCT_MODE && FLOWJOB_META.flowFingerprint
        ? "flowjob-displays-v1:" + FLOWJOB_META.flowFingerprint
        : "flow-map-paths-v2";
    var THEME_STORAGE_KEY = "flow-map-theme-v1";
    var LAYOUT_STORAGE_KEY = "flow-map-layout-v1";
    var INTERACTION_MODE_STORAGE_KEY = "flow-map-interaction-mode-v1";
    var DETAIL_FILTER_STORAGE_KEY = "flow-map-detail-filter-v1";
    var DETAIL_FILTER_OPTIONS = ["event", "call", "read", "write"];
    var THEME_LABELS = {
        light: "Light",
        dark: "Dark",
        system: "System",
    };
    var LAYOUT_LABELS = {
        top: "Top Panel",
        sidebar: "Sidebar",
    };
    var INTERACTION_MODE_LABELS = {
        edit: "Edit Mode: On",
        read: "Edit Mode: Off",
    };
    var INTERACTION_MODE_INDICATOR_LABELS = {
        edit: "Edit Mode",
        read: "Readonly Mode",
    };
    var themePreference = "system";
    var themeQuery = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    var uiReady = false;
    var uiState = {
        detailFilterLevels: [],
        interactionMode: "edit",
        isDirty: false,
        layoutMode: "top",
        sidebarPanel: "target",
        selectedSavedPathName: "",
    };
    var frameState = {
        isOpen: false,
        title: "No selection",
        url: "",
    };
    var pendingCenterTarget = true;
    var importHydrationJob = null;
    var activeImportRequestId = 0;
    var activeImportReader = null;
    var appStatusHideTimer = null;
    var MAX_IMPORT_FILE_BYTES = 12 * 1024 * 1024;
    var MAX_IMPORT_TEXT_LENGTH = 12 * 1024 * 1024;

    // ---------- Data lookup helpers ----------
    var modulesById = {};
    var flowsById = {};
    var flowsByEndpoint = {
        out: {},
        in: {},
    };

    function normalizeId(value) {
        return value == null ? null : String(value);
    }
    function normalizeFlowIdKey(flowId) {
        return normalizeId(flowId);
    }
    function getKnownModule(moduleId, knownModules) {
        var key = normalizeId(moduleId);
        if (key == null) return null;
        return knownModules[key] || null;
    }
    function getKnownSubmodule(module, submoduleId) {
        if (!module || !Array.isArray(module.submodules)) return null;
        var key = normalizeId(submoduleId);
        if (key == null) return null;
        for (var i = 0; i < module.submodules.length; i++) {
            if (normalizeId(module.submodules[i].id) === key) return module.submodules[i];
        }
        return null;
    }

    function endpointKey(moduleId, submoduleId) {
        return String(moduleId) + "|" + String(submoduleId);
    }
    function pushFlowToEndpointIndex(index, moduleId, submoduleId, flow) {
        var key = endpointKey(moduleId, submoduleId);
        if (!index[key]) index[key] = [];
        index[key].push(flow);
    }

    function detailFilterOptionsFromData(data) {
        if (!Array.isArray(data && data.detailFilterOptions) || !data.detailFilterOptions.length) {
            return ["event", "call", "read", "write"];
        }
        var unique = [];
        data.detailFilterOptions.forEach(function (value) {
            if (typeof value !== "string") return;
            if (unique.indexOf(value) !== -1) return;
            unique.push(value);
        });
        return unique.length ? unique : ["event", "call", "read", "write"];
    }
    function normalizeModuleSubmodules(modules) {
        if (!Array.isArray(modules)) return;
        for (var i = 0; i < modules.length; i++) {
            var mod = modules[i];
            var submodules = Array.isArray(mod && mod.submodules) ? mod.submodules : [];
            var seenSubmoduleIds = Object.create(null);
            var nextSubmodules = [];
            for (var j = 0; j < submodules.length; j++) {
                var sub = submodules[j];
                if (!sub || typeof sub !== "object" || sub.id == null) continue;
                var key = String(sub.id);
                if (seenSubmoduleIds[key]) continue;
                seenSubmoduleIds[key] = true;
                nextSubmodules.push(sub);
            }
            mod.submodules = nextSubmodules;
        }
    }
    function dedupeRecordsById(records) {
        if (!Array.isArray(records) || !records.length) return [];
        var seenIds = Object.create(null);
        var deduped = [];
        for (var i = 0; i < records.length; i++) {
            var record = records[i];
            if (!record || typeof record !== "object" || record.id == null) continue;
            var key = String(record.id);
            if (seenIds[key]) continue;
            seenIds[key] = true;
            deduped.push(record);
        }
        return deduped;
    }
    function hasValidEndpointShape(endpoint) {
        return !!endpoint
            && typeof endpoint === "object"
            && endpoint.module != null
            && endpoint.submodule != null;
    }
    function hasKnownEndpointTarget(endpoint, knownModules) {
        var module = getKnownModule(endpoint && endpoint.module, knownModules);
        if (!module) return false;
        return !!getKnownSubmodule(module, endpoint.submodule);
    }
    function canonicalEndpointTarget(endpoint, knownModules) {
        var module = getKnownModule(endpoint && endpoint.module, knownModules);
        if (!module) return null;
        var submodule = getKnownSubmodule(module, endpoint.submodule);
        if (!submodule) return null;
        return {
            module: module.id,
            submodule: submodule.id,
        };
    }
    function buildKnownSubmoduleIdsByModule(knownModules) {
        var byModule = Object.create(null);
        Object.keys(knownModules).forEach(function (moduleKey) {
            var module = knownModules[moduleKey];
            var submoduleIds = Object.create(null);
            var submodules = Array.isArray(module && module.submodules) ? module.submodules : [];
            for (var i = 0; i < submodules.length; i++) {
                var sub = submodules[i];
                var key = normalizeId(sub && sub.id);
                if (key == null) continue;
                submoduleIds[key] = sub.id;
            }
            byModule[moduleKey] = submoduleIds;
        });
        return byModule;
    }
    function canonicalEndpointTargetIndexed(endpoint, knownModules, knownSubmoduleIdsByModule) {
        var module = getKnownModule(endpoint && endpoint.module, knownModules);
        if (!module) return null;
        var moduleKey = normalizeId(module.id);
        if (moduleKey == null) return null;
        var submoduleIdKey = normalizeId(endpoint && endpoint.submodule);
        if (submoduleIdKey == null) return null;
        var submoduleIds = knownSubmoduleIdsByModule[moduleKey];
        if (!submoduleIds || !Object.prototype.hasOwnProperty.call(submoduleIds, submoduleIdKey)) return null;
        return {
            module: module.id,
            submodule: submoduleIds[submoduleIdKey],
        };
    }
    function initializeData(nextData) {
        DATA = cloneData(nextData || {});
        DATA.moduleTypes = DATA.moduleTypes || {};
        DATA.relationTypes = DATA.relationTypes || {};
        DATA.flowTypeDetailLevels = DATA.flowTypeDetailLevels || {};
        DATA.modules = dedupeRecordsById(Array.isArray(DATA.modules) ? DATA.modules : []);
        normalizeModuleSubmodules(DATA.modules);
        DATA.flows = dedupeRecordsById(Array.isArray(DATA.flows) ? DATA.flows : []);
        MODULE_TYPES = DATA.moduleTypes;
        RELATION_TYPES = DATA.relationTypes;
        FLOW_TYPE_DETAIL_LEVELS = DATA.flowTypeDetailLevels;
        DETAIL_FILTER_OPTIONS = detailFilterOptionsFromData(DATA);
        modulesById = {};
        for (var i = 0; i < DATA.modules.length; i++) {
            var module = DATA.modules[i];
            modulesById[String(module.id)] = module;
        }
        var knownSubmoduleIdsByModule = buildKnownSubmoduleIdsByModule(modulesById);
        var validFlows = [];
        for (var j = 0; j < DATA.flows.length; j++) {
            var flow = DATA.flows[j];
            if (!hasValidEndpointShape(flow.from) || !hasValidEndpointShape(flow.to)) continue;
            var fromEndpoint = canonicalEndpointTargetIndexed(flow.from, modulesById, knownSubmoduleIdsByModule);
            var toEndpoint = canonicalEndpointTargetIndexed(flow.to, modulesById, knownSubmoduleIdsByModule);
            if (!fromEndpoint || !toEndpoint) continue;
            flow.from = fromEndpoint;
            flow.to = toEndpoint;
            validFlows.push(flow);
        }
        DATA.flows = validFlows;
        flowsById = {};
        flowsByEndpoint = { out: {}, in: {} };
        for (var k = 0; k < DATA.flows.length; k++) {
            var f = DATA.flows[k];
            var flowKey = normalizeFlowIdKey(f && f.id);
            if (flowKey == null) continue;
            flowsById[flowKey] = f;
            pushFlowToEndpointIndex(flowsByEndpoint.out, f.from.module, f.from.submodule, f);
            pushFlowToEndpointIndex(flowsByEndpoint.in, f.to.module, f.to.submodule, f);
        }
        uiState.detailFilterLevels = normalizeDetailFilterLevels(uiState.detailFilterLevels);
        if (!uiState.detailFilterLevels.length) uiState.detailFilterLevels = DETAIL_FILTER_OPTIONS.slice();
        window.MAP_DATA = cloneData(DATA);
        return DATA;
    }

    initializeData(DEFAULT_MAP_DATA);

    function getModule(id) {
        var key = normalizeId(id);
        if (key == null) return undefined;
        return modulesById[key];
    }
    function getFlow(id) {
        var key = normalizeFlowIdKey(id);
        if (key == null) return undefined;
        return flowsById[key];
    }
    function getSubmodule(moduleId, subId) {
        var m = getModule(moduleId);
        if (!m) return null;
        return getKnownSubmodule(m, subId);
    }
    function flowsForSubmodule(moduleId, submoduleId, direction) {
        if (direction !== "out" && direction !== "in") {
            throw new Error('Invalid flow direction "' + String(direction) + '". Expected "out" or "in".');
        }
        var byDirection = direction === "out" ? flowsByEndpoint.out : flowsByEndpoint.in;
        var flows = byDirection[endpointKey(moduleId, submoduleId)];
        return flows ? flows.slice() : [];
    }
    function sortedJoin(arr) { return arr.slice().sort().join("|"); }
    function cssEscape(s)    { return String(s).replace(/(["\\])/g, "\\$1"); }
    function getModuleTypeDef(type) { return MODULE_TYPES[type] || {}; }
    function getRelationTypeDef(type) { return RELATION_TYPES[type] || {}; }
    function hexToRgba(color, alpha) {
        if (typeof color !== "string") return null;
        var match = color.match(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);
        if (!match) return null;
        var hex = match[1];
        if (hex.length === 3) {
            hex = hex.split("").map(function (h) { return h + h; }).join("");
        }
        var r = parseInt(hex.substr(0, 2), 16);
        var g = parseInt(hex.substr(2, 2), 16);
        var b = parseInt(hex.substr(4, 2), 16);
        if (isNaN(r) || isNaN(g) || isNaN(b)) return null;
        return "rgba(" + r + "," + g + "," + b + "," + alpha + ")";
    }
    function colorWithAlpha(color, alpha) {
        var rgba = hexToRgba(color, alpha);
        if (rgba) return rgba;
        if (typeof color !== "string") return "rgba(21,101,192," + alpha + ")";
        return color;
    }
    function normalizeViewUrl(url) {
        if (typeof url !== "string") return "";
        var normalized = url.trim();
        if (!normalized || /^(?:javascript|vbscript|data):/i.test(normalized)) return "";
        if (FLOWJOB_META) return /^view\.html\?/i.test(normalized) ? normalized : "";
        return normalized;
    }
    function embeddedViewDocument(url) {
        if (!FLOWJOB_META || typeof window.FLOWJOB_VIEW_TEMPLATE !== "string") return "";
        if (!/^view\.html\?/i.test(url || "")) return "";
        var queryIndex = url.indexOf("?");
        var search = queryIndex === -1 ? "" : url.slice(queryIndex);
        return window.FLOWJOB_VIEW_TEMPLATE.replace(
            "{{FLOWJOB_VIEW_SEARCH}}",
            jsonForInlineScript(search)
        );
    }
    function normalizeDetailLevel(level) {
        if (typeof level === "string" && DETAIL_FILTER_OPTIONS.indexOf(level) !== -1) {
            return level;
        }
        return DETAIL_FILTER_OPTIONS.length ? DETAIL_FILTER_OPTIONS[0] : "event";
    }
    function detailLevelLabel(level) {
        var def = getRelationTypeDef(normalizeDetailLevel(level));
        return def.filterLabel || def.label || normalizeDetailLevel(level);
    }
    function detailLevelHint(level) {
        var def = getRelationTypeDef(normalizeDetailLevel(level));
        return def.hint || "Connection type";
    }
    function detailLevelTone(level) {
        return relationTone(normalizeDetailLevel(level));
    }
    function detailLevelSwatchStyle(level) {
        var tone = detailLevelTone(level);
        return [
            "--swatch-color:" + tone.accent,
            "--swatch-border:" + colorWithAlpha(tone.accent, 0.34),
            "--swatch-bg:" + colorWithAlpha(tone.accent, 0.16),
        ].join(";");
    }
    function effectiveDetailLevel(flow) {
        if (!flow) return DETAIL_FILTER_OPTIONS[0];
        if (flow.detailLevel != null) return normalizeDetailLevel(flow.detailLevel);
        return normalizeDetailLevel(FLOW_TYPE_DETAIL_LEVELS[flow.type] || flow.relationType);
    }
    function normalizeDetailFilterLevels(levels) {
        var source = Array.isArray(levels) ? levels : DETAIL_FILTER_OPTIONS;
        var normalized = [];
        source.forEach(function (level) {
            if (typeof level !== "string" || DETAIL_FILTER_OPTIONS.indexOf(level) === -1) return;
            if (normalized.indexOf(level) === -1) normalized.push(level);
        });
        DETAIL_FILTER_OPTIONS.forEach(function (level) {
            if (normalized.indexOf(level) === -1) return;
            normalized.splice(normalized.indexOf(level), 1);
            normalized.push(level);
        });
        if (!Array.isArray(levels)) return normalized.length ? normalized : DETAIL_FILTER_OPTIONS.slice();
        return normalized;
    }
    function currentDetailFilter() {
        return normalizeDetailFilterLevels(uiState.detailFilterLevels);
    }
    function matchesDetailFilter(flowOrLevel, filter) {
        var activeFilter = filter == null ? currentDetailFilter() : normalizeDetailFilterLevels(filter);
        var level = typeof flowOrLevel === "string"
            ? normalizeDetailLevel(flowOrLevel)
            : effectiveDetailLevel(flowOrLevel);
        return activeFilter.indexOf(level) !== -1;
    }
    function filterFlowsByDetail(flows, filter) {
        return (flows || []).filter(function (flow) {
            return matchesDetailFilter(flow, filter);
        });
    }
    function ensureSortKeys(sortKeys, entries, keyFn) {
        entries.forEach(function (entry, index) {
            var key = keyFn(entry);
            if (sortKeys[key] == null) {
                sortKeys[key] = index;
            }
        });
        return sortKeys;
    }
    function currentTheme() {
        return document.body.getAttribute("data-theme") || "light";
    }
    function moduleStyle(mod) {
        var def = getModuleTypeDef(mod.type);
        var style = [];
        var accent = def.accent;
        if (currentTheme() === "dark") {
            if (accent) {
                style.push("--module-accent:" + accent);
                style.push("--module-surface:" + colorWithAlpha(accent, 0.14));
                style.push("--module-header-bg:" + colorWithAlpha(accent, 0.22));
                style.push("--module-header-fg:#f5f9ff");
                style.push("--module-footer-fg:" + colorWithAlpha(accent, 0.9));
                style.push("--module-hint-fg:rgba(245,249,255,0.72)");
            }
        } else {
            if (def.accent) style.push("--module-accent:" + def.accent);
            if (def.surface) style.push("--module-surface:" + def.surface);
            if (def.headerBg) style.push("--module-header-bg:" + def.headerBg);
            if (def.headerFg) style.push("--module-header-fg:" + def.headerFg);
            if (def.footerFg) style.push("--module-footer-fg:" + def.footerFg);
        }
        return style.join(";");
    }
    function relationTone(relationType) {
        var def = getRelationTypeDef(relationType);
        var accent = def.color || "#1565c0";
        return {
            accent: accent,
            preview: def.previewColor || colorWithAlpha(accent, 0.35),
            label: def.label || relationType || "relation",
        };
    }
    function flowPillStyle(relationType) {
        var tone = relationTone(relationType);
        return [
            "--pill-bg:" + colorWithAlpha(tone.accent, 0.08),
            "--pill-fg:" + tone.accent,
            "--pill-border:" + tone.preview,
            "--pill-picked-bg:" + tone.accent,
            "--pill-picked-fg:#fff",
            "--pill-picked-border:" + tone.accent,
            "--pill-shadow:" + colorWithAlpha(tone.accent, 0.28)
        ].join(";");
    }
    function lineStyleForRelation(relationType, isPicked) {
        var tone = relationTone(relationType);
        return {
            color: isPicked ? tone.accent : tone.preview,
            size: isPicked ? 2 : 1.5,
            path: "fluid",
            dash: isPicked ? undefined : { animation: false, len: 6, gap: 4 },
            startPlug: "behind",
            endPlug: isPicked ? "arrow2" : "arrow3",
            endPlugSize: isPicked ? 1.4 : 1.2,
        };
    }

    // ---------- State ----------
    // branches[i] = {
    //   id:               numeric, unique
    //   parentBranchId:   another branch id, or null when rooted at target
    //   side:             "in" | "out" (relative to the parent node)
    //   fromSubmoduleId:  the submodule on the PARENT node that this group
    //                     emits/receives via
    //   flowIds:          all flow ids in the picked group
    //   destModuleId:     the new module added by this branch
    // }
    //
    // columnState[nodeKey] = { expanded: bool, openSubmoduleIds: { [subId]: true } }
    //   nodeKey = "T" for target, "B<branchId>" for each branch's destination.
    function defaultColumnState(isTarget) {
        return {
            expanded: !!isTarget,
            openSubmoduleIds: {},
            hiddenSubmoduleIds: {},
            submoduleSortKeys: {},
        };
    }
    function firstModuleId() {
        return DATA.modules.length ? DATA.modules[0].id : "";
    }
    function normalizeTargetModuleId(targetModuleId) {
        var module = getModule(targetModuleId);
        if (module) return module.id;
        return firstModuleId();
    }
    function defaultState(targetModuleId) {
        return {
            targetModuleId: normalizeTargetModuleId(targetModuleId),
            branches: [],
            nextBranchId: 1,
            columnState: {},
            messageSortKeys: {},
        };
    }
    function cloneData(value) {
        return JSON.parse(JSON.stringify(value));
    }
    function isPlainObject(value) {
        if (!value || typeof value !== "object" || Array.isArray(value)) return false;
        var proto = Object.getPrototypeOf(value);
        return proto === Object.prototype || proto === null;
    }

    var state = defaultState();

    function nodeKeyForBranch(branchId) { return "B" + branchId; }
    function targetKey() { return "T"; }
    function primaryBranchId(branchId) {
        var seen = {};
        var currentId = branchId;
        while (currentId != null && !seen[currentId]) {
            seen[currentId] = true;
            var currentBranch = findBranchById(currentId);
            if (!currentBranch || currentBranch.mergedIntoBranchId == null) return currentId;
            currentId = currentBranch.mergedIntoBranchId;
        }
        return branchId;
    }
    function visualNodeKeyForBranchId(branchId) {
        return nodeKeyForBranch(primaryBranchId(branchId));
    }
    function mergedBranchGroup(primaryId) {
        return state.branches.filter(function (branch) {
            return primaryBranchId(branch.id) === primaryId;
        });
    }
    function parentKeyOf(branch) {
        return branch.parentBranchId == null
            ? targetKey()
            : nodeKeyForBranch(branch.parentBranchId);
    }
    function branchSignature(parentKey, side, fromSubmoduleId, flowIds) {
        return parentKey + "|" + side + "|" + fromSubmoduleId + "|" + sortedJoin(
            normalizeFlowIdList(flowIds).map(function (flowId) {
                return normalizeFlowIdKey(flowId);
            })
        );
    }

    // ---------- Layout ----------
    // For each rendered node compute { colOffset, row }. Target sits at
    // (0, 0). Children are placed at parent.colOffset +/- 1 and the next
    // free row in that column (in branch creation order).
    function buildLayout() {
        var nodes = {};
        nodes[targetKey()] = {
            key: targetKey(),
            moduleId: state.targetModuleId,
            isTarget: true,
            parentKey: null,
            colOffset: 0,
        };

        function branchOrderValue(branch) {
            return branch.sortKey != null ? branch.sortKey : branch.id;
        }
        function parentBranchMapKey(parentBranchId) {
            return parentBranchId == null ? "__target__" : String(parentBranchId);
        }

        var nonMergedBranches = state.branches.filter(function (branch) {
            return branch.mergedIntoBranchId == null;
        });
        var childrenByParentId = Object.create(null);
        nonMergedBranches.forEach(function (branch) {
            var mapKey = parentBranchMapKey(branch.parentBranchId);
            if (!childrenByParentId[mapKey]) childrenByParentId[mapKey] = [];
            childrenByParentId[mapKey].push(branch);
        });
        Object.keys(childrenByParentId).forEach(function (mapKey) {
            childrenByParentId[mapKey].sort(function (a, b) {
                return branchOrderValue(a) - branchOrderValue(b);
            });
        });
        function childrenOf(parentBranchId) {
            var mapKey = parentBranchMapKey(parentBranchId);
            var children = childrenByParentId[mapKey];
            return children ? children : [];
        }

        // Build non-merged nodes independent of branch array order.
        // A snapshot can contain children before parents.
        function visitChildren(parentBranchId, parentNodeKey) {
            var parentNode = nodes[parentNodeKey];
            if (!parentNode) return;
            childrenOf(parentBranchId).forEach(function (branch) {
                var key = nodeKeyForBranch(branch.id);
                nodes[key] = {
                    key: key,
                    moduleId: branch.destModuleId,
                    isTarget: false,
                    parentKey: parentNodeKey,
                    branch: branch,
                    incomingBranches: [branch],
                    colOffset: parentNode.colOffset + (branch.side === "out" ? 1 : -1),
                };
                visitChildren(branch.id, key);
            });
        }
        visitChildren(null, targetKey());

        state.branches.forEach(function (b) {
            if (b.mergedIntoBranchId == null) return;
            var primaryKey = visualNodeKeyForBranchId(b.id);
            if (!nodes[primaryKey]) return;
            nodes[primaryKey].incomingBranches.push(b);
        });

        // Assign rows: keep children at or below their parent's row so a
        // split module copy carries its downstream modules with it visually.
        nodes[targetKey()].row = 0;
        var nextRow = { 0: 1 }; // target occupies row 0 of column 0
        var occupiedRows = { 0: { 0: true } };
        function reserveRow(off, desiredRow) {
            if (!occupiedRows[off]) occupiedRows[off] = {};
            if (nextRow[off] == null) nextRow[off] = 0;
            var row = desiredRow;
            while (occupiedRows[off][row]) row += 1;
            occupiedRows[off][row] = true;
            if (nextRow[off] < row + 1) nextRow[off] = row + 1;
            return row;
        }
        function assignRowsFrom(parentBranchId, parentRow) {
            childrenOf(parentBranchId).forEach(function (branch) {
                var key = nodeKeyForBranch(branch.id);
                if (!nodes[key]) return;
                var off = nodes[key].colOffset;
                var desiredRow = parentRow;
                if (nextRow[off] != null && nextRow[off] > desiredRow) desiredRow = nextRow[off];
                nodes[key].row = reserveRow(off, desiredRow);
                assignRowsFrom(branch.id, nodes[key].row);
            });
        }
        assignRowsFrom(null, 0);

        // Compute bounds.
        var minOff = 0, maxOff = 0, maxRow = 1;
        Object.keys(nodes).forEach(function (k) {
            var n = nodes[k];
            if (n.colOffset < minOff) minOff = n.colOffset;
            if (n.colOffset > maxOff) maxOff = n.colOffset;
        });
        Object.keys(nextRow).forEach(function (off) {
            if (nextRow[off] > maxRow) maxRow = nextRow[off];
        });

        // Extend bounds to accommodate option pills from open submodules
        // that don't yet have a destination module rendered on that side.
        var needLeftExt = false, needRightExt = false;
        Object.keys(nodes).forEach(function (key) {
            var n = nodes[key];
            var cs = state.columnState[key];
            if (!cs || !cs.openSubmoduleIds) return;
            Object.keys(cs.openSubmoduleIds).forEach(function (subId) {
                if (n.colOffset === maxOff &&
                    flowsForSubmodule(n.moduleId, subId, "out").length > 0) {
                    needRightExt = true;
                }
                if (n.colOffset === minOff &&
                    flowsForSubmodule(n.moduleId, subId, "in").length > 0) {
                    needLeftExt = true;
                }
            });
        });
        if (needRightExt) maxOff += 1;
        if (needLeftExt)  minOff -= 1;

        // Convert to CSS grid columns. Module column at offset off occupies
        // gridColumn = 2*(off-minOff) + 1; gap column to its right occupies
        // gridColumn = 2*(off-minOff) + 2.
        function moduleGridCol(off) { return 2 * (off - minOff) + 1; }
        function gapGridCol(leftOff) { return 2 * (leftOff - minOff) + 2; }
        var totalGridCols = 2 * (maxOff - minOff) + 1;

        return {
            nodes: nodes,
            minOff: minOff,
            maxOff: maxOff,
            maxRow: maxRow,
            moduleGridCol: moduleGridCol,
            gapGridCol: gapGridCol,
            totalGridCols: totalGridCols,
        };
    }

    function getColState(nodeKey, isTarget) {
        if (!state.columnState[nodeKey]) {
            state.columnState[nodeKey] = defaultColumnState(isTarget);
        }
        // Backfill in case state was loaded from older snapshot.
        var defaults = defaultColumnState(isTarget);
        Object.keys(defaults).forEach(function (key) {
            if (state.columnState[nodeKey][key] == null) {
                state.columnState[nodeKey][key] = defaults[key];
            }
        });
        return state.columnState[nodeKey];
    }

    function anchorSubmodulesFor(node, layout) {
        var anchors = {};
        // Anchor: source-submodule of any branch coming OUT of this node
        //         OR target-submodule of the branch that LANDS at this node.
        state.branches.forEach(function (b) {
            if (visualNodeKeyForBranchId(b.id) !== node.key) return;
            b.flowIds.forEach(function (fid) {
                var f = getFlow(fid);
                if (!f) return;
                if (b.side === "out") {
                    if (f.to.module === node.moduleId)   anchors[f.to.submodule]   = true;
                } else {
                    if (f.from.module === node.moduleId) anchors[f.from.submodule] = true;
                }
            });
        });
        // Children of this node: their fromSubmoduleId is an anchor here.
        state.branches.forEach(function (cb) {
            if (parentKeyOf(cb) === node.key) anchors[cb.fromSubmoduleId] = true;
        });
        return anchors;
    }

    // ---------- Actions ----------
    function setTarget(moduleId) {
        state = defaultState(moduleId);
        pendingCenterTarget = true;
        setDirtyState(false);
        render();
    }

    function toggleSubmodule(nodeKey, submoduleId) {
        var cs = getColState(nodeKey);
        var wasOpen = !!cs.openSubmoduleIds[submoduleId];
        if (wasOpen) delete cs.openSubmoduleIds[submoduleId];
        else cs.openSubmoduleIds[submoduleId] = true;
        markPathDirty();
        render();
    }
    function clearOpenSubmoduleSelections() {
        Object.keys(state.columnState).forEach(function (key) {
            var columnState = state.columnState[key];
            if (columnState && columnState.openSubmoduleIds) columnState.openSubmoduleIds = {};
        });
    }
    function setModulesSelectedOnly() {
        getColState(targetKey(), true).expanded = false;
        state.branches.forEach(function (branch) {
            getColState(nodeKeyForBranch(branch.id), false).expanded = false;
        });
    }

    function toggleModuleExpansion(nodeKey, isTarget) {
        var cs = getColState(nodeKey, isTarget);
        cs.expanded = !cs.expanded;
        markPathDirty();
        render();
    }

    // Find a branch by its (parentKey, side, fromSub, flowIds) signature.
    function findBranchBySig(parentKey, side, fromSubmoduleId, flowIds) {
        var sig = branchSignature(parentKey, side, fromSubmoduleId, flowIds);
        for (var i = 0; i < state.branches.length; i++) {
            var b = state.branches[i];
            if (branchSignature(parentKeyOf(b), b.side, b.fromSubmoduleId, b.flowIds) === sig) {
                return b;
            }
        }
        return null;
    }
    function findBranchById(branchId) {
        for (var i = 0; i < state.branches.length; i++) {
            if (state.branches[i].id === branchId) return state.branches[i];
        }
        return null;
    }
    function edgeContextKey(sourceNodeKey, destNodeKey, flowIds) {
        return sourceNodeKey + ">" + destNodeKey + "|" + sortedJoin(
            normalizeFlowIdList(flowIds).map(function (flowId) {
                return normalizeFlowIdKey(flowId);
            })
        );
    }
    function branchEdgeContextKey(branch) {
        var parentNodeKey = parentKeyOf(branch);
        var childNodeKey = visualNodeKeyForBranchId(branch.id);
        var sourceNodeKey = branch.side === "out" ? parentNodeKey : childNodeKey;
        var destNodeKey = branch.side === "out" ? childNodeKey : parentNodeKey;
        return edgeContextKey(sourceNodeKey, destNodeKey, branch.flowIds);
    }
    function findBranchByEdgeContext(sourceNodeKey, destNodeKey, flowIds) {
        var targetKey = edgeContextKey(sourceNodeKey, destNodeKey, flowIds);
        for (var i = 0; i < state.branches.length; i++) {
            if (branchEdgeContextKey(state.branches[i]) === targetKey) {
                return state.branches[i];
            }
        }
        return null;
    }
    function adjacentNodeKeysForEntry(nodeKey, side, flowIds, layout) {
        var node = layout.nodes[nodeKey];
        var representative = getFlow(flowIds[0]);
        if (!node || !representative) return [];
        var adjacentOffset = side === "out" ? node.colOffset + 1 : node.colOffset - 1;
        var otherModuleId = side === "out"
            ? representative.to.module
            : representative.from.module;
        return Object.keys(layout.nodes).filter(function (key) {
            var candidate = layout.nodes[key];
            return candidate.colOffset === adjacentOffset
                && candidate.moduleId === otherModuleId;
        });
    }
    function findExistingRenderedEdgeBranch(nodeKey, side, flowIds, layout) {
        var candidateNodeKeys = adjacentNodeKeysForEntry(nodeKey, side, flowIds, layout);
        var matches = candidateNodeKeys.map(function (candidateNodeKey) {
            var sourceNodeKey = side === "out" ? nodeKey : candidateNodeKey;
            var destNodeKey = side === "out" ? candidateNodeKey : nodeKey;
            return findBranchByEdgeContext(sourceNodeKey, destNodeKey, flowIds);
        }).filter(Boolean);
        if (matches.length === 1) return matches[0];
        return null;
    }
    function prospectiveEdgeContextKey(nodeKey, side, flowIds, layout) {
        var candidateNodeKeys = adjacentNodeKeysForEntry(nodeKey, side, flowIds, layout);
        if (candidateNodeKeys.length !== 1) return null;
        var sourceNodeKey = side === "out" ? nodeKey : candidateNodeKeys[0];
        var destNodeKey = side === "out" ? candidateNodeKeys[0] : nodeKey;
        return edgeContextKey(sourceNodeKey, destNodeKey, flowIds);
    }
    function groupEntryIdentityFromContext(nodeKey, side, fromSubmoduleId, flowIds, layout) {
        var representative = getFlow(flowIds[0]);
        if (!representative) {
            return ["G", nodeKey, side, fromSubmoduleId, "unknown", "event", "message"].join("|");
        }
        var sourceNodeKey = nodeKey;
        var sourceSubmoduleId = side === "out" ? fromSubmoduleId : representative.from.submodule;
        var destModuleId = representative.to.module;
        if (side === "in" && layout) {
            var sourceNodeKeys = adjacentNodeKeysForEntry(nodeKey, side, flowIds, layout);
            if (sourceNodeKeys.length === 1) sourceNodeKey = sourceNodeKeys[0];
        }
        return [
            "G",
            sourceNodeKey,
            sourceSubmoduleId,
            destModuleId,
            representative.type,
            representative.relationType || "event",
            effectiveDetailLevel(representative)
        ].join("|");
    }
    function groupEntryIdentity(entry, layout) {
        if (entry.groupKey) return entry.groupKey;
        return groupEntryIdentityFromContext(entry.nodeKey, entry.side, entry.fromSubmoduleId, entry.flowIds, layout);
    }
    function findExistingBranchForEntry(nodeKey, side, fromSubmoduleId, flowIds, layout) {
        var existing = findBranchBySig(nodeKey, side, fromSubmoduleId, flowIds);
        if (!existing) {
            existing = findExistingRenderedEdgeBranch(nodeKey, side, flowIds, layout || buildLayout());
        }
        return existing;
    }
    function findExistingBranchesCoveringFlowIds(nodeKey, side, fromSubmoduleId, flowIds) {
        var normalizedFlowIds = normalizeFlowIdList(flowIds);
        var normalizedFlowIdMap = {};
        normalizedFlowIds.forEach(function (flowId) {
            normalizedFlowIdMap[normalizeFlowIdKey(flowId)] = true;
        });
        return state.branches.filter(function (branch) {
            if (parentKeyOf(branch) !== nodeKey) return false;
            if (branch.side !== side) return false;
            if (branch.fromSubmoduleId !== fromSubmoduleId) return false;
            return branch.flowIds.every(function (fid) {
                var key = normalizeFlowIdKey(fid);
                return key != null && normalizedFlowIdMap[key] === true;
            });
        });
    }
    function canonicalDestinationModuleId(flowIds, side) {
        var representative = getFlow(flowIds[0]);
        if (!representative) return null;
        if (side === "in") return representative.from.module;
        return representative.to.module;
    }

    // Cascade-delete a branch and all its descendants.
    function removeBranchCascade(branchId) {
        var toRemove = {};
        toRemove[branchId] = true;
        var changed = true;
        while (changed) {
            changed = false;
            state.branches.forEach(function (branch) {
                if (toRemove[branch.id]) return;
                if (branch.parentBranchId != null && toRemove[branch.parentBranchId]) {
                    toRemove[branch.id] = true;
                    changed = true;
                    return;
                }
                if (branch.mergedIntoBranchId != null && toRemove[branch.mergedIntoBranchId]) {
                    toRemove[branch.id] = true;
                    changed = true;
                }
            });
        }
        state.branches = state.branches.filter(function (branch) {
            return !toRemove[branch.id];
        });
        Object.keys(toRemove).forEach(function (id) {
            delete state.columnState[nodeKeyForBranch(id)];
        });
    }

    function createBranch(parentKey, side, fromSubmoduleId, flowIds) {
        var normalizedFlowIds = normalizeFlowIdList(flowIds);
        var representative = getFlow(normalizedFlowIds[0]);
        if (!representative) return null;
        var destModuleId = (side === "out")
            ? representative.to.module
            : representative.from.module;
        var parentBranchId = (parentKey === targetKey())
            ? null
            : parseInt(parentKey.slice(1), 10);
        var branchId = state.nextBranchId++;
        var branch = {
            id: branchId,
            parentBranchId: parentBranchId,
            side: side,
            fromSubmoduleId: fromSubmoduleId,
            flowIds: normalizedFlowIds.slice(),
            destModuleId: destModuleId,
            sortKey: branchId,
        };
        state.branches.push(branch);

        var parentState = getColState(parentKey, parentKey === targetKey());
        delete parentState.hiddenSubmoduleIds[fromSubmoduleId];

        var childState = getColState(nodeKeyForBranch(branch.id));
        normalizedFlowIds.forEach(function (fid) {
            var f = getFlow(fid);
            if (!f) return;
            var childSubId = (side === "out") ? f.to.submodule : f.from.submodule;
            delete childState.hiddenSubmoduleIds[childSubId];
        });
        return branch;
    }
    function groupedEntryBranchIds(entry) {
        var ids = [];
        if (!entry || !entry.destinationGroups) return ids;
        entry.destinationGroups.forEach(function (group) {
            (group.branchIds || []).forEach(function (branchId) {
                if (ids.indexOf(branchId) === -1) ids.push(branchId);
            });
            if (group.branchId != null && ids.indexOf(group.branchId) === -1) ids.push(group.branchId);
        });
        return ids;
    }
    function groupedEntryCoveredFlowIds(entry) {
        var ids = [];
        if (!entry || !entry.destinationGroups) return ids;
        entry.destinationGroups.forEach(function (group) {
            (group.coveredFlowIds || []).forEach(function (fid) {
                if (ids.indexOf(fid) === -1) ids.push(fid);
            });
        });
        return ids;
    }

    // Toggle a flow group:
    //   parentKey: nodeKey of the source node
    //   side:      "in" | "out"
    //   fromSubmoduleId: the submodule on the source node
    //   flowIds:   the picked group
    // If a matching branch exists, remove it (and its descendants).
    // Otherwise, create a new branch from that node.
    function togglePick(parentKey, side, fromSubmoduleId, flowIds, branchId) {
        var normalizedFlowIds = normalizeFlowIdList(flowIds);
        var existing = branchId != null
            ? findBranchById(branchId)
            : findExistingBranchForEntry(parentKey, side, fromSubmoduleId, normalizedFlowIds, buildLayout());
        if (existing) {
            removeBranchPreservingMerged(existing.id);
            markPathDirty();
            render();
            return;
        }
        createBranch(parentKey, side, fromSubmoduleId, normalizedFlowIds);
        markPathDirty();
        render();
    }

    function openGroupedEntry(entry) {
        if (!entry) return;
        var branchIds = groupedEntryBranchIds(entry);
        if (entry.isPicked && entry.branchId == null && branchIds.length > 1) {
            branchIds.forEach(function (branchId) {
                removeBranchPreservingMerged(branchId);
            });
            markPathDirty();
            render();
            return;
        }
        if (entry.isPartial) {
            var coveredFlowIds = groupedEntryCoveredFlowIds(entry);
            var missingFlowIds = entry.flowIds.filter(function (fid) {
                return coveredFlowIds.indexOf(fid) === -1;
            });
            if (missingFlowIds.length) {
                createBranch(entry.nodeKey, entry.side, entry.fromSubmoduleId, missingFlowIds);
                markPathDirty();
                render();
                return;
            }
        }
        togglePick(entry.nodeKey, entry.side, entry.fromSubmoduleId, entry.flowIds, entry.branchId);
    }

    // ---------- Rendering ----------
    var diagramEl = document.getElementById("diagram");
    var framePanelEl = document.getElementById("frame-panel");
    var framePanelTitleEl = document.getElementById("frame-panel-title");
    var framePanelEmptyEl = document.getElementById("frame-panel-empty");
    var framePanelIframeEl = document.getElementById("frame-panel-iframe");
    var framePanelCloseEl = document.getElementById("frame-panel-close");
    var activeLines = [];
    var lineDrawToken = 0;
    var lineDrawRafId = null;
    var gapRenderToken = 0;
    var moduleRenderToken = 0;
    var moduleRenderRafId = null;
    var virtualColumnRenderRafId = null;
    var virtualColumnRenderState = {
        active: false,
        minOff: 0,
        maxOff: 0,
        startOff: 0,
        endOff: 0,
        moduleWidth: 240,
        gapWidth: 220,
        paddingX: 40,
        margin: 420,
    };
    var virtualRowRenderRafId = null;
    var virtualRowRenderState = {
        active: false,
        maxRow: 1,
        startRow: 0,
        endRow: 0,
        rowHeight: 220,
        rowGap: 28,
        paddingY: 40,
        margin: 340,
    };
    var virtualPillRenderRafId = null;
    var virtualPillRenderState = {
        active: false,
        entries: [],
    };
    var virtualPillMetricsByGap = Object.create(null);
    var virtualPillHeightCache = Object.create(null);
    var virtualPillMeasureHostEl = null;
    var virtualPillMeasureGapEl = null;
    var virtualPillMeasurePillEl = null;
    var virtualPillMeasureLabelEl = null;
    var virtualPillMetricsRefreshRafId = null;
    var currentRenderGapWidth = 220;
    var retainedFlowPillFocusIntent = null;
    var diagramBackgroundPanState = null;
    var boundDiagramPanEl = null;
    var sidebarTargetsRenderToken = 0;
    var sidebarTargetsRenderRafId = null;
    var sidebarSavedPathsRenderToken = 0;
    var sidebarSavedPathsRenderRafId = null;
    var sidebarTargetsVirtualState = null;
    var sidebarSavedPathsVirtualState = null;

    function virtualGapWidth() {
        if (window.innerWidth <= 420) return 110;
        if (window.innerWidth <= 480) return 116;
        if (window.innerWidth <= 640) return 122;
        if (window.innerWidth <= 900) return 150;
        return 220;
    }
    function shouldVirtualizeColumns(layout) {
        if (!layout) return false;
        var viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
        var threshold = 19;
        if (viewportWidth <= 420) threshold = 11;
        else if (viewportWidth <= 640) threshold = 13;
        else if (viewportWidth <= 900) threshold = 16;
        return layout.totalGridCols >= threshold;
    }
    function virtualizedGridTemplateColumns(layout, moduleWidth, gapWidth) {
        var cols = [];
        for (var off = layout.minOff; off <= layout.maxOff; off++) {
            cols.push(moduleWidth + "px");
            if (off < layout.maxOff) cols.push(gapWidth + "px");
        }
        return cols.join(" ");
    }
    function visibleOffsetRange(minOff, maxOff, moduleWidth, gapWidth, paddingX, margin) {
        if (!diagramEl) {
            return { startOff: minOff, endOff: maxOff };
        }
        var viewportLeft = Math.max(0, diagramEl.scrollLeft - paddingX - margin);
        var viewportRight = Math.max(viewportLeft, diagramEl.scrollLeft + diagramEl.clientWidth - paddingX + margin);
        var stride = moduleWidth + gapWidth;
        var maxIndex = Math.max(0, maxOff - minOff);
        var startIndex = Math.floor(viewportLeft / stride);
        var endIndex = Math.ceil(viewportRight / stride);
        if (!isFinite(startIndex)) startIndex = 0;
        if (!isFinite(endIndex)) endIndex = maxIndex;
        if (startIndex < 0) startIndex = 0;
        if (endIndex > maxIndex) endIndex = maxIndex;
        if (endIndex < startIndex) endIndex = startIndex;
        return {
            startOff: minOff + startIndex,
            endOff: minOff + endIndex,
        };
    }
    function scheduleVirtualizedColumnRender() {
        if (!virtualColumnRenderState.active || !diagramEl || !diagramEl.isConnected) return;
        if (virtualColumnRenderRafId != null) return;
        virtualColumnRenderRafId = requestAnimationFrame(function () {
            virtualColumnRenderRafId = null;
            if (!virtualColumnRenderState.active || !diagramEl || !diagramEl.isConnected) return;
            var nextRange = visibleOffsetRange(
                virtualColumnRenderState.minOff,
                virtualColumnRenderState.maxOff,
                virtualColumnRenderState.moduleWidth,
                virtualColumnRenderState.gapWidth,
                virtualColumnRenderState.paddingX,
                virtualColumnRenderState.margin
            );
            if (nextRange.startOff === virtualColumnRenderState.startOff
                && nextRange.endOff === virtualColumnRenderState.endOff) {
                return;
            }
            render();
        });
    }
    function shouldVirtualizeRows(layout) {
        if (!layout) return false;
        var viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
        var threshold = 160;
        if (viewportWidth <= 420) threshold = 120;
        else if (viewportWidth <= 640) threshold = 128;
        else if (viewportWidth <= 900) threshold = 142;
        return layout.maxRow >= threshold;
    }
    function virtualizedGridTemplateRows(layout, rowHeight) {
        return "repeat(" + layout.maxRow + ", " + rowHeight + "px)";
    }
    function visibleRowRange(maxRow, rowHeight, rowGap, paddingY, margin) {
        if (!diagramEl) {
            return { startRow: 0, endRow: Math.max(0, maxRow - 1) };
        }
        var viewportTop = Math.max(0, diagramEl.scrollTop - paddingY - margin);
        var viewportBottom = Math.max(viewportTop, diagramEl.scrollTop + diagramEl.clientHeight - paddingY + margin);
        var stride = rowHeight + rowGap;
        var maxIndex = Math.max(0, maxRow - 1);
        var startIndex = Math.floor(viewportTop / stride);
        var endIndex = Math.ceil(viewportBottom / stride);
        if (!isFinite(startIndex)) startIndex = 0;
        if (!isFinite(endIndex)) endIndex = maxIndex;
        if (startIndex < 0) startIndex = 0;
        if (endIndex > maxIndex) endIndex = maxIndex;
        if (endIndex < startIndex) endIndex = startIndex;
        return {
            startRow: startIndex,
            endRow: endIndex,
        };
    }
    function scheduleVirtualizedRowRender() {
        if (!virtualRowRenderState.active || !diagramEl || !diagramEl.isConnected) return;
        if (virtualRowRenderRafId != null) return;
        virtualRowRenderRafId = requestAnimationFrame(function () {
            virtualRowRenderRafId = null;
            if (!virtualRowRenderState.active || !diagramEl || !diagramEl.isConnected) return;
            var nextRange = visibleRowRange(
                virtualRowRenderState.maxRow,
                virtualRowRenderState.rowHeight,
                virtualRowRenderState.rowGap,
                virtualRowRenderState.paddingY,
                virtualRowRenderState.margin
            );
            if (nextRange.startRow === virtualRowRenderState.startRow
                && nextRange.endRow === virtualRowRenderState.endRow) {
                return;
            }
            render();
        });
    }
    function shouldVirtualizePills(pillCount) {
        var viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
        var threshold = 500;
        if (viewportWidth <= 420) threshold = 320;
        else if (viewportWidth <= 640) threshold = 340;
        else if (viewportWidth <= 900) threshold = 380;
        return pillCount >= threshold;
    }
    function lowerBound(values, target) {
        var low = 0;
        var high = values.length;
        while (low < high) {
            var mid = (low + high) >> 1;
            if (values[mid] < target) low = mid + 1;
            else high = mid;
        }
        return low;
    }
    function estimateDenseGapWidth() {
        var baseWidth = virtualGapWidth();
        var narrowPenalty = window.innerWidth <= 900 ? 18 : 12;
        return Math.max(92, baseWidth - narrowPenalty);
    }
    function virtualPillWidthBucket(gapWidth) {
        var normalized = Number.isFinite(gapWidth) ? gapWidth : estimateDenseGapWidth();
        return Math.max(80, Math.round(normalized / 4) * 4);
    }
    function estimatedPillLabel(entry) {
        if (!entry) return "";
        if (entry.flowIds && entry.flowIds.length > 1) {
            return String(entry.type || "") + " (" + entry.flowIds.length + ")";
        }
        return String(entry.type || "");
    }
    function virtualPillCacheKey(entryKey, label, isDense, gapWidth) {
        var denseKey = isDense ? "dense" : "regular";
        return denseKey + "|" + virtualPillWidthBucket(gapWidth) + "|" + String(entryKey || "") + "|" + String(label || "");
    }
    function getCachedVirtualPillHeight(entryKey, label, isDense, gapWidth) {
        return virtualPillHeightCache[virtualPillCacheKey(entryKey, label, isDense, gapWidth)] || null;
    }
    function setCachedVirtualPillHeight(entryKey, label, isDense, gapWidth, height) {
        if (!entryKey) return false;
        var nextHeight = Math.max(18, Math.ceil(Number(height) || 0));
        if (!nextHeight) return false;
        var key = virtualPillCacheKey(entryKey, label, isDense, gapWidth);
        var prev = virtualPillHeightCache[key];
        if (prev != null && Math.abs(prev - nextHeight) < 1) return false;
        virtualPillHeightCache[key] = nextHeight;
        return true;
    }
    function estimateVirtualPillHeight(entry, isDense, gapWidth) {
        if (!isDense) return 24;
        var label = estimatedPillLabel(entry);
        var contentWidth = Math.max(76, gapWidth - 22);
        var charsPerLine = Math.max(10, Math.floor(contentWidth / 6.2));
        var lineCount = Math.max(1, Math.ceil(Math.max(1, label.length) / charsPerLine));
        if (lineCount > 6) lineCount = 6;
        var bucketHeights = [22, 34, 46, 58, 70, 82];
        return bucketHeights[lineCount - 1];
    }
    function ensureVirtualPillMeasureElements() {
        if (virtualPillMeasureHostEl && virtualPillMeasureHostEl.isConnected) return;
        virtualPillMeasureHostEl = document.createElement("div");
        virtualPillMeasureHostEl.setAttribute("aria-hidden", "true");
        virtualPillMeasureHostEl.style.position = "absolute";
        virtualPillMeasureHostEl.style.left = "-10000px";
        virtualPillMeasureHostEl.style.top = "0";
        virtualPillMeasureHostEl.style.visibility = "hidden";
        virtualPillMeasureHostEl.style.pointerEvents = "none";
        virtualPillMeasureHostEl.style.zIndex = "-1";
        virtualPillMeasureGapEl = document.createElement("div");
        virtualPillMeasureGapEl.className = "gap-column is-dense";
        virtualPillMeasureGapEl.style.padding = "0";
        virtualPillMeasureGapEl.style.margin = "0";
        virtualPillMeasureGapEl.style.minWidth = "0";
        virtualPillMeasureGapEl.style.maxWidth = "none";
        virtualPillMeasureGapEl.style.width = "120px";
        virtualPillMeasurePillEl = document.createElement("div");
        virtualPillMeasurePillEl.className = "flow-pill";
        virtualPillMeasurePillEl.style.margin = "0";
        virtualPillMeasurePillEl.style.width = "100%";
        virtualPillMeasurePillEl.style.boxSizing = "border-box";
        virtualPillMeasureLabelEl = document.createElement("span");
        virtualPillMeasureLabelEl.className = "flow-pill-label";
        virtualPillMeasurePillEl.appendChild(virtualPillMeasureLabelEl);
        virtualPillMeasureGapEl.appendChild(virtualPillMeasurePillEl);
        virtualPillMeasureHostEl.appendChild(virtualPillMeasureGapEl);
        document.body.appendChild(virtualPillMeasureHostEl);
    }
    function measureVirtualPillHeight(label, isDense, gapWidth) {
        if (!isDense) return 24;
        ensureVirtualPillMeasureElements();
        if (!virtualPillMeasureGapEl || !virtualPillMeasurePillEl || !virtualPillMeasureLabelEl) return null;
        var widthBucket = virtualPillWidthBucket(gapWidth);
        virtualPillMeasureGapEl.style.width = widthBucket + "px";
        virtualPillMeasureGapEl.style.minWidth = widthBucket + "px";
        virtualPillMeasureGapEl.style.maxWidth = widthBucket + "px";
        virtualPillMeasureGapEl.className = isDense ? "gap-column is-dense" : "gap-column";
        virtualPillMeasureLabelEl.textContent = label || "Flow";
        return Math.max(18, Math.ceil(virtualPillMeasurePillEl.getBoundingClientRect().height));
    }
    function buildVirtualPillMetrics(entries, isDense, gapWidth) {
        var count = entries.length;
        var offsets = [0];
        var totalHeight = 0;
        var effectiveGapWidth = Number.isFinite(gapWidth) ? gapWidth : estimateDenseGapWidth();
        var measuredCount = 0;
        var maxMeasuredPerPass = isDense ? 64 : 0;
        for (var i = 0; i < count; i++) {
            var entry = entries[i];
            var entryKey = entry.groupKey || messageEntryKey(entry);
            var label = estimatedPillLabel(entry);
            var nextHeight = getCachedVirtualPillHeight(entryKey, label, isDense, effectiveGapWidth);
            if (nextHeight == null) {
                if (measuredCount < maxMeasuredPerPass) {
                    nextHeight = measureVirtualPillHeight(label, isDense, effectiveGapWidth);
                    if (nextHeight != null) {
                        setCachedVirtualPillHeight(entryKey, label, isDense, effectiveGapWidth, nextHeight);
                        measuredCount += 1;
                    }
                }
                if (nextHeight == null) {
                    nextHeight = estimateVirtualPillHeight(entry, isDense, effectiveGapWidth);
                }
            }
            totalHeight += nextHeight;
            offsets.push(totalHeight);
        }
        return {
            count: count,
            offsets: offsets,
            totalHeight: totalHeight,
            averageStride: count > 0 ? Math.max(20, Math.round(totalHeight / count)) : 24,
            gapWidth: virtualPillWidthBucket(effectiveGapWidth),
            isDense: !!isDense,
        };
    }
    function visiblePillRange(count, pillStride, margin, metrics) {
        if (!count || count < 1) return { startIndex: 0, endIndex: 0 };
        if (!diagramEl) return { startIndex: 0, endIndex: count };
        var viewportTop = Math.max(0, diagramEl.scrollTop - margin);
        var viewportBottom = Math.max(viewportTop, diagramEl.scrollTop + diagramEl.clientHeight + margin);
        if (metrics && Array.isArray(metrics.offsets) && metrics.offsets.length === count + 1) {
            var startOffsetIndex = lowerBound(metrics.offsets, viewportTop);
            var endOffsetIndex = lowerBound(metrics.offsets, viewportBottom);
            var start = Math.max(0, startOffsetIndex - 1);
            var end = Math.min(count, endOffsetIndex + 1);
            if (end <= start) end = Math.min(count, start + 1);
            return {
                startIndex: start,
                endIndex: end,
            };
        }
        var startIndex = Math.floor(viewportTop / pillStride);
        var endIndex = Math.ceil(viewportBottom / pillStride);
        if (!isFinite(startIndex)) startIndex = 0;
        if (!isFinite(endIndex)) endIndex = count;
        if (startIndex < 0) startIndex = 0;
        if (endIndex > count) endIndex = count;
        if (endIndex <= startIndex) endIndex = Math.min(count, startIndex + 1);
        return {
            startIndex: startIndex,
            endIndex: endIndex,
        };
    }
    function scheduleVirtualizedPillRender() {
        if (!virtualPillRenderState.active || !diagramEl || !diagramEl.isConnected) return;
        if (virtualPillRenderRafId != null) return;
        virtualPillRenderRafId = requestAnimationFrame(function () {
            virtualPillRenderRafId = null;
            if (!virtualPillRenderState.active || !diagramEl || !diagramEl.isConnected) return;
            var nextEntries = buildVirtualPillRenderEntries();
            if (sameVirtualPillEntries(nextEntries, virtualPillRenderState.entries)) {
                return;
            }
            render();
        });
    }
    function scheduleVirtualPillMetricsRefresh() {
        if (!virtualPillRenderState.active || !diagramEl || !diagramEl.isConnected) return;
        if (virtualPillMetricsRefreshRafId != null) return;
        virtualPillMetricsRefreshRafId = requestAnimationFrame(function () {
            virtualPillMetricsRefreshRafId = null;
            if (!virtualPillRenderState.active || !diagramEl || !diagramEl.isConnected) return;
            var updated = false;
            var gapEls = diagramEl.querySelectorAll('.gap-column[data-pill-virtualized="1"]');
            gapEls.forEach(function (gapEl) {
                var gapKey = String(gapEl.getAttribute("data-gap-off") || "");
                if (!gapKey) return;
                var isDense = gapEl.classList.contains("is-dense");
                var gapWidth = gapEl.getBoundingClientRect ? gapEl.getBoundingClientRect().width : currentRenderGapWidth;
                var pillEls = gapEl.querySelectorAll('.flow-pill[data-entry-key]');
                pillEls.forEach(function (pillEl) {
                    var entryKey = pillEl.getAttribute("data-entry-key") || "";
                    if (!entryKey) return;
                    var labelEl = pillEl.querySelector(".flow-pill-label");
                    var label = labelEl ? labelEl.textContent || "" : "";
                    var measuredHeight = pillEl.getBoundingClientRect ? pillEl.getBoundingClientRect().height : 0;
                    if (setCachedVirtualPillHeight(entryKey, label, isDense, gapWidth, measuredHeight)) {
                        updated = true;
                    }
                });
                if (updated && virtualPillMetricsByGap[gapKey]) {
                    var cachedMetrics = virtualPillMetricsByGap[gapKey];
                    cachedMetrics.gapWidth = virtualPillWidthBucket(gapWidth);
                }
            });
            if (updated) render();
        });
    }
    function buildVirtualPillRenderEntries() {
        var entries = [];
        Object.keys(virtualPillMetricsByGap).sort(function (a, b) {
            return Number(a) - Number(b);
        }).forEach(function (gapKey) {
            var metrics = virtualPillMetricsByGap[gapKey];
            if (!metrics || !metrics.count) return;
            var range = visiblePillRange(metrics.count, metrics.averageStride || 24, 420, metrics);
            entries.push({
                key: gapKey,
                count: metrics.count,
                startIndex: range.startIndex,
                endIndex: range.endIndex,
            });
        });
        return entries;
    }
    function sameVirtualPillEntries(a, b) {
        if (!Array.isArray(a) || !Array.isArray(b)) return false;
        if (a.length !== b.length) return false;
        for (var i = 0; i < a.length; i++) {
            if (a[i].key !== b[i].key
                || a[i].count !== b[i].count
                || a[i].startIndex !== b[i].startIndex
                || a[i].endIndex !== b[i].endIndex) {
                return false;
            }
        }
        return true;
    }
    function captureFlowPillFocusIntent() {
        if (!diagramEl) return null;
        var active = document.activeElement;
        if (!active || !active.classList || !active.classList.contains("flow-pill")) return null;
        if (!diagramEl.contains(active)) return null;
        return {
            entryKey: active.getAttribute("data-entry-key") || "",
            nodeKey: active.getAttribute("data-node-key") || "",
            side: active.getAttribute("data-side") || "",
        };
    }
    function isDiagramViewportVisibleElement(element) {
        if (!diagramEl || !element || !element.getBoundingClientRect) return false;
        var diagramRect = diagramEl.getBoundingClientRect();
        var rect = element.getBoundingClientRect();
        return rect.right > diagramRect.left
            && rect.left < diagramRect.right
            && rect.bottom > diagramRect.top
            && rect.top < diagramRect.bottom;
    }
    function restoreFlowPillFocus(focusIntent) {
        if (!focusIntent || !diagramEl) return false;
        var active = document.activeElement;
        if (active && active.classList && active.classList.contains("flow-pill") && diagramEl.contains(active)) {
            return true;
        }
        var focusTarget = null;
        if (focusIntent.entryKey) {
            focusTarget = diagramEl.querySelector('.flow-pill[data-entry-key="' + cssEscape(focusIntent.entryKey) + '"]');
        }
        if (!focusTarget && focusIntent.nodeKey && focusIntent.side) {
            var sameSide = diagramEl.querySelectorAll(
                '.flow-pill[data-node-key="' + cssEscape(focusIntent.nodeKey)
                + '"][data-side="' + cssEscape(focusIntent.side) + '"]'
            );
            focusTarget = Array.prototype.find.call(sameSide, function (pill) {
                return isDiagramViewportVisibleElement(pill);
            }) || sameSide[0] || null;
        }
        if (!focusTarget) {
            var allPills = diagramEl.querySelectorAll(".flow-pill");
            focusTarget = Array.prototype.find.call(allPills, function (pill) {
                return isDiagramViewportVisibleElement(pill);
            }) || allPills[0] || null;
        }
        if (focusTarget && focusTarget.focus) {
            focusTarget.focus({ preventScroll: true });
            return document.activeElement === focusTarget;
        }
        return false;
    }
    function shouldUseRetainedFlowPillFocusIntent() {
        if (!retainedFlowPillFocusIntent) return false;
        var active = document.activeElement;
        if (!active || active === document.body || active === document.documentElement) return true;
        if (!diagramEl) return false;
        return diagramEl.contains(active);
    }

    function diagramBackgroundPanElement(target) {
        if (!target) return null;
        if (target.nodeType === 1) return target;
        return target.parentElement || null;
    }
    function isDiagramBackgroundPanTarget(target) {
        var element = diagramBackgroundPanElement(target);
        if (!diagramEl || !element) return false;
        if (element !== diagramEl && !diagramEl.contains(element)) return false;
        if (!element.closest) return true;
        return !element.closest(".module-header, .submodule, .flow-pill, .context-menu, .frame-panel, button, input, select, textarea, iframe, a, label");
    }
    function beginDiagramBackgroundPan(ev) {
        var pointerType = ev.pointerType || "mouse";
        if (!isDiagramBackgroundPanTarget(ev.target)) return false;
        if (pointerType === "mouse" && ev.button !== 0) return false;
        diagramBackgroundPanState = {
            pointerId: ev.pointerId,
            pointerType: pointerType,
            startClientX: ev.clientX,
            startClientY: ev.clientY,
            startScrollLeft: diagramEl.scrollLeft,
            startScrollTop: diagramEl.scrollTop,
            isActive: pointerType !== "touch",
        };
        if (diagramBackgroundPanState.isActive) {
            diagramEl.classList.add("is-panning");
        }
        if (diagramEl.setPointerCapture && ev.pointerId != null) {
            try {
                diagramEl.setPointerCapture(ev.pointerId);
            } catch (err) {
                // Ignore browsers that reject capture for synthetic events.
            }
        }
        if (diagramBackgroundPanState.isActive && ev.preventDefault) ev.preventDefault();
        return true;
    }
    function moveDiagramBackgroundPan(ev) {
        if (!diagramBackgroundPanState || !diagramEl) return false;
        if (diagramBackgroundPanState.pointerId != null && ev.pointerId != null && ev.pointerId !== diagramBackgroundPanState.pointerId) {
            return false;
        }
        if (!diagramBackgroundPanState.isActive && diagramBackgroundPanState.pointerType === "touch") {
            if (Math.abs(ev.clientX - diagramBackgroundPanState.startClientX) < 6
                && Math.abs(ev.clientY - diagramBackgroundPanState.startClientY) < 6) {
                return false;
            }
            diagramBackgroundPanState.isActive = true;
            diagramEl.classList.add("is-panning");
        }
        if (diagramBackgroundPanState.pointerType === "mouse" && (ev.buttons & 1) !== 1) {
            endDiagramBackgroundPan(ev);
            return false;
        }
        if (!diagramBackgroundPanState.isActive) return false;
        diagramEl.scrollLeft = diagramBackgroundPanState.startScrollLeft - (ev.clientX - diagramBackgroundPanState.startClientX);
        diagramEl.scrollTop = diagramBackgroundPanState.startScrollTop - (ev.clientY - diagramBackgroundPanState.startClientY);
        if (ev.preventDefault) ev.preventDefault();
        return true;
    }
    function endDiagramBackgroundPan(ev) {
        if (!diagramBackgroundPanState || !diagramEl) return false;
        if (ev && diagramBackgroundPanState.pointerId != null && ev.pointerId != null && ev.pointerId !== diagramBackgroundPanState.pointerId) {
            return false;
        }
        var pointerId = diagramBackgroundPanState.pointerId;
        diagramBackgroundPanState = null;
        diagramEl.classList.remove("is-panning");
        if (diagramEl.releasePointerCapture && pointerId != null) {
            try {
                diagramEl.releasePointerCapture(pointerId);
            } catch (err) {
                // Ignore browsers that reject release for synthetic events.
            }
        }
        return true;
    }
    function bindDiagramBackgroundPan() {
        if (!diagramEl || boundDiagramPanEl === diagramEl) return;
        if (boundDiagramPanEl) {
            boundDiagramPanEl.removeEventListener("pointerdown", beginDiagramBackgroundPan);
            boundDiagramPanEl.removeEventListener("lostpointercapture", endDiagramBackgroundPan);
        }
        window.removeEventListener("pointermove", moveDiagramBackgroundPan);
        window.removeEventListener("pointerup", endDiagramBackgroundPan, true);
        window.removeEventListener("pointercancel", endDiagramBackgroundPan, true);
        boundDiagramPanEl = diagramEl;
        boundDiagramPanEl.addEventListener("pointerdown", beginDiagramBackgroundPan);
        boundDiagramPanEl.addEventListener("lostpointercapture", endDiagramBackgroundPan);
        window.addEventListener("pointermove", moveDiagramBackgroundPan, { passive: false });
        window.addEventListener("pointerup", endDiagramBackgroundPan, true);
        window.addEventListener("pointercancel", endDiagramBackgroundPan, true);
    }

    function currentLayoutMode() {
        return uiState.layoutMode;
    }
    function syncSidebarTitleUi() {
        var titleEl = document.querySelector(".view-sidebar-title");
        if (!titleEl) return;
        var title = selectedSavedPathName() || "New";
        titleEl.textContent = title + (uiState.isDirty ? " *" : "");
    }
    function syncTopLayoutOffset() {
        var toolbar = document.querySelector(".toolbar");
        var sidebar = document.getElementById("view-sidebar");
        var appShell = document.querySelector(".app-shell");
        var offset = 0;
        var sidebarOffset = 0;
        if (toolbar && currentLayoutMode() === "top" && window.getComputedStyle(toolbar).display !== "none") {
            offset = toolbar.offsetHeight;
        }
        if (sidebar && currentLayoutMode() === "sidebar" && window.getComputedStyle(sidebar).display !== "none") {
            var shellDirection = appShell ? window.getComputedStyle(appShell).flexDirection : "row";
            if (shellDirection === "column") {
                sidebarOffset = sidebar.offsetHeight;
            }
            if (!isFinite(sidebarOffset) || sidebarOffset < 0) sidebarOffset = 0;
        }
        document.documentElement.style.setProperty("--top-layout-toolbar-offset", offset + "px");
        document.documentElement.style.setProperty("--sidebar-layout-offset", sidebarOffset + "px");
    }
    function syncViewportCssVars() {
        if (!document || !document.documentElement) return;
        var docEl = document.documentElement;
        var viewportWidth = window.innerWidth || docEl.clientWidth || 0;
        var viewportHeight = window.innerHeight || docEl.clientHeight || 0;
        var offsetTop = 0;
        var offsetLeft = 0;
        var bottomInset = 0;
        var rightInset = 0;
        var vv = window.visualViewport;
        if (vv) {
            if (typeof vv.width === "number" && vv.width > 0) viewportWidth = vv.width;
            if (typeof vv.height === "number" && vv.height > 0) viewportHeight = vv.height;
            if (typeof vv.offsetTop === "number" && vv.offsetTop > 0) offsetTop = vv.offsetTop;
            if (typeof vv.offsetLeft === "number" && vv.offsetLeft > 0) offsetLeft = vv.offsetLeft;
            if (typeof window.innerHeight === "number") {
                var candidateBottomInset = window.innerHeight - (offsetTop + viewportHeight);
                if (candidateBottomInset > 0) bottomInset = candidateBottomInset;
            }
            if (typeof window.innerWidth === "number") {
                var candidateRightInset = window.innerWidth - (offsetLeft + viewportWidth);
                if (candidateRightInset > 0) rightInset = candidateRightInset;
            }
        }
        docEl.style.setProperty("--app-vh", Math.round(viewportHeight) + "px");
        docEl.style.setProperty("--app-vw", Math.round(viewportWidth) + "px");
        docEl.style.setProperty("--app-viewport-offset-top", Math.round(offsetTop) + "px");
        docEl.style.setProperty("--app-viewport-offset-left", Math.round(offsetLeft) + "px");
        docEl.style.setProperty("--app-viewport-bottom-inset", Math.round(bottomInset) + "px");
        docEl.style.setProperty("--app-viewport-right-inset", Math.round(rightInset) + "px");
    }
    function setDirtyState(isDirty) {
        uiState.isDirty = !!isDirty;
        syncSidebarTitleUi();
    }
    function setImportHydrating(isHydrating) {
        if (!document.body) return;
        document.body.setAttribute("data-import-hydrating", isHydrating ? "true" : "false");
        if (!diagramEl) return;
        diagramEl.setAttribute("aria-busy", isHydrating ? "true" : "false");
        diagramEl.style.pointerEvents = isHydrating ? "none" : "";
    }
    function markPathDirty() {
        if (currentInteractionMode() !== "edit") return;
        setDirtyState(true);
    }

    function populateTargetSelect() {
        var targetSel = document.getElementById("target-select");
        if (!targetSel) return;
        targetSel.innerHTML = "";
        DATA.modules.forEach(function (m) {
            targetSel.appendChild(el("option", { value: m.id }, [m.name]));
        });
        targetSel.value = state.targetModuleId;
    }
    function populateDetailFilterSelect(selectEl) {
        if (!selectEl) return;
        selectEl.innerHTML = "";
        DETAIL_FILTER_OPTIONS.forEach(function (value) {
            selectEl.appendChild(el("option", { value: value }, [detailLevelLabel(value)]));
        });
    }
    function detailFilterSummaryLabel(levels) {
        var selected = normalizeDetailFilterLevels(levels);
        if (!selected.length) return "None";
        if (selected.length === DETAIL_FILTER_OPTIONS.length) {
            return selected.map(detailLevelLabel).join(", ");
        }
        if (selected.length === 1) return detailLevelLabel(selected[0]);
        if (selected.length <= 2) {
            return selected.map(detailLevelLabel).join(", ");
        }
        return selected.length + " selected";
    }
    function renderToolbarDetailFilterPanel(panelEl) {
        var selected = currentDetailFilter();
        renderDetailFilterPanel(panelEl, selected, function () {
            commands.detailFilter(selectedValuesFromDetailFilterPanel(panelEl));
        }, "");
    }
    function renderSidebarDetailFilterPanel(panelEl) {
        var selected = currentDetailFilter();
        renderDetailFilterPanel(panelEl, selected, function () {
            commands.detailFilter(selectedValuesFromDetailFilterPanel(panelEl));
        }, "sidebar-detail-filter-option");
    }
    function renderDetailFilterPanel(panelEl, selected, onSelectionChange, extraClassName) {
        if (!panelEl) return;
        panelEl.innerHTML = "";
        DETAIL_FILTER_OPTIONS.forEach(function (level) {
            panelEl.appendChild(buildDetailFilterOption(level, selected, onSelectionChange, extraClassName));
        });
    }
    function buildDetailFilterOption(level, selected, onSelectionChange, extraClassName) {
        var checked = selected.indexOf(level) !== -1;
        var classes = "detail-filter-option" + (extraClassName ? " " + extraClassName : "") + (checked ? " is-selected" : "");
        var inputEl = el("input", {
            type: "checkbox",
            value: level,
            "aria-label": detailLevelLabel(level),
        }, []);
        inputEl.checked = checked;
        var optionEl = el("label", {
            class: classes,
            style: detailLevelSwatchStyle(level),
        }, [
            inputEl,
            el("span", {
                class: "detail-filter-option-swatch",
                "aria-hidden": "true",
            }, []),
            el("span", { class: "detail-filter-option-copy" }, [
                el("span", { class: "detail-filter-option-title" }, [detailLevelLabel(level)]),
                el("span", { class: "detail-filter-option-hint" }, [detailLevelHint(level)]),
            ]),
        ]);
        inputEl.addEventListener("change", function () {
            optionEl.classList.toggle("is-selected", inputEl.checked);
            onSelectionChange();
        });
        return optionEl;
    }
    function selectedValuesFromDetailFilterPanel(panelEl) {
        if (!panelEl) return currentDetailFilter();
        var checked = Array.prototype.filter.call(panelEl.querySelectorAll('input[type="checkbox"]'), function (inputEl) {
            return inputEl.checked;
        }).map(function (inputEl) {
            return inputEl.value;
        });
        return normalizeDetailFilterLevels(checked);
    }
    function selectedValuesFromToolbarDetailPanel(panelEl) {
        return selectedValuesFromDetailFilterPanel(panelEl);
    }
    function setToolbarDetailFilterPanelOpen(isOpen) {
        var triggerEl = document.getElementById("detail-filter-trigger");
        var panelEl = document.getElementById("detail-filter-panel");
        if (!triggerEl || !panelEl) return;
        panelEl.hidden = !isOpen;
        triggerEl.classList.toggle("is-open", !!isOpen);
        triggerEl.setAttribute("aria-expanded", isOpen ? "true" : "false");
    }
    function toggleToolbarDetailFilterPanel() {
        var panelEl = document.getElementById("detail-filter-panel");
        if (!panelEl) return;
        setToolbarDetailFilterPanelOpen(panelEl.hidden);
    }

    function sidebarListItemElements(listEl) {
        if (!listEl) return [];
        return Array.prototype.slice.call(listEl.querySelectorAll(".sidebar-list-item"));
    }
    function sidebarListTotalCount(listEl) {
        if (!listEl) return 0;
        var attrValue = parseInt(listEl.getAttribute("data-total-count") || "", 10);
        if (isFinite(attrValue) && attrValue > 0) return attrValue;
        return sidebarListItemElements(listEl).length;
    }
    function sidebarListVirtualStride(listEl) {
        if (!listEl) return 44;
        var attrValue = parseFloat(listEl.getAttribute("data-item-stride") || "");
        if (isFinite(attrValue) && attrValue > 0) return attrValue;
        return 44;
    }
    function focusSidebarVirtualListIndex(listEl, targetIndex) {
        if (!listEl) return;
        var totalCount = sidebarListTotalCount(listEl);
        if (!totalCount) return;
        var nextIndex = targetIndex;
        if (nextIndex < 0) nextIndex = 0;
        if (nextIndex >= totalCount) nextIndex = totalCount - 1;
        var selector = '.sidebar-list-item[data-list-index="' + nextIndex + '"]';
        var existing = listEl.querySelector(selector);
        if (existing && existing.focus) {
            existing.focus();
            return;
        }
        var stride = sidebarListVirtualStride(listEl);
        var targetTop = Math.max(0, nextIndex * stride - Math.max(0, Math.floor((listEl.clientHeight - stride) / 2)));
        listEl.setAttribute("data-pending-focus-index", String(nextIndex));
        listEl.scrollTop = targetTop;
        requestAnimationFrame(function () {
            var next = listEl.querySelector(selector);
            if (next && next.focus) next.focus();
        });
    }
    function focusSidebarListItemByStep(itemEl, step) {
        if (!itemEl) return;
        var listEl = itemEl.parentElement;
        if (listEl && listEl.getAttribute("data-virtualized") === "1") {
            var currentIndex = parseInt(itemEl.getAttribute("data-list-index") || "", 10);
            if (!isFinite(currentIndex)) return;
            focusSidebarVirtualListIndex(listEl, currentIndex + step);
            return;
        }
        var items = sidebarListItemElements(listEl);
        if (!items.length) return;
        var currentIndex = items.indexOf(itemEl);
        if (currentIndex < 0) return;
        var nextIndex = currentIndex + step;
        if (nextIndex < 0) nextIndex = 0;
        if (nextIndex >= items.length) nextIndex = items.length - 1;
        if (items[nextIndex] && items[nextIndex].focus) items[nextIndex].focus();
    }
    function focusSidebarListItemBoundary(itemEl, toEnd) {
        if (!itemEl) return;
        var listEl = itemEl.parentElement;
        if (listEl && listEl.getAttribute("data-virtualized") === "1") {
            focusSidebarVirtualListIndex(listEl, toEnd ? sidebarListTotalCount(listEl) - 1 : 0);
            return;
        }
        var items = sidebarListItemElements(listEl);
        if (!items.length) return;
        var target = toEnd ? items[items.length - 1] : items[0];
        if (target && target.focus) target.focus();
    }
    function onSidebarListItemKeyDown(ev) {
        if (!ev || !ev.currentTarget) return;
        if (ev.key === "ArrowDown") {
            ev.preventDefault();
            focusSidebarListItemByStep(ev.currentTarget, 1);
            return;
        }
        if (ev.key === "ArrowUp") {
            ev.preventDefault();
            focusSidebarListItemByStep(ev.currentTarget, -1);
            return;
        }
        if (ev.key === "Home") {
            ev.preventDefault();
            focusSidebarListItemBoundary(ev.currentTarget, false);
            return;
        }
        if (ev.key === "End") {
            ev.preventDefault();
            focusSidebarListItemBoundary(ev.currentTarget, true);
        }
    }

    function disposeSidebarVirtualState(state) {
        if (!state) return null;
        if (state.rafId != null) {
            cancelAnimationFrame(state.rafId);
            state.rafId = null;
        }
        if (state.listEl && state.onScroll) {
            state.listEl.removeEventListener("scroll", state.onScroll);
        }
        return null;
    }
    function renderVirtualizedSidebarList(listEl, entries, renderEntry, overscan) {
        if (!listEl) return null;
        var sampleItem = renderEntry(entries[0], 0);
        sampleItem.style.visibility = "hidden";
        sampleItem.style.pointerEvents = "none";
        sampleItem.setAttribute("tabindex", "-1");
        listEl.appendChild(sampleItem);
        var measuredItemHeight = Math.max(30, Math.ceil(sampleItem.getBoundingClientRect().height || sampleItem.offsetHeight || 34));
        var listStyle = window.getComputedStyle(listEl);
        var gap = parseFloat(listStyle.getPropertyValue("--sidebar-list-gap") || "6");
        if (!isFinite(gap) || gap < 0) gap = 6;
        var stride = measuredItemHeight + gap;
        listEl.innerHTML = "";
        listEl.setAttribute("data-chunked", "1");
        listEl.setAttribute("data-virtualized", "1");
        listEl.setAttribute("data-total-count", String(entries.length));
        listEl.setAttribute("data-item-stride", String(stride));

        var state = {
            listEl: listEl,
            rafId: null,
            onScroll: null,
        };
        function renderViewport() {
            state.rafId = null;
            if (!listEl.isConnected) return;
            var activeEl = document.activeElement;
            var focusedIndex = null;
            if (activeEl
                && activeEl.classList
                && activeEl.classList.contains("sidebar-list-item")
                && activeEl.parentElement === listEl) {
                var parsedFocusedIndex = parseInt(activeEl.getAttribute("data-list-index") || "", 10);
                if (isFinite(parsedFocusedIndex) && parsedFocusedIndex >= 0) focusedIndex = parsedFocusedIndex;
            }
            var viewportHeight = Math.max(160, listEl.clientHeight || 0);
            var extra = typeof overscan === "number" ? overscan : 8;
            var startIndex = Math.floor(listEl.scrollTop / stride) - extra;
            if (startIndex < 0) startIndex = 0;
            var visibleCount = Math.ceil(viewportHeight / stride) + extra * 2;
            if (!isFinite(visibleCount) || visibleCount < 1) visibleCount = 1;
            var maxStartIndex = Math.max(0, entries.length - visibleCount);
            var pendingFocusIndex = parseInt(listEl.getAttribute("data-pending-focus-index") || "", 10);
            if (isFinite(pendingFocusIndex) && pendingFocusIndex >= 0 && pendingFocusIndex < entries.length) {
                startIndex = Math.max(0, Math.min(maxStartIndex, pendingFocusIndex - Math.floor(visibleCount / 2)));
                focusedIndex = pendingFocusIndex;
            }
            var atBottom = listEl.scrollTop > 0
                && listEl.scrollHeight > listEl.clientHeight
                && listEl.scrollTop + listEl.clientHeight >= listEl.scrollHeight - 2;
            if (atBottom) startIndex = maxStartIndex;
            else if (startIndex > maxStartIndex) startIndex = maxStartIndex;
            var endIndex = Math.min(entries.length, startIndex + visibleCount);

            var fragment = document.createDocumentFragment();
            if (startIndex > 0) {
                fragment.appendChild(el("div", {
                    class: "sidebar-list-spacer",
                    style: "height:" + Math.max(0, Math.round(startIndex * stride)) + "px;",
                    "aria-hidden": "true",
                }));
            }
            for (var i = startIndex; i < endIndex; i++) {
                fragment.appendChild(renderEntry(entries[i], i));
            }
            if (endIndex < entries.length) {
                fragment.appendChild(el("div", {
                    class: "sidebar-list-spacer",
                    style: "height:" + Math.max(0, Math.round((entries.length - endIndex) * stride)) + "px;",
                    "aria-hidden": "true",
                }));
            }
            listEl.innerHTML = "";
            listEl.appendChild(fragment);
            if (focusedIndex != null) {
                var focusSelector = '.sidebar-list-item[data-list-index="' + focusedIndex + '"]';
                var restoredFocusEl = listEl.querySelector(focusSelector);
                if (restoredFocusEl && restoredFocusEl.focus) restoredFocusEl.focus();
            }
            listEl.removeAttribute("data-pending-focus-index");
        }
        state.onScroll = function () {
            if (state.rafId != null) return;
            state.rafId = requestAnimationFrame(renderViewport);
        };
        listEl.addEventListener("scroll", state.onScroll, { passive: true });
        renderViewport();
        return state;
    }

    function renderSidebarTargets() {
        var list = document.getElementById("sidebar-target-list");
        if (!list) return;
        sidebarTargetsVirtualState = disposeSidebarVirtualState(sidebarTargetsVirtualState);
        sidebarTargetsRenderToken += 1;
        var renderToken = sidebarTargetsRenderToken;
        if (sidebarTargetsRenderRafId != null) {
            cancelAnimationFrame(sidebarTargetsRenderRafId);
            sidebarTargetsRenderRafId = null;
        }
        list.innerHTML = "";
        list.removeAttribute("data-chunked");
        list.removeAttribute("data-virtualized");
        list.removeAttribute("data-total-count");
        list.removeAttribute("data-item-stride");
        var virtualizationThreshold = 180;
        var chunkedThreshold = 90;
        var firstChunkSize = Math.min(52, Math.max(24, Math.ceil(DATA.modules.length * 0.13)));
        var followUpChunkSize = Math.max(40, Math.ceil((DATA.modules.length - firstChunkSize) / 10));
        function appendItem(module, listIndex) {
            list.appendChild(el("button", {
                type: "button",
                class: "sidebar-list-item" + (state.targetModuleId === module.id ? " is-active" : ""),
                "data-module-id": module.id,
                "data-list-index": listIndex,
                "aria-pressed": state.targetModuleId === module.id ? "true" : "false",
                "aria-setsize": DATA.modules.length,
                "aria-posinset": listIndex + 1,
                title: module.name,
                onclick: function () {
                    commands.selectTarget(module.id);
                },
                onkeydown: onSidebarListItemKeyDown,
            }, [module.name]));
        }
        function appendRange(startIndex, size) {
            var endIndex = Math.min(startIndex + size, DATA.modules.length);
            for (var i = startIndex; i < endIndex; i++) {
                appendItem(DATA.modules[i], i);
            }
            return endIndex;
        }
        if (DATA.modules.length >= virtualizationThreshold) {
            sidebarTargetsVirtualState = renderVirtualizedSidebarList(list, DATA.modules, function (module, listIndex) {
                return el("button", {
                    type: "button",
                    class: "sidebar-list-item" + (state.targetModuleId === module.id ? " is-active" : ""),
                    "data-module-id": module.id,
                    "data-list-index": listIndex,
                    "aria-pressed": state.targetModuleId === module.id ? "true" : "false",
                    "aria-setsize": DATA.modules.length,
                    "aria-posinset": listIndex + 1,
                    title: module.name,
                    onclick: function () {
                        commands.selectTarget(module.id);
                    },
                    onkeydown: onSidebarListItemKeyDown,
                }, [module.name]);
            }, 9);
            return;
        }
        if (DATA.modules.length <= chunkedThreshold) {
            appendRange(0, DATA.modules.length);
            return;
        }
        list.setAttribute("data-chunked", "1");
        var nextIndex = appendRange(0, firstChunkSize);
        function appendRemaining() {
            if (renderToken !== sidebarTargetsRenderToken) return;
            if (!list.isConnected) return;
            nextIndex = appendRange(nextIndex, followUpChunkSize);
            if (nextIndex < DATA.modules.length) {
                sidebarTargetsRenderRafId = requestAnimationFrame(appendRemaining);
                return;
            }
            sidebarTargetsRenderRafId = null;
        }
        sidebarTargetsRenderRafId = requestAnimationFrame(appendRemaining);
    }

    function renderSidebarSavedPathsList(names, current) {
        var list = document.getElementById("sidebar-saved-paths-list");
        if (!list) return;
        sidebarSavedPathsVirtualState = disposeSidebarVirtualState(sidebarSavedPathsVirtualState);
        sidebarSavedPathsRenderToken += 1;
        var renderToken = sidebarSavedPathsRenderToken;
        if (sidebarSavedPathsRenderRafId != null) {
            cancelAnimationFrame(sidebarSavedPathsRenderRafId);
            sidebarSavedPathsRenderRafId = null;
        }
        list.innerHTML = "";
        list.removeAttribute("data-chunked");
        list.removeAttribute("data-virtualized");
        list.removeAttribute("data-total-count");
        list.removeAttribute("data-item-stride");
        if (!names.length) {
            list.appendChild(el("div", { class: "sidebar-empty" }, [FLOWJOB_PRODUCT_MODE ? "No displays yet" : "No saved paths yet"]));
            return;
        }
        var virtualizationThreshold = 180;
        var chunkedThreshold = 80;
        var firstChunkSize = Math.min(56, Math.max(20, Math.ceil(names.length * 0.16)));
        var followUpChunkSize = Math.max(36, Math.ceil((names.length - firstChunkSize) / 8));
        function appendItem(name, listIndex) {
            list.appendChild(el("button", {
                type: "button",
                class: "sidebar-list-item" + (name === current ? " is-active" : ""),
                "data-path-name": name,
                "data-list-index": listIndex,
                "aria-pressed": name === current ? "true" : "false",
                "aria-setsize": names.length,
                "aria-posinset": listIndex + 1,
                title: name,
                onclick: function () {
                    commands.loadPath(name);
                },
                onkeydown: onSidebarListItemKeyDown,
            }, [name]));
        }
        function appendRange(startIndex, size) {
            var endIndex = Math.min(startIndex + size, names.length);
            for (var i = startIndex; i < endIndex; i++) {
                appendItem(names[i], i);
            }
            return endIndex;
        }
        if (names.length >= virtualizationThreshold) {
            sidebarSavedPathsVirtualState = renderVirtualizedSidebarList(list, names, function (name, listIndex) {
                return el("button", {
                    type: "button",
                    class: "sidebar-list-item" + (name === current ? " is-active" : ""),
                    "data-path-name": name,
                    "data-list-index": listIndex,
                    "aria-pressed": name === current ? "true" : "false",
                    "aria-setsize": names.length,
                    "aria-posinset": listIndex + 1,
                    title: name,
                    onclick: function () {
                        commands.loadPath(name);
                    },
                    onkeydown: onSidebarListItemKeyDown,
                }, [name]);
            }, 9);
            return;
        }
        if (names.length <= chunkedThreshold) {
            appendRange(0, names.length);
            return;
        }
        list.setAttribute("data-chunked", "1");
        var nextIndex = appendRange(0, firstChunkSize);
        function appendRemaining() {
            if (renderToken !== sidebarSavedPathsRenderToken) return;
            if (!list.isConnected) return;
            nextIndex = appendRange(nextIndex, followUpChunkSize);
            if (nextIndex < names.length) {
                sidebarSavedPathsRenderRafId = requestAnimationFrame(appendRemaining);
                return;
            }
            sidebarSavedPathsRenderRafId = null;
        }
        sidebarSavedPathsRenderRafId = requestAnimationFrame(appendRemaining);
    }

    function syncLayoutModeUi() {
        var sidebar = document.getElementById("view-sidebar");
        var targetToggle = document.getElementById("sidebar-show-target");
        var pathsToggle = document.getElementById("sidebar-show-paths");
        var targetPanel = document.getElementById("sidebar-panel-target");
        var pathsPanel = document.getElementById("sidebar-panel-paths");
        var pathsOnly = isReadMode();
        if (pathsOnly) uiState.sidebarPanel = "paths";
        document.body.setAttribute("data-layout-mode", currentLayoutMode());
        if (sidebar) sidebar.setAttribute("aria-hidden", currentLayoutMode() === "sidebar" ? "false" : "true");
        if (targetToggle) {
            var targetActive = !pathsOnly && uiState.sidebarPanel === "target";
            targetToggle.classList.toggle("is-active", targetActive);
            targetToggle.setAttribute("aria-selected", targetActive ? "true" : "false");
        }
        if (pathsToggle) {
            var pathsActive = pathsOnly || uiState.sidebarPanel === "paths";
            pathsToggle.classList.toggle("is-active", pathsActive);
            pathsToggle.setAttribute("aria-selected", pathsActive ? "true" : "false");
        }
        if (targetPanel) targetPanel.hidden = pathsOnly || uiState.sidebarPanel !== "target";
        if (pathsPanel) pathsPanel.hidden = pathsOnly ? false : uiState.sidebarPanel !== "paths";
        if (currentLayoutMode() === "sidebar" || pathsOnly) setToolbarDetailFilterPanelOpen(false);
        syncTopLayoutOffset();
    }
    function currentInteractionMode() {
        return INTERACTION_MODE_LABELS[uiState.interactionMode] ? uiState.interactionMode : "edit";
    }
    function isReadMode() {
        return currentInteractionMode() === "read";
    }
    function syncInteractionModeUi() {
        var mode = currentInteractionMode();
        var label = INTERACTION_MODE_INDICATOR_LABELS[mode] || INTERACTION_MODE_INDICATOR_LABELS.edit;
        var toolbarModeEl = document.getElementById("toolbar-mode-indicator");
        var sidebarModeEl = document.getElementById("sidebar-mode-indicator");
        document.body.setAttribute("data-edit-mode", mode);
        if (toolbarModeEl) toolbarModeEl.textContent = label;
        if (sidebarModeEl) sidebarModeEl.textContent = label;
    }
    function syncDetailFilterUi() {
        var filter = currentDetailFilter();
        var toolbarTrigger = document.getElementById("detail-filter-trigger");
        var toolbarPanel = document.getElementById("detail-filter-panel");
        var sidebarPanel = document.getElementById("sidebar-detail-filter-panel");
        var sidebarSelect = document.getElementById("sidebar-detail-filter");
        renderToolbarDetailFilterPanel(toolbarPanel);
        renderSidebarDetailFilterPanel(sidebarPanel);
        populateDetailFilterSelect(sidebarSelect);
        if (toolbarTrigger) {
            var summary = detailFilterSummaryLabel(filter);
            toolbarTrigger.textContent = summary;
            toolbarTrigger.setAttribute("title", summary);
        }
        if (toolbarPanel) {
            Array.prototype.forEach.call(toolbarPanel.querySelectorAll('input[type="checkbox"]'), function (inputEl) {
                inputEl.checked = filter.indexOf(inputEl.value) !== -1;
            });
        }
        [sidebarSelect].forEach(function (selectEl) {
            if (!selectEl) return;
            Array.prototype.forEach.call(selectEl.options, function (optionEl) {
                optionEl.selected = filter.indexOf(optionEl.value) !== -1;
            });
        });
    }
    function selectedValuesFromSelect(selectEl) {
        if (!selectEl) return currentDetailFilter();
        var values = Array.prototype.filter.call(selectEl.options, function (optionEl) {
            return optionEl.selected;
        }).map(function (optionEl) {
            return optionEl.value;
        });
        return normalizeDetailFilterLevels(values);
    }
    function setDetailFilter(filter) {
        var normalized = normalizeDetailFilterLevels(filter);
        if (!normalized.length) normalized = DETAIL_FILTER_OPTIONS.slice();
        uiState.detailFilterLevels = normalized;
        syncDetailFilterUi();
        if (uiReady) render();
    }

    function refreshNavigationUi() {
        populateTargetSelect();
        renderSidebarTargets();
        refreshSavedPathsDropdown();
        syncLayoutModeUi();
        syncDetailFilterUi();
        syncInteractionModeUi();
        syncSidebarTitleUi();
    }

    function moduleViewData(moduleId) {
        var mod = getModule(moduleId);
        var url = mod ? normalizeViewUrl(mod.viewUrl) : "";
        if (!url) return null;
        return {
            title: "Module: " + mod.name,
            url: url,
        };
    }
    function submoduleViewData(moduleId, submoduleId) {
        var mod = getModule(moduleId);
        var sub = getSubmodule(moduleId, submoduleId);
        var url = sub ? normalizeViewUrl(sub.viewUrl) : "";
        if (!mod || !sub || !url) return null;
        return {
            title: "Submodule: " + mod.name + " / " + sub.name,
            url: url,
        };
    }
    function flowGroupViewData(flowIds, label) {
        var resolvedUrl = "";
        for (var i = 0; i < flowIds.length; i++) {
            var flow = getFlow(flowIds[i]);
            var nextUrl = flow ? normalizeViewUrl(flow.viewUrl) : "";
            if (!nextUrl) return null;
            if (!resolvedUrl) {
                resolvedUrl = nextUrl;
                continue;
            }
            if (resolvedUrl !== nextUrl) return null;
        }
        if (!resolvedUrl) return null;
        return {
            title: "Flow: " + (label || "Flow"),
            url: resolvedUrl,
        };
    }
    function openViewFromData(view) {
        if (!view) return;
        openFramePanel(view);
    }
    function renderFramePanel() {
        if (!framePanelEl) return;
        var isOpen = !!(frameState && frameState.isOpen && frameState.url);
        framePanelEl.classList.toggle("is-open", isOpen);
        framePanelEl.setAttribute("aria-hidden", isOpen ? "false" : "true");
        if (framePanelTitleEl) {
            framePanelTitleEl.textContent = isOpen ? frameState.title : "No selection";
        }
        if (framePanelEmptyEl) framePanelEmptyEl.hidden = isOpen;
        if (framePanelIframeEl) {
            framePanelIframeEl.hidden = !isOpen;
            framePanelIframeEl.title = isOpen ? frameState.title : "Element view";
            if (isOpen) {
                var viewDocument = embeddedViewDocument(frameState.url);
                if (viewDocument) {
                    framePanelIframeEl.removeAttribute("src");
                    if (framePanelIframeEl.srcdoc !== viewDocument) framePanelIframeEl.srcdoc = viewDocument;
                } else if (framePanelIframeEl.getAttribute("src") !== frameState.url) {
                    framePanelIframeEl.removeAttribute("srcdoc");
                    framePanelIframeEl.setAttribute("src", frameState.url);
                }
            } else {
                framePanelIframeEl.removeAttribute("src");
                framePanelIframeEl.removeAttribute("srcdoc");
            }
        }
    }
    function openFramePanel(view) {
        if (!view || !view.url) return;
        frameState = {
            isOpen: true,
            title: view.title || "View",
            url: view.url,
        };
        renderFramePanel();
    }
    function closeFramePanel() {
        frameState = {
            isOpen: false,
            title: "No selection",
            url: "",
        };
        renderFramePanel();
    }
    if (framePanelCloseEl) {
        framePanelCloseEl.addEventListener("click", function () {
            closeFramePanel();
        });
    }

    // ---------- Module re-ordering ----------
    // Returns the list of branches in the same visual column as `branchId`,
    // sorted by their current display order (by sortKey).
    function siblingBranchesInColumn(branchId) {
        var layout = buildLayout();
        var node = layout.nodes[nodeKeyForBranch(branchId)];
        if (!node) return [];
        var off = node.colOffset;
        return state.branches
            .filter(function (b) {
                var n = layout.nodes[nodeKeyForBranch(b.id)];
                return n && n.colOffset === off;
            })
            .sort(function (a, b) {
                var ak = a.sortKey != null ? a.sortKey : a.id;
                var bk = b.sortKey != null ? b.sortKey : b.id;
                return ak - bk;
            });
    }
    function canMoveBranch(branchId, dir) {
        var sibs = siblingBranchesInColumn(branchId);
        var i = sibs.findIndex(function (b) { return b.id === branchId; });
        if (i < 0) return false;
        if (dir < 0) return i > 0;
        return i < sibs.length - 1;
    }
    function mergeableSiblingBranch(branchId, dir) {
        var sibs = siblingBranchesInColumn(branchId);
        var i = sibs.findIndex(function (b) { return b.id === branchId; });
        var j = i + (dir < 0 ? -1 : 1);
        if (i < 0 || j < 0 || j >= sibs.length) return null;
        if (sibs[i].destModuleId !== sibs[j].destModuleId) return null;
        return sibs[j];
    }
    function canMergeBranch(branchId, dir) {
        return !!mergeableSiblingBranch(branchId, dir);
    }
    function moveBranch(branchId, dir) {
        var sibs = siblingBranchesInColumn(branchId);
        var i = sibs.findIndex(function (b) { return b.id === branchId; });
        if (i < 0) return;
        var j = i + (dir < 0 ? -1 : 1);
        if (j < 0 || j >= sibs.length) return;
        var a = sibs[i], b = sibs[j];
        var ak = a.sortKey != null ? a.sortKey : a.id;
        var bk = b.sortKey != null ? b.sortKey : b.id;
        a.sortKey = bk;
        b.sortKey = ak;
        markPathDirty();
        render();
    }
    function mergeColumnStateInto(targetNodeKey, sourceNodeKey) {
        var targetState = getColState(targetNodeKey, targetNodeKey === targetKey());
        var sourceState = getColState(sourceNodeKey, sourceNodeKey === targetKey());
        targetState.expanded = !!(targetState.expanded || sourceState.expanded);
        Object.keys(sourceState.openSubmoduleIds || {}).forEach(function (subId) {
            targetState.openSubmoduleIds[subId] = true;
        });
        Object.keys(sourceState.hiddenSubmoduleIds || {}).forEach(function (subId) {
            targetState.hiddenSubmoduleIds[subId] = true;
        });
        Object.keys(sourceState.submoduleSortKeys || {}).forEach(function (subId) {
            if (targetState.submoduleSortKeys[subId] == null) {
                targetState.submoduleSortKeys[subId] = sourceState.submoduleSortKeys[subId];
            }
        });
    }
    function matchingChildBranch(parentBranchId, candidateBranch) {
        for (var i = 0; i < state.branches.length; i++) {
            var branch = state.branches[i];
            if (branch.id === candidateBranch.id) continue;
            if (branch.parentBranchId !== parentBranchId) continue;
            if (branch.side !== candidateBranch.side) continue;
            if (branch.fromSubmoduleId !== candidateBranch.fromSubmoduleId) continue;
            if (branch.destModuleId !== candidateBranch.destModuleId) continue;
            if (sortedJoin(branch.flowIds) !== sortedJoin(candidateBranch.flowIds)) continue;
            return branch;
        }
        return null;
    }
    function removeBranchWithoutCascade(branchId) {
        state.branches = state.branches.filter(function (b) { return b.id !== branchId; });
        delete state.columnState[nodeKeyForBranch(branchId)];
    }
    function mergeBranchTree(keepBranchId, removeBranchId) {
        if (keepBranchId === removeBranchId) return;
        var keepBranch = findBranchById(keepBranchId);
        var removeBranch = findBranchById(removeBranchId);
        if (!keepBranch || !removeBranch) return;

        mergeColumnStateInto(nodeKeyForBranch(keepBranchId), nodeKeyForBranch(removeBranchId));

        state.branches.slice().forEach(function (branch) {
            if (branch.parentBranchId !== removeBranchId) return;
            branch.parentBranchId = keepBranchId;
            var duplicate = matchingChildBranch(keepBranchId, branch);
            if (duplicate) {
                mergeBranchTree(duplicate.id, branch.id);
            }
        });

        state.branches.forEach(function (branch) {
            if (branch.mergedIntoBranchId === removeBranchId) {
                branch.mergedIntoBranchId = keepBranchId;
            }
        });

        removeBranch.mergedIntoBranchId = keepBranchId;
        delete state.columnState[nodeKeyForBranch(removeBranchId)];
    }
    function mergeBranch(branchId, dir) {
        var neighbor = mergeableSiblingBranch(branchId, dir);
        if (!neighbor) return;
        var keepBranchId = neighbor.id;
        var removeBranchId = branchId;
        mergeBranchTree(keepBranchId, removeBranchId);
        markPathDirty();
        render();
    }
    function placeBranchAfter(branchId, anchorBranchId) {
        var orderedIds = siblingBranchesInColumn(anchorBranchId).map(function (branch) {
            return branch.id;
        }).filter(function (id) {
            return id !== branchId;
        });
        var anchorIndex = orderedIds.indexOf(anchorBranchId);
        if (anchorIndex < 0) anchorIndex = orderedIds.length - 1;
        orderedIds.splice(anchorIndex + 1, 0, branchId);
        orderedIds.forEach(function (id, index) {
            var branch = findBranchById(id);
            if (branch) branch.sortKey = index;
        });
    }
    function detachBranchFromMergedGroup(branchId) {
        var branch = findBranchById(branchId);
        if (!branch) return null;
        if (branch.mergedIntoBranchId != null) {
            var primaryId = branch.mergedIntoBranchId;
            branch.mergedIntoBranchId = null;
            placeBranchAfter(branch.id, primaryId);
            return {
                detachedBranchId: branch.id,
                remainingPrimaryId: primaryId,
            };
        }

        var followers = mergedBranchGroup(branch.id).filter(function (candidate) {
            return candidate.id !== branch.id;
        }).sort(function (a, b) {
            var ak = a.sortKey != null ? a.sortKey : a.id;
            var bk = b.sortKey != null ? b.sortKey : b.id;
            return ak - bk;
        });
        if (!followers.length) return null;

        var newPrimary = followers[0];
        mergeColumnStateInto(nodeKeyForBranch(newPrimary.id), nodeKeyForBranch(branch.id));
        newPrimary.mergedIntoBranchId = null;
        state.branches.forEach(function (candidate) {
            if (candidate.parentBranchId === branch.id) {
                candidate.parentBranchId = newPrimary.id;
            }
            if (candidate.mergedIntoBranchId === branch.id && candidate.id !== newPrimary.id) {
                candidate.mergedIntoBranchId = newPrimary.id;
            }
        });
        placeBranchAfter(branch.id, newPrimary.id);
        return {
            detachedBranchId: branch.id,
            remainingPrimaryId: newPrimary.id,
        };
    }
    function promoteMergedBranch(primaryId) {
        var followers = mergedBranchGroup(primaryId).filter(function (branch) {
            return branch.id !== primaryId;
        }).sort(function (a, b) {
            var ak = a.sortKey != null ? a.sortKey : a.id;
            var bk = b.sortKey != null ? b.sortKey : b.id;
            return ak - bk;
        });
        if (!followers.length) return null;
        var newPrimary = followers[0];
        mergeColumnStateInto(nodeKeyForBranch(newPrimary.id), nodeKeyForBranch(primaryId));
        newPrimary.mergedIntoBranchId = null;
        state.branches.forEach(function (branch) {
            if (branch.parentBranchId === primaryId) branch.parentBranchId = newPrimary.id;
            if (branch.mergedIntoBranchId === primaryId && branch.id !== newPrimary.id) {
                branch.mergedIntoBranchId = newPrimary.id;
            }
        });
        return newPrimary.id;
    }
    function removeBranchPreservingMerged(branchId) {
        var branch = findBranchById(branchId);
        if (!branch) return;
        if (branch.mergedIntoBranchId != null) {
            removeBranchWithoutCascade(branchId);
            return;
        }
        if (mergedBranchGroup(branchId).length > 1) {
            promoteMergedBranch(branchId);
            removeBranchWithoutCascade(branchId);
            return;
        }
        removeBranchCascade(branchId);
    }
    function branchAnchorsSubmodule(branch, moduleId, subId) {
        if (!branch) return false;
        for (var i = 0; i < branch.flowIds.length; i++) {
            var flow = getFlow(branch.flowIds[i]);
            if (!flow) continue;
            if (branch.side === "out") {
                if (flow.to.module === moduleId && flow.to.submodule === subId) return true;
            } else if (flow.from.module === moduleId && flow.from.submodule === subId) {
                return true;
            }
        }
        return false;
    }
    function branchOwnsSubmodule(branchId, moduleId, subId) {
        var branch = findBranchById(branchId);
        if (!branch) return false;
        if (branchAnchorsSubmodule(branch, moduleId, subId)) return true;
        for (var i = 0; i < state.branches.length; i++) {
            var child = state.branches[i];
            if (child.parentBranchId === branchId && child.fromSubmoduleId === subId) return true;
        }
        return false;
    }
    function flowIdsForSubmoduleOnBranch(branchId, moduleId, subId) {
        var branch = findBranchById(branchId);
        if (!branch) return [];
        return branch.flowIds.filter(function (fid) {
            var flow = getFlow(fid);
            if (!flow) return false;
            var mySub = branch.side === "out" ? flow.to.submodule : flow.from.submodule;
            var myMod = branch.side === "out" ? flow.to.module : flow.from.module;
            return myMod === moduleId && mySub === subId;
        });
    }
    function ownedSubmoduleIdsForBranch(branchId, moduleId) {
        var owned = {};
        var mod = getModule(moduleId);
        if (!mod) return owned;
        mod.submodules.forEach(function (sub) {
            if (branchOwnsSubmodule(branchId, moduleId, sub.id)) owned[sub.id] = true;
        });
        return owned;
    }
    function ownedSubmoduleIdsForGroup(primaryId, moduleId) {
        var owned = {};
        mergedBranchGroup(primaryId).forEach(function (branch) {
            Object.keys(ownedSubmoduleIdsForBranch(branch.id, moduleId)).forEach(function (subId) {
                owned[subId] = true;
            });
        });
        return owned;
    }
    function applyMergedStateToOwnedSubmodules(nodeKey, stateSnapshot, ownedSubIds, isTarget) {
        var nextState = defaultColumnState(isTarget);
        nextState.expanded = !!stateSnapshot.expanded;
        Object.keys(stateSnapshot.openSubmoduleIds || {}).forEach(function (subId) {
            if (ownedSubIds[subId]) nextState.openSubmoduleIds[subId] = true;
        });
        Object.keys(stateSnapshot.hiddenSubmoduleIds || {}).forEach(function (subId) {
            if (ownedSubIds[subId]) nextState.hiddenSubmoduleIds[subId] = true;
        });
        nextState.submoduleSortKeys = cloneData(stateSnapshot.submoduleSortKeys || {});
        state.columnState[nodeKey] = nextState;
    }
    function splitCandidateBranchForSubmodule(node, subId) {
        if (!node || node.isTarget || !node.branch) return null;
        var primaryId = primaryBranchId(node.branch.id);
        var group = mergedBranchGroup(primaryId);
        if (group.length < 2) return null;
        var owners = group.filter(function (branch) {
            return branchAnchorsSubmodule(branch, node.moduleId, subId);
        });
        if (!owners.length) return null;
        for (var i = 0; i < owners.length; i++) {
            if (owners[i].mergedIntoBranchId != null) return owners[i];
        }
        return owners[0];
    }
    function splitContextForSubmodule(node, subId) {
        if (!node || node.isTarget || !node.branch) return null;
        var primaryId = primaryBranchId(node.branch.id);
        var group = mergedBranchGroup(primaryId);
        var owners = group.filter(function (branch) {
            return branchOwnsSubmodule(branch.id, node.moduleId, subId);
        });
        if (!owners.length) return null;
        var owner = owners[0];
        for (var i = 0; i < owners.length; i++) {
            if (owners[i].mergedIntoBranchId != null) {
                owner = owners[i];
                break;
            }
        }
        var ownerFlowIds = flowIdsForSubmoduleOnBranch(owner.id, node.moduleId, subId);
        var ownerOwnedSubIds = ownedSubmoduleIdsForBranch(owner.id, node.moduleId);
        var hasAlternativePlacement = group.length > 1
            || ownerFlowIds.length < owner.flowIds.length
            || Object.keys(ownerOwnedSubIds).length > 1;
        if (!hasAlternativePlacement) return null;
        if (!ownerFlowIds.length && group.length === 1) return null;
        return {
            primaryId: primaryId,
            ownerBranchId: owner.id,
            ownerFlowIds: ownerFlowIds,
            ownerOwnedSubIds: ownerOwnedSubIds,
            groupSize: group.length,
        };
    }
    function splitBranchOffSubmodule(branchId, moduleId, subId) {
        var branch = findBranchById(branchId);
        if (!branch) return null;
        var selectedFlowIds = flowIdsForSubmoduleOnBranch(branchId, moduleId, subId);
        if (!selectedFlowIds.length || selectedFlowIds.length >= branch.flowIds.length) return null;
        var parentKey = parentKeyOf(branch);
        var newBranch = createBranch(parentKey, branch.side, branch.fromSubmoduleId, selectedFlowIds);
        if (!newBranch) return null;
        placeBranchAfter(newBranch.id, primaryBranchId(branch.id));
        branch.flowIds = branch.flowIds.filter(function (fid) {
            return selectedFlowIds.indexOf(fid) === -1;
        });
        state.branches.forEach(function (candidate) {
            if (candidate.parentBranchId === branch.id && candidate.fromSubmoduleId === subId) {
                candidate.parentBranchId = newBranch.id;
            }
        });
        return {
            detachedBranchId: newBranch.id,
            remainingPrimaryId: primaryBranchId(branch.id),
        };
    }
    function moveSubmoduleToModuleCopy(node, subId) {
        var splitContext = splitContextForSubmodule(node, subId);
        if (!splitContext) return;
        var mergedState = cloneData(getColState(node.key, false));
        var splitResult = null;
        var ownerOwnedCount = Object.keys(splitContext.ownerOwnedSubIds).length;
        if (splitContext.groupSize > 1
            && splitContext.ownerFlowIds.length === findBranchById(splitContext.ownerBranchId).flowIds.length
            && ownerOwnedCount === 1) {
            splitResult = detachBranchFromMergedGroup(splitContext.ownerBranchId);
        }
        if (!splitResult) {
            splitResult = splitBranchOffSubmodule(splitContext.ownerBranchId, node.moduleId, subId);
        }
        if (!splitResult) return;
        var splitKey = nodeKeyForBranch(splitResult.detachedBranchId);
        var remainingKey = nodeKeyForBranch(splitResult.remainingPrimaryId);

        state.branches.forEach(function (branch) {
            if (branch.parentBranchId === splitResult.remainingPrimaryId && branch.fromSubmoduleId === subId) {
                branch.parentBranchId = splitResult.detachedBranchId;
            }
        });

        applyMergedStateToOwnedSubmodules(
            remainingKey,
            mergedState,
            ownedSubmoduleIdsForGroup(splitResult.remainingPrimaryId, node.moduleId),
            false
        );
        applyMergedStateToOwnedSubmodules(
            splitKey,
            mergedState,
            ownedSubmoduleIdsForBranch(splitResult.detachedBranchId, node.moduleId),
            false
        );

        markPathDirty();
        render();
    }
    function removeModuleGroupByBranch(branchId) {
        var primaryId = primaryBranchId(branchId);
        var toRemove = {};
        mergedBranchGroup(primaryId).forEach(function (branch) {
            toRemove[branch.id] = true;
        });
        var changed = true;
        while (changed) {
            changed = false;
            state.branches.forEach(function (branch) {
                if (toRemove[branch.id]) return;
                if (branch.parentBranchId != null && toRemove[branch.parentBranchId]) {
                    toRemove[branch.id] = true;
                    changed = true;
                }
            });
        }
        state.branches = state.branches.filter(function (branch) { return !toRemove[branch.id]; });
        Object.keys(toRemove).forEach(function (id) {
            delete state.columnState[nodeKeyForBranch(id)];
        });
    }
    function removeModuleByBranch(branchId) {
        removeModuleGroupByBranch(branchId);
        markPathDirty();
        render();
    }

    function ensureSubmoduleSortKeys(nodeKey, moduleId) {
        var cs = getColState(nodeKey, nodeKey === targetKey());
        var mod = getModule(moduleId);
        if (!mod) return cs.submoduleSortKeys;
        return ensureSortKeys(cs.submoduleSortKeys, mod.submodules, function (sub) {
            return sub.id;
        });
    }
    function moveSubmoduleInView(nodeKey, moduleId, orderedSubIds, subId, dir) {
        var cs = getColState(nodeKey, nodeKey === targetKey());
        var sortKeys = ensureSubmoduleSortKeys(nodeKey, moduleId);
        var i = orderedSubIds.indexOf(subId);
        var j = i + (dir < 0 ? -1 : 1);
        if (i < 0 || j < 0 || j >= orderedSubIds.length) return;
        var otherId = orderedSubIds[j];
        var a = sortKeys[subId];
        var b = sortKeys[otherId];
        sortKeys[subId] = b;
        sortKeys[otherId] = a;
        markPathDirty();
        render();
    }
    function messageEntryKey(entry) {
        if (entry.groupKey) return entry.groupKey;
        if (entry.branchId != null) return "B|" + entry.branchId;
        return [
            "O",
            entry.nodeKey,
            entry.side,
            entry.fromSubmoduleId,
            sortedJoin(entry.flowIds)
        ].join("|");
    }
    function naturalMessageEntryCompare(a, b) {
        if (a.isPicked !== b.isPicked) return a.isPicked ? -1 : 1;
        var typeCompare = (a.type || "").localeCompare(b.type || "");
        if (typeCompare !== 0) return typeCompare;
        var detailCompare = detailLevelLabel(a.detailLevel).localeCompare(detailLevelLabel(b.detailLevel));
        if (detailCompare !== 0) return detailCompare;
        return messageEntryKey(a).localeCompare(messageEntryKey(b));
    }
    function ensureMessageSortKeys(entries) {
        var ordered = entries.slice().sort(function (a, b) {
            var ak = state.messageSortKeys[messageEntryKey(a)];
            var bk = state.messageSortKeys[messageEntryKey(b)];
            if (ak == null && bk == null) return naturalMessageEntryCompare(a, b);
            if (ak == null) return 1;
            if (bk == null) return -1;
            if (ak !== bk) return ak - bk;
            return naturalMessageEntryCompare(a, b);
        });
        ordered.forEach(function (entry, index) {
            state.messageSortKeys[messageEntryKey(entry)] = index;
        });
    }
    function messageEntryCompare(a, b) {
        var ak = state.messageSortKeys[messageEntryKey(a)];
        var bk = state.messageSortKeys[messageEntryKey(b)];
        if (ak !== bk) return ak - bk;
        return naturalMessageEntryCompare(a, b);
    }
    function moveMessageInView(orderedEntries, entryKey, dir) {
        var i = orderedEntries.findIndex(function (entry) {
            return messageEntryKey(entry) === entryKey;
        });
        var j = i + (dir < 0 ? -1 : 1);
        if (i < 0 || j < 0 || j >= orderedEntries.length) return;
        var otherSig = messageEntryKey(orderedEntries[j]);
        var a = state.messageSortKeys[entryKey];
        var b = state.messageSortKeys[otherSig];
        state.messageSortKeys[entryKey] = b;
        state.messageSortKeys[otherSig] = a;
        markPathDirty();
        render();
    }

    // Hide a submodule on a specific node: remove every branch that
    // touches that submodule on that node, and mark it hidden so it
    // doesn't show in collapsed (connected-only) mode.
    function nodeKeyForBranchObj(b) { return visualNodeKeyForBranchId(b.id); }
    function branchTouchesSubmoduleOnNode(b, nodeKey, moduleId, subId) {
        // Branch starts here?
        if (parentKeyOf(b) === nodeKey && b.fromSubmoduleId === subId) return true;
        // Branch lands here?
        if (nodeKeyForBranchObj(b) === nodeKey) {
            for (var i = 0; i < b.flowIds.length; i++) {
                var f = getFlow(b.flowIds[i]);
                if (!f) continue;
                var mySub = (b.side === "out") ? f.to.submodule : f.from.submodule;
                var myMod = (b.side === "out") ? f.to.module    : f.from.module;
                if (myMod === moduleId && mySub === subId) return true;
            }
        }
        return false;
    }
    function hideSubmodule(nodeKey, moduleId, subId) {
        // Remove all branches passing through this submodule on this node
        // FIRST (cascade may wipe the columnState entry for this node if
        // this node is the destination of a removed branch).
        var toRemove = state.branches.filter(function (b) {
            return branchTouchesSubmoduleOnNode(b, nodeKey, moduleId, subId);
        });
        toRemove.forEach(function (b) { removeBranchCascade(b.id); });
        // If the node still exists (target, or its incoming branch survived),
        // mark the submodule hidden so it won't appear in connected mode.
        var stillExists = (nodeKey === targetKey()) ||
            state.branches.some(function (b) { return nodeKeyForBranch(b.id) === nodeKey; });
        if (stillExists) {
            var cs = getColState(nodeKey, nodeKey === targetKey());
            cs.hiddenSubmoduleIds[subId] = true;
            if (cs.openSubmoduleIds[subId]) delete cs.openSubmoduleIds[subId];
        }
        markPathDirty();
        render();
    }

    // ---------- Context menu ----------
    var menuEl = null;
    var menuTriggerEl = null;
    function contextMenuItemElements() {
        if (!menuEl) return [];
        return Array.prototype.slice.call(menuEl.querySelectorAll(".context-menu-item"));
    }
    function enabledContextMenuItemElements() {
        return contextMenuItemElements().filter(function (itemEl) {
            return !itemEl.classList.contains("is-disabled");
        });
    }
    function focusedContextMenuItemIndex(items) {
        if (!items.length) return -1;
        var active = document.activeElement;
        for (var i = 0; i < items.length; i++) {
            if (items[i] === active) return i;
        }
        return -1;
    }
    function focusContextMenuItemByStep(step) {
        var enabledItems = enabledContextMenuItemElements();
        if (!enabledItems.length) return;
        var focusedIndex = focusedContextMenuItemIndex(enabledItems);
        var nextIndex = focusedIndex + step;
        if (nextIndex < 0) nextIndex = enabledItems.length - 1;
        if (nextIndex >= enabledItems.length) nextIndex = 0;
        enabledItems[nextIndex].focus();
    }
    function focusFirstContextMenuItem() {
        var enabledItems = enabledContextMenuItemElements();
        if (!enabledItems.length) return;
        enabledItems[0].focus();
    }
    function focusLastContextMenuItem() {
        var enabledItems = enabledContextMenuItemElements();
        if (!enabledItems.length) return;
        enabledItems[enabledItems.length - 1].focus();
    }
    function closeContextMenu() {
        if (menuEl && menuEl.parentNode) menuEl.parentNode.removeChild(menuEl);
        if (menuTriggerEl) {
            menuTriggerEl.classList.remove("is-active");
            menuTriggerEl.setAttribute("aria-expanded", "false");
        }
        menuEl = null;
        menuTriggerEl = null;
    }
    function openContextMenuForEvent(ev, items) {
        ev.preventDefault();
        ev.stopPropagation();
        showContextMenu(ev.clientX, ev.clientY, items, null);
    }
    function showContextMenu(x, y, items, options) {
        closeContextMenu();
        var firstEnabledItemEl = null;
        menuEl = el("div", {
            class: "context-menu" + (options && options.className ? " " + options.className : ""),
            role: "menu",
        }, []);
        items.forEach(function (it) {
            if (it.separator) {
                menuEl.appendChild(el("div", { class: "context-menu-separator", role: "separator" }, []));
                return;
            }
            var cls = "context-menu-item" +
                (it.disabled ? " is-disabled" : "") +
                (it.checked ? " is-checked" : "");
            var itemEl = el("div", {
                class: cls,
                role: "menuitem",
                "aria-disabled": it.disabled ? "true" : "false",
                tabindex: it.disabled ? "-1" : "0",
            }, [
                el("span", { class: "context-menu-indicator", "aria-hidden": "true" }, []),
                el("span", { class: "context-menu-label" }, [it.label]),
            ]);
            itemEl.addEventListener("click", function (ev) {
                ev.stopPropagation();
                if (it.disabled) return;
                closeContextMenu();
                it.onclick();
            });
            itemEl.addEventListener("keydown", function (ev) {
                if (it.disabled) return;
                if (ev.key !== "Enter" && ev.key !== " " && ev.key !== "Spacebar") return;
                ev.preventDefault();
                closeContextMenu();
                it.onclick();
            });
            if (!it.disabled && !firstEnabledItemEl) firstEnabledItemEl = itemEl;
            menuEl.appendChild(itemEl);
        });
        menuEl.addEventListener("keydown", function (ev) {
            if (!menuEl) return;
            if (ev.key === "ArrowDown") {
                ev.preventDefault();
                focusContextMenuItemByStep(1);
                return;
            }
            if (ev.key === "ArrowUp") {
                ev.preventDefault();
                focusContextMenuItemByStep(-1);
                return;
            }
            if (ev.key === "Home") {
                ev.preventDefault();
                focusFirstContextMenuItem();
                return;
            }
            if (ev.key === "End") {
                ev.preventDefault();
                focusLastContextMenuItem();
                return;
            }
            if (ev.key === "Escape") {
                ev.preventDefault();
                var triggerToFocus = menuTriggerEl;
                closeContextMenu();
                if (triggerToFocus && triggerToFocus.focus) triggerToFocus.focus();
            }
        });
        document.body.appendChild(menuEl);
        if (options && options.triggerEl) {
            menuTriggerEl = options.triggerEl;
            menuTriggerEl.classList.add("is-active");
            menuTriggerEl.setAttribute("aria-expanded", "true");
        }
        // Clamp inside viewport.
        var rect = menuEl.getBoundingClientRect();
        var left = x;
        if (options && options.align === "right") left = x - rect.width;
        var maxX = window.innerWidth - rect.width - 8;
        var maxY = window.innerHeight - rect.height - 8;
        menuEl.style.left = Math.max(4, Math.min(left, maxX)) + "px";
        menuEl.style.top  = Math.max(4, Math.min(y, maxY)) + "px";
        if (options && options.focusFirstItem && firstEnabledItemEl) {
            firstEnabledItemEl.focus();
        }
    }
    function showAnchoredMenu(anchorEl, items, options) {
        var rect = anchorEl.getBoundingClientRect();
        showContextMenu(options && options.align === "right" ? rect.right : rect.left, rect.bottom + 6, items, {
            triggerEl: anchorEl,
            align: options && options.align,
            className: options && options.className,
            focusFirstItem: options && options.focusFirstItem,
        });
    }
    document.addEventListener("mousedown", function (ev) {
        var detailPanelEl = document.getElementById("detail-filter-panel");
        var detailTriggerEl = document.getElementById("detail-filter-trigger");
        if (detailPanelEl && !detailPanelEl.hidden) {
            if (!(detailPanelEl.contains(ev.target) || (detailTriggerEl && detailTriggerEl.contains(ev.target)))) {
                setToolbarDetailFilterPanelOpen(false);
            }
        }
        if (!menuEl) return;
        if (menuEl.contains(ev.target)) return;
        if (menuTriggerEl && menuTriggerEl.contains(ev.target)) return;
        closeContextMenu();
    }, true);
    document.addEventListener("pointerdown", function (ev) {
        if (!ev || ev.pointerType !== "touch") return;
        var detailPanelEl = document.getElementById("detail-filter-panel");
        var detailTriggerEl = document.getElementById("detail-filter-trigger");
        if (detailPanelEl && !detailPanelEl.hidden) {
            if (!(detailPanelEl.contains(ev.target) || (detailTriggerEl && detailTriggerEl.contains(ev.target)))) {
                setToolbarDetailFilterPanelOpen(false);
            }
        }
        if (!menuEl) return;
        if (menuEl.contains(ev.target)) return;
        if (menuTriggerEl && menuTriggerEl.contains(ev.target)) return;
        closeContextMenu();
    }, true);
    document.addEventListener("keydown", function (ev) {
        if (ev.key !== "Escape") return;
        var detailPanelEl = document.getElementById("detail-filter-panel");
        if (detailPanelEl && !detailPanelEl.hidden) {
            setToolbarDetailFilterPanelOpen(false);
            return;
        }
        if (menuEl) {
            closeContextMenu();
            return;
        }
        closeFramePanel();
    });
    document.addEventListener("scroll", function () {
        closeContextMenu();
        setToolbarDetailFilterPanelOpen(false);
    }, true);

    var TOUCH_CLICK_SUPPRESS_WINDOW_MS = 1400;
    var suppressedTouchClick = null;
    function suppressNextTouchClick(targetEl, pointerEvent) {
        if (!targetEl) return;
        var pointerX = pointerEvent && typeof pointerEvent.clientX === "number" ? pointerEvent.clientX : null;
        var pointerY = pointerEvent && typeof pointerEvent.clientY === "number" ? pointerEvent.clientY : null;
        suppressedTouchClick = {
            target: targetEl,
            ts: Date.now(),
            expiresAt: Date.now() + TOUCH_CLICK_SUPPRESS_WINDOW_MS,
            x: pointerX,
            y: pointerY,
        };
    }
    function isSuppressedTouchClickTarget(targetEl, ev) {
        if (!suppressedTouchClick || !suppressedTouchClick.target || !targetEl) return false;
        var source = suppressedTouchClick.target;
        if (targetEl === source) return true;
        if (source.contains && source.contains(targetEl)) return true;
        if (targetEl.contains && targetEl.contains(source)) return true;
        if (ev && typeof ev.clientX === "number" && typeof ev.clientY === "number"
            && suppressedTouchClick.x != null && suppressedTouchClick.y != null) {
            if (Math.abs(ev.clientX - suppressedTouchClick.x) <= 28
                && Math.abs(ev.clientY - suppressedTouchClick.y) <= 28) {
                return true;
            }
        }
        return false;
    }
    function shouldSuppressTouchClick(targetEl, ev) {
        if (!suppressedTouchClick || !suppressedTouchClick.target || !targetEl) return false;
        if (Date.now() > suppressedTouchClick.expiresAt) {
            suppressedTouchClick = null;
            return false;
        }
        return isSuppressedTouchClickTarget(targetEl, ev);
    }
    // Long-press helper for touch users. Wires pointerdown to fire the
    // supplied callback after `delay` ms unless the pointer moves or lifts.
    function withLongPress(handler, delay) {
        return function (ev) {
            if (ev.pointerType !== "touch") return;
            var pointerId = ev.pointerId;
            var sx = ev.clientX, sy = ev.clientY;
            var fired = false;
            var timer = setTimeout(function () {
                fired = true;
                suppressNextTouchClick(ev.target || ev.currentTarget || null, ev);
                cleanup();
                handler(ev);
            }, delay || 500);
            function cleanup() {
                if (timer == null) return;
                clearTimeout(timer);
                timer = null;
                window.removeEventListener("pointerup",     cancel, true);
                window.removeEventListener("pointercancel", cancel, true);
                window.removeEventListener("pointermove",   onMove, true);
            }
            function isSamePointer(e) {
                if (!e || pointerId == null || e.pointerId == null) return true;
                return e.pointerId === pointerId;
            }
            function cancel(e) {
                if (!isSamePointer(e)) return;
                cleanup();
            }
            function onMove(e) {
                if (!isSamePointer(e)) return;
                if (Math.abs(e.clientX - sx) > 6 || Math.abs(e.clientY - sy) > 6) cancel(e);
            }
            window.addEventListener("pointerup",     cancel, true);
            window.addEventListener("pointercancel", cancel, true);
            window.addEventListener("pointermove",   onMove, true);
        };
    }

    function clearLines() {
        lineDrawToken += 1;
        if (lineDrawRafId != null) {
            cancelAnimationFrame(lineDrawRafId);
            lineDrawRafId = null;
        }
        activeLines.forEach(function (entry) {
            try { entry.line.remove(); } catch (e) { /* ignore */ }
        });
        activeLines = [];
    }
    document.addEventListener("click", function (ev) {
        if (!shouldSuppressTouchClick(ev.target, ev)) return;
        suppressedTouchClick = null;
        ev.preventDefault();
        ev.stopPropagation();
    }, true);
    document.addEventListener("pointerdown", function (ev) {
        if (!suppressedTouchClick) return;
        if (!ev || ev.pointerType === "touch") return;
        if (shouldSuppressTouchClick(ev.target, ev)) return;
        suppressedTouchClick = null;
    }, true);
    function repositionLines() {
        activeLines.forEach(function (entry) {
            try { entry.line.position(); } catch (e) { /* ignore */ }
        });
    }
    var repositionLinesRafId = null;
    var repositionLinesDebounceTimer = null;
    function scheduleRepositionLines() {
        if (repositionLinesRafId != null) return;
        repositionLinesRafId = requestAnimationFrame(function () {
            repositionLinesRafId = null;
            repositionLines();
        });
    }
    function debounceRepositionLines(delayMs) {
        if (repositionLinesDebounceTimer != null) {
            clearTimeout(repositionLinesDebounceTimer);
        }
        repositionLinesDebounceTimer = setTimeout(function () {
            repositionLinesDebounceTimer = null;
            scheduleRepositionLines();
        }, delayMs == null ? 90 : delayMs);
    }
    function makeLine(from, to, opts, extraSubKeys) {
        if (!from || !to || !window.LeaderLine) return null;
        try {
            var line = new LeaderLine(from, to, opts);
            // Collect the submodule keys that this segment touches (if any).
            // A submodule element has data-node-key + data-submodule-id.
            var subKeys = [];
            [from, to].forEach(function (endEl) {
                if (!endEl) return;
                var nk = endEl.getAttribute && endEl.getAttribute("data-node-key");
                var sid = endEl.getAttribute && endEl.getAttribute("data-submodule-id");
                if (nk && sid) subKeys.push(nk + "|" + sid);
            });
            if (extraSubKeys && extraSubKeys.length) {
                extraSubKeys.forEach(function (k) {
                    if (k && subKeys.indexOf(k) === -1) subKeys.push(k);
                });
            }
            activeLines.push({
                line: line,
                baseColor: opts && opts.color ? opts.color : "#1565c0",
                subKeys: subKeys,
            });
            return line;
        } catch (e) { return null; }
    }

    // Dim all lines except those whose endpoints include the given submodule key.
    // Pass null to restore all to their base color.
    function highlightLinesForSubmodule(subKey) {
        activeLines.forEach(function (entry) {
            try {
                if (subKey == null) {
                    entry.line.setOptions({ color: entry.baseColor });
                } else if (entry.subKeys.indexOf(subKey) !== -1) {
                    entry.line.setOptions({ color: entry.baseColor });
                } else {
                    entry.line.setOptions({ color: dimColor(entry.baseColor) });
                }
            } catch (e) { /* ignore */ }
        });
    }

    // Convert a color (hex) to rgba with 0.3 alpha for the dimmed state
    // (i.e. dimmed lines render at 30% opacity; the hovered submodule's
    // lines stay at full color).
    function dimColor(c) {
        var rgba = hexToRgba(c, 0.3);
        if (rgba) return rgba;
        if (typeof c !== "string") return "rgba(0,0,0,0.3)";
        return c;
    }

    function el(tag, attrs, children) {
        var node = document.createElement(tag);
        if (attrs) {
            Object.keys(attrs).forEach(function (k) {
                if (k === "class")             node.className = attrs[k];
                else if (k === "onclick")      node.addEventListener("click", attrs[k]);
                else if (k === "onchange")     node.addEventListener("change", attrs[k]);
                else if (k === "onkeydown")    node.addEventListener("keydown", attrs[k]);
                else if (k === "onmouseenter") node.addEventListener("mouseenter", attrs[k]);
                else if (k === "onmouseleave") node.addEventListener("mouseleave", attrs[k]);
                else if (k === "oncontextmenu") node.addEventListener("contextmenu", attrs[k]);
                else if (k === "onpointerdown") node.addEventListener("pointerdown", attrs[k]);
                else                            node.setAttribute(k, attrs[k]);
            });
        }
        (children || []).forEach(function (c) {
            if (c == null) return;
            if (typeof c === "string") node.appendChild(document.createTextNode(c));
            else node.appendChild(c);
        });
        return node;
    }

    function render() {
        var flowPillFocusIntent = captureFlowPillFocusIntent();
        if (flowPillFocusIntent) {
            retainedFlowPillFocusIntent = flowPillFocusIntent;
        } else if (!shouldUseRetainedFlowPillFocusIntent()) {
            retainedFlowPillFocusIntent = null;
        }
        var flowPillFocusIntentToRestore = flowPillFocusIntent || retainedFlowPillFocusIntent;
        moduleRenderToken += 1;
        if (moduleRenderRafId != null) {
            cancelAnimationFrame(moduleRenderRafId);
            moduleRenderRafId = null;
        }
        if (virtualColumnRenderRafId != null) {
            cancelAnimationFrame(virtualColumnRenderRafId);
            virtualColumnRenderRafId = null;
        }
        if (virtualRowRenderRafId != null) {
            cancelAnimationFrame(virtualRowRenderRafId);
            virtualRowRenderRafId = null;
        }
        if (virtualPillRenderRafId != null) {
            cancelAnimationFrame(virtualPillRenderRafId);
            virtualPillRenderRafId = null;
        }
        if (virtualPillMetricsRefreshRafId != null) {
            cancelAnimationFrame(virtualPillMetricsRefreshRafId);
            virtualPillMetricsRefreshRafId = null;
        }
        gapRenderToken += 1;
        virtualPillMetricsByGap = Object.create(null);
        refreshNavigationUi();
        clearLines();
        diagramEl.innerHTML = "";

        var layout = buildLayout();
        var useVirtualColumns = shouldVirtualizeColumns(layout);
        var useVirtualRows = shouldVirtualizeRows(layout);
        var viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
        var moduleColWidth = viewportWidth <= 420 ? 172 : (viewportWidth <= 640 ? 188 : (viewportWidth <= 900 ? 208 : 240));
        var gapColWidth = virtualGapWidth();
        currentRenderGapWidth = gapColWidth;
        var viewportPaddingX = viewportWidth <= 640 ? 24 : (viewportWidth <= 900 ? 28 : 40);
        var viewportMargin = viewportWidth <= 640 ? 280 : (viewportWidth <= 900 ? 300 : 420);
        var rowHeight = viewportWidth <= 420 ? 172 : (viewportWidth <= 640 ? 184 : (viewportWidth <= 900 ? 198 : 220));
        var rowGap = viewportWidth <= 420 ? 18 : (viewportWidth <= 640 ? 20 : (viewportWidth <= 900 ? 24 : 28));
        var viewportPaddingY = 40;
        var rowViewportMargin = viewportWidth <= 640 ? 240 : (viewportWidth <= 900 ? 260 : 340);
        var visibleOffRange = {
            startOff: layout.minOff,
            endOff: layout.maxOff,
        };
        var visibleRows = {
            startRow: 0,
            endRow: Math.max(0, layout.maxRow - 1),
        };
        if (useVirtualColumns) {
            diagramEl.style.gridTemplateColumns = virtualizedGridTemplateColumns(layout, moduleColWidth, gapColWidth);
            visibleOffRange = visibleOffsetRange(
                layout.minOff,
                layout.maxOff,
                moduleColWidth,
                gapColWidth,
                viewportPaddingX,
                viewportMargin
            );
            virtualColumnRenderState.active = true;
            virtualColumnRenderState.minOff = layout.minOff;
            virtualColumnRenderState.maxOff = layout.maxOff;
            virtualColumnRenderState.startOff = visibleOffRange.startOff;
            virtualColumnRenderState.endOff = visibleOffRange.endOff;
            virtualColumnRenderState.moduleWidth = moduleColWidth;
            virtualColumnRenderState.gapWidth = gapColWidth;
            virtualColumnRenderState.paddingX = viewportPaddingX;
            virtualColumnRenderState.margin = viewportMargin;
        } else {
            diagramEl.style.gridTemplateColumns = "repeat(" + layout.totalGridCols + ", auto)";
            virtualColumnRenderState.active = false;
        }
        if (useVirtualRows) {
            diagramEl.style.gridTemplateRows = virtualizedGridTemplateRows(layout, rowHeight);
            diagramEl.style.rowGap = rowGap + "px";
            visibleRows = visibleRowRange(
                layout.maxRow,
                rowHeight,
                rowGap,
                viewportPaddingY,
                rowViewportMargin
            );
            virtualRowRenderState.active = true;
            virtualRowRenderState.maxRow = layout.maxRow;
            virtualRowRenderState.startRow = visibleRows.startRow;
            virtualRowRenderState.endRow = visibleRows.endRow;
            virtualRowRenderState.rowHeight = rowHeight;
            virtualRowRenderState.rowGap = rowGap;
            virtualRowRenderState.paddingY = viewportPaddingY;
            virtualRowRenderState.margin = rowViewportMargin;
        } else {
            diagramEl.style.gridTemplateRows = "";
            diagramEl.style.rowGap = rowGap + "px";
            virtualRowRenderState.active = false;
        }
        var renderToken = moduleRenderToken;
        var nodeKeys = Object.keys(layout.nodes).sort(function (a, b) {
            var an = layout.nodes[a];
            var bn = layout.nodes[b];
            if (an.colOffset !== bn.colOffset) return an.colOffset - bn.colOffset;
            return an.row - bn.row;
        });
        if (useVirtualColumns) {
            nodeKeys = nodeKeys.filter(function (key) {
                var off = layout.nodes[key].colOffset;
                return off >= visibleOffRange.startOff && off <= visibleOffRange.endOff;
            });
        }
        if (useVirtualRows) {
            nodeKeys = nodeKeys.filter(function (key) {
                var row = layout.nodes[key].row;
                return row >= visibleRows.startRow && row <= visibleRows.endRow;
            });
        }

        function appendModuleRange(startIndex, maxCount) {
            var endIndex = Math.min(startIndex + maxCount, nodeKeys.length);
            for (var i = startIndex; i < endIndex; i++) {
                var key = nodeKeys[i];
                var node = layout.nodes[key];
                var moduleEl = renderModuleNode(node, layout);
                moduleEl.style.gridColumn = layout.moduleGridCol(node.colOffset);
                moduleEl.style.gridRow = node.row + 1;
                moduleEl.style.width = moduleColWidth + "px";
                diagramEl.appendChild(moduleEl);
            }
            return endIndex;
        }
        function finalizeRender() {
            if (renderToken !== moduleRenderToken) return;
            moduleRenderRafId = null;
            for (var off = layout.minOff; off < layout.maxOff; off++) {
                if (useVirtualColumns && (off < visibleOffRange.startOff - 1 || off > visibleOffRange.endOff)) {
                    continue;
                }
                var gapEl = renderGapColumn(off, layout, gapRenderToken);
                if (!gapEl) continue;
                gapEl.style.gridColumn = layout.gapGridCol(off);
                gapEl.style.gridRow = "1 / span " + layout.maxRow;
                diagramEl.appendChild(gapEl);
            }
            var virtualizedGapEls = diagramEl.querySelectorAll('.gap-column[data-pill-virtualized="1"]');
            if (!virtualizedGapEls.length) {
                virtualPillRenderState.active = false;
                virtualPillRenderState.entries = [];
            } else {
                virtualPillRenderState.entries = buildVirtualPillRenderEntries();
                virtualPillRenderState.active = virtualPillRenderState.entries.length > 0;
            }
            var restoredFocus = restoreFlowPillFocus(flowPillFocusIntentToRestore);
            if (restoredFocus) {
                retainedFlowPillFocusIntent = captureFlowPillFocusIntent() || flowPillFocusIntentToRestore;
            }
            requestAnimationFrame(function () {
                if (renderToken !== moduleRenderToken) return;
        if (pendingCenterTarget) {
            centerTarget();
            pendingCenterTarget = false;
        }
                drawLines(layout);
                scheduleVirtualPillMetricsRefresh();
            });
        }

        var moduleChunkThreshold = 120;
        if (nodeKeys.length <= moduleChunkThreshold) {
            appendModuleRange(0, nodeKeys.length);
            finalizeRender();
            return;
        }
        var firstChunkSize = Math.min(40, Math.max(20, Math.ceil(nodeKeys.length * 0.15)));
        var followUpChunkSize = Math.max(28, Math.ceil((nodeKeys.length - firstChunkSize) / 8));
        var nextIndex = appendModuleRange(0, firstChunkSize);
        function appendRemainingModules() {
            if (renderToken !== moduleRenderToken) return;
            if (!diagramEl.isConnected) return;
            nextIndex = appendModuleRange(nextIndex, followUpChunkSize);
            if (nextIndex < nodeKeys.length) {
                moduleRenderRafId = requestAnimationFrame(appendRemainingModules);
                return;
            }
            finalizeRender();
        }
        moduleRenderRafId = requestAnimationFrame(appendRemainingModules);
    }

    function centerTarget() {
        var targetEl = diagramEl.querySelector(".module-card.is-target");
        if (!targetEl) return;
        var parentRect = diagramEl.getBoundingClientRect();
        var rect = targetEl.getBoundingClientRect();
        var dx = (rect.left - parentRect.left) - (parentRect.width / 2 - rect.width / 2);
        var dy = (rect.top  - parentRect.top)  - (parentRect.height / 2 - rect.height / 2);
        diagramEl.scrollLeft += dx;
        diagramEl.scrollTop  += dy;
    }
    function openModulePrimaryAction(node) {
        if (isReadMode()) {
            openViewFromData(moduleViewData(node.moduleId));
            return;
        }
        toggleModuleExpansion(node.key, node.isTarget);
    }
    function openSubmodulePrimaryAction(node, sub) {
        if (isReadMode()) {
            openViewFromData(submoduleViewData(node.moduleId, sub.id));
            return;
        }
        toggleSubmodule(node.key, sub.id);
    }
    function openFlowPrimaryAction(entry, label) {
        if (isReadMode()) {
            openViewFromData(flowGroupViewData(entry.flowIds, label));
            return;
        }
        openGroupedEntry(entry);
    }
    function activateOnEnterOrSpace(ev, action) {
        if (!ev || (ev.key !== "Enter" && ev.key !== " " && ev.key !== "Spacebar")) return;
        ev.preventDefault();
        action();
    }
    function isContextMenuShortcut(ev) {
        if (!ev) return false;
        if (ev.key === "ContextMenu") return true;
        if (ev.key === "F10" && ev.shiftKey && !ev.altKey && !ev.ctrlKey && !ev.metaKey) return true;
        return false;
    }
    function openAnchoredContextMenuFromKeyboard(ev, getItems) {
        if (!isContextMenuShortcut(ev)) return false;
        ev.preventDefault();
        ev.stopPropagation();
        showAnchoredMenu(ev.currentTarget || ev.target, getItems(), {
            focusFirstItem: true,
        });
        return true;
    }
    function viewContextMenuItems(view, editItems) {
        var items = [
            {
                label: "View",
                disabled: !view,
                onclick: function () {
                    openViewFromData(view);
                },
            },
        ];
        if (isReadMode()) return items;
        if (editItems && editItems.length) items.push({ separator: true });
        return items.concat(editItems || []);
    }

    // ---------- Module node ----------
    function renderModuleNode(node, layout) {
        var mod = getModule(node.moduleId);
        var modType = getModuleTypeDef(mod.type);
        var cs = getColState(node.key, node.isTarget);
        var anchors = anchorSubmodulesFor(node, layout);
        var subSortKeys = ensureSubmoduleSortKeys(node.key, node.moduleId);

        var visibleSubs = mod.submodules.filter(function (s) {
            return cs.expanded || anchors[s.id] || cs.openSubmoduleIds[s.id];
        }).sort(function (a, b) {
            var ak = subSortKeys[a.id];
            var bk = subSortKeys[b.id];
            if (ak !== bk) return ak - bk;
            return (a.name || "").localeCompare(b.name || "");
        });

        function moduleContextMenu(ev) {
            var isBranch = !node.isTarget && node.branch;
            var branchId = isBranch ? node.branch.id : null;
            var view = moduleViewData(node.moduleId);
            openContextMenuForEvent(ev, viewContextMenuItems(view, [
                {
                    label: "Move up",
                    disabled: !isBranch || !canMoveBranch(branchId, -1),
                    onclick: function () { moveBranch(branchId, -1); },
                },
                {
                    label: "Move down",
                    disabled: !isBranch || !canMoveBranch(branchId, +1),
                    onclick: function () { moveBranch(branchId, +1); },
                },
                {
                    label: "Merge with above",
                    disabled: !isBranch || !canMergeBranch(branchId, -1),
                    onclick: function () { mergeBranch(branchId, -1); },
                },
                {
                    label: "Merge with below",
                    disabled: !isBranch || !canMergeBranch(branchId, +1),
                    onclick: function () { mergeBranch(branchId, +1); },
                },
                {
                    label: "Remove",
                    disabled: !isBranch,
                    onclick: function () { removeModuleByBranch(branchId); },
                },
            ]));
        }
        function moduleContextMenuFromKeyboard(ev) {
            var isBranch = !node.isTarget && node.branch;
            var branchId = isBranch ? node.branch.id : null;
            var view = moduleViewData(node.moduleId);
            return openAnchoredContextMenuFromKeyboard(ev, function () {
                return viewContextMenuItems(view, [
                    {
                        label: "Move up",
                        disabled: !isBranch || !canMoveBranch(branchId, -1),
                        onclick: function () { moveBranch(branchId, -1); },
                    },
                    {
                        label: "Move down",
                        disabled: !isBranch || !canMoveBranch(branchId, +1),
                        onclick: function () { moveBranch(branchId, +1); },
                    },
                    {
                        label: "Merge with above",
                        disabled: !isBranch || !canMergeBranch(branchId, -1),
                        onclick: function () { mergeBranch(branchId, -1); },
                    },
                    {
                        label: "Merge with below",
                        disabled: !isBranch || !canMergeBranch(branchId, +1),
                        onclick: function () { mergeBranch(branchId, +1); },
                    },
                    {
                        label: "Remove",
                        disabled: !isBranch,
                        onclick: function () { removeModuleByBranch(branchId); },
                    },
                ]);
            });
        }

        return el("div", {
            class: "module-card" + (node.isTarget ? " is-target" : ""),
            style: moduleStyle(mod),
            oncontextmenu: moduleContextMenu,
            onpointerdown: withLongPress(moduleContextMenu),
        }, [
            el("div", {
                class: "module-header",
                onclick: function () { openModulePrimaryAction(node); },
                onkeydown: function (e) {
                    if (moduleContextMenuFromKeyboard(e)) return;
                    activateOnEnterOrSpace(e, function () {
                        openModulePrimaryAction(node);
                    });
                },
                tabindex: "0",
                role: "button",
                "aria-expanded": cs.expanded ? "true" : "false",
                title: isReadMode() ? "Click to open view" : "Click to toggle: show all submodules vs only connected",
            }, [
                document.createTextNode(mod.name),
                modType.emoji ? el("span", {
                    class: "module-emoji",
                    title: modType.label || mod.type || "module",
                }, [modType.emoji]) : null,
            ]),
            el("div", { class: "module-body" },
                visibleSubs.map(function (s) { return renderSubmodule(node, s, anchors, cs, visibleSubs); })),
            el("div", { class: "module-footer" },
                [(cs.expanded ? "all " : "") + mod.submodules.length + " submodules"]),
        ]);
    }

    function renderSubmodule(node, sub, anchors, cs, visibleSubs) {
        var isAnchor = !!anchors[sub.id];
        var isOpen = !!cs.openSubmoduleIds[sub.id];
        var isHidden = !!cs.hiddenSubmoduleIds[sub.id];
        var splitBranch = splitContextForSubmodule(node, sub.id);
        var visibleSubIds = visibleSubs.map(function (item) { return item.id; });
        var subIndex = visibleSubIds.indexOf(sub.id);

        var classes = "submodule";
        if (isAnchor) classes += " is-anchor";
        if (isOpen)   classes += " is-open";
        if (isHidden) classes += " is-hidden";

        function subContextMenu(ev) {
            var view = submoduleViewData(node.moduleId, sub.id);
            var items = viewContextMenuItems(view, [
                {
                    label: "Move up",
                    disabled: subIndex <= 0,
                    onclick: function () {
                        moveSubmoduleInView(node.key, node.moduleId, visibleSubIds, sub.id, -1);
                    },
                },
                {
                    label: "Move down",
                    disabled: subIndex < 0 || subIndex >= visibleSubIds.length - 1,
                    onclick: function () {
                        moveSubmoduleInView(node.key, node.moduleId, visibleSubIds, sub.id, +1);
                    },
                },
                {
                    label: "Hide",
                    disabled: isHidden,
                    onclick: function () {
                        hideSubmodule(node.key, node.moduleId, sub.id);
                    },
                },
            ]);
            if (!isReadMode() && splitBranch) {
                items.push({ separator: true });
                items.push({
                    label: "Move to copy of module",
                    onclick: function () {
                        moveSubmoduleToModuleCopy(node, sub.id);
                    },
                });
            }
            openContextMenuForEvent(ev, items);
        }
        function subContextMenuFromKeyboard(ev) {
            return openAnchoredContextMenuFromKeyboard(ev, function () {
                var view = submoduleViewData(node.moduleId, sub.id);
                var items = viewContextMenuItems(view, [
                    {
                        label: "Move up",
                        disabled: subIndex <= 0,
                        onclick: function () {
                            moveSubmoduleInView(node.key, node.moduleId, visibleSubIds, sub.id, -1);
                        },
                    },
                    {
                        label: "Move down",
                        disabled: subIndex < 0 || subIndex >= visibleSubIds.length - 1,
                        onclick: function () {
                            moveSubmoduleInView(node.key, node.moduleId, visibleSubIds, sub.id, +1);
                        },
                    },
                    {
                        label: "Hide",
                        disabled: isHidden,
                        onclick: function () {
                            hideSubmodule(node.key, node.moduleId, sub.id);
                        },
                    },
                ]);
                if (!isReadMode() && splitBranch) {
                    items.push({ separator: true });
                    items.push({
                        label: "Move to copy of module",
                        onclick: function () {
                            moveSubmoduleToModuleCopy(node, sub.id);
                        },
                    });
                }
                return items;
            });
        }

        return el("div", {
            class: classes,
            "data-node-key": node.key,
            "data-module-id": node.moduleId,
            "data-submodule-id": sub.id,
            onmouseenter: function () {
                highlightLinesForSubmodule(node.key + "|" + sub.id);
            },
            onmouseleave: function () {
                highlightLinesForSubmodule(null);
            },
            oncontextmenu: subContextMenu,
            onpointerdown: withLongPress(subContextMenu),
        }, [
            el("div", {
                class: "submodule-row",
                onclick: function (e) {
                    e.stopPropagation();
                    openSubmodulePrimaryAction(node, sub);
                },
                onkeydown: function (e) {
                    if (subContextMenuFromKeyboard(e)) return;
                    activateOnEnterOrSpace(e, function () {
                        openSubmodulePrimaryAction(node, sub);
                    });
                },
                tabindex: "0",
                role: "button",
                "aria-expanded": isOpen ? "true" : "false",
                title: isReadMode() ? "Click to open view" : "Click to toggle submodule flows",
            }, [sub.name]),
        ]);
    }

    // ---------- Gap pill column ----------
    // For gap "leftOff" (between module columns at offset leftOff and
    // leftOff+1) collect:
    //   - All branches whose parent.colOff == leftOff (side==="out") or
    //     leftOff+1 (side==="in"). They produce picked pills.
    //   - All open submodules on nodes adjacent to this gap, on the side
    //     facing the gap. They produce pills (picked or option) per group.
    // A pill is shown as picked iff a matching branch exists.
    function renderGapColumn(leftOff, layout, renderToken) {
        var pillEntries = []; // grouped entries keyed by message identity for a single destination module.
        var entriesByKey = {};
        var filterIsEmpty = currentDetailFilter().length === 0;
        var hasFilteredOutOptions = false;

        function mergeDestinationGroups(target, source) {
            var byModuleId = {};
            target.destinationGroups.forEach(function (group) {
                var canonicalId = group.canonicalModuleId || canonicalDestinationModuleId(group.flowIds, target.side) || group.otherModuleId;
                group.canonicalModuleId = canonicalId;
                byModuleId[canonicalId] = group;
            });
            source.destinationGroups.forEach(function (group) {
                var canonicalId = group.canonicalModuleId || canonicalDestinationModuleId(group.flowIds, source.side || target.side) || group.otherModuleId;
                group.canonicalModuleId = canonicalId;
                var existing = byModuleId[canonicalId];
                if (!existing) {
                    existing = {
                        otherModuleId: group.otherModuleId,
                        canonicalModuleId: canonicalId,
                        flowIds: [],
                        branchId: null,
                        branchIds: [],
                        coveredFlowIds: [],
                    };
                    target.destinationGroups.push(existing);
                    byModuleId[canonicalId] = existing;
                }
                group.flowIds.forEach(function (fid) {
                    if (existing.flowIds.indexOf(fid) === -1) existing.flowIds.push(fid);
                });
                (group.branchIds || []).forEach(function (branchId) {
                    if (existing.branchIds.indexOf(branchId) === -1) existing.branchIds.push(branchId);
                });
                (group.coveredFlowIds || []).forEach(function (fid) {
                    if (existing.coveredFlowIds.indexOf(fid) === -1) existing.coveredFlowIds.push(fid);
                });
                if (group.branchId != null) existing.branchId = group.branchId;
                if (group.otherModuleId === canonicalId) existing.otherModuleId = group.otherModuleId;
            });
        }
        function finalizeEntry(entry) {
            entry.flowIds = entry.flowIds.slice().sort();
            entry.destinationGroups.forEach(function (group) {
                group.flowIds = group.flowIds.slice().sort();
                group.branchIds = (group.branchIds || []).slice().sort(function (a, b) { return a - b; });
                group.coveredFlowIds = (group.coveredFlowIds || []).slice().sort();
                group.isPicked = group.branchId != null || (group.coveredFlowIds.length > 0 && group.coveredFlowIds.length === group.flowIds.length);
                group.isPartial = !group.isPicked && group.coveredFlowIds.length > 0 && group.coveredFlowIds.length < group.flowIds.length;
            });
            entry.destinationGroups.sort(function (a, b) {
                return (a.otherModuleId || "").localeCompare(b.otherModuleId || "");
            });
            if (entry.destinationGroups.length === 1) {
                entry.branchId = entry.destinationGroups[0].branchId;
            }
            entry.pickedCount = entry.destinationGroups.filter(function (group) {
                return group.isPicked;
            }).length;
            entry.isPicked = entry.branchId != null || (entry.destinationGroups.length > 0 && entry.pickedCount === entry.destinationGroups.length);
            entry.isPartial = !entry.isPicked && entry.destinationGroups.some(function (group) {
                return group.isPicked || group.isPartial;
            });
            return entry;
        }
        function exactBranchIdForEntry(entry) {
            if (!entry || !entry.destinationGroups || entry.destinationGroups.length !== 1) return null;
            var group = entry.destinationGroups[0];
            if (group.branchId == null) return null;
            var groupIds = (group.flowIds || []).slice().sort();
            var entryIds = (entry.flowIds || []).slice().sort();
            if (groupIds.length !== entryIds.length) return null;
            for (var i = 0; i < groupIds.length; i++) {
                if (groupIds[i] !== entryIds[i]) return null;
            }
            return group.branchId;
        }
        function entryDedupeKeys(entry) {
            var keys = [entry.groupKey || groupEntryIdentity(entry, layout)];
            var branchId = exactBranchIdForEntry(entry);
            if (branchId != null) keys.push("B|" + branchId);
            return keys;
        }
        function registerEntryKeys(target, entry) {
            entryDedupeKeys(entry).forEach(function (key) {
                entriesByKey[key] = target;
            });
        }
        function addEntry(e) {
            e.groupKey = groupEntryIdentity(e, layout);
            var prev = null;
            entryDedupeKeys(e).some(function (key) {
                prev = entriesByKey[key] || null;
                return !!prev;
            });
            if (!prev) {
                registerEntryKeys(e, e);
                pillEntries.push(e);
                return;
            }
            registerEntryKeys(prev, e);
            if (e.side === "out" && prev.side !== "out") {
                prev.nodeKey = e.nodeKey;
                prev.side = e.side;
                prev.fromSubmoduleId = e.fromSubmoduleId;
                prev.isLive = e.isLive || prev.isLive;
            } else if (e.isLive && !prev.isLive) {
                prev.nodeKey = e.nodeKey;
                prev.side = e.side;
                prev.fromSubmoduleId = e.fromSubmoduleId;
                prev.isLive = true;
            }
            e.flowIds.forEach(function (fid) {
                if (prev.flowIds.indexOf(fid) === -1) prev.flowIds.push(fid);
            });
            mergeDestinationGroups(prev, e);
        }

        // Collect option groups from open submodules.
        Object.keys(layout.nodes).forEach(function (key) {
            var node = layout.nodes[key];
            var cs = state.columnState[key];
            if (!cs || !cs.openSubmoduleIds) return;

            // Outgoing options (right-facing) from node at colOff == leftOff.
            if (node.colOffset === leftOff) {
                Object.keys(cs.openSubmoduleIds).forEach(function (subId) {
                    if (!cs.openSubmoduleIds[subId]) return;
                    var outFlows = flowsForSubmodule(node.moduleId, subId, "out");
                    if (filterIsEmpty && outFlows.length) hasFilteredOutOptions = true;
                    groupFlows(outFlows, "out").forEach(function (g) {
                        var matchingBranches = findExistingBranchesCoveringFlowIds(node.key, "out", subId, g.flowIds);
                        addEntry({
                            nodeKey: node.key,
                            side: "out",
                            fromSubmoduleId: subId,
                            detailLevel: g.detailLevel,
                            type: g.type,
                            relationType: g.relationType,
                            flowIds: g.flowIds.slice(),
                            destinationGroups: g.destinationGroups.map(function (dest) {
                                var existing = findExistingBranchForEntry(node.key, "out", subId, dest.flowIds, layout);
                                var coveredFlowIds = [];
                                var branchIds = [];
                                matchingBranches.forEach(function (branch) {
                                    branchIds.push(branch.id);
                                    branch.flowIds.forEach(function (fid) {
                                        if (dest.flowIds.indexOf(fid) !== -1 && coveredFlowIds.indexOf(fid) === -1) {
                                            coveredFlowIds.push(fid);
                                        }
                                    });
                                });
                                return {
                                    otherModuleId: dest.otherModuleId,
                                    canonicalModuleId: canonicalDestinationModuleId(dest.flowIds, "out"),
                                    flowIds: dest.flowIds.slice(),
                                    branchId: existing ? existing.id : null,
                                    branchIds: branchIds,
                                    coveredFlowIds: coveredFlowIds,
                                };
                            }),
                            isLive: true,
                        });
                    });
                });
            }
            // Incoming options (left-facing) from node at colOff == leftOff+1.
            if (node.colOffset === leftOff + 1) {
                Object.keys(cs.openSubmoduleIds).forEach(function (subId) {
                    if (!cs.openSubmoduleIds[subId]) return;
                    var inFlows = flowsForSubmodule(node.moduleId, subId, "in");
                    if (filterIsEmpty && inFlows.length) hasFilteredOutOptions = true;
                    groupFlows(inFlows, "in").forEach(function (g) {
                        var matchingBranches = findExistingBranchesCoveringFlowIds(node.key, "in", subId, g.flowIds);
                        addEntry({
                            nodeKey: node.key,
                            side: "in",
                            fromSubmoduleId: subId,
                            detailLevel: g.detailLevel,
                            type: g.type,
                            relationType: g.relationType,
                            flowIds: g.flowIds.slice(),
                            destinationGroups: g.destinationGroups.map(function (dest) {
                                var existing = findExistingBranchForEntry(node.key, "in", subId, dest.flowIds, layout);
                                var coveredFlowIds = [];
                                var branchIds = [];
                                matchingBranches.forEach(function (branch) {
                                    branchIds.push(branch.id);
                                    branch.flowIds.forEach(function (fid) {
                                        if (dest.flowIds.indexOf(fid) !== -1 && coveredFlowIds.indexOf(fid) === -1) {
                                            coveredFlowIds.push(fid);
                                        }
                                    });
                                });
                                return {
                                    otherModuleId: dest.otherModuleId,
                                    canonicalModuleId: canonicalDestinationModuleId(dest.flowIds, "in"),
                                    flowIds: dest.flowIds.slice(),
                                    branchId: existing ? existing.id : null,
                                    branchIds: branchIds,
                                    coveredFlowIds: coveredFlowIds,
                                };
                            }),
                            isLive: true,
                        });
                    });
                });
            }
        });

        // Add any picked branches whose source submodule is NOT currently open
        // (so they still display in the gap as static-picked pills).
        state.branches.forEach(function (b) {
            var parentNode = layout.nodes[parentKeyOf(b)];
            if (!parentNode) return;
            var parentState = state.columnState[parentNode.key];
            if (parentState && parentState.openSubmoduleIds
                && parentState.openSubmoduleIds[b.fromSubmoduleId]) {
                var openRepresentative = getFlow(b.flowIds[0]);
                if (matchesDetailFilter(openRepresentative)) return;
            }
            var gap = (b.side === "out") ? parentNode.colOffset : parentNode.colOffset - 1;
            if (gap !== leftOff) return;
            var representative = getFlow(b.flowIds[0]);
            if (!representative) return;
            addEntry({
                nodeKey: parentNode.key,
                side: b.side,
                fromSubmoduleId: b.fromSubmoduleId,
                detailLevel: effectiveDetailLevel(representative),
                type: representative.type,
                relationType: representative.relationType || "event",
                flowIds: b.flowIds.slice(),
                destinationGroups: [{
                    otherModuleId: b.destModuleId,
                    canonicalModuleId: canonicalDestinationModuleId(b.flowIds, b.side),
                    flowIds: b.flowIds.slice(),
                    branchId: b.id,
                    branchIds: [b.id],
                    coveredFlowIds: b.flowIds.slice(),
                }],
                isLive: false,
            });
        });

        if (pillEntries.length === 0) {
            if (filterIsEmpty && hasFilteredOutOptions) {
                return el("div", {
                    class: "gap-column is-empty-filter-hint",
                    "data-filter-empty": "1",
                }, [
                    el("div", {
                        class: "gap-empty-state",
                        role: "status",
                        "aria-live": "polite",
                    }, ["No connection types selected. Choose at least one in Connections."]),
                ]);
            }
            return null;
        }

        pillEntries = pillEntries.map(finalizeEntry);

        pillEntries.sort(naturalMessageEntryCompare);
        ensureMessageSortKeys(pillEntries);
        pillEntries.sort(messageEntryCompare);

        var gapClasses = "gap-column";
        if (pillEntries.length >= 10) gapClasses += " is-dense";
        var gapEl = el("div", {
            class: gapClasses,
            "data-pill-count": String(pillEntries.length),
            "data-gap-off": String(leftOff),
        }, []);
        var virtualizedPills = shouldVirtualizePills(pillEntries.length);
        if (virtualizedPills) {
            var isDense = pillEntries.length >= 10;
            var gapMetrics = buildVirtualPillMetrics(pillEntries, isDense, currentRenderGapWidth);
            var gapKey = String(leftOff);
            virtualPillMetricsByGap[gapKey] = gapMetrics;
            var range = visiblePillRange(pillEntries.length, gapMetrics.averageStride, 420, gapMetrics);
            var topSpacerPx = gapMetrics.offsets[range.startIndex] || 0;
            var bottomSpacerPx = Math.max(0, gapMetrics.totalHeight - (gapMetrics.offsets[range.endIndex] || 0));
            gapEl.className += " is-virtualized";
            gapEl.setAttribute("data-pill-virtualized", "1");
            if (topSpacerPx > 0) {
                gapEl.appendChild(el("div", {
                    class: "virtual-pill-spacer",
                    style: "height:" + topSpacerPx + "px",
                    "aria-hidden": "true",
                }, []));
            }
            for (var virtualIndex = range.startIndex; virtualIndex < range.endIndex; virtualIndex++) {
                gapEl.appendChild(renderFlowPill(pillEntries[virtualIndex], pillEntries));
            }
            if (bottomSpacerPx > 0) {
                gapEl.appendChild(el("div", {
                    class: "virtual-pill-spacer",
                    style: "height:" + bottomSpacerPx + "px",
                    "aria-hidden": "true",
                }, []));
            }
            return gapEl;
        }
        var chunkedThreshold = 24;
        var firstChunkSize = Math.min(32, Math.max(20, Math.ceil(pillEntries.length * 0.15)));
        var maxFollowUpFrames = 8;
        var followUpChunkSize = Math.max(30, Math.ceil((pillEntries.length - firstChunkSize) / maxFollowUpFrames));
        function appendPillChunk(startIndex, chunkSize) {
            var endIndex = Math.min(startIndex + chunkSize, pillEntries.length);
            for (var i = startIndex; i < endIndex; i++) {
                gapEl.appendChild(renderFlowPill(pillEntries[i], pillEntries));
            }
            return endIndex;
        }
        if (pillEntries.length <= chunkedThreshold) {
            appendPillChunk(0, pillEntries.length);
            return gapEl;
        }
        gapEl.setAttribute("data-chunked", "1");
        var nextIndex = appendPillChunk(0, firstChunkSize);
        function appendRemaining() {
            if (renderToken != null && renderToken !== gapRenderToken) return;
            if (!gapEl.isConnected) return;
            nextIndex = appendPillChunk(nextIndex, followUpChunkSize);
            if (nextIndex < pillEntries.length) requestAnimationFrame(appendRemaining);
        }
        requestAnimationFrame(appendRemaining);
        return gapEl;
    }

    // Group flows by the adjacent module and connection kind. Outgoing groups
    // can still collapse multiple destination submodules inside one module,
    // but incoming groups must stay per source submodule so a click maps to
    // the method the user actually interacted with.
    function groupFlows(flows, side) {
        var groupsByKey = {};
        var ordered = [];
        filterFlowsByDetail(flows).forEach(function (f) {
            var other = side === "in" ? f.from.module : f.to.module;
            var sourceSubmoduleId = side === "in" ? f.from.submodule : null;
            var detailLevel = effectiveDetailLevel(f);
            var relationType = f.relationType || "event";
            var k = [
                f.type,
                other,
                relationType,
                detailLevel,
                side === "in" ? sourceSubmoduleId : ""
            ].join("|");
            if (!groupsByKey[k]) {
                groupsByKey[k] = {
                    type: f.type,
                    detailLevel: detailLevel,
                    relationType: relationType,
                    flowIds: [],
                    destinationGroups: [],
                    destinationGroupsById: {},
                };
                ordered.push(k);
            }
            groupsByKey[k].flowIds.push(f.id);
            if (!groupsByKey[k].destinationGroupsById[other]) {
                groupsByKey[k].destinationGroupsById[other] = {
                    otherModuleId: other,
                    flowIds: [],
                };
                groupsByKey[k].destinationGroups.push(groupsByKey[k].destinationGroupsById[other]);
            }
            groupsByKey[k].destinationGroupsById[other].flowIds.push(f.id);
        });
        return ordered.map(function (k) {
            delete groupsByKey[k].destinationGroupsById;
            return groupsByKey[k];
        });
    }

    function renderFlowPill(entry, orderedEntries) {
        var classes = "flow-pill";
        if (entry.isPicked) classes += " is-picked";
        if (entry.isPartial) classes += " is-partial";
        var tone = relationTone(entry.relationType);
        var entryKey = messageEntryKey(entry);
        var entryIndex = orderedEntries.findIndex(function (item) {
            return messageEntryKey(item) === entryKey;
        });
        var destinationNames = entry.destinationGroups.map(function (group) {
            var mod = getModule(group.otherModuleId);
            return mod ? mod.name : group.otherModuleId;
        });
        var baseLabel = entry.type == null ? "" : String(entry.type).trim();
        if (!baseLabel) baseLabel = "Flow";
        var fullFlowLabel = baseLabel;
        var label = entry.flowIds.length > 1
            ? baseLabel + " (" + entry.flowIds.length + ")"
            : baseLabel;

        var isDense = orderedEntries.length >= 10;
        var attrs = {
            class: classes,
            style: flowPillStyle(entry.relationType),
            title: isDense
                ? label + " · " + detailLevelLabel(entry.detailLevel)
                    + " · " + tone.label
                    + " · " + entry.flowIds.length + " flow" + (entry.flowIds.length === 1 ? "" : "s")
                    + " · modules: " + destinationNames.join(", ")
                    + (entry.flowIds.length > 1 ? " · grouped within one module" : "")
                : label,
        };
        attrs["data-node-key"] = entry.nodeKey;
        attrs["data-side"] = entry.side;
        attrs["data-from-sub"] = entry.fromSubmoduleId;
        attrs["data-flow-ids"] = entry.flowIds.join(",");
        attrs["data-flow-label"] = fullFlowLabel;
        attrs["data-flow-picked"] = entry.isPicked ? "1" : "0";
        attrs["data-relation-type"] = entry.relationType || "event";
        attrs["data-detail-level"] = normalizeDetailLevel(entry.detailLevel);
        attrs["data-group-key"] = entry.groupKey;
        if (entry.branchId != null) attrs["data-branch-id"] = String(entry.branchId);
        attrs["data-entry-key"] = entryKey;
        attrs["aria-pressed"] = entry.isPicked ? "true" : "false";
        attrs["aria-label"] = label;

        attrs.onclick = function (e) {
            e.preventDefault();
            openFlowPrimaryAction(entry, label);
        };
        function pillContextMenuFromKeyboard(ev) {
            return openAnchoredContextMenuFromKeyboard(ev, function () {
                var view = flowGroupViewData(entry.flowIds, label);
                return viewContextMenuItems(view, [
                    {
                        label: "Move up",
                        disabled: entryIndex <= 0,
                        onclick: function () {
                            moveMessageInView(orderedEntries, entryKey, -1);
                        },
                    },
                    {
                        label: "Move down",
                        disabled: entryIndex < 0 || entryIndex >= orderedEntries.length - 1,
                        onclick: function () {
                            moveMessageInView(orderedEntries, entryKey, +1);
                        },
                    },
                    {
                        label: "Remove",
                        disabled: !entry.isPicked || entry.branchId == null,
                        onclick: function () {
                            if (entry.branchId == null) return;
                            removeBranchPreservingMerged(entry.branchId);
                            markPathDirty();
                            render();
                        },
                    },
                ]);
            });
        }
        attrs.onkeydown = function (e) {
            if (pillContextMenuFromKeyboard(e)) return;
            activateOnEnterOrSpace(e, function () {
                openFlowPrimaryAction(entry, label);
            });
        };
        attrs.tabindex = "0";
        attrs.role = "button";
        function pillContextMenu(ev) {
            var view = flowGroupViewData(entry.flowIds, label);
            var items = viewContextMenuItems(view, [
                {
                    label: "Move up",
                    disabled: entryIndex <= 0,
                    onclick: function () {
                        moveMessageInView(orderedEntries, entryKey, -1);
                    },
                },
                {
                    label: "Move down",
                    disabled: entryIndex < 0 || entryIndex >= orderedEntries.length - 1,
                    onclick: function () {
                        moveMessageInView(orderedEntries, entryKey, +1);
                    },
                },
                {
                    label: "Remove",
                    disabled: !entry.isPicked || entry.branchId == null,
                    onclick: function () {
                        if (entry.branchId == null) return;
                        removeBranchPreservingMerged(entry.branchId);
                        markPathDirty();
                        render();
                    },
                },
            ]);
            openContextMenuForEvent(ev, items);
        }
        attrs.oncontextmenu = pillContextMenu;
        attrs.onpointerdown = withLongPress(pillContextMenu);
        return el("div", attrs, [
            el("span", { class: "flow-pill-label" }, [label]),
        ]);
    }

    // ---------- Line drawing (LeaderLine) ----------
    function buildDataSelector(baseSelector, attrs) {
        return baseSelector + Object.keys(attrs).map(function (name) {
            return '[data-' + name + '="' + cssEscape(attrs[name]) + '"]';
        }).join("");
    }
    function findDiagramEl(baseSelector, attrs) {
        return diagramEl.querySelector(buildDataSelector(baseSelector, attrs));
    }
    function findSubmoduleEl(nodeKey, submoduleId) {
        return findDiagramEl(".submodule", {
            "node-key": nodeKey,
            "submodule-id": submoduleId,
        });
    }
    function findPillEl(nodeKey, side, fromSub, flowIds, branchId, layout) {
        var groupKey = groupEntryIdentityFromContext(nodeKey, side, fromSub, flowIds, layout);
        var byGroupKey = findDiagramEl(".flow-pill", {
            "group-key": groupKey,
        });
        if (byGroupKey) return byGroupKey;
        if (branchId != null) {
            var byBranchId = findDiagramEl(".flow-pill", {
                "branch-id": String(branchId),
            });
            if (byBranchId) return byBranchId;
        }
        var sigIds = flowIds.join(",");
        // Try the exact pill (own perspective) first.
        var exact = findDiagramEl(".flow-pill", {
            "node-key": nodeKey,
            side: side,
            "from-sub": fromSub,
            "flow-ids": sigIds,
        });
        if (exact) return exact;
        // Otherwise the pill may have been deduped to the other endpoint's
        // perspective in the same gap column — match purely by flow-ids.
        return findDiagramEl(".flow-pill", {
            "flow-ids": sigIds,
        });
    }

    function drawLines(layout) {
        if (!window.LeaderLine) return;
        lineDrawToken += 1;
        if (lineDrawRafId != null) {
            cancelAnimationFrame(lineDrawRafId);
            lineDrawRafId = null;
        }
        var drawToken = lineDrawToken;
        var segments = [];
        var viewportRect = diagramEl && diagramEl.getBoundingClientRect ? diagramEl.getBoundingClientRect() : null;
        var viewportMargin = 280;
        var rectCache = [];
        function cachedRect(el) {
            for (var i = 0; i < rectCache.length; i++) {
                if (rectCache[i].el === el) return rectCache[i].rect;
            }
            var rect = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null;
            rectCache.push({ el: el, rect: rect });
            return rect;
        }
        function intersectsExpandedViewport(rect) {
            if (!viewportRect) return true;
            if (!rect) return false;
            return rect.right >= (viewportRect.left - viewportMargin)
                && rect.left <= (viewportRect.right + viewportMargin)
                && rect.bottom >= (viewportRect.top - viewportMargin)
                && rect.top <= (viewportRect.bottom + viewportMargin);
        }
        function shouldDrawSegment(from, to) {
            if (!viewportRect) return true;
            var fromRect = cachedRect(from);
            var toRect = cachedRect(to);
            if (!fromRect || !toRect) return false;
            if (intersectsExpandedViewport(fromRect) || intersectsExpandedViewport(toRect)) return true;
            var segmentRect = {
                left: Math.min(fromRect.left, toRect.left),
                right: Math.max(fromRect.right, toRect.right),
                top: Math.min(fromRect.top, toRect.top),
                bottom: Math.max(fromRect.bottom, toRect.bottom),
            };
            return intersectsExpandedViewport(segmentRect);
        }
        function queueLine(from, to, opts, extraSubKeys) {
            if (!from || !to) return;
            if (!shouldDrawSegment(from, to)) return;
            segments.push({
                from: from,
                to: to,
                opts: opts,
                extraSubKeys: extraSubKeys,
            });
        }
        // 1. Picked branches: from source-submodule on parent -> pill -> each
        //    receiver-submodule on child.
        state.branches.forEach(function (b) {
            var parentNode = layout.nodes[parentKeyOf(b)];
            var childNode  = layout.nodes[visualNodeKeyForBranchId(b.id)];
            if (!parentNode || !childNode) return;

            var fromEl = findSubmoduleEl(parentNode.key, b.fromSubmoduleId);
            var pillEl = findPillEl(parentNode.key, b.side, b.fromSubmoduleId, b.flowIds, b.id, layout);

            b.flowIds.forEach(function (fid) {
                var f = getFlow(fid);
                if (!f) return;
                var pickedStyle = lineStyleForRelation(f.relationType, true);
                var otherSubId = (b.side === "out") ? f.to.submodule : f.from.submodule;
                var otherEl = findSubmoduleEl(childNode.key, otherSubId);
                // Arrow direction follows actual data flow: source -> pill -> dest.
                // For "out" branches the parent IS the source; for "in" branches
                // the child is the source (the parent is the receiver).
                var dataSrcEl = (b.side === "out") ? fromEl  : otherEl;
                var dataDstEl = (b.side === "out") ? otherEl : fromEl;
                var groupKeys = [
                    parentNode.key + "|" + b.fromSubmoduleId,
                    childNode.key + "|" + otherSubId,
                ];
                if (dataSrcEl && pillEl) queueLine(dataSrcEl, pillEl, pickedStyle, groupKeys);
                if (pillEl && dataDstEl) queueLine(pillEl, dataDstEl, pickedStyle, groupKeys);
                if (!pillEl && dataSrcEl && dataDstEl) queueLine(dataSrcEl, dataDstEl, pickedStyle, groupKeys);
            });
        });

        // 2. Option-preview lines from open submodules to non-picked option pills.
        var optionPills = diagramEl.querySelectorAll('.flow-pill[data-flow-picked="0"]');
        optionPills.forEach(function (pillEl) {
            var nodeKey = pillEl.getAttribute("data-node-key");
            var side    = pillEl.getAttribute("data-side");
            var fromSub = pillEl.getAttribute("data-from-sub");
            var flowIds = (pillEl.getAttribute("data-flow-ids") || "").split(",").filter(Boolean);
            var optionStyle = lineStyleForRelation(pillEl.getAttribute("data-relation-type"), false);
            var srcEl = findSubmoduleEl(nodeKey, fromSub);
            if (!srcEl) return;
            var srcKey = nodeKey + "|" + fromSub;
            // For "out" pills, data goes srcEl -> pill -> destination.
            // For "in"  pills, data goes destination -> pill -> srcEl.
            if (side === "out") queueLine(srcEl, pillEl, optionStyle, [srcKey]);
            else                queueLine(pillEl, srcEl, optionStyle, [srcKey]);

            // For each flow in the option, if its destination module is
            // currently rendered adjacent to this pill in the right column,
            // draw a faint dashed line from pill to that submodule.
            var node = layout.nodes[nodeKey];
            if (!node) return;
            var adjOff = (side === "out") ? node.colOffset + 1 : node.colOffset - 1;
            // Find any rendered node at adjOff with the right moduleId.
            flowIds.forEach(function (fid) {
                var f = getFlow(fid);
                if (!f) return;
                var otherEnd = (side === "out") ? f.to : f.from;
                Object.keys(layout.nodes).forEach(function (k) {
                    var n = layout.nodes[k];
                    if (n.colOffset !== adjOff) return;
                    if (n.moduleId !== otherEnd.module) return;
                    var reusable = findBranchByEdgeContext(
                        side === "out" ? nodeKey : k,
                        side === "out" ? k : nodeKey,
                        flowIds
                    );
                    if (!reusable) return;
                    var otherEl = findSubmoduleEl(n.key, otherEnd.submodule);
                    if (!otherEl) return;
                    if (side === "out") queueLine(pillEl, otherEl, optionStyle, [srcKey]);
                    else                queueLine(otherEl, pillEl, optionStyle, [srcKey]);
                });
            });
        });

        var immediateDrawThreshold = 56;
        var firstBatchSize = 48;
        var batchSize = 96;
        if (segments.length <= immediateDrawThreshold) {
            segments.forEach(function (segment) {
                makeLine(segment.from, segment.to, segment.opts, segment.extraSubKeys);
            });
            return;
        }
        function drawBatch(index) {
            if (drawToken !== lineDrawToken) return;
            var chunkSize = index === 0 ? firstBatchSize : batchSize;
            var limit = Math.min(index + chunkSize, segments.length);
            for (var i = index; i < limit; i++) {
                var segment = segments[i];
                makeLine(segment.from, segment.to, segment.opts, segment.extraSubKeys);
            }
            if (limit >= segments.length) {
                lineDrawRafId = null;
                return;
            }
            lineDrawRafId = requestAnimationFrame(function () {
                drawBatch(limit);
            });
        }
        lineDrawRafId = requestAnimationFrame(function () {
            drawBatch(0);
        });
    }

    // ---------- Save / Load paths ----------
    function normalizeStoredPathsMap(value) {
        if (!isPlainObject(value)) return {};
        var normalized = {};
        Object.keys(value).forEach(function (rawName) {
            var name = normalizeSavedPathName(rawName);
            if (!name) return;
            if (!isPlainObject(value[rawName])) return;
            if (Object.prototype.hasOwnProperty.call(normalized, name)) return;
            normalized[name] = value[rawName];
        });
        return normalized;
    }
    function generatedDisplaysMap() {
        var normalized = {};
        if (!FLOWJOB_META || !Array.isArray(window.FLOWJOB_DISPLAYS)) return normalized;
        window.FLOWJOB_DISPLAYS.forEach(function (display) {
            if (!display || typeof display !== "object") return;
            if (display.flowFingerprint !== FLOWJOB_META.flowFingerprint) return;
            var name = normalizeSavedPathName(display.name);
            if (!name || !isPlainObject(display.state)) return;
            if (!Object.prototype.hasOwnProperty.call(normalized, name)) normalized[name] = display.state;
        });
        return normalized;
    }
    function loadStored() {
        var builtIn = generatedDisplaysMap();
        try {
            var raw = localStorage.getItem(STORAGE_KEY);
            if (!raw) return builtIn;
            var parsed = JSON.parse(raw);
            var normalized = normalizeStoredPathsMap(parsed);
            if (JSON.stringify(parsed) !== JSON.stringify(normalized)) {
                try {
                    localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
                } catch (persistError) { /* ignore */ }
            }
            Object.keys(builtIn).forEach(function (name) {
                if (!Object.prototype.hasOwnProperty.call(normalized, name)) normalized[name] = builtIn[name];
            });
            return normalized;
        } catch (e) { return builtIn; }
    }
    function ensureAppStatusEl() {
        var statusEl = document.getElementById("app-status");
        if (statusEl) return statusEl;
        if (!document.body) return null;
        statusEl = el("div", {
            id: "app-status",
            class: "app-status",
            role: "status",
            "aria-live": "polite",
            "aria-atomic": "true",
            hidden: true,
        }, []);
        document.body.appendChild(statusEl);
        return statusEl;
    }
    function showAppStatus(message) {
        if (!message) return;
        console.warn(message);
        var statusEl = ensureAppStatusEl();
        if (!statusEl) return;
        statusEl.textContent = message;
        statusEl.hidden = false;
        statusEl.classList.add("is-visible");
        if (appStatusHideTimer != null) {
            clearTimeout(appStatusHideTimer);
            appStatusHideTimer = null;
        }
        appStatusHideTimer = window.setTimeout(function () {
            statusEl.classList.remove("is-visible");
            statusEl.hidden = true;
            appStatusHideTimer = null;
        }, 3400);
    }
    function formatSizeLabel(bytes) {
        if (!isFinite(bytes) || bytes <= 0) return "0 B";
        var units = ["B", "KB", "MB", "GB"];
        var unitIndex = 0;
        var value = bytes;
        while (value >= 1024 && unitIndex < units.length - 1) {
            value = value / 1024;
            unitIndex += 1;
        }
        var rounded = value >= 10 || unitIndex === 0
            ? Math.round(value)
            : Math.round(value * 10) / 10;
        return String(rounded) + " " + units[unitIndex];
    }
    function importTooLargeMessage(fileSizeBytes) {
        var maxLabel = formatSizeLabel(MAX_IMPORT_FILE_BYTES);
        if (!isFinite(fileSizeBytes) || fileSizeBytes <= 0) {
            return "Selected file is too large. Maximum supported import size is " + maxLabel + ".";
        }
        return "Selected file is " + formatSizeLabel(fileSizeBytes)
            + ", which exceeds the " + maxLabel + " import limit.";
    }
    function saveStored(obj) {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(normalizeStoredPathsMap(obj)));
            return true;
        } catch (e) {
            showAppStatus("Could not save in browser storage. Try exporting JSON to keep a copy.");
            return false;
        }
    }
    function loadThemePreference() {
        try {
            var stored = localStorage.getItem(THEME_STORAGE_KEY);
            return THEME_LABELS[stored] ? stored : "system";
        } catch (e) {
            return "system";
        }
    }
    function saveThemePreference(pref) {
        try {
            localStorage.setItem(THEME_STORAGE_KEY, pref);
        } catch (e) { /* ignore */ }
    }
    function loadLayoutPreference() {
        try {
            var stored = localStorage.getItem(LAYOUT_STORAGE_KEY);
            return LAYOUT_LABELS[stored] ? stored : "top";
        } catch (e) {
            return "top";
        }
    }
    function saveLayoutPreference(mode) {
        try {
            if (LAYOUT_LABELS[mode]) localStorage.setItem(LAYOUT_STORAGE_KEY, mode);
        } catch (e) { /* ignore */ }
    }
    function loadInteractionModePreference() {
        try {
            var stored = localStorage.getItem(INTERACTION_MODE_STORAGE_KEY);
            return INTERACTION_MODE_LABELS[stored] ? stored : "edit";
        } catch (e) {
            return "edit";
        }
    }
    function saveInteractionModePreference(mode) {
        try {
            if (INTERACTION_MODE_LABELS[mode]) localStorage.setItem(INTERACTION_MODE_STORAGE_KEY, mode);
        } catch (e) { /* ignore */ }
    }
    function loadDetailFilterPreference() {
        try {
            var stored = localStorage.getItem(DETAIL_FILTER_STORAGE_KEY);
            if (!stored) return null;
            var parsed = JSON.parse(stored);
            if (!Array.isArray(parsed)) {
                try {
                    localStorage.removeItem(DETAIL_FILTER_STORAGE_KEY);
                } catch (persistError) { /* ignore */ }
                return null;
            }
            var allowed = Object.create(null);
            DETAIL_FILTER_OPTIONS.forEach(function (level) {
                allowed[level] = true;
            });
            var sanitized = parsed.filter(function (level) {
                return typeof level === "string" && allowed[level] === true;
            });
            var normalized = normalizeDetailFilterLevels(sanitized);
            if (!normalized.length) {
                try {
                    localStorage.removeItem(DETAIL_FILTER_STORAGE_KEY);
                } catch (persistError2) { /* ignore */ }
                return null;
            }
            if (JSON.stringify(parsed) !== JSON.stringify(normalized)) {
                try {
                    localStorage.setItem(DETAIL_FILTER_STORAGE_KEY, JSON.stringify(normalized));
                } catch (persistError3) { /* ignore */ }
            }
            return normalized;
        } catch (e) {
            return null;
        }
    }
    function saveDetailFilterPreference(filter) {
        try {
            var normalized = normalizeDetailFilterLevels(filter);
            if (!normalized.length) normalized = DETAIL_FILTER_OPTIONS.slice();
            localStorage.setItem(DETAIL_FILTER_STORAGE_KEY, JSON.stringify(normalized));
        } catch (e) { /* ignore */ }
    }
    function resolveTheme(pref) {
        if (pref === "light" || pref === "dark") return pref;
        return themeQuery && themeQuery.matches ? "dark" : "light";
    }
    function selectedSavedPathName() {
        return uiState.selectedSavedPathName || "";
    }
    function normalizeSavedPathName(name) {
        if (name == null) return "";
        return String(name).trim();
    }
    function matchingSavedPathName(stored, requestedName) {
        if (!stored || !requestedName) return "";
        if (stored[requestedName]) return requestedName;
        var requestedLower = requestedName.toLowerCase();
        var names = Object.keys(stored);
        for (var i = 0; i < names.length; i++) {
            if (names[i].toLowerCase() === requestedLower) return names[i];
        }
        return "";
    }
    function setSavedPathSelection(name) {
        uiState.selectedSavedPathName = name || "";
        var sel = document.getElementById("saved-paths");
        if (sel) sel.value = uiState.selectedSavedPathName;
        renderSidebarSavedPathsList(Object.keys(loadStored()).sort(), uiState.selectedSavedPathName);
        syncSidebarTitleUi();
    }
    function preferredSavedPathName(names, current) {
        var list = Array.isArray(names) ? names : Object.keys(loadStored()).sort();
        var selected = current == null ? selectedSavedPathName() : current;
        if (selected && list.indexOf(selected) !== -1) return selected;
        return list.length ? list[0] : "";
    }
    function activateReadonlySavedPath() {
        if (!isReadMode()) return false;
        var stored = loadStored();
        var names = Object.keys(stored).sort();
        var nextName = preferredSavedPathName(names);
        setSavedPathSelection(nextName);
        if (!nextName || !stored[nextName]) return false;
        restoreState(stored[nextName]);
        return true;
    }
    function updateThemeButton() {
        var valueEl = document.getElementById("sidebar-theme-value");
        if (!valueEl) return;
        valueEl.textContent = "Theme: " + THEME_LABELS[themePreference];
    }
    function downloadTextFile(filename, text, mimeType) {
        if (!window.Blob || !window.URL || typeof window.URL.createObjectURL !== "function") return false;
        var url = null;
        var link = null;
        try {
            url = window.URL.createObjectURL(new Blob([text], { type: mimeType || "application/json" }));
            link = document.createElement("a");
            link.href = url;
            link.download = filename;
            link.style.display = "none";
            document.body.appendChild(link);
            link.click();
            return true;
        } catch (e) {
            return false;
        } finally {
            if (link && link.parentNode) link.parentNode.removeChild(link);
            if (url && typeof window.URL.revokeObjectURL === "function") {
                window.setTimeout(function () {
                    window.URL.revokeObjectURL(url);
                }, 0);
            }
        }
    }
    function applyThemePreference(pref, shouldPersist) {
        if (!THEME_LABELS[pref]) pref = "system";
        themePreference = pref;
        document.body.setAttribute("data-theme", resolveTheme(pref));
        document.body.setAttribute("data-theme-preference", pref);
        updateThemeButton();
        if (shouldPersist !== false) saveThemePreference(pref);
        if (uiReady) render();
    }
    function refreshSavedPathsDropdown() {
        var sel = document.getElementById("saved-paths");
        var stored = loadStored();
        var current = selectedSavedPathName();
        var names = Object.keys(stored).sort();
        if (isReadMode()) current = preferredSavedPathName(names, current);
        else if (!stored[current]) current = "";
        uiState.selectedSavedPathName = current;
        if (sel) {
            sel.innerHTML = "";
            if (!isReadMode() || !names.length) {
                sel.appendChild(el("option", { value: "" }, [names.length
                    ? (FLOWJOB_PRODUCT_MODE ? "-- Displays --" : "-- Saved paths --")
                    : (FLOWJOB_PRODUCT_MODE ? "No displays" : "No saved paths")]));
            }
            names.forEach(function (name) {
                sel.appendChild(el("option", { value: name }, [name]));
            });
            sel.disabled = !names.length;
            sel.value = current;
        }
        renderSidebarSavedPathsList(names, current);
        syncSidebarTitleUi();
    }
    function snapshotState() {
        return {
            targetModuleId: state.targetModuleId,
            branches: cloneData(state.branches),
            nextBranchId: state.nextBranchId,
            columnState: cloneData(state.columnState),
            messageSortKeys: cloneData(state.messageSortKeys),
        };
    }
    function displayDocument(name, snap) {
        return {
            schemaVersion: 1,
            flowFingerprint: FLOWJOB_META ? FLOWJOB_META.flowFingerprint : "",
            name: normalizeSavedPathName(name),
            state: cloneData(snap || snapshotState()),
        };
    }
    function importedDisplayDocument(value) {
        if (isPlainObject(value) && isPlainObject(value.state)) {
            if (FLOWJOB_META && value.flowFingerprint !== FLOWJOB_META.flowFingerprint) {
                throw new Error("Display belongs to a different flow.");
            }
            return { name: normalizeSavedPathName(value.name), snapshot: value.state };
        }
        return { name: "", snapshot: value };
    }
    function jsonForInlineScript(value) {
        return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, function (character) {
            return {
                "<": "\\u003c",
                ">": "\\u003e",
                "&": "\\u0026",
                "\u2028": "\\u2028",
                "\u2029": "\\u2029",
            }[character];
        });
    }
    function standaloneFlowHtml(initialDisplay) {
        if (!FLOWJOB_META) return "";
        var root = document.documentElement.cloneNode(true);
        var bootstrap = root.querySelector("#flowjob-bootstrap");
        if (!bootstrap) return "";
        bootstrap.textContent = [
            "window.MAP_DATA=" + jsonForInlineScript(window.MAP_DATA) + ";",
            "window.FLOWJOB_META=" + jsonForInlineScript(FLOWJOB_META) + ";",
            "window.FLOWJOB_INITIAL_DISPLAY=" + jsonForInlineScript(initialDisplay) + ";",
            "window.FLOWJOB_DISPLAYS=" + jsonForInlineScript(window.FLOWJOB_DISPLAYS || []) + ";",
            "window.FLOWJOB_VIEW_TEMPLATE=" + jsonForInlineScript(window.FLOWJOB_VIEW_TEMPLATE || "") + ";",
        ].join("\n");
        var diagram = root.querySelector("#diagram");
        if (diagram) diagram.innerHTML = "";
        var iframe = root.querySelector("#frame-panel-iframe");
        if (iframe) iframe.removeAttribute("src");
        Array.prototype.forEach.call(root.querySelectorAll("[data-toolbar-bound], [data-toolbar-menu-bound]"), function (node) {
            node.removeAttribute("data-toolbar-bound");
            node.removeAttribute("data-toolbar-menu-bound");
        });
        Array.prototype.forEach.call(root.querySelectorAll(".context-menu, body > svg"), function (node) {
            if (node.parentNode) node.parentNode.removeChild(node);
        });
        return "<!DOCTYPE html>\n" + root.outerHTML + "\n";
    }
    function normalizePositiveInt(value) {
        var parsed = parseInt(value, 10);
        if (!isFinite(parsed) || parsed <= 0) return null;
        return parsed;
    }
    function normalizeFiniteNumber(value) {
        var parsed = Number(value);
        if (!isFinite(parsed)) return null;
        return parsed;
    }
    function knownSubmoduleOnModule(moduleId, submoduleId) {
        var mod = getModule(moduleId);
        if (!mod || !Array.isArray(mod.submodules)) return false;
        var requestedSubmoduleId = normalizeId(submoduleId);
        if (requestedSubmoduleId == null) return false;
        for (var i = 0; i < mod.submodules.length; i++) {
            if (normalizeId(mod.submodules[i].id) === requestedSubmoduleId) return true;
        }
        return false;
    }
    function normalizeFlowIdList(flowIds) {
        if (!Array.isArray(flowIds)) return [];
        var unique = [];
        var seenFlowKeys = {};
        flowIds.forEach(function (flowId) {
            var flow = getFlow(flowId);
            if (!flow) return;
            var flowKey = normalizeFlowIdKey(flow.id);
            if (flowKey == null || seenFlowKeys[flowKey]) return;
            seenFlowKeys[flowKey] = true;
            unique.push(flow.id);
        });
        return unique;
    }
    function normalizeSnapshotBranchCandidate(rawBranch) {
        if (!rawBranch || typeof rawBranch !== "object") return null;
        var id = normalizePositiveInt(rawBranch.id);
        if (!id) return null;
        var side = rawBranch.side === "in" || rawBranch.side === "out" ? rawBranch.side : "";
        if (!side) return null;
        if (rawBranch.fromSubmoduleId == null) return null;
        var fromSubmoduleId = rawBranch.fromSubmoduleId;
        if (typeof fromSubmoduleId !== "string" && typeof fromSubmoduleId !== "number") return null;
        var parentBranchId = rawBranch.parentBranchId == null ? null : normalizePositiveInt(rawBranch.parentBranchId);
        if (rawBranch.parentBranchId != null && parentBranchId == null) return null;
        var flowIds = normalizeFlowIdList(rawBranch.flowIds);
        if (!flowIds.length) return null;
        var representative = getFlow(flowIds[0]);
        if (!representative) return null;
        var destModuleId = side === "out" ? representative.to.module : representative.from.module;
        flowIds = flowIds.filter(function (flowId) {
            var flow = getFlow(flowId);
            if (!flow) return false;
            var flowDestModuleId = side === "out" ? flow.to.module : flow.from.module;
            return flowDestModuleId === destModuleId;
        });
        if (!flowIds.length) return null;
        return {
            id: id,
            parentBranchId: parentBranchId,
            side: side,
            fromSubmoduleId: fromSubmoduleId,
            flowIds: flowIds,
            destModuleId: destModuleId,
            sortKey: normalizeFiniteNumber(rawBranch.sortKey),
            mergedIntoBranchId: rawBranch.mergedIntoBranchId == null ? null : normalizePositiveInt(rawBranch.mergedIntoBranchId),
        };
    }
    function normalizeSnapshotBranches(rawBranches, targetModuleId) {
        var source = Array.isArray(rawBranches) ? rawBranches : [];
        var candidates = [];
        var seenIds = {};
        source.forEach(function (rawBranch) {
            var candidate = normalizeSnapshotBranchCandidate(rawBranch);
            if (!candidate) return;
            if (seenIds[candidate.id]) return;
            seenIds[candidate.id] = true;
            candidates.push(candidate);
        });
        var normalized = [];
        var acceptedById = {};
        var progressed = true;
        while (progressed) {
            progressed = false;
            candidates.forEach(function (candidate) {
                if (acceptedById[candidate.id]) return;
                if (candidate.parentBranchId === candidate.id) return;
                if (candidate.parentBranchId != null && !acceptedById[candidate.parentBranchId]) return;
                var parentModuleId = candidate.parentBranchId == null
                    ? targetModuleId
                    : acceptedById[candidate.parentBranchId].destModuleId;
                var parentModule = getModule(parentModuleId);
                if (!parentModule) return;
                var knownFromSubmodule = getKnownSubmodule(parentModule, candidate.fromSubmoduleId);
                if (!knownFromSubmodule) return;
                var canonicalFromSubmoduleId = knownFromSubmodule.id;
                var isValid = true;
                for (var i = 0; i < candidate.flowIds.length; i++) {
                    var flow = getFlow(candidate.flowIds[i]);
                    if (!flow) {
                        isValid = false;
                        break;
                    }
                    var flowParentModuleId = candidate.side === "out" ? flow.from.module : flow.to.module;
                    var flowParentSubmoduleId = candidate.side === "out" ? flow.from.submodule : flow.to.submodule;
                    var flowDestModuleId = candidate.side === "out" ? flow.to.module : flow.from.module;
                    if (normalizeId(flowParentModuleId) !== normalizeId(parentModuleId)
                        || normalizeId(flowParentSubmoduleId) !== normalizeId(canonicalFromSubmoduleId)
                        || normalizeId(flowDestModuleId) !== normalizeId(candidate.destModuleId)) {
                        isValid = false;
                        break;
                    }
                }
                if (!isValid || !getModule(candidate.destModuleId)) return;
                var normalizedBranch = {
                    id: candidate.id,
                    parentBranchId: candidate.parentBranchId,
                    side: candidate.side,
                    fromSubmoduleId: canonicalFromSubmoduleId,
                    flowIds: candidate.flowIds.slice(),
                    destModuleId: candidate.destModuleId,
                    sortKey: candidate.sortKey == null ? candidate.id : candidate.sortKey,
                    mergedIntoBranchId: null,
                    _mergedIntoCandidateId: candidate.mergedIntoBranchId,
                };
                acceptedById[normalizedBranch.id] = normalizedBranch;
                normalized.push(normalizedBranch);
                progressed = true;
            });
        }
        normalized.forEach(function (branch) {
            var mergedIntoId = branch._mergedIntoCandidateId;
            delete branch._mergedIntoCandidateId;
            if (!mergedIntoId) return;
            if (mergedIntoId === branch.id) return;
            var mergedIntoBranch = acceptedById[mergedIntoId];
            if (!mergedIntoBranch) return;
            if (mergedIntoBranch.id > branch.id) return;
            if (mergedIntoBranch.parentBranchId !== branch.parentBranchId) return;
            if (mergedIntoBranch.side !== branch.side) return;
            if (mergedIntoBranch.destModuleId !== branch.destModuleId) return;
            branch.mergedIntoBranchId = mergedIntoId;
        });
        return normalized;
    }
    function normalizeSnapshotSubmoduleIdMap(rawMap, moduleId) {
        var normalized = {};
        if (!rawMap || typeof rawMap !== "object") return normalized;
        Object.keys(rawMap).forEach(function (submoduleId) {
            if (!rawMap[submoduleId]) return;
            if (!knownSubmoduleOnModule(moduleId, submoduleId)) return;
            normalized[submoduleId] = true;
        });
        return normalized;
    }
    function normalizeSnapshotSubmoduleSortKeys(rawSortKeys, moduleId) {
        var normalized = {};
        if (!rawSortKeys || typeof rawSortKeys !== "object") return normalized;
        Object.keys(rawSortKeys).forEach(function (submoduleId) {
            if (!knownSubmoduleOnModule(moduleId, submoduleId)) return;
            var parsed = normalizeFiniteNumber(rawSortKeys[submoduleId]);
            if (parsed == null) return;
            normalized[submoduleId] = parsed;
        });
        return normalized;
    }
    function normalizeSnapshotNodeModuleId(nodeKey, targetModuleId, branchesById) {
        if (nodeKey === targetKey()) return targetModuleId;
        if (!/^B\d+$/.test(nodeKey)) return "";
        var branchId = normalizePositiveInt(nodeKey.slice(1));
        if (!branchId) return "";
        var branch = branchesById[branchId];
        return branch ? branch.destModuleId : "";
    }
    function normalizeSnapshotColumnState(rawColumnState, targetModuleId, normalizedBranches) {
        var normalized = {};
        if (!rawColumnState || typeof rawColumnState !== "object") return normalized;
        var branchesById = {};
        normalizedBranches.forEach(function (branch) {
            branchesById[branch.id] = branch;
        });
        Object.keys(rawColumnState).forEach(function (nodeKey) {
            var moduleId = normalizeSnapshotNodeModuleId(nodeKey, targetModuleId, branchesById);
            if (!moduleId) return;
            var rawEntry = rawColumnState[nodeKey];
            var nextEntry = defaultColumnState(nodeKey === targetKey());
            if (rawEntry && typeof rawEntry === "object") {
                nextEntry.expanded = !!rawEntry.expanded;
                nextEntry.openSubmoduleIds = normalizeSnapshotSubmoduleIdMap(rawEntry.openSubmoduleIds, moduleId);
                nextEntry.hiddenSubmoduleIds = normalizeSnapshotSubmoduleIdMap(rawEntry.hiddenSubmoduleIds, moduleId);
                nextEntry.submoduleSortKeys = normalizeSnapshotSubmoduleSortKeys(rawEntry.submoduleSortKeys, moduleId);
            }
            normalized[nodeKey] = nextEntry;
        });
        return normalized;
    }
    function normalizeSnapshotMessageSortKeys(rawMessageSortKeys) {
        var normalized = {};
        if (!rawMessageSortKeys || typeof rawMessageSortKeys !== "object") return normalized;
        Object.keys(rawMessageSortKeys).forEach(function (key) {
            if (!key) return;
            var parsed = normalizeFiniteNumber(rawMessageSortKeys[key]);
            if (parsed == null) return;
            normalized[key] = parsed;
        });
        return normalized;
    }
    function normalizeSnapshotState(snap) {
        var source = snap && typeof snap === "object" ? snap : {};
        var targetModuleId = normalizeTargetModuleId(source.targetModuleId);
        var branches = normalizeSnapshotBranches(source.branches, targetModuleId);
        var maxBranchId = branches.reduce(function (maxId, branch) {
            return Math.max(maxId, branch.id);
        }, 0);
        var requestedNextBranchId = normalizePositiveInt(source.nextBranchId);
        return {
            targetModuleId: targetModuleId,
            branches: branches,
            nextBranchId: requestedNextBranchId && requestedNextBranchId > maxBranchId
                ? requestedNextBranchId
                : (maxBranchId + 1),
            columnState: normalizeSnapshotColumnState(source.columnState, targetModuleId, branches),
            messageSortKeys: normalizeSnapshotMessageSortKeys(source.messageSortKeys),
        };
    }
    function restoreState(snap) {
        if (importHydrationJob && importHydrationJob.rafId != null) {
            cancelAnimationFrame(importHydrationJob.rafId);
        }
        importHydrationJob = null;
        setImportHydrating(false);
        state = normalizeSnapshotState(snap);
        pendingCenterTarget = true;
        setDirtyState(false);
        render();
    }
    function validateImportedSnapshotShape(snap) {
        if (!isPlainObject(snap)) {
            return {
                isValid: false,
                reason: "Snapshot JSON must be an object.",
            };
        }
        var hasKnownField = false;
        ["targetModuleId", "branches", "nextBranchId", "columnState", "messageSortKeys"].forEach(function (key) {
            if (Object.prototype.hasOwnProperty.call(snap, key)) hasKnownField = true;
        });
        if (!hasKnownField) {
            return {
                isValid: false,
                reason: "Snapshot JSON is missing expected fields.",
            };
        }
        if (Object.prototype.hasOwnProperty.call(snap, "branches") && !Array.isArray(snap.branches)) {
            return {
                isValid: false,
                reason: "Snapshot field \"branches\" must be an array.",
            };
        }
        if (Object.prototype.hasOwnProperty.call(snap, "columnState") && !isPlainObject(snap.columnState)) {
            return {
                isValid: false,
                reason: "Snapshot field \"columnState\" must be an object.",
            };
        }
        if (Object.prototype.hasOwnProperty.call(snap, "messageSortKeys") && !isPlainObject(snap.messageSortKeys)) {
            return {
                isValid: false,
                reason: "Snapshot field \"messageSortKeys\" must be an object.",
            };
        }
        return {
            isValid: true,
            reason: "",
        };
    }
    function hydrateImportedSnapshot(snap) {
        var normalized = normalizeSnapshotState(snap);
        var allBranches = normalized.branches.slice();
        if (importHydrationJob && importHydrationJob.rafId != null) {
            cancelAnimationFrame(importHydrationJob.rafId);
        }
        importHydrationJob = {
            rafId: null,
        };
        state = {
            targetModuleId: normalized.targetModuleId,
            branches: [],
            nextBranchId: normalized.nextBranchId,
            columnState: {},
            messageSortKeys: {},
        };
        pendingCenterTarget = true;
        setDirtyState(false);
        populateTargetSelect();
        refreshNavigationUi();
        renderSidebarTargets();
        setImportHydrating(true);
        render();

        var nextIndex = 0;
        var chunkSize = allBranches.length >= 1200 ? 220 : 120;
        function finalizeHydration() {
            state.columnState = normalized.columnState;
            state.messageSortKeys = normalized.messageSortKeys;
            pendingCenterTarget = true;
            render();
            setImportHydrating(false);
            importHydrationJob = null;
        }
        function appendChunk() {
            if (!importHydrationJob) return;
            var endIndex = Math.min(nextIndex + chunkSize, allBranches.length);
            for (; nextIndex < endIndex; nextIndex++) {
                state.branches.push(allBranches[nextIndex]);
            }
            render();
            if (nextIndex < allBranches.length) {
                importHydrationJob.rafId = requestAnimationFrame(appendChunk);
                return;
            }
            finalizeHydration();
        }
        if (!allBranches.length) {
            finalizeHydration();
            return;
        }
        importHydrationJob.rafId = requestAnimationFrame(appendChunk);
    }
    function confirmSaveBeforeTargetSwitch(nextModuleId) {
        if (!nextModuleId || nextModuleId === state.targetModuleId) return true;
        if (!uiState.isDirty) return true;
        var shouldSave = confirm("You have unsaved changes. Save before switching targets?\n\nOK: Save first\nCancel: Continue without saving");
        if (shouldSave && !commands.savePath()) {
            refreshNavigationUi();
            return false;
        }
        return true;
    }
    function confirmSaveBeforeViewSwitch(switchLabel) {
        if (!uiState.isDirty) return true;
        var label = switchLabel || "view";
        var shouldSave = confirm("You have unsaved changes. Save before switching " + label + "?\n\nOK: Save first\nCancel: Continue without saving");
        if (shouldSave && !commands.savePath()) {
            refreshNavigationUi();
            return false;
        }
        return true;
    }

    function centerDiagramTarget() {
        centerTarget();
        repositionLines();
    }

    var commands = {
        selectTarget: function (moduleId) {
            if (!moduleId || moduleId === state.targetModuleId) {
                refreshNavigationUi();
                return false;
            }
            if (!confirmSaveBeforeTargetSwitch(moduleId)) return false;
            setSavedPathSelection("");
            setTarget(moduleId);
            return true;
        },
        newPath: function () {
            setSavedPathSelection("");
            setTarget(state.targetModuleId);
        },
        savePath: function () {
            var name = selectedSavedPathName();
            if (!name) {
                return commands.savePathAs();
            }
            var stored = loadStored();
            stored[name] = snapshotState();
            if (!saveStored(stored)) return false;
            refreshSavedPathsDropdown();
            setSavedPathSelection(name);
            setDirtyState(false);
            return true;
        },
        savePathAs: function () {
            var name = prompt(FLOWJOB_PRODUCT_MODE ? "Save current display as:" : "Save current path as:");
            if (name == null) return false;
            name = normalizeSavedPathName(name);
            if (!name) {
                alert(FLOWJOB_PRODUCT_MODE ? "Display name cannot be empty." : "Saved path name cannot be empty.");
                return false;
            }
            var stored = loadStored();
            var existingName = matchingSavedPathName(stored, name);
            if (existingName && !confirm("Saved path \"" + existingName + "\" already exists. Overwrite?")) {
                return false;
            }
            if (existingName) name = existingName;
            stored[name] = snapshotState();
            if (!saveStored(stored)) return false;
            refreshSavedPathsDropdown();
            setSavedPathSelection(name);
            setDirtyState(false);
            return true;
        },
        loadPath: function (name) {
            var selected = name || selectedSavedPathName();
            if (!selected) return false;
            var stored = loadStored();
            if (!stored[selected]) return false;
            setSavedPathSelection(selected);
            restoreState(stored[selected]);
            return true;
        },
        deletePath: function (name) {
            var selected = name || selectedSavedPathName();
            if (!selected) return false;
            if (!confirm((FLOWJOB_PRODUCT_MODE ? "Delete display \"" : "Delete saved path \"") + selected + "\"?")) return false;
            var stored = loadStored();
            delete stored[selected];
            if (!saveStored(stored)) return false;
            refreshSavedPathsDropdown();
            if (currentInteractionMode() === "read") {
                if (selectedSavedPathName()) commands.loadPath(selectedSavedPathName());
                else setSavedPathSelection("");
                return true;
            }
            setSavedPathSelection("");
            return true;
        },
        exportPath: function () {
            var snap = snapshotState();
            var selected = selectedSavedPathName();
            var exported = FLOWJOB_PRODUCT_MODE ? displayDocument(selected, snap) : snap;
            var json = JSON.stringify(exported, null, 2);
            var fileBase = selected || state.targetModuleId || "flow-map-path";
            if (!downloadTextFile(fileBase + ".json", json)) {
                prompt("Exported path JSON:", json);
            }
        },
        exportFlow: function () {
            if (!FLOWJOB_META) return false;
            var selected = selectedSavedPathName();
            var display = displayDocument(selected, snapshotState());
            var html = standaloneFlowHtml(display);
            if (!html) return false;
            var fileBase = selected || state.targetModuleId || "flow";
            return downloadTextFile(fileBase + ".html", html, "text/html;charset=utf-8");
        },
        importPath: function () {
            var importFile = document.getElementById("import-file");
            importFile.value = "";
            importFile.click();
        },
        centerTarget: function () {
            centerDiagramTarget();
        },
        detailFilter: function (filter) {
            setDetailFilter(filter);
            saveDetailFilterPreference(filter);
        },
        interactionMode: function (mode, shouldPersist) {
            uiState.interactionMode = INTERACTION_MODE_LABELS[mode] ? mode : "edit";
            if (uiState.interactionMode === "read") {
                uiState.sidebarPanel = "paths";
                activateReadonlySavedPath();
                clearOpenSubmoduleSelections();
                setModulesSelectedOnly();
            }
            if (shouldPersist !== false) saveInteractionModePreference(uiState.interactionMode);
            syncInteractionModeUi();
            if (uiReady) render();
        },
        layoutMode: function (mode, shouldPersist) {
            var nextMode = LAYOUT_LABELS[mode] ? mode : "top";
            if (nextMode !== uiState.layoutMode && !confirmSaveBeforeViewSwitch("layouts")) return false;
            uiState.layoutMode = nextMode;
            if (shouldPersist !== false) saveLayoutPreference(uiState.layoutMode);
            syncLayoutModeUi();
            if (uiReady) render();
            return true;
        },
        showSidebarPanel: function (panel) {
            var nextPanel = currentInteractionMode() === "read" ? "paths" : (panel === "paths" ? "paths" : "target");
            if (nextPanel !== uiState.sidebarPanel && !confirmSaveBeforeViewSwitch("sidebar panels")) return false;
            uiState.sidebarPanel = nextPanel;
            syncLayoutModeUi();
            return true;
        },
        theme: function (pref) {
            var nextPref = THEME_LABELS[pref] ? pref : "system";
            if (nextPref !== themePreference && !confirmSaveBeforeViewSwitch("themes")) return false;
            applyThemePreference(pref);
            return true;
        },
    };

    function getFileMenuItems() {
        var items = [
            { label: FLOWJOB_PRODUCT_MODE ? "New Display" : "New Path", onclick: commands.newPath },
            { label: "Save", onclick: commands.savePath },
            { label: "Save As...", onclick: commands.savePathAs },
            { label: FLOWJOB_PRODUCT_MODE ? "Delete Display" : "Delete Saved Path", disabled: !selectedSavedPathName(), onclick: function () { commands.deletePath(); } },
            { separator: true },
            { label: FLOWJOB_PRODUCT_MODE ? "Import Display JSON..." : "Import JSON...", onclick: commands.importPath },
            { label: FLOWJOB_PRODUCT_MODE ? "Export Display JSON" : "Export JSON", onclick: commands.exportPath },
        ];
        if (FLOWJOB_PRODUCT_MODE) items.push({ label: "Export Flow", onclick: commands.exportFlow });
        return items;
    }

    function getEditMenuItems() {
        return [
            {
                label: INTERACTION_MODE_LABELS.edit,
                checked: currentInteractionMode() === "edit",
                onclick: function () { commands.interactionMode("edit"); },
            },
            {
                label: INTERACTION_MODE_LABELS.read,
                checked: currentInteractionMode() === "read",
                onclick: function () { commands.interactionMode("read"); },
            },
        ];
    }

    function getViewMenuItems() {
        return [
            { label: "Center Target", onclick: commands.centerTarget },
            { separator: true },
            { label: "Layout: " + LAYOUT_LABELS.top, checked: currentLayoutMode() === "top", onclick: function () { commands.layoutMode("top"); } },
            { label: "Layout: " + LAYOUT_LABELS.sidebar, checked: currentLayoutMode() === "sidebar", onclick: function () { commands.layoutMode("sidebar"); } },
            { separator: true },
        ].concat(getThemeMenuItems().map(function (item) {
            return {
                label: "Theme: " + item.label,
                checked: item.checked,
                onclick: item.onclick,
            };
        }));
    }

    function getThemeMenuItems() {
        return ["light", "dark", "system"].map(function (pref) {
            return {
                label: THEME_LABELS[pref],
                checked: themePreference === pref,
                onclick: function () { commands.theme(pref); },
            };
        });
    }

    function openToolbarMenu(triggerEl, items, alignRight) {
        if (!triggerEl) return;
        if (menuEl && menuTriggerEl === triggerEl) {
            closeContextMenu();
            return;
        }
        showAnchoredMenu(triggerEl, items, {
            triggerEl: triggerEl,
            align: alignRight ? "right" : "left",
            className: "is-toolbar-menu",
        });
    }

    function bindToolbarMenu(triggerId, itemsFn, alignRight) {
        var triggerEl = document.getElementById(triggerId);
        if (!triggerEl) return;
        if (triggerEl.dataset.toolbarMenuBound === "true") return;
        triggerEl.dataset.toolbarMenuBound = "true";
        triggerEl.addEventListener("click", function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            openToolbarMenu(triggerEl, itemsFn(), alignRight);
        });
        triggerEl.addEventListener("mouseenter", function () {
            if (!menuEl || !menuTriggerEl || menuTriggerEl === triggerEl) return;
            openToolbarMenu(triggerEl, itemsFn(), alignRight);
        });
    }

    function initToolbar() {
        var targetSel = document.getElementById("target-select");
        var savedPathsSel = document.getElementById("saved-paths");
        var detailFilterTrigger = document.getElementById("detail-filter-trigger");
        var detailFilterPanel = document.getElementById("detail-filter-panel");
        var sidebarDetailFilterSel = document.getElementById("sidebar-detail-filter");
        var sidebarTargetToggle = document.getElementById("sidebar-show-target");
        var sidebarPathsToggle = document.getElementById("sidebar-show-paths");
        var importFile = document.getElementById("import-file");
        populateTargetSelect();
        syncDetailFilterUi();
        if (targetSel) {
            if (targetSel.dataset.toolbarBound !== "true") {
                targetSel.dataset.toolbarBound = "true";
                targetSel.addEventListener("change", function () { commands.selectTarget(targetSel.value); });
            }
        }
        if (savedPathsSel) {
            if (savedPathsSel.dataset.toolbarBound !== "true") {
                savedPathsSel.dataset.toolbarBound = "true";
                savedPathsSel.addEventListener("change", function () {
                    setSavedPathSelection(savedPathsSel.value);
                    if (savedPathsSel.value) commands.loadPath(savedPathsSel.value);
                });
            }
        }
        if (detailFilterTrigger) {
            if (detailFilterTrigger.dataset.toolbarBound !== "true") {
                detailFilterTrigger.dataset.toolbarBound = "true";
                detailFilterTrigger.addEventListener("click", function (ev) {
                    ev.preventDefault();
                    ev.stopPropagation();
                    toggleToolbarDetailFilterPanel();
                });
            }
        }
        if (sidebarDetailFilterSel) {
            if (sidebarDetailFilterSel.dataset.toolbarBound !== "true") {
                sidebarDetailFilterSel.dataset.toolbarBound = "true";
                sidebarDetailFilterSel.addEventListener("change", function () {
                    commands.detailFilter(selectedValuesFromSelect(sidebarDetailFilterSel));
                });
            }
        }
        if (sidebarTargetToggle) {
            if (sidebarTargetToggle.dataset.toolbarBound !== "true") {
                sidebarTargetToggle.dataset.toolbarBound = "true";
                sidebarTargetToggle.addEventListener("click", function () {
                    commands.showSidebarPanel("target");
                });
            }
        }
        if (sidebarPathsToggle) {
            if (sidebarPathsToggle.dataset.toolbarBound !== "true") {
                sidebarPathsToggle.dataset.toolbarBound = "true";
                sidebarPathsToggle.addEventListener("click", function () {
                    commands.showSidebarPanel("paths");
                });
            }
        }
        bindToolbarMenu("menu-file", getFileMenuItems, false);
        bindToolbarMenu("menu-edit", getEditMenuItems, false);
        bindToolbarMenu("menu-view", getViewMenuItems, false);
        bindToolbarMenu("sidebar-menu-file", getFileMenuItems, false);
        bindToolbarMenu("sidebar-menu-edit", getEditMenuItems, false);
        bindToolbarMenu("sidebar-menu-view", getViewMenuItems, false);
        if (importFile && importFile.dataset.toolbarBound !== "true") {
            importFile.dataset.toolbarBound = "true";
            importFile.addEventListener("change", function () {
                var file = importFile.files && importFile.files[0];
                if (!file) return;
                activeImportRequestId += 1;
                var importRequestId = activeImportRequestId;
                if (activeImportReader && activeImportReader.readyState === 1) {
                    try {
                        activeImportReader.abort();
                    } catch (abortError) { /* ignore */ }
                }
                var reader = new FileReader();
                activeImportReader = reader;
                var handled = false;
                function completeImportSelection() {
                    if (importRequestId !== activeImportRequestId) return;
                    activeImportReader = null;
                    importFile.value = "";
                }
                function failImportRead(message) {
                    if (handled) return;
                    if (importRequestId !== activeImportRequestId) return;
                    handled = true;
                    alert("Failed to import JSON: " + message);
                    showAppStatus("Import failed: " + message);
                    setImportHydrating(false);
                    completeImportSelection();
                }
                if (typeof file.size === "number" && file.size > MAX_IMPORT_FILE_BYTES) {
                    failImportRead(importTooLargeMessage(file.size));
                    return;
                }
                reader.onload = function () {
                    if (handled) return;
                    if (importRequestId !== activeImportRequestId) return;
                    setImportHydrating(true);
                    window.setTimeout(function () {
                        if (handled) return;
                        if (importRequestId !== activeImportRequestId) return;
                        try {
                            var rawText = typeof reader.result === "string"
                                ? reader.result
                                : String(reader.result || "");
                            if (rawText.length > MAX_IMPORT_TEXT_LENGTH) {
                                throw new Error(importTooLargeMessage(rawText.length));
                            }
                            var imported = importedDisplayDocument(JSON.parse(rawText));
                            var snap = imported.snapshot;
                            var validation = validateImportedSnapshotShape(snap);
                            if (!validation.isValid) {
                                throw new Error(validation.reason);
                            }
                            if (imported.name) {
                                var stored = loadStored();
                                stored[imported.name] = snap;
                                if (saveStored(stored)) {
                                    refreshSavedPathsDropdown();
                                    setSavedPathSelection(imported.name);
                                }
                            }
                            hydrateImportedSnapshot(snap);
                        } catch (e) {
                            failImportRead(e && e.message ? e.message : String(e));
                            return;
                        }
                        handled = true;
                        completeImportSelection();
                    }, 0);
                };
                reader.onerror = function () {
                    if (importRequestId !== activeImportRequestId) return;
                    var readerMessage = reader.error && reader.error.message
                        ? reader.error.message
                        : "Could not read the selected file.";
                    failImportRead(readerMessage);
                };
                reader.onabort = function () {
                    if (importRequestId !== activeImportRequestId) return;
                    failImportRead("Import canceled before the file could be read.");
                };
                try {
                    reader.readAsText(file);
                } catch (e) {
                    failImportRead(e && e.message ? e.message : String(e));
                }
            });
        }
    }

    /* FLOWJOB_TEST_API_START */
    if (!FLOWJOB_META || FLOWJOB_META.testMode === true) {
    var testApi = {
        constants: {
            STORAGE_KEY: STORAGE_KEY,
            THEME_STORAGE_KEY: THEME_STORAGE_KEY,
            LAYOUT_STORAGE_KEY: LAYOUT_STORAGE_KEY,
            INTERACTION_MODE_STORAGE_KEY: INTERACTION_MODE_STORAGE_KEY,
            DETAIL_FILTER_STORAGE_KEY: DETAIL_FILTER_STORAGE_KEY,
        },
        data: DATA,
        commands: commands,
        functions: {},
        functionNames: [],
        callCounts: {},
        getState: function () {
            return state;
        },
        setState: function (nextState) {
            state = cloneData(nextState);
            return state;
        },
        resetState: function (moduleId) {
            state = defaultState(moduleId || firstModuleId());
            var targetSelect = document.getElementById("target-select");
            if (targetSelect) targetSelect.value = state.targetModuleId;
            return state;
        },
        setData: function (nextData, options) {
            initializeData(nextData || DEFAULT_MAP_DATA);
            testApi.data = DATA;
            state = defaultState((options && options.targetModuleId) || firstModuleId());
            if (!(options && options.preserveDetailFilter)) {
                uiState.detailFilterLevels = DETAIL_FILTER_OPTIONS.slice();
            } else {
                uiState.detailFilterLevels = normalizeDetailFilterLevels(uiState.detailFilterLevels);
            }
            setDirtyState(false);
            pendingCenterTarget = true;
            populateTargetSelect();
            syncDetailFilterUi();
            refreshNavigationUi();
            renderSidebarTargets();
            render();
            return DATA;
        },
        resetData: function (options) {
            return testApi.setData(DEFAULT_MAP_DATA, options);
        },
        getThemePreference: function () {
            return themePreference;
        },
        setUiReady: function (value) {
            uiReady = !!value;
            return uiReady;
        },
        getUiReady: function () {
            return uiReady;
        },
        getDiagramEl: function () {
            return diagramEl;
        },
        setDiagramEl: function (nextDiagramEl) {
            diagramEl = nextDiagramEl;
            bindDiagramBackgroundPan();
            return diagramEl;
        },
        getFrameState: function () {
            return cloneData(frameState);
        },
        setFrameState: function (nextFrameState) {
            frameState = cloneData(nextFrameState || {
                isOpen: false,
                title: "No selection",
                url: "",
            });
            renderFramePanel();
            return frameState;
        },
        getFramePanelEl: function () {
            return framePanelEl;
        },
        getFramePanelIframeEl: function () {
            return framePanelIframeEl;
        },
        getActiveLines: function () {
            return activeLines;
        },
        setActiveLines: function (nextActiveLines) {
            activeLines = nextActiveLines || [];
            return activeLines;
        },
        getMenuEl: function () {
            return menuEl;
        },
        getMenuTriggerEl: function () {
            return menuTriggerEl;
        },
        resetCallCounts: function () {
            testApi.callCounts = {};
        },
    };
    Object.keys({
        getModule: getModule,
        getFlow: getFlow,
        getSubmodule: getSubmodule,
        flowsForSubmodule: flowsForSubmodule,
        sortedJoin: sortedJoin,
        cssEscape: cssEscape,
        getModuleTypeDef: getModuleTypeDef,
        getRelationTypeDef: getRelationTypeDef,
        hexToRgba: hexToRgba,
        colorWithAlpha: colorWithAlpha,
        normalizeViewUrl: normalizeViewUrl,
        normalizeDetailLevel: normalizeDetailLevel,
        detailLevelLabel: detailLevelLabel,
        effectiveDetailLevel: effectiveDetailLevel,
        normalizeDetailFilterLevels: normalizeDetailFilterLevels,
        currentDetailFilter: currentDetailFilter,
        matchesDetailFilter: matchesDetailFilter,
        filterFlowsByDetail: filterFlowsByDetail,
        ensureSortKeys: ensureSortKeys,
        currentTheme: currentTheme,
        moduleStyle: moduleStyle,
        relationTone: relationTone,
        flowPillStyle: flowPillStyle,
        lineStyleForRelation: lineStyleForRelation,
        defaultColumnState: defaultColumnState,
        defaultState: defaultState,
        cloneData: cloneData,
        nodeKeyForBranch: nodeKeyForBranch,
        targetKey: targetKey,
        primaryBranchId: primaryBranchId,
        visualNodeKeyForBranchId: visualNodeKeyForBranchId,
        mergedBranchGroup: mergedBranchGroup,
        parentKeyOf: parentKeyOf,
        branchSignature: branchSignature,
        buildLayout: buildLayout,
        getColState: getColState,
        anchorSubmodulesFor: anchorSubmodulesFor,
        setTarget: setTarget,
        toggleSubmodule: toggleSubmodule,
        toggleModuleExpansion: toggleModuleExpansion,
        findBranchBySig: findBranchBySig,
        findBranchById: findBranchById,
        edgeContextKey: edgeContextKey,
        branchEdgeContextKey: branchEdgeContextKey,
        findBranchByEdgeContext: findBranchByEdgeContext,
        adjacentNodeKeysForEntry: adjacentNodeKeysForEntry,
        findExistingRenderedEdgeBranch: findExistingRenderedEdgeBranch,
        prospectiveEdgeContextKey: prospectiveEdgeContextKey,
        groupEntryIdentityFromContext: groupEntryIdentityFromContext,
        groupEntryIdentity: groupEntryIdentity,
        findExistingBranchForEntry: findExistingBranchForEntry,
        findExistingBranchesCoveringFlowIds: findExistingBranchesCoveringFlowIds,
        canonicalDestinationModuleId: canonicalDestinationModuleId,
        removeBranchCascade: removeBranchCascade,
        createBranch: createBranch,
        groupedEntryBranchIds: groupedEntryBranchIds,
        groupedEntryCoveredFlowIds: groupedEntryCoveredFlowIds,
        togglePick: togglePick,
        openGroupedEntry: openGroupedEntry,
        siblingBranchesInColumn: siblingBranchesInColumn,
        canMoveBranch: canMoveBranch,
        mergeableSiblingBranch: mergeableSiblingBranch,
        canMergeBranch: canMergeBranch,
        moveBranch: moveBranch,
        mergeColumnStateInto: mergeColumnStateInto,
        matchingChildBranch: matchingChildBranch,
        removeBranchWithoutCascade: removeBranchWithoutCascade,
        mergeBranchTree: mergeBranchTree,
        mergeBranch: mergeBranch,
        placeBranchAfter: placeBranchAfter,
        detachBranchFromMergedGroup: detachBranchFromMergedGroup,
        promoteMergedBranch: promoteMergedBranch,
        removeBranchPreservingMerged: removeBranchPreservingMerged,
        branchAnchorsSubmodule: branchAnchorsSubmodule,
        branchOwnsSubmodule: branchOwnsSubmodule,
        flowIdsForSubmoduleOnBranch: flowIdsForSubmoduleOnBranch,
        ownedSubmoduleIdsForBranch: ownedSubmoduleIdsForBranch,
        ownedSubmoduleIdsForGroup: ownedSubmoduleIdsForGroup,
        applyMergedStateToOwnedSubmodules: applyMergedStateToOwnedSubmodules,
        splitCandidateBranchForSubmodule: splitCandidateBranchForSubmodule,
        splitContextForSubmodule: splitContextForSubmodule,
        splitBranchOffSubmodule: splitBranchOffSubmodule,
        moveSubmoduleToModuleCopy: moveSubmoduleToModuleCopy,
        removeModuleGroupByBranch: removeModuleGroupByBranch,
        removeModuleByBranch: removeModuleByBranch,
        ensureSubmoduleSortKeys: ensureSubmoduleSortKeys,
        moveSubmoduleInView: moveSubmoduleInView,
        messageEntryKey: messageEntryKey,
        naturalMessageEntryCompare: naturalMessageEntryCompare,
        ensureMessageSortKeys: ensureMessageSortKeys,
        messageEntryCompare: messageEntryCompare,
        moveMessageInView: moveMessageInView,
        nodeKeyForBranchObj: nodeKeyForBranchObj,
        branchTouchesSubmoduleOnNode: branchTouchesSubmoduleOnNode,
        hideSubmodule: hideSubmodule,
        closeContextMenu: closeContextMenu,
        openContextMenuForEvent: openContextMenuForEvent,
        showContextMenu: showContextMenu,
        showAnchoredMenu: showAnchoredMenu,
        withLongPress: withLongPress,
        clearLines: clearLines,
        repositionLines: repositionLines,
        makeLine: makeLine,
        highlightLinesForSubmodule: highlightLinesForSubmodule,
        dimColor: dimColor,
        isDiagramBackgroundPanTarget: isDiagramBackgroundPanTarget,
        beginDiagramBackgroundPan: beginDiagramBackgroundPan,
        moveDiagramBackgroundPan: moveDiagramBackgroundPan,
        endDiagramBackgroundPan: endDiagramBackgroundPan,
        el: el,
        moduleViewData: moduleViewData,
        submoduleViewData: submoduleViewData,
        flowGroupViewData: flowGroupViewData,
        renderFramePanel: renderFramePanel,
        openFramePanel: openFramePanel,
        closeFramePanel: closeFramePanel,
        render: render,
        centerTarget: centerTarget,
        renderModuleNode: renderModuleNode,
        renderSubmodule: renderSubmodule,
        renderGapColumn: renderGapColumn,
        groupFlows: groupFlows,
        renderFlowPill: renderFlowPill,
        buildDataSelector: buildDataSelector,
        findDiagramEl: findDiagramEl,
        findSubmoduleEl: findSubmoduleEl,
        findPillEl: findPillEl,
        drawLines: drawLines,
        loadStored: loadStored,
        saveStored: saveStored,
        loadDetailFilterPreference: loadDetailFilterPreference,
        saveDetailFilterPreference: saveDetailFilterPreference,
        loadThemePreference: loadThemePreference,
        saveThemePreference: saveThemePreference,
        loadLayoutPreference: loadLayoutPreference,
        saveLayoutPreference: saveLayoutPreference,
        loadInteractionModePreference: loadInteractionModePreference,
        saveInteractionModePreference: saveInteractionModePreference,
        resolveTheme: resolveTheme,
        selectedSavedPathName: selectedSavedPathName,
        setSavedPathSelection: setSavedPathSelection,
        updateThemeButton: updateThemeButton,
        applyThemePreference: applyThemePreference,
        refreshSavedPathsDropdown: refreshSavedPathsDropdown,
        syncDetailFilterUi: syncDetailFilterUi,
        detailFilterSummaryLabel: detailFilterSummaryLabel,
        selectedValuesFromToolbarDetailPanel: selectedValuesFromToolbarDetailPanel,
        selectedValuesFromDetailFilterPanel: selectedValuesFromDetailFilterPanel,
        setToolbarDetailFilterPanelOpen: setToolbarDetailFilterPanelOpen,
        toggleToolbarDetailFilterPanel: toggleToolbarDetailFilterPanel,
        selectedValuesFromSelect: selectedValuesFromSelect,
        setDetailFilter: setDetailFilter,
        snapshotState: snapshotState,
        restoreState: restoreState,
        centerDiagramTarget: centerDiagramTarget,
        getFileMenuItems: getFileMenuItems,
        getEditMenuItems: getEditMenuItems,
        getViewMenuItems: getViewMenuItems,
        getThemeMenuItems: getThemeMenuItems,
        openToolbarMenu: openToolbarMenu,
        bindToolbarMenu: bindToolbarMenu,
        initToolbar: initToolbar,
    }).forEach(function (name) {
        var fn = {
            getModule: getModule,
            getFlow: getFlow,
            getSubmodule: getSubmodule,
            flowsForSubmodule: flowsForSubmodule,
            sortedJoin: sortedJoin,
            cssEscape: cssEscape,
            getModuleTypeDef: getModuleTypeDef,
            getRelationTypeDef: getRelationTypeDef,
            hexToRgba: hexToRgba,
            colorWithAlpha: colorWithAlpha,
            normalizeViewUrl: normalizeViewUrl,
            normalizeDetailLevel: normalizeDetailLevel,
            detailLevelLabel: detailLevelLabel,
            effectiveDetailLevel: effectiveDetailLevel,
            normalizeDetailFilterLevels: normalizeDetailFilterLevels,
            currentDetailFilter: currentDetailFilter,
            matchesDetailFilter: matchesDetailFilter,
            filterFlowsByDetail: filterFlowsByDetail,
            ensureSortKeys: ensureSortKeys,
            currentTheme: currentTheme,
            moduleStyle: moduleStyle,
            relationTone: relationTone,
            flowPillStyle: flowPillStyle,
            lineStyleForRelation: lineStyleForRelation,
            defaultColumnState: defaultColumnState,
            defaultState: defaultState,
            cloneData: cloneData,
            nodeKeyForBranch: nodeKeyForBranch,
            targetKey: targetKey,
            primaryBranchId: primaryBranchId,
            visualNodeKeyForBranchId: visualNodeKeyForBranchId,
            mergedBranchGroup: mergedBranchGroup,
            parentKeyOf: parentKeyOf,
            branchSignature: branchSignature,
            buildLayout: buildLayout,
            getColState: getColState,
            anchorSubmodulesFor: anchorSubmodulesFor,
            setTarget: setTarget,
            toggleSubmodule: toggleSubmodule,
            toggleModuleExpansion: toggleModuleExpansion,
            findBranchBySig: findBranchBySig,
            findBranchById: findBranchById,
            edgeContextKey: edgeContextKey,
            branchEdgeContextKey: branchEdgeContextKey,
            findBranchByEdgeContext: findBranchByEdgeContext,
            adjacentNodeKeysForEntry: adjacentNodeKeysForEntry,
            findExistingRenderedEdgeBranch: findExistingRenderedEdgeBranch,
            prospectiveEdgeContextKey: prospectiveEdgeContextKey,
            groupEntryIdentityFromContext: groupEntryIdentityFromContext,
            groupEntryIdentity: groupEntryIdentity,
            findExistingBranchForEntry: findExistingBranchForEntry,
            findExistingBranchesCoveringFlowIds: findExistingBranchesCoveringFlowIds,
            canonicalDestinationModuleId: canonicalDestinationModuleId,
            removeBranchCascade: removeBranchCascade,
            createBranch: createBranch,
            groupedEntryBranchIds: groupedEntryBranchIds,
            groupedEntryCoveredFlowIds: groupedEntryCoveredFlowIds,
            togglePick: togglePick,
            openGroupedEntry: openGroupedEntry,
            siblingBranchesInColumn: siblingBranchesInColumn,
            canMoveBranch: canMoveBranch,
            mergeableSiblingBranch: mergeableSiblingBranch,
            canMergeBranch: canMergeBranch,
            moveBranch: moveBranch,
            mergeColumnStateInto: mergeColumnStateInto,
            matchingChildBranch: matchingChildBranch,
            removeBranchWithoutCascade: removeBranchWithoutCascade,
            mergeBranchTree: mergeBranchTree,
            mergeBranch: mergeBranch,
            placeBranchAfter: placeBranchAfter,
            detachBranchFromMergedGroup: detachBranchFromMergedGroup,
            promoteMergedBranch: promoteMergedBranch,
            removeBranchPreservingMerged: removeBranchPreservingMerged,
            branchAnchorsSubmodule: branchAnchorsSubmodule,
            branchOwnsSubmodule: branchOwnsSubmodule,
            flowIdsForSubmoduleOnBranch: flowIdsForSubmoduleOnBranch,
            ownedSubmoduleIdsForBranch: ownedSubmoduleIdsForBranch,
            ownedSubmoduleIdsForGroup: ownedSubmoduleIdsForGroup,
            applyMergedStateToOwnedSubmodules: applyMergedStateToOwnedSubmodules,
            splitCandidateBranchForSubmodule: splitCandidateBranchForSubmodule,
            splitContextForSubmodule: splitContextForSubmodule,
            splitBranchOffSubmodule: splitBranchOffSubmodule,
            moveSubmoduleToModuleCopy: moveSubmoduleToModuleCopy,
            removeModuleGroupByBranch: removeModuleGroupByBranch,
            removeModuleByBranch: removeModuleByBranch,
            ensureSubmoduleSortKeys: ensureSubmoduleSortKeys,
            moveSubmoduleInView: moveSubmoduleInView,
            messageEntryKey: messageEntryKey,
            naturalMessageEntryCompare: naturalMessageEntryCompare,
            ensureMessageSortKeys: ensureMessageSortKeys,
            messageEntryCompare: messageEntryCompare,
            moveMessageInView: moveMessageInView,
            nodeKeyForBranchObj: nodeKeyForBranchObj,
            branchTouchesSubmoduleOnNode: branchTouchesSubmoduleOnNode,
            hideSubmodule: hideSubmodule,
            closeContextMenu: closeContextMenu,
            openContextMenuForEvent: openContextMenuForEvent,
            showContextMenu: showContextMenu,
            showAnchoredMenu: showAnchoredMenu,
            withLongPress: withLongPress,
            clearLines: clearLines,
            repositionLines: repositionLines,
            makeLine: makeLine,
            highlightLinesForSubmodule: highlightLinesForSubmodule,
            dimColor: dimColor,
            isDiagramBackgroundPanTarget: isDiagramBackgroundPanTarget,
            beginDiagramBackgroundPan: beginDiagramBackgroundPan,
            moveDiagramBackgroundPan: moveDiagramBackgroundPan,
            endDiagramBackgroundPan: endDiagramBackgroundPan,
            el: el,
            moduleViewData: moduleViewData,
            submoduleViewData: submoduleViewData,
            flowGroupViewData: flowGroupViewData,
            renderFramePanel: renderFramePanel,
            openFramePanel: openFramePanel,
            closeFramePanel: closeFramePanel,
            render: render,
            centerTarget: centerTarget,
            renderModuleNode: renderModuleNode,
            renderSubmodule: renderSubmodule,
            renderGapColumn: renderGapColumn,
            groupFlows: groupFlows,
            renderFlowPill: renderFlowPill,
            buildDataSelector: buildDataSelector,
            findDiagramEl: findDiagramEl,
            findSubmoduleEl: findSubmoduleEl,
            findPillEl: findPillEl,
            drawLines: drawLines,
            loadStored: loadStored,
            saveStored: saveStored,
            loadDetailFilterPreference: loadDetailFilterPreference,
            saveDetailFilterPreference: saveDetailFilterPreference,
            loadThemePreference: loadThemePreference,
            saveThemePreference: saveThemePreference,
            loadLayoutPreference: loadLayoutPreference,
            saveLayoutPreference: saveLayoutPreference,
            loadInteractionModePreference: loadInteractionModePreference,
            saveInteractionModePreference: saveInteractionModePreference,
            resolveTheme: resolveTheme,
            selectedSavedPathName: selectedSavedPathName,
            setSavedPathSelection: setSavedPathSelection,
            updateThemeButton: updateThemeButton,
            applyThemePreference: applyThemePreference,
            refreshSavedPathsDropdown: refreshSavedPathsDropdown,
            syncDetailFilterUi: syncDetailFilterUi,
            detailFilterSummaryLabel: detailFilterSummaryLabel,
            selectedValuesFromToolbarDetailPanel: selectedValuesFromToolbarDetailPanel,
            selectedValuesFromDetailFilterPanel: selectedValuesFromDetailFilterPanel,
            setToolbarDetailFilterPanelOpen: setToolbarDetailFilterPanelOpen,
            toggleToolbarDetailFilterPanel: toggleToolbarDetailFilterPanel,
            selectedValuesFromSelect: selectedValuesFromSelect,
            setDetailFilter: setDetailFilter,
            snapshotState: snapshotState,
            restoreState: restoreState,
            centerDiagramTarget: centerDiagramTarget,
            getFileMenuItems: getFileMenuItems,
            getEditMenuItems: getEditMenuItems,
            getViewMenuItems: getViewMenuItems,
            getThemeMenuItems: getThemeMenuItems,
            openToolbarMenu: openToolbarMenu,
            bindToolbarMenu: bindToolbarMenu,
            initToolbar: initToolbar,
        }[name];
        testApi.functionNames.push(name);
        testApi.functions[name] = function () {
            testApi.callCounts[name] = (testApi.callCounts[name] || 0) + 1;
            return fn.apply(null, arguments);
        };
    });
    window.__FLOW_MAP_TEST_API__ = testApi;
    }
    /* FLOWJOB_TEST_API_END */

    window.flowjob = {
        meta: FLOWJOB_META ? cloneData(FLOWJOB_META) : null,
        getCurrentDisplay: function (name) {
            return displayDocument(name || selectedSavedPathName(), snapshotState());
        },
        applyDisplay: function (display) {
            var imported = importedDisplayDocument(display);
            var validation = validateImportedSnapshotShape(imported.snapshot);
            if (!validation.isValid) throw new Error(validation.reason);
            if (imported.name) setSavedPathSelection(imported.name);
            restoreState(imported.snapshot);
            return true;
        },
        listDisplays: function () {
            return Object.keys(loadStored()).sort();
        },
        saveDisplay: function (name) {
            name = normalizeSavedPathName(name);
            if (!name) throw new Error("Display name cannot be empty.");
            var stored = loadStored();
            stored[name] = snapshotState();
            if (!saveStored(stored)) return false;
            refreshSavedPathsDropdown();
            setSavedPathSelection(name);
            setDirtyState(false);
            return true;
        },
        exportFlowHtml: function () {
            if (!FLOWJOB_META) throw new Error("Standalone export is only available in a generated flow.");
            return standaloneFlowHtml(displayDocument(selectedSavedPathName(), snapshotState()));
        },
    };

    document.addEventListener("DOMContentLoaded", function () {
        syncViewportCssVars();
        applyThemePreference(loadThemePreference(), false);
        initToolbar();
        commands.detailFilter(loadDetailFilterPreference());
        commands.interactionMode(loadInteractionModePreference(), false);
        commands.layoutMode(loadLayoutPreference(), false);
        var initialDisplay = window.FLOWJOB_INITIAL_DISPLAY;
        if (FLOWJOB_META && initialDisplay && initialDisplay.flowFingerprint === FLOWJOB_META.flowFingerprint
            && isPlainObject(initialDisplay.state)) {
            state = normalizeSnapshotState(initialDisplay.state);
            setSavedPathSelection(normalizeSavedPathName(initialDisplay.name));
            setDirtyState(false);
            pendingCenterTarget = true;
            refreshNavigationUi();
        }
        renderFramePanel();
        bindDiagramBackgroundPan();
        render();
        uiReady = true;
        diagramEl.addEventListener("scroll", scheduleRepositionLines, { passive: true });
        diagramEl.addEventListener("scroll", scheduleVirtualizedColumnRender, { passive: true });
        diagramEl.addEventListener("scroll", scheduleVirtualizedRowRender, { passive: true });
        diagramEl.addEventListener("scroll", scheduleVirtualizedPillRender, { passive: true });
    });
    window.addEventListener("resize", function () {
        syncViewportCssVars();
        syncTopLayoutOffset();
        if (pendingCenterTarget) centerTarget();
        if (virtualColumnRenderState.active || virtualRowRenderState.active || virtualPillRenderState.active) render();
        debounceRepositionLines(120);
    });
    if (window.visualViewport && window.visualViewport.addEventListener) {
        window.visualViewport.addEventListener("resize", function () {
            syncViewportCssVars();
            syncTopLayoutOffset();
        });
        window.visualViewport.addEventListener("scroll", function () {
            syncViewportCssVars();
            syncTopLayoutOffset();
        });
    }
    window.addEventListener("orientationchange", function () {
        syncViewportCssVars();
        syncTopLayoutOffset();
    });
    if (themeQuery) {
        var syncTheme = function () {
            if (themePreference === "system") applyThemePreference("system", false);
        };
        if (themeQuery.addEventListener) themeQuery.addEventListener("change", syncTheme);
        else if (themeQuery.addListener) themeQuery.addListener(syncTheme);
    }
})();

