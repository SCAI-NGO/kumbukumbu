# 0165. The server runs on .NET 11

- **Date:** 2026-12-10
- **Status:** Accepted
- **Decided by:** Chris
- **Spec:** the brief of 1.1.0's first night (in the maintainer's notes)

## Context

Kumbu² 1.0.0 ships on .NET 10, a long-term support release. .NET 11 came out in November 2026 as a standard-term release, which Microsoft now supports for 24 months, until about November 2028: about when .NET 10's support ends too. Dependabot had begun to propose the 11.0 base images and Microsoft packages of 11.x.

## Decision

From 1.1.0 on the server, its core and their tests target `net11.0`; `global.json` asks for the 11.0.100 SDK (rolling forward within the 1xx band), the image builds on `dotnet/sdk:11.0-resolute` and runs on `dotnet/aspnet:11.0-resolute`, and the Microsoft packages follow at 11.x.

## Why

With 24 months of support, the standard-term release no longer ends before the long-term one it follows, so staying on 10 buys no longer support, only an older runtime and a later, larger step. Moving at the start of 1.1.0, before its large features, lets them be built and tested on the runtime they ship on, and keeps the Dependabot updates from piling up against a pinned major version. Staying on 10 until .NET 12 (the next long-term release, November 2027) was the alternative; it would have meant one bigger move mid-way through the 2.0.0 work.

## Consequences

- Self-hosters building from source need an SDK of 11.0.1xx (`README.md`, Development).
- The `-resolute` images stay: ML-KEM needs OpenSSL 3.5 on Ubuntu 26.04 ([0149](0149-member-and-fetch-slots-wrap-with-p-256-and-ml-kem-768.md)).
- Microsoft.OpenApi 2.x, which ASP.NET Core 11 brings, types an operation's content by interface; the two hand-written request and response bodies name their media type.
- The next runtime move is .NET 12, decided when it comes out.
