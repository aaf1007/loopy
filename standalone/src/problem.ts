/** Only these messages are safe to return through the desktop bridge. */
export class Problem extends Error {}
export class Offline extends Problem {
  constructor() {
    super("T3 is unreachable. Check that the host is running and the MCP URL is correct.");
  }
}
export class SignInRequired extends Problem {
  constructor() {
    super("T3 access expired or was revoked. Connect again to pick up your threads.");
  }
}
export function reason(error: unknown): string {
  return error instanceof Problem ? error.message : "Something went wrong. Please try again.";
}
