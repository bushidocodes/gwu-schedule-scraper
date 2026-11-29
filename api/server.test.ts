import fs from "fs";
import { createServer } from "http";
import type { AddressInfo } from "net";
import path from "path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Course } from "../src/types.ts";
import { app, toApiSection } from "./server.ts";

/** Column-header class on the real printer page, including when no classes are listed. */
const PRINTER_HEADER = `<table class="courseListingHeader"><tr><td>STATUS</td><td>CRN</td></tr></table>`;
const LOGIN_WALL = "<html><head><title>Sign in</title></head><body>Please log in</body></html>";
const DEPT_CRNS: Record<string, number> = {
  BME: 10001,
  CE: 10002,
  CSCI: 10003,
  ECE: 10004,
  EMSE: 10005,
  MAE: 10006,
};
const CACHE_DIR = path.join(import.meta.dirname, "..", "cache");

function coursePage(dept: string, crn: number): string {
  return (
    PRINTER_HEADER +
    `<table><tr>` +
    `<td>OPEN</td><td>${crn}</td><td>${dept} 1011</td><td>10</td>` +
    `<td>Intro</td><td>3.00</td><td>Vidrine, C</td>` +
    `<td>REMOTE INSTR</td><td>T 06:10PM-08:40PM</td><td>01/11/21-04/26/21</td>` +
    `</tr></table>`
  );
}

function clearSectionsCache(): void {
  if (!fs.existsSync(CACHE_DIR)) return;
  for (const name of fs.readdirSync(CACHE_DIR)) {
    if (name.startsWith("202601-") && name.endsWith(".json")) {
      fs.unlinkSync(path.join(CACHE_DIR, name));
    }
  }
}

/** Stub GWU fetches while leaving the test server's own HTTP client alone. */
function stubUpstream(impl: (url: string, init?: RequestInit) => Promise<unknown>): void {
  const realFetch = globalThis.fetch.bind(globalThis);
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith(baseUrl)) return realFetch(input, init);
    return impl(url, init);
  });
}

// Spin up a real HTTP server on a random port for route integration tests
let baseUrl: string;
let server: ReturnType<typeof createServer>;

beforeAll(async () => {
  server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = (server.address() as AddressInfo).port;
  baseUrl = `http://localhost:${port}`;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  clearSectionsCache();
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((err) => (err ? reject(err) : resolve())),
  );
});

const baseCourse: Course = {
  crn: 12906,
  department: "CSCI",
  courseID: 1011,
  section: "10",
  name: "Introduction to Programming with Java",
  credit: "3.00",
  instructor: "Vidrine, C",
  schedule: [{ location: "REMOTE INSTR", day: "T", startTime: "06:10PM", endTime: "08:40PM" }],
  startDate: "01/11/21",
  endDate: "04/26/21",
};

describe("GET /terms", () => {
  it("returns a JSON terms array", async () => {
    const res = await fetch(`${baseUrl}/terms`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { terms: { id: string; label: string }[] };
    expect(Array.isArray(body.terms)).toBe(true);
    expect(body.terms.length).toBeGreaterThan(0);
  });

  it("includes a term id matching the current year", async () => {
    const res = await fetch(`${baseUrl}/terms`);
    const body = (await res.json()) as { terms: { id: string }[] };
    const currentYear = new Date().getFullYear().toString();
    expect(body.terms.some((t) => t.id.startsWith(currentYear))).toBe(true);
  });
});

describe("unknown routes", () => {
  it("returns JSON 404 for unknown GET paths", async () => {
    const res = await fetch(`${baseUrl}/nonexistent`);
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("Not found");
  });

  it("returns JSON 404 content-type header", async () => {
    const res = await fetch(`${baseUrl}/also-unknown`);
    expect(res.headers.get("content-type")).toMatch(/application\/json/);
  });
});

describe("GET /terms/:termId/sections validation", () => {
  it("returns 400 with JSON error for bad termId format", async () => {
    const res = await fetch(`${baseUrl}/terms/bad/sections`);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/invalid termid/i);
  });

  it("returns 400 with JSON error for unknown dept", async () => {
    const res = await fetch(`${baseUrl}/terms/202601/sections?dept=ZZZZ`);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/unknown department/i);
  });

  it("returns 400 for a term id outside the published window and does not fetch upstream", async () => {
    const upstream = vi.fn(async () => {
      throw new Error("upstream should not be called");
    });
    stubUpstream(upstream);

    const currentYear = new Date().getFullYear();
    for (const termId of ["000001", "999903", `${currentYear + 3}01`]) {
      const res = await fetch(`${baseUrl}/terms/${termId}/sections`);
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string };
      expect(body.error).toMatch(/invalid termid/i);
    }
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe("GET /departments", () => {
  it("returns a JSON array of department codes", async () => {
    const res = await fetch(`${baseUrl}/departments`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { departments: string[] };
    expect(Array.isArray(body.departments)).toBe(true);
    expect(body.departments.length).toBeGreaterThan(0);
  });

  it("includes expected SEAS department codes", async () => {
    const res = await fetch(`${baseUrl}/departments`);
    const body = (await res.json()) as { departments: string[] };
    for (const dept of ["CSCI", "ECE", "BME", "MAE"]) {
      expect(body.departments).toContain(dept);
    }
  });
});

describe("toApiSection", () => {
  it("does not leak the instructor field into the API output", () => {
    const section = toApiSection(baseCourse);
    expect(section).not.toHaveProperty("instructor");
  });

  it("wraps instructor into instructors array", () => {
    const section = toApiSection(baseCourse);
    expect(section.instructors).toEqual(["Vidrine, C"]);
  });

  it("produces empty instructors array when instructor is empty string", () => {
    const section = toApiSection({ ...baseCourse, instructor: "" });
    expect(section.instructors).toEqual([]);
  });

  it("coerces null schedule times to empty strings", () => {
    const course: Course = {
      ...baseCourse,
      schedule: [{ location: "TBD", day: "M", startTime: null, endTime: null }],
    };
    const section = toApiSection(course);
    expect(section.schedule[0].startTime).toBe("");
    expect(section.schedule[0].endTime).toBe("");
  });

  it("wraps a semicolon-separated multi-instructor string as a single-element array", () => {
    // Per the type docs: "Smith, J; Doe, A" is stored as one string and wrapped
    // in a one-element array — the API does not split on semicolons.
    const section = toApiSection({ ...baseCourse, instructor: "Smith, J; Doe, A" });
    expect(section.instructors).toEqual(["Smith, J; Doe, A"]);
    expect(section.instructors).toHaveLength(1);
  });

  it("preserves all other course fields", () => {
    const section = toApiSection(baseCourse);
    expect(section).toMatchObject({
      crn: 12906,
      department: "CSCI",
      courseID: 1011,
      section: "10",
      name: "Introduction to Programming with Java",
      credit: "3.00",
      startDate: "01/11/21",
      endDate: "04/26/21",
    });
  });
});

describe("GET /terms/:termId/sections upstream results", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("returns 502 with the first rejection when every department fetch fails", async () => {
    stubUpstream(async (url) => {
      const subject = new URL(url).searchParams.get("subjId");
      throw new Error(subject === "BME" ? "bme failed" : "other failed");
    });

    const res = await fetch(`${baseUrl}/terms/202601/sections`);
    expect(res.status).toBe(502);
    const body = (await res.json()) as { error?: string; sections?: unknown };
    expect(body.sections).toBeUndefined();
    expect(body.error).toBe("Failed to fetch from GWU: bme failed");
  });

  it("returns sections and an errors array when only some departments fail", async () => {
    stubUpstream(async (url) => {
      const subject = new URL(url).searchParams.get("subjId") ?? "";
      if (subject === "ECE") throw new Error("ece down");
      return { ok: true, text: async () => coursePage(subject, DEPT_CRNS[subject] ?? 10000) };
    });

    const res = await fetch(`${baseUrl}/terms/202601/sections`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      sections: { crn: number; department: string }[];
      errors?: { dept: string; message: string }[];
    };
    expect(body.sections.map((s) => s.department).sort()).toEqual([
      "BME",
      "CE",
      "CSCI",
      "EMSE",
      "MAE",
    ]);
    expect(body.errors).toEqual([{ dept: "ECE", message: "ece down" }]);
  });

  it("omits errors when every department fetch succeeds", async () => {
    stubUpstream(async (url) => {
      const subject = new URL(url).searchParams.get("subjId") ?? "CSCI";
      return { ok: true, text: async () => coursePage(subject, DEPT_CRNS[subject] ?? 10000) };
    });

    const res = await fetch(`${baseUrl}/terms/202601/sections`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { sections: { department: string }[]; errors?: unknown };
    expect(body.sections.map((s) => s.department).sort()).toEqual([
      "BME",
      "CE",
      "CSCI",
      "ECE",
      "EMSE",
      "MAE",
    ]);
    expect(body.errors).toBeUndefined();
  });

  it("returns 400 when dept is repeated", async () => {
    const res = await fetch(`${baseUrl}/terms/202601/sections?dept=CSCI&dept=ECE`);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe(
      "Invalid dept: expected a single department code. Supported: BME, CE, CSCI, ECE, EMSE, MAE",
    );
  });

  it("does not cache a non-schedule page", async () => {
    let calls = 0;
    stubUpstream(async () => {
      calls += 1;
      return { ok: true, text: async () => LOGIN_WALL };
    });

    const first = await fetch(`${baseUrl}/terms/202601/sections?dept=CSCI`);
    expect(first.status).toBe(502);
    const firstBody = (await first.json()) as { error: string };
    expect(firstBody.error).toMatch(/not a schedule printer page/);

    const second = await fetch(`${baseUrl}/terms/202601/sections?dept=CSCI`);
    expect(second.status).toBe(502);
    expect(calls).toBe(2);
  });

  it("caches a printer page that lists no classes", async () => {
    let calls = 0;
    stubUpstream(async () => {
      calls += 1;
      return { ok: true, text: async () => `${PRINTER_HEADER}<p>No classes found</p>` };
    });

    const first = await fetch(`${baseUrl}/terms/202601/sections?dept=CSCI`);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ sections: [] });

    const second = await fetch(`${baseUrl}/terms/202601/sections?dept=CSCI`);
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ sections: [] });
    expect(calls).toBe(1);
  });

  it("returns 502 when a single department fetch fails", async () => {
    stubUpstream(async () => {
      throw new Error("csci down");
    });
    const res = await fetch(`${baseUrl}/terms/202601/sections?dept=CSCI`);
    expect(res.status).toBe(502);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("Failed to fetch from GWU: csci down");
  });
});
