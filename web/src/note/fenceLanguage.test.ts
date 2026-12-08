// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { highlightText } from "../attachments/textHighlight";
import { languageOfFence } from "./fenceLanguage";

describe("languageOfFence", () => {
  it("knows the usual names and aliases, case ignored", () => {
    expect(languageOfFence("TS")).toBe("typescript");
    expect(languageOfFence("bash")).toBe("shell");
    expect(languageOfFence("yml")).toBe("yaml");
    expect(languageOfFence("c#")).toBe("csharp");
    expect(languageOfFence("Dockerfile")).toBe("dockerfile");
  });

  it("names none for an unknown or missing language", () => {
    expect(languageOfFence("brainfudge")).toBeNull();
    expect(languageOfFence("")).toBeNull();
    expect(languageOfFence(undefined)).toBeNull();
    expect(languageOfFence("constructor")).toBeNull();
  });
});

describe("highlightText", () => {
  it.each([
    ["csharp", "public class A { }", "public"],
    ["sql", "SELECT * FROM t", "SELECT"],
    ["go", "func main() {}", "func"],
    ["rust", "fn main() {}", "fn"],
    ["typescript", "const a = 1", "const"],
    ["css", "a { color: red }", "color"],
  ] as const)("highlights %s", (language, code, word) => {
    const pieces = highlightText(code, language);
    expect(pieces.map((p) => p.text).join("")).toBe(code);
    expect(pieces.find((p) => p.text.includes(word))?.classes).toMatch(/tok-/);
  });
});
