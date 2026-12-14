// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "../api/client";
import { fakeApi, json } from "../test/app";
import type { VoiceInfo } from "./api";
import VoicePicker from "./VoicePicker";

const players = vi.hoisted(() => [] as { sample: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> }[]);
// What the next sample does: by default it never finishes, as a sample still playing.
const sampled = vi.hoisted(() => ({ next: (): Promise<unknown> => new Promise(() => {}) }));
vi.mock("./player", () => ({
  Player: class {
    now = 0;
    sample = vi.fn(() => sampled.next());
    close = vi.fn();
    constructor() {
      players.push(this);
    }
  },
}));

const info: VoiceInfo = {
  host: "api.elevenlabs.io",
  ttsModel: "eleven_v4_turbo",
  sttModel: "scribe_v3_live",
  defaultVoice: null,
  byok: false,
  ready: true,
  last4: null,
  zeroRetention: false,
  region: "default",
  usage: null,
  read: true,
  dictate: true,
  page: null,
};

const voices = [
  { id: "own1", name: "Narrator Chris", language: "de", category: "cloned", gender: "male", description: "Calm and warm" },
  { id: "rachel", name: "Rachel", language: "en", category: "premade", gender: "female", description: "Clear, for audiobooks" },
  { id: "adam", name: "Adam", language: "en", category: "premade", gender: "male", description: "Deep news voice" },
];

function serve(hidden = 0, list: unknown[] = voices) {
  return fakeApi({ "GET /api/voice/voices": () => json(200, { voices: list, hidden }) });
}

function show(over: Partial<VoiceInfo> = {}) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <VoicePicker info={{ ...info, ...over }} />
    </QueryClientProvider>,
  );
}

const names = () => within(screen.getByRole("radiogroup", { name: "Voice" })).getAllByRole("radio").map((r) => r.getAttribute("aria-label") ?? "");

beforeEach(() => {
  players.length = 0;
  sampled.next = () => new Promise(() => {});
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("VoicePicker", () => {
  it("lists the default first and every voice with its language and whether it is the account's own", async () => {
    serve();
    show();
    const row = (await screen.findByRole("radio", { name: "Narrator Chris" })).closest("li")!;
    expect(row).toHaveTextContent("DE");
    expect(row).toHaveTextContent("Own");
    expect(screen.getByRole("radio", { name: "Rachel" }).closest("li")).not.toHaveTextContent("Own");
    expect(names()).toEqual(["Default", "Narrator Chris", "Rachel", "Adam"]);
    // The default is the account's first premade voice, named.
    const fallback = screen.getByRole("radio", { name: "Default" });
    expect(fallback).toBeChecked();
    expect(fallback.closest("li")).toHaveTextContent("Rachel");
  });

  it("searches over name and description, and filters own or premade voices and by gender", async () => {
    serve();
    show();
    await screen.findByRole("radio", { name: "Rachel" });
    await userEvent.type(screen.getByRole("searchbox", { name: "Search voices" }), "news");
    expect(names()).toEqual(["Default", "Adam"]);
    await userEvent.clear(screen.getByRole("searchbox", { name: "Search voices" }));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Kind" }), "own");
    expect(names()).toEqual(["Default", "Narrator Chris"]);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Kind" }), "premade");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Gender" }), "female");
    expect(names()).toEqual(["Default", "Rachel"]);
    await userEvent.type(screen.getByRole("searchbox", { name: "Search voices" }), "zzz");
    expect(screen.getByText("No voice matches.")).toBeInTheDocument();
  });

  it("says how many voices the juvenile-voice rule hid, without naming them and without a way to dismiss it", async () => {
    serve(2);
    show();
    const line = await screen.findByText("2 voices hidden by the juvenile-voice rule.");
    expect(line.closest("[role=note]")).toBeInTheDocument();
    expect(within(line.closest("[role=note]") as HTMLElement).queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows no hidden line when nothing was hidden", async () => {
    serve(0);
    show();
    await screen.findByRole("radio", { name: "Rachel" });
    expect(screen.queryByText(/juvenile-voice rule/)).not.toBeInTheDocument();
  });

  it("chooses a voice for this device, and the default again", async () => {
    serve();
    show();
    await userEvent.click(await screen.findByRole("radio", { name: "Adam" }));
    expect(screen.getByRole("radio", { name: "Adam" })).toBeChecked();
    expect(JSON.parse(localStorage.getItem("kumbu.query.voice:voice")!)).toBe("adam");
    await userEvent.click(screen.getByRole("radio", { name: "Default" }));
    expect(screen.getByRole("radio", { name: "Default" })).toBeChecked();
    expect(localStorage.getItem("kumbu.query.voice:voice")).toBeNull();
  });

  it("says when the chosen voice is no longer on the account", async () => {
    localStorage.setItem("kumbu.query.voice:voice", JSON.stringify("gone"));
    serve();
    show();
    expect(await screen.findByText("The voice you chose is no longer available. Reading uses the default until you choose another.")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Default" })).toBeChecked();
  });

  it("names the operator's default voice", async () => {
    serve();
    show({ defaultVoice: "adam" });
    const fallback = await screen.findByRole("radio", { name: "Default" });
    await waitFor(() => expect(fallback.closest("li")).toHaveTextContent("Adam"));
  });

  it("says when the account has no voices", async () => {
    serve(0, []);
    show();
    expect(await screen.findByText("This account has no voices to read with.")).toBeInTheDocument();
  });

  it("offers to try again when the voices can't be loaded", async () => {
    let fail = true;
    fakeApi({ "GET /api/voice/voices": () => (fail ? json(409, { error: "Save your ElevenLabs key first." }) : json(200, { voices, hidden: 0 })) });
    show();
    expect(await screen.findByText("Save your ElevenLabs key first.")).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("radio", { name: "Rachel" })).toBeInTheDocument();
  });

  it("plays the sample sentence in the interface's language with a voice, one sample at a time", async () => {
    serve();
    show();
    const play = await screen.findByRole("button", { name: "Listen to Rachel" });
    await userEvent.click(play);
    expect(players).toHaveLength(1);
    expect(players[0].sample).toHaveBeenCalledWith("rachel", "en");
    expect(play).toHaveAttribute("aria-pressed", "true");
    // Another sample stops the first.
    await userEvent.click(screen.getByRole("button", { name: "Listen to Adam" }));
    expect(players[0].close).toHaveBeenCalled();
    expect(players[1].sample).toHaveBeenCalledWith("adam", "en");
    expect(play).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Listen to Adam" })).toHaveAttribute("aria-pressed", "true");
    // A second press stops it.
    await userEvent.click(screen.getByRole("button", { name: "Listen to Adam" }));
    expect(players[1].close).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Listen to Adam" })).toHaveAttribute("aria-pressed", "false");
  });

  it("closes the player once the sample was heard", async () => {
    sampled.next = () => Promise.resolve({ start: 0, end: 0.01, marks: [] });
    serve();
    show();
    const play = await screen.findByRole("button", { name: "Listen to Rachel" });
    await userEvent.click(play);
    await waitFor(() => expect(players[0].close).toHaveBeenCalled());
    expect(play).toHaveAttribute("aria-pressed", "false");
  });

  it("says why a sample couldn't play", async () => {
    sampled.next = () => Promise.reject(new HttpError(429, "This month's reading allowance is spent."));
    serve();
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Listen to Rachel" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This month's reading allowance is spent.");
    expect(players[0].close).toHaveBeenCalled();
  });
});
