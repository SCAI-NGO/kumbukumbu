// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using System.Net;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;
using Kumbu.Core.Crypto;
using Kumbu.Core.Curl;
using Kumbu.Server.Accounts;
using Microsoft.Extensions.Options;
using MongoDB.Driver;

namespace Kumbu.Server.Curl;

/// <summary>A header of a site as kept, its value in plain: for the fetcher only, never for an answer or the log.</summary>
public sealed record SiteHeader(string Id, string Name, string Prefix, string Value)
{
    /// <summary>What follows <c>Name: </c> on the wire: the prefix and the value, one space between, none without a prefix.</summary>
    [JsonIgnore]
    public string Sent => Prefix.Length == 0 ? Value : $"{Prefix} {Value}";

    /// <summary>All of it that is ever shown: name, prefix and the value's last four characters (none for a value under
    /// eight, which four would half give away).</summary>
    [JsonIgnore]
    public FetchHeader Masked => new(Name, Prefix, Value.Length >= 8 ? Value[^4..] : "");

    /// <summary>Without the value, so that a log line or an exception that prints the record shows none.</summary>
    public override string ToString() => $"SiteHeader {{ Id = {Id}, Name = {Name}, Prefix = {Prefix} }}";
}

/// <summary>A site a person lets her agents fetch from (named sources and curl design §3.1): hosts as kept
/// (<c>grafana.example.com</c>, <c>*.example.com</c>, <c>host:8443</c>), path prefixes (none for the whole host), her label,
/// when she added it, and the headers sent to it.</summary>
public sealed record Site(string Id, IReadOnlyList<string> Hosts, IReadOnlyList<string> Prefixes, string? Label, DateTime CreatedAt, IReadOnlyList<SiteHeader> Headers)
{
    /// <summary>The site as <c>curl inspect</c> may show it: headers masked.</summary>
    public FetchSite View() => new(Label, Hosts, Prefixes, [.. Headers.Select(h => h.Masked)]);
}

/// <summary>A site as given: <see cref="HeaderInput.Value"/> null keeps the value of the header <see cref="HeaderInput.Id"/>
/// names (an edit that changes name or prefix only).</summary>
public sealed record SiteInput(IReadOnlyList<string> Hosts, IReadOnlyList<string> Prefixes, string? Label, IReadOnlyList<HeaderInput> Headers);

public sealed record HeaderInput(string? Id, string Name, string Prefix, string? Value)
{
    /// <summary>Without the value, as <see cref="SiteHeader.ToString"/>.</summary>
    public override string ToString() => $"HeaderInput {{ Id = {Id}, Name = {Name}, Prefix = {Prefix} }}";
}

/// <summary>A person's sites: none and <paramref name="Unopenable"/> when they are kept but don't open (the preview's under
/// another curl key, or hers under a fetch key that isn't the one sealing them); none and <paramref name="Locked"/> when they are
/// sealed under her fetch key and the caller holds none (an app without its slot yet); <paramref name="AnyHost"/>, whether
/// she lets her agents fetch from any public site, only where the server offers it.</summary>
public sealed record FetchSitesState(IReadOnlyList<Site> Sites, bool Unopenable, bool AnyHost, bool Locked = false);

/// <summary>A site that breaks a rule of §3.1: the message says which, and never holds a header's value; <see cref="Code"/>
/// the field it is about, for the settings to mark it, never told by the sentence's wording (#452's review).</summary>
public sealed class InvalidSiteException(string message, string? code = null) : Exception(message)
{
    /// <summary>The hosts are refused.</summary>
    public const string Hosts = "hosts";

    /// <summary>The path prefixes are refused.</summary>
    public const string Prefixes = "prefixes";

    /// <summary>Kept values would go to a new host: every kept header's value is asked for again.</summary>
    public const string ValuesAgain = "values-again";

    public string? Code { get; } = code;
}

/// <summary>Two changes to a person's sites at once kept crossing: 409, try again.</summary>
public sealed class FetchSitesConflictException() : Exception("Your sites changed elsewhere at the same moment; try again.");

/// <summary>
/// The sites of a person (named sources and curl design §3.2, fetch keys at rest design §3): one blob on her user document,
/// sealed under her fetch key (<see cref="FetchKeys"/>), hosts as well as headers, since which services someone uses is hers
/// too. Her sessions and the apps that may fetch open the fetch key, each with its own credential; the server holds no key
/// of its own to them. The 0.8.0 preview's sites, sealed under her key from the curl key (<see cref="CurlKey"/>), are read
/// until they move (<see cref="MoveAsync"/>), and every change writes them under the fetch key. When they don't open there
/// are none: nothing is fetched with half-opened data, and the next site saved replaces them. The any-host choice is plain:
/// it names nothing.
/// </summary>
public sealed class FetchSites(IMongoDatabase db, CurlKey key, IOptions<KumbuOptions> options, TimeProvider time, ILogger<FetchSites> log)
{
    public const int MaxSites = 100;
    public const int MaxHosts = 32;
    public const int MaxPrefixes = 32;
    public const int MaxHeaders = 8;
    public const int MaxValue = 4096;
    public const int MaxLabel = 200;
    public const int MaxDocument = 256 * 1024;
    private const int MaxPrefixLength = 1024;
    private const int MaxNameLength = 128;
    private const int Attempts = 16;

    private static readonly HashSet<string> ForbiddenNames = new(StringComparer.OrdinalIgnoreCase)
    {
        "Host", "Connection", "Content-Length", "Transfer-Encoding", "TE", "Upgrade", "Cookie",
    };

    private IMongoCollection<UserDocument> Users { get; } = db.GetCollection<UserDocument>("users");

    /// <summary>Her sites as <paramref name="fetchKey"/> opens them, the caller's (null for none: <see cref="FetchSitesState.Locked"/>
    /// once her sites are sealed under her fetch key), or the preview's while they haven't moved.</summary>
    public async Task<FetchSitesState> ReadAsync(string userId, byte[]? fetchKey, CancellationToken ct)
    {
        var user = await Users.Find(u => u.Id == userId).Project(u => new { u.FetchSitesSealed, u.PreviewFetchSites, u.FetchAnyHost }).FirstOrDefaultAsync(ct);
        var anyHost = options.Value.Curl.AnyHost && user?.FetchAnyHost == true;
        if (user?.FetchSitesSealed is not null && fetchKey is null) return new FetchSitesState([], false, anyHost, Locked: true);
        var sites = Open(userId, fetchKey, user?.FetchSitesSealed, user?.PreviewFetchSites);
        return new FetchSitesState(sites ?? [], sites is null, anyHost);
    }

    /// <summary>Moves the preview's sites under <paramref name="fetchKey"/>, her fetch key, and removes them (fetch keys at
    /// rest design §4); true if it did. Sites that don't open under the curl key stay as they are, for the settings to say so.</summary>
    public async Task<bool> MoveAsync(string userId, byte[] fetchKey, CancellationToken ct)
    {
        var f = Builders<UserDocument>.Filter;
        var stored = await Users.Find(u => u.Id == userId).Project(u => new { u.FetchSitesSealed, u.PreviewFetchSites }).FirstOrDefaultAsync(ct);
        if (stored?.PreviewFetchSites is not { } preview || stored.FetchSitesSealed is not null || OpenPreview(userId, preview) is not { } sites) return false;
        var written = await Users.UpdateOneAsync(
            f.Eq(u => u.Id, userId) & f.Eq(u => u.PreviewFetchSites, preview) & f.Exists(u => u.FetchSitesSealed, false),
            Write(userId, fetchKey, sites),
            cancellationToken: ct);
        return written.MatchedCount == 1;
    }

    /// <summary>Adds a site under <paramref name="fetchKey"/>, her fetch key; <see cref="InvalidSiteException"/> when it
    /// breaks a rule. Over sites that don't open, it is the only one.</summary>
    public async Task<Site> AddAsync(string userId, byte[] fetchKey, SiteInput input, CancellationToken ct)
    {
        var given = Normalise(input);
        return (await ChangeAsync(userId, fetchKey, sites =>
        {
            if (sites.Count >= MaxSites) throw new InvalidSiteException($"You can keep at most {MaxSites} sites.");
            var site = Build(NewId(16), given, time.GetUtcNow().UtcDateTime, null);
            CheckOverlap(sites, site);
            return ([.. sites, site], site);
        }, ct))!;
    }

    /// <summary>Replaces site <paramref name="id"/>, keeping its id, its time and the values of headers sent without one;
    /// null when there is no such site.</summary>
    public Task<Site?> EditAsync(string userId, byte[] fetchKey, string id, SiteInput input, CancellationToken ct)
    {
        var given = Normalise(input);
        return ChangeAsync(userId, fetchKey, sites =>
        {
            var index = sites.FindIndex(s => s.Id == id);
            if (index < 0) return (null, null);
            var site = Build(id, given, sites[index].CreatedAt, sites[index]);
            CheckOverlap([.. sites.Where(s => s.Id != id)], site);
            var changed = sites.ToList();
            changed[index] = site;
            return (changed, site);
        }, ct);
    }

    /// <summary>Removes site <paramref name="id"/>; false when there is no such site.</summary>
    public async Task<bool> RemoveAsync(string userId, byte[] fetchKey, string id, CancellationToken ct) =>
        await ChangeAsync(userId, fetchKey, sites => sites.Find(s => s.Id == id) is { } gone ? ([.. sites.Where(s => s != gone)], gone) : (null, null), ct) is not null;

    public async Task SetAnyHostAsync(string userId, bool on, CancellationToken ct) =>
        await Users.UpdateOneAsync(u => u.Id == userId,
            on ? Builders<UserDocument>.Update.Set(u => u.FetchAnyHost, true) : Builders<UserDocument>.Update.Unset(u => u.FetchAnyHost),
            cancellationToken: ct);

    /// <summary>
    /// The site <paramref name="url"/> matches: of those with a host that matches (its port, 443 if none, the URL's) and
    /// a prefix it lies below (or none), the one with the most specific host, exact before wildcard and then the longer
    /// suffix, and then the longest prefix. A wildcard <c>*.example.com</c> matches every subdomain at any depth, not
    /// <c>example.com</c> itself.
    /// </summary>
    public static Site? Match(IEnumerable<Site> sites, Uri url)
    {
        // Keys go over TLS only: an http URL has no site, whatever its host and port.
        if (url.Scheme != Uri.UriSchemeHttps) return null;
        var host = url.IdnHost.TrimEnd('.').ToLowerInvariant();
        Site? best = null;
        var bestRank = (Exact: -1, Suffix: -1, Prefix: -1);
        foreach (var site in sites)
        {
            var prefix = LongestPrefix(site.Prefixes, url.AbsolutePath);
            if (prefix < 0) continue;
            foreach (var kept in site.Hosts)
            {
                var (name, port) = SplitPort(kept);
                if (port != url.Port) continue;
                (int Exact, int Suffix, int Prefix) rank;
                if (name.StartsWith("*.", StringComparison.Ordinal))
                {
                    if (!host.EndsWith(name[1..], StringComparison.Ordinal)) continue;
                    rank = (0, name.Length - 2, prefix);
                }
                else
                {
                    if (host != name) continue;
                    rank = (1, name.Length, prefix);
                }

                if (rank.CompareTo(bestRank) > 0) (best, bestRank) = (site, rank);
            }
        }

        return best;
    }

    /// <summary>The input as kept: hosts lower case and as punycode, without the default port; prefixes, label and headers
    /// checked against §3.1. <see cref="InvalidSiteException"/> names the first rule broken.</summary>
    public static SiteInput Normalise(SiteInput input)
    {
        var hosts = input.Hosts.Select(NormaliseHost).Distinct(StringComparer.Ordinal).ToList();
        if (hosts.Count == 0) throw new InvalidSiteException("A site needs at least one host.", InvalidSiteException.Hosts);
        if (hosts.Count > MaxHosts) throw new InvalidSiteException($"A site has at most {MaxHosts} hosts.", InvalidSiteException.Hosts);
        var prefixes = input.Prefixes.Select(NormalisePrefix).Distinct(StringComparer.Ordinal).ToList();
        if (prefixes.Count > MaxPrefixes) throw new InvalidSiteException($"A site has at most {MaxPrefixes} path prefixes.", InvalidSiteException.Prefixes);
        var headers = input.Headers.Select(NormaliseHeader).ToList();
        if (headers.Count > MaxHeaders) throw new InvalidSiteException($"A site sends at most {MaxHeaders} headers.");
        if (headers.GroupBy(h => h.Name, StringComparer.OrdinalIgnoreCase).FirstOrDefault(g => g.Count() > 1) is { } twice)
            throw new InvalidSiteException($"The header {twice.Key} is there twice.");
        var label = input.Label?.Trim();
        if (label is { Length: > MaxLabel }) throw new InvalidSiteException($"A label is at most {MaxLabel} characters.");
        if (label is not null && label.Any(c => char.IsControl(c) || char.GetUnicodeCategory(c) == UnicodeCategory.Format))
            throw new InvalidSiteException("A label is one line of plain text.");
        return new SiteInput(hosts, prefixes, string.IsNullOrEmpty(label) ? null : label, headers);
    }

    private static string NormaliseHost(string given)
    {
        var text = given.Trim();
        // What was typed is echoed only when it looks like a host: a token pasted into the wrong field never comes back.
        var shown = text.Length is > 0 and <= 253 && text.All(c => char.IsLetterOrDigit(c) || c is '.' or '-' or '*' or ':') ? $"'{text}' isn't" : "That isn't";
        var refused = new InvalidSiteException(
            $"{shown} a host this can fetch from: a name such as grafana.example.com, or *.example.com for its subdomains, optionally with :port; no address, no path.", InvalidSiteException.Hosts);
        if (text.Contains('[', StringComparison.Ordinal) || text.Count(c => c == ':') > 1) throw refused;
        var port = 443;
        if (text.LastIndexOf(':') is var colon and >= 0)
        {
            var digits = text[(colon + 1)..];
            if (digits.Length is 0 or > 5 || !digits.All(char.IsAsciiDigit)) throw refused;
            port = int.Parse(digits, CultureInfo.InvariantCulture);
            if (port is < 1 or > 65535) throw refused;
            text = text[..colon];
        }

        var wildcard = text.StartsWith("*.", StringComparison.Ordinal);
        var name = (wildcard ? text[2..] : text).ToLowerInvariant();
        if (name.Length == 0 || name.Contains('*', StringComparison.Ordinal) || name.EndsWith('.')) throw refused;
        string ascii;
        try
        {
            ascii = new IdnMapping { UseStd3AsciiRules = true }.GetAscii(name).ToLowerInvariant();
        }
        catch (ArgumentException)
        {
            throw refused;
        }

        var labels = ascii.Split('.');
        if (ascii.Length > 253 || labels.Any(l => l.Length is 0 or > 63 || l[0] == '-' || l[^1] == '-' || !l.All(c => char.IsAsciiLetterLower(c) || char.IsAsciiDigit(c) || c == '-')))
            throw refused;
        // An address in any of its spellings (10.0.0.1, 2130706433, 0x7f.1): no top-level name is all digits.
        if (IPAddress.TryParse(ascii, out _) || labels[^1].All(char.IsAsciiDigit) || labels[^1].StartsWith("0x", StringComparison.Ordinal))
            throw refused;
        // *.com would be every site under a top-level name.
        if (wildcard && labels.Length < 2) throw refused;
        return (wildcard ? "*." : "") + ascii + (port == 443 ? "" : $":{port.ToString(CultureInfo.InvariantCulture)}");
    }

    private static string NormalisePrefix(string given)
    {
        var prefix = given.Trim();
        if (!prefix.StartsWith('/') || prefix.Length > MaxPrefixLength || prefix.Any(c => c is < '!' or > '~' or '?' or '#')
            || prefix.Split('/').Any(s => s is "." or ".."))
            throw new InvalidSiteException("That isn't a path prefix: it starts with /, such as /api/v1/, without spaces, ? or #.", InvalidSiteException.Prefixes);
        return prefix;
    }

    private static HeaderInput NormaliseHeader(HeaderInput given)
    {
        var name = given.Name.Trim();
        if (name.Length is 0 or > MaxNameLength || !name.All(IsTokenChar))
            throw new InvalidSiteException("That isn't a header name: letters, digits and !#$%&'*+-.^_`|~ only.");
        if (ForbiddenNames.Contains(name) || name.StartsWith("Proxy-", StringComparison.OrdinalIgnoreCase))
            throw new InvalidSiteException($"The header {name} is the server's to send, not a site's.");
        var prefix = given.Prefix.Trim();
        if (prefix.Length > MaxValue || !prefix.All(IsPrintable))
            throw new InvalidSiteException($"The prefix of {name} is printable ASCII on one line.");
        if (given.Value is { } value && (value.Length is 0 or > MaxValue || !value.All(IsPrintable)))
            throw new InvalidSiteException($"The value of {name} is 1 to {MaxValue} characters of printable ASCII on one line.");
        return given with { Name = name, Prefix = prefix };
    }

    /// <summary>An RFC 9110 token character.</summary>
    private static bool IsTokenChar(char c) => char.IsAsciiLetterOrDigit(c) || "!#$%&'*+-.^_`|~".Contains(c, StringComparison.Ordinal);

    private static bool IsPrintable(char c) => c is >= ' ' and <= '~';

    private static Site Build(string id, SiteInput given, DateTime createdAt, Site? before)
    {
        // A kept value goes only to hosts it was entered for: an edit that adds a host would carry it there unseen. Every
        // such header is named at once, so that one Save asks for all of them.
        if (before is not null && !given.Hosts.All(before.Hosts.Contains) && given.Headers.Where(h => h.Value is null && before.Headers.Any(b => b.Id == h.Id)).Select(h => h.Name).ToList() is
            { Count: > 0 } again)
        {
            throw new InvalidSiteException(again.Count == 1
                ? $"Enter the value of {again[0]} again to send it to a new host."
                : $"Enter the values of {string.Join(", ", again[..^1])} and {again[^1]} again to send them to a new host.", InvalidSiteException.ValuesAgain);
        }

        var headers = given.Headers.Select(h =>
        {
            var old = h.Id is null ? null : before?.Headers.FirstOrDefault(b => b.Id == h.Id);
            var value = h.Value ?? old?.Value ?? throw new InvalidSiteException($"The header {h.Name} needs a value.");
            return new SiteHeader(old?.Id ?? NewId(8), h.Name, h.Prefix, value);
        }).ToList();
        return new Site(id, given.Hosts, given.Prefixes, given.Label, createdAt, headers);
    }

    /// <summary>Two sites with one host and one prefix would leave a URL without a most specific site.</summary>
    private static void CheckOverlap(IReadOnlyList<Site> others, Site site)
    {
        var taken = others.SelectMany(Keys).ToHashSet(StringComparer.Ordinal);
        if (Keys(site).FirstOrDefault(taken.Contains) is { } clash)
            throw new InvalidSiteException($"{clash} is already in another of your sites.", InvalidSiteException.Hosts);

        static IEnumerable<string> Keys(Site s) => s.Hosts.SelectMany(h => s.Prefixes.Count == 0 ? [h] : s.Prefixes.Select(p => h + p));
    }

    private static int LongestPrefix(IReadOnlyList<string> prefixes, string path)
    {
        if (prefixes.Count == 0) return 0;
        // Uri resolves only plain dot segments; one a decoding server would still resolve could step out of any prefix.
        if (path.Split('/').Any(PathSegment.StepsAside)) return -1;
        var longest = -1;
        foreach (var p in prefixes)
        {
            var below = p.EndsWith('/') ? path.StartsWith(p, StringComparison.Ordinal) : path == p || path.StartsWith(p + "/", StringComparison.Ordinal);
            if (below && p.Length > longest) longest = p.Length;
        }

        return longest;
    }

    private static (string Name, int Port) SplitPort(string kept) =>
        kept.LastIndexOf(':') is var colon and >= 0 ? (kept[..colon], int.Parse(kept[(colon + 1)..], CultureInfo.InvariantCulture)) : (kept, 443);

    private static string NewId(int bytes) => Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(bytes));

    /// <summary>Reads, changes and writes her sites, only over what it read: a write between read and write starts it again.
    /// <paramref name="change"/> answers null for nothing to write, or the sites and the site to return.</summary>
    private async Task<Site?> ChangeAsync(string userId, byte[] fetchKey, Func<List<Site>, (List<Site>? Sites, Site? Result)> change, CancellationToken ct)
    {
        var f = Builders<UserDocument>.Filter;
        for (var i = 0; i < Attempts; i++)
        {
            var stored = await Users.Find(u => u.Id == userId).Project(u => new { u.FetchSitesSealed, u.PreviewFetchSites }).FirstOrDefaultAsync(ct);
            var (sites, result) = change(Open(userId, fetchKey, stored?.FetchSitesSealed, stored?.PreviewFetchSites) ?? []);
            if (sites is null) return null;
            // Only over what it read, both fields: the preview's sites moved meanwhile are a change like any other.
            var written = await Users.UpdateOneAsync(
                f.Eq(u => u.Id, userId) & f.Eq(u => u.FetchSitesSealed, stored?.FetchSitesSealed) & f.Eq(u => u.PreviewFetchSites, stored?.PreviewFetchSites),
                Write(userId, fetchKey, sites),
                cancellationToken: ct);
            if (written.MatchedCount == 1) return result;
        }

        throw new FetchSitesConflictException();
    }

    /// <summary>Her sites sealed under her fetch key, none unset; the preview's go with every write.</summary>
    private static UpdateDefinition<UserDocument> Write(string userId, byte[] fetchKey, List<Site> sites)
    {
        var u = Builders<UserDocument>.Update;
        return (sites.Count == 0 ? u.Unset(d => d.FetchSitesSealed) : u.Set(d => d.FetchSitesSealed, VaultCrypto.Seal(fetchKey, Serialised(sites), Context(userId))))
            .Unset(d => d.PreviewFetchSites);
    }

    /// <summary>Her sites: under <paramref name="fetchKey"/> once sealed under it, else the preview's; none for none, and null
    /// when they don't open (logged by the exception's type only).</summary>
    private List<Site>? Open(string userId, byte[]? fetchKey, byte[]? sealedSites, byte[]? preview)
    {
        if (sealedSites is null) return preview is null ? [] : OpenPreview(userId, preview);
        try
        {
            return JsonSerializer.Deserialize<List<Site>>(VaultCrypto.Open(fetchKey ?? throw new CryptographicException("No fetch key."), sealedSites, Context(userId))) ?? [];
        }
        catch (Exception e) when (e is CryptographicException or JsonException)
        {
            log.LogWarning("The fetch sites of user {UserId} do not open under her fetch key: {Reason}", userId, e.GetType().Name);
            return null;
        }
    }

    /// <summary>The preview's sites, under her key from the curl key; null when they don't open, or with curl off.</summary>
    private List<Site>? OpenPreview(string userId, byte[] preview)
    {
        try
        {
            return JsonSerializer.Deserialize<List<Site>>(VaultCrypto.Open(key.ForUser(userId), preview, Context(userId))) ?? [];
        }
        catch (Exception e) when (e is CryptographicException or JsonException or InvalidOperationException)
        {
            log.LogWarning("The preview's fetch sites of user {UserId} do not open under this server's curl key: {Reason}", userId, e.GetType().Name);
            return null;
        }
    }

    /// <summary>The sites as sealed; <see cref="InvalidSiteException"/> past <see cref="MaxDocument"/>, so one person's
    /// sites stay a small part of her user document.</summary>
    private static byte[] Serialised(List<Site> sites)
    {
        var bytes = JsonSerializer.SerializeToUtf8Bytes(sites);
        return bytes.Length <= MaxDocument ? bytes : throw new InvalidSiteException("Your sites would be too large to keep; remove some, or some of their headers.");
    }

    private static string Context(string userId) => $"fetch-sites:{userId}";
}
