// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TreeFolder } from "../api/notes";
import { setOfflineWrites } from "../offline/writing";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, user } from "../test/app";
import { cleanName, headingName, isUntitled, renameFromHeading, renameTarget, resetRenames } from "./nameFromHeading";

describe("isUntitled", () => {
  it.each(["/W/Untitled.md", "/W/untitled 2.md", "/W/Untitled 1.md", "/W/UNTITLED 12.md"])("takes %s for an untitled note", (path) => {
    expect(isUntitled(path)).toBe(true);
  });

  it.each(["/W/Untitled draft.md", "/W/Untitled 0.md", "/W/Untitled2.md", "/W/Markt.md", "/W/Untitled/plan.md"])("takes %s for a named one", (path) => {
    expect(isUntitled(path)).toBe(false);
  });
});

describe("headingName", () => {
  it.each([
    ["# Einkaufsliste\n\n- x", "Einkaufsliste"],
    ["---\ntitle: a\n---\n# Plan", "Plan"],
    ["Intro\n\n# Later", "Later"],
    ["# Plan\r\n\r\ntext", "Plan"],
    ["```\n# code\n```\n# Real", "Real"],
    ["~~~~\n# code\n~~~\n# still code\n~~~~\n# Real", "Real"],
    ["%%\n# hidden\n%%\n# Shown", "Shown"],
    ["# A %%note%% B", "A B"],
    ["# **Bold** [[Gemüse|Beet]] #", "Bold Beet"],
    ["   # Indented", "Indented"],
    ["# ==Tomaten== $x$", "Tomaten x"],
  ])("finds the name in %j", (content, name) => {
    expect(headingName(content)).toBe(name);
  });

  it.each([["# "], ["#\n# B"], ["Title\n==="], ["## Sub"], ["    # code"], ["#Title"], ["%% open\n# hidden"], ["Just text"]])("finds none in %j", (content) => {
    expect(headingName(content)).toBeNull();
  });
});

describe("cleanName", () => {
  it("drops the characters file systems and Obsidian refuse", () => {
    expect(cleanName('a/b\\c:d*e?f"g<h>i|j#k^l[m]n')).toBe("abcdefghijklmn");
  });

  it("collapses whitespace and strips dots and spaces at the ends", () => {
    expect(cleanName("  many   spaces  ")).toBe("many spaces");
    expect(cleanName("...hidden")).toBe("hidden");
    expect(cleanName(". .hidden")).toBe("hidden");
    expect(cleanName("ends with dots...")).toBe("ends with dots");
  });

  it("answers null when nothing is left", () => {
    expect(cleanName("?#")).toBeNull();
    expect(cleanName(" ... ")).toBeNull();
  });

  it("cuts at the last space within 100 characters, else at 100", () => {
    const words = Array.from({ length: 20 }, (_, i) => `word${String(i).padStart(2, "0")}`).join(" ");
    expect(words.length).toBeGreaterThan(100);
    const cut = cleanName(words)!;
    expect(cut).toBe(words.slice(0, words.lastIndexOf(" ", 100)));
    expect(cut.length).toBeLessThanOrEqual(100);
    expect(cleanName("x".repeat(120))).toBe("x".repeat(100));
  });

  it("counts characters, not UTF-16 units, and composes them", () => {
    expect(cleanName("🥕".repeat(120))).toBe("🥕".repeat(100));
    expect(cleanName("Gemüse")).toBe("Gemüse");
  });
});

const note = (path: string) => ({ name: path.slice(path.lastIndexOf("/") + 1), path, size: 1, kind: "note", mediaType: "text/markdown" });
const folder = (path: string, notes: string[], folders: TreeFolder[] = []): TreeFolder => ({
  name: path.slice(path.lastIndexOf("/") + 1),
  path,
  folders,
  notes: notes.map((n) => note(`${path}/${n}`)),
});
const home = (notes: string[], folders: TreeFolder[] = []) => folder("/Home", [], [folder("/Home/Garden", ["Untitled.md", ...notes], folders)]);

describe("renameTarget", () => {
  const untitled = "/Home/Garden/Untitled.md";

  it("names an untitled note after its heading, in its folder", () => {
    expect(renameTarget(untitled, "# Einkaufsliste", home([]))).toBe("/Home/Garden/Einkaufsliste.md");
  });

  it("counts on past names that are taken, ignoring case, folders included", () => {
    expect(renameTarget(untitled, "# Einkaufsliste", home(["einkaufsliste.md"]))).toBe("/Home/Garden/Einkaufsliste 2.md");
    expect(renameTarget(untitled, "# Einkaufsliste", home(["Einkaufsliste.md", "Einkaufsliste 2.md"]))).toBe("/Home/Garden/Einkaufsliste 3.md");
    expect(renameTarget(untitled, "# Einkaufsliste", home([], [folder("/Home/Garden/Einkaufsliste.md", [])]))).toBe("/Home/Garden/Einkaufsliste 2.md");
  });

  it("leaves a named note alone", () => {
    expect(renameTarget("/Home/Garden/Markt.md", "# Einkaufsliste", folder("/Home", [], [folder("/Home/Garden", ["Markt.md"])]))).toBeNull();
  });

  it("does nothing without a heading, or with an untitled one", () => {
    expect(renameTarget(untitled, "Einkaufsliste", home([]))).toBeNull();
    expect(renameTarget(untitled, "# ", home([]))).toBeNull();
    expect(renameTarget(untitled, "# Untitled", home([]))).toBeNull();
    expect(renameTarget(untitled, "# untitled 3", home([]))).toBeNull();
  });

  it("leaves a board's cards alone", () => {
    const work = (notes: string[]) => folder("/Work", [], [folder("/Work/Board", ["Untitled.md", ...notes])]);
    expect(renameTarget("/Work/Board/Untitled.md", "# Beet", work(["Board.md"]))).toBeNull();
    expect(renameTarget("/Work/Board/Untitled.md", "# Beet", work(["Plan.md"]))).toBe("/Work/Board/Beet.md");
  });
});

describe("renameFromHeading", () => {
  const UNTITLED = "/Home/Untitled.md";
  const tree = { damaged: 0, root: folder("/Home", ["Untitled.md"]) };

  function client() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    useSession.setState({ user });
    queryClient.setQueryData(["vaults"], [{ name: "Home", notes: 1, level: "owner" }]);
    queryClient.setQueryData(["tree", "Home"], tree);
    return queryClient;
  }

  /** Offline writes on, and no server to reach. */
  function offline() {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))),
    );
    setOfflineWrites({ vaultFor: () => null, written() {} });
  }

  afterEach(() => {
    setOfflineWrites(null);
    resetRenames();
    useEditor.getState().reset();
    useSession.getState().reset();
    vi.unstubAllGlobals();
  });

  it("offline, Done on an untitled note sends nothing, says nothing and leaves the tree as the copy answers it", async () => {
    const queryClient = client();
    offline();
    await renameFromHeading(queryClient, UNTITLED, "# Offline new\n");
    expect(fetch).not.toHaveBeenCalled();
    expect(useEditor.getState().renameProblem).toBeNull();
    expect(useEditor.getState().renaming).toEqual([]);
    expect(queryClient.getQueryData(["tree", "Home"])).toEqual(tree);
    expect(queryClient.getQueryState(["tree", "Home"])?.error).toBeNull();
  });

  /** The server once back: the tree, the vault list, and the moves asked for. */
  function online() {
    const moves: unknown[] = [];
    fakeApi({
      "GET /api/vaults/Home/tree": () => json(200, tree),
      "GET /api/vaults": () => json(200, [{ name: "Home", notes: 1, level: "owner" }]),
      "POST /api/move": async (r) => {
        const body = (await r.json()) as { to: string };
        moves.push(body);
        return json(200, { message: `Moved ${UNTITLED} to ${body.to}`, path: body.to, version: "v1" });
      },
    });
    return moves;
  }

  it("an untitled note given a Done offline is named from its heading once its changes have uploaded, with no Done again", async () => {
    const queryClient = client();
    offline();
    await renameFromHeading(queryClient, UNTITLED, "# Offline new\n");
    const moves = online();
    setOfflineWrites(null);
    await vi.waitFor(() => expect(moves).toEqual([{ from: UNTITLED, to: "/Home/Offline new.md", keepLinks: false, exact: true }]));
    await vi.waitFor(() => expect(useEditor.getState().renaming).toEqual([]));
    expect(useEditor.getState().renameProblem).toBeNull();
  });

  it("a Done online after that names it once, as any untitled note", async () => {
    const queryClient = client();
    offline();
    await renameFromHeading(queryClient, UNTITLED, "# Offline new\n");
    const moves = online();
    setOfflineWrites(null);
    await renameFromHeading(queryClient, UNTITLED, "# Offline new\n");
    await vi.waitFor(() => expect(useEditor.getState().renaming).toEqual([]));
    expect(moves).toHaveLength(1);
  });

  it("forgets a Done given offline when the renames are reset", async () => {
    const queryClient = client();
    offline();
    await renameFromHeading(queryClient, UNTITLED, "# Offline new\n");
    resetRenames();
    const moves = online();
    setOfflineWrites(null);
    await new Promise((r) => setTimeout(r, 20));
    expect(moves).toEqual([]);
  });
});
