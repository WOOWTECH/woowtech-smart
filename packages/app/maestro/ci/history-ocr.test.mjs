// node --test packages/app/maestro/ci/history-ocr.test.mjs
// The boxes are what macOS Vision read off the iPad mini History screenshot of run 52138637715
// (ocr-text-boxes.swift --fill-around "1 pending"), and the same screenshot with the badge moved.
import assert from "node:assert/strict";
import test from "node:test";
import { measureHistoryBadgeFromOcr } from "./history-ocr.mjs";

const titleWords = ["Show", "the", "room", "climate", "cards"];
const box = (x1, x2, y1, y2) => ({ x1, x2, y1, y2 });
const words = (...pairs) => pairs.map(([text, b]) => ({ text, box: b }));
const line = (text, b, parts) => ({ text, confidence: 1, box: b, words: parts });

function screenshot({ badgeX = 795, workspaceText = "main", pendingTwice = false, title = true }) {
  const shift = badgeX - 795;
  const pendingText = box(810 + shift, 928 + shift, 392, 415);
  const lines = [
    line("main", box(79, 155, 678, 702), words(["main", box(79, 155, 678, 702)])),
    line(workspaceText, box(708, 780, 389, 415), words([workspaceText, box(708, 780, 389, 415)])),
    line(
      "1 pending",
      pendingText,
      words(
        ["1", box(810 + shift, 827 + shift, 392, 415)],
        ["pending", box(830 + shift, 928 + shift, 392, 415)],
      ),
    ),
  ];
  if (title) {
    lines.push(
      line(
        "• Show the room climate cards in Celsius on the...",
        box(711, 1412, 431, 458),
        words(
          ["•", box(711, 741, 431, 458)],
          ["Show", box(752, 833, 431, 458)],
          ["the", box(836, 883, 431, 458)],
          ["room", box(887, 964, 431, 458)],
          ["climate", box(967, 1072, 431, 458)],
          ["cards", box(1076, 1153, 431, 458)],
          ["the...", box(1339, 1412, 431, 458)],
        ),
      ),
    );
  }
  if (pendingTwice) {
    lines.push(
      line(
        "1 pending",
        box(810, 928, 600, 623),
        words(["1", box(810, 827, 600, 623)], ["pending", box(830, 928, 600, 623)]),
      ),
    );
  }
  return {
    width: 1488,
    height: 2266,
    lines,
    fills: [
      {
        text: "1 pending",
        textBox: pendingText,
        color: [239, 235, 231],
        background: [255, 255, 255],
        box: box(795 + shift, 947 + shift, 376, 424),
      },
    ],
  };
}

test("the badge clear of the workspace label and the title passes, with the gaps", () => {
  const result = measureHistoryBadgeFromOcr(screenshot({}), { titleWords });
  assert.equal(result.measurable, true, JSON.stringify(result.problems));
  assert.equal(result.clear, true);
  assert.deepEqual(result.gaps, { workspaceToBadge: 15, badgeToTitle: 7 });
  assert.equal(result.elements.workspace.text, "main");
  assert.equal(result.pendingTextInsideBadge, true);
});

test("a badge pushed over the workspace label fails", () => {
  // Vision then reads "mair": the label is still there, the badge's fill covers its end.
  const result = measureHistoryBadgeFromOcr(screenshot({ badgeX: 770, workspaceText: "mair" }), {
    titleWords,
  });
  assert.equal(result.measurable, true);
  assert.equal(result.workspaceVsBadge.overlaps, true);
  assert.equal(result.clear, false);
});

test("a title Vision cannot read, a second badge or no fill is not measured", () => {
  for (const [name, ocr] of [
    ["title covered", screenshot({ title: false })],
    ["badge twice", screenshot({ pendingTwice: true })],
    ["no fill", { ...screenshot({}), fills: [] }],
    [
      "fill same as background",
      { ...screenshot({}), fills: [{ ...screenshot({}).fills[0], box: null }] },
    ],
    ["nothing read", { width: 1488, height: 2266, lines: [], fills: [] }],
  ]) {
    const result = measureHistoryBadgeFromOcr(ocr, { titleWords });
    assert.equal(result.measurable, false, name);
    assert.equal(result.clear, false, name);
    assert.ok(result.problems.length > 0, name);
  }
});
