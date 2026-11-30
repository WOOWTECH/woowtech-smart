"use strict";

// A real Chrome window in a disposable hosted Windows session. The web origin is official;
// the loopback WebSocket server is synthetic. No browser permission is pre-granted.
const fs = require("node:fs");
const http = require("node:http");
const { execFileSync } = require("node:child_process");
const { chromium } = require("playwright");
const { WebSocketServer } = require("ws");
const { setTimeout: delay } = require("node:timers/promises");

function watchRealHost(page, realHost, port, out, onConnection) {
  if (realHost) {
    out.receivedServerInfo = false;
    page.on("websocket", (ws) => {
      if (!ws.url().includes(`:${port}`)) return;
      ws.on("framereceived", ({ payload }) => {
        try {
          const frame = JSON.parse(typeof payload === "string" ? payload : payload.toString());
          const message = frame.message || frame;
          if (message.payload?.status === "server_info") {
            out.receivedServerInfo = true;
            out.daemonVersion = message.payload?.version;
            onConnection();
          }
        } catch {}
      });
    });
  }
}

async function beginConnection(page, realHost, port) {
  if (realHost) {
    await page.evaluate(
      ({ serverId, targetPort }) => {
        const endpoint = `localhost:${targetPort}`;
        const id = `direct:${endpoint}`;
        const now = new Date().toISOString();
        localStorage.setItem(
          "@paseo:daemon-registry",
          JSON.stringify([
            {
              serverId,
              label: "Isolated old host",
              connections: [{ id, type: "directTcp", endpoint, useTls: false }],
              preferredConnectionId: id,
              createdAt: now,
              updatedAt: now,
            },
          ]),
        );
      },
      { serverId: realHost.serverId, targetPort: port },
    );
    await page.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
  } else
    await page.evaluate((p) => {
      document.title = "LOCAL NETWORK PERMISSION PROOF";
      const button = document.createElement("button");
      button.textContent = "Test local connection";
      button.id = "local-network-proof-trigger";
      button.style.cssText = "position:fixed;top:5px;left:5px;z-index:2147483647";
      button.addEventListener("click", () => {
        window.proofSocketState = "pending";
        const socket = new WebSocket(`ws://localhost:${p}/`);
        socket.addEventListener("open", () => {
          window.proofSocketState = "open";
        });
        socket.addEventListener("error", () => {
          window.proofSocketState = "error";
        });
      });
      document.body.appendChild(button);
    }, port);
  if (!realHost) await page.locator("#local-network-proof-trigger").click();
}

function assertDisposableRunner() {
  if (process.env.CI !== "true" || process.platform !== "win32" || !process.env.RUNNER_TEMP) {
    throw new Error("Disposable Windows CI only");
  }
}

function permissionProofPassed(out, realHost, connections) {
  return (
    out.nativeUi?.clicked === true &&
    out.permissionAfter["loopback-network"] === "granted" &&
    connections > 0 &&
    (!realHost || out.daemonVersion === "0.10.2")
  );
}

async function main({ realHost } = {}) {
  assertDisposableRunner();
  const site =
    process.env.PASEO_SMOKE_BRAND === "apporo"
      ? "https://smart.apporo.ai"
      : "https://smart.woowtech.io";
  const server = realHost ? null : http.createServer();
  const wss = server ? new WebSocketServer({ server }) : null;
  let connections = 0;
  wss?.on("connection", (socket) => {
    connections++;
    socket.close();
  });
  if (server) await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = realHost ? Number(realHost.listen.split(":").at(-1)) : server.address().port;
  const prefix = realHost ? "browser-real-host" : "browser-permission";
  const out = {
    site,
    port,
    browser: "Google Chrome headed",
    kind: realHost
      ? "published 0.10.2 host; actual site connection"
      : "synthetic loopback server; actual site origin",
  };
  const browser = await chromium.launch({
    channel: "chrome",
    headless: false,
    args: ["--force-renderer-accessibility"],
  });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    watchRealHost(page, realHost, port, out, () => {
      connections++;
    });
    await page.goto(site, { waitUntil: "domcontentloaded", timeout: 60_000 });
    async function permissions() {
      return page.evaluate(async () => {
        const states = {};
        for (const name of ["loopback-network", "local-network"]) {
          try {
            states[name] = (await navigator.permissions.query({ name })).state;
          } catch (e) {
            states[name] = String(e);
          }
        }
        return states;
      });
    }
    out.permissionBefore = await permissions();
    await beginConnection(page, realHost, port);
    await delay(3000);
    out.socketBeforeChoice = realHost
      ? "app-managed"
      : await page.evaluate(() => window.proofSocketState);
    // Inspect only this disposable runner's Chrome UI; invoke an actual native accessibility button.
    const ps = String.raw`
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
function Save-Screen($name) {
  $bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $bmp = New-Object System.Drawing.Bitmap $bounds.Width,$bounds.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($bounds.Left,$bounds.Top,0,0,$bounds.Size)
  $bmp.Save((Join-Path $env:RUNNER_TEMP $name),[System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
}
Save-Screen '${prefix}-before.png'
$root = [System.Windows.Automation.AutomationElement]::RootElement
$names = @(); $clickCount = 0
for ($round = 0; $round -lt 4; $round++) {
  $found = $false
  $top = $root.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
  $chromeIds = @(Get-Process chrome -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
  foreach ($w in $top) {
    if ($chromeIds -notcontains $w.Current.ProcessId) { continue }
    $all = $w.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
    foreach ($el in $all) {
      try {
        $name = $el.Current.Name
        if ($name -match 'local network|loopback|allow|block|permission') { $names += ("{0}|{1}|{2}" -f $name,$el.Current.ControlType.ProgrammaticName,$el.Current.AutomationId) }
        if ($name -in @('Allow','Allow this time','Allow while visiting the site') -and -not $el.Current.IsOffscreen) {
          $pattern = $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
          $pattern.Invoke(); $found = $true; $clickCount++; break
        }
      } catch {}
    }
    if ($found) { break }
  }
  if (-not $found) { break }
  Start-Sleep -Seconds 2
}
Start-Sleep -Seconds 2
Save-Screen '${prefix}-after.png'
@{names=@($names | Select-Object -Unique | Select-Object -First 50); clicked=($clickCount -gt 0); clickCount=$clickCount} | ConvertTo-Json -Compress
`;
    try {
      out.nativeUi = JSON.parse(
        execFileSync(
          "powershell.exe",
          [
            "-NoProfile",
            "-NonInteractive",
            "-EncodedCommand",
            Buffer.from(ps, "utf16le").toString("base64"),
          ],
          { encoding: "utf8", timeout: 20_000 },
        ).trim(),
      );
    } catch (e) {
      out.nativeUiError = String(e);
    }
    await delay(10000);
    out.permissionAfter = await permissions();
    out.socketAfterChoice = realHost
      ? "app-managed"
      : await page.evaluate(() => window.proofSocketState);
    out.connections = connections;
    out.pass = permissionProofPassed(out, realHost, connections);
    console.log("HEADED_BROWSER_PERMISSION_RESULT", JSON.stringify(out));
    await page.screenshot({ path: `${process.env.RUNNER_TEMP}/${prefix}-page.png` });
    if (!out.pass)
      throw new Error(`Headed browser permission proof failed: ${JSON.stringify(out)}`);
  } finally {
    fs.writeFileSync(`${process.env.RUNNER_TEMP}/${prefix}.json`, JSON.stringify(out, null, 2));
    await browser.close();
    wss?.close();
    server?.close();
  }
}
if (require.main === module)
  main().catch((error) => {
    console.error(error.stack || error);
    process.exitCode = 1;
  });
module.exports = { main };
