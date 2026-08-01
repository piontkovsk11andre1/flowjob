const { defineConfig, devices } = require("@playwright/test");

module.exports = defineConfig({
    testDir: "./playwright",
    globalSetup: "./playwright/global-setup.js",
    timeout: 30000,
    expect: {
        timeout: 7000,
    },
    fullyParallel: true,
    reporter: "list",
    use: {
        trace: "on-first-retry",
    },
    projects: [
        {
            name: "chromium-desktop",
            use: {
                ...devices["Desktop Chrome"],
                viewport: { width: 1366, height: 900 },
            },
        },
        {
            name: "chromium-mobile",
            use: {
                ...devices["Pixel 5"],
            },
        },
    ],
});
