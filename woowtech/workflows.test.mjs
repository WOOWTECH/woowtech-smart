// woowtech smart runs one GitHub Actions workflow: CI's Ubuntu tests. The other
// workflow files came from upstream. They deploy upstream's web app, relay and
// website, publish releases and Docker images, push Nix hash commits, or need macOS
// runners. They stay in the repo so upstream merges apply cleanly, and are disabled
// in GitHub's UI. GitHub enables every new workflow file, and one with a push
// trigger runs on the push that adds it. woowtech/README.md section 18 has the
// reasons and the steps.
//
//   node --test woowtech/workflows.test.mjs
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { runInNewContext } from "node:vm";

import YAML from "yaml";

import { loadBrand } from "./brands/index.cjs";

const workflowsDir = new URL("../.github/workflows/", import.meta.url);
const desktopDir = new URL("../packages/desktop/", import.meta.url);

function workflow(name) {
  return YAML.parse(readFileSync(new URL(name, workflowsDir), "utf8"));
}

// The workflows GitHub runs for us.
const ENABLED = ["ci.yml"];

// Owner-authorized signing service, invoked only by the manual Desktop Release mode.
// It has no push, PR or standalone dispatch trigger.
const CALL_ONLY = ["pi-agent-signing.yml", "native-parity.yml"];

// Reviewed artifact verification: manual or reusable, never push/PR triggered.
const MANUAL_VERIFICATION = [
  "windows-installed-verify.yml",
  "mobile-license-evidence.yml",
  "settings-desktop-verify.yml",
  "settings-android-emulator.yml",
  "desktop-upgrade-retention.yml",
  "native-android-arm64-dev.yml",
];

// The owner's one exception (2026-11-29): the physical device builds may read the brand's debug
// Firebase files, client settings of the .debug app rather than credentials, so a tester can
// check real pushes. The repository is public, so those apps are uploaded only encrypted.
const DEVICE_BUILD_SECRETS = {
  "native-android-arm64-dev.yml": [
    "WOOWTECH_FIREBASE_ANDROID_DEBUG",
    "WOOWTECH_FIREBASE_IOS_DEBUG",
  ],
  // The settings verifier builds woowtech's .debug app with them to check that it registers its
  // FCM token with the host, and never uploads that app (owner to confirm, 2026-12-28).
  "settings-android-emulator.yml": [
    "WOOWTECH_FIREBASE_ANDROID_DEBUG",
    "WOOWTECH_FIREBASE_IOS_DEBUG",
  ],
};

// Disabled in GitHub: Actions → the workflow → ··· → Disable workflow.
const DISABLED_IN_UI = {
  "android-apk-release.yml": "builds on upstream's EAS project and uploads to a GitHub release",
  "deploy-app.yml":
    "runs deploy:web, which now calls woowtech/scripts/deploy-web.sh (needs the owner's wrangler login on the Mac)",
  "deploy-relay.yml": "deploys upstream's relay config; ours is deployed by hand",
  "deploy-website.yml": "deploys paseo.sh to upstream's Cloudflare account",
  "desktop-release.yml": "builds on macOS and Windows runners and publishes a GitHub release",
  "desktop-rollout.yml": "restamps the rollout of a published desktop release",
  "docker.yml": "builds a two-architecture image on every push and publishes to GHCR on tags",
  "nix-update-hash.yml": "needs upstream's bot app and pushes commits to main",
  "nix.yml": "runs a macOS job and expects upstream's app name",
  "release-notes-sync.yml": "creates and edits GitHub releases from upstream's CHANGELOG.md",
};

test("every workflow file is classified as CI, call-only, manual verification or disabled", () => {
  // GitHub only reads .yml and .yaml files directly in .github/workflows.
  const files = readdirSync(workflowsDir)
    .filter((name) => /\.ya?ml$/.test(name))
    .sort();
  const known = [...ENABLED, ...CALL_ONLY, ...MANUAL_VERIFICATION, ...Object.keys(DISABLED_IN_UI)];
  assert.deepEqual(
    {
      new: files.filter((name) => !known.includes(name)),
      gone: known.filter((name) => !files.includes(name)),
    },
    { new: [], gone: [] },
    "GitHub runs a new workflow file as soon as it sees it, starting with the push " +
      "that adds it. Before pushing, follow woowtech/README.md section 18, then list the " +
      "file in DISABLED_IN_UI with the reason, ENABLED for CI, CALL_ONLY for a reviewed reusable workflow, or MANUAL_VERIFICATION for reviewed artifact checks. Drop the " +
      "names of deleted files.",
  );
});

test("manual artifact verification has only explicit triggers and read permissions", () => {
  for (const name of MANUAL_VERIFICATION) {
    const verifier = workflow(name);
    assert.deepEqual(Object.keys(verifier.on).sort(), ["workflow_call", "workflow_dispatch"]);
    assert.deepEqual(verifier.permissions, { contents: "read", actions: "read" });
    const allowed = DEVICE_BUILD_SECRETS[name] ?? [];
    const read = [...JSON.stringify(verifier).matchAll(/secrets\.(\w+)/g)].map(([, key]) => key);
    assert.deepEqual(
      read.filter((key) => !allowed.includes(key)),
      [],
      `${name} reads no secrets`,
    );
    for (const job of Object.values(verifier.jobs)) {
      assert.equal(job.permissions, undefined, "Jobs must inherit the read-only permissions");
    }
  }
});

test("native retry selection runs only the requested case on a supported layout", async (t) => {
  const verifier = workflow("settings-android-emulator.yml");
  // GITHUB_ENV is a real file. Linux cannot reopen Node's captured socket-backed
  // stdout via /dev/stdout, even though that shortcut works on macOS.
  const directory = mkdtempSync(join(tmpdir(), "native-retry-workflow-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const environmentFile = join(directory, "github-env");
  assert.equal(verifier.on.workflow_dispatch.inputs.retry_case.default, "none");
  assert.equal(verifier.on.workflow_call.inputs.retry_case.default, "none");
  const select = verifier.jobs.native.steps.find(
    (step) => step.name === "Select controlled retry case",
  );
  for (const [mode, platform, device, allowed] of [
    ["none", "ios", "ipad", true],
    ["recovered", "ios", "iphone", true],
    ["exhausted", "ios", "iphone", true],
    ["recovered", "android", "ipad", true],
    ["exhausted", "android", "iphone", true],
    ["recovered", "ios", "ipad", false],
    ["exhausted", "ios", "ipad", false],
    ["unknown", "android", "iphone", false],
    ["recovered\nUNEXPECTED=1", "android", "iphone", false],
  ]) {
    writeFileSync(environmentFile, "");
    const outcome = await promisify(execFile)("bash", ["-e", "-c", select.run], {
      env: {
        ...process.env,
        RETRY_CASE_INPUT: mode,
        RETRY_PLATFORM: platform,
        RETRY_IOS_DEVICE: device,
        GITHUB_ENV: environmentFile,
      },
      timeout: 5000,
    }).then(
      ({ stdout, stderr }) => ({ code: 0, stdout, stderr }),
      ({ code, stdout, stderr }) => ({ code, stdout, stderr }),
    );
    assert.equal(
      outcome.code,
      allowed ? 0 : 64,
      `${mode}/${platform}/${device}: ${outcome.stderr}`,
    );
    assert.equal(outcome.stdout, "");
    assert.equal(
      readFileSync(environmentFile, "utf8"),
      allowed && mode !== "none" ? `MAESTRO_RETRY_CASE=${mode}\n` : "",
    );
  }
});

test("native retry refuses an older candidate while ordinary retests retain explicit reuse", async () => {
  const steps = workflow("settings-android-emulator.yml").jobs.native.steps;
  const guard = steps.find((step) => step.name === "Require matching source for retry validation");
  for (const [mode, candidate, allowed] of [
    ["", "old-source", true],
    ["recovered", "", true],
    ["recovered", "test-source", true],
    ["exhausted", "test-source", true],
    ["recovered", "old-source", false],
    ["exhausted", "old-source", false],
  ]) {
    const code = await promisify(execFile)("bash", ["-e", "-c", guard.run], {
      env: {
        ...process.env,
        MAESTRO_RETRY_CASE: mode,
        NATIVE_CANDIDATE_SHA: candidate,
        GITHUB_SHA: "test-source",
      },
      timeout: 5000,
    }).then(
      () => 0,
      (error) => error.code,
    );
    assert.equal(code, allowed ? 0 : 65, `${mode}/${candidate}`);
  }
});

test("device builds read the Firebase files only when asked and upload those apps encrypted", () => {
  const certificate = readFileSync(
    new URL("keys/device-build-recipient.crt", import.meta.url),
    "utf8",
  );
  assert.match(certificate, /^-----BEGIN CERTIFICATE-----\n/);
  assert.doesNotMatch(certificate, /PRIVATE KEY/);
  for (const [id, job] of Object.entries(workflow("native-android-arm64-dev.yml").jobs)) {
    const { steps } = job;
    for (const step of steps.filter((item) => /secrets\./.test(JSON.stringify(item)))) {
      assert.equal(step.if, "inputs.firebase", `${id}: ${step.name} reads a secret unasked`);
    }
    const encrypt = steps.findIndex((step) =>
      /cms -encrypt[\s\S]*device-build-recipient\.crt[\s\S]*rsa_padding_mode:oaep/.test(
        step.run ?? "",
      ),
    );
    assert.ok(encrypt >= 0 && steps[encrypt].if === "inputs.firebase", `${id} encrypts its app`);
    const uploads = steps.filter((step) => String(step.uses).startsWith("actions/upload-artifact"));
    const encrypted = uploads.filter((upload) => upload.if !== "${{ !inputs.firebase }}");
    assert.equal(encrypted.length, 1, `${id}: one upload in firebase mode`);
    for (const upload of encrypted) {
      assert.equal(upload.if, "inputs.firebase", `${id}: ${upload.name} runs in both modes`);
      assert.ok(steps.indexOf(upload) > encrypt, `${id}: ${upload.name} uploads before encrypting`);
      const paths = upload.with.path
        .trim()
        .split("\n")
        .map((line) => line.trim());
      assert.ok(
        paths.every((file) => file.endsWith(".cms") || file.endsWith("/receipt.json")),
        `${id}: ${upload.name} uploads only the encrypted app and the receipt`,
      );
    }
  }
});

test("the settings verifier never uploads an app built with Firebase, nor evidence holding its values", async (t) => {
  const steps = workflow("settings-android-emulator.yml").jobs.native.steps;
  const secretSteps = steps.filter((step) => /secrets\./.test(JSON.stringify(step)));
  assert.deepEqual(
    secretSteps.map((step) => step.name),
    ["Write the development Firebase file"],
  );
  assert.match(
    secretSteps[0].if,
    /matrix\.brand == 'woowtech' && env\.APP_VARIANT == 'development'/,
  );
  const index = (name) => steps.findIndex((step) => step.name === name);
  const scan = steps[index("Scan the evidence for Firebase values")];
  const decide = steps[index("Decide whether the app may be uploaded")];
  const uploads = steps.filter((step) => String(step.uses).startsWith("actions/upload-artifact"));
  assert.equal(uploads.length, 3);
  for (const upload of uploads) {
    assert.ok(
      steps.indexOf(upload) > steps.indexOf(decide),
      `${upload.name} runs after the checks`,
    );
    const gate =
      upload.name === "Upload native evidence"
        ? "steps.firebase_scan.outputs.clean == 'true'"
        : "steps.app_upload.outputs.allowed == 'true'";
    assert.ok(upload.if.includes(gate), `${upload.name} waits for ${gate}`);
  }

  const directory = mkdtempSync(join(tmpdir(), "native-firebase-scan-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const run = (script, env) =>
    promisify(execFile)("bash", ["-eo", "pipefail", "-c", script], {
      env: { ...process.env, RUNNER_TEMP: directory, ...env },
      timeout: 10_000,
    }).then(
      () => 0,
      (error) => error.code,
    );
  const files = (name) => join(directory, name);
  const outputs = (name) => readFileSync(files(name), "utf8");

  // Built strings: a literal key-shaped value in the repository would trip secret scanning.
  for (const [kind, value] of [
    ["api-key", ["AI", "za", "x".repeat(35)].join("")],
    ["google-app-id", ["1", "123456789012", "android", "0123456789abcdef"].join(":")],
    ["fcm-token", ["APA", "91b", "y".repeat(40)].join("")],
  ]) {
    const evidence = files(`evidence-${kind}`);
    mkdirSync(join(evidence, "debug"), { recursive: true });
    writeFileSync(join(evidence, "debug", "device.log"), `token: ${value}\n`);
    writeFileSync(files("out"), "");
    writeFileSync(files("summary"), "");
    const code = await run(scan.run, {
      EVIDENCE: evidence,
      GITHUB_OUTPUT: files("out"),
      GITHUB_STEP_SUMMARY: files("summary"),
    });
    assert.equal(code, 1, kind);
    assert.equal(outputs("out"), "clean=false\n", kind);
    assert.match(outputs("summary"), new RegExp(`${kind}: \`debug/device.log\``));
    assert.ok(!outputs("summary").includes(value), `${kind}: the value stays out of the summary`);
  }
  const clean = files("evidence-clean");
  mkdirSync(clean, { recursive: true });
  writeFileSync(join(clean, "result.json"), '{"passed":true}\n');
  writeFileSync(files("out"), "");
  assert.equal(await run(scan.run, { EVIDENCE: clean, GITHUB_OUTPUT: files("out") }), 0);
  assert.equal(outputs("out"), "clean=true\n");

  for (const [firebase, platform, allowed] of [
    ["debug", "android", "false"],
    ["debug", "ios", "false"],
    ["missing", "ios", "true"],
    ["", "android", "true"],
  ]) {
    writeFileSync(files("out"), "");
    writeFileSync(files("summary"), "");
    const code = await run(decide.run, {
      NATIVE_FIREBASE_CONFIG: firebase,
      PLATFORM: platform,
      BRAND: "woowtech",
      GITHUB_OUTPUT: files("out"),
      GITHUB_STEP_SUMMARY: files("summary"),
    });
    assert.equal(code, 0, `${firebase}/${platform}`);
    assert.equal(outputs("out"), `allowed=${allowed}\n`, `${firebase}/${platform}`);
    if (allowed === "false") {
      assert.match(
        outputs("summary"),
        /這次候選版含開發版 Firebase，不上傳、不能被 \*_run_id 重用/,
      );
    }
  }
});

test("Pi Agent signing only runs through the explicitly selected nonpublishing mode", () => {
  for (const name of CALL_ONLY) {
    assert.deepEqual(Object.keys(workflow(name).on), ["workflow_call"]);
  }
  const service = workflow("pi-agent-signing.yml");
  assert.deepEqual(service.permissions, { contents: "read", actions: "read" });
  const caller = workflow("desktop-release.yml").jobs["pi-agent-signing"];
  assert.equal(caller.uses, "./.github/workflows/pi-agent-signing.yml");
  for (const term of [
    "github.event_name == 'workflow_dispatch'",
    "inputs.platform == 'pi-agent'",
    "inputs.publish == 'false'",
  ]) {
    assert.ok(requiredTerms(caller.if).includes(term));
  }
});

test("native candidates require an explicit manual request and cannot publish", () => {
  const ci = workflow("ci.yml");
  assert.deepEqual(
    {
      type: ci.on.workflow_dispatch.inputs.run_native_parity.type,
      default: ci.on.workflow_dispatch.inputs.run_native_parity.default,
    },
    { type: "boolean", default: false },
  );
  const caller = ci.jobs["native-parity"];
  assert.equal(caller.uses, "./.github/workflows/native-parity.yml");
  assert.deepEqual(requiredTerms(caller.if), [
    "github.event_name == 'workflow_dispatch'",
    "inputs.run_native_parity",
  ]);
  const candidates = workflow("native-parity.yml");
  for (const condition of Object.values(ci.jobs.changes.outputs)) {
    assert.match(
      condition,
      /^\$\{\{ github\.event_name == 'workflow_dispatch' && inputs\.run_native_parity && 'false' \|\| /,
      "Only explicit candidate runs bypass the ordinary CI contracts",
    );
  }
  assert.deepEqual(Object.keys(candidates.on), ["workflow_call"]);
  assert.deepEqual(candidates.permissions, { contents: "read", actions: "read" });
  assert.doesNotMatch(
    JSON.stringify(candidates),
    /secrets\.|--publish always|eas (?:build|submit)|deploy:web/,
  );
  assert.deepEqual(candidates.jobs.desktop.strategy.matrix.brand, ["woowtech", "apporo"]);
  // Intel and Apple Silicon must execute their own packaged binaries; a cross-build
  // on Apple Silicon alone is not Intel runtime evidence.
  assert.match(candidates.jobs.desktop.strategy.matrix.os, /macos-15-intel/);
  assert.match(candidates.jobs.desktop.strategy.matrix.os, /macos-26/);
  assert.doesNotMatch(candidates.jobs.desktop.strategy.matrix.os, /macos-latest/);
  assert.ok(ci.on.workflow_dispatch.inputs.native_parity_target.options.includes("macos-intel"));
  assert.deepEqual(candidates.jobs["mobile-export"].strategy.matrix.brand, ["woowtech", "apporo"]);
  assert.ok(candidates.jobs.desktop.steps.some(({ run }) => run?.includes("--publish never")));
  assert.ok(candidates.jobs.desktop.steps.some(({ run }) => run?.includes("verify-desktop")));
  assert.ok(
    candidates.jobs["mobile-export"].steps.some(({ run }) => run?.includes("verify-mobile")),
  );
  // The bundle checks scan for the other brands' marks (woowtech/tools/native-bundle-scan.mjs)
  // and need to know which brand the job built.
  for (const [job, command] of [
    ["mobile-export", "verify-mobile"],
    ["android-native", "verify-android"],
  ]) {
    const step = candidates.jobs[job].steps.find(({ run }) => run?.includes(command));
    assert.equal(step?.env?.PARITY_BRAND, "${{ matrix.brand }}", `${job} names its brand`);
  }
});

test("CI runs on every push to main, on pull requests and on demand, as upstream does", () => {
  // The repository is public since 2026-10-08, so standard runners cost no minutes. While it
  // was private (GitHub Free, 2,000 minutes a month) CI ran weekly instead.
  const { on } = workflow("ci.yml");
  assert.deepEqual(Object.keys(on).sort(), [
    "merge_group",
    "pull_request",
    "push",
    "workflow_dispatch",
  ]);
  assert.deepEqual(on.push, { branches: ["main"] });
});

/**
 * The terms a job's `if` joins with `&&` at its top level. Empty when an `||` outside
 * parentheses could run the job without them.
 */
function requiredTerms(condition) {
  let expression = String(condition ?? "").replace(/^\s*\$\{\{([\s\S]*)\}\}\s*$/, "$1");
  // Collapse parenthesized groups, innermost first, until only the top level is left.
  for (let previous = ""; previous !== expression; ) {
    previous = expression;
    expression = expression.replace(/\([^()]*\)/g, "()");
  }
  return expression.includes("||") ? [] : expression.split("&&").map((term) => term.trim());
}

test("CI runs the Playwright shards only on a manual run that asks for them", () => {
  // The owner's decision (2026-09-26): the four shards took 26 to 44 minutes each in CI run 2.
  // The weekly run, pull requests and the merge queue run every other job. Run workflow
  // with run_playwright ticked runs the shards as well.
  const ci = workflow("ci.yml");
  const input = ci.on.workflow_dispatch?.inputs?.run_playwright;
  assert.deepEqual(
    { type: input?.type, default: input?.default },
    { type: "boolean", default: false },
    "Declare workflow_dispatch's run_playwright input: a boolean, unticked by default.",
  );
  const ids = (select) =>
    Object.entries(ci.jobs)
      .filter(([, job]) => select(job))
      .map(([id]) => id);
  const playwright = ids((job) =>
    (job.steps ?? []).some(({ run }) =>
      /\bnpm run test:e2e --workspace=@getpaseo\/app\b/.test(String(run ?? "")),
    ),
  );
  assert.ok(playwright.length > 0, "the Playwright jobs were not found");
  const onDemand = ["github.event_name == 'workflow_dispatch'", "inputs.run_playwright"];
  assert.deepEqual(
    ids((job) => onDemand.every((term) => requiredTerms(job.if).includes(term))),
    playwright,
    "Start each Playwright job's if with " +
      "`github.event_name == 'workflow_dispatch' && inputs.run_playwright && `.",
  );
  assert.deepEqual(
    ids((job) => /\b(?:github\.event_name|inputs)\b/.test(String(job.if ?? ""))),
    ["native-parity", ...playwright],
    "Only explicit candidate verification and Playwright depend on manual inputs.",
  );
});

test("CI jobs run on Ubuntu, and on Windows only when WOOWTECH_CI_WINDOWS is true", () => {
  // The repository variable is unset, so a gated job is skipped without a runner.
  const windowsGate = /^\$\{\{\s*vars\.WOOWTECH_CI_WINDOWS == 'true' && /;
  const offUbuntu = [];
  for (const name of ENABLED) {
    for (const [id, job] of Object.entries(workflow(name).jobs)) {
      if (id === "native-parity" && job.uses === "./.github/workflows/native-parity.yml") continue;
      const runner = String(job["runs-on"]);
      if (runner.startsWith("ubuntu-")) continue;
      if (runner.startsWith("windows-") && windowsGate.test(job.if ?? "")) continue;
      offUbuntu.push(`${name} ${id}: ${runner}`);
    }
  }
  assert.deepEqual(
    offUbuntu,
    [],
    "Windows is out of v1, and its minutes count double against GitHub Free's 2,000 " +
      "(macOS ten times). Start a Windows job's if with " +
      "`vars.WOOWTECH_CI_WINDOWS == 'true' && `.",
  );
});

test("CI's Ubuntu jobs name an Ubuntu version, not ubuntu-latest", () => {
  // GitHub moves ubuntu-latest to Ubuntu 26 from 2026-10-19. With a version, the image
  // changes when we change the label, not under a weekly run. Two job names still say
  // (ubuntu-latest): they are upstream's check names, which scripts/ci-workflow.test.mjs pins.
  const labels = (value) =>
    typeof value === "string" ? [value] : Object.values(value ?? {}).flatMap(labels);
  const latest = [];
  for (const name of ENABLED) {
    for (const [id, job] of Object.entries(workflow(name).jobs)) {
      // A matrix job lists its runners in the matrix.
      for (const label of labels([job["runs-on"], job.strategy?.matrix])) {
        if (/\bubuntu-latest\b/.test(label)) latest.push(`${name} ${id}: ${label}`);
      }
    }
  }
  assert.deepEqual(latest, [], "Pin each Ubuntu runner to a version, such as ubuntu-24.04.");
});

test("CI can neither deploy nor publish: no credentials but the test keys, no write access", () => {
  // Deploying or publishing takes a credential: a Cloudflare, Expo, npm or Apple
  // secret, a bot key, or a GITHUB_TOKEN that can write. Upstream's CI passes three
  // model API keys to its tests. We do not set them, and the suites CI runs do not
  // read them. Jobs without permissions get the repository's read-only default.
  const testKeys = new Set(["CLAUDE_CODE_OAUTH_TOKEN", "OPENAI_API_KEY", "OPENROUTER_API_KEY"]);
  const grants = (permissions) =>
    typeof permissions === "string"
      ? [permissions].filter((level) => level !== "read-all")
      : Object.entries(permissions ?? {})
          .filter(([, level]) => level === "write")
          .map(([scope]) => `${scope}: write`);
  const found = [];
  for (const name of ENABLED) {
    const source = readFileSync(new URL(name, workflowsDir), "utf8");
    for (const [, secret] of source.matchAll(/\bsecrets(?:\.|\[\s*['"])(\w+)/g)) {
      if (!testKeys.has(secret)) found.push(`${name}: secrets.${secret}`);
    }
    const { permissions, jobs } = workflow(name);
    for (const grant of grants(permissions)) found.push(`${name}: ${grant}`);
    for (const [id, job] of Object.entries(jobs)) {
      for (const grant of grants(job.permissions)) found.push(`${name} ${id}: ${grant}`);
    }
  }
  assert.deepEqual(found, [], "The owner's rule for CI: tests only, nothing deploys or publishes.");
});

// GitHub runs private repositories on 2-core, 7 GB Linux runners; upstream's public repo gets
// 4 cores and 16 GB. CI runs 1 and 2 failed on time and memory limits that upstream's runners meet.

/** The Ubuntu steps that run a command matching `pattern`, with the environment each gets. */
function ubuntuSteps(pattern) {
  const ci = workflow("ci.yml");
  return Object.entries(ci.jobs)
    .filter(([, job]) => String(job["runs-on"]).startsWith("ubuntu-"))
    .flatMap(([id, job]) =>
      (job.steps ?? [])
        .filter((step) => pattern.test(String(step.run ?? "")))
        .map((step) => ({
          job: id,
          step: step.name,
          run: String(step.run),
          env: { ...ci.env, ...job.env, ...step.env },
        })),
    );
}

/** A source file without its comments, so that a comment naming a setting does not count. */
function readRepoCode(path) {
  const source = readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  return source.replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*/g, "");
}

test("CI gives a cold Metro bundle ten minutes, not 30, 90 or 120 seconds", () => {
  // Every Playwright shard stopped in globalSetup with the web bundle at 91% after 120 s.
  // The desktop job's lifecycle E2E compiles the same bundle while its window waits 90 s,
  // and its browser E2E starts another Metro and waits Playwright's default 30 s for Settings.
  for (const file of [
    "packages/app/e2e/support/metro-warmup.mjs",
    "packages/desktop/e2e/daemon-lifecycle-renderer.electron.mjs",
    "packages/desktop/e2e/browser-tabs.e2e.mjs",
  ]) {
    assert.match(
      readRepoCode(file),
      /\benv\.E2E_METRO_WARMUP_TIMEOUT_MS\b/,
      `${file} ignores the setting`,
    );
  }
  const globalSetup = readRepoCode("packages/app/e2e/support/global-setup.ts");
  assert.match(globalSetup, /import\s*\{\s*warmMetro\s*\}\s*from\s*["']\.\/metro-warmup\.mjs["']/);
  assert.match(globalSetup, /await warmMetro\(metroPort\)/);
  const metroSteps = ubuntuSteps(/\btest:e2e\b/);
  assert.ok(metroSteps.length >= 5, "the Playwright and desktop E2E steps were not found");
  assert.deepEqual(
    metroSteps.filter(({ env }) => !(Number(env.E2E_METRO_WARMUP_TIMEOUT_MS) >= 600_000)),
    [],
  );
});

test("the desktop browser E2E retries a screenshot the tab has not painted yet", () => {
  // CI run 2: the hidden window had not painted within the desktop's 5 s capture, and
  // browser_screenshot answered screenshot_no_frame, retryable. verifyHiddenBrowserScreenshots
  // called it once. Every call goes through an ...UntilReady helper, which retries retryable
  // errors until the script's timeout and returns any other answer.
  const code = readRepoCode("packages/desktop/e2e/browser-tabs.e2e.mjs");
  const callers = [
    ...code.matchAll(/(\w+)\((?:\s*client,)?(?:\s*\{\s*name:)?\s*"browser_screenshot"/g),
  ].map(([, caller]) => caller);
  assert.ok(callers.length >= 2, "the browser_screenshot calls were not found");
  assert.deepEqual(
    callers.filter((caller) => !caller.endsWith("UntilReady")),
    [],
  );
});

test("CI gives Metro in the Playwright shards a 4 GB heap", () => {
  // CI run 2's shard 4: Metro, holding the app and the second entry root-error-recovery.spec.ts
  // asks for, reached Node's default heap limit, about 1.8 GB on the 7 GB runner (4 GB on
  // upstream's 16 GB runner), and every later test found no server. Metro gets the setting
  // because global-setup.ts starts it with the step's environment.
  const startMetro = /function startMetro\([\s\S]*?\n\}\n/.exec(
    readRepoCode("packages/app/e2e/support/global-setup.ts"),
  )?.[0];
  assert.match(
    startMetro ?? "",
    /\benv:\s*\{\s*\.\.\.process\.env\b/,
    "global-setup.ts no longer starts Metro with the step's environment",
  );
  const heapLimits = ubuntuSteps(/\bnpm run test:e2e --workspace=@getpaseo\/app\b/).map(
    ({ job, env }) => [job, /--max-old-space-size=(\d+)/.exec(env.NODE_OPTIONS ?? "")?.[1]],
  );
  assert.deepEqual(heapLimits, [
    ["playwright-1", "4096"],
    ["playwright-2", "4096"],
    ["playwright-3", "4096"],
    ["playwright-4", "4096"],
  ]);
});

test("CI gives the Linux desktop build's Metro export a 4 GB heap", () => {
  // CI run 8 (2026-09-29): "Build Linux desktop artifacts" runs npm run build:desktop, whose
  // expo export of the web bundle reached Node's default heap limit, about 1.8 GB on the 7 GB
  // runner, at 81% of the bundle. The app had grown with F11 and the third upstream batch; run 7
  // had passed near that limit. Local builds have always needed 4096 MB for expo export.
  const heapLimits = ubuntuSteps(/\bnpm run build:desktop\b/).map(({ job, env }) => [
    job,
    /--max-old-space-size=(\d+)/.exec(env.NODE_OPTIONS ?? "")?.[1],
  ]);
  assert.deepEqual(heapLimits, [["desktop-tests-ubuntu", "4096"]]);
});

/**
 * The hook and test timeouts of each packages/app vitest project, as vitest itself resolves
 * them for the app's test script followed by `args`, with PASEO_APP_TEST_HOOK_TIMEOUT_MS set
 * to `hookTimeout`, or unset when it is null.
 */
async function appTestTimeouts({ hookTimeout = null, args = "" } = {}) {
  const env = { ...process.env };
  delete env.PASEO_APP_TEST_HOOK_TIMEOUT_MS;
  if (hookTimeout !== null) env.PASEO_APP_TEST_HOOK_TIMEOUT_MS = hookTimeout;
  const appDir = new URL("../packages/app/", import.meta.url);
  const { scripts } = JSON.parse(readFileSync(new URL("package.json", appDir), "utf8"));
  const script = `
    import { createVitest, parseCLI } from "vitest/node";
    const { options } = parseCLI(${JSON.stringify(`${scripts.test} ${args}`.trim())});
    const vitest = await createVitest("test", { ...options, watch: false, run: true });
    const projects = vitest.projects.map(({ name, config }) => ({
      name,
      browser: config.browser.enabled,
      hookTimeout: config.hookTimeout,
      testTimeout: config.testTimeout,
    }));
    await vitest.close();
    process.stdout.write(JSON.stringify(projects) + "\\n", () => process.exit(0));
  `;
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ["--input-type=module", "--eval", script],
    { cwd: fileURLToPath(appDir), env },
  );
  return JSON.parse(stdout.trim().split("\n").at(-1));
}

test("CI gives the app unit tests' hooks two minutes; unset, vitest keeps its defaults", async () => {
  // input-draft.live.test.tsx imports a large module graph in beforeAll: 9.5 s on an idle
  // Mac, over vitest's 10 s on the runner. vitest ignores --hookTimeout for projects, so
  // packages/app/vitest.config.ts reads the variable. Unset, as on a developer's machine,
  // every project keeps vitest's own default: 10 s, or 30 s in browser mode.
  const appTests = ubuntuSteps(/npm run test --workspace=@getpaseo\/app\b/);
  assert.deepEqual(
    appTests.map(({ job, env }) => [job, Number(env.PASEO_APP_TEST_HOOK_TIMEOUT_MS)]),
    [["app-tests", 120_000]],
  );
  const [inCi, unset] = await Promise.all([
    appTestTimeouts({ hookTimeout: "120000" }),
    appTestTimeouts(),
  ]);
  assert.ok(inCi.length >= 2, "the app's unit and browser projects were not found");
  assert.deepEqual(
    inCi.filter(({ hookTimeout }) => hookTimeout !== 120_000),
    [],
  );
  assert.deepEqual(
    unset.filter(({ browser, hookTimeout }) => hookTimeout !== (browser ? 30_000 : 10_000)),
    [],
  );
});

test("CI gives each app test a minute, and vitest hands --testTimeout to every project", async () => {
  // unistyles-module-scope.test.ts parses every app source file with TypeScript: 1.4 s on a
  // Mac, over vitest's 5 s on the runner in CI run 2. vitest passes --testTimeout on to its
  // projects, unlike --hookTimeout, so the flag on CI's command is enough. npm hands the
  // script what follows `--`, and keeps a flag before it for itself.
  const args = ubuntuSteps(/npm run test --workspace=@getpaseo\/app\b/).map(({ run }) =>
    run
      .split(/\s--\s/)
      .slice(1)
      .join(" -- "),
  );
  assert.equal(args.length, 1, "the app-tests step was not found");
  const projects = await appTestTimeouts({ args: args[0] });
  assert.ok(projects.length >= 2, "the app's unit and browser projects were not found");
  assert.deepEqual(
    projects.filter(({ testTimeout }) => testTimeout !== 60_000),
    [],
  );
});

test("CI runs two CLI e2e files at a time, not upstream's four", () => {
  // At 4, daemon status requests missed their 1.5 s limit (03-daemon) and a restarted
  // worker came up after its 20 s deadline (25-daemon-restart-supervisor).
  assert.match(
    readRepoCode("packages/cli/tests/run-all.ts"),
    /\benv\.PASEO_CLI_TEST_CONCURRENCY\b/,
  );
  const cliTests = ubuntuSteps(/npm run test --workspace=@getpaseo\/cli\b/);
  assert.deepEqual(
    cliTests.map(({ job, env }) => [job, String(env.PASEO_CLI_TEST_CONCURRENCY)]),
    [
      ["cli-tests-1", "2"],
      ["cli-tests-2", "2"],
      ["cli-tests-3", "2"],
    ],
  );
});

test("CI's Ubuntu desktop job may run for an hour", () => {
  // Run 1 stopped at its unit tests. The E2E, packaging and smoke steps after them
  // compile Metro's bundle, export the web app and build four Linux packages.
  assert.equal(workflow("ci.yml").jobs["desktop-tests-ubuntu"]["timeout-minutes"], 60);
});

test("CI's RPM smoke first removes the deb package our desktop build installed", () => {
  // Upstream's deb is `paseo`. dpkg only warns about a package that is not installed,
  // so a stale name leaves the deb's files in place to hide what the RPM misses.
  // Read the actual built package's identity instead of predicting its name.
  const removals = workflow("ci.yml").jobs["desktop-tests-ubuntu"].steps.filter(({ run }) =>
    /\bdpkg --remove\b/.test(String(run ?? "")),
  );
  assert.equal(removals.length, 1);
  assert.ok(removals[0].run.includes('desktop_deb="$(dpkg-deb -f "$deb" Package)"'));
  assert.ok(removals[0].run.includes("debs=(packages/desktop/release/*.deb)"));
  assert.ok(removals[0].run.includes("${#debs[@]} != 1"));
  assert.ok(removals[0].run.includes('deb="${debs[0]}"'));
  assert.match(removals[0].run, /sudo dpkg --remove "\$desktop_deb"/);
});

test("Linux artifact smoke observes each brand's installed, AppImage and tar payloads", async () => {
  const source = readFileSync(new URL("e2e/linux-artifact-smoke.js", desktopDir), "utf8");
  for (const id of ["woowtech", "apporo"]) {
    const brand = loadBrand(id);
    const launches = [];
    const inspected = [];
    let failure;
    const require = createRequire(import.meta.url);
    await runInNewContext(source, {
      require(name) {
        if (name === "node:fs")
          return {
            mkdtempSync: () => "/tmp/linux-smoke-fixture",
            readdirSync: () => ["candidate.AppImage", "candidate.tar.gz", "candidate.rpm"],
            statSync(file) {
              inspected.push(file);
              return { uid: 0, mode: 0o4755 };
            },
            readFileSync(file) {
              inspected.push(file);
              return `Exec="${brand.name}"`;
            },
            existsSync(file) {
              inspected.push(file);
              return true;
            },
            chmodSync() {},
            mkdirSync() {},
            rmSync() {},
          };
        if (name === "node:child_process")
          return {
            execFileSync(command) {
              if (command === "rpm") return `/opt/${brand.name}/chrome-sandbox\n`;
            },
          };
        if (name === "./packaged-app-smoke.js")
          return {
            async smokePackagedDesktopApp(options) {
              launches.push(options);
            },
          };
        if (name === "../../../woowtech/brands/index.cjs") return { appliedBrand: () => brand };
        return require(name);
      },
      process: {
        getuid: () => 1000,
        argv: ["node", "smoke", "/release", "disabled"],
        env: { PASEO_DESKTOP_SMOKE_ARTIFACT_DIR: "/evidence" },
      },
      console: {
        error(error) {
          failure = error;
        },
      },
    });
    assert.equal(failure, undefined);
    assert.deepEqual(inspected, [
      `/opt/${brand.name}/chrome-sandbox`,
      `/tmp/linux-smoke-fixture/squashfs-root/${brand.name}.desktop`,
      `/tmp/linux-smoke-fixture/tar/${brand.name}`,
    ]);
    assert.deepEqual(
      launches.map(({ appPath }) => appPath),
      [
        `/opt/${brand.name}`,
        "/tmp/linux-smoke-fixture/squashfs-root",
        "/tmp/linux-smoke-fixture/tar",
      ],
    );
    assert.deepEqual(
      launches.map(({ expectedSandbox }) => expectedSandbox),
      [true, false, false],
    );
  }
});

test("the pre-commit hook formats and lints .mjs files, as CI does", () => {
  // CI checks the whole repo. Without mjs in these globs the hook skipped every .mjs file,
  // and CI run 1's format and lint jobs failed on three of them.
  const hook = YAML.parse(readFileSync(new URL("../lefthook.yml", import.meta.url), "utf8"));
  assert.deepEqual(
    hook["pre-commit"].jobs
      .filter(({ name }) => name === "format" || name === "lint")
      .map(({ name, glob }) => [name, /\bmjs\b/.test(glob)]),
    [
      ["format", true],
      ["lint", true],
    ],
  );
});

test("CI's guard step skips one test: zh-TW's regeneration, which needs OpenCC", () => {
  // The typecheck job runs every woowtech/*.test.mjs after `npm ci` and the server stack's
  // build (scripts/ci-workflow.test.mjs pins the step). OpenCC comes from woowtech/tools, which
  // has its own package.json that `npm ci` does not install, so the one test that runs the
  // generator is skipped there by its exact name. Nothing else may be skipped or narrowed.
  const guardSteps = workflow("ci.yml").jobs.typecheck.steps.filter(({ run }) =>
    /\bwoowtech\/\*\.test\.mjs\b/.test(String(run ?? "")),
  );
  assert.equal(guardSteps.length, 1, "the typecheck job's guard step was not found");
  const run = String(guardSteps[0].run);
  assert.doesNotMatch(run, /--test-(?:name-pattern|only)\b/);
  const skips = [...run.matchAll(/--test-skip-pattern="([^"]*)"/g)].map(
    ([, pattern]) => new RegExp(pattern),
  );

  const guardTests = readdirSync(new URL("./", import.meta.url))
    .filter((name) => name.endsWith(".test.mjs"))
    .flatMap((file) =>
      [
        ...readFileSync(new URL(file, import.meta.url), "utf8").matchAll(
          /\b(?:test|it|describe|suite)(?:\.\w+)?\(\s*(["'`])(.*?)\1/g,
        ),
      ].map(([, , title]) => ({ file, title })),
    );
  assert.deepEqual(
    guardTests.filter(({ title }) => skips.some((skip) => skip.test(title))),
    [
      {
        file: "zh-tw.test.mjs",
        title: "Traditional Chinese is regenerated from upstream's current Simplified Chinese",
      },
    ],
  );
});

test("CI's typecheck job checks out the full history: the vendor guard reads icons at UPSTREAM_REF", () => {
  // CI run 10 (2026-09-30): claude-badge.test.mjs failed in the guard step with "fatal: invalid
  // object name '130705c02^'". woowtech/tools/write-vendor-badges.mjs reads the vendor icon files
  // at UPSTREAM_REF (woowtech/vendor-marks.mjs) with git show, and actions/checkout fetches only
  // the head commit unless fetch-depth is 0. A local clone has the full history, so only CI fails.
  const depths = workflow("ci.yml")
    .jobs.typecheck.steps.filter(({ uses }) => String(uses).startsWith("actions/checkout@"))
    .map((step) => String(step.with?.["fetch-depth"]));
  assert.deepEqual(depths, ["0"], "Give the typecheck job's checkout `with: fetch-depth: 0`.");
});
