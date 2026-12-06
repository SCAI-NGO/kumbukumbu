// SPDX-License-Identifier: AGPL-3.0-or-later
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { expect, it } from "vitest";

// The skill page runs on the app's origin, beside the owner's session cookie: none of the app's code may come with it.
const packages = new Set(["react", "react-dom/client", "react-i18next", "react-markdown", "remark-gfm"]);

it("imports nothing of the app", () => {
  const folder = import.meta.dirname;
  const styles = resolve(folder, "../index.css");
  const sources = readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name));
  expect(sources).toContain("SkillPage.tsx");

  const imports = sources.flatMap((name) => {
    const text = readFileSync(join(folder, name), "utf8");
    // `import … from "x"`, `import "x"`, `export … from "x"` and `import("x")`.
    return [...text.matchAll(/(?:^|\s)(?:import|export)\s[^;]*?from\s*["']([^"']+)["']|(?:^|\s)import\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']/g)].map(
      (m) => ({ name, specifier: m[1] ?? m[2] ?? m[3] }),
    );
  });
  expect(imports.length).toBeGreaterThan(0);

  // A relative import counts by where it lands, from the file that holds it: inside this folder, the app's styles, or
  // its words (i18n design §2), which hold no code of the app.
  const words = resolve(folder, "../i18n");
  const allowed = ({ name, specifier }: { name: string; specifier: string }) => {
    if (!specifier.startsWith(".")) return packages.has(specifier);
    const target = resolve(folder, dirname(name), specifier);
    return target === styles || target.startsWith(folder + sep) || target.startsWith(words + sep);
  };
  expect(imports.filter((i) => !allowed(i))).toEqual([]);
});
