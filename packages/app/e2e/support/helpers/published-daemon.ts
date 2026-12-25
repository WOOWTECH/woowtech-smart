import { otherBrandReason } from "@getpaseo/protocol/brand-match";

// woowtech smart: a "published" daemon is upstream Paseo's @getpaseo/server from npm (see
// startIsolatedHostDaemon's publishedVersion). Those daemons name no brand in server_info, which
// brand-match.ts reads as woowtech smart's. Only same-brand pairing (owner decision 2026-10-15,
// woowtech/README.md §30): a build of another brand, Apporo smart, turns them away by design
// ("This computer runs another app's daemon"). No other brand has older daemons on npm to test
// against, so the old-daemon compatibility tests run only for the brand that pairs with them.
const reason = otherBrandReason(undefined);

/** Whether this checkout's brand pairs with the published upstream daemons on npm. */
export const PUBLISHED_DAEMONS_PAIR = reason === null;

/** Why the old-daemon tests skip for this brand, for test.skip(). */
export const PUBLISHED_DAEMONS_SKIP_REASON = `Published daemons are upstream Paseo's, which name no brand; this brand's client turns them away by design: ${reason ?? ""}`;
