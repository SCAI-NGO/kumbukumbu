// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Runtime.InteropServices;

namespace Kumbu.Server;

/// <summary>
/// Makes the server's process not dumpable on Linux, so that another process of the same user, such as code that
/// escaped an import filter's Deno, can't read its environment (`/proc/&lt;pid&gt;/environ`) or memory
/// (`/proc/&lt;pid&gt;/mem`) and can't attach to it (ADR 0160).
/// </summary>
internal static class ProcessHardening
{
    private const int PrSetDumpable = 4;
    private const int PrGetDumpable = 3;

    public static void MakeNotDumpable()
    {
        if (!OperatingSystem.IsLinux())
            return;
        if (Prctl(PrSetDumpable, 0, 0, 0, 0) != 0)
            throw new InvalidOperationException($"prctl(PR_SET_DUMPABLE) failed: errno {Marshal.GetLastPInvokeError()}.");
    }

    public static bool IsDumpable() => !OperatingSystem.IsLinux() || Prctl(PrGetDumpable, 0, 0, 0, 0) != 0;

    [DllImport("libc", EntryPoint = "prctl", SetLastError = true)]
    private static extern int Prctl(int option, ulong arg2, ulong arg3, ulong arg4, ulong arg5);
}
