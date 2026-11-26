const { test, expect } = require("@playwright/test");
const { mkdir, writeFile } = require("node:fs/promises");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

let generatedUrl;

const flow = {
    schemaVersion: 1,
    title: "Generated sample",
    moduleTypes: {},
    relationTypes: {
        call: { label: "Call", filterLabel: "Calls", color: "#7c3aed", previewColor: "#c4b5fd" },
    },
    detailFilterOptions: ["call"],
    modules: [
        { id: "source", name: "Source", viewUrl: "view.html?kind=module&id=source&title=Source", submodules: [{ id: "send", name: "send()" }] },
        { id: "target", name: "Target", submodules: [{ id: "receive", name: "receive()" }] },
    ],
    flows: [
        {
            id: "message",
            type: "deliver()",
            relationType: "call",
            from: { module: "source", submodule: "send" },
            to: { module: "target", submodule: "receive" },
        },
    ],
};

test.beforeEach(async ({}, testInfo) => {
    const { buildFlow, fingerprintFlow } = await import("../src/index.mjs");
    const display = {
        schemaVersion: 1,
        flowFingerprint: fingerprintFlow(flow),
        name: "Delivery",
        state: {
            targetModuleId: "source",
            branches: [{
                id: 1,
                parentBranchId: null,
                side: "out",
                fromSubmoduleId: "send",
                flowIds: ["message"],
                destModuleId: "target",
                sortKey: 1,
                mergedIntoBranchId: null,
            }],
            nextBranchId: 2,
            columnState: {},
            messageSortKeys: {},
        },
    };
    const generatedPath = testInfo.outputPath("sample.html");
    await mkdir(path.dirname(generatedPath), { recursive: true });
    await writeFile(generatedPath, buildFlow(flow, { displays: [display], initialDisplay: display }), "utf8");
    generatedUrl = pathToFileURL(generatedPath).href;
});

test("generated flow is offline, pre-baked, and agent accessible", async ({ page }) => {
    const externalRequests = [];
    page.on("request", (request) => {
        if (/^https?:/.test(request.url())) externalRequests.push(request.url());
    });

    await page.goto(generatedUrl);
    await expect(page.locator(".module-card")).toHaveCount(2);
    await expect(page.locator(".module-card").filter({ hasText: "Source" })).toBeVisible();
    await expect(page.locator(".module-card").filter({ hasText: "Target" })).toBeVisible();

    const runtime = await page.evaluate(() => ({
        hasLeaderLine: typeof window.LeaderLine === "function",
        hasAgentApi: !!window.flowjob,
        hasTestApi: !!window.__FLOW_MAP_TEST_API__,
        displays: window.flowjob.listDisplays(),
        current: window.flowjob.getCurrentDisplay(),
    }));
    expect(runtime.hasLeaderLine).toBe(true);
    expect(runtime.hasAgentApi).toBe(true);
    expect(runtime.hasTestApi).toBe(false);
    expect(runtime.displays).toContain("Delivery");
    expect(runtime.current.flowFingerprint).toMatch(/^sha256:/);
    expect(runtime.current.state.branches).toHaveLength(1);
    expect(externalRequests).toEqual([]);

    await page.locator(".module-card.is-target .module-header").click({ button: "right" });
    await page.locator(".context-menu-item", { hasText: "View" }).click();
    await expect(page.locator("#frame-panel")).toHaveClass(/is-open/);
    await expect(page.locator("#frame-panel-iframe")).toHaveAttribute("srcdoc", /Flow Map View/);
    await expect(page.locator("#frame-panel-iframe").contentFrame().locator("#view-title")).toHaveText("Source");
    expect(externalRequests).toEqual([]);
});

test("Connections uses declared Flowmatter colors without explicit filter options", async ({ page }) => {
    const { buildFlow } = await import("../src/index.mjs");
    const { detailFilterOptions, ...map } = flow;
    const palette = { owns: "#546E7A", reads: "#1565C0", writes: "#2E7D32", triggers: "#C45100", uses: "#7048A8" };
    map.relationTypes = Object.fromEntries(Object.entries(palette).map(([key, color]) => [key, { color }]));
    map.flows = flow.flows.map(edge => ({ ...edge, relationType: "uses" }));
    await page.setContent(buildFlow(map));
    await page.locator("#detail-filter-trigger").click();
    for (const id of ["detail-filter-panel", "sidebar-detail-filter-panel"]) {
        const rows = await page.locator(`#${id} label`).evaluateAll(labels => labels.map(label => [
            label.querySelector("input").value,
            getComputedStyle(label.querySelector(".detail-filter-option-swatch")).getPropertyValue("--swatch-color").trim(),
        ]));
        expect(rows).toEqual(Object.entries(palette));
    }
});

test("outside activation dismisses diagram and toolbar menus in generated HTML", async ({ page }) => {
    await page.goto(generatedUrl);
    const menu = page.getByRole("menu");
    await page.locator(".module-card.is-target .module-header").click({ button: "right" });
    await expect(menu).toBeVisible();
    // A click can arrive without a preceding pointerdown or mousedown.
    await page.locator("body").evaluate(body => body.click());
    await expect(menu).toHaveCount(0);

    const trigger = page.locator("#menu-view");
    await trigger.click();
    await expect(menu).toBeVisible();
    await page.locator("body").dispatchEvent("pointerdown", { pointerType: "pen" });
    await expect(menu).toHaveCount(0);
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await trigger.click();
    await trigger.click();
    await expect(menu).toHaveCount(0);
});

test("dirty display survives a sidebar and top panel round trip without dialogs", async ({ page }) => {
    const dialogs = [];
    page.on("dialog", async dialog => {
        dialogs.push(dialog.message());
        await dialog.dismiss();
    });
    await page.goto(generatedUrl);
    await page.locator("#menu-edit").click();
    await page.getByRole("menuitem", { name: "Edit Mode: On" }).click();
    await page.locator(".module-card.is-target .module-header").click();
    const display = () => page.evaluate(() => window.flowjob.getCurrentDisplay());
    const edited = await display();
    await page.locator("#menu-view").click();
    await page.getByRole("menuitem", { name: "Layout: Sidebar" }).click();
    await expect(page.locator(".view-sidebar-title")).toHaveText("Delivery *");
    await page.locator("#sidebar-show-paths").click();
    await page.locator("#sidebar-menu-view").click();
    await page.getByRole("menuitem", { name: "Layout: Top Panel" }).click();
    await expect(page.locator("body")).toHaveAttribute("data-layout-mode", "top");
    expect(await display()).toEqual(edited);
    expect(dialogs).toEqual([]);
});

test("dark theme updates untyped module card and header colors", async ({ page }) => {
    await page.goto(generatedUrl);

    const colors = async () => page.locator(".module-card").first().evaluate((card) => {
        const header = card.querySelector(".module-header");
        return {
            card: getComputedStyle(card).backgroundColor,
            border: getComputedStyle(card).borderColor,
            header: getComputedStyle(header).backgroundColor,
            headerText: getComputedStyle(header).color,
        };
    });

    const lightColors = await colors();
    await page.locator("#menu-view").click();
    await page.locator(".context-menu-item", { hasText: "Theme: Dark" }).click();
    await expect(page.locator("body")).toHaveAttribute("data-theme", "dark");
    const darkColors = await colors();

    expect(darkColors.card).not.toBe(lightColors.card);
    expect(darkColors.border).not.toBe(lightColors.border);
    expect(darkColors.header).not.toBe(lightColors.header);
    expect(darkColors.headerText).not.toBe(lightColors.headerText);

    await page.locator("#menu-view").click();
    await page.locator(".context-menu-item", { hasText: "Theme: Light" }).click();
    await expect(page.locator("body")).toHaveAttribute("data-theme", "light");
    expect(await colors()).toEqual(lightColors);
});

test("browser-exported flow reopens with the current display", async ({ page }, testInfo) => {
    await page.goto(generatedUrl);
    const exportedHtml = await page.evaluate(() => window.flowjob.exportFlowHtml());
    expect(exportedHtml).toContain("<!DOCTYPE html>");
    expect(exportedHtml).not.toContain("<script src=");
    expect(exportedHtml).not.toContain("<link rel=\"stylesheet\"");

    const exportedPath = testInfo.outputPath("browser-exported.html");
    await writeFile(exportedPath, exportedHtml, "utf8");
    await page.goto(pathToFileURL(exportedPath).href);
    await expect(page.locator(".module-card")).toHaveCount(2);
    const state = await page.evaluate(() => window.flowjob.getCurrentDisplay().state);
    expect(state.targetModuleId).toBe("source");
    expect(state.branches).toHaveLength(1);
});
