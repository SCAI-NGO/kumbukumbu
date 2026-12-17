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

        var blob = key.Seal("c1", "anthropic", null, "key", "sk-secret");

        Assert.Equal("sk-secret", key.Open("c1", "anthropic", null, "key", blob));
    }

    [Fact]
    public void Open_under_another_key_returns_null()
    {
        var blob = With(NewKey(1)).Seal("c1", "anthropic", null, "key", "sk-secret");

        Assert.Null(With(NewKey(2)).Open("c1", "anthropic", null, "key", blob));
    }

    [Fact]
    public void Open_with_another_slot_returns_null()
    {
        var key = With(NewKey(1));
        var blob = key.Seal("c1", "anthropic", null, "key", "sk-secret");

        Assert.Null(key.Open("c1", "anthropic", null, "llm", blob));
        Assert.Null(key.Open("c2", "anthropic", null, "key", blob));
    }

    [Fact]
    public void Open_for_another_type_or_address_returns_null()
    {
        var key = With(NewKey(1));
        var keyed = key.Seal("c1", "tensorx", null, "key", "sk-secret");
        var endpoint = key.Seal("c1", "ollama", "https://gpu.lan:11434", "key", "token-secret");

        Assert.Null(key.Open("c1", "ollama", "https://elsewhere.example", "key", keyed));
        Assert.Null(key.Open("c1", "mistral", null, "key", keyed));
        Assert.Null(key.Open("c1", "ollama", "https://elsewhere.example", "key", endpoint));
        Assert.Equal("token-secret", key.Open("c1", "ollama", "https://gpu.lan:11434", "key", endpoint));
    }

    [Fact]
    public void A_binding_holds_only_for_its_connection_type_address_and_key()
    {
        var key = With(NewKey(1));
        var binding = key.Bind("c1", "ollama", "http://gpu.lan:11434");

        Assert.True(key.Binds("c1", "ollama", "http://gpu.lan:11434", binding));
        Assert.False(key.Binds("c1", "ollama", "http://elsewhere.example:11434", binding));
        Assert.False(key.Binds("c2", "ollama", "http://gpu.lan:11434", binding));
        Assert.False(key.Binds("c1", "tensorx", "http://gpu.lan:11434", binding));
        Assert.False(key.Binds("c1", "ollama", "http://gpu.lan:11434", null));
        Assert.False(With(NewKey(2)).Binds("c1", "ollama", "http://gpu.lan:11434", binding));
        Assert.False(With(null).Binds("c1", "ollama", "http://gpu.lan:11434", binding));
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
