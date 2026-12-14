// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Frozen;
using Kumbu.Server.Providers;
using Kumbu.Server.Search;

namespace Kumbu.Server.Tests.Search;

/// <summary>What a vault that never chose runs on (the providers admin design §4): the default connection's type, under the
/// name <c>.env</c> gave its default where that name is the same type, so its vectors and members' OKs stay.</summary>
public sealed class EmbeddingsPageTests
{
    private static EmbeddingConnection Serving(string id, string type) => new(
        new ConnectionDocument { Id = id, Type = type, Label = id, Rows = { [Capabilities.Embeddings] = new RowDocument { Serves = "all" } } },
        ProviderTypes.Find(type)!, "all", "sk-key-0001");

    private static EmbeddingsPage Page(string? defaultConnection, string? legacyDefault, string? carriedDefault, params EmbeddingConnection[] serving) => new(
        serving, defaultConnection, legacyDefault, false, FrozenSet<string>.Empty,
        new Dictionary<string, string> { ["my-tx"] = "tensorx", ["my-mistral"] = "mistral" }.ToFrozenDictionary(), carriedDefault);

    [Fact]
    public void A_default_connection_of_the_carried_defaults_type_keeps_its_name()
    {
        var page = Page("c1", null, "my-tx", Serving("c1", "tensorx"));

        Assert.Equal("my-tx", page.DefaultFor("u1"));
        Assert.Equal("tensorx", page.Name(page.DefaultFor("u1")));
    }

    [Fact]
    public void A_default_connection_of_another_type_is_named_by_its_type()
    {
        var page = Page("c2", null, "my-tx", Serving("c1", "tensorx"), Serving("c2", "mistral"));

        Assert.Equal("mistral", page.DefaultFor("u1"));
    }

    [Fact]
    public void Without_a_default_connection_the_legacy_default_holds()
    {
        var page = Page(null, "my-tx", "my-tx", Serving("c1", "tensorx"));

        Assert.Equal("my-tx", page.DefaultFor("u1"));
    }

    [Fact]
    public void Without_a_carried_default_the_default_connection_is_named_by_its_type()
    {
        var page = Page("c1", null, null, Serving("c1", "tensorx"));

        Assert.Equal("tensorx", page.DefaultFor("u1"));
    }
}
