// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text;
using Kumbu.Server.Accounts;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Discreet;
using Kumbu.Server.Tests.Sharing;
using Microsoft.Extensions.DependencyInjection;
using MongoDB.Bson;
using MongoDB.Driver;
using static Kumbu.Server.Tests.Api.RestClient;

namespace Kumbu.Server.Tests.Accounts;

/// <summary>A person's vault icons (<c>/api/account/vault-icons</c>): one emoji per vault, sealed, hers alone, and only
/// what the session lists answered and changed.</summary>
[Collection("app")]
public sealed class VaultIconsTests(KumbuAppFactory app)
{
    private const string Url = "/api/account/vault-icons";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static async Task<HttpResponseMessage> PutAsync(RestClient user, string vault, string? icon) =>
        await user.SendAsync(HttpMethod.Put, $"{Url}/{Uri.EscapeDataString(vault)}", new { icon });

    private static async Task SetAsync(RestClient user, string vault, string? icon)
    {
        using var response = await PutAsync(user, vault, icon);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    /// <summary>The icons a read answers, as <c>vault icon</c>, by name.</summary>
    private static async Task<string[]> IconsAsync(RestClient user)
    {
        using var response = await user.GetAsync(Url);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return [.. (await JsonAsync(response))["icons"]!.AsObject().Select(i => $"{i.Key} {i.Value!.GetValue<string>()}").Order(StringComparer.Ordinal)];
    }

    [Fact]
    public async Task Round_trips_and_removes()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        Assert.Empty(await IconsAsync(alice));

        await SetAsync(alice, "Work", "🌱");
        Assert.Equal(["Work 🌱"], await IconsAsync(alice));
        await SetAsync(alice, "Work", "👩🏽‍💻");
        Assert.Equal(["Work 👩🏽‍💻"], await IconsAsync(alice));
        await SetAsync(alice, "Work", null);
        Assert.Empty(await IconsAsync(alice));
    }

    [Fact]
    public async Task Are_sealed()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        var vaultId = await alice.VaultIdAsync();

        await SetAsync(alice, "Work", "🪴");

        var raw = await app.PublicApi.Services.GetRequiredService<IMongoDatabase>().GetCollection<BsonDocument>("users")
            .Find(Builders<BsonDocument>.Filter.Eq("_id", alice.User.Id)).SingleAsync(Ct);
        var bytes = Encoding.UTF8.GetString(raw.ToBson());
        Assert.DoesNotContain(vaultId, bytes, StringComparison.Ordinal);
        Assert.DoesNotContain("🪴", bytes, StringComparison.Ordinal);
        Assert.True(raw.Contains("vaultIconsSealed"));
    }

    [Fact]
    public async Task Are_each_persons_own()
    {
        var w = await HiddenWorld.NewAsync(app.PublicApi);
        await SetAsync(w.Bob, "Familie", "🏡");
        await SetAsync(w.Alice, "Familie", "👪");

        Assert.Equal(["Familie 🏡"], await IconsAsync(w.Bob));
        Assert.Equal(["Familie 👪"], await IconsAsync(w.Alice));
    }

    [Fact]
    public async Task A_hidden_discreet_vault_leaves_no_trace_and_keeps_its_icon()
    {
        var w = await HiddenWorld.NewAsync(app.PublicApi);
        await SetAsync(w.Alice, "Tagebuch", "📔");
        await SetAsync(w.Alice, "Familie", "👪");
        await w.HideAsync();

        using (var hidden = await w.Alice.GetAsync(Url))
        {
            var body = await hidden.Content.ReadAsStringAsync(Ct);
            Assert.DoesNotContain("Tagebuch", body, StringComparison.Ordinal);
            Assert.DoesNotContain("Familie", body, StringComparison.Ordinal);
        }

        // A hidden vault is no vault, and a write to another keeps the hidden ones' icons.
        using (var refused = await PutAsync(w.Alice, "Tagebuch", "🙈"))
        {
            Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
            Assert.Equal("There is no vault 'Tagebuch'.", await ErrorAsync(refused));
        }

        await SetAsync(w.Alice, "Work", "💼");
        await w.RevealAsync();
        Assert.Equal(["Familie 👪", "Tagebuch 📔", "Work 💼"], await IconsAsync(w.Alice));
    }

    [Fact]
    public async Task A_deleted_vaults_icon_goes_on_the_next_write()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        using (var created = await alice.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Old" }))
        {
            Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        }

        await SetAsync(alice, "Old", "🗑️");
        var oldId = await Existing(app.PublicApi, alice.User, alice.UserKey, alice.Session, "Old").VaultIdAsync();
        Assert.NotNull(await app.PublicApi.Services.GetRequiredService<Deletion>().DeleteVaultAsync(alice.User, alice.UserKey, "Old", Password, "Old", null, Ct));

        await SetAsync(alice, "Work", "💼");

        var left = await app.PublicApi.Services.GetRequiredService<VaultIcons>().ReadAsync(alice.User.Id, alice.UserKey, Ct);
        Assert.Equal(["Work"], left.Keys.Select(id => id == oldId ? "Old" : "Work"));
    }

    [Fact]
    public async Task Do_not_survive_a_key_rotation()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        await SetAsync(alice, "Work", "🌱");

        using (var reencrypted = await alice.SendAsync(HttpMethod.Post, "/api/account/reencrypt", new { password = Password }))
        {
            Assert.Equal(HttpStatusCode.OK, reencrypted.StatusCode);
        }

        Assert.Empty(await IconsAsync(alice));
        await SetAsync(alice, "Work", "🌳");
        Assert.Equal(["Work 🌳"], await IconsAsync(alice));
    }

    [Theory]
    [InlineData("🌱")]
    [InlineData("❤️")]
    [InlineData("🇦🇹")]
    [InlineData("🏴󠁧󠁢󠁳󠁣󠁴󠁿")]
    [InlineData("1️⃣")]
    [InlineData("#️⃣")]
    [InlineData("👨‍👩‍👧‍👦")]
    [InlineData("👋🏿")]
    [InlineData("☕")]
    public void Takes_one_emoji(string icon) => Assert.True(VaultIcons.IsEmoji(icon));

    [Theory]
    [InlineData("")]
    [InlineData("A")]
    [InlineData("1")]
    [InlineData("🌱🌳")]
    [InlineData("🌱 ")]
    [InlineData("Work")]
    [InlineData("‍")]
    [InlineData("‮🌱")]
    [InlineData("<b>")]
    public void Refuses_anything_else(string icon) => Assert.False(VaultIcons.IsEmoji(icon));

    [Fact]
    public async Task Refuses_text()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");

        using var refused = await PutAsync(alice, "Work", "Work");

        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Equal("A vault's icon is one emoji.", await ErrorAsync(refused));
        Assert.Empty(await IconsAsync(alice));
    }

    [Fact]
    public async Task Keys_get_403()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        await SetAsync(alice, "Work", "🌱");
        var key = await alice.KeyAsync("agent" + Guid.NewGuid().ToString("N")[..6], KeyRight.Write);

        using var read = await alice.GetAsync(Url, bearer: key);
        using var write = await alice.SendAsync(HttpMethod.Put, $"{Url}/Work", new { icon = "🙈" }, bearer: key);

        Assert.Equal((HttpStatusCode.Forbidden, HttpStatusCode.Forbidden), (read.StatusCode, write.StatusCode));
        Assert.Equal(["Work 🌱"], await IconsAsync(alice));
    }

    [Fact]
    public async Task A_write_over_a_concurrent_one_keeps_both()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        using (var created = await alice.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Home" }))
        {
            Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        }

        var icons = app.PublicApi.Services.GetRequiredService<VaultIcons>();
        var other = true;
        icons.BeforeWrite = async () =>
        {
            if (!other) return;
            other = false;
            await SetAsync(alice, "Home", "🏠");
        };
        try
        {
            await SetAsync(alice, "Work", "💼");
        }
        finally
        {
            icons.BeforeWrite = null;
        }

        Assert.Equal(["Home 🏠", "Work 💼"], await IconsAsync(alice));
    }
}
