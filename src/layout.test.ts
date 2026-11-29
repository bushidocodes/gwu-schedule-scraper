/**
 * Guards the single-package layout from issue #68: Dependabot only watches
 * the root npm package, so Express and the API toolchain have to live there,
 * and the docs have to match the pnpm scripts CI actually runs.
 */
import { existsSync, readdirSync, readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { describe, expect, it } from "vitest";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

function packageJsonDirs(root: string): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === ".git") continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === "package.json") found.push(dir);
    }
  };
  walk(root);
  return found;
}

function dependabotNpmDirectories(root: string): string[] {
  const yaml = readFileSync(join(root, ".github/dependabot.yml"), "utf8");
  const dirs: string[] = [];
  for (const chunk of yaml.split(/\n\s*-\s+package-ecosystem:\s*/).slice(1)) {
    const ecosystem = chunk.match(/^['"]?([^'"\s]+)/)?.[1];
    if (ecosystem !== "npm") continue;
    const directory = chunk.match(/directory:\s*['"]?([^'"\s#]+)['"]?/)?.[1];
    if (directory) dirs.push(directory.replace(/\/$/, "") || "/");
  }
  return dirs;
}

describe("single package Dependabot can update", () => {
  it("keeps npm dependencies in the root package", () => {
    expect(packageJsonDirs(ROOT)).toEqual([ROOT]);
    expect(existsSync(join(ROOT, "api/pnpm-lock.yaml"))).toBe(false);
    expect(existsSync(join(ROOT, "api/pnpm-workspace.yaml"))).toBe(false);

    const watched = dependabotNpmDirectories(ROOT);
    expect(watched).toContain("/");

    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    expect(pkg.dependencies?.express).toEqual(expect.any(String));
    expect(pkg.devDependencies?.["@types/express"]).toEqual(expect.any(String));
    expect(String(pkg.engines?.node)).toContain("22");
    expect(pkg.devDependencies?.["@types/node"]).toMatch(/^(?:\^|~)?22\./);
    expect(pkg.license).toBe("MIT");
    expect(readFileSync(join(ROOT, "LICENSE"), "utf8").startsWith("MIT License")).toBe(true);
    expect(pkg.scripts?.["start:api"]).toBe("node --experimental-strip-types api/server.ts");
    expect(pkg.scripts?.dev).toBe("node --watch --experimental-strip-types api/server.ts");
  });

  it("installs once in CI", () => {
    const ci = readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8");
    expect(ci).toMatch(/pnpm install --frozen-lockfile/);
    expect(ci).not.toMatch(/pnpm --dir api/);
  });
});

describe("docs match how the repo runs", () => {
  it("documents pnpm and --pretty", () => {
    const readme = readFileSync(join(ROOT, "README.md"), "utf8");
    expect(readme).toContain("pnpm install");
    expect(readme).toContain("pnpm start --term");
    expect(readme).not.toMatch(/pnpm start -- --/);
    expect(readme).toMatch(/`--pretty`\s*\|\s*`-p`/);
    expect(readme).not.toMatch(/(^|\s)npm install\b/);
    expect(readme).not.toMatch(/node src\/index\.ts/);
  });

  it("describes the API without Cheerio, npm, or four-digit dates", () => {
    const readme = readFileSync(join(ROOT, "api/README.md"), "utf8");
    expect(readme).not.toMatch(/Cheerio/);
    expect(readme).not.toMatch(/(^|\s)npm (install|start|test|run)\b/);
    expect(readme).toContain("pnpm install");
    expect(readme).toContain("pnpm dev");
    expect(readme).toContain("pnpm start:api");
    expect(readme).not.toMatch(/\d{2}\/\d{2}\/\d{4}/);
    expect(readme).toMatch(/"\d{2}\/\d{2}\/\d{2}"/);
  });
});

describe("CLI tests stay offline", () => {
  it("does not treat a live scrape hang as success", () => {
    const source = readFileSync(join(ROOT, "src/index.test.ts"), "utf8");
    expect(source).not.toMatch(/"csci"/);
    expect(source).not.toMatch(/\[0,\s*1,\s*null\]/);
    const configPath = join(ROOT, "vitest.config.ts");
    if (existsSync(configPath)) {
      expect(readFileSync(configPath, "utf8")).not.toMatch(/testTimeout:\s*30_000/);
    }
  });
});
