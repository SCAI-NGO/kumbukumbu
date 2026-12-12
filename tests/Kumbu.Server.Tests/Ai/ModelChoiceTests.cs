// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Server.Ai;

namespace Kumbu.Server.Tests.Ai;

/// <summary>The model registry, level resolution, the preambles and the think stripper (more AI providers spec §3–§7).</summary>
public sealed class ModelChoiceTests
{
    private static RegistryModel Model(string id, string creator, int quick, int thorough, ModelQuirks? quirks = null) =>
        new(id, id, creator, "chat", [], new() { ["quick"] = quick, ["thorough"] = thorough }, ["low", "high"],
            new() { ["quick"] = "low", ["thorough"] = "high" }, quirks);

    private static readonly RegistryModel Haiku = Model("anthropic/haiku", "anthropic", 8, 3);
    private static readonly RegistryModel Opus = Model("anthropic/opus", "anthropic", 6, 9);
    private static readonly RegistryModel Open = Model("deepseek/r", "deepseek", 7, 9);

    private static readonly ModelRegistry Registry = new([Haiku, Opus, Open], ["anthropic", "openai"]);

    private static List<Offer> Offers(params (string Upstream, RegistryModel Model)[] offers) =>
        [.. offers.Select(o => new Offer(o.Upstream, o.Upstream, o.Model, o.Model.Id))];

    [Fact]
    public void The_shipped_registry_loads_and_matches_by_alias_mechanically_or_not_at_all()
    {
        var shipped = ModelRegistry.Shipped;

        Assert.Equal("anthropic/claude-haiku-5-5", shipped.Match("anthropic", "claude-haiku-5-5").Id);
        Assert.Equal("anthropic/claude-opus-5-5", shipped.Match("elsewhere", "Anthropic/Claude-Opus-5.5").Id);
        var unknown = shipped.Match("elsewhere", "mystery-7b");
        Assert.Equal(("elsewhere/mystery-7b", ModelRegistry.Unknown, 0), (unknown.Id, unknown.Creator, unknown.Score("quick")));
        Assert.All(shipped.Models, m => Assert.Contains(m.DefaultEffort.Values, e => m.Efforts.Contains(e)));
    }

    [Fact]
    public void Auto_takes_the_highest_score_and_the_upstream_order_settles_a_tie()
    {
        var offers = Offers(("first", Opus), ("second", Open), ("second", Haiku));

        var quick = LevelResolver.Resolve(offers, Registry, adult: false, "quick", null, null);
        var thorough = LevelResolver.Resolve(offers, Registry, adult: false, "thorough", null, null);

        Assert.Equal(("anthropic/haiku", "low", false), (quick.Offer!.Model.Id, quick.Effort, quick.Pinned));
        Assert.Equal(("anthropic/opus", "first"), (thorough.Offer!.Model.Id, thorough.Offer.Upstream));
    }

    [Fact]
    public void A_vault_override_beats_the_base_pin_and_Auto_in_the_vault_drops_it()
    {
        var offers = Offers(("a", Haiku), ("a", Opus));
        var basePin = new LevelPin("anthropic/opus", "high");

        var inherited = LevelResolver.Resolve(offers, Registry, false, "quick", basePin, null);
        var overridden = LevelResolver.Resolve(offers, Registry, false, "quick", basePin, new LevelOverride(Pin: new LevelPin("anthropic/haiku", null)));
        var auto = LevelResolver.Resolve(offers, Registry, false, "quick", basePin, new LevelOverride(Auto: true));

        Assert.Equal(("anthropic/opus", "high", true), (inherited.Offer!.Model.Id, inherited.Effort, inherited.Pinned));
        Assert.Equal(("anthropic/haiku", "low", true), (overridden.Offer!.Model.Id, overridden.Effort, overridden.Pinned));
        Assert.Equal(("anthropic/haiku", false), (auto.Offer!.Model.Id, auto.Pinned));
    }

    [Fact]
    public void An_adult_vault_never_gets_a_restricted_maker_not_even_pinned()
    {
        var pin = new LevelPin("anthropic/opus", "high");

        var withOpen = LevelResolver.Resolve(Offers(("a", Opus), ("b", Open)), Registry, adult: true, "thorough", pin, null);
        var without = LevelResolver.Resolve(Offers(("a", Opus), ("a", Haiku)), Registry, adult: true, "thorough", pin, null);
        var none = LevelResolver.Resolve([], Registry, adult: false, "quick", null, null);

        Assert.Equal(("deepseek/r", false), (withOpen.Offer!.Model.Id, withOpen.Pinned));
        Assert.Equal((null, LevelResolver.NoModel), (without.Offer, without.Reason));
        Assert.Equal(LevelResolver.NoUpstream, none.Reason);
    }

    [Fact]
    public void An_adult_vault_takes_no_model_the_registry_doesnt_know_even_pinned()
    {
        // A restricted maker's newer model, listed by its upstream before the registry knows it, has no known maker.
        var newer = ModelRegistry.Shipped.Match("anthropic", "claude-newer-9");
        var pin = new LevelPin(newer.Id, null);

        var adult = LevelResolver.Resolve(Offers(("anthropic", newer)), Registry, adult: true, "quick", pin, null);
        var plain = LevelResolver.Resolve(Offers(("anthropic", newer)), Registry, adult: false, "quick", pin, null);

        Assert.Equal((null, LevelResolver.NoModel), (adult.Offer, adult.Reason));
        Assert.Equal(newer.Id, plain.Offer!.Model.Id);
    }

    [Fact]
    public void The_system_text_is_the_model_preamble_then_the_adult_one_then_the_prompt_then_the_language_guard()
    {
        var text = Preambles.Wrap("PROMPT", new ModelQuirks(Preamble: "OWN", LanguageGuard: true), adult: true);
        var plain = Preambles.Wrap("PROMPT", null, adult: false);

        Assert.True(text.IndexOf("OWN") < text.IndexOf("private vault of adult writing") && text.IndexOf("adult writing") < text.IndexOf("PROMPT"));
        Assert.Contains("minors", text);
        Assert.EndsWith(Preambles.LanguageGuard, text);
        Assert.Equal("PROMPT", plain);
    }

    [Theory]
    [InlineData(new[] { "<think>hmm</think>Hello" }, "Hello")]
    [InlineData(new[] { "<thi", "nk>a</th", "ink>He", "llo <", "b>" }, "Hello <b>")]
    [InlineData(new[] { "a < b", " and <think>x" }, "a < b and ")]
    public void Think_blocks_are_removed_while_streaming(string[] chunks, string shown)
    {
        var strip = new ThinkStripper();

        var text = string.Concat(chunks.Select(strip.Push)) + strip.Flush();

        Assert.Equal(shown, text);
    }

    [Fact]
    public void A_shared_upstream_needs_its_own_AI_key_and_no_other_mode_takes_one()
    {
        static IEnumerable<string>? Failures(AiUpstreamOptions upstream) => new KumbuOptionsValidator().Validate(null, new KumbuOptions
        {
            Mongo = new MongoOptions { ConnectionString = "mongodb://localhost" },
            AiActions = new AiActionsOptions { Upstreams = { ["tensorx"] = upstream } },
        }).Failures;

        Assert.Null(Failures(new AiUpstreamOptions { Mode = AiUpstreamMode.Shared, Key = "operator-key" }));
        Assert.Null(Failures(new AiUpstreamOptions { Mode = AiUpstreamMode.Off }));
        Assert.Contains(Failures(new AiUpstreamOptions { Mode = AiUpstreamMode.Shared })!, f => f.Contains("Shared needs"));
        Assert.Contains(Failures(new AiUpstreamOptions { Mode = AiUpstreamMode.Own, Key = "operator-key" })!, f => f.Contains("only with Mode Shared"));
    }
}
