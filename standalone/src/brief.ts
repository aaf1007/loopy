import { z } from "zod";
import { Problem } from "./problem.ts";

const tooLarge = "Keep the file to 12,000 characters or fewer.";
const filename = z
  .string()
  .max(255)
  .refine(
    (name) => !/[\\/\p{Cc}]/u.test(name) && /\.(txt|md|csv)$/i.test(name),
    "Choose a .txt, .md or .csv file with a valid name.",
  );

export const Brief = z.object({
  name: filename,
  text: z
    .string()
    .max(12_000, tooLarge)
    .refine((text) => !!text.trim(), "The file is empty.")
    .refine((text) => !/\p{Cc}/u.test(text.replace(/[\r\n\t]/g, "")), "Choose a plain text file."),
});
export type Brief = z.infer<typeof Brief>;

export async function readBrief(file: File): Promise<Brief> {
  if (file.size > 48_003) throw new Problem(tooLarge);
  const name = filename.safeParse(file.name);
  if (!name.success) throw new Problem("Choose a .txt, .md or .csv file with a valid name.");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    throw new Problem("Choose a valid UTF-8 text file.");
  }
  const result = Brief.safeParse({ name: name.data, text });
  if (!result.success) throw new Problem(result.error.issues[0]!.message);
  return result.data;
}
