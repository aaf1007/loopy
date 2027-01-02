import type { Avatar as AvatarFace } from "../domain.ts";

const colors: Record<AvatarFace, string> = {
  Sunny: "#8c85f1",
  Bolt: "#fc8a37",
  Scout: "#399bf6",
  Clover: "#26bc88",
  Pip: "#bb77fa",
  Echo: "#12b9da",
  Comet: "#f55d69",
  Nova: "#f5b72c",
};

const paths: Record<AvatarFace, string> = {
  Sunny: "M2 2h3v1h1v1h4V3h1V2h3v1h1v4h-1v1h1v5h-2v1h-2v1H5v-1H3v-1H1V8h1V7H1V3h1Z",
  Bolt: "M5 3h6v1h2v1h1v2h2v4h-2v2h-2v1h-1v1H5v-1H4v-1h-2v-2H0V7h2V5h1V4h2Z",
  Scout: "M2 1h1v1h2v1h1v1h4V3h1V2h2V1h1v13h-2v1H4v-1H2Z",
  Clover: "M7 5V2h2V1h4v2h-3v1H9v1h3v1h2v2h1v5h-2v1h-2v1H5v-1H3v-1H1V8h1V6h2V5Z",
  Pip: "M4 3h8v1h2v2h1v2h1v4h-2v1h-2v1H9v1H6v-1H4v-1H2v-1H0V8h1V6h1V4h2Z",
  Echo: "M7 5V2H6V0h4v2H9v3h3v1h2v2h1v6h-2v1H3v-1H1V8h1V6h2V5Z",
  Comet: "M1 2h3v1h2v2h4V3h2V2h3v4h-1v2h1v5h-2v1H3v-1H1V8h1V6H1Z",
  Nova: "M7 1h2v2h2v2h5v3h-2v2h-2v2h1v3h-3v-1H6v1H3v-3h1v-2H2V8H0V5h5V3h2Z",
};

export function Avatar({ face, size = 32 }: { face: AvatarFace; size?: number }) {
  const eyePath =
    face === "Clover" || face === "Echo" ? "M4 8h2v4H4zm6 0h2v4h-2z" : "M4 7h2v4H4zm6 0h2v4h-2z";
  const highlight =
    face === "Sunny"
      ? "M6 11h4v1h1v1H5v-1h1ZM7 11h2v1H7Z"
      : face === "Bolt"
        ? "M8 1h3L9 4h2L7 7l1-3H6Z"
        : face === "Pip"
          ? "M2 9V7h1V6h1V5h8v1h1v1h1v2"
          : undefined;

  return (
    <svg className="bot-avatar" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      <path d={paths[face]} fill={colors[face]} />
      <path d={eyePath} fill="currentColor" />
      {highlight && (
        <path
          d={highlight}
          fill={face === "Pip" ? "none" : "currentColor"}
          stroke={face === "Pip" ? "white" : undefined}
          strokeWidth={face === "Pip" ? 0.7 : undefined}
          opacity={0.56}
        />
      )}
    </svg>
  );
}
