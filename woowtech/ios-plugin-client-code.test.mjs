// woowtech smart (CF-1): the iOS app does not run plugin client code a host sends, and has no
// plugin gallery or plugin pages. A plugin's client bundle is JavaScript the daemon compiles and
// the app evaluates with globalThis.eval (packages/app/src/plugins/evaluate.ts); in the iOS app
// that is code downloaded after review that changes what the app does (App Review Guideline
// 2.5.2, https://developer.apple.com/app-store/review/guidelines/#2.5.2). Android, desktop and
// web keep plugins.
//
// The gate is one flag, pluginClientCodeAllowed in
// packages/app/src/plugins/woowtech-ios-plugin-policy.ts, false only when Platform.OS is "ios".
// A merge can add another eval, drop the check before it, fetch the catalog again, put the
// Plugins section back in the host list, or add a plugin route without the redirect. These checks
// read the sources.
//
//   node --test woowtech/ios-plugin-client-code.test.mjs
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { findInShippedSources, repoRoot } from "./shipped-sources.mjs";

const APP = "packages/app/src";
const POLICY = `${APP}/plugins/woowtech-ios-plugin-policy.ts`;
const EVALUATE = `${APP}/plugins/evaluate.ts`;
const CATALOG_SYNC = `${APP}/plugins/catalog-sync.tsx`;
const NOTIFICATION_OPEN = `${APP}/plugins/notification-open.ts`;
const SETTINGS_SCREEN = `${APP}/screens/settings-screen.tsx`;
const NOTIFICATIONS_SECTION = `${APP}/components/settings/notifications-section.tsx`;
const HOST_SECTION_ROUTE = `${APP}/app/settings/hosts/[serverId]/[hostSection].tsx`;
const PLUGIN_ROUTE_DIRS = [
  `${APP}/app/settings/hosts/[serverId]/plugins`,
  `${APP}/app/settings/hosts/[serverId]/plugin-directory`,
  // Plugin surfaces (the legacy /h/…/plugin/[pluginId]/[surfaceId] route only redirects here).
  `${APP}/app/h/[serverId]/plugin/[pluginId]/[contributionKind]`,
];
const IMPORTS_GATE =
  /import \{ pluginClientCodeAllowed \} from "(?:\.\/|@\/plugins\/)woowtech-ios-plugin-policy";/;
const REDIRECT =
  /if \(!pluginClientCodeAllowed\) return <IosPluginPageRedirect serverId=\{serverId\} \/>;/;

const read = (file) => readFileSync(path.join(repoRoot, file), "utf8");

function routeFiles(dir) {
  return readdirSync(path.join(repoRoot, dir), { recursive: true })
    .filter((name) => /\.tsx?$/.test(name) && !/\.test\./.test(name))
    .map((name) => `${dir}/${name.split(path.sep).join("/")}`)
    .sort();
}

test("the gate is closed on iOS only", () => {
  // Platform.OS is "ios", "android" or "web" (desktop runs the web build): only "ios" is closed.
  const policy = read(POLICY);
  assert.match(
    policy,
    /export function pluginClientCodeAllowedOn\(os: string\): boolean \{\s*return os !== "ios";\s*\}/,
  );
  assert.match(
    policy,
    /export const pluginClientCodeAllowed = pluginClientCodeAllowedOn\(Platform\.OS\);/,
  );
});

test("the app evaluates plugin code in one place, after the iOS check", () => {
  const evals = findInShippedSources(
    [/globalThis\.eval\b/, /\bnew Function\s*\(/, /(?<![.\w])eval\s*\(/],
    { dirs: [APP], skipComments: true },
  );
  assert.deepEqual(
    evals.map((hit) => hit.replace(/:\d+$/, "")),
    [EVALUATE],
  );
  const source = read(EVALUATE);
  assert.match(source, IMPORTS_GATE);
  const start = source.indexOf("export function runPluginClientBundle(");
  const check = source.indexOf("if (!pluginClientCodeAllowed) {", start);
  const evaluate = source.indexOf("globalThis.eval", start);
  assert.ok(start >= 0, "runPluginClientBundle is missing");
  assert.ok(check > start && check < evaluate, "the iOS check must come before globalThis.eval");
  assert.match(source.slice(check, check + 200), /throw new Error\(/);
  // The check is the function's first statement, before any contribution is collected.
  const body = source.indexOf("): EvaluatedPlugin {", start);
  assert.match(source.slice(body, check), /^\): EvaluatedPlugin \{\s*\/\/[^\n]*\n\s*$/);
});

test("the iOS app does not fetch the plugin catalog", () => {
  const source = read(CATALOG_SYNC);
  assert.match(source, IMPORTS_GATE);
  assert.match(source, /const supported = pluginClientCodeAllowed \? hostSupportsPlugins : false;/);
  assert.match(source, /syncPluginCatalog\(\{[\s\S]*?\n\s+supported,\n/);
});

test("the iOS settings have no Plugins section and plugin routes redirect", () => {
  const settings = read(SETTINGS_SCREEN);
  assert.match(settings, IMPORTS_GATE);
  assert.match(
    settings,
    /const HOST_SECTION_ITEMS = ALL_HOST_SECTION_ITEMS\.filter\(\s*\(item\) => pluginClientCodeAllowed \|\| item\.id !== "plugins",\s*\);/,
  );
  assert.doesNotMatch(settings, /ALL_HOST_SECTION_ITEMS\.(?!filter)/);

  const hostSection = read(HOST_SECTION_ROUTE);
  assert.match(hostSection, IMPORTS_GATE);
  assert.match(
    hostSection,
    /if \(section === "plugins" && !pluginClientCodeAllowed\) \{\s*return <IosPluginPageRedirect serverId=\{serverId\} \/>;/,
  );

  const pluginRoutes = PLUGIN_ROUTE_DIRS.flatMap(routeFiles);
  assert.ok(pluginRoutes.length >= 4, "the plugin route files are found");
  const ungated = pluginRoutes.filter((file) => {
    const source = read(file);
    return !IMPORTS_GATE.test(source) || !REDIRECT.test(source);
  });
  assert.deepEqual(ungated, []);
});

test("an iOS plugin notification opens the host, not a plugin screen", () => {
  const source = read(NOTIFICATION_OPEN);
  assert.match(source, IMPORTS_GATE);
  assert.match(source, /if \(open\?\.type === "screen" && pluginClientCodeAllowed\) \{/);
});

test("the iOS notification settings have no plugin section and do not name plugins", () => {
  const source = read(NOTIFICATIONS_SECTION);
  assert.match(source, IMPORTS_GATE);
  // The whole Plugins section, its switch and its per-plugin rows, renders only where plugins run.
  const gate = source.indexOf("{pluginClientCodeAllowed ? (");
  const section = source.indexOf('testID="notifications-plugins-section"');
  assert.ok(gate >= 0, "the plugin section is gated");
  assert.ok(section > gate, "the plugin section sits inside the gate");
  assert.equal(source.match(/testID="notifications-plugins-section"/g)?.length, 1);
  assert.ok(
    source.indexOf("<PluginSwitchRow", gate) > gate &&
      source.indexOf("<PluginSwitchRow") === source.indexOf("<PluginSwitchRow", gate),
    "plugin rows render only inside the gate",
  );
  // The master switch's hint takes words without plugins where the section is hidden.
  assert.match(
    source,
    /t\(notificationsMasterHintKey\(preferences\.enabled, pluginClientCodeAllowed\)\)/,
  );
  assert.doesNotMatch(source, /t\("settings\.notifications\.enabled\.(paused)?[dD]escription"\)/);
});

test("the iOS app registers for no plugin push, since it has no switch to mute one", () => {
  const source = read(`${APP}/push-notifications/internal/woowtech-subscriptions.ts`);
  assert.match(source, IMPORTS_GATE);
  assert.match(
    source,
    /notificationPreferences: pluginClientCodeAllowed\s*\?\s*appNotificationPreferences\s*:\s*withoutPluginNotifications\(appNotificationPreferences\),/,
  );
  assert.match(source, /plugins: \{ \.\.\.preferences\.plugins, enabled: false \}/);
});
