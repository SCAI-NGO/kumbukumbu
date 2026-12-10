// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using Kumbu.Server.Api;
using Microsoft.AspNetCore.Http;

namespace Kumbu.Server.Tests.Api;

/// <summary>Recovery is limited per username as well as per address (S10-01): many addresses can't add up to more
/// tries at one account than one address may make.</summary>
public sealed class RecoveryLimitTests
{
    private static DefaultHttpContext From(string address) => new() { Connection = { RemoteIpAddress = IPAddress.Parse(address) } };

    [Fact]
    public void A_burst_for_one_username_from_twenty_addresses_is_cut_to_five()
    {
        using var limits = new AccountLimits();

        var allowed = Enumerable.Range(1, 20).Count(i => limits.Recovery(From($"2001:db8:{i:x}::1"), "Alice") is null);

        Assert.Equal(AccountLimits.RecoveriesPerUsername, allowed);
        Assert.NotNull(limits.Recovery(From("2001:db8:ff::1"), "alice"));
        Assert.Null(limits.Recovery(From("2001:db8:ff::1"), "bob"));
    }
}
