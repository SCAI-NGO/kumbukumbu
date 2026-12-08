// SPDX-License-Identifier: AGPL-3.0-or-later
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { useDialog } from "./useDialog";

function Dialog({ name, onClose, onOutside, asks, children }: { name: string; onClose(): void; onOutside?: () => void; asks?: boolean; children?: ReactNode }) {
  const dialog = useDialog<HTMLDivElement>(onClose, undefined, { onOutside, asks });
  return (
    <div data-testid={`${name}-backdrop`}>
      <div ref={dialog} role="dialog" aria-modal="true" aria-label={name}>
        <button type="button">Inside {name}</button>
        {children}
      </div>
    </div>
  );
}

function Page({ children }: { children: ReactNode }) {
  return (
    <>
      <button type="button">Behind</button>
      {children}
    </>
  );
}

describe("a click outside the dialog", () => {
  it("closes it", async () => {
    const onClose = vi.fn();
    render(<Page>{<Dialog name="One" onClose={onClose} />}</Page>);
    await userEvent.click(screen.getByTestId("One-backdrop"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes it on whatever lies behind, too", async () => {
    const onClose = vi.fn();
    render(<Page>{<Dialog name="One" onClose={onClose} />}</Page>);
    await userEvent.click(screen.getByRole("button", { name: "Behind" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("leaves it open for a click inside", async () => {
    const onClose = vi.fn();
    render(<Dialog name="One" onClose={onClose} />);
    await userEvent.click(screen.getByRole("button", { name: "Inside One" }));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("leaves it open for a press that starts inside and ends outside (selecting text)", async () => {
    const onClose = vi.fn();
    render(<Dialog name="One" onClose={onClose} />);
    await userEvent.pointer([
      { keys: "[MouseLeft>]", target: screen.getByRole("button", { name: "Inside One" }) },
      { target: screen.getByTestId("One-backdrop") },
      { keys: "[/MouseLeft]", target: screen.getByTestId("One-backdrop") },
    ]);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("leaves it open for the click that opened it", async () => {
    const onClose = vi.fn();
    function Opener() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open
          </button>
          {open && <Dialog name="One" onClose={onClose} />}
        </>
      );
    }
    render(<Opener />);
    await userEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(screen.getByRole("dialog", { name: "One" })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes only the topmost of two", async () => {
    const lower = vi.fn();
    const upper = vi.fn();
    render(
      <>
        <Dialog name="Lower" onClose={lower} />
        <Dialog name="Upper" onClose={upper} />
      </>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Inside Lower" }));
    expect(upper).toHaveBeenCalledTimes(1);
    expect(lower).not.toHaveBeenCalled();
  });

  it("calls onOutside where the dialog gives one, instead of the Escape action", async () => {
    const onClose = vi.fn();
    const onOutside = vi.fn();
    render(<Page>{<Dialog name="One" onClose={onClose} onOutside={onOutside} />}</Page>);
    await userEvent.click(screen.getByTestId("One-backdrop"));
    expect(onOutside).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("leaves it open for a click on a menu or a toast over it", async () => {
    const onClose = vi.fn();
    render(
      <>
        <Dialog name="One" onClose={onClose} />
        <div role="menu">
          <button type="button" role="menuitem">
            Item
          </button>
        </div>
        <div role="status">
          <button type="button">Undo</button>
        </div>
      </>,
    );
    await userEvent.click(screen.getByRole("menuitem", { name: "Item" }));
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("a dialog someone typed into", () => {
  const form = (
    <>
      <label>
        Name <input />
      </label>
      <label>
        Filter <input type="search" />
      </label>
    </>
  );

  it("stays open for a click outside and nudges instead", async () => {
    const onClose = vi.fn();
    render(<Dialog name="One" onClose={onClose}>{form}</Dialog>);
    await userEvent.type(screen.getByRole("textbox", { name: "Name" }), "draft");
    await userEvent.click(screen.getByTestId("One-backdrop"));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "One" })).toHaveAttribute("data-nudge");
  });

  it("still closes with Escape", async () => {
    const onClose = vi.fn();
    render(<Dialog name="One" onClose={onClose}>{form}</Dialog>);
    await userEvent.type(screen.getByRole("textbox", { name: "Name" }), "draft");
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes as before when only a search field was typed into", async () => {
    const onClose = vi.fn();
    render(<Dialog name="One" onClose={onClose}>{form}</Dialog>);
    await userEvent.type(screen.getByRole("searchbox", { name: "Filter" }), "abc");
    await userEvent.click(screen.getByTestId("One-backdrop"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes through its own question where it asks before throwing a change away", async () => {
    const onClose = vi.fn();
    render(
      <Dialog name="One" onClose={onClose} asks>
        {form}
      </Dialog>,
    );
    await userEvent.type(screen.getByRole("textbox", { name: "Name" }), "draft");
    await userEvent.click(screen.getByTestId("One-backdrop"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes again once the form was sent", async () => {
    const onClose = vi.fn();
    render(
      <Dialog name="One" onClose={onClose}>
        <form onSubmit={(e) => e.preventDefault()}>
          <label>
            Title <input />
          </label>
          <button type="submit">Save</button>
        </form>
      </Dialog>,
    );
    await userEvent.type(screen.getByRole("textbox", { name: "Title" }), "draft");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await userEvent.click(screen.getByTestId("One-backdrop"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("doesn't count what was typed into a dialog opened over it", async () => {
    const outer = vi.fn();
    function Window() {
      const [inner, setInner] = useState(false);
      return (
        <Dialog name="Window" onClose={outer}>
          <button type="button" onClick={() => setInner(true)}>
            Change key
          </button>
          {inner && (
            <Dialog name="Inner" onClose={() => setInner(false)}>
              <label>
                Key <input />
              </label>
            </Dialog>
          )}
        </Dialog>
      );
    }
    render(<Window />);
    await userEvent.click(screen.getByRole("button", { name: "Change key" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Key" }), "abc");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Inner" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId("Window-backdrop"));
    expect(outer).toHaveBeenCalledTimes(1);
  });
});
