// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text;
using System.Text.Json;

namespace Kumbu.Server.Tests.Drives;

/// <summary>A Nextcloud instance in the test process at <see cref="Instance"/>: Login Flow v2 (<c>index.php/login/v2</c>
/// and its poll endpoint, which answers 404 until <see cref="Grant"/>), the OCS user and app password endpoints, and
/// WebDAV under <c>remote.php/dav/files/chris/</c> through <see cref="FakeWebDav"/>, which takes every app password
/// granted and not revoked. Switches point the flow's answers somewhere else.</summary>
internal sealed class FakeNextcloud : HttpMessageHandler
{
    public static readonly Uri Instance = new("https://cloud.example.org/");
    public const string Foreign = "https://elsewhere.example.net";
    public const string UserId = "chris";

    private readonly Lock _lock = new();
    private readonly HashSet<string> _valid = [];
    private readonly Dictionary<string, (bool Granted, string? Password)> _tokens = [];
    private int _issued;
    private readonly Dictionary<string, TaskCompletionSource> _revocations = [];

    public FakeNextcloud()
    {
        Dav.Put("/Notes/plan.md", "# Plan\n");
        Dav.Put("/Photos/one.jpg", "a picture");
        Dav.Accepts = (username, password) =>
        {
            lock (_lock) return username == LoginName && _valid.Contains(password);
        };
    }

    public FakeWebDav Dav { get; } = new();

    /// <summary>The name the person signs in with; the user id stays <see cref="UserId"/>.</summary>
    public string LoginName { get; set; } = UserId;

    /// <summary>Set: the start answers this login URL, poll endpoint or granted server in place of the instance's.</summary>
    public string? LoginUrl { get; set; }
    public string? PollEndpoint { get; set; }
    public string? GrantedServer { get; set; }

    /// <summary>The start redirects (Nextcloud behind a moved address).</summary>
    public bool RedirectStart { get; set; }

    /// <summary>The OCS user endpoint answers 404, as a server that isn't Nextcloud does.</summary>
    public bool NoOcsUser { get; set; }

    /// <summary>Revoking answers 503, as an instance that is down.</summary>
    public bool RevocationFails { get; set; }

    public List<(string Method, string Url, string? UserAgent, string? Authorization, string? Ocs, string? Body)> Requests { get; } = [];

    public List<string> Revoked { get; } = [];

    public int Polls
    {
        get
        {
            lock (_lock) return Requests.Count(r => r.Url.EndsWith("/login/v2/poll", StringComparison.Ordinal));
        }
    }

    public List<string> Tokens
    {
        get
        {
            lock (_lock) return [.. _tokens.Keys];
        }
    }

    /// <summary>The person grants access on the login page of the latest flow: its poll answers the next app password.</summary>
    public string Grant()
    {
        lock (_lock)
        {
            var token = _tokens.Last(t => !t.Value.Granted).Key;
            var password = $"nc-app-password-{++_issued:D4}-abcdefgh";
            _tokens[token] = (true, password);
            _valid.Add(password);
            return password;
        }
    }

    /// <summary>An app password as the person makes one by hand (Settings › Security).</summary>
    public string Issue()
    {
        lock (_lock)
        {
            var password = $"typed-password-{++_issued:D4}-abcdefgh";
            _valid.Add(password);
            return password;
        }
    }

    /// <summary>Completes once <paramref name="password"/> is revoked, at once if it is already.</summary>
    public Task RevokedAsync(string password)
    {
        lock (_lock) return Revocation(password).Task;
    }

    private TaskCompletionSource Revocation(string password) =>
        _revocations.TryGetValue(password, out var tcs) ? tcs : _revocations[password] = new(TaskCreationOptions.RunContinuationsAsynchronously);

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        var url = request.RequestUri!;
        var body = request.Content is null ? null : await request.Content.ReadAsStringAsync(ct);
        lock (_lock)
        {
            Requests.Add((request.Method.Method, url.ToString(), request.Headers.TryGetValues("User-Agent", out var agent) ? string.Join(' ', agent) : null,
                request.Headers.Authorization?.ToString(), request.Headers.TryGetValues("OCS-APIRequest", out var ocs) ? ocs.Single() : null, body));
        }

        if (url.GetLeftPart(UriPartial.Authority) != Instance.GetLeftPart(UriPartial.Authority)) return new HttpResponseMessage(HttpStatusCode.BadGateway);
        return (request.Method.Method, url.AbsolutePath) switch
        {
            ("POST", "/index.php/login/v2") => Start(),
            ("POST", "/login/v2/poll") => Poll(body ?? ""),
            ("GET", "/ocs/v2.php/cloud/user") when url.Query == "?format=json" && !NoOcsUser => User(request),
            ("DELETE", "/ocs/v2.php/core/apppassword") => Revoke(request),
            _ when url.AbsolutePath.StartsWith(FakeWebDav.Base.AbsolutePath, StringComparison.Ordinal) =>
                await new HttpMessageInvoker(Dav, disposeHandler: false).SendAsync(request, ct),
            _ => new HttpResponseMessage(HttpStatusCode.NotFound),
        };
    }

    private HttpResponseMessage Start()
    {
        if (RedirectStart) return new HttpResponseMessage(HttpStatusCode.Found) { Headers = { Location = new Uri("https://cloud.example.org/nextcloud/index.php/login/v2") } };
        var token = Convert.ToHexStringLower(Guid.NewGuid().ToByteArray()) + "poll-token";
        lock (_lock) _tokens[token] = (false, null);
        return Json(HttpStatusCode.OK, new
        {
            poll = new { token, endpoint = PollEndpoint ?? "https://cloud.example.org/login/v2/poll" },
            login = LoginUrl ?? $"https://cloud.example.org/login/v2/flow/{token[..16]}",
        });
    }

    private HttpResponseMessage Poll(string form)
    {
        var token = form.StartsWith("token=", StringComparison.Ordinal) ? Uri.UnescapeDataString(form["token=".Length..]) : "";
        lock (_lock)
        {
            if (!_tokens.TryGetValue(token, out var state) || !state.Granted) return new HttpResponseMessage(HttpStatusCode.NotFound);
            // A 200 only once, as Nextcloud answers it.
            _tokens.Remove(token);
            return Json(HttpStatusCode.OK, new { server = GrantedServer ?? "https://cloud.example.org", loginName = LoginName, appPassword = state.Password });
        }
    }

    private (string User, string Password)? Basic(HttpRequestMessage request)
    {
        if (request.Headers.Authorization is not { Scheme: "Basic", Parameter: { } value }) return null;
        var given = Encoding.UTF8.GetString(Convert.FromBase64String(value));
        var colon = given.IndexOf(':');
        return (given[..colon], given[(colon + 1)..]);
    }

    private HttpResponseMessage User(HttpRequestMessage request)
    {
        if (!request.Headers.Contains("OCS-APIRequest")) return new HttpResponseMessage(HttpStatusCode.PreconditionFailed);
        lock (_lock)
        {
            if (Basic(request) is not { } basic || basic.User != LoginName || !_valid.Contains(basic.Password)) return new HttpResponseMessage(HttpStatusCode.Unauthorized);
        }
        return Json(HttpStatusCode.OK, new { ocs = new { meta = new { status = "ok", statuscode = 200 }, data = new { id = UserId, displayname = "Chris", email = "chris@example.org" } } });
    }

    private HttpResponseMessage Revoke(HttpRequestMessage request)
    {
        if (RevocationFails) return new HttpResponseMessage(HttpStatusCode.ServiceUnavailable);
        if (!request.Headers.Contains("OCS-APIRequest")) return new HttpResponseMessage(HttpStatusCode.PreconditionFailed);
        lock (_lock)
        {
            if (Basic(request) is not { } basic || !_valid.Remove(basic.Password)) return new HttpResponseMessage(HttpStatusCode.Unauthorized);
            Revoked.Add(basic.Password);
            Revocation(basic.Password).TrySetResult();
        }
        return Json(HttpStatusCode.OK, new { ocs = new { meta = new { status = "ok", statuscode = 200 }, data = new { } } });
    }

    private static HttpResponseMessage Json(HttpStatusCode status, object body) =>
        new(status) { Content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json") };
}
