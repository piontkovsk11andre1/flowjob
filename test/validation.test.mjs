import assert from "node:assert/strict";
import test from "node:test";
import {
    buildFlow,
    fingerprintFlow,
    stableStringify,
    validateDisplay,
    validateFlow,
} from "../src/index.mjs";
import { sampleFlow } from "./helpers.mjs";

test("validates a v1 flow and defaults a missing schema version for fingerprints", () => {
    const flow = sampleFlow();
    const withoutVersion = { ...flow };
    delete withoutVersion.schemaVersion;

    assert.deepEqual(validateFlow(withoutVersion), { valid: true, errors: [], warnings: [] });
    assert.equal(fingerprintFlow(withoutVersion), fingerprintFlow(flow));
});

test("reports duplicate IDs and invalid endpoint references without throwing", () => {
    const flow = sampleFlow({
        modules: [
            { id: "same", name: "One", submodules: [{ id: 1, name: "One" }, { id: 1, name: "Duplicate" }] },
            { id: "same", name: "Two", submodules: [] },
        ],
        flows: [{ id: "f", type: "call", from: { module: "missing", submodule: "x" }, to: { module: "same", submodule: "missing" } }],
    });
    const validation = validateFlow(flow);

    assert.equal(validation.valid, false);
    assert.ok(validation.errors.some((error) => error.code === "module.id-duplicate"));
    assert.ok(validation.errors.some((error) => error.code === "submodule.id-duplicate"));
    assert.ok(validation.errors.some((error) => error.code === "endpoint.module-unknown"));
    assert.ok(validation.errors.some((error) => error.code === "endpoint.submodule-unknown"));
    assert.throws(() => buildFlow(flow), { name: "FlowjobValidationError" });
});

test("uses the viewer's string-canonical ID rules", () => {
    const flow = sampleFlow({
        modules: [
            { id: 1, name: "Numeric", submodules: [{ id: 1, name: "Numeric method" }] },
            { id: "1", name: "String", submodules: [{ id: "method", name: "String method" }] },
        ],
        flows: [],
    });

    const validation = validateFlow(flow);
    assert.equal(validation.valid, false);
    assert.ok(validation.errors.some((error) => error.code === "module.id-duplicate"));
});

test("rejects all non-JSON values and cycles", () => {
    for (const invalid of [undefined, 1n, () => {}, Number.NaN, Infinity]) {
        assert.throws(() => stableStringify({ invalid }), { name: "FlowjobValidationError" });
    }
    const cyclic = {};
    cyclic.self = cyclic;
    assert.throws(() => stableStringify(cyclic), /cycle/);
});

test("stableStringify sorts object keys while preserving arrays", () => {
    assert.equal(stableStringify({ z: 1, a: { d: 4, c: 3 }, list: [2, 1] }), '{"a":{"c":3,"d":4},"list":[2,1],"z":1}');
});

test("validates display envelopes against the flow fingerprint", () => {
    const flow = sampleFlow();
    const display = { schemaVersion: 1, flowFingerprint: fingerprintFlow(flow), name: "Primary", state: {} };
    assert.equal(validateDisplay(display, flow).valid, true);
    assert.ok(validateDisplay({ ...display, flowFingerprint: "sha256:nope" }, flow).errors.some((error) => error.code === "display.fingerprint-mismatch"));
});
