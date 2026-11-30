// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using Kumbu.Server.Api;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Kumbu.Server.Tests.Api;

/// <summary>The Python Worker's policy and switch (Python preview design §6.3, §7.1): its script and the Pyodide files
/// may compile WebAssembly and connect nowhere; every other asset keeps the app's policy.</summary>
[Collection("app")]
public sealed class PythonPolicyTests : IDisposable
{
    private readonly string _webRoot = Directory.CreateTempSubdirectory("kumbu-wwwroot-").FullName;
    private readonly WebApplicationFactory<Program> _web;
    private readonly KumbuAppFactory _app;

    public PythonPolicyTests(KumbuAppFactory app)
    {
        _app = app;
        File.WriteAllText(Path.Combine(_webRoot, "index.html"), "<!doctype html><title>Kumbu test shell</title>");
        var assets = Directory.CreateDirectory(Path.Combine(_webRoot, "assets")).FullName;
        File.WriteAllText(Path.Combine(assets, "index-abc.js"), "console.log(1);");
        File.WriteAllText(Path.Combine(assets, "pythonWorker-abc.js"), "self.onmessage = () => {};");
        Directory.CreateDirectory(Path.Combine(assets, "pythonWorker-a"));
        File.WriteAllText(Path.Combine(assets, "pythonWorker-a", "b.js"), "1;");
        var pyodide = Directory.CreateDirectory(Path.Combine(assets, "pyodide-314.0.8")).FullName;
        File.WriteAllBytes(Path.Combine(pyodide, "pyodide.asm.wasm"), [0, 0x61, 0x73, 0x6d]);
        foreach (var name in PyodideKinds)
            File.WriteAllBytes(Path.Combine(pyodide, name), [1]);
        Directory.CreateDirectory(Path.Combine(assets, "x", "pyodide-1"));
        File.WriteAllText(Path.Combine(assets, "x", "pyodide-1", "a.js"), "1;");
        _web = app.WithWebHostBuilder(b => b.UseWebRoot(_webRoot));
    }

    public void Dispose()
    {
        _web.Dispose();
        Directory.Delete(_webRoot, recursive: true);
    }

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Python_worker_script_gets_its_policy()
    {
        using var response = await _web.CreateClient().GetAsync("/assets/pythonWorker-abc.js", Ct);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(Security.PythonWorkerPolicy, Assert.Single(response.Headers.GetValues("Content-Security-Policy")));
        Assert.Contains("'wasm-unsafe-eval'", Security.PythonWorkerPolicy, StringComparison.Ordinal);
        Assert.Contains("worker-src 'none'", Security.PythonWorkerPolicy, StringComparison.Ordinal);
        Assert.DoesNotContain("'unsafe-eval'", Security.PythonWorkerPolicy, StringComparison.Ordinal);
        Assert.DoesNotContain("connect-src", Security.PythonWorkerPolicy, StringComparison.Ordinal);
    }

    // Audit 0.8.0 L8-07: the Python Worker's policy allows the origin's scripts, so a module import() from it would be a
    // GET with the session's cookie; no page of the app loads a script or a worker from these paths.
    [Theory]
    [InlineData("/api/version", "script")]
    [InlineData("/api/search?q=x", "worker")]
    [InlineData("/mcp", "script")]
    [InlineData("/dav/Work/a.md", "sharedworker")]
    [InlineData("/API/version", "serviceworker")]
    public async Task A_script_or_worker_load_of_the_api_is_refused(string path, string destination)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, path);
        request.Headers.Add("Sec-Fetch-Dest", destination);

        using var response = await _web.CreateClient().SendAsync(request, Ct);

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Theory]
    [InlineData("/api/version", "empty")]
    [InlineData("/api/version", null)]
    [InlineData("/assets/index-abc.js", "script")]
    public async Task Other_loads_go_on(string path, string? destination)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, path);
        if (destination is not null) request.Headers.Add("Sec-Fetch-Dest", destination);

        using var response = await _web.CreateClient().SendAsync(request, Ct);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    // One file of every kind the build puts into the Pyodide folder (web/scripts/pyodide.mjs).
    public static readonly string[] PyodideKinds =
        ["pyodide.mjs", "pyodide-lock.json", "python_stdlib.zip", "numpy-2.2.5-cp314-cp314-pyodide_2025_0_wasm32.whl"];

    [Theory]
    [MemberData(nameof(PyodideKindsData))]
    public async Task Every_kind_of_Pyodide_file_is_served(string name)
    {
        using var response = await _web.CreateClient().GetAsync($"/assets/pyodide-314.0.8/{name}", Ct);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(Security.PythonWorkerPolicy, Assert.Single(response.Headers.GetValues("Content-Security-Policy")));
    }

    public static TheoryData<string> PyodideKindsData() => new(PyodideKinds);

    [Fact]
    public async Task Pyodide_files_get_it()
    {
        using var response = await _web.CreateClient().GetAsync("/assets/pyodide-314.0.8/pyodide.asm.wasm", Ct);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("application/wasm", response.Content.Headers.ContentType!.MediaType);
        Assert.Equal(Security.PythonWorkerPolicy, Assert.Single(response.Headers.GetValues("Content-Security-Policy")));
    }

    [Theory]
    [InlineData("/assets/index-abc.js")]
    [InlineData("/assets/pythonWorker-a/b.js")]
    [InlineData("/assets/x/pyodide-1/a.js")]
    public async Task Other_assets_keep_the_app_policy(string path)
    {
        using var response = await _web.CreateClient().GetAsync(path, Ct);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(Security.ContentSecurityPolicy, Assert.Single(response.Headers.GetValues("Content-Security-Policy")));
    }

    [Theory]
    [InlineData("/assets/pyodide-314.0.8/pyodide.asm.wasm")]
    [InlineData("/assets//pyodide-314.0.8/pyodide.asm.wasm")]
    public async Task Switched_off_hides_pyodide(string path)
    {
        await using var off = _web.WithWebHostBuilder(b => b.UseSetting("Kumbu:Python:Enabled", "false"));

        using var response = await off.CreateClient().GetAsync(path, Ct);

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        using var app = await off.CreateClient().GetAsync("/assets/index-abc.js", Ct);
        Assert.Equal(HttpStatusCode.OK, app.StatusCode);
    }

    // The app shell's service worker keeps the Worker's script with the rest of /assets (web/sw/shell.ts), and one file
    // that doesn't answer fails its install: switched off, the script is still served, inert without Pyodide.
    [Fact]
    public async Task Switched_off_still_serves_the_worker_script()
    {
        await using var off = _web.WithWebHostBuilder(b => b.UseSetting("Kumbu:Python:Enabled", "false"));

        using var response = await off.CreateClient().GetAsync("/assets/pythonWorker-abc.js", Ct);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(Security.PythonWorkerPolicy, Assert.Single(response.Headers.GetValues("Content-Security-Policy")));
    }

    [Fact]
    public async Task Session_says_whether_python_is_on()
    {
        var user = await RestClient.NewAsync(_app.PublicApi, vault: "Work");
        await using var off = _app.PublicApi.WithWebHostBuilder(b => b.UseSetting("Kumbu:Python:Enabled", "false"));

        using var on = await user.GetAsync("/api/session");
        using var disabled = await user.On(off).GetAsync("/api/session");

        Assert.True((await RestClient.JsonAsync(on))["pythonEnabled"]!.GetValue<bool>());
        Assert.False((await RestClient.JsonAsync(disabled))["pythonEnabled"]!.GetValue<bool>());
    }
}
