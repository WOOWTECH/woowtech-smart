"use strict";

// Manual-only proof for disposable CI runners. Launch the published old desktop, ask its own
// bridge to check/download, then invoke its normal install-and-restart command. The surrounding
// runner verifies the installed version, restarted process and seeded user data independently.
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const smoke = require("./packaged-app-smoke.js");

async function updateRunningApp({ page, child, stdout, stderr }) {
  const oldVersion = process.env.FROM_VERSION;
  const newVersion = process.env.TO_VERSION;
  if (process.env.CI !== "true" || !process.env.RUNNER_TEMP || !oldVersion || !newVersion) {
    throw new Error("Run only on a disposable CI runner with explicit versions");
  }
  const deadline = Date.now() + 10 * 60_000;
  const runtime = await page.evaluate(() => window.paseoDesktop.invoke("desktop_get_runtime_info"));
  if (runtime.appVersion !== oldVersion) throw new Error(`Wrong running version: ${runtime.appVersion}`);
  let last;
  while (Date.now() < deadline) {
    last = await page.evaluate(() => window.paseoDesktop.invoke("check_app_update", {
      releaseChannel: "stable", intent: "manual",
    }));
    if (last.currentVersion !== oldVersion) throw new Error(`Unexpected current version: ${last.currentVersion}`);
    if (last.hasUpdate && last.readyToInstall && last.latestVersion === newVersion) break;
    if (last.errorMessage) console.log(`UPDATE_CHECK_ERROR: ${last.errorMessage}`);
    await delay(5000);
  }
  if (!last?.readyToInstall || last.latestVersion !== newVersion) {
    throw new Error(`Updater did not prepare target: ${JSON.stringify(last)}`);
  }
  console.log(`UPDATE_READY old=${oldVersion} target=${newVersion} pid=${child.pid}`);
  fs.writeFileSync(`${process.env.RUNNER_TEMP}/updater-original-pid.txt`, String(child.pid));
  try {
    const result = await page.evaluate(() => window.paseoDesktop.invoke("install_app_update", { releaseChannel: "stable" }));
    console.log(`INSTALL_REQUEST_RESULT ${JSON.stringify(result)}`);
    if (result && result.installed === false) throw new Error(`Install refused: ${result.message}`);
  } catch (error) {
    if (child.exitCode === null && !/closed|destroyed|context/i.test(String(error))) throw error;
    console.log(`INSTALL_REQUEST_CONNECTION_CLOSED ${String(error)}`);
  }
  if (child.exitCode === null && child.signalCode === null) {
    await Promise.race([new Promise((resolve) => child.once("exit", resolve)), delay(120_000)]);
  }
  if (child.exitCode === null && child.signalCode === null) {
    console.error(`UPDATER_TIMEOUT_STDOUT ${stdout.join("").slice(-16000)}`);
    console.error(`UPDATER_TIMEOUT_STDERR ${stderr.join("").slice(-16000)}`);
    throw new Error("Original app did not exit after install request within 120 seconds");
  }
  console.log(`ORIGINAL_APP_EXITED code=${child.exitCode} signal=${child.signalCode}`);
}

async function main() {
  const app = process.env.PROOF_APP;
  const oldVersion = process.env.FROM_VERSION;
  const newVersion = process.env.TO_VERSION;
  if (!process.env.CI || !process.env.RUNNER_TEMP || !app || !oldVersion || !newVersion) {
    throw new Error("Run only on a disposable CI runner with explicit app and versions");
  }
  const cdpPort = await smoke.reserveLocalTcpPort();
  const daemonPort = await smoke.reserveLocalTcpPort();
  const exe = smoke.getExecutablePath(app);
  smoke.assertExecutable(exe, "Published old app executable");
  const env = {
    ...process.env,
    PASEO_LISTEN: `127.0.0.1:${daemonPort}`,
    PASEO_ELECTRON_FLAGS: `--remote-debugging-address=127.0.0.1 --remote-debugging-port=${cdpPort}`,
  };
  const child = spawn(exe, [], { env, stdio: ["ignore", "pipe", "pipe"] });
  const stdout = [];
  const stderr = [];
  child.stdout.on("data", (chunk) => stdout.push(String(chunk)));
  child.stderr.on("data", (chunk) => stderr.push(String(chunk)));
  const deadline = Date.now() + 10 * 60_000;
  let browser;
  try {
    browser = await smoke.connectToPackagedApp({
      child, cdpPort, stdout, stderr, deadline,
      userData: process.env.RUNNER_TEMP, daemonHome: process.env.RUNNER_TEMP,
    });
    const page = await smoke.waitForPackagedAppPage(browser, deadline);
    await smoke.assertPackagedRendererLoaded(page, deadline);
    const runtime = await page.evaluate(() => window.paseoDesktop.invoke("desktop_get_runtime_info"));
    if (runtime.appVersion !== oldVersion) throw new Error(`Wrong running version: ${runtime.appVersion}`);
    let last;
    while (Date.now() < deadline) {
      last = await page.evaluate(() => window.paseoDesktop.invoke("check_app_update", {
        releaseChannel: "stable", intent: "manual",
      }));
      if (last.currentVersion !== oldVersion) throw new Error(`Unexpected current version: ${last.currentVersion}`);
      if (last.hasUpdate && last.readyToInstall && last.latestVersion === newVersion) break;
      if (last.errorMessage) console.log(`UPDATE_CHECK_ERROR: ${last.errorMessage}`);
      await delay(5000);
    }
    if (!last?.readyToInstall || last.latestVersion !== newVersion) {
      throw new Error(`Updater did not prepare target: ${JSON.stringify(last)}`);
    }
    console.log(`UPDATE_READY old=${oldVersion} target=${newVersion} pid=${child.pid}`);
    fs.writeFileSync(`${process.env.RUNNER_TEMP}/updater-original-pid.txt`, String(child.pid));
    // The IPC connection can close before its promise resolves because the app quits to install.
    try {
      const result = await page.evaluate(() => window.paseoDesktop.invoke("install_app_update", { releaseChannel: "stable" }));
      console.log(`INSTALL_REQUEST_RESULT ${JSON.stringify(result)}`);
      if (result && result.installed === false) throw new Error(`Install refused: ${result.message}`);
    } catch (error) {
      if (child.exitCode === null && !/closed|destroyed|context/i.test(String(error))) throw error;
      console.log(`INSTALL_REQUEST_CONNECTION_CLOSED ${String(error)}`);
    }
    await Promise.race([new Promise((resolve) => child.once("exit", resolve)), delay(120_000)]);
    if (child.exitCode === null && child.signalCode === null) {
      console.error(`UPDATER_TIMEOUT_STDOUT ${stdout.join("").slice(-16000)}`);
      console.error(`UPDATER_TIMEOUT_STDERR ${stderr.join("").slice(-16000)}`);
      throw new Error("Original app did not exit after install request within 120 seconds");
    }
    console.log(`ORIGINAL_APP_EXITED code=${child.exitCode} signal=${child.signalCode}`);
  } finally {
    await browser?.close().catch(() => {});
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }
}
if (require.main === module) main().catch((error) => { console.error(error.stack || error); process.exitCode = 1; });
module.exports = { updateRunningApp };
