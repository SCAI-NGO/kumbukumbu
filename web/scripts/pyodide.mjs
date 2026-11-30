// SPDX-License-Identifier: AGPL-3.0-or-later
// Puts Pyodide and the packages of the Python preview into dist/assets/pyodide-<version>/, served from the app's own
// origin (no CDN at run time, the CSP as it is): `node scripts/pyodide.mjs`, after `vite build`. The core files come
// from the npm package, whose integrity the pnpm lockfile pins; each wheel is fetched (or taken from .pyodide-cache/)
// and checked against the SHA-256 in that package's pyodide-lock.json. A mismatch or a missing package fails the build.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const roots = ["numpy", "pandas", "matplotlib"];
const coreFiles = ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"];

/** The names of the packages and everything they depend on, as the lock spells them (lower case). */
export function closure(lock, names) {
  const found = new Set();
  const pending = [...names];
  while (pending.length > 0) {
    const name = pending.pop().toLowerCase();
    if (found.has(name)) continue;
    const entry = lock.packages[name];
    if (!entry) throw new Error(`pyodide-lock.json has no package ${name}`);
    found.add(name);
    pending.push(...entry.depends);
  }
  return [...found];
}

export function verify(bytes, sha256, file) {
  if (createHash("sha256").update(bytes).digest("hex") !== sha256) throw new Error(`checksum mismatch for ${file}`);
}

async function build() {
  const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const packageJson = createRequire(import.meta.url).resolve("pyodide/package.json", { paths: [web] });
  const source = dirname(packageJson);
  const version = JSON.parse(readFileSync(packageJson, "utf8")).version;
  const target = join(web, "dist/assets", `pyodide-${version}`);
  const cache = join(web, ".pyodide-cache", version);
  mkdirSync(target, { recursive: true });
  mkdirSync(cache, { recursive: true });

  const lock = JSON.parse(readFileSync(join(source, "pyodide-lock.json"), "utf8"));
  const files = [...coreFiles];
  for (const file of coreFiles) writeFileSync(join(target, file), readFileSync(join(source, file)));

  for (const name of closure(lock, roots).sort()) {
    const { file_name: file, sha256 } = lock.packages[name];
    if (!/^[\w.+-]+\.whl$/.test(file)) throw new Error(`unexpected file name ${file} for ${name}`);
    const cached = join(cache, file);
    let bytes;
    if (existsSync(cached)) {
      bytes = readFileSync(cached);
      // A damaged cache entry is discarded and fetched again, once.
      try {
        verify(bytes, sha256, file);
      } catch {
        rmSync(cached);
        bytes = undefined;
      }
    }
    if (!bytes) {
      const url = `https://cdn.jsdelivr.net/pyodide/v${version}/full/${file}`;
      const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
      if (!response.ok) throw new Error(`${url}: ${response.status}`);
      bytes = new Uint8Array(await response.arrayBuffer());
      verify(bytes, sha256, file);
      writeFileSync(`${cached}.tmp`, bytes);
      renameSync(`${cached}.tmp`, cached);
    }
    writeFileSync(join(target, file), bytes);
    files.push(file);
  }
  writeFileSync(join(target, "files.json"), JSON.stringify(files));
  console.log(`pyodide ${version}: ${files.length} files in ${target}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await build();
