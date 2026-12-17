// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";
import { bodiesOf } from "../test/calendar";
import { dayShade } from "./dayLevels";
import { forgetZonePreset } from "./preferences";

const ZONES = ["America/New_York", "Asia/Tokyo", "Europe/London", "Europe/Vienna", "Pacific/Auckland"];

function api(zone: string | null, overrides: Parameters<typeof fakeApi>[0] = {}, days: string[] | null = null) {
  let stored = zone;
  let storedDays = days;
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 3 }]),
    "GET /api/account/preferences": () => json(200, { askPasswordForDownloads: true }),
    "GET /api/vault-events": () => json(200, []),
    "GET /api/account/storage": () => json(200, { used: 4096, limit: null }),
    "GET /api/embeddings": () => json(200, []),
    "GET /api/account/calendar": () => json(200, { zone: stored, serverZone: "UTC", days: storedDays }),
    "PUT /api/account/calendar": async (r) => {
      const body = (await r.clone().json()) as { zone?: string | null; days?: string[] | null };
      if (body.zone && !ZONES.includes(body.zone))
        return json(400, { error: `${body.zone} is not a time zone; choose one from the list (an IANA name such as Europe/Vienna).` });
      // A field left out stays as it is.
      if ("zone" in body) stored = body.zone ?? null;
      if ("days" in body) storedDays = body.days ?? null;
      return json(200, { zone: stored, serverZone: "UTC", days: storedDays });
    },
    ...overrides,
  });
}

function browserIn(zone: string) {
  const real = Intl.DateTimeFormat;
  // A function, not an arrow: the app constructs it with `new` too.
  vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function (...args: ConstructorParameters<typeof Intl.DateTimeFormat>) {
    const format = new real(...args);
    const resolved = format.resolvedOptions();
    format.resolvedOptions = () => ({ ...resolved, timeZone: zone });
    return format;
  } as unknown as typeof Intl.DateTimeFormat);
}

beforeEach(() => {
  forgetZonePreset();
  vi.spyOn(Intl, "supportedValuesOf").mockReturnValue(ZONES);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
  useEditor.getState().reset();
});

const reads = (fetch: ReturnType<typeof fakeApi>) =>
  fetch.mock.calls.filter(([r]) => (r as Request).method === "GET" && new URL((r as Request).url).pathname === "/api/account/calendar").length;

/** Long enough for a preset that follows the read to have gone out. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

/** The section once the zone is read. */
async function section() {
  const calendar = await screen.findByRole("region", { name: "Calendar" });
  await waitFor(() => expect(within(calendar).getByLabelText("Your time zone")).toBeEnabled());
  return calendar;
}

describe("the calendar's time zone", () => {
  it("presets the zone from the browser the first time", async () => {
    browserIn("Europe/Vienna");
    const fetch = api(null);
    renderApp("/");
    await waitFor(async () => expect(await bodiesOf(fetch, "PUT", "/api/account/calendar")).toEqual([{ zone: "Europe/Vienna" }]));
    // The app's own write.
    const preset = fetch.mock.calls.map(([r]) => r as Request).find((r) => r.method === "PUT");
    expect(preset?.headers.get("Kumbu-Background")).toBe("1");
  });

  it("presets the zone on a deep link to the calendar too", async () => {
    browserIn("Europe/Vienna");
    const fetch = api(null, { "GET /api/vaults/Work/calendar/view": () => json(200, { view: "week", grid: false }) });
    renderApp("/calendar/Work");
    await waitFor(async () => expect(await bodiesOf(fetch, "PUT", "/api/account/calendar")).toEqual([{ zone: "Europe/Vienna" }]));
  });

  it("presets once per session", async () => {
    browserIn("Europe/Vienna");
    const fetch = api(null, { "PUT /api/account/calendar": () => json(500, { error: "Down." }) });
    renderApp("/");
    await waitFor(async () => expect(await bodiesOf(fetch, "PUT", "/api/account/calendar")).toHaveLength(1));
    cleanup();
    renderApp("/");
    await waitFor(() => expect(reads(fetch)).toBe(2));
    await settle();
    expect(await bodiesOf(fetch, "PUT", "/api/account/calendar")).toHaveLength(1);
    // A failed preset says nothing.
    expect(screen.queryByText("Down.")).not.toBeInTheDocument();
  });

  it("does not overwrite a stored zone", async () => {
    browserIn("Europe/Vienna");
    const fetch = api("Asia/Tokyo");
    renderApp("/");
    await waitFor(() => expect(reads(fetch)).toBe(1));
    await settle();
    expect(await bodiesOf(fetch, "PUT", "/api/account/calendar")).toEqual([]);
  });

  it("saves a zone the moment it is chosen from the search, and says so", async () => {
    const fetch = api("Europe/Vienna");
    renderApp("/settings/general/calendar");
    const calendar = await section();
    const field = within(calendar).getByRole("combobox", { name: "Your time zone" });
    expect(field).toHaveValue("Europe/Vienna");
    // Autosave: no Save button.
    expect(within(calendar).queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    await userEvent.clear(field);
    await userEvent.type(field, "lond");
    expect(field).toHaveAttribute("aria-expanded", "true");
    const options = within(calendar).getByRole("listbox", { name: "Time zones" });
    expect(within(options).queryByRole("option", { name: "Asia/Tokyo" })).not.toBeInTheDocument();
    await userEvent.click(within(options).getByRole("option", { name: "Europe/London" }));
    expect(field).toHaveValue("Europe/London");
    expect(field).toHaveAttribute("aria-expanded", "false");
    await waitFor(async () => expect(await bodiesOf(fetch, "PUT", "/api/account/calendar")).toEqual([{ zone: "Europe/London" }]));
    expect(await within(calendar).findByRole("status")).toHaveTextContent("Saved");
    expect(calendar).not.toHaveTextContent(/server/i);
  });

  it("chooses a zone by keyboard", async () => {
    const fetch = api("Europe/Vienna");
    renderApp("/settings/general/calendar");
    const calendar = await section();
    const field = within(calendar).getByRole("combobox", { name: "Your time zone" });
    await userEvent.clear(field);
    await userEvent.type(field, "e");
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    const second = within(calendar).getAllByRole("option")[1];
    expect(second).toHaveAttribute("aria-selected", "true");
    expect(field).toHaveAttribute("aria-activedescendant", second.id);
    await userEvent.keyboard("{Enter}");
    await waitFor(async () => expect(await bodiesOf(fetch, "PUT", "/api/account/calendar")).toEqual([{ zone: second.textContent }]));
    // Escape closes the list and saves nothing.
    await userEvent.clear(field);
    await userEvent.type(field, "tok");
    await userEvent.keyboard("{Escape}");
    expect(field).toHaveAttribute("aria-expanded", "false");
    expect(await bodiesOf(fetch, "PUT", "/api/account/calendar")).toHaveLength(1);
  });

  it("searches with spaces for underscores", async () => {
    api("Europe/Vienna");
    renderApp("/settings/general/calendar");
    const calendar = await section();
    const field = within(calendar).getByLabelText("Your time zone");
    await userEvent.clear(field);
    await userEvent.type(field, "new york");
    expect(within(calendar).getByRole("option", { name: "America/New_York" })).toBeInTheDocument();
  });

  it("an unknown zone shows the server's sentence", async () => {
    api("Europe/Vienna");
    renderApp("/settings/general/calendar");
    const calendar = await section();
    const field = within(calendar).getByLabelText("Your time zone");
    await userEvent.clear(field);
    await userEvent.type(field, "Mars/Olympus{Enter}");
    expect(await within(calendar).findByText(/Mars\/Olympus is not a time zone; choose one from the list/)).toBeInTheDocument();
    expect(within(calendar).queryByRole("status")).not.toBeInTheDocument();
  });

  it("says the zone's offset and that it matches this device", async () => {
    browserIn("Asia/Tokyo");
    api("Asia/Tokyo");
    renderApp("/settings/general/calendar");
    const calendar = await section();
    expect(within(calendar).getByLabelText("Your time zone")).toHaveAccessibleDescription("UTC+09:00 · matches this device");
    expect(within(calendar).queryByRole("button", { name: "Use it" })).not.toBeInTheDocument();
  });

  it("offers this device's zone where it differs", async () => {
    browserIn("America/New_York");
    const fetch = api("Asia/Tokyo");
    renderApp("/settings/general/calendar");
    const calendar = await section();
    const field = within(calendar).getByLabelText("Your time zone");
    expect(field).toHaveAccessibleDescription("UTC+09:00 · This device is on America/New_York.");
    await userEvent.click(within(calendar).getByRole("button", { name: "Use it" }));
    await waitFor(async () => expect(await bodiesOf(fetch, "PUT", "/api/account/calendar")).toEqual([{ zone: "America/New_York" }]));
    await waitFor(() => expect(field).toHaveValue("America/New_York"));
    expect(field).toHaveAccessibleDescription(expect.stringContaining("matches this device"));
  });

  it("without a zone list, the field is a plain text field, saved on Enter", async () => {
    vi.spyOn(Intl, "supportedValuesOf").mockImplementation(() => {
      throw new TypeError("not supported");
    });
    const fetch = api("Europe/Vienna");
    renderApp("/settings/general/calendar");
    const calendar = await section();
    const field = within(calendar).getByRole("textbox", { name: "Your time zone" });
    await userEvent.clear(field);
    await userEvent.type(field, "Asia/Tokyo{Enter}");
    expect(within(calendar).queryByRole("listbox")).not.toBeInTheDocument();
    await waitFor(async () => expect(await bodiesOf(fetch, "PUT", "/api/account/calendar")).toEqual([{ zone: "Asia/Tokyo" }]));
  });
});

const RESET = "Use my browser's weekend";

/** The day tiles of the section's week, Monday first. */
const tiles = (calendar: HTMLElement) => within(within(calendar).getByRole("group", { name: "Your week" })).getAllByRole("button", { name: /Click to change/ });

/** Each day's state as its tile names it, Monday first. */
const states = (calendar: HTMLElement) => tiles(calendar).map((t) => /: (.+)\. Click to change\.$/.exec(t.getAttribute("aria-label") ?? "")?.[1]);

/** The section once the week can be chosen. */
async function weekSection() {
  const calendar = await section();
  await waitFor(() => expect(tiles(calendar)[0]).toBeEnabled());
  return calendar;
}

const lastBody = async (fetch: ReturnType<typeof fakeApi>) => (await bodiesOf(fetch, "PUT", "/api/account/calendar")).at(-1);
/** The element's background utilities. */
const backgrounds = (element: Element) => [...element.classList].filter((c) => c.startsWith("bg-"));

describe("the person's week", () => {
  it("is one strip of seven tiles, the browser's weekend off until someone chooses", async () => {
    api("Europe/Vienna");
    renderApp("/settings/general/calendar");
    const calendar = await weekSection();
    expect(tiles(calendar).map((t) => t.getAttribute("aria-label"))).toEqual([
      "Monday: Workday. Click to change.",
      "Tuesday: Workday. Click to change.",
      "Wednesday: Workday. Click to change.",
      "Thursday: Workday. Click to change.",
      "Friday: Workday. Click to change.",
      "Saturday: Day off. Click to change.",
      "Sunday: Day off. Click to change.",
    ]);
    expect(tiles(calendar)[0].parentElement).toHaveClass("grid-cols-7");
    // Drawn as the calendar shades them, with no second background: two bg- classes are decided by the stylesheet's
    // order, and bg-bg comes after the shade there.
    expect(backgrounds(tiles(calendar)[5])).toEqual([dayShade.off]);
    expect(backgrounds(tiles(calendar)[0])).toEqual(["bg-bg"]);
    const legend = within(calendar).getByRole("list", { name: "Legend" });
    expect(legend).toHaveTextContent(/Workday.*Lighter day.*Day off/);
    const swatches = within(legend)
      .getAllByRole("listitem")
      .map((item) => backgrounds(item.querySelector("span")!));
    expect(swatches).toEqual([["bg-bg"], [dayShade.lighter], [dayShade.off]]);
    expect(within(calendar).queryByRole("button", { name: RESET })).not.toBeInTheDocument();
  });

  it("a click cycles a day through Workday, Lighter day and Day off, saved at once", async () => {
    const fetch = api("Europe/Vienna");
    renderApp("/settings/general/calendar");
    const calendar = await weekSection();
    await userEvent.click(tiles(calendar)[4]);
    await waitFor(async () => expect(await lastBody(fetch)).toEqual({ days: ["workday", "workday", "workday", "workday", "lighter", "off", "off"] }));
    expect(states(calendar)[4]).toBe("Lighter day");
    expect(tiles(calendar)[4]).toHaveClass(dayShade.lighter);
    expect(await within(calendar).findByRole("status")).toHaveTextContent("Saved");
    // Quickly, as a keyboard does: each press goes out, in order, from what the strip shows.
    tiles(calendar)[4].focus();
    await userEvent.keyboard("{Enter}{Enter}");
    await waitFor(async () => expect(await lastBody(fetch)).toEqual({ days: ["workday", "workday", "workday", "workday", "workday", "off", "off"] }));
    expect(await bodiesOf(fetch, "PUT", "/api/account/calendar")).toHaveLength(3);
    expect(tiles(calendar)[4]).toHaveFocus();
    expect(states(calendar)[4]).toBe("Workday");
  });

  it("sets the week from a preset chip, the chip of the week as it is pressed", async () => {
    const fetch = api("Europe/Vienna");
    renderApp("/settings/general/calendar");
    const calendar = await weekSection();
    const presets = within(calendar).getByRole("group", { name: "Presets" });
    expect(within(presets).getByRole("button", { name: "Mon–Fri" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(within(presets).getByRole("button", { name: "Short Friday" }));
    await waitFor(async () => expect(await lastBody(fetch)).toEqual({ days: ["workday", "workday", "workday", "workday", "lighter", "off", "off"] }));
    expect(within(presets).getByRole("button", { name: "Short Friday" })).toHaveAttribute("aria-pressed", "true");
    expect(within(presets).getByRole("button", { name: "Short Friday" })).toHaveClass("bg-raised");
    expect(within(presets).getByRole("button", { name: "Mon–Fri" })).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(within(presets).getByRole("button", { name: "Mon–Sat" }));
    await waitFor(async () => expect(await lastBody(fetch)).toEqual({ days: ["workday", "workday", "workday", "workday", "workday", "workday", "off"] }));
  });

  it("Use my browser's weekend shows only while a choice is stored, and returns to not chosen", async () => {
    const fetch = api("Europe/Vienna");
    renderApp("/settings/general/calendar");
    const calendar = await weekSection();
    expect(within(calendar).queryByRole("button", { name: RESET })).not.toBeInTheDocument();
    await userEvent.click(tiles(calendar)[6]);
    const reset = await within(calendar).findByRole("button", { name: RESET });
    await waitFor(() => expect(reset).toBeEnabled());
    await userEvent.click(reset);
    await waitFor(async () => expect(await lastBody(fetch)).toEqual({ days: null }));
    await waitFor(() => expect(within(calendar).queryByRole("button", { name: RESET })).not.toBeInTheDocument());
    expect(states(calendar)).toEqual(["Workday", "Workday", "Workday", "Workday", "Workday", "Day off", "Day off"]);
  });

  it("shows a stored week", async () => {
    api("Europe/Vienna", {}, ["off", "workday", "workday", "workday", "lighter", "workday", "workday"]);
    renderApp("/settings/general/calendar");
    const calendar = await weekSection();
    expect(states(calendar)).toEqual(["Day off", "Workday", "Workday", "Workday", "Lighter day", "Workday", "Workday"]);
    expect(within(calendar).getByRole("button", { name: RESET })).toBeInTheDocument();
  });

  it("saving the zone sends no days", async () => {
    const fetch = api("Europe/Vienna", {}, ["off", "workday", "workday", "workday", "workday", "off", "off"]);
    renderApp("/settings/general/calendar");
    const calendar = await section();
    const field = within(calendar).getByLabelText("Your time zone");
    await userEvent.clear(field);
    await userEvent.type(field, "Asia/Tokyo{Enter}");
    await waitFor(async () => expect(await bodiesOf(fetch, "PUT", "/api/account/calendar")).toEqual([{ zone: "Asia/Tokyo" }]));
  });
});