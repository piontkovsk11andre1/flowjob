import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { access, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rootDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const leaderLineDirectory = dirname(require.resolve("leader-line/package.json"));
const template = readFileSync(resolve(rootDirectory, "src/template.html"), "utf8");
const stylesheet = readFileSync(resolve(rootDirectory, "index.css"), "utf8");
const viewTemplate = readFileSync(resolve(rootDirectory, "src/view.html"), "utf8");
const leaderLineLicense = readFileSync(resolve(leaderLineDirectory, "LICENSE"), "utf8");
const leaderLine = `/*\n${leaderLineLicense.trim()}\n*/\n${readFileSync(resolve(leaderLineDirectory, "leader-line.min.js"), "utf8")}`;
const applicationSource = readFileSync(resolve(rootDirectory, "index.js"), "utf8");
const productionApplication = applicationSource.replace(
    /\s*\/\* FLOWJOB_TEST_API_START \*\/[\s\S]*?\/\* FLOWJOB_TEST_API_END \*\/\s*/,
    "\n",
);

export class FlowjobValidationError extends Error {
    constructor(kind, diagnostics) {
        const details = diagnostics.errors
            .map((error) => `${error.path}: ${error.message} (${error.code})`)
            .join("; ");
        super(`Invalid ${kind}: ${details}`);
        this.name = "FlowjobValidationError";
        this.diagnostics = diagnostics;
    }
}

function diagnostic(path, message, code) {
    return { path, message, code };
}

function result(errors, warnings = []) {
    return { valid: errors.length === 0, errors, warnings };
}

function isPlainObject(value) {
    if (value === null || typeof value !== "object") return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}

function isScalarId(value) {
    return typeof value === "string" || (typeof value === "number" && Number.isFinite(value));
}

function scalarKey(value) {
    // The browser canonicalizes IDs to strings, so 1 and "1" identify the
    // same module, submodule, or flow.
    return String(value);
}

function inspectJson(value, path, ancestors, errors) {
    if (value === null || typeof value === "string" || typeof value === "boolean") return;
    if (typeof value === "number") {
        if (!Number.isFinite(value)) errors.push(diagnostic(path, "must be a finite number", "json.nonfinite"));
        return;
    }
    if (typeof value !== "object") {
        errors.push(diagnostic(path, `contains unsupported ${typeof value} value`, "json.unsupported"));
        return;
    }
    if (ancestors.has(value)) {
        errors.push(diagnostic(path, "contains a cycle", "json.cycle"));
        return;
    }
    if (!Array.isArray(value) && !isPlainObject(value)) {
        errors.push(diagnostic(path, "must contain only plain objects and arrays", "json.object"));
        return;
    }
    if (Reflect.ownKeys(value).some((key) => typeof key === "symbol")) {
        errors.push(diagnostic(path, "must not contain symbol keys", "json.symbol-key"));
    }
    ancestors.add(value);
    if (Array.isArray(value)) {
        for (let index = 0; index < value.length; index += 1) {
            if (!Object.hasOwn(value, index)) {
                errors.push(diagnostic(`${path}[${index}]`, "array entries must not be empty", "json.array-hole"));
            } else {
                inspectJson(value[index], `${path}[${index}]`, ancestors, errors);
            }
        }
    } else {
        for (const key of Object.keys(value)) {
            inspectJson(value[key], `${path}.${key}`, ancestors, errors);
        }
    }
    ancestors.delete(value);
}

function jsonDiagnostics(value) {
    const errors = [];
    inspectJson(value, "$", new Set(), errors);
    return errors;
}

function assertJson(value) {
    const errors = jsonDiagnostics(value);
    if (errors.length) throw new FlowjobValidationError("JSON value", result(errors));
}

function canonicalize(value) {
    if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
    if (value && typeof value === "object") {
        return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalize(value[key])}`).join(",")}}`;
    }
    return JSON.stringify(value);
}

export function stableStringify(value) {
    assertJson(value);
    return canonicalize(value);
}

function normalizedFlow(flowData) {
    if (!isPlainObject(flowData)) return flowData;
    return { ...flowData, schemaVersion: flowData.schemaVersion ?? 1 };
}

export function fingerprintFlow(flowData) {
    const canonical = stableStringify(normalizedFlow(flowData));
    return `sha256:${createHash("sha256").update(canonical).digest("hex")}`;
}

export function validateFlow(flowData) {
    const errors = jsonDiagnostics(flowData);
    if (!isPlainObject(flowData)) {
        errors.push(diagnostic("$", "must be a plain object", "flow.object"));
        return result(errors);
    }
    if (flowData.schemaVersion !== undefined && flowData.schemaVersion !== 1) {
        errors.push(diagnostic("$.schemaVersion", "must be 1", "flow.schema-version"));
    }
    if (!Array.isArray(flowData.modules) || flowData.modules.length === 0) {
        errors.push(diagnostic("$.modules", "must be a nonempty array", "flow.modules"));
    }
    if (!Array.isArray(flowData.flows)) {
        errors.push(diagnostic("$.flows", "must be an array", "flow.flows"));
    }

    const modules = new Map();
    if (Array.isArray(flowData.modules)) {
        flowData.modules.forEach((module, moduleIndex) => {
            const path = `$.modules[${moduleIndex}]`;
            if (!isPlainObject(module)) {
                errors.push(diagnostic(path, "must be a plain object", "module.object"));
                return;
            }
            let moduleKey;
            if (!isScalarId(module.id)) {
                errors.push(diagnostic(`${path}.id`, "must be a string or finite number", "module.id"));
            } else {
                moduleKey = scalarKey(module.id);
                if (modules.has(moduleKey)) errors.push(diagnostic(`${path}.id`, "must be unique", "module.id-duplicate"));
            }
            if (typeof module.name !== "string" || module.name.trim() === "") {
                errors.push(diagnostic(`${path}.name`, "must be a nonempty string", "module.name"));
            }
            const submodules = new Map();
            if (!Array.isArray(module.submodules)) {
                errors.push(diagnostic(`${path}.submodules`, "must be an array", "module.submodules"));
            } else {
                module.submodules.forEach((submodule, submoduleIndex) => {
                    const subPath = `${path}.submodules[${submoduleIndex}]`;
                    if (!isPlainObject(submodule)) {
                        errors.push(diagnostic(subPath, "must be a plain object", "submodule.object"));
                        return;
                    }
                    if (!isScalarId(submodule.id)) {
                        errors.push(diagnostic(`${subPath}.id`, "must be a string or finite number", "submodule.id"));
                    } else {
                        const key = scalarKey(submodule.id);
                        if (submodules.has(key)) errors.push(diagnostic(`${subPath}.id`, "must be unique within its module", "submodule.id-duplicate"));
                        submodules.set(key, submodule);
                    }
                    if (typeof submodule.name !== "string" || submodule.name.trim() === "") {
                        errors.push(diagnostic(`${subPath}.name`, "must be a nonempty string", "submodule.name"));
                    }
                });
            }
            if (moduleKey !== undefined && !modules.has(moduleKey)) modules.set(moduleKey, { module, submodules });
        });
    }

    const flowIds = new Set();
    if (Array.isArray(flowData.flows)) {
        flowData.flows.forEach((flow, flowIndex) => {
            const path = `$.flows[${flowIndex}]`;
            if (!isPlainObject(flow)) {
                errors.push(diagnostic(path, "must be a plain object", "flow-entry.object"));
                return;
            }
            if (!isScalarId(flow.id)) {
                errors.push(diagnostic(`${path}.id`, "must be a string or finite number", "flow-entry.id"));
            } else {
                const key = scalarKey(flow.id);
                if (flowIds.has(key)) errors.push(diagnostic(`${path}.id`, "must be unique", "flow-entry.id-duplicate"));
                flowIds.add(key);
            }
            if (typeof flow.type !== "string" || flow.type.trim() === "") {
                errors.push(diagnostic(`${path}.type`, "must be a nonempty string", "flow-entry.type"));
            }
            for (const endpointName of ["from", "to"]) {
                const endpoint = flow[endpointName];
                const endpointPath = `${path}.${endpointName}`;
                if (!isPlainObject(endpoint)) {
                    errors.push(diagnostic(endpointPath, "must be a plain object", "endpoint.object"));
                    continue;
                }
                if (!isScalarId(endpoint.module)) {
                    errors.push(diagnostic(`${endpointPath}.module`, "must be a scalar ID", "endpoint.module"));
                    continue;
                }
                const knownModule = modules.get(scalarKey(endpoint.module));
                if (!knownModule) {
                    errors.push(diagnostic(`${endpointPath}.module`, "references an unknown module", "endpoint.module-unknown"));
                    continue;
                }
                if (!isScalarId(endpoint.submodule)) {
                    errors.push(diagnostic(`${endpointPath}.submodule`, "must be a scalar ID", "endpoint.submodule"));
                } else if (!knownModule.submodules.has(scalarKey(endpoint.submodule))) {
                    errors.push(diagnostic(`${endpointPath}.submodule`, "references an unknown submodule", "endpoint.submodule-unknown"));
                }
            }
        });
    }
    return result(errors);
}

export function validateDisplay(display, flowData) {
    const errors = jsonDiagnostics(display);
    if (!isPlainObject(display)) {
        errors.push(diagnostic("$", "must be a plain object", "display.object"));
        return result(errors);
    }
    if (display.schemaVersion !== 1) errors.push(diagnostic("$.schemaVersion", "must be 1", "display.schema-version"));
    if (typeof display.flowFingerprint !== "string" || display.flowFingerprint === "") {
        errors.push(diagnostic("$.flowFingerprint", "must be a nonempty string", "display.fingerprint"));
    } else {
        try {
            if (display.flowFingerprint !== fingerprintFlow(flowData)) {
                errors.push(diagnostic("$.flowFingerprint", "does not match the flow", "display.fingerprint-mismatch"));
            }
        } catch (error) {
            errors.push(diagnostic("$flow", "cannot fingerprint an invalid JSON flow", "display.flow-invalid"));
        }
    }
    if (typeof display.name !== "string") errors.push(diagnostic("$.name", "must be a string", "display.name"));
    if (!isPlainObject(display.state)) errors.push(diagnostic("$.state", "must be a plain object", "display.state"));
    return result(errors);
}

function safeJson(value) {
    assertJson(value);
    return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (character) => ({
        "<": "\\u003c",
        ">": "\\u003e",
        "&": "\\u0026",
        "\u2028": "\\u2028",
        "\u2029": "\\u2029",
    })[character]);
}

function escapeHtml(value) {
    return String(value).replace(/[&<>"'\u2028\u2029]/g, (character) => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;",
        "\u2028": "&#8232;", "\u2029": "&#8233;",
    })[character]);
}

function validateBuildDisplays(flowData, initialDisplay, displays) {
    if (initialDisplay !== null && initialDisplay !== undefined) {
        const validation = validateDisplay(initialDisplay, flowData);
        if (!validation.valid) throw new FlowjobValidationError("initial display", validation);
    }
    if (!Array.isArray(displays)) {
        throw new FlowjobValidationError("displays", result([diagnostic("$.displays", "must be an array", "displays.array")]));
    }
    displays.forEach((display, index) => {
        const validation = validateDisplay(display, flowData);
        if (!validation.valid) {
            validation.errors = validation.errors.map((error) => ({ ...error, path: `$.displays[${index}]${error.path.slice(1)}` }));
            throw new FlowjobValidationError("display", validation);
        }
    });
}

export function buildFlow(flowData, options = {}) {
    const validation = validateFlow(flowData);
    if (!validation.valid) throw new FlowjobValidationError("flow", validation);
    if (!isPlainObject(options)) throw new TypeError("options must be a plain object");
    const displays = options.displays ?? [];
    const initialDisplay = options.initialDisplay ?? null;
    validateBuildDisplays(flowData, initialDisplay, displays);
    const normalized = normalizedFlow(flowData);
    const flowFingerprint = fingerprintFlow(normalized);
    const title = options.title ?? normalized.title ?? "Flowjob";
    if (typeof title !== "string") throw new TypeError("title must be a string");
    const metadata = {
        schemaVersion: 1,
        flowFingerprint,
        title,
        ...(options._includeTestApi === true ? { testMode: true } : {}),
    };
    const bootstrap = [
        `window.MAP_DATA=${safeJson(normalized)};`,
        `window.FLOWJOB_META=${safeJson(metadata)};`,
        `window.FLOWJOB_INITIAL_DISPLAY=${safeJson(initialDisplay)};`,
        `window.FLOWJOB_DISPLAYS=${safeJson(displays)};`,
        `window.FLOWJOB_VIEW_TEMPLATE=${safeJson(viewTemplate)};`,
    ].join("\n");
    return template
        .replace("{{FLOWJOB_TITLE}}", () => escapeHtml(title))
        .replace("{{FLOWJOB_CSS}}", () => stylesheet)
        .replace("{{FLOWJOB_LEADER_LINE}}", () => leaderLine)
        .replace("{{FLOWJOB_BOOTSTRAP}}", () => bootstrap)
        .replace("{{FLOWJOB_APPLICATION}}", () => options._includeTestApi === true ? applicationSource : productionApplication);
}

async function pathExists(path) {
    try {
        await access(path);
        return true;
    } catch (error) {
        if (error.code === "ENOENT") return false;
        throw error;
    }
}

export async function buildFlowFile(inputPath, outputPath, options = {}) {
    const input = resolve(inputPath);
    const output = resolve(outputPath);
    let flowData;
    try {
        flowData = JSON.parse(await readFile(input, "utf8"));
    } catch (error) {
        if (error instanceof SyntaxError) throw new Error(`Invalid JSON in ${inputPath}: ${error.message}`);
        throw error;
    }
    const html = buildFlow(flowData, options);
    if (!options.force && await pathExists(output)) throw new Error(`Refusing to overwrite ${outputPath}; use --force`);
    const temporary = resolve(dirname(output), `.${randomBytes(12).toString("hex")}.flowjob.tmp`);
    try {
        await writeFile(temporary, html, { encoding: "utf8", flag: "wx" });
        if (!options.force && await pathExists(output)) throw new Error(`Refusing to overwrite ${outputPath}; use --force`);
        await rename(temporary, output);
    } catch (error) {
        await unlink(temporary).catch(() => {});
        throw error;
    }
    return { inputPath: input, outputPath: output, flowFingerprint: fingerprintFlow(flowData) };
}
