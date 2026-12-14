// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;

namespace Kumbu.Server.Search;

/// <summary>
/// The drivers of the page's connections that embed with a server key (the providers admin design §2.2): one per
/// connection, key, address and model, made on first use and kept, so a driver's pause after a failure holds for every
/// vault it embeds. A driver is named by its type (<c>tensorx</c>, <c>mistral</c>, <c>ollama</c>), or by the name a vault
/// stored for it, so its model key is the one the same provider had in <c>.env</c> and a vault moved to the page keeps its vectors. A connection whose key,
/// address, model or label changes gets a new driver. Whenever the page changes, the drivers it no longer serves with are
/// let go (<see cref="Retain"/>), so the process holds no key the page removed or replaced, sends no removed token, and
/// keeps no model alive that nothing uses.
/// </summary>
public sealed class PageEmbeddingDrivers
{
    /// <param name="Of">The connection's route under its type's name (<see cref="Route"/>), which <see cref="Retain"/> keeps
    /// the driver by, also one made under a stored name.</param>
    private sealed record Kept(IEmbeddingDriver Driver, TimeSpan Every, string Of);

    private readonly ConcurrentDictionary<string, Kept> _drivers = new(StringComparer.Ordinal);
    private readonly IHttpClientFactory _http;
    private readonly ILoggerFactory _logs;
    private readonly TimeProvider _time;
    private readonly EmbeddingsAccess? _access;

    /// <param name="access">Its <see cref="EmbeddingsAccess.Changed"/> prunes the drivers to the page's, and <see cref="For"/>
    /// makes none for a connection its page no longer serves with; none in tests.</param>
    public PageEmbeddingDrivers(IHttpClientFactory http, ILoggerFactory logs, TimeProvider time, EmbeddingsAccess? access = null)
    {
        (_http, _logs, _time, _access) = (http, logs, time, access);
        if (access is not null) access.Changed += () => Retain(access.Current);
    }

    /// <summary>
    /// <c>{name}#{connection id}#</c> and the first 16 hex digits of a SHA-256 over the key, the address, the model and the
    /// label (which the driver's reasons name): what the index and the search group a vault by, and never a key in a log or
    /// a metric. <paramref name="name"/> is the type's unless a vault stored another (<see cref="For"/>).
    /// </summary>
    public static string Route(EmbeddingConnection c, string? name = null)
    {
        var o = EmbeddingPresets.For(c);
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(string.Join('\u001f', c.Key ?? "", o.BaseUrl, o.Model, o.Label)));
        return $"{name ?? c.Type.Id}#{c.Connection.Id}#{Convert.ToHexStringLower(hash)[..16]}";
    }

    /// <summary>
    /// The driver of <paramref name="c"/>. <paramref name="name"/>: the name a vault stored for the type, such as a
    /// <c>.env</c> provider <c>my-tx</c> set up as TensorX's preset (<see cref="EmbeddingsCarryOver"/>); its driver makes the
    /// model key <c>my-tx:…</c> the vault's vectors carry, so they are never embedded again for the move. Null for a
    /// connection the page no longer serves with: a request or an index run holding an older page must not make a
    /// driver <see cref="Retain"/> let go of, which would keep a removed Ollama address alive with its token.
    /// </summary>
    public IEmbeddingDriver? For(EmbeddingConnection c, string? name = null)
    {
        if (name == c.Type.Id) name = null;
        var of = Route(c);
        if (!Serves(of)) return null;
        var route = Route(c, name);
        var every = Every(c);
        var kept = _drivers.AddOrUpdate(route, _ => new Kept(Make(c, name), every, of), (_, k) => k.Every == every ? k : k with { Every = every });
        // Asked again once it is in: a page that changed between the check and the add has let go of it already.
        if (Serves(of)) return kept.Driver;
        _drivers.TryRemove(route, out _);
        return null;
    }

    private bool Serves(string of) => _access is null || _access.Current.Serving.Any(s => Route(s) == of);

    /// <summary>
    /// Lets go of every driver <paramref name="page"/> doesn't serve with (a connection deleted, switched off, or with another
    /// key, address, model or label) and takes its keep-alive intervals. Not inside <see cref="For"/>: a request may still
    /// hold an older page, and must not make the drivers of the newer one again and again.
    /// </summary>
    public void Retain(EmbeddingsPage page)
    {
        var serving = page.Serving.ToDictionary(c => Route(c), Every, StringComparer.Ordinal);
        foreach (var (route, kept) in _drivers)
        {
            if (!serving.TryGetValue(kept.Of, out var every)) _drivers.TryRemove(route, out _);
            else if (kept.Every != every) _drivers.TryUpdate(route, kept with { Every = every }, kept);
        }
    }

    private static TimeSpan Every(EmbeddingConnection c) =>
        c.Type.Endpoint ? TimeSpan.FromMinutes(c.Connection.KeepAliveMinutes ?? 4) : TimeSpan.Zero;

    /// <summary>The kept Ollama drivers whose connection keeps the model loaded, with its interval.</summary>
    public IReadOnlyList<(OllamaKeepAlive.Driver Driver, TimeSpan Every)> KeptAlive =>
        [.. _drivers.Values.Where(k => k.Every > TimeSpan.Zero && k.Driver is OllamaKeepAlive.Driver).Select(k => ((OllamaKeepAlive.Driver)k.Driver, k.Every))];

    /// <summary>One small embeddings request with <paramref name="key"/>, as a search query is sent (one retry, a few seconds
    /// at most), with a driver of its own so that a failed check pauses nothing.</summary>
    public async Task<KeyCheck> CheckAsync(EmbeddingConnection c, string key, CancellationToken ct)
    {
        var refused = false;
        var driver = Driver(c, key, () => refused = true);
        try
        {
            await driver.EmbedAsync(["Kumbu²"], query: true, ct);
            return KeyCheck.Accepted;
        }
        catch (EmbeddingUnavailableException)
        {
            return refused ? KeyCheck.Refused : KeyCheck.Unreachable;
        }
    }

    private IEmbeddingDriver Make(EmbeddingConnection c, string? name)
    {
        var driver = Driver(c, c.Key, null, name);
        return c.Type.Endpoint ? new OllamaKeepAlive.Driver(driver, _time) : driver;
    }

    private OpenAiCompatibleDriver Driver(EmbeddingConnection c, string? key, Action? keyRefused, string? name = null) => new(
        name ?? c.Type.Id, EmbeddingPresets.For(c), key, () => _http.CreateClient(EmbeddingDrivers.HttpClientName(c.Connection.Id)),
        _logs.CreateLogger<OpenAiCompatibleDriver>(), _time, keyRefused: keyRefused);
}
