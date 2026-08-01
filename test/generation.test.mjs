import assert from "node:assert/strict";
import test from "node:test";
import { buildFlow, fingerprintFlow } from "../src/index.mjs";
import { sampleFlow } from "./helpers.mjs";

test("buildFlow is deterministic, standalone, and contains the application body", () => {
    const flow = sampleFlow();
    const first = buildFlow(flow);
    const second = buildFlow(flow);

    assert.equal(first, second);
    assert.match(first, /^<!DOCTYPE html>/);
    assert.match(first, /id="diagram"/);
    assert.match(first, /window\.MAP_DATA=/);
    assert.match(first, /window\.FLOWJOB_META=/);
    assert.match(first, /LeaderLine/);
    assert.doesNotMatch(first, /<(?:script|link)\b[^>]+(?:src|href)=/i);
    assert.doesNotMatch(first, /(?:test-data\.js|index\.test\.js|data\.js)/);
    assert.doesNotMatch(first, /https?:\/\/cdn\.jsdelivr/i);
    assert.doesNotMatch(first, /__FLOW_MAP_TEST_API__/);
});

test("safe embedding blocks case-insensitive script breakout and HTML-significant characters", () => {
    const attack = "</ScRiPt><script>globalThis.pwned=true</script>&\u2028\u2029";
    const html = buildFlow(sampleFlow({ title: attack, extra: attack }));

    assert.doesNotMatch(html, /<\/ScRiPt><script>globalThis\.pwned/i);
    assert.match(html, /\\u003c\/ScRiPt\\u003e\\u003cscript\\u003e/);
    assert.match(html, /\\u0026\\u2028\\u2029/);
    assert.match(html, /&lt;\/ScRiPt&gt;/);
    assert.doesNotMatch(html, /\u2028|\u2029/);
    assert.match(buildFlow(sampleFlow(), { title: "$&" }), /<title>\$&amp;<\/title>/);
});

test("injects display globals in input order before the application", () => {
    const flow = sampleFlow();
    const flowFingerprint = fingerprintFlow(flow);
    const displays = [
        { schemaVersion: 1, flowFingerprint, name: "Second", state: { target: "target" } },
        { schemaVersion: 1, flowFingerprint, name: "First", state: { target: "source" } },
    ];
    const html = buildFlow(flow, { displays, initialDisplay: displays[1], title: "Custom" });

    assert.ok(html.indexOf('window.FLOWJOB_DISPLAYS=[{"schemaVersion":1') < html.indexOf("/* ====================================================================="));
    const displayGlobal = html.match(/window\.FLOWJOB_DISPLAYS=(.*);/)[1];
    assert.ok(displayGlobal.indexOf('"name":"Second"') < displayGlobal.indexOf('"name":"First"'));
    assert.match(html, new RegExp(`window\\.FLOWJOB_META=\\{\\"schemaVersion\\":1,\\"flowFingerprint\\":\\"${flowFingerprint}`));
    assert.match(html, /<title>Custom<\/title>/);
});
