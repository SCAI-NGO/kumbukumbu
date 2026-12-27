// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSession } from "../../state/session";
import { fakeApi, json, noContent, renderApp, user } from "../../test/app";

vi.mock("../../voice/player", () => ({ Player: class {} }));

const info = {
  host: "api.eu.residency.elevenlabs.io",
  ttsModel: "eleven_v4_turbo",
  sttModel: "scribe_v3_live",
  defaultVoice: null,
  byok: false,
  ready: true,
  last4: null,
  zeroRetention: false,
  region: "eu",
  usage: null,
  read: true,
  dictate: true,
  page: null,
};
const voices = { voices: [{ id: "rachel", name: "Rachel", language: "en", category: "premade", gender: "female", description: null }], hidden: 0 };

function api(voice: unknown, overrides: Record<string, (r: Request) => Response | Promise<Response>> = {}) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, []),
    "GET /api/account/preferences": () => json(200, { askPasswordForDownloads: true }),
    "GET /api/vault-events": () => json(200, []),
    "GET /api/account/storage": () => json(200, { used: 0, limit: null }),
    "GET /api/account/embeddings-key": () => json(200, { offered: false, keySaved: false, last4: null, refusedAt: null }),
    "GET /api/voice": () => (voice ? json(200, voice) : json(404, { error: "This server doesn't offer voice." })),
    "GET /api/voice/voices": () => json(200, voices),
    ...overrides,
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
  localStorage.clear();
});

const section = () => screen.findByRole("region", { name: "Voice" });

describe("Settings, Services: Voice", () => {
  it("isn't there while the server doesn't offer voice", async () => {
    api(null);
    renderApp("/settings/services/voice");
    expect(await screen.findByText("This server offers no services.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Services" })).not.toBeInTheDocument();
  });

  it("is a tab of Services when it does, with the voice picker and where the data goes", async () => {
    api(info);
    renderApp("/settings/services/voice");
    const region = await section();
    expect(screen.getByRole("tab", { name: "Voice" })).toHaveAttribute("aria-selected", "true");
    expect(await within(region).findByRole("radio", { name: "Rachel" })).toBeInTheDocument();
    const note = within(region).getByRole("note");
    expect(note).toHaveTextContent("ElevenLabs");
    expect(note).toHaveTextContent("the European Union");
    expect(note).not.toHaveTextContent("keeps none");
    // The operator's key: no key of one's own offered, no quota shown.
    expect(within(region).queryByRole("group", { name: "ElevenLabs key" })).not.toBeInTheDocument();
    expect(within(region).queryByRole("group", { name: "This month" })).not.toBeInTheDocument();
  });

  it("says when ElevenLabs keeps nothing", async () => {
    api({ ...info, zeroRetention: true });
    renderApp("/settings/services/voice");
    expect(within(await section()).getByText(/keeps none of it/)).toBeInTheDocument();
  });

  it("shows this month's use, reading also in minutes, and no limit where there is none", async () => {
    api({ ...info, usage: { characters: 9000, charactersAllowed: 45000, seconds: 300, secondsAllowed: null } });
    renderApp("/settings/services/voice");
    const month = within(within(await section()).getByRole("group", { name: "This month" }));
    expect(month.getByText("9,000 of 45,000 characters (about 10 of 50 min)")).toBeInTheDocument();
    expect(month.getByRole("meter", { name: "Reading aloud" })).toHaveAttribute("aria-valuenow", "20");
    expect(month.getByText("5 min, no limit")).toBeInTheDocument();
    expect(month.queryByRole("meter", { name: "Dictation" })).not.toBeInTheDocument();
  });

  it("adds a key of one's own and then offers the voices", async () => {
    let view: unknown = { ...info, byok: true, ready: false };
    const bodies: unknown[] = [];
    api(view, {
      "GET /api/voice": () => json(200, view),
      "PUT /api/voice/key": async (r) => {
        bodies.push(await r.json());
        view = { ...info, byok: true, ready: true, last4: "wxyz" };
        return json(200, view);
      },
    });
    renderApp("/settings/services/voice");
    const region = await section();
    const key = within(region).getByRole("group", { name: "ElevenLabs key" });
    expect(key).toHaveTextContent("Not saved");
    expect(within(region).queryByRole("radiogroup")).not.toBeInTheDocument();
    await userEvent.click(within(key).getByRole("button", { name: "Add a key…" }));
    const dialog = await screen.findByRole("dialog", { name: "Add an ElevenLabs key" });
    expect(dialog).toHaveTextContent("the text read aloud and what you dictate go to ElevenLabs");
    await userEvent.type(within(dialog).getByLabelText("ElevenLabs key"), " sk_eleven_wxyz ");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save key" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Add an ElevenLabs key" })).not.toBeInTheDocument());
    expect(bodies).toEqual([{ key: "sk_eleven_wxyz" }]);
    expect(await within(key).findByText("Saved · ends in …wxyz")).toBeInTheDocument();
    expect(await within(region).findByRole("radio", { name: "Rachel" })).toBeInTheDocument();
  });

  it("shows the server's sentence for a refused key", async () => {
    api({ ...info, byok: true, ready: false }, { "PUT /api/voice/key": () => json(400, { error: "ElevenLabs refused this key." }) });
    renderApp("/settings/services/voice");
    await userEvent.click(within(await section()).getByRole("button", { name: "Add a key…" }));
    const dialog = await screen.findByRole("dialog", { name: "Add an ElevenLabs key" });
    await userEvent.type(within(dialog).getByLabelText("ElevenLabs key"), "sk_wrong_0000");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save key" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("ElevenLabs refused this key.");
  });

  it("removes a key of one's own after asking", async () => {
    let view: unknown = { ...info, byok: true, ready: true, last4: "abcd" };
    let removed = false;
    api(view, {
      "GET /api/voice": () => json(200, view),
      "DELETE /api/voice/key": () => {
        removed = true;
        view = { ...info, byok: true, ready: false };
        return noContent();
      },
    });
    renderApp("/settings/services/voice");
    const key = within(await section()).getByRole("group", { name: "ElevenLabs key" });
    expect(key).toHaveTextContent("Saved · ends in …abcd");
    await userEvent.click(within(key).getByRole("button", { name: "Replace…" }));
    await userEvent.click(within(await screen.findByRole("dialog", { name: "Replace the ElevenLabs key" })).getByRole("button", { name: "Cancel" }));
    await userEvent.click(within(key).getByRole("button", { name: "Remove…" }));
    const ask = await screen.findByRole("alertdialog", { name: "Remove the ElevenLabs key?" });
    await userEvent.click(within(ask).getByRole("button", { name: "Remove key" }));
    await waitFor(() => expect(removed).toBe(true));
    expect(await within(key).findByRole("button", { name: "Add a key…" })).toBeInTheDocument();
  });

  describe("where the admin's page decides", () => {
    const cap = (o: object = {}) => ({ server: false, own: false, used: null, allowed: null, ...o });
    // As the server sends it: an own key serves only once it is saved.
    const paged = (read: { server?: boolean; own?: boolean }, dictate: { server?: boolean; own?: boolean }, o: { last4?: string | null; byok?: boolean } = {}) => {
      const saved = (o.last4 ?? null) !== null;
      return { ...info, read: !!read.server || (!!read.own && saved), dictate: !!dictate.server || (!!dictate.own && saved), page: { read, dictate }, ready: true, ...o };
    };

    it("shows the server's reading budget and dictation minutes on the page", async () => {
      api(paged(cap({ server: true, used: 9000, allowed: 45000 }), cap({ server: true, used: 5, allowed: null })));
      renderApp("/settings/services/voice");
      const region = await section();
      expect(within(region).getByRole("note")).toHaveTextContent("ElevenLabs");
      expect(within(region).getByText("Provided by your server (ElevenLabs): 9,000 of 45,000 characters used this month")).toBeInTheDocument();
      expect(within(region).getByText("Provided by your server (ElevenLabs): 5 min used this month, no limit")).toBeInTheDocument();
      expect(await within(region).findByRole("radio", { name: "Rachel" })).toBeInTheDocument();
    });

    it("offers a key of one's own only where the page allows it", async () => {
      api(paged(cap({ own: true }), cap(), { byok: true }));
      renderApp("/settings/services/voice");
      const region = await section();
      expect(within(region).getByText("You may add your own ElevenLabs key for reading aloud.")).toBeInTheDocument();
      expect(within(region).getByRole("group", { name: "ElevenLabs key" })).toBeInTheDocument();
      expect(within(region).getByText("Add your key to choose a voice.")).toBeInTheDocument();
      expect(within(region).queryByRole("radiogroup")).not.toBeInTheDocument();
      cleanup();
      api(paged(cap({ server: true, used: 0, allowed: null }), cap({ server: true, used: 0, allowed: null })));
      renderApp("/settings/services/voice");
      await within(await section()).findByRole("radio", { name: "Rachel" });
      expect(screen.queryByText(/You may add your own ElevenLabs key/)).not.toBeInTheDocument();
      expect(screen.queryByRole("group", { name: "ElevenLabs key" })).not.toBeInTheDocument();
    });

    it("says the server doesn't offer dictation to them", async () => {
      api(paged(cap({ server: true, used: 1, allowed: 10 }), cap()));
      renderApp("/settings/services/voice");
      const region = await section();
      expect(within(region).getByText("Your server doesn't offer dictation to you.")).toBeInTheDocument();
      expect(within(region).queryByText("Your server doesn't offer reading aloud to you.")).not.toBeInTheDocument();
    });

    it("says which capabilities a key of one's own is for, and shows a line for one served by it alone", async () => {
      api(paged(cap({ server: true, used: 0, allowed: null }), cap({ own: true }), { byok: true, last4: "abcd" }));
      renderApp("/settings/services/voice");
      const region = await section();
      expect(within(region).getByText("You may add your own ElevenLabs key for dictation.")).toBeInTheDocument();
      expect(within(region).getByText("With a key of your own.")).toBeInTheDocument();
    });

    it("says on removing a key what actually stops", async () => {
      api(paged(cap({ server: true, used: 0, allowed: null }), cap({ own: true }), { byok: true, last4: "abcd" }));
      renderApp("/settings/services/voice");
      await userEvent.click(within(await section()).getByRole("button", { name: "Remove…" }));
      expect(await screen.findByText("Dictation stops until you add a key again.")).toBeInTheDocument();
      cleanup();
      api(paged(cap({ server: true, used: 0, allowed: null }), cap({ server: true, used: 0, allowed: null, own: true }), { byok: true, last4: "abcd" }));
      renderApp("/settings/services/voice");
      await userEvent.click(within(await section()).getByRole("button", { name: "Remove…" }));
      expect(await screen.findByText("Your server's key keeps serving you.")).toBeInTheDocument();
    });
  });
});
