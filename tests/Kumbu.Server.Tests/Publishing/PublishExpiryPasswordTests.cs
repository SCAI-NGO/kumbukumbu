// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Api;
using Kumbu.Server.Publishing;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Publishing;

/// <summary>
/// A publication's expiry and reader password (ADR 0128): an expired link reads as a withdrawn one; a locked link asks
/// for its password, checked with Argon2id and limited per publication; the reader cookie carries proof of it, which a
/// new password voids; an update keeps both; the owner moves the expiry and changes the password.
/// </summary>
[Collection("app")]
public sealed class PublishExpiryPasswordTests(KumbuAppFactory app)
{
    private const string Questions = "/api/publications/Work/Routing/Questions.md";
    private const string Expiry = "/api/publication-expiry/Work/Routing/Questions.md";
    private const string Password = "/api/publication-password/Work/Routing/Questions.md";
    private const string Secret = "correct horse battery";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private WebApplicationFactory<Program> Api => app.PublicApi;

    private static string Address() => $"198.27.{Random.Shared.Next(256)}.{Random.Shared.Next(1, 255)}";

    private static async Task<RestClient> AliceAsync(WebApplicationFactory<Program> api)
    {
        var alice = await RestClient.NewAsync(api, vault: "Work");
        await alice.CreateAsync("Routing/Questions.md", "# Questions on routing\n\nShould the chatbot move the user between screens?\n");
        return alice;
    }

    /// <summary>Publishes with <paramref name="expiresAt"/> and <paramref name="readerPassword"/>; returns the code.</summary>
    private static async Task<string> PublishAsync(RestClient alice, DateTime? expiresAt = null, string? readerPassword = null)
    {
        using var published = await alice.SendAsync(HttpMethod.Post, Questions, new { password = RestClient.Password, expiresAt, readerPassword });
        Assert.Equal(HttpStatusCode.Created, published.StatusCode);
        return ShareCode.Parse((await RestClient.JsonAsync(published))["link"]!.GetValue<string>().Split('#')[1])!;
    }

    private async Task ExpireAsync(string code) =>
        await Api.Services.GetRequiredService<VaultCatalog>().Publications.UpdateOneAsync(
            Builders<PublicationDocument>.Filter.Eq(d => d.Lookup, ShareCode.Lookup(code)),
            Builders<PublicationDocument>.Update.Set(d => d.ExpiresAt, DateTime.UtcNow.AddMinutes(-1)),
            cancellationToken: Ct);

    private static async Task<JsonNode> StateAsync(RestClient alice)
    {
        using var response = await alice.GetAsync(Questions);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await RestClient.JsonAsync(response);
    }

    private static async Task AssertTypeAsync(HttpStatusCode status, string type, HttpResponseMessage response)
    {
        Assert.Equal(status, response.StatusCode);
        Assert.Equal(type, (await RestClient.JsonAsync(response))["type"]?.GetValue<string>());
    }

    private static async Task AssertNotFoundAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.Equal(ReaderApi.NotFoundSentence, (await RestClient.JsonAsync(response))["error"]!.GetValue<string>());
    }

    [Fact]
    public async Task An_expired_link_reads_as_a_withdrawn_one_until_the_owner_moves_the_expiry()
    {
        var alice = await AliceAsync(Api);
        var code = await PublishAsync(alice, expiresAt: DateTime.UtcNow.AddDays(1));
        using var reader = new ReaderApiTests.Reader(Api, Address());
        using (var opened = await reader.PostAsync(code)) Assert.Equal(HttpStatusCode.OK, opened.StatusCode);
        Assert.NotNull((await StateAsync(alice))["expiresAt"]);

        await ExpireAsync(code);

        using (var again = await reader.GetAsync()) await AssertNotFoundAsync(again);
        using (var typed = await reader.PostAsync(code)) await AssertNotFoundAsync(typed);

        using (var moved = await alice.SendAsync(HttpMethod.Put, Expiry, new { expiresAt = DateTime.UtcNow.AddDays(7) })) Assert.Equal(HttpStatusCode.NoContent, moved.StatusCode);
        using (var reopened = await reader.PostAsync(code)) Assert.Equal(HttpStatusCode.OK, reopened.StatusCode);

        using (var lifted = await alice.SendAsync(HttpMethod.Put, Expiry, new { expiresAt = (DateTime?)null })) Assert.Equal(HttpStatusCode.NoContent, lifted.StatusCode);
        Assert.Null((await StateAsync(alice))["expiresAt"]);
    }

    [Fact]
    public async Task An_expiry_must_lie_ahead()
    {
        var alice = await AliceAsync(Api);
        using var past = await alice.SendAsync(HttpMethod.Post, Questions, new { password = RestClient.Password, expiresAt = DateTime.UtcNow.AddHours(-1) });
        Assert.Equal(HttpStatusCode.BadRequest, past.StatusCode);
        await PublishAsync(alice);
        using var moved = await alice.SendAsync(HttpMethod.Put, Expiry, new { expiresAt = DateTime.UtcNow.AddMinutes(-5) });
        Assert.Equal(HttpStatusCode.BadRequest, moved.StatusCode);
    }

    [Fact]
    public async Task A_locked_link_asks_for_its_password_and_the_cookie_remembers_it()
    {
        var alice = await AliceAsync(Api);
        var code = await PublishAsync(alice, readerPassword: Secret);
        Assert.True((await StateAsync(alice))["password"]!.GetValue<bool>());
        using var reader = new ReaderApiTests.Reader(Api, Address());

        using (var asked = await reader.PostAsync(code)) await AssertTypeAsync(HttpStatusCode.Forbidden, ReaderApi.PasswordNeededType, asked);
        Assert.Null(reader.ReaderCookie);
        using (var wrong = await reader.PostWithPasswordAsync(code, "not the password")) await AssertTypeAsync(HttpStatusCode.Forbidden, ReaderApi.PasswordWrongType, wrong);
        using (var right = await reader.PostWithPasswordAsync(code, Secret)) Assert.Equal(HttpStatusCode.OK, right.StatusCode);
        Assert.NotNull(reader.ReaderCookie);
        Assert.DoesNotContain(Secret, reader.ReaderCookie!.Value, StringComparison.Ordinal);
        using (var again = await reader.GetAsync()) Assert.Equal(HttpStatusCode.OK, again.StatusCode);

        // The code alone in the cookie, as a reader that forged it would send: the password is asked for again.
        var forged = new ReaderApiTests.Reader(Api, Address());
        forged.Jar.Add(new Uri(new Uri(KumbuAppFactory.PublicUrl), ReaderApi.CookiePath), new System.Net.Cookie(ReaderApi.Cookie, code, ReaderApi.CookiePath));
        using (var bare = await forged.GetAsync()) await AssertTypeAsync(HttpStatusCode.Forbidden, ReaderApi.PasswordNeededType, bare);
        forged.Dispose();
    }

    [Fact]
    public async Task A_new_password_voids_the_old_cookies_and_none_opens_the_link_with_its_code()
    {
        var alice = await AliceAsync(Api);
        var code = await PublishAsync(alice, readerPassword: Secret);
        using var reader = new ReaderApiTests.Reader(Api, Address());
        using (var right = await reader.PostWithPasswordAsync(code, Secret)) Assert.Equal(HttpStatusCode.OK, right.StatusCode);

        using (var changed = await alice.SendAsync(HttpMethod.Put, Password, new { readerPassword = "another long one" })) Assert.Equal(HttpStatusCode.NoContent, changed.StatusCode);
        using (var again = await reader.GetAsync()) await AssertTypeAsync(HttpStatusCode.Forbidden, ReaderApi.PasswordNeededType, again);
        using (var old = await reader.PostWithPasswordAsync(code, Secret)) await AssertTypeAsync(HttpStatusCode.Forbidden, ReaderApi.PasswordWrongType, old);

        using (var removed = await alice.SendAsync(HttpMethod.Put, Password, new { readerPassword = (string?)null })) Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
        Assert.False((await StateAsync(alice))["password"]?.GetValue<bool>() ?? false);
        using var stranger = new ReaderApiTests.Reader(Api, Address());
        using (var open = await stranger.PostAsync(code)) Assert.Equal(HttpStatusCode.OK, open.StatusCode);
    }

    [Fact]
    public async Task A_password_change_takes_the_copys_AI_links_with_it()
    {
        var alice = await AliceAsync(Api);
        var code = await PublishAsync(alice, readerPassword: Secret);
        var catalog = Api.Services.GetRequiredService<VaultCatalog>();
        var copy = await catalog.Publications.Find(Builders<PublicationDocument>.Filter.Eq(d => d.Lookup, ShareCode.Lookup(code))).FirstAsync(Ct);
        // Made by a reader who gave the old password; it must not outlive it.
        await catalog.AiLinks.InsertOneAsync(
            new AiLinkDocument { Vault = copy.Vault, Publication = copy.Id, Lookup = [1, 2, 3], ExpiresAt = DateTime.UtcNow.AddHours(1) },
            cancellationToken: Ct);

        using (var changed = await alice.SendAsync(HttpMethod.Put, Password, new { readerPassword = "another long one" })) Assert.Equal(HttpStatusCode.NoContent, changed.StatusCode);

        Assert.Equal(0, await catalog.AiLinks.CountDocumentsAsync(Builders<AiLinkDocument>.Filter.Eq(d => d.Publication, copy.Id), cancellationToken: Ct));
    }

    [Fact]
    public async Task An_update_keeps_the_password_and_the_expiry()
    {
        var alice = await AliceAsync(Api);
        var code = await PublishAsync(alice, expiresAt: DateTime.UtcNow.AddDays(3), readerPassword: Secret);
        var expires = (await StateAsync(alice))["expiresAt"]!.GetValue<DateTime>();
        var version = (await alice.ReadAsync("Routing/Questions.md"))["version"]!.GetValue<string>();
        using (var written = await alice.SendAsync(HttpMethod.Put, "/api/notes/Work/Routing/Questions.md", new { content = "# Questions on routing\n\nAnswered.\n", version }))
        {
            Assert.Equal(HttpStatusCode.OK, written.StatusCode);
        }

        using (var updated = await alice.SendAsync(HttpMethod.Put, Questions)) Assert.Equal(HttpStatusCode.OK, updated.StatusCode);

        using var reader = new ReaderApiTests.Reader(Api, Address());
        using (var asked = await reader.PostAsync(code)) await AssertTypeAsync(HttpStatusCode.Forbidden, ReaderApi.PasswordNeededType, asked);
        using (var right = await reader.PostWithPasswordAsync(code, Secret))
        {
            Assert.Equal(HttpStatusCode.OK, right.StatusCode);
            Assert.Contains("Answered.", (await RestClient.JsonAsync(right))["markdown"]!.GetValue<string>(), StringComparison.Ordinal);
        }

        Assert.Equal(expires, (await StateAsync(alice))["expiresAt"]!.GetValue<DateTime>());
    }

    [Fact]
    public async Task Wrong_passwords_are_limited_per_publication_whatever_the_address()
    {
        var alice = await AliceAsync(Api);
        var code = await PublishAsync(alice, readerPassword: Secret);
        for (var i = 0; i < AccountLimits.ReaderPasswordsPerPublication; i++)
        {
            using var guesser = new ReaderApiTests.Reader(Api, Address());
            using var wrong = await guesser.PostWithPasswordAsync(code, $"guess number {i}");
            await AssertTypeAsync(HttpStatusCode.Forbidden, ReaderApi.PasswordWrongType, wrong);
        }

        using var reader = new ReaderApiTests.Reader(Api, Address());
        using var held = await reader.PostWithPasswordAsync(code, Secret);
        Assert.Equal(HttpStatusCode.TooManyRequests, held.StatusCode);
    }

    [Theory]
    [InlineData("short")]
    [InlineData("       ")]
    public async Task A_reader_password_has_at_least_eight_characters(string password)
    {
        var alice = await AliceAsync(Api);
        using var refused = await alice.SendAsync(HttpMethod.Post, Questions, new { password = RestClient.Password, readerPassword = password });
        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
    }

    [Fact]
    public async Task Sh_publishes_with_an_expiry_lists_it_and_moves_it()
    {
        var alice = await AliceAsync(Api);
        var key = await alice.KeyAsync("Claude", KeyRight.Write, mayPublish: true);
        const string note = "/Work/Routing/Questions.md";

        var added = await alice.ShAsync($"publish add {note} --expires 30d", key);
        Assert.False(added.IsError, added.Text);
        Assert.Matches(@"(?m)^the link stops working on \d{4}-\d\d-\d\d \d\d:\d\d UTC$", added.Text);

        var listed = await alice.ShAsync("publish ls /Work", key);
        Assert.Matches(@"expires: \d{4}-\d\d-\d\d \d\d:\d\d UTC", listed.Text);

        var never = await alice.ShAsync($"publish expires {note} never", key);
        Assert.False(never.IsError, never.Text);
        Assert.DoesNotContain("expires:", (await alice.ShAsync("publish ls /Work", key)).Text, StringComparison.Ordinal);

        var moved = await alice.ShAsync($"publish expires {note} 2w", key);
        Assert.False(moved.IsError, moved.Text);
        Assert.Contains("expires:", (await alice.ShAsync("publish ls /Work", key)).Text, StringComparison.Ordinal);

        var past = await alice.ShAsync($"publish expires {note} 2020-01-01", key);
        Assert.True(past.IsError);
        Assert.Contains("must lie ahead", past.Text, StringComparison.Ordinal);

        var bad = await alice.ShAsync($"publish add {note} --expires soon", key);
        Assert.True(bad.IsError);
    }
}
