// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Zotero;

namespace Kumbu.Server.Tests.Zotero;

/// <summary>The fake the later tests stand on answers as the client's contract says.</summary>
public sealed class FakeZoteroWorldTests
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_library_answers_item_hits_find_and_file_and_logs_the_key()
    {
        var world = new FakeZoteroWorld();
        var library = world.Account("ANNAKEY1", 1, "anna");
        library.Add("AAAAAAAA", "Attention", doi: "10.1/X", date: "2017-06-12");
        library.AddPdf("AAAAAAAA", "PPPPPPPP", [1, 2, 3]);
        library.AddAnnotation("AAAAAAAA", "PPPPPPPP", "QQQQQQQQ", "text", tags: "private");

        var item = await world.ItemAsync("ANNAKEY1", "users/1", "AAAAAAAA", Ct);
        Assert.Equal(["attachment", "annotation"], item!.Children.Select(c => c.ItemType));
        Assert.Equal("PPPPPPPP", item.Children[1].Parent);
        Assert.Equal("AAAAAAAA", (await world.FindAsync("ANNAKEY1", "users/1", "https://doi.org/10.1/x", Ct))?.Key);
        Assert.Equal(1, Assert.Single(await world.SearchAsync("ANNAKEY1", "users/1", null, null, true, Ct)).Annotations);
        Assert.Equal([1, 2, 3], (await world.FileAsync("ANNAKEY1", "users/1", "PPPPPPPP", 10, Ct)).Bytes);
        Assert.Equal(ZoteroFile.Large, await world.FileAsync("ANNAKEY1", "users/1", "PPPPPPPP", 2, Ct));
        Assert.All(world.Calls, c => Assert.Equal("ANNAKEY1", c.ApiKey));
    }

    [Fact]
    public async Task Another_persons_key_does_not_reach_the_library()
    {
        var world = new FakeZoteroWorld();
        world.Account("ANNAKEY1", 1, "anna").Add("AAAAAAAA", "Attention");
        world.Account("BENKEY01", 2, "ben");

        await Assert.ThrowsAsync<ZoteroKeyRejectedException>(() => world.ItemAsync("BENKEY01", "users/1", "AAAAAAAA", Ct));
        await Assert.ThrowsAsync<ZoteroKeyRejectedException>(() => world.ItemAsync("UNKNOWN1", "users/1", "AAAAAAAA", Ct));
        Assert.Single(world.CallsOf("BENKEY01"));
    }

    [Fact]
    public async Task Busy_and_down_fail_as_the_client_does()
    {
        var world = new FakeZoteroWorld { Busy = TimeSpan.FromSeconds(9) };
        world.Account("ANNAKEY1", 1, "anna");
        Assert.Equal(TimeSpan.FromSeconds(9), (await Assert.ThrowsAsync<ZoteroUnavailableException>(() => world.KeyAsync("ANNAKEY1", Ct))).RetryAfter);
        world.Busy = null;
        world.Down = true;
        await Assert.ThrowsAsync<ZoteroUnavailableException>(() => world.KeyAsync("ANNAKEY1", Ct));
    }
}
