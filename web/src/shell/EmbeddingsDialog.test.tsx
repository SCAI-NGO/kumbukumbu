// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EmbeddingProvider } from "../api/notes";
import EmbeddingsDialog from "./EmbeddingsDialog";

const internal: EmbeddingProvider = { name: "internal", label: "On this server", description: "", external: false, available: true, reason: null, default: true, needsKey: false, encrypted: true };
const ollama = (encrypted: boolean): EmbeddingProvider => ({ name: "ollama", label: "Ollama", description: "", external: true, available: true, reason: null, default: false, needsKey: false, encrypted });

async function pickOllama(encrypted: boolean) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <EmbeddingsDialog vault="Work" current="internal" providers={[internal, ollama(encrypted)]} onClose={vi.fn()} />
    </QueryClientProvider>,
  );
  await userEvent.click(screen.getByRole("radio", { name: /Ollama/ }));
}

describe("EmbeddingsDialog", () => {
  afterEach(cleanup);

  it("says the text travels unencrypted where the way to the provider is not encrypted", async () => {
    await pickOllama(false);
    const note = screen.getByRole("note");
    expect(note.textContent).toContain("It is sent unencrypted over this server's network, and Ollama reads it in order to answer.");
    expect(note.textContent).not.toContain("encrypted on the way");
  });

  it("keeps the encrypted sentence where the way is encrypted", async () => {
    await pickOllama(true);
    const note = screen.getByRole("note");
    expect(note.textContent).toContain("It is sent encrypted on the way, but Ollama reads it in order to answer.");
    expect(note.textContent).not.toContain("unencrypted");
  });

  it("marks an external provider with a warning for a vault marked Not for AI, and says so when it is chosen", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <EmbeddingsDialog vault="Work" current="internal" providers={[internal, ollama(true)]} notForAi onClose={vi.fn()} />
      </QueryClientProvider>,
    );
    const sign = "Work is marked Not for AI: Ollama reads its notes to find them by meaning.";
    expect(screen.getByTitle(sign)).toHaveClass("text-warning");
    await userEvent.click(screen.getByRole("radio", { name: /Ollama/ }));
    expect(screen.getByRole("note")).toHaveTextContent(sign);
  });
});
