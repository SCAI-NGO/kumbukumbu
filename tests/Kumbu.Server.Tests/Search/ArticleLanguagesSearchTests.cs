// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Search;
using Kumbu.Server.Search;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.DependencyInjection;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Search;

/// <summary>A Wikipedia article is found by meaning in every language it stores (mount vaults design §5.5): its shown
/// text as any note's, each other language's chunks embedded beside them, a hit naming its language.</summary>
[Collection("app")]
public sealed class ArticleLanguagesSearchTests(KumbuAppFactory app)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    private static readonly WriterRef Source = WriterRef.ForSource("wikipedia");

    private static NoteSource Schiller() => new(
        "wikipedia", "Q22670",
        new Dictionary<string, SourceLanguage>
        {
            ["de"] = new("Friedrich Schiller", 251234567, DateTime.SpecifyKind(new DateTime(2026, 12, 3, 10, 12, 0), DateTimeKind.Utc)),
            ["en"] = new("Friedrich Schiller", 1268123456, DateTime.SpecifyKind(new DateTime(2026, 12, 1, 8, 0, 0), DateTimeKind.Utc)),
        },
        "de",
        new Dictionary<string, string>
        {
            ["de"] = "---\nGeboren: Marbach\n---\n\nFriedrich Schiller war ein Dichter und Dramatiker.\n",
            ["en"] = "---\nBorn: Marbach\n---\n\n# Works\n\nPlaywright ballads tragedies Wallenstein Tell.\n",
        });

    [Fact]
    public async Task An_article_is_found_in_its_other_stored_language_and_the_hit_names_it()
    {
        var user = await RestClient.NewAsync(app.PublicApi, "Arbeit");
        using var created = await user.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Wikipedia" });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var services = app.PublicApi.Services;
        var catalog = services.GetRequiredService<VaultCatalog>();
        var store = new EncryptedNoteStore(catalog, new UserCredential(user.User.Id, user.UserKey), services.GetRequiredService<SearchIndex>());
        var source = Schiller();
        var content = Kumbu.Core.Wikipedia.ArticleNote.Compose(source, "de", (_, _) => null, P("/Wikipedia/Schiller.md"));
        Assert.True(await store.TryCreateAsync(new StoredNote(P("/Wikipedia/Schiller.md"), content, 1, "Wikipedia", DateTime.UtcNow, [], Ref: Source, Source: source), Ct));
        await app.IndexedAsync();

        var result = await store.SearchAsync(P("/Wikipedia"), "playwright ballads tragedies Wallenstein", 10, Ct);

        Assert.Equal(SemanticState.Ready, result.State);
        var best = result.Hits.MaxBy(h => h.Score)!;
        Assert.Equal((P("/Wikipedia/Schiller.md"), "en"), (best.Path, best.Lang));
        var english = Kumbu.Core.Wikipedia.ArticleNote.Searchable(source, "en")!;
        var works = Chunker.Split(new Note(best.Path, english), services.GetRequiredService<SearchIndex>().Bound).Single(c => c.Text.Contains("Wallenstein"));
        Assert.Equal(works.StartLine, best.StartLine);
        Assert.Contains(result.Hits, h => h.Lang is null);

        // Kept with their language across a restart; similar and the graph compare the shown text only.
        var vault = (await catalog.OpenForUserAsync(user.User.Id, user.UserKey, Ct)).Single(v => v.Name == "Wikipedia");
        var sealedDoc = await catalog.Embeddings.Find(Builders<SealedDocument>.Filter.Eq(d => d.Vault, vault.Id)).SingleAsync(Ct);
        var (_, embeddings) = vault.Vault.OpenEmbeddings(sealedDoc);
        Assert.Contains(embeddings.Chunks, c => c.Lang == "en");
        Assert.Contains(embeddings.Chunks, c => c.Lang is null);
        var vectors = await store.VectorsAsync(P("/Wikipedia"), Ct);
        Assert.Equal(embeddings.Chunks.Count(c => c.Lang is null), vectors.Chunks.Count);
    }

    /// <summary>Wikipedia has a new revision in the other language only: the note's shown text, and with it its version,
    /// stays as it was, and the article is embedded again all the same, its old text there no longer found.</summary>
    [Fact]
    public async Task A_change_in_the_other_language_alone_is_embedded_again()
    {
        var user = await RestClient.NewAsync(app.PublicApi, "Arbeit");
        var services = app.PublicApi.Services;
        var catalog = services.GetRequiredService<VaultCatalog>();
        var store = new EncryptedNoteStore(catalog, new UserCredential(user.User.Id, user.UserKey), services.GetRequiredService<SearchIndex>());
        var path = P("/Arbeit/Schiller.md");
        var source = Schiller();
        var content = Kumbu.Core.Wikipedia.ArticleNote.Compose(source, "de", (_, _) => null, path);
        Assert.True(await store.TryCreateAsync(new StoredNote(path, content, 1, "Wikipedia", DateTime.UtcNow, [], Ref: Source, Source: source), Ct));
        await app.IndexedAsync();
        var before = (await store.GetAsync(path, Ct))!;

        var updated = source with
        {
            Languages = new Dictionary<string, SourceLanguage>(source.Languages) { ["en"] = source.Languages["en"] with { Revision = 1268999999 } },
            Bodies = new Dictionary<string, string>(source.Bodies) { ["en"] = "# Works\n\nHistorian lectures Jena professorship.\n" },
        };
        var next = NoteWriter.Next(before, content, "Wikipedia", Source, DateTime.UtcNow) with { Source = updated };
        Assert.Empty(await store.TryCommitAsync(new NoteBatch { Replaces = { (before, next) } }, "Wikipedia", Source, DateTime.UtcNow, Ct));
        Assert.Equal(before.Version, (await store.GetAsync(path, Ct))!.Version);
        await app.IndexedAsync();

        var vault = (await catalog.OpenForUserAsync(user.User.Id, user.UserKey, Ct)).Single(v => v.Name == "Arbeit").Vault;
        var english = Chunker.Split(new Note(path, Kumbu.Core.Wikipedia.ArticleNote.Searchable(updated, "en")!), services.GetRequiredService<SearchIndex>().Bound);
        Assert.Equal(
            english.Select(c => SearchIndex.Hash(c.EmbeddingText)),
            vault.Embeddings.Single(e => e.Key.Value.EndsWith("/Schiller.md", StringComparison.Ordinal)).Value.Chunks.Where(c => c.Lang == "en").Select(c => c.Hash));
        Assert.Equal(0, (await store.SearchAsync(P("/Arbeit"), "professorship", 10, Ct)).Pending);
    }
}
