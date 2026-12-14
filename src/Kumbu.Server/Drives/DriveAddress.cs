// SPDX-License-Identifier: AGPL-3.0-or-later
namespace Kumbu.Server.Drives;

/// <summary>A drive's address as a person types it (the WebDAV drives design §3.2): a WebDAV collection over https, without
/// user info, query or fragment, its path ending in <c>/</c>. Which addresses it may reach is the connection's check
/// (<see cref="Net.PublicAddresses"/>), not this one's.</summary>
public static class DriveAddress
{
    private const int MaxLength = 2048;

    public static bool TryParse(string input, out Uri address, out string? error)
    {
        address = null!;
        input = input.Trim();
        if (input.Length > MaxLength || !Uri.TryCreate(input, UriKind.Absolute, out var uri) || uri.Host.Length == 0)
        {
            error = "Enter the drive's address, starting with https://.";
            return false;
        }
        error = uri.Scheme != Uri.UriSchemeHttps
            ? "Drives connect over HTTPS only: use the address that starts with https://."
            : uri.UserInfo.Length > 0
                ? "Leave the username out of the address: it has a field of its own."
                : uri.Query.Length > 0 || uri.Fragment.Length > 0 || input.Contains('?') || input.Contains('#')
                    ? "The address can't have a query (?) or a fragment (#)."
                    : null;
        if (error is not null) return false;

        var path = uri.GetLeftPart(UriPartial.Path);
        address = new Uri(path.EndsWith('/') ? path : path + "/");
        return true;
    }
}
