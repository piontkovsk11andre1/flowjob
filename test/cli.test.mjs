import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fingerprintFlow } from "../src/index.mjs";
import { sampleFlow } from "./helpers.mjs";

const cli = resolve("bin/flowjob.mjs");

function run(args) {
    return spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });
}

test("CLI validates and builds with repeated display input", async () => {
    const directory = await mkdtemp(join(tmpdir(), "flowjob-cli-"));
    const flowPath = join(directory, "flow.json");
    const displayPath = join(directory, "display.json");
    const bundlePath = join(directory, "bundle.json");
    const outputPath = join(directory, "flow.html");
    const flow = sampleFlow();
    const flowFingerprint = fingerprintFlow(flow);
    await writeFile(flowPath, JSON.stringify(flow));
    await writeFile(displayPath, JSON.stringify({ schemaVersion: 1, flowFingerprint, name: "One", state: { order: 1 } }));
    await writeFile(bundlePath, JSON.stringify({ schemaVersion: 1, flowFingerprint, displays: [{ name: "Two", state: { order: 2 } }] }));

    const validation = run(["validate", flowPath, "--json"]);
    assert.equal(validation.status, 0, validation.stderr);
    assert.equal(JSON.parse(validation.stdout).valid, true);

    const build = run(["build", flowPath, "--output", outputPath, "--display", displayPath, "--display", bundlePath, "--initial-display", "Two", "--json"]);
    assert.equal(build.status, 0, build.stderr);
    assert.equal(JSON.parse(build.stdout).ok, true);
    const html = await readFile(outputPath, "utf8");
    const displayGlobal = html.match(/window\.FLOWJOB_DISPLAYS=(.*);/)[1];
    assert.ok(displayGlobal.indexOf('"name":"One"') < displayGlobal.indexOf('"name":"Two"'));
    assert.match(html, /window\.FLOWJOB_INITIAL_DISPLAY=.*"name":"Two"/);
});

test("CLI prints bundled schemas and example as machine-readable JSON", () => {
    const flowSchemaResult = run(["schema", "flow"]);
    assert.equal(flowSchemaResult.status, 0, flowSchemaResult.stderr);
    const flowSchema = JSON.parse(flowSchemaResult.stdout);
    assert.equal(flowSchema.title, "Flowjob flow");
    assert.deepEqual(flowSchema.required, ["modules", "flows"]);

    const displaySchemaResult = run(["schema", "display"]);
    assert.equal(displaySchemaResult.status, 0, displaySchemaResult.stderr);
    const displaySchema = JSON.parse(displaySchemaResult.stdout);
    assert.equal(displaySchema.title, "Flowjob display");
    assert.ok(displaySchema.required.includes("flowFingerprint"));

    const exampleResult = run(["example"]);
    assert.equal(exampleResult.status, 0, exampleResult.stderr);
    const example = JSON.parse(exampleResult.stdout);
    assert.equal(example.schemaVersion, 1);
    assert.ok(example.modules.length > 1);
    assert.ok(example.flows.length > 0);
});

test("CLI prints the bundled Agent Skill without decoration", () => {
    const result = run(["skill"]);

    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    assert.match(result.stdout, /^---\nname: flowjob\n/);
    assert.match(result.stdout, /flowjob validate <input\.json> --json/);
    assert.match(result.stdout, /flowjob build <input\.json>/);
});

test("CLI fails validation, refuses overwrite, and permits --force", async () => {
    const directory = await mkdtemp(join(tmpdir(), "flowjob-cli-"));
    const invalidPath = join(directory, "invalid.json");
    const flowPath = join(directory, "flow.json");
    const outputPath = join(directory, "flow.html");
    await writeFile(invalidPath, JSON.stringify({ modules: [], flows: [] }));
    await writeFile(flowPath, JSON.stringify(sampleFlow()));
    await writeFile(outputPath, "keep me");

    const invalid = run(["validate", invalidPath, "--json"]);
    assert.equal(invalid.status, 1);
    assert.equal(JSON.parse(invalid.stdout).valid, false);

    const refused = run(["build", flowPath, "--output", outputPath]);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /Refusing to overwrite/);
    assert.equal(await readFile(outputPath, "utf8"), "keep me");

    const forced = run(["build", flowPath, "--output", outputPath, "--force"]);
    assert.equal(forced.status, 0, forced.stderr);
    assert.match(await readFile(outputPath, "utf8"), /^<!DOCTYPE html>/);
});

test("CLI uses exit code 2 for malformed command lines", () => {
    const result = run(["build", "input.json"]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /requires --output/);

    const unknownSchema = run(["schema", "unknown"]);
    assert.equal(unknownSchema.status, 2);
    assert.match(unknownSchema.stderr, /schema requires flow or display/);

    const exampleArgument = run(["example", "unexpected"]);
    assert.equal(exampleArgument.status, 2);
    assert.match(exampleArgument.stderr, /example does not accept arguments/);

    const skillArgument = run(["skill", "unexpected"]);
    assert.equal(skillArgument.status, 2);
    assert.match(skillArgument.stderr, /skill does not accept arguments/);
});
