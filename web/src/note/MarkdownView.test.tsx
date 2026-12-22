// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { fakeApi, json } from "../test/app";
import type { LinkView } from "./wikiLinks";
import { useEditor } from "../state/editor";
import MarkdownView from "./MarkdownView";

const link = (line: number, raw: string, kind: string, path: string | null = null, candidates: string[] = []): LinkView => ({
  line,
  raw,
  target: raw.replace(/^!?\[\[/, "").replace(/(#|\|).*$|\]\]$/g, ""),
  kind,
  path,
  candidates,
});

const mdLink = (line: number, raw: string, kind: string, target: string, path: string | null = null, candidates: string[] = []): LinkView => ({
  line,
  raw,
  target,
  kind,
  path,
  candidates,
});

function show(
  source: string,
  links: LinkView[] = [],
  handlers: Partial<{ onToggleTask(line: number): void; onCreateMissing(target: string): void; onResolveComment(line: number): void }> = {},
  highlight: { lines: Set<number> | "all"; writer: string } | null = null,
  find: { query: string; current: number } | null = null,
) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <MarkdownView
          source={source}
          links={links}
          tasksDisabled={false}
          onToggleTask={handlers.onToggleTask ?? vi.fn()}
          onCreateMissing={handlers.onCreateMissing ?? vi.fn()}
          onResolveComment={handlers.onResolveComment}
          highlight={highlight}
          find={find}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/** Where a tap led, and the router state it took along: the lightbox's route is Task 13's, so a probe stands in. */
function Lightbox() {
  const location = useLocation();
  return <p data-testid="lightbox">{`${location.pathname} ${JSON.stringify(location.state)}`}</p>;
}

function showRouted(source: string, links: LinkView[], onCreateMissing = vi.fn()) {
  render(
    <MemoryRouter>
      <Routes>
        <Route
          path="/"
          element={<MarkdownView source={source} links={links} tasksDisabled={false} onToggleTask={vi.fn()} onCreateMissing={onCreateMissing} path="/Work/plan.md" />}
        />
        <Route path="/view/:vault/*" element={<Lightbox />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("MarkdownView", () => {
  it("renders H2 in mono, uppercase, in the accent colour", () => {
    show("## Goals\n\ntext");
    const h2 = screen.getByRole("heading", { level: 2, name: "Goals" });
    expect(h2).toHaveClass("font-mono", "uppercase", "text-accent-text");
  });

  it("links a resolved wiki link to its note, showing the alias or the target", () => {
    show("See [[plan]] and [[roadmap|the road]] or [[plan#Goals]].", [
      link(1, "[[plan]]", "note", "/Work/projects/plan.md"),
      link(1, "[[roadmap|the road]]", "note", "/Work/roadmap.md"),
      link(1, "[[plan#Goals]]", "note", "/Work/projects/plan.md"),
    ]);
    expect(screen.getByRole("link", { name: "plan" })).toHaveAttribute("href", "/notes/Work/projects/plan.md");
    expect(screen.getByRole("link", { name: "the road" })).toHaveAttribute("href", "/notes/Work/roadmap.md");
    expect(screen.getByRole("link", { name: "plan › Goals" })).toHaveAttribute("href", "/notes/Work/projects/plan.md");
  });

  it("links a heading as the link list inserts it, its marks and the characters a link can't hold left out", () => {
    show("[[Roadmap#The roadmap]] [[Roadmap#C notes x]] [[Roadmap#ab x]]", [
      link(1, "[[Roadmap#The roadmap]]", "note", "/Work/Roadmap.md"),
      link(1, "[[Roadmap#C notes x]]", "note", "/Work/Roadmap.md"),
      link(1, "[[Roadmap#ab x]]", "note", "/Work/Roadmap.md"),
    ]);
    for (const heading of ["The roadmap", "C notes x", "ab x"]) {
      expect(screen.getByRole("link", { name: `Roadmap › ${heading}` })).toHaveAttribute("href", "/notes/Work/Roadmap.md");
    }
  });

  it("links a heading with Markdown marks in it, as Obsidian's completion writes it", () => {
    show("See [[Roadmap#The **road**map]], [[Roadmap#An _easy_ way|the way]] and [[Roadmap#Use `kumbu` ~~now~~]].", [
      link(1, "[[Roadmap#The **road**map]]", "note", "/Work/Roadmap.md"),
      link(1, "[[Roadmap#An _easy_ way|the way]]", "note", "/Work/Roadmap.md"),
      link(1, "[[Roadmap#Use `kumbu` ~~now~~]]", "note", "/Work/Roadmap.md"),
    ]);
    expect(screen.getByRole("link", { name: "Roadmap › The **road**map" })).toHaveAttribute("href", "/notes/Work/Roadmap.md");
    expect(screen.getByRole("link", { name: "the way" })).toHaveAttribute("href", "/notes/Work/Roadmap.md");
    expect(screen.getByRole("link", { name: "Roadmap › Use `kumbu` ~~now~~" })).toHaveAttribute("href", "/notes/Work/Roadmap.md");
    expect(screen.queryByText(/\[\[/)).not.toBeInTheDocument();
  });

  it("leaves marks alone where no wiki link closes on their line", () => {
    show("Open [[Roadmap#The **road**\nmap]] and [[an **open** one", []);
    expect(screen.getAllByText("road")[0].tagName).toBe("STRONG");
    expect(screen.getByText("open").tagName).toBe("STRONG");
  });

  it("maps each link to the API's result by line and occurrence, not by its name", () => {
    // The same text on two lines can resolve differently (the API is the authority, e.g. after a move).
    show("[[x]] and [[x]]\n\n[[x]]", [
      link(1, "[[x]]", "note", "/V/a/x.md"),
      link(1, "[[x]]", "not_found"),
      link(3, "[[x]]", "note", "/V/b/x.md"),
    ]);
    const links = screen.getAllByRole("link", { name: "x" });
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/notes/V/a/x.md", "/notes/V/b/x.md"]);
    expect(screen.getByRole("button", { name: "Create the note “x”" })).toBeInTheDocument();
  });

  it("shows a missing link dashed and muted, and creates it on tap", async () => {
    const onCreateMissing = vi.fn();
    show("Next: [[new idea]]", [link(1, "[[new idea]]", "not_found")], { onCreateMissing });
    const missing = screen.getByRole("button", { name: "Create the note “new idea”" });
    expect(missing).toHaveClass("decoration-dashed", "text-muted");
    await userEvent.click(missing);
    expect(onCreateMissing).toHaveBeenCalledWith("new idea");
  });

  describe("an ambiguous link", () => {
    const ambiguous = () => show("[[plan]]", [link(1, "[[plan]]", "ambiguous", null, ["/V/a/plan.md", "/V/b/c/plan.md"])]);

    it("is a button with the candidate count, and opens nothing until tapped", () => {
      ambiguous();
      expect(screen.queryByRole("link")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /plan/ })).toHaveTextContent("2 notes");
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("lists every candidate with its folder, and following one closes the dialog", async () => {
      ambiguous();
      await userEvent.click(screen.getByRole("button", { name: /plan/ }));
      const dialog = screen.getByRole("dialog", { name: "Several notes match “plan”" });
      const [first, second] = within(dialog).getAllByRole("link");
      expect(first).toHaveAttribute("href", "/notes/V/a/plan.md");
      expect(first).toHaveTextContent("V / a");
      expect(second).toHaveAttribute("href", "/notes/V/b/c/plan.md");
      expect(second).toHaveTextContent("V / b / c");
      expect(first).toHaveClass("min-h-11");
      // The end of a deep path is where candidates differ: the folder wraps, it is never cut.
      expect(within(first).getByText("V / a")).not.toHaveClass("truncate");

      await userEvent.click(second);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("closes on Cancel and on Escape, giving focus back to the link", async () => {
      ambiguous();
      const opener = screen.getByRole("button", { name: /plan/ });
      await userEvent.click(opener);
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(opener).toHaveFocus();

      await userEvent.click(opener);
      await userEvent.keyboard("{Escape}");
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("never turns a link into a cross-vault one: without the API's answer it stays text", () => {
    show("[[Other/plan]]", []);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText("Other/plan")).toBeInTheDocument();
  });

  it("leaves wiki links in code alone", () => {
    show("`[[plan]]`\n\n```\n[[plan]]\n```", []);
    expect(screen.getAllByText("[[plan]]")).toHaveLength(2);
  });

  describe("a Markdown link", () => {
    it("opens the note a Markdown link resolves to", () => {
      show("See [the plan](/Work/plan.md) and [x](https://x.org).", [mdLink(1, "[the plan](/Work/plan.md)", "note", "/Work/plan.md", "/Work/projects/plan.md")]);
      expect(screen.getByRole("link", { name: "the plan" })).toHaveAttribute("href", "/notes/Work/projects/plan.md");
      const x = screen.getByRole("link", { name: "x" });
      expect(x).toHaveAttribute("href", "https://x.org");
      expect(x).toHaveAttribute("target", "_blank");
    });

    it("matches Markdown links by line and occurrence", () => {
      show("[p](plan.md) and [p](plan.md)", [mdLink(1, "[p](plan.md)", "note", "plan.md", "/V/a/plan.md"), mdLink(1, "[p](plan.md)", "not_found", "plan.md")]);
      expect(screen.getAllByRole("link", { name: "p" }).map((a) => a.getAttribute("href"))).toEqual(["/notes/V/a/plan.md"]);
      expect(screen.getByRole("button", { name: "Create the note “plan.md”" })).toBeInTheDocument();
    });

    it("asks which note an ambiguous Markdown link means", async () => {
      show("[the plan](plan.md)", [mdLink(1, "[the plan](plan.md)", "ambiguous", "plan.md", null, ["/V/a/plan.md", "/V/b/plan.md"])]);
      const opener = screen.getByRole("button", { name: /the plan/ });
      expect(opener).toHaveTextContent("2 notes");
      await userEvent.click(opener);
      const hrefs = within(screen.getByRole("dialog")).getAllByRole("link").map((a) => a.getAttribute("href"));
      expect(hrefs).toEqual(["/notes/V/a/plan.md", "/notes/V/b/plan.md"]);
    });

    it("creates the note a missing Markdown link names", async () => {
      const onCreateMissing = vi.fn();
      show("Next: [new](/Work/new.md)", [mdLink(1, "[new](/Work/new.md)", "not_found", "/Work/new.md")], { onCreateMissing });
      await userEvent.click(screen.getByRole("button", { name: "Create the note “/Work/new.md”" }));
      expect(onCreateMissing).toHaveBeenCalledWith("/Work/new.md");
    });

    it("keeps a Markdown link the answer doesn't have as plain text", () => {
      show("[p](plan.md)", []);
      expect(screen.queryByRole("link")).not.toBeInTheDocument();
      expect(screen.getByText("p")).toBeInTheDocument();
    });

    it("finds a Markdown link below blanked front matter by the note's own line and raw", () => {
      show('\n\n\nSee [p](<my plan.md> "title")', [mdLink(4, '[p](<my plan.md> "title")', "note", "my plan.md", "/V/my plan.md")]);
      expect(screen.getByRole("link", { name: "p" })).toHaveAttribute("href", "/notes/V/my%20plan.md");
    });
  });

  it("opens a network-path link (//host) in a new tab, like any external link", () => {
    show("[x](//host.example/a)");
    const a = screen.getByRole("link", { name: "x" });
    expect(a).toHaveAttribute("target", "_blank");
    expect(a.getAttribute("rel")).toContain("noopener");
  });

  describe("lists", () => {
    const bulleted = (li: HTMLElement) => li.closest("ul")!.classList.contains("list-disc") && !li.classList.contains("list-none");

    it("keeps the bullets of ordinary items in a list that also has a task", () => {
      show("- eins\n\n- [x] zwei");
      const [eins, zwei] = screen.getAllByRole("listitem");
      expect(bulleted(eins)).toBe(true);
      expect(bulleted(zwei)).toBe(false);
      expect(screen.getByRole("checkbox", { name: "zwei" })).toBeInTheDocument();
    });

    it("gives only the ordinary item of a tight mixed list a bullet", () => {
      show("- a\n- [ ] b");
      const [a, b] = screen.getAllByRole("listitem");
      expect(bulleted(a)).toBe(true);
      expect(bulleted(b)).toBe(false);
    });

    it("shows a list of only tasks without bullets", () => {
      show("- [ ] a\n- [x] b");
      const list = screen.getByRole("list");
      expect(list).toHaveClass("list-none");
      expect(list).not.toHaveClass("list-disc");
      for (const li of screen.getAllByRole("listitem")) expect(bulleted(li)).toBe(false);
    });
  });

  it("toggles a task by its source line", async () => {
    const onToggleTask = vi.fn();
    show("# Plan\n\n- [ ] write\n- [x] read", [], { onToggleTask });
    const read = screen.getByRole("checkbox", { name: "read" });
    expect(read).toHaveAttribute("aria-checked", "true");
    await userEvent.click(screen.getByRole("checkbox", { name: "write" }));
    expect(onToggleTask).toHaveBeenCalledWith(3);
    await userEvent.click(read);
    expect(onToggleTask).toHaveBeenLastCalledWith(4);
  });

  it("toggles a task of a list nested on the same line (`1. - [ ]`) by its line", async () => {
    const onToggleTask = vi.fn();
    show("# Tests\n\n1. - [X] **First.** Passes.\n2. - [ ] **Second.** Passes.", [], { onToggleTask });
    const second = screen.getAllByRole("checkbox")[1];
    expect(second).toHaveAttribute("aria-checked", "false");
    await userEvent.click(second);
    expect(onToggleTask).toHaveBeenCalledWith(4);
  });

  it("shows raw HTML as text and never renders it", () => {
    show('<script>alert(1)</script>\n\nA <b onclick="x()">bold</b> word');
    expect(document.querySelector("script, b")).toBeNull();
    expect(screen.getByText("<script>alert(1)</script>")).toBeInTheDocument();
  });

  it("opens external links in a new tab without opener or referrer", () => {
    show("[site](https://example.org) and [bad](javascript:alert(1))");
    const site = screen.getByRole("link", { name: "site" });
    expect(site).toHaveAttribute("target", "_blank");
    expect(site).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByText("bad").closest("a")?.getAttribute("href") ?? "").not.toMatch(/javascript/);
  });

  it("scrolls to a footnote in the page, leaving the URL as it is", () => {
    const scrolled: string[] = [];
    // jsdom has no scrollIntoView.
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.id);
    };
    onTestFinished(() => void delete (Element.prototype as Partial<Element>).scrollIntoView);
    show("Text.[^Grüße]\n\n[^Grüße]: The note.");
    const ref = screen.getByRole("link", { name: "1" });
    expect(fireEvent.click(ref)).toBe(false);
    // Each view prefixes its footnote ids of its own (`user-content-r0-`).
    expect(scrolled).toEqual([expect.stringMatching(/^user-content-.*fn-gr%C3%BCsse$/)]);
    const back = screen.getByRole("link", { name: /back to reference/i });
    expect(fireEvent.click(back)).toBe(false);
    expect(scrolled).toEqual([expect.stringMatching(/fn-gr%C3%BCsse$/), expect.stringMatching(/^user-content-.*fnref-gr%C3%BCsse$/)]);
  });

  it("does not load images; it names them instead", () => {
    show("![a chart](https://tracker.example/pixel.png)");
    expect(document.querySelector("img")).toBeNull();
    expect(within(document.body).getByText(/a chart/)).toBeInTheDocument();
  });

  it("maps the server's real answer: embeds, headings of this note and aliases with a heading", () => {
    // As GET /api/links answered for this text on the local stack (frontmatter lines left empty, as NoteView does).
    const source = "\n\n\n# T\n- [ ] a [[zzmissing]] and `[[code]]` [[zzmissing]]\n[[t9probe#H|al]] ![[img.png]] [[#Self]]";
    show(source, [
      { line: 5, raw: "[[zzmissing]]", target: "zzmissing", kind: "not_found", path: null, candidates: [] },
      { line: 5, raw: "[[zzmissing]]", target: "zzmissing", kind: "not_found", path: null, candidates: [] },
      { line: 6, raw: "[[t9probe#H|al]]", target: "t9probe", kind: "note", path: "/Demo/t9probe.md", candidates: [] },
      { line: 6, raw: "![[img.png]]", target: "img.png", kind: "attachment", path: null, candidates: [] },
      { line: 6, raw: "[[#Self]]", target: "", kind: "self", path: "/Demo/t9probe.md", candidates: [] },
    ]);
    expect(screen.getAllByRole("button", { name: "Create the note “zzmissing”" })).toHaveLength(2);
    expect(screen.getByText("[[code]]")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "al" })).toHaveAttribute("href", "/notes/Demo/t9probe.md");
    expect(screen.getByText("img.png")).not.toHaveAttribute("href");
    expect(screen.getByText("Self")).toBeInTheDocument();
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });

  it("marks a link to an article with its source's W, and leaves a link to her own note as it is", () => {
    show("[[Friedrich Schiller]] and [[plan]]", [
      { ...link(1, "[[Friedrich Schiller]]", "note", "/V/Friedrich Schiller.md"), external: "wikipedia" },
      link(1, "[[plan]]", "note", "/V/plan.md"),
    ]);
    const article = screen.getByRole("link", { name: /^Friedrich Schiller\s*Wikipedia article$/ });
    expect(article).toHaveClass("link-external-note");
    expect(within(article).getByRole("img", { name: "Wikipedia article" })).toHaveTextContent("W");
    const mine = screen.getByRole("link", { name: "plan" });
    expect(mine).not.toHaveClass("link-external-note");
    expect(within(mine).queryByRole("img")).toBeNull();
  });

  it("matches links whose backslash escapes Markdown took out, as in an Obsidian table", () => {
    // The server's raw keeps the backslashes; the rendered text has none.
    show("| Note | Why |\n| --- | --- |\n| [[plan\\|the plan]] | [[a\\_b]] |", [
      { line: 3, raw: "[[plan\\|the plan]]", target: "plan", kind: "note", path: "/V/plan.md", candidates: [] },
      { line: 3, raw: "[[a\\_b]]", target: "a\\_b", kind: "not_found", path: null, candidates: [] },
    ]);
    expect(screen.getByRole("link", { name: "the plan" })).toHaveAttribute("href", "/notes/V/plan.md");
    expect(screen.getByRole("button", { name: "Create the note “a\\_b”" })).toBeInTheDocument();
  });

  it("tints the blocks whose source lines changed, with the writer's name", () => {
    show("# Title\n\nkept\n\nnew text\n\n- one\n- two changed", [], {}, { lines: new Set([5, 8]), writer: "liz" });
    const tinted = [...document.querySelectorAll("[data-changed]")];
    expect(tinted.map((e) => e.textContent)).toEqual(["new text", "two changed"]);
    expect(tinted.every((e) => e.getAttribute("data-writer") === "liz")).toBe(true);
  });

  it("tints every block of a note the agent wrote from the start", () => {
    show("# Title\n\ntext\n\n- [ ] task", [], {}, { lines: "all", writer: "liz" });
    expect([...document.querySelectorAll("[data-changed]")].map((e) => e.tagName)).toEqual(["H1", "P", "LI"]);
  });

  it("tints nothing without highlights", () => {
    show("# Title\n\ntext");
    expect(document.querySelector("[data-changed]")).toBeNull();
  });
});

describe("Callouts", () => {
  const callouts = () => [...document.querySelectorAll<HTMLElement>("[data-callout]")];

  it("renders `> [!type] Title` as a box with its title and body, and a plain quote as a quote", () => {
    show("> [!warning] Mind the **gap**\n> Body text\n> more\n\n> just a quote");
    const [box] = callouts();
    expect(box.tagName).toBe("ASIDE");
    expect(box).toHaveAttribute("data-callout", "warning");
    expect(box.querySelector("[data-callout-title]")).toHaveTextContent("Mind the gap");
    expect(within(box).getByText("gap").tagName).toBe("STRONG");
    expect(box).toHaveTextContent(/Body text\s*more/);
    expect(box).not.toHaveTextContent("[!warning]");
    expect(document.querySelector("blockquote")).toHaveTextContent("just a quote");
    expect(callouts()).toHaveLength(1);
  });

  it("names an untitled callout after its type, and gives aliases and unknown types a known look", () => {
    show("> [!tip]\n> Use it.\n\n> [!caution] Careful\n\n> [!whatever] Odd\n\n> [!QUOTE]\n> Said.");
    expect(callouts().map((c) => c.dataset.callout)).toEqual(["tip", "warning", "note", "quote"]);
    expect(callouts()[0].querySelector("[data-callout-title]")).toHaveTextContent(/^Tip$/);
    expect(callouts()[3].querySelector("[data-callout-title]")).toHaveTextContent(/^Quote$/);
  });

  it("folds `+` (open) and `-` (shut) callouts as details, toggled by their title", async () => {
    show("> [!note]+ Open one\n> Inside A\n\n> [!danger]- Shut one\n> Inside B");
    const [open, shut] = callouts();
    expect(open.tagName).toBe("DETAILS");
    expect(open).toHaveAttribute("open");
    expect(shut).not.toHaveAttribute("open");
    expect(shut).toHaveAttribute("data-callout", "danger");
    const summary = shut.querySelector("summary")!;
    expect(summary).toHaveTextContent("Shut one");
    await userEvent.click(summary);
    expect(shut).toHaveAttribute("open");
  });

  it("resolves wiki links in a callout's title and body on their lines", () => {
    show("> [!info] See [[plan]]\n> and [[roadmap]]", [link(1, "[[plan]]", "note", "/W/plan.md"), link(2, "[[roadmap]]", "note", "/W/roadmap.md")]);
    expect(screen.getByRole("link", { name: "plan" })).toHaveAttribute("href", "/notes/W/plan.md");
    expect(screen.getByRole("link", { name: "roadmap" })).toHaveAttribute("href", "/notes/W/roadmap.md");
  });

  it("offers Resolve on an open comment's title row and Reopen on a resolved one, each on its first line", async () => {
    const onResolveComment = vi.fn();
    show('Text.\n\n> [!comment] "Text."\n> @bob, look?\n\n> [!comment]- Done\n> ok', [], { onResolveComment });
    const [open, resolved] = callouts();
    expect(open.querySelector("[data-callout-title]")).toHaveTextContent('"Text."');
    await userEvent.click(within(open).getByRole("button", { name: "Resolve" }));
    expect(onResolveComment).toHaveBeenCalledWith(3);
    await userEvent.click(within(resolved).getByRole("button", { name: "Reopen" }));
    expect(onResolveComment).toHaveBeenLastCalledWith(6);
    // The tap resolves; it doesn't unfold the comment.
    expect(resolved).not.toHaveAttribute("open");
  });

  it("offers no Resolve where the note can't be written, nor on other callouts", () => {
    show("> [!comment]\n> Hm");
    expect(callouts()[0].querySelector("[data-callout-title]")).toHaveTextContent(/^Comment$/);
    expect(screen.queryByRole("button", { name: "Resolve" })).toBeNull();
    cleanup();
    show("> [!note] A note", [], { onResolveComment: vi.fn() });
    expect(screen.queryByRole("button", { name: "Resolve" })).toBeNull();
  });
});

describe("MarkdownView: attachments", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("renders a vault image embed as a chip that opens the lightbox", async () => {
    const source = "Before\n\n![[shot.png]]\n\nSee [[report.pdf]] and ![](/Screenshots/shot.png) and [[shot.png]].";
    showRouted(source, [
      link(3, "![[shot.png]]", "attachment", "/Work/Screenshots/shot.png"),
      link(5, "[[report.pdf]]", "attachment", "/Work/report.pdf"),
      mdLink(5, "![](/Screenshots/shot.png)", "attachment", "/Screenshots/shot.png", "/Work/Screenshots/shot.png"),
      link(5, "[[shot.png]]", "attachment", "/Work/Screenshots/shot.png"),
    ]);
    expect(document.querySelector("img")).toBeNull();
    const images = screen.getAllByRole("link", { name: "Open the image shot.png" });
    expect(images).toHaveLength(3);
    expect(images[0]).toHaveAttribute("href", "/view/Work/Screenshots/shot.png");
    expect(screen.getByRole("link", { name: "Open the PDF report.pdf" })).toHaveAttribute("href", "/view/Work/report.pdf");

    await userEvent.click(screen.getByRole("link", { name: "Open the PDF report.pdf" }));
    // The note's attachments in the order they appear, each once: the lightbox pages through them; and the note, for a description to go into.
    expect(screen.getByTestId("lightbox")).toHaveTextContent('/view/Work/report.pdf {"paths":["/Work/Screenshots/shot.png","/Work/report.pdf"],"note":"/Work/plan.md"}');
  });

  it("expands an embedded image inline on request, and the device remembers it for the note", async () => {
    const { createObjectURL } = URL;
    URL.createObjectURL = vi.fn(() => "blob:shot");
    onTestFinished(() => {
      URL.createObjectURL = createObjectURL;
      localStorage.clear();
    });
    const fetch = fakeApi({ "GET /api/files/Work/Screenshots/shot.png": () => new Response(new Blob(["png"]), { status: 200 }) });
    const source = "![[shot.png]]\n\nSee [[shot.png]].";
    const links = [link(1, "![[shot.png]]", "attachment", "/Work/Screenshots/shot.png"), link(3, "[[shot.png]]", "attachment", "/Work/Screenshots/shot.png")];
    showRouted(source, links);
    // Only the embed offers it; collapsed, nothing is fetched.
    const expand = screen.getByRole("button", { name: "Show the image shot.png here" });
    expect(screen.getAllByRole("button", { name: /^Show the image/ })).toHaveLength(1);
    expect(expand).toHaveAttribute("aria-expanded", "false");
    expect(fetch).not.toHaveBeenCalled();

    await userEvent.click(expand);
    const image = await screen.findByRole("img", { name: "shot.png" });
    expect(image).toHaveAttribute("src", "blob:shot");
    // The picture opens the lightbox, as the chip does.
    expect(image.closest("a")).toHaveAttribute("href", "/view/Work/Screenshots/shot.png");
    expect(screen.getByRole("button", { name: "Hide the image shot.png" })).toHaveAttribute("aria-expanded", "true");

    cleanup();
    showRouted(source, links);
    expect(await screen.findByRole("img", { name: "shot.png" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Hide the image shot.png" }));
    expect(screen.queryByRole("img")).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it("sizes an embedded image as Obsidian does, shown unfolded, named by its file (W5)", async () => {
    const { createObjectURL } = URL;
    URL.createObjectURL = vi.fn(() => "blob:shot");
    onTestFinished(() => {
      URL.createObjectURL = createObjectURL;
      localStorage.clear();
    });
    fakeApi({ "GET /api/files/Work/Screenshots/shot.png": () => new Response(new Blob(["png"]), { status: 200 }) });
    const source = "![[shot.png|300]]\n\n![[shot.png|200x100]]\n\n![Pump|120](/Screenshots/shot.png)";
    showRouted(source, [
      link(1, "![[shot.png|300]]", "attachment", "/Work/Screenshots/shot.png"),
      link(3, "![[shot.png|200x100]]", "attachment", "/Work/Screenshots/shot.png"),
      mdLink(5, "![Pump|120](/Screenshots/shot.png)", "attachment", "/Screenshots/shot.png", "/Work/Screenshots/shot.png"),
    ]);
    expect(screen.getAllByRole("link", { name: "Open the image shot.png" })[0]).toHaveTextContent(/^shot\.png$/);
    const images = await screen.findAllByRole("img", { name: "shot.png" });
    expect(images).toHaveLength(3);
    expect(images[0].closest("[data-size]")).toHaveStyle({ width: "300px" });
    expect(images[1].closest("[data-size]")).toHaveStyle({ width: "200px", height: "100px" });
    expect(images[2].closest("[data-size]")).toHaveStyle({ width: "120px" });
    // Folded by hand, it stays folded on this device.
    await userEvent.click(screen.getAllByRole("button", { name: "Hide the image shot.png" })[0]);
    expect(screen.getAllByRole("img")).toHaveLength(2);
  });

  it("draws an embedded SVG in the page when it is unfolded, rebuilt without what could run", async () => {
    onTestFinished(() => localStorage.clear());
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><title>Cooling loop</title><script>alert(1)</script><rect width="10" height="10" fill="currentColor" onclick="alert(2)"/></svg>';
    fakeApi({ "GET /api/files/Work/loop.svg": () => new Response(svg, { status: 200, headers: { "Content-Type": "image/svg+xml" } }) });
    showRouted("![[loop.svg]]", [link(1, "![[loop.svg]]", "attachment", "/Work/loop.svg")]);

    await userEvent.click(screen.getByRole("button", { name: "Show the image loop.svg here" }));
    const drawing = await screen.findByRole("img", { name: "Cooling loop" });
    expect(drawing.tagName).toBe("svg");
    expect(drawing.querySelector("rect")).toHaveAttribute("fill", "currentColor");
    expect(drawing.querySelector("rect")).not.toHaveAttribute("onclick");
    expect(document.querySelector("script, img")).toBeNull();
    // The drawing opens the lightbox, as a picture does.
    expect(drawing.closest("a")).toHaveAttribute("href", "/view/Work/loop.svg");
  });

  it("shows an SVG whose <use> elements fan out past what a browser can draw as a calm placeholder, never as an image", async () => {
    onTestFinished(() => localStorage.clear());
    // Ten levels, each using the one below ten times: ten billion elements, which an <img> would try to draw.
    const levels = Array.from({ length: 10 }, (_, i) => `<g id="l${i + 1}">${`<use href="#l${i}"/>`.repeat(10)}</g>`).join("");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"><defs><g id="l0"><rect width="1" height="1"/></g>${levels}</defs><use href="#l10"/></svg>`;
    fakeApi({ "GET /api/files/Work/fan.svg": () => new Response(svg, { status: 200, headers: { "Content-Type": "image/svg+xml" } }) });
    showRouted("![[fan.svg]]", [link(1, "![[fan.svg]]", "attachment", "/Work/fan.svg")]);

    await userEvent.click(screen.getByRole("button", { name: "Show the image fan.svg here" }));
    expect(await screen.findByText("This drawing is too complex to show here.")).toBeInTheDocument();
    expect(document.querySelector("img, svg use")).toBeNull();
  });

  it("offers no inline image for an embedded PDF or file", () => {
    showRouted("![[report.pdf]] ![[data.xlsx]]", [link(1, "![[report.pdf]]", "attachment", "/Work/report.pdf"), link(1, "![[data.xlsx]]", "attachment", "/Work/data.xlsx")]);
    expect(screen.queryByRole("button", { name: /^Show the/ })).toBeNull();
  });

  it("keeps an external image a placeholder and fetches nothing", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    showRouted("![a chart](https://tracker.example/pixel.png)", []);
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByText("[image: a chart]")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("shows a missing attachment like a missing note, without offering to create a note", async () => {
    const onCreateMissing = vi.fn();
    showRouted("[[gone]] ![[pic.png]] ![](/x/old.PDF)", [
      link(1, "[[gone]]", "not_found"),
      link(1, "![[pic.png]]", "not_found"),
      mdLink(1, "![](/x/old.PDF)", "not_found", "/x/old.PDF"),
    ], onCreateMissing);
    const note = screen.getByRole("button", { name: "Create the note “gone”" });
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.queryByRole("link")).toBeNull();
    const picture = screen.getByText("pic.png");
    for (const cls of ["text-muted", "underline", "decoration-dim", "decoration-dashed"]) {
      expect(note).toHaveClass(cls);
      expect(picture).toHaveClass(cls);
    }
    expect(screen.getByText("old.PDF")).toHaveClass("decoration-dashed");
    await userEvent.click(picture);
    expect(onCreateMissing).not.toHaveBeenCalled();
  });

  it("offers a note for a missing file of no known format, as the server can't tell it from a note's name", async () => {
    const onCreateMissing = vi.fn();
    showRouted("[[report.docx]]", [link(1, "[[report.docx]]", "not_found")], onCreateMissing);
    await userEvent.click(screen.getByRole("button", { name: "Create the note “report.docx”" }));
    expect(onCreateMissing).toHaveBeenCalledWith("report.docx");
  });

  it("shows a file, embedded or linked, as a chip with a download, never as an image", async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    showRouted("![[data.xlsx]]\n\nSee [[Makefile]].", [link(1, "![[data.xlsx]]", "attachment", "/Work/data.xlsx"), link(3, "[[Makefile]]", "attachment", "/Work/Makefile")]);
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByRole("link", { name: "Open the file data.xlsx" })).toHaveAttribute("href", "/view/Work/data.xlsx");
    expect(screen.getByRole("link", { name: "Open the file Makefile" })).toHaveAttribute("href", "/view/Work/Makefile");

    await userEvent.click(screen.getByRole("button", { name: "Download data.xlsx" }));
    expect((click.mock.contexts[0] as HTMLAnchorElement).getAttribute("href")).toBe("/api/files/Work/data.xlsx?download=1");
    click.mockRestore();
  });

  it("offers to create a missing link's note unless it names an image or PDF, dots in its name or not", async () => {
    const onCreateMissing = vi.fn();
    showRouted("[[Project v1.2]] [[report.docx]]", [link(1, "[[Project v1.2]]", "not_found"), link(1, "[[report.docx]]", "not_found")], onCreateMissing);
    await userEvent.click(screen.getByRole("button", { name: "Create the note “Project v1.2”" }));
    expect(onCreateMissing).toHaveBeenCalledWith("Project v1.2");
    expect(screen.getByRole("button", { name: "Create the note “report.docx”" })).toBeInTheDocument();
  });
});

describe("tags in the text", () => {
  afterEach(() => useEditor.getState().reset());

  it("shows an inline #tag as a chip that opens the search filtered by it", async () => {
    show("# Title\n\nNotes on #research and #project/kumbu.\n");
    const chip = screen.getByRole("button", { name: "Notes tagged #research" });
    expect(chip).toHaveTextContent("#research");
    expect(screen.getByRole("button", { name: "Notes tagged #project/kumbu" })).toBeInTheDocument();

    await userEvent.click(chip);
    expect(useEditor.getState().searchTag).toBe("research");
    expect(useEditor.getState().overlay).toBe("search");
  });

  it("leaves headings, code, links, numbers and escaped tags as written", () => {
    show("# Heading\n\n`#code` and [x](https://example.org/#part) #123 \\#escaped word#tag *#emphasis* [see #linked](/x.md)\n\n```\n#fenced\n```\n");
    expect(screen.queryByRole("button", { name: /^Notes tagged/ })).not.toBeInTheDocument();
    expect(screen.getByText("#code")).toBeInTheDocument();
    expect(screen.getByText("#fenced")).toBeInTheDocument();
  });
});

describe("highlights and comments", () => {
  const marks = () => [...document.querySelectorAll<HTMLElement>("mark[data-highlight]")];

  it("hides comments before it looks for highlights", () => {
    show("%%==%% text ==x==");
    expect(marks().map((m) => m.textContent)).toEqual(["x"]);
    expect(screen.getByText(/text/).tagName).toBe("P");
  });

  it("matches a long line of openers without a closer in linear time", () => {
    const started = performance.now();
    show("==a ".repeat(20000));
    expect(performance.now() - started).toBeLessThan(1500);
    expect(marks()).toHaveLength(0);
  });

  it("leaves == in a bare URL alone, and reads a %% in one as the fair copy does", () => {
    show("See https://x.com/a%%20b and more %% after\n\nAnd https://x.com/?a==b== too");
    expect(screen.getByRole("link", { name: "https://x.com/a" })).toHaveAttribute("href", "https://x.com/a");
    expect(document.body).not.toHaveTextContent(/20b|more/);
    expect(document.body).toHaveTextContent("after");
    expect(screen.getByRole("link", { name: "https://x.com/?a==b==" })).toBeInTheDocument();
    expect(marks()).toHaveLength(0);
  });

  it("keeps escaped delimiters as written, and reads an escaped %% as the fair copy does", () => {
    show("\\==x== and \\=\\=y\\=\\=\n\n\\%%a\\%% and \\%\\%b\\%\\%\n\n\\\\==z==");
    expect(document.body).toHaveTextContent("==x== and ==y==");
    // `\%%` opens a comment, `\%\%` doesn't.
    expect(document.body).not.toHaveTextContent(/%%a/);
    expect(document.body).toHaveTextContent("and %%b%%");
    // An escaped backslash escapes no delimiter.
    expect(marks().map((m) => m.textContent)).toEqual(["z"]);
  });

  it("drops an empty item inside a comment, and keeps one outside", () => {
    show("%%\n\n- \n- one\n\n%%\n\n- \n- kept");
    expect(screen.getAllByRole("listitem").map((li) => li.textContent?.trim())).toEqual(["", "kept"]);
  });

  it("hides a task whose whole text is a comment, as any block a comment empties; and keeps ====x==== as written", () => {
    show("- [ ] %%todo%%\n- [ ] buy %%soon%%\n\n====x====");
    expect(screen.getAllByRole("checkbox").map((c) => c.getAttribute("aria-label"))).toEqual(["buy"]);
    expect(document.body).not.toHaveTextContent(/todo|soon/);
    expect(marks()).toHaveLength(0);
    expect(screen.getByText("====x====")).toBeInTheDocument();
  });

  it("renders ==text== as a highlight and hides %%text%%", () => {
    show("- ==Tomaten== %%die gelben%%");
    expect(marks().map((m) => m.textContent)).toEqual(["Tomaten"]);
    expect(marks()[0]).toHaveClass("bg-highlight");
    expect(screen.queryByText(/die gelben/)).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("%%");
  });

  it("leaves comparisons and code as written", () => {
    show("a == b and c == d\n\n`==x==`\n\n```\n==x== %%y%%\n```");
    expect(marks()).toHaveLength(0);
    expect(screen.getByText("a == b and c == d")).toBeInTheDocument();
    expect(screen.getByText("==x==").tagName).toBe("CODE");
    expect(screen.getByText("==x== %%y%%").tagName).toBe("CODE");
  });

  it("holds emphasis, links and tags inside one highlight", () => {
    show("==a *b* [[c]]==\n\n==[[c]]==\n\n==#tag==\n\n==a #tag==", [link(1, "[[c]]", "note", "/W/c.md"), link(3, "[[c]]", "note", "/W/c.md")]);
    const [first, second, third, fourth] = marks();
    expect(marks()).toHaveLength(4);
    expect(first).toHaveTextContent("a b c");
    expect(within(first).getByText("b").tagName).toBe("EM");
    expect(within(first).getByRole("link", { name: "c" })).toHaveAttribute("href", "/notes/W/c.md");
    expect(within(second).getByRole("link", { name: "c" })).toHaveAttribute("href", "/notes/W/c.md");
    // A tag needs whitespace before its `#`, as on the server.
    expect(third).toHaveTextContent("#tag");
    expect(within(third).queryByRole("button")).not.toBeInTheDocument();
    expect(within(fourth).getByRole("button", { name: "Notes tagged #tag" })).toBeInTheDocument();
  });

  it("never highlights across lines", () => {
    show("==a\nb==");
    expect(marks()).toHaveLength(0);
  });

  it("works inside a callout", () => {
    show("> [!note] T\n> ==x== %%y%%");
    const box = document.querySelector("[data-callout]")!;
    expect(box.querySelector("mark[data-highlight]")).toHaveTextContent("x");
    expect(box).not.toHaveTextContent("y");
  });

  it("hides a comment over several blocks, and an unclosed one to the end", () => {
    show("%%\n# Hidden\n\nmore\n%%\nShown");
    expect(screen.queryByText("Hidden")).not.toBeInTheDocument();
    expect(screen.queryByText(/more/)).not.toBeInTheDocument();
    expect(screen.getByText("Shown")).toBeInTheDocument();
    expect(document.querySelector("h1[data-line], h2[data-line], h3[data-line], h4[data-line], h5[data-line], h6[data-line]")).toBeNull();
    cleanup();

    // A `%%` in code ends no comment; the code goes with it.
    show("%%\n```\n%% code\n```\nhidden %%shown");
    expect(document.body).not.toHaveTextContent(/code|hidden/);
    expect(screen.getByText("shown")).toBeInTheDocument();
  });

  it("keeps a table's cells where a comment is in it, and hides a table inside one", () => {
    show("| a %%x%% | b |\n|---|---|\n| %%c | d%% |\n| e | f |");
    expect([...document.querySelectorAll("th, td")].map((c) => c.textContent?.trim())).toEqual(["a", "b", "", "", "e", "f"]);
    cleanup();

    show("%%\n\n| a | b |\n|---|---|\n| c | d |\n\n%%\n\nafter");
    expect(document.querySelector("table")).toBeNull();
    expect(screen.getByText("after")).toBeInTheDocument();
  });

  it("hides the rest of the note after a %% without its pair", () => {
    show("Before %%after\n\n- one\n- two\n\n## Gone");
    expect(screen.getByText(/Before/)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/after|one|two|Gone/);
  });

  it("finds no hidden text, and marks a match inside a highlight as found", () => {
    const source = "- ==Tomaten== %%die gelben%%";
    show(source, [], {}, null, { query: "gelben", current: 0 });
    expect(document.querySelector("mark[data-find]")).toBeNull();
    cleanup();

    // Hidden matches aren't counted: the first one shown is the first.
    show("%%gelben%% gelben", [], {}, null, { query: "gelben", current: 0 });
    expect([...document.querySelectorAll("mark[data-find]")].map((m) => [m.getAttribute("data-find"), m.hasAttribute("data-current")])).toEqual([["0", true]]);
    cleanup();

    show(source, [], {}, null, { query: "Tomaten", current: 0 });
    const found = document.querySelector<HTMLElement>("mark[data-find]")!;
    expect(found).toHaveAttribute("data-find", "0");
    expect(found.parentElement).toHaveAttribute("data-highlight");
    expect(found).toHaveClass("bg-accent");
    expect(found).not.toHaveClass("bg-highlight");
  });

  it("keeps the agent's highlight on a highlighted line", () => {
    show("==x==", [], {}, { lines: new Set([1]), writer: "Bob" });
    expect(document.querySelector("[data-changed]")).toHaveTextContent("x");
    expect(marks()).toHaveLength(1);
  });
});

describe("Maths", () => {
  const rich = [
    "# Garden",
    "",
    "## Beds",
    "",
    "- [ ] Sow the carrots, see [[plan]]",
    "- [x] Water the ==tomatoes== %%every day%%",
    "  - with #rain water",
    "",
    "> [!tip] Soil",
    "> Mix in compost, [the guide](/Work/plan.md).",
    "",
    "| Bed | Plants |",
    "|---|---|",
    "| *north* | `kale` |",
    "",
    "```js",
    "const area = width * height;",
    "```",
    "",
    "> Alice: keep the paths clear.",
  ].join("\n");

  /** Waits for KaTeX, which loads on its own once a note has maths. */
  const typeset = () => waitFor(() => expect(document.querySelector(".katex")).not.toBeNull());

  it("renders a note without $ the same with the maths plugins as without them", async () => {
    const links = [link(5, "[[plan]]", "note", "/Work/plan.md"), mdLink(10, "[the guide](/Work/plan.md)", "note", "/Work/plan.md", "/Work/plan.md")];
    const highlight = { lines: new Set([5, 17]), writer: "Bob" };
    const html = () => document.body.innerHTML.trim();
    // The code block's highlighter loads on its own too: both renders wait for it.
    const highlighted = () => waitFor(() => expect(document.querySelector("pre .tok-keyword")).not.toBeNull());
    show(rich, links, {}, highlight);
    await highlighted();
    const without = html();
    cleanup();

    // The same note with a formula after it: maths loaded, the plugins run over all of it.
    show(`${rich}\n\n$x$`, links, {}, highlight);
    await typeset();
    await highlighted();
    document.querySelector(".katex")!.closest("p")!.remove();
    expect(html().replace(/\s+(<\/div><\/div>)$/, "$1")).toBe(without);
  });

  it("typesets inline maths and keeps the text around it", async () => {
    show("Bed area: $A = \\pi r^2$");
    await typeset();
    expect(screen.getByText(/Bed area:/)).toBeInTheDocument();
    expect(document.querySelector(".katex-display")).toBeNull();
  });

  it("keeps currency as text", async () => {
    show("Price per kilo: $3\n\nIt costs $5 and $10.\n\nBed area: $A$");
    await typeset();
    expect(screen.getByText("Price per kilo: $3")).toBeInTheDocument();
    expect(screen.getByText("It costs $5 and $10.")).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("\\");
    expect(document.querySelectorAll(".katex")).toHaveLength(1);
  });

  it("typesets a $$ block, aligned environments included", async () => {
    show("$$\n\\begin{aligned} a &= b \\\\ c &= d \\end{aligned}\n$$");
    await typeset();
    expect(document.querySelector(".katex-display")).not.toBeNull();
    expect(document.querySelector(".katex-error")).toBeNull();
  });

  it("shows a one-line $$x$$ alone in its paragraph as a display", async () => {
    show("$$x^2$$");
    await typeset();
    expect(document.querySelector(".katex-display")).not.toBeNull();
  });

  it("keeps $x$ and $$y$$ inside a sentence inline", async () => {
    show("$x$ in $$y$$ text");
    await typeset();
    expect(document.querySelectorAll(".katex")).toHaveLength(2);
    expect(document.querySelector(".katex-display")).toBeNull();
  });

  it("leaves maths-like text in code alone", async () => {
    show("`$x$` and $y$\n\n```math\n\\sqrt{2}\n```");
    await typeset();
    expect(screen.getByText("$x$").tagName).toBe("CODE");
    expect(screen.getByText("\\sqrt{2}").closest("pre")).not.toBeNull();
    expect(document.querySelectorAll(".katex")).toHaveLength(1);
  });

  it("keeps a link's address, and finds links whose text holds a $", async () => {
    show("[a](https://x/?p=$5) and [$5 plan](/Work/plan.md) and $y$", [mdLink(1, "[$5 plan](/Work/plan.md)", "note", "/Work/plan.md", "/Work/plan.md")]);
    await typeset();
    expect(screen.getByRole("link", { name: "a" })).toHaveAttribute("href", "https://x/?p=$5");
    expect(screen.getByRole("link", { name: "$5 plan" })).toHaveAttribute("href", "/notes/Work/plan.md");
  });

  it("hands KaTeX the formula with its $ signs", async () => {
    show("$$\na$b\n$$\n\nand $a $ b$");
    await waitFor(() => expect(document.querySelectorAll(".katex-error")).toHaveLength(2));
    expect([...document.querySelectorAll(".katex-error")].map((e) => e.textContent)).toEqual(["a$b", "a $ b"]);
  });

  it("shows a formula it can't read as its source, quietly, and runs nothing", async () => {
    const warn = vi.spyOn(console, "warn");
    const error = vi.spyOn(console, "error");
    try {
      show("Broken: $\\frac{1}{$\n\nLink: $\\href{javascript:alert(1)}{x}$\n\nÄ: $ä$");
      await waitFor(() => expect(document.querySelector(".katex-error")).not.toBeNull());
      expect(document.querySelector(".katex-error")).toHaveTextContent("\\frac{1}{");
      expect(document.querySelector("a")).toBeNull();
      expect(warn).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
      error.mockRestore();
    }
  });

  it("never takes a $ in a wiki link or a tag for maths", async () => {
    show("[[A$B]] and [[C$D]] and [[Plan$x$]]\n\n#a$b and #c$d\n\nArea: $y$", [
      link(1, "[[A$B]]", "note", "/Work/A$B.md"),
      link(1, "[[C$D]]", "note", "/Work/C$D.md"),
      link(1, "[[Plan$x$]]", "note", "/Work/Plan$x$.md"),
    ]);
    await typeset();
    expect(document.querySelectorAll(".katex")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "A$B" })).toHaveAttribute("href", "/notes/Work/A%24B.md");
    expect(screen.getByRole("link", { name: "C$D" })).toHaveAttribute("href", "/notes/Work/C%24D.md");
    expect(screen.getByRole("link", { name: "Plan$x$" })).toHaveAttribute("href", "/notes/Work/Plan%24x%24.md");
    expect(screen.getByRole("button", { name: "Notes tagged #a" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Notes tagged #c" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Notes tagged #a" }).parentElement).toHaveTextContent("#a$b and #c$d");
  });

  it("keeps the agent's highlight on a maths block", async () => {
    show("text\n\n$$\nx^2\n$$", [], {}, { lines: new Set([4]), writer: "Bob" });
    await typeset();
    expect(document.querySelector("[data-changed] .katex-display")).not.toBeNull();
  });

  // jsdom doesn't hit-test, so this reads the stylesheet the maths module loads.
  it("lets a formula's inner boxes take no pointer events", () => {
    const read = (name: string) => readFileSync(resolve(import.meta.dirname, name), "utf8");
    expect(read("math.ts")).toContain('import "./math.css";');
    expect(read("math.css")).toMatch(/(^|\}|\*\/)\s*\.katex \*\s*\{[^}]*pointer-events:\s*none;/);
  });
});

describe("Footnotes", () => {
  const scrolled: Element[] = [];
  beforeEach(() => {
    scrolled.length = 0;
    // jsdom has no scrollIntoView.
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
  });
  afterEach(() => {
    delete (Element.prototype as Partial<Element>).scrollIntoView;
    vi.unstubAllGlobals();
  });

  const reference = () => screen.getByRole("link", { name: "1" });
  const backLink = () => screen.getByRole("link", { name: /Back to reference 1/ });
  /** Clicks as a user would, and says whether the view kept the browser from following the link. */
  const prevented = (element: Element) => !element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  const ids = () => [...document.querySelectorAll("[id]")].map((e) => e.id);

  it("renders the reference and its definition with a back link", () => {
    show("Sow the carrots[^1].\n\n[^1]: After the last frost.");
    expect(reference().closest("sup")).not.toBeNull();
    expect(reference().getAttribute("href")).toMatch(/^#user-content-.*fn-1$/);
    const footnotes = document.querySelector<HTMLElement>("section[data-footnotes]")!;
    expect(footnotes).toHaveTextContent("After the last frost.");
    expect(within(footnotes).getByRole("link", { name: /Back to reference 1/ })).toBeInTheDocument();
  });

  it("keeps the generated Footnotes heading hidden", () => {
    show("Text[^1]\n\n[^1]: The note.");
    expect(screen.getByRole("heading", { level: 2, name: "Footnotes" })).toHaveClass("sr-only");
  });

  it("jumps from the reference to its definition and back, without following the link, and takes the focus along", () => {
    show("Text[^1]\n\n[^1]: The note.");
    const hash = window.location.hash;
    const definition = document.querySelector("section[data-footnotes] li")!;

    expect(prevented(reference())).toBe(true);
    expect(scrolled).toHaveLength(1);
    expect(scrolled[0]).toBe(definition);
    expect(document.activeElement).toBe(definition);

    expect(prevented(backLink())).toBe(true);
    expect(scrolled).toHaveLength(2);
    expect(scrolled[1]).toBe(reference());
    expect(document.activeElement).toBe(reference());

    expect(window.location.hash).toBe(hash);
  });

  // `[x](#goals)` is the server's to resolve (remarkWikiLinks); a reference-style link reaches the `a` as written.
  // It leaves the URL alone too (a hash would show a discreet note's real path), and finds no target: headings have no id.
  it("keeps the URL for other fragment links too", () => {
    show("[Goals][g] and [top][t]\n\n## Goals\n\n[g]: #goals\n[t]: #");
    expect(prevented(screen.getByRole("link", { name: "Goals" }))).toBe(true);
    expect(prevented(screen.getByRole("link", { name: "top" }))).toBe(true);
    expect(scrolled).toHaveLength(0);
  });

  it("shows the back link as a text arrow, not a colour emoji", () => {
    show("Text[^1]\n\n[^1]: The note.");
    expect(backLink()).toHaveTextContent("↩︎");
  });

  it("gives two views of the same footnotes ids of their own", () => {
    render(
      <MemoryRouter>
        <MarkdownView source={"Text[^1]\n\n[^1]: The note."} links={[]} tasksDisabled={false} onToggleTask={vi.fn()} onCreateMissing={vi.fn()} />
        <MarkdownView source={"Text[^1]\n\n[^1]: The note."} links={[]} tasksDisabled onToggleTask={vi.fn()} onCreateMissing={vi.fn()} />
      </MemoryRouter>,
    );
    expect(ids().length).toBeGreaterThan(0);
    expect(new Set(ids()).size).toBe(ids().length);
  });

  it("keeps an embedded note's footnotes apart from the note's, and jumps within the embed", async () => {
    const ROADMAP = "/Work/roadmap.md";
    fakeApi({
      [`GET /api/notes${ROADMAP}`]: () =>
        json(200, { path: ROADMAP, content: "Plant kale[^1].\n\n[^1]: In March.", version: "r1", lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z" }),
      [`GET /api/links${ROADMAP}`]: () => json(200, []),
    });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <MarkdownView
            source={"Sow the carrots[^1].\n\n![[roadmap]]\n\n[^1]: After the last frost."}
            links={[link(3, "![[roadmap]]", "note", ROADMAP)]}
            tasksDisabled={false}
            onToggleTask={vi.fn()}
            onCreateMissing={vi.fn()}
            path="/Work/plan.md"
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const embed = await screen.findByRole("region", { name: "Embedded: roadmap" });
    await within(embed).findByText("In March.");

    expect(new Set(ids()).size).toBe(ids().length);
    expect(prevented(within(embed).getByRole("link", { name: "1" }))).toBe(true);
    expect(scrolled).toHaveLength(1);
    expect(scrolled[0]).toHaveTextContent("In March.");
    expect(embed).toContainElement(scrolled[0] as HTMLElement);
  });
});

describe("a notice before a rule", () => {
  const notice = (line: number) => (line === 3 ? <p>Before the rule</p> : null);
  const rendered = (nested: boolean) =>
    render(
      <MemoryRouter>
        <MarkdownView source={"One\n\n---\n\nTwo\n\n---\n"} links={[]} tasksDisabled={false} onToggleTask={vi.fn()} onCreateMissing={vi.fn()} ruleNotice={notice} nested={nested} />
      </MemoryRouter>,
    );

  it("renders right before the rule at its line, and only there", () => {
    rendered(false);
    const rules = document.querySelectorAll("hr");
    expect(rules).toHaveLength(2);
    expect(screen.getAllByText("Before the rule")).toHaveLength(1);
    expect(rules[0].previousElementSibling).toBe(screen.getByText("Before the rule"));
  });

  it("is never shown inside an embedded note, whose lines are its own", () => {
    rendered(true);
    expect(document.querySelectorAll("hr")).toHaveLength(2);
    expect(screen.queryByText("Before the rule")).not.toBeInTheDocument();
  });
});

describe("many embedded notes (L10-17)", () => {
  it("shows at most 50 embeds in a view, the rest as links, and says so once", async () => {
    const X = "/Work/x.md";
    fakeApi({
      [`GET /api/notes${X}`]: () => json(200, { path: X, content: "Kale.", version: "x1", lastWriter: "ada", lastWriteAt: "2026-10-25T09:00:00Z" }),
      [`GET /api/links${X}`]: () => json(200, []),
    });
    const { container } = render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <MarkdownView
            source={Array.from({ length: 1000 }, () => "![[x]]").join("\n\n")}
            links={Array.from({ length: 1000 }, (_, i) => link(2 * i + 1, "![[x]]", "note", X))}
            tasksDisabled={false}
            onToggleTask={vi.fn()}
            onCreateMissing={vi.fn()}
            path="/Work/plan.md"
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findAllByRole("region", { name: "Embedded: x" })).toHaveLength(50);
    expect(container.querySelectorAll(".k-embed")).toHaveLength(50);
    expect(screen.getAllByText("Only the first 50 embedded notes are shown here; the others are links.")).toHaveLength(1);
    expect(container.querySelectorAll('a[href="/notes/Work/x.md"]').length).toBeGreaterThanOrEqual(950);
  });
});
