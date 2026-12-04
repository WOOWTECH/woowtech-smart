import assert from "node:assert/strict";
import test from "node:test";
import { auditRetryPhase } from "./retry-receipt.mjs";

const tap = (id) => ({ tapOnElement: { selector: { idRegex: id }, optional: false } });
const visible = (id, visibility = "visible", optional = false) => ({
  assertConditionCommand: { condition: { [visibility]: { idRegex: id } }, optional },
});
const journal = (commands) =>
  commands.map((command, sequenceNumber) => ({
    command,
    metadata: { status: "COMPLETED", sequenceNumber, evaluatedCommand: command },
  }));
const audit = (phase, list, exitCode = 0) =>
  auditRetryPhase({ phase, exitCode, commands: journal(list) });
const first = [
  tap("direct-host-submit"),
  visible("direct-host-connection-error"),
  visible("welcome-screen"),
];
const recovery = [tap("direct-host-submit"), visible("welcome-screen", "notVisible")];
const exhausted = [
  tap("direct-host-submit"),
  visible("direct-host-connection-error"),
  tap("direct-host-submit"),
  visible("direct-host-connection-error"),
  visible("welcome-screen"),
];

test("requires a completed initial submission followed by actual failure assertions", () => {
  assert.equal(audit("first-failure", first).passed, true);
  assert.equal(audit("first-failure", [first[1], first[2], first[0]]).passed, false);
  assert.equal(
    audit("first-failure", [first[0], visible("direct-host-input-error"), first[2]]).passed,
    false,
  );
});

test("recovery requires exactly one explicit retry and nonoptional success afterwards", () => {
  assert.equal(audit("recovered", recovery).passed, true);
  assert.equal(
    audit("recovered", [recovery[0], visible("welcome-screen", "notVisible", true)]).passed,
    false,
  );
  assert.equal(audit("recovered", [recovery[0], recovery[0], recovery[1]]).passed, false);
  assert.equal(audit("recovered", recovery, 1).passed, false);
});

test("exhaustion requires both retry failures and rejects a fabricated success or third retry", () => {
  assert.equal(audit("exhausted", exhausted).passed, true);
  assert.equal(
    audit(
      "exhausted",
      exhausted.filter((_, i) => i !== 1),
    ).passed,
    false,
  );
  assert.equal(
    audit("exhausted", [...exhausted, visible("welcome-screen", "notVisible")]).passed,
    false,
  );
  assert.equal(audit("exhausted", [...exhausted, tap("direct-host-submit")]).passed, false);
});

test("does not count unexecuted nested flow declarations as taps or assertions", () => {
  const nested = {
    runFlowCommand: { commands: first, condition: { visible: { idRegex: "never-present" } } },
  };
  const result = audit("first-failure", [nested]);
  assert.equal(result.passed, false);
  assert.equal(result.counts.submissions, 0);
  assert.equal(result.counts.requiredAssertions, 0);
});

test("counts actual nested-depth execution records only once", () => {
  const declared = { runFlowCommand: { commands: recovery } };
  const commands = journal([declared, ...recovery]);
  commands[1].metadata.depth = 1;
  commands[2].metadata.depth = 1;
  const result = auditRetryPhase({ phase: "recovered", exitCode: 0, commands });
  assert.equal(result.passed, true);
  assert.equal(result.counts.submissions, 1);
});

test("skipped retry is not an executed retry", () => {
  const commands = journal(recovery);
  commands[0].metadata.status = "SKIPPED";
  assert.equal(auditRetryPhase({ phase: "recovered", exitCode: 0, commands }).passed, false);
});

test("optional failed waits do not prove success; failed required assertions invalidate the receipt", () => {
  const commands = journal([...recovery, visible("welcome-screen", "notVisible", true)]);
  commands[2].metadata.status = "FAILED";
  assert.equal(auditRetryPhase({ phase: "recovered", exitCode: 0, commands }).passed, true);
  commands[2].metadata.evaluatedCommand.assertConditionCommand.optional = false;
  assert.equal(auditRetryPhase({ phase: "recovered", exitCode: 0, commands }).passed, false);
});

test("Maestro WARNED optional waits do not invalidate completed required evidence", () => {
  for (const [phase, actions] of [
    ["first-failure", first],
    ["recovered", recovery],
    ["exhausted", exhausted],
  ]) {
    const commands = journal([
      actions[0],
      visible("welcome-screen", "notVisible", true),
      ...actions.slice(1),
    ]);
    commands[1].metadata.status = "WARNED";
    const result = auditRetryPhase({ phase, exitCode: 0, commands });
    assert.equal(result.passed, true, phase);
    assert.equal(result.counts.requiredAssertions, actions.length - result.counts.submissions);
  }
});

test("WARNED waits cannot supply missing required recovery evidence", () => {
  const commands = journal([
    tap("direct-host-submit"),
    visible("welcome-screen", "notVisible", true),
  ]);
  commands[1].metadata.status = "WARNED";
  const result = auditRetryPhase({ phase: "recovered", exitCode: 0, commands });
  assert.equal(result.passed, false);
  assert.equal(result.counts.requiredAssertions, 0);
  assert.ok(result.reasons.includes("MISSING_RECOVERY_AFTER_RETRY"));
});

test("WARNED is accepted only for optional assertions, not required assertions or actions", () => {
  for (const command of [visible("welcome-screen", "notVisible"), tap("direct-host-submit")]) {
    for (const optional of [false, true]) {
      const copy = structuredClone(command);
      Object.values(copy)[0].optional = optional;
      if (optional && copy.assertConditionCommand) continue;
      const commands = journal([...recovery, copy]);
      commands.at(-1).metadata.status = "WARNED";
      const result = auditRetryPhase({ phase: "recovered", exitCode: 0, commands });
      assert.equal(result.passed, false);
      assert.ok(result.reasons.includes("INVALID_COMMAND_JOURNAL"));
    }
  }
});

test("missing, partial, malformed and out-of-order journals cannot pass", () => {
  for (const commands of [null, {}, [], [null], [{ command: {} }]]) {
    assert.equal(auditRetryPhase({ phase: "recovered", exitCode: 0, commands }).passed, false);
  }
  for (const mutation of [
    (a) => {
      a[1].metadata.sequenceNumber = 0;
    },
    (a) => {
      a[1].metadata.status = "RUNNING";
    },
    (a) => {
      delete a[1].metadata.sequenceNumber;
    },
  ]) {
    const commands = journal(recovery);
    mutation(commands);
    assert.equal(auditRetryPhase({ phase: "recovered", exitCode: 0, commands }).passed, false);
  }
});

test("already-open sidebar must remain visible without a menu toggle", () => {
  assert.equal(
    audit("sidebar-open", [visible("sidebar-settings"), visible("sidebar-settings")]).passed,
    true,
  );
  assert.equal(audit("sidebar-open", [visible("sidebar-settings")]).passed, false);
  assert.equal(
    audit("sidebar-open", [tap("menu-button"), visible("sidebar-settings")]).passed,
    false,
  );
});

test("an optional completed tap is insufficient evidence of an actual retry", () => {
  const commands = journal(recovery);
  commands[0].metadata.evaluatedCommand.tapOnElement.optional = true;
  assert.equal(auditRetryPhase({ phase: "recovered", exitCode: 0, commands }).passed, false);
});

test("closed sidebar requires precondition, bounded taps and visible result", () => {
  const before = visible("sidebar-settings", "notVisible");
  const after = visible("sidebar-settings");
  assert.equal(audit("sidebar-closed", [before, tap("menu-button"), after]).passed, true);
  assert.equal(
    audit("sidebar-closed", [before, tap("menu-button"), tap("menu-button"), after]).passed,
    true,
  );
  assert.equal(audit("sidebar-closed", [tap("menu-button"), after]).passed, false);
  assert.equal(
    audit("sidebar-closed", [
      before,
      tap("menu-button"),
      tap("menu-button"),
      tap("menu-button"),
      after,
    ]).passed,
    false,
  );
  assert.equal(audit("sidebar-closed", [before, tap("menu-button")]).passed, false);
});
