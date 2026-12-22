// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useSession } from "../../state/session";
import { fakeApi, json, renderApp } from "../../test/app";

const admin = { id: "u1", username: "ada", display: "Ada", role: "admin" };
const healthy = { deletionsListed: true, defaultQuota: 2 * 1024 ** 3, privacyContact: "privacy@example.org", keySlotsP256: 0, keySlotsHybrid: 4 };

function api(server: object = healthy) {
  return fakeApi({
    "GET /api/session": () => json(200, { user: admin, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, []),
    "GET /api/admin/server": () => json(200, server),
  });
}

const section = (name: string) => screen.findByRole("region", { name });
const row = (name: string) => screen.findByRole("group", { name });

afterEach(() => {
  cleanup();
  useSession.getState().reset();
});

describe("Admin › Server", () => {
  it("ticks a check that passes, with no way to fix it", async () => {
    api();
    renderApp("/settings/admin/server");
    await section("Server health");
    const check = within(await row("List of deleted users"));
    expect(check.getByText("Kept outside the database, so a backup restore that brings a deleted user back is noticed.")).toBeInTheDocument();
    expect(check.getByRole("img", { name: "OK" })).toBeInTheDocument();
    expect(check.queryByRole("link", { name: "How to fix" })).not.toBeInTheDocument();
  });

  it("ticks post-quantum key wrapping once no key is P-256 alone", async () => {
    api();
    renderApp("/settings/admin/server");
    const check = within(await row("Post-quantum key wrapping"));
    expect(check.getByRole("img", { name: "OK" })).toBeInTheDocument();
    expect(check.queryByRole("link")).not.toBeInTheDocument();
  });

  it("counts the keys still wrapped with P-256 alone, and links to how they move", async () => {
    api({ ...healthy, keySlotsP256: 3, keySlotsHybrid: "9" });
    renderApp("/settings/admin/server");
    const check = within(await row("Post-quantum key wrapping"));
    expect(check.getByRole("img", { name: "Needs attention" })).toBeInTheDocument();
    expect(check.getByText(/^3 of 12 keys of shared vaults and apps are still wrapped with P-256 alone\./)).toBeInTheDocument();
    expect(check.getByRole("link", { name: "Learn more" })).toHaveAttribute("href", "https://github.com/SCAI-NGO/kumbukumbu#post-quantum-key-wrapping");
  });

  it("warns of a check that fails and says how to fix it", async () => {
    api({ ...healthy, deletionsListed: false });
    renderApp("/settings/admin/server");
    const check = within(await row("List of deleted users"));
    expect(check.getByText(/The server keeps no list of deleted users outside the database, so a backup restore that brings one back won't be noticed\./)).toBeInTheDocument();
    expect(check.getByText("Kumbu:Deletions:Path")).toBeInTheDocument();
    expect(check.getByRole("img", { name: "Needs attention" })).toBeInTheDocument();
    expect(check.getByRole("link", { name: "How to fix" })).toHaveAttribute("href", "https://github.com/SCAI-NGO/kumbukumbu#privacy-requests");
  });

  it("warns about people past their semantic search threshold", async () => {
    api({
      ...healthy,
      embeddingsWarnings: [
        { username: null, display: null, used: 5200000, threshold: 5000000 },
        { username: "bob", display: "Bob", used: 612000, threshold: 500000 },
      ],
    });
    renderApp("/settings/admin/server");
    const check = within(await row("Semantic search budgets"));
    expect(check.getByRole("img", { name: "Needs attention" })).toBeInTheDocument();
    expect(check.getByText("Everyone together used 5,200,000 of 5,000,000 tokens this month.")).toBeInTheDocument();
    expect(check.getByText("Bob used 612,000 of 500,000 tokens this month.")).toBeInTheDocument();
    expect(check.getByRole("link", { name: "Learn more" })).toHaveAttribute("href", "https://github.com/SCAI-NGO/kumbukumbu#external-providers");
  });

  it("says that indexing is paused where the budgets pause it", async () => {
    api({ ...healthy, embeddingsPaused: true, embeddingsWarnings: [{ username: "bob", display: "Bob", used: 612000, threshold: 500000 }] });
    renderApp("/settings/admin/server");
    const check = within(await row("Semantic search budgets"));
    expect(check.getByText("Bob used 612,000 of 500,000 tokens this month; indexing is paused.")).toBeInTheDocument();
  });

  it("ticks the semantic search budgets while no one is past a threshold", async () => {
    api({ ...healthy, embeddingsWarnings: [] });
    renderApp("/settings/admin/server");
    const check = within(await row("Semantic search budgets"));
    expect(check.getByText("No one is past a threshold this month.")).toBeInTheDocument();
    expect(check.getByRole("img", { name: "OK" })).toBeInTheDocument();
    expect(check.queryByRole("link")).not.toBeInTheDocument();
  });

  it("shows no budget row while embeddings are locked", async () => {
    api({ ...healthy, embeddingsWarnings: null });
    renderApp("/settings/admin/server");
    await row("Post-quantum key wrapping");
    expect(screen.queryByRole("group", { name: "Semantic search budgets" })).not.toBeInTheDocument();
  });

  it("shows the configuration read-only, each value with where it is set", async () => {
    api();
    renderApp("/settings/admin/server");
    const config = within(await section("Configuration from .env"));
    const quota = within(config.getByRole("group", { name: "Default storage limit" }));
    expect(quota.getByText("2 GB")).toBeInTheDocument();
    expect(quota.getByText("KUMBU_QUOTA_DEFAULT")).toBeInTheDocument();
    expect(quota.getByText(/set in \.env/)).toBeInTheDocument();
    const contact = within(config.getByRole("group", { name: "Privacy contact" }));
    expect(contact.getByText("privacy@example.org")).toBeInTheDocument();
    expect(contact.getByText("KUMBU_PRIVACY_CONTACT")).toBeInTheDocument();
    expect(config.queryByRole("textbox")).not.toBeInTheDocument();
    expect(config.queryByRole("button")).not.toBeInTheDocument();
  });

  it("says what an unset value means", async () => {
    api({ deletionsListed: true, defaultQuota: null, privacyContact: null });
    renderApp("/settings/admin/server");
    const config = within(await section("Configuration from .env"));
    expect(within(config.getByRole("group", { name: "Default storage limit" })).getByText("No limit")).toBeInTheDocument();
    expect(within(config.getByRole("group", { name: "Privacy contact" })).getByText("Not set: the reply to a privacy request ends in a placeholder")).toBeInTheDocument();
  });

  it("shows the server's sentence when it can't be read", async () => {
    fakeApi({
      "GET /api/session": () => json(200, { user: admin, previousSignInAt: null }),
      "GET /api/vaults": () => json(200, []),
      "GET /api/admin/server": () => json(403, { error: "Only an admin can do this." }),
    });
    renderApp("/settings/admin/server");
    expect(await screen.findByText("Only an admin can do this.")).toBeInTheDocument();
  });
});
