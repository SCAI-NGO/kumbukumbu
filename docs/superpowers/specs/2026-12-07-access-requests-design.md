# Access requests

- **Date:** 2026-12-07
- **Status:** Accepted
- **ADR:** [0093](../../adr/0093-strangers-may-request-access-with-a-proof-of-work.md)

## 1. What

A server that isn't run commercially may let strangers ask for an account. With `KUMBU_ALLOW_ACCESS_REQUEST=true` the sign-in page shows "No account yet? **Request access**". The form asks for a name, an e-mail address and an optional message. Admins see the requests under Settings › Admin › **Access requests** and answer each with **Invite** (an invitation link, made as by hand) or **Decline**.

Off by default: the switch is the operator's choice, as is whether the instance is open to strangers at all. There is no `IS_COMMERCIAL` switch yet; the SaaS work (1.2.0) brings its own sign-up and decides then how the two relate (the maintainer's choice, 2026-12-07: one switch now rather than a second that would only turn off this one).

## 2. Data, and how long it stays

One collection, `access_requests`, holding **open requests only**: `name` (≤ 100 characters), `email` as typed (≤ 254), `emailKey` (the address in lower case, unique), `message` (≤ 500, optional), `createdAt`, `expiresAt`.

- An answered request, invited or declined, is **deleted at once**. Nothing of the person stays but the invitation's note, which holds their name, as a note an admin writes by hand would.
- An unanswered one is deleted after `KUMBU_ACCESS_REQUEST_DAYS` (1 to 365, default 30) by a TTL index; the queries leave it out from the moment it expires.
- No IP address is stored. The rate limiter holds addresses in memory only, for an hour.
- The log names a request by its random id, never by name or address.

Why not keep a hash of the address after a decline, to stop a declined person asking again: the server secret that would key it sits in the same database, so a dump would let anyone test guessed addresses against it (the `ServerSecret` rule). A declined person may ask again; the rate limits keep that a nuisance at most.

## 3. Abuse

In the order the server checks them:

1. **Rate limits**, per address 5 and per network 20 an hour (`AccountLimits.AccessRequest`). No server-wide count, which would let anyone hold off everyone's requests.
2. **Proof of work**, in the manner of ALTCHA but our own: `POST /api/access-requests/challenge` hands out 16 random bytes and the time, signed with a key from the server secret, so the server keeps nothing until it comes back. The browser finds `n` such that SHA-256 of `"{challenge}:{n}"` starts with 16 zero bits (about 65,000 hashes, a second or two) while the person types; the button says "Getting ready…" until then. A challenge is good for 20 minutes and once (spent ones are remembered in memory until they expire), and is refused within 3 seconds of being issued: nobody fills in the form that fast.
3. **Honeypot**: a field named `website` that people neither see nor hear (`sr-only` and `aria-hidden`, out of the tab order). A request with it filled in gets the same 202 and is dropped.
4. **One open request per address**, and **at most 200 open** server-wide: past either, the request is dropped with the same 202. A request dropped because the list is full is counted (in `access_request_drops`, so a restart keeps the count), and the count starts again once a request is taken (L10-05). *Why:* a few networks can fill the list for up to the request lifetime, and admins should hear that real requests are being turned away rather than find out from a log line; the person still gets the same 202.

Why no third-party captcha: it would send every visitor of the sign-in page to someone else, against the privacy statement's promise that the server alone is asked. A proof of work costs a person nothing but a second and a script the same second per request, which with the rate limits is enough for an instance of friends and colleagues.

## 4. API

| | |
|---|---|
| `GET /api/access-requests` | anonymous: `{ enabled, days }` |
| `POST /api/access-requests/challenge` | anonymous, 404 while off: `{ challenge, difficulty }` |
| `POST /api/access-requests` | anonymous, 404 while off: `{ name, email, message?, challenge, nonce, website? }` → 202, 400 for bad input or a failed check, 429 |
| `GET /api/admin/access-requests` | admins: `{ requests, full, dropped }`, the open requests oldest first, whether the list is full, and how many requests were turned away since one was last taken |
| `POST /api/admin/access-requests/{id}/invite` | admins, in the password window: `{ link, name, email, invitation }`, the request deleted |
| `POST /api/admin/access-requests/{id}/decline` | admins: 204, the request deleted |
| `POST /api/admin/access-requests/decline-all` | admins: 204, every open request deleted and the count of turned-away ones cleared (L10-05) |

The admin endpoints work while the switch is off, so that requests left from before can be answered until they expire. Every accepted request gets the same empty 202: the answer never tells whether an address asked before.

## 5. The form

Name (autocomplete `name`), e-mail (`type=email`, autocomplete `email`), message (textarea, optional, with a hint), then a line saying who sees it and when it is deleted, with the server's days. After sending: "Request sent", and that an invitation link comes by e-mail if the admins say yes. Where the server takes no requests, the page says so and leads back to sign-in.

## 6. The admin tab

The drawer's **Settings** entry carries the open requests' count for admins, and leads to this tab while there are any. The tab sits between Invitations and Server, shown while the server takes requests or any are open, labelled "Access requests (3)" while some are. A row per request: the name as title, the address and message below it, "asked … · deleted unanswered …" as its meta. **Invite** is the row's primary action; **Decline** its removal, confirmed inline ("Decline the request from Lea? The request is deleted. Kumbu² tells them nothing."). While the list is full, a notice above it says "The list is full: 12 requests were turned away." with **Decline all…**, which asks first ("Decline all open requests? Every open request is deleted, and Kumbu² tells the people nothing. New requests are taken again."): a list filled with junk is cleared in one step, not 200 (L10-05). Invite shows the invitation reveal (link, QR, Copy link) with one more button, **Write an e-mail to lea@example.org**, a `mailto:` link with subject and body filled in: Kumbu² sends no mail of its own, and an admin's own mail app is where such a mail belongs anyway.

### UX review (for the maintainer, point by point)

1. **No mail.** Kumbu² has no SMTP. Admins learn of a request from a small count on the drawer's **Settings** entry (admins only, nothing at zero, no room taken), which then leads to the tab, and from the tab's own count. Easy to take out again if it is in the way.
2. **Invite makes a user, never an admin, valid 7 days.** An admin who wants other terms declines nothing and makes an invitation by hand.
3. **Decline is silent.** The person hears nothing, as with most such forms; a "no" by mail is the admin's to write.
4. **The reveal counts the mail button as saving the link**, so closing after it doesn't ask again.
5. **The privacy statement** has a section on requests, shown while the server takes them, with its days; the form links the imprint and the statement as the sign-in page does.
