import { BRAND_LINKS } from "@getpaseo/protocol/brand-links";
import { PRODUCT_NAME } from "@getpaseo/protocol/brand-name";
import { expect, test, type Page } from "../support/fixtures";
import { gotoAppShell, openSettings } from "../support/helpers/app";
import { openSettingsFromCompactSidebar, openSettingsSection } from "../support/helpers/settings";
import {
  allChangesToggle,
  hideAllChanges,
  openWhatsNew,
  release,
  serveChangelog,
  showAllChanges,
} from "../support/helpers/changelog";
import { escapeRegex } from "../support/helpers/regex";

declare global {
  interface Window {
    __paseoMailtoOpens?: string[];
  }
}

// woowtech smart: the help menu's Discord item opens the brand's website and its GitHub item
// writes to the brand's support (woowtech's: aiot.woowtech.io and woowtech@designsmart.com.tw).
const WEBSITE_DESTINATION = new RegExp(`^${escapeRegex(BRAND_LINKS.website)}/?(?:[?#]|$)`);
const SUPPORT_EMAIL = BRAND_LINKS.supportEmail;
const CHANGELOG_DESTINATION = new RegExp(`^${escapeRegex(BRAND_LINKS.releases)}(?:[/?#]|$)`);
// The name and the version are separate cells of a key/value row, so they meet with no space
// between them in the row's text content.
const APP_VERSION = new RegExp(
  `^${escapeRegex(PRODUCT_NAME)}\\s*v\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?(?:\\+[0-9A-Za-z.-]+)?$`,
);

async function openHelpMenu(page: Page): Promise<void> {
  await page.getByTestId("sidebar-help").click();
  await expect(page.getByTestId("sidebar-help-menu")).toBeVisible();
}

async function expectDiagnosticReport(page: Page): Promise<void> {
  const sheet = page.getByTestId("app-diagnostic-sheet");
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Copy diagnostic" })).toBeEnabled();
  await expect(page.getByText(/App version:/).first()).toBeVisible();
}

async function closeSheet(page: Page, testID: string): Promise<void> {
  const sheet = page.getByTestId(testID);
  await sheet.getByLabel("Close").click();
  await expect(sheet).not.toBeVisible();
}

// woowtech smart: the website answers English browsers with a redirect to /en, so the popup's URL
// was the website's choice, not the app's. Serve a stub for it and the popup keeps the URL the app
// opened.
async function stubWebsite(page: Page): Promise<void> {
  await page.context().route(`${BRAND_LINKS.website}/**`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/html",
      body: "<!doctype html><title>stub</title>",
    }),
  );
}

async function expectExternalPage(
  page: Page,
  actionTestID: string,
  expectedUrl: RegExp,
): Promise<void> {
  const popupPromise = page.waitForEvent("popup");
  await page.getByTestId(actionTestID).click();
  const popup = await popupPromise;
  expect(popup.url()).toMatch(expectedUrl);
  await popup.close();
}

// A mailto: link hands the address to the mail client and opens no browser page, so there is
// no popup to wait for. Record the window.open calls the app makes for mailto: links instead.
async function recordMailtoOpens(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const openWindow = window.open.bind(window);
    const mailtoOpens: string[] = [];
    window.__paseoMailtoOpens = mailtoOpens;
    window.open = (url, target, features) => {
      if (String(url).startsWith("mailto:")) {
        mailtoOpens.push(String(url));
        return null;
      }
      return openWindow(url, target, features);
    };
  });
}

async function expectMailtoLink(
  page: Page,
  actionTestID: string,
  expectedUrl: string,
): Promise<void> {
  await page.getByTestId(actionTestID).click();
  await expect
    .poll(() => page.evaluate(() => window.__paseoMailtoOpens?.slice() ?? []))
    .toEqual([expectedUrl]);
}

test("opens troubleshooting and support destinations", async ({ page }) => {
  await recordMailtoOpens(page);
  await stubWebsite(page);
  await gotoAppShell(page);
  await expect(page.getByTestId("sidebar-help")).toBeVisible();

  await test.step("opens diagnostics and keyboard shortcuts", async () => {
    await openHelpMenu(page);
    await expect(page.getByText("Help", { exact: true })).toBeVisible();
    await expect(page.getByText("Report an issue", { exact: true })).toBeVisible();
    await expect(page.getByText("What's new", { exact: true })).toBeVisible();
    await expect(page.getByTestId("sidebar-help-version")).toHaveText(APP_VERSION);

    await page.getByTestId("sidebar-help-diagnostics").click();
    await expectDiagnosticReport(page);
    await closeSheet(page, "app-diagnostic-sheet");

    await openHelpMenu(page);
    await page.getByTestId("sidebar-help-shortcuts").click();
    await expect(page.getByTestId("keyboard-shortcuts-dialog")).toBeVisible();
    await closeSheet(page, "keyboard-shortcuts-dialog");
  });

  await test.step("opens support pages", async () => {
    await openHelpMenu(page);
    await expectExternalPage(page, "sidebar-help-discord", WEBSITE_DESTINATION);

    await openHelpMenu(page);
    await expectMailtoLink(page, "sidebar-help-github", SUPPORT_EMAIL);
  });
});

test("renders the changelog in the app and links the website", async ({ page }) => {
  // Highlights, a section name the app has never seen, a callout, and a fenced
  // sample whose contents look like a release heading.
  await serveChangelog(page, [
    "# Changelog",
    "",
    "## 9.1.0 - 2026-03-04",
    "",
    "- **Background tasks:** Paseo now shows the tasks an agent is running.",
    "",
    "### Sparkles",
    "",
    "- Added a brand new thing",
    "",
    "> [!WARNING]",
    "> Read this before upgrading.",
    "",
    "```md",
    "## 0.0.0 - 1999-01-01",
    "```",
    "",
    "### Fixed",
    "",
    "- Fixed a crash",
    "",
    "## 9.0.0 - 2026-02-01",
    "",
    "### Fixed",
    "",
    "- Fixed an older thing",
    "",
  ]);
  await gotoAppShell(page);

  const sheet = await openWhatsNew(page);
  const latest = release(sheet, "9.1.0");
  const older = release(sheet, "9.0.0");

  await test.step("leads a release with its highlights and tucks the rest away", async () => {
    await expect(latest.getByText("March 4, 2026", { exact: true })).toBeVisible();
    await expect(latest.getByText("Paseo now shows the tasks an agent is running.")).toBeVisible();
    await expect(latest.getByText("Added a brand new thing")).toHaveCount(0);
    await expect(latest.getByText("Fixed a crash")).toHaveCount(0);
    await expect(allChangesToggle(latest)).toHaveAttribute("aria-expanded", "false");
  });

  await test.step("shows every section on request and tucks them away again", async () => {
    await showAllChanges(latest);
    await expect(allChangesToggle(latest)).toHaveAttribute("aria-expanded", "true");
    await expect(latest.getByText("Sparkles", { exact: true })).toBeVisible();
    await expect(latest.getByText("Added a brand new thing")).toBeVisible();
    await expect(latest.getByText("Read this before upgrading.")).toBeVisible();
    await expect(latest.getByText("Fixed a crash")).toBeVisible();
    await expect(release(sheet, "0.0.0")).toHaveCount(0);

    await hideAllChanges(latest);
    await expect(allChangesToggle(latest)).toHaveAttribute("aria-expanded", "false");
    await expect(latest.getByText("Added a brand new thing")).toHaveCount(0);
    await expect(latest.getByText("Paseo now shows the tasks an agent is running.")).toBeVisible();
  });

  await test.step("shows a release without highlights whole", async () => {
    await expect(older.getByText("Fixed an older thing")).toBeVisible();
    await expect(allChangesToggle(older)).toHaveCount(0);
  });

  await expectExternalPage(page, "changelog-open-website", CHANGELOG_DESTINATION);
  await closeSheet(page, "changelog-sheet");
});

for (const width of [1512, 390]) {
  test(`searches and collapses third-party licenses at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 982 });
    await gotoAppShell(page);
    if (width === 390) {
      // Compact layout: the sidebar starts closed and Settings opens as a list.
      await openCompactSidebar(page);
      await openSettingsFromCompactSidebar(page);
    } else {
      await openSettings(page);
    }
    await openSettingsSection(page, "notices");
    const section = page.getByTestId("mobile-third-party-licenses");
    const search = section.getByTestId("mobile-license-search");
    const show = section.getByRole("button", {
      name: "Show license: @babel/runtime 7.29.7",
      exact: true,
    });
    const hide = section.getByRole("button", {
      name: "Hide license: @babel/runtime 7.29.7",
      exact: true,
    });
    const document = section
      .getByText("@babel/runtime", { exact: true })
      .locator("..")
      .getByText(/Copyright \(c\) 2014-present Sebastian McKenzie/);

    await expect(show).toHaveAttribute("aria-expanded", "false");
    await expect(document).not.toBeVisible();
    await show.click();
    await expect(hide).toHaveAttribute("aria-expanded", "true");
    await expect(document).toBeVisible();
    await hide.click();
    await expect(show).toHaveAttribute("aria-expanded", "false");
    await expect(document).not.toBeVisible();

    await show.click();
    await section.getByRole("button", { name: "Next", exact: true }).click();
    // 691 packages in mobile-third-party-licenses.json (regenerated for v0.18.1, #30), 20 a page.
    await expect(section.getByText("Page 2 of 35", { exact: true })).toBeVisible();
    await section.getByRole("button", { name: "Previous", exact: true }).click();
    await expect(section.getByText("Page 1 of 35", { exact: true })).toBeVisible();
    await expect(show).toHaveAttribute("aria-expanded", "false");

    await section.getByRole("button", { name: "Next", exact: true }).click();
    await search.fill("@babel/runtime");
    await expect(show).toBeVisible();
    await expect(section.getByRole("button", { name: "Next", exact: true })).not.toBeVisible();
    await show.click();
    await search.fill("7.29.7");
    await expect(show).toHaveAttribute("aria-expanded", "false");
    await search.fill("piqa-no-matching-package");
    await expect(section.getByText("No packages match your search.")).toBeVisible();
    await expect(show).not.toBeVisible();
    await search.fill("");
    await expect(show).toHaveAttribute("aria-expanded", "false");
    await expect(section.getByText("Page 1 of 35", { exact: true })).toBeVisible();
  });
}

test("searches keyboard shortcuts from the sidebar help menu", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "platform", { get: () => "MacIntel" });
  });
  await gotoAppShell(page);
  await openHelpMenu(page);
  await page.getByTestId("sidebar-help-shortcuts").click();

  const dialog = page.getByTestId("keyboard-shortcuts-dialog");
  const search = page.getByPlaceholder("Search shortcuts");

  await search.fill("command+n");
  await expect(dialog.getByText("New workspace", { exact: true })).toBeVisible();

  await search.fill("interrupt");

  await expect(dialog.getByText("Interrupt agent", { exact: true })).toBeVisible();
  await expect(dialog.getByText("New workspace", { exact: true })).toHaveCount(0);

  await search.fill("no matching shortcut");
  await expect(dialog.getByText("No results found", { exact: true })).toBeVisible();

  await search.fill("");
  await expect(dialog.getByText("New workspace", { exact: true })).toBeVisible();
});

test("keeps diagnostics available from Settings after globalizing the sheet", async ({ page }) => {
  await gotoAppShell(page);
  await openSettings(page);
  await openSettingsSection(page, "about");

  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expectDiagnosticReport(page);
});

test.describe("compact sidebar help", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("footer buttons provide finger-sized targets and accept taps beyond the glyph", async ({
    page,
  }) => {
    await gotoAppShell(page);
    await openCompactSidebar(page);
    await expectFingerSizedFooterTargets(page);
    await tapHelpNearTargetEdge(page);
    await expect(page.getByTestId("sidebar-help-menu")).toBeVisible();
    await page.getByTestId("sidebar-help-diagnostics").click();
    await expectDiagnosticReport(page);
  });

  test("offers diagnostics without advertising disabled keyboard shortcuts", async ({ page }) => {
    await gotoAppShell(page);
    await page.getByRole("button", { name: "Open menu", exact: true }).click();

    await openHelpMenu(page);
    await expect(page.getByTestId("sidebar-help-shortcuts")).toHaveCount(0);
    await page.getByTestId("sidebar-help-diagnostics").click();
    await expectDiagnosticReport(page);
  });
});

async function openCompactSidebar(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Open menu", exact: true }).click();
  await expect(page.getByTestId("sidebar-footer-bottom-line")).toBeVisible();
}

const MIN_TARGET_SIZE = 44;

async function expectFingerSizedFooterTargets(page: Page): Promise<void> {
  const buttons = page.getByTestId("sidebar-footer-bottom-line").getByRole("button");
  await expect(buttons).toHaveCount(5);
  for (const button of await buttons.all()) {
    const bounds = await button.boundingBox();
    // Layout can report a 44pt box as 43.99999, so compare at a hundredth of a point.
    expect(bounds?.width).toBeGreaterThanOrEqual(MIN_TARGET_SIZE - 0.01);
    expect(bounds?.height).toBeGreaterThanOrEqual(MIN_TARGET_SIZE - 0.01);
    // Glyphs stay at the composer toolbar size (some optically smaller); only the target grows.
    const glyphWidth = await button.locator("svg").first().getAttribute("width");
    expect(Number(glyphWidth)).toBeLessThanOrEqual(20);
  }
}

async function tapHelpNearTargetEdge(page: Page): Promise<void> {
  const button = page.getByRole("button", { name: "Help and support", exact: true });
  await button.tap({ position: { x: 40, y: 40 } });
}
