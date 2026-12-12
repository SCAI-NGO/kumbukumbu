// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using Kumbu.Server.Accounts;
using Kumbu.Server.Tests.Api;

namespace Kumbu.Server.Tests.Api;

/// <summary>The admin's switch for which mount vaults a person may make (the mount vaults design, §9): an override on the
/// user, patched like the storage quota and shown in the user list.</summary>
[Collection("app")]
public sealed class AdminMountsTests(KumbuAppFactory app)
{
    private static async Task<bool?> OverrideOfAsync(RestClient admin, string userId)
    {
        using var list = await admin.GetAsync("/api/admin/users");
        var user = (await RestClient.JsonAsync(list)).AsArray().Single(u => u!["id"]!.GetValue<string>() == userId)!;
        return user["wikipediaOverride"]?.GetValue<bool>();
    }

    private static async Task<bool> AllowedAsync(RestClient admin, string userId)
    {
        using var list = await admin.GetAsync("/api/admin/users");
        return (await RestClient.JsonAsync(list)).AsArray().Single(u => u!["id"]!.GetValue<string>() == userId)!["wikipedia"]!.GetValue<bool>();
    }

    [Fact]
    public async Task The_admin_denies_allows_and_clears_a_person_s_wikipedia_vault()
    {
        var admin = await RestClient.NewAsync(app.PublicApi, "Admin", role: Roles.Admin);
        var user = await RestClient.NewAsync(app.PublicApi, "Arbeit");
        Assert.True(await AllowedAsync(admin, user.User.Id));
        Assert.Null(await OverrideOfAsync(admin, user.User.Id));

        using (var denied = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/users/{user.User.Id}", new { mounts = new Dictionary<string, bool?> { ["wikipedia"] = false } }))
        {
            Assert.Equal(HttpStatusCode.NoContent, denied.StatusCode);
        }

        Assert.False(await AllowedAsync(admin, user.User.Id));
        Assert.False(await OverrideOfAsync(admin, user.User.Id));
        using (var create = await user.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Wikipedia", kind = "wikipedia" }))
        {
            Assert.Equal(HttpStatusCode.Forbidden, create.StatusCode);
        }

        using (var allowed = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/users/{user.User.Id}", new { mounts = new Dictionary<string, bool?> { ["wikipedia"] = true } }))
        {
            Assert.Equal(HttpStatusCode.NoContent, allowed.StatusCode);
        }

        Assert.True(await OverrideOfAsync(admin, user.User.Id));
        using (var cleared = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/users/{user.User.Id}", new { mounts = new Dictionary<string, bool?> { ["wikipedia"] = null } }))
        {
            Assert.Equal(HttpStatusCode.NoContent, cleared.StatusCode);
        }

        Assert.Null(await OverrideOfAsync(admin, user.User.Id));
        Assert.True(await AllowedAsync(admin, user.User.Id));
        using var created = await user.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Wikipedia", kind = "wikipedia" });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
    }

    [Fact]
    public async Task Only_wikipedia_is_a_kind_to_switch()
    {
        var admin = await RestClient.NewAsync(app.PublicApi, "Admin", role: Roles.Admin);
        var user = await RestClient.NewAsync(app.PublicApi, "Arbeit");

        foreach (var body in new object[]
        {
            new { mounts = new Dictionary<string, bool?> { ["webdav"] = true } },
            new { mounts = new Dictionary<string, bool?> { ["wikipedia"] = true, ["zotero"] = false } },
            new { mounts = new Dictionary<string, bool?>() },
        })
        {
            using var response = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/users/{user.User.Id}", body);
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        }

        Assert.Null(await OverrideOfAsync(admin, user.User.Id));
    }

    [Fact]
    public async Task A_refused_request_changes_no_mount()
    {
        var admin = await RestClient.NewAsync(app.PublicApi, "Admin", role: Roles.Admin);
        var user = await RestClient.NewAsync(app.PublicApi, "Arbeit");

        using var response = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/users/{user.User.Id}", new { quota = "lots", mounts = new Dictionary<string, bool?> { ["wikipedia"] = false } });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Null(await OverrideOfAsync(admin, user.User.Id));
    }

    [Fact]
    public async Task A_person_who_is_no_admin_switches_nothing()
    {
        var user = await RestClient.NewAsync(app.PublicApi, "Arbeit");
        var other = await RestClient.NewAsync(app.PublicApi, "Other");

        using var response = await user.SendAsync(HttpMethod.Patch, $"/api/admin/users/{other.User.Id}", new { mounts = new Dictionary<string, bool?> { ["wikipedia"] = false } });

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }
}
