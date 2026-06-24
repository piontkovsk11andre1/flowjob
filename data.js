// Map definition: class-method and database-table interactions.
// `type` is the event name or method name shown on the pill.
// `relationType` controls the color of the pill and LeaderLine segments.
window.MAP_DATA = {
    moduleTypes: {
        gateway: {
            label: "Controller class",
            emoji: "🌐",
            accent: "#4f46e5",
            surface: "#ffffff",
            headerBg: "#e0e7ff",
            headerFg: "#312e81",
            footerFg: "#6366f1",
        },
        domain: {
            label: "Application class",
            emoji: "📦",
            accent: "#0f766e",
            surface: "#ffffff",
            headerBg: "#ccfbf1",
            headerFg: "#115e59",
            footerFg: "#0f766e",
        },
        integration: {
            label: "Collaborator class",
            emoji: "🚚",
            accent: "#9a3412",
            surface: "#ffffff",
            headerBg: "#ffedd5",
            headerFg: "#7c2d12",
            footerFg: "#c2410c",
        },
        storage: {
            label: "Database table",
            emoji: "🗄️",
            accent: "#475569",
            surface: "#ffffff",
            headerBg: "#e2e8f0",
            headerFg: "#334155",
            footerFg: "#64748b",
        },
    },
    relationTypes: {
        event: {
            label: "Event",
            filterLabel: "Event",
            hint: "Published and handled events",
            color: "#2563eb",
            previewColor: "#93c5fd",
        },
        call: {
            label: "Call",
            filterLabel: "Calls",
            hint: "Class-to-class method calls",
            color: "#7c3aed",
            previewColor: "#c4b5fd",
        },
        read: {
            label: "Read",
            filterLabel: "Reads (database)",
            hint: "Database reads",
            color: "#0f766e",
            previewColor: "#99f6e4",
        },
        write: {
            label: "Write",
            filterLabel: "Writes (database)",
            hint: "Database writes",
            color: "#b45309",
            previewColor: "#fcd34d",
        },
    },
    detailFilterOptions: ["event", "call", "read", "write"],
    modules: [
        {
            id: "orders",
            name: "CheckoutController",
            type: "gateway",
            submodules: [
                { id: "submit", name: "submitOrder()" },
                { id: "validate_payment", name: "applyPaymentResult()" },
                { id: "prepare_shipment", name: "prepareShipment()" },
                { id: "order_read_model", name: "refreshTimeline()" },
            ],
        },
        {
            id: "api",
            name: "OrderApplicationService",
            type: "domain",
            submodules: [
                { id: "post_orders", name: "placeOrder()" },
                { id: "payment_webhook", name: "publishOrderPlaced()" },
                { id: "get_orders", name: "loadOrderTimeline()" },
            ],
        },
        {
            id: "payments",
            name: "PaymentGateway",
            type: "integration",
            submodules: [
                { id: "capture", name: "capturePayment()" },
                { id: "settled", name: "onPaymentCaptured()" },
                { id: "refund", name: "refundPayment()" },
            ],
        },
        {
            id: "inventory",
            name: "InventoryService",
            type: "domain",
            submodules: [
                { id: "reserve", name: "reserveStock()" },
                { id: "release", name: "releaseStock()" },
                { id: "projection", name: "updateAvailabilityProjection()" },
            ],
        },
        {
            id: "shipping",
            name: "OrderEventsProjector",
            type: "integration",
            submodules: [
                { id: "schedule", name: "onOrderPlaced()" },
                { id: "projection", name: "onInventoryReserved()" },
                { id: "carrier_webhook", name: "onShipmentDelivered()" },
            ],
        },
        {
            id: "order_store",
            name: "OrdersTable",
            type: "storage",
            submodules: [
                { id: "write_order", name: "insertOrder()" },
                { id: "read_order", name: "findOrder()" },
                { id: "write_projection", name: "upsertOrderProjection()" },
            ],
        },
        {
            id: "billing_store",
            name: "CustomersTable",
            type: "storage",
            submodules: [
                { id: "write_payment", name: "updateCustomerLedger()" },
                { id: "read_payment", name: "findCustomer()" },
            ],
        },
        {
            id: "shipping_store",
            name: "CatalogTable",
            type: "storage",
            submodules: [
                { id: "write_shipment", name: "upsertShipment()" },
                { id: "read_shipment", name: "findCatalogItems()" },
            ],
        },
    ],
    flows: [
        { id: "f1", type: "placeOrder()", relationType: "call", from: { module: "orders", submodule: "submit" }, to: { module: "api", submodule: "post_orders" } },
        { id: "f2", type: "findCustomer()", relationType: "read", from: { module: "api", submodule: "post_orders" }, to: { module: "billing_store", submodule: "read_payment" } },
        { id: "f3", type: "OrderSubmitted", relationType: "event", from: { module: "orders", submodule: "submit" }, to: { module: "payments", submodule: "capture" } },
        { id: "f4", type: "reserveStock()", relationType: "call", from: { module: "orders", submodule: "submit" }, to: { module: "inventory", submodule: "reserve" } },
        { id: "f4b", type: "storeAvailabilitySnapshot()", relationType: "write", from: { module: "orders", submodule: "submit" }, to: { module: "inventory", submodule: "projection" } },
        { id: "f5", type: "findCatalogItems()", relationType: "read", from: { module: "api", submodule: "post_orders" }, to: { module: "shipping_store", submodule: "read_shipment" } },
        { id: "f6", type: "PaymentCaptured", relationType: "event", from: { module: "payments", submodule: "settled" }, to: { module: "orders", submodule: "validate_payment" } },
        { id: "f7", type: "PaymentCaptured", relationType: "event", from: { module: "payments", submodule: "capture" }, to: { module: "payments", submodule: "settled" } },
        { id: "f8", type: "findOrder()", relationType: "read", from: { module: "orders", submodule: "validate_payment" }, to: { module: "order_store", submodule: "read_order" } },
        { id: "f9", type: "updateOrderStatus()", relationType: "write", from: { module: "orders", submodule: "validate_payment" }, to: { module: "order_store", submodule: "write_order" } },
        { id: "f10", type: "InventoryReserved", relationType: "event", from: { module: "inventory", submodule: "reserve" }, to: { module: "orders", submodule: "prepare_shipment" } },
        { id: "f11", type: "OrderPlaced", relationType: "event", from: { module: "api", submodule: "post_orders" }, to: { module: "shipping", submodule: "schedule" } },
        { id: "f12", type: "OrderPlaced", relationType: "event", from: { module: "api", submodule: "post_orders" }, to: { module: "shipping", submodule: "projection" } },
        { id: "f13", type: "upsertShipment()", relationType: "write", from: { module: "shipping", submodule: "schedule" }, to: { module: "shipping_store", submodule: "write_shipment" } },
        { id: "f14", type: "findOrder()", relationType: "read", from: { module: "shipping", submodule: "schedule" }, to: { module: "order_store", submodule: "read_order" } },
        { id: "f15", type: "upsertShipment()", relationType: "write", from: { module: "shipping", submodule: "carrier_webhook" }, to: { module: "shipping_store", submodule: "write_shipment" } },
        { id: "f16", type: "ShipmentDelivered", relationType: "event", from: { module: "shipping", submodule: "carrier_webhook" }, to: { module: "orders", submodule: "order_read_model" } },
        { id: "f17", type: "loadOrderTimeline()", relationType: "call", from: { module: "api", submodule: "get_orders" }, to: { module: "orders", submodule: "order_read_model" } },
        { id: "f18", type: "findOrder()", relationType: "read", from: { module: "orders", submodule: "order_read_model" }, to: { module: "order_store", submodule: "read_order" } },
        { id: "f19", type: "upsertOrderProjection()", relationType: "write", from: { module: "orders", submodule: "order_read_model" }, to: { module: "order_store", submodule: "write_projection" } },
        { id: "f20", type: "findCustomer()", relationType: "read", from: { module: "payments", submodule: "refund" }, to: { module: "billing_store", submodule: "read_payment" } },
        { id: "f21", type: "releaseStock()", relationType: "call", from: { module: "payments", submodule: "refund" }, to: { module: "inventory", submodule: "release" } },
        { id: "f22", type: "upsertOrderProjection()", relationType: "write", from: { module: "inventory", submodule: "projection" }, to: { module: "order_store", submodule: "write_projection" } },
        { id: "f23", type: "findCatalogItems()", relationType: "read", from: { module: "shipping", submodule: "projection" }, to: { module: "shipping_store", submodule: "read_shipment" } },
    ],
};

(function attachDemoViewUrls(data) {
    function makeViewUrl(kind, id, title, meta) {
        var parts = [
            "kind=" + encodeURIComponent(kind),
            "id=" + encodeURIComponent(id),
            "title=" + encodeURIComponent(title),
        ];
        if (meta) parts.push("meta=" + encodeURIComponent(meta));
        return "view.html?" + parts.join("&");
    }

    data.modules.forEach(function (module) {
        if (!module.viewUrl) {
            module.viewUrl = makeViewUrl("module", module.id, module.name, module.type || "module");
        }
        module.submodules.forEach(function (submodule) {
            if (!submodule.viewUrl) {
                submodule.viewUrl = makeViewUrl(
                    "submodule",
                    module.id + "." + submodule.id,
                    submodule.name,
                    module.name
                );
            }
        });
    });

    data.flows.forEach(function (flow) {
        if (!flow.viewUrl) {
            flow.viewUrl = makeViewUrl(
                "message",
                [flow.relationType || "event", flow.type, flow.to.module].join(":"),
                flow.type,
                (flow.relationType || "event") + " to " + flow.to.module
            );
        }
    });
})(window.MAP_DATA);
