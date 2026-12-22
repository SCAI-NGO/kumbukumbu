// SPDX-License-Identifier: AGPL-3.0-or-later
using System.ComponentModel;
using Kumbu.Core.Notes;
using Kumbu.Core.Search;
using Kumbu.Core.Sh;
using Kumbu.Server.Metrics;
using Kumbu.Server.Proposals;
using ModelContextProtocol.Protocol;
using ModelContextProtocol.Server;

namespace Kumbu.Server.Mcp;

/// <summary>The tools that carry content. Markdown goes in JSON parameters, never through the shell.</summary>
[McpServerToolType]
public static class WriteTools
{
    [McpServerTool(Name = "write", ReadOnly = false, Destructive = true, Idempotent = false, OpenWorld = false), Description(Manual.WriteDescription)]
    public static async Task<CallToolResult> Write(
        NoteWriter writer,
        AgentProposals proposals,
        DriveProposals drives,
        DeepLinks links,
        [Description("Absolute path of the note, SVG, data file (.csv, .json, …) or skill text file, e.g. /Work/projects/plan.md")] string path,
        [Description("The full content (Markdown for a note, UTF-8 text for a file)")] string content,
        [Description("Version token from cat or the last write/edit; leave out to create a new note")] string? version = null,
        [Description("Optional: one line on why, kept with this version in the note's history; a file's history keeps none (at most 200 characters)")] string? message = null,
        CancellationToken ct = default) =>
        await ToolResult.RunAsync(KumbuMetrics.Tool.Write, async () =>
        {
            // On a drive it always becomes one (writing to drives design §5).
            if (await drives.WriteAsync(path, content, version, message, ct) is { } proposed) return proposed;
            // Into a shared vault or a skill an agent's write becomes a proposal its person approves (ADR 0171).
            var result = await writer.WriteAsync(path, content, version, ct, message);
            return await proposals.ProposeAsync("write", path, result, w => w.WriteAsync(path, content, version, ct, message), ct);
        }, links);

    [McpServerTool(Name = "edit", ReadOnly = false, Destructive = false, Idempotent = false, OpenWorld = false), Description(Manual.EditDescription)]
    public static async Task<CallToolResult> Edit(
        NoteWriter writer,
        AgentProposals proposals,
        DriveProposals drives,
        DeepLinks links,
        [Description("Absolute path of the note, e.g. /Work/projects/plan.md, or of one section: /Work/projects/plan.md#Goals; or of a data file (.csv, …) to append to")] string path,
        [Description("Version token from cat or the last write/edit")] string version,
        [Description("The replacement text, or the text to append")] string? new_text = null,
        [Description("Text to replace; must occur exactly once (in the section, if the path has one). Leave out to append new_text")] string? old_text = null,
        [Description("Replace the whole section in the path, heading included, with new_text")] bool replace_section = false,
        [Description("Replace every occurrence of old_text, not just a unique one")] bool replace_all = false,
        [Description("Optional: one line on why, kept with this version in the note's history (at most 200 characters)")] string? message = null,
        [Description("Several replacements on the same version, applied in order, all or none: a list of {old_text, new_text}; each old_text must occur exactly once (in the section, if the path has one) when its turn comes. Instead of old_text and new_text")] TextEdit[]? edits = null,
        CancellationToken ct = default) =>
        await ToolResult.RunAsync(KumbuMetrics.Tool.Edit, async () =>
        {
            var append = old_text is null && edits is null && !replace_section && !replace_all ? new_text : null;
            if (await drives.EditAsync(path, version, append, message, (w, v) => EditAsync(w, path, v, new_text, old_text, replace_section, replace_all, message, edits, ct), ct) is { } proposed)
            {
                return proposed;
            }

            var result = await EditAsync(writer, path, version, new_text, old_text, replace_section, replace_all, message, edits, ct);
            return await proposals.ProposeAsync(
                "edit", path, result, w => EditAsync(w, path, version, new_text, old_text, replace_section, replace_all, message, edits, ct), ct);
        }, links);

    private static Task<ShellResult> EditAsync(
        NoteWriter writer, string path, string version, string? new_text, string? old_text, bool replace_section, bool replace_all, string? message, TextEdit[]? edits,
        CancellationToken ct)
    {
        if (edits is null)
        {
            return new_text is null
                ? Task.FromResult(ShellResult.Error("edit: new_text or edits is needed"))
                : writer.EditAsync(path, version, old_text, new_text, ct, replace_section, replace_all, message);
        }

        // Name what was sent alongside edits, so the agent knows which to drop.
        var sent = (old_text, new_text) switch
        {
            (not null, not null) => "old_text and new_text",
            (not null, null) => "old_text",
            (null, not null) => "new_text",
            _ => null,
        };
        var refused = sent is not null ? $"edit: give edits, or {sent}, not both"
            : replace_section || replace_all ? "edit: edits takes no replace_section or replace_all"
            : null;
        return refused is not null ? Task.FromResult(ShellResult.Error(refused)) : writer.EditManyAsync(path, version, edits, ct, message);
    }

    [McpServerTool(Name = "replace", ReadOnly = false, Destructive = true, Idempotent = false, OpenWorld = false), Description(Manual.ReplaceDescription)]
    public static async Task<CallToolResult> Replace(
        Replacer replacer,
        IHeavyCalls heavy,
        DeepLinks links,
        [Description("A vault, folder or note to replace in, e.g. /Work or /Work/projects")] string path,
        [Description("The text to find, literally and case-sensitive; with regex, a regular expression")] string old_text,
        [Description("The text to put in its place; with regex, $1, $<name>, $& and $$ insert groups, the match and a dollar sign")] string new_text,
        [Description("Match old_text only as a whole word")] bool word = false,
        [Description("The plan token from the preview; leave out to preview")] string? plan = null,
        [Description("Optional: one line on why, kept with this version in the note's history (at most 200 characters)")] string? message = null,
        [Description("Read old_text as a .NET regular expression; ^ and $ match at each line")] bool regex = false,
        [Description("Match regardless of case")] bool ignore_case = false,
        CancellationToken ct = default) =>
        await ToolResult.RunAsync(KumbuMetrics.Tool.Replace, () => ReplaceAsync(replacer, heavy, path, old_text, new_text, word, plan, message, regex, ignore_case, ct), links);

    internal const string ReplaceBusy = "replace: the server is busy; try again in a moment";

    // A preview and an apply read every note below the path: each takes one of the caller's places of the calls that cost
    // seconds of CPU, as the web app's replace does.
    private static async Task<ShellResult> ReplaceAsync(
        Replacer replacer, IHeavyCalls heavy, string path, string old_text, string new_text, bool word, string? plan, string? message, bool regex, bool ignore_case,
        CancellationToken ct)
    {
        using var place = await heavy.TryStartAsync(ct);
        if (place is null) return ShellResult.Error(ReplaceBusy);
        return await replacer.RunAsync(path, old_text, new_text, word, plan, ct, message, regex, ignore_case);
    }
}
