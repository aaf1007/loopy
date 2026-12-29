import { Host } from "@expo/ui/jetpack-compose";
import { type ComponentProps } from "react";
import { createNativeThemeColors } from "../../lib/nativeTheme";
import { useControlTheme } from "./useControlTheme";

export function NativeThemeHost({
  buttonOutline = false,
  ...props
}: Omit<ComponentProps<typeof Host>, "colorScheme" | "seedColor" | "colorOverrides"> & {
  readonly buttonOutline?: boolean;
}) {
  const { colors, colorScheme, systemColorsActive } = useControlTheme();
  const colorOverrides = systemColorsActive
    ? undefined
    : createNativeThemeColors(colors, { buttonOutline });
  return <Host {...props} colorScheme={colorScheme} colorOverrides={colorOverrides} />;
}
