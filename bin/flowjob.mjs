#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import process from "node:process";
import { buildFlowFile, fingerprintFlow, validateDisplay, validateFlow } from "../src/index.mjs";

function usage(message) {
    if (message) console.error(`flowjob: ${message}`);
    console.error("Usage: flowjob build input.json --output out.html [--display file.json] [--initial-display name] [--force] [--json]");
    console.error("       flowjob validate input.json [--json]");
    console.error("       flowjob schema flow|display");
    console.error("       flowjob example");
    console.error("       flowjob skill");
    process.exitCode = 2;
}

function parseArguments(args) {
    const command = args.shift();
    const input = args.shift();
    const options = { displays: [], force: false, json: false };
    while (args.length) {
        const flag = args.shift();
        if (flag === "--display") {
            if (!args.length) throw new Error("--display requires a file path");
            options.displays.push(args.shift());
        } else if (flag === "--output") {
            if (!args.length) throw new Error("--output requires a file path");
            options.output = args.shift();
        } else if (flag === "--initial-display") {
            if (!args.length) throw new Error("--initial-display requires a name");
            options.initialDisplayName = args.shift();
        } else if (flag === "--force") {
            options.force = true;
        } else if (flag === "--json") {
            options.json = true;
        } else {
            throw new Error(`unknown option ${flag}`);
        }
    }
    return { command, input, options };
}

async function readJson(path) {
    try {
        return JSON.parse(await readFile(path, "utf8"));
    } catch (error) {
        if (error instanceof SyntaxError) throw new Error(`Invalid JSON in ${path}: ${error.message}`);
        throw error;
    }
}

async function loadDisplays(paths) {
    const displays = [];
    for (const path of paths) {
        const value = await readJson(path);
        if (value && !Array.isArray(value) && Array.isArray(value.displays)) {
            if (value.schemaVersion !== 1 || typeof value.flowFingerprint !== "string") {
                throw new Error(`Invalid display bundle in ${path}: schemaVersion 1 and flowFingerprint are required`);
            }
            for (const item of value.displays) {
                displays.push({ ...item, schemaVersion: 1, flowFingerprint: value.flowFingerprint });
            }
        } else {
            displays.push(value);
        }
    }
    return displays;
}

function print(value, json, text) {
    if (json) console.log(JSON.stringify(value));
    else console.log(text);
}

async function main() {
    let parsed;
    try {
        parsed = parseArguments(process.argv.slice(2));
    } catch (error) {
        usage(error.message);
        return;
    }
    const { command, input, options } = parsed;
    if (command === "schema") {
        if (!input || !["flow", "display"].includes(input)) {
            usage("schema requires flow or display");
            return;
        }
        if (options.output || options.displays.length || options.initialDisplayName || options.force || options.json) {
            usage("schema does not accept options");
            return;
        }
        const schema = await readJson(new URL(`../schema/${input}.schema.json`, import.meta.url));
        console.log(JSON.stringify(schema, null, 2));
        return;
    }
    if (command === "example") {
        if (input || options.output || options.displays.length || options.initialDisplayName || options.force || options.json) {
            usage("example does not accept arguments or options");
            return;
        }
        const example = await readJson(new URL("../examples/order-processing.flow.json", import.meta.url));
        console.log(JSON.stringify(example, null, 2));
        return;
    }
    if (command === "skill") {
        if (input || options.output || options.displays.length || options.initialDisplayName || options.force || options.json) {
            usage("skill does not accept arguments or options");
            return;
        }
        process.stdout.write(await readFile(new URL("../skills/flowjob/SKILL.md", import.meta.url), "utf8"));
        return;
    }
    if (!input || !["build", "validate"].includes(command)) {
        usage(!command ? "a command is required" : `unknown or incomplete command ${command}`);
        return;
    }
    if (command === "validate") {
        if (options.output || options.displays.length || options.initialDisplayName || options.force) {
            usage("validate only accepts --json");
            return;
        }
        const flow = await readJson(input);
        const validation = validateFlow(flow);
        print(validation, options.json, validation.valid ? `${input} is valid` : validation.errors.map((item) => `${item.path}: ${item.message} (${item.code})`).join("\n"));
        if (!validation.valid) process.exitCode = 1;
        return;
    }
    if (!options.output) {
        usage("build requires --output");
        return;
    }
    const flow = await readJson(input);
    const validation = validateFlow(flow);
    if (!validation.valid) {
        print(validation, options.json, validation.errors.map((item) => `${item.path}: ${item.message} (${item.code})`).join("\n"));
        process.exitCode = 1;
        return;
    }
    const displays = await loadDisplays(options.displays);
    for (let index = 0; index < displays.length; index += 1) {
        const displayValidation = validateDisplay(displays[index], flow);
        if (!displayValidation.valid) throw new Error(`Invalid display ${options.displays[index] || index}: ${displayValidation.errors.map((item) => `${item.path}: ${item.message}`).join("; ")}`);
    }
    let initialDisplay = null;
    if (options.initialDisplayName !== undefined) {
        initialDisplay = displays.find((display) => display.name === options.initialDisplayName);
        if (!initialDisplay) throw new Error(`Initial display not found: ${options.initialDisplayName}`);
    }
    const built = await buildFlowFile(input, options.output, { displays, initialDisplay, force: options.force });
    print({ ok: true, ...built }, options.json, `Built ${options.output} (${fingerprintFlow(flow)})`);
}

main().catch((error) => {
    if (process.argv.includes("--json")) console.error(JSON.stringify({ ok: false, error: error.message }));
    else console.error(`flowjob: ${error.message}`);
    process.exitCode = 1;
});
