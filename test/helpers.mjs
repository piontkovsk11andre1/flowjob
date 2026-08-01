export function sampleFlow(overrides = {}) {
    return {
        schemaVersion: 1,
        title: "Sample flow",
        modules: [
            { id: "source", name: "Source", submodules: [{ id: "send", name: "send()" }] },
            { id: "target", name: "Target", submodules: [{ id: "receive", name: "receive()" }] },
        ],
        flows: [
            {
                id: "message",
                type: "MessageSent",
                from: { module: "source", submodule: "send" },
                to: { module: "target", submodule: "receive" },
            },
        ],
        ...overrides,
    };
}
