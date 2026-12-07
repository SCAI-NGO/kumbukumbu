// SPDX-License-Identifier: AGPL-3.0-or-later
import { beforeAll, describe, expect, it } from "vitest";
import { i18n } from "../i18n/i18n";
import de from "../i18n/locales/de";
import { chunk, toSpeech, type SpeechSegment } from "./speech";

const en = i18n.getFixedT("en");
const said = (markdown: string, t = en) => toSpeech(markdown, t).map((s) => s.text);

beforeAll(() => {
  if (!i18n.hasResourceBundle("de", "translation")) i18n.addResourceBundle("de", "translation", de);
});

describe("toSpeech in English", () => {
  it("skips the frontmatter, comments and raw HTML", () => {
    expect(said("---\ntitle: Secret\n---\nHello %%not this%% world\n\n%%\nall of this\n%%\n\n<div>markup</div>\n\nEnd")).toEqual(["Hello world.", "End."]);
  });

  it("reads a heading as its text, ended for a pause", () => {
    const [heading] = toSpeech("## The *plan*\n", en);
    expect(heading).toMatchObject({ text: "The plan.", kind: "heading" });
  });

  it("keeps a sentence's own punctuation", () => {
    expect(said("Is it done?\n\nIt is!\n\nNext:")).toEqual(["Is it done?", "It is!", "Next:"]);
  });

  it("gives each segment its block's place in the note", () => {
    const note = "---\na: 1\n---\nFirst\n\n# Second\n";
    const [first, second] = toSpeech(note, en);
    expect(note.slice(first.start, first.end)).toBe("First");
    expect(note.slice(second.start, second.end)).toBe("# Second");
    expect([first.line, first.endLine, second.line]).toEqual([4, 4, 6]);
  });

  it("announces a table and keeps its rows for reading on a click", () => {
    const [table] = toSpeech("| Name | Date | Status |\n| --- | --- | --- |\n| Ada | 3 May | done |\n| Bob |  | open |\n", en);
    expect(table).toMatchObject({
      kind: "table",
      text: "A table with 2 rows and 3 columns: Name, Date, Status.",
      rows: ["Row 1: Name Ada, Date 3 May, Status done.", "Row 2: Name Bob, Status open."],
    });
    expect(said("| A |\n| - |\n| x |\n")).toEqual(["A table with 1 row and 1 column: A."]);
  });

  it("announces a code block with its language and length", () => {
    expect(said("```python\na = 1\nb = 2\n```")).toEqual(["A Python code block, 2 lines."]);
    expect(said("```ts\nconst a = 1;\n```")).toEqual(["A TypeScript code block, 1 line."]);
    expect(said("```\nplain\n```")).toEqual(["A code block, 1 line."]);
    expect(said("```zig\nx\ny\nz\n```")).toEqual(["A Zig code block, 3 lines."]);
    expect(toSpeech("```\nx\n```", en)[0].kind).toBe("code");
  });

  it("announces diagrams, charts, queries and formulas", () => {
    expect(said("```mermaid\ngraph TD\nA-->B\n```")).toEqual(["A diagram."]);
    expect(said("```chart\ntype: bar\n```")).toEqual(["A chart."]);
    expect(said("<!-- kumbu:chart -->\n![[Sales#^q3]]")).toEqual(["A chart."]);
    expect(said("```base\nviews: []\n```")).toEqual(["A query."]);
    expect(said("$$\nx^2\n$$")).toEqual(["A formula."]);
    expect(said("$$x^2$$")).toEqual(["A formula."]);
    expect(said("So $x^2$ grows.")).toEqual(["So a formula grows."]);
    expect(said("It costs $5 and $10.")).toEqual(["It costs $5 and $10."]);
  });

  it("reads inline code, links and tags as their text", () => {
    expect(said("Run `npm test` from [the docs](https://example.org) #project/kumbu #todo")).toEqual(["Run npm test from the docs project kumbu todo."]);
  });

  it("reads a wikilink as its alias, else the note's name", () => {
    expect(said("See [[Work/Plans/Roadmap.md#Goals|the goals]] and [[Work/Plans/Roadmap#Goals]] and [[Ideas#^abc]] and [[#Local]].")).toEqual([
      "See the goals and Roadmap and Ideas and Local.",
    ]);
  });

  it("reads an embed: an image by its alt, any other by its name", () => {
    expect(said("![[shot.png|The login page]]")).toEqual(["An image: The login page."]);
    expect(said("![[Screenshots/shot.png]]")).toEqual(["An image."]);
    expect(said("![[shot.png|300]]")).toEqual(["An image."]);
    expect(said("![[Work/Plan#Goals]]")).toEqual(["Embedded: Plan."]);
    expect(said("As in ![[Plan]] here.")).toEqual(["As in Plan here."]);
  });

  it("reads an image by its alt text, else as an image", () => {
    expect(said("![A red door](door.png)")).toEqual(["An image: A red door."]);
    expect(said("![](door.png)")).toEqual(["An image."]);
    expect(said("Look: ![](door.png) and ![the door](door.png).")).toEqual(["Look: an image and the door."]);
  });

  it("reads a callout with its kind, title and content", () => {
    const [callout] = toSpeech("> [!warning] Mind the gap\n> It is wide.", en);
    expect(callout).toMatchObject({ kind: "callout", text: "Warning: Mind the gap. It is wide." });
    expect(said("> [!tip]\n> Drink water.")).toEqual(["Tip: Drink water."]);
    expect(said("> [!caution]- Folded\n> Body")).toEqual(["Warning: Folded. Body."]);
    expect(said("> [!question] Question\n> Why?")).toEqual(["Question: Why?"]);
    expect(said("> [!recipe] Soup\n> Boil it.")).toEqual(["Recipe: Soup. Boil it."]);
    for (const [kind, word] of Object.entries({ note: "Note", info: "Info", danger: "Danger", example: "Example", quote: "Quote", success: "Success", failure: "Failure", bug: "Bug", todo: "To-do" }))
      expect(said(`> [!${kind}]\n> x`)).toEqual([`${word}: x.`]);
  });

  it("reads a quote plainly", () => {
    const [quote] = toSpeech("> To be or not to be\n> that is the question", en);
    expect(quote).toMatchObject({ kind: "quote", text: "To be or not to be that is the question." });
  });

  it("reads list items one by one, tasks with their state", () => {
    const segments = toSpeech("- Milk\n- Bread\n  - brown\n\n1. [x] Write\n2. [ ] Send", en);
    expect(segments.map((s) => [s.kind, s.text])).toEqual([
      ["list", "Milk."],
      ["list", "Bread. brown."],
      ["list", "done: Write."],
      ["list", "open: Send."],
    ]);
  });

  it("skips thematic breaks, footnotes, highlights' marks and block ids", () => {
    expect(said("One[^1] ==bright== ^abc\n\n---\n\nTwo\n\n[^1]: The note.")).toEqual(["One bright.", "Two."]);
  });

  it("reads nothing from an empty note", () => {
    expect(toSpeech("", en)).toEqual([]);
    expect(toSpeech("---\na: 1\n---\n", en)).toEqual([]);
  });
});

describe("toSpeech in German", () => {
  const t = () => i18n.getFixedT("de");

  it("announces tables, code, diagrams, formulas and images in German", () => {
    const [table] = toSpeech("| Name | Datum |\n| --- | --- |\n| Ada | 3. Mai |\n", t());
    expect(table.text).toBe("Eine Tabelle mit 1 Zeile und 2 Spalten: Name, Datum.");
    expect(table.rows).toEqual(["Zeile 1: Name Ada, Datum 3. Mai."]);
    expect(said("```python\na\nb\n```\n\n```\nx\n```\n\n```mermaid\ngraph\n```\n\n$$\nx\n$$\n\n![[Bild.png]]\n\n![[Plan]]", t())).toEqual([
      "Ein Python-Codeblock, 2 Zeilen.",
      "Ein Codeblock, 1 Zeile.",
      "Ein Diagramm.",
      "Eine Formel.",
      "Ein Bild.",
      "Eingebettet: Plan.",
    ]);
    expect(said("<!-- kumbu:chart -->\n![[Umsatz#^q3]]\n\nMit $x$ und ![](a.png).", t())).toEqual(["Ein Schaubild.", "Mit eine Formel und ein Bild."]);
  });

  it("reads callouts and tasks in German", () => {
    expect(said("> [!warning] Achtung\n> Heiß.\n\n> [!rezept]\n> Kochen.", t())).toEqual(["Warnung: Achtung. Heiß.", "Rezept: Kochen."]);
    expect(said("- [x] Schreiben\n- [ ] Senden", t())).toEqual(["erledigt: Schreiben.", "offen: Senden."]);
  });
});

describe("chunk", () => {
  const segment = (text: string): SpeechSegment => ({ text, kind: "paragraph", start: 0, end: 1, line: 1, endLine: 1 });

  it("leaves short segments as they are", () => {
    const short = [segment("One. Two.")];
    expect(chunk(short, 20)).toEqual(short);
  });

  it("splits a long segment between sentences, never inside one", () => {
    const parts = chunk([segment("One two three. Four five six. Seven eight nine.")], 32);
    expect(parts.map((p) => p.text)).toEqual(["One two three. Four five six.", "Seven eight nine."]);
    expect(parts.every((p) => p.start === 0 && p.end === 1)).toBe(true);
  });

  it("splits Japanese after its full stops", () => {
    expect(chunk([segment("一つ目の文。二つ目の文。")], 7).map((p) => p.text)).toEqual(["一つ目の文。", "二つ目の文。"]);
  });

  it("cuts a sentence too long for a chunk at a space, else where it must", () => {
    expect(chunk([segment("aaaa bbbb cccc")], 10).map((p) => p.text)).toEqual(["aaaa bbbb", "cccc"]);
    expect(chunk([segment("abcdefghij")], 4).map((p) => p.text)).toEqual(["abcd", "efgh", "ij"]);
  });
});
