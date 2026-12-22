// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { completeAddress, linkQuery, looksElsewhere } from "./linkCompletion";
import { vaultAddress, webAddress } from "./vaultLinks";

const id = "0123456789abcdef0123456789abcdef";

describe("a web address of a note", () => {
  it("is read back as it was made, whatever the name", () => {
    const made = webAddress(id, "/Work/Garten Ü/Rosen (rot) #1.md");
    expect(made).toBe(`${window.location.origin}/n/${id}/Garten%20%C3%9C/Rosen%20%28rot%29%20%231.md`);
    expect(vaultAddress(`${made}#Next%20steps`)).toEqual({ id, rest: "Garten Ü/Rosen (rot) #1.md", subpath: "#Next%20steps" });
  });

  it("counts whatever the host", () => expect(vaultAddress(`http://old.example.org:8080/n/${id}/a.md`)?.id).toBe(id));

  it("is nothing else", () => {
    for (const href of [
      undefined,
      `/n/${id}/a.md`,
      `https://example.org/x/n/${id}/a.md`,
      "https://example.org/n/0123/a.md",
      `https://example.org/n/${id.toUpperCase()}/a.md`,
      `https://example.org/n/${id}/`,
      `https://example.org/n/${id}/a/%2E%2E/b.md`,
      `https://example.org/n/${id}/a%2Fb.md`,
      `https://example.org/n/${id}/a%zz.md`,
    ])
      expect(vaultAddress(href), href).toBeNull();
  });
});

describe("completing with a note of another vault", () => {
  const complete = (value: string, caret = value.length) => {
    const edit = completeAddress(value, caret, linkQuery(value, caret)!, "Plan [new]", "https://k/n/x/plan.md");
    return value.slice(0, edit.start) + edit.text + value.slice(edit.end);
  };

  it("writes a Markdown link in place of the wiki link", () => {
    expect(complete("See [[pla")).toBe("See [Plan \\[new\\]](https://k/n/x/plan.md)");
    expect(complete("See [[pla]] now", 9)).toBe("See [Plan \\[new\\]](https://k/n/x/plan.md) now");
  });

  it("links where an embed was begun", () => expect(complete("![[pla")).toBe("[Plan \\[new\\]](https://k/n/x/plan.md)"));

  it("fills a Markdown link's destination", () => expect(complete("[the plan](pla")).toBe("[the plan](https://k/n/x/plan.md)"));
});

describe("offering notes of other vaults", () => {
  const offers = (value: string) => looksElsewhere(linkQuery(value, value.length));

  it("does from two characters on", () => {
    expect(["[[p", "[[pl", "[x](p", "[x](pl"].map(offers)).toEqual([false, true, false, true]);
  });

  it("doesn't for a path in this vault, a web address, or an image", () => {
    for (const value of ["[[/pro", "[x](/pro", "[x](ht", "[x](https", "[x](https://exam", "[x](mailto:a", "[x](www.a", "![x](road"]) expect(offers(value), value).toBe(false);
  });
});
