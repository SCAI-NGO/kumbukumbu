// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using Kumbu.Server.Drives;
using Kumbu.Server.Net;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Tests.Drives;

/// <summary>A drive's address and the addresses its connections may reach (the WebDAV drives design §3.2, ADR 0202). No
/// test reaches the network: names resolve through the tests' own resolver, and the one request goes to localhost and is
/// refused before a connection is made.</summary>
public sealed class DriveAddressTests
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public void Http_is_refused_with_the_reason()
    {
        Assert.False(DriveAddress.TryParse("http://cloud.example.org/remote.php/dav/files/chris/", out _, out var error));
        Assert.Contains("HTTPS only", error);
        Assert.False(DriveAddress.TryParse("ftp://cloud.example.org/", out _, out error));
        Assert.Contains("HTTPS only", error);
    }

    [Theory]
    [InlineData("https://chris:secret@cloud.example.org/remote.php/dav/files/chris/")]
    [InlineData("https://cloud.example.org/remote.php/dav/files/chris/?x")]
    [InlineData("https://cloud.example.org/remote.php/dav/files/chris/#top")]
    [InlineData("cloud.example.org/remote.php/dav/")]
    [InlineData("")]
    public void User_info_queries_fragments_and_non_addresses_are_refused(string input)
    {
        Assert.False(DriveAddress.TryParse(input, out _, out var error));
        Assert.False(string.IsNullOrEmpty(error));
    }

    [Fact]
    public void A_trailing_slash_is_added_and_the_port_is_free()
    {
        Assert.True(DriveAddress.TryParse(" https://cloud.example.org:8443/remote.php/dav/files/chris ", out var address, out var error));
        Assert.Null(error);
        Assert.Equal("https://cloud.example.org:8443/remote.php/dav/files/chris/", address.AbsoluteUri);

        Assert.True(DriveAddress.TryParse("https://cloud.example.org", out address, out _));
        Assert.Equal("https://cloud.example.org/", address.AbsoluteUri);
    }

    private static IReadOnlyList<IPNetwork> Networks(params string[] ranges) => [.. ranges.Select(IPNetwork.Parse)];

    [Fact]
    public async Task A_private_address_is_refused_unless_its_network_is_listed()
    {
        Assert.True(PublicAddresses.AddressAllowed(IPAddress.Parse("93.184.216.34"), Networks()));
        Assert.False(PublicAddresses.AddressAllowed(IPAddress.Parse("192.168.1.5"), Networks()));
        Assert.False(PublicAddresses.AddressAllowed(IPAddress.Parse("fd00:1::5"), Networks()));

        var lan = Networks("192.168.1.0/24", "fd00:1::/64", "100.64.0.0/10");
        Assert.True(PublicAddresses.AddressAllowed(IPAddress.Parse("192.168.1.5"), lan));
        Assert.True(PublicAddresses.AddressAllowed(IPAddress.Parse("::ffff:192.168.1.5"), lan));
        Assert.True(PublicAddresses.AddressAllowed(IPAddress.Parse("fd00:1::5"), lan));
        Assert.True(PublicAddresses.AddressAllowed(IPAddress.Parse("100.101.102.103"), lan));
        Assert.False(PublicAddresses.AddressAllowed(IPAddress.Parse("192.168.2.5"), lan));
        Assert.False(PublicAddresses.AddressAllowed(IPAddress.Parse("10.0.0.1"), lan));
        Assert.False(PublicAddresses.AddressAllowed(IPAddress.Parse("fd00:2::5"), lan));

        // Checked at connect time: a name that resolves to a private address is refused before a socket opens (DNS rebinding).
        await Assert.ThrowsAsync<NotPublicAddressException>(() => PublicAddresses.ConnectAsync(
            "nas.example.org", 443, Networks("192.168.1.0/24"), Resolve("10.0.0.7", "192.168.2.1"), PublicAddresses.Drive, Ct).AsTask());
    }

    [Theory]
    [InlineData("127.0.0.1")]
    [InlineData("127.1.2.3")]
    [InlineData("::1")]
    [InlineData("::ffff:127.0.0.1")]
    [InlineData("169.254.169.254")]
    [InlineData("::ffff:169.254.169.254")]
    [InlineData("fe80::1")]
    [InlineData("0.0.0.0")]
    [InlineData("::")]
    [InlineData("224.0.0.1")]
    [InlineData("255.255.255.255")]
    [InlineData("ff02::1")]
    [InlineData("100.100.100.200")]
    [InlineData("fd00:ec2::254")]
    [InlineData("168.63.129.16")]
    [InlineData("::127.0.0.1")]
    [InlineData("64:ff9b::7f00:1")]
    [InlineData("2002:7f00:1::1")]
    public async Task Loopback_and_link_local_are_refused_even_when_listed(string address)
    {
        var everything = Networks("0.0.0.0/0", "::/0", "127.0.0.0/8", "::1/128", "::ffff:127.0.0.0/104", "169.254.0.0/16", "fe80::/10");

        Assert.False(PublicAddresses.AddressAllowed(IPAddress.Parse(address), everything));
        await Assert.ThrowsAsync<NotPublicAddressException>(() => PublicAddresses.ConnectAsync(
            "nas.example.org", 443, everything, Resolve(address), PublicAddresses.Drive, Ct).AsTask());
    }

    private static Func<string, CancellationToken, Task<IPAddress[]>> Resolve(params string[] addresses) =>
        (_, _) => Task.FromResult(addresses.Select(IPAddress.Parse).ToArray());

    private static ServiceProvider Services(string networks = "") =>
        new ServiceCollection().AddLogging()
            .AddSingleton(Options.Create(new KumbuOptions { Drives = new DrivesOptions { PrivateNetworks = networks } }))
            .AddWebDavClient().BuildServiceProvider();

    [Fact]
    public void The_drive_handler_follows_no_redirects_and_takes_no_cookies_or_proxy()
    {
        using var services = Services();
        HttpMessageHandler handler = services.GetRequiredService<IHttpMessageHandlerFactory>().CreateHandler(WebDavServices.HttpClientName);
        while (handler is DelegatingHandler delegating) handler = delegating.InnerHandler!;

        var sockets = Assert.IsType<SocketsHttpHandler>(handler);
        Assert.False(sockets.AllowAutoRedirect);
        Assert.False(sockets.UseProxy);
        Assert.False(sockets.UseCookies);
        Assert.NotNull(sockets.ConnectCallback);
    }

    [Fact]
    public async Task The_drive_client_refuses_loopback_even_when_the_admin_lists_it()
    {
        using var services = Services("192.168.1.0/24");
        var client = services.GetRequiredService<WebDavClient>();

        var refused = await Assert.ThrowsAsync<DriveException>(() =>
            client.ProbeAsync(new Uri("https://localhost:1/dav/"), new DriveCredentials("chris", "app-password"), Ct));
        Assert.Equal(DriveException.PrivateAddress, refused.Code);
        Assert.Contains("the private networks your admin allows", refused.Message);
    }
}
