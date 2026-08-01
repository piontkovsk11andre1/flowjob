const { test, expect } = require("@playwright/test");
const path = require("path");
const { pathToFileURL } = require("url");

const APP_URL = process.env.PLAYWRIGHT_APP_URL || pathToFileURL(path.resolve(__dirname, "../test-results/flowjob-test-harness.html")).href;
const MAX_IMPORT_FILE_BYTES = 12 * 1024 * 1024;

function buildSizedImportSnapshotJson(targetBytes) {
    const normalizedTarget = Math.max(0, Math.floor(Number(targetBytes) || 0));
    const prefix = '{"targetModuleId":"orders","branches":[],"nextBranchId":1,"columnState":{},"messageSortKeys":{},"pad":"';
    const suffix = '"}';
    const fixedBytes = Buffer.byteLength(prefix + suffix, "utf8");
    if (normalizedTarget < fixedBytes) {
        throw new Error("Requested payload size is too small for a valid snapshot envelope");
    }
    const fillerSize = normalizedTarget - fixedBytes;
    const payload = prefix + "x".repeat(fillerSize) + suffix;
    if (Buffer.byteLength(payload, "utf8") !== normalizedTarget) {
        throw new Error("Could not build payload with exact byte size");
    }
    return payload;
}

async function openSubmitSubmodule(page) {
    const submitRow = page.locator('.submodule[data-node-key="T"][data-submodule-id="submit"] .submodule-row');
    await expect(submitRow).toBeVisible();
    await submitRow.click();
}

async function openStressFixture(page, moduleCount) {
    await page.evaluate((count) => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const data = window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: count });
        data.modules.forEach((module) => {
            module.viewUrl = "view.html?kind=module&id=" + encodeURIComponent(module.id);
            (module.submodules || []).forEach((submodule) => {
                submodule.viewUrl = "view.html?kind=submodule&id=" + encodeURIComponent(module.id + "." + submodule.id);
            });
        });
        (data.flows || []).forEach((flow) => {
            flow.viewUrl = "view.html?kind=flow&id=" + encodeURIComponent(flow.id);
        });
        api.setData(data, { targetModuleId: "stress_target" });
        f.getColState("T", true).openSubmoduleIds.orchestrate = true;
        f.render();
        const groups = f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out");
        groups.forEach((group) => {
            f.createBranch("T", "out", "orchestrate", group.flowIds);
        });
        f.render();
    }, moduleCount);
}

async function openDeepChainFixture(page, moduleCount) {
    await page.evaluate((count) => {
        const modules = [];
        const flows = [];
        modules.push({
            id: "stress_target",
            name: "Stress Target",
            type: "domain",
            submodules: [
                { id: "orchestrate", name: "orchestrate()" },
            ],
        });
        for (let i = 1; i <= count; i += 1) {
            modules.push({
                id: "chain_mod_" + i,
                name: "ChainModule" + i,
                type: "domain",
                submodules: [
                    { id: "work", name: "work()" },
                ],
            });
        }
        flows.push({
            id: "chain_f_0",
            from: { module: "stress_target", submodule: "orchestrate" },
            to: { module: "chain_mod_1", submodule: "work" },
            type: "chainStep1()",
            relationType: "call",
            detailLevel: "call",
        });
        for (let i = 1; i < count; i += 1) {
            flows.push({
                id: "chain_f_" + i,
                from: { module: "chain_mod_" + i, submodule: "work" },
                to: { module: "chain_mod_" + (i + 1), submodule: "work" },
                type: "chainStep" + (i + 1) + "()",
                relationType: "call",
                detailLevel: "call",
            });
        }
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        api.setData({
            detailFilterOptions: ["event", "call", "read", "write"],
            modules,
            flows,
        }, { targetModuleId: "stress_target" });

        f.getColState("T", true).openSubmoduleIds.orchestrate = true;
        f.createBranch("T", "out", "orchestrate", ["chain_f_0"]);
        for (let i = 1; i < count; i += 1) {
            const parentKey = "B" + i;
            f.getColState(parentKey, false).openSubmoduleIds.work = true;
            f.createBranch(parentKey, "out", "work", ["chain_f_" + i]);
        }
        f.render();
    }, moduleCount);
}

async function diagramPanSetup(page) {
    return page.evaluate(() => {
        const diagram = document.getElementById("diagram");
        const gap = diagram && diagram.querySelector(".gap-column");
        if (!diagram || !gap) return null;
        const rect = gap.getBoundingClientRect();
        const maxScrollLeft = Math.max(0, diagram.scrollWidth - diagram.clientWidth);
        const maxScrollTop = Math.max(0, diagram.scrollHeight - diagram.clientHeight);
        if (maxScrollLeft < 40 && maxScrollTop < 40) {
            return {
                maxScrollLeft,
                maxScrollTop,
                startX: Math.floor(rect.left + rect.width / 2),
                startY: Math.floor(rect.top + Math.min(28, rect.height / 2)),
                beforeLeft: diagram.scrollLeft,
                beforeTop: diagram.scrollTop,
            };
        }
        const beforeLeft = maxScrollLeft > 20
            ? Math.min(Math.max(80, Math.floor(maxScrollLeft / 3)), Math.max(0, maxScrollLeft - 20))
            : 0;
        const beforeTop = maxScrollTop > 20
            ? Math.min(Math.max(40, Math.floor(maxScrollTop / 3)), Math.max(0, maxScrollTop - 20))
            : 0;
        diagram.scrollLeft = beforeLeft;
        diagram.scrollTop = beforeTop;
        return {
            maxScrollLeft,
            maxScrollTop,
            startX: Math.floor(rect.left + Math.max(16, Math.min(40, rect.width / 2))),
            startY: Math.floor(rect.top + Math.max(12, Math.min(34, rect.height / 4))),
            beforeLeft,
            beforeTop,
        };
    });
}

async function diagramScroll(page) {
    return page.evaluate(() => {
        const diagram = document.getElementById("diagram");
        return {
            left: diagram ? diagram.scrollLeft : 0,
            top: diagram ? diagram.scrollTop : 0,
        };
    });
}

async function checkedDetailFilterValues(page, panelSelector) {
    return page.evaluate((selector) => {
        const panel = document.querySelector(selector);
        if (!panel) return [];
        return Array.from(panel.querySelectorAll('input[type="checkbox"]'))
            .filter((input) => input.checked)
            .map((input) => input.value);
    }, panelSelector);
}

async function selectedDetailFilterValues(page, selectSelector) {
    return page.evaluate((selector) => {
        const select = document.querySelector(selector);
        if (!select) return [];
        return Array.from(select.options)
            .filter((option) => option.selected)
            .map((option) => option.value);
    }, selectSelector);
}

async function readDownloadAsText(download) {
    const stream = await download.createReadStream();
    if (!stream) throw new Error("Download stream is not available");
    const chunks = [];
    for await (const chunk of stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks).toString("utf8");
}

async function switchLayoutWithPromptHandling(page, nextMode) {
    const dialogHandler = async (dialog) => {
        if (dialog.type() === "prompt") {
            await dialog.accept("playwright-layout-switch");
            return;
        }
        await dialog.accept();
    };
    page.on("dialog", dialogHandler);
    try {
        await page.evaluate((mode) => {
            window.__FLOW_MAP_TEST_API__.commands.layoutMode(mode, false);
        }, nextMode);
    } finally {
        page.off("dialog", dialogHandler);
    }
}

async function syntheticTouchPan(page, startX, startY, endX, endY, pointerId) {
    const gap = page.locator("#diagram .gap-column").first();
    await gap.dispatchEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        pointerId,
        isPrimary: true,
        button: 0,
        buttons: 1,
        clientX: startX,
        clientY: startY,
    });
    await page.dispatchEvent("body", "pointermove", {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        pointerId,
        isPrimary: true,
        button: 0,
        buttons: 0,
        clientX: endX,
        clientY: endY,
    });
    await page.dispatchEvent("body", "pointerup", {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        pointerId,
        isPrimary: true,
        button: 0,
        buttons: 0,
        clientX: endX,
        clientY: endY,
    });
}

async function syntheticTouchDragFromLocator(page, locator, pointerId, deltaX, deltaY) {
    const box = await locator.boundingBox();
    if (!box) throw new Error("Cannot drag from invisible locator");
    const startX = Math.floor(box.x + Math.max(8, Math.min(box.width / 2, 28)));
    const startY = Math.floor(box.y + Math.max(8, Math.min(box.height / 2, 28)));
    const endX = Math.floor(startX + deltaX);
    const endY = Math.floor(startY + deltaY);
    await locator.dispatchEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        pointerId,
        isPrimary: true,
        button: 0,
        buttons: 1,
        clientX: startX,
        clientY: startY,
    });
    await page.dispatchEvent("body", "pointermove", {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        pointerId,
        isPrimary: true,
        button: 0,
        buttons: 0,
        clientX: endX,
        clientY: endY,
    });
    await page.dispatchEvent("body", "pointerup", {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        pointerId,
        isPrimary: true,
        button: 0,
        buttons: 0,
        clientX: endX,
        clientY: endY,
    });
}

async function syntheticLongPress(locator, pointerId, timeoutMs) {
    const contextMenu = locator.page().locator(".context-menu");
    await locator.dispatchEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        pointerId,
        isPrimary: true,
    });
    await expect(contextMenu).toBeVisible({ timeout: timeoutMs || 1500 });
    await locator.dispatchEvent("pointerup", {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        pointerId,
        isPrimary: true,
    });
}

async function clickUntilUnsuppressed(locator, isReady, timeoutMs) {
    await expect.poll(async () => {
        await locator.click();
        return await isReady();
    }, {
        timeout: timeoutMs || 2600,
    }).toBe(true);
}

async function delayedSyntheticClick(locator, delayMs, clientX, clientY) {
    const startedAt = Date.now();
    await expect.poll(() => Date.now() - startedAt, {
        timeout: Math.max(1200, delayMs + 900),
    }).toBeGreaterThanOrEqual(delayMs);
    await locator.dispatchEvent("click", {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY,
        detail: 1,
    });
}

async function startSyntheticTouch(locator, pointerId, clientX, clientY) {
    await locator.dispatchEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        pointerId,
        isPrimary: true,
        button: 0,
        buttons: 1,
        clientX,
        clientY,
    });
}

async function endSyntheticTouch(locator, pointerId, clientX, clientY) {
    await locator.dispatchEvent("pointerup", {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        pointerId,
        isPrimary: true,
        button: 0,
        buttons: 0,
        clientX,
        clientY,
    });
}

async function cancelSyntheticTouch(locator, pointerId, clientX, clientY) {
    await locator.dispatchEvent("pointercancel", {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        pointerId,
        isPrimary: true,
        button: 0,
        buttons: 0,
        clientX,
        clientY,
    });
}

async function keyboardOpenContextMenu(locator, shortcut) {
    await locator.focus();
    const page = locator.page();
    if (shortcut === "Shift+F10") {
        await locator.press("Shift+F10");
        const openedByShiftF10 = await expect.poll(async () => {
            return await page.locator(".context-menu").count();
        }, {
            timeout: 350,
        }).toBeGreaterThan(0).then(() => true).catch(() => false);
        if (!openedByShiftF10) {
            await locator.evaluate((node) => {
                node.dispatchEvent(new KeyboardEvent("keydown", {
                    bubbles: true,
                    cancelable: true,
                    key: "ContextMenu",
                    code: "ContextMenu",
                    keyCode: 93,
                    which: 93,
                }));
            });
        }
        return;
    }
    if (shortcut === "ContextMenu") {
        await locator.evaluate((node) => {
            node.dispatchEvent(new KeyboardEvent("keydown", {
                bubbles: true,
                cancelable: true,
                key: "ContextMenu",
                code: "ContextMenu",
                keyCode: 93,
                which: 93,
            }));
        });
        const openedByContextMenuKey = await expect.poll(async () => {
            return await page.locator(".context-menu").count();
        }, {
            timeout: 350,
        }).toBeGreaterThan(0).then(() => true).catch(() => false);
        if (!openedByContextMenuKey) {
            await locator.press("Shift+F10");
        }
        return;
    }
    throw new Error("Unsupported context menu shortcut: " + shortcut);
}

async function activateMenuItemByKeyboard(page, label) {
    const item = page.locator(".context-menu-item", {
        has: page.locator(".context-menu-label", { hasText: label }),
    }).first();
    if (!(await item.count())) return false;
    await item.focus();
    await page.keyboard.press("Enter");
    return true;
}

async function isMenuItemDisabled(page, label) {
    return page.evaluate((itemLabel) => {
        const items = Array.from(document.querySelectorAll(".context-menu-item"));
        const item = items.find((node) => {
            const labelNode = node.querySelector(".context-menu-label");
            return labelNode && labelNode.textContent === itemLabel;
        });
        if (!item) return null;
        return item.classList.contains("is-disabled");
    }, label);
}

async function focusedMenuItemLabel(page) {
    return page.evaluate(() => {
        const active = document.activeElement;
        if (!active || !active.classList || !active.classList.contains("context-menu-item")) return "";
        const labelNode = active.querySelector(".context-menu-label");
        return labelNode ? (labelNode.textContent || "") : "";
    });
}

test.beforeEach(async ({ page }) => {
    await page.goto(APP_URL);
    await page.waitForFunction(() => !!window.__FLOW_MAP_TEST_API__);
});

test("creates a branch from a flow pill and keeps picked branch visible", async ({ page }) => {
    await openSubmitSubmodule(page);

    const writePill = page.locator('.flow-pill[data-node-key="T"][data-side="out"]', {
        hasText: "storeAvailabilitySnapshot()",
    });
    await expect(writePill).toBeVisible();
    await writePill.click();

    await expect(page.locator(".module-card .module-header", { hasText: "InventoryService" })).toBeVisible();
    await expect(page.locator(".flow-pill.is-picked", { hasText: "storeAvailabilitySnapshot()" })).toBeVisible();

    await page.evaluate(() => {
        window.__FLOW_MAP_TEST_API__.commands.detailFilter(["event", "call", "read"]);
    });
    await expect(page.locator(".flow-pill.is-picked", { hasText: "storeAvailabilitySnapshot()" })).toBeVisible();
});

test("keeps multiple submodules open on the same module card", async ({ page }) => {
    const submitRow = page.locator('.submodule[data-node-key="T"][data-submodule-id="submit"] .submodule-row');
    const validateRow = page.locator('.submodule[data-node-key="T"][data-submodule-id="validate_payment"] .submodule-row');

    await expect(submitRow).toBeVisible();
    await expect(validateRow).toBeVisible();

    await submitRow.click();
    await validateRow.click();

    await expect(submitRow).toHaveAttribute("aria-expanded", "true");
    await expect(validateRow).toHaveAttribute("aria-expanded", "true");

    await expect(page.locator('.flow-pill[data-node-key="T"][data-side="out"][data-from-sub="submit"]', {
        hasText: "OrderSubmitted",
    })).toBeVisible();
    await expect(page.locator('.flow-pill[data-node-key="T"][data-side="out"][data-from-sub="validate_payment"]', {
        hasText: "findOrder()",
    })).toBeVisible();
});

test("read mode opens the right-side frame panel from clicks", async ({ page }) => {
    await openSubmitSubmodule(page);
    await page.locator('.flow-pill[data-node-key="T"][data-side="out"]', {
        hasText: "OrderSubmitted",
    }).click();

    await page.locator("#menu-edit").click();
    await page.locator(".context-menu-item", { hasText: "Edit Mode: Off" }).click();

    await expect(page.locator("body")).toHaveAttribute("data-edit-mode", "read");

    await page.locator(".module-card.is-target .module-header").click();
    await expect(page.locator("#frame-panel")).toHaveClass(/is-open/);
    await expect(page.locator("#frame-panel-title")).toContainText("Module: CheckoutController");

    await page.locator("#frame-panel-close").click();
    await expect(page.locator("#frame-panel")).not.toHaveClass(/is-open/);

    await page.locator('.submodule[data-node-key="T"][data-submodule-id="submit"] .submodule-row').click();
    await expect(page.locator("#frame-panel")).toHaveClass(/is-open/);
    await expect(page.locator("#frame-panel-title")).toContainText("Submodule: CheckoutController / submitOrder()");

    await page.locator("#frame-panel-close").click();
    await expect(page.locator("#frame-panel")).not.toHaveClass(/is-open/);
});

test("supports background drag-panning with real mouse and touch gestures", async ({ page }) => {
    await page.setViewportSize({ width: 500, height: 900 });
    await openStressFixture(page, 40);

    const mouseSetup = await diagramPanSetup(page);
    expect(mouseSetup).not.toBeNull();
    expect(mouseSetup.maxScrollLeft).toBeGreaterThan(20);
    expect(mouseSetup.maxScrollTop).toBeGreaterThan(20);
    await page.mouse.move(mouseSetup.startX, mouseSetup.startY);
    await page.mouse.down();
    await page.mouse.move(mouseSetup.startX - 130, mouseSetup.startY - 90, { steps: 8 });
    await page.mouse.up();
    const mouseAfter = await diagramScroll(page);
    expect(mouseAfter.left).toBeGreaterThanOrEqual(mouseSetup.beforeLeft + 18);
    expect(mouseAfter.top).toBeGreaterThanOrEqual(mouseSetup.beforeTop + 10);
    await expect(page.locator("#diagram")).not.toHaveClass(/is-panning/);

    const touchSetup = await diagramPanSetup(page);
    expect(touchSetup).not.toBeNull();
    expect(touchSetup.maxScrollLeft).toBeGreaterThan(20);
    expect(touchSetup.maxScrollTop).toBeGreaterThan(20);
    await syntheticTouchPan(page, touchSetup.startX, touchSetup.startY, touchSetup.startX - 130, touchSetup.startY - 90, 91);
    const touchAfter = await diagramScroll(page);
    expect(touchAfter.left).toBeGreaterThanOrEqual(touchSetup.beforeLeft + 18);
    expect(touchAfter.top).toBeGreaterThanOrEqual(touchSetup.beforeTop + 10);
    await expect(page.locator("#diagram")).not.toHaveClass(/is-panning/);
});

test("touch background pan starts only after movement threshold", async ({ page }) => {
    await page.setViewportSize({ width: 500, height: 900 });
    await openStressFixture(page, 40);

    const setup = await diagramPanSetup(page);
    expect(setup).not.toBeNull();

    const gap = page.locator("#diagram .gap-column").first();
    await gap.dispatchEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        pointerId: 96,
        isPrimary: true,
        button: 0,
        buttons: 1,
        clientX: setup.startX,
        clientY: setup.startY,
    });
    await expect(page.locator("#diagram")).not.toHaveClass(/is-panning/);

    const beforeSmallMove = await diagramScroll(page);
    await page.dispatchEvent("body", "pointermove", {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        pointerId: 96,
        isPrimary: true,
        button: 0,
        buttons: 0,
        clientX: setup.startX + 2,
        clientY: setup.startY + 3,
    });
    const afterSmallMove = await diagramScroll(page);
    expect(Math.abs(afterSmallMove.left - beforeSmallMove.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterSmallMove.top - beforeSmallMove.top)).toBeLessThanOrEqual(1);
    await expect(page.locator("#diagram")).not.toHaveClass(/is-panning/);

    await page.dispatchEvent("body", "pointermove", {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        pointerId: 96,
        isPrimary: true,
        button: 0,
        buttons: 0,
        clientX: setup.startX - 60,
        clientY: setup.startY - 20,
    });
    await expect(page.locator("#diagram")).toHaveClass(/is-panning/);
    const afterLargeMove = await diagramScroll(page);
    expect(afterLargeMove.left).toBeGreaterThan(beforeSmallMove.left + 12);

    await page.dispatchEvent("body", "pointerup", {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        pointerId: 96,
        isPrimary: true,
        button: 0,
        buttons: 0,
        clientX: setup.startX - 60,
        clientY: setup.startY - 20,
    });
    await expect(page.locator("#diagram")).not.toHaveClass(/is-panning/);
});

test("long-press touch opens context menus for module, submodule, and flow", async ({ page }) => {
    const moduleHeader = page.locator(".module-card.is-target .module-header");
    await expect(moduleHeader).toBeVisible();

    await syntheticLongPress(moduleHeader, 71);
    await expect(page.locator(".context-menu")).toBeVisible();
    await expect(page.locator(".context-menu-label", { hasText: "View" })).toBeVisible();
    await page.keyboard.press("Escape");

    const submitRow = page.locator('.submodule[data-node-key="T"][data-submodule-id="submit"] .submodule-row');
    await expect(submitRow).toBeVisible();
    await syntheticLongPress(submitRow, 72);
    await expect(page.locator(".context-menu")).toBeVisible();
    await expect(page.locator(".context-menu-label", { hasText: "View" })).toBeVisible();
    await page.keyboard.press("Escape");
    await clickUntilUnsuppressed(submitRow, async () => {
        return (await submitRow.getAttribute("aria-expanded")) === "true";
    });
    const flowPill = page.locator('.flow-pill[data-node-key="T"][data-side="out"]', { hasText: "OrderSubmitted" }).first();
    await expect(flowPill).toBeVisible();
    await syntheticLongPress(flowPill, 73);
    await expect(page.locator(".context-menu")).toBeVisible();
    await expect(page.locator(".context-menu-label", { hasText: "View" })).toBeVisible();
});

test("touch long-press does not also trigger primary click actions", async ({ page }) => {
    await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        f.getColState("T", true).expanded = false;
        f.getColState("T", true).openSubmoduleIds = {};
        f.render();
    });

    const moduleHeader = page.locator(".module-card.is-target .module-header");
    await expect(moduleHeader).toHaveAttribute("aria-expanded", "false");
    await syntheticLongPress(moduleHeader, 171);
    await expect(page.locator(".context-menu")).toBeVisible();
    await expect(moduleHeader).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Escape");
    await clickUntilUnsuppressed(moduleHeader, async () => {
        return (await moduleHeader.getAttribute("aria-expanded")) === "true";
    });

    const submitRow = page.locator('.submodule[data-node-key="T"][data-submodule-id="submit"] .submodule-row');
    await expect(submitRow).toBeVisible();
    await syntheticLongPress(submitRow, 172);
    await expect(page.locator(".context-menu")).toBeVisible();
    await expect(submitRow).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Escape");
    await clickUntilUnsuppressed(submitRow, async () => {
        return (await submitRow.getAttribute("aria-expanded")) === "true";
    });
    const branchCountBefore = await page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().branches.length);
    const flowPill = page.locator('.flow-pill[data-node-key="T"][data-side="out"]', { hasText: "OrderSubmitted" }).first();
    await expect(flowPill).toBeVisible();
    await syntheticLongPress(flowPill, 173);
    await expect(page.locator(".context-menu")).toBeVisible();
    const branchCountAfter = await page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().branches.length);
    expect(branchCountAfter).toBe(branchCountBefore);
});

test("delayed synthetic click after touch long-press is still suppressed", async ({ page }) => {
    await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        f.getColState("T", true).expanded = false;
        f.getColState("T", true).openSubmoduleIds = {};
        f.render();
    });

    const moduleHeader = page.locator(".module-card.is-target .module-header");
    await expect(moduleHeader).toHaveAttribute("aria-expanded", "false");
    await syntheticLongPress(moduleHeader, 271);
    await expect(page.locator(".context-menu")).toBeVisible();
    await delayedSyntheticClick(moduleHeader, 300, 84, 84);
    await expect(moduleHeader).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Escape");

    await moduleHeader.click();
    await expect(moduleHeader).toHaveAttribute("aria-expanded", "true");

    const submitRow = page.locator('.submodule[data-node-key="T"][data-submodule-id="submit"] .submodule-row');
    await expect(submitRow).toBeVisible();
    await expect(submitRow).toHaveAttribute("aria-expanded", "false");
    await syntheticLongPress(submitRow, 272);
    await expect(page.locator(".context-menu")).toBeVisible();
    await delayedSyntheticClick(submitRow, 300, 88, 88);
    await expect(submitRow).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Escape");

    await submitRow.click();
    const flowPill = page.locator('.flow-pill[data-node-key="T"][data-side="out"]', { hasText: "OrderSubmitted" }).first();
    await expect(flowPill).toBeVisible();
    const branchCountBefore = await page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().branches.length);
    await syntheticLongPress(flowPill, 273);
    await expect(page.locator(".context-menu")).toBeVisible();
    await delayedSyntheticClick(flowPill, 300, 92, 92);
    const branchCountAfter = await page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().branches.length);
    expect(branchCountAfter).toBe(branchCountBefore);
    await page.keyboard.press("Escape");
});

test("long-press cancellation paths behave correctly for touch", async ({ page }) => {
    const moduleHeader = page.locator(".module-card.is-target .module-header");
    await expect(moduleHeader).toBeVisible();

    await startSyntheticTouch(moduleHeader, 141, 120, 120);
    await page.dispatchEvent("body", "pointermove", {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        pointerId: 141,
        isPrimary: true,
        button: 0,
        buttons: 0,
        clientX: 132,
        clientY: 120,
    });
    await endSyntheticTouch(moduleHeader, 141, 132, 120);
    await expect(page.locator(".context-menu")).toHaveCount(0, { timeout: 850 });

    await startSyntheticTouch(moduleHeader, 142, 140, 140);
    await endSyntheticTouch(moduleHeader, 142, 140, 140);
    await expect(page.locator(".context-menu")).toHaveCount(0, { timeout: 850 });

    await startSyntheticTouch(moduleHeader, 143, 160, 160);
    await page.dispatchEvent("body", "pointerup", {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        pointerId: 244,
        isPrimary: false,
        button: 0,
        buttons: 0,
        clientX: 40,
        clientY: 40,
    });
    await expect(page.locator(".context-menu")).toBeVisible({ timeout: 1500 });
    await page.keyboard.press("Escape");
    await endSyntheticTouch(moduleHeader, 143, 160, 160);
});

test("pointercancel prevents long-press context menu and cleans up touch listeners", async ({ page }) => {
    const moduleHeader = page.locator(".module-card.is-target .module-header");
    await expect(moduleHeader).toBeVisible();

    await startSyntheticTouch(moduleHeader, 151, 180, 180);
    await page.dispatchEvent("body", "pointercancel", {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        pointerId: 151,
        isPrimary: true,
        button: 0,
        buttons: 0,
        clientX: 180,
        clientY: 180,
    });
    await expect(page.locator(".context-menu")).toHaveCount(0, { timeout: 900 });

    await syntheticLongPress(moduleHeader, 152);
    await expect(page.locator(".context-menu")).toBeVisible();
});

test("pointercancel ends touch drag-panning without leaving stale panning state", async ({ page }) => {
    await page.setViewportSize({ width: 500, height: 900 });
    await openStressFixture(page, 40);

    const setup = await diagramPanSetup(page);
    expect(setup).not.toBeNull();
    expect(setup.maxScrollLeft).toBeGreaterThan(20);

    const gap = page.locator("#diagram .gap-column").first();
    await gap.dispatchEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        pointerId: 161,
        isPrimary: true,
        button: 0,
        buttons: 1,
        clientX: setup.startX,
        clientY: setup.startY,
    });

    await page.dispatchEvent("body", "pointermove", {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        pointerId: 161,
        isPrimary: true,
        button: 0,
        buttons: 0,
        clientX: setup.startX - 120,
        clientY: setup.startY,
    });

    const moved = await diagramScroll(page);
    expect(moved.left).toBeGreaterThan(setup.beforeLeft + 15);
    await expect(page.locator("#diagram")).toHaveClass(/is-panning/);

    await cancelSyntheticTouch(gap, 161, setup.startX - 120, setup.startY);
    await expect(page.locator("#diagram")).not.toHaveClass(/is-panning/);

    const afterCancel = await diagramScroll(page);
    await page.dispatchEvent("body", "pointermove", {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        pointerId: 161,
        isPrimary: true,
        button: 0,
        buttons: 0,
        clientX: setup.startX - 200,
        clientY: setup.startY,
    });
    const afterStrayMove = await diagramScroll(page);
    expect(Math.abs(afterStrayMove.left - afterCancel.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterStrayMove.top - afterCancel.top)).toBeLessThanOrEqual(1);

    const restartSetup = await diagramPanSetup(page);
    expect(restartSetup).not.toBeNull();
    await syntheticTouchPan(page, restartSetup.startX, restartSetup.startY, restartSetup.startX - 110, restartSetup.startY, 162);
    const afterRestart = await diagramScroll(page);
    expect(afterRestart.left).toBeGreaterThan(restartSetup.beforeLeft + 15);
    await expect(page.locator("#diagram")).not.toHaveClass(/is-panning/);
});

test("narrow touch viewport keeps pan, long-press, and vertical scroll behaviors separated on large graphs", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openStressFixture(page, 90);

    await expect(page.locator(".module-card")).toHaveCount(91);
    await expect(page.locator('.flow-pill[data-node-key="T"][data-side="out"]')).toHaveCount(90);

    const beforeLongPress = await diagramScroll(page);
    const branchHeader = page.locator(".module-card:not(.is-target) .module-header").first();
    await expect(branchHeader).toBeVisible();
    await syntheticLongPress(branchHeader, 811);
    await expect(page.locator(".context-menu")).toBeVisible();
    const afterLongPress = await diagramScroll(page);
    expect(Math.abs(afterLongPress.left - beforeLongPress.left)).toBeLessThanOrEqual(2);
    expect(Math.abs(afterLongPress.top - beforeLongPress.top)).toBeLessThanOrEqual(2);
    await expect(page.locator("#diagram")).not.toHaveClass(/is-panning/);
    await page.keyboard.press("Escape");

    const panSetup = await diagramPanSetup(page);
    expect(panSetup).not.toBeNull();
    expect(panSetup.maxScrollLeft).toBeGreaterThan(20);
    expect(panSetup.maxScrollTop).toBeGreaterThan(20);
    await syntheticTouchPan(page, panSetup.startX, panSetup.startY, panSetup.startX - 120, panSetup.startY - 80, 812);
    const afterBackgroundPan = await diagramScroll(page);
    expect(afterBackgroundPan.left).toBeGreaterThan(panSetup.beforeLeft + 15);
    expect(afterBackgroundPan.top).toBeGreaterThan(panSetup.beforeTop + 15);
    await expect(page.locator("#diagram")).not.toHaveClass(/is-panning/);

    const beforeVerticalSwipe = await diagramScroll(page);
    const gap = page.locator("#diagram .gap-column").first();
    await gap.dispatchEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        pointerId: 813,
        isPrimary: true,
        button: 0,
        buttons: 1,
        clientX: panSetup.startX,
        clientY: panSetup.startY,
    });
    await page.dispatchEvent("body", "pointermove", {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        pointerId: 813,
        isPrimary: true,
        button: 0,
        buttons: 0,
        clientX: panSetup.startX + 2,
        clientY: panSetup.startY - 130,
    });
    await page.dispatchEvent("body", "pointerup", {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        pointerId: 813,
        isPrimary: true,
        button: 0,
        buttons: 0,
        clientX: panSetup.startX + 2,
        clientY: panSetup.startY - 130,
    });
    const afterVerticalSwipe = await diagramScroll(page);
    expect(afterVerticalSwipe.top).toBeGreaterThan(beforeVerticalSwipe.top + 20);
    expect(Math.abs(afterVerticalSwipe.left - beforeVerticalSwipe.left)).toBeLessThanOrEqual(20);
    await expect(page.locator("#diagram")).not.toHaveClass(/is-panning/);
});

test("narrow touch viewport supports reliable horizontal background pan on large graphs", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openStressFixture(page, 90);

    const panSetup = await diagramPanSetup(page);
    expect(panSetup).not.toBeNull();
    expect(panSetup.maxScrollLeft).toBeGreaterThan(20);

    const beforeHorizontalSwipe = await diagramScroll(page);
    const gap = page.locator("#diagram .gap-column").first();
    await gap.dispatchEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        pointerId: 814,
        isPrimary: true,
        button: 0,
        buttons: 1,
        clientX: panSetup.startX,
        clientY: panSetup.startY,
    });
    await page.dispatchEvent("body", "pointermove", {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        pointerId: 814,
        isPrimary: true,
        button: 0,
        buttons: 0,
        clientX: panSetup.startX - 170,
        clientY: panSetup.startY + 4,
    });
    await page.dispatchEvent("body", "pointerup", {
        bubbles: true,
        cancelable: true,
        pointerType: "touch",
        pointerId: 814,
        isPrimary: true,
        button: 0,
        buttons: 0,
        clientX: panSetup.startX - 170,
        clientY: panSetup.startY + 4,
    });

    const afterHorizontalSwipe = await diagramScroll(page);
    expect(afterHorizontalSwipe.left).toBeGreaterThan(beforeHorizontalSwipe.left + 35);
    expect(Math.abs(afterHorizontalSwipe.top - beforeHorizontalSwipe.top)).toBeLessThanOrEqual(18);
    await expect(page.locator("#diagram")).not.toHaveClass(/is-panning/);
});

test("tiny touch viewport does not start background pan from interactive controls", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    await openStressFixture(page, 90);

    const diagram = page.locator("#diagram");
    const interactiveTargets = [
        page.locator(".module-card.is-target .module-header").first(),
        page.locator('.submodule[data-node-key="T"][data-submodule-id="orchestrate"] .submodule-row').first(),
        page.locator('.flow-pill[data-node-key="T"][data-side="out"]').first(),
    ];

    for (let i = 0; i < interactiveTargets.length; i += 1) {
        const before = await diagramScroll(page);
        await syntheticTouchDragFromLocator(page, interactiveTargets[i], 910 + i, -120, -22);
        const after = await diagramScroll(page);
        expect(Math.abs(after.left - before.left)).toBeLessThanOrEqual(2);
        expect(Math.abs(after.top - before.top)).toBeLessThanOrEqual(2);
        await expect(diagram).not.toHaveClass(/is-panning/);
    }
});

test("tiny touch viewport controls meet touch target size and taps stay reliable", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    await openStressFixture(page, 90);

    const diagram = page.locator("#diagram");
    const moduleHeader = page.locator(".module-card.is-target .module-header").first();
    const submoduleRow = page.locator('.submodule[data-node-key="T"][data-submodule-id="orchestrate"] .submodule-row').first();
    const flowPill = page.locator('.flow-pill[data-node-key="T"][data-side="out"]').first();

    const touchMetrics = await page.evaluate(() => {
        function metrics(selector) {
            const node = document.querySelector(selector);
            if (!node) return null;
            const rect = node.getBoundingClientRect();
            return {
                width: rect.width,
                height: rect.height,
            };
        }
        return {
            moduleHeader: metrics(".module-card.is-target .module-header"),
            submoduleRow: metrics('.submodule[data-node-key="T"][data-submodule-id="orchestrate"] .submodule-row'),
            flowPill: metrics('.flow-pill[data-node-key="T"][data-side="out"]'),
        };
    });
    expect(touchMetrics.moduleHeader).not.toBeNull();
    expect(touchMetrics.submoduleRow).not.toBeNull();
    expect(touchMetrics.flowPill).not.toBeNull();
    expect(touchMetrics.moduleHeader.width).toBeGreaterThanOrEqual(44);
    expect(touchMetrics.moduleHeader.height).toBeGreaterThanOrEqual(44);
    expect(touchMetrics.submoduleRow.width).toBeGreaterThanOrEqual(44);
    expect(touchMetrics.submoduleRow.height).toBeGreaterThanOrEqual(44);
    expect(touchMetrics.flowPill.width).toBeGreaterThanOrEqual(44);
    expect(touchMetrics.flowPill.height).toBeGreaterThanOrEqual(44);

    await expect(moduleHeader).toHaveAttribute("aria-expanded", "true");
    await moduleHeader.click();
    await expect(moduleHeader).toHaveAttribute("aria-expanded", "false");
    await moduleHeader.click();
    await expect(moduleHeader).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator(".context-menu")).toHaveCount(0);
    await expect(diagram).not.toHaveClass(/is-panning/);

    await expect(submoduleRow).toHaveAttribute("aria-expanded", "true");
    await submoduleRow.click();
    await expect(submoduleRow).toHaveAttribute("aria-expanded", "false");
    await submoduleRow.click();
    await expect(submoduleRow).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator(".context-menu")).toHaveCount(0);
    await expect(diagram).not.toHaveClass(/is-panning/);

    const beforeBranchCount = await page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().branches.length);
    await flowPill.click();
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().branches.length);
    }).toBe(beforeBranchCount - 1);
    await flowPill.click();
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().branches.length);
    }).toBe(beforeBranchCount);
    await expect(page.locator(".context-menu")).toHaveCount(0);
    await expect(diagram).not.toHaveClass(/is-panning/);

    await expect(moduleHeader).toBeVisible();
    await expect(submoduleRow).toBeVisible();
    await expect(flowPill).toBeVisible();
});

test("tiny viewport orientation change keeps sidebar, frame panel, and diagram non-overlapping", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    await openStressFixture(page, 90);

    const switchToSidebarDialogHandler = async (dialog) => {
        if (dialog.type() === "prompt") {
            await dialog.accept("keyboard-layout-switch");
            return;
        }
        await dialog.accept();
    };
    page.on("dialog", switchToSidebarDialogHandler);
    try {
        await page.evaluate(() => {
            window.__FLOW_MAP_TEST_API__.commands.layoutMode("sidebar", false);
        });
    } finally {
        page.off("dialog", switchToSidebarDialogHandler);
    }
    await expect(page.locator("body")).toHaveAttribute("data-layout-mode", "sidebar");

    await page.locator("#sidebar-menu-edit").click();
    await page.locator(".context-menu-item", { hasText: "Edit Mode: Off" }).click();
    await expect(page.locator("body")).toHaveAttribute("data-edit-mode", "read");

    await page.locator(".module-card.is-target .module-header").click();
    await expect(page.locator("#frame-panel")).toHaveClass(/is-open/);

    await page.setViewportSize({ width: 740, height: 320 });
    await expect(page.locator("#view-sidebar")).toHaveAttribute("aria-hidden", "false");
    await expect(page.locator("#frame-panel")).toHaveClass(/is-open/);

    const overlapMetrics = await page.evaluate(() => {
        function rect(id) {
            const node = document.getElementById(id);
            return node ? node.getBoundingClientRect() : null;
        }
        function overlap(a, b) {
            if (!a || !b) return false;
            const left = Math.max(a.left, b.left);
            const right = Math.min(a.right, b.right);
            const top = Math.max(a.top, b.top);
            const bottom = Math.min(a.bottom, b.bottom);
            return right - left > 1 && bottom - top > 1;
        }

        const sidebar = rect("view-sidebar");
        const diagram = rect("diagram");
        const frame = rect("frame-panel");
        return {
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
            sidebarWidth: sidebar ? sidebar.width : 0,
            diagramWidth: diagram ? diagram.width : 0,
            frameWidth: frame ? frame.width : 0,
            sidebarDiagramOverlap: overlap(sidebar, diagram),
            frameDiagramOverlap: overlap(frame, diagram),
            sidebarFrameOverlap: overlap(sidebar, frame),
            frameOpen: !!(document.getElementById("frame-panel") && document.getElementById("frame-panel").classList.contains("is-open")),
        };
    });

    expect(overlapMetrics.frameOpen).toBeTruthy();
    expect(overlapMetrics.viewportWidth).toBeGreaterThanOrEqual(740);
    expect(overlapMetrics.viewportHeight).toBeGreaterThanOrEqual(320);
    expect(overlapMetrics.sidebarWidth).toBeGreaterThan(180);
    expect(overlapMetrics.diagramWidth).toBeGreaterThan(70);
    expect(overlapMetrics.frameWidth).toBeGreaterThan(200);
    expect(overlapMetrics.sidebarDiagramOverlap).toBeFalsy();
    expect(overlapMetrics.frameDiagramOverlap).toBeFalsy();
    expect(overlapMetrics.sidebarFrameOverlap).toBeFalsy();
});

test("tiny touch viewport keeps vertical background swipes stable", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    await openStressFixture(page, 90);

    const setup = await diagramPanSetup(page);
    expect(setup).not.toBeNull();
    expect(setup.maxScrollTop).toBeGreaterThan(20);

    const before = await diagramScroll(page);
    await syntheticTouchPan(page, setup.startX, setup.startY, setup.startX + 2, setup.startY - 160, 940);
    const after = await diagramScroll(page);
    expect(after.top).toBeGreaterThan(before.top + 24);
    expect(Math.abs(after.left - before.left)).toBeLessThanOrEqual(14);
    await expect(page.locator("#diagram")).not.toHaveClass(/is-panning/);
});

test("tiny touch viewport keeps native vertical scroll, long-press, and pan interactions consistent", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    await openStressFixture(page, 90);

    const diagram = page.locator("#diagram");
    const gap = page.locator("#diagram .gap-column").first();
    await expect(gap).toBeVisible();

    const gapBox = await gap.boundingBox();
    expect(gapBox).not.toBeNull();
    const hoverX = Math.floor(gapBox.x + Math.max(10, Math.min(28, gapBox.width / 2)));
    const hoverY = Math.floor(gapBox.y + Math.max(10, Math.min(30, gapBox.height / 3)));
    await page.mouse.move(hoverX, hoverY);

    const beforeWheel = await diagramScroll(page);
    await page.mouse.wheel(0, 260);
    await expect.poll(async () => {
        const afterWheel = await diagramScroll(page);
        return afterWheel.top;
    }).toBeGreaterThan(beforeWheel.top + 16);
    await expect(diagram).not.toHaveClass(/is-panning/);

    const beforeLongPress = await diagramScroll(page);
    const branchHeader = page.locator(".module-card:not(.is-target) .module-header").first();
    await syntheticLongPress(branchHeader, 971);
    await expect(page.locator(".context-menu")).toBeVisible();
    const afterLongPress = await diagramScroll(page);
    expect(Math.abs(afterLongPress.top - beforeLongPress.top)).toBeLessThanOrEqual(2);
    expect(Math.abs(afterLongPress.left - beforeLongPress.left)).toBeLessThanOrEqual(2);
    await expect(diagram).not.toHaveClass(/is-panning/);
    await page.keyboard.press("Escape");

    const panSetup = await diagramPanSetup(page);
    expect(panSetup).not.toBeNull();
    await syntheticTouchPan(page, panSetup.startX, panSetup.startY, panSetup.startX - 120, panSetup.startY - 70, 972);
    const afterPan = await diagramScroll(page);
    expect(afterPan.left).toBeGreaterThan(panSetup.beforeLeft + 12);
    expect(afterPan.top).toBeGreaterThan(panSetup.beforeTop + 12);
    await expect(diagram).not.toHaveClass(/is-panning/);
});

test("tiny touch jitter on interactive controls does not hijack pan and controls remain tappable", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    await openStressFixture(page, 90);

    const diagram = page.locator("#diagram");
    async function jitterTap(locator, pointerId) {
        const before = await diagramScroll(page);
        const box = await locator.boundingBox();
        expect(box).not.toBeNull();
        const startX = Math.floor(box.x + Math.max(8, Math.min(box.width / 2, 26)));
        const startY = Math.floor(box.y + Math.max(8, Math.min(box.height / 2, 26)));
        await locator.dispatchEvent("pointerdown", {
            bubbles: true,
            cancelable: true,
            pointerType: "touch",
            pointerId,
            isPrimary: true,
            button: 0,
            buttons: 1,
            clientX: startX,
            clientY: startY,
        });
        await page.dispatchEvent("body", "pointermove", {
            bubbles: true,
            cancelable: true,
            pointerType: "touch",
            pointerId,
            isPrimary: true,
            button: 0,
            buttons: 0,
            clientX: startX + 3,
            clientY: startY + 2,
        });
        await page.dispatchEvent("body", "pointerup", {
            bubbles: true,
            cancelable: true,
            pointerType: "touch",
            pointerId,
            isPrimary: true,
            button: 0,
            buttons: 0,
            clientX: startX + 3,
            clientY: startY + 2,
        });
        const after = await diagramScroll(page);
        expect(Math.abs(after.left - before.left)).toBeLessThanOrEqual(2);
        expect(Math.abs(after.top - before.top)).toBeLessThanOrEqual(2);
        await expect(diagram).not.toHaveClass(/is-panning/);
    }

    const moduleHeader = page.locator(".module-card.is-target .module-header").first();
    await expect(moduleHeader).toBeVisible();
    await expect(moduleHeader).toHaveAttribute("aria-expanded", "true");
    await jitterTap(moduleHeader, 991);
    await clickUntilUnsuppressed(moduleHeader, async () => {
        return (await moduleHeader.getAttribute("aria-expanded")) === "false";
    }, 2600);
    await expect(moduleHeader).toHaveAttribute("aria-expanded", "false");
    await moduleHeader.click();
    await expect(moduleHeader).toHaveAttribute("aria-expanded", "true");

    const submitRow = page.locator('.submodule[data-node-key="T"][data-submodule-id="orchestrate"] .submodule-row').first();
    await expect(submitRow).toBeVisible();
    await expect(submitRow).toHaveAttribute("aria-expanded", "true");
    await jitterTap(submitRow, 992);
    await clickUntilUnsuppressed(submitRow, async () => {
        return (await submitRow.getAttribute("aria-expanded")) === "false";
    }, 2600);
    await expect(submitRow).toHaveAttribute("aria-expanded", "false");
    await submitRow.click();
    await expect(submitRow).toHaveAttribute("aria-expanded", "true");

    const flowPill = page.locator('.flow-pill[data-node-key="T"][data-side="out"][data-from-sub="orchestrate"]').first();
    await expect(flowPill).toBeVisible();
    const beforeBranches = await page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().branches.length);
    await jitterTap(flowPill, 993);
    const afterJitterBranches = await page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().branches.length);
    expect(afterJitterBranches).toBe(beforeBranches);
    await clickUntilUnsuppressed(flowPill, async () => {
        return (await page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().branches.length)) === (beforeBranches - 1);
    }, 2600);
    await clickUntilUnsuppressed(flowPill, async () => {
        return (await page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().branches.length)) === beforeBranches;
    }, 2600);
    await expect(page.locator('.flow-pill[data-node-key="T"][data-side="out"][data-from-sub="orchestrate"]')).toHaveCount(90);
});

test("switching between Top Panel and Sidebar keeps frame panel usable on small viewport", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    await page.locator("#menu-edit").click();
    await page.locator(".context-menu-item", { hasText: "Edit Mode: Off" }).click();
    await expect(page.locator("body")).toHaveAttribute("data-edit-mode", "read");

    await page.locator(".module-card.is-target .module-header").click();
    await expect(page.locator("#frame-panel")).toHaveClass(/is-open/);
    await expect(page.locator("#frame-panel-close")).toBeVisible();
    await expect(page.locator("#frame-panel-title")).toContainText("Module: CheckoutController");

    await switchLayoutWithPromptHandling(page, "sidebar");
    await expect(page.locator("body")).toHaveAttribute("data-layout-mode", "sidebar");
    await expect(page.locator("#view-sidebar")).toHaveAttribute("aria-hidden", "false");
    await expect(page.locator("#frame-panel")).toHaveClass(/is-open/);
    await expect(page.locator("#frame-panel-close")).toBeVisible();

    const sidebarMetrics = await page.evaluate(() => {
        const framePanel = document.getElementById("frame-panel");
        const frameRect = framePanel.getBoundingClientRect();
        const sidebarRect = document.getElementById("view-sidebar").getBoundingClientRect();
        const diagramRect = document.getElementById("diagram").getBoundingClientRect();
        return {
            viewportWidth: window.innerWidth,
            frameOpen: framePanel.classList.contains("is-open"),
            frameLeft: frameRect.left,
            frameRight: frameRect.right,
            frameWidth: frameRect.width,
            sidebarWidth: sidebarRect.width,
            diagramLeft: diagramRect.left,
            diagramRight: diagramRect.right,
        };
    });
    expect(sidebarMetrics.frameOpen).toBeTruthy();
    expect(sidebarMetrics.frameWidth).toBeLessThanOrEqual(sidebarMetrics.viewportWidth + 1);
    expect(sidebarMetrics.frameLeft).toBeLessThan(sidebarMetrics.viewportWidth);
    expect(sidebarMetrics.frameRight).toBeGreaterThan(0);
    expect(sidebarMetrics.sidebarWidth).toBeGreaterThan(150);
    expect(sidebarMetrics.diagramRight).toBeLessThanOrEqual(sidebarMetrics.viewportWidth + 1);

    await page.locator("#frame-panel-close").click();
    await expect(page.locator("#frame-panel")).not.toHaveClass(/is-open/);
    await page.locator("#sidebar-menu-view").click();
    await page.locator(".context-menu-item", { hasText: "Layout: Top Panel" }).click();
    await expect(page.locator("body")).toHaveAttribute("data-layout-mode", "top");

    await page.locator(".module-card.is-target .module-header").click();
    await expect(page.locator("#frame-panel")).toHaveClass(/is-open/);
    await expect(page.locator("#frame-panel-title")).toContainText("Module: CheckoutController");
});

test("dynamic viewport and safe-area insets keep toolbar, sidebar, and frame controls reachable", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    await page.locator("#menu-edit").click();
    await page.locator(".context-menu-item", { hasText: "Edit Mode: Off" }).click();
    await expect(page.locator("body")).toHaveAttribute("data-edit-mode", "read");

    await page.locator(".module-card.is-target .module-header").click();
    await expect(page.locator("#frame-panel")).toHaveClass(/is-open/);

    await page.evaluate(() => {
        const rootStyle = document.documentElement.style;
        rootStyle.setProperty("--app-vw", "390px");
        rootStyle.setProperty("--app-vh", "704px");
        rootStyle.setProperty("--app-viewport-offset-top", "22px");
        rootStyle.setProperty("--app-viewport-offset-left", "0px");
        rootStyle.setProperty("--app-viewport-bottom-inset", "118px");
        rootStyle.setProperty("--app-viewport-right-inset", "0px");
        window.dispatchEvent(new Event("resize"));
    });

    await expect(page.locator("#menu-view")).toBeVisible();
    await expect(page.locator("#frame-panel-close")).toBeVisible();
    await page.locator("#menu-view").click();
    await expect(page.locator(".context-menu")).toBeVisible();
    await page.keyboard.press("Escape");

    const topMetrics = await page.evaluate(() => {
        function rect(selector) {
            const node = document.querySelector(selector);
            if (!node) return null;
            const r = node.getBoundingClientRect();
            return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
        }
        function overlaps(a, b) {
            if (!a || !b) return false;
            const left = Math.max(a.left, b.left);
            const right = Math.min(a.right, b.right);
            const top = Math.max(a.top, b.top);
            const bottom = Math.min(a.bottom, b.bottom);
            return right - left > 1 && bottom - top > 1;
        }
        const viewButton = rect("#menu-view");
        const frameClose = rect("#frame-panel-close");
        const toolbar = rect(".toolbar");
        const frame = rect("#frame-panel");
        return {
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
            viewButton,
            frameClose,
            toolbar,
            frame,
            toolbarFrameOverlap: overlaps(toolbar, frame),
        };
    });

    expect(topMetrics.viewButton).not.toBeNull();
    expect(topMetrics.frameClose).not.toBeNull();
    expect(topMetrics.toolbarFrameOverlap).toBeFalsy();
    await page.locator("#frame-panel-close").click();
    await expect(page.locator("#frame-panel")).not.toHaveClass(/is-open/);
    await page.locator(".module-card.is-target .module-header").click();
    await expect(page.locator("#frame-panel")).toHaveClass(/is-open/);

    await switchLayoutWithPromptHandling(page, "sidebar");
    await expect(page.locator("body")).toHaveAttribute("data-layout-mode", "sidebar");
    await expect(page.locator("#view-sidebar")).toHaveAttribute("aria-hidden", "false");
    await expect(page.locator("#frame-panel")).toHaveClass(/is-open/);
    await page.waitForTimeout(350);

    const sidebarMetrics = await page.evaluate(() => {
        function rect(id) {
            const node = document.getElementById(id);
            if (!node) return null;
            const r = node.getBoundingClientRect();
            return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
        }
        function overlap(a, b) {
            if (!a || !b) return false;
            const left = Math.max(a.left, b.left);
            const right = Math.min(a.right, b.right);
            const top = Math.max(a.top, b.top);
            const bottom = Math.min(a.bottom, b.bottom);
            return right - left > 1 && bottom - top > 1;
        }
        const sidebar = rect("view-sidebar");
        const frame = rect("frame-panel");
        const diagram = rect("diagram");
        const sidebarMenuView = document.getElementById("sidebar-menu-view");
        const sidebarMenuRect = sidebarMenuView ? sidebarMenuView.getBoundingClientRect() : null;
        const frameClose = document.getElementById("frame-panel-close");
        const frameCloseRect = frameClose ? frameClose.getBoundingClientRect() : null;
        function isReachable(node, rect) {
            if (!node || !rect) return false;
            const cx = Math.max(1, Math.min(window.innerWidth - 1, Math.floor(rect.left + rect.width / 2)));
            const cy = Math.max(1, Math.min(window.innerHeight - 1, Math.floor(rect.top + rect.height / 2)));
            const hit = document.elementFromPoint(cx, cy);
            return !!(hit && (hit === node || node.contains(hit)));
        }
        return {
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
            sidebar,
            frame,
            diagram,
            sidebarMenuRect,
            frameCloseRect,
            sidebarMenuReachable: isReachable(sidebarMenuView, sidebarMenuRect),
            frameCloseReachable: isReachable(frameClose, frameCloseRect),
            sidebarFrameOverlap: overlap(sidebar, frame),
            sidebarDiagramOverlap: overlap(sidebar, diagram),
            frameDiagramOverlap: overlap(frame, diagram),
        };
    });

    expect(sidebarMetrics.sidebarMenuRect).not.toBeNull();
    expect(sidebarMetrics.frameCloseRect).not.toBeNull();
    expect(sidebarMetrics.sidebarMenuReachable).toBeTruthy();
    expect(sidebarMetrics.frameCloseReachable).toBeTruthy();
    expect(sidebarMetrics.sidebarDiagramOverlap).toBeFalsy();

    await page.locator("#frame-panel-close").click();
    await expect(page.locator("#frame-panel")).not.toHaveClass(/is-open/);
});

test("large fixture keeps many options interactive", async ({ page }) => {
    await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress(), { targetModuleId: "stress_target" });
    });

    const rootSubmodule = page.locator('.submodule[data-node-key="T"][data-submodule-id="orchestrate"] .submodule-row');
    await rootSubmodule.click();

    const rootOptions = page.locator('.flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]');
    await expect(rootOptions).toHaveCount(18);

    await rootOptions.nth(0).click();
    await rootOptions.nth(0).click();
    await rootOptions.nth(0).click();

    await expect(page.locator(".module-card")).toHaveCount(4);
});

test("mixed flow ids behave identically for numeric and string operations", async ({ page }) => {
    const setup = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        api.setData(window.TEST_MAP_DATA_FIXTURES.mixedFlowIds(), { targetModuleId: "flow_fixture_source" });
        f.getColState("T", true).openSubmoduleIds.start = true;
        f.render();
        return {
            numericType: f.getFlow(501) ? f.getFlow(501).type : "",
            stringType: f.getFlow("501") ? f.getFlow("501").type : "",
        };
    });
    expect(setup.numericType).toBe("load()");
    expect(setup.stringType).toBe("load()");

    const pill = page.locator('.flow-pill[data-node-key="T"][data-side="out"][data-flow-ids="501"]').first();
    await expect(pill).toBeVisible();
    await pill.focus();
    await page.keyboard.press("Enter");

    await expect.poll(async () => {
        return page.evaluate(() => {
            const api = window.__FLOW_MAP_TEST_API__;
            const f = api.functions;
            return {
                branchCount: api.getState().branches.length,
                flowIds: api.getState().branches[0] ? api.getState().branches[0].flowIds.map(String) : [],
                branchFoundByNumericSig: !!f.findBranchBySig("T", "out", "start", [501]),
            };
        });
    }).toEqual({
        branchCount: 1,
        flowIds: ["501"],
        branchFoundByNumericSig: true,
    });

    await page.evaluate(() => {
        const f = window.__FLOW_MAP_TEST_API__.functions;
        f.togglePick("T", "out", "start", [501]);
    });
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().branches.length);
    }).toBe(0);
});

test("large root options render in chunks and settle quickly", async ({ page }) => {
    const moduleCount = 180;
    const metrics = await page.evaluate(async (count) => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: count }), { targetModuleId: "stress_target" });
        f.getColState("T", true).openSubmoduleIds.orchestrate = true;
        const renderStart = performance.now();
        f.render();
        const renderSyncMs = performance.now() - renderStart;

        const selector = '.flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]';
        const totalGroups = f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out").length;
        const firstFrameCount = document.querySelectorAll(selector).length;
        const chunkedGap = Array.from(document.querySelectorAll(".gap-column")).find((node) => {
            return node.getAttribute("data-pill-count") === String(totalGroups);
        });

        let settledCount = firstFrameCount;
        let frameBudget = 0;
        while (settledCount < totalGroups && frameBudget < 12) {
            await new Promise((resolve) => requestAnimationFrame(resolve));
            frameBudget += 1;
            settledCount = document.querySelectorAll(selector).length;
        }
        return {
            totalGroups,
            firstFrameCount,
            settledCount,
            chunked: chunkedGap ? chunkedGap.getAttribute("data-chunked") : null,
            framesUsed: frameBudget,
            renderSyncMs,
        };
    }, moduleCount);

    expect(metrics.totalGroups).toBe(moduleCount);
    expect(metrics.firstFrameCount).toBeGreaterThan(0);
    expect(metrics.firstFrameCount).toBeLessThan(metrics.totalGroups);
    expect(metrics.chunked).toBe("1");
    expect(metrics.settledCount).toBe(metrics.totalGroups);
    expect(metrics.framesUsed).toBeGreaterThan(0);
    expect(metrics.framesUsed).toBeLessThanOrEqual(12);
    expect(metrics.renderSyncMs).toBeLessThan(300);
});

test("very large root groups stay virtualized and interactive on desktop", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    const moduleCount = 720;
    await page.evaluate((count) => {
        const api = window.__FLOW_MAP_TEST_API__;
        api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: count }), { targetModuleId: "stress_target" });
    }, moduleCount);

    await page.locator('.submodule[data-node-key="T"][data-submodule-id="orchestrate"] .submodule-row').click();

    const initial = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const gap = document.querySelector('.gap-column[data-pill-count]');
        const rendered = document.querySelectorAll('.flow-pill[data-node-key="T"][data-side="out"]').length;
        return {
            total: f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out").length,
            rendered,
            virtualized: gap ? gap.getAttribute("data-pill-virtualized") : null,
            pillCountAttr: gap ? Number(gap.getAttribute("data-pill-count") || 0) : 0,
        };
    });

    expect(initial.total).toBe(moduleCount);
    expect(initial.pillCountAttr).toBe(moduleCount);
    expect(initial.virtualized).toBe("1");
    expect(initial.rendered).toBeGreaterThan(0);
    expect(initial.rendered).toBeLessThan(moduleCount);

    const firstVisiblePill = page.locator('.flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]').first();
    await expect(firstVisiblePill).toBeVisible();
    await firstVisiblePill.click();
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().branches.length);
    }).toBe(1);

    await page.evaluate(() => {
        const diagram = document.getElementById("diagram");
        diagram.scrollTop = Math.max(0, diagram.scrollHeight - diagram.clientHeight - 8);
        diagram.dispatchEvent(new Event("scroll", { bubbles: true }));
    });
    await expect.poll(async () => {
        return await page.evaluate(() => {
            return document.querySelectorAll('.flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]').length;
        });
    }, { timeout: 3000 }).toBeGreaterThan(0);
    const afterScrollVisibleCount = await page.evaluate(() => {
        return document.querySelectorAll('.flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]').length;
    });
    expect(afterScrollVisibleCount).toBeLessThan(moduleCount);

    await page.locator('.flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]').first().click();
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().branches.length);
    }).toBe(2);

    const latency = await page.evaluate(() => {
        const f = window.__FLOW_MAP_TEST_API__.functions;
        const t0 = performance.now();
        f.toggleSubmodule("T", "orchestrate");
        f.toggleSubmodule("T", "orchestrate");
        return performance.now() - t0;
    });
    expect(latency).toBeLessThan(200);
});

test("very large root groups stay virtualized and interactive on mobile", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const moduleCount = 720;
    await page.evaluate((count) => {
        const api = window.__FLOW_MAP_TEST_API__;
        api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: count }), { targetModuleId: "stress_target" });
    }, moduleCount);

    await page.locator('.submodule[data-node-key="T"][data-submodule-id="orchestrate"] .submodule-row').click();

    const initial = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const gap = document.querySelector('.gap-column[data-pill-count]');
        const rendered = document.querySelectorAll('.flow-pill[data-node-key="T"][data-side="out"]').length;
        return {
            total: f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out").length,
            rendered,
            virtualized: gap ? gap.getAttribute("data-pill-virtualized") : null,
        };
    });
    expect(initial.total).toBe(moduleCount);
    expect(initial.virtualized).toBe("1");
    expect(initial.rendered).toBeGreaterThan(0);
    expect(initial.rendered).toBeLessThan(moduleCount);

    await page.locator('.flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]').first().click();
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().branches.length);
    }).toBe(1);

    await page.evaluate(() => {
        const diagram = document.getElementById("diagram");
        diagram.scrollTop = Math.max(0, diagram.scrollHeight - diagram.clientHeight - 8);
        diagram.dispatchEvent(new Event("scroll", { bubbles: true }));
    });

    await expect.poll(async () => {
        return await page.evaluate(() => {
            return document.querySelectorAll('.flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]').length;
        });
    }, { timeout: 3000 }).toBeGreaterThan(0);
    const afterSwipeVisibleCount = await page.evaluate(() => {
        return document.querySelectorAll('.flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]').length;
    });
    expect(afterSwipeVisibleCount).toBeLessThan(moduleCount);

    await page.locator('.flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]').first().click();
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().branches.length);
    }).toBe(2);

    const latency = await page.evaluate(() => {
        const f = window.__FLOW_MAP_TEST_API__.functions;
        const t0 = performance.now();
        f.toggleSubmodule("T", "orchestrate");
        f.toggleSubmodule("T", "orchestrate");
        return performance.now() - t0;
    });
    expect(latency).toBeLessThan(280);
});

test("responsive viewport applies earlier virtualization and narrower sizing on mobile", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });

    await page.evaluate((count) => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: count }), { targetModuleId: "stress_target" });
        f.getColState("T", true).openSubmoduleIds.orchestrate = true;
        f.render();
    }, 320);
    const desktopPillAndSizing = await page.evaluate(() => {
        const gap = document.querySelector('.gap-column[data-pill-count]');
        const targetCard = document.querySelector('.module-card.is-target');
        return {
            pillVirtualized: gap ? (gap.getAttribute("data-pill-virtualized") || "") : "",
            pillChunked: gap ? (gap.getAttribute("data-chunked") || "") : "",
            moduleWidth: targetCard ? parseFloat(targetCard.style.width || "0") : 0,
            gapWidth: gap ? gap.getBoundingClientRect().width : 0,
        };
    });
    expect(desktopPillAndSizing.pillVirtualized).toBe("");
    expect(desktopPillAndSizing.pillChunked).toBe("1");
    expect(desktopPillAndSizing.moduleWidth).toBeGreaterThanOrEqual(230);
    expect(desktopPillAndSizing.gapWidth).toBeGreaterThanOrEqual(200);

    await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: 20 }), { targetModuleId: "stress_target" });
        f.createBranch("T", "out", "orchestrate", ["stress_target_1"]);
        for (let i = 1; i <= 7; i += 1) {
            f.createBranch("B" + i, "out", "work", ["stress_chain_" + i]);
        }
        f.render();
    });
    const desktopColumnTemplate = await page.evaluate(() => {
        const diagram = document.getElementById("diagram");
        return diagram ? (diagram.style.gridTemplateColumns || "") : "";
    });
    expect(desktopColumnTemplate.includes("repeat(")).toBeTruthy();

    await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: 120 }), { targetModuleId: "stress_target" });
        f.getColState("T", true).openSubmoduleIds.orchestrate = true;
        const groups = f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out");
        groups.forEach((group) => {
            f.createBranch("T", "out", "orchestrate", group.flowIds);
        });
        f.render();
    });
    const desktopRowTemplate = await page.evaluate(() => {
        const diagram = document.getElementById("diagram");
        return diagram ? (diagram.style.gridTemplateRows || "") : "";
    });
    expect(desktopRowTemplate).toBe("");

    await page.setViewportSize({ width: 390, height: 844 });

    await page.evaluate((count) => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: count }), { targetModuleId: "stress_target" });
        f.getColState("T", true).openSubmoduleIds.orchestrate = true;
        f.render();
    }, 320);
    const mobilePillAndSizing = await page.evaluate(() => {
        const gap = document.querySelector('.gap-column[data-pill-count]');
        const targetCard = document.querySelector('.module-card.is-target');
        return {
            pillVirtualized: gap ? (gap.getAttribute("data-pill-virtualized") || "") : "",
            moduleWidth: targetCard ? parseFloat(targetCard.style.width || "0") : 0,
            gapWidth: gap ? gap.getBoundingClientRect().width : 0,
        };
    });
    expect(mobilePillAndSizing.pillVirtualized).toBe("1");
    expect(mobilePillAndSizing.moduleWidth).toBeLessThanOrEqual(182);
    expect(mobilePillAndSizing.gapWidth).toBeLessThanOrEqual(130);

    await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: 20 }), { targetModuleId: "stress_target" });
        f.createBranch("T", "out", "orchestrate", ["stress_target_1"]);
        for (let i = 1; i <= 7; i += 1) {
            f.createBranch("B" + i, "out", "work", ["stress_chain_" + i]);
        }
        f.render();
    });
    const mobileColumnTemplate = await page.evaluate(() => {
        const diagram = document.getElementById("diagram");
        return diagram ? (diagram.style.gridTemplateColumns || "") : "";
    });
    expect(mobileColumnTemplate.includes("repeat(")).toBeFalsy();
    expect(mobileColumnTemplate.includes("px")).toBeTruthy();

    await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: 120 }), { targetModuleId: "stress_target" });
        f.getColState("T", true).openSubmoduleIds.orchestrate = true;
        const groups = f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out");
        groups.forEach((group) => {
            f.createBranch("T", "out", "orchestrate", group.flowIds);
        });
        f.render();
    });
    const mobileRowTemplate = await page.evaluate(() => {
        const diagram = document.getElementById("diagram");
        return diagram ? (diagram.style.gridTemplateRows || "") : "";
    });
    expect(mobileRowTemplate.startsWith("repeat(")).toBeTruthy();
});

test("pill virtualization rerenders on resize even without row or column virtualization", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const moduleCount = 720;
    await page.evaluate((count) => {
        const api = window.__FLOW_MAP_TEST_API__;
        api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: count }), { targetModuleId: "stress_target" });
    }, moduleCount);

    await page.locator('.submodule[data-node-key="T"][data-submodule-id="orchestrate"] .submodule-row').click();

    const beforeResize = await page.evaluate(async () => {
        const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
        const diagram = document.getElementById("diagram");
        const gap = document.querySelector('.gap-column[data-pill-virtualized="1"]');
        if (!diagram || !gap) return null;
        const maxScrollTop = Math.max(0, diagram.scrollHeight - diagram.clientHeight);
        diagram.scrollTop = Math.max(0, Math.floor(maxScrollTop * 0.5));
        diagram.dispatchEvent(new Event("scroll", { bubbles: true }));
        await nextFrame();
        await nextFrame();
        return {
            rendered: document.querySelectorAll('.flow-pill[data-node-key="T"][data-side="out"]').length,
            clientHeight: diagram.clientHeight,
            virtualized: gap.getAttribute("data-pill-virtualized"),
            maxScrollTop,
        };
    });

    expect(beforeResize).not.toBeNull();
    expect(beforeResize.virtualized).toBe("1");
    expect(beforeResize.maxScrollTop).toBeGreaterThan(0);
    expect(beforeResize.rendered).toBeGreaterThan(0);
    expect(beforeResize.rendered).toBeLessThan(moduleCount);

    await page.setViewportSize({ width: 390, height: 1100 });

    const afterResize = await page.evaluate(async () => {
        const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
        await nextFrame();
        await nextFrame();
        await nextFrame();
        const diagram = document.getElementById("diagram");
        const gap = document.querySelector('.gap-column[data-pill-virtualized="1"]');
        if (!diagram || !gap) return null;
        return {
            rendered: document.querySelectorAll('.flow-pill[data-node-key="T"][data-side="out"]').length,
            clientHeight: diagram.clientHeight,
            virtualized: gap.getAttribute("data-pill-virtualized"),
        };
    });

    expect(afterResize).not.toBeNull();
    expect(afterResize.virtualized).toBe("1");
    expect(afterResize.clientHeight).toBeGreaterThan(beforeResize.clientHeight);
    expect(afterResize.rendered).toBeGreaterThan(beforeResize.rendered);
    expect(afterResize.rendered).toBeLessThan(moduleCount);
});

test("virtualized pill keyboard focus stays valid after deep scroll and resize on desktop", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    const moduleCount = 720;
    await page.evaluate((count) => {
        const api = window.__FLOW_MAP_TEST_API__;
        api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: count }), { targetModuleId: "stress_target" });
    }, moduleCount);

    await page.locator('.submodule[data-node-key="T"][data-submodule-id="orchestrate"] .submodule-row').click();
    const unpickedPills = page.locator('.flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]');
    await expect(unpickedPills.first()).toBeVisible();

    await unpickedPills.first().focus();
    await expect(unpickedPills.first()).toBeFocused();

    await page.evaluate(async () => {
        const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
        const diagram = document.getElementById("diagram");
        if (!diagram) return;
        diagram.scrollTop = Math.max(0, diagram.scrollHeight - diagram.clientHeight - 8);
        diagram.dispatchEvent(new Event("scroll", { bubbles: true }));
        await nextFrame();
        await nextFrame();
    });

    await page.setViewportSize({ width: 1180, height: 760 });
    const focusedAfterResize = await page.evaluate(() => {
        const diagram = document.getElementById("diagram");
        const active = document.activeElement;
        if (!diagram || !active || !active.classList || !active.classList.contains("flow-pill")) return null;
        const rect = active.getBoundingClientRect();
        const viewport = diagram.getBoundingClientRect();
        return {
            flowIds: active.getAttribute("data-flow-ids") || "",
            isUnpicked: active.getAttribute("data-flow-picked") === "0",
            isVisible: rect.right > viewport.left
                && rect.left < viewport.right
                && rect.bottom > viewport.top
                && rect.top < viewport.bottom,
        };
    });

    expect(focusedAfterResize).not.toBeNull();
    expect(focusedAfterResize.isUnpicked).toBeTruthy();
    expect(focusedAfterResize.isVisible).toBeTruthy();
    expect(focusedAfterResize.flowIds).not.toBe("");

    await page.keyboard.press("Enter");
    await expect.poll(async () => {
        return page.evaluate((flowIds) => {
            const state = window.__FLOW_MAP_TEST_API__.getState();
            return state.branches.some((branch) => branch.flowIds.join(",") === flowIds);
        }, focusedAfterResize.flowIds);
    }).toBe(true);
});

test("virtualized pill keyboard focus stays valid after deep scroll and resize on mobile", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const moduleCount = 720;
    await page.evaluate((count) => {
        const api = window.__FLOW_MAP_TEST_API__;
        api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: count }), { targetModuleId: "stress_target" });
    }, moduleCount);

    await page.locator('.submodule[data-node-key="T"][data-submodule-id="orchestrate"] .submodule-row').click();
    const unpickedPills = page.locator('.flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]');
    await expect(unpickedPills.first()).toBeVisible();

    await unpickedPills.first().focus();
    await expect(unpickedPills.first()).toBeFocused();

    await page.evaluate(async () => {
        const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
        const diagram = document.getElementById("diagram");
        if (!diagram) return;
        diagram.scrollTop = Math.max(0, diagram.scrollHeight - diagram.clientHeight - 8);
        diagram.dispatchEvent(new Event("scroll", { bubbles: true }));
        await nextFrame();
        await nextFrame();
    });

    await page.setViewportSize({ width: 390, height: 1040 });
    const focusedAfterResize = await page.evaluate(() => {
        const diagram = document.getElementById("diagram");
        const active = document.activeElement;
        if (!diagram || !active || !active.classList || !active.classList.contains("flow-pill")) return null;
        const rect = active.getBoundingClientRect();
        const viewport = diagram.getBoundingClientRect();
        return {
            flowIds: active.getAttribute("data-flow-ids") || "",
            isUnpicked: active.getAttribute("data-flow-picked") === "0",
            isVisible: rect.right > viewport.left
                && rect.left < viewport.right
                && rect.bottom > viewport.top
                && rect.top < viewport.bottom,
        };
    });

    expect(focusedAfterResize).not.toBeNull();
    expect(focusedAfterResize.isUnpicked).toBeTruthy();
    expect(focusedAfterResize.isVisible).toBeTruthy();
    expect(focusedAfterResize.flowIds).not.toBe("");

    await page.keyboard.press("Enter");
    await expect.poll(async () => {
        return page.evaluate((flowIds) => {
            const state = window.__FLOW_MAP_TEST_API__.getState();
            return state.branches.some((branch) => branch.flowIds.join(",") === flowIds);
        }, focusedAfterResize.flowIds);
    }).toBe(true);
});

test("500+ dense wrapped virtualized pills stay non-overlapping and clickable after deep scroll", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const moduleCount = 560;
    await page.evaluate((count) => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const data = window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: count });
        let rootFlowIndex = 0;
        data.flows.forEach((flow) => {
            if (flow.from.module === "stress_target" && flow.from.submodule === "orchestrate") {
                rootFlowIndex += 1;
                flow.type = "veryLongDenseWrappedRootFlowLabel_" + rootFlowIndex
                    + "_segmentAlpha_segmentBeta_segmentGamma_segmentDelta_segmentEpsilon";
            }
        });
        api.setData(data, { targetModuleId: "stress_target" });
        f.getColState("T", true).openSubmoduleIds.orchestrate = true;
        f.render();
    }, moduleCount);

    const initialMetrics = await page.evaluate(() => {
        const gap = document.querySelector('.gap-column[data-pill-virtualized="1"]');
        if (!gap) return null;
        const renderedPills = Array.from(gap.querySelectorAll('.flow-pill[data-node-key="T"][data-side="out"]'));
        const overlapCount = renderedPills.reduce((count, pill, index) => {
            if (index === 0) return count;
            const prev = renderedPills[index - 1].getBoundingClientRect();
            const rect = pill.getBoundingClientRect();
            return count + (rect.top < prev.bottom - 1 ? 1 : 0);
        }, 0);
        return {
            total: Number(gap.getAttribute("data-pill-count") || 0),
            rendered: renderedPills.length,
            overlapCount,
            tallPillCount: renderedPills.filter((pill) => pill.getBoundingClientRect().height >= 30).length,
        };
    });

    expect(initialMetrics).not.toBeNull();
    expect(initialMetrics.total).toBe(moduleCount);
    expect(initialMetrics.rendered).toBeGreaterThan(0);
    expect(initialMetrics.rendered).toBeLessThan(moduleCount);
    expect(initialMetrics.overlapCount).toBe(0);
    expect(initialMetrics.tallPillCount).toBeGreaterThan(0);

    await page.evaluate(() => {
        const diagram = document.getElementById("diagram");
        diagram.scrollTop = Math.max(0, diagram.scrollHeight - diagram.clientHeight - 8);
        diagram.dispatchEvent(new Event("scroll", { bubbles: true }));
    });
    await expect.poll(async () => {
        return await page.evaluate(() => {
            return document.querySelectorAll('.gap-column[data-pill-virtualized="1"] .flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]').length;
        });
    }, { timeout: 2000 }).toBeGreaterThan(0);

    const bottomMetrics = await page.evaluate(() => {
        const gap = document.querySelector('.gap-column[data-pill-virtualized="1"]');
        if (!gap) return null;
        const pills = Array.from(gap.querySelectorAll('.flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]'));
        const overlapCount = pills.reduce((count, pill, index) => {
            if (index === 0) return count;
            const prev = pills[index - 1].getBoundingClientRect();
            const rect = pill.getBoundingClientRect();
            return count + (rect.top < prev.bottom - 1 ? 1 : 0);
        }, 0);
        const first = pills[0];
        return {
            rendered: pills.length,
            overlapCount,
            firstFlowIds: first ? (first.getAttribute("data-flow-ids") || "") : "",
        };
    });
    expect(bottomMetrics).not.toBeNull();
    expect(bottomMetrics.rendered).toBeGreaterThan(0);
    expect(bottomMetrics.rendered).toBeLessThan(moduleCount);
    expect(bottomMetrics.overlapCount).toBe(0);

    const firstVisible = page.locator('.gap-column[data-pill-virtualized="1"] .flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]').first();
    await expect(firstVisible).toBeVisible();
    const flowIds = await firstVisible.getAttribute("data-flow-ids");
    await firstVisible.click();
    await expect.poll(async () => {
        return page.evaluate((ids) => {
            const state = window.__FLOW_MAP_TEST_API__.getState();
            return state.branches.some((branch) => branch.flowIds.join(",") === ids);
        }, flowIds || "");
    }).toBe(true);
});

test("realistic long-label high-fanout fixture keeps long labels readable with aria/title parity", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        api.setData(window.TEST_MAP_DATA_FIXTURES.longLabelHighFanout(), { targetModuleId: "long_target" });
        f.getColState("T", true).openSubmoduleIds.orchestrate_long_flow_catalog = true;
        f.render();
    });

    await expect(page.locator('.gap-column[data-pill-virtualized="1"]').first()).toBeVisible();
    await expect(page.locator('.gap-column[data-pill-virtualized="1"]').first()).toHaveAttribute("data-pill-count", "560");

    const firstPill = page.locator('.flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"][data-flow-label^="flowLabelWithLongNameSegment"]').first();
    await expect(firstPill).toBeVisible();
    const firstText = await firstPill.locator(".flow-pill-label").innerText();
    expect(firstText.length).toBeGreaterThan(40);
    await expect(firstPill).toHaveAttribute("aria-label", firstText);
    const firstTitle = await firstPill.getAttribute("title");
    expect(firstTitle || "").toContain("modules:");

    await firstPill.click();
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().branches.length);
    }).toBe(1);

    await page.evaluate(() => {
        const diagram = document.getElementById("diagram");
        diagram.scrollTop = Math.max(0, diagram.scrollHeight - diagram.clientHeight - 8);
        diagram.dispatchEvent(new Event("scroll", { bubbles: true }));
    });
    await expect.poll(async () => {
        return await page.evaluate(() => {
            return document.querySelectorAll('.flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]').length;
        });
    }, { timeout: 2000 }).toBeGreaterThan(0);
    const afterScrollCount = await page.evaluate(() => {
        return document.querySelectorAll('.flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]').length;
    });
    expect(afterScrollCount).toBeLessThan(560);
});

test("long-label virtualized pills stay non-overlapping across deep scroll and resize", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        api.setData(window.TEST_MAP_DATA_FIXTURES.longLabelHighFanout(), { targetModuleId: "long_target" });
        f.getColState("T", true).openSubmoduleIds.orchestrate_long_flow_catalog = true;
        f.render();
    });

    const topMetrics = await page.evaluate(() => {
        const gap = document.querySelector('.gap-column[data-pill-virtualized="1"]');
        if (!gap) return null;
        const pills = Array.from(gap.querySelectorAll('.flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]'));
        const overlapCount = pills.reduce((count, pill, index) => {
            if (index === 0) return count;
            const prev = pills[index - 1].getBoundingClientRect();
            const rect = pill.getBoundingClientRect();
            return count + (rect.top < prev.bottom - 1 ? 1 : 0);
        }, 0);
        return {
            rendered: pills.length,
            overlapCount,
            tallPillCount: pills.filter((pill) => pill.getBoundingClientRect().height >= 30).length,
        };
    });
    expect(topMetrics).not.toBeNull();
    expect(topMetrics.rendered).toBeGreaterThan(0);
    expect(topMetrics.rendered).toBeLessThan(560);
    expect(topMetrics.overlapCount).toBe(0);
    expect(topMetrics.tallPillCount).toBeGreaterThan(0);

    await page.evaluate(() => {
        const diagram = document.getElementById("diagram");
        diagram.scrollTop = Math.max(0, diagram.scrollHeight - diagram.clientHeight - 8);
        diagram.dispatchEvent(new Event("scroll", { bubbles: true }));
    });
    await expect.poll(async () => {
        return await page.evaluate(() => {
            return document.querySelectorAll('.gap-column[data-pill-virtualized="1"] .flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]').length;
        });
    }, { timeout: 2000 }).toBeGreaterThan(0);

    const bottomMetrics = await page.evaluate(() => {
        const gap = document.querySelector('.gap-column[data-pill-virtualized="1"]');
        if (!gap) return null;
        const pills = Array.from(gap.querySelectorAll('.flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]'));
        const overlapCount = pills.reduce((count, pill, index) => {
            if (index === 0) return count;
            const prev = pills[index - 1].getBoundingClientRect();
            const rect = pill.getBoundingClientRect();
            return count + (rect.top < prev.bottom - 1 ? 1 : 0);
        }, 0);
        return {
            rendered: pills.length,
            overlapCount,
        };
    });
    expect(bottomMetrics).not.toBeNull();
    expect(bottomMetrics.rendered).toBeGreaterThan(0);
    expect(bottomMetrics.rendered).toBeLessThan(560);
    expect(bottomMetrics.overlapCount).toBe(0);

    await page.setViewportSize({ width: 390, height: 1040 });
    const afterResizeMetrics = await page.evaluate(async () => {
        const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
        await nextFrame();
        await nextFrame();
        const gap = document.querySelector('.gap-column[data-pill-virtualized="1"]');
        if (!gap) return null;
        const pills = Array.from(gap.querySelectorAll('.flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]'));
        const overlapCount = pills.reduce((count, pill, index) => {
            if (index === 0) return count;
            const prev = pills[index - 1].getBoundingClientRect();
            const rect = pill.getBoundingClientRect();
            return count + (rect.top < prev.bottom - 1 ? 1 : 0);
        }, 0);
        return {
            rendered: pills.length,
            overlapCount,
        };
    });
    expect(afterResizeMetrics).not.toBeNull();
    expect(afterResizeMetrics.rendered).toBeGreaterThan(bottomMetrics.rendered);
    expect(afterResizeMetrics.rendered).toBeLessThan(560);
    expect(afterResizeMetrics.overlapCount).toBe(0);
});

test("blank long-label flow names fall back to accessible Flow label", async ({ page }) => {
    await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        api.setData(window.TEST_MAP_DATA_FIXTURES.longLabelHighFanout(), { targetModuleId: "long_target" });
        f.getColState("T", true).openSubmoduleIds.orchestrate_long_flow_catalog = true;
        f.render();
    });

    const fallbackPill = page.locator('.flow-pill[data-node-key="T"][data-side="out"][data-flow-ids="long_flow_40"]');
    await expect(fallbackPill).toBeVisible();
    await expect(fallbackPill).toHaveAttribute("data-flow-label", "Flow");
    await expect(fallbackPill).toHaveAttribute("aria-label", "Flow");
    await expect(fallbackPill.locator(".flow-pill-label")).toHaveText("Flow");
});

test("200+ root options chunk quickly and buildLayout remains stable after branch-order shuffle", async ({ page }) => {
    const moduleCount = 220;
    const metrics = await page.evaluate(async (count) => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: count }), { targetModuleId: "stress_target" });
        f.getColState("T", true).openSubmoduleIds.orchestrate = true;

        const groups = f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out");
        const renderStart = performance.now();
        f.render();
        const renderSyncMs = performance.now() - renderStart;

        const pillSelector = '.flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]';
        let firstFrameCount = document.querySelectorAll(pillSelector).length;
        let settledCount = firstFrameCount;
        let settleFrames = 0;
        while (settledCount < groups.length && settleFrames < 12) {
            await new Promise((resolve) => requestAnimationFrame(resolve));
            settleFrames += 1;
            settledCount = document.querySelectorAll(pillSelector).length;
        }

        groups.forEach((group) => {
            f.createBranch("T", "out", "orchestrate", group.flowIds);
        });
        const baselineLayout = f.buildLayout();
        const baselineNodeCount = Object.keys(baselineLayout.nodes).length;

        const shuffled = f.snapshotState();
        shuffled.branches = shuffled.branches.slice().reverse();
        f.restoreState(shuffled);
        const buildStart = performance.now();
        const shuffledLayout = f.buildLayout();
        const buildMs = performance.now() - buildStart;

        return {
            groupCount: groups.length,
            firstFrameCount,
            settledCount,
            settleFrames,
            renderSyncMs,
            baselineNodeCount,
            shuffledNodeCount: Object.keys(shuffledLayout.nodes).length,
            buildMs,
            hasRootBranch: !!shuffledLayout.nodes.B1,
        };
    }, moduleCount);

    expect(metrics.groupCount).toBe(moduleCount);
    expect(metrics.firstFrameCount).toBeGreaterThan(0);
    expect(metrics.firstFrameCount).toBeLessThan(metrics.groupCount);
    expect(metrics.settledCount).toBe(metrics.groupCount);
    expect(metrics.settleFrames).toBeLessThanOrEqual(12);
    expect(metrics.renderSyncMs).toBeLessThan(320);
    expect(metrics.shuffledNodeCount).toBe(metrics.baselineNodeCount);
    expect(metrics.buildMs).toBeLessThan(220);
    expect(metrics.hasRootBranch).toBeTruthy();
});

test("very large fixture stays interactive when many modules are available", async ({ page }) => {
    const moduleCount = 120;
    await page.evaluate((count) => {
        const api = window.__FLOW_MAP_TEST_API__;
        api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: count }), { targetModuleId: "stress_target" });
    }, moduleCount);

    const rootSubmodule = page.locator('.submodule[data-node-key="T"][data-submodule-id="orchestrate"] .submodule-row');
    await rootSubmodule.click();

    const rootOptions = page.locator('.flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]');
    await expect(rootOptions).toHaveCount(moduleCount);

    for (let i = 0; i < 12; i += 1) {
        await rootOptions.first().click();
    }

    await expect(page.locator(".module-card")).toHaveCount(13);

    await page.locator(".module-card:not(.is-target) .module-header").first().click();

    const branchSubmodule = page.locator('.module-card:not(.is-target) .submodule[data-submodule-id="work"] .submodule-row').first();
    await expect(branchSubmodule).toBeVisible();
    await branchSubmodule.click();

    await expect(page.locator('.flow-pill[data-side="out"][data-from-sub="work"]')).toHaveCount(1);
});

test("small viewport keeps layout usable with frame panel", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openSubmitSubmodule(page);

    const outboundPill = page.locator('.flow-pill[data-node-key="T"][data-side="out"]', {
        hasText: "OrderSubmitted",
    });
    await expect(outboundPill).toBeVisible();
    await outboundPill.click();

    await page.locator("#menu-edit").click();
    await page.locator(".context-menu-item", { hasText: "Edit Mode: Off" }).click();
    await page.locator(".module-card.is-target .module-header").click();
    await expect(page.locator("#frame-panel")).toHaveClass(/is-open/);
    await expect.poll(async () => {
        return await page.evaluate(() => {
            const panel = document.getElementById("frame-panel");
            if (!panel || !panel.classList.contains("is-open")) return false;
            const rect = panel.getBoundingClientRect();
            return rect.width > 0 && rect.right > 0 && rect.left < window.innerWidth;
        });
    }, { timeout: 1800 }).toBe(true);

    const viewportAndLayout = await page.evaluate(() => {
        const panel = document.getElementById("frame-panel");
        const panelRect = panel.getBoundingClientRect();
        const appShellRect = document.querySelector(".app-shell").getBoundingClientRect();
        const diagramRect = document.getElementById("diagram").getBoundingClientRect();
        return {
            viewportWidth: window.innerWidth,
            appShellLeft: appShellRect.left,
            appShellRight: appShellRect.right,
            diagramClientWidth: document.getElementById("diagram").clientWidth,
            diagramScrollWidth: document.getElementById("diagram").scrollWidth,
            diagramLeft: diagramRect.left,
            diagramRight: diagramRect.right,
            panelWidth: panelRect.width,
        };
    });

    expect(viewportAndLayout.appShellLeft).toBeGreaterThanOrEqual(-1);
    expect(viewportAndLayout.appShellRight).toBeLessThanOrEqual(viewportAndLayout.viewportWidth + 1);
    expect(viewportAndLayout.diagramLeft).toBeGreaterThanOrEqual(-1);
    expect(viewportAndLayout.diagramRight).toBeLessThanOrEqual(viewportAndLayout.viewportWidth + 1);
    expect(viewportAndLayout.diagramScrollWidth).toBeGreaterThanOrEqual(viewportAndLayout.diagramClientWidth);
    expect(viewportAndLayout.panelWidth).toBeLessThanOrEqual(viewportAndLayout.viewportWidth + 1);
});

test("small viewport sidebar layout keeps panels, menus, and frame interactions usable", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    await switchLayoutWithPromptHandling(page, "sidebar");

    await expect(page.locator("body")).toHaveAttribute("data-layout-mode", "sidebar");
    await expect(page.locator("#view-sidebar")).toHaveAttribute("aria-hidden", "false");

    const targetToggle = page.locator("#sidebar-show-target");
    const pathsToggle = page.locator("#sidebar-show-paths");
    await expect(targetToggle).toBeVisible();
    await expect(pathsToggle).toBeVisible();

    await pathsToggle.click();
    await expect(page.locator("#sidebar-panel-paths")).toBeVisible();
    await expect(page.locator("#sidebar-panel-target")).toBeHidden();

    await targetToggle.click();
    await expect(page.locator("#sidebar-panel-target")).toBeVisible();
    await expect(page.locator("#sidebar-panel-paths")).toBeHidden();

    await page.locator("#sidebar-menu-file").click();
    await expect(page.locator(".context-menu-label", { hasText: "New Path" })).toBeVisible();
    await page.keyboard.press("Escape");

    await page.locator("#sidebar-menu-view").click();
    await expect(page.locator(".context-menu-label", { hasText: "Center Target" })).toBeVisible();
    await page.keyboard.press("Escape");

    await page.locator("#sidebar-menu-edit").click();
    await expect(page.locator(".context-menu-label", { hasText: "Edit Mode: Off" })).toBeVisible();
    await page.locator(".context-menu-item", { hasText: "Edit Mode: Off" }).click();
    await expect(page.locator("body")).toHaveAttribute("data-edit-mode", "read");

    await page.locator(".module-card.is-target .module-header").click();
    await expect(page.locator("#frame-panel")).toHaveClass(/is-open/);
    await expect(page.locator("#frame-panel-close")).toBeVisible();

    await page.locator("#frame-panel-close").click();
    await expect(page.locator("#frame-panel")).not.toHaveClass(/is-open/);
});

test("sidebar target and saved-path lists stay responsive with realistic large counts", async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    const moduleCount = 420;
    const savedPathCount = 260;

    await page.evaluate(({ count, pathCount }) => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const data = window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: count });
        api.setData(data, { targetModuleId: "stress_target" });

        const stored = {};
        const snapshot = f.snapshotState();
        for (let i = 1; i <= pathCount; i += 1) {
            stored["path-" + String(i).padStart(3, "0")] = snapshot;
        }
        f.saveStored(stored);
        f.refreshSavedPathsDropdown();
    }, { count: moduleCount, pathCount: savedPathCount });

    await switchLayoutWithPromptHandling(page, "sidebar");
    await expect(page.locator("body")).toHaveAttribute("data-layout-mode", "sidebar");

    const targetMetrics = await page.evaluate(() => {
        const targetPanel = document.getElementById("sidebar-panel-target");
        const targetList = document.getElementById("sidebar-target-list");
        const items = targetList ? targetList.querySelectorAll(".sidebar-list-item") : [];
        return {
            count: items.length,
            chunked: targetList ? targetList.getAttribute("data-chunked") : null,
            virtualized: targetList ? targetList.getAttribute("data-virtualized") : null,
            totalCount: targetList ? Number(targetList.getAttribute("data-total-count") || 0) : 0,
        };
    });
    expect(targetMetrics.count).toBeGreaterThan(0);
    expect(targetMetrics.count).toBeLessThan(moduleCount + 1);
    expect(targetMetrics.chunked).toBe("1");
    expect(targetMetrics.virtualized).toBe("1");
    expect(targetMetrics.totalCount).toBe(moduleCount + 1);
    await expect(page.locator('#sidebar-target-list .sidebar-list-item[data-module-id="stress_target"]')).toBeVisible();

    const targetList = page.locator("#sidebar-target-list");
    const targetScrollBefore = await targetList.evaluate((el) => el.scrollTop);
    await targetList.evaluate((el) => {
        el.scrollTop = el.scrollHeight;
    });
    await expect.poll(async () => {
        return page.evaluate(() => {
            return !!document.querySelector('#sidebar-target-list .sidebar-list-item[data-module-id="stress_mod_420"]');
        });
    }).toBe(true);
    const targetScrollAfter = await targetList.evaluate((el) => el.scrollTop);
    expect(targetScrollAfter).toBeGreaterThanOrEqual(targetScrollBefore);
    const bottomTarget = page.locator('#sidebar-target-list .sidebar-list-item[data-module-id="stress_mod_420"]');
    await expect(bottomTarget).toBeVisible();

    const selectionLatencyMs = await page.evaluate(() => {
        const targetButton = document.querySelector('#sidebar-target-list .sidebar-list-item[data-module-id="stress_mod_420"]');
        const start = performance.now();
        if (targetButton) targetButton.click();
        return performance.now() - start;
    });
    expect(selectionLatencyMs).toBeLessThan(120);
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().targetModuleId);
    }).toBe("stress_mod_420");

    await page.evaluate(() => {
        window.__FLOW_MAP_TEST_API__.commands.interactionMode("read", false);
    });
    await expect(page.locator("body")).toHaveAttribute("data-edit-mode", "read");
    await expect(page.locator("#sidebar-panel-paths")).toBeVisible();

    const pathMetrics = await page.evaluate(() => {
        const pathPanel = document.getElementById("sidebar-panel-paths");
        const pathList = document.getElementById("sidebar-saved-paths-list");
        const items = pathList ? pathList.querySelectorAll(".sidebar-list-item") : [];
        return {
            count: items.length,
            chunked: pathList ? pathList.getAttribute("data-chunked") : null,
            virtualized: pathList ? pathList.getAttribute("data-virtualized") : null,
            totalCount: pathList ? Number(pathList.getAttribute("data-total-count") || 0) : 0,
        };
    });
    expect(pathMetrics.count).toBeGreaterThan(0);
    expect(pathMetrics.count).toBeLessThan(savedPathCount);
    expect(pathMetrics.chunked).toBe("1");
    expect(pathMetrics.virtualized).toBe("1");
    expect(pathMetrics.totalCount).toBe(savedPathCount);
    await expect(page.locator('#sidebar-saved-paths-list .sidebar-list-item[data-path-name="path-001"]')).toBeVisible();
    await page.locator("#sidebar-saved-paths-list").evaluate((el) => {
        el.scrollTop = el.scrollHeight;
    });
    await expect.poll(async () => {
        return page.evaluate(() => {
            return !!document.querySelector('#sidebar-saved-paths-list .sidebar-list-item[data-path-name="path-260"]');
        });
    }).toBe(true);
    const bottomPath = page.locator('#sidebar-saved-paths-list .sidebar-list-item[data-path-name="path-260"]');
    await expect(bottomPath).toBeVisible();

    const pathSelectionLatencyMs = await page.evaluate(() => {
        const pathButton = document.querySelector('#sidebar-saved-paths-list .sidebar-list-item[data-path-name="path-260"]');
        const start = performance.now();
        if (pathButton) pathButton.click();
        return performance.now() - start;
    });
    expect(pathSelectionLatencyMs).toBeLessThan(120);
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.functions.selectedSavedPathName());
    }).toBe("path-260");
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().targetModuleId);
    }).toBe("stress_target");
});

test("mobile sidebar lists stay responsive for mid-size realistic datasets", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const moduleCount = 360;
    const savedPathCount = 220;

    await page.evaluate(({ count, pathCount }) => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const data = window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: count });
        api.setData(data, { targetModuleId: "stress_target" });

        const stored = {};
        const snapshot = f.snapshotState();
        for (let i = 1; i <= pathCount; i += 1) {
            stored["mobile-path-" + String(i).padStart(3, "0")] = snapshot;
        }
        f.saveStored(stored);
        f.refreshSavedPathsDropdown();
        api.commands.layoutMode("sidebar", false);
    }, { count: moduleCount, pathCount: savedPathCount });

    await expect(page.locator("body")).toHaveAttribute("data-layout-mode", "sidebar");

    const targetMetrics = await page.evaluate(() => {
        const list = document.getElementById("sidebar-target-list");
        const items = list ? list.querySelectorAll(".sidebar-list-item") : [];
        return {
            renderedCount: items.length,
            chunked: list ? list.getAttribute("data-chunked") : null,
            virtualized: list ? list.getAttribute("data-virtualized") : null,
            totalCount: list ? Number(list.getAttribute("data-total-count") || 0) : 0,
        };
    });
    expect(targetMetrics.renderedCount).toBeGreaterThan(0);
    expect(targetMetrics.chunked).toBe("1");
    expect(targetMetrics.virtualized).toBe("1");
    expect(targetMetrics.totalCount).toBe(moduleCount + 1);

    await page.locator("#sidebar-target-list").evaluate((el) => {
        el.scrollTop = el.scrollHeight;
    });
    await expect.poll(async () => {
        return page.evaluate(() => {
            const list = document.getElementById("sidebar-target-list");
            if (!list) return "";
            const visible = Array.from(list.querySelectorAll(".sidebar-list-item"));
            const candidate = visible[visible.length - 1] || null;
            if (!candidate) return "";
            return candidate.getAttribute("data-module-id") || "";
        });
    }).not.toBe("");
    const selectedTargetModuleId = await page.evaluate(() => {
        const list = document.getElementById("sidebar-target-list");
        if (!list) return "";
        const visible = Array.from(list.querySelectorAll(".sidebar-list-item"));
        const candidate = visible[visible.length - 1] || null;
        if (!candidate) return "";
        return candidate.getAttribute("data-module-id") || "";
    });
    expect(selectedTargetModuleId).not.toBe("stress_target");

    const targetClickLatencyMs = await page.evaluate((moduleId) => {
        const button = document.querySelector('#sidebar-target-list .sidebar-list-item[data-module-id="' + moduleId + '"]');
        const start = performance.now();
        if (button) button.click();
        return performance.now() - start;
    }, selectedTargetModuleId);
    expect(targetClickLatencyMs).toBeLessThan(150);
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().targetModuleId);
    }).toBe(selectedTargetModuleId);

    await page.evaluate(() => {
        window.__FLOW_MAP_TEST_API__.commands.interactionMode("read", false);
    });
    await expect(page.locator("body")).toHaveAttribute("data-edit-mode", "read");
    await expect(page.locator("#sidebar-panel-paths")).toBeVisible();

    const pathMetrics = await page.evaluate(() => {
        const list = document.getElementById("sidebar-saved-paths-list");
        const items = list ? list.querySelectorAll(".sidebar-list-item") : [];
        return {
            renderedCount: items.length,
            chunked: list ? list.getAttribute("data-chunked") : null,
            virtualized: list ? list.getAttribute("data-virtualized") : null,
            totalCount: list ? Number(list.getAttribute("data-total-count") || 0) : 0,
        };
    });
    expect(pathMetrics.renderedCount).toBeGreaterThan(0);
    expect(pathMetrics.chunked).toBe("1");
    expect(pathMetrics.renderedCount).toBeLessThan(savedPathCount);
    expect(pathMetrics.virtualized).toBe("1");
    expect(pathMetrics.totalCount).toBe(savedPathCount);

    await page.locator("#sidebar-panel-paths").evaluate(() => {
        const list = document.getElementById("sidebar-saved-paths-list");
        if (list) list.scrollTop = list.scrollHeight;
    });
    await expect.poll(async () => {
        return page.evaluate(() => {
            const list = document.getElementById("sidebar-saved-paths-list");
            if (!list) return "";
            const visible = Array.from(list.querySelectorAll(".sidebar-list-item"));
            const candidate = visible[visible.length - 1] || null;
            if (!candidate) return "";
            return candidate.getAttribute("data-path-name") || "";
        });
    }).not.toBe("");
    const selectedPathName = await page.evaluate(() => {
        const list = document.getElementById("sidebar-saved-paths-list");
        if (!list) return "";
        const visible = Array.from(list.querySelectorAll(".sidebar-list-item"));
        const candidate = visible[visible.length - 1] || null;
        if (!candidate) return "";
        return candidate.getAttribute("data-path-name") || "";
    });

    const pathClickLatencyMs = await page.evaluate((pathName) => {
        const button = document.querySelector('#sidebar-saved-paths-list .sidebar-list-item[data-path-name="' + pathName + '"]');
        const start = performance.now();
        if (button) button.click();
        return performance.now() - start;
    }, selectedPathName);
    expect(pathClickLatencyMs).toBeLessThan(150);
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.functions.selectedSavedPathName());
    }).toBe(selectedPathName);
});

test("sidebar list keyboard navigation works while chunked items are still streaming in", async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    const moduleCount = 900;
    const savedPathCount = 520;

    await page.evaluate(({ count, pathCount }) => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const data = window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: count });
        api.setData(data, { targetModuleId: "stress_target" });

        const stored = {};
        const snapshot = f.snapshotState();
        for (let i = 1; i <= pathCount; i += 1) {
            stored["path-" + String(i).padStart(3, "0")] = snapshot;
        }
        f.saveStored(stored);
        f.refreshSavedPathsDropdown();
    }, { count: moduleCount, pathCount: savedPathCount });

    await page.evaluate(() => {
        window.__FLOW_MAP_TEST_API__.commands.layoutMode("sidebar", false);
    });
    await expect(page.locator("body")).toHaveAttribute("data-layout-mode", "sidebar");

    const initialTargetChunk = await page.evaluate((expectedTotal) => {
        const list = document.getElementById("sidebar-target-list");
        const items = list ? list.querySelectorAll(".sidebar-list-item") : [];
        return {
            count: items.length,
            chunked: list ? list.getAttribute("data-chunked") : null,
            virtualized: list ? list.getAttribute("data-virtualized") : null,
            totalCount: list ? Number(list.getAttribute("data-total-count") || 0) : 0,
            expectedTotal,
        };
    }, moduleCount + 1);
    expect(initialTargetChunk.chunked).toBe("1");
    expect(initialTargetChunk.virtualized).toBe("1");
    expect(initialTargetChunk.totalCount).toBe(initialTargetChunk.expectedTotal);
    expect(initialTargetChunk.count).toBeGreaterThan(1);
    expect(initialTargetChunk.count).toBeLessThan(initialTargetChunk.expectedTotal);

    const targetToggle = page.locator("#sidebar-show-target");
    const pathsToggle = page.locator("#sidebar-show-paths");
    await targetToggle.focus();
    await expect(targetToggle).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(pathsToggle).toBeFocused();

    const focusedTargetId = await page.evaluate(() => {
        const first = document.querySelector("#sidebar-target-list .sidebar-list-item");
        if (!first) return "";
        first.focus();
        first.dispatchEvent(new KeyboardEvent("keydown", {
            key: "ArrowDown",
            bubbles: true,
            cancelable: true,
        }));
        const active = document.activeElement;
        const nextId = active ? (active.getAttribute("data-module-id") || "") : "";
        if (active && typeof active.click === "function") active.click();
        return nextId;
    });
    expect(focusedTargetId).toBeTruthy();
    expect(focusedTargetId).not.toBe("stress_target");
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().targetModuleId);
    }).toBe(focusedTargetId);

    await page.locator("#sidebar-target-list").evaluate((el) => {
        el.scrollTop = el.scrollHeight;
    });
    await expect.poll(async () => {
        return page.evaluate(() => {
            const item = document.querySelector('#sidebar-target-list .sidebar-list-item[data-module-id="stress_mod_900"]');
            return !!item;
        });
    }).toBe(true);
    await expect.poll(async () => {
        return page.evaluate(() => {
            const item = document.querySelector('#sidebar-target-list .sidebar-list-item[data-module-id="stress_mod_900"]');
            if (!item) return false;
            item.click();
            return true;
        });
    }).toBe(true);
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().targetModuleId);
    }).toBe("stress_mod_900");

    await page.evaluate(() => {
        window.__FLOW_MAP_TEST_API__.commands.interactionMode("read", false);
    });
    await expect(page.locator("body")).toHaveAttribute("data-edit-mode", "read");
    await expect(page.locator("#sidebar-panel-paths")).toBeVisible();

    const initialPathsChunk = await page.evaluate((expectedTotal) => {
        const list = document.getElementById("sidebar-saved-paths-list");
        const items = list ? list.querySelectorAll(".sidebar-list-item") : [];
        return {
            count: items.length,
            chunked: list ? list.getAttribute("data-chunked") : null,
            virtualized: list ? list.getAttribute("data-virtualized") : null,
            totalCount: list ? Number(list.getAttribute("data-total-count") || 0) : 0,
            expectedTotal,
        };
    }, savedPathCount);
    expect(initialPathsChunk.chunked).toBe("1");
    expect(initialPathsChunk.virtualized).toBe("1");
    expect(initialPathsChunk.totalCount).toBe(savedPathCount);
    expect(initialPathsChunk.count).toBeGreaterThan(1);
    expect(initialPathsChunk.count).toBeLessThanOrEqual(initialPathsChunk.expectedTotal);

    const focusedPathName = await page.evaluate(() => {
        const first = document.querySelector("#sidebar-saved-paths-list .sidebar-list-item");
        if (!first) return "";
        first.focus();
        first.dispatchEvent(new KeyboardEvent("keydown", {
            key: "ArrowDown",
            bubbles: true,
            cancelable: true,
        }));
        const active = document.activeElement;
        const nextName = active ? (active.getAttribute("data-path-name") || "") : "";
        if (active && typeof active.click === "function") active.click();
        return nextName;
    });
    expect(focusedPathName).toBeTruthy();
    expect(focusedPathName).not.toBe("path-001");
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.functions.selectedSavedPathName());
    }).toBe(focusedPathName);
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().targetModuleId);
    }).toBe("stress_target");

    await expect.poll(async () => {
        return page.evaluate(() => {
            const list = document.getElementById("sidebar-saved-paths-list");
            if (!list) return 0;
            const total = Number(list.getAttribute("data-total-count") || 0);
            return total > 0 ? total : list.querySelectorAll(".sidebar-list-item").length;
        });
    }).toBe(savedPathCount);

    await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const stored = {};
        const snapshot = api.functions.snapshotState();
        for (let i = 1; i <= 980; i += 1) {
            stored["virtual-path-" + String(i).padStart(4, "0")] = snapshot;
        }
        api.functions.saveStored(stored);
        api.functions.refreshSavedPathsDropdown();
    });
    await expect(page.locator("#sidebar-panel-paths")).toBeVisible();
    const virtualizedPaths = await page.evaluate(() => {
        const list = document.getElementById("sidebar-saved-paths-list");
        const items = list ? list.querySelectorAll(".sidebar-list-item") : [];
        return {
            count: items.length,
            chunked: list ? list.getAttribute("data-chunked") : null,
            virtualized: list ? list.getAttribute("data-virtualized") : null,
            totalCount: list ? Number(list.getAttribute("data-total-count") || 0) : 0,
        };
    });
    expect(virtualizedPaths.chunked).toBe("1");
    expect(virtualizedPaths.virtualized).toBe("1");
    expect(virtualizedPaths.totalCount).toBe(980);
    expect(virtualizedPaths.count).toBeGreaterThan(1);
    expect(virtualizedPaths.count).toBeLessThan(980);

    await page.locator("#sidebar-saved-paths-list").evaluate((el) => {
        el.scrollTop = el.scrollHeight;
    });
    await expect.poll(async () => {
        return page.evaluate(() => {
            const item = document.querySelector('#sidebar-saved-paths-list .sidebar-list-item[data-path-name="virtual-path-0980"]');
            return !!item;
        });
    }).toBe(true);
    await page.locator('#sidebar-saved-paths-list .sidebar-list-item[data-path-name="virtual-path-0980"]').click();
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.functions.selectedSavedPathName());
    }).toBe("virtual-path-0980");
});

test("Connections dropdown closes on outside click, Escape, and scroll", async ({ page }) => {
    const trigger = page.locator("#detail-filter-trigger");
    const panel = page.locator("#detail-filter-panel");

    await trigger.click();
    await expect(panel).toBeVisible();

    await page.locator(".module-card.is-target .module-header").click();
    await expect(panel).toBeHidden();

    await trigger.click();
    await expect(panel).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();

    await trigger.click();
    await expect(panel).toBeVisible();
    await page.evaluate(() => {
        const diagram = document.getElementById("diagram");
        if (diagram) diagram.dispatchEvent(new Event("scroll", { bubbles: true }));
    });
    await expect(panel).toBeHidden();
});

test("Connections dropdown supports keyboard open, focus movement, toggles, and Escape close", async ({ page }) => {
    const trigger = page.locator("#detail-filter-trigger");
    const panel = page.locator("#detail-filter-panel");
    const eventOption = panel.locator('input[type="checkbox"][value="event"]');
    const callOption = panel.locator('input[type="checkbox"][value="call"]');
    const readOption = panel.locator('input[type="checkbox"][value="read"]');

    await page.evaluate(() => {
        window.__FLOW_MAP_TEST_API__.commands.detailFilter(["event", "call", "read", "write"]);
    });

    await trigger.focus();
    await page.keyboard.press("Enter");
    await expect(panel).toBeVisible();
    await expect(trigger).toHaveAttribute("aria-expanded", "true");

    await page.keyboard.press("Tab");
    await expect(eventOption).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(callOption).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(readOption).toBeFocused();
    await page.keyboard.press("Space");
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.functions.currentDetailFilter());
    }).toEqual(["event", "call", "write"]);

    await expect.poll(async () => page.locator("#detail-filter-trigger").innerText()).toBe("3 selected");

    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");

    await trigger.focus();
    await page.keyboard.press(" ");
    await expect(panel).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(page.locator('#detail-filter-panel input[type="checkbox"][value="event"]')).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
});

test("Sidebar Connections filter supports keyboard toggling and preserves focus flow", async ({ page }) => {
    await switchLayoutWithPromptHandling(page, "sidebar");
    await expect(page.locator("body")).toHaveAttribute("data-layout-mode", "sidebar");

    await page.evaluate(() => {
        window.__FLOW_MAP_TEST_API__.commands.detailFilter(["event", "call", "read", "write"]);
    });

    const eventOption = page.locator('#sidebar-detail-filter-panel input[type="checkbox"][value="event"]');
    const callOption = page.locator('#sidebar-detail-filter-panel input[type="checkbox"][value="call"]');

    await eventOption.focus();
    await expect(eventOption).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(callOption).toBeFocused();
    await page.keyboard.press("Space");
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.functions.currentDetailFilter());
    }).toEqual(["event", "read", "write"]);

    await expect.poll(async () => page.locator("#detail-filter-trigger").innerText()).toBe("3 selected");
    await expect.poll(async () => selectedDetailFilterValues(page, "#sidebar-detail-filter")).toEqual(["event", "read", "write"]);
});

test("Connections selection stays synced between top and sidebar controls", async ({ page }) => {
    const trigger = page.locator("#detail-filter-trigger");
    const topPanel = page.locator("#detail-filter-panel");

    const panelWasHidden = await topPanel.evaluate((el) => el.hidden);
    if (panelWasHidden) {
        await trigger.click();
        await expect(topPanel).toBeVisible();
    }
    await topPanel.locator(".detail-filter-option", { hasText: "Calls" }).click();

    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.functions.currentDetailFilter());
    }).toEqual(["event", "read", "write"]);
    await expect.poll(async () => selectedDetailFilterValues(page, "#sidebar-detail-filter")).toEqual(["event", "read", "write"]);
    await expect.poll(async () => checkedDetailFilterValues(page, "#sidebar-detail-filter-panel")).toEqual(["event", "read", "write"]);

    await switchLayoutWithPromptHandling(page, "sidebar");
    await expect(page.locator("body")).toHaveAttribute("data-layout-mode", "sidebar");

    await page.locator("#sidebar-detail-filter-panel .detail-filter-option", { hasText: "Event" }).click();
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.functions.currentDetailFilter());
    }).toEqual(["read", "write"]);

    await expect.poll(async () => page.locator("#detail-filter-trigger").innerText()).toBe("Reads (database), Writes (database)");
    await expect.poll(async () => checkedDetailFilterValues(page, "#detail-filter-panel")).toEqual(["read", "write"]);

    await switchLayoutWithPromptHandling(page, "top");
    await expect(page.locator("body")).toHaveAttribute("data-layout-mode", "top");

    await trigger.click();
    await expect(topPanel).toBeVisible();
    await expect.poll(async () => checkedDetailFilterValues(page, "#detail-filter-panel")).toEqual(["read", "write"]);
});

test("Connections filter parity keeps close behavior, sync across layouts, and picked write visibility", async ({ page }) => {
    await openSubmitSubmodule(page);
    await page.locator('.submodule[data-node-key="T"][data-submodule-id="validate_payment"] .submodule-row').click();

    const pickedWriteLabel = "storeAvailabilitySnapshot()";
    const pickedWritePill = page.locator('.flow-pill[data-node-key="T"][data-side="out"]', {
        hasText: pickedWriteLabel,
    }).first();
    await expect(pickedWritePill).toBeVisible();
    await pickedWritePill.click();
    await expect(page.locator('.flow-pill.is-picked[data-detail-level="write"]', { hasText: pickedWriteLabel })).toHaveCount(1);

    const trigger = page.locator("#detail-filter-trigger");
    const topPanel = page.locator("#detail-filter-panel");
    await trigger.click();
    await expect(topPanel).toBeVisible();

    await topPanel.locator(".detail-filter-option", { hasText: "Writes (database)" })
        .locator('input[type="checkbox"]')
        .evaluate((input) => input.click());
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.functions.currentDetailFilter());
    }).toEqual(["event", "call", "read"]);

    await expect(page.locator('.flow-pill.is-picked[data-detail-level="write"]', { hasText: pickedWriteLabel })).toHaveCount(1);
    await expect(page.locator('.flow-pill[data-flow-picked="0"][data-detail-level="write"]')).toHaveCount(0);

    await switchLayoutWithPromptHandling(page, "sidebar");
    await expect(page.locator("body")).toHaveAttribute("data-layout-mode", "sidebar");
    await expect(topPanel).toBeHidden();

    await expect.poll(async () => selectedDetailFilterValues(page, "#sidebar-detail-filter")).toEqual(["event", "call", "read"]);
    await expect.poll(async () => checkedDetailFilterValues(page, "#sidebar-detail-filter-panel")).toEqual(["event", "call", "read"]);
    await expect(page.locator('.flow-pill.is-picked[data-detail-level="write"]', { hasText: pickedWriteLabel })).toHaveCount(1);

    await page.locator("#sidebar-detail-filter-panel .detail-filter-option", { hasText: "Calls" }).click();
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.functions.currentDetailFilter());
    }).toEqual(["event", "read"]);

    await page.evaluate(() => {
        window.__FLOW_MAP_TEST_API__.commands.layoutMode("top", false);
    });
    await expect(page.locator("body")).toHaveAttribute("data-layout-mode", "top");

    await trigger.click();
    await expect(topPanel).toBeVisible();
    await expect.poll(async () => checkedDetailFilterValues(page, "#detail-filter-panel")).toEqual(["event", "read"]);
    await expect.poll(async () => selectedDetailFilterValues(page, "#sidebar-detail-filter")).toEqual(["event", "read"]);

    await page.locator(".module-card.is-target .module-header").click();
    await expect(topPanel).toBeHidden();

    await trigger.click();
    await expect(topPanel).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(topPanel).toBeHidden();

    await expect(page.locator('.flow-pill.is-picked[data-detail-level="write"]', { hasText: pickedWriteLabel })).toHaveCount(1);
});

test("Connections empty selection falls back to all levels", async ({ page }) => {
    const trigger = page.locator("#detail-filter-trigger");
    const topPanel = page.locator("#detail-filter-panel");
    const emptyHint = page.locator(".gap-empty-state");

    await page.evaluate(() => {
        window.__FLOW_MAP_TEST_API__.commands.detailFilter(["event", "call", "read", "write"]);
    });

    await openSubmitSubmodule(page);
    await page.evaluate(() => {
        window.__FLOW_MAP_TEST_API__.commands.detailFilter(["call"]);
    });

    await trigger.click();
    await expect(topPanel).toBeVisible();
    await topPanel.locator(".detail-filter-option", { hasText: "Calls" }).click();

    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.functions.currentDetailFilter());
    }).toEqual(["event", "call", "read", "write"]);
    await expect.poll(async () => checkedDetailFilterValues(page, "#detail-filter-panel")).toEqual(["event", "call", "read", "write"]);
    await expect.poll(async () => selectedDetailFilterValues(page, "#sidebar-detail-filter")).toEqual(["event", "call", "read", "write"]);
    await expect(trigger).toHaveText("Event, Calls, Reads (database), Writes (database)");
    await expect(emptyHint).toHaveCount(0);

    await page.evaluate(() => {
        const select = document.getElementById("sidebar-detail-filter");
        if (!select) return;
        Array.from(select.options).forEach((option) => {
            option.selected = option.value === "call";
        });
        select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.functions.currentDetailFilter());
    }).toEqual(["call"]);

    await page.evaluate(() => {
        const select = document.getElementById("sidebar-detail-filter");
        if (!select) return;
        Array.from(select.options).forEach((option) => {
            option.selected = false;
        });
        select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.functions.currentDetailFilter());
    }).toEqual(["event", "call", "read", "write"]);
    await expect.poll(async () => checkedDetailFilterValues(page, "#detail-filter-panel")).toEqual(["event", "call", "read", "write"]);
    await expect.poll(async () => checkedDetailFilterValues(page, "#sidebar-detail-filter-panel")).toEqual(["event", "call", "read", "write"]);
    await expect.poll(async () => selectedDetailFilterValues(page, "#sidebar-detail-filter")).toEqual(["event", "call", "read", "write"]);
    await expect(trigger).toHaveText("Event, Calls, Reads (database), Writes (database)");

    await page.evaluate(() => {
        window.__FLOW_MAP_TEST_API__.commands.detailFilter(["call"]);
    });
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.functions.currentDetailFilter());
    }).toEqual(["call"]);
    await expect(emptyHint).toHaveCount(0);
});

test("reload persists layout, theme, edit mode, and Connections filter across top and sidebar UIs", async ({ page }) => {
    await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        localStorage.removeItem(api.constants.THEME_STORAGE_KEY);
        localStorage.removeItem(api.constants.LAYOUT_STORAGE_KEY);
        localStorage.removeItem(api.constants.INTERACTION_MODE_STORAGE_KEY);
        api.commands.theme("system");
        api.commands.layoutMode("top", false);
        api.commands.interactionMode("edit", false);
        api.commands.detailFilter(["event", "call", "read", "write"]);
    });

    await page.locator("#detail-filter-trigger").click();
    const topPanel = page.locator("#detail-filter-panel");
    await expect(topPanel).toBeVisible();
    await topPanel.locator(".detail-filter-option", { hasText: "Event" }).click();
    await topPanel.locator(".detail-filter-option", { hasText: "Reads (database)" }).click();
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.functions.currentDetailFilter());
    }).toEqual(["call", "write"]);

    await page.locator("#menu-view").click();
    await page.locator(".context-menu-item", { hasText: "Theme: Dark" }).click();
    await page.locator("#menu-edit").click();
    await page.locator(".context-menu-item", { hasText: "Edit Mode: Off" }).click();
    await page.locator("#menu-view").click();
    await page.locator(".context-menu-item", { hasText: "Layout: Sidebar" }).click();

    await page.reload();
    await page.waitForFunction(() => !!window.__FLOW_MAP_TEST_API__);

    await expect(page.locator("body")).toHaveAttribute("data-layout-mode", "sidebar");
    await expect(page.locator("body")).toHaveAttribute("data-theme-preference", "dark");
    await expect(page.locator("body")).toHaveAttribute("data-edit-mode", "read");
    await expect(page.locator("#view-sidebar")).toHaveAttribute("aria-hidden", "false");
    await expect(page.locator("#sidebar-mode-indicator")).toHaveText("Readonly Mode");
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.functions.currentDetailFilter());
    }).toEqual(["call", "write"]);

    await page.locator("#sidebar-menu-edit").click();
    await page.locator(".context-menu-item", { hasText: "Edit Mode: On" }).click();
    await expect(page.locator("body")).toHaveAttribute("data-edit-mode", "edit");
    await expect.poll(async () => selectedDetailFilterValues(page, "#sidebar-detail-filter")).toEqual(["call", "write"]);
    await expect.poll(async () => checkedDetailFilterValues(page, "#sidebar-detail-filter-panel")).toEqual(["call", "write"]);

    await page.locator("#sidebar-menu-view").click();
    await page.locator(".context-menu-item", { hasText: "Layout: Top Panel" }).click();
    await expect(page.locator("body")).toHaveAttribute("data-layout-mode", "top");
    await expect.poll(async () => page.locator("#detail-filter-trigger").innerText()).toBe("Calls, Writes (database)");
    await page.locator("#detail-filter-trigger").click();
    await expect.poll(async () => checkedDetailFilterValues(page, "#detail-filter-panel")).toEqual(["call", "write"]);

    await page.reload();
    await page.waitForFunction(() => !!window.__FLOW_MAP_TEST_API__);

    await expect(page.locator("body")).toHaveAttribute("data-layout-mode", "top");
    await expect(page.locator("body")).toHaveAttribute("data-theme-preference", "dark");
    await expect(page.locator("body")).toHaveAttribute("data-edit-mode", "edit");
    await expect.poll(async () => page.locator("#detail-filter-trigger").innerText()).toBe("Calls, Writes (database)");
    await page.locator("#detail-filter-trigger").click();
    await expect.poll(async () => checkedDetailFilterValues(page, "#detail-filter-panel")).toEqual(["call", "write"]);
    await expect.poll(async () => selectedDetailFilterValues(page, "#sidebar-detail-filter")).toEqual(["call", "write"]);
});

test("dirty-state guard blocks layout/theme/sidebar switches when save is canceled", async ({ page }) => {
    const behavior = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const storageKey = api.constants.STORAGE_KEY;
        localStorage.removeItem(storageKey);

        const originalPrompt = window.prompt;
        const originalConfirm = window.confirm;
        const prompts = ["guard-path", "guard-path"];
        const confirmAnswers = [false, false, false, true, true, true];
        const confirmMessages = [];

        window.prompt = function () {
            return prompts.length ? prompts.shift() : "guard-path";
        };
        window.confirm = function (message) {
            confirmMessages.push(String(message || ""));
            return confirmAnswers.length ? confirmAnswers.shift() : true;
        };

        try {
            api.commands.interactionMode("edit", false);
            api.commands.layoutMode("sidebar", false);
            api.commands.showSidebarPanel("target");
            const baseLayout = document.body.getAttribute("data-layout-mode") || "top";
            const baseTheme = document.body.getAttribute("data-theme-preference") || "system";

            api.commands.savePathAs();
            f.toggleModuleExpansion("T", true);

            const blockedLayoutResult = api.commands.layoutMode(baseLayout === "sidebar" ? "top" : "sidebar", false);
            const blockedThemeTarget = baseTheme === "dark" ? "light" : "dark";
            const blockedThemeResult = api.commands.theme(blockedThemeTarget);
            const blockedPanelResult = api.commands.showSidebarPanel("paths");

            const afterBlocked = {
                layout: document.body.getAttribute("data-layout-mode") || "top",
                theme: document.body.getAttribute("data-theme-preference") || "system",
                panelTargetSelected: document.getElementById("sidebar-show-target").getAttribute("aria-selected") === "true",
                panelPathsSelected: document.getElementById("sidebar-show-paths").getAttribute("aria-selected") === "true",
                sidebarTitle: (document.querySelector(".view-sidebar-title") || { textContent: "" }).textContent,
            };

            const allowedLayoutResult = api.commands.layoutMode(baseLayout === "sidebar" ? "top" : "sidebar", false);
            const allowedThemeResult = api.commands.theme(blockedThemeTarget);
            const allowedPanelResult = api.commands.showSidebarPanel("paths");

            const afterAllowed = {
                layout: document.body.getAttribute("data-layout-mode") || "top",
                theme: document.body.getAttribute("data-theme-preference") || "system",
                panelTargetSelected: document.getElementById("sidebar-show-target").getAttribute("aria-selected") === "true",
                panelPathsSelected: document.getElementById("sidebar-show-paths").getAttribute("aria-selected") === "true",
                sidebarTitle: (document.querySelector(".view-sidebar-title") || { textContent: "" }).textContent,
            };

            const stored = f.loadStored();
            return {
                baseLayout,
                baseTheme,
                blockedLayoutResult,
                blockedThemeResult,
                blockedPanelResult,
                allowedLayoutResult,
                allowedThemeResult,
                allowedPanelResult,
                afterBlocked,
                afterAllowed,
                confirmMessages,
                savedTargetModuleId: stored["guard-path"] ? stored["guard-path"].targetModuleId : null,
            };
        } finally {
            window.prompt = originalPrompt;
            window.confirm = originalConfirm;
        }
    });

    expect(behavior.blockedLayoutResult).toBeFalsy();
    expect(behavior.blockedThemeResult).toBeFalsy();
    expect(behavior.blockedPanelResult).toBeFalsy();
    expect(behavior.afterBlocked.layout).toBe(behavior.baseLayout);
    expect(behavior.afterBlocked.theme).toBe(behavior.baseTheme);
    expect(behavior.afterBlocked.panelTargetSelected).toBeTruthy();
    expect(behavior.afterBlocked.panelPathsSelected).toBeFalsy();
    expect(behavior.afterBlocked.sidebarTitle).toBe("guard-path *");
    expect(behavior.confirmMessages.slice(0, 3).every((message) => message.includes("Save before switching"))).toBeTruthy();
    expect(behavior.confirmMessages[0]).toContain("layouts");
    expect(behavior.confirmMessages[1]).toContain("themes");
    expect(behavior.confirmMessages[2]).toContain("sidebar panels");

    expect(behavior.allowedLayoutResult).toBeTruthy();
    expect(behavior.allowedThemeResult).toBeTruthy();
    expect(behavior.allowedPanelResult).toBeTruthy();
    expect(behavior.afterAllowed.layout).not.toBe(behavior.baseLayout);
    expect(behavior.afterAllowed.theme).not.toBe(behavior.baseTheme);
    expect(behavior.afterAllowed.panelPathsSelected).toBeTruthy();
    expect(behavior.afterAllowed.sidebarTitle).toBe("guard-path");
    expect(behavior.savedTargetModuleId).toBe("orders");
});

test("Theme System follows OS changes live and keeps preference/storage in sync", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.reload();
    await page.waitForFunction(() => !!window.__FLOW_MAP_TEST_API__);

    const getThemeState = async () => {
        return page.evaluate(() => {
            const api = window.__FLOW_MAP_TEST_API__;
            const key = api.constants.THEME_STORAGE_KEY;
            return {
                preference: document.body.getAttribute("data-theme-preference"),
                rendered: document.body.getAttribute("data-theme"),
                stored: localStorage.getItem(key),
            };
        });
    };

    await page.locator("#menu-view").click();
    await page.locator(".context-menu-item", { hasText: "Theme: System" }).click();

    await expect.poll(getThemeState).toEqual({
        preference: "system",
        rendered: "light",
        stored: "system",
    });

    await page.emulateMedia({ colorScheme: "dark" });
    await expect.poll(getThemeState).toEqual({
        preference: "system",
        rendered: "dark",
        stored: "system",
    });

    await page.emulateMedia({ colorScheme: "light" });
    await expect.poll(getThemeState).toEqual({
        preference: "system",
        rendered: "light",
        stored: "system",
    });

    await page.reload();
    await page.waitForFunction(() => !!window.__FLOW_MAP_TEST_API__);
    await expect.poll(getThemeState).toEqual({
        preference: "system",
        rendered: "light",
        stored: "system",
    });

    await page.emulateMedia({ colorScheme: "dark" });
    await expect.poll(getThemeState).toEqual({
        preference: "system",
        rendered: "dark",
        stored: "system",
    });
});

test("save/reload/load preserves realistic 500+ fixture state with virtualization and deep scroll", async ({ page }) => {
    const baseline = await page.evaluate(async () => {
        const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const pathName = "persist-560-roundtrip";
        const data = window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: 560 });
        api.setData(data, { targetModuleId: "stress_target" });

        f.getColState("T", true).openSubmoduleIds.orchestrate = true;
        const rootGroups = f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out");
        const rootBranchIds = [];
        for (let i = 0; i < 14; i += 1) {
            const branch = f.createBranch("T", "out", "orchestrate", rootGroups[i].flowIds);
            if (branch) rootBranchIds.push(branch.id);
        }
        const trackedBranchIds = rootBranchIds.slice(0, 2);
        trackedBranchIds.forEach((branchId, index) => {
            const parentKey = "B" + branchId;
            f.getColState(parentKey, false).openSubmoduleIds.work = true;
            const chainFlowId = "stress_chain_" + String(index + 1);
            if (f.getFlow(chainFlowId)) {
                f.createBranch(parentKey, "out", "work", [chainFlowId]);
            }
        });
        f.render();
        await nextFrame();
        await nextFrame();

        const diagram = document.getElementById("diagram");
        const maxScrollTop = Math.max(0, diagram.scrollHeight - diagram.clientHeight);
        const maxScrollLeft = Math.max(0, diagram.scrollWidth - diagram.clientWidth);
        diagram.scrollTop = Math.max(0, maxScrollTop - 8);
        diagram.scrollLeft = Math.max(0, maxScrollLeft - 8);
        diagram.dispatchEvent(new Event("scroll", { bubbles: true }));
        await nextFrame();
        await nextFrame();

        const viewport = diagram.getBoundingClientRect();
        const visibleUnpickedPills = Array.from(document.querySelectorAll('.flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]'));
        const firstVisiblePill = visibleUnpickedPills.find((pill) => {
            const rect = pill.getBoundingClientRect();
            return rect.right > viewport.left
                && rect.left < viewport.right
                && rect.bottom > viewport.top
                && rect.top < viewport.bottom;
        }) || visibleUnpickedPills[0] || null;
        const rootGap = document.querySelector('.gap-column[data-pill-count]');

        f.setSavedPathSelection(pathName);
        const saveOk = api.commands.savePath();
        const snapshot = f.snapshotState();
        return {
            pathName,
            saveOk,
            rootGroupCount: rootGroups.length,
            trackedBranchIds,
            branchSignatures: snapshot.branches.map((branch) => {
                return {
                    id: branch.id,
                    parentBranchId: branch.parentBranchId == null ? null : branch.parentBranchId,
                    side: branch.side,
                    fromSubmoduleId: branch.fromSubmoduleId,
                    flowIds: (branch.flowIds || []).slice(),
                    destModuleId: branch.destModuleId,
                };
            }),
            targetOpenSubmodules: Object.keys((snapshot.columnState.T || {}).openSubmoduleIds || {}).sort(),
            trackedOpenSubmodules: trackedBranchIds.map((branchId) => {
                return {
                    branchId,
                    openSubmodules: Object.keys((snapshot.columnState["B" + branchId] || {}).openSubmoduleIds || {}).sort(),
                };
            }),
            scrollTop: diagram.scrollTop,
            scrollLeft: diagram.scrollLeft,
            maxScrollTop,
            maxScrollLeft,
            firstVisibleFlowIds: firstVisiblePill ? (firstVisiblePill.getAttribute("data-flow-ids") || "") : "",
            renderedUnpickedCount: visibleUnpickedPills.length,
            rootGapVirtualized: rootGap ? (rootGap.getAttribute("data-pill-virtualized") || "") : "",
            rootGapPillCount: rootGap ? Number(rootGap.getAttribute("data-pill-count") || 0) : 0,
        };
    });

    expect(baseline.saveOk).toBeTruthy();
    expect(baseline.rootGroupCount).toBeGreaterThan(500);
    expect(baseline.rootGapVirtualized).toBe("1");
    expect(baseline.rootGapPillCount).toBe(560);
    expect(baseline.renderedUnpickedCount).toBeGreaterThan(0);
    expect(baseline.renderedUnpickedCount).toBeLessThan(baseline.rootGroupCount);
    expect(baseline.firstVisibleFlowIds).not.toBe("");
    expect(baseline.targetOpenSubmodules).toEqual(["orchestrate"]);
    baseline.trackedOpenSubmodules.forEach((entry) => {
        expect(entry.openSubmodules).toContain("work");
    });

    await page.reload();
    await page.waitForFunction(() => !!window.__FLOW_MAP_TEST_API__);

    const loaded = await page.evaluate(async ({ pathName, trackedBranchIds, expectedScrollTop, expectedScrollLeft }) => {
        const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: 560 }), { targetModuleId: "stress_target" });
        const loadOk = api.commands.loadPath(pathName);
        await nextFrame();
        await nextFrame();
        await nextFrame();

        const snapshot = f.snapshotState();
        const diagram = document.getElementById("diagram");
        const maxScrollTop = Math.max(0, diagram.scrollHeight - diagram.clientHeight);
        const maxScrollLeft = Math.max(0, diagram.scrollWidth - diagram.clientWidth);
        diagram.scrollTop = Math.min(expectedScrollTop, maxScrollTop);
        diagram.scrollLeft = Math.min(expectedScrollLeft, maxScrollLeft);
        diagram.dispatchEvent(new Event("scroll", { bubbles: true }));
        await nextFrame();
        await nextFrame();

        const viewport = diagram.getBoundingClientRect();
        const visibleUnpickedPills = Array.from(document.querySelectorAll('.flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]'));
        const firstVisiblePill = visibleUnpickedPills.find((pill) => {
            const rect = pill.getBoundingClientRect();
            return rect.right > viewport.left
                && rect.left < viewport.right
                && rect.bottom > viewport.top
                && rect.top < viewport.bottom;
        }) || visibleUnpickedPills[0] || null;
        const rootGap = document.querySelector('.gap-column[data-pill-count]');

        return {
            loadOk,
            selectedSavedPathName: f.selectedSavedPathName(),
            branchSignatures: snapshot.branches.map((branch) => {
                return {
                    id: branch.id,
                    parentBranchId: branch.parentBranchId == null ? null : branch.parentBranchId,
                    side: branch.side,
                    fromSubmoduleId: branch.fromSubmoduleId,
                    flowIds: (branch.flowIds || []).slice(),
                    destModuleId: branch.destModuleId,
                };
            }),
            targetOpenSubmodules: Object.keys((snapshot.columnState.T || {}).openSubmoduleIds || {}).sort(),
            trackedOpenSubmodules: trackedBranchIds.map((branchId) => {
                return {
                    branchId,
                    openSubmodules: Object.keys((snapshot.columnState["B" + branchId] || {}).openSubmoduleIds || {}).sort(),
                };
            }),
            scrollTop: diagram.scrollTop,
            scrollLeft: diagram.scrollLeft,
            maxScrollTop,
            maxScrollLeft,
            firstVisibleFlowIds: firstVisiblePill ? (firstVisiblePill.getAttribute("data-flow-ids") || "") : "",
            renderedUnpickedCount: visibleUnpickedPills.length,
            rootGapVirtualized: rootGap ? (rootGap.getAttribute("data-pill-virtualized") || "") : "",
            rootGapPillCount: rootGap ? Number(rootGap.getAttribute("data-pill-count") || 0) : 0,
        };
    }, {
        pathName: baseline.pathName,
        trackedBranchIds: baseline.trackedBranchIds,
        expectedScrollTop: baseline.scrollTop,
        expectedScrollLeft: baseline.scrollLeft,
    });

    expect(loaded.loadOk).toBeTruthy();
    expect(loaded.selectedSavedPathName).toBe(baseline.pathName);
    expect(loaded.branchSignatures).toEqual(baseline.branchSignatures);
    expect(loaded.targetOpenSubmodules).toEqual(baseline.targetOpenSubmodules);
    expect(loaded.trackedOpenSubmodules).toEqual(baseline.trackedOpenSubmodules);
    expect(loaded.rootGapVirtualized).toBe("1");
    expect(loaded.rootGapPillCount).toBe(baseline.rootGapPillCount);
    expect(loaded.renderedUnpickedCount).toBeGreaterThan(0);
    expect(loaded.renderedUnpickedCount).toBeLessThan(loaded.rootGapPillCount);
    expect(loaded.maxScrollTop).toBeGreaterThan(0);
    expect(Math.abs(loaded.scrollTop - Math.min(baseline.scrollTop, loaded.maxScrollTop))).toBeLessThanOrEqual(260);
    if (loaded.maxScrollLeft > 0 || baseline.maxScrollLeft > 0) {
        expect(Math.abs(loaded.scrollLeft - Math.min(baseline.scrollLeft, loaded.maxScrollLeft))).toBeLessThanOrEqual(120);
    }
    expect(loaded.firstVisibleFlowIds).toBe(baseline.firstVisibleFlowIds);
});

test("mobile landscape stress keeps menu and frame interactions usable", async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await openStressFixture(page, 70);

    await expect(page.locator(".module-card")).toHaveCount(71);

    const branchHeader = page.locator(".module-card:not(.is-target) .module-header").first();
    await expect(branchHeader).toBeVisible();
    await branchHeader.dispatchEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 120, clientY: 90 });
    await expect(page.locator(".context-menu-label", { hasText: "Move up" })).toBeVisible();
    await expect(page.locator(".context-menu-label", { hasText: "Move down" })).toBeVisible();
    await page.keyboard.press("Escape");

    await page.locator("#menu-edit").click();
    await page.locator(".context-menu-item", { hasText: "Edit Mode: Off" }).click();
    await expect(page.locator("body")).toHaveAttribute("data-edit-mode", "read");

    await branchHeader.click();
    await expect(page.locator("#frame-panel")).toHaveClass(/is-open/);
    await expect(page.locator("#frame-panel-close")).toBeVisible();

    const frameMetrics = await page.evaluate(() => {
        const panel = document.getElementById("frame-panel");
        const panelRect = panel.getBoundingClientRect();
        const diagram = document.getElementById("diagram");
        return {
            viewportWidth: window.innerWidth,
            panelWidth: panelRect.width,
            panelLeft: panelRect.left,
            panelRight: panelRect.right,
            diagramWidth: diagram.getBoundingClientRect().width,
        };
    });

    expect(frameMetrics.panelWidth).toBeLessThanOrEqual(frameMetrics.viewportWidth + 1);
    expect(frameMetrics.panelLeft).toBeLessThanOrEqual(frameMetrics.viewportWidth);
    expect(frameMetrics.panelRight).toBeGreaterThan(0);
    expect(frameMetrics.diagramWidth).toBeGreaterThan(200);

    await page.locator("#frame-panel-close").click();
    await expect(page.locator("#frame-panel")).not.toHaveClass(/is-open/);
});

test("mobile landscape sidebar remains usable with realistic large graph", async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });

    await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const data = window.TEST_MAP_DATA_FIXTURES.realisticLargeGraphStress();
        data.modules.forEach((module) => {
            module.viewUrl = "view.html?kind=module&id=" + encodeURIComponent(module.id);
            (module.submodules || []).forEach((submodule) => {
                submodule.viewUrl = "view.html?kind=submodule&id=" + encodeURIComponent(module.id + "." + submodule.id);
            });
        });
        (data.flows || []).forEach((flow) => {
            flow.viewUrl = "view.html?kind=flow&id=" + encodeURIComponent(flow.id);
        });
        api.setData(data, { targetModuleId: "stress_target" });
        f.getColState("T", true).openSubmoduleIds.orchestrate = true;
        f.render();
        const groups = f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out");
        for (let i = 0; i < 24; i += 1) {
            f.createBranch("T", "out", "orchestrate", groups[i].flowIds);
        }
        f.render();
    });

    await expect(page.locator(".module-card")).toHaveCount(25);

    await page.locator("#menu-view").click();
    await page.locator(".context-menu-item", { hasText: "Layout: Sidebar" }).click();
    await expect(page.locator("body")).toHaveAttribute("data-layout-mode", "sidebar");
    await expect(page.locator("#view-sidebar")).toHaveAttribute("aria-hidden", "false");

    await page.locator("#sidebar-menu-edit").click();
    await page.locator(".context-menu-item", { hasText: "Edit Mode: Off" }).click();
    await expect(page.locator("body")).toHaveAttribute("data-edit-mode", "read");

    await page.locator("#sidebar-menu-view").click();
    await expect(page.locator(".context-menu-label", { hasText: "Center Target" })).toBeVisible();
    await page.keyboard.press("Escape");

    await page.locator(".module-card.is-target .module-header").click();
    await expect(page.locator("#frame-panel")).toHaveClass(/is-open/);

    const layoutMetrics = await page.evaluate(() => {
        const sidebar = document.getElementById("view-sidebar");
        const diagram = document.getElementById("diagram");
        const sidebarRect = sidebar.getBoundingClientRect();
        const diagramRect = diagram.getBoundingClientRect();
        return {
            viewportWidth: window.innerWidth,
            sidebarWidth: sidebarRect.width,
            diagramWidth: diagramRect.width,
            diagramLeft: diagramRect.left,
            diagramRight: diagramRect.right,
        };
    });

    expect(layoutMetrics.sidebarWidth).toBeGreaterThan(180);
    expect(layoutMetrics.diagramWidth).toBeGreaterThan(220);
    expect(layoutMetrics.diagramLeft).toBeGreaterThanOrEqual(-1);
    expect(layoutMetrics.diagramRight).toBeLessThanOrEqual(layoutMetrics.viewportWidth + 1);
});

test("rapid viewport and layout switches stay responsive with 100+ rendered branches", async ({ page }) => {
    const branchCount = 120;
    await page.setViewportSize({ width: 1366, height: 900 });

    await page.evaluate((count) => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const data = window.TEST_MAP_DATA_FIXTURES.realisticLargeGraphStress();
        data.modules.forEach((module) => {
            module.viewUrl = "view.html?kind=module&id=" + encodeURIComponent(module.id);
            (module.submodules || []).forEach((submodule) => {
                submodule.viewUrl = "view.html?kind=submodule&id=" + encodeURIComponent(module.id + "." + submodule.id);
            });
        });
        (data.flows || []).forEach((flow) => {
            flow.viewUrl = "view.html?kind=flow&id=" + encodeURIComponent(flow.id);
        });
        api.setData(data, { targetModuleId: "stress_target" });
        f.getColState("T", true).openSubmoduleIds.orchestrate = true;
        f.render();
        const groups = f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out");
        for (let i = 0; i < Math.min(count, groups.length); i += 1) {
            f.createBranch("T", "out", "orchestrate", groups[i].flowIds);
        }
        f.render();
    }, branchCount);

    await expect.poll(async () => {
        return page.evaluate(() => document.querySelectorAll(".module-card").length);
    }).toBeGreaterThanOrEqual(100);

    const cycles = [
        { viewport: { width: 1366, height: 900 }, mode: "top" },
        { viewport: { width: 900, height: 700 }, mode: "sidebar" },
        { viewport: { width: 390, height: 844 }, mode: "top" },
        { viewport: { width: 844, height: 390 }, mode: "sidebar" },
        { viewport: { width: 390, height: 844 }, mode: "top" },
        { viewport: { width: 1366, height: 900 }, mode: "sidebar" },
    ];

    for (const cycle of cycles) {
        await page.setViewportSize(cycle.viewport);
        await page.evaluate((mode) => {
            const api = window.__FLOW_MAP_TEST_API__;
            api.commands.layoutMode(mode, false);
        }, cycle.mode);
        await expect(page.locator("body")).toHaveAttribute("data-layout-mode", cycle.mode);

        await page.evaluate(() => {
            window.__FLOW_MAP_TEST_API__.commands.interactionMode("read", false);
        });
        const framePanel = page.locator("#frame-panel");
        const targetHeader = page.locator(".module-card.is-target .module-header");
        await expect(targetHeader).toBeVisible();
        const openCloseStart = Date.now();
        await targetHeader.click();
        await expect(framePanel).toHaveClass(/is-open/);
        await page.evaluate(() => {
            window.__FLOW_MAP_TEST_API__.functions.closeFramePanel();
        });
        await expect(framePanel).not.toHaveClass(/is-open/);
        const openCloseMs = Date.now() - openCloseStart;

        const cycleMetrics = await page.evaluate(() => {
            const api = window.__FLOW_MAP_TEST_API__;
            const f = api.functions;
            const diagram = document.getElementById("diagram");
            const framePanel = document.getElementById("frame-panel");
            const frameRect = framePanel.getBoundingClientRect();
            const diagramRect = diagram.getBoundingClientRect();
            const sidebarEl = document.getElementById("view-sidebar");
            const sidebarRect = sidebarEl ? sidebarEl.getBoundingClientRect() : null;
            return {
                stateBranches: api.getState().branches.length,
                moduleCards: document.querySelectorAll(".module-card").length,
                totalNodes: Object.keys(f.buildLayout().nodes).length,
                frameWidth: frameRect.width,
                frameLeft: frameRect.left,
                frameRight: frameRect.right,
                viewportWidth: window.innerWidth,
                diagramWidth: diagramRect.width,
                diagramLeft: diagramRect.left,
                diagramRight: diagramRect.right,
                sidebarWidth: sidebarRect ? sidebarRect.width : 0,
            };
        });

        expect(cycleMetrics.stateBranches).toBeGreaterThanOrEqual(branchCount);
        expect(cycleMetrics.totalNodes).toBeGreaterThanOrEqual(branchCount + 1);
        expect(cycleMetrics.moduleCards).toBeGreaterThan(0);
        expect(cycleMetrics.moduleCards).toBeLessThanOrEqual(cycleMetrics.totalNodes);
        expect(openCloseMs).toBeLessThan(5600);
        expect(cycleMetrics.frameWidth).toBeLessThanOrEqual(cycleMetrics.viewportWidth + 1);
        expect(cycleMetrics.frameLeft).toBeLessThanOrEqual(cycleMetrics.viewportWidth + 1);
        expect(cycleMetrics.frameRight).toBeGreaterThanOrEqual(-1);
        expect(cycleMetrics.diagramWidth).toBeGreaterThan(150);
        expect(cycleMetrics.diagramLeft).toBeGreaterThanOrEqual(-1);
        expect(cycleMetrics.diagramRight).toBeLessThanOrEqual(cycleMetrics.viewportWidth + 1);
        if (cycle.mode === "sidebar") {
            expect(cycleMetrics.sidebarWidth).toBeGreaterThan(150);
        }
    }
});

test("large graph maintains interaction latency after rendering many branches", async ({ page }) => {
    const moduleCount = 120;
    await page.evaluate((count) => {
        const api = window.__FLOW_MAP_TEST_API__;
        api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: count }), { targetModuleId: "stress_target" });
    }, moduleCount);

    await page.locator('.submodule[data-node-key="T"][data-submodule-id="orchestrate"] .submodule-row').click();

    await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const groups = f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out");
        groups.forEach((group) => {
            f.createBranch("T", "out", "orchestrate", group.flowIds);
        });
        f.render();
    });

    const latency = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const t0 = performance.now();
        f.toggleSubmodule("T", "orchestrate");
        f.toggleSubmodule("T", "orchestrate");
        const t1 = performance.now();
        const layout = f.buildLayout();
        return {
            durationMs: t1 - t0,
            modules: document.querySelectorAll(".module-card").length,
            stateBranches: api.getState().branches.length,
            totalNodes: Object.keys(layout.nodes).length,
            groups: f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out").length,
        };
    });

    expect(latency.stateBranches).toBe(moduleCount);
    expect(latency.totalNodes).toBe(moduleCount + 1);
    expect(latency.modules).toBeGreaterThan(0);
    expect(latency.groups).toBe(moduleCount);
    expect(latency.durationMs).toBeLessThan(150);
});

test("line rendering stays responsive with hundreds of branches", async ({ page }) => {
    const moduleCount = 220;
    const metrics = await page.evaluate(async (count) => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: count }), { targetModuleId: "stress_target" });
        f.getColState("T", true).openSubmoduleIds.orchestrate = true;
        f.render();

        const groups = f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out");
        groups.forEach((group) => {
            f.createBranch("T", "out", "orchestrate", group.flowIds);
        });
        f.render();
        await new Promise((resolve) => requestAnimationFrame(resolve));
        await new Promise((resolve) => requestAnimationFrame(resolve));

        const originalLeaderLine = window.LeaderLine;
        window.LeaderLine = function FakeLeaderLine() {
            this.remove = function () {};
            this.position = function () {};
            this.setOptions = function () {};
        };

        try {
            f.clearLines();
            const start = performance.now();
            f.drawLines(f.buildLayout());
            const drawSyncMs = performance.now() - start;
            const immediateLines = api.getActiveLines().length;

            let firstFrameLines = 0;
            let firstFramesUsed = 0;
            while (firstFramesUsed < 3 && firstFrameLines === 0) {
                await new Promise((resolve) => requestAnimationFrame(resolve));
                firstFramesUsed += 1;
                firstFrameLines = api.getActiveLines().length;
            }

            let settledLines = firstFrameLines;
            let settleFrames = 0;
            let stableFrames = 0;
            while (settleFrames < 16 && stableFrames < 2) {
                await new Promise((resolve) => requestAnimationFrame(resolve));
                settleFrames += 1;
                const current = api.getActiveLines().length;
                if (current === settledLines) stableFrames += 1;
                else {
                    stableFrames = 0;
                    settledLines = current;
                }
            }

            return {
                groups: groups.length,
                modules: document.querySelectorAll(".module-card").length,
                stateBranches: api.getState().branches.length,
                totalNodes: Object.keys(f.buildLayout().nodes).length,
                drawSyncMs,
                immediateLines,
                firstFrameLines,
                firstFramesUsed,
                settledLines,
                settleFrames,
            };
        } finally {
            window.LeaderLine = originalLeaderLine;
        }
    }, moduleCount);

    expect(metrics.groups).toBe(moduleCount);
    expect(metrics.stateBranches).toBe(moduleCount);
    expect(metrics.totalNodes).toBe(moduleCount + 1);
    expect(metrics.modules).toBeGreaterThan(0);
    expect(metrics.drawSyncMs).toBeLessThan(100);
    expect(metrics.immediateLines).toBe(0);
    expect(metrics.firstFrameLines).toBeGreaterThan(0);
    expect(metrics.firstFramesUsed).toBeLessThanOrEqual(3);
    expect(metrics.settledLines).toBeGreaterThan(0);
    expect(metrics.settleFrames).toBeLessThanOrEqual(16);
});

test("deferred line rendering cancels stale batches after rerender", async ({ page }) => {
    const moduleCount = 220;
    const metrics = await page.evaluate(async (count) => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: count }), { targetModuleId: "stress_target" });
        f.getColState("T", true).openSubmoduleIds.orchestrate = true;
        f.render();

        const groups = f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out");
        groups.forEach((group) => {
            f.createBranch("T", "out", "orchestrate", group.flowIds);
        });
        f.render();
        await new Promise((resolve) => requestAnimationFrame(resolve));
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const settledModulesBeforeRerender = document.querySelectorAll(".module-card").length;

        const originalLeaderLine = window.LeaderLine;
        window.LeaderLine = function FakeLeaderLine() {
            this.remove = function () {};
            this.position = function () {};
            this.setOptions = function () {};
        };

        try {
            f.clearLines();
            f.drawLines(f.buildLayout());
            const immediateLines = api.getActiveLines().length;

            let firstFrameLines = 0;
            let firstFramesUsed = 0;
            while (firstFramesUsed < 3 && firstFrameLines === 0) {
                await new Promise((resolve) => requestAnimationFrame(resolve));
                firstFramesUsed += 1;
                firstFrameLines = api.getActiveLines().length;
            }

            const preRerenderStateBranches = api.getState().branches.length;
            const preRerenderTotalNodes = Object.keys(f.buildLayout().nodes).length;

            api.resetState("stress_target");
            f.render();

            await new Promise((resolve) => requestAnimationFrame(resolve));
            await new Promise((resolve) => requestAnimationFrame(resolve));
            const staleAfterRerender = api.getActiveLines().length;
            const postRenderStateBranches = api.getState().branches.length;
            const postRenderTotalNodes = Object.keys(f.buildLayout().nodes).length;

            return {
                settledModulesBeforeRerender,
                preRerenderStateBranches,
                preRerenderTotalNodes,
                stateBranches: postRenderStateBranches,
                totalNodes: postRenderTotalNodes,
                immediateLines,
                firstFrameLines,
                firstFramesUsed,
                staleAfterRerender,
            };
        } finally {
            window.LeaderLine = originalLeaderLine;
        }
    }, moduleCount);

    expect(metrics.preRerenderStateBranches).toBe(moduleCount);
    expect(metrics.preRerenderTotalNodes).toBe(moduleCount + 1);
    expect(metrics.stateBranches).toBe(0);
    expect(metrics.totalNodes).toBe(1);
    expect(metrics.settledModulesBeforeRerender).toBeGreaterThan(0);
    expect(metrics.immediateLines).toBe(0);
    expect(metrics.firstFrameLines).toBeGreaterThan(0);
    expect(metrics.firstFramesUsed).toBeLessThanOrEqual(3);
    expect(metrics.staleAfterRerender).toBe(0);
});

test("repeated large-graph lifecycle rerenders do not accumulate stale modules, pills, or lines", async ({ page }) => {
    const metrics = await page.evaluate(async () => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const moduleCount = 220;
        const branchCount = 190;
        const expectedStateBranches = Math.min(moduleCount, branchCount);
        const expectedTotalNodes = expectedStateBranches + 1;

        function nextFrame() {
            return new Promise((resolve) => requestAnimationFrame(resolve));
        }
        async function settleModuleCards(maxFrames) {
            let count = document.querySelectorAll(".module-card").length;
            let frames = 0;
            let stableFrames = 0;
            while (frames < maxFrames && stableFrames < 2) {
                await nextFrame();
                frames += 1;
                const nextCount = document.querySelectorAll(".module-card").length;
                if (nextCount === count) stableFrames += 1;
                else {
                    stableFrames = 0;
                    count = nextCount;
                }
            }
            return count;
        }
        async function settleLines(maxFrames) {
            let settled = api.getActiveLines().length;
            let stableFrames = 0;
            let frames = 0;
            while (frames < maxFrames && stableFrames < 2) {
                await nextFrame();
                frames += 1;
                const current = api.getActiveLines().length;
                if (current === settled) stableFrames += 1;
                else {
                    settled = current;
                    stableFrames = 0;
                }
            }
            return settled;
        }

        const originalLeaderLine = window.LeaderLine;
        window.LeaderLine = function FakeLeaderLine() {
            this.remove = function () {};
            this.position = function () {};
            this.setOptions = function () {};
        };

        const cycles = [];
        try {
            api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount }), { targetModuleId: "stress_target" });
            for (let cycle = 0; cycle < 3; cycle += 1) {
                api.resetState("stress_target");
                f.getColState("T", true).openSubmoduleIds.orchestrate = true;
                f.render();

                const groups = f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out");
                for (let i = 0; i < Math.min(branchCount, groups.length); i += 1) {
                    f.createBranch("T", "out", "orchestrate", groups[i].flowIds);
                }

                const renderStart = performance.now();
                f.render();
                const renderSyncMs = performance.now() - renderStart;
                const settledModules = await settleModuleCards(24);

                f.clearLines();
                f.drawLines(f.buildLayout());
                const immediateLines = api.getActiveLines().length;
                const settledLines = await settleLines(18);
                const cycleStateBranches = api.getState().branches.length;
                const cycleTotalNodes = Object.keys(f.buildLayout().nodes).length;

                api.commands.layoutMode("sidebar", false);
                api.commands.layoutMode("top", false);
                f.setTarget("stress_mod_" + String((cycle % 6) + 1));
                await nextFrame();

                f.setTarget("stress_target");
                await nextFrame();
                f.getColState("T", true).openSubmoduleIds = {};
                f.render();
                await nextFrame();
                await nextFrame();

                const pillsAfterClose = document.querySelectorAll('.flow-pill[data-node-key="T"][data-side="out"]').length;
                const linesAfterClose = api.getActiveLines().length;

                api.resetState("stress_target");
                f.render();
                await nextFrame();
                await nextFrame();
                const cardsAfterReset = document.querySelectorAll(".module-card").length;

                cycles.push({
                    renderSyncMs,
                    settledModules,
                    stateBranches: cycleStateBranches,
                    totalNodes: cycleTotalNodes,
                    immediateLines,
                    settledLines,
                    pillsAfterClose,
                    linesAfterClose,
                    cardsAfterReset,
                });
            }
        } finally {
            window.LeaderLine = originalLeaderLine;
        }

        return {
            expectedStateBranches,
            expectedTotalNodes,
            cycles,
        };
    });

    expect(metrics.cycles).toHaveLength(3);
    metrics.cycles.forEach((cycle) => {
        expect(cycle.renderSyncMs).toBeLessThan(520);
        expect(cycle.settledModules).toBeGreaterThan(0);
        expect(cycle.stateBranches).toBe(metrics.expectedStateBranches);
        expect(cycle.totalNodes).toBe(metrics.expectedTotalNodes);
        expect(cycle.immediateLines).toBe(0);
        expect(cycle.settledLines).toBeGreaterThan(0);
        expect(cycle.pillsAfterClose).toBe(0);
        expect(cycle.linesAfterClose).toBe(0);
        expect(cycle.cardsAfterReset).toBe(1);
    });

    const minSettledLines = Math.min.apply(null, metrics.cycles.map((cycle) => cycle.settledLines));
    const maxSettledLines = Math.max.apply(null, metrics.cycles.map((cycle) => cycle.settledLines));
    expect(maxSettledLines - minSettledLines).toBeLessThanOrEqual(1);
});

test("realistic large fixture keeps core interactions responsive", async ({ page }) => {
    const metrics = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        api.setData(window.TEST_MAP_DATA_FIXTURES.realisticLargeGraphStress(), { targetModuleId: "stress_target" });

        const openStart = performance.now();
        f.getColState("T", true).openSubmoduleIds.orchestrate = true;
        f.render();
        const openMs = performance.now() - openStart;

        const groupStart = performance.now();
        const groups = f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out");
        const groupMs = performance.now() - groupStart;

        const branchStart = performance.now();
        for (let i = 0; i < 36; i += 1) {
            f.createBranch("T", "out", "orchestrate", groups[i].flowIds);
        }
        f.render();
        const branchAndRenderMs = performance.now() - branchStart;

        const toggleStart = performance.now();
        f.toggleSubmodule("T", "orchestrate");
        f.toggleSubmodule("T", "orchestrate");
        const toggleMs = performance.now() - toggleStart;

        return {
            groupCount: groups.length,
            renderedModules: document.querySelectorAll(".module-card").length,
            openMs,
            groupMs,
            branchAndRenderMs,
            toggleMs,
        };
    });

    expect(metrics.groupCount).toBe(360);
    expect(metrics.renderedModules).toBeGreaterThanOrEqual(37);
    expect(metrics.openMs).toBeLessThan(200);
    expect(metrics.groupMs).toBeLessThan(80);
    expect(metrics.branchAndRenderMs).toBeLessThan(700);
    expect(metrics.toggleMs).toBeLessThan(220);
});

test("realistic heavy graph keeps live UI operations responsive", async ({ page }) => {
    const metrics = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const data = window.TEST_MAP_DATA_FIXTURES.realisticLargeGraphStress();

        data.modules.forEach((module) => {
            module.viewUrl = "view.html?kind=module&id=" + encodeURIComponent(module.id);
            (module.submodules || []).forEach((submodule) => {
                submodule.viewUrl = "view.html?kind=submodule&id=" + encodeURIComponent(module.id + "." + submodule.id);
            });
        });
        (data.flows || []).forEach((flow) => {
            flow.viewUrl = "view.html?kind=flow&id=" + encodeURIComponent(flow.id);
        });

        api.setData(data, { targetModuleId: "stress_target" });
        f.getColState("T", true).openSubmoduleIds.orchestrate = true;
        f.render();

        const groups = f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out");
        const branchCount = 48;
        for (let i = 0; i < branchCount; i += 1) {
            f.createBranch("T", "out", "orchestrate", groups[i].flowIds);
        }
        f.render();

        const initialModules = document.querySelectorAll(".module-card").length;

        const filterStart = performance.now();
        api.commands.detailFilter(["call"]);
        api.commands.detailFilter(["call", "read"]);
        api.commands.detailFilter(["event", "call", "read", "write"]);
        const filterMs = performance.now() - filterStart;

        const layoutStart = performance.now();
        api.commands.layoutMode("sidebar", false);
        api.commands.layoutMode("top", false);
        const layoutMs = performance.now() - layoutStart;

        api.commands.interactionMode("read", false);
        const framePanel = document.getElementById("frame-panel");
        const frameClose = document.getElementById("frame-panel-close");
        const targetHeader = document.querySelector(".module-card.is-target .module-header");
        const frameStart = performance.now();
        targetHeader.click();
        const frameOpened = framePanel.classList.contains("is-open");
        frameClose.click();
        const frameClosed = !framePanel.classList.contains("is-open");
        const frameMs = performance.now() - frameStart;

        api.commands.interactionMode("edit", false);
        const branchHeaders = Array.from(document.querySelectorAll(".module-card:not(.is-target) .module-header")).slice(0, 8);
        const toggleStart = performance.now();
        branchHeaders.forEach((header) => {
            header.click();
            header.click();
        });
        const toggleMs = performance.now() - toggleStart;

        return {
            groupCount: groups.length,
            branchCount,
            initialModules,
            frameOpened,
            frameClosed,
            filterMs,
            layoutMs,
            frameMs,
            toggleMs,
        };
    });

    expect(metrics.groupCount).toBe(360);
    expect(metrics.initialModules).toBeGreaterThanOrEqual(metrics.branchCount + 1);
    expect(metrics.frameOpened).toBeTruthy();
    expect(metrics.frameClosed).toBeTruthy();
    expect(metrics.filterMs).toBeLessThan(260);
    expect(metrics.layoutMs).toBeLessThan(320);
    expect(metrics.frameMs).toBeLessThan(180);
    expect(metrics.toggleMs).toBeLessThan(520);
});

test("high-volume data import path keeps initializeData and first render within budget", async ({ page }) => {
    const metrics = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const data = window.TEST_MAP_DATA_FIXTURES.highVolumeImportStress({
            moduleCount: 1024,
            flowsPerModule: 10,
        });

        const initializeStart = performance.now();
        api.setData(data, { targetModuleId: "stress_target" });
        const initializeMs = performance.now() - initializeStart;

        const firstRenderStart = performance.now();
        f.getColState("T", true).openSubmoduleIds.orchestrate = true;
        f.render();
        const firstRenderMs = performance.now() - firstRenderStart;

        const grouped = f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out");
        const firstGroup = grouped[0];
        if (firstGroup) {
            f.createBranch("T", "out", "orchestrate", firstGroup.flowIds);
            f.render();
        }

        return {
            moduleCount: api.data.modules.length,
            flowCount: api.data.flows.length,
            groupedCount: grouped.length,
            initializeMs,
            firstRenderMs,
            branchCount: api.getState().branches.length,
            renderedModules: document.querySelectorAll(".module-card").length,
        };
    });

    expect(metrics.moduleCount).toBe(1025);
    expect(metrics.flowCount).toBe(10240);
    expect(metrics.groupedCount).toBe(1024);
    expect(metrics.initializeMs).toBeLessThan(900);
    expect(metrics.firstRenderMs).toBeLessThan(420);
    expect(metrics.branchCount).toBe(1);
    expect(metrics.renderedModules).toBeGreaterThanOrEqual(2);
});

test("falls back to first module when restoring or setting missing targets", async ({ page }) => {
    const targetFallbackState = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        api.setData(window.TEST_MAP_DATA_FIXTURES.minimal(), { targetModuleId: "missing_target" });
        const afterSetData = api.getState().targetModuleId;
        api.functions.restoreState({
            targetModuleId: "still_missing",
            branches: [],
            nextBranchId: 1,
            columnState: {},
            messageSortKeys: {},
        });
        const afterRestoreState = api.getState().targetModuleId;
        const targetHeader = document.querySelector(".module-card.is-target .module-header");
        return {
            afterSetData,
            afterRestoreState,
            targetHeaderText: targetHeader ? targetHeader.textContent.trim() : "",
        };
    });

    expect(targetFallbackState.afterSetData).toBe("fixture_target");
    expect(targetFallbackState.afterRestoreState).toBe("fixture_target");
    expect(targetFallbackState.targetHeaderText).toContain("Fixture Target");
});

test("restoring shuffled snapshot branch order preserves parent and child modules", async ({ page }) => {
    const restored = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        api.resetState("orders");
        f.getColState("T", true);
        f.render();

        const parent = f.createBranch("T", "out", "submit", ["f3"]);
        const child = f.createBranch("B" + parent.id, "out", "capture", ["f7"]);
        f.render();

        const snapshot = f.snapshotState();
        const childSnapshot = snapshot.branches.find((branch) => branch.id === child.id);
        const parentSnapshot = snapshot.branches.find((branch) => branch.id === parent.id);
        f.restoreState({
            targetModuleId: snapshot.targetModuleId,
            branches: [childSnapshot, parentSnapshot],
            nextBranchId: snapshot.nextBranchId,
            columnState: snapshot.columnState,
            messageSortKeys: snapshot.messageSortKeys,
        });

        const layout = f.buildLayout();
        const moduleTitles = Array.from(document.querySelectorAll(".module-card .module-header")).map((node) => node.textContent.trim());
        return {
            hasParentNode: !!layout.nodes["B" + parent.id],
            hasChildNode: !!layout.nodes["B" + child.id],
            childParentKey: layout.nodes["B" + child.id] ? layout.nodes["B" + child.id].parentKey : "",
            moduleTitles,
            paymentGatewayCount: moduleTitles.filter((title) => title.includes("PaymentGateway")).length,
        };
    });

    expect(restored.hasParentNode).toBeTruthy();
    expect(restored.hasChildNode).toBeTruthy();
    expect(restored.childParentKey).toBe("B1");
    expect(restored.moduleTitles.some((title) => title.includes("PaymentGateway"))).toBeTruthy();
    expect(restored.paymentGatewayCount).toBeGreaterThanOrEqual(2);
});

test("importing recoverable JSON normalizes missing or unknown targets", async ({ page }) => {
    await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        api.setData(window.TEST_MAP_DATA_FIXTURES.minimal(), { targetModuleId: "fixture_target" });
    });

    const importInput = page.locator("#import-file");
    await importInput.setInputFiles({
        name: "missing-target.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify({
            branches: [
                {
                    id: 31,
                    parentBranchId: null,
                    side: "out",
                    fromSubmoduleId: "start",
                    flowIds: ["fixture_f1"],
                    destModuleId: "wrong_dest",
                },
            ],
            nextBranchId: 1,
            columnState: {},
            messageSortKeys: {},
        })),
    });

    await expect.poll(async () => {
        return page.evaluate(() => {
            const api = window.__FLOW_MAP_TEST_API__;
            return {
                targetModuleId: api.getState().targetModuleId,
                branchCount: api.getState().branches.length,
                destModuleId: api.getState().branches[0] ? api.getState().branches[0].destModuleId : "",
            };
        });
    }).toEqual({
        targetModuleId: "fixture_target",
        branchCount: 1,
        destModuleId: "fixture_store",
    });

    await importInput.setInputFiles({
        name: "unknown-target.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify({
            targetModuleId: "unknown_fixture_target",
            branches: [
                {
                    id: 32,
                    parentBranchId: null,
                    side: "out",
                    fromSubmoduleId: "start",
                    flowIds: ["fixture_f1"],
                    destModuleId: "still_wrong",
                },
            ],
            nextBranchId: 2,
            columnState: {},
            messageSortKeys: {},
        })),
    });

    await expect.poll(async () => {
        return page.evaluate(() => {
            const api = window.__FLOW_MAP_TEST_API__;
            return {
                targetModuleId: api.getState().targetModuleId,
                branchCount: api.getState().branches.length,
                destModuleId: api.getState().branches[0] ? api.getState().branches[0].destModuleId : "",
            };
        });
    }).toEqual({
        targetModuleId: "fixture_target",
        branchCount: 1,
        destModuleId: "fixture_store",
    });
    await expect(page.locator(".module-card.is-target .module-header")).toContainText("Fixture Target");
});

test("import reader error and abort keep state stable and show feedback", async ({ page }) => {
    async function simulateImportFailure(mode) {
        return page.evaluate((failureMode) => {
            const api = window.__FLOW_MAP_TEST_API__;
            const f = api.functions;
            const importInput = document.getElementById("import-file");
            const originalAlert = window.alert;
            const originalFileReader = window.FileReader;
            const alerts = [];
            const before = JSON.stringify(f.snapshotState());
            try {
                window.alert = (message) => {
                    alerts.push(String(message));
                };
                window.FileReader = function MockFileReader() {
                    this.result = "";
                    this.onload = null;
                    this.onerror = null;
                    this.onabort = null;
                    this.error = null;
                };
                window.FileReader.prototype.readAsText = function () {
                    if (failureMode === "error") {
                        this.error = { message: "Synthetic read failure" };
                        if (typeof this.onerror === "function") this.onerror();
                        return;
                    }
                    if (failureMode === "abort") {
                        if (typeof this.onabort === "function") this.onabort();
                    }
                };
                Object.defineProperty(importInput, "files", {
                    configurable: true,
                    value: [{ name: "broken.json" }],
                });
                importInput.dispatchEvent(new Event("change", { bubbles: true }));
                const after = JSON.stringify(f.snapshotState());
                return {
                    before,
                    after,
                    alerts,
                    hydrating: document.body.getAttribute("data-import-hydrating"),
                    ariaBusy: document.getElementById("diagram").getAttribute("aria-busy"),
                    inputValue: importInput.value,
                };
            } finally {
                window.alert = originalAlert;
                window.FileReader = originalFileReader;
            }
        }, mode);
    }

    const readError = await simulateImportFailure("error");
    expect(readError.before).toBe(readError.after);
    expect(readError.alerts).toHaveLength(1);
    expect(readError.alerts[0]).toContain("Synthetic read failure");
    expect(readError.hydrating).toBe("false");
    expect(readError.ariaBusy).toBe("false");
    expect(readError.inputValue).toBe("");

    const aborted = await simulateImportFailure("abort");
    expect(aborted.before).toBe(aborted.after);
    expect(aborted.alerts).toHaveLength(1);
    expect(aborted.alerts[0]).toContain("Import canceled before the file could be read.");
    expect(aborted.hydrating).toBe("false");
    expect(aborted.ariaBusy).toBe("false");
    expect(aborted.inputValue).toBe("");
});

test("oversized import files are rejected with feedback and UI remains interactive", async ({ page }) => {
    const result = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const importInput = document.getElementById("import-file");
        const originalAlert = window.alert;
        const originalFileReader = window.FileReader;
        var alerts = [];
        function MockFileReader() {
            this.readAsTextCalls = 0;
        }
        MockFileReader.prototype.readAsText = function () {
            this.readAsTextCalls += 1;
        };
        var beforeSnapshot = JSON.stringify(api.functions.snapshotState());
        var readerCreated = false;
        try {
            window.alert = function (message) {
                alerts.push(String(message || ""));
            };
            window.FileReader = function WrappedFileReader() {
                readerCreated = true;
                return new MockFileReader();
            };
            Object.defineProperty(importInput, "files", {
                configurable: true,
                value: [{
                    name: "oversized-import.json",
                    size: 13 * 1024 * 1024,
                }],
            });
            importInput.dispatchEvent(new Event("change", { bubbles: true }));
            var statusEl = document.getElementById("app-status");
            return {
                beforeSnapshot: beforeSnapshot,
                afterSnapshot: JSON.stringify(api.functions.snapshotState()),
                readerCreated: readerCreated,
                alerts: alerts,
                hydrating: document.body.getAttribute("data-import-hydrating"),
                busy: document.getElementById("diagram").getAttribute("aria-busy"),
                statusVisible: !!statusEl && !statusEl.hidden,
                statusText: statusEl ? statusEl.textContent : "",
            };
        } finally {
            window.alert = originalAlert;
            window.FileReader = originalFileReader;
        }
    });
    expect(result.beforeSnapshot).toBe(result.afterSnapshot);
    expect(result.readerCreated).toBeTruthy();
    expect(result.alerts.length).toBe(1);
    expect(result.alerts[0]).toContain("Failed to import JSON");
    expect(result.alerts[0]).toContain("exceeds");
    expect(result.hydrating).toBe("false");
    expect(result.busy).toBe("false");
    expect(result.statusVisible).toBeTruthy();
    expect(result.statusText).toContain("Import failed");

    const afterMenu = await page.evaluate(() => {
        const statusEl = document.getElementById("app-status");
        return {
            hydrating: document.body.getAttribute("data-import-hydrating"),
            busy: document.getElementById("diagram").getAttribute("aria-busy"),
            hasStatus: !!statusEl,
        };
    });
    expect(afterMenu.hydrating).toBe("false");
    expect(afterMenu.busy).toBe("false");
    expect(afterMenu.hasStatus).toBeTruthy();

    await page.locator("#menu-view").click();
    await expect(page.locator(".context-menu")).toBeVisible();
    await page.keyboard.press("Escape");
});

test("import exactly at max file size succeeds without failure feedback", async ({ page }) => {
    const exactLimitPayload = buildSizedImportSnapshotJson(MAX_IMPORT_FILE_BYTES);
    await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        api.resetState("payments");
        api.functions.render();
    });
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().targetModuleId);
    }).toBe("payments");

    const dialogs = [];
    const dialogHandler = async (dialog) => {
        dialogs.push(dialog.message());
        await dialog.dismiss();
    };
    page.on("dialog", dialogHandler);
    try {
        await page.locator("#import-file").setInputFiles({
            name: "exact-max-import.json",
            mimeType: "application/json",
            buffer: Buffer.from(exactLimitPayload, "utf8"),
        });
        await expect.poll(async () => {
            return page.evaluate(() => {
                const api = window.__FLOW_MAP_TEST_API__;
                const statusEl = document.getElementById("app-status");
                const diagram = document.getElementById("diagram");
                return {
                    targetModuleId: api.getState().targetModuleId,
                    branchCount: api.getState().branches.length,
                    hydrating: document.body.getAttribute("data-import-hydrating"),
                    busy: diagram ? diagram.getAttribute("aria-busy") : null,
                    statusVisible: !!statusEl && !statusEl.hidden,
                    statusText: statusEl ? statusEl.textContent : "",
                };
            });
        }, { timeout: 10000 }).toEqual({
            targetModuleId: "orders",
            branchCount: 0,
            hydrating: "false",
            busy: "false",
            statusVisible: false,
            statusText: "",
        });
        expect(dialogs).toEqual([]);
    } finally {
        page.off("dialog", dialogHandler);
    }
});

test("import one byte over max file size is rejected and leaves state unchanged", async ({ page }) => {
    const before = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        return {
            snapshot: JSON.stringify(api.functions.snapshotState()),
            targetModuleId: api.getState().targetModuleId,
        };
    });

    const dialogs = [];
    const dialogHandler = async (dialog) => {
        dialogs.push(dialog.message());
        await dialog.accept();
    };
    page.on("dialog", dialogHandler);
    try {
        await page.evaluate((maxBytes) => {
            const importInput = document.getElementById("import-file");
            Object.defineProperty(importInput, "files", {
                configurable: true,
                value: [{
                    name: "over-max-import.json",
                    size: maxBytes + 1,
                }],
            });
            importInput.dispatchEvent(new Event("change", { bubbles: true }));
        }, MAX_IMPORT_FILE_BYTES);
    } finally {
        page.off("dialog", dialogHandler);
    }
    expect(dialogs).toHaveLength(1);
    expect(dialogs[0]).toContain("Failed to import JSON");
    expect(dialogs[0]).toContain("exceeds");

    const after = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const statusEl = document.getElementById("app-status");
        const diagram = document.getElementById("diagram");
        return {
            snapshot: JSON.stringify(api.functions.snapshotState()),
            targetModuleId: api.getState().targetModuleId,
            hydrating: document.body.getAttribute("data-import-hydrating"),
            busy: diagram ? diagram.getAttribute("aria-busy") : null,
            statusVisible: !!statusEl && !statusEl.hidden,
            statusText: statusEl ? statusEl.textContent : "",
        };
    });
    expect(after.snapshot).toBe(before.snapshot);
    expect(after.targetModuleId).toBe(before.targetModuleId);
    expect(after.hydrating).toBe("false");
    expect(after.busy).toBe("false");
    expect(after.statusVisible).toBeTruthy();
    expect(after.statusText).toContain("Import failed");
    expect(after.statusText).toContain("exceeds");
});

test("huge malformed import payload reports parse failure and recovers promptly", async ({ page }) => {
    const malformedPieces = [];
    for (let i = 0; i < 160000; i += 1) {
        malformedPieces.push('"x":');
    }
    const malformedText = "{" + malformedPieces.join("") + "}";
    const before = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        return JSON.stringify(api.functions.snapshotState());
    });

    const startedAt = Date.now();
    const dialogPromise = page.waitForEvent("dialog");
    await page.locator("#import-file").setInputFiles({
        name: "huge-malformed.json",
        mimeType: "application/json",
        buffer: Buffer.from(malformedText, "utf8"),
    });
    const dialog = await dialogPromise;
    const elapsedMs = Date.now() - startedAt;
    expect(dialog.message()).toContain("Failed to import JSON");
    await dialog.accept();

    const after = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const statusEl = document.getElementById("app-status");
        return {
            snapshot: JSON.stringify(api.functions.snapshotState()),
            hydrating: document.body.getAttribute("data-import-hydrating"),
            busy: document.getElementById("diagram").getAttribute("aria-busy"),
            statusVisible: !!statusEl && !statusEl.hidden,
            statusText: statusEl ? statusEl.textContent : "",
        };
    });
    expect(after.snapshot).toBe(before);
    expect(after.hydrating).toBe("false");
    expect(after.busy).toBe("false");
    expect(after.statusVisible).toBeTruthy();
    expect(after.statusText).toContain("Import failed");
    expect(elapsedMs).toBeLessThan(2500);

    await page.locator("#menu-file").click();
    await expect(page.locator(".context-menu")).toBeVisible();
    await page.keyboard.press("Escape");
});

test("import/export round-trip restores state and handles malformed and large JSON uploads", async ({ page }) => {
    function canonicalSnapshotShape(snapshot) {
        return {
            targetModuleId: snapshot.targetModuleId,
            nextBranchId: snapshot.nextBranchId,
            branches: (snapshot.branches || []).map((branch) => ({
                id: branch.id,
                parentBranchId: branch.parentBranchId == null ? null : branch.parentBranchId,
                side: branch.side,
                fromSubmoduleId: branch.fromSubmoduleId,
                flowIds: (branch.flowIds || []).slice(),
                destModuleId: branch.destModuleId,
                sortKey: branch.sortKey,
                mergedIntoBranchId: branch.mergedIntoBranchId == null ? null : branch.mergedIntoBranchId,
            })),
            columnState: snapshot.columnState,
            messageSortKeys: snapshot.messageSortKeys,
        };
    }

    await openSubmitSubmodule(page);
    await page.locator('.flow-pill[data-node-key="T"][data-side="out"]', {
        hasText: "OrderSubmitted",
    }).click();
    await page.locator('.flow-pill[data-node-key="T"][data-side="out"]', {
        hasText: "storeAvailabilitySnapshot()",
    }).click();

    const baseline = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        return {
            snapshot: f.snapshotState(),
            branchCount: api.getState().branches.length,
            moduleCards: document.querySelectorAll(".module-card").length,
        };
    });
    expect(baseline.branchCount).toBeGreaterThanOrEqual(2);
    expect(baseline.moduleCards).toBeGreaterThanOrEqual(3);

    await page.locator("#menu-file").click();
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.locator(".context-menu-item", { hasText: "Export JSON" }).click(),
    ]);
    const exportedText = await readDownloadAsText(download);
    const exportedJson = JSON.parse(exportedText);
    expect(exportedJson.targetModuleId).toBe("orders");
    expect(Array.isArray(exportedJson.branches)).toBeTruthy();
    expect(exportedJson.branches.length).toBe(baseline.branchCount);

    await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        api.resetState("orders");
        api.functions.render();
    });
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().branches.length);
    }).toBe(0);

    await page.locator("#import-file").setInputFiles({
        name: "roundtrip-export.json",
        mimeType: "application/json",
        buffer: Buffer.from(exportedText, "utf8"),
    });

    await expect.poll(async () => {
        return page.evaluate(() => {
            const api = window.__FLOW_MAP_TEST_API__;
            return {
                branchCount: api.getState().branches.length,
                moduleCards: document.querySelectorAll(".module-card").length,
            };
        });
    }).toEqual({
        branchCount: baseline.branchCount,
        moduleCards: baseline.moduleCards,
    });
    const importedSnapshot = await page.evaluate(() => {
        return window.__FLOW_MAP_TEST_API__.functions.snapshotState();
    });
    expect(canonicalSnapshotShape(importedSnapshot)).toEqual(canonicalSnapshotShape(baseline.snapshot));

    const malformedBefore = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        return JSON.stringify(api.functions.snapshotState());
    });
    const malformedDialog = page.waitForEvent("dialog");
    await page.locator("#import-file").setInputFiles({
        name: "malformed.json",
        mimeType: "application/json",
        buffer: Buffer.from('{"targetModuleId":"orders",', "utf8"),
    });
    const dialog = await malformedDialog;
    expect(dialog.message()).toContain("Failed to import JSON");
    await dialog.accept();
    await expect.poll(async () => {
        return page.evaluate(() => JSON.stringify(window.__FLOW_MAP_TEST_API__.functions.snapshotState()));
    }).toBe(malformedBefore);

    const largePayload = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: 160 }), {
            targetModuleId: "stress_target",
            preserveDetailFilter: true,
        });
        const groups = f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out");
        const branchCount = 120;
        const branches = groups.slice(0, branchCount).map((group, index) => {
            const flow = f.getFlow(group.flowIds[0]);
            return {
                id: index + 1,
                parentBranchId: null,
                side: "out",
                fromSubmoduleId: "orchestrate",
                flowIds: group.flowIds.slice(),
                destModuleId: flow ? flow.to.module : "",
                sortKey: index + 1,
            };
        });
        return {
            branchCount,
            text: JSON.stringify({
                targetModuleId: "stress_target",
                branches,
                nextBranchId: branchCount + 1,
                columnState: {
                    T: {
                        expanded: true,
                        openSubmoduleIds: { orchestrate: true },
                        hiddenSubmoduleIds: {},
                        submoduleSortKeys: {},
                    },
                },
                messageSortKeys: {},
            }),
        };
    });

    await page.locator("#import-file").setInputFiles({
        name: "large-roundtrip.json",
        mimeType: "application/json",
        buffer: Buffer.from(largePayload.text, "utf8"),
    });

    await expect.poll(async () => {
        return page.evaluate(() => {
            const api = window.__FLOW_MAP_TEST_API__;
            return api.getState().branches.length;
        });
    }).toBe(largePayload.branchCount);
    await expect.poll(async () => {
        return page.evaluate(() => {
            const layout = window.__FLOW_MAP_TEST_API__.functions.buildLayout();
            return Object.keys(layout.nodes).length;
        });
    }).toBe(largePayload.branchCount + 1);
    const largeState = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const layout = api.functions.buildLayout();
        return {
            targetModuleId: api.getState().targetModuleId,
            totalNodes: Object.keys(layout.nodes).length,
            totalGridCols: layout.totalGridCols,
        };
    });
    expect(largeState.targetModuleId).toBe("stress_target");
    expect(largeState.totalNodes).toBe(largePayload.branchCount + 1);
    expect(largeState.totalGridCols).toBeGreaterThanOrEqual(3);
});

test("realistic large import/export round-trip stays responsive and stable across reload", async ({ page }) => {
    function canonicalSnapshotShape(snapshot) {
        const columnState = snapshot && snapshot.columnState ? snapshot.columnState : {};
        const normalizedColumnState = Object.keys(columnState).sort().reduce((acc, key) => {
            const value = columnState[key] || {};
            acc[key] = {
                expanded: !!value.expanded,
                openSubmoduleIds: Object.keys(value.openSubmoduleIds || {}).sort(),
                hiddenSubmoduleIds: Object.keys(value.hiddenSubmoduleIds || {}).sort(),
                submoduleSortKeys: Object.keys(value.submoduleSortKeys || {}).sort().map((submoduleId) => {
                    return [submoduleId, Number(value.submoduleSortKeys[submoduleId])];
                }),
            };
            return acc;
        }, {});
        const messageSortKeys = snapshot && snapshot.messageSortKeys ? snapshot.messageSortKeys : {};
        return {
            targetModuleId: snapshot.targetModuleId,
            nextBranchId: snapshot.nextBranchId,
            branches: (snapshot.branches || []).map((branch) => ({
                id: branch.id,
                parentBranchId: branch.parentBranchId == null ? null : branch.parentBranchId,
                side: branch.side,
                fromSubmoduleId: branch.fromSubmoduleId,
                flowIds: (branch.flowIds || []).slice(),
                destModuleId: branch.destModuleId,
                sortKey: branch.sortKey,
                mergedIntoBranchId: branch.mergedIntoBranchId == null ? null : branch.mergedIntoBranchId,
            })).sort((a, b) => a.id - b.id),
            columnState: normalizedColumnState,
            messageSortKeys: Object.keys(messageSortKeys).sort().map((key) => [key, Number(messageSortKeys[key])]),
        };
    }

    const prepared = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const data = window.TEST_MAP_DATA_FIXTURES.realisticLargeGraphStress();
        api.setData(data, { targetModuleId: "stress_target" });
        f.getColState("T", true).openSubmoduleIds.orchestrate = true;
        const groups = f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out");
        const branchCount = Math.min(220, groups.length);
        for (let i = 0; i < branchCount; i += 1) {
            f.createBranch("T", "out", "orchestrate", groups[i].flowIds);
        }
        const branchIds = api.getState().branches.slice(0, 6).map((branch) => branch.id);
        branchIds.forEach((branchId) => {
            f.getColState("B" + branchId, false).openSubmoduleIds.work = true;
        });
        f.render();
        return {
            rootGroupCount: groups.length,
            branchCount: api.getState().branches.length,
        };
    });
    expect(prepared.rootGroupCount).toBeGreaterThanOrEqual(300);
    expect(prepared.branchCount).toBeGreaterThanOrEqual(200);

    await page.locator("#menu-file").click();
    const [firstDownload] = await Promise.all([
        page.waitForEvent("download"),
        page.locator(".context-menu-item", { hasText: "Export JSON" }).click(),
    ]);
    const firstExportText = await readDownloadAsText(firstDownload);
    const firstExport = JSON.parse(firstExportText);
    expect(firstExport.targetModuleId).toBe("stress_target");
    expect(Array.isArray(firstExport.branches)).toBeTruthy();
    expect(firstExport.branches.length).toBe(prepared.branchCount);

    await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        api.setData(window.TEST_MAP_DATA_FIXTURES.realisticLargeGraphStress(), { targetModuleId: "stress_target" });
        api.resetState("stress_target");
        api.functions.render();
    });
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().branches.length);
    }).toBe(0);

    await page.locator("#import-file").setInputFiles({
        name: "realistic-large-export.json",
        mimeType: "application/json",
        buffer: Buffer.from(firstExportText, "utf8"),
    });

    await expect.poll(async () => {
        return page.evaluate(() => {
            const api = window.__FLOW_MAP_TEST_API__;
            return {
                targetModuleId: api.getState().targetModuleId,
                branches: api.getState().branches.length,
            };
        });
    }, { timeout: 10000 }).toEqual({
        targetModuleId: "stress_target",
        branches: prepared.branchCount,
    });
    await expect.poll(async () => {
        return page.evaluate(() => {
            const layout = window.__FLOW_MAP_TEST_API__.functions.buildLayout();
            return Object.keys(layout.nodes).length;
        });
    }, { timeout: 10000 }).toBe(prepared.branchCount + 1);

    const importInteractionLatency = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const toggleStart = performance.now();
        f.toggleModuleExpansion("T", true);
        f.toggleModuleExpansion("T", true);
        const toggleMs = performance.now() - toggleStart;
        const filterStart = performance.now();
        api.commands.detailFilter(["call", "read"]);
        api.commands.detailFilter(["event", "call", "read", "write"]);
        const filterMs = performance.now() - filterStart;
        return {
            toggleMs,
            filterMs,
        };
    });
    expect(importInteractionLatency.toggleMs).toBeLessThan(520);
    expect(importInteractionLatency.filterMs).toBeLessThan(520);

    await page.evaluate(() => {
        const diagram = document.getElementById("diagram");
        if (!diagram) return;
        diagram.scrollTop = 0;
        diagram.dispatchEvent(new Event("scroll", { bubbles: true }));
    });
    await expect.poll(async () => {
        return page.evaluate(() => {
            return document.querySelectorAll('.flow-pill[data-flow-picked="0"]').length;
        });
    }, { timeout: 10000 }).toBeGreaterThan(0);
    const unpickedRootPill = page.locator('.flow-pill[data-flow-picked="0"]').first();
    await expect(unpickedRootPill).toBeVisible();
    const toggledFlowIds = (await unpickedRootPill.getAttribute("data-flow-ids")) || "";
    const toggledNodeKey = (await unpickedRootPill.getAttribute("data-node-key")) || "";
    const toggledSide = (await unpickedRootPill.getAttribute("data-side")) || "";
    const toggledFromSub = (await unpickedRootPill.getAttribute("data-from-sub")) || "";
    expect(toggledFlowIds).not.toBe("");
    expect(toggledNodeKey).not.toBe("");
    expect(toggledSide).not.toBe("");
    expect(toggledFromSub).not.toBe("");
    const branchesBeforePillToggle = await page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().branches.length);
    await unpickedRootPill.click();
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().branches.length);
    }).toBeGreaterThan(branchesBeforePillToggle);
    const branchesAfterPillToggle = await page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().branches.length);
    await page.evaluate((payload) => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        f.togglePick(payload.nodeKey, payload.side, payload.fromSub, payload.flowIds);
    }, {
        nodeKey: toggledNodeKey,
        side: toggledSide,
        fromSub: toggledFromSub,
        flowIds: toggledFlowIds.split(",").filter(Boolean),
    });
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().branches.length);
    }).toBeGreaterThanOrEqual(branchesBeforePillToggle);

    const scrollAfterImport = await page.evaluate(() => {
        const diagram = document.getElementById("diagram");
        if (!diagram) return null;
        const beforeTop = diagram.scrollTop;
        const maxTop = Math.max(0, diagram.scrollHeight - diagram.clientHeight);
        const targetTop = Math.max(0, Math.min(maxTop, beforeTop + 120));
        diagram.scrollTop = targetTop;
        diagram.dispatchEvent(new Event("scroll", { bubbles: true }));
        return {
            beforeTop,
            afterTop: diagram.scrollTop,
            maxTop,
        };
    });
    expect(scrollAfterImport).not.toBeNull();
    expect(scrollAfterImport.maxTop).toBeGreaterThan(20);
    expect(scrollAfterImport.afterTop).toBeGreaterThan(scrollAfterImport.beforeTop + 8);

    await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        api.commands.detailFilter(["call", "write"]);
    });
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.functions.currentDetailFilter());
    }).toEqual(["call", "write"]);
    await expect.poll(async () => page.locator("#detail-filter-trigger").innerText()).toBe("Calls, Writes");
    await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        api.commands.detailFilter(["call", "read", "write"]);
    });
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.functions.currentDetailFilter());
    }).toEqual(["call", "read", "write"]);

    const snapshotBeforeReload = await page.evaluate(() => {
        return window.__FLOW_MAP_TEST_API__.functions.snapshotState();
    });

    await page.locator("#menu-file").click();
    const [secondDownload] = await Promise.all([
        page.waitForEvent("download"),
        page.locator(".context-menu-item", { hasText: "Export JSON" }).click(),
    ]);
    const secondExportText = await readDownloadAsText(secondDownload);
    const secondExport = JSON.parse(secondExportText);
    expect(canonicalSnapshotShape(secondExport)).toEqual(canonicalSnapshotShape(snapshotBeforeReload));

    await page.reload();
    await page.waitForFunction(() => !!window.__FLOW_MAP_TEST_API__);
    await page.evaluate(() => {
        window.__FLOW_MAP_TEST_API__.setData(window.TEST_MAP_DATA_FIXTURES.realisticLargeGraphStress(), {
            targetModuleId: "stress_target",
        });
    });
    await page.locator("#import-file").setInputFiles({
        name: "realistic-large-roundtrip.json",
        mimeType: "application/json",
        buffer: Buffer.from(secondExportText, "utf8"),
    });
    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().branches.length);
    }, { timeout: 10000 }).toBeGreaterThanOrEqual(prepared.branchCount);
    const snapshotAfterReloadImport = await page.evaluate(() => {
        return window.__FLOW_MAP_TEST_API__.functions.snapshotState();
    });
    expect(snapshotAfterReloadImport.targetModuleId).toBe(snapshotBeforeReload.targetModuleId);
    expect((snapshotAfterReloadImport.branches || []).length).toBeGreaterThanOrEqual(prepared.branchCount);
    expect(Object.keys(snapshotAfterReloadImport.columnState || {}).length).toBeGreaterThan(0);
});

test("large snapshot import enforces hydration lock and recovers scrolling, rendering, and interactions", async ({ page }) => {
    const payload = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: 960 }), {
            targetModuleId: "stress_target",
            preserveDetailFilter: true,
        });
        const groups = f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out");
        const branchCount = 900;
        const branches = groups.slice(0, branchCount).map((group, index) => {
            const flow = f.getFlow(group.flowIds[0]);
            return {
                id: index + 1,
                parentBranchId: null,
                side: "out",
                fromSubmoduleId: "orchestrate",
                flowIds: group.flowIds.slice(),
                destModuleId: flow ? flow.to.module : "",
                sortKey: index + 1,
            };
        });
        return {
            branchCount,
            text: JSON.stringify({
                targetModuleId: "stress_target",
                branches,
                nextBranchId: branchCount + 1,
                columnState: {
                    T: {
                        expanded: true,
                        openSubmoduleIds: { orchestrate: true },
                        hiddenSubmoduleIds: {},
                        submoduleSortKeys: {},
                    },
                },
                messageSortKeys: {},
            }),
        };
    });

    await page.locator("#import-file").setInputFiles({
        name: "huge-import.json",
        mimeType: "application/json",
        buffer: Buffer.from(payload.text, "utf8"),
    });

    await expect.poll(async () => {
        return page.evaluate(() => {
            const api = window.__FLOW_MAP_TEST_API__;
            const diagram = document.getElementById("diagram");
            return {
                hydrating: document.body.getAttribute("data-import-hydrating"),
                busy: diagram ? diagram.getAttribute("aria-busy") : null,
                pointerEvents: diagram ? window.getComputedStyle(diagram).pointerEvents : "",
                branches: api.getState().branches.length,
            };
        });
    }, { timeout: 3000 }).toEqual(expect.objectContaining({
        hydrating: "true",
        busy: "true",
        pointerEvents: "none",
    }));
    const partialBranchCount = await page.evaluate(() => {
        return window.__FLOW_MAP_TEST_API__.getState().branches.length;
    });
    expect(partialBranchCount).toBeGreaterThan(0);
    expect(partialBranchCount).toBeLessThan(payload.branchCount);

    await expect.poll(async () => {
        return page.evaluate(() => document.body.getAttribute("data-import-hydrating"));
    }, { timeout: 10000 }).toBe("false");

    const unlockedState = await page.evaluate(() => {
        const diagram = document.getElementById("diagram");
        return {
            hydrating: document.body.getAttribute("data-import-hydrating"),
            busy: diagram ? diagram.getAttribute("aria-busy") : null,
            pointerEvents: diagram ? window.getComputedStyle(diagram).pointerEvents : "",
        };
    });
    expect(unlockedState.hydrating).toBe("false");
    expect(unlockedState.busy).toBe("false");
    expect(unlockedState.pointerEvents).not.toBe("none");

    await expect.poll(async () => {
        return page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().branches.length);
    }, { timeout: 10000 }).toBe(payload.branchCount);

    const layoutState = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const layout = api.functions.buildLayout();
        return {
            nodeCount: Object.keys(layout.nodes).length,
            totalGridCols: layout.totalGridCols,
        };
    });
    expect(layoutState.nodeCount).toBe(payload.branchCount + 1);
    expect(layoutState.totalGridCols).toBeGreaterThanOrEqual(3);

    const scrollState = await page.evaluate(() => {
        const diagram = document.getElementById("diagram");
        if (!diagram) return null;
        const beforeTop = diagram.scrollTop;
        const targetTop = Math.max(0, Math.floor((diagram.scrollHeight - diagram.clientHeight) * 0.5));
        diagram.scrollTop = targetTop;
        diagram.dispatchEvent(new Event("scroll", { bubbles: true }));
        return {
            beforeTop,
            afterTop: diagram.scrollTop,
            maxTop: Math.max(0, diagram.scrollHeight - diagram.clientHeight),
        };
    });
    expect(scrollState).not.toBeNull();
    expect(scrollState.maxTop).toBeGreaterThan(0);
    expect(Math.abs(scrollState.afterTop - scrollState.beforeTop)).toBeGreaterThan(4);

    await page.locator("#menu-view").click();
    await expect(page.locator(".context-menu")).toBeVisible();
    await page.keyboard.press("Escape");

    await page.locator("#menu-view").click();
    await expect(page.locator(".context-menu")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".context-menu")).toHaveCount(0);

    page.once("dialog", (dialog) => dialog.accept());
    await page.locator("#menu-view").click();
    await page.locator(".context-menu-item", { hasText: "Layout: Sidebar" }).click();
    await expect(page.locator("body")).toHaveAttribute("data-layout-mode", "sidebar");
    await page.locator("#sidebar-menu-view").click();
    await page.locator(".context-menu-item", { hasText: "Layout: Top Panel" }).click();
    await expect(page.locator("body")).toHaveAttribute("data-layout-mode", "top");
});

test("starting a new import while hydration is active cancels stale hydration and applies latest snapshot", async ({ page }) => {
    const payloads = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: 960 }), {
            targetModuleId: "stress_target",
            preserveDetailFilter: true,
        });
        const groups = f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out");

        function buildSnapshot(branchCount, offset) {
            const branches = groups.slice(offset, offset + branchCount).map((group, index) => {
                const flow = f.getFlow(group.flowIds[0]);
                return {
                    id: index + 1,
                    parentBranchId: null,
                    side: "out",
                    fromSubmoduleId: "orchestrate",
                    flowIds: group.flowIds.slice(),
                    destModuleId: flow ? flow.to.module : "",
                    sortKey: index + 1,
                };
            });
            return JSON.stringify({
                targetModuleId: "stress_target",
                branches,
                nextBranchId: branches.length + 1,
                columnState: {
                    T: {
                        expanded: true,
                        openSubmoduleIds: { orchestrate: true },
                        hiddenSubmoduleIds: {},
                        submoduleSortKeys: {},
                    },
                },
                messageSortKeys: {},
            });
        }

        return {
            first: buildSnapshot(900, 0),
            second: buildSnapshot(120, 120),
            secondBranchCount: 120,
            expectedSecondFirstModule: "stress_mod_121",
            firstOnlyModule: "stress_mod_1",
        };
    });

    await page.locator("#import-file").setInputFiles({
        name: "first-hydrating-import.json",
        mimeType: "application/json",
        buffer: Buffer.from(payloads.first, "utf8"),
    });

    await expect.poll(async () => {
        return page.evaluate(() => document.body.getAttribute("data-import-hydrating"));
    }, { timeout: 3000 }).toBe("true");

    await page.locator("#import-file").setInputFiles({
        name: "second-hydrating-import.json",
        mimeType: "application/json",
        buffer: Buffer.from(payloads.second, "utf8"),
    });

    await expect.poll(async () => {
        return page.evaluate(() => {
            const api = window.__FLOW_MAP_TEST_API__;
            const branchModules = api.getState().branches.map((branch) => String(branch.destModuleId || ""));
            return {
                hydrating: document.body.getAttribute("data-import-hydrating"),
                branches: api.getState().branches.length,
                hasFirstOnlyModule: branchModules.indexOf("stress_mod_1") !== -1,
                hasExpectedSecondModule: branchModules.indexOf("stress_mod_121") !== -1,
            };
        });
    }, { timeout: 10000 }).toEqual({
        hydrating: "false",
        branches: payloads.secondBranchCount,
        hasFirstOnlyModule: false,
        hasExpectedSecondModule: true,
    });

    await page.locator("#menu-view").click();
    await expect(page.locator(".context-menu")).toBeVisible();
    await page.keyboard.press("Escape");
});

test("rapid back-to-back imports during hydration keep only the latest snapshot", async ({ page }) => {
    const payloads = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: 960 }), {
            targetModuleId: "stress_target",
            preserveDetailFilter: true,
        });
        const groups = f.groupFlows(f.flowsForSubmodule("stress_target", "orchestrate", "out"), "out");

        function buildSnapshot(branchCount, offset) {
            const branches = groups.slice(offset, offset + branchCount).map((group, index) => {
                const flow = f.getFlow(group.flowIds[0]);
                return {
                    id: index + 1,
                    parentBranchId: null,
                    side: "out",
                    fromSubmoduleId: "orchestrate",
                    flowIds: group.flowIds.slice(),
                    destModuleId: flow ? flow.to.module : "",
                    sortKey: index + 1,
                };
            });
            return {
                text: JSON.stringify({
                    targetModuleId: "stress_target",
                    branches,
                    nextBranchId: branches.length + 1,
                    columnState: {
                        T: {
                            expanded: true,
                            openSubmoduleIds: { orchestrate: true },
                            hiddenSubmoduleIds: {},
                            submoduleSortKeys: {},
                        },
                    },
                    messageSortKeys: {},
                }),
                branchCount: branches.length,
                firstDestModuleId: branches.length ? String(branches[0].destModuleId || "") : "",
            };
        }

        return {
            first: buildSnapshot(900, 0),
            second: buildSnapshot(260, 260),
            third: buildSnapshot(75, 640),
        };
    });

    const dialogs = [];
    const dialogHandler = async (dialog) => {
        dialogs.push(dialog.message());
        await dialog.dismiss();
    };
    page.on("dialog", dialogHandler);
    try {
        await page.locator("#import-file").setInputFiles({
            name: "rapid-import-1.json",
            mimeType: "application/json",
            buffer: Buffer.from(payloads.first.text, "utf8"),
        });
        await expect.poll(async () => {
            return page.evaluate(() => document.body.getAttribute("data-import-hydrating"));
        }, { timeout: 3000 }).toBe("true");

        await page.locator("#import-file").setInputFiles({
            name: "rapid-import-2.json",
            mimeType: "application/json",
            buffer: Buffer.from(payloads.second.text, "utf8"),
        });
        await page.locator("#import-file").setInputFiles({
            name: "rapid-import-3.json",
            mimeType: "application/json",
            buffer: Buffer.from(payloads.third.text, "utf8"),
        });

        await expect.poll(async () => {
            return page.evaluate((expected) => {
                const api = window.__FLOW_MAP_TEST_API__;
                const destModules = api.getState().branches.map((branch) => String(branch.destModuleId || ""));
                return {
                    hydrating: document.body.getAttribute("data-import-hydrating"),
                    branchCount: api.getState().branches.length,
                    hasSecondSignature: destModules.indexOf(expected.secondFirstDestModuleId) !== -1,
                    hasThirdSignature: destModules.indexOf(expected.thirdFirstDestModuleId) !== -1,
                };
            }, {
                secondFirstDestModuleId: payloads.second.firstDestModuleId,
                thirdFirstDestModuleId: payloads.third.firstDestModuleId,
            });
        }, { timeout: 10000 }).toEqual({
            hydrating: "false",
            branchCount: payloads.third.branchCount,
            hasSecondSignature: false,
            hasThirdSignature: true,
        });

        expect(dialogs).toEqual([]);
    } finally {
        page.off("dialog", dialogHandler);
    }
});

test("starting a new import while previous import read aborts does not show stale cancel failure", async ({ page }) => {
    const setup = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const statusEl = document.getElementById("app-status");
        if (statusEl) {
            statusEl.textContent = "";
            statusEl.hidden = true;
            statusEl.classList.remove("is-visible");
        }
        api.setData(window.TEST_MAP_DATA_FIXTURES.minimal(), { targetModuleId: "fixture_target" });
        return {
            initialTarget: api.getState().targetModuleId,
        };
    });
    expect(setup.initialTarget).toBe("fixture_target");

    const result = await page.evaluate(async () => {
        const api = window.__FLOW_MAP_TEST_API__;
        const importInput = document.getElementById("import-file");
        const statusEl = document.getElementById("app-status");
        const originalFileReader = window.FileReader;
        const originalAlert = window.alert;
        const alerts = [];
        const delayed = [];

        window.alert = (message) => {
            alerts.push(String(message || ""));
        };

        function waitMs(ms) {
            return new Promise((resolve) => setTimeout(resolve, ms));
        }

        try {
            function MockFileReader() {
                this.readyState = 0;
                this.result = "";
                this.error = null;
                this.onload = null;
                this.onerror = null;
                this.onabort = null;
                this._aborted = false;
                this._timer = null;
            }
            MockFileReader.prototype.readAsText = function (file) {
                this.readyState = 1;
                this._aborted = false;
                const payload = String(file && file.__mockText ? file.__mockText : "{}");
                this._timer = setTimeout(() => {
                    if (this._aborted) return;
                    this.readyState = 2;
                    this.result = payload;
                    if (typeof this.onload === "function") this.onload();
                }, 90);
            };
            MockFileReader.prototype.abort = function () {
                if (this.readyState !== 1) return;
                this._aborted = true;
                this.readyState = 2;
                if (this._timer) clearTimeout(this._timer);
                if (typeof this.onabort === "function") {
                    const onabort = this.onabort;
                    delayed.push(setTimeout(() => onabort(), 18));
                }
            };
            window.FileReader = MockFileReader;

            const firstPayload = {
                name: "slow-first.json",
                __mockText: JSON.stringify({
                    targetModuleId: "fixture_target",
                    branches: [
                        {
                            id: 1,
                            parentBranchId: null,
                            side: "out",
                            fromSubmoduleId: "start",
                            flowIds: ["fixture_f1"],
                            destModuleId: "fixture_store",
                            sortKey: 1,
                        },
                    ],
                    nextBranchId: 2,
                    columnState: {},
                    messageSortKeys: {},
                }),
            };
            const secondPayload = {
                name: "fast-second.json",
                __mockText: JSON.stringify({
                    targetModuleId: "fixture_target",
                    branches: [],
                    nextBranchId: 1,
                    columnState: {},
                    messageSortKeys: {},
                }),
            };

            Object.defineProperty(importInput, "files", { configurable: true, value: [firstPayload] });
            importInput.dispatchEvent(new Event("change", { bubbles: true }));
            await waitMs(5);

            Object.defineProperty(importInput, "files", { configurable: true, value: [secondPayload] });
            importInput.dispatchEvent(new Event("change", { bubbles: true }));

            await waitMs(220);

            return {
                alerts,
                statusText: statusEl ? statusEl.textContent : "",
                statusVisible: statusEl ? !statusEl.hidden : false,
                branchCount: api.getState().branches.length,
                targetModuleId: api.getState().targetModuleId,
            };
        } finally {
            delayed.forEach((timerId) => clearTimeout(timerId));
            window.FileReader = originalFileReader;
            window.alert = originalAlert;
        }
    });

    expect(result.targetModuleId).toBe("fixture_target");
    expect(result.branchCount).toBe(0);
    expect(result.alerts).toHaveLength(0);
    expect(result.statusText).not.toContain("Import failed");
    expect(result.statusVisible).toBeFalsy();
});

test("mixed endpoint-id snapshot imports keep branches and open-state across string and number forms", async ({ page }) => {
    const payloads = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        api.setData(window.TEST_MAP_DATA_FIXTURES.mixedEndpointIds(), { targetModuleId: "101" });

        function buildSnapshot(fromSubmoduleIdValue) {
            return JSON.stringify({
                targetModuleId: "101",
                branches: [
                    {
                        id: 1,
                        parentBranchId: null,
                        side: "out",
                        fromSubmoduleId: fromSubmoduleIdValue,
                        flowIds: ["mixed_f1"],
                        destModuleId: "202",
                        sortKey: 1,
                    },
                ],
                nextBranchId: 2,
                columnState: {
                    T: {
                        expanded: true,
                        openSubmoduleIds: { 1: true },
                        hiddenSubmoduleIds: {},
                        submoduleSortKeys: { 1: 0 },
                    },
                },
                messageSortKeys: {},
            });
        }

        return {
            asString: buildSnapshot("1"),
            asNumber: buildSnapshot(1),
        };
    });

    async function importAndReadState(name, text) {
        await page.locator("#import-file").setInputFiles({
            name,
            mimeType: "application/json",
            buffer: Buffer.from(text, "utf8"),
        });
        await expect.poll(async () => {
            return page.evaluate(() => {
                const api = window.__FLOW_MAP_TEST_API__;
                const statusEl = document.getElementById("app-status");
                const pickedPill = document.querySelector('.flow-pill[data-node-key="T"][data-side="out"][data-flow-ids="mixed_f1"][data-flow-picked="1"]');
                return {
                    hydrating: document.body.getAttribute("data-import-hydrating"),
                    branches: api.getState().branches.length,
                    fromSubmoduleId: api.getState().branches[0] ? api.getState().branches[0].fromSubmoduleId : null,
                    targetModuleId: api.getState().targetModuleId,
                    targetOpenKeys: Object.keys((api.getState().columnState.T || {}).openSubmoduleIds || {}).sort(),
                    hasPickedPill: !!pickedPill,
                    statusText: statusEl ? String(statusEl.textContent || "") : "",
                };
            });
        }, { timeout: 7000 }).toEqual(expect.objectContaining({
            hydrating: "false",
            branches: 1,
            fromSubmoduleId: 1,
            targetModuleId: 101,
            targetOpenKeys: ["1"],
            hasPickedPill: true,
        }));
    }

    await importAndReadState("mixed-endpoint-ids-string.json", payloads.asString);
    await importAndReadState("mixed-endpoint-ids-number.json", payloads.asNumber);
});

test("malformed imported fixture data is sanitized and still renders", async ({ page }) => {
    const malformedState = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        api.setData(window.TEST_MAP_DATA_FIXTURES.malformedImportData(), { targetModuleId: "fixture_source" });
        const module = f.getModule("fixture_broken_module");
        const partial = f.getModule("fixture_partial_module");
        const filteredFlowCount = api.data.flows.length;
        const sourceOutCount = f.flowsForSubmodule("fixture_source", "start", "out").length;
        f.getColState("T", true).openSubmoduleIds.start = true;
        f.render();
        const hasPill = !!f.findPillEl("T", "out", "start", ["fixture_valid"], null, f.buildLayout());
        return {
            filteredFlowCount,
            sourceOutCount,
            brokenSubmoduleCount: module ? module.submodules.length : -1,
            partialSubmoduleCount: partial ? partial.submodules.length : -1,
            hasPill,
        };
    });

    expect(malformedState.filteredFlowCount).toBe(1);
    expect(malformedState.sourceOutCount).toBe(1);
    expect(malformedState.brokenSubmoduleCount).toBe(0);
    expect(malformedState.partialSubmoduleCount).toBe(0);
    expect(malformedState.hasPill).toBeTruthy();
    await expect(page.locator('.flow-pill[data-node-key="T"][data-side="out"]')).toHaveCount(1);
});

test("flowsForSubmodule rejects unsupported direction input", async ({ page }) => {
    const invalidDirection = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        try {
            f.flowsForSubmodule("orders", "submit", "sideways");
            return { threw: false, message: "" };
        } catch (error) {
            return {
                threw: true,
                message: error && error.message ? String(error.message) : String(error),
            };
        }
    });

    expect(invalidDirection.threw).toBeTruthy();
    expect(invalidDirection.message).toContain('Invalid flow direction "sideways"');
    expect(invalidDirection.message).toContain('Expected "out" or "in"');
});

test("duplicate module/submodule/flow ids are deduped deterministically during import", async ({ page }) => {
    const dedupeState = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        api.setData(window.TEST_MAP_DATA_FIXTURES.duplicateIdNormalization(), { targetModuleId: "dup_target" });
        f.getColState("T", true).openSubmoduleIds.start = true;
        f.render();
        const grouped = f.groupFlows(f.flowsForSubmodule("dup_target", "start", "out"), "out");
        return {
            moduleCount: api.data.modules.length,
            targetName: f.getModule("dup_target").name,
            targetSubmoduleIds: f.getModule("dup_target").submodules.map((sub) => sub.id),
            flowCount: api.data.flows.length,
            flowType: f.getFlow("dup_flow") ? f.getFlow("dup_flow").type : "",
            hasGhostFlow: !!f.getFlow("dup_flow_ghost"),
            groupedCount: grouped.length,
            groupedFlowIds: grouped.map((entry) => entry.flowIds.join(",")).sort(),
            renderedPills: document.querySelectorAll('.flow-pill[data-node-key="T"][data-side="out"]').length,
        };
    });

    expect(dedupeState.moduleCount).toBe(2);
    expect(dedupeState.targetName).toBe("Fixture Target First");
    expect(dedupeState.targetSubmoduleIds).toEqual(["start", "audit"]);
    expect(dedupeState.flowCount).toBe(2);
    expect(dedupeState.flowType).toBe("loadFirst()");
    expect(dedupeState.hasGhostFlow).toBeFalsy();
    expect(dedupeState.groupedCount).toBe(1);
    expect(dedupeState.groupedFlowIds).toEqual(["dup_flow"]);
    expect(dedupeState.renderedPills).toBe(1);
});

test("custom detail filter option fixtures keep detail normalization and effective levels aligned", async ({ page }) => {
    const customOrder = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const data = window.TEST_MAP_DATA_FIXTURES.customDetailOrder();
        data.flows[2].detailLevel = "read";
        api.setData(data, { targetModuleId: "fixture_detail_source" });
        const sourceFlows = f.flowsForSubmodule("fixture_detail_source", "dispatch", "out");
        return {
            detailFilterOptions: api.data.detailFilterOptions.slice(),
            currentFilter: f.currentDetailFilter(),
            normalizeEvent: f.normalizeDetailLevel("event"),
            normalizeCall: f.normalizeDetailLevel("call"),
            normalizeRead: f.normalizeDetailLevel("read"),
            normalizeWrite: f.normalizeDetailLevel("write"),
            normalizeUnknown: f.normalizeDetailLevel("not-configured"),
            normalizedSelected: f.normalizeDetailFilterLevels(["read", "write", "read", "event"]),
            effectiveCall: f.effectiveDetailLevel(f.getFlow("detail_call")),
            effectiveWrite: f.effectiveDetailLevel(f.getFlow("detail_write")),
            effectiveOverride: f.effectiveDetailLevel(f.getFlow("detail_read_override")),
            groupedTypes: f.groupFlows(sourceFlows, "out").map((group) => group.type),
        };
    });

    expect(customOrder.detailFilterOptions).toEqual(["write", "event", "call", "read"]);
    expect(customOrder.currentFilter).toEqual(["write", "event", "call", "read"]);
    expect(customOrder.normalizeEvent).toBe("event");
    expect(customOrder.normalizeCall).toBe("call");
    expect(customOrder.normalizeRead).toBe("read");
    expect(customOrder.normalizeWrite).toBe("write");
    expect(customOrder.normalizeUnknown).toBe("write");
    expect(customOrder.normalizedSelected).toEqual(["write", "event", "read"]);
    expect(customOrder.effectiveCall).toBe("call");
    expect(customOrder.effectiveWrite).toBe("write");
    expect(customOrder.effectiveOverride).toBe("read");
    expect(customOrder.groupedTypes.sort()).toEqual(["readProjection()", "saveRecord()", "sendCall()"].sort());

    const missingLevels = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        api.setData(window.TEST_MAP_DATA_FIXTURES.customDetailMissingLevels(), { targetModuleId: "fixture_detail_source" });
        const sourceFlows = f.flowsForSubmodule("fixture_detail_source", "dispatch", "out");
        return {
            detailFilterOptions: api.data.detailFilterOptions.slice(),
            currentFilter: f.currentDetailFilter(),
            normalizeEvent: f.normalizeDetailLevel("event"),
            normalizeRead: f.normalizeDetailLevel("read"),
            normalizeCall: f.normalizeDetailLevel("call"),
            normalizeWrite: f.normalizeDetailLevel("write"),
            normalizeUnknown: f.normalizeDetailLevel("not-configured"),
            normalizedSelected: f.normalizeDetailFilterLevels(["write", "event", "call", "read", "write"]),
            effectiveCall: f.effectiveDetailLevel(f.getFlow("missing_call_type")),
            effectiveRead: f.effectiveDetailLevel(f.getFlow("missing_read_type")),
            effectiveWrite: f.effectiveDetailLevel(f.getFlow("missing_write_override")),
            callMatchesCurrentFilter: f.matchesDetailFilter(f.getFlow("missing_call_type")),
            groupedTypes: f.groupFlows(sourceFlows, "out").map((group) => group.type),
        };
    });

    expect(missingLevels.detailFilterOptions).toEqual(["read", "event"]);
    expect(missingLevels.currentFilter).toEqual(["read", "event"]);
    expect(missingLevels.normalizeEvent).toBe("event");
    expect(missingLevels.normalizeRead).toBe("read");
    expect(missingLevels.normalizeCall).toBe("read");
    expect(missingLevels.normalizeWrite).toBe("read");
    expect(missingLevels.normalizeUnknown).toBe("read");
    expect(missingLevels.normalizedSelected).toEqual(["read", "event"]);
    expect(missingLevels.effectiveCall).toBe("read");
    expect(missingLevels.effectiveRead).toBe("read");
    expect(missingLevels.effectiveWrite).toBe("read");
    expect(missingLevels.callMatchesCurrentFilter).toBeTruthy();
    expect(missingLevels.groupedTypes.sort()).toEqual(["readRecord()", "saveRecord()", "sendCall()"].sort());

    const nonLegacyOptions = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        api.setData(window.TEST_MAP_DATA_FIXTURES.customDetailNonLegacyOptions(), { targetModuleId: "fixture_detail_source" });
        const sourceFlows = f.flowsForSubmodule("fixture_detail_source", "dispatch", "out");
        return {
            detailFilterOptions: api.data.detailFilterOptions.slice(),
            currentFilter: f.currentDetailFilter(),
            normalizeEvent: f.normalizeDetailLevel("event"),
            normalizeCall: f.normalizeDetailLevel("call"),
            normalizeSignal: f.normalizeDetailLevel("signal"),
            normalizeWrite: f.normalizeDetailLevel("write"),
            normalizeUnknown: f.normalizeDetailLevel("not-configured"),
            normalizedSelected: f.normalizeDetailFilterLevels(["event", "call", "read", "write", "signal", "batch"]),
            effectiveCall: f.effectiveDetailLevel(f.getFlow("nonlegacy_call_type")),
            effectiveSignal: f.effectiveDetailLevel(f.getFlow("nonlegacy_signal_type")),
            effectiveWriteOverride: f.effectiveDetailLevel(f.getFlow("nonlegacy_write_override")),
            groupedTypes: f.groupFlows(sourceFlows, "out").map((group) => group.type),
        };
    });

    expect(nonLegacyOptions.detailFilterOptions).toEqual(["signal", "batch"]);
    expect(nonLegacyOptions.currentFilter).toEqual(["signal", "batch"]);
    expect(nonLegacyOptions.normalizeEvent).toBe("signal");
    expect(nonLegacyOptions.normalizeCall).toBe("signal");
    expect(nonLegacyOptions.normalizeSignal).toBe("signal");
    expect(nonLegacyOptions.normalizeWrite).toBe("signal");
    expect(nonLegacyOptions.normalizeUnknown).toBe("signal");
    expect(nonLegacyOptions.normalizedSelected).toEqual(["signal", "batch"]);
    expect(nonLegacyOptions.effectiveCall).toBe("signal");
    expect(nonLegacyOptions.effectiveSignal).toBe("signal");
    expect(nonLegacyOptions.effectiveWriteOverride).toBe("signal");
    expect(nonLegacyOptions.groupedTypes.sort()).toEqual(["emitSignal()", "saveRecord()", "sendCall()"].sort());
});

test("save as trims names and handles blank and duplicate names", async ({ page }) => {
    const saveAsBehavior = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const storageKey = api.constants.STORAGE_KEY;
        localStorage.removeItem(storageKey);

        const prompts = ["path-a", "   ", "  path-a  ", "  path-a  ", "  PATH-A  ", "  PATH-A  "];
        const confirmAnswers = [false, true, false, true];
        const alerts = [];
        const confirms = [];

        const originalPrompt = window.prompt;
        const originalConfirm = window.confirm;
        const originalAlert = window.alert;

        window.prompt = function () {
            return prompts.length ? prompts.shift() : null;
        };
        window.confirm = function (message) {
            confirms.push(String(message || ""));
            return confirmAnswers.length ? confirmAnswers.shift() : true;
        };
        window.alert = function (message) {
            alerts.push(String(message || ""));
        };

        try {
            const first = api.commands.savePathAs();
            const blank = api.commands.savePathAs();
            const duplicateCancelled = api.commands.savePathAs();
            const duplicateOverwritten = api.commands.savePathAs();
            const caseInsensitiveDuplicateCancelled = api.commands.savePathAs();
            const caseInsensitiveDuplicateOverwritten = api.commands.savePathAs();
            const stored = JSON.parse(localStorage.getItem(storageKey) || "{}");

            return {
                first,
                blank,
                duplicateCancelled,
                duplicateOverwritten,
                caseInsensitiveDuplicateCancelled,
                caseInsensitiveDuplicateOverwritten,
                storedKeys: Object.keys(stored).sort(),
                alerts,
                confirms,
                selectedName: api.functions.selectedSavedPathName(),
            };
        } finally {
            window.prompt = originalPrompt;
            window.confirm = originalConfirm;
            window.alert = originalAlert;
        }
    });

    expect(saveAsBehavior.first).toBeTruthy();
    expect(saveAsBehavior.blank).toBeFalsy();
    expect(saveAsBehavior.duplicateCancelled).toBeFalsy();
    expect(saveAsBehavior.duplicateOverwritten).toBeTruthy();
    expect(saveAsBehavior.caseInsensitiveDuplicateCancelled).toBeFalsy();
    expect(saveAsBehavior.caseInsensitiveDuplicateOverwritten).toBeTruthy();
    expect(saveAsBehavior.storedKeys).toEqual(["path-a"]);
    expect(saveAsBehavior.alerts).toEqual(["Saved path name cannot be empty."]);
    expect(saveAsBehavior.confirms.length).toBe(4);
    expect(saveAsBehavior.confirms.every((message) => message.includes('"path-a"'))).toBeTruthy();
    expect(saveAsBehavior.selectedName).toBe("path-a");
});

test("storage write failures keep save/delete/import/export responsive with non-blocking feedback", async ({ page }) => {
    const behavior = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const storageKey = api.constants.STORAGE_KEY;
        localStorage.removeItem(storageKey);

        const originalPrompt = window.prompt;
        const originalConfirm = window.confirm;
        const storageProto = Object.getPrototypeOf(localStorage);
        const originalSetItem = storageProto.setItem;
        const originalImportPath = api.commands.importPath;
        const originalDownloadTextFile = f.downloadTextFile;
        let importClicked = false;

        window.prompt = function () {
            return "storage-failure-path";
        };
        window.confirm = function () {
            return true;
        };
        api.commands.importPath = function () {
            importClicked = true;
            return originalImportPath();
        };

        try {
            const createResult = api.commands.savePathAs();
            const saveResultBeforeFailure = api.commands.savePath();
            storageProto.setItem = function () {
                throw new Error("Synthetic storage failure");
            };

            const savePathFailure = api.commands.savePath();
            const savePathAsFailure = api.commands.savePathAs();
            const deletePathFailure = api.commands.deletePath("storage-failure-path");
            api.commands.exportPath();
            api.commands.importPath();
            const statusEl = document.getElementById("app-status");
            const storedKeys = Object.keys(f.loadStored()).sort();

            return {
                createResult,
                saveResultBeforeFailure,
                savePathFailure,
                savePathAsFailure,
                deletePathFailure,
                importClicked,
                storedKeys,
                selectedSavedPathName: f.selectedSavedPathName(),
                hasStatus: !!statusEl,
                statusText: statusEl ? statusEl.textContent : "",
                statusVisible: statusEl ? !statusEl.hidden : false,
            };
        } finally {
            storageProto.setItem = originalSetItem;
            window.prompt = originalPrompt;
            window.confirm = originalConfirm;
            api.commands.importPath = originalImportPath;
            if (originalDownloadTextFile) {
                f.downloadTextFile = originalDownloadTextFile;
            }
        }
    });

    expect(behavior.createResult).toBeTruthy();
    expect(behavior.saveResultBeforeFailure).toBeTruthy();
    expect(behavior.savePathFailure).toBeFalsy();
    expect(behavior.savePathAsFailure).toBeFalsy();
    expect(behavior.deletePathFailure).toBeFalsy();
    expect(behavior.importClicked).toBeTruthy();
    expect(behavior.storedKeys).toEqual(["storage-failure-path"]);
    expect(behavior.selectedSavedPathName).toBe("storage-failure-path");
    expect(behavior.hasStatus).toBeTruthy();
    expect(behavior.statusVisible).toBeTruthy();
    expect(behavior.statusText).toContain("Could not save in browser storage");
});

test("corrupted saved-path storage falls back to empty map and remains usable", async ({ page }) => {
    const corruptedStorageBehavior = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const storageKey = api.constants.STORAGE_KEY;
        const values = ["null", "[]", "123"];
        const results = [];
        const originalPrompt = window.prompt;
        const originalConfirm = window.confirm;
        const originalAlert = window.alert;

        window.prompt = function () {
            return "spec-path";
        };
        window.confirm = function () {
            return true;
        };
        window.alert = function () {};

        try {
            values.forEach((raw) => {
                localStorage.setItem(storageKey, raw);
                f.refreshSavedPathsDropdown();
                const loaded = f.loadStored();
                const loadedKeys = Object.keys(loaded).sort();
                const loadResult = api.commands.loadPath("any");
                const saveResult = api.commands.savePathAs();
                const storedAfterSave = f.loadStored();
                const savedKeys = Object.keys(storedAfterSave).sort();
                results.push({
                    raw,
                    loadedKeys,
                    loadResult,
                    saveResult,
                    savedKeys,
                });
                localStorage.removeItem(storageKey);
            });

            localStorage.setItem(storageKey, JSON.stringify({
                good: { targetModuleId: "orders", branches: [] },
                badNull: null,
                badArray: [],
                badPrimitive: 1,
            }));
            const mixedKeys = Object.keys(f.loadStored()).sort();

            return { results, mixedKeys };
        } finally {
            window.prompt = originalPrompt;
            window.confirm = originalConfirm;
            window.alert = originalAlert;
        }
    });

    corruptedStorageBehavior.results.forEach((entry) => {
        expect(entry.loadedKeys).toEqual([]);
        expect(entry.loadResult).toBeFalsy();
        expect(entry.saveResult).toBeTruthy();
        expect(entry.savedKeys).toEqual(["spec-path"]);
    });
    expect(corruptedStorageBehavior.mixedKeys).toEqual(["good"]);

    await expect(page.locator(".module-card.is-target .module-header")).toBeVisible();
});

test("malformed-but-parseable detail filter storage is normalized deterministically on startup", async ({ page }) => {
    const restored = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const detailFilterStorageKey = api.constants.DETAIL_FILTER_STORAGE_KEY;

        localStorage.setItem(detailFilterStorageKey, JSON.stringify(["write", "call", "write", 2, null, "unknown", "read"]));
        f.setDetailFilter(["event"]);
        f.initToolbar();
        api.commands.detailFilter(f.loadDetailFilterPreference());

        const trigger = document.getElementById("detail-filter-trigger");
        const sidebarSelect = document.getElementById("sidebar-detail-filter");
        const checkedTop = Array.from(document.querySelectorAll('#detail-filter-panel input[type="checkbox"]'))
            .filter((input) => input.checked)
            .map((input) => input.value);
        const selectedSidebar = sidebarSelect
            ? Array.from(sidebarSelect.options).filter((option) => option.selected).map((option) => option.value)
            : [];

        return {
            filter: f.currentDetailFilter(),
            stored: localStorage.getItem(detailFilterStorageKey),
            summary: trigger ? trigger.textContent : "",
            checkedTop,
            selectedSidebar,
        };
    });

    expect(restored.filter).toEqual(["call", "read", "write"]);
    expect(restored.stored).toBe(JSON.stringify(["call", "read", "write"]));
    expect(restored.summary).toBe("3 selected");
    expect(restored.checkedTop).toEqual(["call", "read", "write"]);
    expect(restored.selectedSidebar).toEqual(["call", "read", "write"]);

    const cleared = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const detailFilterStorageKey = api.constants.DETAIL_FILTER_STORAGE_KEY;

        localStorage.setItem(detailFilterStorageKey, JSON.stringify({ levels: ["call"] }));
        const nonArray = f.loadDetailFilterPreference();
        const afterNonArray = localStorage.getItem(detailFilterStorageKey);

        localStorage.setItem(detailFilterStorageKey, JSON.stringify([{}, 3, false, null]));
        const emptyNormalized = f.loadDetailFilterPreference();
        const afterEmpty = localStorage.getItem(detailFilterStorageKey);

        return {
            nonArray,
            afterNonArray,
            emptyNormalized,
            afterEmpty,
        };
    });

    expect(cleared.nonArray).toBeNull();
    expect(cleared.afterNonArray).toBeNull();
    expect(cleared.emptyNormalized).toBeNull();
    expect(cleared.afterEmpty).toBeNull();
});

test("loading malformed saved-path snapshot is normalized and remains usable", async ({ page }) => {
    const normalized = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const storageKey = api.constants.STORAGE_KEY;
        const stored = {};
        stored["broken-snapshot"] = {
            targetModuleId: "payments",
            branches: [
                {
                    id: 21,
                    parentBranchId: null,
                    side: "in",
                    fromSubmoduleId: "capture",
                    flowIds: ["f3", "missing-flow"],
                    destModuleId: "broken-module",
                    sortKey: "9",
                },
                {
                    id: 22,
                    parentBranchId: null,
                    side: "out",
                    fromSubmoduleId: "missing-submodule",
                    flowIds: ["f5"],
                },
            ],
            nextBranchId: "NaN",
            columnState: {
                T: {
                    expanded: true,
                    openSubmoduleIds: { authorize: true, missing_submodule: true },
                    hiddenSubmoduleIds: { missing_submodule: true },
                    submoduleSortKeys: { authorize: "7", missing_submodule: "x" },
                },
                B21: {
                    expanded: true,
                    openSubmoduleIds: { reserve: true, missing_submodule: true },
                    hiddenSubmoduleIds: { reserve: true, missing_submodule: true },
                    submoduleSortKeys: { reserve: "3", missing_submodule: "x" },
                },
                B999: {
                    expanded: true,
                },
            },
            messageSortKeys: {
                "O|T|in|capture|f3": "12",
                "": 3,
                invalid: "NaN",
            },
        };
        localStorage.setItem(storageKey, JSON.stringify(stored));
        f.refreshSavedPathsDropdown();
        api.commands.loadPath("broken-snapshot");
        f.render();

        return {
            targetModuleId: api.getState().targetModuleId,
            branchCount: api.getState().branches.length,
            branchIds: api.getState().branches.map((branch) => branch.id),
            flowIds: api.getState().branches[0] ? api.getState().branches[0].flowIds.slice() : [],
            destModuleId: api.getState().branches[0] ? api.getState().branches[0].destModuleId : "",
            nextBranchId: api.getState().nextBranchId,
            columnStateKeys: Object.keys(api.getState().columnState).sort(),
            openTargetKeys: Object.keys((api.getState().columnState.T || {}).openSubmoduleIds || {}),
            messageSortKeys: api.getState().messageSortKeys,
            savedSelection: f.selectedSavedPathName(),
        };
    });

    expect(normalized.targetModuleId).toBe("payments");
    expect(normalized.savedSelection).toBe("broken-snapshot");
    expect(normalized.branchCount).toBe(1);
    expect(normalized.branchIds).toEqual([21]);
    expect(normalized.flowIds).toEqual(["f3"]);
    expect(normalized.destModuleId).toBe("orders");
    expect(normalized.nextBranchId).toBe(22);
    expect(normalized.columnStateKeys).toEqual(["B21", "T"]);
    expect(normalized.openTargetKeys).toEqual([]);
    expect(normalized.messageSortKeys["O|T|in|capture|f3"]).toBe(12);
    expect(Object.prototype.hasOwnProperty.call(normalized.messageSortKeys, "")).toBeFalsy();
    expect(Object.prototype.hasOwnProperty.call(normalized.messageSortKeys, "invalid")).toBeFalsy();

    await expect(page.locator(".module-card.is-target .module-header")).toContainText("PaymentGateway");
    await expect(page.locator(".module-card .module-header", { hasText: "CheckoutController" })).toBeVisible();
});

test("keyboard-only navigation can open module, submodule, and flow actions", async ({ page }) => {
    await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        api.functions.getColState("T", true).expanded = false;
        api.functions.render();
    });

    const targetHeader = page.locator(".module-card.is-target .module-header");
    await targetHeader.focus();
    await expect(targetHeader).toBeFocused();
    await expect(targetHeader).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Enter");
    await expect(targetHeader).toHaveAttribute("aria-expanded", "true");

    const submitRow = page.locator('.submodule[data-node-key="T"][data-submodule-id="submit"] .submodule-row');
    await expect(submitRow).toBeVisible();
    await submitRow.focus();
    await expect(submitRow).toBeFocused();
    await page.keyboard.press(" ");

    const beforeBranchCount = await page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().branches.length);

    const orderSubmittedPill = page.locator('.flow-pill[data-node-key="T"][data-side="out"]', {
        hasText: "OrderSubmitted",
    });
    await expect(orderSubmittedPill).toBeVisible();
    await orderSubmittedPill.focus();
    await expect(orderSubmittedPill).toBeFocused();
    await page.keyboard.press("Enter");

    const afterBranchCount = await page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().branches.length);
    expect(afterBranchCount).toBeGreaterThan(beforeBranchCount);
});

test("read mode keyboard actions open view panel for module, submodule, and flow", async ({ page }) => {
    await openSubmitSubmodule(page);
    await page.locator('.flow-pill[data-node-key="T"][data-side="out"]', {
        hasText: "OrderSubmitted",
    }).click();

    await page.locator("#menu-edit").click();
    await page.locator(".context-menu-item", { hasText: "Edit Mode: Off" }).click();
    await expect(page.locator("body")).toHaveAttribute("data-edit-mode", "read");

    const targetHeader = page.locator(".module-card.is-target .module-header");
    const stateBeforeModule = await page.evaluate(() => JSON.stringify(window.__FLOW_MAP_TEST_API__.getState()));
    await targetHeader.focus();
    await expect(targetHeader).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#frame-panel")).toHaveClass(/is-open/);
    await expect(page.locator("#frame-panel-title")).toContainText("Module: CheckoutController");
    const stateAfterModule = await page.evaluate(() => JSON.stringify(window.__FLOW_MAP_TEST_API__.getState()));
    expect(stateAfterModule).toBe(stateBeforeModule);
    await page.locator("#frame-panel-close").click();

    const submitRow = page.locator('.submodule[data-node-key="T"][data-submodule-id="submit"] .submodule-row');
    const stateBeforeSubmodule = await page.evaluate(() => JSON.stringify(window.__FLOW_MAP_TEST_API__.getState()));
    await submitRow.focus();
    await expect(submitRow).toBeFocused();
    await page.keyboard.press("Space");
    await expect(page.locator("#frame-panel")).toHaveClass(/is-open/);
    await expect(page.locator("#frame-panel-title")).toContainText("Submodule: CheckoutController / submitOrder()");
    const stateAfterSubmodule = await page.evaluate(() => JSON.stringify(window.__FLOW_MAP_TEST_API__.getState()));
    expect(stateAfterSubmodule).toBe(stateBeforeSubmodule);
    await page.locator("#frame-panel-close").click();

    const flowPill = page.locator('.flow-pill[data-node-key="T"][data-side="out"]', {
        hasText: "OrderSubmitted",
    });
    const stateBeforeFlow = await page.evaluate(() => JSON.stringify(window.__FLOW_MAP_TEST_API__.getState()));
    await flowPill.focus();
    await expect(flowPill).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#frame-panel")).toHaveClass(/is-open/);
    await expect(page.locator("#frame-panel-title")).toContainText("Flow: OrderSubmitted");
    const stateAfterFlow = await page.evaluate(() => JSON.stringify(window.__FLOW_MAP_TEST_API__.getState()));
    expect(stateAfterFlow).toBe(stateBeforeFlow);
});

test("keyboard context-menu shortcuts run module, submodule, and flow actions without pointer input", async ({ page }) => {
    await openSubmitSubmodule(page);

    const reserveStockPill = page.locator('.flow-pill[data-node-key="T"][data-side="out"]', {
        hasText: "reserveStock()",
    }).first();
    const storeAvailabilityPill = page.locator('.flow-pill[data-node-key="T"][data-side="out"]', {
        hasText: "storeAvailabilitySnapshot()",
    }).first();
    await reserveStockPill.click();
    await storeAvailabilityPill.click();

    const branchRowsBeforeMove = await page.evaluate(() => {
        return {
            branchCount: window.__FLOW_MAP_TEST_API__.getState().branches.length,
        };
    });

    const inventoryHeader = page.locator(".module-card .module-header", { hasText: "InventoryService" }).first();
    await keyboardOpenContextMenu(inventoryHeader, "ContextMenu");
    await expect(page.locator(".context-menu")).toBeVisible();
    await expect(page.locator(".context-menu-label", { hasText: "Move up" })).toBeVisible();
    const moveUpDisabled = await isMenuItemDisabled(page, "Move up");
    const moveDownDisabled = await isMenuItemDisabled(page, "Move down");
    const moveLabel = moveUpDisabled === false ? "Move up" : "Move down";
    expect(moveUpDisabled === false || moveDownDisabled === false).toBeTruthy();
    expect(await activateMenuItemByKeyboard(page, moveLabel)).toBeTruthy();
    if (await page.locator(".context-menu").count()) {
        await page.keyboard.press("Escape");
    }

    await expect(page.locator(".module-card .module-header", { hasText: "InventoryService" })).toHaveCount(2);

    const inventoryHeaders = page.locator(".module-card .module-header", { hasText: "InventoryService" });
    await expect(inventoryHeaders).toHaveCount(2);
    await keyboardOpenContextMenu(inventoryHeaders.last(), "ContextMenu");
    await expect(page.locator(".context-menu")).toBeVisible();
    await expect(page.locator(".context-menu-label", { hasText: "Merge with above" })).toBeVisible();
    const mergeAboveDisabled = await isMenuItemDisabled(page, "Merge with above");
    const mergeBelowDisabled = await isMenuItemDisabled(page, "Merge with below");
    const mergeLabel = mergeAboveDisabled === false ? "Merge with above" : "Merge with below";
    expect(mergeAboveDisabled === false || mergeBelowDisabled === false).toBeTruthy();
    expect(await activateMenuItemByKeyboard(page, mergeLabel)).toBeTruthy();
    if (await page.locator(".context-menu").count()) {
        await page.keyboard.press("Escape");
    }
    await expect(inventoryHeaders).toHaveCount(1);

    const branchCountAfterMerge = await page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().branches.length);
    expect(branchCountAfterMerge).toBe(branchRowsBeforeMove.branchCount);

    const pickedReserveStock = page.locator('.flow-pill.is-picked[data-flow-label="reserveStock()"]').first();
    await expect(pickedReserveStock).toBeVisible();
    await keyboardOpenContextMenu(pickedReserveStock, "Shift+F10");
    await expect(page.locator(".context-menu")).toBeVisible();
    await expect(page.locator(".context-menu-label", { hasText: "Remove" })).toBeVisible();
    expect(await activateMenuItemByKeyboard(page, "Remove")).toBeTruthy();
    if (await page.locator(".context-menu").count()) {
        await page.keyboard.press("Escape");
    }

    const branchCountAfterRemove = await page.evaluate(() => window.__FLOW_MAP_TEST_API__.getState().branches.length);
    expect(branchCountAfterRemove).toBe(branchCountAfterMerge - 1);

    const submitRow = page.locator('.submodule[data-node-key="T"][data-submodule-id="submit"] .submodule-row');
    await keyboardOpenContextMenu(submitRow, "ContextMenu");
    await expect(page.locator(".context-menu")).toBeVisible();
    await expect(page.locator(".context-menu-label", { hasText: "Hide" })).toBeVisible();
    expect(await activateMenuItemByKeyboard(page, "Hide")).toBeTruthy();
    if (await page.locator(".context-menu").count()) {
        await page.keyboard.press("Escape");
    }
    await expect(page.locator('.submodule[data-node-key="T"][data-submodule-id="submit"]')).toHaveClass(/is-hidden/);
});

test("keyboard context menus support arrows, Enter/Space, Escape, and keep disabled items unreachable in top and sidebar layouts", async ({ page }) => {
    await openSubmitSubmodule(page);

    const orderSubmittedPill = page.locator('.flow-pill[data-node-key="T"][data-side="out"]', {
        hasText: "OrderSubmitted",
    }).first();
    const reserveStockPill = page.locator('.flow-pill[data-node-key="T"][data-side="out"]', {
        hasText: "reserveStock()",
    }).first();
    await orderSubmittedPill.click();
    await reserveStockPill.click();

    const inventoryHeader = page.locator(".module-card .module-header", { hasText: "InventoryService" }).first();
    await keyboardOpenContextMenu(inventoryHeader, "Shift+F10");
    await expect(page.locator(".context-menu")).toBeVisible();
    expect(await focusedMenuItemLabel(page)).toBe("View");
    await page.keyboard.press("ArrowDown");
    const afterDownLabel = await focusedMenuItemLabel(page);
    expect(["Move up", "Move down"]).toContain(afterDownLabel);
    await page.keyboard.press("Enter");
    await expect(page.locator(".context-menu")).toHaveCount(0);

    const submitRow = page.locator('.submodule[data-node-key="T"][data-submodule-id="submit"] .submodule-row');
    await keyboardOpenContextMenu(submitRow, "ContextMenu");
    await expect(page.locator(".context-menu")).toBeVisible();
    expect(await focusedMenuItemLabel(page)).toBe("View");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    expect(await focusedMenuItemLabel(page)).toBe("Hide");
    await page.keyboard.press("Space");
    await expect(page.locator(".context-menu")).toHaveCount(0);
    await expect(page.locator('.submodule[data-node-key="T"][data-submodule-id="submit"]')).toHaveClass(/is-hidden/);

    const targetHeader = page.locator(".module-card.is-target .module-header");
    await keyboardOpenContextMenu(targetHeader, "Shift+F10");
    await expect(page.locator(".context-menu")).toBeVisible();
    expect(await isMenuItemDisabled(page, "Move up")).toBe(true);
    expect(await isMenuItemDisabled(page, "Move down")).toBe(true);
    expect(await isMenuItemDisabled(page, "Merge with above")).toBe(true);
    expect(await isMenuItemDisabled(page, "Merge with below")).toBe(true);
    expect(await isMenuItemDisabled(page, "Remove")).toBe(true);
    expect(await focusedMenuItemLabel(page)).toBe("View");
    await page.keyboard.press("ArrowDown");
    expect(await focusedMenuItemLabel(page)).toBe("View");
    await page.keyboard.press("Escape");
    await expect(page.locator(".context-menu")).toHaveCount(0);

    await switchLayoutWithPromptHandling(page, "sidebar");
    await expect(page.locator("body")).toHaveAttribute("data-layout-mode", "sidebar");

    const sidebarTargetHeader = page.locator(".module-card.is-target .module-header");
    await keyboardOpenContextMenu(sidebarTargetHeader, "ContextMenu");
    await expect(page.locator(".context-menu")).toBeVisible();
    await expect.poll(() => focusedMenuItemLabel(page)).toBe("View");
    await page.keyboard.press("ArrowDown");
    expect(await focusedMenuItemLabel(page)).toBe("View");
    await page.keyboard.press("Escape");
    await expect(page.locator(".context-menu")).toHaveCount(0);
});

test("dense mobile graph keeps pills compact and readable", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: 80 }), { targetModuleId: "stress_target" });
    });

    await page.locator('.submodule[data-node-key="T"][data-submodule-id="orchestrate"] .submodule-row').click();
    const firstPill = page.locator('.flow-pill[data-node-key="T"][data-side="out"]').first();
    await expect(firstPill).toBeVisible();

    const denseMetrics = await page.evaluate(() => {
        const gap = document.querySelector(".gap-column");
        const pill = document.querySelector('.flow-pill[data-node-key="T"][data-side="out"]');
        if (!gap || !pill) return null;
        const gapRect = gap.getBoundingClientRect();
        const pillRect = pill.getBoundingClientRect();
        const styles = window.getComputedStyle(pill);
        return {
            gapWidth: gapRect.width,
            pillWidth: pillRect.width,
            gapDense: gap.classList.contains("is-dense"),
            whiteSpace: styles.whiteSpace,
            overflowWrap: styles.overflowWrap,
            textOverflow: styles.textOverflow,
            pillCount: document.querySelectorAll('.flow-pill[data-node-key="T"][data-side="out"]').length,
        };
    });

    expect(denseMetrics).not.toBeNull();
    expect(denseMetrics.pillCount).toBe(80);
    expect(denseMetrics.gapDense).toBeTruthy();
    expect(denseMetrics.pillWidth).toBeLessThanOrEqual(denseMetrics.gapWidth + 1);
    expect(denseMetrics.whiteSpace).toBe("normal");
    expect(denseMetrics.overflowWrap).toBe("anywhere");
    expect(denseMetrics.textOverflow).toBe("clip");
});

test("non-dense gaps keep default pill treatment", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openSubmitSubmodule(page);

    const metrics = await page.evaluate(() => {
        const gap = document.querySelector(".gap-column");
        const pill = document.querySelector('.flow-pill[data-node-key="T"][data-side="out"]');
        if (!gap || !pill) return null;
        const gapRect = gap.getBoundingClientRect();
        const pillRect = pill.getBoundingClientRect();
        const styles = window.getComputedStyle(pill);
        return {
            gapDense: gap.classList.contains("is-dense"),
            gapPillCount: Number(gap.getAttribute("data-pill-count") || 0),
            gapWidth: gapRect.width,
            pillWidth: pillRect.width,
            whiteSpace: styles.whiteSpace,
            textOverflow: styles.textOverflow,
        };
    });

    expect(metrics).not.toBeNull();
    expect(metrics.gapDense).toBeFalsy();
    expect(metrics.gapPillCount).toBeGreaterThan(0);
    expect(metrics.gapPillCount).toBeLessThan(10);
    expect(metrics.pillWidth).toBeLessThanOrEqual(metrics.gapWidth + 1);
    expect(metrics.whiteSpace).toBe("nowrap");
    expect(metrics.textOverflow).toBe("ellipsis");
});

test("non-dense long flow labels keep full text via title and aria label", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const data = window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: 9 });
        let rootFlowIndex = 0;
        data.flows.forEach((flow) => {
            if (flow.from.module === "stress_target" && flow.from.submodule === "orchestrate") {
                rootFlowIndex += 1;
                flow.type = "veryLongStressRootFlowLabel_" + rootFlowIndex + "_with_extra_segments_to_force_overflow";
            }
        });
        api.setData(data, { targetModuleId: "stress_target" });
        f.getColState("T", true).openSubmoduleIds.orchestrate = true;
        f.render();
    });

    const metrics = await page.evaluate(() => {
        const firstPill = document.querySelector('.flow-pill[data-node-key="T"][data-side="out"]');
        const labelEl = firstPill ? firstPill.querySelector(".flow-pill-label") : null;
        if (!firstPill || !labelEl) return null;
        const style = window.getComputedStyle(firstPill);
        const rawFlowLabel = firstPill.getAttribute("data-flow-label") || "";
        return {
            isDense: !!firstPill.closest(".gap-column.is-dense"),
            whiteSpace: style.whiteSpace,
            textOverflow: style.textOverflow,
            clientWidth: firstPill.clientWidth,
            scrollWidth: firstPill.scrollWidth,
            rawFlowLabel,
            visibleLabel: labelEl.textContent || "",
            title: firstPill.getAttribute("title") || "",
            ariaLabel: firstPill.getAttribute("aria-label") || "",
        };
    });

    expect(metrics).not.toBeNull();
    expect(metrics.isDense).toBeFalsy();
    expect(metrics.whiteSpace).toBe("nowrap");
    expect(metrics.textOverflow).toBe("ellipsis");
    expect(metrics.visibleLabel).toBe(metrics.rawFlowLabel);
    expect(metrics.title).toContain(metrics.rawFlowLabel);
    expect(metrics.ariaLabel).toBe(metrics.rawFlowLabel);
});

test("non-dense grouped long flow labels expose full counted text via title and aria label", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const data = window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: 9 });
        const rootFlows = data.flows.filter((flow) => {
            return flow.from.module === "stress_target" && flow.from.submodule === "orchestrate";
        });
        if (rootFlows.length >= 2) {
            const longType = "veryLongGroupedStressRootFlowLabel_with_extra_segments_to_force_overflow_".repeat(5);
            rootFlows[0].type = longType;
            rootFlows[1].type = longType;
            rootFlows[1].to.module = rootFlows[0].to.module;
            rootFlows[1].to.submodule = rootFlows[0].to.submodule;
            rootFlows[1].relationType = rootFlows[0].relationType;
            rootFlows[1].detailLevel = rootFlows[0].detailLevel;
        }
        api.setData(data, { targetModuleId: "stress_target" });
        f.getColState("T", true).openSubmoduleIds.orchestrate = true;
        f.render();
    });

    const groupedPill = page.locator('.flow-pill[data-node-key="T"][data-side="out"][data-flow-ids*=","]').first();
    await expect(groupedPill).toBeVisible();

    const metrics = await page.evaluate(() => {
        const pill = document.querySelector('.flow-pill[data-node-key="T"][data-side="out"][data-flow-ids*=","]');
        const labelEl = pill ? pill.querySelector(".flow-pill-label") : null;
        if (!pill || !labelEl) return null;
        const style = window.getComputedStyle(pill);
        return {
            isDense: !!pill.closest(".gap-column.is-dense"),
            whiteSpace: style.whiteSpace,
            textOverflow: style.textOverflow,
            clientWidth: pill.clientWidth,
            scrollWidth: pill.scrollWidth,
            labelClientWidth: labelEl.clientWidth,
            labelScrollWidth: labelEl.scrollWidth,
            visibleLabel: labelEl.textContent || "",
            title: pill.getAttribute("title") || "",
            ariaLabel: pill.getAttribute("aria-label") || "",
        };
    });

    expect(metrics).not.toBeNull();
    expect(metrics.isDense).toBeFalsy();
    expect(metrics.whiteSpace).toBe("nowrap");
    expect(metrics.textOverflow).toBe("ellipsis");
    expect(metrics.visibleLabel).toContain("(2)");
    expect(metrics.title).toBe(metrics.visibleLabel);
    expect(metrics.ariaLabel).toBe(metrics.visibleLabel);
    expect(metrics.labelScrollWidth).toBeGreaterThan(metrics.labelClientWidth);
});

test("dense threshold flips exactly between 9 and 10 pills", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });

    async function captureDensityMetrics(moduleCount) {
        return page.evaluate((count) => {
            const api = window.__FLOW_MAP_TEST_API__;
            const f = api.functions;
            const data = window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: count });
            let rootFlowIndex = 0;
            data.flows.forEach((flow) => {
                if (flow.from.module === "stress_target" && flow.from.submodule === "orchestrate") {
                    rootFlowIndex += 1;
                    flow.type = "veryLongStressRootFlowLabel_" + rootFlowIndex + "_with_extra_segments_to_force_overflow";
                }
            });
            api.setData(data, { targetModuleId: "stress_target" });
            f.getColState("T", true).openSubmoduleIds.orchestrate = true;
            f.render();

            const gap = Array.from(document.querySelectorAll(".gap-column")).find((node) => {
                return !!node.querySelector('.flow-pill[data-node-key="T"][data-side="out"]');
            });
            const firstPill = gap && gap.querySelector('.flow-pill[data-node-key="T"][data-side="out"]');
            if (!gap || !firstPill) return null;

            const styles = window.getComputedStyle(firstPill);
            return {
                gapDense: gap.classList.contains("is-dense"),
                gapPillCount: Number(gap.getAttribute("data-pill-count") || 0),
                whiteSpace: styles.whiteSpace,
                overflowWrap: styles.overflowWrap,
                textOverflow: styles.textOverflow,
                pillClientWidth: firstPill.clientWidth,
                pillScrollWidth: firstPill.scrollWidth,
                pillClientHeight: firstPill.clientHeight,
            };
        }, moduleCount);
    }

    const ninePills = await captureDensityMetrics(9);
    const tenPills = await captureDensityMetrics(10);

    expect(ninePills).not.toBeNull();
    expect(tenPills).not.toBeNull();

    expect(ninePills.gapPillCount).toBe(9);
    expect(ninePills.gapDense).toBeFalsy();
    expect(ninePills.whiteSpace).toBe("nowrap");
    expect(ninePills.textOverflow).toBe("ellipsis");
    expect(tenPills.gapPillCount).toBe(10);
    expect(tenPills.gapDense).toBeTruthy();
    expect(tenPills.whiteSpace).toBe("normal");
    expect(tenPills.overflowWrap).toBe("anywhere");
    expect(tenPills.textOverflow).toBe("clip");
    expect(tenPills.pillClientHeight).toBeGreaterThan(ninePills.pillClientHeight);
});

test("viewport virtualizes offscreen columns for deep 300+ chain and keeps interactions responsive", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    const moduleCount = 320;
    await openDeepChainFixture(page, moduleCount);

    const initialMetrics = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const diagram = document.getElementById("diagram");
        const layout = api.functions.buildLayout();
        const cards = document.querySelectorAll(".module-card").length;
        return {
            renderedCards: cards,
            totalNodes: Object.keys(layout.nodes).length,
            totalGridCols: layout.totalGridCols,
            scrollWidth: diagram ? diagram.scrollWidth : 0,
            clientWidth: diagram ? diagram.clientWidth : 0,
        };
    });

    expect(initialMetrics.totalNodes).toBe(moduleCount + 1);
    expect(initialMetrics.totalGridCols).toBeGreaterThan(25);
    expect(initialMetrics.renderedCards).toBeLessThan(initialMetrics.totalNodes);
    expect(initialMetrics.scrollWidth).toBeGreaterThan(initialMetrics.clientWidth + 4000);

    const farPan = await page.evaluate(async () => {
        const diagram = document.getElementById("diagram");
        if (!diagram) return { visibleLast: false, scrollLeft: 0, maxScrollLeft: 0 };
        const maxScrollLeft = Math.max(0, diagram.scrollWidth - diagram.clientWidth);
        diagram.scrollLeft = Math.max(0, maxScrollLeft - 24);
        diagram.dispatchEvent(new Event("scroll", { bubbles: true }));
        await new Promise((resolve) => requestAnimationFrame(resolve));
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const visibleLast = Array.from(document.querySelectorAll(".module-card .module-header")).some((node) => {
            return (node.textContent || "").indexOf("ChainModule320") !== -1;
        });
        return { visibleLast, scrollLeft: diagram.scrollLeft, maxScrollLeft };
    });
    expect(farPan.maxScrollLeft).toBeGreaterThan(0);
    expect(farPan.scrollLeft).toBeGreaterThan(farPan.maxScrollLeft * 0.7);
    expect(farPan.visibleLast).toBeTruthy();

    const latency = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const start = performance.now();
        f.toggleModuleExpansion("T", true);
        f.toggleModuleExpansion("T", true);
        const durationMs = performance.now() - start;
        return {
            durationMs,
            renderedCards: document.querySelectorAll(".module-card").length,
        };
    });
    expect(latency.durationMs).toBeLessThan(180);
    expect(latency.renderedCards).toBeLessThan(initialMetrics.totalNodes);
});

test("horizontal offscreen-to-onscreen virtualized pills stay interactive after wide scrolling", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    const moduleCount = 320;
    const terminalFlowId = "chain_f_319";
    const terminalModuleLabel = "ChainModule320";
    await openDeepChainFixture(page, moduleCount);

    async function scrollNearHorizontalEnd() {
        return page.evaluate(async () => {
            const diagram = document.getElementById("diagram");
            if (!diagram) return { scrollLeft: 0, maxScrollLeft: 0 };
            const maxScrollLeft = Math.max(0, diagram.scrollWidth - diagram.clientWidth);
            diagram.scrollLeft = Math.max(0, maxScrollLeft - 24);
            diagram.dispatchEvent(new Event("scroll", { bubbles: true }));
            await new Promise((resolve) => requestAnimationFrame(resolve));
            await new Promise((resolve) => requestAnimationFrame(resolve));
            return { scrollLeft: diagram.scrollLeft, maxScrollLeft };
        });
    }

    const farPanStart = await scrollNearHorizontalEnd();
    expect(farPanStart.maxScrollLeft).toBeGreaterThan(0);
    expect(farPanStart.scrollLeft).toBeGreaterThan(farPanStart.maxScrollLeft * 0.7);
    await expect(page.locator(".module-card .module-header", { hasText: terminalModuleLabel })).toBeVisible();
    await expect(page.locator('.flow-pill[data-flow-ids="chain_f_319"]').first()).toBeVisible();

    const offscreenState = await page.evaluate(async ({ flowId, moduleLabel }) => {
        const diagram = document.getElementById("diagram");
        if (!diagram) {
            return {
                pillCount: -1,
                moduleCount: -1,
            };
        }
        diagram.scrollLeft = 0;
        diagram.dispatchEvent(new Event("scroll", { bubbles: true }));
        await new Promise((resolve) => requestAnimationFrame(resolve));
        await new Promise((resolve) => requestAnimationFrame(resolve));
        return {
            pillCount: document.querySelectorAll('.flow-pill[data-flow-ids="' + flowId + '"]').length,
            moduleCount: Array.from(document.querySelectorAll(".module-card .module-header")).filter((node) => {
                return (node.textContent || "").indexOf(moduleLabel) !== -1;
            }).length,
        };
    }, { flowId: terminalFlowId, moduleLabel: terminalModuleLabel });
    expect(offscreenState.pillCount).toBe(0);
    expect(offscreenState.moduleCount).toBe(0);

    const farPanReturn = await scrollNearHorizontalEnd();
    expect(farPanReturn.scrollLeft).toBeGreaterThan(farPanReturn.maxScrollLeft * 0.7);
    await expect(page.locator(".module-card .module-header", { hasText: terminalModuleLabel })).toBeVisible();
    const terminalPill = page.locator('.flow-pill[data-flow-ids="chain_f_319"]').first();
    await expect(terminalPill).toBeVisible();
    await expect(terminalPill).toHaveAttribute("data-flow-picked", "1");

    await terminalPill.click();
    await expect.poll(async () => {
        return page.evaluate((flowId) => {
            const state = window.__FLOW_MAP_TEST_API__.getState();
            return state.branches.some((branch) => branch.flowIds.length === 1 && branch.flowIds[0] === flowId);
        }, terminalFlowId);
    }).toBe(false);
    await expect(page.locator(".module-card .module-header", { hasText: terminalModuleLabel })).toHaveCount(0);
    await expect(page.locator('.flow-pill[data-flow-ids="chain_f_319"]').first()).toHaveAttribute("data-flow-picked", "0");

    await page.locator('.flow-pill[data-flow-ids="chain_f_319"]').first().click();
    await expect.poll(async () => {
        return page.evaluate((flowId) => {
            const state = window.__FLOW_MAP_TEST_API__.getState();
            return state.branches.some((branch) => branch.flowIds.length === 1 && branch.flowIds[0] === flowId);
        }, terminalFlowId);
    }).toBe(true);
    await expect(page.locator(".module-card .module-header", { hasText: terminalModuleLabel })).toBeVisible();
    await expect(page.locator('.flow-pill[data-flow-ids="chain_f_319"]').first()).toHaveAttribute("data-flow-picked", "1");
});

test("vertical row virtualization renders distant sibling modules only after scroll in very tall diagrams", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    const siblingCount = 700;
    await openStressFixture(page, siblingCount);

    const initial = await page.evaluate(() => {
        const api = window.__FLOW_MAP_TEST_API__;
        const layout = api.functions.buildLayout();
        const renderedCards = document.querySelectorAll(".module-card").length;
        const hasTopBranch = Array.from(document.querySelectorAll(".module-card .module-header")).some((node) => {
            return (node.textContent || "").indexOf("Stress Module 1") !== -1;
        });
        const hasBottomBranch = Array.from(document.querySelectorAll(".module-card .module-header")).some((node) => {
            return (node.textContent || "").indexOf("Stress Module 700") !== -1;
        });
        const diagram = document.getElementById("diagram");
        return {
            totalNodes: Object.keys(layout.nodes).length,
            maxRow: layout.maxRow,
            renderedCards,
            hasTopBranch,
            hasBottomBranch,
            scrollHeight: diagram ? diagram.scrollHeight : 0,
            clientHeight: diagram ? diagram.clientHeight : 0,
        };
    });

    expect(initial.totalNodes).toBe(siblingCount + 1);
    expect(initial.maxRow).toBeGreaterThan(240);
    expect(initial.renderedCards).toBeLessThan(initial.totalNodes);
    expect(initial.hasTopBranch).toBeTruthy();
    expect(initial.hasBottomBranch).toBeFalsy();
    expect(initial.scrollHeight).toBeGreaterThan(initial.clientHeight + 10000);

    const scrolled = await page.evaluate(async () => {
        const diagram = document.getElementById("diagram");
        if (!diagram) return null;
        const maxScrollTop = Math.max(0, diagram.scrollHeight - diagram.clientHeight);
        diagram.scrollTop = Math.max(0, maxScrollTop - 24);
        diagram.dispatchEvent(new Event("scroll", { bubbles: true }));
        await new Promise((resolve) => requestAnimationFrame(resolve));
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const hasBottomBranch = Array.from(document.querySelectorAll(".module-card .module-header")).some((node) => {
            return (node.textContent || "").indexOf("Stress Module 700") !== -1;
        });
        const hasTopBranch = Array.from(document.querySelectorAll(".module-card .module-header")).some((node) => {
            return (node.textContent || "").indexOf("Stress Module 1") !== -1;
        });
        return {
            scrollTop: diagram.scrollTop,
            maxScrollTop,
            hasBottomBranch,
            hasTopBranch,
            renderedCards: document.querySelectorAll(".module-card").length,
        };
    });

    expect(scrolled).not.toBeNull();
    expect(scrolled.maxScrollTop).toBeGreaterThan(0);
    expect(scrolled.scrollTop).toBeGreaterThan(scrolled.maxScrollTop * 0.7);
    expect(scrolled.hasBottomBranch).toBeTruthy();
    expect(scrolled.hasTopBranch).toBeFalsy();
    expect(scrolled.renderedCards).toBeLessThan(initial.totalNodes);
});

test("row virtualization threshold stays off at 159 rows and turns on at 160 rows", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });

    async function rowThresholdMetrics(siblingCount) {
        await openStressFixture(page, siblingCount);
        return page.evaluate(async () => {
            function nextFrame() {
                return new Promise((resolve) => requestAnimationFrame(resolve));
            }
            for (let i = 0; i < 12; i += 1) {
                await nextFrame();
            }
            const api = window.__FLOW_MAP_TEST_API__;
            const layout = api.functions.buildLayout();
            return {
                totalNodes: Object.keys(layout.nodes).length,
                maxRow: layout.maxRow,
                renderedCards: document.querySelectorAll(".module-card").length,
            };
        });
    }

    const belowThreshold = await rowThresholdMetrics(159);
    expect(belowThreshold.maxRow).toBe(159);
    expect(belowThreshold.totalNodes).toBe(160);
    expect(belowThreshold.renderedCards).toBe(belowThreshold.totalNodes);

    const atThreshold = await rowThresholdMetrics(160);
    expect(atThreshold.maxRow).toBe(160);
    expect(atThreshold.totalNodes).toBe(161);
    expect(atThreshold.renderedCards).toBeLessThan(atThreshold.totalNodes);
});

test("column virtualization threshold stays off below 19 grid columns and turns on at 19", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });

    async function columnThresholdMetrics(moduleCount) {
        await openDeepChainFixture(page, moduleCount);
        return page.evaluate(async () => {
            function nextFrame() {
                return new Promise((resolve) => requestAnimationFrame(resolve));
            }
            await nextFrame();
            await nextFrame();
            const api = window.__FLOW_MAP_TEST_API__;
            const layout = api.functions.buildLayout();
            const headers = Array.from(document.querySelectorAll(".module-card .module-header"));
            const hasTerminal = headers.some((node) => (node.textContent || "").indexOf("ChainModule9") !== -1);
            return {
                totalNodes: Object.keys(layout.nodes).length,
                totalGridCols: layout.totalGridCols,
                renderedCards: document.querySelectorAll(".module-card").length,
                hasTerminal,
            };
        });
    }

    const belowThreshold = await columnThresholdMetrics(8);
    expect(belowThreshold.totalGridCols).toBe(17);
    expect(belowThreshold.totalNodes).toBe(9);
    expect(belowThreshold.renderedCards).toBe(belowThreshold.totalNodes);

    const atThreshold = await columnThresholdMetrics(9);
    expect(atThreshold.totalGridCols).toBe(19);
    expect(atThreshold.totalNodes).toBe(10);
    expect(atThreshold.renderedCards).toBeLessThan(atThreshold.totalNodes);
    expect(atThreshold.hasTerminal).toBeFalsy();
});

test("pill virtualization threshold stays off at 499 pills and turns on at 500", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });

    async function pillThresholdMetrics(moduleCount) {
        await page.evaluate((count) => {
            const api = window.__FLOW_MAP_TEST_API__;
            const f = api.functions;
            api.setData(window.TEST_MAP_DATA_FIXTURES.largeGraphStress({ moduleCount: count }), { targetModuleId: "stress_target" });
            f.getColState("T", true).openSubmoduleIds.orchestrate = true;
            f.render();
        }, moduleCount);
        await expect.poll(async () => {
            return page.evaluate(() => {
                const gap = document.querySelector('.gap-column[data-pill-count]');
                return gap ? Number(gap.getAttribute("data-pill-count") || 0) : 0;
            });
        }).toBe(moduleCount);
        return page.evaluate(async () => {
            function nextFrame() {
                return new Promise((resolve) => requestAnimationFrame(resolve));
            }
            const selector = '.flow-pill[data-node-key="T"][data-side="out"][data-flow-picked="0"]';
            for (let i = 0; i < 14; i += 1) {
                await nextFrame();
            }
            const gap = document.querySelector('.gap-column[data-pill-count]');
            return {
                rendered: document.querySelectorAll(selector).length,
                virtualized: gap ? (gap.getAttribute("data-pill-virtualized") || "") : "",
                chunked: gap ? (gap.getAttribute("data-chunked") || "") : "",
                total: gap ? Number(gap.getAttribute("data-pill-count") || 0) : 0,
            };
        });
    }

    const belowThreshold = await pillThresholdMetrics(499);
    expect(belowThreshold.total).toBe(499);
    expect(belowThreshold.virtualized).toBe("");
    expect(belowThreshold.chunked).toBe("1");
    expect(belowThreshold.rendered).toBe(499);

    const atThreshold = await pillThresholdMetrics(500);
    expect(atThreshold.total).toBe(500);
    expect(atThreshold.virtualized).toBe("1");
    expect(atThreshold.rendered).toBeGreaterThan(0);
    expect(atThreshold.rendered).toBeLessThan(500);
});

test("column virtualization keeps far-end viewport populated after rerender and layout switch", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    const moduleCount = 320;
    await openDeepChainFixture(page, moduleCount);

    const metrics = await page.evaluate(async () => {
        function nextFrame() {
            return new Promise((resolve) => requestAnimationFrame(resolve));
        }
        function visibleModuleHeaders() {
            const diagram = document.getElementById("diagram");
            if (!diagram) return [];
            const viewport = diagram.getBoundingClientRect();
            return Array.from(document.querySelectorAll(".module-card .module-header")).filter((node) => {
                const rect = node.getBoundingClientRect();
                return rect.right >= viewport.left
                    && rect.left <= viewport.right
                    && rect.bottom >= viewport.top
                    && rect.top <= viewport.bottom;
            }).map((node) => node.textContent || "");
        }

        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const diagram = document.getElementById("diagram");
        if (!diagram) return null;

        const maxScrollLeft = Math.max(0, diagram.scrollWidth - diagram.clientWidth);
        diagram.scrollLeft = Math.max(0, maxScrollLeft - 24);
        diagram.dispatchEvent(new Event("scroll", { bubbles: true }));
        await nextFrame();
        await nextFrame();

        const visibleBefore = visibleModuleHeaders();
        const hasTerminalBefore = visibleBefore.some((label) => label.indexOf("ChainModule320") !== -1);

        f.toggleModuleExpansion("T", true);
        f.toggleModuleExpansion("T", true);
        api.commands.layoutMode("sidebar", false);
        api.commands.layoutMode("top", false);
        window.dispatchEvent(new Event("resize"));
        await nextFrame();
        await nextFrame();

        const layoutAfter = f.buildLayout();
        const visibleAfter = visibleModuleHeaders();
        const hasTerminalAfter = visibleAfter.some((label) => label.indexOf("ChainModule320") !== -1);
        return {
            totalNodes: Object.keys(layoutAfter.nodes).length,
            renderedCards: document.querySelectorAll(".module-card").length,
            visibleBefore: visibleBefore.length,
            visibleAfter: visibleAfter.length,
            hasTerminalBefore,
            hasTerminalAfter,
            scrollLeft: diagram.scrollLeft,
            maxScrollLeft,
        };
    });

    expect(metrics).not.toBeNull();
    expect(metrics.totalNodes).toBe(moduleCount + 1);
    expect(metrics.renderedCards).toBeLessThan(metrics.totalNodes);
    expect(metrics.visibleBefore).toBeGreaterThan(0);
    expect(metrics.visibleAfter).toBeGreaterThan(0);
    expect(metrics.hasTerminalBefore).toBeTruthy();
    expect(metrics.hasTerminalAfter).toBeTruthy();
    expect(metrics.scrollLeft).toBeGreaterThan(metrics.maxScrollLeft * 0.65);
});

test("row virtualization keeps bottom viewport populated after rerender and resize", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    const siblingCount = 700;
    await openStressFixture(page, siblingCount);

    const metrics = await page.evaluate(async () => {
        function nextFrame() {
            return new Promise((resolve) => requestAnimationFrame(resolve));
        }
        function visibleModuleHeaders() {
            const diagram = document.getElementById("diagram");
            if (!diagram) return [];
            const viewport = diagram.getBoundingClientRect();
            return Array.from(document.querySelectorAll(".module-card .module-header")).filter((node) => {
                const rect = node.getBoundingClientRect();
                return rect.right >= viewport.left
                    && rect.left <= viewport.right
                    && rect.bottom >= viewport.top
                    && rect.top <= viewport.bottom;
            }).map((node) => node.textContent || "");
        }

        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const diagram = document.getElementById("diagram");
        if (!diagram) return null;

        const maxScrollTop = Math.max(0, diagram.scrollHeight - diagram.clientHeight);
        diagram.scrollTop = Math.max(0, maxScrollTop - 24);
        diagram.dispatchEvent(new Event("scroll", { bubbles: true }));
        await nextFrame();
        await nextFrame();

        const visibleBefore = visibleModuleHeaders();
        const hasBottomBefore = visibleBefore.some((label) => label.indexOf("Stress Module 700") !== -1);

        f.toggleModuleExpansion("T", true);
        f.toggleModuleExpansion("T", true);
        window.dispatchEvent(new Event("resize"));
        await nextFrame();
        await nextFrame();

        const layoutAfter = f.buildLayout();
        const visibleAfter = visibleModuleHeaders();
        const hasBottomAfter = visibleAfter.some((label) => label.indexOf("Stress Module 700") !== -1);
        const hasTopAfter = visibleAfter.some((label) => label.indexOf("Stress Module 1") !== -1);
        return {
            totalNodes: Object.keys(layoutAfter.nodes).length,
            renderedCards: document.querySelectorAll(".module-card").length,
            maxRow: layoutAfter.maxRow,
            visibleBefore: visibleBefore.length,
            visibleAfter: visibleAfter.length,
            hasBottomBefore,
            hasBottomAfter,
            hasTopAfter,
            scrollTop: diagram.scrollTop,
            maxScrollTop,
        };
    });

    expect(metrics).not.toBeNull();
    expect(metrics.totalNodes).toBe(siblingCount + 1);
    expect(metrics.maxRow).toBeGreaterThan(240);
    expect(metrics.renderedCards).toBeLessThan(metrics.totalNodes);
    expect(metrics.visibleBefore).toBeGreaterThan(0);
    expect(metrics.visibleAfter).toBeGreaterThan(0);
    expect(metrics.hasBottomBefore).toBeTruthy();
    expect(metrics.hasBottomAfter).toBeTruthy();
    expect(metrics.hasTopAfter).toBeFalsy();
    expect(metrics.scrollTop).toBeGreaterThan(metrics.maxScrollTop * 0.65);
});

test("very tall sibling diagrams keep scroll, toggle, and frame-open interactions responsive", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    const siblingCount = 900;
    await openStressFixture(page, siblingCount);

    const metrics = await page.evaluate(async () => {
        const api = window.__FLOW_MAP_TEST_API__;
        const f = api.functions;
        const diagram = document.getElementById("diagram");
        if (!diagram) return null;

        const maxScrollTop = Math.max(0, diagram.scrollHeight - diagram.clientHeight);
        const scrollStart = performance.now();
        diagram.scrollTop = Math.max(0, maxScrollTop * 0.92);
        diagram.dispatchEvent(new Event("scroll", { bubbles: true }));
        await new Promise((resolve) => requestAnimationFrame(resolve));
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const scrollMs = performance.now() - scrollStart;

        const toggleStart = performance.now();
        f.toggleModuleExpansion("T", true);
        f.toggleModuleExpansion("T", true);
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const toggleMs = performance.now() - toggleStart;

        api.commands.interactionMode("read", false);
        const framePanel = document.getElementById("frame-panel");
        const headerToOpen = document.querySelector(".module-card .module-header");
        const frameStart = performance.now();
        if (headerToOpen) headerToOpen.click();
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const frameOpenMs = performance.now() - frameStart;
        const frameOpened = !!(framePanel && framePanel.classList.contains("is-open"));
        const frameTitle = (document.getElementById("frame-panel-title") || {}).textContent || "";

        const layout = f.buildLayout();
        return {
            scrollMs,
            toggleMs,
            frameOpenMs,
            frameOpened,
            frameTitle,
            totalNodes: Object.keys(layout.nodes).length,
            renderedCards: document.querySelectorAll(".module-card").length,
            maxRow: layout.maxRow,
            scrollTop: diagram.scrollTop,
            maxScrollTop,
        };
    });

    expect(metrics).not.toBeNull();
    expect(metrics.totalNodes).toBe(siblingCount + 1);
    expect(metrics.maxRow).toBeGreaterThan(500);
    expect(metrics.renderedCards).toBeLessThan(metrics.totalNodes);
    expect(metrics.scrollTop).toBeGreaterThan(metrics.maxScrollTop * 0.7);
    expect(metrics.frameOpened).toBeTruthy();
    expect(metrics.frameTitle.startsWith("Module:")).toBeTruthy();
    expect(metrics.scrollMs).toBeLessThan(900);
    expect(metrics.toggleMs).toBeLessThan(1600);
    expect(metrics.frameOpenMs).toBeLessThan(220);
    await expect(page.locator("#frame-panel")).toHaveClass(/is-open/);
    await expect(page.locator("#frame-panel-title")).toContainText("Module:");
});
