import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import ts from "typescript";
import { expect, it } from "vitest";

const require = createRequire(import.meta.url);
const run = promisify(execFile);

it.each(["forced", "worktree"] as const)(
  "keeps startup and shutdown logs out of the default profile for %s isolation",
  async (mode) => {
    const root = await mkdtemp(path.join(os.tmpdir(), "paseo-user-data-logs-"));
    try {
      const appData = path.join(root, "app-data");
      const defaultUserData = path.join(appData, "default-profile");
      const defaultLogs = path.join(defaultUserData, "logs");
      const worktree = path.join(root, "qa-worktree");
      const isolatedUserData =
        mode === "forced"
          ? path.join(root, "isolated-profile")
          : path.join(appData, "Paseo-qa-worktree");
      if (mode === "worktree") {
        await run("git", ["init", "--quiet", root]);
        await run(
          "git",
          [
            "-c",
            "user.name=QA",
            "-c",
            "user.email=qa@example.invalid",
            "commit",
            "--quiet",
            "--allow-empty",
            "-m",
            "fixture",
          ],
          { cwd: root },
        );
        await run("git", ["worktree", "add", "--detach", worktree], { cwd: root });
      }
      await mkdir(defaultLogs, { recursive: true });
      await mkdir(isolatedUserData);
      const sentinel = path.join(defaultLogs, "main.log");
      await writeFile(sentinel, "original log sentinel\n");
      const source = await readFile(
        fileURLToPath(new URL("./user-data.ts", import.meta.url)),
        "utf8",
      );
      const compiled = path.join(root, "user-data.cjs");
      await writeFile(
        compiled,
        ts.transpileModule(source, {
          compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES2022,
            esModuleInterop: true,
          },
        }).outputText,
      );
      const entry = path.join(root, "main.cjs");
      await writeFile(
        entry,
        `
      const { app } = require("electron");
      app.setPath("appData", ${JSON.stringify(appData)});
      app.setPath("userData", ${JSON.stringify(defaultUserData)});
      app.setAppLogsPath(${JSON.stringify(defaultLogs)});
      require(${JSON.stringify(compiled)});
      const log = require(${JSON.stringify(require.resolve("electron-log/main"))});
      log.info("isolated startup");
      app.on("will-quit", () => log.info("isolated shutdown"));
      app.whenReady().then(() => app.quit());
    `,
      );
      const env = Object.fromEntries(
        Object.entries(process.env).filter(
          ([key]) => !key.startsWith("PASEO_") && key !== "ELECTRON_RUN_AS_NODE",
        ),
      );
      await run(
        require("electron") as string,
        ["--no-sandbox", "--ozone-platform=headless", entry],
        {
          cwd: mode === "worktree" ? worktree : root,
          env: {
            ...env,
            ...(mode === "forced"
              ? { PASEO_ELECTRON_USER_DATA_DIR: `  ${isolatedUserData}  ` }
              : {}),
          },
          timeout: 15_000,
        },
      );
      expect(await readFile(sentinel, "utf8")).toBe("original log sentinel\n");
      const output = await readFile(path.join(isolatedUserData, "logs/main.log"), "utf8");
      expect(output).toContain("isolated startup");
      expect(output).toContain("isolated shutdown");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
  20_000,
);
