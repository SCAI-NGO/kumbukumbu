// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { embedSize, sizeOf, withoutSize } from "./embedSize";
import { linkLabel } from "./wikiLinks";

describe("embedSize", () => {
  it("reads a width, or a width and a height", () => {
    expect(embedSize("![[shot.png|300]]")).toEqual({ width: 300, height: null });
    expect(embedSize("![[shot.png|300x200]]")).toEqual({ width: 300, height: 200 });
    expect(embedSize("![Pump|120](shot.png)")).toEqual({ width: 120, height: null });
    expect(embedSize("![[Plan#Goals|300]]")).toEqual({ width: 300, height: null });
  });

  it("reads no size from an alias, a link, or nothing", () => {
    expect(embedSize("![[shot.png|My shot]]")).toBeNull();
    expect(embedSize("![[shot.png]]")).toBeNull();
    expect(embedSize("[[shot.png|300]]")).toBeNull();
    expect(embedSize("![Pump](shot.png)")).toBeNull();
    expect(sizeOf("0")).toBeNull();
    expect(sizeOf("300x0")).toBeNull();
  });
});

describe("withoutSize", () => {
  it("drops a trailing size", () => {
    expect(withoutSize("Pump|300")).toBe("Pump");
    expect(withoutSize("Pump|300x20")).toBe("Pump");
    expect(withoutSize("a|b")).toBe("a|b");
  });
});

describe("linkLabel", () => {
  it("names a sized embed by its file", () => {
    expect(linkLabel("![[shot.png|300]]")).toBe("shot.png");
    expect(linkLabel("![[shot.png|My shot]]")).toBe("My shot");
    expect(linkLabel("[[Plan|300]]")).toBe("300");
  });
});
