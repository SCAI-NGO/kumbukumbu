// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.Json;

namespace Kumbu.Server.Drives;

/// <summary>A started Login Flow v2: the <see cref="Instance"/> the person typed, the <see cref="LoginUrl"/> her browser
/// opens, and the poll endpoint and token, which stay on the server. Its text leaves the token out.</summary>
public sealed record LoginStart(Uri Instance, Uri LoginUrl, Uri PollEndpoint, string Token)
{
    public override string ToString() => $"LoginStart {{ Instance = {Instance} }}";
}

/// <summary>What the person granted: the instance's <see cref="Server"/>, her login name and an app password made for
/// Kumbu². Its text leaves the password out.</summary>
public sealed record NextcloudGrant(Uri Server, string LoginName, string AppPassword)
{
    public DriveCredentials Credentials => new(LoginName, AppPassword);

    public override string ToString() => $"NextcloudGrant {{ Server = {Server}, LoginName = {LoginName} }}";
}

/// <summary>
/// Nextcloud's Login Flow v2 for a drive, run by the server (the WebDAV drives design §3.4, ADR 0204): start it, poll it,
/// ask the user id, revoke an app password. Every request goes through <see cref="WebDavClient"/>, so with the checks of
/// any drive request (https, the addresses the admin allows, no redirects, the caps and the timeout); and every address
/// the answers name must be on the instance's origin, so the answer chooses neither what the server fetches nor what the
/// browser opens. The log gets the method and the status, never the token, the login name or the password.
/// </summary>
public sealed class NextcloudLogin(WebDavClient client, ILogger<NextcloudLogin> log)
{
    private const int MaxField = 1024;

    /// <summary>The instance behind a drive's address (<c>{server}/remote.php/dav/files/{id}/</c>); null for an address
    /// of another shape.</summary>
    public static Uri? InstanceOf(Uri address)
    {
        var at = address.AbsolutePath.IndexOf("/remote.php/dav/files/", StringComparison.Ordinal);
        return at < 0 ? null : new Uri(address, address.AbsolutePath[..(at + 1)]);
    }

    /// <summary>The drive's address of user <paramref name="userId"/> on <paramref name="server"/>.</summary>
    public static Uri DavAddress(Uri server, string userId) => new(server, $"remote.php/dav/files/{Uri.EscapeDataString(userId)}/");

    /// <summary><c>POST {instance}/index.php/login/v2</c>: the login URL and the poll endpoint, both on the instance's origin.</summary>
    public async Task<LoginStart> StartAsync(Uri instance, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(instance, "index.php/login/v2"));
        var json = await NextcloudJsonAsync(request, null, ct);
        var poll = Property(json, "poll");
        if (Text(poll, "token") is not { } token || Text(poll, "endpoint") is not { } endpoint || Text(json, "login") is not { } login) throw NotNextcloud();
        var loginUrl = OnOrigin(login, instance) ?? throw ForeignOrigin();
        var pollEndpoint = OnOrigin(endpoint, instance) ?? throw ForeignOrigin();
        return new LoginStart(instance, loginUrl, pollEndpoint, token);
    }

    /// <summary><c>POST {poll endpoint}</c> with the token: null while she hasn't granted (404), else the grant. A grant
    /// whose server is off the instance's origin is revoked at the instance and refused.</summary>
    public async Task<NextcloudGrant?> PollAsync(LoginStart start, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, start.PollEndpoint)
        {
            Content = new FormUrlEncodedContent([new("token", start.Token)]),
        };
        JsonElement json;
        try
        {
            json = await JsonAsync(request, null, ct);
        }
        catch (DriveException e) when (e.Code == DriveException.Gone)
        {
            return null;
        }

        if (Text(json, "server") is not { } server || Text(json, "loginName") is not { } loginName || Text(json, "appPassword") is not { } password
            || loginName.Contains(':'))
        {
            throw NotNextcloud();
        }

        if (OnOrigin(server, start.Instance) is not { } serverUrl || !DriveAddress.TryParse(serverUrl.AbsoluteUri, out var address, out _))
        {
            await RevokeAsync(start.Instance, new DriveCredentials(loginName, password), ct);
            throw ForeignOrigin();
        }

        return new NextcloudGrant(address, loginName, password);
    }

    /// <summary>Her user id (<c>GET {server}/ocs/v2.php/cloud/user</c>), which names her WebDAV folder where the login name
    /// may be an e-mail address.</summary>
    public async Task<string> UserIdAsync(NextcloudGrant g, CancellationToken ct)
    {
        using var request = Ocs(HttpMethod.Get, new Uri(g.Server, "ocs/v2.php/cloud/user?format=json"));
        var json = await NextcloudJsonAsync(request, g.Credentials, ct);
        var id = Text(Property(Property(json, "ocs"), "data"), "id");
        return id is null || id is "." or ".." || id.Contains('/') || id.Contains('\\') || id.Any(char.IsControl) ? throw NotNextcloud() : id;
    }

    /// <summary>Revokes the app password <paramref name="c"/> at <paramref name="server"/>
    /// (<c>DELETE {server}/ocs/v2.php/core/apppassword</c>), best effort: whether the instance confirmed it.</summary>
    public async Task<bool> RevokeAsync(Uri server, DriveCredentials c, CancellationToken ct)
    {
        using var request = Ocs(HttpMethod.Delete, new Uri(server, "ocs/v2.php/core/apppassword"));
        try
        {
            var (status, _) = await client.ExchangeAsync(request, c, ct);
            log.LogInformation("Revoking a Nextcloud app password: {Status}", status);
            return status == 200;
        }
        catch (DriveException e)
        {
            log.LogWarning("Could not revoke a Nextcloud app password ({Code})", e.Code);
            return false;
        }
    }

    private static HttpRequestMessage Ocs(HttpMethod method, Uri url)
    {
        var request = new HttpRequestMessage(method, url);
        request.Headers.Add("OCS-APIRequest", "true");
        request.Headers.Accept.ParseAdd("application/json");
        return request;
    }

    /// <summary>A 200's body as JSON where a 404 says the address offers no Nextcloud (a server of another kind, or the
    /// instance's sub-path left out).</summary>
    private async Task<JsonElement> NextcloudJsonAsync(HttpRequestMessage request, DriveCredentials? c, CancellationToken ct)
    {
        try
        {
            return await JsonAsync(request, c, ct);
        }
        catch (DriveException e) when (e.Code == DriveException.Gone)
        {
            throw NotNextcloud();
        }
    }

    /// <summary>A 200's body as JSON; a 404 stays <see cref="DriveException.Gone"/>, which a poll expects.</summary>
    private async Task<JsonElement> JsonAsync(HttpRequestMessage request, DriveCredentials? c, CancellationToken ct)
    {
        var (status, body) = await client.ExchangeAsync(request, c, ct);
        if (status != 200)
        {
            throw status >= 500
                ? new DriveException(DriveException.Unreachable, $"The server answered with an error ({status}). Try again later.")
                : NotNextcloud();
        }

        try
        {
            using var document = JsonDocument.Parse(body);
            return document.RootElement.Clone();
        }
        catch (JsonException)
        {
            throw NotNextcloud();
        }
    }

    private static JsonElement Property(JsonElement e, string name) =>
        e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var value) ? value : default;

    private static string? Text(JsonElement e, string name) =>
        Property(e, name) is { ValueKind: JsonValueKind.String } value && value.GetString() is { Length: > 0 and <= MaxField } text ? text : null;

    /// <summary>The URL if it is https on <paramref name="instance"/>'s origin (scheme, host and port), without user info.</summary>
    private static Uri? OnOrigin(string url, Uri instance) =>
        Uri.TryCreate(url, UriKind.Absolute, out var uri) && uri.Scheme == Uri.UriSchemeHttps && uri.UserInfo.Length == 0
        && string.Equals(uri.Host, instance.Host, StringComparison.OrdinalIgnoreCase) && uri.Port == instance.Port
            ? uri
            : null;

    private static DriveException ForeignOrigin() =>
        new(DriveException.ForeignOrigin, "This server's sign-in points somewhere else. Use a username and app password instead.");

    private static DriveException NotNextcloud() =>
        new(DriveException.NotNextcloud, "This address doesn't offer a Nextcloud sign-in. Check the address, or use a username and app password.");
}

/// <summary>Once a minute, polls the sign-ins the browser stopped asking about or that end before the next round
/// (<see cref="PendingConnections.TakeUnattended"/>), so a grant made after the dialog closed is caught; polls each sign-in
/// that expired still waiting a last time; and revokes the app passwords of sign-ins that ended without becoming a drive
/// (<see cref="PendingConnections.TakeEnded"/>), best effort: an unused grant is a credential nobody needs (§3.4). One
/// poll's failure never ends the round.</summary>
public sealed class PendingSweep(PendingConnections pending, NextcloudLogin login, TimeProvider time, ILogger<PendingSweep> log) : BackgroundService
{
    public static readonly TimeSpan Interval = TimeSpan.FromMinutes(1);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(Interval, time);
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                await SweepAsync(stoppingToken);
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                log.LogWarning("Could not sweep the pending drive connections ({Error})", e.GetType().Name);
            }
        }
    }

    /// <summary>One round; the loop runs it, tests call it directly.</summary>
    public async Task SweepAsync(CancellationToken ct)
    {
        foreach (var signIn in pending.TakeUnattended(Interval))
        {
            NextcloudGrant? grant = null;
            try
            {
                grant = await PollAsync(signIn.Start, ct);
            }
            finally
            {
                if (grant is null) pending.Polled(signIn);
            }

            if (grant is not null && !pending.Hold(signIn, grant)) await login.RevokeAsync(grant.Server, grant.Credentials, ct);
        }

        var ended = pending.TakeEnded();
        foreach (var start in ended.LastPolls)
        {
            if (await PollAsync(start, ct) is { } grant) await login.RevokeAsync(grant.Server, grant.Credentials, ct);
        }
        foreach (var unused in ended.Unused) await login.RevokeAsync(unused.Server, unused.Credentials, ct);
    }

    /// <summary>One poll of the sweep's; a failure is logged and gives no grant (a refused one was revoked in the poll).</summary>
    private async Task<NextcloudGrant?> PollAsync(LoginStart start, CancellationToken ct)
    {
        try
        {
            return await login.PollAsync(start, ct);
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            log.LogInformation("Polling a Nextcloud sign-in in the sweep failed ({Error})", e is DriveException d ? d.Code : e.GetType().Name);
            return null;
        }
    }
}
