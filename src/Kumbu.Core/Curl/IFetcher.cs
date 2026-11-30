// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Paths;

namespace Kumbu.Core.Curl;

/// <summary>
/// Fetches from the web for <c>curl</c> (named sources spec §5): the port the server implements, so <c>Kumbu.Core</c> has no
/// network. The server decides everything the agent doesn't control: whether the caller may fetch, whether the host is
/// among the caller's allowed sites, which headers go with it, the limits; and it writes the fetch log (§7).
/// </summary>
public interface IFetcher
{
    /// <summary>A GET of <see cref="FetchRequest.Url"/>: the answer, or a refusal with the server's message.</summary>
    Task<FetchResult> FetchAsync(FetchRequest request, CancellationToken ct);

    /// <summary>The caller's allowed site <paramref name="url"/> matches, for <c>curl inspect</c>; null when none does.
    /// Never a header's value: <see cref="FetchHeader"/> carries its last four characters only.</summary>
    Task<FetchSite?> SiteAsync(Uri url, CancellationToken ct);
}

/// <summary>A fetch: the URL (https, absolute, no user info, a source's placeholders bound), the named source it came
/// from (null for a URL given as it is), and the attachment it is written to (null when the body is the output). For
/// the fetch log. <paramref name="SourceByOther"/>: the source's <see cref="ListedSource.Digest"/> when another user
/// last wrote it; the server then fetches only once the person confirmed that version (audit 0.8.0, D5).</summary>
public sealed record FetchRequest(Uri Url, VaultPath? Source, VaultPath? Target, string? SourceByOther = null)
{
    /// <summary>The longest URL fetched, in characters: a URL's path goes into the fetch log, and nothing needs more.</summary>
    public const int MaxUrl = 8192;

    /// <summary>The vault the fetch is logged in: the source's, else the target's; null for a URL to the output.</summary>
    public string? Vault => Source?.Vault ?? Target?.Vault;
}

/// <summary>
/// What a fetch brought: an HTTP answer (<see cref="Status"/>, the body, the content type the server declared and the
/// one sniffed from the bytes), or a refusal (<see cref="Refusal"/>, one of <see cref="FetchRefusals"/>, with the
/// server's <see cref="Message"/>, which <c>curl</c> prints as it is: it carries the link to the settings).
/// </summary>
public sealed record FetchResult
{
    /// <summary>The HTTP status; 0 for a refusal.</summary>
    public int Status { get; init; }

    /// <summary>The status's reason phrase, as the site sent it ("Not Found"); null when it sent none.</summary>
    public string? Reason { get; init; }

    /// <summary>The body after decompression. For a status other than 2xx, the server may pass only its start: <c>curl</c>
    /// shows at most 500 characters of it.</summary>
    public ReadOnlyMemory<byte> Body { get; init; }

    /// <summary>The Content-Type the site declared, as it declared it; null when it declared none.</summary>
    public string? ContentType { get; init; }

    /// <summary>The media type the bytes look like; null when nothing could be told.</summary>
    public string? Sniffed { get; init; }

    /// <summary>An image's pixel size, read by the server from the body's header when <see cref="FetchRequest.Target"/> names
    /// an image (PNG, JPEG, GIF, WebP), as an upload's is; <c>Kumbu.Core</c> reads no image headers. Null otherwise.</summary>
    public (int W, int H)? Dimensions { get; init; }

    /// <summary>Why the fetch didn't happen or didn't finish; null for an HTTP answer.</summary>
    public string? Refusal { get; init; }

    /// <summary>The refusal's text, for the caller; null for an HTTP answer.</summary>
    public string? Message { get; init; }

    public bool IsSuccess => Refusal is null && Status is >= 200 and < 300;

    public static FetchResult Answer(int status, string? reason, ReadOnlyMemory<byte> body, string? contentType = null, string? sniffed = null) =>
        new() { Status = status, Reason = reason, Body = body, ContentType = contentType, Sniffed = sniffed };

    public static FetchResult Refused(string refusal, string message) => new() { Refusal = refusal, Message = message };
}

/// <summary>The reasons a fetch is refused or ends early, as the fetch log records them (named sources spec §7).</summary>
public static class FetchRefusals
{
    /// <summary>The host is not among the caller's allowed sites.</summary>
    public const string NotAllowed = "not_allowed";

    /// <summary>The host resolves to an address that isn't public.</summary>
    public const string NotPublic = "not_public";

    /// <summary>The app (key or connection) may not fetch from the web.</summary>
    public const string NotPermitted = "not_permitted";

    /// <summary>The named source was last changed by another user, and the person hasn't confirmed this version of it.</summary>
    public const string NotConfirmed = "not_confirmed";

    /// <summary>The server's curl switch is off.</summary>
    public const string SwitchedOff = "switched_off";

    public const string TooLarge = "too_large";

    public const string Timeout = "timeout";

    public const string Redirects = "redirects";

    public const string RateLimited = "rate_limited";

    /// <summary>No connection to the host could be made, or it ended before an answer.</summary>
    public const string Unreachable = "unreachable";

    /// <summary>The caller gave the fetch up before it ended (the request went away): logged all the same, since the site
    /// may have been reached.</summary>
    public const string Cancelled = "cancelled";
}

/// <summary>An allowed site as <c>curl inspect</c> shows it: its label, hosts and path prefixes, and the headers sent with
/// it, masked. <see cref="AnyHost"/>: no site matched, but the caller lets her agents fetch from any public site, without
/// headers.</summary>
public sealed record FetchSite(string? Label, IReadOnlyList<string> Hosts, IReadOnlyList<string> Prefixes, IReadOnlyList<FetchHeader> Headers, bool AnyHost = false);

/// <summary>A header of an allowed site, never its value: its name, prefix (empty for none) and the value's last four
/// characters.</summary>
public sealed record FetchHeader(string Name, string Prefix, string LastFour);
