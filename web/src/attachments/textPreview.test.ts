// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { isTextPreviewPath, languageOf, textFormatOf } from "./textPreview";
import { highlightText } from "./textHighlight";

describe("text preview", () => {
  it("knows the common text formats by their extension, in any case", () => {
    const known = ["a.yaml", "a.YML", "a.json", "a.toml", "a.xml", "a.ini", "a.conf", "a.properties", "a.sh", "a.py", "a.js", "a.tsx", "a.txt", "a.log"];
    expect(known.filter((p) => !isTextPreviewPath(p))).toEqual([]);
    expect(["a.xlsx", "a.docx", "a.zip", "a.bin", "yaml", ".yaml", "a.yaml.gz"].filter(isTextPreviewPath)).toEqual([]);
  });

  it("highlights only where it knows a language, and tells code, data and settings apart", () => {
    expect(["a.yml", "a.json", "a.py", "a.js", "a.ts", "a.txt"].map(languageOf)).toEqual(["yaml", "json", "python", "javascript", "typescript", null]);
    expect(["a.toml", "a.json", "a.py", "a.log", "a.xlsx"].map(textFormatOf)).toEqual(["config", "data", "code", "plain", null]);
  });

  it("splits YAML into pieces with Lezer's tok-* classes, the text kept whole", () => {
    const code = "# sort\nname: Ada # who\nruns: 12\n";
    const pieces = highlightText(code, "yaml");
    expect(pieces.map((p) => p.text).join("")).toBe(code);
    expect(pieces.find((p) => p.text === "# sort")?.classes).toContain("tok-comment");
    expect(pieces.find((p) => p.text === "12")?.classes).toContain("tok-number");
  });

  it("highlights JavaScript and Python keywords", () => {
    expect(highlightText("const a = 1;", "javascript").find((p) => p.text === "const")?.classes).toContain("tok-keyword");
    expect(highlightText("def f():\n  return 1\n", "python").find((p) => p.text === "def")?.classes).toContain("tok-keyword");
  });
});
