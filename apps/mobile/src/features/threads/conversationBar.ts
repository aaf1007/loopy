import { Platform } from "react-native";

import { useDeviceType } from "../../native/native-layout-metrics";

const NAME_OVERHANG = 26;

/**
 * How far a thread's name hangs below the iPhone's top bar. 0 where the bar keeps the name beside
 * Back: iPad, the Duo and Android.
 */
export function useConversationBarOverhang(projectChat = false): number {
  const deviceType = useDeviceType();
  if (Platform.OS !== "ios" || deviceType !== "phone") return 0;
  return projectChat ? 44 : NAME_OVERHANG;
}
