import { app } from "electron";
import path from "node:path";
import { execFileSync } from "node:child_process";
import log from "electron-log/main";

// In dev mode, detect git worktrees and isolate each instance so multiple
// Electron windows can run side-by-side (separate userData = separate lock).
export let devWorktreeName: string | null = null;
export const forcedUserDataDir = process.env.PASEO_ELECTRON_USER_DATA_DIR?.trim();
if (forcedUserDataDir) {
  app.setPath("userData", forcedUserDataDir);
  app.setAppLogsPath(path.join(forcedUserDataDir, "logs"));
} else if (!app.isPackaged) {
  try {
    const topLevel = execFileSync("git", ["rev-parse", "--show-toplevel"], {
      encoding: "utf-8",
      timeout: 3000,
      windowsHide: true,
    }).trim();
    devWorktreeName = path.basename(topLevel);
    // Main checkout (e.g. "paseo") gets default userData — only worktrees diverge.
    const commonDir = path.resolve(
      topLevel,
      execFileSync("git", ["rev-parse", "--git-common-dir"], {
        cwd: topLevel,
        encoding: "utf-8",
        timeout: 3000,
        windowsHide: true,
      }).trim(),
    );
    const isWorktree = path.resolve(topLevel, ".git") !== commonDir;
    if (isWorktree) {
      const userData = path.join(app.getPath("appData"), `Paseo-${devWorktreeName}`);
      app.setPath("userData", userData);
      app.setAppLogsPath(path.join(userData, "logs"));
    } else {
      devWorktreeName = null;
    }
  } catch {
    devWorktreeName = null;
  }
}

if (forcedUserDataDir || devWorktreeName) {
  // electron-log uses ~/Library/Logs/<appName> on macOS, independently of
  // Electron's logs path. Set its destination before any application log.
  const logsPath = app.getPath("logs");
  log.transports.file.resolvePathFn = () => path.join(logsPath, log.transports.file.fileName);
}
