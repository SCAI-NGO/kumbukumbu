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

    /// <summary>The sentence of a <see cref="SourceText"/> refusal of a write to a file the source of the note at
    /// <paramref name="note"/> keeps beside it (external note images design): only the source writes it, and it moves and
    /// goes to the trash with its note alone.</summary>
    public static string SourceAttachment(VaultPath note) => $"This picture belongs to {note.Value}: it moves and goes with its note.";

    /// <summary>A write to a Zotero item's PDF (Zotero items design §3.3) other than its source's, or one that would move
    /// or trash it without its note: it is the source's, read-only, and goes with its note alone.</summary>
    public const string SourceFile = "source-file";

    /// <summary>The sentence of a <see cref="SourceFile"/> refusal of a write to <paramref name="path"/>, the PDF of the
    /// Zotero item whose note is at <paramref name="note"/>.</summary>
    public static string ZoteroPdf(VaultPath path, VaultPath note) => $"{path.Value} belongs to the Zotero item {note.Value}; it moves with it.";

    /// <summary>The sentence of a <see cref="SourceText"/> refusal of a write that would put something of its own at
    /// <paramref name="path"/>, in a folder a source keeps beside its notes (<see cref="SourceFolders"/>).</summary>
    public static string SourceFolder(VaultPath path) => $"{path.Value} is in a folder a source keeps for its notes' files: only the source writes there.";

    /// <summary>An external note into a skills location, the Skills vault or a vault's <c>_skills</c> folder (controller
    /// ruling, external notes): a skill's files are read as instructions.</summary>
    public const string NotForSkills = "not-for-skills";

    /// <summary>The sentence of a <see cref="NotForSkills"/> refusal.</summary>
    public const string ArticleInSkills = "Articles can't go into skills: a skill's files are read as instructions, and an article's text is Wikipedia's.";

    /// <summary>The refusal of <paramref name="command"/> that would put an external note into a skills location.</summary>
    public static ShellResult ArticleIntoSkills(string command) => Of(command, NotForSkills, ArticleInSkills) with { Kind = ShellErrorKind.Refused };

    /// <summary>A drive never leaves its owner's Kumbu²: not shared, synced to Obsidian, served over WebDAV or published,
    /// and its files not copied or moved into a vault (the WebDAV drives design §7).</summary>
    public const string MountVault = "mount-vault";

    /// <summary>The sentence of a <see cref="MountVault"/> refusal, for the mount kind <paramref name="kind"/>.</summary>
    public static string MountStays(string? kind) =>
        $"A {(kind == "webdav" ? "drive" : "mount")} vault stays in your Kumbu²: it isn't shared, synced to Obsidian, served over WebDAV or published.";

    /// <summary>A drive's files change one at a time, through the server's one place for it alone (writing to drives design §3): any other
    /// write to it is refused in the store.</summary>
    public const string DriveReadOnly = "drive-read-only";

    /// <summary>The sentence of a <see cref="DriveReadOnly"/> refusal of a write to the drive <paramref name="driveName"/>.</summary>
    public static string DriveIsReadOnly(string driveName) =>
        $"{driveName} is a drive: its files live on another server, and this way doesn't change them. Where the person allows changes, an agent proposes "
        + "one file at a time: write or edit a .md or .py file, write or upload a new one, rm one. To keep text elsewhere, write it in one of the person's vaults.";

    /// <summary>What <c>history</c>, <c>restore</c> and <c>trash</c> say of the drive <paramref name="driveName"/>: what was kept of its files is the
    /// person's alone (writing to drives design §5), as a kept version may be a file somebody had to delete.</summary>
    public static string DriveKeepsForThePerson(string driveName) =>
        $"{driveName} is a drive: it has no history or trash here. The person finds what Kumbu² kept of files changed or deleted there in the web app, in the drive's settings.";

    /// <summary>The sentence of the <see cref="MountVault"/> refusal of copying or moving a file of the drive
    /// <paramref name="driveName"/> into a vault (the WebDAV drives design §7, ADR 0206): a folder or a note's linked files
    /// would go in one command, the mass copy a drive avoids; reading a file and writing what it says is the way.</summary>
    public static string DriveFileStays(string driveName) =>
        $"{driveName} is a drive: its files stay on its server, so cp and mv don't take them into a vault. To keep what a file says, cat it and write that into a vault.";

    /// <summary>A copy of a source's note into a vault that holds its item already (external notes design §3): one item,
    /// one note per vault.</summary>
    public const string SourceCopied = "source-copy";

    /// <summary>The sentence of a <see cref="SourceCopied"/> refusal, for a note of a source of type <paramref name="type"/>
    /// that the vault holds at <paramref name="where"/>, as the caller is shown it; the vault alone is named when the note
    /// there is hidden from her (ADR 0148).</summary>
    public static string SourceCopy(string type, VaultPath where) =>
        $"The {NoteSources.Name(type)} article is already in /{where.Vault}{(where.Segments.Count > 1 ? $", at {where.Value}" : "")}; a vault holds each article once.";

    /// <summary>A write that touches an external note's path from a client that doesn't show external notes (ADR 0190):
    /// an API key on the REST API or a WebDAV share, which can't keep a single file read-only.</summary>
    public const string ExternalHidden = "external-note";

    /// <summary>The sentence of an <see cref="ExternalHidden"/> refusal, for the note at <paramref name="path"/> of a source
    /// of type <paramref name="type"/>, as the caller names it.</summary>
    public static string ExternalNote(VaultPath path, string type) =>
        $"{path.Value} is an external note (from {NoteSources.Name(type)}); this client doesn't show external notes, so it can't be written here.";

    /// <summary>The sentence of an <see cref="ExternalHidden"/> refusal of a move or removal of the folder at
    /// <paramref name="folder"/>, which holds external notes of a source of type <paramref name="type"/>; it names no
    /// note in it.</summary>
    public static string ExternalFolder(VaultPath folder, string type) =>
        $"{folder.Value} holds external notes (from {NoteSources.Name(type)}); this client doesn't show external notes, so it can't move or remove it here.";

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
