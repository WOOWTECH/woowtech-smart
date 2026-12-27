import { PRODUCT_NAME } from "@getpaseo/protocol/brand-name";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { i18n } from "./i18next";
import { woowtechCopyFor } from "./woowtech-copy";

// These newer fork surfaces are translated only in Traditional Chinese.
const TRADITIONAL_CHINESE_ONLY_SURFACES = [
  "desktopNotifications.",
  "notificationDisplay.",
  "notificationBannerCheck.",
  "interfaceText.",
  "agentNotificationTitles.",
  "agentNotificationBodies.",
  "metadataGeneration.",
  "confirmDialog.",
  "composer.",
  "schedules.",
  "time.",
  "message.",
  "workspaceRecovery.",
  "voiceReadiness.",
  "terminalName.",
  "claudeSdk.",
  "claudeAuth.",
  "thirdPartyNotices.",
  "privacyPolicy.",
  "permissionActions.",
  "notificationSettings.",
  "pairingConfirmation.",
] as const;

function isTraditionalChineseOnly(key: string): boolean {
  return TRADITIONAL_CHINESE_ONLY_SURFACES.some((surface) => key.startsWith(surface));
}

// A project and its license, named as they are written, so Traditional Chinese reads the same as
// English: the notices page credits the project woowtech smart is derived from.
const KEPT_AS_WRITTEN = new Set(["thirdPartyNotices.sections.paseo"]);

// Text upstream hardcodes in English, which these files now read from the
// woowtech.* translations. An upstream merge can bring a literal back.
// The old single component was split upstream; keep its guard over all new owners.
const LEGACY_ADD_PROJECT_ENGLISH = [
  '"Add project"',
  '"Search for directory"',
  '"Clone from GitHub"',
  '"Choose host"',
  '"No connected hosts"',
  '"Unable to add project"',
  '"Unable to clone repository"',
  '"Search directories or enter a path..."',
  '"Cloning project..."',
  '"Creating directory..."',
  'accessibilityLabel="Back"',
  'action="Navigate"',
  'action="Select"',
  "Loading...",
];

const REPLACED_ENGLISH: Readonly<Record<string, readonly string[]>> = {
  "components/hosts/host-picker.tsx": [
    '"Add host"',
    '"All hosts"',
    '"Enable built-in daemon"',
    'searchPlaceholder="Search hosts"',
    'title ?? "Host"',
  ],
  "components/hosts/host-filter.tsx": ['title="Filter by host"', "`Filter: ${selectedHostLabel}`"],
  // 2026-09-30 RC (README section 14).
  "components/sidebar/sidebar-workspace-menu.tsx": ["Mark as read\n", "Mark as unread\n"],
  "screens/new-workspace-screen.tsx": [
    'searchPlaceholder="Search projects"',
    'title="Project"',
    'emptyText="No projects available."',
    'title="Host"',
    'accessibilityLabel="Workspace project"',
    'accessibilityLabel="Workspace isolation"',
    'accessibilityLabel="Host"',
    '?? "Host"',
  ],
  "hosts/host-chooser.tsx": ['placeholder="Search hosts..."', ">No matching hosts<"],
  "components/question-form-card.tsx": ["`Question ${"],
  "components/import-session-sheet.tsx": ["`Filter: ${"],
  "add-project-flow/index.tsx": LEGACY_ADD_PROJECT_ENGLISH,
  "add-project-flow/clone-tab.tsx": LEGACY_ADD_PROJECT_ENGLISH,
  "add-project-flow/existing-tab.tsx": LEGACY_ADD_PROJECT_ENGLISH,
  "add-project-flow/new-folder-tab.tsx": LEGACY_ADD_PROJECT_ENGLISH,
  "add-project-flow/location-field.tsx": LEGACY_ADD_PROJECT_ENGLISH,
  "add-project-flow/searches.ts": LEGACY_ADD_PROJECT_ENGLISH,
  "add-project-flow/use-add-project-actions.ts": LEGACY_ADD_PROJECT_ENGLISH,
  "add-project-flow/options.ts": [
    '"Search for directory"',
    '"Clone from GitHub"',
    '"New directory"',
  ],
  "components/left-sidebar.tsx": [">Workspaces<", '"Display preferences"'],
  "screens/settings/browser-tools-card.tsx": ['"Enable browser tools"'],
  "utils/schedule-format.ts": [
    'return "Every minute"',
    '? "Every hour"',
    'return "Daily"',
    'return "Weekdays"',
    '"Enter a cron expression"',
    'return "soon"',
    "`Untitled ",
  ],
  "schedules/schedule-cadence-options.ts": ['label: "Every minute"', '"Custom cron"'],
  "schedules/schedule-derivation.ts": ['"Untitled agent"', '"Agent unavailable"'],
  "schedules/schedule-form-model.ts": ['{ label: "Default mode" }'],
  "utils/time.ts": ['return "just now"', " ago`", 'label: "now"'],
  "utils/daemons.ts": ['return "Online"', 'return "Offline"', 'return "Connecting"'],
  "components/message.tsx": ["`Worked for ", ", ended ${"],
  "screens/workspace/workspace-route-state.ts": [
    '"Update woowtech smart to recover this workspace."',
    "message: input.recovery.recovery.message",
  ],
  "screens/settings/host-page.tsx": [
    ">Archive merged PR workspaces<",
    '"Archive merged PR workspaces"',
    "Automatically archive clean",
    '"Unable to update workspaces"',
    ">Enable terminal agent hooks<",
    '"Enable terminal agent hooks"',
    "Get notifications and status from terminal agents",
    '"Unable to update terminal agent hooks"',
    '"Terminal agents"',
    '"Unknown error"',
  ],
};

function strings(value: unknown, prefix = ""): [string, string][] {
  if (typeof value === "string") {
    return [[prefix, value]];
  }
  if (typeof value !== "object" || value === null) {
    return [];
  }
  return Object.entries(value).flatMap(([key, child]) =>
    strings(child, prefix ? `${prefix}.${key}` : key),
  );
}

function woowtechCopy(language: string): Map<string, string> {
  return new Map(strings(i18n.getResourceBundle(language, "translation").woowtech));
}

describe("woowtech smart's own text", () => {
  beforeAll(async () => {
    if (!i18n.isInitialized) {
      await i18n.init();
    }
    await i18n.loadLanguages(["ar", "en", "es", "fr", "ja", "ko", "pt-BR", "ru", "zh-CN", "zh-TW"]);
  });

  it("loads under the woowtech key", () => {
    expect(i18n.t("woowtech.changelog.empty.title", { lng: "en" })).toBe("No release notes yet");
    expect(i18n.t("woowtech.changelog.empty.title", { lng: "zh-TW" })).toBe("還沒有釋出說明");
  });

  it("translates existing copy in every language and new surfaces in Chinese", () => {
    const english = woowtechCopy("en");
    expect(english.size).toBeGreaterThan(0);
    for (const language of Object.keys(i18n.store.data)) {
      if (language === "en") continue;
      const copy = woowtechCopy(language);
      const untranslated = [...english].flatMap(([key, text]) => {
        const newSurface = key.startsWith("addProject.") || key.startsWith("hostPicker.");
        if (newSurface && !["zh-TW", "zh-CN"].includes(language)) return [];
        if (isTraditionalChineseOnly(key) && language !== "zh-TW") return [];
        if (KEPT_AS_WRITTEN.has(key)) return [];
        return copy.get(key) && copy.get(key) !== text ? [] : [key];
      });
      expect({ language, untranslated }).toEqual({ language, untranslated: [] });
    }
  });

  it("replaces upstream's hardcoded English", () => {
    const hardcoded: string[] = [];
    for (const [file, literals] of Object.entries(REPLACED_ENGLISH)) {
      const source = readFileSync(join(__dirname, "..", file), "utf8");
      for (const literal of literals) {
        if (source.includes(literal)) hardcoded.push(`${file}: ${literal}`);
      }
    }
    expect(hardcoded).toEqual([]);
  });
});

it("keeps fork project-copy keys and placeholders in every locale with English fallback", () => {
  const english = woowtechCopy("en");
  expect(woowtechCopyFor("unknown-locale")).toEqual(woowtechCopyFor("en"));
  expect(english.get("addProject.searchDirectoryDescription")).toBe("Find a directory on {{host}}");
  const placeholders = (text: string) => (text.match(/\{\{[^}]*\}\}/g) ?? []).sort();
  for (const language of Object.keys(i18n.store.data)) {
    const copy = woowtechCopy(language);
    expect([...copy.keys()].sort()).toEqual([...english.keys()].sort());
    for (const [key, text] of english) {
      expect({ language, key, placeholders: placeholders(copy.get(key) ?? "") }).toEqual({
        language,
        key,
        placeholders: placeholders(text),
      });
      if (
        (key.startsWith("addProject.") || key.startsWith("hostPicker.")) &&
        !["zh-TW", "zh-CN"].includes(language)
      ) {
        expect(copy.get(key)).toBe(text);
      }
    }
  }
});

it("localizes only agent notification titles in Traditional Chinese with English fallback", () => {
  const titles = ["finished", "permission", "attention"];
  for (const language of [...Object.keys(i18n.store.data), "unknown-locale"]) {
    const copy = new Map(strings(woowtechCopyFor(language)));
    const expected =
      language === "zh-TW"
        ? ["工作完成了", "需要你的授權", "需要你的注意"]
        : ["Agent finished", "Agent needs permission", "Agent needs attention"];
    expect(titles.map((reason) => copy.get(`agentNotificationTitles.${reason}`))).toEqual(expected);
  }
});

it("keeps desktop notification feedback exact with English fallback outside zh-TW", () => {
  const english = {
    supported: "Notifications are supported; system permission has not been confirmed.",
    unknown: "System notification permission could not be checked.",
    testHint: "Try a notification to check delivery. System permission is not confirmed.",
    send: "Test notification",
    successTitle: "Notification displayed",
    successDescription:
      "The system reported display, but this does not confirm that you saw a banner.",
    failedTitle: "Notification failed",
    unconfirmedTitle: "Unable to confirm notification display",
    unconfirmed:
      "Check System Settings → Notifications. Unsigned test builds may be unable to display notifications.",
    failed:
      "Check System Settings → Notifications. Unsigned test builds may be unable to display notifications.",
    unconfirmedWindows: `Check Settings › System › Notifications and make sure ${PRODUCT_NAME} is on. Do Not Disturb hides banners. Smart App Control may block unsigned test builds.`,
    failedWindows: `Check Settings › System › Notifications and make sure ${PRODUCT_NAME} is on. Do Not Disturb hides banners. Smart App Control may block unsigned test builds.`,
  };
  expect(woowtechCopyFor("zh-TW").desktopNotifications).toEqual({
    supported: "系統支援通知，但尚未確認系統授權狀態。",
    unknown: "無法確認系統通知的授權狀態。",
    testHint: "可傳送測試通知來檢查是否顯示；目前尚未確認系統授權。",
    send: "傳送測試通知",
    successTitle: "通知已顯示",
    successDescription: "系統已回報顯示通知，但不代表你一定看到了通知橫幅。",
    failedTitle: "通知顯示失敗",
    unconfirmedTitle: "無法確認通知是否顯示",
    unconfirmed: "請到「系統設定 → 通知」檢查；未簽章的測試版可能無法顯示通知。",
    failed: "請到「系統設定 → 通知」檢查；未簽章的測試版可能無法顯示通知。",
    unconfirmedWindows: `請到「設定 › 系統 › 通知」確認 ${PRODUCT_NAME} 已開啟；開著「請勿打擾」時不會跳出橫幅。未簽章的測試版可能被 Smart App Control 擋下。`,
    failedWindows: `請到「設定 › 系統 › 通知」確認 ${PRODUCT_NAME} 已開啟；開著「請勿打擾」時不會跳出橫幅。未簽章的測試版可能被 Smart App Control 擋下。`,
  });
  for (const language of [...Object.keys(i18n.store.data), "unknown-locale"]) {
    const copy = woowtechCopyFor(language).desktopNotifications;
    if (language !== "zh-TW") expect(copy).toEqual(english);
    for (const text of Object.values(copy)) expect(text.match(/\{\{[^}]*\}\}/g)).toBeNull();
  }
});

it("scopes metadata generation disclosure to the connected host in zh-TW and English", () => {
  const english = {
    projectInfo: `Project instructions are saved on the connected host. Full ${PRODUCT_NAME} hosts keep automatic naming and AI commit/PR generation disabled; other compatible hosts may use these instructions when generating metadata.`,
    description: `Full ${PRODUCT_NAME} hosts disable automatic workspace titles, branch names, commit messages and PR drafts. Other compatible hosts, including Agent Connect runtimes, follow their own policy and may call models and consume quota. These settings save provider preferences on the connected host.`,
    automaticHint:
      "The connected host chooses providers automatically when its generation policy allows it.",
    preferredHint:
      "The connected host uses saved provider and model preferences when it allows generation.",
    fallbackHint:
      "Model calls and fallback behavior depend on the connected host's generation policy.",
  };
  const traditionalChinese = {
    projectInfo: `專案指令會儲存在連線主機。完整的 ${PRODUCT_NAME} 主機仍停用自動命名與提交訊息／PR 的 AI 產生；其他相容主機可能在產生後設資料時使用這些指令。`,
    description: `完整的 ${PRODUCT_NAME} 主機停用工作區標題、分支名稱、提交訊息與 PR 草稿的自動產生。其他相容主機（包含 Agent Connect 啟動的服務）依其自身政策，可能呼叫模型並使用額度。此處只儲存連線主機的供應商偏好。`,
    automaticHint: "連線主機允許自動產生時，才會自行選擇供應商。",
    preferredHint: "連線主機允許產生時，會使用已儲存的供應商與模型偏好。",
    fallbackHint: "是否呼叫模型與使用哪些備援模型，取決於連線主機的生成政策。",
  };
  for (const language of [...Object.keys(i18n.store.data), "unknown-locale"]) {
    const copy = new Map(strings(woowtechCopyFor(language)));
    const expected = language === "zh-TW" ? traditionalChinese : english;
    for (const [key, text] of Object.entries(expected)) {
      expect(copy.get(`metadataGeneration.${key}`)).toBe(text);
      expect(text.match(/\{\{[^}]*\}\}/g)).toBeNull();
    }
  }
  const page = readFileSync(
    join(__dirname, "../screens/settings/metadata-generation-page.tsx"),
    "utf8",
  );
  const projectPage = readFileSync(
    join(__dirname, "../screens/project-settings-screen.tsx"),
    "utf8",
  );
  expect(projectPage).toContain('info={t("woowtech.metadataGeneration.projectInfo")}');
  expect(projectPage).not.toContain('t("settings.project.metadata.info")');
  for (const key of Object.keys(english)) {
    if (key === "projectInfo") continue;
    expect(page).toContain(`t("woowtech.metadataGeneration.${key}")`);
    expect(page).not.toContain(`t("settings.metadataGeneration.${key}")`);
  }
});

it("provides Taiwanese page titles, placeholders, progress and local error wrappers", () => {
  const keys = [
    "title",
    "searchDirectory",
    "cloneGithub",
    "chooseHost",
    "chooseDestination",
    "chooseParent",
    "nameDirectory",
    "directoryName",
    "directoryPlaceholder",
    "parentPlaceholder",
    "githubPlaceholder",
    "noConnectedHosts",
    "adding",
    "cloning",
    "creatingDirectory",
    "directorySearchFailed",
    "githubSearchFailed",
    "addFailed",
    "createFailed",
    "browseFailed",
    "cloneFailed",
  ];
  expect(keys.map((key) => i18n.t(`woowtech.addProject.${key}`, { lng: "zh-TW" }))).toEqual([
    "新增專案",
    "搜尋資料夾",
    "從 GitHub 複製專案",
    "選擇主機",
    "選擇存放位置",
    "選擇上層資料夾",
    "命名資料夾",
    "資料夾名稱",
    "搜尋資料夾或輸入路徑…",
    "搜尋上層資料夾或輸入路徑…",
    "搜尋或輸入 GitHub 儲存庫…",
    "沒有已連線的主機",
    "正在新增專案…",
    "正在複製專案…",
    "正在建立資料夾…",
    "無法搜尋資料夾",
    "無法搜尋 GitHub 儲存庫",
    "無法新增專案",
    "無法建立資料夾",
    "無法瀏覽資料夾",
    "無法複製儲存庫",
  ]);
});

it("provides a generic Confirm default in zh-TW with English fallback and no placeholders", () => {
  for (const language of [...Object.keys(i18n.store.data), "unknown-locale"]) {
    const copy = new Map(strings(woowtechCopyFor(language)));
    expect(copy.get("confirmDialog.confirm")).toBe(language === "zh-TW" ? "確認" : "Confirm");
    expect(copy.get("confirmDialog.confirm")?.match(/\{\{[^}]*\}\}/g)).toBeNull();
  }
});
