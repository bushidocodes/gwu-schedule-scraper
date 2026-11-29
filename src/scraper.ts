export const FETCH_TIMEOUT_MS = 15_000;

/**
 * Class on the printer's column-header table. It is present even when the
 * subject has no sections ("No classes found"), and absent from login walls,
 * block pages, and maintenance HTML.
 */
const SCHEDULE_PAGE_MARKER = "courseListingHeader";

export async function fetchSchedule(
  term: string,
  subject: string,
  campus: string,
  timeoutMs: number = FETCH_TIMEOUT_MS,
): Promise<string> {
  const url =
    `https://my.gwu.edu/mod/pws/print.cfm` +
    `?campId=${encodeURIComponent(campus)}` +
    `&termId=${encodeURIComponent(term)}` +
    `&subjId=${encodeURIComponent(subject)}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} from ${url}`);
  }

  const html = await response.text();
  if (!html.includes(SCHEDULE_PAGE_MARKER)) {
    throw new Error(`Response from ${url} is not a schedule printer page`);
  }
  return html;
}
