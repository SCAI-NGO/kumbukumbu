// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net.Mail;
using System.Security.Cryptography;
using Microsoft.Extensions.Options;
using MongoDB.Bson.Serialization.Attributes;
using MongoDB.Driver;

namespace Kumbu.Server.Accounts;

/// <summary>An open access request, as admins see it.</summary>
public sealed record AccessRequestInfo(string Id, string Name, string Email, string? Message, DateTime CreatedAt, DateTime ExpiresAt);

/// <summary>The open requests, oldest first; whether the list is full (<see cref="AccessRequests.MaxOpen"/>), and how many
/// requests were turned away since one was last taken (L10-05).</summary>
public sealed record AccessRequestList(IReadOnlyList<AccessRequestInfo> Requests, bool Full, long Dropped);

/// <summary>
/// Access requests (access requests design; ADR 0093): a stranger leaves a name, an e-mail address and an optional message
/// on the sign-in page; an admin answers with an invitation (<see cref="Invitations"/>) or declines. Only open requests are
/// kept, each for <see cref="AccessRequestOptions.Days"/> at most (a TTL index deletes it), and an answered one is
/// deleted at once: nothing of a person stays once they are answered but the invitation's note, which holds their name.
/// One open request per address: a second is dropped as if it had been taken, so the answer never tells whether an
/// address asked before.
/// </summary>
public sealed class AccessRequests(IMongoDatabase db, Invitations invitations, IOptions<KumbuOptions> options, TimeProvider time, ILogger<AccessRequests> log)
{
    public const int MaxNameLength = 100;
    public const int MaxEmailLength = 254;
    public const int MaxMessageLength = 500;

    /// <summary>Open requests kept at most: past it, new ones are dropped, so that requests from many networks can't
    /// bury the admin's list or fill the database. The drops are counted for the admins, who can decline all at once
    /// (L10-05).</summary>
    public const int MaxOpen = 200;

    private const string DropsId = "drops";

    private volatile bool _ready;

    private IMongoCollection<AccessRequestDocument> Docs { get; } = db.GetCollection<AccessRequestDocument>("access_requests");

    /// <summary>One document, <see cref="DropsId"/>: the requests turned away since one was last taken, kept in the
    /// database so that a restart doesn't hide them.</summary>
    private IMongoCollection<AccessRequestDropsDocument> Drops { get; } = db.GetCollection<AccessRequestDropsDocument>("access_request_drops");

    private IMongoCollection<UserDocument> Users { get; } = db.GetCollection<UserDocument>("users");

    private DateTime Now => time.GetUtcNow().UtcDateTime;

    /// <summary>
    /// Takes a request, or drops it when the address has one open already or <see cref="MaxOpen"/> are open; the caller
    /// answers both alike. True if it was taken. <see cref="ArgumentException"/> for a name, address or message that
    /// isn't one.
    /// </summary>
    public async Task<bool> SubmitAsync(string name, string email, string? message, CancellationToken ct)
    {
        var cleanName = CheckName(name);
        var cleanEmail = CheckEmail(email);
        var cleanMessage = CheckMessage(message);
        await EnsureReadyAsync(ct);
        var now = Now;
        if (await Docs.CountDocumentsAsync(d => d.ExpiresAt > now, new CountOptions { Limit = MaxOpen }, ct) >= MaxOpen)
        {
            log.LogWarning("An access request was dropped: {Max} are open already", MaxOpen);
            await Drops.UpdateOneAsync(d => d.Id == DropsId, Builders<AccessRequestDropsDocument>.Update.Inc(d => d.Count, 1), new UpdateOptions { IsUpsert = true }, ct);
            return false;
        }

        var doc = new AccessRequestDocument
        {
            Id = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16)),
            Name = cleanName,
            Email = cleanEmail,
            EmailKey = cleanEmail.ToLowerInvariant(),
            Message = cleanMessage,
            CreatedAt = now,
            ExpiresAt = now.AddDays(options.Value.AccessRequests.Days),
        };
        try
        {
            await Docs.InsertOneAsync(doc, cancellationToken: ct);
        }
        catch (MongoWriteException e) when (e.WriteError.Category == ServerErrorCategory.DuplicateKey)
        {
            return false;
        }

        // No name or address in the log: the request is what an admin reads, the log is what travels.
        log.LogInformation("Access request {RequestId} received", doc.Id);
        await Drops.DeleteOneAsync(d => d.Id == DropsId, CancellationToken.None);
        return true;
    }

    /// <summary>The open requests, oldest first, for admins; with whether the list is full and how many were turned away.</summary>
    public async Task<AccessRequestList> ListAsync(User actor, CancellationToken ct)
    {
        await AdminRules.RequireAdminAsync(Users, actor, ct);
        await EnsureReadyAsync(ct);
        var now = Now;
        var open = (await Docs.Find(d => d.ExpiresAt > now).SortBy(d => d.CreatedAt).ToListAsync(ct)).Select(Info).ToList();
        var drops = await Drops.Find(d => d.Id == DropsId).FirstOrDefaultAsync(ct);
        return new AccessRequestList(open, open.Count >= MaxOpen, drops?.Count ?? 0);
    }

    /// <summary>
    /// Answers a request with an invitation for the role <c>user</c>, its note the person's name, and deletes the request.
    /// Returns the code and the request as it was, for the admin to send the link to its address; null if there is no
    /// such open request. The request is taken first (deleted), so two admins answering at once make one invitation;
    /// should the invitation then fail, the request is put back.
    /// </summary>
    public async Task<(string Code, InvitationInfo Invitation, AccessRequestInfo Request)?> InviteAsync(User actor, string requestId, CancellationToken ct)
    {
        await AdminRules.RequireAdminAsync(Users, actor, ct);
        await EnsureReadyAsync(ct);
        var now = Now;
        if (await Docs.FindOneAndDeleteAsync(d => d.Id == requestId && d.ExpiresAt > now, cancellationToken: ct) is not { } taken) return null;
        try
        {
            var (code, invitation) = await invitations.CreateAsync(actor, Roles.User, taken.Name, null, CancellationToken.None);
            log.LogInformation("{Username} answered access request {RequestId} with invitation {InvitationId}", actor.Username, taken.Id, invitation.Id);
            return (code, invitation, Info(taken));
        }
        catch
        {
            await Docs.InsertOneAsync(taken, cancellationToken: CancellationToken.None);
            throw;
        }
    }

    /// <summary>Declines a request: it is deleted, and the person hears nothing. False if there is no such open request.</summary>
    public async Task<bool> DeclineAsync(User actor, string requestId, CancellationToken ct)
    {
        await AdminRules.RequireAdminAsync(Users, actor, ct);
        await EnsureReadyAsync(ct);
        var result = await Docs.DeleteOneAsync(d => d.Id == requestId, ct);
        if (result.DeletedCount == 0) return false;
        log.LogInformation("{Username} declined access request {RequestId}", actor.Username, requestId);
        return true;
    }

    /// <summary>Declines every open request, for a list filled by requests nobody would answer (L10-05): they are deleted,
    /// the people hear nothing, and the count of turned-away requests starts again. Returns how many were declined.</summary>
    public async Task<long> DeclineAllAsync(User actor, CancellationToken ct)
    {
        await AdminRules.RequireAdminAsync(Users, actor, ct);
        await EnsureReadyAsync(ct);
        var result = await Docs.DeleteManyAsync(FilterDefinition<AccessRequestDocument>.Empty, ct);
        await Drops.DeleteOneAsync(d => d.Id == DropsId, CancellationToken.None);
        log.LogInformation("{Username} declined all {Count} open access requests", actor.Username, result.DeletedCount);
        return result.DeletedCount;
    }

    private static AccessRequestInfo Info(AccessRequestDocument d) => new(d.Id, d.Name, d.Email, d.Message, d.CreatedAt, d.ExpiresAt);

    private static string CheckName(string name)
    {
        var clean = name.Trim();
        if (clean.Length == 0) throw new ArgumentException("Please give your name.", nameof(name));
        if (clean.Length > MaxNameLength) throw new ArgumentException($"A name has at most {MaxNameLength} characters.", nameof(name));
        if (clean.Any(char.IsControl)) throw new ArgumentException("A name can't contain control characters.", nameof(name));
        return clean;
    }

    /// <summary>One address, <c>local@domain</c> with a dot in the domain, no display name, no spaces: what a person types.</summary>
    internal static string CheckEmail(string email)
    {
        var clean = email.Trim();
        const string notOne = "This is not an e-mail address.";
        if (clean.Length is 0 or > MaxEmailLength || clean.Any(c => char.IsControl(c) || char.IsWhiteSpace(c))) throw new ArgumentException(notOne, nameof(email));
        if (!MailAddress.TryCreate(clean, out var parsed) || parsed.Address != clean || parsed.DisplayName != "") throw new ArgumentException(notOne, nameof(email));
        var at = clean.LastIndexOf('@');
        var domain = clean[(at + 1)..];
        if (at < 1 || !domain.Contains('.') || domain.StartsWith('.') || domain.EndsWith('.') || domain.StartsWith('[')) throw new ArgumentException(notOne, nameof(email));
        return clean;
    }

    private static string? CheckMessage(string? message)
    {
        var clean = message?.Trim().ReplaceLineEndings("\n");
        if (string.IsNullOrEmpty(clean)) return null;
        if (clean.Length > MaxMessageLength) throw new ArgumentException($"A message has at most {MaxMessageLength} characters.", nameof(message));
        if (clean.Any(c => char.IsControl(c) && c != '\n')) throw new ArgumentException("A message can't contain control characters.", nameof(message));
        return clean;
    }

    /// <summary>Creates the indexes once per process; lazy, so the server starts before MongoDB is reachable.</summary>
    private async Task EnsureReadyAsync(CancellationToken ct)
    {
        if (_ready) return;
        await Docs.Indexes.CreateManyAsync(
        [
            new CreateIndexModel<AccessRequestDocument>(Builders<AccessRequestDocument>.IndexKeys.Ascending(d => d.EmailKey), new CreateIndexOptions { Unique = true }),
            // MongoDB deletes a request about a minute after it expires; until then the queries above leave it out.
            new CreateIndexModel<AccessRequestDocument>(Builders<AccessRequestDocument>.IndexKeys.Ascending(d => d.ExpiresAt), new CreateIndexOptions { ExpireAfter = TimeSpan.Zero }),
        ],
            cancellationToken: ct);
        _ready = true;
    }
}

/// <summary>An open access request (collection <c>access_requests</c>); deleted once answered or expired.</summary>
[BsonIgnoreExtraElements]
public sealed class AccessRequestDocument
{
    [BsonId]
    public string Id { get; set; } = "";

    [BsonElement("name")]
    public string Name { get; set; } = "";

    /// <summary>As typed, for the admin to write to.</summary>
    [BsonElement("email")]
    public string Email { get; set; } = "";

    /// <summary>The address in lower case, unique: one open request per address.</summary>
    [BsonElement("emailKey")]
    public string EmailKey { get; set; } = "";

    [BsonElement("message"), BsonIgnoreIfNull]
    public string? Message { get; set; }

    [BsonElement("createdAt")]
    public DateTime CreatedAt { get; set; }

    [BsonElement("expiresAt")]
    public DateTime ExpiresAt { get; set; }
}

/// <summary>The requests turned away by a full list since one was last taken (collection <c>access_request_drops</c>).</summary>
[BsonIgnoreExtraElements]
public sealed class AccessRequestDropsDocument
{
    [BsonId]
    public string Id { get; set; } = "";

    [BsonElement("count")]
    public long Count { get; set; }
}
