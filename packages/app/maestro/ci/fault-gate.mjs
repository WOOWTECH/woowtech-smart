import net from "node:net";

// Test-owned loopback transport. A phase stays blocked until the UI controller explicitly
// opens it; automatic socket reconnects cannot consume a one-connection fault budget.
export async function startFaultGate({ targetPort, maxConnections = 32 }) {
  if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
    throw new Error("invalid loopback target port");
  }
  if (!Number.isInteger(maxConnections) || maxConnections < 1 || maxConnections > 128) {
    throw new Error("invalid connection bound");
  }
  let blocked = true;
  let closed = false;
  let generation = 0;
  let closing;
  const pairs = new Set();
  const counts = { accepted: 0, rejected: 0, forwarded: 0, upstreamErrors: 0, aborted: 0 };
  const server = net.createServer((client) => {
    counts.accepted++;
    client.on("error", () => {});
    if (blocked || closed || pairs.size >= maxConnections) {
      counts.rejected++;
      client.resetAndDestroy();
      return;
    }
    const epoch = generation;
    const upstream = net.connect({ host: "127.0.0.1", port: targetPort });
    const pair = { client, upstream };
    pairs.add(pair);
    const stop = () => {
      client.destroy();
      upstream.destroy();
      pairs.delete(pair);
    };
    client.on("close", stop);
    upstream.on("close", stop);
    upstream.on("error", () => {
      counts.upstreamErrors++;
      stop();
    });
    client.setTimeout(30_000, stop);
    upstream.setTimeout(30_000, stop);
    upstream.once("connect", () => {
      if (closed || blocked || epoch !== generation) {
        stop();
        return;
      }
      counts.forwarded++;
      client.pipe(upstream).pipe(client);
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const abortConnections = () => {
    counts.aborted += pairs.size;
    for (const { client, upstream } of pairs) {
      client.destroy();
      upstream.destroy();
    }
    pairs.clear();
  };
  return {
    port: server.address().port,
    snapshot: () => ({ blocked, closed, generation, active: pairs.size, ...counts }),
    allow() {
      if (closed) throw new Error("gate is closed");
      blocked = false;
    },
    block() {
      if (closed) throw new Error("gate is closed");
      blocked = true;
      generation++;
      abortConnections();
    },
    close() {
      if (closing) return closing;
      closed = true;
      blocked = true;
      generation++;
      abortConnections();
      closing = new Promise((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        });
      });
      return closing;
    },
  };
}
