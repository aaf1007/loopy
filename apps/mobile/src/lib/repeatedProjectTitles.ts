export function repeatedProjectTitles(projects: readonly { readonly title: string }[]) {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const { title } of projects) {
    if (seen.has(title)) repeated.add(title);
    seen.add(title);
  }
  return repeated;
}
