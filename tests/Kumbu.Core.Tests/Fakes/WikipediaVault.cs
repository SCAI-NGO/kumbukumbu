// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Wikipedia;

namespace Kumbu.Core.Tests.Fakes;

/// <summary>An ordinary vault, Wikipedia, with articles as their source wrote them: Schiller shown in German, stored in
/// English too, and Weimar, which his articles link to; beside them a note of her own.</summary>
internal static class WikipediaVault
{
    private static VaultPath P(string path) => VaultPath.TryParse(path, out var p) ? p : throw new ArgumentException(path);

    private static readonly DateTime At = DateTime.SpecifyKind(new DateTime(2026, 12, 3, 10, 12, 0), DateTimeKind.Utc);

    public static readonly WriterRef Source = WriterRef.ForSource("wikipedia");

    public static readonly NoteSource Schiller = new(
        "wikipedia", "Q22670",
        new Dictionary<string, SourceLanguage> { ["de"] = new("Friedrich Schiller", 251234567, At), ["en"] = new("Friedrich Schiller", 1268123456, At) },
        "de",
        new Dictionary<string, string>
        {
            ["de"] = "---\nGeboren: Marbach\n---\n\nSchiller war ein Dichter in [Weimar](https://de.wikipedia.org/wiki/Weimar).\n",
            ["en"] = "---\nBorn: Marbach am Neckar\n---\n\n# Life\n\nSchiller was a playwright who wrote ballads, a poet in [Weimar](https://en.wikipedia.org/wiki/Weimar).\n",
        });

    public static readonly NoteSource Weimar = new(
        "wikipedia", "Q3955",
        new Dictionary<string, SourceLanguage> { ["de"] = new("Weimar", 1, At), ["en"] = new("Weimar", 2, At) },
        "de",
        new Dictionary<string, string> { ["de"] = "Weimar ist eine Stadt.\n", ["en"] = "Weimar is a town.\n" });

    /// <summary>Where the vault's articles are, as their links are pointed.</summary>
    public static string? PathFor(string language, string title) => title == "Weimar" ? "/Weimar.md" : title == "Friedrich Schiller" ? "/People/Schiller.md" : null;

    public static InMemoryNoteStore Store()
    {
        var store = new InMemoryNoteStore();
        Put(store, "/Wikipedia/People/Schiller.md", Schiller);
        Put(store, "/Wikipedia/Weimar.md", Weimar);
        store.Put(new StoredNote(P("/Wikipedia/People/Mine.md"), "My own thoughts on Schiller.\n", 1, "alice", At, [], Ref: WriterRef.ForOwner(WriterRef.Session, null)));
        store.Put(new StoredNote(P("/Work/a.md"), "Plain.\n", 1, "alice", At, [], Ref: WriterRef.ForOwner(WriterRef.Session, null)));
        store.Infos["Wikipedia"] = new VaultInfo(null, AccessLevel.Owner, false);
        return store;
    }

    private static void Put(InMemoryNoteStore store, string path, NoteSource source)
    {
        var content = ArticleNote.Compose(source, source.Main, PathFor, P(path));
        store.Put(new StoredNote(P(path), content, 1, "Wikipedia", At, [], Ref: Source, Source: source));
    }
}
