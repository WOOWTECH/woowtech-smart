import { execFile } from "node:child_process";
import { copyFile, mkdtemp, mkdir, writeFile, statfs } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { startFaultGate } from "./fault-gate.mjs";
import {
  readPhaseReceipt,
  runRetryValidation,
  runRetryCommand,
  writeRetryPlans,
  verifyRetryDevice,
  retryCommandTimeoutMs,
} from "./retry-validation.mjs";
// The app package is CommonJS; tsx exposes its TypeScript fixture through require.
const require = createRequire(import.meta.url);
const { startIsolatedHostDaemon } = require("../../e2e/support/helpers/isolated-host-daemon.ts");
const { appliedBrand } = require("../../../../woowtech/brands/index.cjs");
if (typeof startIsolatedHostDaemon !== "function") throw new Error("Host fixture did not load");
// Chat flow only: the same mock-provider seeding the browser tests use.
const seedMockAgent = process.env.SEED_MOCK_AGENT === "1";
// The iPad flow also checks a History row waiting for approval (ipad-history-pending.yaml).
const ipadFlow = process.env.MAESTRO_FLOW === "ipad-touch-layout.yaml";
const mockAgentHelpers =
  seedMockAgent || ipadFlow ? require("../../e2e/support/helpers/mock-agent.ts") : null;
const hostRoutes = seedMockAgent ? require("../../src/utils/host-routes.ts") : null;
// One word and digits: Maestro inputText and text matching both treat it literally.
const CHAT_PROMPT = "woowchat4321";
if (process.argv.includes("--check")) {
  console.log("Native test runner and isolated host fixture loaded.");
  process.exit(0);
}

const execute = promisify(execFile);
const FLOW_CHECKS = {
  "settings-native.yaml": [
    "native settings navigation",
    "terminal preference survives restart",
    "direct host connection",
    "devices and plugin gallery",
    "built-in Tasks settings",
    "native Tasks lane selection",
    "notification settings name the Tasks board",
  ],
  "chat-native.yaml": [
    "direct host connection",
    "open seeded agent by deep link",
    "send a message",
    "mock reply rendered",
    "conversation survives restart",
  ],
  "ipad-touch-layout.yaml": [
    "direct host connection",
    "two home tiles share a row",
    "touch-sized sidebar plus",
    "History pending badge clear of the title",
  ],
};
const IOS_SETTINGS_CHECKS = {
  "devices and plugin gallery": "devices; no plugin section on iOS",
  "built-in Tasks settings": "plugin settings link opens the daemon page on iOS",
  "native Tasks lane selection": "plugin surface link opens the daemon page on iOS",
  "notification settings name the Tasks board": "notifications; no plugin section on iOS",
};
const evidence = process.env.EVIDENCE;
const appId = process.env.APP_ID;
if (!evidence || !appId) throw new Error("EVIDENCE and APP_ID are required");
const platform = process.argv[2];
if (platform !== "android" && platform !== "ios") throw new Error("Pass android or ios");
const retryCase = process.env.MAESTRO_RETRY_CASE;
if (retryCase) {
  const disk = await statfs(tmpdir());
  await verifyRetryDevice({
    mode: retryCase,
    platform,
    deviceId: process.env.DEVICE_ID,
    owned: process.env.RETRY_TEST_DEVICE_OWNED === "1",
    freeBytes: disk.bavail * disk.bsize,
    execute,
  });
}
// The shared fixture uses this only to configure browser CORS; this native run has no Metro.
process.env.E2E_METRO_PORT = "8081";
const host = await startIsolatedHostDaemon("native-parity-host");
const gate = retryCase
  ? await startFaultGate({ targetPort: host.port }).catch(async (error) => {
      await host.close();
      throw error;
    })
  : null;
const testPort = gate?.port ?? host.port;
// The iPad flow checks the docked touch layout (#24, #27); the default flow covers settings.
const flow = process.env.MAESTRO_FLOW ?? "settings-native.yaml";
const ipadLayout = flow === "ipad-touch-layout.yaml";
let passed = false;
let measured = null;
let reverseCreated = false;
let mockAgent = null;
let pendingAgent = null;
try {
  if (process.env.SEED_PROJECT === "1") await seedProject(host.port);
  if (seedMockAgent) mockAgent = await seedChatAgent(host.port);
  if (ipadLayout) pendingAgent = await seedPendingAgent(host.port);
  if (platform === "android") {
    await execute("adb", [...adbDeviceArgs(), "reverse", `tcp:${testPort}`, `tcp:${testPort}`], {
      timeout: 15_000,
    });
    reverseCreated = true;
  }
  if (retryCase) {
    measured = await executeRetryCase(gate);
    if (!measured.passed) throw new Error("RETRY_CASE_NOT_PROVEN");
    passed = true;
  } else {
    const args = process.env.DEVICE_ID ? ["--device", process.env.DEVICE_ID] : [];
    args.push(
      "test",
      "-e",
      `APP_ID=${appId}`,
      "-e",
      `HOST_PORT=${host.port}`,
      "-e",
      `PLUGIN_SETTINGS_URL=${appliedBrand().scheme}:///settings/hosts/${host.serverId}/plugins/better-paseo/chat-presentation`,
      "-e",
      `TASKS_URL=${appliedBrand().scheme}:///h/${host.serverId}/plugin/better-paseo/surface/tasks`,
      "-e",
      `NOTIFICATIONS_URL=${appliedBrand().scheme}:///settings/notifications`,
      ...(mockAgent
        ? [
            "-e",
            `AGENT_URL=${appliedBrand().scheme}://${hostRoutes.buildHostAgentDetailRoute(host.serverId, mockAgent.agentId, mockAgent.workspaceId)}`,
            "-e",
            `CHAT_PROMPT=${CHAT_PROMPT}`,
          ]
        : []),
      "--format",
      "junit",
      "--output",
      path.join(evidence, "results.xml"),
      "--debug-output",
      path.join(evidence, "debug"),
      "--test-output-dir",
      path.join(evidence, "debug"),
      fileURLToPath(new URL(`./${flow}`, import.meta.url)),
    );
    const { stdout, stderr } = await execute("maestro", args, {
      cwd: evidence,
      env: {
        ...process.env,
        JAVA_TOOL_OPTIONS: `${process.env.JAVA_TOOL_OPTIONS ?? ""} -Xmx1024m`.trim(),
      },
      timeout: 15 * 60_000,
      maxBuffer: 16 * 1024 * 1024,
    });
    await writeFile(path.join(evidence, "maestro.log"), stdout + stderr);
    if (ipadLayout) {
      measured = await measureIpadLayout();
      await runIpadHistoryFlow();
    }
    passed = true;
  }
} catch (error) {
  await writeFile(
    path.join(evidence, "maestro.log"),
    `${error.stdout ?? ""}${error.stderr ?? ""}\n${error}`,
  );
  throw error;
} finally {
  try {
    let checks = [];
    if (passed) {
      checks = retryCase ? Object.keys(measured.phases) : FLOW_CHECKS[flow];
      // woowtech smart (CF-1): on iOS the settings flow proves plugins are absent instead.
      if (!retryCase && platform === "ios" && flow === "settings-native.yaml") {
        checks = checks.map((check) => IOS_SETTINGS_CHECKS[check] ?? check);
      }
    }
    await writeFile(
      path.join(evidence, "result.json"),
      JSON.stringify(
        {
          source: process.env.NATIVE_CANDIDATE_SHA ?? process.env.GITHUB_SHA,
          testSource: process.env.GITHUB_SHA,
          brand: process.env.WOOWTECH_BRAND,
          platform,
          appId,
          appVariant: process.env.APP_VARIANT ?? "development",
          passed,
          flow: retryCase ? `settings-retry-${retryCase}` : flow,
          checks,
          measured,
          hostSource: process.env.GITHUB_SHA,
        },
        null,
        2,
      ),
    );
  } finally {
    if (reverseCreated) {
      await execute("adb", [...adbDeviceArgs(), "reverse", "--remove", `tcp:${testPort}`], {
        timeout: 15_000,
      }).catch(() => undefined);
    }
    await copyFile(
      path.join(host.paseoHome, "daemon.log"),
      path.join(evidence, "daemon.log"),
    ).catch(() => undefined);
    try {
      if (mockAgent) await mockAgent.cleanup().catch(() => undefined);
      if (pendingAgent) await pendingAgent.cleanup().catch(() => undefined);
      if (gate) await gate.close();
    } finally {
      await host.close();
    }
  }
}

function adbDeviceArgs() {
  return process.env.DEVICE_ID ? ["-s", process.env.DEVICE_ID] : [];
}

async function executeRetryCase(faultGate) {
  const timeoutMs = retryCommandTimeoutMs(platform, process.env.MAESTRO_DRIVER_STARTUP_TIMEOUT);
  const runDir = await mkdtemp(path.join(evidence, "retry-"));
  const sourceDir = fileURLToPath(new URL(".", import.meta.url));
  const flowDir = await writeRetryPlans(sourceDir, runDir, platform);
  const runPhase = async (phase) => {
    const phaseDir = path.join(runDir, phase);
    await mkdir(phaseDir, { mode: 0o700 });
    const args = [
      "--device",
      process.env.DEVICE_ID,
      "test",
      "-e",
      `APP_ID=${appId}`,
      "-e",
      `HOST_PORT=${testPort}`,
      "--format",
      "junit",
      "--output",
      path.join(phaseDir, "results.xml"),
      "--debug-output",
      path.join(phaseDir, "debug"),
      "--test-output-dir",
      path.join(phaseDir, "debug"),
      path.join(flowDir, `${phase}.yaml`),
    ];
    const output = await runRetryCommand("maestro", args, {
      cwd: phaseDir,
      timeoutMs,
      env: {
        ...process.env,
        JAVA_TOOL_OPTIONS: `${process.env.JAVA_TOOL_OPTIONS ?? ""} -Xmx1024m`.trim(),
      },
    });
    const { exitCode, processExitCode, signal, requestedSignal, termination, cleanupComplete } =
      output;
    await writeFile(
      path.join(phaseDir, "maestro.log"),
      `${output.stdout ?? ""}${output.stderr ?? ""}`,
      { mode: 0o600 },
    );
    const commands = await readPhaseReceipt(path.join(phaseDir, "debug")).catch(() => null);
    await writeFile(
      path.join(phaseDir, "exit.json"),
      JSON.stringify({
        exitCode,
        processExitCode,
        signal,
        requestedSignal,
        termination,
        cleanupComplete,
        timeoutMs: output.timeoutMs,
        elapsedMs: output.elapsedMs,
        receiptReadable: commands !== null,
      }),
      { mode: 0o600 },
    );
    return { exitCode, commands };
  };
  const result = await runRetryValidation({ mode: retryCase, gate: faultGate, runPhase });
  await writeFile(path.join(runDir, "audit.json"), JSON.stringify(result, null, 2), {
    mode: 0o600,
  });
  return result;
}

/** Seeds a temp repo with a ready mock-provider agent; the daemon answers 503 until its worker is up. */
async function seedChatAgent(port) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await mockAgentHelpers.seedMockAgentWorkspace({
        repoPrefix: "native-chat-",
        title: "Native chat",
        port,
      });
    } catch (error) {
      if (attempt >= 30) throw error;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}

/** A mock agent with a long title that asks for plan approval: one pending permission. */
async function seedPendingAgent(port) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await mockAgentHelpers.seedMockAgentWorkspace({
        repoPrefix: "native-history-",
        title: "Show the room climate cards in Celsius on the overview and the detail pages",
        initialPrompt: "Emit synthetic plan approval.",
        port,
      });
    } catch (error) {
      if (attempt >= 30) throw error;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}

/** The History check, after the layout measurement (it leaves the home screen). */
async function runIpadHistoryFlow() {
  const outputDir = path.join(evidence, "history");
  await mkdir(outputDir, { recursive: true });
  const args = [
    ...(process.env.DEVICE_ID ? ["--device", process.env.DEVICE_ID] : []),
    "test",
    "-e",
    `APP_ID=${appId}`,
    "--format",
    "junit",
    "--output",
    path.join(outputDir, "results.xml"),
    "--debug-output",
    path.join(outputDir, "debug"),
    "--test-output-dir",
    path.join(outputDir, "debug"),
    fileURLToPath(new URL("./ipad-history-pending.yaml", import.meta.url)),
  ];
  try {
    const { stdout, stderr } = await execute("maestro", args, {
      cwd: outputDir,
      env: {
        ...process.env,
        JAVA_TOOL_OPTIONS: `${process.env.JAVA_TOOL_OPTIONS ?? ""} -Xmx1024m`.trim(),
      },
      timeout: 10 * 60_000,
      maxBuffer: 16 * 1024 * 1024,
    });
    await writeFile(path.join(outputDir, "maestro.log"), stdout + stderr);
  } catch (error) {
    await writeFile(
      path.join(outputDir, "maestro.log"),
      `${error.stdout ?? ""}${error.stderr ?? ""}\n${error}`,
    );
    throw error;
  }
  const hierarchy = await execute(
    "maestro",
    [...(process.env.DEVICE_ID ? ["--device", process.env.DEVICE_ID] : []), "hierarchy"],
    { cwd: outputDir, maxBuffer: 64 * 1024 * 1024 },
  ).catch(() => null);
  if (hierarchy)
    await writeFile(path.join(outputDir, "ipad-history-hierarchy.json"), hierarchy.stdout);
}

/** Registers a small demo project, so the sidebar shows a project row with its plus. */
async function seedProject(port) {
  const dir = await mkdtemp(path.join(tmpdir(), "woow-home-dashboard-"));
  await mkdir(path.join(dir, "src"));
  await writeFile(path.join(dir, "README.md"), "# woow-home-dashboard\n");
  await writeFile(
    path.join(dir, "src", "units.ts"),
    "export const celsius = (f: number) => ((f - 32) * 5) / 9;\n",
  );
  const cli = fileURLToPath(new URL("../../../cli/bin/paseo", import.meta.url));
  const args = [cli, "project", "create", dir, "--host", `127.0.0.1:${port}`];
  // Right after start the daemon answers 503 until its worker is ready; the app connects later.
  for (let attempt = 1; ; attempt += 1) {
    try {
      await execute(process.execPath, args);
      return;
    } catch (error) {
      if (attempt >= 30 || !String(error.stderr ?? error).includes("503")) throw error;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}

/** Bounds of the first node whose identifier matches, from Maestro's view hierarchy. */
function findBounds(node, matches) {
  const attributes = node.attributes ?? {};
  const id = attributes["resource-id"] ?? attributes.identifier ?? "";
  const bounds = /\[(-?[\d.]+),(-?[\d.]+)\]\[(-?[\d.]+),(-?[\d.]+)\]/.exec(attributes.bounds ?? "");
  if (bounds && matches(id)) {
    const [x1, y1, x2, y2] = bounds.slice(1).map(Number);
    return { id, x1, y1, x2, y2, width: x2 - x1, height: y2 - y1 };
  }
  for (const child of node.children ?? []) {
    const found = findBounds(child, matches);
    if (found) return found;
  }
  return null;
}

/**
 * Measures the iPad layout from the hierarchy rather than trusting a screenshot. Sizes are compared
 * with the 44pt sidebar Settings button, so the check holds whether Maestro reports points or pixels.
 */
async function measureIpadLayout() {
  const args = [...(process.env.DEVICE_ID ? ["--device", process.env.DEVICE_ID] : []), "hierarchy"];
  const { stdout } = await execute("maestro", args, { cwd: evidence, maxBuffer: 64 * 1024 * 1024 });
  await writeFile(path.join(evidence, "ipad-hierarchy.json"), stdout);
  const tree = JSON.parse(stdout.slice(stdout.indexOf("{")));
  const exact = (name) => (id) => id === name;
  const addProject = findBounds(tree, exact("open-project-submit"));
  const importSession = findBounds(tree, exact("open-project-import-session"));
  const settings = findBounds(tree, exact("sidebar-settings"));
  const plus = findBounds(tree, (id) => id.startsWith("sidebar-project-new-worktree-"));
  if (!addProject || !importSession || !settings || !plus) {
    throw new Error(
      `iPad layout elements missing: ${JSON.stringify({ addProject, importSession, settings, plus })}`,
    );
  }
  const touchTarget = settings.width;
  const result = {
    tilesShareRow:
      Math.abs(addProject.y1 - importSession.y1) <= 2 && importSession.x1 >= addProject.x2,
    tileWidthPoints: Math.round((addProject.width / touchTarget) * 44),
    plusWidthPoints: Math.round((plus.width / touchTarget) * 44),
    elements: { addProject, importSession, settings, plus },
  };
  await writeFile(path.join(evidence, "ipad-checks.json"), JSON.stringify(result, null, 2));
  // The plus was a 24pt box before #24; the kebab's 32pt touch frame is the fix.
  if (!result.tilesShareRow)
    throw new Error(`Home tiles do not share a row: ${JSON.stringify(result)}`);
  if (result.plusWidthPoints < 31)
    throw new Error(`Sidebar plus is not touch-sized: ${JSON.stringify(result)}`);
  return result;
}
