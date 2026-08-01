import { chromium } from "@playwright/test";
import process from "node:process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { writeTestFlow } from "./build-test-flow.mjs";

const testFlowPath = await writeTestFlow(resolve("test-results/browser-unit-flow.html"));

const browser = await chromium.launch({ headless: true });
try {
    const page = await browser.newPage();
    await page.goto(pathToFileURL(testFlowPath).href);
    const result = await page.evaluate(() => window.runIndexTests());
    console.log(`Browser unit tests: ${result.passed} passed, ${result.failed} failed; coverage ${result.covered}/${result.total}`);
    if (result.failures.length) {
        for (const failure of result.failures) console.error(failure);
    }
    if (result.failed || result.missing.length) process.exitCode = 1;
} finally {
    await browser.close();
}
