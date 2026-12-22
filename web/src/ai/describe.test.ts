// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { describedNoteName, describedNoteText, withDescription, withoutComments } from "./describe";

const image = "/Work/shots/board.png";
const callout = "> [!described] Description\n> A board.\n>\n> - one";
const result = "A board.\n\n- one\n";
const put = (note: string) => withDescription(note, image, result);

describe("withDescription", () => {
  it("puts a callout below the paragraph that embeds the picture", () => {
    expect(put("# Shed\n\nLook: ![[board.png]]\nand more.\n\nNext.\n")).toEqual({
      text: `# Shed\n\nLook: ![[board.png]]\nand more.\n\n${callout}\n\nNext.\n`,
      replaced: false,
    });
  });

  it("ends the note with it where the picture is last, with or without a line break", () => {
    expect(put("![[board.png]]")?.text).toBe(`![[board.png]]\n\n${callout}\n`);
    expect(put("![[board.png]]\n")?.text).toBe(`![[board.png]]\n\n${callout}\n`);
  });

  it("goes below a whole list, with what is indented under its item", () => {
    expect(put("- a ![[board.png]]\n- b\n\nNext.\n")?.text).toBe(`- a ![[board.png]]\n- b\n\n${callout}\n\nNext.\n`);
    expect(put("- a ![[board.png]]\n\n    still a\n\nNext.\n")?.text).toBe(`- a ![[board.png]]\n\n    still a\n\n${callout}\n\nNext.\n`);
  });

  it("goes below a table and below a callout, never into them", () => {
    const table = "| a | b |\n|---|---|\n| ![[board.png\\|200]] | x |\n| y | z |";
    expect(put(`${table}\n\nNext.\n`)?.text).toBe(`${table}\n\n${callout}\n\nNext.\n`);
    const quote = "> [!note] Seen\n> ![[board.png]]\n>\n> more";
    expect(put(`${quote}\n\nNext.\n`)?.text).toBe(`${quote}\n\n${callout}\n\nNext.\n`);
  });

  it("stops before a heading right below the picture, and not at a blank line in a code block", () => {
    expect(put("![[board.png]]\n## Next\ntext\n")?.text).toBe(`![[board.png]]\n\n${callout}\n\n## Next\ntext\n`);
    expect(put("![[board.png]]\n```\na\n\n# b\n```\n\nNext.\n")?.text).toBe(`![[board.png]]\n\`\`\`\na\n\n# b\n\`\`\`\n\n${callout}\n\nNext.\n`);
  });

  it("replaces a described callout that follows the block, whatever its title, fold or distance", () => {
    for (const between of ["\n", "\n\n", "\n\n\n"]) {
      const answer = put(`![[board.png]]${between}> [!Described]- Old\n> old\n> text\n\n> [!note]\n> mine\n`);
      expect(answer?.replaced).toBe(true);
      expect(answer?.text).toBe(`![[board.png]]${between === "\n" ? "\n\n" : between}${callout}\n\n> [!note]\n> mine\n`);
    }
  });

  it("leaves a described callout further down alone", () => {
    const answer = put("![[board.png]]\n\n![[other.png]]\n\n> [!described]\n> other\n");
    expect(answer).toEqual({ text: `![[board.png]]\n\n${callout}\n\n![[other.png]]\n\n> [!described]\n> other\n`, replaced: false });
  });

  it("keeps the callouts of a block's pictures apart, each naming its own", () => {
    const named = callout.replace("Description", "Description: board.png");
    const other = "> [!described] Description: other.png\n> other";
    for (const block of ["![[board.png]]\n![[other.png]]", "![[board.png]] ![[other.png]]", "- ![[board.png]]\n- ![[other.png]]"]) {
      expect(put(`${block}\n\nNext.\n`)).toEqual({ text: `${block}\n\n${named}\n\nNext.\n`, replaced: false });
      expect(put(`${block}\n\n${other}\n\nNext.\n`)).toEqual({ text: `${block}\n\n${other}\n\n${named}\n\nNext.\n`, replaced: false });
      expect(put(`${block}\n\n${other}\n\n> [!described] Description: board.png\n> old\n`)).toEqual({ text: `${block}\n\n${other}\n\n${named}\n`, replaced: true });
    }
    expect(put("![[board.png]]\n![[Shed]]\n\n> [!described]\n> old\n")?.replaced).toBe(true);
  });

  it("loses no description of another picture, in a list with room between its items or with one name twice", () => {
    for (const [note, one, two] of [
      ["- one\n\n  ![[a.png]]\n- two\n\n  ![[b.png]]\n", "/Work/a.png", "/Work/b.png"],
      ["- ![[a.png]]\n\n  text\n- ![[b.png]]\n", "/Work/a.png", "/Work/b.png"],
      ["![[s/b.png]] ![[x/b.png]]\n", "/Work/s/b.png", "/Work/x/b.png"],
      ["![[b.png]] ![[x/b.png]]\n", "/Work/b.png", "/Work/x/b.png"],
    ])
      for (const [first, second] of [[one, two], [two, one]]) {
        const text = withDescription(withDescription(note, first, "First.")!.text, second, "Second.")!;
        expect(text.replaced).toBe(false);
        expect(text.text).toMatch(/> First\.[^]*> Second\./);
        expect(withDescription(text.text, first, "Third.")).toEqual({ text: text.text.replace("First", "Third"), replaced: true });
      }
    expect(put("![[board.png]]\n\n> [!described] Description: gone.png\n> old\n")?.replaced).toBe(false);
  });

  it("goes to the picture of its folder where two have the same name", () => {
    expect(put("![[board.png]]\n\n> [!described]\n> old\n\n![[shots/board.png]]\n")).toEqual({ text: `![[board.png]]\n\n> [!described]\n> old\n\n![[shots/board.png]]\n\n${callout}\n`, replaced: false });
  });

  it("keeps every line in the callout, whatever ends it", () => {
    expect(withDescription("![[board.png]]", image, "one\r# two\r\nthree")?.text).toBe("![[board.png]]\n\n> [!described] Description\n> one\n> # two\n> three\n");
  });

  it("reads sized wiki links, paths, any case, and Markdown images with an encoded name", () => {
    for (const embed of ["![[board.png|300]]", "![[shots/board.png]]", "![[Board.PNG]]", "![x](board.png)", "![](../shots/board.png)", "![](/Work/shots/board.png)"]) expect(put(embed)?.text).toBe(`${embed}\n\n${callout}\n`);
    expect(withDescription("![](my%20board.png)", "/Work/my board.png", "x")?.replaced).toBe(false);
  });

  it("answers null where the note doesn't embed the picture", () => {
    for (const note of ["", "[[board.png]]", "[x](board.png)", "```\n![[board.png]]\n```", "`![[board.png]]`", "---\ncover: \"![[board.png]]\"\n---\ntext", "![[other/board.png]]", "![[board.jpg]]", "![](https://example.org/board.png)"])
      expect(put(note)).toBeNull();
  });

  it("takes the first of two, or the one described already", () => {
    expect(put("![[board.png]]\n\ntext\n\n![[board.png]]\n")?.text).toBe(`![[board.png]]\n\n${callout}\n\ntext\n\n![[board.png]]\n`);
    expect(put("![[board.png]]\n\ntext\n\n![[board.png]]\n\n> [!described]\n> old\n")).toEqual({ text: `![[board.png]]\n\ntext\n\n![[board.png]]\n\n${callout}\n`, replaced: true });
  });

  it("keeps the frontmatter and the note's line endings", () => {
    expect(put("---\r\na: 1\r\n---\r\n![[board.png]]\r\n\r\nNext.\r\n")?.text).toBe(`---\r\na: 1\r\n---\r\n![[board.png]]\r\n\r\n${callout.replace(/\n/g, "\r\n")}\r\n\r\nNext.\r\n`);
  });
});

describe("a new note for a description", () => {
  it("is named after the picture, numbered from the second try", () => {
    expect(describedNoteName(image, 1)).toBe("/Work/shots/board.md");
    expect(describedNoteName(image, 2)).toBe("/Work/shots/board 2.md");
  });

  it("embeds the picture above the callout", () => {
    expect(describedNoteText(image, result)).toBe(`![[board.png]]\n\n${callout}\n`);
  });

  it("embeds a name a wiki link can't hold as a Markdown image", () => {
    expect(describedNoteText("/Work/plan #1 (a).png", "x")).toBe("![](plan%20%231%20%28a%29.png)\n\n> [!described] Description\n> x\n");
  });
});

it("keeps what would open a comment as text, outside fenced code", () => {
  expect(withoutComments("50 %% of <!-- it\n```\n%% init\n```")).toBe("50 \\%\\% of <\\!-- it\n```\n%% init\n```");
  // What the viewer doesn't take for code in a line.
  for (const line of ["a `` %% ` b", "a \\`%%\\` b", "| `a | %% ` |", "~~~\r~~~\r%% x"]) expect(withoutComments(line)).not.toContain("%%");
});
