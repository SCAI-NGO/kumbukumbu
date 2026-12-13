# 0189. Obsidian is a migration path, not a first-class client

- **Date:** 2026-12-13
- **Status:** Proposed
- **Decided by:** Chris
- **Spec:** [external notes](../superpowers/specs/2026-12-13-external-notes-design.md) §6

## Context

Kumbu² began beside Obsidian, syncing with it through a plugin, and designs bent to what Obsidian can show (no per-file
read-only, no notion of a note's source). By 1.1.0 Kumbu² replaces Obsidian except for canvas and plugins; Chris and
most of his users have moved over.

## Decision

Obsidian is a **migration path** and a client that "works, with limits", no longer a first-class one. A Kumbu² feature
is designed for Kumbu²; where Obsidian can't follow, it gets less (a feature left out of its sync, a note it doesn't
see), not a design bent to fit it.

## Why

- Parity with Obsidian held back designs that Kumbu² alone can carry, such as notes written by a source.
- The people using Kumbu² read and write in it; Obsidian is how they arrive.

## Consequences

- Features may leave Obsidian out (ADR 0190 is the first), saying so in the plugin's documentation.
- The plugin keeps syncing ordinary notes and is versioned on its own as before.
