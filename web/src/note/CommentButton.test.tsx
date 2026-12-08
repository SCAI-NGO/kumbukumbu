// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import CommentButton from "./CommentButton";

afterEach(() => {
  document.getSelection()?.removeAllRanges();
  cleanup();
});

function Note({ onComment }: { onComment(target: { excerpt: string; end: number }): void }) {
  const article = useRef<HTMLElement>(null);
  return (
    <>
      <article ref={article}>
        <p data-line="1" data-line-end="2">
          The pump ran hot.
        </p>
      </article>
      <CommentButton article={article} onComment={onComment} />
    </>
  );
}

function selectIn(text: Node, start: number, end: number) {
  act(() => {
    const range = document.createRange();
    range.setStart(text, start);
    range.setEnd(text, end);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
  });
}

describe("Comment… beside a selection", () => {
  it("shows while the note's text is selected and hands it on", async () => {
    const onComment = vi.fn();
    render(<Note onComment={onComment} />);
    expect(screen.queryByRole("button", { name: "Comment…" })).toBeNull();
    selectIn(screen.getByText("The pump ran hot.").firstChild!, 4, 12);
    await userEvent.click(screen.getByRole("button", { name: "Comment…" }));
    expect(onComment).toHaveBeenCalledWith({ excerpt: "pump ran", end: 2 });
  });

  it("goes when the selection does", () => {
    render(<Note onComment={vi.fn()} />);
    const text = screen.getByText("The pump ran hot.").firstChild!;
    selectIn(text, 4, 12);
    expect(screen.getByRole("button", { name: "Comment…" })).toBeInTheDocument();
    selectIn(text, 4, 4);
    expect(screen.queryByRole("button", { name: "Comment…" })).toBeNull();
  });
});
