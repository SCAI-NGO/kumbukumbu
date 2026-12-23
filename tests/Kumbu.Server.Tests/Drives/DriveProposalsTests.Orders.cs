// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Server.Drives;
using MongoDB.Bson;

namespace Kumbu.Server.Tests.Drives;

/// <summary>Every order of proposing, looking, approving, keeping and writing with a change somebody else makes on the server: it
/// comes before each request in turn that the server is asked in the course of a write, so at every point where it could.</summary>
public sealed partial class DriveProposalsTests
{
    private const string First = "# Plan\nFirst.\n", Ours = "# Plan\nOurs, by Kumbu.\n", Theirs = "# Plan\nTheirs, longer.\n", Kept = "# Plan\nKept.\n";

    /// <summary>A write from its start to its end, on a file made for it: whether it was made, and what the person was shown or
    /// had read as the file's content before; of a removal they are shown the size alone.</summary>
    private static readonly Dictionary<string, Func<Agent, string, Task<(bool Made, bool Unknown, string? Seen)>>> Writes = new()
    {
        ["replace"] = (a, path) => DirectAsync(() => a.W.Writer.ReplaceAsync(a.W.Job, P("/Cloud" + path), DriveText.Read(System.Text.Encoding.UTF8.GetBytes(First), a.W.ETag(path)).Version, Ours, Ct), First),
        ["delete"] = (a, path) => DirectAsync(() => a.W.DeleteAsync(path), First),
        ["create"] = (a, path) => DirectAsync(() => a.W.CreateAsync(path, Ours), null),
        ["restore over"] = (a, path) => RestoreAsync(a, path, a.W.ETag(path), First),
        ["restore as new"] = (a, path) => RestoreAsync(a, path, null, null),
        ["proposed change"] = async (a, path) =>
        {
            var (isError, text) = await a.ToolAsync("sh", new() { ["command"] = $"cat /Cloud{path}" });
            // Gone before the agent could read it.
            if (isError) return (false, false, null);
            var version = VersionLine().Match(text).Groups[1].Value;
            return await ProposedAsync(a, await a.WriteAsync("/Cloud" + path, Ours, version), v => v["before"]!.GetValue<string>());
        },
        ["proposed removal"] = async (a, path) => await ProposedAsync(a, await a.ShAsync($"rm /Cloud{path}"), v => v["size"]?.GetValue<long>() == First.Length ? First : Theirs),
        ["proposed file"] = async (a, path) => await ProposedAsync(a, await a.WriteAsync("/Cloud" + path, Ours), _ => null),
    };

    private static Kumbu.Core.Paths.VaultPath P(string s) => Kumbu.Core.Paths.VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    private static async Task<(bool, bool, string?)> DirectAsync(Func<Task<DriveWritten>> write, string? seen)
    {
        try
        {
            await write();
            return (true, false, seen);
        }
        catch (DriveException e)
        {
            return (false, e.Code == DriveException.Unknown, seen);
        }
    }

    private static async Task<(bool, bool, string?)> RestoreAsync(Agent a, string path, string? etag, string? seen)
    {
        var version = (await a.W.KeptAsync()).First(k => k.Path == path);
        using var response = await a.User.SendAsync(HttpMethod.Post, $"/api/account/drive-versions/{version.Id}/restore", new { etag });
        return (response.IsSuccessStatusCode, !response.IsSuccessStatusCode && (await response.Content.ReadAsStringAsync(Ct)).Contains("Look at the file", StringComparison.Ordinal), seen);
    }

    private static async Task<(bool, bool, string?)> ProposedAsync(Agent a, (bool IsError, string Text) proposed, Func<JsonNode, string?> seen)
    {
        if (proposed.IsError) return (false, false, null);
        var id = Id(proposed);
        var view = await a.ViewAsync(id);
        var (status, body) = await a.ApproveAsync(id);
        var unknown = status != HttpStatusCode.NoContent && await a.StateAsync(id) == Server.Proposals.ProposalStates.Unknown;
        return (status == HttpStatusCode.NoContent, unknown, view["drive"] is { } drive && view["drive"]!["blocked"] is null ? seen(drive) : null);
    }

    public static TheoryData<string, string, int?> Orders()
    {
        var data = new TheoryData<string, string, int?>();
        foreach (var write in new[] { "replace", "delete", "create", "restore over", "restore as new", "proposed change", "proposed removal", "proposed file" })
        {
            var isNew = write is "create" or "restore as new" or "proposed file";
            foreach (var other in isNew ? new[] { "changed" } : ["changed", "gone", "same text"]) data.Add(write, other, null);
            // Behind a gateway that answers for the server, or that sent a request twice.
            foreach (var answer in new[] { 412, 502 }) data.Add(write, "changed", answer);
        }

        return data;
    }

    [Theory]
    [MemberData(nameof(Orders))]
    public async Task No_order_of_a_write_and_another_change_loses_anything(string write, string other, int? answer)
    {
        var a = await AgentAsync();
        var server = a.W.Server;
        for (var at = 1; ; at++)
        {
            Assert.True(at < 60, "The write asks the server ever more.");
            var path = $"/Notes/order-{at}.md";
            var isNew = write is "create" or "restore as new" or "proposed file";
            var made = write.StartsWith("restore", StringComparison.Ordinal) ? Kept : Ours;
            if (write.StartsWith("restore", StringComparison.Ordinal))
            {
                server.Put(path, Kept);
                await ListAsync(a);
                await a.W.Writer.DeleteAsync(a.W.Job, P("/Cloud" + path), a.W.ETag(path), Ct);
            }

            if (!isNew) server.Put(path, First);
            await ListAsync(a);
            server.Replaced.Clear();
            server.WriteAnswer = answer;
            var asked = 0;
            var (changed, late) = (false, false);
            server.BeforeRequest = () =>
            {
                if (++asked != at) return;
                (changed, late) = (true, server.Replaced.Count > 0 || server.Files.GetValueOrDefault(path) == made);
                if (other == "gone") server.Remove(path);
                else server.Put(path, other == "changed" ? Theirs : server.Files.GetValueOrDefault(path) ?? First);
            };
            (bool Made, bool Unknown, string? Seen) outcome;
            try
            {
                outcome = await Writes[write](a, path);
            }
            finally
            {
                (server.BeforeRequest, server.WriteAnswer) = (null, null);
            }

            var context = $"{write}, {other} before request {at} of {asked}, answered {answer}: {outcome}, replaced {string.Join(" | ", server.Replaced)}, now {server.Files.GetValueOrDefault(path)}";
            // What a write took the place of is kept, whoever made it and whatever was said of the write.
            var kept = new List<string>();
            foreach (var version in (await a.W.KeptAsync()).Where(k => k.Path == path)) kept.Add(await a.W.ReadKeptAsync(version.Id));
            Assert.True(server.Replaced.All(r => r.Path == path && kept.Contains(r.Content)), context);
            // A new file never takes the place of one, and what the person saw is what went.
            if (isNew) Assert.True(server.Replaced.Count == 0, context);
            if (outcome.Seen is { } seen) Assert.True(server.Replaced.All(r => r.Content == seen), context);
            // Told that it wasn't made: nothing of it is there. But for a 412 after which another change is found: that is what a write
            // refused for it looks like, and a request sent twice of which the first was made is not told from it. What it replaced
            // is kept, as above.
            if (!outcome.Made && !outcome.Unknown && !(answer == 412 && late)) Assert.True(server.Replaced.Count == 0 && server.Files.GetValueOrDefault(path) != made, context);
            // Told that it was: it was, once.
            if (outcome.Made) Assert.True(isNew ? late || server.Files.GetValueOrDefault(path) == made : server.Replaced.Count == 1, context);
            if (!changed)
            {
                // Beyond the last request: the write on its own, which works. Of a file gone after an error nobody says why.
                Assert.True(write is "delete" or "proposed removal" && answer is not null ? outcome.Unknown : outcome.Made, context);
                break;
            }
        }
    }

    private static Task ListAsync(Agent a) => a.W.Get<DriveIndexer>().CheckAsync(a.W.Drive, Ct);
}
