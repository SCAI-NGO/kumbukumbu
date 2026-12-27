// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "../api/client";
import { closeRun, useAiRun } from "../ai/run";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { aiInfo, aiVault } from "../test/ai";
import { fakeApi, json, renderApp, user } from "../test/app";
import { fakeMicrophone } from "../test/microphone";
import { askFirst, askIfUntold, endAsking, useAsked } from "./store";

// Web Audio isn't in jsdom: a player whose blocks are asked for and never come.
vi.mock("../voice/player", () => ({
  Player: class {
    now = 0;
    analyser = undefined;
    enqueue() {
      return new Promise(() => {});
    }
    pause() {}
    resume() {}
    close() {}
  },
}));

afterEach(() => {
  closeRun();
  endAsking();
  useAiRun.setState({ accepting: null, picking: null, prompting: null, studio: null });
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  useSession.getState().reset();
  useEditor.getState().reset();
});

const stream = (...frames: object[]) => new Response(frames.map((f) => JSON.stringify(f) + "\n").join(""), { status: 200, headers: { "Content-Type": "application/x-ndjson" } });
const embedders = [
  { name: "internal", label: "This server", description: null, external: false, available: true, reason: null, default: false },
  { name: "tensorx", label: "TensorX", description: null, external: true, encrypted: true, available: true, reason: null, default: true },
];
const voice = { host: "api.elevenlabs.io", ttsModel: "t", sttModel: "s", defaultVoice: "v1", byok: false, ready: true, last4: null, zeroRetention: false, region: "default", usage: null, read: true, dictate: true, page: null, askRead: true, askDictate: true };

/** A server whose key for Anthropic is the admin's: it runs nothing until she was told. */
function server({ vault = {} as object, offer = false, refusing = false } = {}) {
  const told: string[] = [];
  const runs: object[] = [];
  const chosen: string[] = [];
  const now = { vault: { id: "v1", name: "Work", notes: 1, embeddings: "internal", pending: false, canWrite: true, level: "owner", readOnlyMine: false, readOnlyOwner: false, notForAi: false, members: 0, embeddingsOffer: offer ? "tensorx" : null, ...vault } };
  fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [now.vault]),
    "GET /api/embeddings": () => json(200, embedders),
    "GET /api/vaults/Work/tree": () => json(200, { damaged: 0, root: { name: "Work", path: "/Work", folders: [], notes: [{ name: "inbox.md", path: "/Work/inbox.md", size: 10 }] } }),
    "GET /api/account/favourites": () => json(200, { favourites: [] }),
    "GET /api/notes/*": () => json(200, { path: "/Work/inbox.md", content: "# inbox\n\nwe met.\n", version: "v1", lastWriter: "ada", lastWriteAt: "2026-12-08T09:00:00Z", current: true, readOnlyMine: false, readOnlyOwner: false, notForAiMine: false, notForAiOwner: false }),
    "GET /api/links/*": () => json(200, []),
    "GET /api/backlinks/*": () => json(200, []),
    "GET /api/changes": () => json(200, []),
    "GET /api/member-notices": () => json(200, []),
    "GET /api/ai": () => json(200, aiInfo),
    "GET /api/ai/vaults/Work": () => json(200, aiVault),
    "GET /api/ai/prompts": () => json(200, []),
    "GET /api/voice": () => json(200, voice),
    "GET /api/voice/voices": () => json(200, { voices: [], hidden: 0 }),
    "POST /api/ai/run": async (r) => {
      runs.push(await r.json());
      if (!told.includes("anthropic")) return json(409, { error: "Text would go to Anthropic for the first time.", type: "anthropic", code: "ai-provider-untold" });
      return stream({ t: "start", level: "quick", model: "Claude Haiku 5.5", upstream: "Anthropic", effort: "low", mode: "replace" }, { t: "text", d: "We met." }, { t: "done", stop: "end_turn", in: 1, out: 1 });
    },
    "PATCH /api/account/settings": async (r) => {
      if (refusing) return json(503, { error: "Try again in a moment." });
      told.push(...((await r.json()) as { providersTold: string[] }).providersTold);
      return json(200, {});
    },
    "PUT /api/vaults/Work/embeddings": async (r) => {
      const { provider } = (await r.json()) as { provider: string };
      chosen.push(provider);
      now.vault = { ...now.vault, embeddings: provider, embeddingsOffer: null };
      return json(200, now.vault);
    },
    "GET /*": () => json(404, { error: "Not here" }),
  });
  return { told, runs, chosen };
}

const open = async () => {
  renderApp("/notes/Work/inbox.md");
  await screen.findByRole("heading", { name: "inbox" });
};
const proofread = async () => {
  await userEvent.click(await screen.findByRole("button", { name: "AI" }));
  await userEvent.click(await within(await screen.findByRole("menu", { name: "AI" })).findByRole("menuitem", { name: /^Proofread/ }));
};
const notice = async (name: string) => within(await screen.findByRole("dialog", { name }));

describe("asked before text leaves the server (ADR 0228)", () => {
  it("holds an action back, says who gets what, and runs it after the yes", async () => {
    const { told, runs } = server();
    await open();
    await proofread();

    const asked = await notice("This note goes to Anthropic");
    expect(asked.getByText(/^It gets what an AI action works on: .* Never the whole vault\.$/)).toBeInTheDocument();
    expect(asked.getByText("How long Anthropic keeps it, and what for, is set by its terms, not by Kumbu².")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "AI result" })).toBeNull();

    await userEvent.click(asked.getByRole("button", { name: "Send to Anthropic" }));
    expect(await within(await screen.findByRole("region", { name: "AI result" })).findByText(/We met\./)).toBeInTheDocument();
    expect(told).toEqual(["anthropic"]);
    expect(runs).toHaveLength(2);
    expect(runs[1]).toEqual(runs[0]);
    expect(screen.queryByRole("dialog", { name: "This note goes to Anthropic" })).toBeNull();
  });

  it("runs nothing on Not now, and asks again the next time", async () => {
    const { told, runs } = server();
    await open();
    await proofread();
    await userEvent.click((await notice("This note goes to Anthropic")).getByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("region", { name: "AI result" })).toBeNull();
    expect([told, runs.length]).toEqual([[], 1]);
    await proofread();
    await notice("This note goes to Anthropic");
  });

  it("goes on with nothing where the yes couldn't be kept, and says why", async () => {
    const { runs } = server({ refusing: true });
    await open();
    await proofread();
    const asked = await notice("This note goes to Anthropic");
    await userEvent.click(asked.getByRole("button", { name: "Send to Anthropic" }));
    expect(await asked.findByRole("alert")).toHaveTextContent("Try again in a moment.");
    expect(runs).toHaveLength(1);
  });

  it("asks before a note is read aloud, once for reading and dictation", async () => {
    const { getUserMedia } = fakeMicrophone();
    const { told } = server();
    await open();
    await userEvent.click(await screen.findByRole("button", { name: "Read aloud" }));
    const asked = await notice("This note goes to ElevenLabs");
    expect(asked.getByText("It gets the text that is read aloud to you and, when you dictate, what you say.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Reading aloud" })).toBeNull();

    await userEvent.click(asked.getByRole("button", { name: "Send to ElevenLabs" }));
    expect(await screen.findByRole("region", { name: "Reading aloud" })).toBeInTheDocument();
    expect(told).toEqual(["elevenlabs"]);

    await userEvent.click(screen.getByRole("button", { name: "Write" }));
    await userEvent.click(await screen.findByRole("button", { name: /^Dictate/ }));
    await waitFor(() => expect(getUserMedia).toHaveBeenCalled());
    expect(screen.queryByRole("dialog", { name: /goes to ElevenLabs/ })).toBeNull();
  });

  it("asks before a dictation", async () => {
    const { getUserMedia } = fakeMicrophone();
    server();
    await open();
    await userEvent.click(await screen.findByRole("button", { name: "Write" }));
    await userEvent.click(await screen.findByRole("button", { name: /^Dictate/ }));
    const asked = await notice("What you say goes to ElevenLabs");
    expect(getUserMedia).not.toHaveBeenCalled();
    await userEvent.click(asked.getByRole("button", { name: "Send to ElevenLabs" }));
    await waitFor(() => expect(getUserMedia).toHaveBeenCalled());
  });

  it("asks only for the server's own refusal", () => {
    const then = vi.fn();
    expect(askIfUntold(new HttpError(409, "No.", "anthropic", "ai-prompt-unaccepted"), "note", then)).toBe(false);
    expect(askIfUntold(new Error("No."), "note", then)).toBe(false);
    expect(askIfUntold(new HttpError(409, "No.", "anthropic", "ai-provider-untold"), "pdf", then)).toBe(true);
    expect(useAsked.getState().asked).toEqual({ provider: "anthropic", what: "pdf", then });
    expect(then).not.toHaveBeenCalled();
  });

  it("names a picture, or a PDF, as what goes", async () => {
    server();
    await open();
    act(() => askFirst({ provider: "anthropic", what: "picture", then: () => {} }));
    await notice("This picture goes to Anthropic");
    act(() => askFirst({ provider: "anthropic", what: "pdf", then: () => {} }));
    await notice("This PDF goes to Anthropic");
  });
});

describe("search by meaning at an outside default (ADR 0228)", () => {
  const card = async () => within(await screen.findByRole("region", { name: "Semantic search in Work" }));

  it.each([
    ["Send to TensorX", "tensorx"],
    ["Keep on this server", "internal"],
  ])("asks the owner above the vault's notes; %s is stored, and nothing asks again", async (button, provider) => {
    const { chosen } = server({ offer: true, vault: { members: 2 } });
    await open();
    const asked = await card();
    expect(asked.getByText(/^Better search by meaning is ready\./)).toHaveTextContent("the text of every section in Work is sent to TensorX, now and for every change");
    expect(asked.getByText("Work is shared with 2 people. Their notes, too, go to TensorX from now on. They will be told.")).toBeInTheDocument();
    await userEvent.click(asked.getByRole("button", { name: button }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Semantic search in Work" })).toBeNull());
    expect(chosen).toEqual([provider]);
  });

  it.each([
    ["All right", "tensorx"],
    ["Use this server instead", "internal"],
  ])("tells the owner of a vault that is there already; %s is stored", async (button, provider) => {
    const { chosen } = server({ offer: true, vault: { embeddings: "tensorx" } });
    await open();
    const told = await card();
    expect(told.getByText(/^Search by meaning in/)).toHaveTextContent("Search by meaning in Work runs at TensorX, as this server is set up");
    await userEvent.click(told.getByRole("button", { name: button }));
    await waitFor(() => expect(chosen).toEqual([provider]));
  });

  it("says nothing where she chose", async () => {
    server();
    await open();
    await waitFor(() => expect(useSession.getState().user).not.toBeNull());
    expect(screen.queryByRole("region", { name: "Semantic search in Work" })).toBeNull();
  });
});
