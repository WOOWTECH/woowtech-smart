import { readFile, mkdir, writeFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { performance } from "node:perf_hooks";
import { parseAllDocuments, stringify } from "yaml";
import { auditRetryPhase } from "./retry-receipt.mjs";

const visible = (id) => ({ assertVisible: { id } });
const hidden = (id) => ({ assertNotVisible: { id } });
const waitVisible = (id) => ({ extendedWaitUntil: { visible: { id }, timeout: 15000 } });

export function retryCommandTimeoutMs(platform, driverStartupTimeout = "300000") {
  if (platform === "android") return 180_000;
  if (platform !== "ios") throw new Error("UNSUPPORTED_RUNNER_PLATFORM");
  if (
    !/^[1-9][0-9]*$/.test(driverStartupTimeout) ||
    !Number.isSafeInteger(Number(driverStartupTimeout)) ||
    Number(driverStartupTimeout) > 300_000
  )
    throw new Error("INVALID_DRIVER_STARTUP_LIMIT");
  // Each CLI invocation can cold-start XCTest before executing any flow command.
  // Keep the UI waits unchanged and allow bounded journal finalization afterwards.
  return Number(driverStartupTimeout) + 180_000 + 30_000;
}

// Maestro's launcher can leave a JVM behind. Own a new process group so a timeout
// can terminate this invocation without signalling another team's runner.
export async function runRetryCommand(
  command,
  args,
  {
    cwd,
    env = process.env,
    timeoutMs = 180_000,
    killGraceMs = 2_000,
    maxOutputBytes = 16 * 1024 * 1024,
  } = {},
) {
  if (!["darwin", "linux"].includes(process.platform))
    throw new Error("UNSUPPORTED_RUNNER_PLATFORM");
  if (![timeoutMs, killGraceMs, maxOutputBytes].every((n) => Number.isSafeInteger(n) && n > 0))
    throw new Error("INVALID_PROCESS_LIMIT");
  const startedAt = performance.now();
  const completion = Promise.withResolvers();
  const child = spawn(command, args, {
    cwd,
    env,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const output = { stdout: [], stderr: [] };
  let outputBytes = 0;
  let termination = null;
  let requestedSignal = null;
  let spawnError = null;
  let escalation;
  let stopWait;
  let finished = false;
  const signalGroup = (signal) => {
    if (!child.pid) return;
    try {
      process.kill(-child.pid, signal);
    } catch (error) {
      if (error.code !== "ESRCH") spawnError = "CLEANUP_FAILED";
    }
  };
  const groupGone = () => {
    if (!child.pid) return true;
    try {
      process.kill(-child.pid, 0);
      return false;
    } catch (error) {
      return error.code === "ESRCH";
    }
  };
  const finish = async (code, signal, processClosed = true) => {
    if (finished) return;
    finished = true;
    clearTimeout(deadline);
    clearTimeout(escalation);
    clearTimeout(stopWait);
    process.off("SIGINT", cancelInterrupt);
    process.off("SIGTERM", cancelTerminate);
    // Also discard descendants which closed their inherited pipes before exit.
    signalGroup("SIGKILL");
    child.stdout.destroy();
    child.stderr.destroy();
    child.unref();
    const cleanupDeadline = Date.now() + 2_000;
    while (!groupGone() && Date.now() < cleanupDeadline)
      await new Promise((done) => setTimeout(done, 20));
    const cleanupComplete = processClosed && groupGone() && spawnError !== "CLEANUP_FAILED";
    let exitCode = Number.isInteger(code) ? code : 125;
    if (spawnError) exitCode = spawnError === "ENOENT" ? 127 : 126;
    if (termination === "timeout") exitCode = 124;
    if (termination === "output-limit") exitCode = 125;
    if (termination === "cancelled") exitCode = requestedSignal === "SIGINT" ? 130 : 143;
    let endedBy = signal ? "signal" : "exit";
    if (spawnError) endedBy = "spawn-error";
    if (termination) endedBy = termination;
    completion.resolve({
      exitCode: cleanupComplete ? exitCode : 125,
      processExitCode: code,
      signal,
      termination: endedBy,
      requestedSignal,
      cleanupComplete,
      timeoutMs,
      elapsedMs: Math.round(performance.now() - startedAt),
      stdout: Buffer.concat(output.stdout).toString("utf8"),
      stderr: Buffer.concat(output.stderr).toString("utf8"),
    });
  };
  const stop = (reason, requested = null) => {
    if (termination || finished) return;
    termination = reason;
    requestedSignal = requested;
    signalGroup("SIGTERM");
    escalation = setTimeout(() => signalGroup("SIGKILL"), killGraceMs);
    stopWait = setTimeout(() => finish(null, null, false), killGraceMs + 2_000);
  };
  const cancelInterrupt = () => stop("cancelled", "SIGINT");
  const cancelTerminate = () => stop("cancelled", "SIGTERM");
  process.on("SIGINT", cancelInterrupt);
  process.on("SIGTERM", cancelTerminate);
  const deadline = setTimeout(() => stop("timeout"), timeoutMs);
  for (const stream of ["stdout", "stderr"]) {
    child[stream].on("data", (chunk) => {
      const room = maxOutputBytes - outputBytes;
      if (room > 0) output[stream].push(chunk.subarray(0, room));
      outputBytes += Math.min(room, chunk.length);
      if (chunk.length > room) stop("output-limit");
    });
  }
  child.once("error", (error) => {
    spawnError = error.code;
  });
  child.once("close", (code, signal) => finish(code, signal));
  return completion.promise;
}

export async function verifyRetryDevice({ mode, platform, deviceId, owned, freeBytes, execute }) {
  if (!["recovered", "exhausted"].includes(mode)) throw new Error("UNKNOWN_RETRY_CASE");
  if (!owned || !deviceId) throw new Error("EXPLICIT_TEST_OWNED_SIMULATOR_REQUIRED");
  if (!Number.isFinite(freeBytes) || freeBytes < 5 * 1024 ** 3)
    throw new Error("RETRY_REQUIRES_5_GIB_FREE");
  if (platform === "ios") {
    const { stdout } = await execute(
      "xcrun",
      ["simctl", "list", "devices", "available", "--json"],
      { timeout: 15_000 },
    );
    const simulator = Object.values(JSON.parse(stdout).devices)
      .flat()
      .find((d) => d.udid === deviceId);
    if (simulator?.state !== "Booted") throw new Error("BOOTED_TEST_SIMULATOR_REQUIRED");
  } else if (platform === "android") {
    if (!/^emulator-[0-9]+$/.test(deviceId)) throw new Error("TEST_EMULATOR_REQUIRED");
    const { stdout } = await execute(
      "adb",
      ["-s", deviceId, "shell", "getprop", "ro.kernel.qemu"],
      { timeout: 15_000 },
    );
    if (stdout.trim() !== "1") throw new Error("TEST_EMULATOR_REQUIRED");
  } else throw new Error("UNKNOWN_PLATFORM");
}

function flowCommands(source) {
  const documents = parseAllDocuments(source);
  if (documents.length !== 2 || documents.some((d) => d.errors.length))
    throw new Error("INVALID_FLOW_SOURCE");
  const commands = documents[1].toJSON();
  if (!Array.isArray(commands)) throw new Error("INVALID_FLOW_SOURCE");
  return commands;
}

export function buildRetryPlans(settingsSource, helperSource) {
  const settings = flowCommands(settingsSource);
  const helper = flowCommands(helperSource);
  const start = settings.findIndex((c) => c.tapOn?.id === "welcome-direct-connection");
  const submit = settings.findIndex((c) => c.tapOn?.id === "direct-host-submit");
  const retry = settings.findIndex(
    (c) => c.repeat?.commands?.[0]?.runFlow === "retry-direct-connection.yaml",
  );
  const sidebarEnd = settings.findIndex((c) => c.tapOn?.id === "sidebar-settings");
  const waitBeforeRetry = settings[retry - 1]?.extendedWaitUntil;
  if (
    start < 0 ||
    submit <= start ||
    retry <= submit ||
    sidebarEnd <= retry + 2 ||
    settings[retry].repeat.times !== 2 ||
    waitBeforeRetry?.notVisible?.id !== "welcome-screen" ||
    waitBeforeRetry.optional !== true ||
    settings[retry + 1]?.extendedWaitUntil?.notVisible?.id !== "welcome-screen" ||
    helper[0]?.runFlow?.when?.visible !== "Connection failed"
  )
    throw new Error("FLOW_SOURCE_CHANGED");
  const sidebar = settings.slice(retry + 2, sidebarEnd);
  const runRetry = { runFlow: "retry-direct-connection.yaml" };
  // Each setup phase is a fresh Maestro run; on iOS its new driver can swallow the first tap.
  // Like the production sidebar commands, tap again only while the sidebar is still in the
  // wrong state, so a tap that did land is never undone.
  const toggle = (open) => ({
    runFlow: {
      when: { [open ? "notVisible" : "visible"]: { id: "sidebar-settings" } },
      commands: [{ tapOn: { id: "menu-button" } }],
    },
  });
  const prepare = (open) => [
    toggle(open),
    "waitForAnimationToEnd",
    toggle(open),
    "waitForAnimationToEnd",
    open ? visible("sidebar-settings") : hidden("sidebar-settings"),
  ];
  return {
    "first-failure": [
      { launchApp: { clearState: false } },
      { extendedWaitUntil: { visible: { id: "welcome-open-settings" }, timeout: 60000 } },
      ...settings.slice(start, submit + 1),
      // Preserve the production wait and wide-layout alert dismissal. Neither is failure proof.
      settings[retry - 1],
      helper[0],
      { extendedWaitUntil: { visible: { id: "direct-host-connection-error" }, timeout: 30000 } },
      visible("welcome-screen"),
    ],
    recovered: [runRetry, settings[retry + 1]],
    exhausted: [
      {
        repeat: {
          times: settings[retry].repeat.times,
          commands: [runRetry, helper[0], waitVisible("direct-host-connection-error")],
        },
      },
      visible("welcome-screen"),
    ],
    "sidebar-open-setup": prepare(true),
    "sidebar-open": [visible("sidebar-settings"), ...sidebar, visible("sidebar-settings")],
    "sidebar-closed-setup": prepare(false),
    "sidebar-closed": [hidden("sidebar-settings"), ...sidebar, visible("sidebar-settings")],
  };
}

export async function writeRetryPlans(sourceDir, evidence, platform = "android") {
  if (!["android", "ios"].includes(platform)) throw new Error("UNSUPPORTED_RUNNER_PLATFORM");
  const names = ["settings-native.yaml", "retry-direct-connection.yaml"];
  const sources = await Promise.all(names.map((n) => readFile(path.join(sourceDir, n), "utf8")));
  const plans = buildRetryPlans(...sources);
  const directory = path.join(evidence, "retry-flows");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeFile(path.join(directory, names[1]), sources[1], { mode: 0o600 });
  for (const [phase, commands] of Object.entries(plans)) {
    // A new Maestro invocation reinstalls its iOS driver, losing the permission
    // handler set by the first launchApp. Configure this driver without relaunching
    // the app or changing the production retry/sidebar commands.
    const phaseCommands =
      platform === "ios"
        ? [{ setPermissions: { permissions: { notifications: "allow" } } }, ...commands]
        : commands;
    await writeFile(
      path.join(directory, `${phase}.yaml`),
      stringify({ appId: "${APP_ID}" }) + "---\n" + stringify(phaseCommands),
      { mode: 0o600 },
    );
  }
  const manifest = Object.fromEntries(
    names.map((n, i) => [n, createHash("sha256").update(sources[i]).digest("hex")]),
  );
  await writeFile(
    path.join(directory, "source-sha256.json"),
    JSON.stringify(manifest, null, 2) + "\n",
    { mode: 0o600 },
  );
  return directory;
}

// A private directory is created for each phase. Never guess among multiple old receipts.
export async function readPhaseReceipt(directory) {
  const found = [];
  async function walk(dir, depth = 0) {
    if (depth > 6) throw new Error("RECEIPT_DEPTH_EXCEEDED");
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(file, depth + 1);
      else if (entry.isFile() && entry.name === "commands.json") found.push(file);
    }
  }
  await walk(directory);
  if (found.length !== 1) throw new Error("AMBIGUOUS_OR_MISSING_RECEIPT");
  if ((await stat(found[0])).size > 16 * 1024 * 1024) throw new Error("RECEIPT_TOO_LARGE");
  return JSON.parse(await readFile(found[0], "utf8"));
}

function trafficObserved(before, after, mode) {
  const validCounters = (snapshot) =>
    snapshot?.closed === false &&
    ["rejected", "forwarded", "generation"].every(
      (key) => Number.isSafeInteger(snapshot[key]) && snapshot[key] >= 0,
    );
  if (!validCounters(before) || !validCounters(after) || before.blocked !== true) return false;
  if (before.generation !== after.generation || after.rejected < before.rejected) return false;
  if (mode === "recovered") return after.blocked === false && after.forwarded > before.forwarded;
  return (
    after.blocked === true &&
    after.rejected > before.rejected &&
    after.forwarded === before.forwarded
  );
}

export async function runRetryValidation({ mode, gate, runPhase }) {
  if (!["recovered", "exhausted"].includes(mode)) throw new Error("UNKNOWN_RETRY_CASE");
  const result = {
    mode,
    passed: false,
    phases: {},
    gate: [],
    failedPhase: null,
    failedReason: null,
  };
  let phase = "first-failure";
  async function check(name, trafficBefore) {
    phase = name;
    const receipt = await runPhase(name);
    const audit = auditRetryPhase({ phase: name, ...receipt });
    result.phases[name] = audit;
    if (!audit.passed) throw new Error("PHASE_NOT_PROVEN");
    if (trafficBefore) {
      const trafficAfter = gate.snapshot();
      result.gate.push(trafficAfter);
      if (!trafficObserved(trafficBefore, trafficAfter, name))
        throw new Error("FAULT_TRAFFIC_NOT_PROVEN");
    }
  }
  try {
    gate.block();
    const initial = gate.snapshot();
    result.gate.push(initial);
    await check("first-failure", initial);
    // An unreadable, incomplete or merely successful first receipt cannot reach allow().
    const afterFailure = result.gate.at(-1);
    if (mode === "recovered") gate.allow();
    await check(mode, afterFailure);
    if (mode === "recovered") {
      for (const sidebar of ["sidebar-open", "sidebar-closed"]) {
        phase = `${sidebar}-setup`;
        const setup = await runPhase(phase);
        if (setup.exitCode !== 0 || !Array.isArray(setup.commands) || setup.commands.length === 0)
          throw new Error("SIDEBAR_SETUP_FAILED");
        await check(sidebar);
      }
    }
    result.passed = true;
  } catch (error) {
    result.failedPhase = phase;
    result.failedReason = [
      "PHASE_NOT_PROVEN",
      "FAULT_TRAFFIC_NOT_PROVEN",
      "SIDEBAR_SETUP_FAILED",
    ].includes(error?.message)
      ? error.message
      : "PHASE_EXECUTION_FAILED";
  } finally {
    result.gate.push(gate.snapshot());
  }
  return result;
}
