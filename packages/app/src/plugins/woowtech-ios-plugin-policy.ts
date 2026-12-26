import { Platform } from "react-native";

// woowtech smart (CF-1): the iOS app does not run plugin client code that a host sends, and does
// not offer the plugin gallery or plugin pages. A plugin's client bundle is JavaScript the daemon
// compiles and the app would evaluate with globalThis.eval (plugins/evaluate.ts); on iOS that is
// code downloaded after review that changes what the app does (App Review Guideline 2.5.2,
// https://developer.apple.com/app-store/review/guidelines/#2.5.2). The app has no store-build
// flag, so the gate is the platform alone: iOS development builds behave the same. Android,
// desktop and web are unchanged. Plugins keep running on the host: server-side plugins
// (providers, usage sources) still work, and a desktop or web client still shows plugin UI.
// Guarded by woowtech/ios-plugin-client-code.test.mjs.

/** Whether the app evaluates host-supplied plugin client bundles and shows plugin UI on `os`. */
export function pluginClientCodeAllowedOn(os: string): boolean {
  return os !== "ios";
}

export const pluginClientCodeAllowed = pluginClientCodeAllowedOn(Platform.OS);
