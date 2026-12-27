import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { HostBadgeModel } from "@/hosts/appearance";
import { WorkspaceHeaderProjectRow } from "./workspace-header-project-row";

const badges = new Map<string, HostBadgeModel>();

vi.mock("@/hosts/use-host-badges", () => ({
  useHostBadges: () => badges,
}));

vi.mock("@/constants/layout", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/constants/layout")>()),
  useIsCompactFormFactor: () => true,
}));

// The width the phone header leaves this row on a 393 pt iPhone, between the menu button and the
// tab count.
const PHONE_ROW_WIDTH = 184;

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("React", React);
  container = document.createElement("div");
  container.style.width = `${PHONE_ROW_WIDTH}px`;
  container.style.display = "flex";
  container.style.flexDirection = "column";
  document.body.appendChild(container);
  root = createRoot(container);
  badges.clear();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function renderRow(hostLabel: string) {
  badges.set("demo", {
    serverId: "demo",
    label: hostLabel,
    color: "none",
    icon: "server",
    showLabel: true,
  });
  act(() =>
    root.render(
      <WorkspaceHeaderProjectRow
        subtitle="woow-home-dashboard-workspace"
        isSubtitleDistinct
        serverId="demo"
      />,
    ),
  );
  const host = container.querySelector<HTMLElement>('[data-testid="workspace-header-host"]');
  const project = container.querySelector<HTMLElement>(
    '[data-testid="workspace-header-subtitle"]',
  );
  const label = Array.from(host?.querySelectorAll<HTMLElement>("div, span") ?? []).find(
    (element) => element.textContent === hostLabel && element.children.length === 0,
  );
  if (!host || !project || !label) throw new Error("Header row did not render");
  return { host, project, label };
}

it("keeps a short host name whole on a phone and truncates the project instead", () => {
  const { host, project, label } = renderRow("MacBook Pro");
  // The whole name fits in its own box: nothing is cut off.
  expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth + 1);
  expect(label.clientWidth).toBeGreaterThan(40);
  // The long project name gives up the space and truncates.
  expect(project.scrollWidth).toBeGreaterThan(project.clientWidth);
  expect(project.clientWidth).toBeGreaterThan(0);
  expect(host.getBoundingClientRect().right).toBeLessThanOrEqual(
    container.getBoundingClientRect().right + 1,
  );
});

it("caps a long host name at 60% of the row so the project stays readable", () => {
  const { host, project, label } = renderRow("build-runner-0042-very-long-hostname.local");
  expect(host.getBoundingClientRect().width).toBeLessThanOrEqual(PHONE_ROW_WIDTH * 0.6 + 1);
  // The long name truncates (with an ellipsis) instead of pushing past the row.
  expect(label.scrollWidth).toBeGreaterThan(label.clientWidth);
  expect(project.clientWidth).toBeGreaterThan(PHONE_ROW_WIDTH / 5);
  expect(host.getBoundingClientRect().right).toBeLessThanOrEqual(
    container.getBoundingClientRect().right + 1,
  );
});
