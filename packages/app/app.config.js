const fs = require("node:fs");
const path = require("node:path");
const pkg = require("./package.json");
const withAndroidAsyncStorageSize = require("./plugins/with-android-async-storage-size");
const withAndroidOptionalCamera = require("./plugins/with-android-optional-camera");
const withAndroidProfileable = require("./plugins/with-android-profileable");
const withFdroidAutolinking = require("./plugins/with-fdroid-autolinking");
const withPasteInput = require("./plugins/with-paste-input");
const withWoowtechPush = require("./plugins/with-woowtech-push");
const { iosGoogleServiceInfoPlist } = require("./plugins/woowtech-ios-firebase");
const withAndroidScroll = require("./modules/paseo-scroll/app.plugin");
const withAndroidDisplayMetrics = require("./modules/paseo-display-metrics/app.plugin");
const { getNativeReleaseVersion } = require("./native-release-version");
// The brand this checkout builds (woowtech/brands): woowtech smart unless a release tree applied
// another one with woowtech/tools/apply-brand.mjs.
const brand = require("../../woowtech/brands/index.cjs").appliedBrand();
const appVariant = process.env.APP_VARIANT ?? "production";
const isFdroidBuild = process.env.PASEO_FDROID_BUILD === "1";
const isWatchdogBuild = process.env.PASEO_WATCHDOG_BUILD === "1";
const isProfileBuild = process.env.PASEO_PROFILE_BUILD === "1";

// Keep CFBundleName independent of Expo's sanitized PRODUCT_NAME. The home-screen
// display name is CFBundleDisplayName; setting this short name does not guarantee
// the icon label's spacing or truncation. Debug and Release labels still need validation.
const shortName = brand.name;
const chineseShortName = brand.nameZh;

// woowtech smart: the purpose strings iOS shows when it asks for each permission, in the phone's
// language. The local network one shows when the app first connects to a host at a LAN address.
// Apple has rejected a woowtech app for vague or English-only permission text (App Store
// guideline 5.1.1). Localized InfoPlist.strings do not expand $(PRODUCT_NAME), so the app name is
// written out.
const iosPermissionText = {
  en: {
    NSCameraUsageDescription: `Allow ${shortName} to use the camera to scan the QR code that pairs it with your computer.`,
    NSMicrophoneUsageDescription: `Allow ${shortName} to use the microphone so you can dictate messages to your agents.`,
    NSPhotoLibraryUsageDescription: `Allow ${shortName} to access your photos so you can attach images to messages to your agents.`,
    NSLocalNetworkUsageDescription: `Allow ${shortName} to connect to the computers on your local network that run your agents.`,
  },
  "zh-Hant": {
    NSCameraUsageDescription: `允許「${chineseShortName}」使用相機，掃描配對電腦用的 QR Code。`,
    NSMicrophoneUsageDescription: `允許「${chineseShortName}」使用麥克風，用語音輸入給 Agent 的訊息。`,
    NSPhotoLibraryUsageDescription: `允許「${chineseShortName}」取用你的照片，把圖片附加到給 Agent 的訊息。`,
    NSLocalNetworkUsageDescription: `允許「${chineseShortName}」連線到區域網路上執行 Agent 的電腦。`,
  },
  "zh-Hans": {
    NSCameraUsageDescription: `允许“${chineseShortName}”使用相机，扫描配对电脑用的二维码。`,
    NSMicrophoneUsageDescription: `允许“${chineseShortName}”使用麦克风，用语音输入发给 Agent 的消息。`,
    NSPhotoLibraryUsageDescription: `允许“${chineseShortName}”访问你的照片，把图片附加到发给 Agent 的消息。`,
    NSLocalNetworkUsageDescription: `允许“${chineseShortName}”连接到局域网上运行 Agent 的电脑。`,
  },
};

const buildProfile = isFdroidBuild
  ? {
      androidPermissions: [
        "RECORD_AUDIO",
        "android.permission.RECORD_AUDIO",
        "android.permission.MODIFY_AUDIO_SETTINGS",
      ],
      cameraPlugins: [],
      fdroidPlugins: [withFdroidAutolinking],
      notificationPlugins: [],
    }
  : {
      androidPermissions: [
        "RECORD_AUDIO",
        "android.permission.RECORD_AUDIO",
        "android.permission.MODIFY_AUDIO_SETTINGS",
        "CAMERA",
        "android.permission.CAMERA",
      ],
      cameraPlugins: [
        [
          "expo-camera",
          {
            cameraPermission: iosPermissionText.en.NSCameraUsageDescription,
          },
        ],
      ],
      fdroidPlugins: [],
      notificationPlugins: [
        [
          "expo-notifications",
          {
            icon: "./assets/images/notification-icon.png",
            color: brand.colors.primary,
            // woowtech smart: FCM's default channel in the Android manifest, where a push naming a
            // channel the phone lacks lands instead of FCM's "Miscellaneous" (woowtech/README.md, 16).
            defaultChannel: "agent-finished",
          },
        ],
      ],
    };

function resolveSecretFile(params) {
  const fromEnv = process.env[params.envKey];
  if (typeof fromEnv === "string" && fromEnv.trim().length > 0) {
    return fromEnv.trim();
  }

  const fallbackAbsolutePath = path.resolve(__dirname, params.fallbackRelativePath);
  if (fs.existsSync(fallbackAbsolutePath)) {
    return params.fallbackRelativePath;
  }

  return undefined;
}

// Each brand's Firebase files sit in its own folder (woowtech's in .secrets, Apporo's in
// .secrets/apporo), so a build never falls back to another brand's project.
const secretsDir = `./${brand.mobileSecretsDir}`;

const variants = {
  production: {
    name: brand.name,
    chineseName: brand.nameZh,
    packageId: brand.mobileAppId,
    googleServicesFile: resolveSecretFile({
      envKey: "GOOGLE_SERVICES_FILE_PROD",
      fallbackRelativePath: `${secretsDir}/google-services.prod.json`,
    }),
    googleServiceInfoPlist: resolveSecretFile({
      envKey: "GOOGLE_SERVICE_INFO_PLIST_PROD",
      fallbackRelativePath: `${secretsDir}/GoogleService-Info.prod.plist`,
    }),
  },
  development: {
    name: `${brand.name}${brand.debugSuffix}`,
    chineseName: `${brand.nameZh}${brand.debugSuffix}`,
    packageId: brand.mobileAppIdDebug,
    googleServicesFile: resolveSecretFile({
      envKey: "GOOGLE_SERVICES_FILE_DEBUG",
      fallbackRelativePath: `${secretsDir}/google-services.debug.json`,
    }),
    googleServiceInfoPlist: resolveSecretFile({
      envKey: "GOOGLE_SERVICE_INFO_PLIST_DEBUG",
      fallbackRelativePath: `${secretsDir}/GoogleService-Info.debug.plist`,
    }),
  },
};

const variant = variants[appVariant] ?? variants.production;
// woowtech push: react-native.config.js links React Native Firebase on the same plist, so both
// read it through iosGoogleServiceInfoPlist() instead of variant.googleServiceInfoPlist.
const googleServiceInfoPlist = iosGoogleServiceInfoPlist();
const nativeReleaseVersion = getNativeReleaseVersion(pkg.version);

// Expo 54 writes every key outside `ios` and `android` into both platforms. On Android an
// Info.plist key becomes a strings.xml entry the default locale lacks, and release lint fails
// with ExtraTranslation, so each platform gets only its own name keys.
function chineseLocale(language) {
  return {
    ios: {
      CFBundleDisplayName: variant.chineseName,
      CFBundleName: chineseShortName,
      ...iosPermissionText[language],
    },
    android: { app_name: variant.chineseName },
  };
}

export default {
  expo: {
    name: variant.name,
    slug: "voice-mobile",
    version: nativeReleaseVersion.appVersion,
    orientation: "default",
    icon: "./assets/images/icon.png",
    scheme: brand.scheme,
    // Chinese launchers show the Chinese name.
    locales: {
      "zh-Hans": chineseLocale("zh-Hans"),
      "zh-Hant": chineseLocale("zh-Hant"),
    },
    userInterfaceStyle: "automatic",
    newArchEnabled: true,
    ios: {
      // woowtech smart: the iOS 18 dark icon is the bare symbol on the system's dark background;
      // the light icon stays the opaque white tile the App Store requires. No tinted icon: prebuild
      // flattens it onto white, and iOS tints the light icon itself when there is none.
      icon: {
        light: "./assets/images/icon.png",
        dark: "./assets/images/ios-icon-dark.png",
      },
      supportsTablet: true,
      infoPlist: {
        CFBundleName: shortName,
        ...iosPermissionText.en,
        ITSAppUsesNonExemptEncryption: false,
      },
      // woowtech smart: the app's own entries in PrivacyInfo.xcprivacy. The phone's FCM token reaches
      // WoowTech's push relay through the daemon, and the relay keeps its SHA-256 for the daily
      // quota until its UTC day ends (woowtech/README.md, 16). An AI content report can carry the
      // text of one AI reply when the user attaches it; the report service keeps it 30 days, linked
      // to no one. pod install adds every pod's required-reason APIs to this file, and the Firebase
      // SDKs ship their own manifests.
      privacyManifests: {
        NSPrivacyTracking: false,
        NSPrivacyCollectedDataTypes: [
          {
            NSPrivacyCollectedDataType: "NSPrivacyCollectedDataTypeDeviceID",
            NSPrivacyCollectedDataTypeLinked: false,
            NSPrivacyCollectedDataTypeTracking: false,
            NSPrivacyCollectedDataTypePurposes: [
              "NSPrivacyCollectedDataTypePurposeAppFunctionality",
            ],
          },
          {
            NSPrivacyCollectedDataType: "NSPrivacyCollectedDataTypeOtherUserContent",
            NSPrivacyCollectedDataTypeLinked: false,
            NSPrivacyCollectedDataTypeTracking: false,
            NSPrivacyCollectedDataTypePurposes: [
              "NSPrivacyCollectedDataTypePurposeAppFunctionality",
            ],
          },
        ],
      },
      bundleIdentifier: variant.packageId,
      ...(googleServiceInfoPlist ? { googleServicesFile: googleServiceInfoPlist } : {}),
      buildNumber: nativeReleaseVersion.iosBuildNumber,
    },
    android: {
      adaptiveIcon: {
        backgroundColor: "#FFFFFF",
        foregroundImage: "./assets/images/android-icon-foreground.png",
        // woowtech smart: Android 13+ "Themed icons" draws this silhouette in the system colors.
        monochromeImage: "./assets/images/android-icon-monochrome.png",
      },
      edgeToEdgeEnabled: true,
      predictiveBackGestureEnabled: false,
      softwareKeyboardLayoutMode: "resize",
      // Allow HTTP connections for local network hosts (required for release builds)
      usesCleartextTraffic: true,
      permissions: buildProfile.androidPermissions,
      // woowtech smart: Expo's prebuild template asks for "display over other apps", which only
      // React Native's debug tools use. Google Play lists it on the store page.
      blockedPermissions: ["android.permission.SYSTEM_ALERT_WINDOW"],
      package: variant.packageId,
      versionCode: nativeReleaseVersion.androidVersionCode,
      ...(variant.googleServicesFile ? { googleServicesFile: variant.googleServicesFile } : {}),
    },
    web: {
      output: "single",
      favicon: "./assets/images/favicon.png",
    },
    autolinking: {
      searchPaths: ["../../node_modules", "./node_modules"],
    },
    plugins: [
      "./modules/paseo-hardware-keyboard/app.plugin",
      "expo-router",
      withPasteInput,
      withAndroidScroll,
      withAndroidDisplayMetrics,
      [withAndroidAsyncStorageSize, 64],
      ...buildProfile.cameraPlugins,
      withAndroidOptionalCamera,
      [
        "expo-splash-screen",
        {
          image: "./assets/images/splash-icon.png",
          imageWidth: 200,
          resizeMode: "contain",
          backgroundColor: "#ffffff",
          dark: {
            // woowtech smart: Android draws the splash logo onto a square of the background color
            // (@expo/prebuild-config withAndroidSplashImages), and only makes night drawables when
            // dark has an image: without one, the white square showed on the black dark splash.
            // The dark image has the logo in its color for dark backgrounds (Apporo smart: white).
            image: "./assets/images/splash-icon-dark.png",
            backgroundColor: "#000000",
          },
        },
      ],
      ...buildProfile.notificationPlugins,
      [withWoowtechPush, { disableSPM: true }],
      // woowtech smart: expo-audio 57 turns background playback on by default, which adds a
      // mediaPlayback foreground service (FOREGROUND_SERVICE, FOREGROUND_SERVICE_MEDIA_PLAYBACK,
      // AudioControlsService) on Android and UIBackgroundModes "audio" on iOS. The app only plays
      // and records audio while it is open, and Google Play asks for a foreground-service
      // declaration with a video for every type the manifest declares (0.10.1 had none).
      ["expo-audio", { enableBackgroundPlayback: false, enableBackgroundRecording: false }],
      [
        "expo-gradle-jvmargs",
        {
          xmx: "4096m",
          maxMetaspace: "1024m",
        },
      ],
      [
        "expo-build-properties",
        {
          android: {
            minSdkVersion: 29,
            kotlinVersion: "2.1.20",
            // woowtech smart: R8 for release builds. Google Play's DEX code optimization threshold
            // (25% optimization/shrinking/obfuscation coverage, enforced from February 2027; 0.8.1 and
            // 0.10.1 measured 1%) and the AAB then carries the mapping file Play asks for. Resource
            // shrinking stays off until a release build has been regression-tested with it.
            enableMinifyInReleaseBuilds: true,
            // Allow HTTP connections for local network hosts in release builds
            usesCleartextTraffic: true,
          },
          ios: {
            enableSceneSupport: true,
            // woowtech push: the Firebase SDK comes from CocoaPods (disableSPM above) as static
            // frameworks. Expo 54's precompiled React Native keeps some pods as static libraries,
            // which rules out dynamic frameworks; RNFirebase's pods are listed with them.
            // react-native-paste-input stays a static library so the bridging header's
            // <react-native-paste-input/PasteInputModule.h> import (with-paste-input) still resolves.
            useFrameworks: "static",
            forceStaticLinking: ["RNFBApp", "RNFBMessaging", "react-native-paste-input"],
          },
        },
      ],
      ...buildProfile.fdroidPlugins,
      ...(isProfileBuild || isWatchdogBuild ? [withAndroidProfileable] : []),
    ],
    experiments: {
      typedRoutes: true,
      reactCompiler: true,
      autolinkingModuleResolution: true,
    },
    extra: {
      fdroidBuild: isFdroidBuild,
      profileBuild: isProfileBuild,
      aiContentReportUrl: process.env.WOOWTECH_AI_CONTENT_REPORT_URL?.trim() || undefined,
      watchdogBuild: isWatchdogBuild,
      diagnosticRevision: process.env.PASEO_DIAGNOSTIC_REVISION,
      diagnosticBuildTime: process.env.PASEO_DIAGNOSTIC_BUILD_TIME,
      router: {},
      eas: {
        projectId: "0e7f65ce-0367-46c8-a238-2b65963d235a",
      },
    },
    owner: "getpaseo",
  },
};
