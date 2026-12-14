import {
  fileDisplayName,
  isUncPath,
  isWindowsDrivePath,
  stripSlashPrefixedWindowsDrive,
} from "@t3tools/shared/path";

export type PathPlatform = "darwin" | "linux" | "win32";

export interface PathNormalizationOptions {
  readonly platform: PathPlatform;
  /** Overrides platform default (`false` on win32/darwin, `true` on linux). */
  readonly caseSensitive?: boolean;
}

export interface NormalizedLocalPath {
  readonly family: "posix" | "windows-drive" | "windows-unc";
  /** Display-preserving normalized path (NFC, collapsed separators, resolved dot segments). */
  readonly displayPath: string;
  /** Canonical comparison key (lowercased when case-insensitive). */
  readonly key: string;
  /** Root prefix in comparison-key casing (`/` or `c:\` or `\\server\share\`). */
  readonly rootKey: string;
  readonly separator: "/" | "\\";
  readonly segments: ReadonlyArray<string>;
}

export type PathRelation =
  | { readonly kind: "exact"; readonly checkoutDepth: number }
  | { readonly kind: "descendant"; readonly checkoutDepth: number; readonly relativeDepth: number }
  | { readonly kind: "unrelated" };

const EXTENDED_WINDOWS_UNC_PREFIX = /^\\\\\?\\UNC\\/i;
const EXTENDED_WINDOWS_DRIVE_PREFIX = /^\\\\\?\\(?=[a-zA-Z]:[/\\])/;
const WINDOWS_UNC_FORWARD_PREFIX = /^\/\/[^/]+\/[^/]+(?:\/|$)/;

export function defaultCaseSensitiveForPlatform(platform: PathPlatform): boolean {
  return platform === "linux";
}

function resolveDotSegments(rawSegments: ReadonlyArray<string>): string[] {
  const resolved: string[] = [];
  for (const segment of rawSegments) {
    if (segment.length === 0 || segment === ".") continue;
    if (segment === "..") {
      resolved.pop();
      continue;
    }
    resolved.push(segment);
  }
  return resolved;
}

function normalizeWindowsPrefix(raw: string): string {
  if (EXTENDED_WINDOWS_UNC_PREFIX.test(raw)) {
    return `\\\\${raw.slice("\\\\?\\UNC\\".length)}`;
  }
  if (EXTENDED_WINDOWS_DRIVE_PREFIX.test(raw)) {
    return raw.slice("\\\\?\\".length);
  }
  return stripSlashPrefixedWindowsDrive(raw);
}

/**
 * Normalizes a local filesystem path according to platform conventions.
 * Returns `null` for empty, relative, or malformed root paths.
 */
export function normalizeLocalPath(
  value: string,
  options: PathNormalizationOptions,
): NormalizedLocalPath | null {
  const trimmed = value.trim().normalize("NFC");
  if (trimmed.length === 0) return null;

  const caseSensitive = options.caseSensitive ?? defaultCaseSensitiveForPlatform(options.platform);
  const windowsPrepared = options.platform === "win32" ? normalizeWindowsPrefix(trimmed) : trimmed;

  if (
    options.platform === "win32" &&
    (isUncPath(windowsPrepared) || WINDOWS_UNC_FORWARD_PREFIX.test(windowsPrepared))
  ) {
    const slashNormalized = windowsPrepared.replaceAll("/", "\\");
    const parts = slashNormalized.replace(/^\\+/, "").split(/\\+/).filter(Boolean);
    const server = parts[0];
    const share = parts[1];
    if (!server || !share) return null;
    const segments = resolveDotSegments(parts.slice(2));
    const displayRoot = `\\\\${server}\\${share}`;
    const displayPath =
      segments.length === 0 ? `${displayRoot}\\` : `${displayRoot}\\${segments.join("\\")}`;
    const rootKey = `${caseSensitive ? displayRoot : displayRoot.toLowerCase()}\\`;
    const joinedKey =
      segments.length === 0
        ? rootKey
        : `${rootKey}${(caseSensitive ? segments : segments.map((segment) => segment.toLowerCase())).join("\\")}`;
    return {
      family: "windows-unc",
      displayPath,
      key: joinedKey,
      rootKey,
      separator: "\\",
      segments,
    };
  }

  if (options.platform === "win32" && isWindowsDrivePath(windowsPrepared)) {
    // Bare `C:` is drive-relative on Windows, not an absolute checkout path.
    if (windowsPrepared.length < 3 || (windowsPrepared[2] !== "\\" && windowsPrepared[2] !== "/")) {
      return null;
    }
    const driveLetter = windowsPrepared[0]!.toUpperCase();
    const rest = windowsPrepared.slice(3);
    const segments = resolveDotSegments(rest.split(/[\\/]+/));
    const displayRoot = `${driveLetter}:\\`;
    const displayPath =
      segments.length === 0 ? displayRoot : `${displayRoot}${segments.join("\\")}`;
    const rootKey = caseSensitive ? displayRoot : displayRoot.toLowerCase();
    const key =
      segments.length === 0
        ? rootKey
        : `${rootKey}${(caseSensitive ? segments : segments.map((segment) => segment.toLowerCase())).join("\\")}`;
    return {
      family: "windows-drive",
      displayPath,
      key,
      rootKey,
      separator: "\\",
      segments,
    };
  }

  if (options.platform !== "win32" && trimmed.startsWith("/")) {
    const segments = resolveDotSegments(trimmed.slice(1).split(/\/+/));
    // Git resolves the system symlinks on macOS, while Loopy may have stored the shorter path.
    if (
      options.platform === "darwin" &&
      segments[0] === "private" &&
      (segments[1] === "tmp" || segments[1] === "var" || segments[1] === "etc")
    )
      segments.shift();
    const displayPath = segments.length === 0 ? "/" : `/${segments.join("/")}`;
    const key = caseSensitive ? displayPath : displayPath.toLowerCase();
    return {
      family: "posix",
      displayPath,
      key,
      rootKey: "/",
      separator: "/",
      segments,
    };
  }

  return null;
}

/**
 * Checks whether `folder` equals or lies strictly inside `checkout` at a path segment boundary.
 */
export function compareLocalPaths(
  folder: NormalizedLocalPath,
  checkout: NormalizedLocalPath,
): PathRelation {
  if (folder.family !== checkout.family || folder.rootKey !== checkout.rootKey) {
    return { kind: "unrelated" };
  }
  if (folder.key === checkout.key) {
    return { kind: "exact", checkoutDepth: checkout.segments.length };
  }
  if (checkout.segments.length === 0) {
    return folder.segments.length > 0
      ? { kind: "descendant", checkoutDepth: 0, relativeDepth: folder.segments.length }
      : { kind: "unrelated" };
  }
  const boundaryPrefix = `${checkout.key}${checkout.separator}`;
  if (!folder.key.startsWith(boundaryPrefix)) {
    return { kind: "unrelated" };
  }
  return {
    kind: "descendant",
    checkoutDepth: checkout.segments.length,
    relativeDepth: folder.segments.length - checkout.segments.length,
  };
}

/**
 * Returns the shortest trailing path suffix that distinguishes each path in `paths`.
 */
export function disambiguatePathLabels(
  paths: ReadonlyArray<{ readonly id: string; readonly normalized: NormalizedLocalPath }>,
): ReadonlyMap<string, string> {
  const result = new Map<string, string>();
  const remaining = new Map<string, NormalizedLocalPath>();
  for (const entry of paths) {
    remaining.set(entry.id, entry.normalized);
  }

  let depth = 1;
  while (remaining.size > 0) {
    const groups = new Map<string, string[]>();
    let anyCanExpand = false;
    for (const [id, normalized] of remaining) {
      const suffix =
        normalized.segments.length === 0
          ? normalized.displayPath
          : normalized.segments.slice(-depth).join(normalized.separator);
      const bucket = groups.get(suffix);
      if (bucket === undefined) groups.set(suffix, [id]);
      else bucket.push(id);
      if (normalized.segments.length > depth) anyCanExpand = true;
    }

    for (const [suffix, ids] of groups) {
      if (ids.length === 1 || !anyCanExpand) {
        for (const id of ids) {
          const normalized = remaining.get(id)!;
          result.set(id, ids.length === 1 ? suffix : normalized.displayPath);
          remaining.delete(id);
        }
      }
    }
    depth += 1;
  }

  return result;
}

export function localPathDisplayBasename(path: string): string {
  return fileDisplayName(path);
}
