// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Kumbu.Server.OAuth;
using Kumbu.Server.Tests.Api;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Tests.OAuth;

/// <summary>
/// A client whose metadata document declares <c>private_key_jwt</c>, as ChatGPT's does (ADR 0130): it signs a client
/// assertion (RFC 7523) with a key it publishes at a <c>jwks_uri</c> beside its document, and the token endpoint takes
/// nothing from it without one.
/// </summary>
[Collection("app")]
public sealed class PrivateKeyJwtTests(KumbuAppFactory app) : IDisposable
{
    private const string Callback = "https://chatgpt.example/connector/oauth/cb";
    private const string AssertionType = "urn:ietf:params:oauth:client-assertion-type:jwt-bearer";
    private static readonly string TokenEndpoint = KumbuAppFactory.PublicUrl + "/oauth/token";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private readonly RSA _key = RSA.Create(2048);

    public void Dispose() => _key.Dispose();

    private WebApplicationFactory<Program> Api() => app.PublicApi.WithWebHostBuilder(b => b.UseSetting("Kumbu:OAuth:AllowLoopbackClients", "true"));

    private static string B64(byte[] bytes) => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private static string B64(string json) => B64(Encoding.UTF8.GetBytes(json));

    private string Jwks(string kid = "k1", RSA? key = null)
    {
        var p = (key ?? _key).ExportParameters(false);
        return new JsonObject { ["keys"] = new JsonArray(new JsonObject { ["kty"] = "RSA", ["kid"] = kid, ["use"] = "sig", ["alg"] = "RS256", ["n"] = B64(p.Modulus!), ["e"] = B64(p.Exponent!) }) }.ToJsonString();
    }

    private static string Document(string clientId, string jwksUri, string? extra = null) => $$"""
        {"client_id":"{{clientId}}","client_name":"ChatGPT","redirect_uris":["{{Callback}}"],
         "grant_types":["authorization_code","refresh_token"],"response_types":["code"],
         "token_endpoint_auth_method":"private_key_jwt","token_endpoint_auth_signing_alg":"RS256","jwks_uri":"{{jwksUri}}"{{extra}}}
        """;

    /// <summary>A client assertion as RFC 7523 §3 has it; <paramref name="change"/> alters the claims before signing.</summary>
    private string Assertion(string clientId, Action<JsonObject>? change = null, string kid = "k1", string alg = "RS256", RSA? key = null)
    {
        var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        var claims = new JsonObject { ["iss"] = clientId, ["sub"] = clientId, ["aud"] = TokenEndpoint, ["exp"] = now + 300, ["iat"] = now, ["jti"] = Guid.NewGuid().ToString() };
        change?.Invoke(claims);
        var input = B64(new JsonObject { ["alg"] = alg, ["kid"] = kid, ["typ"] = "JWT" }.ToJsonString()) + "." + B64(claims.ToJsonString());
        var padding = alg == "PS256" ? RSASignaturePadding.Pss : RSASignaturePadding.Pkcs1;
        return input + "." + B64((key ?? _key).SignData(Encoding.ASCII.GetBytes(input), HashAlgorithmName.SHA256, padding));
    }

    private async Task<(MetadataServer Server, OAuthFlow Flow)> AllowedAsync(WebApplicationFactory<Program> api)
    {
        var server = await MetadataServer.StartAsync(new MetadataResponse());
        server.Response = () => new MetadataResponse(Document(server.ClientId, server.Origin + "/jwks.json"));
        server.Jwks = () => Jwks();
        var owner = await RestClient.NewAsync(api);
        using var created = await owner.SendAsync(HttpMethod.Post, "/api/connections", new { name = "chatgpt", vaults = new Dictionary<string, string> { [owner.Vault] = "write" } });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var id = (await RestClient.JsonAsync(created))["id"]!.GetValue<string>();
        var flow = await OAuthFlow.StartAsync(api, owner, id, server.ClientId, Callback);
        await flow.AllowAsync();
        return (server, flow);
    }

    private static async Task<string> ErrorOf(HttpResponseMessage response) => (await RestClient.JsonAsync(response))["error"]!.GetValue<string>();

    [Fact]
    public async Task A_signed_assertion_gets_the_tokens_and_none_is_refused()
    {
        var api = Api();
        var (server, flow) = await AllowedAsync(api);
        await using var _ = server;

        using var without = await flow.TokenAsync();
        Assert.Equal(HttpStatusCode.Unauthorized, without.StatusCode);
        Assert.Equal("invalid_client", await ErrorOf(without));

        using var with = await flow.TokenAsync(("client_assertion_type", AssertionType), ("client_assertion", Assertion(server.ClientId)));
        Assert.Equal(HttpStatusCode.OK, with.StatusCode);
        var refresh = (await RestClient.JsonAsync(with))["refresh_token"]!.GetValue<string>();

        using var refreshedWithout = await flow.RefreshAsync(refresh);
        Assert.Equal(HttpStatusCode.Unauthorized, refreshedWithout.StatusCode);
        using var refreshed = await flow.RefreshAsync(refresh, ("client_assertion_type", AssertionType), ("client_assertion", Assertion(server.ClientId)));
        Assert.Equal(HttpStatusCode.OK, refreshed.StatusCode);
    }

    [Fact]
    public async Task An_assertion_is_good_once()
    {
        var api = Api();
        var (server, flow) = await AllowedAsync(api);
        await using var _ = server;
        var assertion = Assertion(server.ClientId);

        using var first = await flow.TokenAsync(("client_assertion_type", AssertionType), ("client_assertion", assertion));
        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        var refresh = (await RestClient.JsonAsync(first))["refresh_token"]!.GetValue<string>();

        using var replayed = await flow.RefreshAsync(refresh, ("client_assertion_type", AssertionType), ("client_assertion", assertion));
        Assert.Equal(HttpStatusCode.Unauthorized, replayed.StatusCode);
    }

    public static TheoryData<string> Bad => ["wrong key", "other kid", "issuer", "subject", "audience", "expired", "too long", "no jti", "alg none", "HS256", "tampered"];

    [Theory]
    [MemberData(nameof(Bad))]
    public async Task A_bad_assertion_is_refused(string what)
    {
        var api = Api();
        var (server, flow) = await AllowedAsync(api);
        await using var _ = server;
        using var other = RSA.Create(2048);
        var id = server.ClientId;
        var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        var assertion = what switch
        {
            "wrong key" => Assertion(id, key: other),
            "other kid" => Assertion(id, kid: "k2"),
            "issuer" => Assertion(id, c => c["iss"] = "https://evil.example/client.json"),
            "subject" => Assertion(id, c => c["sub"] = "someone"),
            "audience" => Assertion(id, c => c["aud"] = "https://elsewhere.example/oauth/token"),
            "expired" => Assertion(id, c => c["exp"] = now - 120),
            "too long" => Assertion(id, c => c["exp"] = now + 7200),
            "no jti" => Assertion(id, c => c.Remove("jti")),
            "alg none" => B64("""{"alg":"none","kid":"k1"}""") + "." + B64($$"""{"iss":"{{id}}","sub":"{{id}}","aud":"{{TokenEndpoint}}","exp":{{now + 300}},"jti":"x"}""") + ".",
            "HS256" => Assertion(id, alg: "HS256"),
            _ => Assertion(id)[..^4] + "AAAA",
        };

        using var response = await flow.TokenAsync(("client_assertion_type", AssertionType), ("client_assertion", assertion));

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.Equal("invalid_client", await ErrorOf(response));
    }

    [Fact]
    public async Task The_issuer_as_audience_is_taken_too()
    {
        var api = Api();
        var (server, flow) = await AllowedAsync(api);
        await using var _ = server;

        using var response = await flow.TokenAsync(("client_assertion_type", AssertionType), ("client_assertion", Assertion(server.ClientId, c => c["aud"] = new JsonArray(KumbuAppFactory.PublicUrl))));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task A_rotated_key_is_fetched_again()
    {
        var api = Api();
        var (server, flow) = await AllowedAsync(api);
        await using var _ = server;
        using var rotated = RSA.Create(2048);
        server.Jwks = () => Jwks("k2", rotated);

        using var response = await flow.TokenAsync(("client_assertion_type", AssertionType), ("client_assertion", Assertion(server.ClientId, kid: "k2", key: rotated)));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task A_public_client_may_not_send_an_assertion()
    {
        var api = Api();
        var owner = await RestClient.NewAsync(api);
        using var created = await owner.SendAsync(HttpMethod.Post, "/api/connections", new { name = "app", vaults = new Dictionary<string, string> { [owner.Vault] = "write" } });
        var id = (await RestClient.JsonAsync(created))["id"]!.GetValue<string>();
        var clientId = await OAuthFlow.RegisterAsync(api, Callback);
        var flow = await OAuthFlow.StartAsync(api, owner, id, clientId, Callback);
        await flow.AllowAsync();

        using var response = await flow.TokenAsync(("client_assertion_type", AssertionType), ("client_assertion", Assertion(clientId)));

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task Discovery_names_private_key_jwt()
    {
        using var response = await Api().CreateClient().GetAsync("/.well-known/oauth-authorization-server", Ct);
        var metadata = JsonNode.Parse(await response.Content.ReadAsStringAsync(Ct))!;

        Assert.Equal(["none", "private_key_jwt"], metadata["token_endpoint_auth_methods_supported"]!.AsArray().Select(n => (string)n!));
        Assert.Equal(["RS256", "PS256", "ES256"], metadata["token_endpoint_auth_signing_alg_values_supported"]!.AsArray().Select(n => (string)n!));
    }

    // --- the document ---

    private static ClientMetadataFetcher Fetcher()
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton<IOptions<KumbuOptions>>(Options.Create(new KumbuOptions { OAuth = { AllowLoopbackClients = true } }));
        services.AddSingleton(TimeProvider.System);
        services.AddClientMetadataFetcher();
        return services.BuildServiceProvider().GetRequiredService<ClientMetadataFetcher>();
    }

    [Fact]
    public async Task Takes_chatgpts_document_shape()
    {
        await using var server = await MetadataServer.StartAsync(new MetadataResponse());
        server.Response = () => new MetadataResponse(Document(server.ClientId, server.Origin + "/oauth/jwks.json"));

        var result = await Fetcher().FetchAsync(server.ClientId, Ct);

        Assert.Null(result.Error);
        Assert.Equal(server.Origin + "/oauth/jwks.json", result.Client!.JwksUri);
        Assert.Equal("RS256", result.Client.SigningAlg);
    }

    [Theory]
    [InlineData("https://keys.elsewhere.example/jwks.json", "", "bad_jwks_uri")]
    [InlineData(null, "", "bad_jwks_uri")]
    [InlineData("SELF", ""","jwks":{"keys":[]}""", "bad_jwks_uri")]
    [InlineData("SELF", "HS256", "bad_signing_alg")]
    public async Task Refuses_a_document_whose_keys_cant_be_trusted(string? jwksUri, string extra, string error)
    {
        await using var server = await MetadataServer.StartAsync(new MetadataResponse());
        server.Response = () =>
        {
            var doc = JsonNode.Parse(Document(server.ClientId, jwksUri == "SELF" ? server.Origin + "/jwks.json" : jwksUri ?? "", extra == "HS256" ? "" : extra))!.AsObject();
            if (jwksUri is null) doc.Remove("jwks_uri");
            if (extra == "HS256") doc["token_endpoint_auth_signing_alg"] = "HS256";
            return new MetadataResponse(doc.ToJsonString());
        };

        var result = await Fetcher().FetchAsync(server.ClientId, Ct);

        Assert.Equal(error, result.Error);
    }

    [Fact]
    public async Task The_token_endpoint_says_why_a_document_was_refused()
    {
        await using var server = await MetadataServer.StartAsync(new MetadataResponse());
        server.Response = () => new MetadataResponse(Document(server.ClientId, server.Origin + "/jwks.json").Replace("private_key_jwt", "client_secret_basic", StringComparison.Ordinal));
        var fields = new Dictionary<string, string>
        {
            ["grant_type"] = "authorization_code", ["client_id"] = server.ClientId, ["code"] = "c", ["redirect_uri"] = Callback,
            ["code_verifier"] = OAuthFlow.NewVerifier(), ["client_assertion_type"] = AssertionType, ["client_assertion"] = Assertion(server.ClientId),
        };
        using var request = new HttpRequestMessage(HttpMethod.Post, "/oauth/token") { Content = new FormUrlEncodedContent(fields) };
        request.Headers.Add("X-Forwarded-For", $"198.24.{Random.Shared.Next(256)}.{Random.Shared.Next(1, 255)}");
        using var client = Api().CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, AllowAutoRedirect = false, BaseAddress = new Uri("https://localhost") });

        using var response = await client.SendAsync(request, Ct);

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        var body = await RestClient.JsonAsync(response);
        Assert.Equal("invalid_client", body["error"]!.GetValue<string>());
        Assert.Equal("The client's metadata document was refused (not_public_client).", body["error_description"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_refused_document_says_why_on_our_page()
    {
        var api = Api();
        await using var server = await MetadataServer.StartAsync(new MetadataResponse());
        server.Response = () => new MetadataResponse(Document(server.ClientId, server.Origin + "/jwks.json").Replace("private_key_jwt", "client_secret_basic", StringComparison.Ordinal));
        var owner = await RestClient.NewAsync(api);
        using var created = await owner.SendAsync(HttpMethod.Post, "/api/connections", new { name = "app", vaults = new Dictionary<string, string> { [owner.Vault] = "write" } });
        var id = (await RestClient.JsonAsync(created))["id"]!.GetValue<string>();

        using var response = await OAuthFlow.AuthorizeAsync(api, new Dictionary<string, string?>
        {
            ["response_type"] = "code", ["client_id"] = server.ClientId, ["redirect_uri"] = Callback, ["code_challenge"] = OAuthFlow.ChallengeOf(OAuthFlow.NewVerifier()),
            ["code_challenge_method"] = "S256", ["state"] = "s", ["resource"] = OAuthFlow.ResourceOf(id),
        });

        Assert.Equal("/consent?error=unknown_client&reason=not_public_client", response.Headers.Location!.OriginalString);
    }
}
