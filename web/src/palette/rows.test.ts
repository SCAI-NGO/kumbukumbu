// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { TreeFolder, TreeNote, VaultView } from "../api/notes";
import { schemes } from "../theme/schemes";
import { commandRows, noteRows, staleNotes, vaultRows } from "./rows";

const note = (path: string, kind = "note") => ({ name: path.split("/").pop()!, path, size: 1, kind, mediaType: "text/markdown" });
const folder = (path: string, notes: TreeNote[], folders: TreeFolder[] = []): TreeFolder => ({ name: path.split("/").pop()!, path, notes, folders });

const off = { shared: false, marketplaces: false, external: false, fetching: false };

describe("commandRows", () => {
  it("offers the Skills tabs Shared and Marketplaces only where they are enabled", () => {
    const keys = (o: typeof off) => commandRows({ admin: false, ...o }).map((r) => r.key);
    expect(keys(off)).not.toContain("command:settings.skills.shared");
    expect(keys(off)).not.toContain("command:settings.skills.marketplaces");
    expect(keys({ ...off, shared: true })).toContain("command:settings.skills.shared");
    expect(keys({ ...off, marketplaces: true })).toContain("command:settings.skills.marketplaces");
  });

  it("offers Semantic search and Web fetching only where the server offers them", () => {
    const keys = commandRows({ ...off, admin: false }).map((r) => r.key);
    expect(keys).not.toContain("command:settings.external");
    expect(keys).not.toContain("command:settings.external.fetching");
    expect(commandRows({ ...off, admin: false, external: true }).find((r) => r.key === "command:settings.external")).toMatchObject({
      place: "Settings / Services",
      name: "Semantic search",
      run: { to: "/settings/services/semantic-search" },
    });
    expect(commandRows({ ...off, admin: false, fetching: true }).find((r) => r.key === "command:settings.external.fetching")).toMatchObject({
      place: "Settings / Data sources",
      name: "Web fetching",
      run: { to: "/settings/data-sources/web-fetching" },
    });
  });

  it("follows the settings navigation: General, This device and Account's tabs, Security's and Your data's keys kept for pinned rows", () => {
    const rows = commandRows({ ...off, admin: false });
    const at = (key: string) => rows.find((r) => r.key === `command:${key}`);
    expect(at("settings.editor")).toMatchObject({ place: "Settings / General", name: "Editor", run: { to: "/settings/general/editor" } });
    expect(at("settings.device")).toMatchObject({ place: "Settings / This device", name: "Overview", run: { to: "/settings/this-device/overview" } });
    expect(at("settings.device.danger")).toMatchObject({ place: "Settings / This device", name: "Danger", run: { to: "/settings/this-device/danger" } });
    expect(at("settings.security")).toMatchObject({ place: "Settings / Account", name: "Sign-in", run: { to: "/settings/account/sign-in" } });
    expect(at("settings.account.keys")).toMatchObject({ place: "Settings / Account", name: "Keys", run: { to: "/settings/account/keys" } });
    expect(at("settings.account.privacy")).toMatchObject({ place: "Settings / Account", name: "Privacy", run: { to: "/settings/account/privacy" } });
    expect(at("settings.data")).toMatchObject({ place: "Settings / Account", name: "Data", run: { to: "/settings/account/data" } });
  });

  it("opens What's on, Published, Callouts and Access history in the Me window", () => {
    const rows = commandRows({ ...off, admin: false });
    for (const [key, name, to] of [
      ["open.whatson", "What's on", "/me/whats-on"],
      ["open.published", "Published", "/me/published"],
      ["open.callouts", "Callouts", "/me/callouts"],
      ["open.access-history", "Access history", "/me/access-history"],
    ])
      expect(rows.find((r) => r.key === `command:${key}`)).toMatchObject({ place: "Me", name, run: { to } });
  });

  it("gives admin rows only to admins", () => {
    expect(commandRows({ ...off, admin: false }).some((r) => r.key.startsWith("command:admin."))).toBe(false);
    expect(commandRows({ ...off, admin: true }).find((r) => r.key === "command:admin.users")).toMatchObject({ place: "Settings / Admin", name: "Users", run: { to: "/settings/admin/users" } });
    expect(commandRows({ ...off, admin: true }).find((r) => r.key === "command:admin.server")).toMatchObject({ place: "Settings / Admin", name: "Server", run: { to: "/settings/admin/server" } });
  });

  it("has one colour-scheme row per scheme", () => {
    const rows = commandRows({ ...off, admin: false }).filter((r) => r.place === "Colour scheme");
    expect(rows.map((r) => r.run)).toEqual(schemes.map((s) => ({ scheme: s.id })));
    expect(rows[0].key).toBe(`command:scheme.${schemes[0].id}`);
  });

  it("splits a command into its group and name", () => {
    expect(commandRows({ ...off, admin: false }).find((r) => r.key === "command:settings.vaults")).toMatchObject({ group: "Commands", place: "Settings", name: "Vaults", run: { to: "/settings/vaults" } });
  });
});

describe("vaultRows", () => {
  it("gives the vault's own row her icon, and none to its views or to a vault without one", () => {
    const rows = vaultRows([{ name: "Work" } as VaultView, { name: "Diary" } as VaultView], { Work: "💼" });
    expect(rows.filter((r) => r.emoji).map((r) => [r.key, r.emoji])).toEqual([["vault:Work", "💼"]]);
  });

  it("marks the vault's own row with its kind, and her own vault with none (ADR 0174)", () => {
    const rows = vaultRows([{ name: "Work" } as VaultView, { name: "Team", shared: true } as VaultView, { name: "Garden", owner: "Alice" } as VaultView]);
    expect(rows.filter((r) => r.mark).map((r) => [r.key, r.mark])).toEqual([["vault:Team", "sharedByMe"], ["vault:Garden", "sharedWithMe"]]);
  });

  it("marks the vault's own row adult where its owner did (ADR 0186)", () => {
    const rows = vaultRows([{ name: "Work" } as VaultView, { name: "Story", adult: true } as VaultView]);
    expect(rows.filter((r) => r.adult).map((r) => r.key)).toEqual(["vault:Story"]);
  });

  it("lists the vault, its board, calendar, gallery and History hub", () => {
    const rows = vaultRows([{ name: "Work" } as VaultView]);
    expect(rows.map((r) => r.key)).toEqual(["vault:Work", "board:Work", "calendar:Work", "gallery:Work", "vault-history:Work"]);
    expect(rows.map((r) => r.place)).toEqual(["Vault", "Work", "Work", "Work", "Work"]);
    expect(rows[1].run).toEqual({ to: "/board/Work" });
    expect(rows[4]).toMatchObject({ name: "History…", run: { to: "/history/Work/changes" } });
    expect(rows[4].favourite).toBeUndefined();
  });
});

describe("noteRows", () => {
  it("lists notes only, none archived, with their place and favourite path inside the vault", () => {
    const root = folder("/Work", [note("/Work/plan.md"), note("/Work/shot.png", "image")], [
      folder("/Work/projects", [note("/Work/projects/Big plan.md")]),
      folder("/Work/_archive", [note("/Work/_archive/old.md")]),
    ]);
    const rows = noteRows("Work", root);
    expect(rows.map((r) => [r.name, r.place])).toEqual([["plan", "Work"], ["Big plan", "Work / projects"]]);
    expect(rows[1].favourite).toEqual({ kind: "note", vault: "Work", path: "projects/Big plan.md" });
    expect(rows[1].key).toBe("note:Work/projects/Big plan.md");
    expect(rows[1].run).toEqual({ to: "/notes/Work/projects/Big%20plan.md" });
  });

  it("carries an external note's source, for its mark", () => {
    const root = folder("/Work", [
      { ...note("/Work/Schiller.md"), source: true, external: "wikipedia" },
      { ...note("/Work/Attention.md"), source: true, external: "zotero" },
      note("/Work/plan.md"),
    ]);
    expect(noteRows("Work", root).map((r) => [r.name, r.source])).toEqual([["Schiller", "wikipedia"], ["Attention", "zotero"], ["plan", undefined]]);
  });
});

describe("staleNotes", () => {
  const work = folder("/Work", [note("/Work/plan.md")], [folder("/Work/_archive", [note("/Work/_archive/old.md")])]);
  const read = Date.parse("2026-11-18T10:00:00Z");
  const f = (vault: string, path: string, added = "2026-11-18T09:00:00Z") => ({ kind: "note", vault, path, added });

  it("names the note favourites missing from their vault's loaded tree, and nothing else", () => {
    const list = [f("Work", "plan.md"), f("Work", "gone.md"), f("Work", "_archive/old.md"), f("Home", "x.md"), { kind: "vault", vault: "Gone", added: "2026-11-18T09:00:00Z" }];
    expect(staleNotes(list, new Map([["Work", { tree: { damaged: 0, root: work }, at: read }]]))).toEqual(["note:Work/gone.md"]);
  });

  it("names none of a tree that leaves out notes that don't open", () => {
    expect(staleNotes([f("Work", "gone.md")], new Map([["Work", { tree: { damaged: 1, root: work }, at: read }]]))).toEqual([]);
  });

  it("names none added later than five minutes before the tree was read: another device's may not be in it yet", () => {
    const list = [f("Work", "new.md", "2026-11-18T09:55:01Z"), f("Work", "late.md", "2026-11-18T10:03:00Z"), f("Work", "old.md", "2026-11-18T09:54:59Z")];
    expect(staleNotes(list, new Map([["Work", { tree: { damaged: 0, root: work }, at: read }]]))).toEqual(["note:Work/old.md"]);
  });
});
