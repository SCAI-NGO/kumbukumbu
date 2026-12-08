// SPDX-License-Identifier: AGPL-3.0-or-later

/** The build version, `0.2.0+a6362ec` or `0.0.0-dev` (vite.config.ts). */
declare const __KUMBU_VERSION__: string;

/** Where pdf.js finds its image decoders without WebAssembly, `/assets/pdfjs-<hash>/` (vite.config.ts). */
declare const __PDF_DECODERS__: string;

/** Where MathLive finds its fonts, `/assets/mathlive-<hash>/` (vite.config.ts). */
declare const __MATHLIVE_FONTS__: string;
/** The emoji picker's data, one file per language: `/assets/emoji-<hash>/`. */
declare const __EMOJI_DATA__: string;

/** Where the Python preview finds Pyodide and its packages, `/assets/pyodide-<version>/` (vite.config.ts). */
declare const __PYODIDE__: string;

/**
 * Pyodide's files with their SHA-256, as the build lists them (scripts/pyodide.mjs, vite.config.ts); `package` names
 * the lazy package (scipy) a wheel belongs to, handed to the Worker only when a block imports it.
 */
declare const __PYODIDE_FILES__: { name: string; sha256: string; package?: string }[];
/** Python, Pyodide and the browser's packages by name and version, from Pyodide's lock (ADR 0105). */
declare const __PYODIDE_STACK__: [string, string][];

/** The example vault as a ZIP, `/examples/campy-data-science.zip` (vite.config.ts), for Settings → Account → Data. */
declare const __EXAMPLE_VAULT__: string;
