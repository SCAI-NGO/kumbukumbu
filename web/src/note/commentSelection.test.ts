// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it } from "vitest";
import { commentTarget } from "./commentSelection";

const article = () => document.querySelector<HTMLElement>("article")!;

function select(from: Node, start: number, to: Node, end: number) {
  const range = document.createRange();
  range.setStart(from, start);
  range.setEnd(to, end);
  return range;
}

const text = (selector: string) => document.querySelector(selector)!.firstChild!;

describe("commentTarget", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("names the selected text and the end line of the outermost block that holds its end", () => {
    document.body.innerHTML = `<article>
      <p data-line="1" data-line-end="2" id="a">The pump ran hot.</p>
      <ul><li data-line="4" data-line-end="6"><p id="b">An item</p><ul><li data-line="5" data-line-end="6" id="c">nested</li></ul></li></ul>
    </article>`;
    expect(commentTarget(select(text("#a"), 4, text("#a"), 12), article())).toEqual({ excerpt: "pump ran", end: 2 });
    // From the paragraph into the nested item: the top item ends the block.
    expect(commentTarget(select(text("#a"), 4, text("#c"), 3), article())).toEqual({ excerpt: expect.stringContaining("pump ran hot."), end: 6 });
  });

  it("is null for nothing selected, outside the note, in an embed, or outside any block", () => {
    document.body.innerHTML = `<p id="out">Outside</p><article>
      <p data-line="1" data-line-end="1" id="a">Text</p>
      <div data-line="3" data-line-end="3"><section class="k-embed"><p id="e">Embedded</p></section></div>
      <div id="props">Properties</div>
    </article>`;
    expect(commentTarget(select(text("#a"), 1, text("#a"), 1), article())).toBeNull();
    expect(commentTarget(select(text("#out"), 0, text("#out"), 3), article())).toBeNull();
    expect(commentTarget(select(text("#e"), 0, text("#e"), 4), article())).toBeNull();
    expect(commentTarget(select(text("#a"), 0, text("#e"), 4), article())).toBeNull();
    expect(commentTarget(select(text("#props"), 0, text("#props"), 4), article())).toBeNull();
    expect(commentTarget(select(text("#out"), 0, text("#a"), 2), article())).toBeNull();
  });
});
