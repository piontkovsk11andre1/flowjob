import { readFileSync } from "node:fs";
import { mkdir, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { buildFlow } from "../src/index.mjs";

const rootDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const demoDataSource = readFileSync(resolve(rootDirectory, "test/browser/demo-data.js"), "utf8");
const fixtureSource = readFileSync(resolve(rootDirectory, "test/browser/test-data.js"), "utf8");
const browserTestSource = readFileSync(resolve(rootDirectory, "test/browser/index.test.js"), "utf8");

function executableScript(source) {
    return source.replace(/<\/script/gi, "<\\/script");
}

export function loadDemoFlow() {
    const context = { window: {} };
    vm.runInNewContext(demoDataSource, context, { filename: "demo-data.js" });
    return JSON.parse(JSON.stringify(context.window.MAP_DATA));
}

export function buildTestFlow() {
    const html = buildFlow(loadDemoFlow(), { title: "Flowjob Test Flow", _includeTestApi: true });
    const testScripts = [fixtureSource, browserTestSource]
        .map((source) => `<script>\n${executableScript(source)}\n</script>`)
        .join("\n");
    return html.replace("</body>", `${testScripts}\n</body>`);
}

export async function writeTestFlow(outputPath) {
    const resolvedPath = resolve(outputPath);
    const temporaryPath = `${resolvedPath}.${process.pid}.tmp`;
    await mkdir(dirname(resolvedPath), { recursive: true });
    try {
        await writeFile(temporaryPath, buildTestFlow(), "utf8");
        await unlink(resolvedPath).catch(() => {});
        await rename(temporaryPath, resolvedPath);
    } catch (error) {
        await unlink(temporaryPath).catch(() => {});
        throw error;
    }
    return resolvedPath;
}
