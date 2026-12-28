import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFile,
  copyFile,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  writeFile,
  statfs,
} from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { startFaultGate } from "./fault-gate.mjs";
import { measureHistoryBadgeFromOcr } from "./history-ocr.mjs";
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
// The History check's agent; its first words must read on the screenshot.
const IPAD_HISTORY_TITLE =
  "Show the room climate cards in Celsius on the overview and the detail pages";
// ocr (default) reads the History row off the screenshot, with no change to the app. hierarchy
// measures XCUITest's view hierarchy, which holds the row's parts only with the probe commit in
// agent-list.tsx (EXPO_PUBLIC_WOOWTECH_LAYOUT_PROBES), not on main.
const ipadHistoryMeasure = process.env.IPAD_HISTORY_MEASURE || "ocr";
if (!["ocr", "hierarchy"].includes(ipadHistoryMeasure)) {
  throw new Error(`IPAD_HISTORY_MEASURE must be ocr or hierarchy, not ${ipadHistoryMeasure}`);
}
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
// woowtech smart push: the check result.json lists once the host holds this app's FCM token.
const PUSH_CHECK = "FCM token registered with the host";
// iOS: the check result.json lists once the system took a push `simctl push` sent the app.
const SIMCTL_PUSH_CHECK = "simctl push notification received";
// Waits between the banner screenshots (top level: the run awaits before later lines load),
// the first right after the log shows the banner posted.
const BANNER_SHOT_WAITS = [300, 400, 500, 700, 1000];
// What the simulator's apsd logs when the host gives it no device certificate (an Apple VM).
const APSD_CERTIFICATE_ERROR = "Could not get certificate from simulator";
// What securityd logs for an app built without entitlements.
const MISSING_ENTITLEMENTS = "neither application-identifier nor keychain-access-groups";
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
// woowtech smart push: pushes go to a local stand-in for WoowTech's relay, never the real one.
const pushPlan = pushCheckPlan();
const relay = await startRelayStandIn();
const host = await startIsolatedHostDaemon("native-parity-host", {
  environment: { WOOWTECH_PUSH_RELAY_URL: relay.url },
}).catch(async (error) => {
  await relay.close();
  throw error;
});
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
let passedMaestro = false;
let push = { ...pushPlan, status: pushPlan.skip ? "skipped" : "not-checked" };
// iOS only: a push `simctl push` hands the simulator, which needs no APNs token.
let simctlPush = platform === "ios" && !retryCase ? { status: "not-checked" } : null;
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
    passedMaestro = true;
    if (ipadLayout) {
      measured = await measureIpadLayout();
      measured.history = await runIpadHistoryFlow();
    }
    if (!pushPlan.skip) {
      push = await verifyPushRegistration(pushPlan);
      // push.required is false when the simulator's log proves the runner has no APNs at all.
      if (push.required && push.status !== "registered") {
        throw new Error(
          `PUSH_TOKEN_NOT_REGISTERED: ${push.status} (Firebase file: ${push.firebase}); see result.json push`,
        );
      }
    }
    if (simctlPush) {
      simctlPush = await verifySimctlPush();
      if (simctlPush.status !== "received") {
        throw new Error(`SIMCTL_PUSH_NOT_RECEIVED: ${simctlPush.status}; see simctl-push.json`);
      }
    }
    passed = true;
  }
} catch (error) {
  // A check after Maestro passed (layout, push) keeps Maestro's log and reports beside it.
  if (error.stdout !== undefined || error.stderr !== undefined || !passedMaestro) {
    await writeFile(
      path.join(evidence, "maestro.log"),
      `${error.stdout ?? ""}${error.stderr ?? ""}\n${error}`,
    );
  } else {
    await writeFile(path.join(evidence, "runner-error.txt"), `${error.stack ?? error}\n`);
  }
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
      if (push.status === "registered") checks = [...checks, PUSH_CHECK];
      if (simctlPush?.status === "received") checks = [...checks, SIMCTL_PUSH_CHECK];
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
          push,
          simctlPush,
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
      await relay.close();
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
        title: IPAD_HISTORY_TITLE,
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
  // The row is still on screen. Its view hierarchy is evidence in both modes and the measurement
  // in hierarchy mode, where a missing hierarchy fails the check.
  const hierarchy = await execute(
    "maestro",
    [...(process.env.DEVICE_ID ? ["--device", process.env.DEVICE_ID] : []), "hierarchy"],
    { cwd: outputDir, maxBuffer: 64 * 1024 * 1024 },
  ).then(
    ({ stdout }) => stdout,
    (error) => {
      if (ipadHistoryMeasure === "hierarchy") throw error;
      return null;
    },
  );
  let byHierarchy = null;
  if (hierarchy) {
    await writeFile(path.join(outputDir, "ipad-history-hierarchy.json"), hierarchy);
    try {
      byHierarchy = measureHistoryBadge(JSON.parse(hierarchy.slice(hierarchy.indexOf("{"))));
    } catch (error) {
      if (ipadHistoryMeasure === "hierarchy") throw error;
    }
  }
  let result;
  if (ipadHistoryMeasure === "ocr") {
    result = await measureHistoryBadgeByOcr(outputDir);
    // Without the probe commit iOS hides the row's parts, so this is usually not measurable.
    result.hierarchy = byHierarchy && {
      measurable: byHierarchy.measurable,
      clear: byHierarchy.clear,
    };
  } else {
    result = { method: "hierarchy", ...byHierarchy };
  }
  await writeFile(
    path.join(outputDir, "ipad-history-checks.json"),
    JSON.stringify(result, null, 2),
  );
  if (!result.measurable) {
    throw new Error(
      `History badge, title or workspace label not measured (${result.method}): ${JSON.stringify(result)}`,
    );
  }
  if (!result.clear) {
    throw new Error(
      `History badge overlaps the title or the workspace label: ${JSON.stringify(result)}`,
    );
  }
  return result;
}

/**
 * Reads the History row off its screenshot with macOS Vision (ocr-text-boxes.swift): the words
 * and their boxes, and the badge's fill behind "1 pending". history-ocr.mjs measures them.
 */
async function measureHistoryBadgeByOcr(outputDir) {
  const name = "ipad-history-pending.png";
  const found = (await readdir(outputDir, { recursive: true })).filter(
    (file) => path.basename(file) === name,
  );
  if (found.length !== 1)
    throw new Error(`Expected one ${name} under ${outputDir}, found ${found.length}`);
  const screenshot = path.join(outputDir, found[0]);
  const moduleCache = await mkdtemp(path.join(tmpdir(), "history-ocr-"));
  const { stdout } = await execute(
    "xcrun",
    [
      "swift",
      "-module-cache-path",
      moduleCache,
      fileURLToPath(new URL("./ocr-text-boxes.swift", import.meta.url)),
      screenshot,
      "--fill-around",
      "1 pending",
    ],
    { timeout: 5 * 60_000, maxBuffer: 16 * 1024 * 1024 },
  );
  await writeFile(path.join(outputDir, "ipad-history-ocr.json"), stdout);
  const result = measureHistoryBadgeFromOcr(JSON.parse(stdout), {
    titleWords: IPAD_HISTORY_TITLE.split(" ").slice(0, 5),
  });
  result.screenshot = path.relative(evidence, screenshot);
  return result;
}

/** The first node `matches(attributes)` accepts, with its bounds, from Maestro's view hierarchy. */
function findNode(node, matches) {
  const attributes = node.attributes ?? {};
  const bounds = /\[(-?[\d.]+),(-?[\d.]+)\]\[(-?[\d.]+),(-?[\d.]+)\]/.exec(attributes.bounds ?? "");
  if (bounds && matches(attributes)) {
    const [x1, y1, x2, y2] = bounds.slice(1).map(Number);
    const id = attributes["resource-id"] ?? attributes.identifier ?? "";
    const text = attributes.text || attributes.accessibilityText || "";
    return { id, text, x1, y1, x2, y2, width: x2 - x1, height: y2 - y1 };
  }
  for (const child of node.children ?? []) {
    const found = findNode(child, matches);
    if (found) return found;
  }
  return null;
}

/** Overlap and gaps of two boxes; they overlap only where both the widths and heights do. */
function compareBoxes(a, b) {
  const overlapWidth = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
  const overlapHeight = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
  return {
    overlapWidth,
    overlapHeight,
    overlaps: overlapWidth > 0 && overlapHeight > 0,
  };
}

/**
 * The "1 pending" badge once covered the History row's title on the iPad. Measures the title
 * text's frame against the badge box and the badge's own text, so a badge drawn over the title
 * fails, and against the workspace label beside it when the row shows one. Nothing found, or an
 * empty box, is not measured and fails too.
 */
function measureHistoryBadge(tree) {
  const idOf = (attributes) => attributes["resource-id"] ?? attributes.identifier ?? "";
  const textOf = (attributes) => attributes.text || attributes.accessibilityText || "";
  const row = findNode(tree, (a) =>
    /^agent-row-(?!title-|badges-|workspace-|project-|branch-)/.test(idOf(a)),
  );
  const title = findNode(tree, (a) => idOf(a).startsWith("agent-row-title-"));
  const badges = findNode(tree, (a) => idOf(a).startsWith("agent-row-badges-"));
  const pendingText = findNode(
    tree,
    (a) => /^1 pending$/.test(textOf(a).trim()) && !idOf(a).startsWith("agent-row-"),
  );
  const workspace = findNode(tree, (a) => idOf(a).startsWith("agent-row-workspace-"));
  const boxes = [title, badges, pendingText];
  const measurable = boxes.every((box) => box && box.width > 0 && box.height > 0);
  const result = {
    measurable,
    clear: false,
    elements: { row, title, badges, pendingText, workspace },
  };
  if (!measurable) return result;
  result.titleVsBadges = compareBoxes(title, badges);
  result.titleVsPendingText = compareBoxes(title, pendingText);
  result.pendingTextInsideBadges =
    pendingText.x1 >= badges.x1 - 1 &&
    pendingText.x2 <= badges.x2 + 1 &&
    pendingText.y1 >= badges.y1 - 1 &&
    pendingText.y2 <= badges.y2 + 1;
  if (workspace && workspace.width > 0 && workspace.height > 0) {
    result.workspaceVsBadges = compareBoxes(workspace, badges);
  }
  result.clear =
    !result.titleVsBadges.overlaps &&
    !result.titleVsPendingText.overlaps &&
    !result.workspaceVsBadges?.overlaps &&
    result.pendingTextInsideBadges;
  return result;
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

/**
 * woowtech smart push: whether this run checks that the app registers its FCM token with the host.
 * Only woowtech's development app has a development Firebase project, which the workflow writes
 * for a candidate it builds. The production app is the store's package id, which that project
 * does not know, and Apporo has no development project. Android requires the token. iOS requires
 * it too for a candidate built here with the file (signed ad hoc, with aps-environment), unless the
 * simulator's apsd shows the runner cannot reach APNs at all (verifyPushRegistration): an Apple
 * virtual machine, such as GitHub's macOS runners, gives the simulator no device certificate
 * (MobileActivation "Client is not supported"), so no app on it gets an APNs token.
 */
function pushCheckPlan() {
  const brand = process.env.WOOWTECH_BRAND ?? "woowtech";
  const appVariant = process.env.APP_VARIANT ?? "development";
  const firebase = process.env.NATIVE_FIREBASE_CONFIG ?? "none";
  const reused = Boolean(process.env.CANDIDATE_RUN_ID);
  const base = { check: PUSH_CHECK, brand, appVariant, firebase };
  if (retryCase) return { ...base, skip: true, required: false, reason: "retry validation run" };
  if (brand !== "woowtech") {
    return {
      ...base,
      skip: true,
      required: false,
      reason: "Apporo has no development Firebase project",
    };
  }
  if (appVariant !== "development") {
    return {
      ...base,
      skip: true,
      required: false,
      reason: "the development Firebase project does not know the store package id",
    };
  }
  if (reused) {
    return {
      ...base,
      skip: false,
      required: false,
      reason: "reused candidate: recorded, not required",
    };
  }
  if (platform === "ios" && firebase !== "debug") {
    return {
      ...base,
      skip: false,
      required: false,
      reason: "iOS build without the development Firebase file: recorded, not required",
    };
  }
  return {
    ...base,
    skip: false,
    required: true,
    reason:
      platform === "ios"
        ? "iOS development build with Firebase, signed ad hoc with aps-environment"
        : "Android development build with Firebase",
  };
}

/** A local stand-in for WoowTech's push relay: answers 201 and counts the pushes, never the tokens. */
async function startRelayStandIn() {
  const pushes = [];
  const server = createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      let fields = [];
      let reason = null;
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        fields = Object.keys(body).sort();
        reason = typeof body.data?.reason === "string" ? body.data.reason : null;
      } catch {
        fields = ["unparsable"];
      }
      pushes.push({ at: new Date().toISOString(), method: request.method, fields, reason });
      response.writeHead(201, { "content-type": "application/json" });
      response.end("{}");
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    url: `http://127.0.0.1:${server.address().port}/notify`,
    pushes,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

/** Long token-like runs (an FCM or APNs token) never reach result.json. */
function redact(line) {
  return line.replace(/[A-Za-z0-9_\-:]{60,}/g, "<redacted>").slice(0, 300);
}

/** The host's registered woowtech push tokens ("wsp1:<locale>:<FCM token>"), described, not shown. */
async function readRegisteredPushTokens() {
  const raw = await readFile(path.join(host.paseoHome, "push-tokens.json"), "utf8").catch(
    () => null,
  );
  if (!raw) return [];
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  let entries = [];
  if (Array.isArray(parsed.subscriptions)) {
    entries = parsed.subscriptions.map((entry) => entry?.token);
  } else if (Array.isArray(parsed.tokens)) {
    entries = parsed.tokens;
  }
  return entries
    .filter((token) => typeof token === "string")
    .map((token) => {
      const match = /^wsp1:(zh-TW|en):(.+)$/.exec(token.trim());
      if (!match) return { kind: "other", length: token.length };
      const fcm = match[2];
      return {
        kind: "wsp1",
        locale: match[1],
        fcmTokenLength: fcm.length,
        fcmTokenLooksValid: fcm.length >= 100 && fcm.includes(":"),
        fcmTokenSha256Prefix: createHash("sha256").update(fcm).digest("hex").slice(0, 8),
      };
    });
}

/** What the device logged about Firebase and push tokens, redacted. */
async function readDevicePushLog() {
  if (platform === "android") {
    const { stdout } = await execute("adb", [...adbDeviceArgs(), "logcat", "-d"], {
      timeout: 30_000,
      maxBuffer: 64 * 1024 * 1024,
    }).catch((error) => ({ stdout: error.stdout ?? "" }));
    const lines = stdout.split("\n");
    const pick = (pattern) => lines.filter((line) => pattern.test(line));
    return {
      source: "adb logcat",
      firebaseNotInitialized: pick(/Default FirebaseApp is not initialized/).length,
      firebaseInitialized: pick(/FirebaseApp initialization successful|FirebaseInitProvider/)
        .length,
      pushWarnings: pick(/\[PushNotifications\]/)
        .slice(0, 10)
        .map(redact),
      fcmLines: pick(/FirebaseMessaging|FCM|fcm/)
        .slice(0, 10)
        .map(redact),
    };
  }
  if (!process.env.DEVICE_ID) return { source: "none" };
  const { stdout } = await execute(
    "xcrun",
    [
      "simctl",
      "spawn",
      process.env.DEVICE_ID,
      "log",
      "show",
      "--last",
      "30m",
      "--style",
      "compact",
      "--predicate",
      [
        'eventMessage CONTAINS "PushNotifications"',
        'eventMessage CONTAINS[c] "apns"',
        'eventMessage CONTAINS "FirebaseMessaging"',
        'eventMessage CONTAINS "remote notifications"',
        // apsd, the simulator's push daemon, borrows the host's device certificate for APNs.
        `eventMessage CONTAINS "${APSD_CERTIFICATE_ERROR}"`,
        // An app without entitlements (an unsigned build) gets neither pushes nor the Keychain.
        'eventMessage CONTAINS "aps-environment"',
        `eventMessage CONTAINS "${MISSING_ENTITLEMENTS}"`,
        // The notification permission prompt's answer, which Maestro's driver taps.
        `(eventMessage CONTAINS "${appId}" AND (eventMessage CONTAINS "Approved by user" OR eventMessage CONTAINS "Denied by user"))`,
      ].join(" OR "),
    ],
    { timeout: 120_000, maxBuffer: 64 * 1024 * 1024 },
  ).catch((error) => ({ stdout: error.stdout ?? "" }));
  const lines = stdout.split("\n").filter((line) => line.trim() && !line.startsWith("Timestamp"));
  const certificateErrors = lines.filter((line) => line.includes(APSD_CERTIFICATE_ERROR));
  const withoutTime = (line) => line.replace(/^\S+ \S+\s+\S+\s+/, "");
  return {
    source: "simulator log show",
    apsdCertificateErrors: certificateErrors.length,
    apsdCertificateError:
      certificateErrors.length > 0 ? redact(withoutTime(certificateErrors[0])) : null,
    missingApsEnvironment: lines.filter((line) => /no valid .?aps-environment/i.test(line)).length,
    missingEntitlements: lines.filter((line) => line.includes(MISSING_ENTITLEMENTS)).length,
    notificationPermission: lines.some((line) => line.includes("Approved by user"))
      ? "approved"
      : lines.some((line) => line.includes("Denied by user"))
        ? "denied"
        : "not-asked",
    pushWarnings: lines
      .filter((line) => /\[PushNotifications\]/.test(line))
      .slice(0, 10)
      .map(redact),
    apnsLines: lines
      .filter((line) => /apns|remote notifications/i.test(line))
      .slice(0, 10)
      .map(redact),
    firebaseLines: lines
      .filter((line) => /FirebaseMessaging/.test(line))
      .slice(0, 10)
      .map(redact),
  };
}

/**
 * Waits for the host to hold this app's woowtech push token: proof the app got an FCM token from
 * Firebase and registered it. The flows connected the app to the host minutes earlier.
 */
async function verifyPushRegistration(plan) {
  const deadline = Date.now() + (plan.required ? 120_000 : 45_000);
  let tokens = await readRegisteredPushTokens();
  while (!tokens.some((token) => token.kind === "wsp1") && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    tokens = await readRegisteredPushTokens();
  }
  const registered = tokens.filter((token) => token.kind === "wsp1" && token.fcmTokenLooksValid);
  const daemonLog = await readFile(path.join(host.paseoHome, "daemon.log"), "utf8").catch(() => "");
  const result = {
    ...plan,
    status: registered.length > 0 ? "registered" : "not-registered",
    registeredTokens: tokens,
    daemonLogRegistrations: (daemonLog.match(/Registered push token/g) ?? []).length,
    relayPushes: relay.pushes.length,
    deviceLog: await readDevicePushLog(),
  };
  // iOS: no APNs token can exist when the simulator's apsd gets no device certificate from the
  // host. That is the runner (an Apple virtual machine), not the app, so the check is recorded
  // with the cause instead of failing. Any other missing token still fails.
  if (
    platform === "ios" &&
    result.required &&
    result.status !== "registered" &&
    result.deviceLog.apsdCertificateErrors > 0 &&
    // Only the runner may be the cause: the app carried its entitlements and was allowed to notify.
    result.deviceLog.missingEntitlements === 0 &&
    result.deviceLog.missingApsEnvironment === 0 &&
    result.deviceLog.notificationPermission === "approved"
  ) {
    result.required = false;
    result.waived = "runner-apns-unavailable";
    result.waivedBecause =
      "The simulator's apsd got no device certificate from the host (MobileActivation: Client is not supported), so it never connected to APNs and no app on this runner can get an APNs token, hence no FCM token.";
  }
  await writeFile(path.join(evidence, "push-check.json"), JSON.stringify(result, null, 2));
  await appendSummary([
    `### ${platform} / ${process.env.WOOWTECH_BRAND ?? "woowtech"}: FCM token ${result.status}`,
    `- required: ${result.required}${result.waived ? ` (waived: ${result.waived})` : ""}; ${result.reason}`,
    ...(platform === "ios"
      ? [
          `- apsd device-certificate errors: ${result.deviceLog.apsdCertificateErrors}; missing entitlements: ${result.deviceLog.missingEntitlements}; missing aps-environment: ${result.deviceLog.missingApsEnvironment}; notification permission: ${result.deviceLog.notificationPermission}`,
          ...(result.waivedBecause ? [`- ${result.waivedBecause}`] : []),
        ]
      : []),
  ]);
  return result;
}

/**
 * iOS: hands the simulator a push for the app with `simctl push`, which needs no APNs token, and
 * checks the system took it. The app goes to the background first (Settings opens), so iOS shows
 * the banner whatever the app does with pushes in the foreground. The system's log
 * (UserNotifications, for this bundle id, after the push) and the banner read off two screenshots
 * (macOS Vision) are both recorded; either one proves the push reached the app's notifications.
 */
async function verifySimctlPush() {
  const deviceId = process.env.DEVICE_ID;
  if (!deviceId) return { status: "no-device" };
  // Digits read reliably off a screenshot.
  const nonce = String(100000 + Math.floor(Math.random() * 900000));
  const title = `Push check ${nonce}`;
  const payloadFile = path.join(evidence, "simctl-push-payload.json");
  await writeFile(
    payloadFile,
    JSON.stringify(
      {
        "Simulator Target Bundle": appId,
        aps: { alert: { title, body: "simctl push reached the app" }, sound: "default" },
      },
      null,
      2,
    ),
  );
  await execute("xcrun", ["simctl", "launch", deviceId, "com.apple.Preferences"], {
    timeout: 60_000,
  });
  // The iPad simulator can take several seconds to bring Settings forward; a push that arrives
  // while the app is still in front goes to willPresentNotification, which shows no banner.
  await new Promise((resolve) => setTimeout(resolve, 8000));
  // log show --start reads the simulator's local time, which is the runner's.
  const start = new Date(Date.now() - 1000);
  const pad = (value) => String(value).padStart(2, "0");
  const day = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`;
  const time = `${pad(start.getHours())}:${pad(start.getMinutes())}:${pad(start.getSeconds())}`;
  const startText = `${day} ${time}`;
  // Watch the system log live, so the screenshots are taken once SpringBoard posts the banner,
  // not after a fixed wait the banner may not fit in.
  const posted = watchNotificationPosting(deviceId);
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const sent = await execute("xcrun", ["simctl", "push", deviceId, appId, payloadFile], {
    timeout: 60_000,
  }).then(
    ({ stdout, stderr }) => ({ ok: true, output: `${stdout}${stderr}`.trim() }),
    (error) => ({ ok: false, output: `${error.stdout ?? ""}${error.stderr ?? ""}${error}`.trim() }),
  );
  // Up to 10 s for the log to show the banner posted; without it the burst starts anyway.
  const postedLine = sent.ok ? await posted.wait(10_000) : null;
  posted.stop();
  const screenshots = [];
  // A burst: the banner slides in over about half a second and stays a few seconds.
  for (const [index, wait] of BANNER_SHOT_WAITS.entries()) {
    await new Promise((resolve) => setTimeout(resolve, wait));
    const file = path.join(evidence, `simctl-push-${index + 1}.png`);
    const taken = await execute("xcrun", ["simctl", "io", deviceId, "screenshot", file], {
      timeout: 60_000,
    }).then(
      () => true,
      () => false,
    );
    if (taken) screenshots.push(file);
  }
  await new Promise((resolve) => setTimeout(resolve, 2000));
  const { stdout: logText } = await execute(
    "xcrun",
    [
      "simctl",
      "spawn",
      deviceId,
      "log",
      "show",
      "--start",
      startText,
      "--style",
      "compact",
      "--predicate",
      `subsystem BEGINSWITH "com.apple.UserNotifications" AND eventMessage CONTAINS "${appId}"`,
    ],
    { timeout: 120_000, maxBuffer: 64 * 1024 * 1024 },
  ).catch((error) => ({ stdout: error.stdout ?? "" }));
  const logLines = logText
    .split("\n")
    .filter((line) => line.includes(appId))
    .map(redact);
  await writeFile(path.join(evidence, "simctl-push-log.txt"), `${logLines.join("\n")}\n`);
  // Only SpringBoard saving the notification to be shown counts. "Adding notification request"
  // (CoreSimulatorBridge logs it for any installed app) and "Saving notification <id>: NO" (no
  // permission) also appear when nothing is shown, so they would make this check always pass.
  const receipt = /Saving notification \S+: YES \[ hasAlertContent: YES, shouldPresentAlert: YES/;
  const receivedLines = logLines.filter((line) => receipt.test(line));
  // Every screenshot is read (no stop at the first hit) so the count shows how long the banner
  // stayed; bannerSeenIn is still the first one with the number.
  let bannerSeenIn = null;
  let bannerShotsWithCode = 0;
  const moduleCache = await mkdtemp(path.join(tmpdir(), "push-ocr-"));
  for (const file of screenshots) {
    const ocr = await execute(
      "xcrun",
      [
        "swift",
        "-module-cache-path",
        moduleCache,
        fileURLToPath(new URL("./ocr-text-boxes.swift", import.meta.url)),
        file,
      ],
      { timeout: 5 * 60_000, maxBuffer: 16 * 1024 * 1024 },
    ).catch(() => null);
    if (!ocr) continue;
    let lines = [];
    try {
      lines = JSON.parse(ocr.stdout).lines ?? [];
    } catch {
      lines = [];
    }
    if (lines.some((line) => String(line.text).includes(nonce))) {
      bannerShotsWithCode += 1;
      bannerSeenIn ??= path.relative(evidence, file);
    }
  }
  const result = {
    check: SIMCTL_PUSH_CHECK,
    status: !sent.ok
      ? "not-sent"
      : receivedLines.length > 0 || bannerSeenIn
        ? "received"
        : "not-received",
    title,
    simctlOutput: redact(sent.output),
    systemLogLines: logLines.length,
    receivedLogLines: receivedLines.slice(0, 5).map((line) => line.replace(/^\S+ \S+\s+/, "")),
    bannerSeenIn,
    // How many of the screenshots OCR read this push's number on, out of how many were taken.
    bannerShotsWithCode,
    bannerShotsTotal: screenshots.length,
    // True when the app was still in front at the push (no banner is expected then).
    appInForeground: logLines.some((line) => line.includes("willPresentNotification")),
    // The live log line the screenshots waited for; null means they were taken on a timer.
    postingLogLine: postedLine ? postedLine.replace(/^\S+ \S+\s+/, "") : null,
    screenshots: screenshots.map((file) => path.relative(evidence, file)),
  };
  await writeFile(path.join(evidence, "simctl-push.json"), JSON.stringify(result, null, 2));
  await appendSummary([
    `### ios / ${process.env.WOOWTECH_BRAND ?? "woowtech"}: simctl push ${result.status}`,
    `- system log lines for the app: ${result.systemLogLines}, receipt lines: ${receivedLines.length}; banner on screenshot: ${bannerSeenIn ?? "no"}; bannerShotsWithCode: ${bannerShotsWithCode}/${screenshots.length} (${postedLine ? "after the posting log" : "on a timer"})`,
    `- postingLogLine: ${result.postingLogLine ? `\`${result.postingLogLine.replaceAll("`", "'")}\`` : "none (screenshots taken on a timer)"}`,
    // A warning only: the push still counts when the log shows SpringBoard saved it.
    ...(result.appInForeground
      ? [
          "> [!WARNING]",
          "> appInForeground=true: the app was still in front when the push arrived (willPresentNotification), so iOS may show no banner; Settings did not come forward in time.",
        ]
      : []),
  ]);
  return result;
}

/**
 * Streams the simulator's UserNotifications log for this app and resolves wait() with the first
 * line saying the notification is posted or saved to show, or null after the timeout.
 */
function watchNotificationPosting(deviceId) {
  const posting =
    /Posting notification|Presenting notification|Saving notification \S+: YES \[ hasAlertContent: YES, shouldPresentAlert: YES/;
  let found = null;
  let notify = () => undefined;
  let buffer = "";
  const child = spawn(
    "xcrun",
    [
      "simctl",
      "spawn",
      deviceId,
      "log",
      "stream",
      "--style",
      "compact",
      "--predicate",
      `subsystem BEGINSWITH "com.apple.UserNotifications" AND eventMessage CONTAINS "${appId}"`,
    ],
    { stdio: ["ignore", "pipe", "ignore"] },
  );
  child.on("error", () => undefined);
  child.stdout.on("data", (chunk) => {
    if (found) return;
    buffer += chunk.toString();
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    const line = lines.find((entry) => entry.includes(appId) && posting.test(entry));
    if (line) {
      found = redact(line);
      notify();
    }
  });
  return {
    wait: (timeoutMs) =>
      found
        ? Promise.resolve(found)
        : new Promise((resolve) => {
            const timer = setTimeout(() => resolve(found), timeoutMs);
            notify = () => {
              clearTimeout(timer);
              resolve(found);
            };
          }),
    stop: () => {
      if (child.exitCode === null) child.kill("SIGTERM");
    },
  };
}

/** Appends lines to the job summary on GitHub, and does nothing elsewhere. */
async function appendSummary(lines) {
  if (!process.env.GITHUB_STEP_SUMMARY) return;
  await appendFile(process.env.GITHUB_STEP_SUMMARY, `${lines.join("\n")}\n`).catch(() => undefined);
}
