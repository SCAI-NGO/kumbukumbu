// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Diagnostics;

namespace Kumbu.Server.Tests;

/// <summary>The server's process is not dumpable (S10-07, ADR 0160): a child of the same user, such as code that
/// escaped an import filter's Deno, can't read its environment or memory.</summary>
public sealed class ProcessHardeningTests(KumbuAppFactory app) : IClassFixture<KumbuAppFactory>
{
    [Fact]
    public async Task A_child_of_the_same_user_cant_read_the_started_servers_environment()
    {
        Assert.SkipUnless(OperatingSystem.IsLinux(), "Linux only");
        using var client = app.CreateClient();

        Assert.False(ProcessHardening.IsDumpable());

        // root reads any process's environment (CAP_SYS_PTRACE), dumpable or not; CI runs the tests as a plain user.
        Assert.SkipWhen(Environment.UserName == "root", "running as root");
        using var child = Process.Start(new ProcessStartInfo("head", ["-c", "1", $"/proc/{Environment.ProcessId}/environ"])
        {
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        })!;
        await child.WaitForExitAsync(TestContext.Current.CancellationToken);
        Assert.NotEqual(0, child.ExitCode);
        Assert.Contains("Permission denied", await child.StandardError.ReadToEndAsync(TestContext.Current.CancellationToken));
    }
}
