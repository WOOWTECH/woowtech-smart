"use strict";

// Disposable CI only. The accompanying desktop app owns a private, published 0.10.2 daemon.
// Start a fresh browser against the live branded site, with only that local host in its registry.
const fs = require("node:fs");
const crypto = require("node:crypto");
const { chromium } = require("playwright");

async function verifyWebHost({ page, daemonPort, brand, deadline }) {
  if (!process.env.CI || !process.env.RUNNER_TEMP) throw new Error("Disposable CI only");
  let status;
  while (Date.now() < deadline) {
    status = await page.evaluate(() => window.paseoDesktop.invoke("desktop_daemon_status"));
    if (status?.status === "running" && status.serverId && status.listen) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  if (status?.status !== "running" || !status.serverId || !status.listen) {
    throw new Error(`Old desktop daemon did not become ready: ${JSON.stringify(status)}`);
  }
  if (status.version !== "0.10.2") throw new Error(`Expected 0.10.2 daemon, got ${status.version}`);
  const port = Number(status.listen.split(":").at(-1));
  if (port !== daemonPort) throw new Error(`Unexpected daemon port ${port}`);
  const site = brand === "apporo" ? "https://smart.apporo.ai/" : "https://smart.woowtech.io/";
  const endpoint = `localhost:${port}`;
  const id = `direct:${endpoint}`;
  const now = new Date().toISOString();
  const registry = [{ serverId: status.serverId, label: "CI old host", connections: [{
    id, type: "directTcp", endpoint, useTls: false,
  }], preferredConnectionId: id, createdAt: now, updatedAt: now }];
  const html = await (await fetch(site)).text();
  const meta = { site, daemonVersion: status.version, htmlSha256: crypto.createHash("sha256").update(html).digest("hex"),
    scripts: [...html.matchAll(/src=["']([^"']+\.js(?:\?[^"']*)?)["']/g)].map((m) => m[1]), frames: [] };
  const webBrowser = await chromium.launch({ headless: true });
  try {
    const context = await webBrowser.newContext();
    await context.addInitScript((value) => {
      localStorage.setItem("@paseo:daemon-registry", JSON.stringify(value));
    }, registry);
    await context.grantPermissions(["local-network-access"], { origin: site });
    meta.permission = "local-network-access granted for this isolated origin";
    const web = await context.newPage();
    web.on("websocket", (ws) => {
      if (!ws.url().includes(endpoint)) return;
      meta.frames.push({ event: "socket", url: ws.url() });
      for (const event of ["framesent", "framereceived"]) {
        ws.on(event, ({ payload }) => {
          try {
            const frame = JSON.parse(typeof payload === "string" ? payload : payload.toString());
            const msg = frame.message || frame;
            meta.frames.push({ event, type: frame.type, messageType: msg.type, status: msg.payload?.status,
              serverVersion: msg.payload?.status === "server_info" ? msg.payload?.version : undefined });
          } catch { meta.frames.push({ event, binaryOrNonJson: true }); }
        });
      }
    });
    await web.goto(site, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await web.waitForSelector("#root", { timeout: 60_000 });
    const webDeadline = Date.now() + 90_000;
    const required = ["project.list.response", "fetch_workspaces_response", "fetch_agents_response"];
    while (Date.now() < webDeadline && !required.every((name) => meta.frames.some((f) => f.event === "framereceived" && f.messageType === name))) {
      await new Promise((r) => setTimeout(r, 1000));
    }
    meta.visibleText = (await web.locator("body").innerText()).slice(0, 1200);
    meta.ok = meta.frames.some((f) => f.event === "framereceived" && f.status === "server_info") && required.every((name) => meta.frames.some((f) => f.event === "framereceived" && f.messageType === name));
    await web.screenshot({ path: `${process.env.RUNNER_TEMP}/web-old-host-${brand}.png` });
    if (!meta.ok) throw new Error("The live web app did not receive server_info from the local old host");
    console.log(`LIVE_WEB_OLD_HOST_CONNECTED brand=${brand} daemon=${status.version} htmlSha256=${meta.htmlSha256}`);
  } finally {
    fs.writeFileSync(`${process.env.RUNNER_TEMP}/web-old-host-${brand}.json`, JSON.stringify(meta, null, 2));
    await webBrowser.close();
  }
}
module.exports = { verifyWebHost };
