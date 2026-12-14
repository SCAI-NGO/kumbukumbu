// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeApi, json, noContent } from "../test/app";
import AddDriveDialog from "./AddDriveDialog";

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.unstubAllGlobals();
});

const server = "https://cloud.example.org/remote.php/dav/files/chris/";
const folder = (name: string, more: object = {}) => ({ name, path: `/${name}`, folder: true, size: null, folderSize: 1024 ** 2, hasChildren: true, picked: false, ...more });

type Handlers = Parameters<typeof fakeApi>[0];

function setup(handlers: Handlers = {}) {
  const fetch = fakeApi({
    "GET /api/drives/browse": () => json(200, [folder("Notes")]),
    "GET /api/drives/count": () => json(200, { files: 3, indexable: 3, capped: false }),
    ...handlers,
  });
  const onClose = vi.fn();
  const onAdded = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AddDriveDialog onClose={onClose} onAdded={onAdded} />
    </QueryClientProvider>,
  );
  const calls = (key: string) => fetch.mock.calls.map(([r]) => r as Request).filter((r) => `${r.method} ${new URL(r.url).pathname}` === key);
  return { onClose, onAdded, calls };
}

const dialog = () => screen.getByRole("dialog", { name: "Add a drive" });

async function fillManual() {
  await userEvent.type(within(dialog()).getByLabelText("Server address"), server);
  await userEvent.type(within(dialog()).getByLabelText("Username"), "chris");
  await userEvent.type(within(dialog()).getByLabelText("App password"), "xxxxx-xxxxx-xxxxx-4f2a");
}

/** Lets the fetches and the renders they cause settle, the clock standing still. */
const settle = () => act(() => vi.advanceTimersByTimeAsync(0));

describe("AddDriveDialog", () => {
  it("Connect_shows_each_refusal_sentence", async () => {
    const refusals = [
      [400, { error: "Kumbu² talks to drives over HTTPS only. Use an address that starts with https://." }],
      [400, { error: "The server refused the username or password.", code: "unauthorised" }],
      [400, { error: "nas.example.org is on a private network. Drives reach public addresses and the private networks your admin allows, never loopback or link-local ones.", code: "private-address" }],
      [400, { error: "This address isn't a WebDAV folder.", code: "not-webdav" }],
      [502, { error: "cloud.example.org didn't answer within 10 seconds.", code: "timeout" }],
      [403, { error: "Your admin doesn't allow drives." }],
    ] as const;
    let next = 0;
    const { calls } = setup({ "POST /api/drives/connect": () => json(refusals[next][0], refusals[next++][1]) });
    await fillManual();
    for (const [, body] of refusals) {
      await userEvent.click(within(dialog()).getByRole("button", { name: "Connect" }));
      expect(await within(dialog()).findByRole("alert")).toHaveTextContent(body.error);
    }
    expect(await calls("POST /api/drives/connect")[0].json()).toEqual({ address: server, username: "chris", password: "xxxxx-xxxxx-xxxxx-4f2a" });
    // Still the first step: nothing to pick from.
    expect(within(dialog()).getByText("Step 1 of 2")).toBeInTheDocument();
  });

  it("goes on to the picker after a manual connect, and adds the drive with its name and picks", async () => {
    const { onAdded, calls } = setup({
      "POST /api/drives/connect": () => json(200, { connection: "c1", server, name: "cloud.example.org" }),
      "POST /api/drives": () => json(201, { id: "v9", name: "Home Nextcloud", notes: 0, kind: "webdav", canWrite: false }),
      "GET /api/vaults": () => json(200, []),
    });
    await fillManual();
    await userEvent.click(within(dialog()).getByRole("button", { name: "Connect" }));
    expect(await within(dialog()).findByText("Step 2 of 2")).toBeInTheDocument();
    const name = within(dialog()).getByLabelText("Name of the drive");
    expect(name).toHaveValue("cloud.example.org");
    await userEvent.clear(name);
    await userEvent.type(name, "Home Nextcloud");
    await userEvent.click(await within(dialog()).findByRole("checkbox", { name: "Notes" }));
    await userEvent.click(within(dialog()).getByRole("button", { name: "Add drive" }));
    await vi.waitFor(() => expect(onAdded).toHaveBeenCalledWith("Home Nextcloud"));
    expect(await calls("POST /api/drives")[0].json()).toEqual({ connection: "c1", name: "Home Nextcloud", picks: ["/Notes"] });
    expect(new URL(calls("GET /api/drives/browse")[0].url).searchParams.get("connection")).toBe("c1");
  });

  it("Sign_in_with_nextcloud_opens_the_login_tab_and_waits", async () => {
    const open = vi.fn(() => null);
    vi.stubGlobal("open", open);
    const { calls } = setup({
      "POST /api/drives/nextcloud": () => json(200, { flow: "f1", loginUrl: "https://cloud.example.org/login/v2/flow/abc" }),
      "POST /api/drives/nextcloud/f1/poll": () => json(200, { state: "waiting" }),
      "DELETE /api/drives/nextcloud/f1": () => noContent(),
    });
    await userEvent.type(within(dialog()).getByLabelText("Server address"), "https://cloud.example.org");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.click(within(dialog()).getByRole("button", { name: "Sign in with Nextcloud" }));
    await settle();
    expect(await calls("POST /api/drives/nextcloud")[0].json()).toEqual({ address: "https://cloud.example.org" });
    expect(open).toHaveBeenCalledWith("https://cloud.example.org/login/v2/flow/abc", "_blank", "noopener,noreferrer");
    expect(within(dialog()).getByText("Finish signing in in the Nextcloud tab.")).toBeInTheDocument();
    // The way back to the tab, should the browser have kept it from opening.
    expect(within(dialog()).getByRole("link", { name: "Open the sign-in page again" })).toHaveAttribute("rel", "noopener noreferrer");

    // Every 2 seconds, one ask.
    await act(() => vi.advanceTimersByTimeAsync(1999));
    expect(calls("POST /api/drives/nextcloud/f1/poll")).toHaveLength(0);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(calls("POST /api/drives/nextcloud/f1/poll")).toHaveLength(1);
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(calls("POST /api/drives/nextcloud/f1/poll")).toHaveLength(2);

    fireEvent.click(within(dialog()).getByRole("button", { name: "Cancel" }));
    await settle();
    expect(calls("DELETE /api/drives/nextcloud/f1")).toHaveLength(1);
    // Back to the first step, asking no more.
    expect(within(dialog()).getByRole("button", { name: "Sign in with Nextcloud" })).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(6000));
    expect(calls("POST /api/drives/nextcloud/f1/poll")).toHaveLength(2);
  });

  it("Sign_in_success_goes_on_to_the_picker", async () => {
    vi.stubGlobal("open", vi.fn(() => null));
    const { calls } = setup({
      "POST /api/drives/nextcloud": () => json(200, { flow: "f1", loginUrl: "https://cloud.example.org/login/v2/flow/abc" }),
      "POST /api/drives/nextcloud/f1/poll": () => json(200, { state: "signed-in", connection: "c7", server, name: "cloud.example.org", username: "chris" }),
    });
    await userEvent.type(within(dialog()).getByLabelText("Server address"), "https://cloud.example.org");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.click(within(dialog()).getByRole("button", { name: "Sign in with Nextcloud" }));
    await settle();
    await act(() => vi.advanceTimersByTimeAsync(2000));
    // The folders come in, the query cache's notices on the same clock.
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(within(dialog()).getByText("Step 2 of 2")).toBeInTheDocument();
    expect(within(dialog()).getByRole("heading", { name: "Which folders should Kumbu² show?" })).toBeInTheDocument();
    expect(within(dialog()).getByRole("checkbox", { name: "Notes" })).toBeInTheDocument();
    expect(new URL(calls("GET /api/drives/browse")[0].url).searchParams.get("connection")).toBe("c7");
  });

  /** Signs in with Nextcloud and reaches the picker, the clock faked, as the success above. */
  async function signInToPicker() {
    await userEvent.type(within(dialog()).getByLabelText("Server address"), "https://cloud.example.org");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.click(within(dialog()).getByRole("button", { name: "Sign in with Nextcloud" }));
    await settle();
    await act(() => vi.advanceTimersByTimeAsync(2000));
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(within(dialog()).getByRole("checkbox", { name: "Notes" })).toBeInTheDocument();
  }

  const signedIn = {
    "POST /api/drives/nextcloud": () => json(200, { flow: "f1", loginUrl: "https://cloud.example.org/login/v2/flow/abc" }),
    "POST /api/drives/nextcloud/f1/poll": () => json(200, { state: "signed-in", connection: "c7", server, name: "cloud.example.org", username: "chris" }),
    "DELETE /api/drives/nextcloud/f1": () => noContent(),
  };

  it("cancels a signed-in connection when the picker is cancelled, so the server revokes its app password", async () => {
    vi.stubGlobal("open", vi.fn(() => null));
    const { onClose, calls } = setup(signedIn);
    await signInToPicker();
    fireEvent.click(within(dialog()).getByRole("button", { name: "Cancel" }));
    await settle();
    expect(onClose).toHaveBeenCalled();
    expect(calls("DELETE /api/drives/nextcloud/f1")).toHaveLength(1);
    cleanup();
    await settle();
    expect(calls("DELETE /api/drives/nextcloud/f1")).toHaveLength(1);
  });

  it("cancels a signed-in connection when the dialog goes at the picker", async () => {
    vi.stubGlobal("open", vi.fn(() => null));
    const { calls } = setup(signedIn);
    await signInToPicker();
    cleanup();
    await settle();
    expect(calls("DELETE /api/drives/nextcloud/f1")).toHaveLength(1);
  });

  it("leaves a signed-in connection that became a drive alone", async () => {
    vi.stubGlobal("open", vi.fn(() => null));
    const { onAdded, calls } = setup({
      ...signedIn,
      "POST /api/drives": () => json(201, { id: "v9", name: "cloud.example.org", notes: 0, kind: "webdav", canWrite: false }),
      "GET /api/vaults": () => json(200, []),
    });
    await signInToPicker();
    fireEvent.click(within(dialog()).getByRole("checkbox", { name: "Notes" }));
    fireEvent.click(within(dialog()).getByRole("button", { name: "Add drive" }));
    await settle();
    await settle();
    expect(onAdded).toHaveBeenCalledWith("cloud.example.org");
    cleanup();
    await settle();
    expect(calls("DELETE /api/drives/nextcloud/f1")).toHaveLength(0);
  });

  it("A_foreign_origin_refusal_shows_its_sentence", async () => {
    const open = vi.fn(() => null);
    vi.stubGlobal("open", open);
    setup({
      "POST /api/drives/nextcloud": () =>
        json(400, { error: "This server's sign-in points somewhere else. Use a username and app password instead.", code: "foreign-origin" }),
    });
    await userEvent.type(within(dialog()).getByLabelText("Server address"), "https://cloud.example.org");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Sign in with Nextcloud" }));
    expect(await within(dialog()).findByRole("alert")).toHaveTextContent("This server's sign-in points somewhere else. Use a username and app password instead.");
    expect(open).not.toHaveBeenCalled();
    // The manual way stays, under its heading.
    expect(within(dialog()).getByText("Or use a username and app password")).toBeInTheDocument();
  });

  it("cancels a sign-in still waiting when the dialog closes", async () => {
    vi.stubGlobal("open", vi.fn(() => null));
    const { onClose, calls } = setup({
      "POST /api/drives/nextcloud": () => json(200, { flow: "f1", loginUrl: "https://cloud.example.org/login/v2/flow/abc" }),
      "POST /api/drives/nextcloud/f1/poll": () => json(200, { state: "waiting" }),
      "DELETE /api/drives/nextcloud/f1": () => noContent(),
    });
    await userEvent.type(within(dialog()).getByLabelText("Server address"), "https://cloud.example.org");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Sign in with Nextcloud" }));
    await within(dialog()).findByText("Finish signing in in the Nextcloud tab.");
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
    cleanup();
    await vi.waitFor(() => expect(calls("DELETE /api/drives/nextcloud/f1")).toHaveLength(1));
  });
});
