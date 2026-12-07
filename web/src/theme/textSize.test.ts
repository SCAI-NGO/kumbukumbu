// SPDX-License-Identifier: AGPL-3.0-or-later
import { beforeEach, describe, expect, it } from "vitest";
import { defaultTextSize, storedTextSize } from "./textSize";

beforeEach(() => localStorage.clear());

describe("storedTextSize", () => {
  it("is the default with nothing kept", () => {
    expect(storedTextSize()).toEqual(defaultTextSize);
  });

  it("takes each part that is in range and drops the rest", () => {
    localStorage.setItem("kumbu.textSize", JSON.stringify({ zoom: 1.5, reader: 99, write: "big" }));
    expect(storedTextSize()).toEqual({ zoom: 1.5, reader: 16, write: 16 });
    localStorage.setItem("kumbu.textSize", JSON.stringify({ zoom: 1.33, reader: 20, write: 14 }));
    expect(storedTextSize()).toEqual({ zoom: 1, reader: 20, write: 14 });
  });

  it("ignores what isn't JSON", () => {
    localStorage.setItem("kumbu.textSize", "{");
    expect(storedTextSize()).toEqual(defaultTextSize);
  });
});
