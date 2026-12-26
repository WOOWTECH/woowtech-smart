import { Redirect } from "expo-router";
import { buildSettingsHostSectionRoute, buildSettingsRoute } from "@/utils/host-routes";

/**
 * woowtech smart (CF-1): where a link to the plugin gallery or a plugin's page lands in the iOS
 * app, which has neither: the host's daemon page, or Settings without a host.
 */
export function IosPluginPageRedirect({ serverId }: { serverId: string | undefined }) {
  const id = typeof serverId === "string" ? serverId.trim() : "";
  return (
    <Redirect href={id ? buildSettingsHostSectionRoute(id, "daemon") : buildSettingsRoute()} />
  );
}
