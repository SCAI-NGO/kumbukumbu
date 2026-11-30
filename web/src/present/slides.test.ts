// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { slideAt, slidesOf } from "./slides";

const texts = (note: string) => {
  const { slide, starts } = slidesOf(note);
  return starts.map((_, i) => slide(i).trim());
};

describe("a note's slides", () => {
  it("are_the_parts_between_thematic_breaks", () => {
    expect(texts("# One\n\nFirst.\n\n---\n\n# Two\n\n***\n\n# Three\n")).toEqual(["# One\n\nFirst.", "# Two", "# Three"]);
  });

  it("are_one_slide_without_a_break", () => {
    expect(texts("# Only\n\nText.")).toEqual(["# Only\n\nText."]);
  });

  it("leave_the_frontmatter_out_and_do_not_split_on_its_fences", () => {
    expect(texts("---\ntitle: Talk\n---\n# One\n\n---\n\n# Two")).toEqual(["# One", "# Two"]);
  });

  it("keep_a_setext_heading_whole", () => {
    // `Title` over `---` is a level 2 heading in CommonMark, not a break.
    expect(texts("Title\n---\n\nText.\n\n---\n\nNext")).toEqual(["Title\n---\n\nText.", "Next"]);
  });

  it("do_not_split_inside_code_or_maths", () => {
    expect(texts("```\na\n---\nb\n```\n\n$$\nx\n---\ny\n$$")).toEqual(["```\na\n---\nb\n```\n\n$$\nx\n---\ny\n$$"]);
  });

  it("split_only_on_breaks_at_the_top_level", () => {
    expect(texts("- item\n\n  ---\n\n> quote\n> ***")).toHaveLength(1);
  });

  it("do_not_split_on_a_break_inside_a_comment", () => {
    expect(texts("One\n\n%%\n---\n%%\n\nStill one")).toHaveLength(1);
  });

  it("drop_empty_parts", () => {
    // A note's first `---` opens its frontmatter: a break at the start comes after it.
    expect(texts("---\nk: v\n---\n\n---\n\n# One\n\n---\n\n---\n\n# Two\n\n---\n")).toEqual(["# One", "# Two"]);
  });

  it("carry_the_comment_mask_for_the_renderer", () => {
    const { slide, starts, mask } = slidesOf("A %%hidden%%\n\n---\n\nB");
    expect(mask).not.toBeNull();
    expect(slide(0)).toContain(mask!);
    expect(starts).toHaveLength(2);
  });

  it("are_none_for_an_empty_note", () => {
    expect(texts("---\nkey: value\n---\n")).toEqual([]);
  });

  it("know_where_they_start_in_the_note", () => {
    const { starts } = slidesOf("---\nk: v\n---\n# One\n\n---\n\n# Two");
    expect(starts).toEqual([4, 8]);
    expect(slideAt(starts, 1)).toBe(0);
    expect(slideAt(starts, 6)).toBe(0);
    expect(slideAt(starts, 9)).toBe(1);
  });

  it("keep_their_lines_numbered_as_in_the_note", () => {
    const { slide } = slidesOf("# One\n\n---\n\n# Two\n\n---\n\n# Three");
    expect(slide(1)).toBe("\n\n\n\n# Two\n\n\n\n");
  });

  it("are_cut_in_time_in_proportion_to_the_note", () => {
    const note = "a\n\n---\n\n".repeat(8_000);
    const started = performance.now();
    const { slide, starts } = slidesOf(note);
    expect(starts).toHaveLength(8_000);
    expect(slide(7_999).trim()).toBe("a");
    expect(performance.now() - started).toBeLessThan(2500);
  });
});
