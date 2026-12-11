// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { appendEntry, inboxEntry, inboxFileName } from "./inbox";

const stamp = "2026-12-08 09:14";
const empty = { title: "", text: "", url: "" };

describe("a share's line in Inbox.md", () => {
  it("is a list item with the time, a link named by its title", () => {
    expect(inboxEntry({ ...empty, title: "Stirling engines", url: "https://example.com/s" }, [], stamp)).toBe("- 2026-12-08 09:14 [Stirling engines](https://example.com/s)");
  });

  it("takes a link the sending app put into the text (Android's Chrome does) as the link", () => {
    expect(inboxEntry({ ...empty, title: "Stirling engines", text: "https://example.com/s" }, [], stamp)).toBe("- 2026-12-08 09:14 [Stirling engines](https://example.com/s)");
    expect(inboxEntry({ ...empty, text: "Read this https://example.com/s" }, [], stamp)).toBe("- 2026-12-08 09:14 Read this https://example.com/s");
  });

  it("keeps text of several lines in the item, and a title of its own above it", () => {
    expect(inboxEntry({ ...empty, title: "Note", text: "first\nsecond" }, [], stamp)).toBe("- 2026-12-08 09:14 Note\n  first\n  second");
    expect(inboxEntry({ ...empty, text: "first\n\nsecond" }, [], stamp)).toBe("- 2026-12-08 09:14 first\n  \n  second");
  });

  it("escapes brackets in a link's title, and a bare link stays bare", () => {
    expect(inboxEntry({ ...empty, title: "A [draft]", url: "https://example.com/d" }, [], stamp)).toBe("- 2026-12-08 09:14 [A \\[draft\\]](https://example.com/d)");
    expect(inboxEntry({ ...empty, url: "https://example.com/d" }, [], stamp)).toBe("- 2026-12-08 09:14 <https://example.com/d>");
  });

  it("embeds the pictures saved to Inbox/ and links the other files", () => {
    expect(inboxEntry(empty, ["Inbox/IMG_1.jpg", "Inbox/report.pdf"], stamp)).toBe("- 2026-12-08 09:14 ![[Inbox/IMG_1.jpg]]\n  [[Inbox/report.pdf]]");
    expect(inboxEntry({ ...empty, text: "From the site" }, ["Inbox/IMG_1.jpg"], stamp)).toBe("- 2026-12-08 09:14 From the site\n  ![[Inbox/IMG_1.jpg]]");
  });
});

describe("appendEntry", () => {
  it("starts Inbox.md with its heading", () => {
    expect(appendEntry(null, "- a")).toBe("# Inbox\n\n- a\n");
  });

  it("starts another new note with the heading given", () => {
    expect(appendEntry(null, "- x", "Pump")).toBe("# Pump\n\n- x\n");
  });

  it("adds below what is there, on a line of its own", () => {
    expect(appendEntry("# Inbox\n\n- a\n", "- b")).toBe("# Inbox\n\n- a\n- b\n");
    expect(appendEntry("# Inbox\n\n- a", "- b")).toBe("# Inbox\n\n- a\n- b\n");
    expect(appendEntry("", "- b")).toBe("- b\n");
  });
});

describe("inboxFileName", () => {
  it("keeps the file's name, and numbers it while the name is taken, ignoring case", () => {
    expect(inboxFileName("IMG_1.jpg", new Set())).toBe("IMG_1.jpg");
    expect(inboxFileName("IMG_1.jpg", new Set(["img_1.JPG"]))).toBe("IMG_1 2.jpg");
    expect(inboxFileName("IMG_1.jpg", new Set(["IMG_1.jpg", "IMG_1 2.jpg"]))).toBe("IMG_1 3.jpg");
    expect(inboxFileName("README", new Set(["README"]))).toBe("README 2");
  });

  it("makes a name the vault takes of one that isn't", () => {
    expect(inboxFileName("a/b:c.png", new Set())).toBe("a b c.png");
    expect(inboxFileName(".hidden", new Set())).toBe("hidden");
    expect(inboxFileName("", new Set())).toBe("Shared file");
  });
});
