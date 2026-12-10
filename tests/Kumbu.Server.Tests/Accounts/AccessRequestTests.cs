// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using System.Text;
using Kumbu.Server.Accounts;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Accounts;

/// <summary>Access requests: one open request per address, answered by an invitation or declined and then gone; and the
/// proof of work that keeps scripts from sending them cheaply.</summary>
[Collection("mongo")]
public sealed class AccessRequestTests(MongoFixture fixture)
{
    private const string Password = "correct horse battery staple";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private readonly IMongoDatabase _db = fixture.NewDatabase();
    private readonly FakeTimeProvider _time = new(new DateTimeOffset(2037, 12, 7, 9, 0, 0, TimeSpan.Zero));

    private IMongoCollection<BsonDocument> RequestDocs => _db.GetCollection<BsonDocument>("access_requests");

    private UserCatalog Users()
    {
        var catalog = new VaultCatalog(_db, Options.Create(new KumbuOptions()), _time, NullLogger<VaultCatalog>.Instance);
        var keys = new ApiKeys(_db, catalog, _time, NullLogger<ApiKeys>.Instance);
        return new(_db, new Argon2Kdf(new Argon2Parameters(MemoryKiB: 1024, Iterations: 1, Parallelism: 1)), keys, new Connections(_db, catalog, _time, NullLogger<Connections>.Instance), _time, NullLogger<UserCatalog>.Instance);
    }

    private Invitations Invitations() => new(_db, new ServerSecret(_db), Users(), _time, NullLogger<Invitations>.Instance);

    private AccessRequests Requests() =>
        new(_db, Invitations(), Options.Create(new KumbuOptions { AccessRequests = { Enabled = true, Days = 30 } }), _time, NullLogger<AccessRequests>.Instance);

    private AccessChallenges Challenges() => new(new ServerSecret(_db), _time);

    private async Task<User> UserAsync(string role = Roles.Admin, string username = "anna")
    {
        var (user, _) = await Users().CreateAsync(username, Password, role, Ct);
        return user;
    }

    [Fact]
    public async Task A_request_is_kept_for_admins_with_name_address_and_message()
    {
        var admin = await UserAsync();

        Assert.True(await Requests().SubmitAsync("  Lea Example ", "lea@example.org", "From the reading group.", Ct));

        var request = Assert.Single((await Requests().ListAsync(admin, Ct)).Requests);
        Assert.Equal("Lea Example", request.Name);
        Assert.Equal("lea@example.org", request.Email);
        Assert.Equal("From the reading group.", request.Message);
        Assert.Equal(_time.GetUtcNow().UtcDateTime.AddDays(30), request.ExpiresAt);
    }

    [Fact]
    public async Task A_second_request_from_the_same_address_is_dropped_whatever_its_case()
    {
        var admin = await UserAsync();
        Assert.True(await Requests().SubmitAsync("Lea", "lea@example.org", null, Ct));

        Assert.False(await Requests().SubmitAsync("Lea again", "Lea@Example.ORG", "Please?", Ct));

        Assert.Equal("Lea", Assert.Single((await Requests().ListAsync(admin, Ct)).Requests).Name);
    }

    [Theory]
    [InlineData("not an address")]
    [InlineData("lea@localhost")]
    [InlineData("Lea <lea@example.org>")]
    [InlineData("lea@example.org, bob@example.org")]
    [InlineData("@example.org")]
    [InlineData("lea@.org")]
    [InlineData("lea@example.org.")]
    [InlineData("")]
    public async Task What_is_not_one_address_is_refused(string email)
    {
        var e = await Assert.ThrowsAsync<ArgumentException>(() => Requests().SubmitAsync("Lea", email, null, Ct));
        Assert.Equal("This is not an e-mail address.", e.Message.Split(" (")[0]);
    }

    [Fact]
    public async Task Names_and_messages_are_bounded_and_free_of_control_characters()
    {
        await Assert.ThrowsAsync<ArgumentException>(() => Requests().SubmitAsync("  ", "lea@example.org", null, Ct));
        await Assert.ThrowsAsync<ArgumentException>(() => Requests().SubmitAsync(new string('x', 101), "lea@example.org", null, Ct));
        await Assert.ThrowsAsync<ArgumentException>(() => Requests().SubmitAsync("Lea\u0007", "lea@example.org", null, Ct));
        await Assert.ThrowsAsync<ArgumentException>(() => Requests().SubmitAsync("Lea", "lea@example.org", new string('x', 501), Ct));
        await Assert.ThrowsAsync<ArgumentException>(() => Requests().SubmitAsync("Lea", "lea@example.org", "a\u001bb", Ct));

        // Line breaks are a message's own.
        Assert.True(await Requests().SubmitAsync("Lea", "lea@example.org", "Line one\r\nLine two", Ct));
        Assert.Equal("Line one\nLine two", (await RequestDocs.Find(FilterDefinition<BsonDocument>.Empty).SingleAsync(Ct))["message"].AsString);
    }

    [Fact]
    public async Task Inviting_makes_a_user_invitation_named_after_the_person_and_deletes_the_request()
    {
        var admin = await UserAsync();
        await Requests().SubmitAsync("Lea Example", "lea@example.org", null, Ct);
        var id = Assert.Single((await Requests().ListAsync(admin, Ct)).Requests).Id;

        var (code, invitation, request) = (await Requests().InviteAsync(admin, id, Ct))!.Value;

        Assert.Equal(Roles.User, invitation.Role);
        Assert.Equal("Lea Example", invitation.Note);
        Assert.Equal("lea@example.org", request.Email);
        Assert.True((await Invitations().PeekAsync(code, Ct))!.Valid);
        Assert.Equal(0, await RequestDocs.CountDocumentsAsync(FilterDefinition<BsonDocument>.Empty, cancellationToken: Ct));
        // Answered once only.
        Assert.Null(await Requests().InviteAsync(admin, id, Ct));
    }

    [Fact]
    public async Task Declining_deletes_the_request_so_the_address_may_ask_again()
    {
        var admin = await UserAsync();
        await Requests().SubmitAsync("Lea", "lea@example.org", null, Ct);
        var id = Assert.Single((await Requests().ListAsync(admin, Ct)).Requests).Id;

        Assert.True(await Requests().DeclineAsync(admin, id, Ct));

        Assert.Equal(0, await RequestDocs.CountDocumentsAsync(FilterDefinition<BsonDocument>.Empty, cancellationToken: Ct));
        Assert.False(await Requests().DeclineAsync(admin, id, Ct));
        Assert.True(await Requests().SubmitAsync("Lea", "lea@example.org", null, Ct));
    }

    [Fact]
    public async Task Only_admins_see_and_answer_requests()
    {
        var user = await UserAsync(Roles.User, "bob");
        await Requests().SubmitAsync("Lea", "lea@example.org", null, Ct);
        var id = (await RequestDocs.Find(FilterDefinition<BsonDocument>.Empty).SingleAsync(Ct))["_id"].AsString;

        await Assert.ThrowsAsync<NotPermittedException>(() => Requests().ListAsync(user, Ct));
        await Assert.ThrowsAsync<NotPermittedException>(() => Requests().InviteAsync(user, id, Ct));
        await Assert.ThrowsAsync<NotPermittedException>(() => Requests().DeclineAsync(user, id, Ct));
        await Assert.ThrowsAsync<NotPermittedException>(() => Requests().DeclineAllAsync(user, Ct));
        Assert.Equal(1, await RequestDocs.CountDocumentsAsync(FilterDefinition<BsonDocument>.Empty, cancellationToken: Ct));
    }

    [Fact]
    public async Task An_unanswered_request_expires_and_has_a_ttl_index()
    {
        var admin = await UserAsync();
        await Requests().SubmitAsync("Lea", "lea@example.org", null, Ct);

        _time.Advance(TimeSpan.FromDays(30));

        Assert.Empty((await Requests().ListAsync(admin, Ct)).Requests);
        var indexes = await (await RequestDocs.Indexes.ListAsync(Ct)).ToListAsync(Ct);
        Assert.Contains(indexes, i => i["key"].AsBsonDocument.Contains("expiresAt") && i.Contains("expireAfterSeconds") && i["expireAfterSeconds"].ToInt32() == 0);
    }

    [Fact]
    public async Task Past_the_bound_of_open_requests_new_ones_are_dropped()
    {
        var now = _time.GetUtcNow().UtcDateTime;
        await RequestDocs.InsertManyAsync(
            Enumerable.Range(0, AccessRequests.MaxOpen).Select(i => new BsonDocument
            {
                { "_id", $"r{i}" }, { "name", "x" }, { "email", $"x{i}@example.org" }, { "emailKey", $"x{i}@example.org" }, { "createdAt", now }, { "expiresAt", now.AddDays(1) },
            }),
            cancellationToken: Ct);

        Assert.False(await Requests().SubmitAsync("Lea", "lea@example.org", null, Ct));
    }

    [Fact]
    public async Task A_full_list_tells_admins_how_many_were_turned_away_and_declining_all_makes_room()
    {
        // L10-05: a full list drops new requests; the admin hears of it and can clear the list in one step.
        var admin = await UserAsync();
        await FillAsync();
        var before = await Requests().ListAsync(admin, Ct);
        Assert.True(before.Full);
        Assert.Equal(0, before.Dropped);

        Assert.False(await Requests().SubmitAsync("Lea", "lea@example.org", null, Ct));
        Assert.False(await Requests().SubmitAsync("Max", "max@example.org", null, Ct));
        var full = await Requests().ListAsync(admin, Ct);
        Assert.True(full.Full);
        Assert.Equal(2, full.Dropped);
        Assert.Equal(AccessRequests.MaxOpen, full.Requests.Count);

        Assert.Equal(AccessRequests.MaxOpen, await Requests().DeclineAllAsync(admin, Ct));
        var empty = await Requests().ListAsync(admin, Ct);
        Assert.Empty(empty.Requests);
        Assert.False(empty.Full);
        Assert.Equal(0, empty.Dropped);

        Assert.True(await Requests().SubmitAsync("Lea", "lea@example.org", null, Ct));
        Assert.Equal("Lea", Assert.Single((await Requests().ListAsync(admin, Ct)).Requests).Name);
    }

    [Fact]
    public async Task The_count_of_turned_away_requests_starts_again_once_one_is_taken()
    {
        var admin = await UserAsync();
        await FillAsync();
        Assert.False(await Requests().SubmitAsync("Lea", "lea@example.org", null, Ct));
        Assert.True(await Requests().DeclineAsync(admin, "r0", Ct));
        Assert.Equal(1, (await Requests().ListAsync(admin, Ct)).Dropped);

        Assert.True(await Requests().SubmitAsync("Lea", "lea@example.org", null, Ct));
        Assert.Equal(0, (await Requests().ListAsync(admin, Ct)).Dropped);
    }

    private async Task FillAsync()
    {
        var now = _time.GetUtcNow().UtcDateTime;
        await RequestDocs.InsertManyAsync(
            Enumerable.Range(0, AccessRequests.MaxOpen).Select(i => new BsonDocument
            {
                { "_id", $"r{i}" }, { "name", "x" }, { "email", $"x{i}@example.org" }, { "emailKey", $"x{i}@example.org" }, { "createdAt", now }, { "expiresAt", now.AddDays(1) },
            }),
            cancellationToken: Ct);
    }

    private static string Solve(string challenge)
    {
        for (var n = 0; ; n++)
        {
            if (AccessChallenges.LeadingZeroBits(SHA256.HashData(Encoding.ASCII.GetBytes($"{challenge}:{n}"))) >= AccessChallenges.Difficulty) return n.ToString();
        }
    }

    [Fact]
    public async Task A_solved_challenge_counts_once_and_not_before_a_person_could_have_typed()
    {
        var challenges = Challenges();
        var challenge = await challenges.IssueAsync(Ct);
        var nonce = Solve(challenge);

        Assert.Equal(ChallengeOutcome.TooSoon, await challenges.CheckAsync(challenge, nonce, Ct));
        _time.Advance(AccessChallenges.MinAge);
        Assert.Equal(ChallengeOutcome.Solved, await challenges.CheckAsync(challenge, nonce, Ct));
        Assert.Equal(ChallengeOutcome.Failed, await challenges.CheckAsync(challenge, nonce, Ct));
    }

    [Fact]
    public async Task A_wrong_answer_a_forged_or_an_expired_challenge_fails()
    {
        var challenges = Challenges();
        var challenge = await challenges.IssueAsync(Ct);
        var nonce = Solve(challenge);
        _time.Advance(AccessChallenges.MinAge);

        var wrong = Enumerable.Range(0, 1000).Select(n => n.ToString()).First(n => n != nonce
            && AccessChallenges.LeadingZeroBits(SHA256.HashData(Encoding.ASCII.GetBytes($"{challenge}:{n}"))) < AccessChallenges.Difficulty);
        Assert.Equal(ChallengeOutcome.Failed, await challenges.CheckAsync(challenge, wrong, Ct));
        Assert.Equal(ChallengeOutcome.Failed, await challenges.CheckAsync("abc.def", "1", Ct));
        Assert.Equal(ChallengeOutcome.Failed, await challenges.CheckAsync(challenge, "-1", Ct));

        var forged = challenge[..^2] + (challenge[^2] == 'A' ? "B" : "A") + challenge[^1];
        Assert.Equal(ChallengeOutcome.Failed, await challenges.CheckAsync(forged, Solve(forged), Ct));

        var late = await challenges.IssueAsync(Ct);
        var lateNonce = Solve(late);
        _time.Advance(AccessChallenges.Lifetime + TimeSpan.FromSeconds(1));
        Assert.Equal(ChallengeOutcome.Failed, await challenges.CheckAsync(late, lateNonce, Ct));
    }

    [Theory]
    [InlineData(new byte[] { 0, 0, 0xff }, 16)]
    [InlineData(new byte[] { 0, 0x01 }, 15)]
    [InlineData(new byte[] { 0x80 }, 0)]
    [InlineData(new byte[] { 0x7f }, 1)]
    [InlineData(new byte[] { 0, 0 }, 16)]
    public void Leading_zero_bits_are_counted_across_bytes(byte[] hash, int bits) =>
        Assert.Equal(bits, AccessChallenges.LeadingZeroBits(hash));
}
