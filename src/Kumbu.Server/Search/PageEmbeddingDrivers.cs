// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;

namespace Kumbu.Server.Search;

/// <summary>
/// The drivers of the page's connections that embed with a server key (the providers admin design §2.2): one per
/// connection, key, address and model, made on first use and kept, so a driver's pause after a failure holds for every
/// vault it embeds. A driver is named by its type (<c>tensorx</c>, <c>mistral</c>, <c>ollama</c>), so its model key is the
/// one the same provider had in <c>.env</c> and a vault moved to the page keeps its vectors. A connection whose key,
/// address or model changes gets a new driver; the old one is let go, so the process holds no key the page replaced and
/// keeps no model alive that nothing uses.
/// </summary>
public sealed class PageEmbeddingDrivers(IHttpClientFactory http, ILoggerFactory logs, TimeProvider time)
{
    private sealed record Kept(IEmbeddingDriver Driver, TimeSpan Every);

    private readonly ConcurrentDictionary<string, Kept> _drivers = new(StringComparer.Ordinal);

    /// <summary>
    /// <c>{type}#{connection id}#</c> and the first 16 hex digits of a SHA-256 over the key, the address and the model:
    /// what the index and the search group a vault by, and never a key in a log or a metric.
    /// </summary>
    public static string Route(EmbeddingConnection c)
    {
        var o = EmbeddingPresets.For(c);
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(string.Join('\u001f', c.Key ?? "", o.BaseUrl, o.Model)));
        return $"{c.Type.Id}#{c.Connection.Id}#{Convert.ToHexStringLower(hash)[..16]}";
    }

    public IEmbeddingDriver For(EmbeddingConnection c)
    {
        var route = Route(c);
        var every = c.Type.Endpoint ? TimeSpan.FromMinutes(c.Connection.KeepAliveMinutes ?? 4) : TimeSpan.Zero;
        var kept = _drivers.AddOrUpdate(route, _ => new Kept(Make(c), every), (_, k) => k.Every == every ? k : k with { Every = every });
        var connection = $"{c.Type.Id}#{c.Connection.Id}#";
        foreach (var other in _drivers.Keys)
        {
            if (other != route && other.StartsWith(connection, StringComparison.Ordinal)) _drivers.TryRemove(other, out _);
        }

        return kept.Driver;
    }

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

    private IEmbeddingDriver Make(EmbeddingConnection c)
    {
        var driver = Driver(c, c.Key, null);
        return c.Type.Endpoint ? new OllamaKeepAlive.Driver(driver, time) : driver;
    }

    private OpenAiCompatibleDriver Driver(EmbeddingConnection c, string? key, Action? keyRefused) => new(
        c.Type.Id, EmbeddingPresets.For(c), key, () => http.CreateClient(EmbeddingDrivers.HttpClientName(c.Connection.Id)),
        logs.CreateLogger<OpenAiCompatibleDriver>(), time, keyRefused: keyRefused);
}
