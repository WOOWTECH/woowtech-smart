"use strict";

// A real Chrome window in a disposable hosted Windows session. The web origin is official;
// the loopback WebSocket server is synthetic. No browser permission is pre-granted.
const fs = require("node:fs");
const http = require("node:http");
const { execFileSync } = require("node:child_process");
const { chromium } = require("playwright");
const { WebSocketServer } = require("ws");
const { setTimeout: delay } = require("node:timers/promises");

async function main() {
  if (process.env.CI !== "true" || process.platform !== "win32" || !process.env.RUNNER_TEMP) {
    throw new Error("Disposable Windows CI only");
  }
  const site =
    process.env.PASEO_SMOKE_BRAND === "apporo"
      ? "https://smart.apporo.ai"
      : "https://smart.woowtech.io";
  const server = http.createServer();
  const wss = new WebSocketServer({ server });
  let connections = 0;
  wss.on("connection", (socket) => {
    connections++;
    socket.close();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const out = {
    site,
    port,
    browser: "Google Chrome headed",
    kind: "synthetic loopback server; actual site origin",
  };
  const browser = await chromium.launch({
    channel: "chrome",
    headless: false,
    args: ["--force-renderer-accessibility"],
  });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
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
    await page.locator("#local-network-proof-trigger").click();
    await delay(3000);
    out.socketBeforeChoice = await page.evaluate(() => window.proofSocketState);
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
Save-Screen 'browser-permission-before.png'
$root = [System.Windows.Automation.AutomationElement]::RootElement
$top = $root.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
$chromeIds = @(Get-Process chrome -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
$names = @(); $clicked = $false
foreach ($w in $top) {
  if ($chromeIds -notcontains $w.Current.ProcessId) { continue }
  $all = $w.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  foreach ($el in $all) {
    try {
      $name = $el.Current.Name
      if ($name -match 'local network|loopback|allow|block|permission') { $names += ("{0}|{1}|{2}" -f $name,$el.Current.ControlType.ProgrammaticName,$el.Current.AutomationId) }
      if (-not $clicked -and $name -in @('Allow','Allow this time','Allow while visiting the site')) {
        $pattern = $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
        $pattern.Invoke(); $clicked = $true
      }
    } catch {}
  }
}
Start-Sleep -Seconds 2
Save-Screen 'browser-permission-after.png'
@{names=@($names | Select-Object -Unique | Select-Object -First 50); clicked=$clicked} | ConvertTo-Json -Compress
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
    out.socketAfterChoice = await page.evaluate(() => window.proofSocketState);
    out.connections = connections;
    out.pass =
      out.nativeUi?.clicked === true &&
      out.permissionAfter["loopback-network"] === "granted" &&
      connections > 0;
    console.log("HEADED_BROWSER_PERMISSION_RESULT", JSON.stringify(out));
    await page.screenshot({ path: `${process.env.RUNNER_TEMP}/browser-permission-page.png` });
    if (!out.pass) process.exitCode = 1;
  } finally {
    fs.writeFileSync(
      `${process.env.RUNNER_TEMP}/browser-permission.json`,
      JSON.stringify(out, null, 2),
    );
    await browser.close();
    wss.close();
    server.close();
  }
}
main().catch((error) => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
