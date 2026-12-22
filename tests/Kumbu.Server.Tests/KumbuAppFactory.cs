// SPDX-License-Identifier: AGPL-3.0-or-later
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging.Abstractions;
using ModelContextProtocol.Client;

namespace Kumbu.Server.Tests;

/// <summary>
/// The real server in memory: Program.cs wiring, a database on the MongoDB the apps share (or on the server in
/// <c>KUMBU_TEST_MONGO</c>), and the repo's samples/ seeded.
/// </summary>
public sealed class KumbuAppFactory : WebApplicationFactory<Program>, IAsyncLifetime
{
    public const string Token = "test-token-0123456789abcdef";

    private string MongoConnectionString { get; set; } = "";

    public static string RepoRoot { get; } = FindRepoRoot();

    public static string SamplesPath { get; } = Path.Combine(RepoRoot, "samples");

    public string RecoveryPath { get; } = Directory.CreateTempSubdirectory("kumbu-app-recovery-").FullName;

    /// <summary>Where the tokenizer is: a copy of <c>KUMBU_TOKENIZER</c>'s file (CI), so chunks are bounded by it;
    /// without it (locally) nothing is there, and with no provider configured there is no bound.</summary>
    public string ModelPath { get; } = ModelFolder();

    private static string ModelFolder()
    {
        var path = Directory.CreateTempSubdirectory("kumbu-app-models-").FullName;
        if (Environment.GetEnvironmentVariable("KUMBU_TOKENIZER") is { Length: > 0 } tokenizer && File.Exists(tokenizer))
        {
            var folder = Directory.CreateDirectory(Path.Combine(path, Kumbu.Server.Search.ModelFiles.Default)).FullName;
            File.Copy(tokenizer, Path.Combine(folder, Kumbu.Server.Search.ModelFiles.Tokenizer));
        }

        return path;
    }

    public string DatabaseName { get; } = "t" + Guid.NewGuid().ToString("N");

    /// <summary>The app's database, for tests that change it behind the server's back.</summary>
    public MongoDB.Driver.IMongoDatabase Database => new MongoDB.Driver.MongoClient(MongoConnectionString).GetDatabase(DatabaseName);

    /// <summary>A fresh database on the app's MongoDB, beside the app's, for catalog-level tests in this collection; dropped when the test that asked for it is done.</summary>
    public MongoDB.Driver.IMongoDatabase NewDatabase() => TestDatabases.Create(MongoConnectionString);

    public async ValueTask InitializeAsync()
    {
        if (TestImages.ExternalMongo is { } external)
        {
            MongoConnectionString = external;
            await TestImages.EnsureReplicaSetAsync(external, TestContext.Current.CancellationToken);
        }
        else
        {
            MongoConnectionString = await TestImages.SharedMongoAsync();
        }
    }

    public override async ValueTask DisposeAsync()
    {
        await base.DisposeAsync();
        await TestDatabases.DropAsync(Database);

        if (Directory.Exists(ModelPath)) Directory.Delete(ModelPath, recursive: true);
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseSetting("Kumbu:Mongo:ConnectionString", MongoConnectionString);
        builder.UseSetting("Kumbu:Mongo:Database", DatabaseName);
        builder.UseSetting("Kumbu:DevToken", Token);
        builder.UseSetting("Kumbu:Seed:Path", SamplesPath);
        builder.UseSetting("Kumbu:Recovery:Path", RecoveryPath);
        // No download in tests: words hashed into vectors stand in for the model.
        builder.UseSetting("Kumbu:Search:Enabled", "false");
        builder.UseSetting("Kumbu:Search:ModelPath", ModelPath);
        builder.UseSetting("Kumbu:Metrics:Url", "http://127.0.0.1:0");
        builder.ConfigureServices(services =>
        {
            services.RemoveAll<Kumbu.Server.Search.IEmbeddingDriver>();
            services.AddSingleton<Kumbu.Server.Search.IEmbeddingDriver>(Embedder);
            // No sidecar container in tests: canned analyses and solid-colour pictures stand in for it.
            services.RemoveAll<Kumbu.Server.Attachments.IPdfSidecar>();
            services.AddSingleton<Kumbu.Server.Attachments.IPdfSidecar>(Sidecar);
            // No test reaches the real GitHub: one that needs it brings a Skills.FakeGitHub through WithWebHostBuilder.
            services.AddHttpClient(Kumbu.Server.Skills.GitHubServices.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => new NoGitHub());
            Search.NoDownload.Register(services);
            // Every host here shares one database, and the backstops run on the real clock: the hub's check or a
            // sweep could land in a window a test waits through, or tell one host's hub of another's membership.
            // Tests run them themselves (SyncHub.CheckAsync, MembershipSweeper.SweepAsync).
            services.RemoveAll<Kumbu.Server.Sync.SyncHub>();
            services.AddSingleton(sp =>
            {
                var hub = ActivatorUtilities.CreateInstance<Kumbu.Server.Sync.SyncHub>(sp);
                hub.RunsChecks = false;
                return hub;
            });
            // Drives are checked by the test that wants it (DriveIndexer.CheckAsync, TurnAsync), not by a timer, an
            // unlock or a read in the background.
            services.RemoveAll<Kumbu.Server.Drives.DriveIndexer>();
            services.AddSingleton(sp =>
            {
                var indexer = ActivatorUtilities.CreateInstance<Kumbu.Server.Drives.DriveIndexer>(sp);
                indexer.RunsOnItsOwn = false;
                return indexer;
            });
            services.RemoveAll<Kumbu.Server.Sharing.MembershipSweeper>();
            services.AddSingleton(sp =>
            {
                var sweeper = ActivatorUtilities.CreateInstance<Kumbu.Server.Sharing.MembershipSweeper>(sp);
                sweeper.RunsOnItsOwn = false;
                return sweeper;
            });
            // Every host shares one database: requests read the page themselves (EmbeddingsAccess.PageAsync).
            services.RemoveAll<Kumbu.Server.Search.EmbeddingsAccess>();
            services.AddSingleton(sp =>
            {
                var access = ActivatorUtilities.CreateInstance<Kumbu.Server.Search.EmbeddingsAccess>(sp);
                access.RunsOnItsOwn = false;
                return access;
            });
            // They write at start across the one shared database; tests that need them call RunAsync, RecordAsync or MoveAsync.
            foreach (var d in services.Where(d => d.ServiceType == typeof(Microsoft.Extensions.Hosting.IHostedService)
                && (d.ImplementationType == typeof(Kumbu.Server.Voice.VoiceCarryOver) || d.ImplementationType == typeof(Kumbu.Server.Search.EmbeddingsCarryOver))).ToList())
                services.Remove(d);
        });
    }

    private sealed class NoGitHub : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            throw new InvalidOperationException($"A test asked GitHub ({request.RequestUri}) without a FakeGitHub.");
    }

    public Search.FakeEmbedder Embedder { get; } = new();

    public Attachments.FakePdfSidecar Sidecar { get; } = new();

    /// <summary>The origin <see cref="PublicApi"/> is reached at.</summary>
    public const string PublicUrl = "https://kumbu.test";

    private WebApplicationFactory<Program>? _publicApi;

    /// <summary>
    /// The app as a public instance: <c>Kumbu:PublicUrl</c> set, the client IP taken from <c>X-Forwarded-For</c>
    /// (so each test can count against an address of its own) and a cheap Argon2. Built once and shared, so its
    /// in-memory rate limits are shared too.
    /// </summary>
    public WebApplicationFactory<Program> PublicApi => _publicApi ??= WithWebHostBuilder(b =>
    {
        b.UseSetting("Kumbu:PublicUrl", PublicUrl);
        b.UseSetting("Kumbu:Proxy:Trusted", "true");
        b.ConfigureServices(services =>
        {
            services.RemoveAll<Kumbu.Server.Accounts.Argon2Kdf>();
            services.AddSingleton(new Kumbu.Server.Accounts.Argon2Kdf(new Kumbu.Server.Accounts.Argon2Parameters(MemoryKiB: 1024, Iterations: 1, Parallelism: 1)));
        });
    });

    /// <summary>Waits until the notes written so far are indexed.</summary>
    /// <summary>Waits until both apps' indexes are idle, the notes still settling after their writes queued first.</summary>
    public async Task IndexedAsync()
    {
        foreach (var services in new[] { Services, _publicApi?.Services }.OfType<IServiceProvider>())
        {
            await services.GetRequiredService<Kumbu.Server.Search.SearchIndex>().IdleAsync(TimeSpan.FromSeconds(10), CancellationToken.None);
        }
    }

    /// <summary>Connects the official SDK client over the in-memory test server, with a bearer token, a
    /// session cookie (the secret from <c>Sessions.StartAsync</c>), both or neither.</summary>
    public async Task<McpClient> ConnectAsync(string? token = Token, string? session = null)
    {
        var headers = new Dictionary<string, string>();
        if (token is not null)
        {
            headers["Authorization"] = $"Bearer {token}";
        }

        if (session is not null)
        {
            headers["Cookie"] = $"{Kumbu.Server.Auth.CallerMiddleware.SessionCookie}={session}";
        }

        var transport = new HttpClientTransport(
            new HttpClientTransportOptions
            {
                Endpoint = new Uri(Server.BaseAddress, "mcp"),
                AdditionalHeaders = headers,
            },
            CreateClient(),
            NullLoggerFactory.Instance,
            ownsHttpClient: false);

        return await McpClient.CreateAsync(transport, cancellationToken: TestContext.Current.CancellationToken);
    }

    private static string FindRepoRoot()
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
        {
            if (File.Exists(Path.Combine(dir.FullName, "Kumbu.slnx")))
            {
                return dir.FullName;
            }
        }

        throw new InvalidOperationException("Could not find Kumbu.slnx above " + AppContext.BaseDirectory);
    }
}

[CollectionDefinition("app")]
public sealed class AppCollection : ICollectionFixture<KumbuAppFactory>;

/// <summary>
/// For tests that compare the process's metrics before and after: the other app collections run beside each other
/// (<see cref="AppCollections"/>) and move the same figures, so these run on their own, after them.
/// </summary>
[CollectionDefinition("app alone", DisableParallelization = true)]
public sealed class AppAloneCollection : ICollectionFixture<KumbuAppFactory>;
