import type { Course, Schedule } from "./types.ts";

/**
 * Splits a GWU subject cell (e.g. `"CSCI 1011"`) into `[department, courseID]`.
 * Logs an error and returns `NaN` as the course ID when the number is absent.
 */
export const normalizeSubject = (input: string): [string, number | string] => {
  const parts = input.trim().split(/\s+/);
  const token = parts[1];
  if (token === undefined || token === "") {
    console.error(`normalizeSubject: could not parse course ID from "${input}"`);
    return [parts[0]?.trim() ?? "", Number.NaN];
  }
  // parseInt("1011W") returns 1011 and drops the writing-course suffix.
  if (!/^\d+$/.test(token)) return [parts[0].trim(), token];
  return [parts[0].trim(), Number.parseInt(token, 10)];
};

const collapseWhitespace = (value: string): string => value.replace(/\s+/g, " ").trim();

/**
 * Splits one AND-block into meetings. The printer puts the day and the clock
 * time on separate lines ("F" then "10:40AM - 11:30AM"); that is still one
 * meeting. A later line that itself starts with a day code is another meeting.
 */
const splitDayMeetings = (part: string): string[] => {
  const pieces = part
    .split(/\n(?=[MTWRFSU]+(?![A-Za-z]))/)
    .map(collapseWhitespace)
    .filter((piece) => piece.length > 0);
  return pieces.length > 0 ? pieces : [""];
};

const splitLocationMeetings = (part: string): string[] => {
  const pieces = part
    .split(/\n/)
    .map((piece) => piece.trim())
    .filter((piece) => piece.length > 0);
  return pieces.length > 0 ? pieces : [""];
};

const pairMeetings = (dayPart: string, locPart: string): Array<[string, string]> => {
  const days = splitDayMeetings(dayPart);
  const locs = splitLocationMeetings(locPart);
  if (locs.length === 1) return days.map((day) => [day, locs[0] ?? ""]);
  const count = Math.max(days.length, locs.length);
  const pairs: Array<[string, string]> = [];
  for (let i = 0; i < count; i++) pairs.push([days[i] ?? "", locs[i] ?? ""]);
  return pairs;
};

/**
 * Parses the raw day-time and location strings from the GWU schedule HTML
 * into an array of `Schedule` entries — one per meeting day.
 *
 * Multiple schedule blocks are separated by the literal string `"AND"`.
 * A line break between two meetings (with no `"AND"`) is a separator too.
 * Duplicate `(daytime, location)` pairs are silently de-duplicated via `Set`
 * to avoid emitting redundant entries when the upstream HTML repeats a block.
 */
export const parseDayTimes = (dayTimesRaw: string, locationsRaw: string): Schedule[] => {
  // Fast path: both cells empty means no scheduled time (async/TBA section)
  if (!dayTimesRaw.trim() && !locationsRaw.trim()) return [];

  // A course listing may show multiple schedule entries separated by AND
  const dayTimes = dayTimesRaw.split("AND");
  const locations = locationsRaw.split("AND");

  if (dayTimes.length !== locations.length) {
    console.error("daytimes and locations did not have same number of tokens");
  }

  const joinedValues: string[] = [];
  const blocks = Math.max(dayTimes.length, locations.length);
  for (let i = 0; i < blocks; i++) {
    for (const [daytime, location] of pairMeetings(dayTimes[i] ?? "", locations[i] ?? "")) {
      joinedValues.push(`${daytime}\x00${location}`);
    }
  }

  const results: Schedule[] = [];

  for (const str of new Set(joinedValues)) {
    const [daytime, location] = str.split("\x00");

    // The day run must end on a non-letter so "TBA"/"TBD" are not Tuesday.
    // S and U are Saturday and Sunday.
    const days = (daytime ?? "").match(/^[MTWRFSU]+(?![A-Za-z])/);
    const dayChars = ((days && days[0]) || "").split("");

    const time = (daytime ?? "").match(/\d\d:\d\d(?:AM|PM)/g);
    const startTime = (time && time[0]) || null;
    const endTime = (time && time[1]) || null;

    for (const day of dayChars) {
      results.push({ location: location ?? "", day, startTime, endTime });
    }
  }

  return results;
};

/**
 * Splits a `"MM/DD/YY-MM/DD/YY"` date-range cell into `[startDate, endDate]`.
 * Logs an error and returns `["<input>", ""]` when the hyphen separator is absent.
 */
export const parseFromTo = (input: string): [string, string] => {
  const parts = input.split("-").map((token) => token.trim());
  if (parts.length < 2 || !parts[1]) {
    console.error(`parseFromTo: unexpected format "${input}"`);
    return [parts[0] ?? "", ""];
  }
  return [parts[0], parts[1]];
};

/** The handful of HTML entities GWU's schedule printer actually emits. */
const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  copy: "©",
};

/** Decodes named (`&amp;`) and numeric (`&#39;`, `&#x27;`) HTML entities. */
const decodeEntities = (input: string): string =>
  input.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity: string) => {
    if (entity[0] === "#") {
      const codePoint =
        entity[1] === "x" || entity[1] === "X"
          ? Number.parseInt(entity.slice(2), 16)
          : Number.parseInt(entity.slice(1), 10);
      // fromCodePoint throws RangeError above U+10FFFF and would drop the page.
      if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff) return match;
      return String.fromCodePoint(codePoint);
    }
    return NAMED_ENTITIES[entity] ?? match;
  });

/**
 * Removes HTML tags from a fragment by scanning character-by-character: every
 * run from a `<` to the next `>` (or end of input) is dropped. A single-pass
 * regex like `/<[^>]*>/g` would leave an unterminated `<tag` (no closing `>`)
 * intact, so the scan is used instead — it is more robust and concatenates the
 * remaining text exactly as cheerio's `.text()` did.
 */
const stripTags = (html: string): string => {
  let text = "";
  let inTag = false;
  for (const char of html) {
    if (char === "<") inTag = true;
    else if (char === ">") inTag = false;
    else if (!inTag) text += char;
  }
  return text;
};

/**
 * Extracts the visible text of a table cell, mirroring the behaviour the parser
 * previously relied on from cheerio's `.text()`: nested tags (e.g. `<span>`,
 * `<a>`) are stripped and HTML entities are decoded. A `<br>` becomes a newline
 * first so adjacent names or meetings are not glued together. Whitespace is
 * preserved; callers trim where needed.
 */
const cellText = (innerHtml: string): string =>
  decodeEntities(stripTags(innerHtml.replace(/<br\b[^>]*>/gi, "\n")));

/** Status cells often include indentation, newlines, or a trailing `&nbsp;`. */
const normalizeStatus = (value: string): string => value.replace(/\u00A0/g, " ").trim();

const instructorText = (value: string): string =>
  value
    .split(/\n/)
    .map((part) => part.replace(/\u00A0/g, " ").trim())
    .filter((part) => part.length > 0)
    .join("; ");

/** Index of the matching `</table>`, ignoring tables nested inside this one. */
const tableContentEnd = (html: string, contentStart: number): number => {
  const re = /<table\b|<\/table>/gi;
  re.lastIndex = contentStart;
  let depth = 1;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    depth += match[0].toLowerCase().startsWith("</") ? -1 : 1;
    if (depth === 0) return match.index;
  }
  return html.length;
};

/** Inner HTML of each `<tr>` that belongs to this table, not to a nested one. */
const directRowInners = (segment: string): string[] => {
  const rows: string[] = [];
  const re = /<table\b[^>]*>|<\/table>|<tr\b[^>]*>|<\/tr>/gi;
  let depth = 0;
  let rowStart = -1;
  let match: RegExpExecArray | null;
  while ((match = re.exec(segment))) {
    const tag = match[0].toLowerCase();
    if (tag.startsWith("<table")) {
      depth++;
    } else if (tag.startsWith("</table")) {
      depth--;
    } else if (tag.startsWith("<tr") && depth === 0) {
      rowStart = match.index + match[0].length;
    } else if (tag.startsWith("</tr") && depth === 0 && rowStart >= 0) {
      rows.push(segment.slice(rowStart, match.index));
      rowStart = -1;
    }
  }
  return rows;
};

/**
 * Parses the full HTML response from the GWU schedule printer into an array
 * of `Course` objects. A row whose status is `OPEN` or `CLOSED` is a section.
 * Later rows in the same table (linked labs, for example) are sections too.
 *
 * Course tables are nested inside layout tables. Each table is visited, and
 * only its own rows are read, so a layout row that wraps another table is not
 * parsed again as a copy of the inner section. A CRN the printer repeats
 * (cross-listed sections are copied into the partner table) is emitted once.
 */
export const parseCourses = (html: string): Course[] => {
  const courses: Course[] = [];
  const seenCrns = new Set<number>();
  const tableOpen = /<table\b[^>]*>/gi;
  const cellMatch = /<td\b[^>]*>([\s\S]*?)<\/td>/gi;

  for (let table = tableOpen.exec(html); table !== null; table = tableOpen.exec(html)) {
    const contentStart = table.index + table[0].length;
    const segment = html.slice(contentStart, tableContentEnd(html, contentStart));

    for (const rowHtml of directRowInners(segment)) {
      // A row that contains a nested table is layout, not a section. Reading
      // its cells would stop at the first inner `</td>` and copy that section.
      if (/<table\b/i.test(rowHtml)) continue;

      const cells = [...rowHtml.matchAll(cellMatch)].map((cell) => cellText(cell[1]));
      const status = normalizeStatus(cells[0] ?? "");
      if (status !== "OPEN" && status !== "CLOSED") continue;

      const crn = Number.parseInt(cells[1] ?? "", 10);
      if (Number.isInteger(crn)) {
        if (seenCrns.has(crn)) continue;
        seenCrns.add(crn);
      }
      const [department, courseID] = normalizeSubject(cells[2] ?? "");
      const section = (cells[3] ?? "").trim();
      const name = (cells[4] ?? "").trim();
      const credit = (cells[5] ?? "").trim();
      const instructor = instructorText(cells[6] ?? "");
      const schedule = parseDayTimes(cells[8] ?? "", cells[7] ?? "");
      const [startDate, endDate] = parseFromTo(cells[9] ?? "");

      courses.push({
        crn,
        department,
        courseID,
        section,
        name,
        credit,
        instructor,
        schedule,
        startDate,
        endDate,
      });
    }
  }

  return courses;
};
