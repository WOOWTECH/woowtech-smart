// STAND-IN for CI only (.github/workflows/review-host-image-check.yml). NOT the review hosts' demo
// agent: the real one lives only on the hosts and is never committed. This is the smallest ACP agent
// that does what in-image-smoke.sh and review-host-app-e2e.yml check: it starts, opens sessions, and on
// a prompt asks for permission for one fake edit (so the daemon shows an approval card), then says
// whether it was approved. A prompt that starts with "ping" gets a plain reply instead ("pong ..."),
// so the app e2e can send a message in a new chat and see an answer. It edits nothing.
import { Readable, Writable } from "node:stream";
import { pathToFileURL } from "node:url";

const acp = await import(
  process.env.ACP_SDK ? pathToFileURL(process.env.ACP_SDK).href : "@agentclientprotocol/sdk"
);

class StandInAgent {
  constructor(connection) {
    this.connection = connection;
    this.sessions = new Map();
  }

  async initialize() {
    return { protocolVersion: acp.PROTOCOL_VERSION, agentCapabilities: { loadSession: true } };
  }

  async authenticate() {
    return {};
  }

  async newSession(params) {
    const sessionId = crypto.randomUUID();
    this.sessions.set(sessionId, { cwd: params.cwd });
    return { sessionId };
  }

  async loadSession(params) {
    this.sessions.set(params.sessionId, { cwd: params.cwd });
    return {};
  }

  async setSessionMode() {
    return {};
  }

  async cancel() {}

  async prompt(params) {
    const { sessionId } = params;
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error(`Unknown session ${sessionId}`);
    const text = (params.prompt || [])
      .filter((block) => block && block.type === "text")
      .map((block) => block.text)
      .join(" ")
      .trim();
    if (/^ping/i.test(text)) {
      await this.say(sessionId, `Demo Agent (CI stand-in) reply: pong ${text}`);
      return { stopReason: "end_turn" };
    }
    await this.connection.sessionUpdate({
      sessionId,
      update: {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "CI stand-in agent: asking for approval of a fake edit." },
      },
    });
    const path = `${session.cwd}/STANDIN.txt`;
    const toolCall = {
      toolCallId: `standin-${crypto.randomUUID()}`,
      title: "Edit STANDIN.txt (CI stand-in, nothing is written)",
      kind: "edit",
      status: "pending",
      locations: [{ path }],
      rawInput: { path },
      content: [{ type: "diff", path, oldText: "a\n", newText: "b\n" }],
    };
    await this.connection.sessionUpdate({ sessionId, update: { sessionUpdate: "tool_call", ...toolCall } });
    const answer = await this.connection.requestPermission({
      sessionId,
      toolCall,
      options: [
        { kind: "allow_once", name: "Allow", optionId: "allow" },
        { kind: "reject_once", name: "Reject", optionId: "reject" },
      ],
    });
    if (answer.outcome.outcome === "cancelled") return { stopReason: "cancelled" };
    const approved = answer.outcome.outcome === "selected" && answer.outcome.optionId === "allow";
    await this.say(
      sessionId,
      approved
        ? "Demo Agent (CI stand-in): approved, the fake edit is done. Nothing was written."
        : "Demo Agent (CI stand-in): rejected, nothing was changed.",
    );
    return { stopReason: "end_turn" };
  }

  async say(sessionId, text) {
    await this.connection.sessionUpdate({
      sessionId,
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
    });
  }
}

const stream = acp.ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin));
new acp.AgentSideConnection((connection) => new StandInAgent(connection), stream);
