// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The files the lightbox shows as their text: common text formats, by extension. Above `MAX_TEXT_PREVIEW_BYTES` a file
 * is a card with its download, as one that isn't UTF-8 is: a page of text that size is past reading on a screen, and
 * the browser would hold all of it.
 */
export const MAX_TEXT_PREVIEW_BYTES = 2 * 1024 * 1024;

/** The languages highlighted; a format not here is shown as plain text. */
export type TextLanguage = "yaml" | "json" | "toml" | "xml" | "properties" | "shell" | "python" | "javascript" | "typescript";

/** What a format is, for its icon: code, structured data, settings, or plain text. */
export type TextFormat = "code" | "data" | "config" | "plain";

const formats: Record<string, [TextLanguage | null, TextFormat]> = {
  yaml: ["yaml", "config"],
  yml: ["yaml", "config"],
  toml: ["toml", "config"],
  ini: ["properties", "config"],
  cfg: ["properties", "config"],
  conf: ["properties", "config"],
  properties: ["properties", "config"],
  env: ["properties", "config"],
  json: ["json", "data"],
  jsonc: ["json", "data"],
  geojson: ["json", "data"],
  xml: ["xml", "data"],
  xsd: ["xml", "data"],
  xsl: ["xml", "data"],
  py: ["python", "code"],
  js: ["javascript", "code"],
  mjs: ["javascript", "code"],
  cjs: ["javascript", "code"],
  jsx: ["javascript", "code"],
  ts: ["typescript", "code"],
  mts: ["typescript", "code"],
  cts: ["typescript", "code"],
  tsx: ["typescript", "code"],
  sh: ["shell", "code"],
  bash: ["shell", "code"],
  zsh: ["shell", "code"],
  txt: [null, "plain"],
  text: [null, "plain"],
  log: [null, "plain"],
};

const extensionOf = (path: string) => {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
};

const formatOf = (path: string) => (Object.hasOwn(formats, extensionOf(path)) ? formats[extensionOf(path)] : null);

export const isTextPreviewPath = (path: string) => formatOf(path) !== null;

export const languageOf = (path: string): TextLanguage | null => formatOf(path)?.[0] ?? null;

export const textFormatOf = (path: string): TextFormat | null => formatOf(path)?.[1] ?? null;
