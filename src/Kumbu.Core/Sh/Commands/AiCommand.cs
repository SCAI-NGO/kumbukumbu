// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;

namespace Kumbu.Core.Sh.Commands;

/// <summary>
/// <c>ai providers</c> (providers admin design §9): what the server provides their person for embeddings, reading aloud,
/// dictation and AI actions, phrased so that the agent knows what to tell them. It reads; the page is the admin's.
/// </summary>
public sealed class AiCommand(IAiProviders providers) : ICommand
{
    private const int Indent = 12;

    public string Name => "ai";

    public string Usage => "ai providers";

    public string Summary => "what the server provides for embeddings, reading aloud, dictation and AI actions, and what is left of their budget";

    public string Help => """
        ai providers
        ai providers   one block per capability (embeddings, read, dictate, llm): by the server's environment,
                       or the providers whose server key serves the person with what is used of their
                       monthly budget (llm: and the models it reaches), and the providers they may add a
                       key of their own for in Settings › External. Keys are never shown.
        Tell the person what is left or why a call was refused; changing it is the admin's page, not yours.
        """;

    public bool ReadsInput => false;

    public async Task<ShellResult> RunAsync(IReadOnlyList<string> args, string? input, CancellationToken ct)
    {
        if (args is not ["providers"]) return ShellResult.Error("ai: give providers (help ai)") with { Kind = ShellErrorKind.Invalid };
        var pad = new string(' ', Indent);
        var lines = new List<string>();
        foreach (var c in await providers.ListAsync(ct))
        {
            var rows = new List<string>();
            if (c.LockedBy is not null) rows.Add($"by the server ({c.LockedBy}). Nothing to do.");
            else
            {
                if (c.ServerNames.Count > 0)
                {
                    var amount = c.Allowed is { } allowed ? $"{(c.Used ?? 0).ToString("N0", CultureInfo.InvariantCulture)} of {allowed.ToString("N0", CultureInfo.InvariantCulture)} {c.Unit} used this month" : "no limit";
                    rows.Add($"server: {string.Join(" / ", c.ServerNames)}, {amount}{(c.MaxGroup is { } group ? $"; models up to {group}" : "")}");
                }

                rows.AddRange(c.OwnKeyTypes.Select(t => $"{t}: they may add their own key in Settings › External"));
                if (rows.Count == 0) rows.Add("not offered on this server; their admin hasn't set one up.");
            }

            lines.Add($"{c.Capability,-Indent}{rows[0]}");
            lines.AddRange(rows.Skip(1).Select(r => pad + r));
        }

        return ShellResult.Ok(string.Join('\n', lines));
    }
}
