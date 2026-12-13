# 0182. One AI entry point: the bee menu

- **Date:** 2026-12-12
- **Status:** Proposed
- **Decided by:** Chris, with Claude
- **Spec:** [AI actions, block 1](../superpowers/specs/2026-12-12-ai-actions-design.md)

## Context

The note bar had a robot for Hand to agent; AI actions need a way in too.

## Decision

The robot becomes a bumblebee ("AI") that opens one menu: quick actions, the last three custom prompts, then AI
actions… (the studio) and Hand to agent…. A menu item without "…" runs at once; one with "…" asks first. Results named
as new notes are `<name> (<suffix>)`. Where AI actions are off on a server, the button stays the robot.

## Why

One place for everything AI; the ellipsis convention tells at a glance what runs at once. One naming scheme for
every new note an action makes.

## Consequences

Hand to agent is one tap further away, behind the menu.
