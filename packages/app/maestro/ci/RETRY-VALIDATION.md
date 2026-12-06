# Direct-connection retry validation

The compact form reports connection failure inline. The retry flow uses
`direct-host-connection-error`; `direct-host-input-error` is an input validation
failure and must not cause another submission. Build the app and run the flow
from the same source revision. An older app without these identifiers cannot
validate this change.

## Tools that do not operate a device

```sh
node --test --test-timeout=10000 packages/app/maestro/ci/fault-gate.test.mjs packages/app/maestro/ci/retry-receipt.test.mjs packages/app/maestro/ci/retry-validation.test.mjs
node packages/app/maestro/ci/retry-receipt.mjs first-failure /private/evidence/commands.json 0
```

`fault-gate.mjs` exports `startFaultGate({ targetPort })`. Both its listener and
upstream are restricted to loopback. It starts blocked and remains blocked until
the controller explicitly calls `allow()`. It does not infer a UI submission
from a TCP connection: one submission may reconnect several times.
`block()` also terminates existing connections; `close()` releases the listener
and all owned sockets. Counters contain no payloads. There is no network-accessible
control endpoint.

The controller also requires traffic evidence: the initial failure must increase
the gate's rejected counter without forwarding traffic. Recovery must increase
the forwarded counter after `allow()`. Exhaustion must increase rejected traffic
while remaining blocked, without forwarding or changing the gate generation.
Missing, invalid or unchanged counters fail with `FAULT_TRAFFIC_NOT_PROVEN`, even
if the UI journal passes. These checks establish that the chosen transport was
exercised; socket counts still do not stand in for the journal's UI tap counts.

`retry-receipt.mjs` audits a phase of a Maestro 2.12 flat `commands.json` journal.
It counts completed execution records, not commands merely declared inside a
conditional flow or repeat. Missing or malformed receipts, unfinished actions,
optional taps, and optional success assertions cannot establish a pass. Its CLI
emits counts, fixed failure codes, and a hash of the input receipt; no input text
or UI tree is printed. Its unit tests use synthetic journals. A passing phase
alone does not establish a complete recovery scenario or source provenance.
Maestro marks an expired optional wait as `WARNED`. The auditor accepts this
state only for optional assertions and never counts it as completed evidence.
Required assertions and actions must still complete successfully.

## Native cases still required

Use a fresh, test-owned emulator/simulator, the matching app, an isolated host
daemon, the shared build queue, and the existing disk gate. Do not reset a shared
device or use a saved production host. Preserve the original flow, command JSON,
process exit codes, candidate/app hashes, flow hashes, device identity, and gate
snapshots with each run. Never substitute a previous successful connection for
the first failed attempt.

| Case                        | Required execution evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First failure then recovery | While the gate stays blocked, execute exactly one `direct-host-submit`; require visible connection-error and welcome-screen assertions. Audit this `first-failure` receipt before calling `allow()`. In the same app/form, run `retry-direct-connection.yaml`, then require a nonoptional welcome-screen-not-visible assertion. Audit the `recovered` receipt: exactly one actual retry must have executed. Both phases and matching provenance are required.                      |
| Retry exhaustion            | Start from a separately audited first-failure phase and keep the gate blocked. Run the same retry helper twice, requiring the failure marker after each retry and welcome-screen visible after the second. Audit `exhausted`: two retries, three submissions including the initial phase, no success assertion. These negative-case assertions may finish with exit 0; they do not mean a connection succeeded. The production flow must retain its final mandatory success check. |
| Sidebar already open        | Require sidebar-settings visible before and after executing the production sidebar conditions. Audit `sidebar-open`: no menu-button taps and no connection submissions. A lone visible assertion is insufficient.                                                                                                                                                                                                                                                                  |
| Sidebar initially closed    | Require sidebar-settings not visible before the production sidebar conditions and visible afterwards. Audit `sidebar-closed`: one or at most two actual menu-button taps, no connection submissions.                                                                                                                                                                                                                                                                               |

## Running the cases when native prerequisites are ready

The existing manual `settings-android-emulator.yml` workflow accepts
`retry_case=recovered` or `retry_case=exhausted` (default `none`). Each dispatch
creates its own isolated test device. Select Android or the iPhone flow; the
iPad layout flow is not a retry case. For example, after pushing the branch:

```sh
gh workflow run -R WOOWTECH/woowtech-smart settings-android-emulator.yml --ref <branch> -f platform=android -f brand=woowtech -f retry_case=recovered
```

Run exhaustion in another fresh job. Reusing a candidate artifact for a retry
case requires its recorded commit to match the test commit exactly; otherwise
the job stops before installation. Normal `retry_case=none` retests keep their
existing explicit candidate-reuse behavior. The workflow grants no publishing
or deployment permissions. Its artifact is evidence only after the native
phases and traffic/journal audits complete.

The existing `run-native.mjs` accepts `MAESTRO_RETRY_CASE=recovered` or `exhausted`.
The recovery case also exercises both sidebar states. Each connection case needs
its own fresh app/test-device state and evidence directory; the runner never
clears app data, boots a simulator, installs an app, or builds a candidate.

Each iOS phase configures Maestro's notification permission handler with
`setPermissions` before its existing commands. Maestro 2.12.1 stores this handler
in the driver, which is reinstalled for a new invocation. Only the first phase
launches the app; without configuring later drivers, the post-connection system
notification prompt can cover the sidebar. This uses Maestro's documented
[notification handling](https://docs.maestro.dev/maestro-flows/flow-control-and-logic/permissions),
does not relaunch the app between phases, and does not establish notification
delivery or permission UX acceptance. Android plans and the production flows
are unchanged.

Set `APP_ID`, `EVIDENCE`, and `DEVICE_ID` as for the existing runner. Set
`RETRY_TEST_DEVICE_OWNED=1` only for the dedicated test emulator/simulator that was
actually allocated through the team queue. The retry preflight requires 5 GiB
free on the temporary-files volume and verifies a booted iOS Simulator entry or
the selected Android emulator's `ro.kernel.qemu=1`. It does not accept physical
device identifiers. Preserve the matching candidate/source provenance separately;
the device ownership flag and flow hashes do not prove the installed app's source.

```sh
# After the above variables, matching app, and queue allocation are in place:
MAESTRO_RETRY_CASE=recovered RETRY_TEST_DEVICE_OWNED=1 node --import tsx packages/app/maestro/ci/run-native.mjs ios
# Use a separate fresh test state and evidence directory for exhausted.
```

The controller splits the first-failure and recovery phases, audits the first
receipt and rejected traffic, and only then opens the gate. It derives input and sidebar commands from
the production flow, copies the actual retry helper, and records their hashes.
Every phase has a private directory, raw logs, command receipts, JUnit output
and an exit record. Android retains a three-minute command deadline. The iOS
command deadline includes the configured XCTest driver startup allowance (at most
five minutes), three minutes for flow execution and thirty seconds for journal
finalization: eight and a half minutes with the CI startup setting. This is a
single outer deadline, not separately enforced phase timers; UI assertion waits
and retry counts remain unchanged. The original three-minute outer deadline cut
off an iPhone run during its optional wait after driver startup consumed about
ninety seconds. Exit records now include the outer deadline and elapsed time.
Each Maestro invocation owns
a separate POSIX process group. Timeout, cancellation or output overflow stops
that group with TERM, then KILL after two seconds; bounded cleanup must confirm
the group is gone. Captured stdout and stderr share a 16 MiB bound. Exit records
distinguish timeout (124), output/cleanup failure (125), startup failure (126/127),
interruption (130/143), and the actual process exit. A successful launcher also
cleans any descendants in its group. These guarantees cover inherited process
groups on macOS/Linux; detached descendants that create their own session are
outside this mechanism. An unreadable or ambiguous receipt stops the case.
Finally, the runner closes its gate and isolated daemon
and removes only its own Android reverse mapping, including when result writing
fails. A normal happy-path run without `MAESTRO_RETRY_CASE` does not exercise this
matrix. Controller tests use substituted Maestro receipts and read-only device
query responses; they do not constitute native UI acceptance. The old
one-dropped-TCP fixture is insufficient for these claims. A controller integration
test now uses real loopback HTTP for recovery and exhaustion, with synthetic UI
journals; it remains separate from native acceptance. On wide layouts the
exhaustion plan dismisses each new failure alert before checking the inline
error, using the production helper's existing alert-dismissal command.
