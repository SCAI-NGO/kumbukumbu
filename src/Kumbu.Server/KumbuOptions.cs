// SPDX-License-Identifier: AGPL-3.0-or-later
using MongoDB.Driver;

namespace Kumbu.Server;

public sealed class KumbuOptions
{
    public const int MinDevTokenLength = 16;

    public const string DevTokenMessage =
        "Kumbu:DevToken must be at least 16 characters (generate one with: openssl rand -hex 32)";

    /// <summary>Rejects blank, short and the old placeholder token: if there is a dev token, it must be a real secret.</summary>
    public static bool IsUsableDevToken(string token) =>
        !string.IsNullOrWhiteSpace(token)
        && token.Trim().Length >= MinDevTokenLength
        && token != "change-me";

    /// <summary>Optional: without it (empty or unset) the dev token opens nothing, as on a public instance.</summary>
    public string? DevToken { get; set; }

    public bool HasDevToken => !string.IsNullOrEmpty(DevToken);

    /// <summary>
    /// Where users reach this instance (<c>KUMBU_PUBLIC_URL</c>, e.g. <c>https://kumbu.tidesson.net</c>): an origin,
    /// scheme, host and optional port, nothing more. Links (invitations) are built from it. Optional, but the
    /// <c>bootstrap-admin</c> command refuses to run without it.
    /// </summary>
    public string? PublicUrl { get; set; }

    /// <summary>True for an absolute http(s) URL that is only an origin: no path, query, fragment or user info.</summary>
    public static bool IsUsablePublicUrl(string url) =>
        Uri.TryCreate(url, UriKind.Absolute, out var uri)
        && (uri.Scheme == Uri.UriSchemeHttps || uri.Scheme == Uri.UriSchemeHttp)
        && uri.AbsolutePath == "/"
        && uri.Query == ""
        && uri.Fragment == ""
        && uri.UserInfo == "";

    public ProxyOptions Proxy { get; set; } = new();

    public MongoOptions Mongo { get; set; } = new();

    public SeedOptions Seed { get; set; } = new();

    public RecoveryOptions Recovery { get; set; } = new();

    public VaultOptions Vaults { get; set; } = new();

    public SearchOptions Search { get; set; } = new();

    public EmbeddingsOptions Embeddings { get; set; } = new();

    public OAuthOptions OAuth { get; set; } = new();

    public PrivacyOptions Privacy { get; set; } = new();

    public WikipediaOptions Wikipedia { get; set; } = new();

    public MountsOptions Mounts { get; set; } = new();

    public DrivesOptions Drives { get; set; } = new();

    public LegalOptions Legal { get; set; } = new();

    public TwoFactorOptions TwoFactor { get; set; } = new();

    public DeletionsOptions Deletions { get; set; } = new();

    public MetricsOptions Metrics { get; set; } = new();

    public PdfOptions Pdf { get; set; } = new();

    public PublishOptions Publish { get; set; } = new();
    public PythonOptions Python { get; set; } = new();

    public CurlOptions Curl { get; set; } = new();

    public ZoteroOptions Zotero { get; set; } = new();

    public ProvidersOptions Providers { get; set; } = new();

    public FiltersOptions Filters { get; set; } = new();

    public DavOptions Dav { get; set; } = new();

    public QuotaOptions Quota { get; set; } = new();

    public SkillsOptions Skills { get; set; } = new();

    public ActivityOptions Activity { get; set; } = new();

    public VoiceOptions Voice { get; set; } = new();

    public AiActionsOptions AiActions { get; set; } = new();

    public AccessRequestOptions AccessRequests { get; set; } = new();
}

/// <summary>AI actions (AI actions spec §10.3, ADR 0178). Off by default.</summary>
public sealed class AiActionsOptions
{
    /// <summary><c>KUMBU_AI_ACTIONS</c>: off, no AI actions and no LLM settings exist.</summary>
    public bool Enabled { get; set; }

    /// <summary><c>KUMBU_ADULT_MODE</c>: owners may mark a vault adult, and actions on an adult vault run only on models
    /// whose makers allow adult content (more AI providers spec §6, ADR 0186). On by default; off, adult vaults run no
    /// actions.</summary>
    public bool AdultMode { get; set; } = true;

    /// <summary>Running actions at once, per person and on the server.</summary>
    public int PerUser { get; set; } = 2;

    public int Server { get; set; } = 20;
}

/// <summary>Dictation and read-aloud through ElevenLabs (voice spec, ADR 0099). Off by default.</summary>
public sealed class VoiceOptions
{
    /// <summary><c>KUMBU_VOICE</c>: off, nothing of voice exists, not even in the Content Security Policy or the privacy
    /// statement.</summary>
    public bool Enabled { get; set; }

    /// <summary>The operator's ElevenLabs key (<c>KUMBU_VOICE_ELEVENLABS_KEY</c>): everyone's voice runs on it, and nobody
    /// is offered a key of their own. Sent to ElevenLabs only, never logged or returned.</summary>
    public string? ElevenLabsKey { get; set; }

    /// <summary>In place of <see cref="ElevenLabsKey"/>: a file holding it, e.g. a Docker secret under <c>/run/secrets/</c>.</summary>
    public string? ElevenLabsKeyFile { get; set; }

    /// <summary><c>KUMBU_VOICE_BYOK</c>: without an operator key, each person may save an ElevenLabs key of their own.</summary>
    public bool Byok { get; set; }

    /// <summary><c>KUMBU_VOICE_REGION</c>: <c>default</c>, <c>us</c>, or a data residency region, <c>eu</c>, <c>in</c> or
    /// <c>sg</c>; the key must belong to that ElevenLabs environment.</summary>
    public string Region { get; set; } = "default";

    /// <summary><c>KUMBU_VOICE_ZERO_RETENTION</c>: ElevenLabs' zero retention mode (<c>enable_logging=false</c>), which
    /// only its enterprise accounts may use.</summary>
    public bool ZeroRetention { get; set; }

    public string TtsModel { get; set; } = "eleven_v4_turbo";

    public string SttModel { get; set; } = "scribe_v3_live";

    /// <summary>The voice of everyone who chose none; unset, the account's first premade voice.</summary>
    public string? DefaultVoice { get; set; }

    /// <summary><c>KUMBU_VOICE_TTS_CHARACTERS</c>: with the operator's key, each person's monthly reading aloud in ElevenLabs
    /// characters, unless an admin set their own; 0 for no limit.</summary>
    public long TtsCharacters { get; set; }

    /// <summary><c>KUMBU_VOICE_STT_MINUTES</c>: with the operator's key, each person's monthly dictation in minutes, unless an
    /// admin set their own; 0 for no limit.</summary>
    public long SttMinutes { get; set; }

    /// <summary>A dictation's session ends after this long; the person starts another.</summary>
    public int MaxDictationSeconds { get; set; } = 600;

    /// <summary>The operator key set, or the one in <see cref="ElevenLabsKeyFile"/> (read now, trimmed); null for neither.</summary>
    public string? ReadKey() =>
        !string.IsNullOrEmpty(ElevenLabsKey) ? ElevenLabsKey : EmbeddingProviderOptions.ReadKey(string.IsNullOrEmpty(ElevenLabsKeyFile) ? null : ElevenLabsKeyFile);

    public bool HasOperatorKey => !string.IsNullOrEmpty(ElevenLabsKey) || !string.IsNullOrEmpty(ElevenLabsKeyFile);

    /// <summary>People may bring their own key: only without an operator key, as with TensorX.</summary>
    public bool ByokOffered => Enabled && Byok && !HasOperatorKey;

    /// <summary>Whether voice exists on this server at all: switched on, with a key someone can use.</summary>
    public bool Offered => Enabled && (HasOperatorKey || Byok);

    public static readonly IReadOnlyDictionary<string, string> Hosts = new Dictionary<string, string>(StringComparer.Ordinal)
    {
        ["default"] = "api.elevenlabs.io",
        ["us"] = "api.us.elevenlabs.io",
        ["eu"] = "api.eu.residency.elevenlabs.io",
        ["in"] = "api.in.residency.elevenlabs.io",
        ["sg"] = "api.sg.residency.elevenlabs.io",
    };

    /// <summary>The host of the region, for the server's requests and the browser's sockets alike.</summary>
    public string Host => Hosts[Region];
}

/// <summary>Strangers asking for an account from the sign-in page (access requests design; ADR 0093).</summary>
public sealed class AccessRequestOptions
{
    /// <summary>On (<c>KUMBU_ALLOW_ACCESS_REQUEST=true</c>), the sign-in page offers "Request access" and admins see the
    /// requests under Settings › Admin › Access requests. Off, the default: nobody can ask, and what was asked still expires.</summary>
    public bool Enabled { get; set; }

    /// <summary>Days an unanswered request is kept before it is deleted (<c>KUMBU_ACCESS_REQUEST_DAYS</c>), 1 to 365. An
    /// answered one is deleted at once.</summary>
    public int Days { get; set; } = 30;
}

/// <summary>The activity chart (activity chart design §3).</summary>
public sealed class ActivityOptions
{
    /// <summary>Days of write counts kept and shown, today included (<c>KUMBU_ACTIVITY_DAYS</c>), 1 to 3650.</summary>
    public int Days { get; set; } = 90;
}

/// <summary>Skills and the marketplaces they can be installed from.</summary>
public sealed class SkillsOptions
{
    public MarketplacesOptions Marketplaces { get; set; } = new();

    /// <summary>Optional (<c>KUMBU_GITHUB_TOKEN</c>): a GitHub token, for more than 60 requests an hour. Sent to
    /// api.github.com only, never logged or returned.</summary>
    public string? GitHubToken { get; set; }

    /// <summary>In place of <see cref="GitHubToken"/>: a file holding it, e.g. a Docker secret under <c>/run/secrets/</c>.
    /// Its line breaks at the end are not part of it.</summary>
    public string? GitHubTokenFile { get; set; }

    /// <summary>The token set, or the one in <see cref="GitHubTokenFile"/> (read now, trimmed); null for neither.</summary>
    public string? ReadGitHubToken() =>
        !string.IsNullOrEmpty(GitHubToken) ? GitHubToken
        : string.IsNullOrEmpty(GitHubTokenFile) ? null
        : File.ReadAllText(GitHubTokenFile).Trim() is { Length: > 0 } token ? token : null;
}

/// <summary>Skill marketplaces on GitHub.</summary>
public sealed class MarketplacesOptions
{
    /// <summary>Off (<c>KUMBU_SKILLS_MARKETPLACES=false</c>), the web app hides the Marketplaces tab and the server
    /// fetches nothing; installed copies stay.</summary>
    public bool Enabled { get; set; } = true;
}

/// <summary>The storage quota (WebDAV design §3.10).</summary>
public sealed class QuotaOptions
{
    /// <summary>The limit of every user without an override (<c>KUMBU_QUOTA_DEFAULT</c>): a size such as <c>2GB</c> or
    /// <c>500MB</c>, binary prefixes (<see cref="Accounts.QuotaSize"/>). Empty or <c>0</c>, the default: no limit, so a
    /// server updated to this version changes nothing until its admin sets one.</summary>
    public string? Default { get; set; }
}

/// <summary>WebDAV access with a share's username and password (WebDAV design §3.2).</summary>
public sealed class DavOptions
{
    /// <summary>Off (<c>KUMBU_DAV_ENABLED=false</c>), <c>/dav/</c> answers 404; shares can still be made and revoked,
    /// and work again once it is on.</summary>
    public bool Enabled { get; set; } = true;
}

/// <summary>Publishing notes behind a link (publish design §3.13).</summary>
public sealed class PublishOptions
{
    /// <summary>Off (<c>KUMBU_PUBLISH_ENABLED=false</c>), nothing is published, updated or read; withdrawing still works.</summary>
    public bool Enabled { get; set; } = true;
}

/// <summary>Fetching from the web for the vault, <c>sh curl</c> (named sources and curl design §3.2): off by default, as it makes the server reach out to the web.</summary>
public sealed class CurlOptions
{
    /// <summary>On (<c>KUMBU_CURL=true</c>), <c>curl</c> fetches for the people whose agents may; off, it answers that it is off.</summary>
    public bool Enabled { get; set; }

    /// <summary>On (<c>KUMBU_CURL_ANY_HOST=true</c>), each person may let her agents fetch from any public site, without a key.</summary>
    public bool AnyHost { get; set; }

    /// <summary>Fetches per person per hour (<c>KUMBU_CURL_PER_HOUR</c>).</summary>
    public int PerHour { get; set; } = 120;

    /// <summary>Fetches running at once per person (<c>KUMBU_CURL_PER_USER</c>): two of the server's sixteen by default, so
    /// that a few accounts can't hold every slot (audit 0.8.0, L8-14).</summary>
    public int PerUser { get; set; } = 2;

    /// <summary>Fetches running at once on the server (<c>KUMBU_CURL_SERVER</c>).</summary>
    public int Server { get; set; } = 16;

    /// <summary>The curl key (<c>KUMBU_CURL_KEY</c>): 32 random bytes in base64, which seal the fetch log's entries without a
    /// vault and the confirmations of sources, and open the 0.8.0 preview's sites until they move under their person's fetch
    /// key. It is not in the database.</summary>
    public string? Key { get; set; }

    /// <summary>In place of <see cref="Key"/>: a file holding it, e.g. a Docker secret (<c>KUMBU_CURL_KEY_FILE</c>).</summary>
    public string? KeyFile { get; set; }

    /// <summary>With neither, the server makes the key here once (mode 0600), on a volume that outlives the container.</summary>
    public string KeyPath { get; set; } = "/data/curl.key";

    /// <summary>The key set, or the one in <see cref="KeyFile"/> (read now); null for neither. Throws when it isn't 32 bytes of base64.</summary>
    public byte[]? ReadKey()
    {
        var text = !string.IsNullOrEmpty(Key) ? Key : string.IsNullOrEmpty(KeyFile) ? null : File.ReadAllText(KeyFile);
        return text is null ? null : ParseKey(text);
    }

    /// <summary>The 32 bytes in <paramref name="text"/> (base64, line breaks around it ignored).</summary>
    public static byte[] ParseKey(string text)
    {
        var key = Convert.FromBase64String(text.Trim());
        return key.Length == 32 ? key : throw new FormatException("not 32 bytes");
    }
}

/// <summary>Zotero items as external notes (Zotero items design §5.2): on by default, as the host is fixed and every request
/// carries the person's own key, so there is nothing for an operator to pay or open up.</summary>
public sealed class ZoteroOptions
{
    /// <summary>Off (<c>KUMBU_ZOTERO=false</c>), nobody connects Zotero or adds and updates its items; its notes stay readable.</summary>
    public bool Enabled { get; set; } = true;
}

/// <summary>External providers (the providers admin design): the key that seals the server's provider keys in the database.</summary>
public sealed class ProvidersOptions
{
    /// <summary>The sealing key (<c>KUMBU_PROVIDERS_SEALING_KEY</c>): 32 random bytes in base64. It is never generated: without
    /// it, the page offers people's own keys only. It is not in the database.</summary>
    public string? SealingKey { get; set; }

    /// <summary>In place of <see cref="SealingKey"/>: a file holding it, e.g. a Docker secret (<c>KUMBU_PROVIDERS_SEALING_KEY_FILE</c>).</summary>
    public string? SealingKeyFile { get; set; }

    /// <summary>The key set, or the one in <see cref="SealingKeyFile"/> (read now); null for neither. Throws when it isn't 32 bytes of base64.</summary>
    public byte[]? ReadKey()
    {
        var text = !string.IsNullOrEmpty(SealingKey) ? SealingKey : string.IsNullOrEmpty(SealingKeyFile) ? null : File.ReadAllText(SealingKeyFile);
        return text is null ? null : CurlOptions.ParseKey(text);
    }
}

/// <summary>Import filters, Python run on the server (import filters spec §7): off by default, as it runs people's code.</summary>
public sealed class FiltersOptions
{
    /// <summary>On (<c>KUMBU_FILTERS=true</c>), <c>curl --filter</c>, <c>filter run</c> and a source's filter run; off, they answer that they are off.</summary>
    public bool Enabled { get; set; }

    /// <summary>The most a run may take, loading Python included (<c>KUMBU_FILTERS_SECONDS</c>).</summary>
    public int Seconds { get; set; } = 60;

    /// <summary>The most memory a run may hold, resident (<c>KUMBU_FILTERS_MEMORY_MB</c>).</summary>
    public int MemoryMb { get; set; } = 1024;

    /// <summary>Runs at once on the server (<c>KUMBU_FILTERS_SERVER</c>); one per person.</summary>
    public int Server { get; set; } = 2;

    /// <summary>Deno, which runs Pyodide (<c>KUMBU_FILTERS_DENO</c>); the image carries it here.</summary>
    public string Deno { get; set; } = "/usr/local/bin/deno";

    /// <summary>Pyodide's files with numpy, pandas and scipy (<c>KUMBU_FILTERS_PYODIDE</c>); the image carries them here.</summary>
    public string Pyodide { get; set; } = "/app/pyodide";
}

/// <summary>Python blocks in notes, run in the browser (Python preview design §6.3).</summary>
public sealed class PythonOptions
{
    /// <summary>Off (<c>KUMBU_PYTHON=false</c>), the web app doesn't run Python blocks and the Pyodide files (<c>/assets/pyodide-*</c>)
    /// answer 404. The Python worker's script is still served, as the app shell's service worker keeps it; it runs nothing without Pyodide.</summary>
    public bool Enabled { get; set; } = true;
}

/// <summary>The PDF sidecar, which parses PDFs and decodes images in a container of its own (<see cref="Attachments.PdfSidecar"/>).</summary>
public sealed class PdfOptions
{
    /// <summary>Its base URL (Compose: <c>http://pdf:8090</c>); empty, PDFs aren't analysed and nothing is rendered.</summary>
    public string Url { get; set; } = "";

    /// <summary>The sidecar's base limit for an analysis; it adds 0.5 s per page, up to 20 minutes.</summary>
    public int AnalysisSeconds { get; set; } = 30;

    /// <summary>The sidecar's limit for rendering a page or an image.</summary>
    public int RenderSeconds { get; set; } = 10;
}

/// <summary>The Prometheus endpoint, on a port of its own (<see cref="Metrics.MetricsServer"/>).</summary>
public sealed class MetricsOptions
{
    public bool Enabled { get; set; } = true;

    /// <summary>Where to listen; loopback by default. In a container it must be an address the scraper can reach.</summary>
    public string Url { get; set; } = "http://127.0.0.1:9464";
}

/// <summary>Where the ids of deleted users are listed, outside the database (<see cref="Accounts.DeletionList"/>).</summary>
public sealed class DeletionsOptions
{
    /// <summary>Optional: a directory of its own (Compose: <c>/deletions</c> on the <c>deletions</c> volume), kept out
    /// of database restores. Unset, deletions are not listed and a restored user can't be detected.</summary>
    public string? Path { get; set; }
}

/// <summary>Wikipedia as a source of external notes (external notes design §5.4): one switch for the server, no
/// per-person override, independent of curl's.</summary>
public sealed class WikipediaOptions
{
    /// <summary><c>KUMBU_WIKIPEDIA</c>: articles may be added and updated; default true. Off, those already stored stay readable.</summary>
    public bool Enabled { get; set; } = true;
}

/// <summary>Which mount vaults people may make (the mount vaults design, §9); an admin can set it per person.</summary>
public sealed class MountsOptions
{
    /// <summary><c>KUMBU_MOUNTS_WEBDAV</c>: may people add WebDAV drives; default false, as a drive makes the server fetch from an
    /// address a person chose (the WebDAV drives design, §3.1).</summary>
    public bool WebDav { get; set; }
}

/// <summary>What the server lets a WebDAV drive reach (the WebDAV drives design, §3.2).</summary>
public sealed class DrivesOptions
{
    /// <summary>The address ranges on private networks that drives may reach, as CIDR notation separated by commas or spaces
    /// (<c>KUMBU_DRIVES_PRIVATE_NETWORKS</c>, e.g. <c>192.168.1.0/24, fd00:1::/64</c>); empty by default. Loopback and
    /// link-local ranges are refused at startup, so that no list opens them.</summary>
    public string PrivateNetworks { get; set; } = "";

    /// <summary><c>KUMBU_DRIVES_WRITING</c>: may a drive's owner let Kumbu² change files on it (writing to drives design §6); default
    /// false. Off, nothing is written to any drive, whatever its own switch says.</summary>
    public bool Writing { get; set; }

    /// <summary>The entries of <see cref="PrivateNetworks"/>, as written.</summary>
    internal IEnumerable<string> Entries => PrivateNetworks.Split([',', ' ', ';', '\n', '\t'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

    /// <summary>The ranges <see cref="PrivateNetworks"/> names; an entry that doesn't read is left out (the validator refuses it).</summary>
    public IReadOnlyList<System.Net.IPNetwork> Networks => [.. Entries.Select(e => System.Net.IPNetwork.TryParse(e, out var n) ? (System.Net.IPNetwork?)n : null).OfType<System.Net.IPNetwork>()];
}

/// <summary>What the deletion receipt's reply to a privacy request is signed with.</summary>
public sealed class PrivacyOptions
{
    /// <summary>Optional: the deployer's privacy contact (<c>KUMBU_PRIVACY_CONTACT</c>), e.g. <c>privacy@example.org</c>;
    /// unset, the reply leaves a placeholder.</summary>
    public string? Contact { get; set; }
}

/// <summary>The imprint and the privacy statement (ADR 0092).</summary>
public sealed class TwoFactorOptions
{
    /// <summary><c>KUMBU_REQUIRE_TWO_FACTOR</c>: on, a session of someone without a second factor can do nothing but set one
    /// up (ADR 0135). Off by default.</summary>
    public bool Required { get; set; }
}

public sealed class LegalOptions
{
    /// <summary><c>KUMBU_LEGAL</c>: on, the sign-in page and the app show them. Off by default: a private instance needs neither,
    /// and a public one's operator has an imprint to write first.</summary>
    public bool Enabled { get; set; }

    /// <summary>The operator's folder (Compose: <c>/legal</c>, from <c>KUMBU_LEGAL_DIR</c>) with <c>imprint.md</c> and, to replace
    /// the shipped statement, <c>privacy.md</c>; each also as <c>imprint.de.md</c>, <c>privacy.de.md</c> and so on per language.</summary>
    public string? Path { get; set; }
}

public sealed class OAuthOptions
{
    /// <summary>How long an app connection's access token lasts (<c>KUMBU_OAUTH_ACCESS_TOKEN_MINUTES</c>).</summary>
    public int AccessTokenMinutes { get; set; } = 60;

    /// <summary>Test and development only: lets a client metadata document be fetched over http from a loopback address.</summary>
    public bool AllowLoopbackClients { get; set; }
}

/// <summary>External embedding providers (<c>Kumbu:Embeddings:Providers:&lt;name&gt;:…</c>). A vault uses one when its
/// owner opts in; as the <see cref="Default"/> it asks the owners who never chose (ADR 0228).</summary>
public sealed class EmbeddingsOptions
{
    public Dictionary<string, EmbeddingProviderOptions> Providers { get; set; } = new(StringComparer.Ordinal);

    /// <summary>The provider of every vault whose owner never chose one (<c>KUMBU_EMBEDDINGS_DEFAULT</c>): <c>internal</c>
    /// (the model on this server, <see cref="SearchOptions.Model"/>) or the name of one of <see cref="Providers"/>.
    /// An external one is asked about first: until the owner's yes the vault stays on the internal model (ADR 0228).
    /// Owners can still choose another, the internal model included.</summary>
    public string Default { get; set; } = Search.EmbeddingProviders.Internal;

    /// <summary>Whether people may save their own TensorX key and have their vaults embedded with it
    /// (<c>KUMBU_EMBEDDINGS_BYOK</c>, <see cref="Search.Byok"/>). Off by default.</summary>
    public bool Byok { get; set; }

    /// <summary>The operator's own Ollama (<c>KUMBU_OLLAMA_*</c>): once it has an address, it is the one provider of
    /// every vault and replaces the other external providers and the BYOK switch.</summary>
    public OllamaOptions Ollama { get; set; } = new();

    /// <summary>What vaults whose owner never chose are embedded by: Ollama while it is on, else <see cref="Default"/>.</summary>
    public string EffectiveDefault => Ollama.On ? OllamaOptions.Name : Default;

    /// <summary>The external providers owners can choose from: Ollama alone while it is on, else <see cref="Providers"/>.</summary>
    public IReadOnlyDictionary<string, EmbeddingProviderOptions> Offered => Ollama.On
        ? new Dictionary<string, EmbeddingProviderOptions>(StringComparer.Ordinal) { [OllamaOptions.Name] = Ollama.ToProvider() }
        : Providers;

    /// <summary>The configured providers the Ollama mode sets aside.</summary>
    public IEnumerable<string> Ignored => Ollama.On ? Providers.Keys : [];

    /// <summary>The switch counts only while vaults are embedded on this server by default: with an external default the
    /// operator pays for everyone's embeddings, and an own key has nothing to add.</summary>
    public bool ByokOffered => Byok && EffectiveDefault == Search.EmbeddingProviders.Internal;
}

/// <summary>Embeddings from an Ollama the operator runs (<c>Kumbu:Embeddings:Ollama:…</c>): Qwen3-Embedding at 1024
/// values, the same model as <see cref="Search.Byok"/>, through Ollama's OpenAI-compatible endpoint.</summary>
public sealed class OllamaOptions
{
    /// <summary>The provider's name, as vault metas and the owners' choice know it.</summary>
    public const string Name = "ollama";

    /// <summary>The Qwen3-Embedding sizes Ollama offers.</summary>
    public static IReadOnlyList<string> Models { get; } = ["0.6b", "4b", "8b"];

    /// <summary>e.g. <c>http://ollama:11434</c> (<c>KUMBU_OLLAMA_URL</c>); blank (Compose passes an empty value when unset)
    /// switches the mode off.</summary>
    public string Url { get; set; } = "";

    public string Model { get; set; } = "8b";

    /// <summary>A file holding a bearer token for a relay in front of Ollama; blank counts as none (Compose passes an
    /// empty value when unset).</summary>
    public string? TokenFile { get; set; }

    /// <summary>How often the model is asked for a vector so Ollama keeps it loaded; zero switches that off.</summary>
    public TimeSpan KeepAlive { get; set; } = TimeSpan.FromMinutes(4);

    public bool On => !string.IsNullOrWhiteSpace(Url);

    /// <summary>Whether the text of notes stays off the network: https, or Ollama on this machine.</summary>
    public bool Encrypted => Uri.TryCreate(Url.Trim(), UriKind.Absolute, out var uri) && (uri.Scheme == Uri.UriSchemeHttps || uri.IsLoopback);

    /// <summary>The token file, or null when none is set.</summary>
    public string? Token => string.IsNullOrWhiteSpace(TokenFile) ? null : TokenFile;

    public EmbeddingProviderOptions ToProvider() => new()
    {
        Driver = Search.EmbeddingDrivers.OpenAiCompatible,
        BaseUrl = BaseUrl,
        Model = $"qwen3-embedding:{Model}",
        ApiKeyFile = Token,
        Dimensions = 1024,
        QueryPrompt = "Instruct: Given a search query, retrieve the note sections that answer it\nQuery: ",
        Label = "Ollama",
        Description = "Run by this server's operator",
    };

    // Ollama serves the OpenAI-compatible API under /v1; the address may already carry it.
    private string BaseUrl => Url.Trim().TrimEnd('/') is var url && url.EndsWith("/v1", StringComparison.Ordinal) ? url : $"{url}/v1";
}

/// <summary>One external provider: a protocol (<see cref="Driver"/>), where it is, which model, and how it is described
/// to the owners who may choose it.</summary>
public sealed class EmbeddingProviderOptions
{
    /// <summary>The protocol: <c>openai-compatible</c> (<c>POST {BaseUrl}/embeddings</c>).</summary>
    public string Driver { get; set; } = "";

    /// <summary>e.g. <c>https://api.tensorx.ai/v1</c>; https, except for a provider on this machine (loopback).</summary>
    public string BaseUrl { get; set; } = "";

    public string Model { get; set; } = "";

    /// <summary>A file holding the API key, e.g. a Docker secret under <c>/run/secrets/</c>. Never the key itself in
    /// the configuration: environment variables end up in <c>docker inspect</c>, process listings and support dumps.
    /// Optional only for a loopback provider.</summary>
    public string? ApiKeyFile { get; set; }

    /// <summary>Asks the model for vectors of this length (models trained for it, as Qwen3-Embedding, keep most of
    /// their quality at a quarter); unset, the model's own length.</summary>
    public int? Dimensions { get; set; }

    /// <summary>Put before every search query, for models that embed queries with an instruction.</summary>
    public string? QueryPrompt { get; set; }

    /// <summary>What owners see; the name if unset.</summary>
    public string? Label { get; set; }

    /// <summary>What owners should know before their notes go there, e.g. "EU, zero data retention".</summary>
    public string? Description { get; set; }

    /// <summary>Texts per request.</summary>
    public int MaxBatch { get; set; } = 32;

    /// <summary>Per request; a slower answer counts as a failure and is retried.</summary>
    public int TimeoutSeconds { get; set; } = 30;

    /// <summary>The key in <paramref name="path"/>, trimmed; null without a path or for an empty file.</summary>
    public static string? ReadKey(string? path) => path is null ? null : File.ReadAllText(path).Trim() is { Length: > 0 } key ? key : null;
}

public sealed class SearchOptions
{
    /// <summary>Semantic search with the internal model (semsearch); without it, the vaults that use it rank by
    /// words only. Vaults that use an external provider still semantic search.</summary>
    public bool Enabled { get; set; } = true;

    /// <summary>Where the embedding model is kept; downloaded there on the first start.</summary>
    public string ModelPath { get; set; } = "models";

    /// <summary>Key of the embedding model: <c>arctic-m</c> or <c>arctic-l</c> (see <c>ModelFiles.Catalogue</c>).</summary>
    public string Model { get; set; } = "arctic-m";

    /// <summary>Threads for the model; 0 means half of the cores.</summary>
    public int Threads { get; set; }
}

public sealed class RecoveryOptions
{
    /// <summary>Directory new vaults' recovery keys are written to, once. Without it, vaults get no recovery key.</summary>
    public string? Path { get; set; }

    /// <summary>Recovery keys (separated by commas or whitespace) to give the dev token a slot in their
    /// vaults at startup, e.g. after changing the token.</summary>
    public string? Keys { get; set; }
}

public sealed class VaultOptions
{
    /// <summary>An unlocked vault is locked again after this many idle minutes (concept §7).</summary>
    public int IdleMinutes { get; set; } = 15;

    /// <summary>Unlocked vaults are locked, least recently used first, above this much memory.</summary>
    public int MemoryLimitMegabytes { get; set; } = 512;

    /// <summary>Named checkpoints a vault keeps at most (concept §4); mkcp beyond it fails.</summary>
    public int CheckpointLimit { get; set; } = Kumbu.Core.Notes.Checkpoints.DefaultLimit;

    /// <summary>Attachments' blobs read and decrypted at once, server-wide (each up to 15 MB, about twice that while it
    /// is decrypted); a further read waits for one to finish. Serving the bytes afterwards holds no slot.</summary>
    public int ConcurrentFileReads { get; set; } = 4;

    /// <summary>Files larger than 15 MB written at once, server-wide (each holds about 16 MiB while its chunks are read
    /// and sealed, beside the start its way in read, up to 15 MB and a byte); a further upload of one waits for one to
    /// finish. Smaller files don't take a slot.</summary>
    public int ConcurrentFileWrites { get; set; } = 4;

    /// <summary>1 GiB.</summary>
    public const long DefaultMaxFileBytes = 1L << 30;

    /// <summary>The largest file a vault keeps (files spec, decision 11), at least 15 MiB: up to 15 MiB a file is one
    /// sealed document, above it chunks (<see cref="Vaults.EncryptedNoteStore.PutBlobAsync(string, Stream, long?, CancellationToken)"/>).</summary>
    public long MaxFileBytes { get; set; } = DefaultMaxFileBytes;

    /// <summary>People a vault is shared with at most, pending invitations included (collab design §2.1).</summary>
    public int MemberLimit { get; set; } = 20;
}

public sealed class ProxyOptions
{
    /// <summary>Behind a reverse proxy (Traefik): take the client IP from <c>X-Forwarded-For</c> and the scheme from
    /// <c>X-Forwarded-Proto</c> (which decides HSTS). Only set this
    /// when the proxy is the only way in, or clients could pick the IP that rate limits count against.</summary>
    public bool Trusted { get; set; }
}

public sealed class MongoOptions
{
    public string ConnectionString { get; set; } = "";

    public string Database { get; set; } = "kumbu";

    /// <summary>With <see cref="Password"/>: the user to authenticate as, against the <c>admin</c> database
    /// (compose.yaml's root user). Kept apart from the connection string, so a password needs no URL escaping.</summary>
    public string User { get; set; } = "kumbu";

    /// <summary>Empty: no credentials beyond what the connection string carries.</summary>
    public string? Password { get; set; }

    /// <summary>In place of <see cref="Password"/>: a file holding it, e.g. a Docker secret under <c>/run/secrets/</c>,
    /// so the password isn't in the container's environment. Its line break at the end is not part of it.</summary>
    public string? PasswordFile { get; set; }

    /// <summary>The password set, or the one in <see cref="PasswordFile"/> (read now); null for neither.</summary>
    public string? EffectivePassword() =>
        !string.IsNullOrEmpty(Password) ? Password
        : string.IsNullOrEmpty(PasswordFile) ? null
        : File.ReadAllText(PasswordFile).TrimEnd('\r', '\n') is { Length: > 0 } password ? password : null;

    public MongoClientSettings ClientSettings()
    {
        var settings = MongoClientSettings.FromConnectionString(ConnectionString);
        if (EffectivePassword() is { } password) settings.Credential = MongoCredential.CreateCredential("admin", User, password);
        return settings;
    }
}

public sealed class SeedOptions
{
    public string? Path { get; set; }
}
