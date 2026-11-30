// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using Kumbu.Server.Curl;
using Microsoft.Extensions.Logging.Abstractions;

namespace Kumbu.Server.Tests.Curl;

public sealed class CurlKeyTests : IDisposable
{
    private readonly string dir = Directory.CreateTempSubdirectory("kumbu-curl-").FullName;

    public void Dispose() => Directory.Delete(dir, true);

    private string Path(string name) => System.IO.Path.Combine(dir, name);

    private CurlKey Load(CurlOptions o) => new(o, NullLogger<CurlKey>.Instance);

    [Fact]
    public void Key_from_option()
    {
        var raw = RandomNumberGenerator.GetBytes(32);

        var key = Load(new CurlOptions { Enabled = true, Key = Convert.ToBase64String(raw), KeyPath = Path("none.key") });

        Assert.Equal(CurlKey.Derive(raw, "u1"), key.ForUser("u1"));
        Assert.False(File.Exists(Path("none.key")));
    }

    [Fact]
    public void Key_from_file()
    {
        var raw = RandomNumberGenerator.GetBytes(32);
        File.WriteAllText(Path("secret"), Convert.ToBase64String(raw) + "\n");

        var key = Load(new CurlOptions { Enabled = true, KeyFile = Path("secret"), KeyPath = Path("none.key") });

        Assert.Equal(CurlKey.Derive(raw, "u1"), key.ForUser("u1"));
        Assert.False(File.Exists(Path("none.key")));
    }

    [Fact]
    public void Made_once_and_kept()
    {
        var options = new CurlOptions { Enabled = true, KeyPath = Path("sub/curl.key") };

        var first = Load(options).ForUser("u1");
        var second = Load(options).ForUser("u1");

        Assert.Equal(first, second);
        if (!OperatingSystem.IsWindows())
        {
            Assert.Equal(UnixFileMode.UserRead | UnixFileMode.UserWrite, File.GetUnixFileMode(Path("sub/curl.key")));
        }
    }

    [Fact]
    public void Off_it_loads_and_makes_nothing()
    {
        var key = Load(new CurlOptions { KeyPath = Path("curl.key") });

        Assert.False(File.Exists(Path("curl.key")));
        Assert.Throws<InvalidOperationException>(() => key.ForUser("u1"));
    }

    [Fact]
    public void Per_user_keys_differ()
    {
        var key = Load(new CurlOptions { Enabled = true, KeyPath = Path("curl.key") });

        Assert.Equal(32, key.ForUser("u1").Length);
        Assert.NotEqual(key.ForUser("u1"), key.ForUser("u2"));
    }

    [Fact]
    public void Validator_refuses_short_key_and_both_sources()
    {
        static KumbuOptions With(CurlOptions c) => new() { Mongo = new MongoOptions { ConnectionString = "mongodb://localhost" }, Curl = c };
        static IEnumerable<string>? Failures(CurlOptions c) => new KumbuOptionsValidator().Validate(null, With(c)).Failures;

        var good = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
        File.WriteAllText(Path("good"), good);
        File.WriteAllText(Path("short"), Convert.ToBase64String(RandomNumberGenerator.GetBytes(16)));

        Assert.Null(Failures(new CurlOptions { Enabled = true, Key = good }));
        Assert.Null(Failures(new CurlOptions { Enabled = true, KeyFile = Path("good") }));
        Assert.Contains(KumbuOptionsValidator.CurlKeyMessage, Failures(new CurlOptions { Key = Convert.ToBase64String(new byte[16]) })!);
        Assert.Contains(KumbuOptionsValidator.CurlKeyMessage, Failures(new CurlOptions { Key = "not base64!" })!);
        Assert.Contains(KumbuOptionsValidator.CurlKeyMessage, Failures(new CurlOptions { KeyFile = Path("short") })!);
        Assert.Contains(KumbuOptionsValidator.CurlKeyMessage, Failures(new CurlOptions { KeyFile = Path("missing") })!);
        Assert.Contains(KumbuOptionsValidator.CurlKeyBothMessage, Failures(new CurlOptions { Key = good, KeyFile = Path("good") })!);
        Assert.Contains(KumbuOptionsValidator.CurlLimitMessage, Failures(new CurlOptions { PerHour = 0 })!);
        Assert.Contains(KumbuOptionsValidator.CurlLimitMessage, Failures(new CurlOptions { PerUser = 0 })!);
        Assert.Contains(KumbuOptionsValidator.CurlLimitMessage, Failures(new CurlOptions { Server = 0 })!);
    }
}
