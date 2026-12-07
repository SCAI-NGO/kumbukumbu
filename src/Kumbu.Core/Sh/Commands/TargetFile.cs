// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Skills;

namespace Kumbu.Core.Sh.Commands;

/// <summary>
/// The file a command writes data into that the model must not see (<c>curl -o</c>, <c>filter run -o</c>; named sources
/// spec §5): checked before anything is fetched or run, never a note and never in a skill's folder, written with upload
/// semantics, and a refusal that never quotes the data.
/// </summary>
/// <param name="what">What is written, in the words of a refusal: "fetched content", "the filter's output".</param>
internal sealed class TargetFile(INoteStore notes, AttachmentWriter? files, string command, string what)
{
    /// <summary>The target checked: an absolute path, never a note or in a skill's folder, where the caller may write.</summary>
    public async Task<(VaultPath? Target, ShellResult? Refusal)> CheckAsync(string text, CancellationToken ct)
    {
        if (files is null) return (null, Invalid($"{command}: this server keeps no files besides notes; leave out -o to print it"));
        if (!CommandArgs.TryParsePath(command, text, out var path, out var pathError)) return (null, pathError! with { Kind = ShellErrorKind.Invalid });

        // Data must not become a note or a skill an agent then follows; an upload makes a note of .markdown too.
        if (path.Name.EndsWith(".md", StringComparison.OrdinalIgnoreCase) || path.Name.EndsWith(".markdown", StringComparison.OrdinalIgnoreCase))
        {
            return (null, Invalid($"{command}: {path.Value}: a target is never a note (.md, .markdown), so that {what} never becomes one; name a file, such as .csv or .json"));
        }

        if (SkillPaths.IsInSkillFolder(path, await notes.SkillsVaultAsync(ct)))
        {
            return (null, Invalid($"{command}: {path.Value}: a target is never in a skill's folder, so that {what} never becomes part of a skill"));
        }

        // The writer's checks of a name, asked here so that its words, which could quote nothing fetched, come before the fetch.
        if (path.Segments.Count < 2) return (null, Invalid($"{command}: {path.Value}: a target is a file inside a vault, e.g. /Work/Data/rates.json"));
        if (await StoreAttachments.GetAsync(notes, path, ct) is null && NoteNames.NameProblem(path) is { } nameProblem)
        {
            return (null, Invalid($"{command}: {path.Value}: {nameProblem}"));
        }

        if (files.Caller.Refuse(command, path) is { } refused) return (null, refused with { Kind = ShellErrorKind.Refused });
        return (path, null);
    }

    /// <summary>Writes the bytes as an upload does, over the target's current version; another write that gets there
    /// between reading the version and writing is retried once, then reported. The answer is one line:
    /// "<c>created|wrote|unchanged path  {describe(size)}  version v</c>".</summary>
    public async Task<ShellResult> WriteAsync(VaultPath target, ReadOnlyMemory<byte> bytes, (int W, int H)? dimensions, Func<long, string> describe, CancellationToken ct)
    {
        for (var attempt = 0; ; attempt++)
        {
            var current = await StoreAttachments.GetAsync(notes, target, ct);
            WriteResult written;
            try
            {
                written = await files!.WriteAsync(target.Value, bytes, dimensions, current?.Version, ct);
            }
            catch (QuotaExceededException e)
            {
                return ShellResult.Error(e.Owner ? e.Message + " See `df`." : e.Message) with { Kind = ShellErrorKind.Refused, Code = e.Owner ? Refusals.Quota : null };
            }

            if (written.Result is { IsError: true, Kind: ShellErrorKind.Conflict } && attempt == 0) continue;

            if (written.Result.IsError) return await WriteErrorAsync(target, bytes.Length, written.Result, ct);

            var stored = written.Attachment!;
            var verb = current is null ? "created" : current.Revision == stored.Revision ? "unchanged" : "wrote";
            return ShellResult.Ok($"{verb} {target.Value}  {describe(stored.Current.Size)}  version {stored.Version}")
                with { Version = written.Result.Version };
        }
    }

    /// <summary>
    /// The writer's refusal of the data, in words that never quote it: a format's problem can (an SVG's root element,
    /// its namespace, an XML parser's message), and nothing of the data may reach the model when it has a target (spec §5).
    /// A refusal of the caller's right, a path that isn't there and a conflict speak of the path and its versions only,
    /// so they keep the writer's words; every other is ours, from the target's name, its format and the size.
    /// </summary>
    private async Task<ShellResult> WriteErrorAsync(VaultPath target, int length, ShellResult error, CancellationToken ct)
    {
        if (error.Kind is ShellErrorKind.Refused or ShellErrorKind.NotFound or ShellErrorKind.Conflict)
        {
            // The writer speaks as upload.
            var message = error.Output.StartsWith(AttachmentWriter.Upload + ": ", StringComparison.Ordinal) ? error.Output[(AttachmentWriter.Upload.Length + 2)..] : error.Output;
            return error with { Output = $"{command}: " + message };
        }

        var format = AttachmentFormat.ForPath(target, await notes.SkillsVaultAsync(ct));
        var sentence = length > AttachmentFormat.MaxBytes
            ? $"{command}: {target.Name} would be larger than 15 MB, the limit for a file; nothing was written"
            : format is not null && AttachmentFormat.All.Contains(format)
                ? $"{command}: {target.Name} isn't {format.Description} (the {what} doesn't match its name); nothing was written"
                : $"{command}: {target.Value}: the {what} can't be stored there; nothing was written";
        return ShellResult.Error(sentence) with { Kind = error.Kind ?? ShellErrorKind.Invalid };
    }

    private static ShellResult Invalid(string message) => ShellResult.Error(message) with { Kind = ShellErrorKind.Invalid };
}
