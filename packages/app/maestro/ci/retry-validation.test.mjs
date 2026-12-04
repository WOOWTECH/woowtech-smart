import assert from "node:assert/strict";
import test from "node:test";
import http from "node:http";
import { once } from "node:events";
import { performance } from "node:perf_hooks";
import { startFaultGate } from "./fault-gate.mjs";
import { mkdtemp, readFile, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseAllDocuments } from "yaml";
import {
  buildRetryPlans,
  writeRetryPlans,
  readPhaseReceipt,
  runRetryValidation,
  verifyRetryDevice,
  runRetryCommand,
  retryCommandTimeoutMs,
} from "./retry-validation.mjs";

const sourceDir = fileURLToPath(new URL(".", import.meta.url));

test("iOS command budget includes bounded driver startup before the unchanged flow budget", () => {
  assert.equal(retryCommandTimeoutMs("android", "300000"), 180_000);
  assert.equal(retryCommandTimeoutMs("ios", "300000"), 510_000);
  assert.equal(retryCommandTimeoutMs("ios", "90000"), 300_000);
  assert.equal(retryCommandTimeoutMs("ios"), 510_000);
  for (const value of ["0", "300001", "Infinity", "-1", "1e5", "", " 300000"])
    assert.throws(() => retryCommandTimeoutMs("ios", value), /INVALID_DRIVER_STARTUP_LIMIT/);
  assert.throws(() => retryCommandTimeoutMs("device"), /UNSUPPORTED_RUNNER_PLATFORM/);
});

test("phase process retains real success and failure exits with private captured output", async () => {
  for (const code of [0, 7]) {
    const result = await runRetryCommand(
      process.execPath,
      ["-e", `process.stdout.write('out');process.stderr.write('err');process.exitCode=${code}`],
      { timeoutMs: 2_000 },
    );
    assert.equal(result.exitCode, code);
    assert.equal(result.processExitCode, code);
    assert.equal(result.termination, "exit");
    assert.equal(result.stdout, "out");
    assert.equal(result.stderr, "err");
    assert.equal(result.cleanupComplete, true);
    assert.equal(result.timeoutMs, 2_000);
    assert.ok(result.elapsedMs >= 0 && result.elapsedMs < 2_000);
  }
});

test("missing executable is a startup failure instead of a timeout", async () => {
  const result = await runRetryCommand("/nonexistent-phone-maestro-fixture", [], {
    timeoutMs: 2_000,
  });
  assert.equal(result.exitCode, 127);
  assert.equal(result.termination, "spawn-error");
  assert.equal(result.cleanupComplete, true);
});

test("timeout escalates for an uncooperative process and its inherited-pipe descendant", async () => {
  const started = performance.now();
  const descendant =
    "process.on('SIGTERM',()=>{});process.stdout.write(String(process.pid)+'\\n');setInterval(()=>{},1000)";
  const result = await runRetryCommand(
    process.execPath,
    [
      "-e",
      `
    const {spawn}=require('node:child_process');
    process.on('SIGTERM',()=>{});
    const child=spawn(process.execPath,['-e',${JSON.stringify(descendant)}],{stdio:['ignore','inherit','inherit']});
    process.stdout.write(String(process.pid)+'\\n');
    setInterval(()=>{},1000);
  `,
    ],
    { timeoutMs: 1_000, killGraceMs: 100 },
  );
  assert.equal(result.exitCode, 124);
  assert.equal(result.termination, "timeout");
  assert.equal(result.signal, "SIGKILL");
  assert.equal(result.stderr, "");
  assert.equal(result.cleanupComplete, true);
  const pids = result.stdout.trim().split("\n").map(Number);
  assert.equal(result.timeoutMs, 1_000);
  assert.ok(result.elapsedMs >= result.timeoutMs);
  assert.equal(pids.length, 2);
  for (const pid of pids) assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
  assert.ok(performance.now() - started < 5_000);
});

test("a successful launcher cannot leave its background process running", async () => {
  const result = await runRetryCommand(
    process.execPath,
    [
      "-e",
      `
    const {spawn}=require('node:child_process');
    const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});
    process.stdout.write(String(child.pid));child.unref();
  `,
    ],
    { timeoutMs: 2_000 },
  );
  assert.equal(result.exitCode, 0);
  assert.equal(result.cleanupComplete, true);
  assert.throws(() => process.kill(Number(result.stdout), 0), { code: "ESRCH" });
});

test("combined stdout and stderr stay bounded and overflow is not a timeout", async () => {
  const result = await runRetryCommand(
    process.execPath,
    [
      "-e",
      `
    process.stdout.write('x'.repeat(768));process.stderr.write('y'.repeat(768));setInterval(()=>{},1000);
  `,
    ],
    { timeoutMs: 2_000, killGraceMs: 100, maxOutputBytes: 1024 },
  );
  assert.equal(result.exitCode, 125);
  assert.equal(result.termination, "output-limit");
  assert.equal(result.cleanupComplete, true);
  assert.equal(Buffer.byteLength(result.stdout + result.stderr), 1024);
});

test("cancelling the controller cleans its owned group and reports a distinct interruption", async () => {
  const moduleUrl = new URL("./retry-validation.mjs", import.meta.url).href;
  const childSource =
    "process.on('SIGTERM',()=>{});process.stdout.write(String(process.pid));setInterval(()=>{},1000)";
  const source = `
    import {runRetryCommand} from ${JSON.stringify(moduleUrl)};
    const result=runRetryCommand(process.execPath,['-e',${JSON.stringify(childSource)}],{timeoutMs:2000,killGraceMs:100});
    setTimeout(()=>process.kill(process.pid,'SIGTERM'),500);
    console.log(JSON.stringify(await result));
  `;
  const outer = await runRetryCommand(process.execPath, ["--input-type=module", "-e", source], {
    timeoutMs: 5000,
  });
  assert.equal(outer.exitCode, 0);
  const result = JSON.parse(outer.stdout);
  assert.equal(result.exitCode, 143);
  assert.equal(result.termination, "cancelled");
  assert.equal(result.requestedSignal, "SIGTERM");
  assert.equal(result.cleanupComplete, true);
  assert.match(result.stdout, /^[0-9]+$/);
  assert.throws(() => process.kill(Number(result.stdout), 0), { code: "ESRCH" });
});
const tap = (id) => ({ tapOnElement: { selector: { idRegex: id } } });
const assertion = (id, visibility = "visible") => ({
  assertConditionCommand: { condition: { [visibility]: { idRegex: id } }, optional: false },
});
const receipt = (commands) => ({
  exitCode: 0,
  commands: commands.map((command, sequenceNumber) => ({
    command,
    metadata: { status: "COMPLETED", sequenceNumber },
  })),
});
const success = {
  "first-failure": receipt([
    tap("direct-host-submit"),
    assertion("direct-host-connection-error"),
    assertion("welcome-screen"),
  ]),
  recovered: receipt([tap("direct-host-submit"), assertion("welcome-screen", "notVisible")]),
  exhausted: receipt([
    tap("direct-host-submit"),
    assertion("direct-host-connection-error"),
    tap("direct-host-submit"),
    assertion("direct-host-connection-error"),
    assertion("welcome-screen"),
  ]),
  "sidebar-open-setup": receipt([assertion("sidebar-settings")]),
  "sidebar-open": receipt([assertion("sidebar-settings"), assertion("sidebar-settings")]),
  "sidebar-closed-setup": receipt([assertion("sidebar-settings", "notVisible")]),
  "sidebar-closed": receipt([
    assertion("sidebar-settings", "notVisible"),
    tap("menu-button"),
    assertion("sidebar-settings"),
  ]),
};
function fakeGate() {
  let blocked = true;
  let allowed = 0;
  let rejected = 0;
  let forwarded = 0;
  let generation = 0;
  return {
    block: () => {
      blocked = true;
      generation++;
    },
    allow: () => {
      allowed++;
      blocked = false;
    },
    observe: (phase) => {
      if (phase === "first-failure" || phase === "exhausted") rejected++;
      if (phase === "recovered") forwarded++;
    },
    snapshot: () => ({ blocked, allowed, rejected, forwarded, generation, closed: false }),
  };
}

test("controller opens only after failure evidence, then checks recovery and both sidebar states", async () => {
  const gate = fakeGate();
  const phases = [];
  const result = await runRetryValidation({
    mode: "recovered",
    gate,
    runPhase: async (phase) => {
      phases.push(phase);
      assert.equal(gate.snapshot().blocked, phase === "first-failure");
      gate.observe(phase);
      return success[phase];
    },
  });
  assert.equal(result.passed, true);
  assert.equal(gate.snapshot().allowed, 1);
  assert.deepEqual(phases, [
    "first-failure",
    "recovered",
    "sidebar-open-setup",
    "sidebar-open",
    "sidebar-closed-setup",
    "sidebar-closed",
  ]);
});

test("missing or failed initial evidence never opens the gate or runs a retry", async () => {
  for (const initial of [
    { exitCode: 0, commands: null },
    { ...success["first-failure"], exitCode: 124 },
    success.recovered,
  ]) {
    const gate = fakeGate();
    const phases = [];
    const result = await runRetryValidation({
      mode: "recovered",
      gate,
      runPhase: async (phase) => {
        phases.push(phase);
        return initial;
      },
    });
    assert.equal(result.passed, false);
    assert.equal(result.failedPhase, "first-failure");
    assert.equal(gate.snapshot().allowed, 0);
    assert.deepEqual(phases, ["first-failure"]);
  }
});

test("exhaustion keeps the transport blocked through both retries and never opens sidebars", async () => {
  const gate = fakeGate();
  const phases = [];
  const result = await runRetryValidation({
    mode: "exhausted",
    gate,
    runPhase: async (phase) => {
      phases.push(phase);
      assert.equal(gate.snapshot().blocked, true);
      gate.observe(phase);
      return success[phase];
    },
  });
  assert.equal(result.passed, true);
  assert.equal(gate.snapshot().allowed, 0);
  assert.deepEqual(phases, ["first-failure", "exhausted"]);
});

test("recovery timeout stops before sidebar work and retains the failed phase", async () => {
  const phases = [];
  const gate = fakeGate();
  const result = await runRetryValidation({
    mode: "recovered",
    gate,
    runPhase: async (phase) => {
      phases.push(phase);
      if (phase === "recovered") throw new Error("fixture timeout");
      gate.observe(phase);
      return success[phase];
    },
  });
  assert.equal(result.passed, false);
  assert.equal(result.failedPhase, "recovered");
  assert.deepEqual(phases, ["first-failure", "recovered"]);
});

test("missing setup evidence stops before claiming already-open sidebar coverage", async () => {
  const phases = [];
  const gate = fakeGate();
  const result = await runRetryValidation({
    mode: "recovered",
    gate,
    runPhase: async (phase) => {
      phases.push(phase);
      gate.observe(phase);
      return phase.endsWith("-setup") ? { exitCode: 0, commands: null } : success[phase];
    },
  });
  assert.equal(result.passed, false);
  assert.equal(result.failedPhase, "sidebar-open-setup");
  assert.equal(phases.includes("sidebar-open"), false);
});

test("plans reuse actual production retry and sidebar commands without resetting app data", async (t) => {
  const settings = await readFile(path.join(sourceDir, "settings-native.yaml"), "utf8");
  const helper = await readFile(path.join(sourceDir, "retry-direct-connection.yaml"), "utf8");
  const plans = buildRetryPlans(settings, helper);
  assert.equal(plans.recovered[0].runFlow, "retry-direct-connection.yaml");
  assert.equal(plans.exhausted[0].repeat.times, 2);
  assert.equal(plans["first-failure"][0].launchApp.clearState, false);
  assert.equal(
    plans["sidebar-open"].filter((c) => c.runFlow?.when?.notVisible?.id === "sidebar-settings")
      .length,
    2,
  );
  assert.throws(
    () => buildRetryPlans(settings.replace("times: 2", "times: 3"), helper),
    /FLOW_SOURCE_CHANGED/,
  );
  const dir = await mkdtemp(path.join(tmpdir(), "phone-retry-plans-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const flowDir = await writeRetryPlans(sourceDir, dir);
  assert.equal(await readFile(path.join(flowDir, "retry-direct-connection.yaml"), "utf8"), helper);
  const hashes = JSON.parse(await readFile(path.join(flowDir, "source-sha256.json"), "utf8"));
  assert.match(hashes["settings-native.yaml"], /^[0-9a-f]{64}$/);
});

test("each fresh iOS phase driver gets notification handling without relaunching the app", async (t) => {
  const plans = buildRetryPlans(
    await readFile(path.join(sourceDir, "settings-native.yaml"), "utf8"),
    await readFile(path.join(sourceDir, "retry-direct-connection.yaml"), "utf8"),
  );
  for (const platform of ["android", "ios"]) {
    const dir = await mkdtemp(path.join(tmpdir(), "phone-retry-permissions-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const flows = await writeRetryPlans(sourceDir, dir, platform);
    for (const [phase, expected] of Object.entries(plans)) {
      const documents = parseAllDocuments(
        await readFile(path.join(flows, `${phase}.yaml`), "utf8"),
      );
      const commands = documents[1].toJSON();
      if (platform === "ios")
        assert.deepEqual(commands.shift(), {
          setPermissions: { permissions: { notifications: "allow" } },
        });
      // No extra app launch/reset, relaxed assertion, menu tap or connection retry.
      assert.deepEqual(commands, expected);
    }
  }
});

test("wide-layout exhaustion dismisses each new alert before asserting the inline failure", async () => {
  const plans = buildRetryPlans(
    await readFile(path.join(sourceDir, "settings-native.yaml"), "utf8"),
    await readFile(path.join(sourceDir, "retry-direct-connection.yaml"), "utf8"),
  );
  const commands = plans.exhausted[0].repeat.commands;
  // The production retry can raise a fresh alert; reading the inline label is then blocked.
  let alertVisible = false;
  for (const command of commands) {
    if (command.runFlow === "retry-direct-connection.yaml") alertVisible = true;
    if (command.runFlow?.when?.visible === "Connection failed") alertVisible = false;
    if (command.extendedWaitUntil?.visible?.id === "direct-host-connection-error")
      assert.equal(alertVisible, false);
  }
});

test("successful UI receipts cannot pass when the app never contacts the fault gate", async () => {
  const gate = fakeGate();
  const phases = [];
  const result = await runRetryValidation({
    mode: "recovered",
    gate,
    runPhase: async (phase) => {
      phases.push(phase);
      return success[phase];
    },
  });
  assert.equal(result.passed, false);
  assert.equal(result.failedPhase, "first-failure");
  assert.equal(result.failedReason, "FAULT_TRAFFIC_NOT_PROVEN");
  assert.equal(gate.snapshot().allowed, 0);
  assert.deepEqual(phases, ["first-failure"]);
});

test("recovery requires new forwarded traffic and exhaustion must stay blocked", async () => {
  for (const mode of ["recovered", "exhausted"]) {
    const gate = fakeGate();
    const result = await runRetryValidation({
      mode,
      gate,
      runPhase: async (phase) => {
        if (phase === "first-failure") gate.observe(phase);
        if (phase === "exhausted") {
          gate.observe(phase);
          gate.allow();
        }
        return success[phase];
      },
    });
    assert.equal(result.passed, false);
    assert.equal(result.failedPhase, mode);
    assert.equal(result.failedReason, "FAULT_TRAFFIC_NOT_PROVEN");
  }
});

test("invalid gate counters cannot release the transport after a successful failure receipt", async () => {
  for (const rejected of [undefined, NaN, -1]) {
    const gate = fakeGate();
    const snapshot = gate.snapshot;
    gate.snapshot = () => ({ ...snapshot(), rejected });
    const result = await runRetryValidation({
      mode: "recovered",
      gate,
      runPhase: async (phase) => {
        gate.observe(phase);
        return success[phase];
      },
    });
    assert.equal(result.passed, false);
    assert.equal(gate.snapshot().allowed, 0);
  }
});

function getLoopback(port) {
  return new Promise((resolve, reject) => {
    const request = http.get({ host: "127.0.0.1", port, path: "/", agent: false }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () =>
        resolve({ status: response.statusCode, bytes: Buffer.concat(chunks) }),
      );
      response.on("error", reject);
    });
    request.on("error", reject);
    request.setTimeout(2000, () => request.destroy(new Error("LOCAL_FIXTURE_TIMEOUT")));
  });
}

test("controller couples real rejected and recovered HTTP traffic to separately audited UI receipts", async (t) => {
  let upstreamRequests = 0;
  const bytes = Buffer.from([0, 13, 10, 255, 65]);
  const server = http.createServer((_request, response) => {
    upstreamRequests++;
    response.writeHead(200, { "Content-Type": "application/octet-stream" });
    response.end(bytes);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  for (const mode of ["recovered", "exhausted"]) {
    const gate = await startFaultGate({ targetPort: server.address().port });
    const requestsBefore = upstreamRequests;
    try {
      const result = await runRetryValidation({
        mode,
        gate,
        runPhase: async (phase) => {
          if (phase === "first-failure" || phase === "exhausted") {
            // Multiple socket attempts are intentionally not equated to UI taps.
            for (let i = 0; i < 3; i++) await assert.rejects(getLoopback(gate.port));
          } else if (phase === "recovered") {
            const response = await getLoopback(gate.port);
            assert.equal(response.status, 200);
            assert.deepEqual(response.bytes, bytes);
          }
          return success[phase]; // UI receipts remain synthetic: no Maestro or device is used.
        },
      });
      assert.equal(result.passed, true);
      assert.equal(upstreamRequests - requestsBefore, mode === "recovered" ? 1 : 0);
    } finally {
      await gate.close();
    }
    assert.equal(gate.snapshot().closed, true);
    await assert.rejects(getLoopback(gate.port));
  }
});

test("receipt collection rejects missing, ambiguous and truncated files instead of reporting zero events", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "phone-retry-receipts-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await assert.rejects(readPhaseReceipt(dir), /AMBIGUOUS_OR_MISSING_RECEIPT/);
  await mkdir(path.join(dir, "phase"));
  const file = path.join(dir, "phase", "commands.json");
  await writeFile(file, JSON.stringify(success.recovered.commands));
  assert.deepEqual(await readPhaseReceipt(dir), success.recovered.commands);
  await writeFile(file, "[");
  await assert.rejects(readPhaseReceipt(dir));
  await writeFile(path.join(dir, "commands.json"), "[]");
  await assert.rejects(readPhaseReceipt(dir), /AMBIGUOUS_OR_MISSING_RECEIPT/);
});

const preflight = {
  mode: "recovered",
  platform: "android",
  deviceId: "emulator-5554",
  owned: true,
  freeBytes: 5 * 1024 ** 3,
};
test("disk and ownership failures stop before any device command", async () => {
  const execute = async () => {
    assert.fail("must not query or operate a device");
  };
  for (const patch of [
    { freeBytes: 5 * 1024 ** 3 - 1 },
    { freeBytes: NaN },
    { owned: false },
    { deviceId: "" },
    { deviceId: "physical-device" },
  ]) {
    await assert.rejects(verifyRetryDevice({ ...preflight, ...patch, execute }));
  }
});

test("preflight queries only the selected emulator and refuses a physical Android result", async () => {
  const execute = async (bin, args) => {
    assert.equal(bin, "adb");
    assert.deepEqual(args, ["-s", "emulator-5554", "shell", "getprop", "ro.kernel.qemu"]);
    return { stdout: "1\n" };
  };
  await verifyRetryDevice({ ...preflight, execute });
  await assert.rejects(
    verifyRetryDevice({ ...preflight, execute: async () => ({ stdout: "0" }) }),
    /TEST_EMULATOR_REQUIRED/,
  );
});

test("iOS preflight accepts a booted Simulator entry only, never an absent physical identifier", async () => {
  const execute = async () => ({
    stdout: JSON.stringify({
      devices: {
        runtime: [
          { udid: "sim-1", state: "Booted" },
          { udid: "sim-2", state: "Shutdown" },
        ],
      },
    }),
  });
  await verifyRetryDevice({ ...preflight, platform: "ios", deviceId: "sim-1", execute });
  for (const deviceId of ["sim-2", "physical-device"])
    await assert.rejects(
      verifyRetryDevice({ ...preflight, platform: "ios", deviceId, execute }),
      /BOOTED_TEST_SIMULATOR_REQUIRED/,
    );
});
