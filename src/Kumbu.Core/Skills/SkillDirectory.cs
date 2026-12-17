// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;

namespace Kumbu.Core.Skills;

/// <summary>
/// Every skill the caller can see: the system skills, the direct subfolders of her vault Skills (the marked one, never a
/// vault that is only named so) and of <c>_skills</c> at the root of each vault she reaches, drives left out. A folder is a skill once it
/// holds a note or a file; a missing or broken <c>SKILL.md</c> is a warning, never a reason to leave it out or fail.
/// </summary>
public sealed class SkillDirectory(INoteStore notes, IWriterLabels labels)
{
    /// <summary>The system skills, then the vault Skills, then the other vaults in <see cref="TextOrder"/>, by folder
    /// name within each; with <paramref name="vault"/>, only that vault's (nothing for one the caller doesn't reach).</summary>
    public async Task<IReadOnlyList<Skill>> ListAsync(string? vault, CancellationToken ct)
    {
        var vaults = await notes.ListVaultsAsync(ct);
        var marked = await notes.SkillsVaultAsync(ct) is { } m && vaults.Contains(m, StringComparer.Ordinal) ? m : null;
        var skills = new List<Skill>();
        if (vault is null)
        {
            skills.AddRange(SystemSkills.All.Select(System));
            if (marked is not null) skills.AddRange(await InAsync(marked, marked, ct));
            foreach (var other in vaults.Where(v => v != marked).Order(TextOrder.Default)) skills.AddRange(await InAsync(other, marked, ct));
        }
        else if (vaults.Contains(vault, StringComparer.Ordinal))
        {
            skills.AddRange(await InAsync(vault, marked, ct));
        }

        return skills;
    }

    /// <summary>
    /// The skills as a name finds them: a system skill gives way to one of the same name in the person's own Skills vault,
    /// directly under its root. Its <c>_skills</c> and a shared vault's never replace one: a system skill is not to be
    /// switched off by whoever may write to a vault shared with her.
    /// </summary>
    public static IReadOnlyList<Skill> Effective(IReadOnlyList<Skill> skills)
    {
        var replaced = skills.Where(s => s.Folder is { Segments.Count: 2 }).Select(s => s.Name).ToHashSet(StringComparer.Ordinal);
        return [.. skills.Where(s => !s.IsSystem || !replaced.Contains(s.Name))];
    }

    /// <summary>The skill's files relative to its folder, <c>SKILL.md</c> first, then in <see cref="TextOrder"/>.</summary>
    public async Task<IReadOnlyList<SkillFile>> FilesAsync(Skill skill, CancellationToken ct)
    {
        IEnumerable<SkillFile> files;
        if (skill.Folder is not { } folder)
        {
            files = SystemSkills.Find(skill.Name)?.Files.Select(f => new SkillFile(f.Path, f.Path.EndsWith(".md", StringComparison.Ordinal))) ?? [];
        }
        else
        {
            var prefix = folder.Value + "/";
            files = (await notes.ListNotesUnderAsync(folder, ct)).Select(p => new SkillFile(p.Value[prefix.Length..], true))
                .Concat((await StoreAttachments.FilesUnderAsync(notes, folder, ct)).Select(a => new SkillFile(a.Path.Value[prefix.Length..], false)));
        }

        return [.. files.OrderBy(f => f.Path != SkillPaths.Manifest).ThenBy(f => f.Path, TextOrder.Default)];
    }

    /// <summary>The text of the skill's <c>SKILL.md</c>; null when it has none.</summary>
    public async Task<string?> ManifestAsync(Skill skill, CancellationToken ct) => skill.Folder is { } folder
        ? await notes.ReadAsync(folder.Child(SkillPaths.Manifest), ct)
        : SystemSkills.Find(skill.Name)?.Files.FirstOrDefault(f => f.Path == SkillPaths.Manifest).Content;

    /// <summary>
    /// Who wrote the skill: the label of the last writer of any of its files, and whether another user (by the writer
    /// reference, as <see cref="WriterMarks"/> decides it) last wrote one of them or wrote a line still in one of its
    /// notes, as the note's <see cref="Authorship"/> records it. A skill is all its files and all their lines:
    /// <c>SKILL.md</c> may send the agent to a reference or a script that someone else rewrote, and a member's line stays
    /// his after the owner's rename, <c>replace</c> or restore rewrote the file around it (decided 2026-11-19). A line the
    /// record doesn't know counts as the file's last writer's when it is older than the record: such text was written
    /// before 0.6.0, and counting it as another user's would stop her own older skills from starting. A record that
    /// started again (<see cref="Authorship.Dropped"/>) no longer knows whose its lines are, so that note counts as another
    /// user's. Asked in her own vaults too, shared or not: a member's
    /// write stays another user's after the vault stops being shared with them.
    /// </summary>
    private async Task<(string? Editor, bool ByOther)> WritersAsync(
        string vault, VaultPath folder, IReadOnlyList<VaultPath> notePaths, IReadOnlyList<StoredAttachment> attachments, CancellationToken ct)
    {
        var prefix = folder.Value + "/";
        var writes = new List<(string Label, WriterRef? Ref, DateTime At)>();
        var lineWriters = new List<WriterRef?>();
        var restarted = false;
        foreach (var path in notePaths.Where(p => p.Value.StartsWith(prefix, StringComparison.Ordinal)))
        {
            if (await notes.GetAsync(path, ct) is not { } note) continue;
            writes.Add((note.LastWriter, note.Ref, note.LastWriteAt));
            var record = Authorship.Of(note);
            lineWriters.AddRange(record.Writes.Select(w => w.Ref));
            restarted |= record.Dropped;
        }

        writes.AddRange(attachments.Where(a => a.Path.Value.StartsWith(prefix, StringComparison.Ordinal)).Select(a => (a.LastWriter, a.Ref, a.LastWriteAt)));
        if (writes.Count == 0) return (null, false);
        var last = writes.MaxBy(w => w.At);
        var editor = (await labels.RenderAsync(vault, last.Label, last.Ref, ct)).Display;
        if (restarted) return (editor, true);
        foreach (var writer in writes.Select(w => w.Ref).Concat(lineWriters).Distinct())
        {
            if (!await labels.IsOwnAsync(vault, writer, ct)) return (editor, true);
        }

        return (editor, false);
    }

    private static Skill System(SystemSkill skill)
    {
        var manifest = SkillManifest.Read(skill.Name, skill.Files.FirstOrDefault(f => f.Path == SkillPaths.Manifest).Content);
        return new Skill(skill.Name, null, manifest.Description ?? "", null, null, false, manifest.Problems) { AtStart = manifest.AtStart };
    }

    private async Task<IReadOnlyList<Skill>> InAsync(string vault, string? marked, CancellationToken ct)
    {
        // A drive is no source of skills (the WebDAV drives design §6.4): its files are read live, from a server whose
        // other users may put files into the folders she picked.
        var info = await notes.VaultInfoAsync(vault, ct);
        if (info is { Drive: true }) return [];
        var location = vault == marked ? VaultPath.Root.Child(vault) : VaultPath.Root.Child(vault).Child(SkillPaths.LocationFolder);
        var depth = location.Segments.Count;
        var notePaths = await notes.ListNotesUnderAsync(location, ct);
        var attachments = await StoreAttachments.FilesUnderAsync(notes, location, ct);
        // Only what lies inside a subfolder makes one a skill; a file loose at the location's root is none.
        // In the vault Skills the location is the vault's root, so its archive would show as a skill.
        var folders = notePaths.Concat(attachments.Select(a => a.Path)).Where(p => p.Segments.Count > depth + 1)
            .Where(p => vault != marked || !ArchiveFolder.Contains(p))
            .Select(p => p.Segments[depth]).Distinct(StringComparer.Ordinal).Order(TextOrder.Default);

        var skills = new List<Skill>();
        foreach (var name in folders)
        {
            var folder = location.Child(name);
            var note = await notes.GetAsync(folder.Child(SkillPaths.Manifest), ct);
            var manifest = SkillManifest.Read(name, note?.Content);
            var (editor, byOther) = await WritersAsync(vault, folder, notePaths, attachments, ct);
            // The manifest's name counts only when it keeps every rule, being the folder's name among them: so the folder's
            // name is the skill's, and a manifest can't name its skill after another one.
            // The start-up mark counts only in her own vault and only while no line or file of the skill is another user's:
            // a writer of a shared vault must not steer every reader's agent before its first answer. Otherwise it is an
            // ordinary skill.
            var atStart = manifest.AtStart && info?.Owner is null && !byOther;
            skills.Add(new Skill(name, folder, manifest.Description ?? "", manifest.Source, editor, byOther, manifest.Problems) { SharedBy = info?.Owner, AtStart = atStart });
        }

        return skills;
    }
}
