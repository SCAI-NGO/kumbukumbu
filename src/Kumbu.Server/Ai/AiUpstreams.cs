// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Concurrent;
using Kumbu.Server.Accounts;
using Kumbu.Server.Providers;
using ConnectionDocument = Kumbu.Server.Providers.ConnectionDocument;

namespace Kumbu.Server.Ai;

/// <summary>The key a call uses: <see cref="Server"/> when it is a connection's (the server's), never the person's own.</summary>
public sealed record UpstreamKey(string Key, bool Server, string? ConnectionId);

/// <summary>
/// The upstreams AI actions offer a person and whose key a call uses, from the admin's connections (the providers admin
/// design §2.3, §2.5, ADR 0196). An upstream's id is its provider type's, except an endpoint connection's,
/// <c>ollama:{connectionId}</c>. A person's own key works for a type with a connection that allows own keys, and wins;
/// else a connection whose server key serves them, the capability's default first, else the first in the admin's list.
/// Without a sealing key no server key serves, and nor does an endpoint.
/// </summary>
public sealed class AiUpstreams(IEnumerable<ILlmProvider> providers, ProviderStore store, SealingKey sealing, ILogger<AiUpstreams> log)
{
    internal const string EndpointPrefix = "ollama:";

    /// <summary>The connections whose unopenable key was logged: once per process, not on every request.</summary>
    private readonly ConcurrentDictionary<string, byte> _unopenableLogged = new(StringComparer.Ordinal);

    /// <summary>A registered provider type, whatever the connections say: the one a person's own key is checked with.</summary>
    public ILlmProvider? Find(string type) => providers.FirstOrDefault(p => p.Id == type);

    /// <summary>Whether a connection of <paramref name="type"/> lets people use their own key.</summary>
    public async Task<bool> OwnKeysAsync(string type, CancellationToken ct) => OwnKeys(await store.ReadAsync(ct), type);

    /// <summary>The types a person may bring a key for, or a server key serves them on, in the code's order; then the
    /// endpoints serving them, in the admin's order.</summary>
    public async Task<IReadOnlyList<ILlmProvider>> OfferedAsync(User user, CancellationToken ct) => Offered(await store.ReadAsync(ct), user);

    /// <summary>Whether <paramref name="upstream"/> is one of the admin's endpoint connections.</summary>
    public static bool IsEndpoint(string upstream) => upstream.StartsWith(EndpointPrefix, StringComparison.Ordinal);

    /// <summary>The highest price group the server's keys reach for AI actions; null: no cap set.</summary>
    public async Task<string?> MaxGroupAsync(CancellationToken ct) =>
        (await store.ReadAsync(ct)).Capabilities.GetValueOrDefault(Capabilities.Llm)?.MaxGroup;

    public async Task<UpstreamKey?> KeyForAsync(User user, AiState state, string upstream, CancellationToken ct) =>
        KeyFor(await store.ReadAsync(ct), user, state, upstream);

    /// <summary>The person's usable upstreams in their order: those with a key of theirs or a server key; any without a place
    /// yet come last, switched on.</summary>
    public async Task<List<AiUpstreamSetting>> OrderAsync(User user, AiState state, CancellationToken ct)
    {
        var view = await store.ReadAsync(ct);
        var usable = Offered(view, user).Where(p => KeyFor(view, user, state, p.Id) is not null).Select(p => p.Id).ToList();
        return
        [
            .. state.Upstreams.Where(u => usable.Contains(u.Id)),
            .. usable.Where(id => state.Upstreams.All(u => u.Id != id)).Select(id => new AiUpstreamSetting(id, true)),
        ];
    }

    private static RowDocument? Llm(ConnectionDocument c) => c.Rows.GetValueOrDefault(Capabilities.Llm);

    private static bool Endpoint(ConnectionDocument c) => ProviderTypes.Find(c.Type)?.Endpoint == true;

    private static bool OwnKeys(ProvidersView view, string type) =>
        view.Connections.Any(c => c.Type == type && !Endpoint(c) && Llm(c) is { Own: true });

    private IReadOnlyList<ILlmProvider> Offered(ProvidersView view, User user) =>
    [
        .. providers.Where(p => OwnKeys(view, p.Id) || Serving(view, user, p.Id).Any()),
        .. view.Connections.Where(c => Endpoint(c) && ServerKey(c, user) is not null).Select(EndpointProvider),
    ];

    private UpstreamKey? KeyFor(ProvidersView view, User user, AiState state, string upstream)
    {
        if (upstream.StartsWith(EndpointPrefix, StringComparison.Ordinal))
        {
            var endpoint = view.Connections.FirstOrDefault(c => EndpointPrefix + c.Id == upstream && Endpoint(c));
            return endpoint is not null && ServerKey(endpoint, user) is { } token ? new UpstreamKey(token, true, endpoint.Id) : null;
        }

        if (Find(upstream) is null) return null;
        if (OwnKeys(view, upstream) && state.Keys.GetValueOrDefault(upstream) is { } own) return new UpstreamKey(own, false, null);
        var serving = Serving(view, user, upstream).ToList();
        var chosen = serving.FirstOrDefault(s => s.Connection.Id == view.Capabilities.GetValueOrDefault(Capabilities.Llm)?.DefaultConnection) ?? serving.FirstOrDefault();
        return chosen is null ? null : new UpstreamKey(chosen.Key, true, chosen.Connection.Id);
    }

    private sealed record Server(ConnectionDocument Connection, string Key);

    /// <summary>The connections of a keyed type whose server key serves the person, in the admin's order.</summary>
    private IEnumerable<Server> Serving(ProvidersView view, User user, string type) =>
        view.Connections.Where(c => c.Type == type && !Endpoint(c)).Select(c => ServerKey(c, user) is { } key ? new Server(c, key) : null).OfType<Server>();

    /// <summary>
    /// The server key <paramref name="c"/> serves the person with, or null: never without a sealing key, only where its llm
    /// row serves everyone or people picked for llm, and only with a key that opens. An endpoint needs none (its bearer
    /// token is optional: "" then), but one stored that no longer opens stops it, as for every connection, and so does an
    /// address that isn't the one the admin added it with (<see cref="ProviderStore.Bound"/>).
    /// </summary>
    private string? ServerKey(ConnectionDocument c, User user)
    {
        if (!sealing.Present || Llm(c) is not { } row) return null;
        if (row.Serves != "all" && !(row.Serves == "pick" && user.ProviderPicks?.Contains(Capabilities.Llm) == true)) return null;
        var key = store.OpenKey(c, Capabilities.Llm);
        var stored = row.Key is not null || c.Key is not null;
        if (key is null && stored && _unopenableLogged.TryAdd(c.Id, 0)) log.LogWarning("Connection {Connection} serves AI actions but its key can't be opened", c.Id);
        return key ?? (Endpoint(c) && !stored && store.Bound(c) ? "" : null);
    }

    /// <summary>Ollama's OpenAI-compatible API under the address the admin gave, which has no path (<c>/v1/</c> is Ollama's).</summary>
    internal static OpenAiCompatibleProvider EndpointProvider(ConnectionDocument c) =>
        new(EndpointPrefix + c.Id, c.Label, "", new Uri(new Uri(c.Endpoint!.TrimEnd('/') + "/"), "v1/"));
}
