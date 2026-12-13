// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using Kumbu.Server.Accounts;

namespace Kumbu.Server.Tests.Api;

/// <summary>The admin's switch for which mount vaults a person may make (the mount vaults design, §9), now drives alone:
/// an override on the user, patched like the storage quota and shown in the user list. Allowing and clearing it are in
/// <c>DriveKindTests</c>.</summary>
[Collection("app")]
public sealed class AdminMountsTests(KumbuAppFactory app)
{
    private static async Task<bool?> OverrideOfAsync(RestClient admin, string userId)
    {
        using var list = await admin.GetAsync("/api/admin/users");
        var user = (await RestClient.JsonAsync(list)).AsArray().Single(u => u!["id"]!.GetValue<string>() == userId)!;
        return user["webdavOverride"]?.GetValue<bool>();
    }

    [Fact]
    public async Task Only_webdav_is_a_kind_to_switch()
    {
        var admin = await RestClient.NewAsync(app.PublicApi, "Admin", role: Roles.Admin);
        var user = await RestClient.NewAsync(app.PublicApi, "Arbeit");

        foreach (var body in new object[]
        {
            new { mounts = new Dictionary<string, bool?> { ["wikipedia"] = true } },
            new { mounts = new Dictionary<string, bool?> { ["webdav"] = true, ["zotero"] = false } },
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

        using var response = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/users/{user.User.Id}", new { quota = "lots", mounts = new Dictionary<string, bool?> { ["webdav"] = true } });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Null(await OverrideOfAsync(admin, user.User.Id));
    }

    [Fact]
    public async Task A_person_who_is_no_admin_switches_nothing()
    {
        var user = await RestClient.NewAsync(app.PublicApi, "Arbeit");
        var other = await RestClient.NewAsync(app.PublicApi, "Other");

        using var response = await user.SendAsync(HttpMethod.Patch, $"/api/admin/users/{other.User.Id}", new { mounts = new Dictionary<string, bool?> { ["webdav"] = true } });

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }
}
