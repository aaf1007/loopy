import * as Schema from "effect/Schema";
import { IsoDateTime } from "./baseSchemas.ts";
import { CheckoutRun } from "./checkout.ts";

// Match literal text in a tracked file. Never interpret a path as a Git revision or pathspec.
export const ProjectCheck = Schema.Struct({
  path: Schema.String.check(
    Schema.isMaxLength(384),
    Schema.makeFilter(
      (path: string) =>
        path
          .split("/")
          .every(
            (name) =>
              !name.startsWith(".") &&
              name === name.trim() &&
              /^[\p{L}\p{N}_@+()[\]. -]+$/u.test(name),
          ),
      { expected: "a project-relative file path" },
    ),
  ),
  expectation: Schema.Literals(["contains", "excludes"]),
  text: Schema.String.check(Schema.isMaxLength(240), Schema.isPattern(/\S/)),
});
export type ProjectCheck = typeof ProjectCheck.Type;

export const ProjectObservation = Schema.Struct({
  revision: CheckoutRun.fields.revision,
  passed: Schema.Boolean,
  checkedAt: IsoDateTime,
});
export type ProjectObservation = typeof ProjectObservation.Type;
