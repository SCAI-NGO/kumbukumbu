// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { detect } from "./detect";

// The rows of the server's `ExternalInputTests`: the dialog switches as `external` reads (external notes design §5.1, §7).
describe("detect", () => {
  it.each([
    ["https://de.wikipedia.org/wiki/Weimar", "wikipedia"],
    ["https://en.m.wikipedia.org/wiki/Friedrich_Schiller", "wikipedia"],
    ["https://www.wikidata.org/wiki/Q22670", "wikipedia"],
    ["https://wikidata.org/wiki/Q22670", "wikipedia"],
    ["Q22670", "wikipedia"],
    ["  Q22670 ", "wikipedia"],
    ["10.1000/xyz123", "zotero"],
    ["https://doi.org/10.1000/xyz123", "zotero"],
    ["https://www.zotero.org/groups/12345/items/ABCD2345", "zotero"],
    ["zotero://select/library/items/ABCD2345", "zotero"],
    ["users/101/ABCD2345", "zotero"],
    ["groups/12345/items/ABCD2345", "zotero"],
    ["users/0/ABCD2345", null],
    ["Friedrich Schiller", null],
    ["Weimar", null],
    ["https://example.org/wiki/Weimar", null],
    ["https://www.wikidata.org/wiki/Property:P31", null],
    ["https://doi.org/about", null],
    ["10.12/x", null],
    ["abcd2345", null],
    ["q22670", null],
    ["https://de.wikipedia.org.evil.example/wiki/X", null],
    ["ftp://de.wikipedia.org/wiki/Weimar", null],
  ])("names the source of %s", (input, source) => {
    expect(detect(input, ["wikipedia", "zotero"])).toBe(source);
  });

  it("takes a bare Zotero key, eight capitals or digits, only where Zotero is offered", () => {
    expect(detect("ABCD2345", ["wikipedia", "zotero"])).toBe("zotero");
    expect(detect("NAPOLEON", ["wikipedia", "zotero"])).toBe("zotero");
    expect(detect("NAPOLEON", ["wikipedia"])).toBeNull();
    expect(detect("ABCD234", ["wikipedia", "zotero"])).toBeNull();
    expect(detect("abcd2345", ["wikipedia", "zotero"])).toBeNull();
  });
});
