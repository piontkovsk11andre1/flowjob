(function () {
    "use strict";

    var FIXTURE_MODULE_TYPES = {
        gateway: {
            label: "Fixture gateway",
            accent: "#1d4ed8",
        },
        storage: {
            label: "Fixture storage",
            accent: "#0f766e",
        },
        integration: {
            label: "Fixture integration",
            accent: "#9a3412",
        },
        domain: {
            label: "Fixture domain",
            accent: "#0f766e",
        },
    };
    var FIXTURE_RELATION_TYPES = {
        event: {
            label: "Event",
            filterLabel: "Events",
            hint: "Fixture event",
            color: "#2563eb",
            previewColor: "#93c5fd",
        },
        call: {
            label: "Call",
            filterLabel: "Calls",
            hint: "Fixture call",
            color: "#7c3aed",
            previewColor: "#c4b5fd",
        },
        read: {
            label: "Read",
            filterLabel: "Reads",
            hint: "Fixture read",
            color: "#0f766e",
            previewColor: "#99f6e4",
        },
        write: {
            label: "Write",
            filterLabel: "Writes",
            hint: "Fixture write",
            color: "#b45309",
            previewColor: "#fcd34d",
        },
        signal: {
            label: "Signal",
            filterLabel: "Signals",
            hint: "Fixture signal",
            color: "#0d9488",
            previewColor: "#5eead4",
        },
        batch: {
            label: "Batch",
            filterLabel: "Batches",
            hint: "Fixture batch",
            color: "#0f766e",
            previewColor: "#99f6e4",
        },
    };

    function pickDefinitions(source, keys) {
        var result = {};
        keys.forEach(function (key) {
            result[key] = source[key];
        });
        return result;
    }
    function fixtureSubmodule(id, name) {
        return { id: id, name: name };
    }
    function fixtureModule(id, name, type, submodules) {
        return {
            id: id,
            name: name,
            type: type,
            submodules: submodules,
        };
    }
    function fixtureFlow(id, type, relationType, fromModule, fromSubmodule, toModule, toSubmodule) {
        return {
            id: id,
            type: type,
            relationType: relationType,
            from: { module: fromModule, submodule: fromSubmodule },
            to: { module: toModule, submodule: toSubmodule },
        };
    }
    function buildFixture(moduleTypeKeys, relationTypeKeys, detailFilterOptions, modules, flows) {
        return {
            moduleTypes: pickDefinitions(FIXTURE_MODULE_TYPES, moduleTypeKeys),
            relationTypes: pickDefinitions(FIXTURE_RELATION_TYPES, relationTypeKeys),
            detailFilterOptions: detailFilterOptions,
            modules: modules,
            flows: flows,
        };
    }

    window.TEST_MAP_DATA_FIXTURES = {
        minimal: function () {
            return buildFixture(
                ["gateway", "storage"],
                ["call"],
                ["call"],
                [
                    fixtureModule("fixture_target", "Fixture Target", "gateway", [
                        fixtureSubmodule("start", "start()"),
                    ]),
                    fixtureModule("fixture_store", "Fixture Store", "storage", [
                        fixtureSubmodule("load", "load()"),
                    ]),
                ],
                [
                    fixtureFlow("fixture_f1", "load()", "call", "fixture_target", "start", "fixture_store", "load"),
                ]
            );
        },
        malformedImportData: function () {
            return buildFixture(
                ["gateway", "storage"],
                ["call"],
                ["call"],
                [
                    fixtureModule("fixture_source", "Fixture Source", "gateway", [
                        fixtureSubmodule("start", "start()"),
                    ]),
                    fixtureModule("fixture_dest", "Fixture Destination", "storage", [
                        fixtureSubmodule("work", "work()"),
                    ]),
                    { id: "fixture_broken_module", name: "Fixture Broken", type: "gateway", submodules: null },
                    { id: "fixture_partial_module", name: "Fixture Partial", type: "gateway", submodules: [null, { id: null, name: "broken" }, { name: "missing id" }] },
                ],
                [
                    fixtureFlow("fixture_valid", "work()", "call", "fixture_source", "start", "fixture_dest", "work"),
                    { id: "fixture_missing_from", type: "missingFrom", relationType: "call", to: { module: "fixture_dest", submodule: "work" } },
                    { id: "fixture_missing_to", type: "missingTo", relationType: "call", from: { module: "fixture_source", submodule: "start" } },
                    fixtureFlow("fixture_unknown_module", "unknownModule()", "call", "fixture_source", "start", "fixture_unknown", "work"),
                    fixtureFlow("fixture_unknown_submodule", "unknownSubmodule()", "call", "fixture_source", "start", "fixture_dest", "missing_sub"),
                    null,
                ]
            );
        },
        duplicateIdNormalization: function () {
            return buildFixture(
                ["gateway", "storage"],
                ["call"],
                ["call"],
                [
                    fixtureModule("dup_target", "Fixture Target First", "gateway", [
                        fixtureSubmodule("start", "start()"),
                        fixtureSubmodule("start", "start duplicate()"),
                        fixtureSubmodule("audit", "audit()"),
                    ]),
                    fixtureModule("dup_store", "Fixture Store", "storage", [
                        fixtureSubmodule("load", "load()"),
                        fixtureSubmodule("load", "load duplicate()"),
                    ]),
                    fixtureModule("dup_target", "Fixture Target Duplicate", "gateway", [
                        fixtureSubmodule("ghost", "ghost()"),
                    ]),
                ],
                [
                    fixtureFlow("dup_flow", "loadFirst()", "call", "dup_target", "start", "dup_store", "load"),
                    fixtureFlow("dup_flow", "loadDuplicate()", "call", "dup_target", "audit", "dup_store", "load"),
                    fixtureFlow("dup_flow_ghost", "ghostLoad()", "call", "dup_target", "ghost", "dup_store", "load"),
                    fixtureFlow("dup_flow_2", "auditLoad()", "call", "dup_target", "audit", "dup_store", "load"),
                ]
            );
        },
        mixedEndpointIds: function () {
            return buildFixture(
                ["gateway", "storage"],
                ["call"],
                ["call"],
                [
                    fixtureModule(101, "Numeric Source", "gateway", [
                        fixtureSubmodule(1, "start()"),
                    ]),
                    fixtureModule("202", "String Destination", "storage", [
                        fixtureSubmodule("2", "load()"),
                    ]),
                ],
                [
                    fixtureFlow("mixed_f1", "load()", "call", "101", "1", 202, 2),
                ]
            );
        },
        mixedFlowIds: function () {
            return buildFixture(
                ["gateway", "storage"],
                ["call"],
                ["call"],
                [
                    fixtureModule("flow_fixture_source", "Flow Fixture Source", "gateway", [
                        fixtureSubmodule("start", "start()"),
                    ]),
                    fixtureModule("flow_fixture_dest", "Flow Fixture Dest", "storage", [
                        fixtureSubmodule("load", "load()"),
                    ]),
                ],
                [
                    fixtureFlow(501, "load()", "call", "flow_fixture_source", "start", "flow_fixture_dest", "load"),
                ]
            );
        },
        reverseEdgeReadVisibility: function () {
            return buildFixture(
                ["gateway", "storage"],
                ["read", "write"],
                ["read", "write"],
                [
                    fixtureModule("fixture_orders", "Fixture CheckoutController", "gateway", [
                        fixtureSubmodule("validate_payment", "applyPaymentResult()"),
                    ]),
                    fixtureModule("fixture_store", "Fixture OrdersTable", "storage", [
                        fixtureSubmodule("read_order", "findOrder()"),
                        fixtureSubmodule("write_order", "updateOrderStatus()"),
                    ]),
                ],
                [
                    fixtureFlow("fixture_read", "findOrder()", "read", "fixture_orders", "validate_payment", "fixture_store", "read_order"),
                    fixtureFlow("fixture_write", "updateOrderStatus()", "write", "fixture_orders", "validate_payment", "fixture_store", "write_order"),
                ]
            );
        },
        incomingReadGroups: function () {
            return buildFixture(
                ["gateway", "storage", "integration"],
                ["read"],
                ["read"],
                [
                    fixtureModule("fixture_orders", "Fixture Orders", "gateway", [
                        fixtureSubmodule("validate_payment", "applyPaymentResult()"),
                        fixtureSubmodule("refresh_timeline", "refreshTimeline()"),
                    ]),
                    fixtureModule("fixture_shipping", "Fixture Shipping", "integration", [
                        fixtureSubmodule("schedule", "onOrderPlaced()"),
                    ]),
                    fixtureModule("fixture_store", "Fixture OrdersTable", "storage", [
                        fixtureSubmodule("read_order", "findOrder()"),
                    ]),
                ],
                [
                    fixtureFlow("fixture_read_a", "findOrder()", "read", "fixture_orders", "validate_payment", "fixture_store", "read_order"),
                    fixtureFlow("fixture_read_b", "findOrder()", "read", "fixture_shipping", "schedule", "fixture_store", "read_order"),
                    fixtureFlow("fixture_read_c", "findOrder()", "read", "fixture_orders", "refresh_timeline", "fixture_store", "read_order"),
                ]
            );
        },
        branchMoveOrdering: function () {
            return buildFixture(
                ["gateway", "integration", "domain"],
                ["call"],
                ["call"],
                [
                    fixtureModule("fixture_target", "Fixture Target", "domain", [
                        fixtureSubmodule("focus", "focus()"),
                    ]),
                    fixtureModule("fixture_payments", "PaymentsGateway", "integration", [
                        fixtureSubmodule("capture", "capturePayment()"),
                    ]),
                    fixtureModule("fixture_checkout", "CheckoutController", "gateway", [
                        fixtureSubmodule("submit", "submitOrder()"),
                    ]),
                    fixtureModule("fixture_inventory", "InventoryService", "domain", [
                        fixtureSubmodule("reserve", "reserveStock()"),
                    ]),
                ],
                [
                    fixtureFlow("move_payment", "capturePayment()", "call", "fixture_target", "focus", "fixture_payments", "capture"),
                    fixtureFlow("move_checkout", "submitOrder()", "call", "fixture_target", "focus", "fixture_checkout", "submit"),
                    fixtureFlow("move_inventory", "reserveStock()", "call", "fixture_target", "focus", "fixture_inventory", "reserve"),
                ]
            );
        },
        partialGroupedEntry: function () {
            return buildFixture(
                ["gateway", "storage"],
                ["read"],
                ["read"],
                [
                    fixtureModule("fixture_orders", "Fixture CheckoutController", "gateway", [
                        fixtureSubmodule("validate_payment", "applyPaymentResult()"),
                    ]),
                    fixtureModule("fixture_store", "Fixture OrdersTable", "storage", [
                        fixtureSubmodule("read_order", "findOrder()"),
                        fixtureSubmodule("read_projection", "findOrderProjection()"),
                    ]),
                ],
                [
                    fixtureFlow("partial_read_a", "findOrder()", "read", "fixture_orders", "validate_payment", "fixture_store", "read_order"),
                    fixtureFlow("partial_read_b", "findOrder()", "read", "fixture_orders", "validate_payment", "fixture_store", "read_projection"),
                ]
            );
        },
        customDetailOrder: function () {
            return buildFixture(
                ["gateway", "storage"],
                ["event", "call", "read", "write"],
                ["write", "event", "call", "read"],
                [
                    fixtureModule("fixture_detail_source", "Fixture Detail Source", "gateway", [
                        fixtureSubmodule("dispatch", "dispatch()"),
                    ]),
                    fixtureModule("fixture_detail_dest", "Fixture Detail Destination", "storage", [
                        fixtureSubmodule("store", "store()"),
                    ]),
                ],
                [
                    fixtureFlow("detail_call", "sendCall()", "call", "fixture_detail_source", "dispatch", "fixture_detail_dest", "store"),
                    fixtureFlow("detail_write", "saveRecord()", "write", "fixture_detail_source", "dispatch", "fixture_detail_dest", "store"),
                    fixtureFlow("detail_read_override", "readProjection()", "write", "fixture_detail_source", "dispatch", "fixture_detail_dest", "store"),
                ]
            );
        },
        customDetailMissingLevels: function () {
            var fixture = buildFixture(
                ["gateway", "storage"],
                ["event", "call", "read", "write"],
                ["read", "event"],
                [
                    fixtureModule("fixture_detail_source", "Fixture Detail Source", "gateway", [
                        fixtureSubmodule("dispatch", "dispatch()"),
                    ]),
                    fixtureModule("fixture_detail_dest", "Fixture Detail Destination", "storage", [
                        fixtureSubmodule("store", "store()"),
                    ]),
                ],
                [
                    fixtureFlow("missing_call_type", "sendCall()", "call", "fixture_detail_source", "dispatch", "fixture_detail_dest", "store"),
                    fixtureFlow("missing_read_type", "readRecord()", "read", "fixture_detail_source", "dispatch", "fixture_detail_dest", "store"),
                    fixtureFlow("missing_write_override", "saveRecord()", "write", "fixture_detail_source", "dispatch", "fixture_detail_dest", "store"),
                ]
            );
            fixture.flowTypeDetailLevels = {
                "sendCall()": "call",
                "readRecord()": "read",
                "saveRecord()": "write",
            };
            fixture.flows[2].detailLevel = "write";
            return fixture;
        },
        customDetailNonLegacyOptions: function () {
            var fixture = buildFixture(
                ["gateway", "storage"],
                ["call", "signal", "batch"],
                ["signal", "batch"],
                [
                    fixtureModule("fixture_detail_source", "Fixture Detail Source", "gateway", [
                        fixtureSubmodule("dispatch", "dispatch()"),
                    ]),
                    fixtureModule("fixture_detail_dest", "Fixture Detail Destination", "storage", [
                        fixtureSubmodule("store", "store()"),
                    ]),
                ],
                [
                    fixtureFlow("nonlegacy_call_type", "sendCall()", "call", "fixture_detail_source", "dispatch", "fixture_detail_dest", "store"),
                    fixtureFlow("nonlegacy_signal_type", "emitSignal()", "signal", "fixture_detail_source", "dispatch", "fixture_detail_dest", "store"),
                    fixtureFlow("nonlegacy_write_override", "saveRecord()", "call", "fixture_detail_source", "dispatch", "fixture_detail_dest", "store"),
                ]
            );
            fixture.flowTypeDetailLevels = {
                "sendCall()": "call",
                "emitSignal()": "signal",
            };
            fixture.flows[2].detailLevel = "write";
            return fixture;
        },
        largeGraphStress: function (options) {
            var moduleCount = options && options.moduleCount;
            if (!Number.isFinite(moduleCount) || moduleCount < 1) moduleCount = 18;
            moduleCount = Math.floor(moduleCount);
            var modules = [
                fixtureModule("stress_target", "Stress Target", "domain", [
                    fixtureSubmodule("orchestrate", "orchestrate()"),
                    fixtureSubmodule("audit", "audit()"),
                ]),
            ];
            var flows = [];
            var relationCycle = ["call", "read", "write"];
            for (var i = 1; i <= moduleCount; i++) {
                var moduleId = "stress_mod_" + i;
                modules.push(fixtureModule(moduleId, "Stress Module " + i, i % 2 ? "integration" : "gateway", [
                    fixtureSubmodule("inbound", "inbound" + i + "()"),
                    fixtureSubmodule("work", "work" + i + "()"),
                    fixtureSubmodule("emit", "emit" + i + "()"),
                ]));
                var relationType = relationCycle[(i - 1) % relationCycle.length];
                flows.push(fixtureFlow(
                    "stress_target_" + i,
                    "toModule" + i + "()",
                    relationType,
                    "stress_target",
                    "orchestrate",
                    moduleId,
                    "inbound"
                ));
                if (i < moduleCount) {
                    flows.push(fixtureFlow(
                        "stress_chain_" + i,
                        "chain" + i + "()",
                        relationCycle[i % relationCycle.length],
                        moduleId,
                        "work",
                        "stress_mod_" + (i + 1),
                        "inbound"
                    ));
                }
                flows.push(fixtureFlow(
                    "stress_audit_" + i,
                    "audit" + i + "()",
                    "call",
                    moduleId,
                    "emit",
                    "stress_target",
                    "audit"
                ));
            }
            return buildFixture(
                ["domain", "gateway", "integration", "storage"],
                ["call", "read", "write"],
                ["call", "read", "write"],
                modules,
                flows
            );
        },
        realisticLargeGraphStress: function () {
            return window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: 360 });
        },
        longLabelHighFanout: function (options) {
            var moduleCount = options && options.moduleCount;
            if (!Number.isFinite(moduleCount) || moduleCount < 500) moduleCount = 560;
            moduleCount = Math.floor(moduleCount);
            var targetSubmoduleId = "orchestrate_long_flow_catalog";
            var modules = [
                fixtureModule(
                    "long_target",
                    "Long Label Target Module for Realistic High Fanout Diagram Validation Surface",
                    "domain",
                    [
                        fixtureSubmodule(targetSubmoduleId, "orchestrateVeryLargeLongFlowCatalogWithAccessibilityChecksAndVirtualizedRendering()"),
                        fixtureSubmodule("audit_long_catalog", "auditLongCatalogStateForRegressionCoverage()"),
                    ]
                ),
            ];
            var flows = [];
            var relationCycle = ["call", "read", "write"];
            for (var i = 1; i <= moduleCount; i++) {
                var moduleId = "long_mod_" + i;
                modules.push(fixtureModule(
                    moduleId,
                    "Downstream Module " + i + " With Very Long Descriptive Name For Scroll And Truncation Reliability",
                    i % 2 ? "integration" : "gateway",
                    [
                        fixtureSubmodule("inbound_extremely_long_named_step", "receiveVeryLongNamedInputForHandler" + i + "()"),
                        fixtureSubmodule("write_projection_with_long_name", "writeProjectionForLongNameDataset" + i + "()"),
                    ]
                ));
                var relationType = relationCycle[(i - 1) % relationCycle.length];
                var flowLabel = i % 40 === 0
                    ? ""
                    : "flowLabelWithLongNameSegment" + i
                        + "_for_virtualized_wrapping_and_title_attribute_validation_across_many_items";
                flows.push(fixtureFlow(
                    "long_flow_" + i,
                    flowLabel,
                    relationType,
                    "long_target",
                    targetSubmoduleId,
                    moduleId,
                    "inbound_extremely_long_named_step"
                ));
            }
            return buildFixture(
                ["domain", "gateway", "integration", "storage"],
                ["call", "read", "write"],
                ["call", "read", "write"],
                modules,
                flows
            );
        },
        highVolumeImportStress: function (options) {
            var moduleCount = options && options.moduleCount;
            if (!Number.isFinite(moduleCount) || moduleCount < 1000) moduleCount = 1024;
            moduleCount = Math.floor(moduleCount);
            var flowsPerModule = options && options.flowsPerModule;
            if (!Number.isFinite(flowsPerModule) || flowsPerModule < 10) flowsPerModule = 10;
            flowsPerModule = Math.floor(flowsPerModule);

            var modules = [
                fixtureModule("stress_target", "Stress Target", "domain", [
                    fixtureSubmodule("orchestrate", "orchestrate()"),
                    fixtureSubmodule("audit", "audit()"),
                ]),
            ];
            var flows = [];
            for (var i = 1; i <= moduleCount; i++) {
                var moduleId = "stress_mod_" + i;
                modules.push(fixtureModule(moduleId, "Stress Module " + i, i % 2 ? "integration" : "gateway", [
                    fixtureSubmodule("inbound", "inbound" + i + "()"),
                    fixtureSubmodule("work", "work" + i + "()"),
                ]));
                for (var j = 1; j <= flowsPerModule; j++) {
                    flows.push(fixtureFlow(
                        "hv_target_" + i + "_" + j,
                        "bulkDispatch()",
                        "call",
                        "stress_target",
                        "orchestrate",
                        moduleId,
                        "inbound"
                    ));
                }
            }

            return buildFixture(
                ["domain", "gateway", "integration", "storage"],
                ["event", "call", "read", "write"],
                ["event", "call", "read", "write"],
                modules,
                flows
            );
        },
    };
})();
