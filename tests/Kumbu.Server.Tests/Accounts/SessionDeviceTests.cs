// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Server.Accounts;

namespace Kumbu.Server.Tests.Accounts;

/// <summary>The name a session goes by in Settings › Account › Sign-in: browser and system, as the web app names a
/// device's offline copy (<c>web/src/offline/deviceLabel.ts</c>).</summary>
public sealed class SessionDeviceTests
{
    [Theory]
    [InlineData("Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0", "Firefox on Linux")]
    [InlineData("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0", "Edge on Windows")]
    [InlineData("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15", "Safari on macOS")]
    [InlineData("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1", "Safari on iOS")]
    [InlineData("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36", "Chrome on Android")]
    [InlineData("Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 OPR/115.0.0.0", "Opera on ChromeOS")]
    [InlineData("curl/8.5.0", "A browser")]
    public void A_user_agent_is_named_by_browser_and_system(string userAgent, string device) => Assert.Equal(device, Sessions.DeviceOf(userAgent));

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public void No_user_agent_names_no_device(string? userAgent) => Assert.Null(Sessions.DeviceOf(userAgent));
}
