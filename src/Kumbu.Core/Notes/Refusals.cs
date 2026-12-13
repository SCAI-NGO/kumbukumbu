// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;

namespace Kumbu.Core.Notes;

/// <summary>The machine-readable codes of a refusal (collab design §3.5), sent beside the sentence; clients branch
/// on these, never on the text.</summary>
public static class Refusals
{
    /// <summary>The caller's level is below <see cref="AccessLevel.Write"/>.</summary>
    public const string ReadOnly = "read-only";

    /// <summary>The change touches the vault's structure, and the caller's level is below <see cref="AccessLevel.Maintain"/>.</summary>
    public const string Structural = "structural";

    /// <summary>The owner is deleting the account; the vault only reads until it goes.</summary>
    public const string Closing = "closing";

    /// <summary>An agent's change to a shared vault or a skill, which waits for a person's approval (ADR 0171): a note's
    /// <c>write</c> or <c>edit</c> becomes a proposal, every other change is refused with this code.</summary>
    public const string NeedsApproval = "needs-approval";

    /// <summary>The owner's account is deactivated.</summary>
    public const string OwnerInactive = "owner-inactive";

    /// <summary>The vault, note or attachment is marked read-only, by the caller or its owner (ADR 0147).</summary>
    public const string Protected = "protected";

    /// <summary>The note is a source's (ADR 0176): its text comes from the source and only the source writes it.</summary>
    public const string SourceText = "source-text";

    /// <summary>A mount vault never leaves its owner's Kumbu²: not shared, synced to Obsidian, served over WebDAV or
    /// published, and its articles not moved or copied out (mount vaults design §3.2).</summary>
    public const string MountVault = "mount-vault";

    /// <summary>The sentence of a <see cref="MountVault"/> refusal, for the mount kind (or source type) <paramref name="kind"/>.</summary>
    public static string MountStays(string? kind) =>
        $"A {Kind(kind)} vault stays in your Kumbu²: it isn't shared, synced to Obsidian, served over WebDAV or published.";

    /// <summary>The sentence of the <see cref="MountVault"/> refusal of moving or copying an article, a note of a source
    /// of type <paramref name="type"/>, out of its vault.</summary>
    public static string ArticleStays(string type) =>
        $"{Article(type)} can't be moved or copied out of its {Kind(type)} vault; write your own note about it instead.";

    /// <summary>The sentence of the <see cref="MountVault"/> refusal of copying an article, even within its vault: the copy
    /// would be a plain note of hers, free to leave the vault (mount vaults design §3.2).</summary>
    public static string ArticleCopy(string type) => $"{Article(type)} can't be copied; write your own note about it instead.";

    /// <summary>A drive is read-only in this preview: every write to it is refused in the store (the WebDAV drives design, §6.2).</summary>
    public const string DriveReadOnly = "drive-read-only";

    /// <summary>The sentence of a <see cref="DriveReadOnly"/> refusal of a write to the drive <paramref name="driveName"/>.</summary>
    public static string DriveIsReadOnly(string driveName) =>
        $"{driveName} is a drive, read-only in this preview: Kumbu² 1.1.0 reads drives but doesn't write to them. Write the note in one of the person's vaults instead.";

    /// <summary>The sentence of the <see cref="MountVault"/> refusal of copying or moving a file of the drive
    /// <paramref name="driveName"/> into a vault (the WebDAV drives design §7): it would keep the file's text.</summary>
    public static string DriveFileStays(string driveName) =>
        $"{driveName} is a drive: its files stay on its server, so they aren't copied or moved into a vault. Write a note of your own about it instead.";

    private static string Kind(string? type) => type switch { "wikipedia" => "Wikipedia", "webdav" => "drive", _ => "mount" };

    private static string Article(string type) => type == "wikipedia" ? "A Wikipedia article" : "A source's note";

    /// <summary>The sentence of a refusal, coded <see cref="Protected"/>, of an agent's change that would touch a file
    /// hidden from it by a Not for AI mark (ADR 0148): it says that something there is hidden, never what.</summary>
    public const string HiddenSentence =
        "a file there is not for AI: the person marked it, so it is hidden from you; leave it as it is and don't ask to lift the mark";

    /// <summary>The refusal of a change that would touch a file hidden from the caller (ADR 0148).</summary>
    public static ShellResult Hidden(string command) =>
        ShellResult.Error($"{command}: {HiddenSentence}") with { Kind = ShellErrorKind.Refused, Code = Protected };

    /// <summary>Only the vault's owner publishes its notes; a member never does (publish design §3.5).</summary>
    public const string NotOwner = "not-owner";

    /// <summary>The owner's credential wasn't given "May publish" on the vault (publish design §3.8).</summary>
    public const string NoPublishRight = "no-publish-right";

    /// <summary>A mark covers the note: nobody publishes or updates it (publish design §3.6).</summary>
    public const string Unpublishable = "unpublishable";

    /// <summary>The server's switch, <c>Kumbu:Publish:Enabled</c>, is off (publish design §3.13).</summary>
    public const string PublishingOff = "publishing-off";

    /// <summary>The skill is shared by link already: one link per skill, so it is withdrawn before a new one (skills plan, Decision 15).</summary>
    public const string SkillShared = "skill-shared";

    /// <summary>The note is published, and this caller may not withdraw it (publish design §3.7).</summary>
    public const string Published = "published";

    /// <summary>The vault's owner's storage is full (WebDAV design §3.10); sent to the owner only, a member gets the
    /// sentence alone (<see cref="QuotaExceededException"/>).</summary>
    public const string Quota = "quota";

    /// <summary>A refusal with its code. The text starts with the command's first word, as every error of it does
    /// (<c>board rename_column</c> answers as <c>board:</c>).</summary>
    public static ShellResult Of(string command, string code, string sentence) =>
        ShellResult.Error($"{command.Split(' ')[0]}: {sentence}") with { Code = code };

    /// <summary>The refusal of a structural change in <paramref name="vault"/>, saying who can make it and, in
    /// <paramref name="limit"/> (<see cref="ICaller.StructuralLimit"/>), what holds this caller back.</summary>
    public static ShellResult StructuralChange(string command, string vault, string limit = "", VaultPath? path = null) => Of(command, Structural, command switch
    {
        "mkcp" or "rmcp" => $"Only those who may maintain *{vault}* can make or remove its checkpoints.",
        _ when path == StructuralFiles.DeclaredTypes(vault) =>
            $"Only those who may maintain *{vault}* can change its property types, .obsidian/types.json: they decide how every query of the vault reads its notes.",
        _ when path == StructuralFiles.HomeNote(vault) =>
            $"Only those who may maintain *{vault}* can choose its home note, .obsidian/plugins/homepage/data.json: it opens the vault for every member.",
        // By any other command it is the file, of which the columns are only a part.
        _ when command.Split(' ')[0] == "board" => $"Only those who may maintain *{vault}* can change its board's columns.",
        _ => $"Only those who may maintain *{vault}* can change its board's file, Board/Board.md.",
    } + (limit.Length == 0 ? "" : " " + limit));
}
