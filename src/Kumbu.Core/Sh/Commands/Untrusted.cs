// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using System.Text;
using Kumbu.Core.Proposals;

namespace Kumbu.Core.Sh.Commands;

/// <summary>
/// <c>untrusted</c> (ADR 0171): where the agent's own proposals stand, the changes to shared vaults, skills and drives that wait
/// for its user's approval, and withdrawing one. No approval here: only a person approves, in the web app.
/// </summary>
public sealed class Untrusted(IAgentProposals? proposals) : ICommand
{
    public string Name => "untrusted";

    public string Usage => "untrusted ls | rm <id>";

    public string Summary => "your changes to shared vaults, skills and drives that wait for your user's approval; rm withdraws one";

    public string Help => """
        untrusted ls
        untrusted rm <id>
          A write or edit of a note in a vault others read, or of a skill, isn't applied: it becomes a
          proposal, which your user approves or rejects in Kumbu² after seeing what you changed. Your writes
          to one vault within ten minutes of each other are one proposal. A proposal expires after 7 days.
          On a drive every change is one: a proposal holds one file (written, uploaded or removed), and can't be
          approved any more once that file changes on its server. cat it again and propose again.
          ls lists your proposals (this key's or connection's): open ones with their notes, then those
          decided in the last 7 days (approved, rejected, withdrawn, expired), without their notes. On a drive,
          applying is one being written now, and unknown one whose server never said whether it took the change:
          cat the file before you propose again.
          rm withdraws one of your open proposals; nothing of it is applied.
          Only your user approves, in Kumbu²; there is no command for it. Tell them when a change waits.

          untrusted ls
          untrusted rm 6759a1c2e4b0d3f1a2b3c4d5
        """;

    public bool ReadsInput => false;

    public async Task<ShellResult> RunAsync(IReadOnlyList<string> args, string? input, CancellationToken ct)
    {
        if (proposals is not { IsAgent: true } agent) return ShellResult.Error("untrusted: lists an agent's proposals; a person sees theirs in Kumbu² under Me, Agent changes");
        return args switch
        {
            ["ls"] => await ListAsync(agent, ct),
            ["rm", var id] => await agent.WithdrawAsync(id, ct)
                ? ShellResult.Ok($"withdrew proposal {id}; nothing of it was applied")
                : ShellResult.Error($"untrusted: rm: {id}: you have no open proposal of that id (untrusted ls)"),
            ["rm"] => ShellResult.Error("untrusted: rm: missing proposal id (untrusted ls lists them)"),
            [] => ShellResult.Error($"untrusted: missing operand ({Usage})"),
            _ => ShellResult.Error($"untrusted: usage: {Usage}"),
        };
    }

    private static async Task<ShellResult> ListAsync(IAgentProposals agent, CancellationToken ct)
    {
        var lines = await agent.ListAsync(ct);
        if (lines.Count == 0) return ShellResult.Ok("") with { NoMatchHint = "no proposals: nothing of yours waits for approval, and none was decided in the last 7 days" };
        var text = new StringBuilder();
        foreach (var line in lines)
        {
            var notes = line.Drive is not null ? line.Drive.Length > 0 ? line.Drive : "1 file" : line.Notes == 1 ? "1 note" : $"{line.Notes} notes";
            var when = line.State == "open"
                ? $"made {Day(line.CreatedAt)}, expires {Day(line.ExpiresAt)}"
                : $"made {Day(line.CreatedAt)}";
            text.Append(CultureInfo.InvariantCulture, $"{line.Id}  {line.State}  /{line.Vault}  {notes}  {when}\n");
            foreach (var path in line.Paths) text.Append(CultureInfo.InvariantCulture, $"  {path}\n");
        }

        return ShellResult.Ok(text.ToString().TrimEnd('\n'));
    }

    private static string Day(DateTime at) => at.ToString("yyyy-MM-dd HH:mm 'UTC'", CultureInfo.InvariantCulture);
}
