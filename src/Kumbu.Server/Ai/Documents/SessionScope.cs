// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Vaults;
using MongoDB.Driver;

namespace Kumbu.Server.Ai.Documents;

/// <summary>The account is gone or inactive, or its password or key is another by now: nothing runs with the old access.</summary>
public sealed class AccessEndedException() : Exception("This access has ended.");

/// <summary>A web session's access for work that outlives its request: the person, her key, and when it was given.</summary>
internal sealed record SessionAccess(string UserId, byte[] UserKey, DateTime Since)
{
    public override string ToString() => $"SessionAccess {{ UserId = {UserId} }}";
}

/// <summary>
/// Work in the background with a web session's access (understanding documents spec §3.3): a scope of its own whose services
/// see the person as in a request of hers. The account and its key are checked each time, so a caller that lives long asks
/// for a new scope per step.
/// </summary>
public sealed class SessionScope(IServiceScopeFactory scopes, IHttpContextAccessor accessor, IMongoDatabase db, VaultCatalog catalog)
{
    /// <summary>Runs <paramref name="work"/>. Never call it within a request: the accessor's context is the flow's, and the
    /// request would lose its own.</summary>
    /// <param name="access">What the session that asked for the work had.</param>
    internal async Task<T> RunAsync<T>(SessionAccess access, Func<IServiceProvider, RequestCaller, Task<T>> work, CancellationToken ct)
    {
        var user = await db.GetCollection<UserDocument>("users").Find(u => u.Id == access.UserId).FirstOrDefaultAsync(ct);
        // The rule sessions live by (Sessions.LiveAsync): a password change or a recovery ends every access from before it.
        if (user is null || !user.Active || access.Since <= user.CredentialsChangedAt
            || !CryptographicOperations.FixedTimeEquals(user.KeyId, UserCatalog.KeyId(access.UserKey, access.UserId))) throw new AccessEndedException();

        await using var scope = scopes.CreateAsyncScope();
        var caller = RequestCaller.ForSession(user.ToUser(), access.UserKey, access.Since, windowOpen: false, catalog);
        var context = new DefaultHttpContext { RequestServices = scope.ServiceProvider };
        context.Features.Set(caller);
        accessor.HttpContext = context;
        try
        {
            return await work(scope.ServiceProvider, caller);
        }
        finally
        {
            accessor.HttpContext = null;
        }
    }
}
