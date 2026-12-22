// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Frozen;
using System.Text;
using Kumbu.Server.Search;
using Kumbu.Server.Voice;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Legal;

/// <summary>The imprint and the privacy statement in one language. <c>OwnPrivacy</c>: the statement is the operator's,
/// not the one Kumbu² ships.</summary>
public sealed record LegalView(string? Imprint, string Privacy, bool OwnPrivacy);

/// <summary>
/// The texts of <c>GET /api/legal</c> (ADR 0092): the operator's Markdown files from <see cref="LegalOptions.Path"/>, read
/// at every request so an edit shows without a restart, the language's file before the plain one; without a privacy file,
/// the shipped statement of the language, with the sections of switched-off features left out.
/// </summary>
public sealed class LegalTexts(IOptions<KumbuOptions> options, VoiceAccess voice, EmbeddingProviders embeddings)
{
    /// <summary>The web app's languages (ADR 0088); any other answers in English.</summary>
    public static readonly IReadOnlyList<string> Languages = ["en", "de", "fr", "es", "it", "uk", "bg", "ja", "pt-BR", "ko", "zh-TW", "sw"];

    /// <summary>A file larger than this is not an imprint; it is cut rather than sent whole to every sign-in page.</summary>
    private const int MaxChars = 256 * 1024;

    private static readonly FrozenDictionary<string, string> Shipped = Languages.ToFrozenDictionary(l => l, Load);

    public string Language(string? asked) => asked is not null && Languages.Contains(asked) ? asked : "en";

    public async Task<LegalView> ReadAsync(string language, CancellationToken ct)
    {
        var imprint = await OperatorFileAsync("imprint", language, ct);
        var own = await OperatorFileAsync("privacy", language, ct);
        if (own is not null) return new LegalView(imprint, own, true);
        // While the page decides semantic search: external once a connection serves or own TensorX keys are allowed.
        var page = embeddings.Page is { } access ? await access.PageAsync(ct) : null;
        return new LegalView(imprint, Render(Shipped[language], options.Value, await voice.ShownAsync(ct), page is null ? null : page.Serving.Count > 0 || page.OwnKeys), false);
    }

    /// <summary><c>&lt;name&gt;.&lt;language&gt;.md</c>, else <c>&lt;name&gt;.md</c>; null without either. The language is one of
    /// <see cref="Languages"/>, so the name can't leave the folder.</summary>
    private async Task<string?> OperatorFileAsync(string name, string language, CancellationToken ct)
    {
        if (string.IsNullOrEmpty(options.Value.Legal.Path)) return null;
        foreach (var file in new[] { $"{name}.{language}.md", $"{name}.md" })
        {
            var path = System.IO.Path.Combine(options.Value.Legal.Path, file);
            if (!File.Exists(path)) continue;
            using var reader = new StreamReader(path, Encoding.UTF8);
            // UTF-8 has no fewer bytes than characters: sized by the file, not by the cap, so an anonymous request for a
            // short imprint doesn't allocate a megabyte (L10-07).
            var buffer = new char[(int)Math.Min(MaxChars, new FileInfo(path).Length)];
            var read = await reader.ReadBlockAsync(buffer, ct);
            var text = new string(buffer, 0, read).Trim();
            return text.Length > 0 ? text : null;
        }
        return null;
    }

    /// <summary>
    /// Fills in the shipped statement: <c>{{contact}}</c>, <c>{{activityDays}}</c> and <c>{{accessRequestDays}}</c>, and keeps a section between
    /// <c>&lt;!-- if:feature --&gt;</c> and <c>&lt;!-- end --&gt;</c> (each on a line of its own) only where the feature is on.
    /// </summary>
    internal static string Render(string template, KumbuOptions options) =>
        Render(template, options, options.Voice.Offered ? VoiceSetup.Of(options.Voice) : null);

    /// <summary>As above, with voice's region and retention from <paramref name="voice"/>, the setup while voice is offered
    /// (the page's, or <c>Kumbu:Voice</c> locked), null while it isn't. <paramref name="embeddings"/>: whether text may go
    /// to an external provider for semantic search, as the page has it; null while <c>.env</c> decides.</summary>
    internal static string Render(string template, KumbuOptions options, VoiceSetup? voice, bool? embeddings = null)
    {
        var features = new Dictionary<string, bool>(StringComparer.Ordinal)
        {
            ["curl"] = options.Curl.Enabled,
            ["embeddings"] = embeddings ?? (options.Embeddings.Offered.Count > 0 || options.Embeddings.ByokOffered),
            ["aiactions"] = options.AiActions.Enabled,
            ["marketplaces"] = options.Skills.Marketplaces.Enabled,
            ["publish"] = options.Publish.Enabled,
            ["python"] = options.Python.Enabled,
            ["accessrequests"] = options.AccessRequests.Enabled,
            // Voice (ADR 0099): its own paragraph on where the browser connects, and the region and retention the operator chose.
            ["voice"] = voice is not null,
            ["novoice"] = voice is null,
            ["voiceus"] = voice is { Region: "default" or "us" },
            ["voiceeu"] = voice is { Region: "eu" },
            ["voicein"] = voice is { Region: "in" },
            ["voicesg"] = voice is { Region: "sg" },
            ["voicezero"] = voice is { ZeroRetention: true },
            ["voicelogged"] = voice is { ZeroRetention: false },
            ["contact"] = !string.IsNullOrWhiteSpace(options.Privacy.Contact),
            ["nocontact"] = string.IsNullOrWhiteSpace(options.Privacy.Contact),
        };
        var text = new StringBuilder();
        var keep = true;
        foreach (var line in template.Split('\n'))
        {
            var trimmed = line.Trim();
            if (trimmed.StartsWith("<!-- if:", StringComparison.Ordinal) && trimmed.EndsWith("-->", StringComparison.Ordinal))
            {
                keep = features[trimmed["<!-- if:".Length..^"-->".Length].Trim()];
                continue;
            }
            if (trimmed == "<!-- end -->")
            {
                keep = true;
                continue;
            }
            if (keep) text.Append(line).Append('\n');
        }
        return text.ToString()
            .Replace("{{contact}}", options.Privacy.Contact?.Trim() ?? "", StringComparison.Ordinal)
            .Replace("{{activityDays}}", options.Activity.Days.ToString(System.Globalization.CultureInfo.InvariantCulture), StringComparison.Ordinal)
            .Replace("{{accessRequestDays}}", options.AccessRequests.Days.ToString(System.Globalization.CultureInfo.InvariantCulture), StringComparison.Ordinal)
            .Trim();
    }

    private static string Load(string language)
    {
        using var stream = typeof(LegalTexts).Assembly.GetManifestResourceStream($"Kumbu.Server.Legal.privacy.{language}.md")
            ?? throw new InvalidOperationException($"The shipped privacy statement in '{language}' is missing.");
        using var reader = new StreamReader(stream, Encoding.UTF8);
        return reader.ReadToEnd().Replace("\r\n", "\n", StringComparison.Ordinal);
    }
}
