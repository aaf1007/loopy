import { mascotLayers, type Mascot } from "@t3tools/client-runtime/bot-mascots";

export function PixelMascot({
  avatar,
  size,
  label,
}: {
  avatar: Mascot;
  size: number;
  label?: string | undefined;
}) {
  return (
    <svg
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={!label}
      className="inline-block shrink-0 fill-white"
      viewBox="0 0 16 16"
      width={size}
      height={size}
      shapeRendering="crispEdges"
    >
      {mascotLayers(avatar).map((layer) => (
        <path key={layer.d} {...layer} />
      ))}
    </svg>
  );
}
