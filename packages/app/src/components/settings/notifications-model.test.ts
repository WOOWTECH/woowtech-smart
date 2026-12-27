import { DEFAULT_NOTIFICATION_PREFERENCES } from "@getpaseo/protocol/notification-preferences";
import { describe, expect, it } from "vitest";
import { woowtechCopyFor } from "@/i18n/woowtech-copy";
import {
  builtinNotificationPluginNameKey,
  collectNotificationPluginIds,
  collectNotificationPlugins,
  hasConnectedHostMissingPushPreferences,
  notificationsMasterHintKey,
  setNotificationEventEnabled,
  setNotificationPluginMuted,
} from "./notifications-model";

function woowtechText(language: string, key: string): unknown {
  const path = key.replace(/^woowtech\./, "").split(".");
  return path.reduce<unknown>(
    (node, part) =>
      node && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined,
    woowtechCopyFor(language),
  );
}

// Every language in i18n/resources.
const APP_LANGUAGES = ["ar", "en", "es", "fr", "ja", "ko", "pt-BR", "ru", "zh-CN", "zh-TW"];
// "Plugin" in each of them, as upstream's own notification hint words it.
const PLUGIN_WORDS = /plugin|外掛|插件|プラグイン|플러그인|плагин|إضاف/i;

describe("notifications settings model", () => {
  it("unions installed plugin IDs and muted plugin IDs in sorted unique order", () => {
    const installed = [{ id: "zeta-plugin" }, { id: "alpha-plugin" }, { id: "zeta-plugin" }];
    const muted = ["beta-removed-plugin", "alpha-plugin"];

    expect(collectNotificationPluginIds(installed, muted)).toEqual([
      "alpha-plugin",
      "beta-removed-plugin",
      "zeta-plugin",
    ]);
  });

  it("merges server-only configured plugins and display names with client-bundle and muted plugin IDs", () => {
    const configuredPlugins = [
      { id: "server-pipeline", name: "Server Pipeline" },
      { id: "shared-plugin", name: "Shared Plugin" },
      { id: "headless-id-only" },
    ];
    const installedPlugins = [{ id: "shared-plugin" }, { id: "client-only-plugin" }];
    const mutedPluginIds = ["removed-muted-plugin", "server-pipeline"];

    expect(
      collectNotificationPlugins({
        configuredPlugins,
        installedPlugins,
        mutedPluginIds,
      }),
    ).toEqual([
      { id: "client-only-plugin", label: "client-only-plugin" },
      { id: "headless-id-only", label: "headless-id-only" },
      { id: "removed-muted-plugin", label: "removed-muted-plugin" },
      { id: "server-pipeline", label: "Server Pipeline" },
      { id: "shared-plugin", label: "Shared Plugin" },
    ]);
  });

  // woowtech smart: Better Paseo is listed as the Tasks board, never by upstream's name or id.
  it("names the built-in Tasks board plugin by its feature in English and Traditional Chinese", () => {
    const key = builtinNotificationPluginNameKey("better-paseo");
    expect(key).toBe("woowtech.notificationSettings.builtinPluginNames.betterPaseo");
    expect(woowtechText("en", key!)).toBe("Tasks board");
    expect(woowtechText("zh-TW", key!)).toBe("任務看板");
    expect(builtinNotificationPluginNameKey("server-pipeline")).toBeNull();
    expect(builtinNotificationPluginNameKey("constructor")).toBeNull();
  });

  // woowtech smart (CF-1): iOS shows no plugin section, so its master hint does not name plugins.
  it("words the master switch hint without plugins where the plugin section is hidden", () => {
    expect(notificationsMasterHintKey(true, true)).toBe(
      "settings.notifications.enabled.description",
    );
    expect(notificationsMasterHintKey(false, true)).toBe(
      "settings.notifications.enabled.pausedDescription",
    );
    for (const enabled of [true, false]) {
      const key = notificationsMasterHintKey(enabled, false);
      expect(key.startsWith("woowtech.notificationSettings.")).toBe(true);
      for (const language of APP_LANGUAGES) {
        const text = woowtechText(language, key);
        expect(typeof text).toBe("string");
        expect(text, language).not.toMatch(PLUGIN_WORDS);
        if (language !== "en") {
          // Its own words, not English's: the hint used to fall back to English outside zh-TW.
          expect(text, language).not.toBe(woowtechText("en", key));
        }
      }
    }
  });

  it("names the Tasks board in every language the app ships", () => {
    const key = builtinNotificationPluginNameKey("better-paseo")!;
    for (const language of APP_LANGUAGES.filter((code) => code !== "en")) {
      const name = woowtechText(language, key);
      expect(typeof name).toBe("string");
      expect(name, language).not.toBe("Tasks board");
      expect(name, language).not.toMatch(/paseo/i);
    }
  });

  it("mutes and unmutes individual plugins while keeping muted IDs normalized", () => {
    const mutedOnce = setNotificationPluginMuted(
      DEFAULT_NOTIFICATION_PREFERENCES,
      "ci-plugin",
      true,
    );
    expect(mutedOnce.plugins.muted).toEqual(["ci-plugin"]);

    const mutedTwice = setNotificationPluginMuted(mutedOnce, "alerts-plugin", true);
    expect(mutedTwice.plugins.muted).toEqual(["alerts-plugin", "ci-plugin"]);

    const unmuted = setNotificationPluginMuted(mutedTwice, "ci-plugin", false);
    expect(unmuted.plugins.muted).toEqual(["alerts-plugin"]);
  });

  it("updates individual built-in event switches without mutating other preferences", () => {
    // woowtech smart: agent finished is on by default (owner 2026-11-28), so this turns it off.
    const next = setNotificationEventEnabled(
      DEFAULT_NOTIFICATION_PREFERENCES,
      "agentFinished",
      false,
    );
    expect(next.events.agentFinished).toBe(false);
    expect(next.events.agentPermission).toBe(true);
    expect(next.events.agentError).toBe(true);
    expect(DEFAULT_NOTIFICATION_PREFERENCES.events.agentFinished).toBe(true);
  });

  it("detects when any connected host with serverInfo lacks pushNotificationPreferences", () => {
    const hosts = [{ serverId: "srv-new" }, { serverId: "srv-old" }];

    expect(
      hasConnectedHostMissingPushPreferences(hosts, {
        "srv-new": {
          serverInfo: {
            serverId: "srv-new",
            hostname: "new-host",
            version: "0.18.0",
            machineKind: null,
            capabilities: undefined,
            features: { pushNotificationPreferences: true },
          },
        },
        "srv-old": {
          serverInfo: {
            serverId: "srv-old",
            hostname: "old-host",
            version: "0.17.0",
            machineKind: null,
            capabilities: undefined,
            features: {},
          },
        },
      }),
    ).toBe(true);

    expect(
      hasConnectedHostMissingPushPreferences([{ serverId: "srv-new" }], {
        "srv-new": {
          serverInfo: {
            serverId: "srv-new",
            hostname: "new-host",
            version: "0.18.0",
            machineKind: null,
            capabilities: undefined,
            features: { pushNotificationPreferences: true },
          },
        },
      }),
    ).toBe(false);
  });
});
