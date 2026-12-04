import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { pathToFileURL } from "node:url";

function validJournalStatus(status, command) {
  if (status !== "WARNED") return ["COMPLETED", "SKIPPED", "FAILED"].includes(status);
  // Maestro 2.12 records an expired optional extendedWaitUntil as WARNED.
  // Accept that journal state only for optional assertions; it proves nothing.
  const [type, value] = Object.entries(command)[0];
  return type === "assertConditionCommand" && value?.optional === true;
}

// Maestro 2.12 commands.json is a flat execution journal. Nested runFlow/repeat
// commands are declarations, not evidence that their branches actually executed.
function readJournal(commands) {
  const reasons = [];
  const events = [];
  if (!Array.isArray(commands) || commands.length === 0) {
    reasons.push("MISSING_COMMANDS");
    return { events, reasons };
  }
  let previous = -1;
  for (const record of commands) {
    const meta = record?.metadata;
    const command = meta?.evaluatedCommand ?? record?.command;
    if (
      !Number.isInteger(meta?.sequenceNumber) ||
      meta.sequenceNumber <= previous ||
      !command ||
      typeof command !== "object" ||
      Object.keys(command).length !== 1 ||
      !validJournalStatus(meta?.status, command)
    ) {
      reasons.push("INVALID_COMMAND_JOURNAL");
      return { events: [], reasons };
    }
    previous = meta.sequenceNumber;
    const [type, value] = Object.entries(command)[0];
    // An optional wait timing out is neither success evidence nor a whole-flow failure.
    if (meta.status === "FAILED" && value?.optional !== true) {
      reasons.push("FAILED_REQUIRED_COMMAND");
    }
    if (meta.status !== "COMPLETED") continue;
    events.push({ type, value, seq: meta.sequenceNumber });
  }
  return { events, reasons };
}

function executionFacts(events) {
  const taps = (id) =>
    events.filter((e) => e.type === "tapOnElement" && e.value?.selector?.idRegex === id);
  const submits = taps("direct-host-submit");
  const menus = taps("menu-button");
  const assertions = events.filter(
    (e) => e.type === "assertConditionCommand" && e.value?.optional !== true,
  );
  const asserted = (id, visibility, after = -1, before = Infinity) =>
    assertions.some((e) => {
      const condition = e.value?.condition;
      const selector = condition?.[visibility];
      return (
        e.seq > after &&
        e.seq < before &&
        condition &&
        Object.keys(condition).length === 1 &&
        selector?.idRegex === id &&
        selector.optional !== true
      );
    });
  const failure = (after, before) =>
    asserted("direct-host-connection-error", "visible", after, before);
  const welcome = (visibility, after) => asserted("welcome-screen", visibility, after);
  return { submits, menus, assertions, asserted, failure, welcome };
}

const phaseChecks = {
  "first-failure": ({ submits, failure, welcome }) => ({
    EXPECTED_ONE_INITIAL_SUBMISSION: submits.length === 1,
    MISSING_FAILURE_AFTER_INPUT: failure(submits[0]?.seq ?? Infinity),
    MISSING_WELCOME_AFTER_FAILURE: welcome("visible", submits[0]?.seq ?? Infinity),
  }),
  recovered: ({ submits, failure, welcome }) => ({
    EXPECTED_ONE_EXPLICIT_RETRY: submits.length === 1,
    MISSING_RECOVERY_AFTER_RETRY: welcome("notVisible", submits[0]?.seq ?? Infinity),
    FAILURE_REMAINS_AFTER_RETRY: !failure(submits[0]?.seq ?? Infinity),
  }),
  exhausted: ({ submits, failure, welcome }) => ({
    // This phase follows the independently audited initial failure, so exactly two retries remain.
    EXPECTED_TWO_RETRIES: submits.length === 2,
    MISSING_FIRST_RETRY_FAILURE: failure(submits[0]?.seq ?? Infinity, submits[1]?.seq ?? -1),
    MISSING_SECOND_RETRY_FAILURE: failure(submits[1]?.seq ?? Infinity),
    MISSING_WELCOME_AFTER_EXHAUSTION: welcome("visible", submits[1]?.seq ?? Infinity),
    UNEXPECTED_SUCCESS: !welcome("notVisible", -1),
  }),
  "sidebar-open": ({ submits, menus, assertions, asserted }) => {
    const before = assertions.find(
      (e) =>
        e.value?.condition?.visible?.idRegex === "sidebar-settings" &&
        e.value.condition.visible.optional !== true,
    );
    return {
      ALREADY_OPEN_SIDEBAR_WAS_TOGGLED: submits.length === 0 && menus.length === 0,
      MISSING_SIDEBAR_BEFORE_AND_AFTER:
        before && asserted("sidebar-settings", "visible", before.seq),
    };
  },
  "sidebar-closed": ({ submits, menus, asserted }) => ({
    WRONG_SIDEBAR_TAP_COUNT: submits.length === 0 && menus.length >= 1 && menus.length <= 2,
    MISSING_CLOSED_SIDEBAR_PRECONDITION: asserted(
      "sidebar-settings",
      "notVisible",
      -1,
      menus[0]?.seq ?? -1,
    ),
    MISSING_OPEN_SIDEBAR_RESULT: asserted(
      "sidebar-settings",
      "visible",
      menus.at(-1)?.seq ?? Infinity,
    ),
  }),
};

export function auditRetryPhase({ phase, exitCode, commands }) {
  const { events, reasons } = readJournal(commands);
  const facts = executionFacts(events);
  if (exitCode !== 0) reasons.push("MAESTRO_DID_NOT_COMPLETE");
  if (
    [...facts.submits, ...facts.menus].some(
      (e) => e.value.optional === true || e.value.selector.optional === true,
    )
  ) {
    reasons.push("OPTIONAL_ACTION_CANNOT_PROVE_EXECUTION");
  }
  if (!Object.hasOwn(phaseChecks, phase)) reasons.push("UNKNOWN_PHASE");
  else
    reasons.push(
      ...Object.entries(phaseChecks[phase](facts))
        .filter(([, ok]) => !ok)
        .map(([reason]) => reason),
    );
  return {
    phase,
    passed: reasons.length === 0,
    reasons,
    counts: {
      records: Array.isArray(commands) ? commands.length : 0,
      submissions: facts.submits.length,
      menuTaps: facts.menus.length,
      requiredAssertions: facts.assertions.length,
    },
  };
}

async function main() {
  const [phase, file, exit] = process.argv.slice(2);
  try {
    if (!file || !/^(0|[1-9][0-9]{0,2})$/.test(exit ?? "")) throw new Error();
    const info = await stat(file);
    if (!info.isFile() || info.size > 16 * 1024 * 1024) throw new Error();
    const bytes = await readFile(file);
    if (bytes.length > 16 * 1024 * 1024) throw new Error();
    const result = auditRetryPhase({ phase, exitCode: Number(exit), commands: JSON.parse(bytes) });
    console.log(
      JSON.stringify({
        ...result,
        receiptBytes: bytes.length,
        receiptSHA256: createHash("sha256").update(bytes).digest("hex"),
      }),
    );
    process.exitCode = result.passed ? 0 : 1;
  } catch {
    console.log(
      JSON.stringify({ phase, passed: false, reasons: ["RECEIPT_UNREADABLE"], counts: null }),
    );
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
