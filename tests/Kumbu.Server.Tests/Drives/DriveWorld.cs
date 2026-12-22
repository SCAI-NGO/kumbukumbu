// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using Kumbu.Core.Paths;
using Kumbu.Server.Drives;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Kumbu.Server.Tests.Drives;

/// <summary>Every line logged, for what must not be in one.</summary>
internal sealed class LogLines : ILoggerProvider, ILogger
{
    public System.Collections.Concurrent.ConcurrentQueue<string> Written { get; } = [];
    public ILogger CreateLogger(string categoryName) => this;
    public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
    public bool IsEnabled(LogLevel level) => true;
    public void Log<TState>(LogLevel level, EventId id, TState state, Exception? e, Func<TState, Exception?, string> format) => Written.Enqueue(format(state, e) + e);
    public void Dispose() { }
}

/// <summary>A server, a person signed in, and her drive on a <see cref="FakeWebDav"/>.</summary>
internal sealed record DriveWorld(WebApplicationFactory<Program> Host, RestClient User, FakeWebDav Server, UnlockedVault Drive)
{
    public T Get<T>() where T : notnull => Host.Services.GetRequiredService<T>();

    public DriveWriter Writer => Get<DriveWriter>();

    public DriveOwner Owner => new(User.User.Id, User.UserKey);

    public DriveJob Job => new(Drive, Owner);

    public string ETag(string path) => Server.ETagOf(path);

    public DriveTextVersion Version(string path) => DriveText.Read(Encoding.UTF8.GetBytes(Server.Files[path]), ETag(path)).Version;

    public Task<DriveWritten> ReplaceAsync(string text, DriveTextVersion? based = null) => Writer.ReplaceAsync(Job, P("/Cloud/Notes/plan.md"), based ?? Version("/Notes/plan.md"), text, Ct);

    public Task<DriveWritten> DeleteAsync(string path = "/Notes/beach.jpg", string? etag = null) => Writer.DeleteAsync(Job, P("/Cloud" + path), etag ?? ETag(path), Ct);

    public Task<DriveWritten> CreateAsync(string path, string text) =>
        Writer.CreateAsync(Job, P("/Cloud" + path), new MemoryStream(Encoding.UTF8.GetBytes(text)), Encoding.UTF8.GetByteCount(text), Ct);

    public Task<IReadOnlyList<KeptVersionInfo>> KeptAsync() => Get<KeptVersions>().ListAsync(Owner, null, None, Ct);

    public Task<IReadOnlyList<DriveWriteEntry>> RecordAsync() => Get<DriveRecord>().ListAsync(Owner, null, None, null, 50, Ct);

    public async Task<string> ReadKeptAsync(string id)
    {
        var (_, content) = (await Get<KeptVersions>().OpenAsync(Owner, id, None, Ct))!.Value;
        using var reader = new StreamReader(content);
        return await reader.ReadToEndAsync(Ct);
    }

    public Task<DriveSettings> SettingsAsync() => Get<DriveStore>().SettingsAsync(Drive, Ct);

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static readonly HiddenDrives None = HiddenDrives.None;

    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    /// <summary>A drive Cloud of a <see cref="FakeWebDav"/>, which picked /Notes, open for changes unless not <paramref name="allowed"/>.</summary>
    internal static async Task<DriveWorld> NewAsync(
        KumbuAppFactory app, List<WebApplicationFactory<Program>> hosts, ILoggerProvider log, bool allowed = true, bool server = true, IReadOnlyList<string>? picks = null)
    {
        var fake = new FakeWebDav();
        fake.Put("/Notes/plan.md", "# Plan\nThe plan.\n");
        fake.Put("/Notes/Sub/deep.md", "# Deep\n");
        fake.Put("/Notes/beach.jpg", "not really a picture");
        fake.Put("/Private/secret.md", "# Secret\n");
        var (host, user, drive) = await ConnectAsync(app, hosts, log, fake, new DriveSettings(FakeWebDav.Base, FakeWebDav.Username, FakeWebDav.Password, picks ?? ["/Notes"], null, DriveStatus.Ok), server);
        var world = new DriveWorld(host, user, fake, drive);
        if (allowed && server) Assert.True((await world.Writer.AllowAsync(drive, world.Owner, true, Ct)).Allowed);
        fake.Writes.Clear();
        fake.Requests.Clear();
        return world;
    }

    /// <summary>A server whose requests to drives go to <paramref name="webdav"/>, a person, and her drive Cloud there, listed once.</summary>
    internal static async Task<(WebApplicationFactory<Program> Host, RestClient User, UnlockedVault Drive)> ConnectAsync(
        KumbuAppFactory app, List<WebApplicationFactory<Program>> hosts, ILoggerProvider log, HttpMessageHandler webdav, DriveSettings settings, bool server = true)
    {
        // Nothing the fake server does takes time; a real one is given some.
        var wait = webdav is FakeWebDav ? TimeSpan.FromMilliseconds(500) : TimeSpan.FromSeconds(30);
        // A real server's clock goes on: a file just changed needs the wait it has in use, or it counts as changed again.
        var settles = webdav is FakeWebDav ? TimeSpan.Zero : TimeSpan.FromSeconds(3);
        var host = app.PublicApi.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Mounts:WebDav", "true");
            b.UseSetting("Kumbu:Drives:Writing", server ? "true" : "false");
            b.ConfigureTestServices(s =>
            {
                s.AddSingleton<ILoggerProvider>(log);
                s.AddHttpClient(WebDavServices.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => webdav);
                s.AddSingleton(sp => new WebDavClient(sp.GetRequiredService<IHttpClientFactory>(), sp.GetRequiredService<ILogger<WebDavClient>>())
                {
                    WriteStallTimeout = wait, WriteAnswerTimeout = wait, ETagSettles = settles,
                });
            });
        });
        hosts.Add(host);
        var user = await RestClient.NewAsync(host, "Arbeit");
        var catalog = host.Services.GetRequiredService<VaultCatalog>();
        host.Services.GetRequiredService<DriveIndexer>().RunsOnItsOwn = false;
        var drive = await catalog.CreateForUserAsync("Cloud", user.User.Id, user.UserKey, Ct, kind: VaultKinds.WebDav);
        await host.Services.GetRequiredService<DriveStore>().SaveSettingsAsync(drive, settings, Ct);
        await host.Services.GetRequiredService<DriveIndexer>().CheckAsync(drive, Ct);
        return (host, user, drive);
    }
}
