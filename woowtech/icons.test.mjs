// The brand's icons (woowtech/brands): its logo on white app-icon tiles (woowtech smart: the
// blue WOOW symbol; Apporo smart: the grey mark) and on a transparent background wherever it
// sits on the app's own background, in the logo color on light backgrounds and the dark one's
// color on dark backgrounds (Apporo smart: dark grey and white), in the sizes and formats each
// platform requires. The checks look at what the pictures contain, so an upstream merge that
// brings Paseo's icons back fails here.
//
//   node --test woowtech/icons.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { appliedBrand, loadBrand } from "./brands/index.cjs";
import { expoPrebuildConfig } from "./expo-config.mjs";
import { readPng } from "./png.mjs";
import { repoRoot, shippedSourceFiles } from "./shipped-sources.mjs";

function repoPath(relative) {
  return fileURLToPath(new URL(`../${relative}`, import.meta.url));
}

const brand = appliedBrand();
const images = "packages/app/assets/images";
const desktop = "packages/desktop/assets";
const favicons = [
  "",
  "-light",
  "-dark",
  "-light-running",
  "-light-attention",
  "-dark-running",
  "-dark-attention",
];

// Icons that show the logo, with their required pixel size. `onDark` ones sit on a dark
// background: the dark splash, a browser in dark mode, the iOS dark icon.
const SYMBOL_ICONS = [
  { path: `${images}/icon.png`, size: 1024, opaque: true },
  { path: `${images}/android-icon-foreground.png`, size: 1024 },
  { path: `${images}/splash-icon.png`, size: 800 },
  { path: `${images}/splash-icon-dark.png`, size: 800, onDark: true },
  { path: `${images}/ios-icon-dark.png`, size: 1024, onDark: true },
  ...favicons.map((suffix) => ({
    path: `${images}/favicon${suffix}.png`,
    size: 48,
    onDark: suffix.startsWith("-dark"),
  })),
  { path: "packages/app/public/apple-touch-icon.png", size: 180, opaque: true },
  { path: "packages/app/public/pwa-icon-192.png", size: 192 },
  { path: "packages/app/public/pwa-icon-512.png", size: 512 },
  { path: `${desktop}/icon.png`, size: 512 },
  { path: `${desktop}/32x32.png`, size: 32 },
  { path: `${desktop}/64x64.png`, size: 64 },
  { path: `${desktop}/128x128.png`, size: 128 },
  { path: `${desktop}/128x128@2x.png`, size: 256 },
  { path: `${desktop}/icon-dev.png`, size: 1024 },
];

function shareOfPixels(image, matches) {
  let count = 0;
  for (let offset = 0; offset < image.rgba.length; offset += 4) {
    const [red, green, blue, alpha] = image.rgba.subarray(offset, offset + 4);
    if (alpha > 128 && matches(red, green, blue)) count += 1;
  }
  return count / (image.width * image.height);
}

/** [red, green, blue] of a #rrggbb color. */
const rgbOf = (hex) => [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
// The logo's colors on tiles and on clear backgrounds, and the dev tile's brand color.
const LOGO_COLORS = [brand.logo.tileColor, brand.logo.color, brand.colors.primary].map(rgbOf);

/**
 * Whether a pixel is `color` or `color` blended with white by at least a third, as the edges of
 * thin strokes are in small icons: every channel moved the same share of the way from white.
 */
function towards([red, green, blue], color) {
  const shares = color.flatMap((channel, index) => {
    const pixel = [red, green, blue][index];
    return 255 - channel > 24 ? [(255 - pixel) / (255 - channel)] : [];
  });
  const mean = shares.reduce((sum, share) => sum + share, 0) / shares.length;
  return mean > 0.33 && mean < 1.15 && shares.every((share) => Math.abs(share - mean) < 0.15);
}

const inLogoColor = (red, green, blue) =>
  LOGO_COLORS.some((color) => towards([red, green, blue], color));
// On a transparent canvas the edges of a stroke keep its color and lose alpha, so a logo for a dark
// background (white for Apporo smart) is its color itself, give or take rounding.
const ON_DARK = rgbOf(brand.logo.colorOnDark);
const inLogoColorOnDark = (red, green, blue) =>
  [red, green, blue].every((channel, index) => Math.abs(channel - ON_DARK[index]) < 40);
const nearlyBlack = (red, green, blue) => red + green + blue < 90;

function assertShowsTheBlueSymbol(image, label, onDark = false) {
  assert.ok(
    shareOfPixels(image, onDark ? inLogoColorOnDark : inLogoColor) > 0.01,
    `${label} shows no logo in the brand's colors${onDark ? " for a dark background" : ""}`,
  );
  assert.ok(
    shareOfPixels(image, nearlyBlack) < 0.02,
    `${label} looks like upstream Paseo's black tile`,
  );
}

/** The largest PNG image stored in an .icns or .ico file. */
function largestEmbeddedPng(file) {
  const data = readFileSync(repoPath(file));
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
  const pngs = [];
  for (
    let offset = data.indexOf(signature);
    offset !== -1;
    offset = data.indexOf(signature, offset + 8)
  ) {
    const end = data.indexOf("IEND", offset);
    if (end !== -1) pngs.push(data.subarray(offset, end + 8));
  }
  assert.ok(pngs.length > 0, `${file} holds no PNG images`);
  return pngs.map((png) => readPng(Buffer.from(png))).sort((a, b) => b.width - a.width)[0];
}

test("app, web and desktop icons show the brand's logo, not Paseo's black tile", () => {
  for (const icon of SYMBOL_ICONS) {
    assertShowsTheBlueSymbol(readPng(repoPath(icon.path)), icon.path, icon.onDark);
  }
  for (const file of [`${desktop}/icon.icns`, `${desktop}/icon.ico`]) {
    assertShowsTheBlueSymbol(largestEmbeddedPng(file), file);
  }
});

test("icons have the sizes and formats their platforms require", () => {
  for (const icon of SYMBOL_ICONS) {
    const image = readPng(repoPath(icon.path));
    assert.deepEqual([image.width, image.height], [icon.size, icon.size], icon.path);
    if (icon.opaque) {
      assert.equal(image.colorType, 2, `${icon.path} must not have an alpha channel`);
    }
  }

  // Android draws notification icons from their alpha channel: a white silhouette.
  const notification = readPng(repoPath(`${images}/notification-icon.png`));
  assert.deepEqual([notification.width, notification.height], [96, 96]);
  assert.ok(shareOfPixels(notification, () => true) > 0.05, "the notification icon is empty");
  assert.equal(
    shareOfPixels(notification, (red, green, blue) => Math.min(red, green, blue) < 230),
    0,
    "the notification icon is not a white silhouette",
  );
});

// The logo on the app's own background has no tile: a white tile showed as a white box on
// Android's dark splash screen (2026-10-07). App icons keep theirs (SYMBOL_ICONS, opaque).
const CLEAR_LOGOS = [
  `${images}/splash-icon.png`,
  `${images}/splash-icon-dark.png`,
  ...favicons.map((suffix) => `${images}/favicon${suffix}.png`),
  `${images}/ios-icon-dark.png`,
  `${images}/android-icon-monochrome.png`,
];

/** The share of the outermost pixel ring that is transparent, and that is opaque white. */
function border(image) {
  const { width, height, rgba } = image;
  let clear = 0;
  let white = 0;
  let total = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (x !== 0 && y !== 0 && x !== width - 1 && y !== height - 1) continue;
      const offset = (y * width + x) * 4;
      const [red, green, blue, alpha] = rgba.subarray(offset, offset + 4);
      total += 1;
      if (alpha < 16) clear += 1;
      if (alpha > 200 && Math.min(red, green, blue) > 235) white += 1;
    }
  }
  return { clear: clear / total, white: white / total };
}

test("the logo has a transparent background wherever it sits on the app's own background", () => {
  for (const file of CLEAR_LOGOS) {
    const image = readPng(repoPath(file));
    const edge = border(image);
    // Favicons' status dot touches the corner.
    assert.ok(
      edge.clear > 0.9,
      `${file} has a background: ${Math.round(edge.clear * 100)}% of its edge is clear`,
    );
    assert.equal(edge.white, 0, `${file} sits on a white tile`);
    assert.ok(shareOfPixels(image, () => true) < 0.5, `${file} covers most of its canvas`);
  }
  // The themed icon is a silhouette: the system colors it.
  for (const file of [`${images}/android-icon-monochrome.png`]) {
    const image = readPng(repoPath(file));
    assert.deepEqual([image.width, image.height], [1024, 1024], file);
    assert.ok(shareOfPixels(image, () => true) > 0.03, `${file} is empty`);
    assert.equal(
      shareOfPixels(image, (red, green, blue) => Math.min(red, green, blue) < 230),
      0,
      `${file} is not a white silhouette`,
    );
  }
});

test("iOS has a dark icon, and Android a themed one", () => {
  const config = expoPrebuildConfig("production");
  assert.deepEqual(config.ios.icon, {
    light: "./assets/images/icon.png",
    dark: "./assets/images/ios-icon-dark.png",
  });
  assert.equal(
    config.android.adaptiveIcon.monochromeImage,
    "./assets/images/android-icon-monochrome.png",
  );
});

test("the dark splash screen gets its own logo drawables on Android", () => {
  // Android composites the splash logo onto a square of the splash background color, and makes
  // the night drawables only when dark names an image: without one, the white square of the light
  // splash showed on the black dark splash (2026-10-07).
  const splash = expoPrebuildConfig("production").plugins.find(
    (plugin) => Array.isArray(plugin) && plugin[0] === "expo-splash-screen",
  );
  assert.ok(splash, "the expo-splash-screen plugin is not configured");
  assert.equal(splash[1].image, "./assets/images/splash-icon.png");
  // Its own image: the logo in its color for dark backgrounds (Apporo smart: white).
  assert.equal(splash[1].dark?.image, "./assets/images/splash-icon-dark.png");
  assert.equal(splash[1].dark?.backgroundColor?.toLowerCase(), "#000000");
});

// Both brands put their logo on a white tile (generate-icons.mjs), so app.config.js gives every
// brand's adaptive icon the same white background. The applied brand's own iOS and web tiles must
// be that white as well, or its Android icon would sit on another color than everywhere else.
const ADAPTIVE_ICON_BACKGROUND = "#ffffff";

test("Android's adaptive icon sits on white", () => {
  const { adaptiveIcon } = expoPrebuildConfig("production").android;
  assert.equal(adaptiveIcon.backgroundColor.toLowerCase(), ADAPTIVE_ICON_BACKGROUND);
});

test("the applied brand's app icon tiles are the white the adaptive icon sits on", () => {
  const white = rgbOf(ADAPTIVE_ICON_BACKGROUND);
  for (const file of [`${images}/icon.png`, "packages/app/public/apple-touch-icon.png"]) {
    const { width, height, rgba } = readPng(repoPath(file));
    for (const [x, y] of [
      [0, 0],
      [width - 1, 0],
      [0, height - 1],
      [width - 1, height - 1],
    ]) {
      const offset = (y * width + x) * 4;
      assert.deepEqual([...rgba.subarray(offset, offset + 3)], white, `${file} at ${x},${y}`);
    }
  }
});

test("Android tints the notification icon in the brand color, not Paseo's green", () => {
  const notifications = expoPrebuildConfig("production").plugins.find(
    (plugin) => Array.isArray(plugin) && plugin[0] === "expo-notifications",
  );
  assert.ok(notifications, "the expo-notifications plugin is not configured");
  assert.equal(notifications[1]?.color?.toLowerCase(), brand.colors.primary.toLowerCase());
});

test("woowtech smart's logo is the WOOW symbol from woowtech/brand", () => {
  // The design system's symbol, flattened by woowtech/tools/flatten-symbol.py. This reads
  // woowtech's JSON whichever brand is applied: Apporo smart's mark has no source file in the
  // repository to compare with, so only woowtech's paths are checked against one.
  const symbol = readFileSync(repoPath("woowtech/brand/woowtech-symbol-path.svg"), "utf8");
  const { logo } = loadBrand("woowtech");
  assert.equal(logo.viewBox, /viewBox="([^"]+)"/.exec(symbol)?.[1]);
  assert.deepEqual(
    logo.paths,
    [...symbol.matchAll(/ d="([^"]+)"/g)].map((match) => match[1]),
  );
});

test("the app's logo component draws the brand's logo", () => {
  const component = readFileSync(
    repoPath("packages/app/src/components/icons/paseo-logo.tsx"),
    "utf8",
  );
  assert.ok(brand.logo.paths.length > 0, "the brand's logo has no paths");
  assert.match(component, /const SYMBOL_STROKES: readonly string\[\] = BRAND\.logo\.paths;/);
  assert.match(component, /const VIEW_BOX = BRAND\.logo\.viewBox;/);
  assert.match(component, /<Svg width=\{size\} height=\{size\} viewBox=\{VIEW_BOX\}/);
  // The bare mark in the logo color for the theme's color scheme (styles/brand.ts).
  assert.match(component, /<Path key=\{stroke\} d=\{stroke\} fill=\{fill\} \/>/);
  assert.match(
    component,
    /withUnistyles\(BrandMark, \(theme\) => \(\{\s*fill: brandLogoColor\(theme\.colorScheme\),/,
  );
  assert.match(component, /return <ThemedBrandMark size=\{size\} \/>;/);
  // The badge (Apporo smart until 2026-10-30): the mark in its tile color inside a white disc.
  assert.match(component, /const LOGO_STYLE: "mark" \| "badge" = BRAND\.logo\.style;/);
  assert.match(component, /stroke=\{BRAND\.logo\.badgeRing\}/);
  assert.match(component, /fill=\{BRAND\.logo\.tileColor\}/);
});

test("the startup splash draws the logo in the brand's logo color", () => {
  // Upstream fills the web and desktop splash mask with the theme's foreground: white or black.
  const splash = readFileSync(
    repoPath("packages/app/src/screens/startup-splash-screen.tsx"),
    "utf8",
  );
  const start = splash.indexOf("function LogoShimmer()");
  const end = splash.indexOf("function WebLogoShimmer(");
  assert.ok(start !== -1 && end > start, "the splash no longer has LogoShimmer");
  const shimmer = splash.slice(start, end);
  assert.match(shimmer, /return <ThemedWebLogoShimmer \/>;/);
  assert.match(shimmer, /return <ThemedNativeLogoShimmer \/>;/);
  for (const name of ["WebLogoShimmer", "NativeLogoShimmer"]) {
    assert.match(
      splash,
      new RegExp(
        `withUnistyles\\(${name}, \\(theme\\) => \\(\\{\\s*color: brandLogoColor\\(theme\\.colorScheme\\),`,
      ),
    );
  }
});

test("nothing that ships draws upstream Paseo's butterfly mark", () => {
  // Upstream's logo component, favicons and web splash mask all drew this path. The web splash
  // kept it after the logo component changed, until the 2026-09-29 fix (README section 8).
  // Compared with whitespace and commas removed, so reformatting a copy does not hide it.
  const squeeze = (text) => text.replace(/[\s,]+/g, "");
  const paseoMark = squeeze("M291.495 91.399C333.897 104.892 379.155 135.075 416.229 173.191");
  const shippedDirs = [
    "packages/app/src",
    "packages/app/assets",
    "packages/app/public",
    "packages/app/plugins",
    "packages/desktop/src",
    "packages/desktop/assets",
    "packages/server/src",
    "packages/cli/src",
  ];
  const drawing = shippedDirs
    .flatMap((dir) =>
      Array.from(shippedSourceFiles(repoPath(dir), /\.(?:[cm]?[jt]sx?|json|svg|html|css|xml)$/)),
    )
    .filter((file) => squeeze(readFileSync(file, "utf8")).includes(paseoMark))
    .map((file) => file.slice(repoRoot.length));
  assert.deepEqual(drawing, [], "Draw the WOOW symbol from paseo-logo.tsx instead.");
});
