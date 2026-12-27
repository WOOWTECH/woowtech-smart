import { expect, test } from "../support/fixtures";
import { openSessions, resetSeededPageState } from "../support/helpers/archive-tab";
import { seedMockAgentWorkspace } from "../support/helpers/mock-agent";
import { getServerId } from "../support/helpers/server-id";

// woowtech smart: on an iPad in portrait with the sidebar docked, the History pane is a wide layout
// only ~500 points across. The project, host, branch and time columns took their full widths, the
// title shrank to nothing and "1 pending" was drawn over it, clipped. The title now truncates, the
// badge sits whole after it, and the columns give way.
const IPAD_MINI_PORTRAIT = { width: 744, height: 1133 };
const LONG_TITLE = "Show the room climate cards in Celsius on the overview and the detail pages";

test("a pending badge in a narrow History row sits after a truncated title, not over it", async ({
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
    const title = page.getByTestId(`agent-row-title-${suffix}`);
    const badges = page.getByTestId(`agent-row-badges-${suffix}`);
    const project = page.getByTestId(`agent-row-project-${suffix}`);
    await expect(badges).toHaveText("1 pending", { timeout: 120_000 });
    await expect(title).toBeVisible();

    const [rowBox, titleBox, badgesBox, projectBox] = await Promise.all(
      [row, title, badges, project].map(async (locator) => {
        const box = await locator.boundingBox();
        if (!box) throw new Error("History row element has no box");
        return box;
      }),
    );
    // The case the fix covers: the sidebar is docked, so the row is narrower than its columns'
    // full widths plus the title (the old layout left the title no room here).
    await expect(page.getByTestId("sidebar-sessions")).toBeVisible();
    expect(rowBox.width).toBeLessThan(560);
    // The title keeps room to read and is cut with an ellipsis, not hidden.
    expect(titleBox.width).toBeGreaterThan(40);
    expect(
      await title.evaluate((element) => element.scrollWidth > element.clientWidth),
      "the long title is truncated",
    ).toBe(true);
    // The badge follows the title without overlapping it, whole, and before the project column.
    expect(badgesBox.x).toBeGreaterThanOrEqual(titleBox.x + titleBox.width - 1);
    expect(
      await badges.evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
      "the badge is not clipped",
    ).toBe(true);
    expect(badgesBox.x + badgesBox.width).toBeLessThanOrEqual(projectBox.x + 1);
    // Everything stays on the row's one line, inside the row.
    expect(
      Math.abs(badgesBox.y + badgesBox.height / 2 - (titleBox.y + titleBox.height / 2)),
    ).toBeLessThan(4);
    expect(projectBox.x + projectBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width + 1);
    await page.screenshot({ path: test.info().outputPath("history-ipad-mini-portrait.png") });
  } finally {
    await session.cleanup();
  }
});
