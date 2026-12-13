// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Paths;
using Kumbu.Server.Api;
using Kumbu.Server.Auth;
using Kumbu.Server.Curl;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Sharing;
using Kumbu.Server.Vaults;
using Kumbu.Server.Wikipedia;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Driver;
using static Kumbu.Server.Tests.Wikipedia.FakeWikipediaWorld;

namespace Kumbu.Server.Tests.Wikipedia;

/// <summary>An article's languages in a shared vault (external notes design §4): the union of its people's languages,
/// at most ten in a fixed order, the main language always kept and moved by a maintainer alone.</summary>
[Collection("app")]
public sealed class VaultLanguagesTests(KumbuAppFactory app)
{
    private const string Vault = "Team";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    private VaultCatalog Catalog => app.PublicApi.Services.GetRequiredService<VaultCatalog>();

    private WikipediaLanguagesSetting Setting => new(app.Database);

    private readonly FakeWikipediaWorld _world = new();
    private readonly FakeTimeProvider _time = new(DateTimeOffset.Parse("2037-03-02T10:00:00Z"));

    /// <summary>A person with her languages, and her own vault (the owner's is <see cref="Vault"/>).</summary>
    private async Task<RestClient> PersonAsync(string[] languages, string vault = "Own")
    {
        var person = await RestClient.NewAsync(app.PublicApi, vault);
        await Setting.SetAsync(person.User.Id, languages, Ct);
        return person;
    }

    /// <summary>The articles as <paramref name="person"/>'s session.</summary>
    private WikipediaArticles ArticlesOf(RestClient person)
    {
        var services = app.PublicApi.Services;
        var options = services.GetRequiredService<IOptions<KumbuOptions>>();
        var caller = RequestCaller.ForSession(person.User, person.UserKey, DateTime.UtcNow, true, Catalog);
        var client = new WikipediaClient(new FakeWikipediaFactory(_world), options, _time, NullLogger<WikipediaClient>.Instance);
        var fetcher = ActivatorUtilities.CreateInstance<Fetcher>(services, caller, new FetchLimits(options, _time));
        return new WikipediaArticles(
            client, new EncryptedNoteStore(Catalog, caller.Credential), Setting, new VaultLanguages(app.Database, Setting), fetcher, services.GetRequiredService<FetchLog>(),
            new FetchLimits(options, _time), caller, _time, new MemoryCache(new MemoryCacheOptions()));
    }

    private async Task<Kumbu.Core.Notes.NoteSource> SourceAsync(RestClient person, string path) =>
        (await new EncryptedNoteStore(Catalog, RequestCaller.ForSession(person.User, person.UserKey, DateTime.UtcNow, true, Catalog).Credential).GetAsync(P(path), Ct))!.Source!;

    /// <summary>One item in each of <paramref name="languages"/>, its text naming the language.</summary>
    private void Item(string item, params string[] languages)
    {
        foreach (var language in languages) _world.Add(language, $"Ding {language}", item, Html($"Text in {language}."));
    }

    [Fact]
    public async Task Union_of_members_on_add()
    {
        Item("Q1", "de", "en", "fr", "it");
        var owner = await PersonAsync(["de", "en"], Vault);
        var member = await PersonAsync(["en", "fr"]);
        await owner.ShareWithAsync(member, Vault, MemberRole.Write);

        var outcome = Assert.Single(await ArticlesOf(member).AddAsync(["Q1"], "/" + Vault, Ct));

        Assert.Null(outcome.Refusal);
        var source = await SourceAsync(owner, outcome.Path!);
        Assert.Equal(["de", "en", "fr"], source.Languages.Keys.Order());
        // The adder's first language the item has, not the owner's.
        Assert.Equal("en", source.Main);
    }

    [Fact]
    public async Task Reader_counts_invitation_does_not()
    {
        Item("Q1", "de", "en", "fr");
        var owner = await PersonAsync(["de"], Vault);
        var reader = await PersonAsync(["en"]);
        var invited = await PersonAsync(["fr"]);
        await owner.ShareWithAsync(reader, Vault, MemberRole.Read);
        var invitation = await owner.ShareWithAsync(invited, Vault, MemberRole.Write);
        await Share.SetStatusAsync(app.Database, invitation, MembershipStatus.Pending);

        var outcome = Assert.Single(await ArticlesOf(owner).AddAsync(["Q1"], "/" + Vault, Ct));

        var source = await SourceAsync(owner, outcome.Path!);
        Assert.Equal(["de", "en"], source.Languages.Keys.Order());
        Assert.Equal("de", source.Main);
    }

    [Fact]
    public async Task Joining_member_language_fetched_at_next_update()
    {
        Item("Q1", "de", "en");
        var owner = await PersonAsync(["de"], Vault);
        var articles = ArticlesOf(owner);
        var path = Assert.Single(await articles.AddAsync(["Q1"], "/" + Vault, Ct)).Path!;
        Assert.Equal(["de"], (await SourceAsync(owner, path)).Languages.Keys);

        await owner.ShareWithAsync(await PersonAsync(["en"]), Vault, MemberRole.Read);
        Assert.Null(Assert.Single(await articles.UpdateAsync(path, null, Ct)).Refusal);

        var source = await SourceAsync(owner, path);
        Assert.Equal(["de", "en"], source.Languages.Keys.Order());
        Assert.Contains("Text in en.", source.Bodies["en"], StringComparison.Ordinal);
        Assert.Equal("de", source.Main);
    }

    [Fact]
    public async Task Leaving_member_language_dropped_main_kept()
    {
        Item("Q1", "de", "en", "fr", "it");
        var owner = await PersonAsync(["de", "en"], Vault);
        var reader = await PersonAsync(["fr", "it"]);
        var membership = await owner.ShareWithAsync(reader, Vault, MemberRole.Read);
        var articles = ArticlesOf(owner);
        var path = Assert.Single(await articles.AddAsync(["Q1"], "/" + Vault, Ct)).Path!;
        Assert.Equal(["de", "en", "fr", "it"], (await SourceAsync(owner, path)).Languages.Keys.Order());
        await articles.SetMainAsync(path, "fr", Ct);

        await Share.SetStatusAsync(app.Database, membership, MembershipStatus.Left);
        _world["de", "Ding de"].Revision = 2000;
        _world.Requests.Clear();
        Assert.Null(Assert.Single(await articles.UpdateAsync(path, null, Ct)).Refusal);

        var source = await SourceAsync(owner, path);
        Assert.Equal(["de", "en", "fr"], source.Languages.Keys.Order());
        Assert.Equal("fr", source.Main);
        // Nothing is asked in the leaver's language that isn't the main one.
        Assert.DoesNotContain(_world.Requests, u => u.Host == "it.wikipedia.org" || u.Query.Contains("itwiki", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Cap_is_ten_in_round_robin_order()
    {
        // Six people with three languages each; Wikipedia lacks the third member's first, which leaves its room to the next.
        string[][] lists = [["de", "en", "fr"], ["it", "es", "nl"], ["pt", "pl", "sv"], ["ja", "fi", "da"], ["cs", "hu", "ro"], ["tr", "el", "no"]];
        Item("Q1", [.. lists.SelectMany(l => l).Where(l => l != "pt")]);
        var owner = await PersonAsync(lists[0], Vault);
        var joined = new DateTime(2036, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        // Joined in reverse of their creation, so the order is the joining date's, not the grant's.
        foreach (var (list, i) in lists.Skip(1).Select((l, i) => (l, i)).Reverse())
        {
            var membership = await owner.ShareWithAsync(await PersonAsync(list), Vault, MemberRole.Read);
            await app.Database.GetCollection<MembershipDocument>(Memberships.CollectionName).UpdateOneAsync(
                m => m.Id == membership, Builders<MembershipDocument>.Update.Set(m => m.AcceptedAt, joined.AddDays(i)), cancellationToken: Ct);
        }

        var path = Assert.Single(await ArticlesOf(owner).AddAsync(["Q1"], "/" + Vault, Ct)).Path!;

        var source = await SourceAsync(owner, path);
        Assert.Equal("de", source.Main);
        Assert.Equal(["de", "it", "ja", "cs", "tr", "en", "es", "pl", "fi", "hu"], source.Languages.Keys);
    }

    [Fact]
    public async Task SetMain_needs_maintain()
    {
        Item("Q1", "de", "en");
        var owner = await PersonAsync(["de", "en"], Vault);
        var writer = await PersonAsync(["en"]);
        var maintainer = await PersonAsync(["en"]);
        await owner.ShareWithAsync(writer, Vault, MemberRole.Write);
        await owner.ShareWithAsync(maintainer, Vault, MemberRole.Maintain);
        var path = Assert.Single(await ArticlesOf(owner).AddAsync(["Q1"], "/" + Vault, Ct)).Path!;

        var refused = await Assert.ThrowsAsync<WikipediaRefusedException>(() => ArticlesOf(writer).SetMainAsync(path, "en", Ct));
        Assert.Equal((WikipediaRefusedException.ReadOnly, "Only maintainers set the main language."), (refused.Code, refused.Message));
        Assert.Equal("de", (await SourceAsync(owner, path)).Main);
        Assert.False((await ArticlesOf(writer).CheckAsync(path, Ct, ask: false)).MayMain);

        Assert.True((await ArticlesOf(maintainer).CheckAsync(path, Ct, ask: false)).MayMain);
        await ArticlesOf(maintainer).SetMainAsync(path, "en", Ct);
        Assert.Equal("en", (await SourceAsync(owner, path)).Main);
    }
}
