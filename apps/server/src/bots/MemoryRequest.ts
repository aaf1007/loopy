import type { ProviderAdapterV2TurnMessage } from "@t3tools/provider-core/server/ProviderAdapter";

export function sensitiveSuggestion(text: string) {
  return /\b(?:passwords?|passphrases?|passcodes?|tokens?|secrets?|credentials?|bearer|otp|pin|api[ _-]?key|private[ _-]?key|recovery[ _-]?(?:code|phrase)|cvv|social security number)\b|(?:\d[ -]?){8}|[a-z0-9_+/-]{28,}|(?:^|\s)(?:sk-|gh[pousr]_|xox[baprs]-)/iu.test(
    text,
  );
}

export function userMemoryRequest(message: ProviderAdapterV2TurnMessage) {
  if (
    message.createdBy !== "user" ||
    (message.creationSource !== "web" && message.creationSource !== "mobile") ||
    message.scheduledTaskId ||
    message.senderThreadId ||
    message.attachments.length
  )
    return;
  const text = message.text.trim();
  if (
    text.length > 600 ||
    /[\n\r@`<>?]|https?:|[.!]\s+\S/iu.test(text) ||
    sensitiveSuggestion(text)
  )
    return;
  const fact =
    /^(?:please\s+)?remember(?:\s+that|:)\s+(.+)$/iu.exec(text)?.[1] ??
    (/^I (?:always )?prefer\s+/iu.test(text) ? text : undefined);
  if (
    !fact ||
    fact.length < 8 ||
    /^(?:to|this(?! (?:project|team|app|repo)\b)|that|me|it)\b|\b(?:today|tomorrow|right now|this time|for now|just once|remind me)\b/iu.test(
      fact,
    )
  )
    return;
  return fact;
}
