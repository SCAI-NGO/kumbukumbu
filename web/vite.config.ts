// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import react from "@vitejs/plugin-react";
import { zipSync } from "fflate";
import tailwindcss from "@tailwindcss/vite";
import type { Plugin } from "vite";
import { configDefaults, defineConfig } from "vitest/config";
import { emojiData } from "./scripts/emojiData.mjs";
import { listing, pyodidePackage, stack } from "./scripts/pyodide.mjs";
import { contentType, precache } from "./sw/shell.ts";

const server = "http://localhost:8083";

// The image build passes the version and commit (Dockerfile), the same as the server's: `0.2.0+a6362ec`. Without
// both, as in `vite dev` and local builds, `0.0.0-dev`, which turns update detection off.
const { KUMBU_VERSION, KUMBU_GIT_SHA } = process.env;
const version = KUMBU_VERSION && KUMBU_GIT_SHA ? `${KUMBU_VERSION}+${KUMBU_GIT_SHA}` : "0.0.0-dev";

// pdf.js decodes JPEG 2000 and JBIG2 images (scans) with WebAssembly, or with these plain-script stand-ins, which it
// imports from a folder by fixed names. The app runs pdf.js without WebAssembly (attachments/pdf.ts), so it needs
// them served from its own origin: under /assets, named by their content, as the other assets are.
const decoderNames = ["openjpeg_nowasm_fallback.js", "jbig2_nowasm_fallback.js"];
const decoderSources = join(dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json")), "wasm");
const decoders = decoderNames.map((name) => ({ name, source: readFileSync(join(decoderSources, name)) }));
const decoderHash = createHash("sha256");
for (const d of decoders) decoderHash.update(d.source);
const decoderFolder = `/assets/pdfjs-${decoderHash.digest("hex").slice(0, 10)}/`;

function pdfDecoders(): Plugin {
  return {
    name: "kumbu-pdf-decoders",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const decoder = request.url?.startsWith(decoderFolder) && decoders.find((d) => request.url === decoderFolder + d.name);
        if (!decoder) return next();
        response.setHeader("Content-Type", "text/javascript");
        response.end(decoder.source);
      });
    },
    generateBundle() {
      for (const d of decoders) this.emitFile({ type: "asset", fileName: decoderFolder.slice(1) + d.name, source: d.source });
    },
  };
}

// MathLive, the formula editor's field (note/blocks/mathLive.ts), loads its fonts from a folder by fixed names: served
// from the app's own origin (no CDN, the CSP as it is), under /assets so the app shell keeps them for offline use, in a
// folder named by their content, as the decoders are. Only the .woff2: MathLive asks for nothing else.
// Its package exports no package.json; its scripts sit beside the folder.
const mathliveFontSources = join(dirname(createRequire(import.meta.url).resolve("mathlive")), "fonts");
const mathliveFonts = readdirSync(mathliveFontSources)
  .filter((name) => name.endsWith(".woff2"))
  .sort()
  .map((name) => ({ name, source: readFileSync(join(mathliveFontSources, name)) }));
const mathliveHash = createHash("sha256");
for (const f of mathliveFonts) mathliveHash.update(f.name).update(f.source);
const mathliveFolder = `/assets/mathlive-${mathliveHash.digest("hex").slice(0, 10)}/`;

// The emoji picker's data (vault icons design §4), one file per language of the interface, from the app's own origin
// (no CDN, the CSP as it is), under /assets so the app shell keeps them for offline use, in a folder named by their content.
const emojiLocales = ["en", "de", "fr", "ja", "es", "it", "uk", "pt", "ko", "zh-hant"];
const emojiFiles = emojiLocales.map((locale) => ({ name: `${locale}.json`, source: emojiData(import.meta.dirname, locale) }));
const emojiHash = createHash("sha256");
for (const f of emojiFiles) emojiHash.update(f.name).update(f.source);
const emojiFolder = `/assets/emoji-${emojiHash.digest("hex").slice(0, 10)}/`;

function emojiDataFiles(): Plugin {
  return {
    name: "kumbu-emoji-data",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const file = request.url?.startsWith(emojiFolder) && emojiFiles.find((f) => request.url === emojiFolder + f.name);
        if (!file) return next();
        response.setHeader("Content-Type", "application/json");
        response.end(file.source);
      });
    },
    generateBundle() {
      for (const f of emojiFiles) this.emitFile({ type: "asset", fileName: emojiFolder.slice(1) + f.name, source: f.source });
    },
  };
}

// Pyodide, for the Python preview: put into dist/assets/pyodide-<version>/ by scripts/pyodide.mjs after the build, and
// imported by the Python worker at run time from there, never bundled.
// The page checks each of its files against the digests listed here, in the app's own script: the cache that keeps
// them can be written by any page of the origin.
const pyodide = pyodidePackage(import.meta.dirname);
const pyodideFolder = `/assets/pyodide-${pyodide.version}/`;
const pyodideFiles = listing(pyodide.source, pyodide.lock);
const pyodideStack = stack(pyodide.lock, pyodide.version);

function mathliveFontFiles(): Plugin {
  return {
    name: "kumbu-mathlive-fonts",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const font = request.url?.startsWith(mathliveFolder) && mathliveFonts.find((f) => request.url === mathliveFolder + f.name);
        if (!font) return next();
        response.setHeader("Content-Type", "font/woff2");
        response.end(font.source);
      });
    },
    generateBundle() {
      for (const f of mathliveFonts) this.emitFile({ type: "asset", fileName: mathliveFolder.slice(1) + f.name, source: f.source });
    },
  };
}

// The example vault (examples/Campy Data Science), as the ZIP that Settings → Your data → "Add example vault…" imports
// with the import every ZIP goes through. Not under /assets: the app shell doesn't keep it for offline use, as an
// import needs the server anyway. Dated by a fixed time, so the same notes always give the same bytes.
const exampleFolder = join(import.meta.dirname, "../examples");
const exampleName = "Campy Data Science";
const exampleZip = "examples/campy-data-science.zip";

function exampleVaultZip(): Uint8Array {
  const root = join(exampleFolder, exampleName);
  const entries = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(exampleFolder, join(entry.parentPath, entry.name)).split("\\").join("/"))
    .sort();
  return zipSync(Object.fromEntries(entries.map((path) => [path, [readFileSync(join(exampleFolder, path)), { mtime: new Date("2026-11-30T12:00:00Z") }]])));
}

function exampleVault(): Plugin {
  return {
    name: "kumbu-example-vault",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (request.url !== `/${exampleZip}`) return next();
        response.setHeader("Content-Type", "application/zip");
        response.end(exampleVaultZip());
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: exampleZip, source: exampleVaultZip() });
    },
  };
}

/**
 * The app shell's service worker (sw/worker.ts) as /sw.js, at the root so that its scope is the whole app, with the
 * list of this build's files written into it, each with its SHA-256, which the worker checks a kept file against
 * before serving it, and its content type, which the worker answers it with. Its cache is named by their content: a
 * new build is a new /sw.js, which the browser installs, and only an unchanged build keeps the old cache. Hashed from the files as written, once every plugin is done with
 * them: a chunk's code in `generateBundle` isn't yet what is served.
 */
function appShell(): Plugin {
  let publicDir = "";
  let files: string[] = [];
  return {
    name: "kumbu-app-shell",
    apply: "build",
    enforce: "post",
    configResolved(config) {
      publicDir = config.publicDir;
    },
    buildStart() {
      this.emitFile({ type: "chunk", id: join(import.meta.dirname, "sw/worker.ts"), fileName: "sw.js" });
    },
    generateBundle(_, bundle) {
      const worker = bundle["sw.js"];
      if (worker?.type !== "chunk") return this.error("The app shell's worker wasn't built.");
      if (worker.imports.length > 0) return this.error("The app shell's worker must be one file: it imports none of the app.");
      if (!/(["'`])__KUMBU_SHELL__\1/.test(worker.code)) return this.error("The app shell's worker has no place for its list of files.");
      const publicFiles = publicDir
        ? readdirSync(publicDir, { recursive: true, withFileTypes: true })
            .filter((entry) => entry.isFile())
            .map((entry) => relative(publicDir, join(entry.parentPath, entry.name)).split("\\").join("/"))
            .sort()
        : [];
      files = precache(Object.keys(bundle).sort(), publicFiles);
    },
    writeBundle(options) {
      const outDir = options.dir ?? "";
      const hash = createHash("sha256");
      const listed: Record<string, { sha256: string; type: string }> = {};
      for (const file of files) {
        const content = readFileSync(join(outDir, file));
        hash.update(file).update(content);
        listed[file] = { sha256: createHash("sha256").update(content).digest("hex"), type: contentType(file) };
      }
      const shell = JSON.stringify({ name: `kumbu-shell-${hash.digest("hex").slice(0, 16)}`, files: listed });
      const worker = join(outDir, "sw.js");
      writeFileSync(worker, readFileSync(worker, "utf8").replace(/(["'`])__KUMBU_SHELL__\1/, () => shell));
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), pdfDecoders(), mathliveFontFiles(), emojiDataFiles(), exampleVault(), appShell()],
  // At the top level, so the tests have them too.
  define: { __KUMBU_VERSION__: JSON.stringify(version), __EXAMPLE_VAULT__: JSON.stringify(`/${exampleZip}`), __PDF_DECODERS__: JSON.stringify(decoderFolder), __MATHLIVE_FONTS__: JSON.stringify(mathliveFolder), __EMOJI_DATA__: JSON.stringify(emojiFolder), __PYODIDE__: JSON.stringify(pyodideFolder), __PYODIDE_FILES__: JSON.stringify(pyodideFiles), __PYODIDE_STACK__: JSON.stringify(pyodideStack) },
  server: { proxy: { "/api": server, "/mcp": server } },
  build: {
    // pdf.js (540 kB, loaded only to show a PDF) is the one chunk over Vite's 500 kB default; the app's stay far below.
    chunkSizeWarningLimit: 600,
    // KaTeX's smallest font is under the 4 kB limit; inlined as `data:`, the CSP (default-src 'self') would refuse it.
    assetsInlineLimit: (file) => (/\.(woff2?|ttf)$/.test(file) ? false : undefined),
    rolldownOptions: {
      // The reader page (s.html) and the skill page (k.html) are entries of their own: strangers open them, and they
      // load none of the app.
      input: { main: "index.html", s: "s.html", k: "k.html" },
      output: {
        // The libraries in chunks of their own: they change seldom, so a release mostly replaces the app's own code,
        // and the main chunk stays under Vite's 500 kB warning.
        manualChunks(id) {
          if (!id.includes("/node_modules/")) return undefined;
          // Loaded only when a PDF is shown (attachments/pdf.ts). Not the worker's URL (`?url`), which the lightbox
          // holds: in this chunk, it would load all of pdf.js with the lightbox.
          if (id.includes("/node_modules/.pnpm/pdfjs-dist@") && !id.includes("?")) return "pdfjs";
          // Loaded only for a note with maths (note/math.ts), with the hast utilities only rehype-katex uses: not in
          // the markdown chunk, which loads with the app.
          if (/\/node_modules\/\.pnpm\/(remark-math|micromark-extension-math|mdast-util-math|rehype-katex|katex|hast-util-from-html-isomorphic|hast-util-from-dom|hast-util-to-text|hastscript|hast-util-parse-selector|web-namespaces)@/.test(id)) {
            return undefined;
          }
          // Loaded only for a note with a diagram (reader/mermaidRender.ts), in the app and on the reader page: not in
          // the markdown chunk, which loads with both.
          if (/\/node_modules\/\.pnpm\/(mermaid|@mermaid-js\+[a-z-]+)@/.test(id)) return undefined;
          if (/\/node_modules\/\.pnpm\/(react-markdown|remark-|micromark|mdast-|hast-|unist-|unified|vfile|property-information|space-separated-tokens|comma-separated-tokens|html-url-attributes|decode-named-character-reference|character-entities|ccount|markdown-table|longest-streak|zwitch|trim-lines|devlop|bail|trough|is-plain-obj|estree-util|style-to-|inline-style-parser|escape-string-regexp|@ungap)/.test(id)) {
            return "markdown";
          }
          if (/\/node_modules\/\.pnpm\/(react@|react-dom@|scheduler@|react-router|@remix-run|@tanstack|zustand@|openapi-fetch@)/.test(id)) return "vendor";
          return undefined;
        },
      },
    },
  },
  // e2e/ holds the Playwright suite, which runs against a stack of its own (e2e/stack/run.sh).
  test: { environment: "jsdom", globals: true, setupFiles: ["./src/test-setup.ts"], exclude: [...configDefaults.exclude, "e2e/**"] },
});
