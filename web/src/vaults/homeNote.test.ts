// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { homePath, homeValue, withHome } from "./homeNote";

const plugin = (entry: object, more: object = {}) => JSON.stringify({ version: 5, homepages: { "Main Homepage": entry }, separateMobile: false, ...more });

describe("homeValue", () => {
  it("reads the Homepage plugin's main homepage, a file", () => {
    expect(homeValue(plugin({ value: "Dashboards/Home.md", kind: "File", openOnStartup: true }))).toBe("Dashboards/Home.md");
    // The plugin fills a missing kind with File.
    expect(homeValue(plugin({ value: "Home" }))).toBe("Home");
  });

  it("is null for none, another kind, a broken file or an empty value", () => {
    expect(homeValue(null)).toBeNull();
    expect(homeValue(plugin({ value: "", kind: "Nothing" }))).toBeNull();
    expect(homeValue(plugin({ value: "x", kind: "Daily Note" }))).toBeNull();
    expect(homeValue(plugin({ value: "", kind: "File" }))).toBeNull();
    expect(homeValue("{not json")).toBeNull();
    expect(homeValue("[1]")).toBeNull();
    expect(homeValue(JSON.stringify({ homepages: { "Main Homepage": { value: 3 } } }))).toBeNull();
  });
});

describe("withHome", () => {
  it("writes a new file as the plugin reads it", () => {
    expect(JSON.parse(withHome(null, "Home.md"))).toEqual({ version: 5, homepages: { "Main Homepage": { value: "Home.md", kind: "File" } }, separateMobile: false });
  });

  it("changes the note and keeps every other setting of the plugin", () => {
    const before = plugin({ value: "Old.md", kind: "Daily Note", openMode: "Keep open notes", commands: [] }, { "Mobile Homepage": 1 });
    const after = JSON.parse(withHome(before, "New.md"));
    expect(after.homepages["Main Homepage"]).toEqual({ value: "New.md", kind: "File", openMode: "Keep open notes", commands: [] });
    expect(after["Mobile Homepage"]).toBe(1);
  });

  it("clears it as the plugin's Nothing", () => {
    expect(JSON.parse(withHome(plugin({ value: "Home.md", kind: "File", pin: true }), null)).homepages["Main Homepage"]).toEqual({ value: "", kind: "Nothing", pin: true });
  });

  it("starts afresh from a file that isn't the plugin's", () => {
    expect(JSON.parse(withHome("{oops", "Home.md")).homepages["Main Homepage"].value).toBe("Home.md");
  });
});

describe("homePath", () => {
  const all = ["/Work/Home.md", "/Work/Dashboards/Home.md", "/Work/Dashboards/Team.md", "/Work/shot.png"];

  it("finds the note the value names, as a link would", () => {
    expect(homePath("Dashboards/Team.md", all, "Work")).toBe("/Work/Dashboards/Team.md");
    expect(homePath("Dashboards/Home", all, "Work")).toBe("/Work/Dashboards/Home.md");
    expect(homePath("Team", all, "Work")).toBe("/Work/Dashboards/Team.md");
  });

  it("is null for a note that is gone, or none", () => {
    expect(homePath("Gone.md", all, "Work")).toBeNull();
    expect(homePath(null, all, "Work")).toBeNull();
  });
});
