// SPDX-License-Identifier: AGPL-3.0-or-later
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
using ModelContextProtocol.Protocol;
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
    public void Every_route_has_a_row() => AssertListed("a route", IsolationMatrix.Routes, Endpoints().Keys);

    [Fact]
    public void Every_shell_command_has_a_row() => AssertListed("a shell command", IsolationMatrix.Commands, ShellCommands());

    [Fact]
    public void Every_tool_has_a_row() => AssertListed("an MCP tool", IsolationMatrix.Tools, McpTools());

    [Fact]
    public void Every_row_without_a_probe_names_tests_that_exist()
    {
        var tests = Assembly.GetExecutingAssembly().GetTypes().Select(t => t.Name).ToHashSet();
        var rows = IsolationMatrix.Routes.Concat(IsolationMatrix.Commands).Concat(IsolationMatrix.Tools);
        Assert.Empty(rows.SelectMany(r => TestName().Matches($"{r.Value.Why} {r.Value.Blind}").Select(m => m.Value)).Where(name => !tests.Contains(name)).Distinct());
    }

    [GeneratedRegex(@"\b[A-Z]\w+Tests\b")]
    private static partial Regex TestName();

    [GeneratedRegex(@"\$([a-zA-Z]+[0-9]?)")]
    private static partial Regex Placeholder();

    private Dictionary<string, RouteEndpoint> Endpoints() =>
        app.PublicApi.Services.GetRequiredService<EndpointDataSource>().Endpoints.OfType<RouteEndpoint>()
            .SelectMany(e => (e.Metadata.GetMetadata<HttpMethodMetadata>()?.HttpMethods ?? ["*"]).Select(m => (Name: $"{m} {e.RoutePattern.RawText}", Endpoint: e)))
            .GroupBy(e => e.Name).ToDictionary(g => g.Key, g => g.First().Endpoint);

    private static IEnumerable<string> ShellCommands() =>
        new[] { typeof(ICommand).Assembly, typeof(Program).Assembly }.SelectMany(a => a.GetTypes())
            .Where(t => t.IsClass && !t.IsAbstract && typeof(ICommand).IsAssignableFrom(t))
            .Select(t => ((ICommand)System.Runtime.CompilerServices.RuntimeHelpers.GetUninitializedObject(t)).Name);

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
        var run = new Run(world, Endpoints());

        // What Ada gets for a read, before anyone else asks: else a row that looks at nothing would pass.
        await run.AdaAsync(reads: true);
        await world.SettledAsync();
        var before = await world.HersAsync();

        await run.OtherAsync();
        await world.SettledAsync();
        var after = await world.HersAsync();
        foreach (var id in before.Keys.Union(after.Keys).Where(id => before.GetValueOrDefault(id) != after.GetValueOrDefault(id)))
        {
            run.Wrong.Add($"changed: {id}\n      before: {before.GetValueOrDefault(id)}\n      after:  {after.GetValueOrDefault(id)}");
        }

        // And that each write would have worked for her, or at least got past the question whose it is.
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

        /// <summary>What the one who asks was answered to each row's first probe, with Ada's names.</summary>
        private readonly Dictionary<string, Answer> _others = [];

        private readonly Dictionary<string, Answer> _adas = [];

        private static IEnumerable<(string Name, Row Row)> Rows(IReadOnlyDictionary<string, Row> table) => table.Select(r => (r.Key, r.Value)).OrderBy(r => r.Value.Turn);

        private static bool IsRead(string route) => route.StartsWith("GET ", StringComparison.Ordinal) || route.StartsWith("HEAD ", StringComparison.Ordinal) || route.StartsWith("PROPFIND ", StringComparison.Ordinal);

        public async Task OtherAsync()
        {
            foreach (var (name, row) in Rows(IsolationMatrix.Commands)) await RowAsync(name, row, (probe, names) => ShellAsync(world.Other, Fill(probe.Text, world.Other, names)));
            foreach (var (name, row) in Rows(IsolationMatrix.Tools)) await RowAsync(name, row, (probe, names) => ToolAsync(world.Other, name, Fill(probe.Text, world.Other, names)));
            foreach (var (route, row) in Rows(IsolationMatrix.Routes))
            {
                await RowAsync(route, row, (probe, names) => RestAsync(world.Other, route, probe, names));
                // What a key reaches answers to a key as to a session.
                if (row.Turn <= 1 && row.Reach is Reach.Theirs or Reach.Own && route.Contains(" /api/", StringComparison.Ordinal) && endpoints[route].Metadata.GetMetadata<SessionOnlyMetadata>() is null)
                {
                    await RowAsync(route + " (key)", row, (probe, names) => RestAsync(world.Other, route, probe, names, world.Other.Key));
                }
            }
        }

        private async Task RowAsync(string name, Row row, Func<Probe, IReadOnlyDictionary<string, string>, Task<Answer>> ask)
        {
            foreach (var probe in row.Probes)
            {
                var hers = await ask(probe, world.Theirs);
                _others.TryAdd(name, hers);
                var asked = $"{name} · {probe.Text} {probe.Body}";
                switch (probe.As ?? row.Reach)
                {
                    case Reach.Theirs:
                        var nobodys = await ask(probe, world.Nobodys);
                        var expected = nobodys with { Text = AsTheirs(nobodys.Text) };
                        if (row.Differs is not null ? !Refuses(hers) || !Refuses(nobodys) : hers != expected) Wrong.Add($"{asked}\n      hers:     {hers}\n      nobody's: {expected}");
                        else if (row.Differs is null && !Refuses(hers, probe.Answers)) Wrong.Add($"{asked}\n      no refusal: {hers}");
                        break;
                    case Reach.Own:
                        if (hers.Status is not (0 or >= 200 and < 300)) Wrong.Add($"{asked}\n      failed: {hers}");
                        if (Mark(row, hers, probe.Text) is { } mark) Wrong.Add($"{asked}\n      holds {mark}: {hers.Text}");
                        break;
                    case Reach.Admin:
                        if (hers.Status != 403) Wrong.Add($"{asked}\n      not refused: {hers}");
                        break;
                }
            }
        }

        private static bool Refuses(Answer answer, int? status = null) => status is { } s ? answer.Status == s : Refused.Contains(answer.Status);

        /// <summary>A word, name or id of Ada's in an answer, but for one the request itself holds.</summary>
        private string? Mark(Row row, Answer answer, string request)
        {
            var text = answer.Text.Replace(world.OwnLink, "", StringComparison.Ordinal);
            return world.Marks.Concat(world.Former && row.Names is not null ? [] : world.Names)
                .FirstOrDefault(m => text.Contains(m, StringComparison.OrdinalIgnoreCase) && !request.Contains(m, StringComparison.OrdinalIgnoreCase));
        }

        /// <summary>Each row's first probe as Ada: she isn't answered as the other was, and a row about the caller's own account
        /// holds something of hers.</summary>
        public async Task AdaAsync(bool reads)
        {
            if (reads)
            {
                foreach (var (name, row) in Rows(IsolationMatrix.Commands).Where(r => r.Row.Reach == Reach.Own)) Shows(name, row, await ShellAsync(world.Ada, Fill(row.Probes[0].Text, world.Ada, world.Theirs)));
                foreach (var (route, row) in Rows(IsolationMatrix.Routes).Where(r => IsRead(r.Name) && r.Row.Reach is Reach.Theirs or Reach.Own))
                {
                    var answer = await RestAsync(world.Ada, route, row.Probes[0], world.Theirs);
                    if (row.Reach == Reach.Own) Shows(route, row, answer);
                    else _adas[route] = answer;
                }

                return;
            }

            foreach (var (route, answer) in _adas) Differs(route, IsolationMatrix.Routes[route], answer);
            foreach (var (name, row) in Rows(IsolationMatrix.Commands).Where(r => r.Row.Reach == Reach.Theirs)) Differs(name, row, await ShellAsync(world.Ada, Fill(row.Probes[0].Text, world.Ada, world.Theirs)));
            foreach (var (name, row) in Rows(IsolationMatrix.Tools).Where(r => r.Row.Reach == Reach.Theirs)) Differs(name, row, await ToolAsync(world.Ada, name, Fill(row.Probes[0].Text, world.Ada, world.Theirs)));
            foreach (var (route, row) in Rows(IsolationMatrix.Routes).Where(r => !IsRead(r.Name) && r.Row.Reach == Reach.Theirs)) Differs(route, row, await RestAsync(world.Ada, route, row.Probes[0], world.Theirs));
        }

        private void Shows(string name, Row row, Answer answer)
        {
            if (row.Blind is null && Mark(row with { Names = null }, answer, row.Probes[0].Text) is null) Wrong.Add($"{name}: Ada's own answer has nothing of hers either, so the row proves nothing: {answer}");
        }

        private void Differs(string name, Row row, Answer answer)
        {
            if (row.Blind is null && _others[name] == answer) Wrong.Add($"{name}: Ada is answered as the other was, so the row proves nothing: {answer}");
        }

        private string AsTheirs(string text)
        {
            foreach (var (name, value) in world.Nobodys.OrderByDescending(n => n.Value.Length)) text = text.Replace(value, world.Theirs[name], StringComparison.Ordinal);
            return text;
        }

        private string Fill(string text, Asker caller, IReadOnlyDictionary<string, string> names) =>
            Placeholder().Replace(text, m => m.Groups[1].Value switch
            {
                "mine" => caller.Mine,
                "own" => caller.Own,
                "ownVersion" => _ownVersions.TryGetValue(caller, out var v) ? v : _ownVersions[caller] = OwnVersion(caller),
                "password" => RestClient.Password,
                "me" => caller.Session.Username,
                "ticket" => world.Get<ExportTickets>().Issue(caller.Session.User.Id).Ticket,
                var name => names[name],
            });

        private readonly Dictionary<Asker, string> _ownVersions = [];

        private static string OwnVersion(Asker caller) =>
            RestClient.Existing(caller.Session.Api, caller.Session.User, caller.Session.UserKey, caller.Session.Session, caller.Mine).ReadAsync(caller.Own).GetAwaiter().GetResult()["version"]!.GetValue<string>();

        private static async Task<Answer> ShellAsync(Asker caller, string command)
        {
            var (isError, text) = await caller.Session.ShAsync(command, caller.Key);
            return new Answer(isError ? 1 : 0, text);
        }

        private static async Task<Answer> ToolAsync(Asker caller, string tool, string arguments)
        {
            var args = JsonSerializer.Deserialize<Dictionary<string, object?>>(arguments)!;
            var result = await caller.Session.ToolAsync(tool, args, caller.Key);
            return new Answer(result.IsError == true ? 1 : 0, string.Join('\n', result.Content.OfType<TextContentBlock>().Select(c => c.Text)));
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
                : url.StartsWith("/mcp/", StringComparison.Ordinal) ? await caller.Session.SendContentAsync(method, url, content!, caller.Key)
                : content is null ? await caller.Session.SendAsync(method, url, bearer: key)
                : await caller.Session.SendContentAsync(method, url, content, key);
            var text = await response.Content.ReadAsStringAsync(Ct);
            var told = string.Concat(new[] { "ETag", "WWW-Authenticate", "Content-Type", "Content-Disposition" }
                .Select(h => response.Headers.TryGetValues(h, out var v) || response.Content.Headers.TryGetValues(h, out v) ? $" [{h}: {string.Join(", ", v)}]" : ""));
            return new Answer((int)response.StatusCode, text + told);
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
