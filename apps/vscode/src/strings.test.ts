import { afterEach, expect, it } from "vite-plus/test";
import { setLanguage, statusLabel, t } from "./strings";
import { discoveryStatus } from "./connection/status";

afterEach(() => {
  setLanguage("en");
});

it("uses Spanish for regional locales, including host guidance and action labels", () => {
  expect(setLanguage("es-MX")).toBe("es");
  expect(t("Send message")).toBe("Enviar mensaje");
  expect(statusLabel("waiting-approval")).toBe("esperando aprobación");
  expect(discoveryStatus({ _tag: "NotRunning" })).toMatchObject({
    phase: "no-server",
    detail: expect.stringContaining("Abre Loopy"),
  });
});

it("leaves file names and literal substitution characters alone", () => {
  setLanguage("es");
  expect(t("Review changes to {0}, {1} additions, {2} deletions", "file-$&-{1}.ts", 3, 2)).toBe(
    "Revisar cambios en file-$&-{1}.ts, 3 adiciones, 2 eliminaciones",
  );
});

it("uses English for unsupported languages and rejects HTML in locale strings", () => {
  for (const input of ["fr", 'es" onclick="oops', "estonian"]) {
    expect(setLanguage(input)).toBe("en");
    expect(t("Send message")).toBe("Send message");
    expect(statusLabel("waiting-input")).toBe("waiting input");
  }
});
