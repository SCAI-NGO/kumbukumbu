// SPDX-License-Identifier: LGPL-3.0-or-later
// Builds the published package, @second-circuit/eidolon, into dist/package (Eidolon library design §3 and §4): the
// sources compiled to JavaScript with declarations, the relative imports given the `.js` that Node's ES modules need,
// a package.json whose exports list the entry points and nothing below them, the README and the licence texts. Then
// it loads every entry point in plain Node, so a package that can't be imported never reaches npm.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "dist", "package");

/** The public surface (decision 4): a host imports `@second-circuit/eidolon/<entry>`, each a folder's index.ts. */
export const ENTRIES = ["api", "engine", "host", "links", "live", "mode", "query", "read", "store"];

rmSync(join(root, "dist"), { recursive: true, force: true });
execFileSync(join(root, "node_modules", ".bin", "tsc"), ["-p", join(root, "tsconfig.build.json")], { stdio: "inherit" });

const files = (dir) => readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? files(join(dir, name)) : [join(dir, name)]));

// `from "./queue"` becomes `from "./queue.js"`, `from "../query"` becomes `from "../query/index.js"`.
const relative = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'])(\.\.?\/[^"']*)\2/g;
for (const file of files(out).filter((f) => f.endsWith(".js") || f.endsWith(".d.ts"))) {
  const text = readFileSync(file, "utf8").replace(relative, (whole, lead, quote, spec) => {
    const target = resolve(dirname(file), spec);
    if (existsSync(`${target}.js`)) return `${lead}${quote}${spec}.js${quote}`;
    if (existsSync(join(target, "index.js"))) return `${lead}${quote}${spec}/index.js${quote}`;
    throw new Error(`${file}: can't resolve ${spec}`);
  });
  writeFileSync(file, text);
}

const source = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const manifest = {
  name: "@second-circuit/eidolon",
  version: source.version,
  description: "Eidolon, the client-side data layer of Kumbu²: sync, a sealed offline store, links, words search and queries over a copy of a vault.",
  license: source.license,
  author: "Second Circuit – Association for digital freedom of thought",
  repository: { type: "git", url: "git+https://github.com/SCAI-NGO/kumbukumbu.git", directory: "packages/eidolon-core" },
  type: "module",
  exports: Object.fromEntries(ENTRIES.map((e) => [`./${e}`, { types: `./${e}/index.d.ts`, default: `./${e}/index.js` }])),
  dependencies: source.dependencies,
};
writeFileSync(join(out, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
for (const name of ["README.md", "COPYING", "COPYING.LESSER"]) copyFileSync(join(root, name), join(out, name));

for (const entry of ENTRIES) {
  if (!existsSync(join(out, entry, "index.d.ts"))) throw new Error(`${entry}: no declarations`);
  await import(pathToFileURL(join(out, entry, "index.js")).href);
}
console.log(`${manifest.name}@${manifest.version} in ${out}: ${ENTRIES.length} entry points load`);
