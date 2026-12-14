// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import SourceMark from "./SourceMark";

afterEach(cleanup);

it.each([
  ["wikipedia", "W", "Wikipedia article"],
  ["zotero", "Z", "Zotero item"],
])("marks a %s note with its letter, said in words", (type, letter, label) => {
  render(<SourceMark type={type} />);
  expect(screen.getByRole("img", { name: label })).toHaveTextContent(letter);
});

it("has no mark for a source this version doesn't know", () => {
  const { container } = render(<SourceMark type="arxiv" />);
  expect(container).toBeEmptyDOMElement();
});
