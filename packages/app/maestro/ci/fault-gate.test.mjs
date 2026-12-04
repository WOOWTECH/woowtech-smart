import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import net from "node:net";
import test from "node:test";
import { startFaultGate } from "./fault-gate.mjs";

async function fixture(t, options = {}) {
  let requests = 0;
  const bytes = Buffer.from([0, 1, 13, 10, 255, 31, 65]);
  const upstream = http.createServer((_request, response) => {
    requests++;
    response.writeHead(200, { "Content-Type": "application/octet-stream" });
    response.end(bytes);
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const gate = await startFaultGate({ targetPort: upstream.address().port, ...options });
  t.after(async () => {
    await gate.close();
    upstream.closeAllConnections();
    await new Promise((resolve) => upstream.close(resolve));
  });
  return { gate, bytes, requests: () => requests };
}

function request(port) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: "127.0.0.1", port, path: "/", agent: false }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, bytes: Buffer.concat(chunks) }));
      res.on("error", reject);
    });
    req.on("error", reject);
    req.setTimeout(2000, () => req.destroy(new Error("test request timed out")));
  });
}

test("all automatic reconnects stay blocked until an explicit phase change", async (t) => {
  const { gate, bytes, requests } = await fixture(t);
  for (let i = 0; i < 7; i++) await assert.rejects(request(gate.port));
  assert.equal(requests(), 0);
  assert.equal(gate.snapshot().rejected, 7);
  gate.allow();
  const response = await request(gate.port);
  assert.equal(response.status, 200);
  assert.deepEqual(response.bytes, bytes);
  assert.equal(requests(), 1);
});

test("three failure phases never reach upstream, regardless of sockets per attempt", async (t) => {
  const { gate, requests } = await fixture(t);
  for (let phase = 0; phase < 3; phase++) {
    gate.block();
    await Promise.all(Array.from({ length: phase + 1 }, () => assert.rejects(request(gate.port))));
  }
  assert.equal(gate.snapshot().accepted, 6);
  assert.equal(gate.snapshot().forwarded, 0);
  assert.equal(requests(), 0);
});

test("reblocking closes an established connection and only later connections can recover", async (t) => {
  const { gate, bytes } = await fixture(t);
  gate.allow();
  const socket = net.connect(gate.port, "127.0.0.1");
  socket.on("error", () => {});
  t.after(() => socket.destroy());
  await once(socket, "connect");
  const closed = new Promise((resolve) => socket.once("close", resolve));
  gate.block();
  await closed;
  assert.equal(gate.snapshot().active, 0);
  await assert.rejects(request(gate.port));
  gate.allow();
  assert.deepEqual((await request(gate.port)).bytes, bytes);
});

test("bounded connection count refuses excess connections without evicting the first", async (t) => {
  const { gate } = await fixture(t, { maxConnections: 1 });
  gate.allow();
  const socket = net.connect(gate.port, "127.0.0.1");
  socket.on("error", () => {});
  t.after(() => socket.destroy());
  await once(socket, "connect");
  await assert.rejects(request(gate.port));
  assert.equal(gate.snapshot().active, 1);
  assert.equal(gate.snapshot().rejected, 1);
});

test("cleanup is idempotent and refuses all future requests and transitions", async (t) => {
  const { gate } = await fixture(t);
  gate.allow();
  await Promise.all([gate.close(), gate.close()]);
  assert.equal(gate.snapshot().closed, true);
  await assert.rejects(request(gate.port));
  assert.throws(() => gate.allow(), /closed/);
  assert.throws(() => gate.block(), /closed/);
});

test("invalid endpoints and unbounded configurations are rejected before listening", async () => {
  for (const targetPort of [0, 65536, -1, 1.5, "6770"]) {
    await assert.rejects(startFaultGate({ targetPort }), /port/);
  }
  await assert.rejects(startFaultGate({ targetPort: 6770, maxConnections: 0 }), /bound/);
});
