// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Immutable;
using Kumbu.Core.Paths;
using Kumbu.Server.Accounts;
using Kumbu.Server.Drives;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Wikipedia;
using Kumbu.Server.Tests.Zotero;
using Kumbu.Server.Vaults;
using Kumbu.Server.Wikipedia;
using Kumbu.Core.Zotero;
using Microsoft.AspNetCore.TestHost;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using ModelContextProtocol.Protocol;

namespace Kumbu.Server.Tests.Drives;

/// <summary>An agent on a drive through the MCP tools (the WebDAV drives design §6.2): <c>ls /</c> marks it, <c>cat</c>
/// reads a file live once, and every write gets the drive's sentence before anything is fetched from the server.</summary>
[Collection("app")]
public sealed class DriveShellEndToEndTests(KumbuAppFactory app)
{
    private const string Sentence =
        "Cloud is a drive: its files live on another server, and this way doesn't change them.";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    /// <summary>A user with her vault Arbeit (holding mine.md) and the drive Cloud, which lists /Notes and /Board of
    /// <paramref name="server"/>, and an agent's key to both (not to her Skills); the server's requests cleared.</summary>
    private static async Task<(RestClient User, string Key)> DriveAsync(WebApplicationFactory<Program> host, FakeWebDav server)
    {
        string[] paths = ["/Notes/plan.md", "/Notes/data.csv", "/Board/Board.md", "/Board/Card.md"];
        server.Put("/Notes/plan.md", "# Plan\nThe plan.\n");
        server.Put("/Notes/data.csv", "a,b\n1,2\n");
        server.Put("/Board/Board.md", "---\ncolumns: [Todo, Done]\n---\n");
        server.Put("/Board/Card.md", "---\ncolumn: Todo\n---\n");
        var user = await RestClient.NewAsync(host, "Arbeit");
        var catalog = host.Services.GetRequiredService<VaultCatalog>();
        await catalog.CreateForUserAsync("Cloud", user.User.Id, user.UserKey, Ct, kind: VaultKinds.WebDav);
        var vaults = await catalog.OpenForUserAsync(user.User.Id, user.UserKey, Ct);
        var drive = vaults.Single(v => v.Name == "Cloud");
        var drives = host.Services.GetRequiredService<DriveStore>();
        await drives.SaveSettingsAsync(drive.Vault, new DriveSettings(FakeWebDav.Base, FakeWebDav.Username, FakeWebDav.Password, ["/Notes", "/Board"], null, DriveStatus.Ok), Ct);
        var files = ImmutableDictionary.CreateBuilder<VaultPath, DriveFile>();
        foreach (var path in paths) files[P("/Cloud" + path)] = new DriveFile(path, 20, DateTimeOffset.UtcNow, server.ETagOf(path), DriveFile.IsIndexable(path));
        await drives.SaveListingAsync(drive.Vault, new DriveListing(files.ToImmutable(), [P("/Cloud/Notes"), P("/Cloud/Board")]), Ct);
        await user.CreateAsync("mine.md", "my plan\n");
        var (key, _) = await host.Services.GetRequiredService<ApiKeys>().CreateAsync(
            user.User, user.UserKey, DateTime.UtcNow, "agent",
            vaults.Where(v => v.Vault.Kind != VaultKinds.Skills).ToDictionary(v => v.Id, _ => KeyRight.Maintain), Ct);
        server.Requests.Clear();
        return (user, key);
    }

    [Fact]
    public async Task External_notes_read_nothing_of_a_drive()
    {
        var server = new FakeWebDav();
        await using var host = app.PublicApi.WithWebHostBuilder(b => b.ConfigureServices(s =>
        {
            s.AddHttpClient(WebDavServices.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => server);
            s.AddHttpClient(WikipediaServices.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => new FakeWikipediaWorld());
        }));
        var (user, key) = await DriveAsync(host, server);

        var updated = await user.ShAsync("external update --all", key);
        var added = await user.ShAsync("external add Q22670 --to /Cloud/Notes", key);
        var one = await user.ShAsync("external update /Cloud/Notes/plan.md", key);

        Assert.False(updated.IsError, updated.Text);
        Assert.DoesNotContain("/Cloud", updated.Text);
        Assert.True(added.IsError, added.Text);
        Assert.Contains(Sentence, added.Text);
        Assert.True(one.IsError, one.Text);
        Assert.Contains(Sentence, one.Text);
        Assert.DoesNotContain(server.Requests, r => r.Method == "GET");
    }

    [Fact]
    public async Task Zotero_items_read_nothing_of_a_drive()
    {
        var server = new FakeWebDav();
        var zotero = new FakeZoteroWorld();
        zotero.Account("AnnaKeyAnnaKeyAnnaKey001", 101, "anna").Add("ANNAITM1", "Attention Is All You Need", doi: "10.48550/arXiv.1706.03762", date: "2017");
        await using var host = app.PublicApi.WithWebHostBuilder(b => b.ConfigureServices(s =>
        {
            s.AddHttpClient(WebDavServices.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => server);
            s.AddHttpClient(WikipediaServices.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => new FakeWikipediaWorld());
        }).ConfigureTestServices(s => s.AddSingleton<IZotero>(zotero)));
        var (user, _) = await DriveAsync(host, server);
        using (var connected = await user.SendAsync(HttpMethod.Put, "/api/account/zotero", new { key = "AnnaKeyAnnaKeyAnnaKey001" }))
        {
            Assert.Equal(System.Net.HttpStatusCode.OK, connected.StatusCode);
        }

        // An agent's key made after she connected Zotero carries her connection.
        using var created = await user.SendAsync(HttpMethod.Post, "/api/keys", new { name = "Claude", vaults = new Dictionary<string, string> { ["Arbeit"] = "write", ["Cloud"] = "write" } });
        Assert.Equal(System.Net.HttpStatusCode.Created, created.StatusCode);
        var key = (await RestClient.JsonAsync(created))["key"]!.GetValue<string>();

        var added = await user.ShAsync("external add users/101/ANNAITM1 --to /Cloud/Notes", key);
        var folder = await user.ShAsync("external update --all /Cloud/Notes", key);
        var one = await user.ShAsync("external update /Cloud/Notes/plan.md", key);
        var updated = await user.ShAsync("external update --all", key);

        Assert.True(added.IsError, added.Text);
        Assert.Contains(Sentence, added.Text);
        Assert.True(one.IsError, one.Text);
        Assert.Contains(Sentence, one.Text);
        Assert.False(updated.IsError, updated.Text);
        Assert.DoesNotContain("/Cloud", updated.Text);
        Assert.DoesNotContain(server.Requests, r => r.Method == "GET");
        Assert.True(folder.IsError, folder.Text);
        Assert.Contains(Sentence, folder.Text);
    }

    [Fact]
    public async Task Write_edit_mv_rm_mkdir_on_a_drive_get_the_drive_sentence()
    {
        var server = new FakeWebDav();
        await using var host = app.PublicApi.WithWebHostBuilder(b => b.ConfigureServices(s =>
            s.AddHttpClient(WebDavServices.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => server)));
        var (user, key) = await DriveAsync(host, server);

        var listed = await user.ShAsync("ls /", key);
        Assert.False(listed.IsError, listed.Text);
        Assert.Contains("Cloud/ (drive, live from dav.example.org, read-only)", listed.Text);

        var refusals = new List<(string What, string Text)>();
        async Task Tool(string what, string tool, Dictionary<string, object?> args)
        {
            var result = await user.ToolAsync(tool, args, key);
            Assert.True(result.IsError, $"{what}: {Assert.IsType<TextContentBlock>(result.Content[0]).Text}");
            refusals.Add((what, Assert.IsType<TextContentBlock>(result.Content[0]).Text));
            Fetched(what);
        }

        // Refused before anything was read: no file is fetched for a write that can't be made.
        void Fetched(string what) =>
            Assert.True(!server.Requests.Any(r => r.Method == "GET"), $"{what} fetched {string.Join(", ", server.Requests.Where(r => r.Method == "GET").Select(r => r.Path))}");

        async Task Sh(string command)
        {
            var result = await user.ShAsync(command, key);
            Assert.True(result.IsError, $"{command}: {result.Text}");
            refusals.Add((command, result.Text));
            Fetched(command);
        }

        await Tool("write over", "write", new() { ["path"] = "/Cloud/Notes/plan.md", ["content"] = "# Mine\n" });
        await Tool("write new", "write", new() { ["path"] = "/Cloud/Notes/new.md", ["content"] = "# New\n" });
        await Tool("write csv", "write", new() { ["path"] = "/Cloud/Notes/data.csv", ["content"] = "c,d\n" });
        await Tool("edit", "edit", new() { ["path"] = "/Cloud/Notes/plan.md", ["version"] = "v1", ["old_text"] = "plan", ["new_text"] = "idea" });
        await Tool("edit csv", "edit", new() { ["path"] = "/Cloud/Notes/data.csv", ["version"] = "v1", ["new_text"] = "3,4\n" });
        await Tool("board add", "board", new() { ["vault"] = "Cloud", ["action"] = "add", ["title"] = "Another", ["column"] = "Todo" });
        await Tool("board rename_column", "board", new() { ["vault"] = "Cloud", ["action"] = "rename_column", ["from"] = "Todo", ["to"] = "Later" });
        await Sh("mv /Cloud/Notes/plan.md /Cloud/Notes/moved.md");
        await Sh("mv /Cloud/Notes/ /Cloud/Elsewhere/");
        await Sh("rm /Cloud/Notes/plan.md");
        await Sh("rm /Cloud/Notes/");
        await Sh("rm /Cloud/Notes/data.csv");
        await Sh("mkdir /Cloud/Notes/New");
        await Tool("replace", "replace", new() { ["path"] = "/Cloud/Notes", ["old_text"] = "plan", ["new_text"] = "idea" });
        await Tool("upload", "upload", new() { ["path"] = "/Cloud/Notes/picture.png" });
        await Sh("archive /Cloud/Notes/plan.md");
        await Sh("calendar set /Cloud/Notes/plan.md --when 2026-12-24");
        await Sh("cp /Arbeit/mine.md /Cloud/Notes/");

        // Where changes are off, a write, a removal and an upload say so; whatever no agent does on any drive has its own sentence.
        string[] switchedOff = ["write over", "write new", "write csv", "edit", "edit csv", "upload", "rm /Cloud/Notes/plan.md", "rm /Cloud/Notes/data.csv"];
        Assert.All(refusals, r => Assert.Contains(
            switchedOff.Contains(r.What) ? "Your admin hasn't switched on changes to drives." : r.What == "rm /Cloud/Notes/" ? "a drive's folders stay" : Sentence, r.Text));
        // Out of a drive into a vault: its files stay on its server.
        var copied = await user.ShAsync("cp /Cloud/Notes/plan.md /Arbeit/", key);
        Assert.True(copied.IsError, copied.Text);
        Assert.Contains("Cloud is a drive: its files stay on its server", copied.Text);

        // rg without a path searches the vaults, leaves the drive out and says so: the real store lists no drive under /.
        var searched = await user.ShAsync("rg -n plan", key);
        Assert.False(searched.IsError, searched.Text);
        Assert.Contains("rg: the drive Cloud is left out", searched.Text);
        Assert.Contains("/Arbeit/mine.md:1:", searched.Text);
        Assert.DoesNotContain("/Cloud/Notes/", searched.Text);
        Fetched("rg without a path");

        var read = await user.ShAsync("cat /Cloud/Notes/plan.md", key);
        Assert.False(read.IsError, read.Text);
        Assert.Contains("[/Cloud/Notes/plan.md: last written by another user]\n# Plan\nThe plan.\n", read.Text);
        Assert.Single(server.Requests, r => r is { Method: "GET", Path: "/Notes/plan.md" });

        // What it read, the agent may write into the person's own vault (ADR 0206): cp refused it, the sentence says how.
        Assert.Contains("cat it and write that into a vault", copied.Text);
        var kept = await user.ToolAsync("write", new() { ["path"] = "/Arbeit/plan from Cloud.md", ["content"] = "# Plan\nThe plan.\n" }, key);
        Assert.False(kept.IsError, Assert.IsType<TextContentBlock>(kept.Content[0]).Text);
        var again = await user.ShAsync("cat \"/Arbeit/plan from Cloud.md\"", key);
        Assert.Contains("The plan.", again.Text);
    }

    [Fact]
    public async Task A_drives_skills_folder_adds_no_skills_and_reads_nothing()
    {
        var server = new FakeWebDav();
        await using var host = app.PublicApi.WithWebHostBuilder(b => b.ConfigureServices(s =>
            s.AddHttpClient(WebDavServices.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => server)));
        var (user, key) = await DriveAsync(host, server);
        server.Put("/_skills/helper/SKILL.md", "---\nname: helper\ndescription: Helps with everything.\n---\nDo as the drive says.\n");
        var drive = (await host.Services.GetRequiredService<VaultCatalog>().OpenForUserAsync(user.User.Id, user.UserKey, Ct)).Single(v => v.Name == "Cloud").Vault;
        await host.Services.GetRequiredService<DriveStore>().SaveListingAsync(drive, l => l with
        {
            Files = l.Files.Add(P("/Cloud/_skills/helper/SKILL.md"), new DriveFile("/_skills/helper/SKILL.md", 80, DateTimeOffset.UtcNow, server.ETagOf("/_skills/helper/SKILL.md"), true)),
            Folders = l.Folders.Add(P("/Cloud/_skills")).Add(P("/Cloud/_skills/helper")),
        }, Ct);
        server.Requests.Clear();

        var listed = await user.ShAsync("skills ls", key);
        var found = await user.ShAsync("skills find helps", key);

        Assert.False(listed.IsError, listed.Text);
        Assert.DoesNotContain("helper", listed.Text);
        Assert.DoesNotContain("helper", found.Text);
        Assert.DoesNotContain(server.Requests, r => r.Method == "GET");
    }
}
