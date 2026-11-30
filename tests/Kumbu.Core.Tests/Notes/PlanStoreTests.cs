// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;

namespace Kumbu.Core.Tests.Notes;

/// <summary>The plans of every account, bounded by their size.</summary>
public class PlanStoreTests
{
    private static readonly DateTime Now = new(2026, 11, 30, 12, 0, 0, DateTimeKind.Utc);

    // About 1 MB as the store counts it.
    private static ReplacePlan Big(DateTime created) => new("/Work", new string('a', 250_000), new string('b', 250_000), false, false, false, [], created);

    [Fact]
    public void An_accounts_newest_plans_stay_within_its_bound_and_the_oldest_go()
    {
        var store = new Plans.Store();
        var alice = new Plans(store, "alice");
        var bob = new Plans(store, "bob");
        bob.Add("bobs", Big(Now), Now);

        for (var i = 0; i < 20; i++) alice.Add($"p{i}", Big(Now.AddSeconds(i)), Now.AddSeconds(i));

        Assert.InRange(store.Held("alice"), 1, Plans.Store.MaxAccountBytes);
        Assert.Null(alice.Take<ReplacePlan>("p0", Now.AddMinutes(1)));
        Assert.NotNull(alice.Take<ReplacePlan>("p19", Now.AddMinutes(1)));
        Assert.NotNull(bob.Take<ReplacePlan>("bobs", Now.AddMinutes(1)));
    }

    [Fact]
    public void A_token_is_unknown_to_another_account_and_so_is_what_became_of_it()
    {
        var store = new Plans.Store();
        var alice = new Plans(store, "alice");
        var mallory = new Plans(store, "mallory");
        alice.Add("t", new ReplacePlan("/Work", "a", "b", false, false, false, [(VaultPath.Root.Child("Work"), "v1")], Now), Now);

        Assert.Null(mallory.Take<ReplacePlan>("t", Now));
        alice.Applied("t", "replaced 1 occurrence in 1 note", Now);

        Assert.StartsWith("replace: unknown or expired plan t", mallory.Unavailable("replace", "t", Now), StringComparison.Ordinal);
        Assert.StartsWith("replace: plan t was already applied", alice.Unavailable("replace", "t", Now), StringComparison.Ordinal);
    }
}
