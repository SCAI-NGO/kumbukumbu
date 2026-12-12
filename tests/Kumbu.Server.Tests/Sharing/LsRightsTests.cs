// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Kumbu.Server.Accounts;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Api;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Sharing;

/// <summary><c>ls -l</c> shows each caller her own rights as a POSIX mode, with the vault's owner and group (ADR 0166):
/// the owner and a member, each in the console and through a read key.</summary>
[Collection("app")]
public sealed class LsRightsTests(KumbuAppFactory app)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private WebApplicationFactory<Program> Api => app.PublicApi;

    /// <summary>A time column: when a test writes is the real clock's.</summary>
    private const string T = @"\d{4}-\d\d-\d\d \d\d:\d\d UTC";

    private async Task<RestClient> UserAsync(string vault, string display)
    {
        var user = await RestClient.NewAsync(Api, vault: vault);
        await app.Database.GetCollection<UserDocument>("users").UpdateOneAsync(
            u => u.Id == user.User.Id, Builders<UserDocument>.Update.Set(u => u.Display, display), cancellationToken: Ct);
        return user;
    }

    /// <summary>Alice shares "Gartenarbeit" (plan.md, kohl.md) with Bob as "garten", to write; Bob owns "Work", shared with nobody.</summary>
    private async Task<(RestClient Alice, RestClient Bob, string VaultId)> SharedAsync()
    {
        var alice = await UserAsync("Gartenarbeit", "Alice");
        await alice.CreateAsync("plan.md", "Beete planen\n");
        await alice.CreateAsync("kohl.md", "Kohl\n");
        var bob = await UserAsync("Work", "Bob");
        await alice.ShareWithAsync(bob, "garten", MemberRole.Write);
        return (alice, bob, await alice.VaultIdAsync());
    }

    private async Task<string> KeyAsync(RestClient user, KeyRight right, string vaultId) =>
        (await Api.Services.GetRequiredService<ApiKeys>().CreateAsync(
            user.User, user.UserKey, DateTime.UtcNow, "Claude " + right, new Dictionary<string, KeyRight> { [vaultId] = right }, Ct)).Key;

    /// <summary>What the web app's console prints for <paramref name="command"/>, as the signed-in session.</summary>
    private static async Task<string> ConsoleAsync(RestClient user, string command)
    {
        using var response = await user.SendAsync(HttpMethod.Post, "/api/console", new { call = "sh", command });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var view = await RestClient.JsonAsync(response);
        return string.Concat(view["parts"]!.AsArray().Where(p => p!["type"]!.GetValue<string>() == "text").Select(p => p!["text"]!.GetValue<string>()));
    }

    private static async Task<JsonNode> PutAsync(RestClient user, string path, object body)
    {
        using var response = await user.SendAsync(HttpMethod.Put, path, body);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await RestClient.JsonAsync(response);
    }

    /// <summary>The one line of <paramref name="listing"/> ending in <paramref name="name"/>, matched against
    /// <paramref name="pattern"/> (columns may be padded beside other lines).</summary>
    private static void Line(string listing, string name, string pattern)
    {
        var line = Assert.Single(listing.Split('\n'), l => l.EndsWith(name, StringComparison.Ordinal) || l.Contains(name + "  (", StringComparison.Ordinal));
        Assert.Matches(new Regex("^" + pattern + "$"), line);
    }

    [Fact]
    public async Task The_owner_and_a_member_each_read_their_own_rights_in_the_console_and_through_a_read_key()
    {
        var (alice, bob, vaultId) = await SharedAsync();
        var alicesKey = await KeyAsync(alice, KeyRight.Read, vaultId);
        var bobsKey = await KeyAsync(bob, KeyRight.Read, vaultId);

        // Alice owns it: rwx; Bob, its only member, writes: rwx in the group.
        Line(await ConsoleAsync(alice, "ls -l /"), "Gartenarbeit/", $@"drwxrwx---\s+""Alice""\s+""Alice""\s+18 B  {T}  Gartenarbeit/");
        Assert.Matches(new Regex($"^-rw-rw---- \"Alice\"  \"Alice\"  13 B  {T}  plan.md$"), (await ConsoleAsync(alice, "ls -l /Gartenarbeit")).Split('\n')[1]);
        // Her read key reads its own rights in the owner triplet.
        Assert.Matches(new Regex($"^dr-xrwx--- \"Alice\"  \"Alice\"  18 B  {T}  Gartenarbeit/  \\(key: read\\)$"), (await alice.ShAsync("ls -l /", alicesKey)).Text);

        // Bob: Alice's rights in the owner triplet, his own in the group's; his own vault shared with nobody.
        var bobs = await ConsoleAsync(bob, "ls -l /");
        Line(bobs, "garten/", $@"drwxrwx---\s+""Alice""\s+""Alice""\s+18 B  {T}  garten/  \(shared by ""Alice"", write\)");
        Line(bobs, "Work/", @"drwx------\s+""Bob""\s+""Bob""\s+0 B\s+Work/");
        // His read key: read in the group triplet, his role and the key's right in words.
        Assert.Matches(
            new Regex($"^drwxr-x--- \"Alice\"  \"Alice\"  18 B  {T}  garten/  \\(shared by \"Alice\", write; key: read\\)$"),
            (await bob.ShAsync("ls -l /", bobsKey)).Text);
        Assert.Matches(new Regex($"^-rw-r----- \"Alice\"  \"Alice\"  13 B  {T}  /garten/plan.md$"), (await bob.ShAsync("ls -l /garten/plan.md", bobsKey)).Text);

        // Plain ls stays as it was.
        Assert.Equal("garten/ (shared by \"Alice\", read)", (await bob.ShAsync("ls /", bobsKey)).Text);
    }

    [Fact]
    public async Task The_owners_mark_binds_both_and_a_members_own_mark_binds_her_alone()
    {
        var (alice, bob, vaultId) = await SharedAsync();
        await PutAsync(alice, "/api/protection", new { path = "/Gartenarbeit/plan.md", readOnly = true });
        await PutAsync(bob, "/api/protection", new { path = "/garten/kohl.md", readOnly = true });
        var bobsKey = await KeyAsync(bob, KeyRight.Write, vaultId);

        var hers = await ConsoleAsync(alice, "ls -l /Gartenarbeit");
        Line(hers, "plan.md", $@"-r--r-----\+ ""Alice""  ""Alice""  13 B  {T}  plan.md  \(read-only by you\)");
        // Bob's own mark is his: Alice doesn't see it, and it takes nothing from her.
        Line(hers, "kohl.md", $@"-rw-rw----\s+""Alice""  ""Alice""\s+5 B  {T}  kohl.md");

        var his = await ConsoleAsync(bob, "ls -l /garten");
        Line(his, "plan.md", $@"-r--r-----\+ ""Alice""  ""Alice""  13 B  {T}  plan.md  \(read-only\)");
        Line(his, "kohl.md", $@"-rw-r-----\+ ""Alice""  ""Alice""\s+5 B  {T}  kohl.md  \(read-only by you\)");
        Line((await bob.ShAsync("ls -l /garten", bobsKey)).Text, "kohl.md", $@"-rw-r-----\+ ""Alice""  ""Alice""\s+5 B  {T}  kohl.md  \(read-only by the user\)");
    }

    [Fact]
    public async Task A_members_own_not_for_AI_mark_on_a_vault_shows_in_her_console_and_not_to_her_key()
    {
        var (_, bob, vaultId) = await SharedAsync();
        await PutAsync(bob, "/api/vaults/garten/not-for-ai", new { notForAi = true });
        var bobsKey = await KeyAsync(bob, KeyRight.Write, vaultId);

        Line(await ConsoleAsync(bob, "ls -l /"), "garten/", $@"drwxrwx---\+\s+""Alice""\s+""Alice""\s+18 B  {T}  garten/  \(shared by ""Alice"", write; not for AI by you\)");
        // Sealed under his user key, which the key lacks: no mark. His agent's changes wait for his approval (ADR 0171), so
        // its group triplet has no w.
        Assert.Matches(
            new Regex($"^drwxr-x--- \"Alice\"  \"Alice\"  18 B  {T}  garten/  \\(shared by \"Alice\", write; changes wait for approval\\)$"),
            (await bob.ShAsync("ls -l /", bobsKey)).Text);
    }

    [Fact]
    public async Task An_invitation_not_yet_taken_gives_the_group_nothing()
    {
        var dora = await UserAsync("Solo", "Dora");
        await dora.CreateAsync("x.md", "X");
        var eve = await UserAsync("Own", "Eve");
        var membership = await dora.ShareWithAsync(eve, "solo", MemberRole.Maintain);
        await Share.SetStatusAsync(app.Database, membership, MembershipStatus.Pending);

        Assert.Matches(new Regex($"^-rw------- \"Dora\"  \"Dora\"  1 B  {T}  /Solo/x.md$"), await ConsoleAsync(dora, "ls -l /Solo/x.md"));
    }
}
