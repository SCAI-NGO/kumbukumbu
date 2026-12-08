// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import MarkdownView from "./MarkdownView";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function show(source: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <MarkdownView source={source} links={[]} tasksDisabled={false} onToggleTask={vi.fn()} path="/Work/Plan.md" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Code blocks in Read mode (W2)", () => {
  it("highlights a block by the language its fence names", async () => {
    show("```ts\nconst answer = 42;\n```");
    const keyword = await screen.findByText("const");
    expect(keyword.className).toMatch(/tok-keyword/);
    expect(keyword.closest("pre")).toHaveTextContent("const answer = 42;");
  });

  it("knows a fence's alias, case ignored", async () => {
    show("```Bash\necho hello\n```");
    expect((await screen.findByText("echo")).className).toMatch(/tok-/);
  });

  it("leaves a block of an unknown language as plain text", () => {
    show("```brainfudge\n+++.\n```");
    expect(screen.getByText("+++.").tagName).toBe("CODE");
  });

  it("copies a block's code, without its closing line break, and says so", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    show("```\nnpm install\nnpm test\n```");
    await user.click(screen.getByRole("button", { name: "Copy code" }));
    expect(writeText).toHaveBeenCalledWith("npm install\nnpm test");
    expect(await screen.findByText("Copied")).toBeInTheDocument();
  });

  it("gives inline code no button", () => {
    show("Run `npm test` now.");
    expect(screen.queryByRole("button", { name: "Copy code" })).toBeNull();
  });
});
