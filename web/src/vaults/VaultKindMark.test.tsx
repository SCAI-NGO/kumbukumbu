// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import VaultKindMark from "./VaultKindMark";

afterEach(cleanup);

describe("VaultKindMark", () => {
  it("shows 18+ with its label for an adult vault, beside the kind", () => {
    const { container } = render(<VaultKindMark mark="sharedByMe" adult />);

    expect(screen.getByText("18+")).toBeInTheDocument();
    expect(screen.getByTitle("Adult vault")).toHaveTextContent("Adult vault");
    expect(container.querySelector("[data-vault-kind]")).not.toBeNull();
  });

  it("shows the adult mark alone for an adult vault with no kind", () => {
    render(<VaultKindMark mark={null} adult />);

    expect(screen.getByText("18+")).toBeInTheDocument();
  });

  it("shows no adult mark otherwise", () => {
    const { container } = render(<VaultKindMark mark="sharedWithMe" />);

    expect(screen.queryByText("18+")).toBeNull();
    expect(container.querySelector("[data-vault-kind]")).not.toBeNull();
  });
});
