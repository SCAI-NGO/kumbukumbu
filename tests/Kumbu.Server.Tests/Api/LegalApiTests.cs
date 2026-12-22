// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using Kumbu.Server.Legal;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Kumbu.Server.Tests.Api;

/// <summary>The imprint and the privacy statement (ADR 0092): anonymous <c>GET /api/legal</c>, off unless the operator
/// switches it on, the operator's own Markdown files before the shipped privacy statement.</summary>
[Collection("app")]
public sealed class LegalApiTests(KumbuAppFactory app) : IDisposable
{
    private readonly string _dir = Directory.CreateTempSubdirectory("kumbu-legal-").FullName;

    public void Dispose() => Directory.Delete(_dir, recursive: true);

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private WebApplicationFactory<Program> Legal(params (string Key, string Value)[] settings) => app.WithWebHostBuilder(b =>
    {
        b.UseSetting("Kumbu:Legal:Enabled", "true");
        b.UseSetting("Kumbu:Legal:Path", _dir);
        // With curl on, a key of its own: without one the server would make it in /data.
        b.UseSetting("Kumbu:Curl:Key", Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)));
        foreach (var (key, value) in settings) b.UseSetting(key, value);
    });

    private static async Task<LegalView> ReadAsync(WebApplicationFactory<Program> web, string query = "")
    {
        using var response = await web.CreateClient().GetAsync("/api/legal" + query, Ct);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<LegalView>(Ct))!;
    }

    [Fact]
    public async Task Off_by_default()
    {
        using var response = await app.CreateClient().GetAsync("/api/legal", Ct);

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task Without_files_it_answers_the_shipped_privacy_statement_and_no_imprint()
    {
        using var web = Legal(("Kumbu:Privacy:Contact", "privacy@example.org"));

        var view = await ReadAsync(web);

        Assert.Null(view.Imprint);
        Assert.False(view.OwnPrivacy);
        Assert.StartsWith("# Privacy statement", view.Privacy, StringComparison.Ordinal);
        Assert.Contains("privacy@example.org", view.Privacy, StringComparison.Ordinal);
        Assert.DoesNotContain("{{", view.Privacy, StringComparison.Ordinal);
        Assert.DoesNotContain("<!--", view.Privacy, StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_shipped_statement_speaks_the_asked_language_and_english_for_any_other()
    {
        using var web = Legal();

        Assert.StartsWith("# Datenschutzerklärung", (await ReadAsync(web, "?lang=de")).Privacy, StringComparison.Ordinal);
        Assert.StartsWith("# Privacy statement", (await ReadAsync(web, "?lang=xx")).Privacy, StringComparison.Ordinal);
        Assert.StartsWith("# Privacy statement", (await ReadAsync(web, "?lang=../imprint")).Privacy, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Every_language_has_a_shipped_statement_without_placeholders_left()
    {
        using var web = Legal(("Kumbu:Curl:Enabled", "true"), ("Kumbu:AccessRequests:Enabled", "true"));

        foreach (var language in LegalTexts.Languages)
        {
            var privacy = (await ReadAsync(web, $"?lang={language}")).Privacy;
            Assert.StartsWith("# ", privacy, StringComparison.Ordinal);
            Assert.DoesNotContain("{{", privacy, StringComparison.Ordinal);
            Assert.DoesNotContain("<!--", privacy, StringComparison.Ordinal);
        }
    }

    [Fact]
    public async Task Sections_for_switched_off_features_are_left_out()
    {
        using var off = Legal(("Kumbu:Curl:Enabled", "false"));
        using var on = Legal(("Kumbu:Curl:Enabled", "true"));

        Assert.DoesNotContain("Fetching from the web", (await ReadAsync(off)).Privacy, StringComparison.Ordinal);
        Assert.Contains("Fetching from the web", (await ReadAsync(on)).Privacy, StringComparison.Ordinal);
    }

    [Fact]
    public async Task What_ai_actions_send_is_covered_in_every_language_while_they_are_on()
    {
        using var off = Legal(("Kumbu:AiActions:Enabled", "false"));
        using var on = Legal(("Kumbu:AiActions:Enabled", "true"));

        foreach (var language in LegalTexts.Languages)
            Assert.True((await ReadAsync(on, $"?lang={language}")).Privacy.Length > (await ReadAsync(off, $"?lang={language}")).Privacy.Length, language);
        Assert.DoesNotContain("AI actions", (await ReadAsync(off)).Privacy, StringComparison.Ordinal);
        Assert.Contains("the pages of a PDF", (await ReadAsync(on)).Privacy, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Requests_for_access_are_covered_while_the_server_takes_them_with_its_days()
    {
        using var off = Legal();
        using var on = Legal(("Kumbu:AccessRequests:Enabled", "true"), ("Kumbu:AccessRequests:Days", "14"));

        Assert.DoesNotContain("Requests for access", (await ReadAsync(off)).Privacy, StringComparison.Ordinal);
        Assert.Contains("an unanswered one after 14 days", (await ReadAsync(on)).Privacy, StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_operators_files_come_first_by_language()
    {
        await File.WriteAllTextAsync(Path.Combine(_dir, "imprint.md"), "# Imprint\n\nAlex Example", Ct);
        await File.WriteAllTextAsync(Path.Combine(_dir, "privacy.md"), "# Our privacy", Ct);
        await File.WriteAllTextAsync(Path.Combine(_dir, "privacy.de.md"), "# Unser Datenschutz", Ct);
        using var web = Legal();

        var en = await ReadAsync(web, "?lang=en");
        var de = await ReadAsync(web, "?lang=de");

        Assert.Equal("# Imprint\n\nAlex Example", en.Imprint);
        Assert.Equal("# Imprint\n\nAlex Example", de.Imprint);
        Assert.Equal("# Our privacy", en.Privacy);
        Assert.True(en.OwnPrivacy);
        Assert.Equal("# Unser Datenschutz", de.Privacy);
    }
}
