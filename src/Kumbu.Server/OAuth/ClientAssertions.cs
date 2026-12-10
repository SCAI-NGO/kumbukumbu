// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.OAuth;

/// <summary>
/// Client authentication with <c>private_key_jwt</c> (RFC 7523 §2.2, OpenID Connect Core §9) for a client whose metadata
/// document declares it, as ChatGPT's does (ADR 0130). The assertion must be signed with a key from the document's
/// <c>jwks_uri</c> (on the document's own origin, fetched through the same guarded client as the document), name the
/// client as <c>iss</c> and <c>sub</c>, the token endpoint or the issuer as <c>aud</c>, expire within the hour, and carry
/// a <c>jti</c> that is used once. Assertions and keys are never logged.
/// </summary>
public sealed class ClientAssertions(IHttpClientFactory http, TimeProvider time, IMongoDatabase db, ILogger<ClientAssertions> log)
{
    /// <summary>The <c>jti</c>s seen, until their assertion expires (ADR 0158).</summary>
    internal const string JtiCollection = "oauth_jtis";

    public const string AssertionType = "urn:ietf:params:oauth:client-assertion-type:jwt-bearer";

    /// <summary>The signing algorithms taken: asymmetric only, so the server never holds a client's secret.</summary>
    public static readonly string[] Algorithms = ["RS256", "PS256", "ES256"];

    private const int MaxAssertionLength = 8 * 1024;
    private const int MaxJwksBytes = 64 * 1024;
    private const int MaxJtiLength = 256;

    /// <summary>JWKS documents kept; the oldest goes beyond.</summary>
    private const int MaxKeySets = 1_000;
    private static readonly TimeSpan Skew = TimeSpan.FromSeconds(60);
    private static readonly TimeSpan MaxLifetime = TimeSpan.FromHours(1);
    private static readonly TimeSpan KeysAge = TimeSpan.FromHours(1);
    private static readonly TimeSpan RefetchAfter = TimeSpan.FromMinutes(1);

    /// <summary>A JWKS as fetched, or a failed fetch (<paramref name="Failed"/>), kept a minute so a dead host isn't asked again at once.</summary>
    private sealed record Keys(IReadOnlyList<JsonElement> List, DateTimeOffset Fetched, bool Failed = false);

    private readonly ConcurrentDictionary<string, Keys> _keys = new(StringComparer.Ordinal);

    /// <summary>JWKS fetches at once, as the metadata documents' (<see cref="ClientMetadataFetcher"/>).</summary>
    private readonly SemaphoreSlim _fetches = new(8, 8);

    private volatile bool _ready;

    /// <summary>Null if the assertion authenticates <paramref name="client"/> for <paramref name="audiences"/>; else why not,
    /// in words for the <c>invalid_client</c> answer.</summary>
    public async Task<string?> VerifyAsync(OAuthClient client, string? type, string? assertion, IReadOnlyList<string> audiences, CancellationToken ct)
    {
        if (client.JwksUri is not { } jwksUri) return "This client authenticates with none; it sends no client assertion.";
        if (type != AssertionType || assertion is null) return "This client must authenticate with a client assertion (private_key_jwt).";
        var reason = await CheckAsync(client, jwksUri, assertion, audiences, ct);
        if (reason is not null)
        {
            log.LogInformation("Client assertion of {Host} refused: {Reason}", client.Host, reason);
            return "The client assertion is not valid.";
        }

        return null;
    }

    private async Task<string?> CheckAsync(OAuthClient client, string jwksUri, string assertion, IReadOnlyList<string> audiences, CancellationToken ct)
    {
        if (assertion.Length > MaxAssertionLength) return "too_large";
        var parts = assertion.Split('.');
        if (parts.Length != 3) return "not_a_jws";
        if (Json(parts[0]) is not { } header || Json(parts[1]) is not { } claims || Bytes(parts[2]) is not { } signature) return "not_a_jws";
        using (header)
        using (claims)
        {
            var h = header.RootElement;
            var alg = h.TryGetProperty("alg", out var a) && a.ValueKind == JsonValueKind.String ? a.GetString() : null;
            if (alg is null || !Algorithms.Contains(alg) || (client.SigningAlg is { } pinned && alg != pinned)) return "alg";
            // Nothing this server knows how to honour may be marked critical (RFC 7515 §4.1.11).
            if (h.TryGetProperty("crit", out _)) return "crit";
            var kid = h.TryGetProperty("kid", out var k) && k.ValueKind == JsonValueKind.String ? k.GetString() : null;

            var signed = Encoding.ASCII.GetBytes(parts[0] + "." + parts[1]);
            var keys = await KeysAsync(jwksUri, kid, refetch: false, ct);
            var verified = Verify(keys, kid, alg, signed, signature);
            // A key rotated since the last fetch: once more, at most once a minute.
            if (!verified && kid is not null && !keys.Any(j => Kid(j) == kid)) verified = Verify(await KeysAsync(jwksUri, kid, refetch: true, ct), kid, alg, signed, signature);
            if (!verified) return "signature";

            var c = claims.RootElement;
            if (c.ValueKind != JsonValueKind.Object) return "claims";
            if (Str(c, "iss") != client.ClientId || Str(c, "sub") != client.ClientId) return "iss_sub";
            if (!Audience(c, audiences)) return "aud";
            var now = time.GetUtcNow();
            if (Seconds(c, "exp") is not { } exp) return "exp";
            if (now >= exp + Skew) return "expired";
            if (exp > now + MaxLifetime + Skew) return "lifetime";
            if (Seconds(c, "nbf") is { } nbf && nbf > now + Skew) return "nbf";
            if (Str(c, "jti") is not { Length: > 0 and <= MaxJtiLength } jti) return "jti";
            return await RememberAsync(client.ClientId, jti, exp + Skew, ct) ? null : "replayed";
        }
    }

    /// <summary>
    /// Remembers the <c>jti</c> until <paramref name="until"/>; false if it is live already. In MongoDB, by the hash of
    /// client and <c>jti</c>, with a TTL index (S10-06, ADR 0158): no count of entries one client or all together may hold,
    /// so no one's assertions can refuse another client's, and a restart forgets none. What one network can leave is
    /// bounded by the token endpoint's limits (failures per network and client, fetches of new clients per address).
    /// </summary>
    internal async Task<bool> RememberAsync(string clientId, string jti, DateTimeOffset until, CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        var docs = db.GetCollection<BsonDocument>(JtiCollection);
        var id = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(clientId + "\n" + jti)));
        try
        {
            await docs.InsertOneAsync(new BsonDocument { ["_id"] = id, ["expiresAt"] = until.UtcDateTime }, cancellationToken: ct);
            return true;
        }
        catch (MongoWriteException e) when (e.WriteError.Category == ServerErrorCategory.DuplicateKey)
        {
            // Expired but not yet removed by the TTL monitor, which runs once a minute: taken again, by one request only.
            var filter = Builders<BsonDocument>.Filter.Eq("_id", id) & Builders<BsonDocument>.Filter.Lte("expiresAt", time.GetUtcNow().UtcDateTime);
            var taken = await docs.UpdateOneAsync(filter, Builders<BsonDocument>.Update.Set("expiresAt", until.UtcDateTime), cancellationToken: ct);
            return taken.ModifiedCount == 1;
        }
    }

    /// <summary>Creates the TTL index once per process; lazy, so the server starts before MongoDB is reachable.</summary>
    private async Task EnsureReadyAsync(CancellationToken ct)
    {
        if (_ready) return;
        await db.GetCollection<BsonDocument>(JtiCollection).Indexes.CreateOneAsync(
            new CreateIndexModel<BsonDocument>(Builders<BsonDocument>.IndexKeys.Ascending("expiresAt"), new CreateIndexOptions { ExpireAfter = TimeSpan.Zero }),
            cancellationToken: ct);
        _ready = true;
    }

    private static bool Audience(JsonElement claims, IReadOnlyList<string> audiences)
    {
        if (!claims.TryGetProperty("aud", out var aud)) return false;
        bool Ours(JsonElement e) => e.ValueKind == JsonValueKind.String && audiences.Contains(OAuthUrls.Canonical(e.GetString()!));
        return aud.ValueKind == JsonValueKind.Array ? aud.EnumerateArray().Any(Ours) : Ours(aud);
    }

    private async Task<IReadOnlyList<JsonElement>> KeysAsync(string uri, string? kid, bool refetch, CancellationToken ct)
    {
        var now = time.GetUtcNow();
        if (_keys.TryGetValue(uri, out var cached)
            && (refetch || cached.Failed ? now - cached.Fetched < RefetchAfter : now - cached.Fetched < KeysAge)) return cached.List;
        // A timed turn, as the documents' (ClientMetadataFetcher.TurnAsync): slow key sets hold no request past it.
        if (!await TurnAsync(ct))
        {
            log.LogInformation("Client keys not fetched: too many fetches at once");
            return cached?.List ?? [];
        }

        IReadOnlyList<JsonElement>? list;
        try
        {
            list = await FetchAsync(uri, ct);
        }
        finally
        {
            _fetches.Release();
        }

        if (_keys.Count >= MaxKeySets && !_keys.ContainsKey(uri))
        {
            foreach (var oldest in _keys.OrderBy(e => e.Value.Fetched).Take(_keys.Count - MaxKeySets + 1).ToList()) _keys.TryRemove(oldest.Key, out _);
        }

        // A failed fetch keeps the keys known, marked, so the next request waits a minute before asking again.
        _keys[uri] = list is null ? new Keys(cached?.List ?? [], now, Failed: true) : new Keys(list, now);
        return list ?? cached?.List ?? [];
    }

    /// <summary>Waits for one of the fetches at once, on <see cref="TimeProvider"/>'s clock; false after <see cref="ClientMetadataFetcher.Timeout"/>.</summary>
    private async Task<bool> TurnAsync(CancellationToken ct)
    {
        using var waited = new CancellationTokenSource(ClientMetadataFetcher.Timeout, time);
        using var either = CancellationTokenSource.CreateLinkedTokenSource(ct, waited.Token);
        try
        {
            await _fetches.WaitAsync(either.Token);
            return true;
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            return false;
        }
    }

    private async Task<IReadOnlyList<JsonElement>?> FetchAsync(string uri, CancellationToken ct)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(ClientMetadataFetcher.Timeout);
        try
        {
            using var client = http.CreateClient(ClientMetadataServices.HttpClientName);
            using var request = new HttpRequestMessage(HttpMethod.Get, uri);
            request.Headers.Accept.ParseAdd("application/json");
            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
            if (!response.IsSuccessStatusCode || response.Content.Headers.ContentLength > MaxJwksBytes) return null;
            await using var stream = await response.Content.ReadAsStreamAsync(timeout.Token);
            var buffer = new byte[MaxJwksBytes + 1];
            var length = 0;
            int read;
            while (length < buffer.Length && (read = await stream.ReadAsync(buffer.AsMemory(length), timeout.Token)) > 0) length += read;
            if (length > MaxJwksBytes) return null;
            using var doc = JsonDocument.Parse(buffer.AsMemory(0, length), new JsonDocumentOptions { MaxDepth = 8 });
            if (!doc.RootElement.TryGetProperty("keys", out var keys) || keys.ValueKind != JsonValueKind.Array) return null;
            return [.. keys.EnumerateArray().Where(j => j.ValueKind == JsonValueKind.Object).Take(32).Select(j => j.Clone())];
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception e) when (e is OperationCanceledException or HttpRequestException or IOException or JsonException)
        {
            log.LogInformation("Client keys at {Host} unreachable ({Type})", new Uri(uri).Host, e.GetType().Name);
            return null;
        }
    }

    private static bool Verify(IReadOnlyList<JsonElement> keys, string? kid, string alg, byte[] signed, byte[] signature)
    {
        foreach (var jwk in keys)
        {
            if (kid is not null && Kid(jwk) != kid) continue;
            if (Str(jwk, "use") is { } use && use != "sig") continue;
            if (Str(jwk, "alg") is { } keyAlg && keyAlg != alg) continue;
            try
            {
                if (alg is "RS256" or "PS256" && Str(jwk, "kty") == "RSA" && Bytes(Str(jwk, "n")) is { } n && Bytes(Str(jwk, "e")) is { } e
                    && n.Length * 8 >= 2048 && n.Length * 8 <= 8192)
                {
                    using var rsa = RSA.Create(new RSAParameters { Modulus = n, Exponent = e });
                    if (rsa.VerifyData(signed, signature, HashAlgorithmName.SHA256, alg == "PS256" ? RSASignaturePadding.Pss : RSASignaturePadding.Pkcs1)) return true;
                }
                else if (alg == "ES256" && Str(jwk, "kty") == "EC" && Str(jwk, "crv") == "P-256" && Bytes(Str(jwk, "x")) is { Length: 32 } x && Bytes(Str(jwk, "y")) is { Length: 32 } y)
                {
                    using var ec = ECDsa.Create(new ECParameters { Curve = ECCurve.NamedCurves.nistP256, Q = new ECPoint { X = x, Y = y } });
                    if (signature.Length == 64 && ec.VerifyData(signed, signature, HashAlgorithmName.SHA256)) return true;
                }
            }
            catch (CryptographicException)
            {
                // Not a usable key: the next one.
            }
        }

        return false;
    }

    private static string? Kid(JsonElement jwk) => Str(jwk, "kid");

    private static string? Str(JsonElement o, string name) =>
        o.ValueKind == JsonValueKind.Object && o.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    private static DateTimeOffset? Seconds(JsonElement o, string name) =>
        o.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt64(out var s) && s is > 0 and < 253402300799
            ? DateTimeOffset.FromUnixTimeSeconds(s)
            : null;

    private static JsonDocument? Json(string part)
    {
        if (Bytes(part) is not { } bytes) return null;
        try
        {
            var doc = JsonDocument.Parse(bytes, new JsonDocumentOptions { MaxDepth = 8 });
            if (doc.RootElement.ValueKind == JsonValueKind.Object) return doc;
            doc.Dispose();
            return null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static byte[]? Bytes(string? b64url)
    {
        if (b64url is null || b64url.Length == 0 || b64url.Contains('=')) return null;
        var s = b64url.Replace('-', '+').Replace('_', '/');
        s = s.PadRight(s.Length + (4 - s.Length % 4) % 4, '=');
        try
        {
            return Convert.FromBase64String(s);
        }
        catch (FormatException)
        {
            return null;
        }
    }
}
