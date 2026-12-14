// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Callouts;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sections;
using Kumbu.Core.Sh;
using Kumbu.Server.Auth;
using Kumbu.Server.Sharing;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Http.HttpResults;

namespace Kumbu.Server.Api;

/// <summary>A callout, its <c>line</c> 1-based as <c>sh callouts</c> prints it; <c>writer</c> the name of the user who last
/// wrote its note in a shared vault when that isn't the caller, else null; <c>heading</c> the heading it stands under, if
/// any: a discovery's hypothesis (UX package spec §11.12); <c>mentionsYou</c> whether a comment's title or body mentions the
/// caller by one of her own names in that vault (teamwork design §1.3), false for every other type.</summary>
public sealed record CalloutView(string Path, int Line, string Type, string Fold, string Title, string? Writer, string? Heading, bool MentionsYou);

/// <summary>The callouts asked for, by note (most recently written first) and line; <c>near</c> the lines that lack their
/// '>'; <c>types</c> how many callouts of each type there are, whatever was asked; <c>more</c> how many were left out.</summary>
public sealed record CalloutsView(IReadOnlyList<CalloutView> Callouts, IReadOnlyList<CalloutView> Near, IReadOnlyDictionary<string, int> Types, int More);

/// <summary>A person the caller may mention in a vault: her <c>name</c> as the caller is shown it, and the <c>handle</c> a
/// chip inserts after '@'.</summary>
public sealed record MentionableView(string Name, string Handle);

/// <summary>The Callouts window (callouts and tour design §2a), on the engine of <c>sh callouts</c>: one scan of every vault
/// the session shows answers both the pills and the list.</summary>
public static class CalloutsApi
{
    public const int MaxRows = 500;

    public const string Comment = "comment";

    public static void MapCalloutsApi(this IEndpointRouteBuilder app)
    {
        // Sessions only: they name the writers, as Recent does, and the people of a vault.
        var api = app.MapGroup("/api").AddEndpointFilter(ApiErrors.Filter);
        api.MapGet("/callouts", CalloutsAsync).WithMetadata(SessionOnlyMetadata.Instance).Errors(400, 401, 403, 503);
        api.MapGet("/vaults/{vault}/mentions", MentionsAsync).WithMetadata(SessionOnlyMetadata.Instance).Errors(401, 403, 404, 503);
    }

    /// <summary>
    /// <c>type</c>: the types to list, repeated, in any case (none: every type). <c>state</c>: <c>open</c> (the default),
    /// <c>answered</c> or <c>all</c>, for questions only; a fold is just a fold for the other types. The archive is left out.
    /// </summary>
    private static async Task<Ok<CalloutsView>> CalloutsAsync(
        string[]? type, string? state, INoteStore store, WriterLabels labels, RequestCaller caller, Memberships memberships, CancellationToken ct)
    {
        if (state is not (null or "open" or "answered" or "all")) throw ApiErrors.BadRequest("state is open, answered or all.");
        var types = new HashSet<string>((type ?? []).Select(t => t.ToLowerInvariant()), StringComparer.Ordinal);

        // The names the caller has in a vault, by which a comment there mentions her: never anyone else's.
        var names = new Dictionary<string, IReadOnlyList<string>>(StringComparer.Ordinal);
        async Task<IReadOnlyList<string>> OwnNamesAsync(string vault)
        {
            if (!names.TryGetValue(vault, out var own)) names[vault] = own = await NamesOfCallerAsync(caller, memberships, vault, ct);
            return own;
        }

        var counts = new SortedDictionary<string, int>(StringComparer.Ordinal);
        var found = new List<(StoredNote Note, Callout Callout, string? Heading, bool MentionsYou)>();
        var near = new List<(StoredNote Note, Callout Callout, string? Heading, bool MentionsYou)>();
        foreach (var vault in await store.ListVaultsAsync(ct))
        {
            // Every note of a drive would be read live from its server (the WebDAV drives design §6.4).
            if (await store.VaultInfoAsync(vault, ct) is { Drive: true }) continue;
            foreach (var path in await store.ListNotesUnderAsync(VaultPath.Root.Child(vault), ct))
            {
                if (ArchiveFolder.Contains(path)) continue;
                // One gone in between is left out.
                if (await store.GetAsync(path, ct) is not { } note) continue;
                var lines = Lines.Split(note.Content);
                var (callouts, nearly) = CalloutReader.Read(lines);
                var headings = callouts.Count > 0 ? Outline.Parse(lines) : [];
                string? Under(Callout c) => headings.LastOrDefault(h => h.Line < c.Line)?.Text;
                foreach (var c in callouts)
                {
                    counts[c.Type] = counts.GetValueOrDefault(c.Type) + 1;
                    if (!Keeps(c, types, state)) continue;
                    var mentionsYou = c.Type == Comment && Mentions.Names([c.Title, .. CalloutReader.Body(lines, c)], await OwnNamesAsync(vault));
                    found.Add((note, c, Under(c), mentionsYou));
                }

                near.AddRange(nearly.Where(c => types.Count == 0 || types.Contains(c.Type)).Select(c => (note, c, (string?)null, false)));
            }
        }

        var shared = new Dictionary<string, bool>(StringComparer.Ordinal);
        async Task<CalloutView> ViewAsync((StoredNote Note, Callout Callout, string? Heading, bool MentionsYou) row)
        {
            var (note, c, heading, mentionsYou) = row;
            var vault = note.Path.Segments[0];
            if (!shared.TryGetValue(vault, out var isShared)) shared[vault] = isShared = (await store.VaultInfoAsync(vault, ct))?.Shared == true;
            var writer = isShared && !await labels.IsOwnAsync(vault, note.Ref, ct)
                ? (await labels.RenderAsync(vault, Writers.Identity(note.LastWriter), note.Ref, ct)).Display
                : null;
            return new CalloutView(note.Path.Value, c.Line + 1, c.Type, c.Fold, c.Title, writer, heading, mentionsYou);
        }

        var ordered = found.OrderByDescending(r => r.Note.LastWriteAt).ThenBy(r => r.Note.Path.Value, TextOrder.Default).ThenBy(r => r.Callout.Line).ToList();
        var views = new List<CalloutView>();
        foreach (var row in ordered.Take(MaxRows)) views.Add(await ViewAsync(row));
        var nearViews = new List<CalloutView>();
        foreach (var row in near.OrderBy(r => r.Note.Path.Value, TextOrder.Default).ThenBy(r => r.Callout.Line).Take(MaxRows)) nearViews.Add(await ViewAsync(row));
        return TypedResults.Ok(new CalloutsView(views, nearViews, counts, Math.Max(0, ordered.Count - MaxRows)));
    }

    private static bool Keeps(Callout c, HashSet<string> types, string? state) =>
        (types.Count == 0 || types.Contains(c.Type)) && (c.Type != "question" || state switch
        {
            "all" => true,
            "answered" => c.Answered,
            _ => !c.Answered,
        });

    /// <summary>
    /// The names <paramref name="caller"/> has in <paramref name="vault"/> (teamwork design §1.3): the owner her username and
    /// display name, a member her username and the owner's label for her. The dev token has none.
    /// </summary>
    private static async Task<IReadOnlyList<string>> NamesOfCallerAsync(RequestCaller caller, Memberships memberships, string vault, CancellationToken ct)
    {
        if (caller.User is not { } user) return [];
        var access = (caller.Credential as IRightsCredential)?.Access(vault);
        if (access?.Membership is not { } membership) return [user.Username, user.Display];
        var own = (await memberships.NamesAsync(access.Vault, membership.Id, ct)).FirstOrDefault();
        return own is null ? [user.Username] : [user.Username, own.Label];
    }

    /// <summary>
    /// Whom the caller may offer as a chip in <paramref name="vault"/>'s comment dialog, as collab design §8.2 already shows
    /// them to her: the owner her active members by her labels for them, a member the owner by display name (her username
    /// the handle, as the invitation's peek showed it). Never another member, never the caller herself; nobody in a vault
    /// that isn't shared.
    /// </summary>
    private static async Task<Ok<IReadOnlyList<MentionableView>>> MentionsAsync(string vault, EncryptedNoteStore store, Memberships memberships, CancellationToken ct)
    {
        var access = (await store.UnlockedVaultsAsync(ct)).FirstOrDefault(a => a.Name == vault) ?? throw ApiErrors.NotFound($"You have no vault named '{vault}'.");
        if (access.Membership is { } membership)
        {
            return TypedResults.Ok<IReadOnlyList<MentionableView>>(await memberships.UserNamesAsync(membership.Owner, ct) is { } owner
                ? [new MentionableView(WriterLabels.Sanitise(owner.Display), owner.Username)]
                : []);
        }

        var labels = (await memberships.NamesAsync(access.Vault, null, ct)).Where(m => m.Status == MembershipStatus.Active).Select(m => WriterLabels.Sanitise(m.Label));
        return TypedResults.Ok<IReadOnlyList<MentionableView>>(
            [.. labels.Order(TextOrder.Default).Select(label => new MentionableView(label, string.Concat(label.Where(c => !char.IsWhiteSpace(c)))))]);
    }
}
