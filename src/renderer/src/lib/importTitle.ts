/** The title to offer for a file being imported. */
export function titleFor(
  file: { filename: string },
  suggested: string,
  /** What the AI wrote, if anything. */
  ai: { filename: string; title: string } | null,
  /** The quiz being extended or written afresh. */
  base: { title: string } | null
): string {
  // A suggestion made from the file name tidies away hyphens and underscores, so it would not
  // match the quiz the questions were written for.
  return ai && ai.filename === file.filename ? (base?.title ?? ai.title) : suggested
}

/** The quiz a title belongs to; the quiz being worked on first, if several share it. */
export function quizTitled<T extends { quizId: number; title: string }>(quizzes: readonly T[], title: string, preferId: number | null): T | null {
  const t = title.trim().toLowerCase()
  const same = quizzes.filter((q) => q.title.toLowerCase() === t)
  return same.find((q) => q.quizId === preferId) ?? same[0] ?? null
}
