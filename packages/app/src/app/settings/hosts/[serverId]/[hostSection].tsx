import { Redirect, useLocalSearchParams } from "expo-router";
import { useMemo } from "react";
import { HostRouteBootstrapBoundary } from "@/components/host-route-bootstrap-boundary";
import SettingsScreen from "@/screens/settings-screen";
import { pluginClientCodeAllowed } from "@/plugins/woowtech-ios-plugin-policy";
import { IosPluginPageRedirect } from "@/plugins/woowtech-ios-plugin-redirect";
import {
  buildClientHostSettingsRoute,
  buildSettingsHostSectionRoute,
  isHostSectionSlug,
  normalizeHostSectionSlug,
} from "@/utils/host-routes";

export default function SettingsHostSectionRoute() {
  const params = useLocalSearchParams<{ serverId?: string; hostSection?: string }>();
  const serverId = typeof params.serverId === "string" ? params.serverId.trim() : "";
  const rawSection = typeof params.hostSection === "string" ? params.hostSection : "";
  const normalized = normalizeHostSectionSlug(rawSection);
  const section = normalized ?? "daemon";
  const view = useMemo(() => ({ kind: "host" as const, serverId, section }), [serverId, section]);

  if (rawSection === "connections" && serverId) {
    return <Redirect href={buildClientHostSettingsRoute(serverId)} />;
  }

  // woowtech smart (CF-1): the iOS app has no plugin gallery.
  if (section === "plugins" && !pluginClientCodeAllowed) {
    return <IosPluginPageRedirect serverId={serverId} />;
  }

  if (normalized && !isHostSectionSlug(rawSection) && serverId) {
    return <Redirect href={buildSettingsHostSectionRoute(serverId, normalized)} />;
  }

  return (
    <HostRouteBootstrapBoundary>
      <SettingsScreen view={view} />
    </HostRouteBootstrapBoundary>
  );
}
