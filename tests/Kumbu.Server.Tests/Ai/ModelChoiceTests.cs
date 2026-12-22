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

    private static readonly VaultRules Adult = new(true, []);

    private static VaultRules Limited(IReadOnlyList<string>? providers = null, IReadOnlyList<string>? makers = null, bool adult = false) =>
        new(adult, [("Work", new AiPolicy(providers, makers))]);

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
        Assert.All(shipped.Models, m => Assert.All(m.DefaultEffort.Values, e => Assert.Contains(e, m.Efforts)));
    }

    [Fact]
    public void The_shipped_models_have_a_known_price_group_and_aliases_only_for_known_provider_types()
    {
        Assert.All(ModelRegistry.Shipped.Models, m =>
        {
            Assert.Contains(m.PriceGroup, PriceGroups.All);
            Assert.All(m.Aliases.Keys, upstream => Assert.NotNull(Kumbu.Server.Providers.ProviderTypes.Find(upstream)));
        });
    }

    [Fact]
    public void The_curated_models_match_by_their_names_at_each_upstream()
    {
        var shipped = ModelRegistry.Shipped;

        Assert.Equal("z-ai/glm-5-3-flash", shipped.Match("ollama-cloud", "glm-5.3-flash").Id);
        Assert.Equal("mistralai/mistral-large-4", shipped.Match("openrouter", "mistralai/mistral-large-4-0").Id);
        Assert.Equal("amazon/ergo-1-0", shipped.Match("nano-gpt", "amazon/ergo-1.0").Id);
        Assert.Empty(shipped.Find("amazon/ergo-1-0")!.Efforts);
    }

    [Fact]
    public void Auto_takes_the_highest_score_and_the_upstream_order_settles_a_tie()
    {
        var offers = Offers(("first", Opus), ("second", Open), ("second", Haiku));

        var quick = LevelResolver.Resolve(offers, Registry, VaultRules.None, "quick", null, null, null);
        var thorough = LevelResolver.Resolve(offers, Registry, VaultRules.None, "thorough", null, null, null);

        Assert.Equal(("anthropic/haiku", "low", false), (quick.Offer!.Model.Id, quick.Effort, quick.Pinned));
        Assert.Equal(("anthropic/opus", "first"), (thorough.Offer!.Model.Id, thorough.Offer.Upstream));
    }

    [Fact]
    public void A_vault_override_beats_the_base_pin_and_Auto_in_the_vault_drops_it()
    {
        var offers = Offers(("a", Haiku), ("a", Opus));
        var basePin = new LevelPin("anthropic/opus", "high");

        var inherited = LevelResolver.Resolve(offers, Registry, VaultRules.None, "quick", basePin, null, null);
        var overridden = LevelResolver.Resolve(offers, Registry, VaultRules.None, "quick", basePin, new LevelOverride(Pin: new LevelPin("anthropic/haiku", null)), null);
        var auto = LevelResolver.Resolve(offers, Registry, VaultRules.None, "quick", basePin, new LevelOverride(Auto: true), null);

        Assert.Equal(("anthropic/opus", "high", true), (inherited.Offer!.Model.Id, inherited.Effort, inherited.Pinned));
        Assert.Equal(("anthropic/haiku", "low", true), (overridden.Offer!.Model.Id, overridden.Effort, overridden.Pinned));
        Assert.Equal(("anthropic/haiku", false), (auto.Offer!.Model.Id, auto.Pinned));
    }

    [Fact]
    public void An_adult_vault_never_gets_a_restricted_maker_not_even_pinned()
    {
        var pin = new LevelPin("anthropic/opus", "high");

        var withOpen = LevelResolver.Resolve(Offers(("a", Opus), ("b", Open)), Registry, Adult, "thorough", pin, null, null);
        var without = LevelResolver.Resolve(Offers(("a", Opus), ("a", Haiku)), Registry, Adult, "thorough", pin, null, null);
        var none = LevelResolver.Resolve([], Registry, VaultRules.None, "quick", null, null, null);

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

        var adult = LevelResolver.Resolve(Offers(("anthropic", newer)), Registry, Adult, "quick", pin, null, null);
        var plain = LevelResolver.Resolve(Offers(("anthropic", newer)), Registry, VaultRules.None, "quick", pin, null, null);

        Assert.Equal((null, LevelResolver.NoModel), (adult.Offer, adult.Reason));
        Assert.Equal(newer.Id, plain.Offer!.Model.Id);
    }

    [Fact]
    public void A_policy_leaves_only_allowed_providers_and_makers_and_a_pin_it_rules_out_falls_back_to_Auto()
    {
        var offers = Offers(("anthropic", Opus), ("openrouter", Opus), ("openrouter", Open));
        string? Model(VaultRules rules, LevelPin? pin = null) => LevelResolver.Resolve(offers, Registry, rules, "quick", pin, null, null).Offer is { } o ? $"{o.Upstream}:{o.Model.Id}" : null;

        Assert.Equal("openrouter:deepseek/r", Model(VaultRules.None));
        Assert.Equal("anthropic:anthropic/opus", Model(Limited(["anthropic"])));
        // The same model from the next upstream that offers it.
        Assert.Equal("openrouter:anthropic/opus", Model(Limited(["openrouter"], ["anthropic"])));
        Assert.Equal("anthropic:anthropic/opus", Model(Limited(makers: ["anthropic"]), new LevelPin("deepseek/r", null)));
        Assert.Equal("openrouter:deepseek/r", Model(Limited(makers: ["deepseek"]), new LevelPin("anthropic/opus", null)));
        var overridden = LevelResolver.Resolve(offers, Registry, Limited(makers: ["deepseek"]), "quick", null, new LevelOverride(Pin: new LevelPin("anthropic/opus", null)), null);
        Assert.Equal((Open, false), (overridden.Offer!.Model, overridden.Pinned));
    }

    [Fact]
    public void A_policy_holds_for_own_and_server_keys_alike()
    {
        Offer[] offers = [On("own", Cheap, server: false), On("server", Cheap, server: true)];
        string? Upstream(params string[] providers) => LevelResolver.Resolve(offers, Registry, Limited(providers), "quick", null, null, null).Offer?.Upstream;

        Assert.Equal(("own", "server", null), (Upstream("own"), Upstream("server"), Upstream("other")));
    }

    [Theory]
    [InlineData("someone/ergo")]
    [InlineData("ergo")]
    [InlineData("/ergo")]
    [InlineData("someone/ergo-1.0")]
    [InlineData("someone/claude-opus-5.5")]
    [InlineData("z-ai/someone/glm-5.3-flash")]
    public void A_name_that_doesnt_say_it_is_the_makers_isnt_the_known_makers_model(string name)
    {
        Assert.Equal(ModelRegistry.Unknown, ModelRegistry.Shipped.Match("openrouter", name).Creator);
        // What the admin's own server calls a model is the admin's word.
        Assert.NotEqual(ModelRegistry.Unknown, ModelRegistry.Shipped.Match("ollama:1", name).Creator);
    }

    [Fact]
    public void A_policy_never_widens_and_every_policy_holds()
    {
        var offers = Offers(("anthropic", Opus), ("openrouter", Open));

        var allowsRestricted = LevelResolver.Resolve(offers, Registry, Limited(makers: ["anthropic"], adult: true), "quick", new LevelPin("anthropic/opus", null), null, null);
        var both = new VaultRules(false, [("Work", new AiPolicy(["anthropic"])), ("Team", new AiPolicy(null, ["deepseek"]))]);
        var none = LevelResolver.Resolve(offers, Registry, both, "quick", null, null, null);
        var capped = LevelResolver.Resolve([On("s", Top, server: true)], Registry, Limited(["s"]), "quick", null, null, "cheap");

        Assert.Null(allowsRestricted.Offer);
        Assert.Null(none.Offer);
        Assert.StartsWith("The owners of the vaults Work and Team limit", none.Reason);
        // Only the one that rules everything out is named.
        var one = new VaultRules(false, [("Work", new AiPolicy(["anthropic", "openrouter"])), ("Team", new AiPolicy(["mistral"]))]);
        Assert.StartsWith("The owner of the vault Team limits", LevelResolver.Resolve(offers, Registry, one, "quick", null, null, null).Reason);
        Assert.Equal((null, LevelResolver.NoModel), (capped.Offer, capped.Reason));
    }

    [Fact]
    public void The_admins_endpoints_count_as_one_provider_and_an_unknown_maker_is_out_once_makers_are_limited()
    {
        var own = On("ollama:1", Registry.Match("ollama:1", "mystery"), server: true, endpoint: true);
        var pin = new LevelPin(own.Model.Id, null);
        Resolved Resolve(VaultRules rules, LevelPin? p) => LevelResolver.Resolve([own], Registry, rules, "quick", p, null, null);

        Assert.Equal(own, Resolve(Limited([AiPolicy.Endpoints]), pin).Offer);
        Assert.Null(Resolve(Limited(["ollama-cloud"]), pin).Offer);
        Assert.Contains("None of those you can use is allowed", Resolve(Limited([AiPolicy.Endpoints], ["anthropic"]), pin).Reason);
        Assert.Null(Resolve(Limited([AiPolicy.Endpoints], [ModelRegistry.Unknown]), pin).Offer);
        var mixed = LevelResolver.Resolve([own, .. Offers(("anthropic", Opus))], Registry, Limited([AiPolicy.Endpoints]), "quick", null, null, null);
        Assert.Contains("pin one", mixed.Reason);
    }

    [Fact]
    public void Every_shipped_maker_has_a_name()
    {
        Assert.All(ModelRegistry.Shipped.Makers, m => Assert.NotEqual(m.Id, m.Name));
    }

    [Fact]
    public void The_system_text_is_the_model_preamble_then_the_adult_one_then_the_prompt_then_the_language_guard()
    {
        var text = Preambles.Wrap("PROMPT", new ModelQuirks(Preamble: "OWN", LanguageGuard: true), adult: true);
        var plain = Preambles.Wrap("PROMPT", null, adult: false);

        Assert.True(text.IndexOf("OWN") < text.IndexOf("vault of adult writing") && text.IndexOf("adult writing") < text.IndexOf("PROMPT"));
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

    private static Offer On(string upstream, RegistryModel m, bool server, bool endpoint = false) => new(upstream, upstream, m, m.Id, server, endpoint);

    private static RegistryModel Grouped(string id, string? group, int quick) => Model(id, "deepseek", quick, quick) with { PriceGroup = group };

    private static readonly RegistryModel Cheap = Grouped("d/cheap", "cheap", 5);
    private static readonly RegistryModel Top = Grouped("d/top", "frontier", 9);
    private static readonly RegistryModel Bare = Grouped("d/bare", null, 9);

    [Fact]
    public void Auto_on_a_server_key_skips_models_above_the_group()
    {
        var offers = new List<Offer> { On("s", Top, server: true), On("s", Cheap, server: true) };

        var resolved = LevelResolver.Resolve(offers, Registry, VaultRules.None, "quick", null, null, "medium");
        var uncapped = LevelResolver.Resolve(offers, Registry, VaultRules.None, "quick", null, null, null);

        Assert.Equal("d/cheap", resolved.Offer!.Model.Id);
        Assert.Equal("d/top", uncapped.Offer!.Model.Id);
    }

    [Fact]
    public void A_model_without_a_group_never_runs_on_a_server_key()
    {
        var onServer = LevelResolver.Resolve([On("s", Bare, server: true)], Registry, VaultRules.None, "quick", null, null, null);
        var onOwn = LevelResolver.Resolve([On("s", Bare, server: false)], Registry, VaultRules.None, "quick", null, null, "cheap");

        Assert.Equal((null, LevelResolver.NoModel), (onServer.Offer, onServer.Reason));
        Assert.Equal("d/bare", onOwn.Offer!.Model.Id);
    }

    [Fact]
    public void Endpoint_models_run_whatever_the_group()
    {
        var resolved = LevelResolver.Resolve([On("ollama:1", Bare, server: true, endpoint: true)], Registry, VaultRules.None, "quick", null, null, "almost-free");

        Assert.Equal("d/bare", resolved.Offer!.Model.Id);
    }

    [Fact]
    public void A_pin_above_the_group_resolves_through_an_own_key_offering_it()
    {
        var offers = new List<Offer> { On("s", Top, server: true), On("own", Top, server: false) };

        var resolved = LevelResolver.Resolve(offers, Registry, VaultRules.None, "quick", new LevelPin("d/top", null), null, "cheap");

        Assert.Equal(("own", true), (resolved.Offer!.Upstream, resolved.Pinned));
    }

    [Fact]
    public void A_pin_above_the_group_with_only_a_server_key_is_refused_with_the_sentence()
    {
        var resolved = LevelResolver.Resolve([On("s", Top, server: true), On("s", Cheap, server: true)], Registry, VaultRules.None, "quick", new LevelPin("d/top", null), null, "cheap");

        Assert.Equal((null, LevelResolver.NotOnServerKeys), (resolved.Offer, resolved.Reason));
    }

    // Pictures (understanding documents spec §1): Sees reads them, the others don't.
    private static readonly RegistryModel Sees = Grouped("d/sees", "cheap", 5) with { Vision = true };
    private static readonly RegistryModel SeesTop = Grouped("d/sees-top", "frontier", 3) with { Vision = true };

    private static Resolved Seeing(IReadOnlyList<Offer> offers, VaultRules? rules = null, LevelPin? pin = null, string? maxGroup = null) =>
        LevelResolver.Resolve(offers, Registry, rules ?? VaultRules.None, "quick", pin, null, maxGroup, vision: true);

    [Fact]
    public void Every_shipped_model_but_Ergo_reads_pictures_and_an_unknown_one_doesnt()
    {
        Assert.Equal(["amazon/ergo-1-0"], ModelRegistry.Shipped.Models.Where(m => !m.Vision).Select(m => m.Id));
        Assert.False(ModelRegistry.Shipped.Match("elsewhere", "mystery-7b").Vision);
    }

    [Fact]
    public void For_pictures_a_level_takes_a_model_that_reads_them_and_a_blind_pin_gives_way_to_Auto()
    {
        var offers = Offers(("a", Top), ("a", Sees), ("a", SeesTop));

        Assert.Equal((Sees, false), (Seeing(offers).Offer!.Model, Seeing(offers).Pinned));
        Assert.Equal((Sees, false), (Seeing(offers, pin: new LevelPin("d/top", null)).Offer!.Model, Seeing(offers, pin: new LevelPin("d/top", null)).Pinned));
        Assert.Equal((SeesTop, true), (Seeing(offers, pin: new LevelPin("d/sees-top", null)).Offer!.Model, Seeing(offers, pin: new LevelPin("d/sees-top", null)).Pinned));
        Assert.Equal(Top, LevelResolver.Resolve(offers, Registry, VaultRules.None, "quick", null, null, null).Offer!.Model);
    }

    [Fact]
    public void Where_only_blind_models_are_left_the_reason_says_so()
    {
        Assert.Equal((null, LevelResolver.NoVision), (Seeing(Offers(("a", Top))).Offer, Seeing(Offers(("a", Top))).Reason));
        Assert.Equal(LevelResolver.NoVision, Seeing(Offers(("a", Top)), pin: new LevelPin("d/top", null)).Reason);
        Assert.Equal(LevelResolver.NoVision, Seeing([On("s", Cheap, server: true), On("s", SeesTop, server: true)], maxGroup: "cheap").Reason);
        Assert.Equal(LevelResolver.NoUpstream, Seeing([]).Reason);
        // A seeing model she pinned that the server's keys don't reach stays the reason it is for text.
        Assert.Equal(LevelResolver.NotOnServerKeys, Seeing([On("s", Cheap, server: true), On("s", SeesTop, server: true)], pin: new LevelPin("d/sees-top", null), maxGroup: "cheap").Reason);
    }

    [Fact]
    public void An_endpoints_model_is_shown_pictures_only_when_pinned()
    {
        var own = On("ollama:1", Registry.Match("ollama:1", "mystery"), server: true, endpoint: true);

        Assert.Equal((own, true), (Seeing([own], pin: new LevelPin(own.Model.Id, null)).Offer, Seeing([own], pin: new LevelPin(own.Model.Id, null)).Pinned));
        Assert.Null(Seeing([own]).Offer);
    }

    [Fact]
    public void A_policy_that_rules_out_every_seeing_model_is_the_reason_not_the_blind_ones_left()
    {
        var offers = Offers(("anthropic", Sees), ("mistral", Top));

        Assert.StartsWith("The owner of the vault Work limits", Seeing(offers, Limited(["mistral"])).Reason);
        Assert.Equal(LevelResolver.NoVision, Seeing(Offers(("mistral", Top)), Limited(["mistral"])).Reason);
    }

    [Fact]
    public void Price_groups_rank_cheapest_first()
    {
        Assert.Equal([-1, 0, 5, -1], new[] { PriceGroups.Rank(null), PriceGroups.Rank("almost-free"), PriceGroups.Rank("frontier"), PriceGroups.Rank("nope") });
    }
}
