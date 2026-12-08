// SPDX-License-Identifier: AGPL-3.0-or-later
// Puts Pyodide and the packages of Python blocks and import filters into dist/assets/pyodide-<version>/, served from the app's own
// origin (no CDN at run time, the CSP as it is): `node scripts/pyodide.mjs`, after `vite build`. The core files come
// from the npm package, whose integrity the pnpm lockfile pins; each wheel is fetched (or taken from .pyodide-cache/)
// and checked against the SHA-256 in that package's pyodide-lock.json. A mismatch or a missing package fails the build.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const roots = ["numpy", "pandas", "matplotlib"];
// Loaded only when a block imports them (Python session tools spec §2, ADR 0108): their wheels the roots don't bring
// are listed with the package's name. The server's import filters read the same folder (the Dockerfile links it).
const lazyRoots = ["scipy"];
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

// A file name of the folder: no path, and not hidden.
const safeName = /^[\w+-][\w.+-]*$/;

/**
 * Pyodide's files for the preview with their SHA-256, as `files.json` and the app (vite.config.ts, `__PYODIDE_FILES__`)
 * list them: the core files hashed from the npm package, the wheels by the lock's digests. The page checks each file
 * against this list before handing it to the Worker, since any page of the origin can write the cache it is kept in.
 * A wheel only a lazy package brings carries that package's name (`package`): the page hands it over on import.
 */
export function listing(source, lock, packages = roots, lazy = lazyRoots) {
  const core = coreFiles.map((name) => ({ name, sha256: createHash("sha256").update(readFileSync(join(source, name))).digest("hex") }));
  const wheel = (name, extra) => {
    const { file_name: file, sha256 } = lock.packages[name];
    if (!safeName.test(file) || !file.endsWith(".whl")) throw new Error(`unexpected file name ${file} for ${name}`);
    if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error(`unexpected checksum for ${file}`);
    return { name: file, sha256, ...extra };
  };
  const base = closure(lock, packages);
  const wheels = base.sort().map((name) => wheel(name));
  const lazyWheels = lazy.flatMap((root) =>
    closure(lock, [root])
      .filter((name) => !base.includes(name))
      .sort()
      .map((name) => wheel(name, { package: root })),
  );
  return [...core, ...wheels, ...lazyWheels];
}

/**
 * What a kept output was made with (ADR 0105), as name and version: Python and Pyodide, then the packages the browser
 * loads, by the lock. Known at build time, so the Worker, which runs a note's code, is never asked.
 */
export function stack(lock, version, packages = roots) {
  return [["Python", lock.info.python], ["Pyodide", version], ...packages.map((name) => [name, lock.packages[name].version])];
}

/** The npm package's folder, its version and its lock. */
export function pyodidePackage(web) {
  const packageJson = createRequire(import.meta.url).resolve("pyodide/package.json", { paths: [web] });
  const source = dirname(packageJson);
  return {
    source,
    version: JSON.parse(readFileSync(packageJson, "utf8")).version,
    lock: JSON.parse(readFileSync(join(source, "pyodide-lock.json"), "utf8")),
  };
}

async function build(into) {
  const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const { source, version, lock } = pyodidePackage(web);
  const target = into ? resolve(into) : join(web, "dist/assets", `pyodide-${version}`);
  const cache = join(web, ".pyodide-cache", version);
  mkdirSync(target, { recursive: true });
  mkdirSync(cache, { recursive: true });

  const files = listing(source, lock);
  for (const file of coreFiles) writeFileSync(join(target, file), readFileSync(join(source, file)));

  for (const { name: file, sha256 } of files.filter((f) => f.name.endsWith(".whl"))) {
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
  }
  writeFileSync(join(target, "files.json"), JSON.stringify(files));
  console.log(`pyodide ${version}: ${files.length} files in ${target}`);
}

// `--into <folder>`: the same files elsewhere, as CI's import filter tests read them.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const into = process.argv[2] === "--into" ? process.argv[3] : undefined;
  if (process.argv[2] === "--into" && !into) throw new Error("--into needs a folder");
  await build(into);
}
