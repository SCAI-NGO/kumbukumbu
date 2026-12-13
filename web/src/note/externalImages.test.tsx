// SPDX-License-Identifier: AGPL-3.0-or-later
// An article's Commons pictures (external note images design): stored in its source's folder, embedded by vault path,
// read from the vault like every picture of a note.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeApi } from "../test/app";
import MarkdownView from "./MarkdownView";
import type { LinkView } from "./wikiLinks";

const picture = "/Work/Poets/.wikipedia/Friedrich Schiller/Portrait.jpg";
const embed = "![Portrait of Schiller](/Work/Poets/.wikipedia/Friedrich%20Schiller/Portrait.jpg)";
const attribution = "*Friedrich Schiller, 1786* · Anton Graff · [CC BY-SA 4.0](https://commons.wikimedia.org/wiki/File:Portrait.jpg)";
const source = `# Friedrich Schiller\n\n${embed}\n\n${attribution}\n`;
const links: LinkView[] = [{ line: 3, raw: embed, target: "/Work/Poets/.wikipedia/Friedrich%20Schiller/Portrait.jpg", kind: "attachment", path: picture, candidates: [] }];

const { createObjectURL, revokeObjectURL } = URL;

function show() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <MarkdownView source={source} links={links} tasksDisabled={false} onToggleTask={vi.fn()} onCreateMissing={vi.fn()} path="/Work/Poets/Friedrich Schiller.md" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:schiller");
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
});

describe("an article's pictures", () => {
  it("an article's embed renders from the vault as a blob URL, and no picture is fetched from Wikimedia", async () => {
    const fetch = fakeApi({ "GET /api/files/Work/Poets/.wikipedia/Friedrich%20Schiller/Portrait.jpg": () => new Response(new Blob(["jpg"], { type: "image/jpeg" })) });
    show();
    await userEvent.click(screen.getByRole("button", { name: "Show the image Portrait.jpg here" }));
    const image = await screen.findByRole("img", { name: "Portrait.jpg" });
    expect(image).toHaveAttribute("src", "blob:schiller");
    for (const img of document.querySelectorAll("img")) expect(img.getAttribute("src")).not.toContain("upload.wikimedia.org");
    expect(fetch.mock.calls.map(([r]) => new URL((r as Request).url).host)).toEqual([window.location.host]);
  });

  it("the attribution line renders as text with its link", async () => {
    show();
    const line = screen.getByText(/Anton Graff/);
    expect(line.textContent).toBe("Friedrich Schiller, 1786 · Anton Graff · CC BY-SA 4.0");
    expect(screen.getByRole("link", { name: "CC BY-SA 4.0" })).toHaveAttribute("href", "https://commons.wikimedia.org/wiki/File:Portrait.jpg");
  });
});
