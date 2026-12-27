// Store screenshot seeding (test branch only): three demo projects, scripted mock agents in the
// device language, uncommitted changes for the Changes panel and a terminal with some history.
// run-native.mjs loads this only with SEED_STORE_DEMO=1 and passes the returned values to the
// store-screenshots.yaml flow as Maestro environment variables.
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { connectSeedClient, type SeedDaemonClient } from "../../e2e/support/helpers/seed-client";
import {
  buildHostAgentDetailRoute,
  buildHostWorkspaceOpenRoute,
  encodeFilePathForPathSegment,
} from "../../src/utils/host-routes";
import {
  storeDemoSceneText,
  type StoreDemoLanguage,
  type StoreDemoSceneId,
} from "../../../server/src/server/agent/providers/mock-store-demo-scenes";

export interface StoreDemoSeed {
  env: Record<string, string>;
  cleanup(): Promise<void>;
}

const BASE_FILES: Record<string, string> = {
  "README.md": "# Home dashboard\n\nRoom climate, energy and door sensors on one screen.\n",
  "package.json": `${JSON.stringify({ name: "home-dashboard", private: true, scripts: { test: "vitest run" } }, null, 2)}\n`,
  "src/units.ts": "export const formatFahrenheit = (f: number) => f.toFixed(0);\n",
  "src/widgets/TemperatureCard.tsx": [
    'import { formatFahrenheit } from "../units";',
    "",
    "export function TemperatureCard({ room, reading }: Props) {",
    "  const value = formatFahrenheit(reading.fahrenheit);",
    "  return (",
    "    <Card title={room.name}>",
    '      <Metric value={value} unit="°F" />',
    "    </Card>",
    "  );",
    "}",
    "",
  ].join("\n"),
  "config/sensors.json": `${JSON.stringify(
    {
      sensors: {
        "kitchen-temp": { type: "temperature", room: "kitchen" },
        "bedroom-temp": { type: "temperature", room: "bedroom" },
        "front-door": { type: "contact", room: "hallway" },
      },
    },
    null,
    2,
  )}\n`,
};

// The working tree the Changes panel shows after the chat scene "made" its edits.
const CHANGED_FILES: Record<string, string> = {
  "src/units.ts": [
    "export const formatFahrenheit = (f: number) => f.toFixed(0);",
    "",
    "export const formatCelsius = (c: number, { digits = 1 } = {}) =>",
    "  c.toFixed(digits);",
    "",
  ].join("\n"),
  "src/widgets/TemperatureCard.tsx": [
    'import { formatCelsius } from "../units";',
    "",
    "export function TemperatureCard({ room, reading }: Props) {",
    "  const value = formatCelsius(reading.celsius, { digits: 1 });",
    "  return (",
    "    <Card title={room.name}>",
    '      <Metric value={value} unit="°C" />',
    "    </Card>",
    "  );",
    "}",
    "",
  ].join("\n"),
  "src/units.test.ts": [
    'import { describe, expect, it } from "vitest";',
    'import { formatCelsius } from "./units";',
    "",
    'describe("formatCelsius", () => {',
    '  it("keeps one decimal", () => expect(formatCelsius(23.46)).toBe("23.5"));',
    '  it("handles zero", () => expect(formatCelsius(0)).toBe("0.0"));',
    "});",
    "",
  ].join("\n"),
};

function git(cwd: string, args: string[]): void {
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Demo",
      "-c",
      "user.email=demo@example.invalid",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd, stdio: "ignore" },
  );
}

async function writeFiles(root: string, files: Record<string, string>): Promise<void> {
  for (const [relative, content] of Object.entries(files)) {
    const filePath = path.join(root, relative);
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, content);
  }
}

async function createRepo(
  parent: string,
  name: string,
  files: Record<string, string>,
  history: string[],
): Promise<string> {
  const repo = path.join(parent, name);
  await mkdir(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  await writeFiles(repo, files);
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", history[0] ?? "Initial commit"]);
  for (const message of history.slice(1)) {
    git(repo, ["commit", "-q", "--allow-empty", "-m", message]);
  }
  return repo;
}

async function retryUntilReady<T>(action: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await action();
    } catch (error) {
      if (attempt >= 30) throw error;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}

export async function seedStoreDemo(options: {
  port: number;
  serverId: string;
  scheme: string;
  brand: string;
  language: StoreDemoLanguage;
}): Promise<StoreDemoSeed> {
  const prefix = options.brand === "apporo" ? "apporo" : "woow";
  const parent = await mkdtemp(path.join(tmpdir(), "demo-"));
  const dashboard = await createRepo(parent, `${prefix}-home-dashboard`, BASE_FILES, [
    "Add room climate cards",
    "Show door sensors on the overview",
    "Group sensors by room",
  ]);
  await writeFiles(dashboard, CHANGED_FILES);
  const gateway = await createRepo(
    parent,
    `${prefix}-gateway`,
    {
      "README.md": "# Gateway\n\nCollects sensor readings and forwards them to the dashboard.\n",
      "config/sensors.json": BASE_FILES["config/sensors.json"]!,
    },
    ["Add sensor gateway"],
  );
  const docs = await createRepo(
    parent,
    `${prefix}-docs`,
    {
      "README.md": "# Docs\n",
      "docs/install.md": "# Install\n",
      "docs/pairing.md": "# Pairing\n",
    },
    ["Add install and pairing notes"],
  );

  const client: SeedDaemonClient = await retryUntilReady(() =>
    connectSeedClient({ port: options.port, projectOwnership: "host" }),
  );
  const link = (route: string) => `${options.scheme}://${route}`;
  try {
    const workspaces: Record<string, string> = {};
    for (const [key, dir] of [
      // Newest first in the sidebar: open the dashboard last so it is on top.
      ["docs", docs],
      ["gateway", gateway],
      ["dashboard", dashboard],
    ] as const) {
      const created = await retryUntilReady(async () => {
        const result = await client.createWorkspace({ source: { kind: "directory", path: dir } });
        if (!result.workspace) throw new Error(result.error ?? `Failed to open ${dir}`);
        return result.workspace;
      });
      workspaces[key] = created.id;
    }

    const env: Record<string, string> = {};
    const scenes: Array<[StoreDemoSceneId, string, string]> = [
      ["chat", "dashboard", dashboard],
      ["permission", "gateway", gateway],
      ["plan", "docs", docs],
    ];
    for (const [scene, workspaceKey, cwd] of scenes) {
      const text = storeDemoSceneText(options.language, scene);
      const workspaceId = workspaces[workspaceKey]!;
      const agent = await client.createAgent({
        provider: "mock",
        cwd,
        workspaceId,
        title: text.title,
        modeId: "load-test",
        model: "sonnet",
        initialPrompt: text.prompt,
      });
      if (scene === "chat") {
        // The chat turn spreads its items over about 45 s (see mock-store-demo-scenes.ts).
        await client.waitForFinish(agent.id, 120_000).catch(() => undefined);
      } else {
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
      const key = scene.toUpperCase();
      env[`${key}_URL`] = link(buildHostAgentDetailRoute(options.serverId, agent.id, workspaceId));
      env[`${key}_MARKER`] = text.marker;
    }

    // A terminal in the dashboard workspace with a short prompt and a few git commands.
    const terminal = await client
      .createTerminal(dashboard, "terminal", undefined, { workspaceId: workspaces.dashboard })
      .catch(() => null);
    if (terminal?.terminal) {
      const id = terminal.terminal.id;
      await client.subscribeTerminal(id).catch(() => undefined);
      client.sendTerminalInput(id, { type: "resize", rows: 40, cols: 46 });
      const type = (data: string) => client.sendTerminalInput(id, { type: "input", data });
      // Type each command only once the shell shows its prompt, so nothing is typed ahead and
      // echoed out of order (a cold bash on the macOS runner takes a few seconds to start).
      const screen = async () =>
        (await client.captureTerminal(id, { stripAnsi: true }).catch(() => ({ lines: [] }))).lines
          .map((line) => line.trimEnd())
          .filter((line) => line.length > 0);
      const waitFor = async (ready: (lines: string[]) => boolean) => {
        for (let attempt = 0; attempt < 60; attempt += 1) {
          if (ready(await screen())) return;
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
      };
      await waitFor((lines) => lines.length > 0);
      await new Promise((resolve) => setTimeout(resolve, 1000));
      type("PS1='\\W $ '; PROMPT='%1~ $ '; clear\r");
      const atDemoPrompt = (lines: string[]) => /dashboard \$$/.test(lines.at(-1) ?? "");
      await waitFor(atDemoPrompt);
      for (const command of ["git log --oneline -3", "git status --short", "git diff --stat"]) {
        const before = (await screen()).length;
        type(`${command}\r`);
        await waitFor((lines) => lines.length > before + 1 && atDemoPrompt(lines));
      }
      env.TERMINAL_URL = link(
        buildHostWorkspaceOpenRoute(options.serverId, workspaces.dashboard!, `terminal:${id}`),
      );
    } else {
      env.TERMINAL_URL = link(
        buildHostWorkspaceOpenRoute(options.serverId, workspaces.dashboard!, "terminal:none"),
      );
    }
    // 05b: the changed file itself, opened as a file tab in the dashboard workspace.
    env.FILE_URL = link(
      buildHostWorkspaceOpenRoute(
        options.serverId,
        workspaces.dashboard!,
        `file:${encodeFilePathForPathSegment("src/widgets/TemperatureCard.tsx")}`,
      ),
    );
    env.NOTIFICATIONS_URL = link("/settings/notifications");
    env.TASKS_URL = link(`/h/${options.serverId}/plugin/better-paseo/surface/tasks`);
    return {
      env,
      cleanup: async () => {
        await client.close().catch(() => undefined);
        await rm(parent, { recursive: true, force: true }).catch(() => undefined);
      },
    };
  } catch (error) {
    await client.close().catch(() => undefined);
    throw error;
  }
}
