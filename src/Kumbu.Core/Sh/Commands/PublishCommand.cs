// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Paths;
using Kumbu.Core.Publishing;

namespace Kumbu.Core.Sh.Commands;

/// <summary>
/// <c>publish ls|add|update|auto|expires|rm</c> (publish spec §3.9, ADR 0101, ADR 0128), the shell's first command with subcommands. The link is printed
/// once, by <c>add</c>; <c>ls</c> never prints a code or a link. Without a publisher (a shell outside the server) it
/// says so. A reader password is set in the web app only: through an agent it would pass its provider.
/// </summary>
public sealed partial class PublishCommand(IPublisher? publisher, Func<DateTime>? now = null) : ICommand
{
    private readonly Func<DateTime> _now = now ?? (() => DateTime.UtcNow);

    public string Name => "publish";

    public string Usage => "publish ls [path] | add|update <note> [--depth N] [--without <note>]... | auto <note> on|off | expires <note> T|never | rm <note>";

    public string Summary => "share a note, with the notes it links to, as a read-only copy behind a secret link";

    public string Help => """
        publish ls [path]        the published notes below a path; a link is never shown again
        publish add <note> [--depth N] [--without <note>]... [--dry-run] [--auto] [--expires T]
                                 publish a copy of the note behind a secret link, shown once
        publish update <note> [--depth N] [--without <note>]...
                                 replace the copy with the notes as they are now; the link stays
          --depth N              also take the notes it links to, N links deep (0 to 5; for add, default 0)
          --without <note>       leave a note out, and what is reached only through it (repeatable)
          --dry-run              add only: list what would be published, publish nothing
          --auto                 add only: the copy follows its notes, as publish auto on
          --expires T            add only: the link stops working after T (12h, 30d, 2w) or at a
                                 UTC time (2027-01-31, 2027-01-31 18:00); as publish expires
          update keeps the stored depth and --without list unless given.
        publish auto <note> on|off
                                 on: the server updates the copy 2 minutes after its notes were last
                                 written (at the latest 30 minutes after a write), with whatever anyone
                                 with write access wrote; never with notes the copy doesn't hold yet
                                 (a changed list waits for publish update). off: the copy stays as it is
        publish expires <note> T|never
                                 the link stops working after T or at a UTC time, as --expires;
                                 never: it works until withdrawn. An expired link reads nothing, as a
                                 withdrawn one, but the copy stays: a later expiry opens it again
        publish rm <note>        withdraw the publication; its link reads nothing from then on
        Only the vault's owner publishes, with a key or connection she allowed to ("May publish").
        add and update print every note the copy takes and every note left behind. Before you
        publish more than the one note, show that list to the person and let them confirm it.
        Links between the notes of a copy stay links; links to other notes become plain text.
        Frontmatter, tags, comments and images' metadata stay behind. PDFs are not published yet.
        A reader password for a link is set in the web app (Publish dialog), never here; ls shows it.
        Notes and folders the owner marked unpublishable are never published, nor walked through.
        """;

    public bool ReadsInput => false;

    public async Task<ShellResult> RunAsync(IReadOnlyList<string> args, string? input, CancellationToken ct)
    {
        if (publisher is null) return ShellResult.Error("publish: publishing isn't available here");
        if (args.Count == 0 || args[0] is not ("ls" or "add" or "update" or "auto" or "expires" or "rm"))
        {
            return ShellResult.Error("publish: give ls, add, update, auto, expires or rm (help publish)") with { Kind = ShellErrorKind.Invalid };
        }

        var sub = args[0];
        var command = $"publish {sub}";
        bool? auto = null;
        DateTime? expiresAt = null;
        if (sub == "expires")
        {
            if (args.Count != 3)
            {
                return ShellResult.Error($"{command}: give a note and a time or never ({command} <note> 30d|2027-01-31|never)") with { Kind = ShellErrorKind.Invalid };
            }

            if (args[2] != "never")
            {
                if (ParseExpiry(args[2], _now()) is not { } at) return ShellResult.Error($"{command}: {ExpiryHint(args[2])}") with { Kind = ShellErrorKind.Invalid };
                expiresAt = at;
            }

            args = [.. args.Take(2)];
        }

        if (sub == "auto")
        {
            if (args.Count != 3 || args[2] is not ("on" or "off"))
            {
                return ShellResult.Error($"{command}: give a note and on or off ({command} <note> on|off)") with { Kind = ShellErrorKind.Invalid };
            }

            auto = args[2] == "on";
            args = [.. args.Take(2)];
        }

        var (operands, options, optionError) = Options(command, [.. args.Skip(1)], sub);
        if (optionError is not null) return optionError;
        if (operands.Count > 1) return ShellResult.Error($"{command}: too many arguments{CommandArgs.QuoteHint}") with { Kind = ShellErrorKind.Invalid };
        if (operands.Count == 0 && sub != "ls")
        {
            return ShellResult.Error($"{command}: missing operand ({command} <note>)") with { Kind = ShellErrorKind.Invalid };
        }

        if (!CommandArgs.TryParsePath(command, operands.Count == 0 ? "/" : operands[0], out var path, out var pathError))
        {
            return pathError! with { Kind = ShellErrorKind.Invalid };
        }

        try
        {
            return sub switch
            {
                "ls" => List(path, await publisher.ListAsync(path, ct)),
                "add" => Added(path, await publisher.AddAsync(path, options, ct)),
                "update" => Updated(path, await publisher.UpdateAsync(path, options, ct)),
                "auto" => await AutoAsync(publisher, path, auto!.Value, ct),
                "expires" => await ExpiresAsync(publisher, path, expiresAt, ct),
                _ => await WithdrawAsync(publisher, path, ct),
            };
        }
        catch (PublishRefusedException e)
        {
            // Refusals.Of keeps only the command's first word; a subcommand's refusal names the subcommand.
            var error = ShellResult.Error($"{command}: {e.Message}") with { Kind = e.Kind };
            return e.Kind == ShellErrorKind.Refused ? error with { Code = e.Code } : error;
        }
    }

    private ShellResult List(VaultPath under, IReadOnlyList<PublicationLine> lines)
    {
        if (lines.Count == 0) return ShellResult.Ok("") with { NoMatchHint = $"no published notes below {under}" };
        // A member learns that a note is published, nothing more (publish spec §3.10).
        return ShellResult.Ok(string.Join('\n', lines
            .OrderBy(l => l.Note.Value, TextOrder.Default)
            .Select(l => l.SnapshotAt is { } at
                ? $"{l.Note}  {History.Time(at)}  older: {(l.Older == true ? "yes" : "no")}{(l.Notes is > 1 ? $"  notes: {l.Notes}" : "")}{(l.Auto == true ? "  auto: on" : "")}"
                    + (l.ExpiresAt is { } ends ? $"  {(ends <= _now() ? "expired" : "expires")}: {History.Time(ends)}" : "")
                    + (l.Locked == true ? "  password: on" : "")
                : l.Note.Value)));
    }

    private static ShellResult Added(VaultPath note, PublishOutcome outcome)
    {
        var count = outcome.Notes is { Count: > 1 } notes ? $" with {notes.Count} notes" : "";
        List<string> lines = [outcome.DryRun ? $"would publish {note}{count}; nothing was published" : $"published {note}{count} as a copy of {History.Time(outcome.SnapshotAt)}"];
        if (outcome.Auto && !outcome.DryRun) lines.Add(AutoOn);
        if (outcome.ExpiresAt is { } ends && !outcome.DryRun) lines.Add($"the link stops working on {History.Time(ends)}");
        if (outcome.Link is { } link) lines.Add($"link (shown once): {link}");
        Bundle(lines, outcome);
        if (Plain(outcome) is { } plain) lines.Add(plain);
        return ShellResult.Ok(string.Join('\n', lines));
    }

    private static ShellResult Updated(VaultPath note, PublishOutcome outcome)
    {
        List<string> lines = [$"updated the published copy of {note} ({History.Time(outcome.SnapshotAt)}); the link stays the same"];
        Bundle(lines, outcome);
        if (outcome.Added is { Count: > 0 } added) lines.AddRange(["added:", .. added.Select(p => "  " + p)]);
        if (outcome.Removed is { Count: > 0 } removed) lines.AddRange(["removed:", .. removed.Select(p => "  " + p)]);
        if (Plain(outcome) is { } plain) lines.Add(plain);
        return ShellResult.Ok(string.Join('\n', lines));
    }

    /// <summary>A bundle's notes and the notes left behind, with why, in words (Publish 2.0 decision 2).</summary>
    private static void Bundle(List<string> lines, PublishOutcome outcome)
    {
        if (outcome.Notes is { Count: > 1 } notes) lines.AddRange(["notes:", .. notes.Select(p => "  " + p)]);
        if (outcome.LeftOut is { Count: > 0 } left) lines.AddRange(["left out:", .. left.Select(l => $"  {l.Path}  {Reason(l.Reason)}")]);
    }

    private static string Reason(string reason) => reason switch
    {
        "unpublishable" => "marked unpublishable",
        "behind" => "only reached through a note that stays out",
        "without" => "taken out by you",
        _ => reason,
    };

    /// <summary>The operands and the options of <paramref name="args"/>, or the error of an option that isn't one of
    /// <c>--depth</c>, <c>--without</c> and <c>--dry-run</c>, isn't the subcommand's, or lacks its value.</summary>
    private (List<string> Operands, PublishWalk Options, ShellResult? Error) Options(string command, List<string> args, string sub)
    {
        var operands = new List<string>();
        DateTime? expires = null;
        int? depth = null;
        var without = new List<VaultPath>();
        var dry = false;
        var auto = false;
        (List<string>, PublishWalk, ShellResult?) Fail(string message) =>
            (operands, PublishWalk.None, ShellResult.Error($"{command}: {message}") with { Kind = ShellErrorKind.Invalid });
        for (var i = 0; i < args.Count; i++)
        {
            var arg = args[i];
            if (arg.Length < 2 || arg[0] != '-')
            {
                operands.Add(arg);
                continue;
            }

            if (sub is not ("add" or "update") || (arg is "--dry-run" or "--auto" or "--expires" && sub != "add"))
            {
                return Fail($"{arg}: {(sub == "update" ? "update takes --depth and --without" : $"{sub} takes no options")}");
            }

            switch (arg)
            {
                case "--expires" when i + 1 < args.Count:
                    if (ParseExpiry(args[i + 1], _now()) is not { } at) return Fail(ExpiryHint(args[i + 1]));
                    expires = at;
                    i++;
                    break;
                case "--expires":
                    return Fail("--expires takes a time: 12h, 30d, 2w or a UTC time such as 2027-01-31");
                case "--dry-run":
                    dry = true;
                    break;
                case "--auto":
                    auto = true;
                    break;
                case "--depth" when i + 1 < args.Count && int.TryParse(args[i + 1], System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var d) && d <= 5:
                    depth = d;
                    i++;
                    break;
                case "--depth":
                    return Fail("--depth takes a number from 0 to 5");
                case "--without" when i + 1 < args.Count:
                    if (!CommandArgs.TryParsePath(command, args[i + 1], out var p, out var error)) return (operands, PublishWalk.None, error! with { Kind = ShellErrorKind.Invalid });

                    without.Add(p);
                    i++;
                    break;
                case "--without":
                    return Fail("--without takes a note");
                default:
                    return Fail($"invalid option {arg} (help publish)");
            }
        }

        return (operands, new PublishWalk(depth, without.Count == 0 ? null : without, dry, auto, expires), null);
    }

    /// <summary>"12h", "30d", "2w" from now, or a UTC time such as "2027-01-31" or "2027-01-31 18:00"; null if it is neither.
    /// Whether it lies ahead is the server's to say.</summary>
    internal static DateTime? ParseExpiry(string text, DateTime now)
    {
        if (RelativeExpiry().Match(text) is { Success: true } m)
        {
            if (!int.TryParse(m.Groups[1].Value, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var n) || n > 36_500) return null;
            return m.Groups[2].Value switch { "h" => now.AddHours(n), "d" => now.AddDays(n), _ => now.AddDays(7 * n) };
        }

        return DateTime.TryParse(text, System.Globalization.CultureInfo.InvariantCulture,
            System.Globalization.DateTimeStyles.AssumeUniversal | System.Globalization.DateTimeStyles.AdjustToUniversal, out var at)
            ? at
            : null;
    }

    private static string ExpiryHint(string text) => $"{text}: not a time; give 12h, 30d, 2w or a UTC time such as 2027-01-31";

    [System.Text.RegularExpressions.GeneratedRegex(@"^(\d{1,6})([hdw])$")]
    private static partial System.Text.RegularExpressions.Regex RelativeExpiry();

    private static async Task<ShellResult> ExpiresAsync(IPublisher publisher, VaultPath note, DateTime? expiresAt, CancellationToken ct)
    {
        await publisher.SetExpiryAsync(note, expiresAt, ct);
        return ShellResult.Ok(expiresAt is { } at ? $"{note}: the link stops working on {History.Time(at)}" : $"{note}: the link works until the publication is withdrawn");
    }

    private const string AutoOn = "the copy follows its notes: the server updates it 2 minutes after they were last written";

    private static async Task<ShellResult> AutoAsync(IPublisher publisher, VaultPath note, bool auto, CancellationToken ct)
    {
        await publisher.SetAutoAsync(note, auto, ct);
        return ShellResult.Ok(auto ? $"{note}: {AutoOn}" : $"{note}: the copy no longer follows its notes; publish update makes a new one");
    }

    private static async Task<ShellResult> WithdrawAsync(IPublisher publisher, VaultPath note, CancellationToken ct)
    {
        await publisher.WithdrawAsync(note, ct);
        return ShellResult.Ok($"withdrew the publication of {note}; its link reads nothing now");
    }

    /// <summary>The embeds that became plain text, joined by commas, and the sentence about PDFs after a semicolon.</summary>
    private static string? Plain(PublishOutcome outcome)
    {
        var names = outcome.Plain.Count > 0 ? string.Join(", ", outcome.Plain) : null;
        var pdfs = outcome.PdfsLeftOut ? PublishOutcome.PdfsNotYet : null;
        return names is null && pdfs is null ? null : "not copied, plain text instead: " + string.Join("; ", new[] { names, pdfs }.OfType<string>());
    }
}
