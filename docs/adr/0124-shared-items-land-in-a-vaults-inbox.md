# 0124. Shared items land in a vault's Inbox, kept by the worker until signed in

- **Date:** 2026-12-07
- **Status:** Superseded in part by [0162](0162-a-share-is-saved-only-on-a-tap.md) and [0169](0169-a-share-lands-in-the-note-she-picks.md)
- **Decided by:** Chris (default approved for Run 1), with Claude
- **Spec:** [Daily notes, templates and capture](../superpowers/specs/2026-12-07-daily-notes-templates-capture-design.md)

## Context

Capturing from the phone took too many taps: open Kumbu², find the note, paste. The web app can be a share target (Web Share Target, Android and desktop Chrome or Edge), but the system posts the share before the app knows whether anyone is signed in, and the server takes writes only with a session.

## Decision

The manifest's share target posts to `/capture`. The service worker keeps the share's fields and files in a cache of its own and redirects to the `/capture` page, which, signed in, saves them into a vault chosen once per device: text and links as a timed list item at the end of `Inbox.md`, files into `Inbox/`, through the same API as any upload, then drops them from the cache.

## Why

- Kept on the device, nothing reaches the server unauthenticated, and a share survives a sign-in in between.
- One Inbox per vault is one known place to triage from; text into today's note would mix captures with the diary.
- Asking once, then saving at once, is the fewest taps that still lets her choose the vault.

## Consequences

- The worker now also handles one POST, to `/capture` of its own origin, and keeps something that isn't the app shell until the app saves it.
- iPhone and iPad offer no share target for web apps; the README says so.
- A share left unsaved stays on the device until saved or discarded.
