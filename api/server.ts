import express from "express";
import { parseCourses } from "../src/parser.ts";
import { fetchSchedule } from "../src/scraper.ts";
import type { Course } from "../src/types.ts";
import { toErrorMessage } from "../src/utils.ts";
import { getCached, setCached } from "./cache.ts";
import { getTerms, isValidTermId } from "./terms.ts";

/** SEAS department codes supported by the GWU schedule scraper. */
export const DEPARTMENTS = ["BME", "CE", "CSCI", "ECE", "EMSE", "MAE"] as const;
const DEFAULT_CAMPUS = "1";
const rawPort = Number.parseInt(process.env.PORT ?? "", 10);
const PORT = Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535 ? rawPort : 3000;
if (process.env.PORT !== undefined && PORT === 3000 && process.env.PORT !== "3000") {
  console.warn(
    `[config] Invalid PORT="${process.env.PORT}" — must be 1–65535, falling back to 3000`,
  );
}

/** The shape returned by `/terms/:termId/sections`. */
export interface ApiSection {
  crn: number;
  department: string;
  courseID: number | string;
  section: string;
  name: string;
  credit: string;
  instructors: string[];
  schedule: { location: string; day: string; startTime: string; endTime: string }[];
  startDate: string;
  endDate: string;
}

export function toApiSection(course: Course): ApiSection {
  // Destructure `instructor` out so it is not leaked into the API response alongside `instructors`
  const { instructor, schedule, ...rest } = course;
  return {
    ...rest,
    instructors: instructor ? [instructor] : [],
    schedule: schedule.map((s) => ({
      location: s.location,
      day: s.day,
      startTime: s.startTime ?? "",
      endTime: s.endTime ?? "",
    })),
  };
}

async function fetchDept(termId: string, dept: string): Promise<ApiSection[]> {
  const cacheKey = `${termId}-${dept}`;
  const cached = getCached<ApiSection[]>(cacheKey);
  if (cached) {
    console.log(`[cache hit] ${cacheKey}`);
    return cached;
  }
  console.log(`[scraping] term=${termId} dept=${dept}`);
  const html = await fetchSchedule(termId, dept, DEFAULT_CAMPUS);
  const courses = parseCourses(html);
  const sections = courses.map(toApiSection);
  setCached(cacheKey, sections);
  return sections;
}

const app = express();

// CORS for all origins (personal/dev API)
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  if (req.method === "OPTIONS") {
    res.sendStatus(204);
    return;
  }
  next();
});

// GET /terms
app.get("/terms", (_req, res) => {
  res.json({ terms: getTerms() });
});

// GET /departments
app.get("/departments", (_req, res) => {
  res.json({ departments: DEPARTMENTS });
});

// GET /terms/:termId/sections[?dept=CSCI]
app.get("/terms/:termId/sections", async (req, res) => {
  const { termId } = req.params;
  const rawDept = req.query.dept;

  if (!isValidTermId(termId)) {
    res.status(400).json({
      error:
        `Invalid termId: ${termId}. Expected a published term YYYYSS ` +
        `(e.g. 202601) from the previous year through two years ahead.`,
    });
    return;
  }

  // Repeated `?dept=` values are an array. Calling toUpperCase on that throws
  // and the error handler would report it as a GWU failure.
  if (rawDept !== undefined && typeof rawDept !== "string") {
    res.status(400).json({
      error: `Invalid dept: expected a single department code. Supported: ${DEPARTMENTS.join(", ")}`,
    });
    return;
  }

  const dept = rawDept?.toUpperCase();

  if (dept && !(DEPARTMENTS as readonly string[]).includes(dept)) {
    res
      .status(400)
      .json({ error: `Unknown department: ${dept}. Supported: ${DEPARTMENTS.join(", ")}` });
    return;
  }

  if (dept) {
    const sections = await fetchDept(termId, dept);
    res.json({ sections });
    return;
  }

  // Fetch all departments in parallel and dedupe by CRN. A total failure is
  // the same 502 as one department; a partial failure still returns sections.
  const results = await Promise.allSettled(DEPARTMENTS.map((d) => fetchDept(termId, d)));
  const errors: { dept: string; message: string }[] = [];
  const combined: ApiSection[] = [];
  results.forEach((result, i) => {
    if (result.status === "rejected") {
      const message = toErrorMessage(result.reason);
      console.error(`[error] dept=${DEPARTMENTS[i]} term=${termId}: ${message}`);
      errors.push({ dept: DEPARTMENTS[i], message });
      return;
    }
    combined.push(...result.value);
  });

  if (errors.length === DEPARTMENTS.length) {
    res.status(502).json({ error: `Failed to fetch from GWU: ${errors[0].message}` });
    return;
  }

  const seen = new Set<number>();
  const sections = combined.filter((s) => {
    if (seen.has(s.crn)) return false;
    seen.add(s.crn);
    return true;
  });
  res.json(errors.length > 0 ? { sections, errors } : { sections });
});

// Catch-all: unknown routes return JSON 404 instead of Express's default HTML response
app.use((req, res) => {
  console.log(`[404] ${req.method} ${req.path}`);
  res.status(404).json({ error: "Not found" });
});

// Express v5 automatically forwards rejected async promises to this error handler
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const msg = toErrorMessage(err);
  console.error(`[error] ${msg}`);
  res.status(502).json({ error: `Failed to fetch from GWU: ${msg}` });
});

// Only start the server when this file is the entry point, not when imported by tests.
// import.meta.filename is available in Node.js 21.2+ (engines require >=22)
if (import.meta.filename === process.argv[1]) {
  app.listen(PORT, () => {
    console.log(`gwu-schedule-api listening on http://localhost:${PORT}`);
    console.log(`Endpoints:`);
    console.log(`  GET /terms`);
    console.log(`  GET /departments`);
    console.log(`  GET /terms/:termId/sections`);
    console.log(`  GET /terms/:termId/sections?dept=CSCI`);
  });
}

export { app };
