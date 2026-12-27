import type { Locator } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { openSessions, resetSeededPageState } from "../support/helpers/archive-tab";
import { seedMockAgentWorkspace } from "../support/helpers/mock-agent";
import { getServerId } from "../support/helpers/server-id";

// woowtech smart: on an iPad in portrait with the sidebar docked, the History pane is a wide layout
// only ~500 points across. The project, host, branch and time columns took their full widths, the
// title shrank to nothing and "1 pending" was drawn over it, clipped. Squeezing the columns instead
// left them as unreadable slivers. A pane too narrow for the columns now uses the phone's two-line
// row (workspace and badges, then the title, then project, branch and time); a wide pane keeps the
// one-line row with whole columns.
const IPAD_MINI_PORTRAIT = { width: 744, height: 1133 };
const DESKTOP = { width: 1280, height: 900 };
const LONG_TITLE = "Show the room climate cards in Celsius on the overview and the detail pages";

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("History row element has no box");
  return box;
}

function centerY(box: { y: number; height: number }) {
  return box.y + box.height / 2;
}

test("a pending badge in a History row never covers the title, narrow or wide", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const session = await seedMockAgentWorkspace({
    repoPrefix: "history-row-badges-",
    title: LONG_TITLE,
    // The mock provider asks for plan approval: one pending permission.
    initialPrompt: "Emit synthetic plan approval.",
  });
  try {
    await page.setViewportSize(IPAD_MINI_PORTRAIT);
    await resetSeededPageState(page);
    await openSessions(page);

    const suffix = `${getServerId()}-${session.agentId}`;
    const row = page.getByTestId(`agent-row-${suffix}`);
    const workspace = page.getByTestId(`agent-row-workspace-${suffix}`);
    const title = page.getByTestId(`agent-row-title-${suffix}`);
    const badges = page.getByTestId(`agent-row-badges-${suffix}`);
    const project = page.getByTestId(`agent-row-project-${suffix}`);
    const branch = page.getByTestId(`agent-row-branch-${suffix}`);
    await expect(badges).toHaveText("1 pending", { timeout: 120_000 });
    await expect(title).toBeVisible();

    // Narrow: the case the fix covers. The sidebar is docked, so the row is narrower than its
    // columns' full widths plus the title.
    await expect(page.getByTestId("sidebar-sessions")).toBeVisible();
    {
      const [rowBox, workspaceBox, titleBox, badgesBox, projectBox] = await Promise.all(
        [row, workspace, title, badges, project].map(boxOf),
      );
      expect(rowBox.width).toBeLessThan(560);
      // The badge follows the workspace name on the first line, whole and inside the row.
      expect(badgesBox.x).toBeGreaterThanOrEqual(workspaceBox.x + workspaceBox.width - 1);
      expect(Math.abs(centerY(badgesBox) - centerY(workspaceBox))).toBeLessThan(4);
      expect(
        await badges.evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
        "the badge is not clipped",
      ).toBe(true);
      expect(badgesBox.x + badgesBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width + 1);
      // The title has its own line below the badge, with room to read.
      expect(titleBox.y).toBeGreaterThanOrEqual(badgesBox.y + badgesBox.height - 1);
      expect(titleBox.width).toBeGreaterThan(rowBox.width / 2);
      // The project is text on the line below the title, not a sliver beside it.
      expect(projectBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height - 1);
      expect(projectBox.width).toBeGreaterThan(40);
      expect(projectBox.x + projectBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width + 1);
      await page.screenshot({ path: test.info().outputPath("history-ipad-mini-portrait.png") });
    }

    // Wide: one line, the badge after the truncated title, the columns whole after it.
    await page.setViewportSize(DESKTOP);
    await expect(async () => {
      const [titleBox, badgesBox, projectBox, branchBox] = await Promise.all(
        [title, badges, project, branch].map(boxOf),
      );
      expect(Math.abs(centerY(badgesBox) - centerY(titleBox))).toBeLessThan(4);
      expect(Math.abs(centerY(projectBox) - centerY(titleBox))).toBeLessThan(4);
      expect(badgesBox.x).toBeGreaterThanOrEqual(titleBox.x + titleBox.width - 1);
      expect(badgesBox.x + badgesBox.width).toBeLessThanOrEqual(projectBox.x + 1);
      expect(projectBox.width).toBeGreaterThan(120);
      expect(branchBox.width).toBeGreaterThan(120);
    }).toPass({ timeout: 15_000 });
    await page.screenshot({ path: test.info().outputPath("history-desktop.png") });
  } finally {
    await session.cleanup();
  }
});
