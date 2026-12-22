// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Attachments;
using Kumbu.Core.Board;
using Kumbu.Core.Calendar;
using Kumbu.Core.Links;
using Kumbu.Core.Notes;
using Kumbu.Core.Publishing;
using Kumbu.Core.Search;
using Kumbu.Core.Sh;
using Kumbu.Core.Skills;
using Kumbu.Core.Tags;
using Kumbu.Server;
using Kumbu.Server.Drives;
using Kumbu.Server.Jobs;
using Kumbu.Server.Wikipedia;
using Kumbu.Server.Zotero;
using Kumbu.Server.Accounts;
using Kumbu.Server.Api;
using Kumbu.Server.Attachments;
using Kumbu.Server.Auth;
using Kumbu.Server.Cli;
using Kumbu.Server.Dav;
using Kumbu.Server.Legal;
using Kumbu.Server.Mcp;
using Kumbu.Server.Metrics;
using Kumbu.Server.Notes;
using Kumbu.Server.OAuth;
using Kumbu.Server.Publishing;
using Kumbu.Server.Search;
using Kumbu.Server.Skills;
using Kumbu.Server.Sharing;
using Kumbu.Server.Sync;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.Extensions.Options;
using ModelContextProtocol.Protocol;
using MongoDB.Driver;

ProcessHardening.MakeNotDumpable();

// `kumbu bootstrap-admin` runs a command against the configured MongoDB instead of the server, then exits.
var bootstrapCommand = args is [BootstrapAdmin.Command, ..];
var builder = WebApplication.CreateBuilder(bootstrapCommand ? args[1..] : args);
if (bootstrapCommand)
{
    // The command prints its link alone on stdout; the log goes to stderr.
    builder.Logging.ClearProviders().AddConsole(o => o.LogToStandardErrorThreshold = LogLevel.Trace);
}

// ASP.NET logs every request line at Information ("Request starting POST /api/..."), endpoint matches and
// results: nothing an operator needs, and a URL may carry something secret. Warnings and errors stay.
builder.Logging.AddFilter("Microsoft.AspNetCore", LogLevel.Warning);
// HttpClientFactory logs four lines per outgoing request: for an external embedding provider, one set per search
// query, which would put when someone searched into the log. Failures are logged by the drivers themselves.
builder.Logging.AddFilter("System.Net.Http.HttpClient", LogLevel.Warning);
// The MCP library logs every JSON-RPC message whole at Trace, which would put a note's text, or the link
// publish add prints, into the log. Its Information lines (the client's name, a tool call) stay.
builder.Logging.AddFilter("ModelContextProtocol", LogLevel.Information);

builder.Services.AddOptions<KumbuOptions>()
    .Bind(builder.Configuration.GetSection("Kumbu"))
    .ValidateOnStart();
builder.Services.AddSingleton<IValidateOptions<KumbuOptions>, KumbuOptionsValidator>();
// The PDF sidecar's addresses, refused on both listeners: started before the metrics listener, and before the app's,
// which the host starts after every hosted service registered here.
builder.Services.AddSingleton<SidecarPeers>();
builder.Services.AddSingleton<LegalTexts>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<SidecarPeers>());

// /metrics is served on a listener of its own, not on the app's port: a proxy forwards whatever Host header a client
// sends, so a route on the public port could not be told apart from the scraper's. Not in the bootstrap command.
var metricsEnabled = !bootstrapCommand && builder.Configuration.GetValue("Kumbu:Metrics:Enabled", true);
if (metricsEnabled)
{
    KumbuMetrics.Configure();
    builder.Services.AddSingleton<Kumbu.Core.Sh.IShellObserver, ShellMetrics>();
    builder.Services.AddSingleton<MetricsServer>();
    builder.Services.AddHostedService(sp => sp.GetRequiredService<MetricsServer>());
}

builder.Services.AddSingleton<IMongoClient>(sp =>
    new MongoClient(sp.GetRequiredService<IOptions<KumbuOptions>>().Value.Mongo.ClientSettings()));
builder.Services.AddSingleton(sp =>
    sp.GetRequiredService<IMongoClient>().GetDatabase(sp.GetRequiredService<IOptions<KumbuOptions>>().Value.Mongo.Database));
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton<VaultCatalog>();
builder.Services.AddSingleton<MountPolicy>();
builder.Services.AddSingleton<Memberships>();
builder.Services.AddSingleton<Plans.Store>();
// Each account's own: a plan token is no good to any other account.
builder.Services.AddScoped(sp => new Plans(sp.GetRequiredService<Plans.Store>(), sp.GetRequiredService<RequestCaller>().User?.Id ?? ""));
builder.Services.AddHttpClient();
// Every embedding provider's client (EmbeddingDrivers.HttpClientName), the admin's and people's own TensorX keys: no
// redirects, which would carry the vault's text and the key to wherever the answer points, as the server's other
// outbound clients follow none.
builder.Services.AddSingleton<IConfigureOptions<Microsoft.Extensions.Http.HttpClientFactoryOptions>, EmbeddingClients>();
// The sidecar refuses connections beyond its capacity plus a margin; each call sets its own time limit. Every address
// connected to is refused on the server's listeners before a byte is sent (SidecarPeers.ConnectAsync); no proxy, whose
// address the callback would see instead. No redirects: the callback only connects to the configured host and port.
builder.Services.AddHttpClient<IPdfSidecar, PdfSidecar>(c => c.Timeout = Timeout.InfiniteTimeSpan)
    .ConfigurePrimaryHttpMessageHandler(sp => new SocketsHttpHandler { AllowAutoRedirect = false, MaxConnectionsPerServer = 8, PooledConnectionLifetime = TimeSpan.FromMinutes(2), UseProxy = false, ConnectCallback = sp.GetRequiredService<SidecarPeers>().ConnectAsync });
builder.Services.AddSingleton(sp => new Kumbu.Server.Curl.CurlKey(sp.GetRequiredService<IOptions<KumbuOptions>>().Value.Curl, sp.GetRequiredService<ILogger<Kumbu.Server.Curl.CurlKey>>()));
builder.Services.AddSingleton<Kumbu.Server.Providers.SealingKey>();
builder.Services.AddSingleton<Kumbu.Server.Providers.ProviderStore>();
builder.Services.AddSingleton<Kumbu.Server.Providers.ProviderUsage>();
// The page's search-by-meaning settings, read once per request and refreshed in the background; never read while .env locks them.
// Records what .env sets while it locks them, and carries the default and own keys to the page on the first start without.
builder.Services.AddSingleton<EmbeddingsCarryOver>();
builder.Services.AddHostedService<EmbeddingsCarryOver>();
builder.Services.AddSingleton<EmbeddingsAccess>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<EmbeddingsAccess>());
builder.Services.AddSingleton<PdfAnalyses>();
builder.Services.AddSingleton<PdfAnalysisRunner>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<PdfAnalysisRunner>());
builder.Services.AddSingleton<OnnxEmbedder>();
builder.Services.AddSingleton<IEmbeddingDriver>(sp => sp.GetRequiredService<OnnxEmbedder>());
builder.Services.AddHostedService(sp => sp.GetRequiredService<OnnxEmbedder>());
// The internal model and the external providers the admin configured; each vault uses one of them.
// People's own TensorX keys (Kumbu:Embeddings:Byok), a driver per key, used only while the instance offers BYOK.
builder.Services.AddSingleton(sp => new ByokDrivers(sp.GetRequiredService<IHttpClientFactory>(), sp.GetRequiredService<ILoggerFactory>(), sp.GetRequiredService<TimeProvider>()));
// Unlocked, the page's connections instead of the configured providers (EmbeddingProviders.FromPage).
builder.Services.AddSingleton(sp => sp.GetRequiredService<EmbeddingsAccess>() is { Locked: false } page
    ? EmbeddingProviders.FromPage(sp.GetRequiredService<IEmbeddingDriver>(), page, sp.GetRequiredService<PageEmbeddingDrivers>(), sp.GetRequiredService<ByokDrivers>())
    : EmbeddingProviders.FromOptions(
        sp.GetRequiredService<IEmbeddingDriver>(), sp.GetRequiredService<IOptions<KumbuOptions>>().Value,
        sp.GetRequiredService<IHttpClientFactory>(), sp.GetRequiredService<ILoggerFactory>(), sp.GetRequiredService<ByokDrivers>()));
// The drivers of the page's connections that embed with a server key, one per connection, key and model.
builder.Services.AddSingleton<PageEmbeddingDrivers>();
// Keeps the model of the operator's Ollama loaded between requests: the Ollama mode's while .env locks search by
// meaning, else each page Ollama connection's that keeps it loaded.
builder.Services.AddHostedService<OllamaKeepAlive>();
// The tokenizer chunks are bounded by, before the index that waits for it.
builder.Services.AddHttpClient(ChunkTokenizer.HttpClientName);
builder.Services.AddSingleton<ChunkTokenizer>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<ChunkTokenizer>());
builder.Services.AddSingleton<SearchIndex>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<SearchIndex>());
builder.Services.AddHostedService<Seeder>();
builder.Services.AddHostedService<VaultSweeper>();
builder.Services.AddSingleton<MembershipSweeper>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<MembershipSweeper>());
// Re-keys vaults in the background, one at a time; a hosted service so that it is there to hear of pending vaults.
builder.Services.AddSingleton<RekeyRunner>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<RekeyRunner>());

builder.Services.AddSingleton(_ => new Argon2Kdf());
builder.Services.AddSingleton<UserCatalog>();
builder.Services.AddSingleton<DiscreetVaults>();
builder.Services.AddSingleton<NotForAiVaults>();
builder.Services.AddSingleton<EmbeddingsKeys>();
builder.Services.AddSingleton<Kumbu.Server.Voice.VoiceKeys>();
builder.Services.AddSingleton<Kumbu.Server.Voice.ElevenLabs>();
builder.Services.AddSingleton<Kumbu.Server.Voice.VoiceAccess>();
builder.Services.AddSingleton<Kumbu.Server.Voice.VoiceUsage>();
builder.Services.AddSingleton<Kumbu.Server.Voice.VoiceMeter>();
builder.Services.AddHostedService<Kumbu.Server.Voice.VoiceCarryOver>();
builder.Services.AddSingleton<Kumbu.Server.Ai.AiStore>();
builder.Services.AddSingleton<Kumbu.Server.Ai.AiRuns>();
builder.Services.AddSingleton<Kumbu.Server.Ai.ILlmProvider>(new Kumbu.Server.Ai.AnthropicProvider());
// The other LLM types speak the OpenAI-compatible API at their fixed base URL; an endpoint connection gets its provider
// from AiUpstreams. Each provider's id is its type's.
foreach (var type in Kumbu.Server.Providers.ProviderTypes.All.Where(t => t.BaseUrl is not null && t.Capabilities.Contains(Kumbu.Server.Providers.Capabilities.Llm)))
{
    builder.Services.AddSingleton<Kumbu.Server.Ai.ILlmProvider>(new Kumbu.Server.Ai.OpenAiCompatibleProvider(type.Id, type.Name, type.KeyUrl, new Uri(type.BaseUrl!.AbsoluteUri.TrimEnd('/') + "/")));
}
builder.Services.AddSingleton(Kumbu.Server.Ai.ModelRegistry.Shipped);
builder.Services.AddSingleton<Kumbu.Server.Ai.AiUpstreams>();
builder.Services.AddSingleton<Kumbu.Server.Ai.Documents.SessionScope>();
builder.Services.AddSingleton<Kumbu.Server.Ai.Documents.DocumentJobs>();
builder.Services.AddSingleton<Kumbu.Server.Ai.Documents.DocumentReader>();
builder.Services.AddSingleton<Kumbu.Server.Ai.Documents.DocumentJobRunner>();
builder.Services.AddScoped<Kumbu.Server.Ai.Documents.DocumentSaver>();
builder.Services.AddSingleton<Kumbu.Server.Ai.AiCalls>();
builder.Services.AddMemoryCache();
Kumbu.Server.Voice.ElevenLabs.Register(builder.Services);
builder.Services.AddSingleton<Kumbu.Server.Curl.FetchSites>();
builder.Services.AddSingleton<Kumbu.Server.Curl.FetchKeys>();
builder.Services.AddSingleton<Kumbu.Server.Curl.FetchLog>();
builder.Services.AddSingleton<Kumbu.Server.Curl.SourceConfirmations>();
// The shell gets a fetcher only with curl on; without one, curl answers that it is switched off.
if (builder.Configuration.GetValue("Kumbu:Curl:Enabled", false)) Kumbu.Server.Curl.FetcherServices.AddFetcher(builder.Services);
if (builder.Configuration.GetValue("Kumbu:Filters:Enabled", false)) Kumbu.Server.Filters.FilterServices.AddFilters(builder.Services);
builder.Services.AddSingleton<CalendarSettings>();
builder.Services.AddSingleton<Favourites>();
builder.Services.AddSingleton<Watches>();
builder.Services.AddSingleton<VaultIcons>();
builder.Services.AddSingleton<AccountSettings>();
builder.Services.AddSingleton<MirrorSlots>();
// The server's zone for a caller without one of her own; tests replace it.
builder.Services.AddSingleton(ServerZone.Instance);
builder.Services.AddSingleton<UserKeyRotation>();
builder.Services.AddSingleton<Sessions>();
builder.Services.AddSingleton<ApiKeys>();
builder.Services.AddSingleton<DavShares>();
builder.Services.AddSingleton<DavParking>();
builder.Services.AddSingleton<DavParkingBudget>();
builder.Services.AddSingleton<DavLocks>();
builder.Services.AddSingleton<DavHolds>();
builder.Services.AddHostedService<ExpiredKeySweep>();
builder.Services.AddSingleton<Connections>();
builder.Services.AddClientMetadataFetcher();
builder.Services.AddGitHubClient();
builder.Services.AddWikipediaClient();
builder.Services.AddZoteroClient();
builder.Services.AddSingleton<Kumbu.Server.Zotero.ZoteroKeys>();
builder.Services.AddScoped<ZoteroItems>();
builder.Services.AddScoped<Kumbu.Server.Zotero.PrivateStrip>();
builder.Services.AddWebDavClient();
builder.Services.AddSingleton<DriveStore>();
builder.Services.AddSingleton<DriveReader>();
builder.Services.AddSingleton<DriveIndexer>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<DriveIndexer>());
builder.Services.AddSingleton<Kumbu.Server.Drives.DriveKeys>();
builder.Services.AddSingleton<Kumbu.Server.Drives.KeptVersions>();
builder.Services.AddSingleton<Kumbu.Server.Drives.DriveRecord>();
builder.Services.AddHostedService<Kumbu.Server.Drives.KeptVersionSweeper>();
builder.Services.AddSingleton<Kumbu.Server.Drives.DriveWriter>();
builder.Services.AddSingleton<PendingConnections>();
builder.Services.AddSingleton<NextcloudLogin>();
builder.Services.AddSingleton<PendingSweep>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<PendingSweep>());
builder.Services.AddSingleton<WikipediaLanguagesSetting>();
builder.Services.AddSingleton<VaultLanguages>();
// An agent's requests to external sources count against limits of their own, curl's defaults, whatever curl's
// switches say (external notes design §7).
builder.Services.AddKeyedSingleton(WikipediaArticles.Limits, (sp, _) =>
    new Kumbu.Server.Curl.FetchLimits(Options.Create(new KumbuOptions()), sp.GetRequiredService<TimeProvider>()));
// People's own sessions count too, more generously, so that one account can't hold them up for everyone else. No
// bound for the server: the clients' own slots bound what the server asks at once, and a shared one here would let a
// few people's sessions refuse everyone else's.
builder.Services.AddKeyedSingleton(WikipediaArticles.SessionLimits, (sp, _) => new Kumbu.Server.Curl.FetchLimits(
    Options.Create(new KumbuOptions { Curl = new CurlOptions { PerHour = WikipediaArticles.SessionsPerHour, PerUser = WikipediaArticles.SessionsAtOnce, Server = int.MaxValue } }),
    sp.GetRequiredService<TimeProvider>()));
builder.Services.AddScoped<WikipediaArticles>();
builder.Services.AddSingleton<MarketplaceFetcher>();
builder.Services.AddSingleton<OAuthClients>();
builder.Services.AddSingleton<AuthorizationRequests>();
builder.Services.AddSingleton<OAuthTokens>();
builder.Services.AddSingleton<ServerSecret>();
builder.Services.AddSingleton<Invitations>();
builder.Services.AddSingleton<AccessRequests>();
builder.Services.AddSingleton<AccessChallenges>();
builder.Services.AddSingleton<Admin>();
builder.Services.AddSingleton<StorageQuota>();
builder.Services.AddSingleton<DeletionList>();
builder.Services.AddSingleton<RestoredDeletions>();
builder.Services.AddHostedService<RestoredDeletionsCheck>();
builder.Services.AddSingleton<Deletion>();
builder.Services.AddSingleton<Kumbu.Server.Welcome.WelcomeVault>();
builder.Services.AddSingleton<Kumbu.Server.Skills.SkillsVaults>();
builder.Services.AddSingleton<Rekeying>();
builder.Services.AddSingleton<PublicationStore>();
builder.Services.AddSingleton<Publications>();
builder.Services.AddSingleton<PublicationFollower>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<PublicationFollower>());
builder.Services.AddSingleton<BootstrapAdmin>();
builder.Services.AddSingleton<WrongKeyLimiter>();
builder.Services.AddSingleton<OAuthLimits>();
builder.Services.AddSingleton<AccountLimits>();
builder.Services.AddSingleton<SyncTickets>();
builder.Services.AddSingleton<ExportTickets>();
builder.Services.AddSingleton<Pairings>();
builder.Services.AddSingleton<UploadTickets>();
builder.Services.AddSingleton<SyncHub>();
builder.Services.AddSingleton<Notices>();
builder.Services.AddSingleton<Kumbu.Server.Proposals.Proposals>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<SyncHub>());

// The REST API's JSON: a required field that is missing or null is a bad request, not a null in a handler. And a
// body that can't be bound throws, so ApiErrors answers it as {"error": ...} like every other refusal.
builder.Services.ConfigureHttpJsonOptions(o =>
{
    o.SerializerOptions.RespectNullableAnnotations = true;
    o.SerializerOptions.RespectRequiredConstructorParameters = true;
});
builder.Services.Configure<RouteHandlerOptions>(o => o.ThrowOnBadRequest = true);
// The WebDAV challenge's realm, "Kumbu²" (CallerMiddleware.DavChallenge), isn't ASCII, which Kestrel refuses in a header
// unless the selector gives an encoding: ISO-8859-1, which clients read a realm in. Kestrel asks twice. When a header is
// set, by its name: only WWW-Authenticate gets one, so every other header outside ASCII is still refused (a 500), as
// without the selector. When it writes the headers it knows, WWW-Authenticate among them, with an empty name (Kestrel 10):
// that must give ISO-8859-1 too, or the realm goes out as "Kumbu?"; the values it writes then all passed the check by
// name, so the others are ASCII, which ISO-8859-1 writes unchanged. DavAuthTests pins both over Kestrel.
builder.WebHost.ConfigureKestrel(kestrel => kestrel.ResponseHeaderEncodingSelector = name =>
    name.Length == 0 || name.Equals(Microsoft.Net.Http.Headers.HeaderNames.WWWAuthenticate, StringComparison.OrdinalIgnoreCase) ? System.Text.Encoding.Latin1 : null);
builder.Services.AddOpenApi();

// Per request: CallerMiddleware resolves the caller; its credential decides which vaults the store can open,
// and its writer label goes on every write. Scoped, and nothing singleton may depend on them.
builder.Services.AddHttpContextAccessor();
builder.Services.AddScoped(RequestCaller.Current);
builder.Services.AddScoped<ICaller>(sp => sp.GetRequiredService<RequestCaller>());
builder.Services.AddScoped(sp => sp.GetRequiredService<RequestCaller>().Credential);
// By hand: the constructor that takes Publications is internal, and DI only sees public ones.
builder.Services.AddScoped(sp => new EncryptedNoteStore(
    sp.GetRequiredService<VaultCatalog>(), sp.GetRequiredService<ICredential>(), sp.GetService<SearchIndex>(), sp.GetService<ApiKeys>(),
    sp.GetService<PdfAnalysisRunner>(), sp.GetRequiredService<Publications>(), sp.GetRequiredService<StorageQuota>(),
    sp.GetRequiredService<RequestCaller>().User?.Id)
{
    MineNotForAi = ct => NoteApi.MineNotForAiAsync(sp.GetRequiredService<RequestCaller>(), sp.GetRequiredService<NotForAiVaults>(), ct),
    RelinkArticles = async (vaultId, ct) =>
    {
        await sp.GetRequiredService<WikipediaArticles>().RelinkAsync(vaultId, ct);
        await sp.GetRequiredService<ZoteroItems>().RelinkAsync(vaultId, ct);
    },
    // A client that can't keep a single file read-only doesn't see external notes (ADR 0190): an API key on the REST API,
    // whose Obsidian devices the server can't tell from agents' (agents read articles through sh on /mcp), and every
    // WebDAV share. A session, the web app's offline copy among them, sees them.
    HidesExternal = sp.GetRequiredService<ICredential>() switch
    {
        DavShareCredential => true,
        ApiKeyCredential => sp.GetRequiredService<IHttpContextAccessor>().HttpContext?.Request.Path.StartsWithSegments("/api") == true,
        _ => false,
    },
    DriveReader = sp.GetRequiredService<DriveReader>(),
    DrivesTakeChanges = sp.GetRequiredService<IOptions<KumbuOptions>>().Value.Drives.Writing,
});
builder.Services.AddScoped<WriterLabels>();
builder.Services.AddScoped<IWriterLabels>(sp => sp.GetRequiredService<WriterLabels>());
builder.Services.AddScoped<INoteStore>(sp => sp.GetRequiredService<EncryptedNoteStore>());
builder.Services.AddScoped<ISearchIndex>(sp => sp.GetRequiredService<EncryptedNoteStore>());
builder.Services.AddScoped<NoteWriter>();
builder.Services.AddScoped<NoteMover>();
builder.Services.AddScoped<TreeWriter>();
builder.Services.AddScoped<Replacer>();
builder.Services.AddScoped<TagRenamer>();
builder.Services.AddScoped<DeepLinks>();
builder.Services.AddScoped<Kumbu.Server.Proposals.AgentProposals>();
builder.Services.AddScoped<Kumbu.Server.Proposals.DriveProposals>();
builder.Services.AddScoped<Kumbu.Server.Proposals.DriveApprovals>();
builder.Services.AddScoped<Kumbu.Core.Proposals.IDriveRemovals>(sp => sp.GetRequiredService<Kumbu.Server.Proposals.DriveProposals>());
builder.Services.AddScoped<Kumbu.Core.Proposals.IAgentProposals, Kumbu.Server.Proposals.ShellProposals>();
builder.Services.AddScoped<BoardService>();
builder.Services.AddScoped(sp => new ChangesetReverter(
    sp.GetRequiredService<INoteStore>(), sp.GetRequiredService<NoteWriter>(), sp.GetRequiredService<Plans>(), sp.GetRequiredService<IWriterLabels>()));
builder.Services.AddScoped(sp => new Checkpoints(
    sp.GetRequiredService<INoteStore>(), sp.GetRequiredService<NoteWriter>(), sp.GetRequiredService<Plans>(),
    sp.GetRequiredService<IOptions<KumbuOptions>>().Value.Vaults.CheckpointLimit, sp.GetRequiredService<IWriterLabels>()));
builder.Services.AddSingleton<ExtractionGate>();
builder.Services.AddSingleton<Kumbu.Server.Api.HeavyCallGate>();
builder.Services.AddScoped(sp => sp.GetRequiredService<Kumbu.Server.Api.HeavyCallGate>().For(sp.GetRequiredService<RequestCaller>().User?.Id ?? ""));
builder.Services.AddScoped<IAttachmentPixels, AttachmentPixels>();
builder.Services.AddScoped<IPublisher, ShellPublisher>();
builder.Services.AddScoped<Kumbu.Core.External.IExternalSources, ShellExternal>();
builder.Services.AddScoped<IStorageFigures, ShellStorageFigures>();
builder.Services.AddScoped<Kumbu.Server.Jobs.BackgroundJobs>();
builder.Services.AddScoped<Kumbu.Core.Jobs.IBackgroundJobs>(sp => sp.GetRequiredService<Kumbu.Server.Jobs.BackgroundJobs>());
builder.Services.AddScoped<Kumbu.Core.Sh.IAiProviders, Kumbu.Server.Providers.ShellAiProviders>();
builder.Services.AddScoped<ISkillUpdates, RecordedSkillUpdates>();
// The shell takes it through ActivatorUtilities: sh calendar's today is the caller's.
builder.Services.AddScoped<ICallerZone, AccountCallerZone>();
// The calendar's writes for the REST API; the shell makes its own. Today is the writer's clock, in the caller's zone.
builder.Services.AddScoped(sp =>
{
    var writer = sp.GetRequiredService<NoteWriter>();
    return new CalendarService(
        sp.GetRequiredService<INoteStore>(), writer, sp.GetRequiredService<BoardService>(), () => writer.Now, sp.GetRequiredService<ICallerZone>());
});
// The flag's writes for the REST API; Mark done's day is today as the calendar's is.
builder.Services.AddScoped(sp =>
{
    var writer = sp.GetRequiredService<NoteWriter>();
    return new FlagService(sp.GetRequiredService<INoteStore>(), writer, () => writer.Now, sp.GetRequiredService<ICallerZone>());
});
// The hand-off's writes for the REST API (ADR 0100); its done day is today as the calendar's is.
builder.Services.AddScoped(sp =>
{
    var writer = sp.GetRequiredService<NoteWriter>();
    return new Kumbu.Core.Handoffs.HandoffService(sp.GetRequiredService<INoteStore>(), writer, () => writer.Now, sp.GetRequiredService<ICallerZone>());
});
// The answers to a suggested link (link prediction) for the REST API.
builder.Services.AddScoped(sp => new SuggestionService(sp.GetRequiredService<INoteStore>(), sp.GetRequiredService<NoteWriter>()));
// history <folder> --since last: one time per key, app or share and path (ADR 0129).
builder.Services.AddScoped<IHistoryCursors, Kumbu.Server.Notes.HistoryCursors>();
builder.Services.AddScoped(sp => ActivatorUtilities.CreateInstance<Shell>(sp, BuildVersion.Full));

// Stateless Streamable HTTP is the SDK default: no Mcp-Session-Id, no server state between requests.
// Note: WithTools(typeof(ShTool)) compiles but binds to WithTools<T>(T target) with T = System.Type
// and silently registers no tools; the IEnumerable<Type> overload needs the collection expression.
// Without an explicit ServerInfo the SDK reports the entry assembly's name (the test host's, under tests).
// The message filters add the skills section to the handshake's instructions only (HandshakeInstructions).
builder.Services.AddSingleton<HandshakeCounter>();
builder.Services.AddMcpServer(o =>
    {
        o.ServerInfo = new Implementation { Name = "kumbu", Version = BuildVersion.Semver };
        o.ServerInstructions = ServerInstructions.Text;
        o.Filters.Request.CallToolFilters.Add(RequiredArguments.Filter);
        o.Filters.Request.CallToolFilters.Add(Notices.Filter);
        o.Filters.Message.IncomingFilters.Add(HandshakeInstructions.Incoming);
        o.Filters.Message.OutgoingFilters.Add(HandshakeInstructions.Outgoing);
    })
    .WithHttpTransport()
    .WithTools([typeof(ShTool), typeof(WriteTools), typeof(BoardTool), typeof(UploadTool)]);

var app = builder.Build();
// Optional parameters as the strictest MCP clients take them (ADR 0130), before the first tools/list.
foreach (var tool in app.Services.GetServices<ModelContextProtocol.Server.McpServerTool>())
{
    tool.ProtocolTool.InputSchema = PortableSchema.Of(tool.ProtocolTool.InputSchema);
}

// The curl key is made on the first start with curl on, so an unwritable key path fails now, not at the first fetch.
if (app.Services.GetRequiredService<IOptions<KumbuOptions>>().Value.Curl.Enabled) app.Services.GetRequiredService<Kumbu.Server.Curl.CurlKey>();
if (metricsEnabled) KumbuMetrics.ReadOnScrape(app.Services.GetRequiredService<SearchIndex>(), app.Services.GetRequiredService<VaultCatalog>(), app.Services.GetRequiredService<Kumbu.Server.Sharing.Memberships>());

if (bootstrapCommand)
{
    KumbuOptions options;
    try
    {
        options = app.Services.GetRequiredService<IOptions<KumbuOptions>>().Value;
    }
    catch (OptionsValidationException e)
    {
        await Console.Error.WriteLineAsync(string.Join(Environment.NewLine, e.Failures));
        return 2;
    }

    return await BootstrapAdmin.ExecuteAsync(app.Services.GetRequiredService<BootstrapAdmin>(), options.PublicUrl, Console.Out, Console.Error, CancellationToken.None);
}

var embeddingOptions = app.Services.GetRequiredService<IOptions<KumbuOptions>>().Value.Embeddings;
if (embeddingOptions is { Byok: true, ByokOffered: false })
{
    app.Logger.LogInformation("Kumbu:Embeddings:Byok is ignored: with an external default (Kumbu:Embeddings:Default) or Ollama the instance pays for everyone's embeddings");
}

if (embeddingOptions.Ollama is { On: true, Encrypted: false })
{
    // The host only: the address may carry more than the host, and logs travel.
    app.Logger.LogWarning("Embeddings come from Ollama at {Host} over plain http: the text of notes and searches crosses the network unencrypted", new Uri(embeddingOptions.Ollama.Url.Trim()).Host);
}

if (embeddingOptions.Ignored.ToList() is { Count: > 0 } ignored)
{
    app.Logger.LogInformation("In the Ollama mode these embedding providers are not offered: {Names}", string.Join(", ", ignored.Order(StringComparer.Ordinal)));
}

// Without ICU (globalization-invariant mode, or an image without libicu) .NET compares by code point.
if (!TextOrder.IsCultureAware)
{
    app.Logger.LogWarning("ICU is not available: sort, ls and rg order text by code point (umlauts after z)");
}

// Before anything else, forwarded headers included: the connection's own address decides (SidecarPeers).
app.Use(app.Services.GetRequiredService<SidecarPeers>().RefuseAsync);

if (app.Services.GetRequiredService<IOptions<KumbuOptions>>().Value.Proxy.Trusted)
{
    // Traefik reaches the container over a Docker network whose addresses Docker assigns, so no proxy address
    // can be pinned: any peer is trusted, safe only while the proxy is the only way in from outside the host (no
    // published port; the other containers on its networks are trusted too, an accepted limit). ForwardLimit 1 takes
    // the rightmost X-Forwarded-For entry, the one Traefik appended; whatever a client put there is ignored.
    // X-Forwarded-Proto (which Traefik overwrites) makes Request.IsHttps true for a request that reached Traefik over
    // https, for HSTS. Next, so that everything after sees the client's address and scheme. Otherwise neither is read.
    var forwarded = new ForwardedHeadersOptions { ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto, ForwardLimit = 1 };
    forwarded.KnownIPNetworks.Clear();
    forwarded.KnownProxies.Clear();
    app.UseForwardedHeaders(forwarded);
}

var publicUrl = app.Services.GetRequiredService<IOptions<KumbuOptions>>().Value.PublicUrl is { Length: > 0 } url ? url : null;
// Voice's one host joins connect-src only while voice is offered (ADR 0099); off, the policy is the one of before. The
// page can switch voice on or off, so each response asks.
var voiceAccess = app.Services.GetRequiredService<Kumbu.Server.Voice.VoiceAccess>();
app.UseSecurityHeaders(publicUrl, voiceAccess.PolicyHostAsync);
app.Use(ApiErrors.FaultsAsync);
app.Use(ApiErrors.BadRequestsAsync);
// Dot segments in an /api URL are refused as the client sent them: Kestrel resolves them before routing.
app.Use(ApiPaths.RefuseDotSegmentsAsync);
// A script or a worker loaded from the API: no page of the app does (Security.RefuseScriptLoadsAsync).
app.Use(Security.RefuseScriptLoadsAsync);

// The web app (web/, built into wwwroot): index.html changes with every build and must be revalidated, the
// hashed files under /assets never change. Before routing: static files need no caller.
var webContentTypes = new Microsoft.AspNetCore.StaticFiles.FileExtensionContentTypeProvider();
webContentTypes.Mappings[".wasm"] = "application/wasm"; // streaming compilation needs it (Pyodide, Argon2id)
// Pyodide's packages are wheels, zip archives; without a type the static files middleware answers 404.
webContentTypes.Mappings[".whl"] = "application/zip";
var webApp = new StaticFileOptions
{
    ContentTypeProvider = webContentTypes,
    OnPrepareResponse = context =>
    {
        // The reader page, s.html, and the skill page, k.html, are never cached (publish spec §3.12, skills design §3.12).
        context.Context.Response.Headers.CacheControl = context.Context.Request.Path.StartsWithSegments("/assets")
            ? "public, max-age=31536000, immutable"
            : ReaderPaths.Is(context.Context.Request.Path) ? "no-store" : "no-cache";
    },
};
// Switched off, Pyodide is not served (Python preview design §6.3). The Worker's script still is: the app shell's
// service worker keeps it with the rest of /assets, and a file that doesn't answer would fail its install, offline
// mode with it. Without Pyodide the script runs nothing.
if (!app.Services.GetRequiredService<IOptions<KumbuOptions>>().Value.Python.Enabled)
{
    app.Use((context, next) =>
    {
        if (Security.IsPyodideFile(context.Request.Path))
        {
            context.Response.StatusCode = StatusCodes.Status404NotFound;
            return Task.CompletedTask;
        }
        return next(context);
    });
}
app.UseDefaultFiles();
app.UseStaticFiles(webApp);

// The sync hints (GET /api/ws); the server pings every 30 s, so proxies and phones keep the connection.
// A peer that answers no ping within a minute (a phone that went away) is dropped, not kept until TCP gives up.
app.UseWebSockets(new WebSocketOptions { KeepAliveInterval = SyncHub.CheckInterval, KeepAliveTimeout = TimeSpan.FromSeconds(60) });

// Routing first, so that CallerMiddleware sees the endpoint and its AllowAnonymous.
app.UseRouting();
if (metricsEnabled) app.UseKumbuHttpMetrics();
app.UseOAuthCors();
app.UseMiddleware<CallerMiddleware>();
app.UseCallerRules(publicUrl);
app.MapGet("/healthz", () => "ok").AllowAnonymous().ExcludeFromDescription();
// Anonymous, so a tab on the sign-in screen can ask too: the web app compares it with its own when it becomes visible.
app.MapGet("/api/version", () => TypedResults.Ok(new VersionView(BuildVersion.Full))).AllowAnonymous();
app.MapMcp("/mcp");
// One URL per connection (Ruling 18): CallerMiddleware answers for an unknown id and, until a token is valid, 401.
app.MapMcp("/mcp/c/{id}");
app.MapDiscovery();
app.MapOAuthEndpoints();
app.MapOpenApi("/api/openapi.json").AllowAnonymous();
app.MapAccountApi();
app.MapWikipediaApi();
app.MapZoteroApi();
app.MapDrivesApi();
app.MapDriveFilesApi();
app.MapTwoFactorApi();
app.MapAccessRequestApi();
app.MapLegalApi();
app.MapDiscreetApi();
app.MapConnectionApi();
app.MapNoteApi();
app.MapGraphApi();
app.MapHistoryApi();
app.MapBoardApi();
app.MapCalendarApi();
app.MapEmbeddingsKeyApi();
Kumbu.Server.Voice.VoiceApi.MapVoiceApi(app);
Kumbu.Server.Ai.AiApi.MapAiApi(app);
Kumbu.Server.Providers.ProvidersAdminApi.MapProvidersAdminApi(app);
app.MapFetchSitesApi();
app.MapFetchLogApi();
app.MapFavouritesApi();
app.MapWatchApi();
Kumbu.Server.Proposals.ProposalApi.MapProposalApi(app);
app.MapVaultIconsApi();
app.MapAccountSettingsApi();
app.MapMirrorSlotsApi();
app.MapFlagApi();
app.MapProtectionApi();
app.MapHandoffApi();
app.MapSimilarApi();
app.MapRecentApi();
app.MapWriteActivityApi();
app.MapJobsApi();
app.MapCalloutsApi();
app.MapTasksApi();
app.MapReplaceApi();
app.MapTagApi();
app.MapPropertyApi();
app.MapQueryApi();
app.MapConsoleApi();
app.MapUploadApi();
app.MapFileApi();
app.MapAgentUploadApi();
app.MapSyncApi();
app.MapPairingApi();
app.MapExportApi();
app.MapSharingApi();
app.MapPublicationApi();
app.MapSkillsApi();
app.MapMarketplaceApi();
app.MapSkillUpdatesApi();
app.MapReaderApi();
app.MapAiLinks();
app.MapSkillPageApi();
// The reader page (publish spec §3.12) and the skill page (skills design §3.12), entries of their own: the code is in
// the fragment, which reaches no server. HEAD too, which would otherwise fall through to the web app's shell.
foreach (var (route, file) in new[] { ("/s", "s.html"), ("/k", "k.html") })
{
    app.MapMethods(route, [HttpMethods.Get, HttpMethods.Head], (IWebHostEnvironment environment) => environment.WebRootFileProvider.GetFileInfo(file) is { Exists: true } page
        ? Results.Stream(page.CreateReadStream(), "text/html")
        : Results.NotFound()).AllowAnonymous().ExcludeFromDescription();
}

// WebDAV (WebDAV design §3.7): a client probes / with OPTIONS before it goes to /dav/, and a PROPFIND on / gets no web app.
// With WebDAV switched off, / advertises nothing: OPTIONS and PROPFIND there are answered as on any other page.
if (app.Services.GetRequiredService<IOptions<KumbuOptions>>().Value.Dav.Enabled)
{
    app.MapMethods("/", [HttpMethods.Options], (HttpContext http) => DavHeaders.Options(http.Response, DavHeaders.RootMethods)).AllowAnonymous().ExcludeFromDescription();
    app.MapMethods("/", ["PROPFIND"], (HttpContext http) =>
    {
        http.Response.StatusCode = StatusCodes.Status405MethodNotAllowed;
        http.Response.Headers.Allow = DavHeaders.RootMethods;
    }).AllowAnonymous().ExcludeFromDescription();
}

// Everything under /dav, /dav itself included: CallerMiddleware lets OPTIONS through without a caller and everything else
// only with a share's.
app.MapDav();

// An unknown /api or /mcp path is a JSON 404, never the web app. These are the more specific fallbacks, so they
// win over the web app's; and they are not anonymous: CallerMiddleware still asks for a caller first.
app.MapFallback("/api/{**path}", () => Results.Json(new { error = "Not found." }, statusCode: StatusCodes.Status404NotFound));
app.MapFallback("/mcp/{**path}", () => Results.Json(new { error = "Not found." }, statusCode: StatusCodes.Status404NotFound));
// A missing build file (an old chunk after a redeploy) is a plain 404: the shell in its place would fail as a script.
app.MapFallback("/assets/{**path}", () => Results.NotFound()).AllowAnonymous();
// Every other path is the web app's router's: index.html, without signing in (the app itself asks for that).
// Not the default pattern, which skips paths with an extension: a note's address ends in .md.
app.MapFallbackToFile("{**path}", "index.html", webApp).AllowAnonymous();

app.Run();
return 0;

public partial class Program;
