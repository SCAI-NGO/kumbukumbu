# 0202. A drive connects over HTTPS to public addresses, unless the admin names a private network

- **Date:** 2026-12-13
- **Status:** Proposed
- **Decided by:** Chris
- **Spec:** [WebDAV drives](../superpowers/specs/2026-12-13-webdav-drives-design.md)

## Context

A drive's address is typed by a person, so the server fetches from a place a stranger may choose: the classic SSRF
question (cloud metadata, localhost, the server's private network). Self-hosters keep their Nextcloud on the LAN, so a
flat ban on private addresses would lock out a real case.

## Decision

Drives are a mount type the admin allows (`KUMBU_MOUNTS__WEBDAV`, default off; per person in the user list). A drive
connects over **HTTPS only**, to **public addresses**, checked by the connection itself (`PublicAddresses`: resolve,
check every address, connect to the checked one), and **follows no redirects**. Private ranges are reachable only where
the admin lists them (`KUMBU_DRIVES__PRIVATE_NETWORKS`, CIDR ranges, empty by default); loopback and link-local never.
The username and app password are sealed under the drive's vault key and never leave the server.

## Why

- Naming a range is a deliberate act; a switch "allow private addresses" would open the whole neighbourhood of the
  server.
- Checking at connect time, not at entry, leaves DNS rebinding nothing to rebind; a redirect is an address nobody typed.
- Sealing under the vault key ties the password's life to the drive's: removed with it, opened only with the owner's
  unlock.

## Consequences

- A Nextcloud behind a redirect (http to https, a moved path) is added with the address the refusal names.
- The admin must name the LAN's range before anyone can add a drive there.
- The same checks apply to Nextcloud's Login Flow v2 in 1.2.0.
