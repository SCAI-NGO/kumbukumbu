// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.Json;
using Kumbu.Server.Api;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Kumbu.Server.Tests.Api;

/// <summary>
/// A fault in an <c>/api</c> request (<see cref="ApiErrors.FaultsAsync"/>): a 500 in the API's own shape, with a fault
/// number as its <c>code</c> and in its sentence, which the log line with the exception names too, so a person can
/// report it and the admin find it. Before, it was an empty 500 that the web app showed as "The server can't be reached".
/// </summary>
public sealed class FaultTests
{
    private static (DefaultHttpContext Http, CapturedLog Log) Context(string path)
    {
        var log = new CapturedLog();
        var http = new DefaultHttpContext
        {
            RequestServices = new ServiceCollection().AddLogging(b => b.AddProvider(log)).BuildServiceProvider(),
        };
        http.Request.Method = "POST";
        http.Request.Path = path;
        http.Response.Body = new MemoryStream();
        return (http, log);
    }

    private static string Body(HttpContext http)
    {
        http.Response.Body.Position = 0;
        return new StreamReader(http.Response.Body).ReadToEnd();
    }

    [Fact]
    public async Task A_fault_in_the_api_is_a_500_with_a_fault_number_the_log_names_too()
    {
        var (http, log) = Context("/api/session/confirm");

        await ApiErrors.FaultsAsync(http, _ => throw new InvalidOperationException("secret detail"));

        Assert.Equal(StatusCodes.Status500InternalServerError, http.Response.StatusCode);
        var body = JsonDocument.Parse(Body(http)).RootElement;
        var fault = body.GetProperty("code").GetString()!;
        Assert.Matches("^[0-9a-f]{8}$", fault);
        var error = body.GetProperty("error").GetString()!;
        Assert.Contains($"(fault {fault})", error);
        Assert.DoesNotContain("secret detail", error);
        var line = Assert.Single(log.Lines, l => l.StartsWith("Error", StringComparison.Ordinal));
        Assert.Contains(fault, line);
        Assert.Contains("secret detail", line);
    }

    [Fact]
    public async Task Outside_the_api_a_fault_is_left_to_the_host()
    {
        var (http, _) = Context("/mcp");

        await Assert.ThrowsAsync<InvalidOperationException>(() => ApiErrors.FaultsAsync(http, _ => throw new InvalidOperationException()));
    }

    [Fact]
    public async Task A_request_the_client_gave_up_is_no_fault()
    {
        var (http, log) = Context("/api/session/confirm");
        using var aborted = new CancellationTokenSource();
        aborted.Cancel();
        http.RequestAborted = aborted.Token;

        await Assert.ThrowsAsync<OperationCanceledException>(() => ApiErrors.FaultsAsync(http, _ => throw new OperationCanceledException(aborted.Token)));
        Assert.DoesNotContain(log.Lines, l => l.StartsWith("Error", StringComparison.Ordinal));
    }
}
