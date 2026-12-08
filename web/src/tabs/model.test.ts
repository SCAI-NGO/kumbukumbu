// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { activate, close, closeOthers, empty, follow, forget, forgetVaults, moved, notesOf, open, step, vaultOfUrl, type TabsState } from "./model";

let n = 0;
const id = () => `t${++n}`;
const at = (key: string, url: string, action: "POP" | "PUSH" | "REPLACE" = "PUSH") => ({ key, url, action });
const urls = (s: TabsState) => s.tabs.map((t) => t.url);
const activeUrl = (s: TabsState) => s.tabs.find((t) => t.id === s.active)?.url;

/** Two tabs, a.md (t1) and b.md (t2, active), each reached by one entry. */
function two(): TabsState {
  n = 0;
  let s = follow(empty, at("k1", "/notes/W/a.md"), id);
  s = open(s, "/notes/W/b.md", id);
  return follow(s, at("k2", "/notes/W/b.md"), id);
}

describe("notesOf", () => {
  it("reads the left and right notes of an address, decoded", () => {
    expect(notesOf("/notes/W/a%20b.md?beside=W/c.md")).toEqual({ left: "/W/a b.md", right: "/W/c.md" });
    expect(notesOf("/calendar/W")).toEqual({ left: null, right: null });
  });
});

describe("follow", () => {
  it("makes the first place the first tab", () => {
    n = 0;
    const s = follow(empty, at("k1", "/notes/W/a.md"), id);
    expect(s.tabs).toEqual([{ id: "t1", url: "/notes/W/a.md", mode: "read", side: "left" }]);
    expect(s.active).toBe("t1");
  });

  it("moves the active tab along a plain navigation", () => {
    const s = follow(two(), at("k3", "/notes/W/c.md"), id);
    expect(urls(s)).toEqual(["/notes/W/a.md", "/notes/W/c.md"]);
    expect(s.active).toBe("t2");
  });

  it("switches to the tab that shows the note instead of showing it twice", () => {
    const s = follow(two(), at("k3", "/notes/W/a.md"), id);
    expect(urls(s)).toEqual(["/notes/W/a.md", "/notes/W/b.md"]);
    expect(s.active).toBe("t1");
    expect(s.entries.k3).toBe("t1");
  });

  it("doesn't switch on a replace, which corrects the entry it is on", () => {
    const s = follow(two(), at("k2", "/notes/W/a.md", "REPLACE"), id);
    expect(s.active).toBe("t2");
  });

  it("brings the tab of an entry gone back to to the front", () => {
    let s = activate(two(), "t1");
    s = follow(s, at("k3", "/notes/W/a.md"), id);
    expect(s.active).toBe("t1");
    s = follow(s, at("k2", "/notes/W/b.md", "POP"), id);
    expect(s.active).toBe("t2");
    s = follow(s, at("k1", "/notes/W/a.md", "POP"), id);
    expect(s.active).toBe("t1");
  });

  it("shows an entry of a closed tab in the active one", () => {
    let s = close(two(), "t1").state;
    s = follow(s, at("k1", "/notes/W/a.md", "POP"), id);
    expect(urls(s)).toEqual(["/notes/W/a.md"]);
    expect(s.active).toBe("t2");
  });

  it("drops a pending switch whose place never came (a save that failed held it)", () => {
    let s = activate(two(), "t1");
    expect(s.active).toBe("t2");
    s = follow(s, at("k3", "/notes/W/c.md"), id);
    expect(s.pending).toBeNull();
    expect(urls(s)).toEqual(["/notes/W/a.md", "/notes/W/c.md"]);
  });
});

describe("open", () => {
  it("adds a tab after the active one, in front once its place comes", () => {
    let s = activate(two(), "t1");
    s = follow(s, at("k3", "/notes/W/a.md"), id);
    s = open(s, "/notes/W/c.md", id, { mode: "write" });
    expect(urls(s)).toEqual(["/notes/W/a.md", "/notes/W/c.md", "/notes/W/b.md"]);
    s = follow(s, at("k4", "/notes/W/c.md"), id);
    expect(activeUrl(s)).toBe("/notes/W/c.md");
    expect(s.tabs[1].mode).toBe("write");
  });

  it("switches to a tab that shows the place already", () => {
    const s = open(two(), "/notes/W/a.md", id);
    expect(s.tabs).toHaveLength(2);
    expect(s.pending).toBe("t1");
  });
});

describe("activate", () => {
  it("keeps the mode and pane of the tab it leaves", () => {
    const s = activate(two(), "t1", { mode: "write", side: "right" });
    expect(s.tabs[1]).toMatchObject({ mode: "write", side: "right" });
    expect(s.pending).toBe("t1");
  });
});

describe("close", () => {
  it("shows the right neighbour of the active tab, else the left one", () => {
    let s = two();
    s = open(s, "/notes/W/c.md", id);
    s = follow(s, at("k3", "/notes/W/c.md"), id);
    s = activate(s, "t2");
    s = follow(s, at("k4", "/notes/W/b.md"), id);
    const middle = close(s, "t2");
    expect(middle.next?.url).toBe("/notes/W/c.md");
    expect(middle.state.pending).toBe("t3");
    const last = close(follow(middle.state, at("k4", "/notes/W/c.md", "REPLACE"), id), "t3");
    expect(last.next?.url).toBe("/notes/W/a.md");
  });

  it("closes another tab without going anywhere", () => {
    const { state, next } = close(two(), "t1");
    expect(next).toBeNull();
    expect(urls(state)).toEqual(["/notes/W/b.md"]);
  });

  it("closes every other tab", () => {
    expect(urls(closeOthers(two(), "t2"))).toEqual(["/notes/W/b.md"]);
  });
});

describe("step", () => {
  it("goes round the ends", () => {
    expect(step(two(), 1)?.id).toBe("t1");
    expect(step(two(), -1)?.id).toBe("t1");
  });
});

describe("moved and forget", () => {
  it("takes a tab along when its note or folder moves", () => {
    let s = moved(two(), "/W/a.md", "/W/x/a 2.md");
    expect(urls(s)[0]).toBe("/notes/W/x/a%202.md");
    s = moved(s, "/W/x/", "/W/y/");
    expect(urls(s)[0]).toBe("/notes/W/y/a%202.md");
  });

  it("closes a background tab whose note went, and leaves the active one to the shell", () => {
    let s = follow(two(), at("k3", "/notes/W/b.md?beside=W/a.md", "REPLACE"), id);
    const gone = forget(s, (p) => p === "/W/a.md");
    expect(gone.closed.map((t) => t.url)).toEqual(["/notes/W/a.md"]);
    expect(urls(gone.state)).toEqual(["/notes/W/b.md?beside=W/a.md"]);
    s = forget(gone.state, (p) => p === "/W/b.md").state;
    expect(urls(s)).toEqual(["/notes/W/b.md?beside=W/a.md"]);
  });

  it("leaves only the left note of a background split whose right note went", () => {
    let s = follow(two(), at("k3", "/notes/W/c.md"), id);
    s = activate(s, "t1");
    s = follow(s, at("k4", "/notes/W/a.md?beside=W/b.md", "REPLACE"), id);
    s = activate(s, "t2");
    s = follow(s, at("k5", "/notes/W/c.md"), id);
    expect(urls(forget(s, (p) => p === "/W/b.md").state)).toEqual(["/notes/W/a.md", "/notes/W/c.md"]);
  });
});

describe("forgetVaults", () => {
  it("closes the background tabs of a vault gone, its views too", () => {
    let s = open(two(), "/calendar/W", id);
    s = open(s, "/notes/X/c.md", id);
    const { state, closed } = forgetVaults(s, new Set(["W"]));
    expect(closed.map((t) => t.url)).toEqual(["/notes/W/a.md", "/calendar/W"]);
    expect(urls(state)).toEqual(["/notes/W/b.md", "/notes/X/c.md"]);
  });

  it("names the vault of an address", () => {
    expect(vaultOfUrl("/notes/W%20x/a.md")).toBe("W x");
    expect(vaultOfUrl("/board/W")).toBe("W");
    expect(vaultOfUrl("/")).toBeNull();
  });
});
