# 0191. A setting about the person lives on the account

- **Date:** 2026-12-13
- **Status:** Accepted
- **Decided by:** the maintainer
- **Spec:** [Settings that follow the person](../superpowers/specs/2026-12-13-account-settings-design.md)

## Context

Almost every choice the web app remembers lived in the browser's local storage, the person's language and read-aloud voice as much as a pane's width. On a second device the person started from the defaults, and the count of new discoveries differed between phone and desktop.

## Decision

A setting lives on the account when it is about the person, when it decides what the server does or stores, or when losing it on another device is visibly wrong: the interface language, the read-aloud voice, the emoji skin tone, the discoveries seen, the tree order per vault, To CSV's delimiter and automatic refresh of Read mode. It stays on the device when it is about the screen or the situation, the device's own state, or keyed by a note's path; the theme and the text size among them. The account keeps its settings in one record sealed under the user key; the device keeps a copy of each, and the account's value wins unless the device has a change not yet sent.

## Why

The person carries the first kind from device to device; the second should differ between a phone and a desk (the theme also for readability, in sunlight as at a desk). One sealed record keeps vault names and path hashes away from whoever reads the database, with one read and one write path for every setting to come. The device's copy lets the language apply on the sign-in page and offline mode work without the server; the alternative, the account alone, would flash defaults at every start and fail offline.

## Consequences

A new setting is placed by this rule before it is built. After a rotation of the user key the account's settings no longer open and start from their defaults again, as the calendar views do. The first device to start after the update gives the account its values.
