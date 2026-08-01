const path = require("node:path");

module.exports = async function globalSetup() {
    const { writeTestFlow } = await import("../test/build-test-flow.mjs");
    await writeTestFlow(path.resolve(__dirname, "../test-results/flowjob-test-harness.html"));
};
