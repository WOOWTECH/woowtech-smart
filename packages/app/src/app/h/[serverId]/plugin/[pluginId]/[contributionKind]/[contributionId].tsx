import { useLocalSearchParams } from "expo-router";
import { PluginSurfaceScreen } from "@/plugins";
import { pluginClientCodeAllowed } from "@/plugins/woowtech-ios-plugin-policy";
import { IosPluginPageRedirect } from "@/plugins/woowtech-ios-plugin-redirect";

export default function PluginSurfaceRoute() {
  const { serverId } = useLocalSearchParams<{ serverId?: string }>();
  // woowtech smart (CF-1): the iOS app has no plugin surfaces.
  if (!pluginClientCodeAllowed) return <IosPluginPageRedirect serverId={serverId} />;
  return <PluginSurfaceScreen />;
}
