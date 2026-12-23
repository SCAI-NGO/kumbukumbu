// SPDX-License-Identifier: AGPL-3.0-or-later
using System.IO.Compression;
using System.Net;
using System.Net.Http.Headers;
using System.Reflection;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Kumbu.Core.Sh;
using Kumbu.Server.Api;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Dav;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using ModelContextProtocol.Server;

namespace Kumbu.Server.Tests.Isolation;

/// <summary>
/// Two accounts that share nothing see nothing of each other: every route, shell command and MCP tool of
/// <see cref="IsolationMatrix"/>, asked with another account's ids, paths and names, answers exactly as for ids, paths and
/// names that don't exist; what spans the caller's vaults holds no word of another's; and nothing of the other account is
/// changed. The same for a former member, whose share was revoked after she used the vault.
/// </summary>
[Collection("app")]
public sealed partial class IsolationMatrixTests(KumbuAppFactory app)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    /// <summary>How another account's things are refused: not found, or not this caller's to do. A route's other status needs its reason in the row: a 400
    /// may have come before the question whose it is. A command or tool says it in words, or lists nothing (0), as for a name that doesn't exist.</summary>
    private static readonly int[] Refused = [0, 1, 401, 403, 404, 409];

    [Fact]
    public async Task Every_route_has_a_row()
    {
        await using var host = IsolationWorld.HostOf(app);
        AssertListed("a route", IsolationMatrix.Routes, Endpoints(host.Services).Keys);
    }

    [Fact]
    public void Every_shell_command_has_a_row() => AssertListed("a shell command", IsolationMatrix.Commands, ShellCommands().Select(c => c.Name));

    /// <summary>A subcommand is a word that its command's usage begins an alternative with: <c>publish ls [path] | add|update &lt;note&gt;</c>.</summary>
    [Fact]
    public void Every_subcommand_has_a_probe()
    {
        var missing = from command in ShellCommands()
                      from alternative in command.Usage.Split(" | ")
                      let words = alternative.Split(' ')
                      from word in words[words[0] == command.Name && words.Length > 1 ? 1 : 0].Split('|')
                      where Subcommand().IsMatch(word) && word != command.Name
                      where !IsolationMatrix.Commands[command.Name].Probes.Any(p => p.Text.StartsWith($"{command.Name} {word}", StringComparison.Ordinal))
                      select $"{command.Name} {word}";
        Assert.Empty(missing);
    }

    [GeneratedRegex("^[a-z][a-z-]+$")]
    private static partial Regex Subcommand();

    [Fact]
    public void Every_tool_has_a_row() => AssertListed("an MCP tool", IsolationMatrix.Tools, McpTools());

    [Fact]
    public void Every_row_without_a_probe_names_tests_that_exist()
    {
        Assert.Empty(IsolationMatrix.Routes.Concat(IsolationMatrix.Tools).Concat(IsolationMatrix.Commands).Where(r => r.Value.Reach == Reach.Elsewhere && !TestName().IsMatch(r.Value.Why!)).Select(r => r.Key));

        var tests = Assembly.GetExecutingAssembly().GetTypes().Select(t => t.Name).ToHashSet();
        var rows = IsolationMatrix.Routes.Concat(IsolationMatrix.Commands).Concat(IsolationMatrix.Tools);
        Assert.Empty(rows.SelectMany(r => TestName().Matches(string.Join(' ', r.Value.Probes.Select(p => p.Blind).Append(r.Value.Why).Append(r.Value.Blind))).Select(m => m.Value)).Where(name => !tests.Contains(name)).Distinct());
    }

    [GeneratedRegex(@"\b[A-Z]\w+Tests\b")]
    private static partial Regex TestName();

    [GeneratedRegex(@"\$([a-zA-Z]+[0-9]?)")]
    private static partial Regex Placeholder();

    private static Dictionary<string, RouteEndpoint> Endpoints(IServiceProvider services) =>
        services.GetRequiredService<EndpointDataSource>().Endpoints.OfType<RouteEndpoint>()
            .SelectMany(e => (e.Metadata.GetMetadata<HttpMethodMetadata>()?.HttpMethods ?? ["*"]).Select(m => (Name: $"{m} {e.RoutePattern.RawText}", Endpoint: e)))
            .GroupBy(e => e.Name).ToDictionary(g => g.Key, g => g.First().Endpoint);

    private static IEnumerable<ICommand> ShellCommands() =>
        new[] { typeof(ICommand).Assembly, typeof(Program).Assembly }.SelectMany(a => a.GetTypes())
            .Where(t => t.IsClass && !t.IsAbstract && typeof(ICommand).IsAssignableFrom(t))
            .Select(t => (ICommand)System.Runtime.CompilerServices.RuntimeHelpers.GetUninitializedObject(t));

    private static IEnumerable<string> McpTools() =>
        typeof(Program).Assembly.GetTypes().SelectMany(t => t.GetMethods(BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Static | BindingFlags.Instance))
            .Select(m => m.GetCustomAttribute<McpServerToolAttribute>()?.Name).OfType<string>();

    private static void AssertListed(string what, IReadOnlyDictionary<string, Row> rows, IEnumerable<string> found)
    {
        var there = found.ToHashSet();
        var missing = there.Except(rows.Keys).Order(StringComparer.Ordinal).ToList();
        var gone = rows.Keys.Except(there).Order(StringComparer.Ordinal).ToList();
        Assert.True(missing.Count == 0, $"{what} without a row in IsolationMatrix: say there what it answers to another account's ids, paths and names: {string.Join(", ", missing)}");
        Assert.True(gone.Count == 0, $"IsolationMatrix has a row for {what} the server doesn't have: {string.Join(", ", gone)}");
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Another_account_reads_and_changes_nothing_of_hers(bool former)
    {
        await using var world = await IsolationWorld.NewAsync(app, former);
        var run = new Run(world, Endpoints(world.Host.Services));

        // What Ada gets for a read, before anyone else asks: else a row that looks at nothing would pass.
        await run.AdaAsync(reads: true);
        await world.SettledAsync();
        var (before, own) = (await world.HersAsync(), await world.OthersOnHersAsync());

        await run.OtherAsync(turn => turn < IsolationMatrix.Last);
        await world.SettledAsync();
        // Before they delete their account, which takes what they had on her vault with it.
        foreach (var (id, now) in (await world.OthersOnHersAsync()).Where(d => own.GetValueOrDefault(d.Key) != d.Value)) run.Wrong.Add($"their own, on what is hers: {id}\n      before: {own.GetValueOrDefault(id)}\n      after:  {now}");
        await run.OtherAsync(turn => turn >= IsolationMatrix.Last);
        await world.SettledAsync();
        var after = await world.HersAsync();
        foreach (var id in before.Keys.Union(after.Keys).Where(id => before.GetValueOrDefault(id) != after.GetValueOrDefault(id)))
        {
            run.Wrong.Add($"changed: {id}\n      before: {before.GetValueOrDefault(id)}\n      after:  {after.GetValueOrDefault(id)}");
        }

        // And that each write tells hers from what doesn't exist, when she asks.
        await run.AdaAsync(reads: false);
        Assert.True(run.Wrong.Count == 0, $"{run.Wrong.Count} rows of the isolation matrix don't hold for {(former ? "a former member" : "a stranger")}:\n  {string.Join("\n  ", run.Wrong)}");
    }

    /// <summary>What was answered: its status (0 of a command that worked, 1 of one that didn't) and its text.</summary>
    private sealed record Answer(int Status, string Text)
    {
        public override string ToString() => $"{Status} {(Text.Length > 400 ? Text[..400] + "…" : Text)}";
    }

    /// <summary>The rows asked as one account.</summary>
    private sealed class Run(IsolationWorld world, Dictionary<string, RouteEndpoint> endpoints)
    {
        public List<string> Wrong { get; } = [];

        private static readonly (IReadOnlyDictionary<string, Row> Table, bool Routes)[] Tables = [(IsolationMatrix.Commands, false), (IsolationMatrix.Tools, false), (IsolationMatrix.Routes, true)];

        /// <summary>The rows of all tables by their turn, as what one takes away another may need.</summary>
        private static IEnumerable<(string Name, Row Row, IReadOnlyDictionary<string, Row> Table)> Rows() =>
            Tables.SelectMany(t => t.Table.Select(r => (r.Key, r.Value, t.Table))).OrderBy(r => r.Value.Turn);

        private static bool IsRead(string route) => route.StartsWith("GET ", StringComparison.Ordinal) || route.StartsWith("HEAD ", StringComparison.Ordinal) || route.StartsWith("PROPFIND ", StringComparison.Ordinal);

        private delegate Task<Answer> Ask(Asker caller, Probe probe, IReadOnlyDictionary<string, string> names);

        public async Task OtherAsync(Func<int, bool> turns)
        {
            foreach (var (name, row, table) in Rows().Where(r => turns(r.Row.Turn)))
            {
                if (table == IsolationMatrix.Commands)
                {
                    await RowAsync(name, row, CommandAsync(name));
                    await RowAsync(name + " (app)", row, (caller, probe, names) => ToolAsync(caller, "sh", CommandLine(caller, probe, names), app: true));
                    await RowAsync(name + " (console)", row, (caller, probe, names) => ConsoleAsync(caller, Fill(probe.Text, caller, names)));
                    continue;
                }

                await RowAsync(name, row, AskOf(name, table));
                // What a key reaches answers to a key as to a session.
                if (table == IsolationMatrix.Routes && row.Turn <= 1 && row.Reach is Reach.Theirs or Reach.Own && name.Contains(" /api/", StringComparison.Ordinal) && endpoints[name].Metadata.GetMetadata<SessionOnlyMetadata>() is null)
                {
                    await RowAsync(name + " (key)", row, (caller, probe, names) => RestAsync(caller, name, probe, names, caller.Key));
                }
            }
        }

        private Ask AskOf(string name, IReadOnlyDictionary<string, Row> table) =>
            table == IsolationMatrix.Commands ? CommandAsync(name)
            : table == IsolationMatrix.Tools ? (caller, probe, names) => ToolAsync(caller, name, JsonNode.Parse(Fill(probe.Text, caller, names))!)
            : (caller, probe, names) => RestAsync(caller, name, probe, names);

        private Ask CommandAsync(string name) => (caller, probe, names) =>
        {
            Assert.StartsWith(name, probe.Text, StringComparison.Ordinal);
            return ToolAsync(caller, "sh", CommandLine(caller, probe, names));
        };

        private object CommandLine(Asker caller, Probe probe, IReadOnlyDictionary<string, string> names) => new { command = Fill(probe.Text, caller, names) };

        private async Task RowAsync(string name, Row row, Ask ask)
        {
            foreach (var probe in row.Probes)
            {
                var hers = await ask(world.Other, probe, world.Theirs);
                var asked = $"{name} · {probe.Text} {probe.Body}";
                switch (probe.As ?? row.Reach)
                {
                    case Reach.Theirs:
                        var nobodys = await ask(world.Other, probe, world.Nobodys);
                        var expected = nobodys with { Text = AsTheirs(nobodys.Text) };
                        if (row.Differs is not null ? !Refuses(hers) || !Refuses(nobodys) : hers != expected) Wrong.Add($"{asked}\n      hers:     {hers}\n      nobody's: {expected}");
                        else if (row.Differs is null && !Refuses(hers, probe.Answers)) Wrong.Add($"{asked}\n      no refusal: {hers}");
                        if (Mark(row, hers, Asked(world.Other, name, probe)) is { } told) Wrong.Add($"{asked}\n      tells {told}: {hers}");
                        break;
                    case Reach.Own:
                        // The console answers 200 to a command that it doesn't have as well.
                        if (hers.Status is not (0 or >= 200 and < 300)) Wrong.Add($"{asked}\n      failed: {hers}");
                        if (Mark(row, hers, Asked(world.Other, name, probe)) is { } mark) Wrong.Add($"{asked}\n      holds {mark}: {hers.Text}");
                        break;
                    case Reach.Admin:
                        if (hers.Status != 403) Wrong.Add($"{asked}\n      not refused: {hers}");
                        break;
                }
            }
        }

        private static bool Refuses(Answer answer, int? status = null) => status is { } s ? answer.Status == s : Refused.Contains(answer.Status);

        /// <summary>What a request itself says of Ada's, and so may be repeated in its answer.</summary>
        private string Asked(Asker caller, string name, Probe probe)
        {
            var space = name.IndexOf(' ');
            var url = space < 0 || name.EndsWith(')') && !name.EndsWith(" (key)", StringComparison.Ordinal) ? probe.Text : Url(name[(space + 1)..].Replace(" (key)", "", StringComparison.Ordinal), probe.Text);
            return Fill($"{url} {probe.Body} {string.Join(' ', probe.Headers?.Values ?? [])}", caller, world.Theirs);
        }

        /// <summary>A word, name or id of Ada's in an answer, but for one the request itself holds.</summary>
        private string? Mark(Row row, Answer answer, string request)
        {
            var text = world.OwnLinks.Aggregate(answer.Text, (t, link) => t.Replace(link, "", StringComparison.Ordinal));
            return world.Marks.Concat(world.Former && row.Names is not null ? [] : world.Names)
                .FirstOrDefault(m => text.Contains(m, StringComparison.OrdinalIgnoreCase) && !request.Contains(m, StringComparison.OrdinalIgnoreCase));
        }

        /// <summary>Each probe as Ada: hers is told from what doesn't exist, else it was refused or found empty for another reason than
        /// whose it is; and one about the caller's own account holds something of hers.</summary>
        public async Task AdaAsync(bool reads)
        {
            foreach (var (name, row, table) in Rows())
            {
                var ask = AskOf(name, table);
                foreach (var probe in row.Probes)
                {
                    var reach = probe.As ?? row.Reach;
                    if (reach is not (Reach.Theirs or Reach.Own) || (probe.Blind ?? (reach == row.Reach ? row.Blind : null)) is not null) continue;
                    if (reads != (table == IsolationMatrix.Routes ? IsRead(name) : reach == Reach.Own)) continue;
                    var hers = await ask(world.Ada, probe, world.Theirs);
                    var asked = $"{name} · {probe.Text} {probe.Body}";
                    if (reach == Reach.Own)
                    {
                        if (Mark(row with { Names = null }, hers, Asked(world.Ada, name, probe)) is null) Wrong.Add($"{asked}: Ada's own answer has nothing of hers either, so it proves nothing: {hers}");
                        continue;
                    }

                    var nobodys = await ask(world.Ada, probe, world.Nobodys);
                    if (hers == nobodys with { Text = AsTheirs(nobodys.Text) }) Wrong.Add($"{asked}: Ada is answered the same for hers and for what doesn't exist, so it proves nothing: {hers}");
                }
            }
        }

        private string AsTheirs(string text)
        {
            foreach (var (name, value) in world.Nobodys.OrderByDescending(n => n.Value.Length)) text = text.Replace(value, world.Theirs[name], StringComparison.Ordinal);
            return text;
        }

        private string Fill(string text, Asker caller, IReadOnlyDictionary<string, string> names) =>
            Placeholder().Replace(text, m => m.Groups[1].Value switch
            {
                "mine" => Asker.Mine,
                "own" => Asker.Own,
                "linking" => Asker.Linking,
                "crate1" => Asker.Crates[0],
                "crate2" => Asker.Crates[1],
                "crate3" => Asker.Crates[2],
                "myConnection" => caller.Connection,
                "skillCode" => world.SkillCode,
                "ownVersion" => OwnVersion(caller, Asker.Own),
                "linkingVersion" => OwnVersion(caller, Asker.Linking),
                "password" => RestClient.Password,
                "me" => caller.Session.Username,
                "ticket" => world.Get<ExportTickets>().Issue(caller.Session.User.Id).Ticket,
                var name => names[name],
            });

        private readonly Dictionary<(Asker, string), string> _ownVersions = [];

        private string OwnVersion(Asker caller, string note) =>
            _ownVersions.TryGetValue((caller, note), out var version) ? version
            : _ownVersions[(caller, note)] = RestClient.Existing(caller.Session.Api, caller.Session.User, caller.Session.UserKey, caller.Session.Session, Asker.Mine).ReadAsync(note).GetAwaiter().GetResult()["version"]!.GetValue<string>();

        private static async Task<Answer> ToolAsync(Asker caller, string tool, object arguments, bool app = false)
        {
            var (isError, text) = await IsolationWorld.McpAsync(caller.Session, app ? caller.App : caller.Key, app ? $"/mcp/c/{caller.Connection}" : "/mcp", tool, arguments);
            return new Answer(isError ? 1 : 0, text);
        }

        private static async Task<Answer> ConsoleAsync(Asker caller, string command)
        {
            using var response = await caller.Session.SendAsync(HttpMethod.Post, "/api/console", new { call = "sh", command });
            var text = await response.Content.ReadAsStringAsync(Ct);
            return new Answer(response.StatusCode == HttpStatusCode.OK ? 0 : (int)response.StatusCode, JsonNode.Parse(text)!["parts"] is JsonArray parts ? string.Join('\n', parts.Select(p => p!["text"]?.GetValue<string>() ?? p.ToJsonString())) : text);
        }

        private async Task<Answer> RestAsync(Asker caller, string route, Probe probe, IReadOnlyDictionary<string, string> names, string? key = null)
        {
            var space = route.IndexOf(' ');
            var method = new HttpMethod(route[..space]);
            var url = Fill(Url(route[(space + 1)..], probe.Text), caller, names);
            var headers = probe.Headers?.ToDictionary(h => h.Key, h => Fill(h.Value, caller, names));
            var body = probe.Body is null ? null : Fill(probe.Body, caller, names);
            using var content = body switch
            {
                null => null,
                ['f', 'o', 'r', 'm', ':', .. var form] => new StringContent(form, Encoding.UTF8, "application/x-www-form-urlencoded"),
                "bytes" => new ByteArrayContent([1, 2, 3]) { Headers = { ContentType = new MediaTypeHeaderValue("application/octet-stream") } } as HttpContent,
                _ => new StringContent(body, Encoding.UTF8, body[0] == '<' ? "application/xml" : "application/json"),
            };
            using var response = url.StartsWith("/dav/", StringComparison.Ordinal) ? await caller.Dav.SendAsync(method, url, content, headers)
                : url.StartsWith("/mcp/", StringComparison.Ordinal) ? await caller.Session.SendAsync(method, url, JsonNode.Parse(body!), url == "/mcp/" ? caller.Key : caller.App, new Dictionary<string, string> { ["Accept"] = "application/json, text/event-stream" })
                : content is null ? await caller.Session.SendAsync(method, url, bearer: key)
                : await caller.Session.SendContentAsync(method, url, content, key);
            var text = response.Content.Headers.ContentType?.MediaType == "application/zip" ? await UnzippedAsync(response.Content) : await response.Content.ReadAsStringAsync(Ct);
            var told = string.Concat(new[] { "ETag", "WWW-Authenticate", "Content-Type", "Content-Disposition", "Kumbu-Content-Type", "Location" }
                .Select(h => response.Headers.TryGetValues(h, out var v) || response.Content.Headers.TryGetValues(h, out v) ? $" [{h}: {string.Join(", ", v)}]" : ""));
            return new Answer((int)response.StatusCode, text + told);
        }

        private static async Task<string> UnzippedAsync(HttpContent content)
        {
            using var zip = new ZipArchive(await content.ReadAsStreamAsync(Ct));
            var text = new StringBuilder();
            foreach (var entry in zip.Entries)
            {
                using var reader = new StreamReader(entry.Open());
                text.AppendLine(entry.FullName).AppendLine(await reader.ReadToEndAsync(Ct));
            }

            return text.ToString();
        }

        /// <summary>A probe's URL: the template with its parts filled in, and a query.</summary>
        private static string Url(string template, string text)
        {
            if (text.StartsWith('/')) return text;
            var at = text.IndexOf('?');
            var parts = (at < 0 ? text : text[..at]).Split('&', StringSplitOptions.RemoveEmptyEntries).Select(p => p.Split('=', 2)).ToDictionary(p => p[0], p => p[1]);
            var url = Regex.Replace(template, @"\{\**(\w+)\}", m => parts.GetValueOrDefault(m.Groups[1].Value) ?? m.Groups[1].Value switch
            {
                "vault" => "$vault",
                "path" when template.StartsWith("/dav/", StringComparison.Ordinal) => "$vault/$note",
                "path" => "$note",
                "id" => "$user",
                "cap" => "embeddings",
                var part => throw new InvalidOperationException($"{template}: the row says no {part}."),
            });
            return at < 0 ? url : url + text[at..];
        }
    }
}
