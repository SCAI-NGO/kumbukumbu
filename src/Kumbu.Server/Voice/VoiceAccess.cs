// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Concurrent;
using Kumbu.Server.Accounts;
using Kumbu.Server.Providers;
using Microsoft.Extensions.Options;
using ConnectionDocument = Kumbu.Server.Providers.ConnectionDocument;

namespace Kumbu.Server.Voice;

/// <summary>The settings a voice call goes out with: the region (and so the host), zero retention, the models, the default voice.</summary>
public sealed record VoiceSetup(string Region, bool ZeroRetention, string TtsModel, string SttModel, string? DefaultVoice)
{
    public string Host => VoiceOptions.Hosts[Region];

    /// <summary>Today's settings, from <c>Kumbu:Voice</c>: the locked path's.</summary>
    public static VoiceSetup Of(VoiceOptions o) =>
        new(o.Region, o.ZeroRetention, o.TtsModel, o.SttModel, string.IsNullOrEmpty(o.DefaultVoice) ? null : o.DefaultVoice);
}

/// <summary>The key a voice call uses. <see cref="Page"/>: the page resolved it, so a server key (not <see cref="Own"/>) is
/// charged through <see cref="ProviderUsage"/>; <see cref="OwnAllowed"/>: people may bring a key for this capability.</summary>
public sealed record VoiceKey(string Key, bool Own, bool Page, bool OwnAllowed);

/// <summary>What the page offers a person for one capability: a server key that serves them, a key of their own.</summary>
public sealed record VoiceOffer(bool Server, bool Own);

/// <summary>
/// Which key and which settings a voice call uses (the providers admin design §2.5, §4, ADR 0197). <c>KUMBU_VOICE=true</c>
/// locks reading aloud and dictation: then <c>Kumbu:Voice</c> decides exactly as in 1.0.x and the page is never read.
/// Otherwise only the page decides, and leftover <c>KUMBU_VOICE_*</c> variables are ignored: a person's own key where an
/// ElevenLabs row allows own keys, else the capability's default connection if its server key serves them, else the first
/// that does. Without a sealing key no server key serves.
/// </summary>
public sealed class VoiceAccess(ProviderStore store, SealingKey sealing, VoiceKeys keys, IOptions<KumbuOptions> options, TimeProvider time, ILogger<VoiceAccess> log)
{
    private const string Type = "elevenlabs";

    /// <summary>Another server of the same database writes without raising this one's <see cref="ProviderStore.Version"/>.</summary>
    private static readonly TimeSpan ShownKept = TimeSpan.FromSeconds(30);

    private static readonly VoiceOptions Defaults = new();

    /// <summary>The connections whose unopenable key was logged: once per process, not on every request.</summary>
    private readonly ConcurrentDictionary<string, byte> _unopenableLogged = new(StringComparer.Ordinal);

    private sealed record Shown(long Version, DateTimeOffset At, VoiceSetup? Setup);

    private Shown? _shown;

    private int _policyFailureLogged;

    private VoiceOptions Voice => options.Value.Voice;

    public bool Locked => Voice.Enabled;

    public async Task<bool> OfferedAsync(CancellationToken ct) => Locked ? Voice.Offered : Offered(await store.ReadAsync(ct));

    /// <summary>Whether <paramref name="page"/>, read once by the caller, offers voice; the unlocked path only.</summary>
    public bool OfferedOn(ProvidersView page) => Offered(page);

    public async Task<VoiceSetup> SetupAsync(CancellationToken ct) => Locked ? VoiceSetup.Of(Voice) : Setup(await store.ReadAsync(ct));

    /// <summary>The settings on <paramref name="page"/>; the unlocked path only.</summary>
    public VoiceSetup SetupOn(ProvidersView page) => Setup(page);

    /// <summary>The setup while voice is offered, else null: what the Content Security Policy and the privacy statement name.
    /// Asked on every response, so the page is read again only after a write here or every 30 seconds.</summary>
    public async Task<VoiceSetup?> ShownAsync(CancellationToken ct)
    {
        if (Locked) return Voice.Offered ? VoiceSetup.Of(Voice) : null;
        var version = store.Version;
        var now = time.GetUtcNow();
        if (Volatile.Read(ref _shown) is { } kept && kept.Version == version && now - kept.At < ShownKept) return kept.Setup;
        var view = await store.ReadAsync(ct);
        var setup = Offered(view) ? Setup(view) : null;
        Volatile.Write(ref _shown, new Shown(version, now, setup));
        return setup;
    }

    /// <summary>The host the Content Security Policy names, or null for none. Never throws for a failing read: while the database
    /// is out, the last host it knew stands, else none (the stricter policy), so no response fails for the policy's sake.</summary>
    public async Task<string?> PolicyHostAsync(CancellationToken ct)
    {
        try
        {
            return (await ShownAsync(ct))?.Host;
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            if (Interlocked.Exchange(ref _policyFailureLogged, 1) == 0)
                log.LogWarning(e, "Reading the voice setup for the Content Security Policy failed; the last known host stands, else none.");
            return Volatile.Read(ref _shown)?.Setup?.Host;
        }
    }

    public async Task<bool> OwnKeysAsync(CancellationToken ct) => Locked ? Voice.ByokOffered : OwnKeysOn(await store.ReadAsync(ct));

    /// <summary>Whether <paramref name="page"/> lets people bring a key of their own; the unlocked path only.</summary>
    public bool OwnKeysOn(ProvidersView page) => Connections(page).Any(c => c.Rows.Values.Any(r => r.Own));

    /// <summary>What the page offers <paramref name="user"/> for <paramref name="capability"/>; locked, what <c>Kumbu:Voice</c>
    /// offers everyone, and the page is not read.</summary>
    public async Task<VoiceOffer> OfferAsync(User user, string capability, CancellationToken ct)
    {
        if (Locked) return new VoiceOffer(Voice.HasOperatorKey, Voice.ByokOffered);
        return OfferOn(await store.ReadAsync(ct), user, capability);
    }

    /// <summary>What <paramref name="page"/> offers <paramref name="user"/> for <paramref name="capability"/>; the unlocked path only.</summary>
    public VoiceOffer OfferOn(ProvidersView page, User user, string capability) =>
        new(Serving(page, user, capability).Any(), OwnAllowed(page, capability));

    /// <summary>The key a call for <paramref name="capability"/> uses, or null for none.</summary>
    public async Task<VoiceKey?> KeyForAsync(User user, byte[] userKey, string capability, CancellationToken ct)
    {
        if (Locked)
        {
            if (Voice.ReadKey() is { } operatorKey) return new VoiceKey(operatorKey, false, false, Voice.ByokOffered);
            return Voice.ByokOffered && await keys.GetAsync(user.Id, userKey, ct) is { } own ? new VoiceKey(own, true, false, true) : null;
        }

        return await KeyOnAsync(await store.ReadAsync(ct), user, userKey, capability, ct);
    }

    /// <summary>The key a call for <paramref name="capability"/> uses on <paramref name="page"/>, or null for none; the
    /// unlocked path only.</summary>
    public async Task<VoiceKey?> KeyOnAsync(ProvidersView page, User user, byte[] userKey, string capability, CancellationToken ct)
    {
        var ownAllowed = OwnAllowed(page, capability);
        if (ownAllowed && await keys.GetAsync(user.Id, userKey, ct) is { } ownKey) return new VoiceKey(ownKey, true, true, true);
        var serving = Serving(page, user, capability).ToList();
        var chosen = serving.FirstOrDefault(s => s.Connection.Id == page.Capabilities.GetValueOrDefault(capability)?.DefaultConnection) ?? serving.FirstOrDefault();
        return chosen is null ? null : new VoiceKey(chosen.Key, false, true, ownAllowed);
    }

    private static IEnumerable<ConnectionDocument> Connections(ProvidersView view) => view.Connections.Where(c => c.Type == Type);

    private static bool OwnAllowed(ProvidersView view, string capability) =>
        Connections(view).Any(c => c.Rows.GetValueOrDefault(capability) is { Own: true });

    private bool Offered(ProvidersView view) =>
        Connections(view).Any(c => c.Rows.Any(r => r.Key is Capabilities.Read or Capabilities.Dictate && (r.Value.Own || Opens(c, r.Key, r.Value))));

    /// <summary>
    /// Each unset setting from the code's defaults, never from <c>Kumbu:Voice</c> (one source per capability). Region and
    /// zero retention are written to both capabilities; a region the code doesn't know is the default one.
    /// </summary>
    private static VoiceSetup Setup(ProvidersView view)
    {
        var read = view.Capabilities.GetValueOrDefault(Capabilities.Read);
        var dictate = view.Capabilities.GetValueOrDefault(Capabilities.Dictate);
        var region = read?.Region ?? dictate?.Region;
        return new VoiceSetup(
            region is not null && VoiceOptions.Hosts.ContainsKey(region) ? region : Defaults.Region,
            read?.ZeroRetention ?? dictate?.ZeroRetention ?? Defaults.ZeroRetention,
            read?.Model ?? Defaults.TtsModel,
            dictate?.Model ?? Defaults.SttModel,
            read?.DefaultVoice);
    }

    private sealed record Server(ConnectionDocument Connection, string Key);

    /// <summary>The connections whose server key serves the person for <paramref name="capability"/>, in the admin's order.</summary>
    private IEnumerable<Server> Serving(ProvidersView view, User user, string capability) =>
        Connections(view)
            .Where(c => c.Rows.GetValueOrDefault(capability) is { } row && (row.Serves == "all" || (row.Serves == "pick" && user.ProviderPicks?.Contains(capability) == true)))
            .Select(c => OpenKey(c, capability) is { } key ? new Server(c, key) : null)
            .OfType<Server>();

    private bool Opens(ConnectionDocument c, string capability, RowDocument row) => row.Serves != "off" && OpenKey(c, capability) is not null;

    /// <summary>Never without a sealing key; a stored key that doesn't open is logged once per connection.</summary>
    private string? OpenKey(ConnectionDocument c, string capability)
    {
        if (!sealing.Present) return null;
        var key = store.OpenKey(c, capability);
        var stored = c.Rows.GetValueOrDefault(capability)?.Key is not null || c.Key is not null;
        if (key is null && stored && _unopenableLogged.TryAdd(c.Id, 0)) log.LogWarning("Connection {Connection} serves voice but its key can't be opened", c.Id);
        return key;
    }
}
