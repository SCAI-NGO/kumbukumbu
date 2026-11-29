// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import Presentation from "./Presentation";

const note = "---\ntitle: Talk\n---\n# One\n\n---\n\n# Two\n\n---\n\n# Three";

function present(text = note, line = 0) {
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Presentation path="/Work/talk.md" text={text} line={line} onClose={onClose} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return onClose;
}

const shown = () => screen.getByRole("heading", { level: 1 }).textContent;
const key = (key: string) => fireEvent.keyDown(document, { key });

describe("a presentation", () => {
  it("shows_one_slide_at_a_time_and_says_which", () => {
    present();
    expect(shown()).toBe("One");
    expect(screen.getAllByRole("heading")).toHaveLength(1);
    expect(screen.getByText("1 / 3")).toBeInTheDocument();
  });

  it("goes_on_with_space_and_the_right_arrow_and_back_with_the_left", () => {
    present();
    key(" ");
    expect(shown()).toBe("Two");
    key("ArrowRight");
    expect(shown()).toBe("Three");
    key("ArrowRight");
    expect(shown()).toBe("Three");
    key("ArrowLeft");
    expect(shown()).toBe("Two");
    key("ArrowLeft");
    key("ArrowLeft");
    expect(shown()).toBe("One");
  });

  it("takes_a_presenter_remotes_page_keys", () => {
    present();
    key("PageDown");
    expect(shown()).toBe("Two");
    key("PageUp");
    expect(shown()).toBe("One");
  });

  it("starts_at_the_slide_that_holds_the_line_asked_for", () => {
    present(note, 12);
    expect(shown()).toBe("Three");
  });

  it("ends_with_escape", () => {
    const onClose = present();
    key("Escape");
    expect(onClose).toHaveBeenCalled();
  });

  it("can_be_stepped_and_ended_by_touch", async () => {
    const onClose = present();
    await userEvent.click(screen.getByRole("button", { name: "Next slide" }));
    expect(shown()).toBe("Two");
    await userEvent.click(screen.getByRole("button", { name: "Previous slide" }));
    expect(shown()).toBe("One");
    await userEvent.click(screen.getByRole("button", { name: "End presentation" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("ends_when_fullscreen_does_and_leaves_it_when_ended", async () => {
    let element: Element | null = null;
    const exit = vi.fn(() => Promise.resolve());
    Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => element });
    document.exitFullscreen = exit;
    try {
      const onClose = present();
      element = document.documentElement;
      await act(async () => {
        document.dispatchEvent(new Event("fullscreenchange"));
      });
      expect(onClose).not.toHaveBeenCalled();
      element = null;
      await act(async () => {
        document.dispatchEvent(new Event("fullscreenchange"));
      });
      expect(onClose).toHaveBeenCalled();
      element = document.documentElement;
      cleanup();
      expect(exit).toHaveBeenCalled();
    } finally {
      delete (document as { exitFullscreen?: unknown }).exitFullscreen;
      delete (document as { fullscreenElement?: unknown }).fullscreenElement;
    }
  });

  it("says_when_there_is_nothing_to_show", () => {
    present("---\nk: v\n---\n");
    expect(screen.getByText("This note has nothing to present.")).toBeInTheDocument();
  });
});
