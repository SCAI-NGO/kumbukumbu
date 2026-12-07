// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Attachments;
using Kumbu.Core.Paths;

namespace Kumbu.Core.Notes;

/// <summary>Where a copy, or a move into another vault, lands, as Unix cp and mv decide it.</summary>
public static class CopyTarget
{
    /// <summary>
    /// Into <paramref name="target"/> under the source's name when <paramref name="targetIsFolder"/> (the caller wrote a
    /// '/'), when it is a vault, or when a folder is there; otherwise <paramref name="target"/> itself. With
    /// <paramref name="freeName"/>, a name that is taken gives way to the first free <see cref="CopyNames.Of"/>.
    /// </summary>
    public static async Task<VaultPath> ResolveAsync(
        INoteStore store, VaultPath source, bool sourceIsFolder, VaultPath target, bool targetIsFolder, bool freeName, CancellationToken ct)
    {
        if (targetIsFolder || target.Segments.Count == 1 || await IsFolderAsync(store, target, ct)) target = target.Child(source.Name);
        if (!freeName) return target;
        var original = target;
        for (var n = 1; await TakenAsync(store, target, ct); n++) target = CopyNames.Of(original, n, sourceIsFolder);
        return target;
    }

    private static async Task<bool> TakenAsync(INoteStore store, VaultPath path, CancellationToken ct) =>
        await store.GetAsync(path, ct) is not null || await StoreAttachments.GetAsync(store, path, ct) is not null || await IsFolderAsync(store, path, ct);

    private static async Task<bool> IsFolderAsync(INoteStore store, VaultPath path, CancellationToken ct) =>
        (await store.ListNotesUnderAsync(path, ct)).Count > 0 || (await StoreAttachments.UnderAsync(store, path, ct)).Count > 0;
}
