// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TextLanguage } from "../attachments/textPreview";

/** The languages a fenced block is highlighted in Read mode: the lightbox's, and a few more from the same modes. */
export type CodeLanguage = TextLanguage | "html" | "css" | "sql" | "c" | "cpp" | "csharp" | "java" | "kotlin" | "go" | "rust" | "diff" | "dockerfile" | "powershell" | "ruby" | "swift" | "lua" | "r";

// A fence's name as people write it, lower-cased, to its language.
const names: Record<string, CodeLanguage> = {
  yaml: "yaml", yml: "yaml",
  json: "json", jsonc: "json", json5: "json", geojson: "json",
  toml: "toml",
  xml: "xml", xsd: "xml", xsl: "xml", svg: "xml",
  html: "html", htm: "html", xhtml: "html",
  ini: "properties", cfg: "properties", conf: "properties", properties: "properties", env: "properties", dotenv: "properties",
  sh: "shell", bash: "shell", zsh: "shell", shell: "shell", console: "shell", shellsession: "shell",
  python: "python", py: "python", python3: "python",
  js: "javascript", javascript: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript", node: "javascript",
  ts: "typescript", typescript: "typescript", tsx: "typescript", mts: "typescript", cts: "typescript",
  css: "css", scss: "css", less: "css",
  sql: "sql", psql: "sql", postgres: "sql", postgresql: "sql", mysql: "sql", sqlite: "sql",
  c: "c", h: "c",
  cpp: "cpp", "c++": "cpp", cc: "cpp", cxx: "cpp", hpp: "cpp",
  cs: "csharp", csharp: "csharp", "c#": "csharp",
  java: "java",
  kt: "kotlin", kotlin: "kotlin", kts: "kotlin",
  go: "go", golang: "go",
  rs: "rust", rust: "rust",
  diff: "diff", patch: "diff",
  dockerfile: "dockerfile", docker: "dockerfile", containerfile: "dockerfile",
  ps: "powershell", ps1: "powershell", powershell: "powershell", pwsh: "powershell",
  rb: "ruby", ruby: "ruby",
  swift: "swift",
  lua: "lua",
  r: "r",
};

/** The language a fence names (```ts, ```Bash, ```c#), case ignored; null for one not highlighted. */
export const languageOfFence = (name: string | null | undefined): CodeLanguage | null => {
  const key = (name ?? "").trim().toLowerCase();
  return Object.hasOwn(names, key) ? names[key] : null;
};
