# 0219. Notes from a PDF are a background job whose draft the person saves

- **Date:** 2026-12-22
- **Status:** Accepted
- **Decided by:** Claude, within the maintainer's brief for image and PDF actions
- **Spec:** [Understanding documents](../superpowers/specs/2026-12-22-understanding-documents-design.md) §3

## Context

Reading a PDF of a hundred pages takes a model many minutes and many calls. Until now an AI action lived as long as its request, and
the server held a person's key only during a request of theirs.

## Decision

The run is a job on the server. It works with the access of the session that started it, kept in memory only, checked anew
before every call to a provider, and dropped when the job ends, after a day, when the server stops, and as soon as the person
signs out or is signed out in any session, not only the one it came from. The job writes
nothing into a vault: its result is a draft, sealed for that person alone, which they read and save in a request of their
own, or which goes 30 days after the last step.

## Why

In the browser, a closed tab would end the run. A key kept on disk for restarts would break the promise that the server can't
read a vault while its owner is away; so a restart pauses the job and the person goes on with it. The draft keeps the rule
of all AI actions, that a person looks before anything is stored.

## Consequences

A person's key can stay in memory after the idle timeout, as long as a job of theirs runs or waits, for a day at most. Text of a shared vault can lie in a
member's draft until 30 days after its last step, but opens only while they can still open the vault. Later background work for a person
can use the same way.
