// Merge guard for the iOS permission prompts (README §6). Apple rejects vague or English-only
// purpose strings (App Store guideline 5.1.1), and localized InfoPlist.strings do not expand
// $(PRODUCT_NAME).
import assert from "node:assert/strict";
import { test } from "node:test";

import { appliedBrand } from "./brands/index.cjs";
import { expoIntrospectedConfig } from "./expo-config.mjs";

const brand = appliedBrand();
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const ENGLISH_START = new RegExp(`^Allow ${escapeRegExp(brand.name)} to .{20,}\\.$`);
const CHINESE_START = new RegExp(`^允[許许]“?「?${escapeRegExp(brand.nameZh)}`);

const KEYS = [
  "NSCameraUsageDescription",
  "NSLocalNetworkUsageDescription",
  "NSMicrophoneUsageDescription",
  "NSPhotoLibraryUsageDescription",
];

for (const variant of ["production", "development"]) {
  test(`iOS explains each permission in English, Traditional and Simplified Chinese (${variant})`, () => {
    const { ios, locales } = expoIntrospectedConfig(variant);
    for (const key of KEYS) {
      const english = ios.infoPlist[key];
      assert.match(english, ENGLISH_START, `${key}: ${english}`);
      for (const language of ["zh-Hant", "zh-Hans"]) {
        const text = locales[language].ios[key];
        assert.match(text, CHINESE_START, `${language} ${key}: ${text}`);
        assert.doesNotMatch(text, /\$\(|Allow/, `${language} ${key}: ${text}`);
      }
    }
    // Android's strings.xml may only carry app_name (lint ExtraTranslation, README §6).
    for (const language of ["zh-Hant", "zh-Hans"]) {
      assert.deepEqual(Object.keys(locales[language].android), ["app_name"]);
    }
  });
}

// expo-audio 57 adds UIBackgroundModes "audio" when background playback or recording is on
// (its default). The app only plays and records while it is open, and App Review rejects
// background modes an app does not use (guideline 2.5.4), so app.config.js turns both off.
test("iOS declares no background audio mode", () => {
  const { ios } = expoIntrospectedConfig("production");
  const modes = ios.infoPlist.UIBackgroundModes ?? [];
  assert.ok(!modes.includes("audio"), `UIBackgroundModes: ${modes}`);
});
