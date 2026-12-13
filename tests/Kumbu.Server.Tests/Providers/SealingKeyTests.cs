// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Server.Providers;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Tests.Providers;

public sealed class SealingKeyTests
{
    private static string NewKey(byte fill) => Convert.ToBase64String(Enumerable.Repeat(fill, 32).ToArray());

    private static SealingKey With(string? key) =>
        new(Options.Create(new KumbuOptions { Providers = new ProvidersOptions { SealingKey = key } }));

    [Fact]
    public void Seal_then_open_returns_the_secret()
    {
        var key = With(NewKey(1));

        var blob = key.Seal("c1", "key", "sk-secret");

        Assert.Equal("sk-secret", key.Open("c1", "key", blob));
    }

    [Fact]
    public void Open_under_another_key_returns_null()
    {
        var blob = With(NewKey(1)).Seal("c1", "key", "sk-secret");

        Assert.Null(With(NewKey(2)).Open("c1", "key", blob));
    }

    [Fact]
    public void Open_with_another_slot_returns_null()
    {
        var key = With(NewKey(1));
        var blob = key.Seal("c1", "key", "sk-secret");

        Assert.Null(key.Open("c1", "llm", blob));
        Assert.Null(key.Open("c2", "key", blob));
    }

    [Fact]
    public void Absent_key_is_not_present_and_has_no_id()
    {
        var key = With(null);

        Assert.False(key.Present);
        Assert.Null(key.KeyId);
    }

    [Fact]
    public void A_present_key_has_a_stable_id_that_differs_per_key()
    {
        Assert.Equal(With(NewKey(1)).KeyId, With(NewKey(1)).KeyId);
        Assert.NotEqual(With(NewKey(1)).KeyId, With(NewKey(2)).KeyId);
    }
}
