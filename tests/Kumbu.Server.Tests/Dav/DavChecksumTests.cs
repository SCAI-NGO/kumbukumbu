// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Xml.Linq;
using Kumbu.Server.Tests.Api;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Kumbu.Server.Tests.Dav;

/// <summary><c>oc:checksums</c> for rclone's <c>vendor = owncloud</c> (WebDAV checksums design): SHA-1 and MD5 of the
/// bytes a <c>GET</c> serves, given only when a <c>PROPFIND</c> names the property.</summary>
[Collection("app")]
public sealed class DavChecksumTests(KumbuAppFactory app)
{
    private static readonly XNamespace Oc = "http://owncloud.org/ns";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private WebApplicationFactory<Program> Api => app.PublicApi;

    /// <summary>The body rclone's webdav backend sends with <c>vendor = owncloud</c> (<c>owncloudProps</c>).</summary>
    private static StringContent OwncloudProps() => new("""
        <?xml version="1.0"?>
        <d:propfind  xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns" xmlns:nc="http://nextcloud.org/ns">
         <d:prop>
          <d:displayname />
          <d:getlastmodified />
          <d:getcontentlength />
          <d:resourcetype />
          <oc:checksums />
          <oc:permissions />
         </d:prop>
        </d:propfind>
        """);

    private static string Expected(byte[] bytes) =>
        $"SHA1:{Convert.ToHexStringLower(SHA1.HashData(bytes))} MD5:{Convert.ToHexStringLower(MD5.HashData(bytes))}";

    private static string? Checksum(XElement multistatus, string href) =>
        DavAssert.Ok(DavAssert.Response(multistatus, href))?.Element(Oc + "checksums")?.Element(Oc + "checksum")?.Value;

    private static async Task<byte[]> GetAsync(DavClient dav, string path)
    {
        using var get = await dav.SendAsync(HttpMethod.Get, path);
        Assert.Equal(HttpStatusCode.OK, get.StatusCode);
        return await get.Content.ReadAsByteArrayAsync(Ct);
    }

    [Fact]
    public async Task A_listing_that_names_them_gets_the_checksums_of_what_get_serves()
    {
        var dav = await DavClient.NewAsync(Api);
        await dav.Owner.CreateAsync("Plan.md", "# Plan\n\n- [ ] Tomaten\n");
        using (var put = await dav.SendAsync(HttpMethod.Put, "/dav/Work/data.csv", new ByteArrayContent(Encoding.UTF8.GetBytes("a,b\n1,2\n"))))
        {
            Assert.Equal(HttpStatusCode.Created, put.StatusCode);
        }

        var listing = await DavAssert.MultistatusAsync(await dav.PropfindAsync("/dav/Work/", depth: "1", body: OwncloudProps()));

        Assert.Equal(Expected(await GetAsync(dav, "/dav/Work/Plan.md")), Checksum(listing, "/dav/Work/Plan.md"));
        Assert.Equal(Expected(await GetAsync(dav, "/dav/Work/data.csv")), Checksum(listing, "/dav/Work/data.csv"));
        Assert.Null(Checksum(listing, "/dav/Work/"));
    }

    [Fact]
    public async Task A_replaced_file_has_the_new_bytes_checksums()
    {
        var dav = await DavClient.NewAsync(Api);
        using (var first = await dav.SendAsync(HttpMethod.Put, "/dav/Work/data.csv", new ByteArrayContent("a\n"u8.ToArray()))) Assert.Equal(HttpStatusCode.Created, first.StatusCode);
        using (var second = await dav.SendAsync(HttpMethod.Put, "/dav/Work/data.csv", new ByteArrayContent("b\n"u8.ToArray()))) Assert.Equal(HttpStatusCode.NoContent, second.StatusCode);

        var file = await DavAssert.MultistatusAsync(await dav.PropfindAsync("/dav/Work/data.csv", depth: "0", body: OwncloudProps()));

        Assert.Equal(Expected("b\n"u8.ToArray()), Checksum(file, "/dav/Work/data.csv"));
    }

    [Fact]
    public async Task A_large_file_has_the_checksums_of_its_streamed_bytes()
    {
        var dav = await DavClient.NewAsync(Api);
        var bytes = LargeFiles.Of(16 * 1024 * 1024 + 7, 31);
        using (var put = await dav.SendAsync(HttpMethod.Put, "/dav/Work/big.bin", new LargeFiles.Streamed(bytes, true)))
        {
            Assert.True(put.StatusCode == HttpStatusCode.Created, await put.Content.ReadAsStringAsync(Ct));
        }

        var file = await DavAssert.MultistatusAsync(await dav.PropfindAsync("/dav/Work/big.bin", depth: "0", body: OwncloudProps()));

        Assert.Equal(Expected(bytes), Checksum(file, "/dav/Work/big.bin"));
    }

    [Fact]
    public async Task Allprop_carries_no_checksums()
    {
        var dav = await DavClient.NewAsync(Api);
        await dav.Owner.CreateAsync("Plan.md", "# Plan");

        var listing = await DavAssert.MultistatusAsync(await dav.PropfindAsync("/dav/Work/", depth: "1"));

        Assert.Null(Checksum(listing, "/dav/Work/Plan.md"));
        Assert.NotNull(DavAssert.Prop(DavAssert.Response(listing, "/dav/Work/Plan.md"), "getlastmodified"));
    }
}
