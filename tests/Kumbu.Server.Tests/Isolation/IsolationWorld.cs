// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Runtime.CompilerServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Kumbu.Core.AgentTasks;
using Kumbu.Core.Zotero;
using Kumbu.Server.Accounts;
using Kumbu.Server.Ai;
using Kumbu.Server.Ai.Documents;
using Kumbu.Server.Api;
using Kumbu.Server.Attachments;
using Kumbu.Server.Drives;
using Kumbu.Server.Search;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Attachments;
using Kumbu.Server.Tests.Dav;
using Kumbu.Server.Tests.Drives;
using Kumbu.Server.Tests.OAuth;
using Kumbu.Server.Tests.Sharing;
using Kumbu.Server.Tests.Wikipedia;
using Kumbu.Server.Tests.Zotero;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging;
using ModelContextProtocol.Protocol;
using MongoDB.Bson;
using MongoDB.Bson.IO;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Isolation;

/// <summary>Someone the matrix asks as: a session, an API key, an app's connection with its token, and a WebDAV share, for every
/// vault she opened when they were made; and the names of what is her own: a vault, and in it a note and one with links to Ada's.</summary>
internal sealed record Asker(RestClient Session, string Key, string Connection, string App, DavClient Dav)
{
    /// <summary>Of the same name as a vault of Ada's, with a note at the same path: what is kept by name would mix them up.</summary>
    public const string Mine = "Speicher";

    public const string Own = "Regal.md";

    public const string Linking = "Verweis.md";

    /// <summary>One for each way to move a note.</summary>
    public static readonly string[] Crates = ["Kiste-1.md", "Kiste-2.md", "Kiste-3.md"];
}

/// <summary>
/// One server with everything an account can hold, for <see cref="IsolationMatrix"/>: <b>Ada</b> owns it all (notes, files, a
/// board, a drive, keys, connections, shares, proposals, jobs, publications …), <see cref="Theirs"/> names each of her things
/// by a placeholder, and <see cref="Nobodys"/> names things of the same shape that don't exist. The <see cref="Asker"/> is
/// either a stranger, who never shared anything with her, or a former member of her vault, whose share was revoked after she
/// had used it: with keys, a connection, a WebDAV share, watches, favourites and a remembered search on it.
/// </summary>
internal sealed partial class IsolationWorld : IAsyncDisposable
{
    /// <summary>Words that stand in Ada's content alone, by where: a note, a task, a tag, an earlier version, the trash, her
    /// drive, a card, a document's draft.</summary>
    private static readonly string[] Words =
        ["Quittenmus", "erbstueck", "Mirabellengeist", "Holunderrausch", "Zwetschkenknoedel", "Kellerassel", "Schlehenfeuer", "Dachbodenfund", "Berberitzenlikoer"];

    private const string ZoteroKey = "ada0ada0ada0ada0ada0ada0";

    private readonly WebApplicationFactory<Program> _host;

    private IsolationWorld(WebApplicationFactory<Program> host) => _host = host;

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    public WebApplicationFactory<Program> Host => _host;

    public Asker Ada { get; private set; } = null!;

    public Asker Other { get; private set; } = null!;

    private string _otherUser = "";

    /// <summary>Whether <see cref="Other"/> was a member of Ada's vault: then she knows its name and Ada's.</summary>
    public bool Former { get; private set; }

    /// <summary>What a placeholder stands for among Ada's things.</summary>
    public Dictionary<string, string> Theirs { get; } = [];

    /// <summary>The same shapes, naming nothing anywhere.</summary>
    public Dictionary<string, string> Nobodys { get; } = [];

    /// <summary>Words, names and ids of hers that no answer to <see cref="Other"/> may hold.</summary>
    public IReadOnlyList<string> Marks { get; private set; } = [];

    /// <summary>Her name and her vault's, and the vault's id: a former member may be told them where a row says so
    /// (<see cref="Row.Names"/>), as she is told what she lost.</summary>
    public IReadOnlyList<string> Names { get; private set; } = [];

    /// <summary>The links to Ada's notes in <see cref="Asker.Linking"/>, which are the asker's own words.</summary>
    public IReadOnlyList<string> OwnLinks => [.. new[] { "Briefe/Siegel.md", Theirs["note"] }.Select(path => $"{RestClient.Origin}/n/{Theirs["vaultId"]}/{path}")];

    private string Linking => $"# Verweis\n\n{string.Join("\n\n", OwnLinks)}\n";

    /// <summary>The code of the skill Ada shares by link, which she gave the asker.</summary>
    public string SkillCode { get; private set; } = "";

    public T Get<T>() where T : notnull => _host.Services.GetRequiredService<T>();

    public async ValueTask DisposeAsync() => await _host.DisposeAsync();

    /// <summary>A provider with Anthropic's models that answers every call with a word of its own.</summary>
    private sealed class Writer : ILlmProvider
    {
        private readonly AnthropicProvider _real = new();

        public string Id => _real.Id;

        public string Name => _real.Name;

        public string KeyUrl => _real.KeyUrl;

        public Task<Kumbu.Server.Ai.KeyCheck> CheckKeyAsync(string key, CancellationToken ct) => Task.FromResult(Kumbu.Server.Ai.KeyCheck.Good);

        public Task<IReadOnlyList<string>> ListModelsAsync(string key, CancellationToken ct) => Task.FromResult<IReadOnlyList<string>>(["claude-haiku-5-5", "claude-sonnet-5-5"]);

        public async IAsyncEnumerable<LlmEvent> StreamAsync(LlmCall call, string key, [EnumeratorCancellation] CancellationToken ct)
        {
            await Task.CompletedTask;
            yield return LlmEvent.Delta("Dachbodenfund");
            yield return LlmEvent.Done("end_turn", 10, 3);
        }
    }

    /// <summary>The drives' servers: a WebDAV server, and a Nextcloud whose sign-in is asked for.</summary>
    private sealed class Servers(FakeWebDav dav, FakeNextcloud cloud) : HttpMessageHandler
    {
        private readonly HttpMessageInvoker _dav = new(dav, disposeHandler: false);

        private readonly HttpMessageInvoker _cloud = new(cloud, disposeHandler: false);

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            (request.RequestUri!.Host == FakeNextcloud.Instance.Host ? _cloud : _dav).SendAsync(request, cancellationToken);
    }

    [GeneratedRegex(@"\(proposal ([0-9a-f]{24}), 1 file\)")]
    private static partial Regex ProposalId();

    [GeneratedRegex("/api/agent-upload/([^\\s']+)")]
    private static partial Regex UploadToken();

    [GeneratedRegex(@"version of \S+: ([0-9a-f]+)")]
    private static partial Regex VersionLine();

    /// <summary>A server with every feature on that maps routes, commands or tools.</summary>
    public static WebApplicationFactory<Program> HostOf(KumbuAppFactory app)
    {
        var dav = new FakeWebDav();
        dav.Put("/Notes/Rezept.md", "# Rezept\nZwetschkenknoedel.\n");
        dav.Put("/Notes/Foto.jpg", "not really a picture");
        var encyclopedia = new FakeWikipediaWorld();
        encyclopedia.Add("de", "Quitte", "Q43300", FakeWikipediaWorld.Html("Die Quitte ist ein Baum."), "Obstbaum");
        var library = new FakeZoteroWorld();
        library.Account(ZoteroKey, 101, "ada").Add("ADAITEM1", "Über Obst", date: "2017");
        return app.PublicApi.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Mounts:WebDav", "true");
            b.UseSetting("Kumbu:Drives:Writing", "true");
            b.UseSetting("Kumbu:Providers:SealingKey", Convert.ToBase64String(Enumerable.Repeat((byte)9, 32).ToArray()));
            b.UseSetting("Kumbu:AiActions:Enabled", "true");
            b.UseSetting("Kumbu:Filters:Enabled", "true");
            b.UseSetting("Kumbu:Voice:Enabled", "true");
            b.UseSetting("Kumbu:Voice:Byok", "true");
            b.UseSetting("Kumbu:Curl:Enabled", "true");
            b.UseSetting("Kumbu:Curl:Key", Convert.ToBase64String(Enumerable.Repeat((byte)7, 32).ToArray()));
            b.ConfigureTestServices(s =>
            {
                s.AddHttpClient(WebDavServices.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => new Servers(dav, new FakeNextcloud()));
                s.AddSingleton(sp => new WebDavClient(sp.GetRequiredService<IHttpClientFactory>(), sp.GetRequiredService<ILogger<WebDavClient>>()) { ETagSettles = TimeSpan.Zero });
                s.AddHttpClient(Kumbu.Server.Wikipedia.WikipediaServices.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => encyclopedia);
                s.AddSingleton<IZotero>(library);
                // The matrix gives the caller's password more often than a person would.
                s.AddSingleton(new AccountLimits(AccountLimits.RedeemFailuresPerNetwork, AccountLimits.RedeemFailuresPerServer, passwordChecksPerUsername: 1_000));
                s.RemoveAll<ILlmProvider>().AddSingleton<ILlmProvider>(new Writer());
            });
        });
    }

    public static async Task<IsolationWorld> NewAsync(KumbuAppFactory app, bool former)
    {
        var host = HostOf(app);
        var world = new IsolationWorld(host) { Former = former };
        try
        {
            await world.BuildAsync();
        }
        catch
        {
            await host.DisposeAsync();
            throw;
        }

        return world;
    }

    private async Task BuildAsync()
    {
        var ada = await RestClient.NewAsync(_host, vault: "Nachlass");
        var vaultId = await ada.VaultIdAsync();
        var t = Theirs;
        t["vault"] = ada.Vault;
        t["vaultId"] = vaultId;
        t["user"] = ada.User.Id;
        t["username"] = ada.Username;

        // Notes and files.
        await ada.CreateAsync("Briefe/Siegel.md", "# Siegel\n\nHolunderrausch\n");
        t["note"] = "Briefe/Geheimrat.md";
        var first = await ada.CreateAsync(t["note"], "# Geheimrat\n\nMirabellengeist\n");
        using (var saved = await ada.SendAsync(HttpMethod.Put, ada.Url(t["note"]), new
        {
            content = "---\nwhen: 2037-03-04\nmood: Quittenmus\nschlehenmass: 3\n---\n# Geheimrat\n\nQuittenmus #erbstueck\n\n- [ ] Quittenmus kochen\n\n> [!question] Woher das Quittenmus?\n\nSiehe [[Vetter]], [[Unauffindbar]] und ![[Wappen.png]]\n",
            version = first,
        }))
        {
            t["noteVersion"] = (await OkAsync(saved))["version"]!.GetValue<string>();
        }

        t["note2"] = "Briefe/Vetter.md";
        await ada.CreateAsync(t["note2"], "# Vetter\n\nDer Geheimrat mag Quittenmus. [[Geheimrat]] #erbstueck\n");
        t["file"] = "Briefe/Wappen.png";
        t["fileVersion"] = await ada.CreateFileAsync(t["file"], FileApiTests.Png(4, 4));
        t["pdf"] = "Briefe/Urkunde.pdf";
        t["pdfVersion"] = await ada.CreateFileAsync(t["pdf"], Encoding.UTF8.GetBytes("%PDF-1.4\n% Urkunde\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n"));
        t["markup"] = "Briefe/Seite.html";
        await ada.CreateFileAsync(t["markup"], Encoding.UTF8.GetBytes("<html><body>Holunderrausch</body></html>"));
        t["table"] = "Briefe/Tabelle.csv";
        await ada.CreateFileAsync(t["table"], Encoding.UTF8.GetBytes("Sorte,Jahr\nHolunderrausch,2019\n"));
        t["query"] = "Briefe/Abfrage.md";
        await ada.CreateAsync(t["query"], "---\ntype: query\n---\n# Abfrage\n\n```base\nviews:\n  - type: table\n    name: Alle\n    order:\n      - file.name\n      - mood\n```\n");
        t["trashed"] = "Briefe/Verworfen.md";
        await ada.CreateAsync(t["trashed"], "# Verworfen\n\nHolunderrausch\n");
        using (var removed = await ada.SendAsync(HttpMethod.Delete, ada.Url(t["trashed"]))) Assert.True(removed.IsSuccessStatusCode);
        t["trashedVersion"] = (await GetAsync(ada, $"/api/vaults/{ada.Vault}/trash"))["notes"]![0]!["version"]!.GetValue<string>();
        t["checkpoint"] = "Erbteilung";
        await PostAsync(ada, $"/api/vaults/{ada.Vault}/checkpoints", new { name = t["checkpoint"] });
        t["checkpoint2"] = "Inventur";
        await PostAsync(ada, $"/api/vaults/{ada.Vault}/checkpoints", new { name = t["checkpoint2"] });
        await PostAsync(ada, $"/api/vaults/{ada.Vault}/board/", new { });
        t["card"] = "Schlehenfeuer";
        await PostAsync(ada, $"/api/vaults/{ada.Vault}/board/cards", new { title = t["card"], column = (await GetAsync(ada, $"/api/vaults/{ada.Vault}/board/"))["columns"]![0]!["name"]!.GetValue<string>() });
        t["skill"] = "Nachlass/_skills/Kellerassel";
        await ada.CreateAsync("_skills/Kellerassel/SKILL.md", "---\nname: Kellerassel\ndescription: Kellerassel.\n---\n# Kellerassel\n");
        SkillCode = (await PostAsync(ada, "/api/skills/shared", new { path = "/" + t["skill"] }))["link"]!.GetValue<string>().Split('#')[1];
        t["sharedSkill"] = (await GetAsync(ada, "/api/skills/shared"))[0]!["id"]!.GetValue<string>();

        t["heute"] = "Briefe/Heutiges.md";
        await ada.CreateAsync(t["heute"], $"---\nwhen: {DateTime.UtcNow.AddDays(-1):yyyy-MM-dd}\nuntil: {DateTime.UtcNow.AddDays(1):yyyy-MM-dd}\n---\n# Heutiges\n");
        // One for each way to take a note away.
        for (var i = 1; i <= Spares; i++) await ada.CreateAsync(t[$"spare{i}"] = $"Speisekammer/Rest-{i}.md", $"# Rest {i}\n\nHolunderrausch\n");
        t["folder"] = "Speisekammer/Regale";
        await ada.CreateAsync($"{t["folder"]}/Glas.md", "# Glas\n");
        t["prompt"] = "Prompts/Fassung.md";
        await ada.CreateAsync(t["prompt"], "---\nkumbu-prompt: 1\nmode: show\nlevel: quick\n---\nBerberitzenlikoer.\n");
        t["source"] = "Quellen/Preise.md";
        await ada.CreateAsync(t["source"], "---\ntype: source\nurl: https://ada.example.org/preise.csv\n---\n# Preise\n");
        t["tag"] = "erbstueck";
        await PostAsync(ada, "/api/vaults", new { name = Asker.Mine });
        await FilledAsync(In(ada, Asker.Mine), "Dachbodenfund #erbstueck");
        t["speicherId"] = await In(ada, Asker.Mine).VaultIdAsync();

        // From other sources: an article, and an item of her Zotero library.
        await OkAsync(await ada.SendAsync(HttpMethod.Put, "/api/account/wikipedia", new { languages = new[] { "de" } }));
        await OkAsync(await ada.SendAsync(HttpMethod.Put, "/api/account/zotero", new { key = ZoteroKey }));
        t["article"] = "Quellen/Quitte.md";
        t["item"] = "Quellen/Über Obst.md";
        await PostAsync(ada, "/api/wikipedia/articles", new { inputs = new[] { "Quitte" }, folder = $"/{ada.Vault}/Quellen" });
        await PostAsync(ada, "/api/zotero/items", new { inputs = new[] { "ADAITEM1" }, folder = $"/{ada.Vault}/Quellen" });

        // Ways in, and what she keeps about herself.
        var key = await ada.KeyAsync("Adas Agent", KeyRight.Maintain, mayPublish: true);
        t["key"] = (await GetAsync(ada, "/api/keys"))[0]!["id"]!.GetValue<string>();
        t["filter"] = "Filter/Schwelle.py";
        await ada.CreateFileAsync(t["filter"], Encoding.UTF8.GetBytes("\"\"\"\n---\ntype: filter\ndescription: Quittenmus.\ninput: text\noutput: text\n---\n\"\"\"\nprint(1)\n"));
        t["task"] = (await ada.ShAsync($"agent-task create /{ada.Vault}/{t["note2"]}", key)).Text.Split('\n')[0].Trim();
        await PostAsync(ada, $"/api/vaults/{ada.Vault}/handoff/", new { path = $"/{ada.Vault}/{t["note2"]}", task = "Holunderrausch" });
        Assert.NotEqual(true, (await ada.ToolAsync("write", new() { ["path"] = $"/{ada.Vault}/Briefe/Abschrift.md", ["content"] = "# Abschrift\n" }, key)).IsError);
        t["connection"] = (await PostAsync(ada, "/api/connections", new { name = "Adas Verbindung", vaults = new Dictionary<string, string> { [ada.Vault] = "write" } }))["id"]!.GetValue<string>();
        var davShare = await DavClient.NewAsync(_host, ada, label: "Adas Laptop", vaults: new Dictionary<string, string> { [ada.Vault] = "write", [Asker.Mine] = "write" });
        t["davShare"] = (await DavClient.NewAsync(_host, ada, label: "Adas Tablet")).Id;
        t["mirrorSlot"] = (await PostAsync(ada, "/api/account/mirror-slots", new { label = "Adas Browser" }))["id"]!.GetValue<string>();
        t["mirrorSlot2"] = (await PostAsync(ada, "/api/account/mirror-slots", new { label = "Adas Tablet" }))["id"]!.GetValue<string>();
        await ada.SignInAgainAsync();
        t["session"] = (await GetAsync(ada, "/api/sessions")).AsArray().Single(s => !s!["current"]!.GetValue<bool>())!["id"]!.GetValue<string>();
        t["fetchSite"] = (await PostAsync(ada, "/api/account/fetch-sites", new { hosts = new[] { "ada.example.org" } })) is var _
            ? (await GetAsync(ada, "/api/account/fetch-sites"))["sites"]![0]!["id"]!.GetValue<string>() : "";
        var adasApp = await AppAsync(ada, t["connection"]);
        t["consent"] = (await OAuthFlow.StartAsync(_host, ada, t["connection"], await OAuthFlow.RegisterAsync(_host, App), App)).RequestId;
        await OkAsync(await ada.SendAsync(HttpMethod.Put, $"/api/watches/{ada.Vault}/{t["note"]}", new { kind = "note" }));
        var favourites = await GetAsync(ada, "/api/account/favourites");
        await OkAsync(await ada.SendAsync(HttpMethod.Put, "/api/account/favourites", new { favourites = new[] { new { kind = "note", vault = ada.Vault, path = t["note"] } }, version = favourites["version"]!.GetValue<string>() }));
        await OkAsync(await ada.SendAsync(HttpMethod.Put, $"/api/account/vault-icons/{ada.Vault}", new { icon = "🗝️" }));

        // Sharing: Dora is a member, someone is invited, and Gero deleted a vault shared with Ada, which left her a notice.
        var dora = await RestClient.NewAsync(_host, vault: "Obstgarten");
        t["membership"] = await ada.ShareWithAsync(dora, "Nachlass", MemberRole.Write, "Dora");
        t["invitation"] = (await Get<Memberships>().InviteAsync(ada.User.Id, ada.UserKey, vaultId, "Emil", MemberRole.Read, TimeSpan.FromDays(7), true, Ct)).MembershipId;
        t["ownMembership"] = await dora.ShareWithAsync(ada, "Obstgarten");
        await OkAsync(await dora.SendAsync(HttpMethod.Put, $"/api/vaults/Obstgarten/memberships/{t["ownMembership"]}/role", new { role = "read" }));
        var gero = await RestClient.NewAsync(_host, vault: "Weingarten");
        await gero.ShareWithAsync(ada, "Weingarten");
        await PostAsync(gero, "/api/account/delete", new { confirm = gero.Username, password = RestClient.Password, sharedVaults = SharedVaultChoices.DeleteNow });
        t["notice"] = (await GetAsync(ada, "/api/member-notices"))[0]!["id"]!.GetValue<string>();

        // The one who asks. A former member did everything with the vault that leaves something behind, then lost it.
        var other = await RestClient.NewAsync(_host, vault: Asker.Mine);
        _otherUser = other.User.Id;
        await FilledAsync(other, "Hobel");
        var rights = new Dictionary<string, KeyRight> { [await other.VaultIdAsync()] = KeyRight.Maintain };
        var shares = new Dictionary<string, string> { [other.Vault] = "write" };
        var formerMembership = Former ? await ada.ShareWithAsync(other, "Nachlass", MemberRole.Maintain, "Cleo") : null;
        if (Former)
        {
            rights[vaultId] = KeyRight.Maintain;
            shares["Nachlass"] = "write";
        }

        var (otherKey, _) = await Get<ApiKeys>().CreateAsync(other.User, other.UserKey, DateTime.UtcNow, "agent", rights, Ct);
        var otherDav = await DavClient.NewAsync(_host, other, vaults: shares);
        var connected = new Dictionary<string, string> { [other.Vault] = "write" };
        if (Former) connected["Nachlass"] = "write";
        var otherConnection = (await PostAsync(other, "/api/connections", new { name = "app", vaults = connected }))["id"]!.GetValue<string>();
        var otherApp = await AppAsync(other, otherConnection);
        await OkAsync(await other.SendAsync(HttpMethod.Put, "/api/ai/keys/anthropic", new { key = "sk-ant-test-key-0043" }));
        // What only a former member has: for a stranger they name nothing.
        (t["former"], t["usedProposal"], t["usedDocument"], t["usedUpload"]) = (Like(t["membership"]), Like(t["membership"]), Like(t["membership"]), Like(t["membership"]));
        if (formerMembership is not null) await UsedAsync(ada, other, otherKey, otherApp, otherConnection, otherDav, formerMembership);

        // Published, on her drive, proposed and read by an AI: after the revocation, so no former member ever saw it.
        await PostAsync(ada, $"/api/publications/{ada.Vault}/{t["note"]}", new { password = RestClient.Password });
        t["drive"] = "Kellerregal";
        t["driveFile"] = "Notes/Rezept.md";
        t["drivePhoto"] = "Notes/Foto.jpg";
        Get<DriveIndexer>().RunsOnItsOwn = false;
        var drive = await Get<VaultCatalog>().CreateForUserAsync(t["drive"], ada.User.Id, ada.UserKey, Ct, kind: VaultKinds.WebDav);
        await Get<DriveStore>().SaveSettingsAsync(drive, new DriveSettings(FakeWebDav.Base, FakeWebDav.Username, FakeWebDav.Password, ["/Notes"], null, DriveStatus.Ok), Ct);
        await Get<DriveIndexer>().CheckAsync(drive, Ct);
        t["driveId"] = drive.Id;
        var owner = new DriveOwner(ada.User.Id, ada.UserKey);
        Assert.True((await Get<DriveWriter>().AllowAsync(drive, owner, true, Ct)).Allowed);
        var text = await GetAsync(ada, $"/api/drives/{t["drive"]}/text/{t["driveFile"]}");
        await OkAsync(await ada.SendAsync(HttpMethod.Put, $"/api/drives/{t["drive"]}/text/{t["driveFile"]}", new { text = "# Rezept\nBerberitzenlikoer.\n", version = text["version"] }));
        t["driveVersion"] = (await Get<KeptVersions>().ListAsync(owner, null, HiddenDrives.None, Ct))[0].Id;
        t["driveConnection"] = (await PostAsync(ada, "/api/drives/connect", new { address = FakeWebDav.Base.ToString(), username = FakeWebDav.Username, password = FakeWebDav.Password }))["connection"]!.GetValue<string>();
        t["driveFlow"] = (await PostAsync(ada, "/api/drives/nextcloud", new { address = FakeNextcloud.Instance.ToString() }))["flow"]!.GetValue<string>();
        var everywhere = new Dictionary<string, KeyRight> { [vaultId] = KeyRight.Maintain, [drive.Id] = KeyRight.Maintain, [t["speicherId"]] = KeyRight.Maintain };
        var (driveKey, _) = await Get<ApiKeys>().CreateAsync(ada.User, ada.UserKey, DateTime.UtcNow, "Adas Helfer", everywhere, Ct, publish: new HashSet<string> { vaultId });
        var driveNote = $"/{t["drive"]}/{t["driveFile"]}";
        var read = string.Join('\n', await ada.ShBlocksAsync($"cat {driveNote}", driveKey));
        var proposed = await ada.ToolAsync("write", new() { ["path"] = driveNote, ["content"] = "# Rezept\nZwetschkenknoedel, besser.\n", ["version"] = VersionLine().Match(read).Groups[1].Value }, driveKey);
        var answer = string.Join('\n', proposed.Content.OfType<TextContentBlock>().Select(c => c.Text));
        Assert.True(ProposalId().IsMatch(answer), $"{read}\n{answer}");
        t["proposal"] = ProposalId().Match(answer).Groups[1].Value;
        t["proposal2"] = ProposalId().Match((await McpAsync(ada, driveKey, "/mcp", "write", new { path = $"/{t["drive"]}/Notes/Neues.md", content = "# Neues\n" })).Text).Groups[1].Value;
        await OkAsync(await ada.SendAsync(HttpMethod.Put, "/api/ai/keys/anthropic", new { key = "sk-ant-test-key-0042" }));
        t["document"] = (await PostAsync(ada, "/api/ai/documents", new { vault = ada.Vault, path = t["pdf"], version = t["pdfVersion"], first = 1, last = 2, level = "quick" }))["id"]!.GetValue<string>();
        await UntilDoneAsync(ada, t["document"]);
        t["changeset"] = (await GetAsync(ada, $"/api/vaults/{ada.Vault}/activity"))["rows"]!.AsArray().First(r => r!["id"] is not null)!["id"]!.GetValue<string>();

        Ada = new Asker(ada, driveKey, t["connection"], adasApp, davShare);
        Other = new Asker(other, otherKey, otherConnection, otherApp, otherDav);
        // Their discreet vaults are shown, so that the routes of discreet vaults answer.
        foreach (var user in new[] { ada, other }) Assert.True((await Get<Sessions>().RevealAsync(user.Session, null, Ct)).Revealed);
        await SettledAsync();
        t["hash"] = "sha256:" + RandomNumberGenerator.GetHexString(64, lowercase: true);

        foreach (var (name, value) in t)
        {
            Assert.False(string.IsNullOrEmpty(value), $"Ada has no ${name}.");
            Nobodys[name] = Like(value);
        }

        Marks =
        [
            .. Words, "Geheimrat", "Vetter", "Wappen", "Urkunde", "Abfrage", "Verworfen", "Erbteilung", "Inventur", "Kellerregal", "Adas ", "Obstgarten", "Weingarten", "Abschrift", "Heutiges", "Fassung", "Preise", "Quitte.md", "Über Obst", "ada.example.org",
            "Siegel", "Rezept", "Speisekammer", "Unauffindbar", "schlehenmass", "Dora", "Emil", dora.Username, gero.Username, .. HerIds,
        ];
        Names = ["Nachlass", ada.Username, vaultId];
    }

    private const int Spares = 8;

    private const string App = "https://app.example.org/cb";

    /// <summary>The ids of what is Ada's, but for her vault's, which a former member knows.</summary>
    private IEnumerable<string> HerIds => Theirs.Where(p => p.Key is "user" or "speicherId" or "driveId" or "key" or "connection" or "davShare" or "mirrorSlot" or "mirrorSlot2" or "session" or "membership"
        or "ownMembership" or "invitation" or "notice" or "proposal" or "proposal2" or "document" or "driveVersion" or "driveConnection" or "driveFlow" or "sharedSkill" or "consent" or "fetchSite" or "task").Select(p => p.Value);

    private async Task FilledAsync(RestClient user, string word)
    {
        await user.CreateAsync(Asker.Own, $"# Regal\n\n{word}\n");
        await user.CreateAsync(Asker.Linking, Linking);
        foreach (var crate in Asker.Crates) await user.CreateAsync(crate, "# Kiste\n");
        await user.CreateFileAsync("Kisten.csv", Encoding.UTF8.GetBytes("Kiste,Jahr\n1,2019\n"));
    }

    /// <summary>The access token of an app that <paramref name="owner"/> allowed on the connection.</summary>
    private async Task<string> AppAsync(RestClient owner, string connection)
    {
        var flow = await OAuthFlow.StartAsync(_host, owner, connection, await OAuthFlow.RegisterAsync(_host, App), App);
        await flow.AllowAsync();
        return (await OkAsync(await flow.TokenAsync()))["access_token"]!.GetValue<string>();
    }

    /// <summary>What a member leaves behind who used the vault, and then its revocation by Ada.</summary>
    private async Task UsedAsync(RestClient ada, RestClient other, string key, string app, string connection, DavClient dav, string membership)
    {
        var note = Theirs["note"];
        Assert.False((await other.ShAsync($"cat /Nachlass/{note}", key)).IsError);
        using (var listed = await dav.PropfindAsync("/dav/Nachlass/Briefe")) Assert.Equal(HttpStatusCode.MultiStatus, listed.StatusCode);
        Assert.False((await McpAsync(other, app, $"/mcp/c/{connection}", "sh", new { command = $"cat /Nachlass/{note}" })).IsError);
        Assert.False((await McpAsync(other, key, "/mcp", "sh", new { command = "history --since last /" })).IsError);
        // Not trusted there, their agents only propose; and an upload's one-time URL is a right issued before.
        var (_, proposed) = await McpAsync(other, key, "/mcp", "write", new { path = "/Nachlass/Briefe/Vorschlag.md", content = "# Vorschlag\n" });
        Theirs["usedProposal"] = (await GetAsync(other, "/api/proposals"))["proposals"]![0]!["id"]!.GetValue<string>();
        Assert.Contains(Theirs["usedProposal"], proposed);
        await Share.TrustAgentsAsync(_host.Services, other.User.Id, Theirs["vaultId"]);
        Theirs["usedUpload"] = UploadToken().Match((await McpAsync(other, key, "/mcp", "upload", new { path = "/Nachlass/Briefe/Nachtrag.png" })).Text).Groups[1].Value;
        Theirs["usedDocument"] = (await PostAsync(other, "/api/ai/documents", new { vault = "Nachlass", path = Theirs["pdf"], version = Theirs["pdfVersion"], first = 1, last = 2, level = "quick" }))["id"]!.GetValue<string>();
        await UntilDoneAsync(other, Theirs["usedDocument"]);
        await OkAsync(await other.SendAsync(HttpMethod.Put, $"/api/watches/Nachlass/{note}", new { kind = "note" }));
        await OkAsync(await other.SendAsync(HttpMethod.Put, "/api/watches/Nachlass/Briefe", new { kind = "folder" }));
        var favourites = await GetAsync(other, "/api/account/favourites");
        await OkAsync(await other.SendAsync(HttpMethod.Put, "/api/account/favourites", new { favourites = new[] { new { kind = "note", vault = "Nachlass", path = note } }, version = favourites["version"]!.GetValue<string>() }));
        await OkAsync(await other.SendAsync(HttpMethod.Put, "/api/account/vault-icons/Nachlass", new { icon = "🗝️" }));
        await SettledAsync();
        // Asked while she may: whatever keeps an answer keeps one of hers.
        foreach (var url in new[] { "/api/search?q=Quittenmus", "/api/search/earlier?q=Mirabellengeist", "/api/recent", "/api/tags/", "/api/graph/", "/api/callouts", "/api/tasks", "/api/watches/", "/api/calendar/whats-on", "/api/write-activity", $"/api/similar/Nachlass/{note}" })
        {
            await GetAsync(other, url);
        }

        await PostAsync(ada, $"/api/vaults/Nachlass/memberships/{membership}/revoke", new { });
        Theirs["former"] = membership;
    }

    /// <summary>Waits until nothing runs in the background that would still write for Ada: twice the same in the database.</summary>
    public async Task SettledAsync()
    {
        for (var last = ""; ;)
        {
            await Get<SearchIndex>().IdleAsync(TimeSpan.FromSeconds(60), Ct);
            var now = string.Join('\n', (await HersAsync()).Values);
            if (now == last) return;
            last = now;
            await Task.Delay(200, Ct);
        }
    }

    /// <summary>One call of an MCP tool as <paramref name="bearer"/>, with all that its answer holds: the notices appended to it and
    /// the data of its images as well.</summary>
    public static async Task<(bool IsError, string Text)> McpAsync(RestClient caller, string bearer, string url, string tool, object arguments)
    {
        using var response = await caller.SendAsync(
            HttpMethod.Post, url, new { jsonrpc = "2.0", id = 1, method = "tools/call", @params = new { name = tool, arguments } }, bearer,
            new Dictionary<string, string> { ["Accept"] = "application/json, text/event-stream" });
        var body = await response.Content.ReadAsStringAsync(Ct);
        if (!response.IsSuccessStatusCode) return (true, $"{(int)response.StatusCode} {body}");
        var answer = JsonNode.Parse(body.StartsWith('{') ? body : body.Split('\n').Last(l => l.StartsWith("data:", StringComparison.Ordinal))["data:".Length..])!;
        if (answer["result"] is not { } result) return (true, answer["error"]!.ToJsonString());
        return (result["isError"]?.GetValue<bool>() == true, string.Join('\n', result["content"]!.AsArray().Select(c => c!["text"]?.GetValue<string>() ?? c.ToJsonString())));
    }

    private static async Task UntilDoneAsync(RestClient ada, string id)
    {
        while (true)
        {
            var job = await GetAsync(ada, $"/api/ai/documents/{id}");
            if (job["state"]!.GetValue<string>() is not ("waiting" or "running")) return;
            await Task.Delay(20, Ct);
        }
    }

    private static async Task<JsonNode> OkAsync(HttpResponseMessage response)
    {
        using (response)
        {
            var body = await response.Content.ReadAsStringAsync(Ct);
            Assert.True(response.IsSuccessStatusCode, $"{response.RequestMessage?.Method} {response.RequestMessage?.RequestUri}: {response.StatusCode} {body}");
            return body.Length == 0 ? new JsonObject() : JsonNode.Parse(body)!;
        }
    }

    private static async Task<JsonNode> GetAsync(RestClient user, string path) => await OkAsync(await user.GetAsync(path));

    private static async Task<JsonNode> PostAsync(RestClient user, string path, object body) => await OkAsync(await user.SendAsync(HttpMethod.Post, path, body));

    private RestClient In(RestClient user, string vault) => RestClient.Existing(_host, user.User, user.UserKey, user.Session, vault);

    /// <summary>A value of the same shape that names nothing: hex stays hex, a letter a letter, a digit a digit.</summary>
    private static string Like(string value)
    {
        // A task key's letters are those of its alphabet.
        if (Regex.IsMatch(value, "^[A-Z]{4}-[A-Z]{4}$")) return string.Concat(value.Select(c => c == '-' ? c : AgentTaskKey.Alphabet[RandomNumberGenerator.GetInt32(AgentTaskKey.Alphabet.Length)]));
        // A path keeps the names that say what is there.
        if (value.Split("/_skills/") is [var vault, var skill]) return $"{Like(vault)}/_skills/{Like(skill)}";
        if (value.StartsWith("sha256:", StringComparison.Ordinal)) return "sha256:" + Like(value["sha256:".Length..]);
        var stem = Path.HasExtension(value) ? value[..value.LastIndexOf('.')] : value;
        var prefix = Regex.Match(value, "^[uv](?=[0-9a-f]{12,}$)").Value;
        var hex = Regex.IsMatch(stem[prefix.Length..], "^[0-9a-f]{8,}$");
        var made = new StringBuilder(prefix);
        foreach (var c in stem[prefix.Length..])
        {
            made.Append(
                hex ? RandomNumberGenerator.GetHexString(1, lowercase: true)[0]
                : char.IsAsciiDigit(c) ? (char)('0' + RandomNumberGenerator.GetInt32(10))
                : char.IsAsciiLetterLower(c) ? (char)('a' + RandomNumberGenerator.GetInt32(26))
                : char.IsAsciiLetterUpper(c) ? (char)('A' + RandomNumberGenerator.GetInt32(26))
                : c);
        }

        return made + value[stem.Length..];
    }

    /// <summary>
    /// Every document of the database that names Ada or something of hers, as text, by collection and id: what nobody else's
    /// request may change, add to or take from.
    /// </summary>
    public Task<SortedDictionary<string, string>> HersAsync() => NamingHersAsync(others: false);

    /// <summary>The asker's own documents that name something of hers, as a former member keeps some: none may come back to life or be
    /// added, though they may end. Without when they were used last.</summary>
    public Task<SortedDictionary<string, string>> OthersOnHersAsync() => NamingHersAsync(others: true);

    private async Task<SortedDictionary<string, string>> NamingHersAsync(bool others)
    {
        var db = Get<IMongoDatabase>();
        string[] ids = [Theirs["vaultId"], .. HerIds];
        var found = new SortedDictionary<string, string>(StringComparer.Ordinal);
        foreach (var name in await (await db.ListCollectionNamesAsync(cancellationToken: Ct)).ToListAsync(Ct))
        {
            foreach (var doc in await db.GetCollection<BsonDocument>(name).Find(FilterDefinition<BsonDocument>.Empty).ToListAsync(Ct))
            {
                if (IsOthers(doc) != others) continue;
                if (others) foreach (var used in new[] { "usedAt", "lastUsedAt", "lastSeenAt" }) doc.Remove(used);
                var text = doc.ToJson(new JsonWriterSettings { OutputMode = JsonOutputMode.CanonicalExtendedJson });
                if (ids.Any(id => text.Contains(id, StringComparison.Ordinal))) found[$"{name}/{doc["_id"]}"] = text;
            }
        }

        return found;
    }

    private bool IsOthers(BsonDocument doc) =>
        new[] { "user", "member" }.Any(f => doc.GetValue(f, BsonNull.Value) == _otherUser)
        || doc.GetValue("membership", BsonNull.Value) == Theirs["former"] || doc["_id"] == Theirs["former"];
}
