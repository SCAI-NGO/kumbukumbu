// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeApi, json } from "../test/app";
import CommentDialog from "./CommentDialog";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function show(onComment: (text: string) => Promise<string | null>, people: { name: string; handle: string }[] = []) {
  fakeApi({ "GET /api/vaults/Work/mentions": () => json(200, people) });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CommentDialog vault="Work" excerpt={'"ran at 690 °C"'} onComment={onComment} onClose={vi.fn()} />
    </QueryClientProvider>,
  );
}

describe("Comment dialog", () => {
  it("shows the excerpt, inserts a chip's @handle at the caret, and writes the text", async () => {
    const onComment = vi.fn(async () => null);
    show(onComment, [{ name: "Bob Smith", handle: "BobSmith" }]);
    expect(screen.getByText('"ran at 690 °C"')).toBeInTheDocument();
    const field = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Your comment" });
    await userEvent.type(field, "Could you check?");
    field.setSelectionRange(0, 0);
    await userEvent.click(await screen.findByRole("button", { name: "Bob Smith" }));
    expect(field).toHaveValue("@BobSmith Could you check?");
    await userEvent.click(screen.getByRole("button", { name: "Comment" }));
    expect(onComment).toHaveBeenCalledWith("@BobSmith Could you check?");
  });

  it("shows no chips where there is no one to mention, and keeps the text when the note changed", async () => {
    const onComment = vi.fn(async () => "The note changed.");
    show(onComment);
    await userEvent.type(screen.getByRole("textbox", { name: "Your comment" }), "Hm");
    await userEvent.click(screen.getByRole("button", { name: "Comment" }));
    expect(await screen.findByText("The note changed.")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Your comment" })).toHaveValue("Hm");
    expect(screen.queryByRole("group", { name: "Mention" })).toBeNull();
  });
});
