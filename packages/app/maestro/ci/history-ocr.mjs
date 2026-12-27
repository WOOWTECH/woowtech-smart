// woowtech smart CI: measures the iPad History row on a screenshot, from the text macOS Vision
// read off it and the badge's fill behind "1 pending" (ocr-text-boxes.swift --fill-around), so
// the check needs no change to the app. The "1 pending" badge once covered the row's title; the
// row shows the workspace label, then the badge, and the title on the line below. All boxes are
// in the screenshot's pixels.

/** Overlap and gaps of two boxes; they overlap only where both the widths and heights do. */
export function compareBoxes(a, b) {
  const overlapWidth = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
  const overlapHeight = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
  return { overlapWidth, overlapHeight, overlaps: overlapWidth > 0 && overlapHeight > 0 };
}

function union(words) {
  return {
    text: words.map((word) => word.text).join(" "),
    x1: Math.min(...words.map((word) => word.box.x1)),
    y1: Math.min(...words.map((word) => word.box.y1)),
    x2: Math.max(...words.map((word) => word.box.x2)),
    y2: Math.max(...words.map((word) => word.box.y2)),
  };
}

function withSize(box) {
  return box ? { ...box, width: box.x2 - box.x1, height: box.y2 - box.y1 } : null;
}

const fold = (text) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

const sameBox = (a, b) => ["x1", "y1", "x2", "y2"].every((key) => Math.abs(a[key] - b[key]) <= 1);

/** Every "1 pending" Vision read, as the two words' box and where they sit in their line. */
function findPendings(lines) {
  const found = [];
  for (const line of lines) {
    line.words.forEach((word, index) => {
      if (fold(word.text) === "pending" && index > 0 && line.words[index - 1].text === "1") {
        found.push({ line, index, box: union(line.words.slice(index - 1, index + 1)) });
      }
    });
  }
  return found;
}

/** Every line whose words read as `titleWords` somewhere, boxed from there to the line's end. */
function findTitles(lines, titleWords) {
  const expected = titleWords.map(fold);
  const found = [];
  for (const line of lines) {
    const folded = line.words.map((word) => fold(word.text));
    for (let start = 0; start + expected.length <= folded.length; start += 1) {
      if (expected.every((word, offset) => folded[start + offset] === word)) {
        found.push({ line, start, box: union(line.words.slice(start)) });
        break;
      }
    }
  }
  return found;
}

/**
 * The words on the badge's line between the row's left edge (where the title line starts, with
 * the agent's provider icon) and the badge's middle: the workspace label.
 */
function findWorkspace(lines, pending, title, imageWidth) {
  const rowLeft = title.line.box.x1 - 0.02 * imageWidth;
  const pendingHeight = pending.box.y2 - pending.box.y1;
  const pendingCenter = (pending.box.x1 + pending.box.x2) / 2;
  const onBadgeLine = (word) => {
    const shared = Math.min(word.box.y2, pending.box.y2) - Math.max(word.box.y1, pending.box.y1);
    return shared >= 0.5 * Math.min(word.box.y2 - word.box.y1, pendingHeight);
  };
  const words = [];
  for (const line of lines) {
    line.words.forEach((word, index) => {
      if (line === pending.line && index >= pending.index - 1) return;
      if (!onBadgeLine(word)) return;
      if (word.box.x1 < rowLeft || (word.box.x1 + word.box.x2) / 2 >= pendingCenter) return;
      words.push(word);
    });
  }
  words.sort((a, b) => a.box.x1 - b.box.x1);
  return words.length > 0 ? union(words) : null;
}

/** The badge: the one fill ocr-text-boxes.swift measured behind this "1 pending". */
function findBadge(fills, pending) {
  const around = fills.filter(
    (fill) => fill.text === "1 pending" && fill.box && sameBox(fill.textBox, pending.box),
  );
  return around.length === 1 ? { text: "badge fill", ...around[0].box } : null;
}

/** Overlaps and gaps of the measured boxes; clear when the badge covers no text but its own. */
function compareRow({ badge, pendingText, title, workspace }) {
  const titleVsBadge = compareBoxes(title, badge);
  const titleVsPendingText = compareBoxes(title, pendingText);
  const workspaceVsBadge = compareBoxes(workspace, badge);
  const pendingTextInsideBadge =
    pendingText.x1 >= badge.x1 - 1 &&
    pendingText.x2 <= badge.x2 + 1 &&
    pendingText.y1 >= badge.y1 - 1 &&
    pendingText.y2 <= badge.y2 + 1;
  return {
    titleVsBadge,
    titleVsPendingText,
    workspaceVsBadge,
    pendingTextInsideBadge,
    gaps: { workspaceToBadge: badge.x1 - workspace.x2, badgeToTitle: title.y1 - badge.y2 },
    clear:
      !titleVsBadge.overlaps &&
      !titleVsPendingText.overlaps &&
      !workspaceVsBadge.overlaps &&
      pendingTextInsideBadge,
  };
}

/**
 * Finds the badge's "1 pending" and the badge's fill around it, the title (its first words must
 * read as `titleWords`) and the workspace label left of the badge on the badge's line, and checks
 * that the badge overlaps neither text and holds its own. A badge drawn over a text garbles what
 * Vision reads there, so a piece that is missing, or found twice, is not measured: the check fails.
 */
export function measureHistoryBadgeFromOcr(ocr, { titleWords }) {
  const lines = (ocr.lines ?? []).filter((line) => Array.isArray(line.words));
  const problems = [];
  const pendings = findPendings(lines);
  if (pendings.length !== 1) problems.push(`"1 pending" found ${pendings.length} times`);
  const titles = findTitles(lines, titleWords);
  if (titles.length !== 1) {
    problems.push(`title "${titleWords.join(" ")}" found ${titles.length} times`);
  }
  const pending = pendings.length === 1 ? pendings[0] : null;
  const title = titles.length === 1 ? titles[0] : null;

  let workspace = null;
  if (pending && title) {
    workspace = findWorkspace(lines, pending, title, ocr.width ?? 0);
    if (!workspace) problems.push("no workspace label left of the badge on its line");
  }
  const badge = pending ? findBadge(ocr.fills ?? [], pending) : null;
  if (pending && !badge) problems.push(`badge fill around "1 pending" not found`);

  const elements = {
    badge: withSize(badge),
    pendingText: withSize(pending?.box),
    title: withSize(title?.box),
    workspace: withSize(workspace),
  };
  const measurable =
    problems.length === 0 &&
    Object.values(elements).every((box) => box && box.width > 0 && box.height > 0);
  const result = {
    method: "ocr",
    unit: "screenshot pixels",
    image: { width: ocr.width, height: ocr.height },
    measurable,
    clear: false,
    problems,
    elements,
  };
  return measurable ? { ...result, ...compareRow(elements) } : result;
}
