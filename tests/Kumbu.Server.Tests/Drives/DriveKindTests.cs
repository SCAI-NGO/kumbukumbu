// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using Kumbu.Core.Notes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Sharing;
using Kumbu.Server.Vaults;
using Kumbu.Server.Wikipedia;
using Microsoft.Extensions.DependencyInjection;

namespace Kumbu.Server.Tests.Drives;

/// <summary>The drive kind of vault, its switches and the admin's private networks (the WebDAV drives design §3.1, §3.2,
/// §7, §9).</summary>
[Collection("app")]
public sealed class DriveKindTests(KumbuAppFactory app)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static KumbuOptions Options(string? networks = null) =>
        new() { Mongo = new MongoOptions { ConnectionString = "mongodb://localhost:27017" }, Drives = new DrivesOptions { PrivateNetworks = networks ?? "" } };

    [Fact]
    public void IsMount_covers_webdav()
    {
        Assert.Equal("webdav", VaultKinds.WebDav);
        Assert.True(VaultKinds.IsMount(VaultKinds.WebDav));
        Assert.False(VaultKinds.IsMount("wikipedia"));
        Assert.False(VaultKinds.IsMount(VaultKinds.Skills));
        Assert.False(VaultKinds.IsMount(null));
    }

    [Fact]
    public void WebDav_mounts_are_off_by_default_and_an_override_turns_them_on()
    {
        var options = new KumbuOptions();

        Assert.False(MountPolicy.Effective("webdav", null, options));
        Assert.True(MountPolicy.Effective("webdav", new Dictionary<string, bool> { ["webdav"] = true }, options));
        Assert.False(MountPolicy.Effective("webdav", new Dictionary<string, bool> { ["wikipedia"] = true }, options));
        Assert.True(MountPolicy.Effective("webdav", null, new KumbuOptions { Mounts = new MountsOptions { WebDav = true } }));
        Assert.False(MountPolicy.Effective("webdav", new Dictionary<string, bool> { ["webdav"] = false }, new KumbuOptions { Mounts = new MountsOptions { WebDav = true } }));
        Assert.False(MountPolicy.Effective("wikipedia", null, options));
        Assert.False(MountPolicy.Effective("zotero", null, options));
    }

    [Fact]
    public void Private_networks_parse_cidrs_and_the_validator_refuses_loopback_and_link_local()
    {
        var valid = Options("192.168.1.0/24, fd00:1::/64");
        Assert.Equal(2, valid.Drives.Networks.Count);
        Assert.True(new KumbuOptionsValidator(mlKemSupported: true).Validate(null, valid).Succeeded);
        Assert.True(new KumbuOptionsValidator(mlKemSupported: true).Validate(null, Options()).Succeeded);

        foreach (var entry in new[] { "127.0.0.0/8", "169.254.0.0/16", "fe80::/10", "::1/128", "127.0.0.1/32", "0.0.0.0/0", "not-a-cidr" })
        {
            var result = new KumbuOptionsValidator(mlKemSupported: true).Validate(null, Options($"192.168.1.0/24, {entry}"));

            Assert.True(result.Failed, entry);
            Assert.Contains(result.Failures, f => f.Contains(entry, StringComparison.Ordinal) && f.Contains("Kumbu:Drives:PrivateNetworks", StringComparison.Ordinal));
        }
    }

    [Fact]
    public async Task Admin_switches_webdav_per_person()
    {
        var admin = await RestClient.NewAsync(app.PublicApi, "Admin", role: Roles.Admin);
        var user = await RestClient.NewAsync(app.PublicApi, "Arbeit");

        async Task<System.Text.Json.Nodes.JsonNode> ViewAsync()
        {
            using var list = await admin.GetAsync("/api/admin/users");
            return (await RestClient.JsonAsync(list)).AsArray().Single(u => u!["id"]!.GetValue<string>() == user.User.Id)!;
        }

        var before = await ViewAsync();
        Assert.False(before["webdav"]!.GetValue<bool>());
        Assert.Null(before["webdavOverride"]);

        using (var allowed = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/users/{user.User.Id}", new { mounts = new Dictionary<string, bool?> { ["webdav"] = true } }))
        {
            Assert.Equal(HttpStatusCode.NoContent, allowed.StatusCode);
        }

        var after = await ViewAsync();
        Assert.True(after["webdav"]!.GetValue<bool>());
        Assert.True(after["webdavOverride"]!.GetValue<bool>());

        using (var cleared = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/users/{user.User.Id}", new { mounts = new Dictionary<string, bool?> { ["webdav"] = null } }))
        {
            Assert.Equal(HttpStatusCode.NoContent, cleared.StatusCode);
        }

        Assert.Null((await ViewAsync())["webdavOverride"]);

        using var unknown = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/users/{user.User.Id}", new { mounts = new Dictionary<string, bool?> { ["webdav"] = true, ["zotero"] = true } });
        Assert.Equal(HttpStatusCode.BadRequest, unknown.StatusCode);
        Assert.Null((await ViewAsync())["webdavOverride"]);
    }

    [Fact]
    public async Task Creating_a_webdav_vault_by_the_plain_create_endpoint_is_refused()
    {
        var admin = await RestClient.NewAsync(app.PublicApi, "Admin", role: Roles.Admin);
        var user = await RestClient.NewAsync(app.PublicApi, "Arbeit");
        using (var allowed = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/users/{user.User.Id}", new { mounts = new Dictionary<string, bool?> { ["webdav"] = true } }))
        {
            Assert.Equal(HttpStatusCode.NoContent, allowed.StatusCode);
        }

        using var response = await user.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Cloud", kind = "webdav" });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("Add a drive", await response.Content.ReadAsStringAsync(Ct), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Mirror_slots_leave_drives_out()
    {
        var alice = await RestClient.NewAsync(app.PublicApi, "Work");
        var catalog = alice.Api.Services.GetRequiredService<VaultCatalog>();
        var drive = await catalog.CreateForUserAsync("Cloud", alice.User.Id, alice.UserKey, Ct, kind: VaultKinds.WebDav);

        using var response = await alice.SendAsync(HttpMethod.Post, "/api/account/mirror-slots", new { label = "Firefox on Linux" });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var ids = (await RestClient.JsonAsync(response))["vaults"]!.AsArray().Select(v => v!["id"]!.GetValue<string>()).ToArray();

        Assert.DoesNotContain(drive.Id, ids);
        Assert.Contains(await alice.VaultIdAsync(), ids);
    }

    [Fact]
    public void The_refusals_name_the_drive()
    {
        Assert.Equal("drive-read-only", Refusals.DriveReadOnly);
        Assert.Equal(
            "Cloud is a drive: its files live on another server, and this way doesn't change them. Where the person allows changes, an agent proposes "
            + "one file at a time: write or edit a .md or .py file, write or upload a new one, rm one. To keep text elsewhere, write it in one of the person's vaults.",
            Refusals.DriveIsReadOnly("Cloud"));
        Assert.StartsWith("A drive", Refusals.MountStays("webdav"), StringComparison.Ordinal);
    }
}
