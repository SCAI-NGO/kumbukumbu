// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SelectionCount, WordCountLine } from "./WordCount";

afterEach(cleanup);

describe("WordCountLine (W3, W12)", () => {
  it("gives words, characters and minutes, without code", () => {
    render(<WordCountLine body={"One two three.\n\n```\nnot counted at all\n```"} frontmatter={null} />);
    expect(screen.getByLabelText("Word count")).toHaveTextContent("3 words · 14 characters · 1 min read");
  });

  it("says one word in the singular, with numbers in the interface's format", () => {
    render(<WordCountLine body={"Hello"} frontmatter={null} />);
    expect(screen.getByLabelText("Word count")).toHaveTextContent(/^1 word · 5 characters · 1 min read$/);
    cleanup();
    render(<WordCountLine body={Array(1234).fill("w").join(" ")} frontmatter={null} />);
    expect(screen.getByLabelText("Word count")).toHaveTextContent(/^1,234 words/);
  });

  it("shows the progress towards a word goal", () => {
    render(<WordCountLine body={"one two three"} frontmatter={"word-goal: 10"} />);
    expect(screen.getByLabelText("Word count")).toHaveTextContent(/^3 of 10 words/);
    expect(document.querySelector("meter")).toHaveAttribute("value", "3");
  });

  it("says when the goal is reached", () => {
    render(<WordCountLine body={"one two three"} frontmatter={"word-goal: 2"} />);
    expect(screen.getByLabelText("Word count")).toHaveTextContent("3 of 2 words · goal reached");
  });

  it("shows nothing for an empty note without a goal", () => {
    render(<WordCountLine body={""} frontmatter={null} />);
    expect(screen.queryByLabelText("Word count")).toBeNull();
  });
});

describe("SelectionCount (W3)", () => {
  it("counts the selection's words", () => {
    render(<SelectionCount text="two words" />);
    expect(screen.getByRole("status")).toHaveTextContent("2 words selected");
  });
});
