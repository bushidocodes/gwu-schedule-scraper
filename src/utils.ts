/**
 * Safely extracts a human-readable message from an unknown thrown value.
 *
 * TypeScript catch clauses type `err` as `unknown`, so casting directly to
 * `Error` is unsafe — anything can be thrown.  This helper returns
 * `err.message` when `err` is an `Error` instance and `String(err)` otherwise.
 */
export function toErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Returns true when `id` is a GWU term this process will fetch: four digits
 * followed by `01` (Spring), `02` (Summer), or `03` (Fall), and a year in the
 * window published by `getTerms()` (previous calendar year through two years
 * ahead).  E.g. `"202601"`.
 *
 * Ids outside that window are rejected so the unauthenticated sections route
 * cannot fan out requests to my.gwu.edu for arbitrary terms.
 *
 * Kept in `src/` so it can be used by both the CLI (`src/index.ts`) and the
 * API server (`api/terms.ts`) without creating a circular package dependency.
 */
export function isValidTermId(id: string): boolean {
  if (!/^\d{4}(?:01|02|03)$/.test(id)) return false;
  const year = Number(id.slice(0, 4));
  const currentYear = new Date().getFullYear();
  // Keep in sync with the year loop in api/terms.ts getTerms().
  return year >= currentYear - 1 && year <= currentYear + 2;
}
