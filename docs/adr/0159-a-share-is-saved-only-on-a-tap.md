# 0159. A share is saved only on a tap

- **Date:** 2026-12-10
- **Status:** Accepted
- **Decided by:** Chris, with Claude
- **Spec:** [Daily notes, templates and capture](../superpowers/specs/2026-12-07-daily-notes-templates-capture-design.md), U4

## Context

ADR 0124 lets the service worker keep what the system's share sheet posts to `/capture` and has the `/capture` page save it into a vault chosen once per device, from then on at once. The worker can't tell a share from the system's sheet from a form any other site posts to the same URL, and the page's writes are the app's own same-origin requests, so `SameSite=Strict` and the `Origin` check pass. Saving at once therefore let any page she visited write text and files into her remembered vault, as her.

## Decision

The `/capture` page always shows what came (title, text, link, each file's name and size) and saves nothing until she presses Save; the vault chosen before is preselected, never saved to at once. In the worker, as defence in depth: a POST to `/capture` is taken only with an empty referrer (the system's share sheet sends none) or one of the app's own origin, else it goes on to the server, which answers it with the app's page like any other path and keeps nothing; and at most 20 shares and 100 MB of files wait on the device. A share past either cap is dropped whole, and the page, opened as `/capture?full`, says so. This supersedes ADR 0124 in its "from then on saves at once".

## Why

- **A tap is proof of intent:** the one thing a cross-site form can't do is press a button in the app. The page already listed the shares, so the cost is one tap per share.
- **The referrer check alone isn't enough:** a page can send its form without a referrer (`referrerpolicy`, a `no-referrer` policy), so it only stops the plain case. Kept because it costs nothing and keeps the cache clean of most foreign posts.
- **The caps:** without them a page could fill the device's storage with forged shares, waiting unseen. 20 shares and 100 MB are more than a day's sharing from a phone; dropping the new share is simpler than evicting old ones, which may be hers, and the page says what happened.
- Lost: keeping save-at-once with only the referrer check and caps (still writes on a referrer-less form); a per-share secret in the share URL (the manifest's share target can't carry one).

## Consequences

- Every share takes one more tap than ADR 0124's second and later shares did.
- A share kept as `full` has to be shared again once room is made; a single share of more than 100 MB can't be kept at all and is better uploaded in the app.
- The worker reads the listed shares on each POST to `/capture` to count them, a few cache reads.
