// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Net.Sockets;

namespace Kumbu.Server.Net;

/// <summary>A connection attempt found no acceptable address for the host.</summary>
internal sealed class NotPublicAddressException : IOException
{
    public NotPublicAddressException() : base("The host resolves to no public address.")
    {
    }
}

/// <summary>The checks for every client that fetches from an address a stranger may choose (OAuth client metadata,
/// marketplaces on GitHub): only unicast addresses on the public internet, resolved and checked by the connection itself.</summary>
internal static class PublicAddresses
{
    /// <summary>How many acceptable addresses are tried, and how long each may take to answer.</summary>
    internal sealed record ConnectLimits(int MaxAddresses, TimeSpan PerAddress);

    /// <summary>Every address, each as long as the request lets it (OAuth client metadata, GitHub).</summary>
    internal static readonly ConnectLimits Unbounded = new(int.MaxValue, Timeout.InfiniteTimeSpan);

    /// <summary>curl's: a name an agent chose may resolve to many addresses that never answer.</summary>
    internal static readonly ConnectLimits Curl = new(4, TimeSpan.FromSeconds(5));

    /// <summary>A drive's: its address is a person's choice, so as curl's.</summary>
    internal static readonly ConnectLimits Drive = Curl;

    // Cloud metadata services outside the link-local range: AWS's over IPv6, Alibaba Cloud's in the carrier-grade NAT range,
    // Azure's platform address (which IsPublicAddress refuses too, being in a public range).
    private static readonly IPAddress[] Metadata = [IPAddress.Parse("fd00:ec2::254"), IPAddress.Parse("100.100.100.200"), IPAddress.Parse("168.63.129.16")];

    /// <summary>A link-local address (169.254.0.0/16, fe80::/10) or a cloud metadata service, also as the IPv4 address inside an
    /// IPv6 one (IPv4-mapped or -compatible, NAT64, SIIT, 6to4): what even an admin's own endpoint never is (the providers
    /// admin design §12).</summary>
    internal static bool IsLinkLocalOrMetadata(IPAddress address)
    {
        if (Metadata.Contains(address) || address.IsIPv6LinkLocal) return true;
        var b = address.GetAddressBytes();
        if (address.AddressFamily == AddressFamily.InterNetworkV6)
        {
            if (b[..12].All(x => x == 0) || address.IsIPv4MappedToIPv6
                || (b[0] == 0 && b[1] == 0x64 && b[2] == 0xff && b[3] == 0x9b && b[4..12].All(x => x == 0))
                || (b[..8].All(x => x == 0) && b[8] == 0xff && b[9] == 0xff && b[10] == 0 && b[11] == 0))
            {
                b = b[12..];
            }
            else if (b[0] == 0x20 && b[1] == 0x02)
            {
                b = b[2..6];
            }
            else
            {
                return false;
            }
        }

        return (b[0] == 169 && b[1] == 254) || Metadata.Contains(new IPAddress(b));
    }

    internal static bool AddressAllowed(IPAddress address, bool allowLoopback) =>
        IsPublicAddress(address) || (allowLoopback && IPAddress.IsLoopback(address));

    /// <summary>A drive's (ADR 0202): a public address, or one in a private network the admin listed. However wide the list,
    /// it never opens loopback, link-local, unspecified, multicast or broadcast addresses, nor the cloud metadata services;
    /// of IPv6 only unique local addresses (fc00::/7), as the other forms are loopback, link-local or carry an IPv4 address
    /// that would be judged instead. An IPv4-mapped address is judged as the IPv4 address it is.</summary>
    internal static bool AddressAllowed(IPAddress address, IReadOnlyList<IPNetwork> privateNetworks)
    {
        if (address.IsIPv4MappedToIPv6) address = address.MapToIPv4();
        if (IsPublicAddress(address)) return true;
        if (Metadata.Contains(address)) return false;

        var b = address.GetAddressBytes();
        var listable = address.AddressFamily == AddressFamily.InterNetwork
            ? !(b[0] == 0 || b[0] == 127 || (b[0] == 169 && b[1] == 254) || b[0] >= 224)
            : (b[0] & 0xfe) == 0xfc;
        return listable && privateNetworks.Any(n => n.Contains(address));
    }

    /// <summary>Resolves the host itself and connects to the acceptable addresses in the order they came, the first that
    /// answers, so the address that was checked is the one that is used. None acceptable: <see cref="NotPublicAddressException"/>;
    /// none answers: the last address's failure.</summary>
    internal static ValueTask<Stream> ConnectAsync(SocketsHttpConnectionContext context, bool allowLoopback, CancellationToken ct) =>
        ConnectAsync(context.DnsEndPoint.Host, context.DnsEndPoint.Port, allowLoopback, Dns.GetHostAddressesAsync, Unbounded, ct);

    /// <summary>As above, resolving with <paramref name="resolve"/> (DNS, or a test's names) and trying at most
    /// <paramref name="limits"/>' addresses, each for at most its time.</summary>
    internal static ValueTask<Stream> ConnectAsync(
        string host, int port, bool allowLoopback, Func<string, CancellationToken, Task<IPAddress[]>> resolve, ConnectLimits limits, CancellationToken ct) =>
        ConnectAsync(host, port, a => AddressAllowed(a, allowLoopback), resolve, limits, ct);

    /// <summary>As above, for a drive: the acceptable addresses are those of <see cref="AddressAllowed(IPAddress, IReadOnlyList{IPNetwork})"/>.</summary>
    internal static ValueTask<Stream> ConnectAsync(
        string host, int port, IReadOnlyList<IPNetwork> privateNetworks, Func<string, CancellationToken, Task<IPAddress[]>> resolve, ConnectLimits limits, CancellationToken ct) =>
        ConnectAsync(host, port, a => AddressAllowed(a, privateNetworks), resolve, limits, ct);

    private static async ValueTask<Stream> ConnectAsync(
        string host, int port, Func<IPAddress, bool> allowed, Func<string, CancellationToken, Task<IPAddress[]>> resolve, ConnectLimits limits, CancellationToken ct)
    {
        var addresses = (await resolve(host.Trim('[', ']'), ct)).Where(allowed).Take(limits.MaxAddresses).ToList();
        if (addresses.Count == 0) throw new NotPublicAddressException();
        for (var i = 0; ; i++)
        {
            var last = i == addresses.Count - 1;
            var socket = new Socket(addresses[i].AddressFamily, SocketType.Stream, ProtocolType.Tcp) { NoDelay = true };
            using var wait = CancellationTokenSource.CreateLinkedTokenSource(ct);
            wait.CancelAfter(limits.PerAddress);
            try
            {
                await socket.ConnectAsync(new IPEndPoint(addresses[i], port), wait.Token);
                return new NetworkStream(socket, ownsSocket: true);
            }
            catch (SocketException) when (!last)
            {
                socket.Dispose();
            }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested)
            {
                socket.Dispose();
                if (last) throw new TimeoutException("No address of the host answered in time.");
            }
            catch
            {
                socket.Dispose();
                throw;
            }
        }
    }

    /// <summary>False for every address that is not a unicast address on the public internet.</summary>
    internal static bool IsPublicAddress(IPAddress address)
    {
        if (address.AddressFamily == AddressFamily.InterNetwork) return IsPublicV4(address.GetAddressBytes());
        if (address.AddressFamily != AddressFamily.InterNetworkV6) return false;

        var b = address.GetAddressBytes();
        // IPv4-mapped (::ffff:a.b.c.d), IPv4-compatible (::a.b.c.d) and NAT64 (64:ff9b::a.b.c.d) forms are judged by the IPv4 address inside.
        if (address.IsIPv4MappedToIPv6) return IsPublicV4(b[12..]);
        if (b[..12].All(x => x == 0)) return b[12..].Any(x => x != 0) && !(b[12] == 0 && b[13] == 0 && b[14] == 0 && b[15] <= 1) && IsPublicV4(b[12..]);
        if (b[0] == 0 && b[1] == 0x64 && b[2] == 0xff && b[3] == 0x9b && b[4..12].All(x => x == 0)) return IsPublicV4(b[12..]);
        // SIIT (::ffff:0:a.b.c.d) and 6to4 (2002:a.b.c.d::) carry an IPv4 address too.
        if (b[..8].All(x => x == 0) && b[8] == 0xff && b[9] == 0xff && b[10] == 0 && b[11] == 0) return IsPublicV4(b[12..]);
        if (b[0] == 0x20 && b[1] == 0x02) return IsPublicV4(b[2..6]);
        // Teredo (2001::/32) tunnels through arbitrary relays and local-use NAT64 (64:ff9b:1::/48) is for the local network: refused outright.
        if (b[0] == 0x20 && b[1] == 0x01 && b[2] == 0 && b[3] == 0) return false;
        if (b[0] == 0 && b[1] == 0x64 && b[2] == 0xff && b[3] == 0x9b && b[4] == 0 && b[5] == 1) return false;

        if (address.IsIPv6Multicast || address.IsIPv6LinkLocal || address.IsIPv6SiteLocal) return false;
        if ((b[0] & 0xfe) == 0xfc) return false; // fc00::/7 unique local
        if (b[0] == 0x20 && b[1] == 0x01 && b[2] == 0x0d && b[3] == 0xb8) return false; // 2001:db8::/32 documentation
        return true;
    }

    private static bool IsPublicV4(ReadOnlySpan<byte> b) => !(
        b[0] == 0                                         // 0.0.0.0/8
        || b[0] == 10                                     // 10/8
        || (b[0] == 100 && (b[1] & 0xc0) == 64)           // 100.64/10 carrier-grade NAT
        || b[0] == 127                                    // loopback
        || (b[0] == 169 && b[1] == 254)                   // link-local
        || (b[0] == 172 && (b[1] & 0xf0) == 16)           // 172.16/12
        || (b[0] == 192 && b[1] == 0 && b[2] is 0 or 2)   // 192.0.0/24, 192.0.2/24
        || (b[0] == 192 && b[1] == 168)                   // 192.168/16
        || (b[0] == 198 && (b[1] & 0xfe) == 18)           // 198.18/15 benchmarking
        || (b[0] == 198 && b[1] == 51 && b[2] == 100)     // 198.51.100/24
        || (b[0] == 203 && b[1] == 0 && b[2] == 113)      // 203.0.113/24
        || (b[0] == 168 && b[1] == 63 && b[2] == 129 && b[3] == 16) // Azure's platform address, reachable only from its VMs
        || b[0] >= 224);                                  // multicast, reserved, broadcast
}
