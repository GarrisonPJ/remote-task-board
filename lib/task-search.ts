/**
 * Title search shared by the DB-backed lookup (services) and the eval fixture, so both match and rank the same way.
 * Pure: no Prisma, safe to import from lib/ and evals/.
 */

/** Splits a free-text query into at most 5 LIKE-safe search terms (wildcard characters removed). */
export function searchTerms(query: string): string[] {
  return query
    .replace(/[%_\\]/g, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 5);
}

/** How many of the terms the title contains (case-insensitive). */
export function termMatches(title: string, terms: string[]): number {
  const lower = title.toLowerCase();
  return terms.filter((t) => lower.includes(t.toLowerCase())).length;
}

/** Items matching at least one term, most terms first; ties keep their input order. At most `limit`. */
export function rankByTitleMatch<T extends { title: string }>(items: T[], terms: string[], limit: number): T[] {
  return items
    .map((item) => ({ item, score: termMatches(item.title, terms) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((r) => r.item);
}
