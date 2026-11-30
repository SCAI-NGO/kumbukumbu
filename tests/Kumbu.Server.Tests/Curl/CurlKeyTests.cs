// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using Kumbu.Server.Curl;
using Microsoft.Extensions.Logging;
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
    public void Empty_settings_count_as_unset()
    {
        // Compose passes KUMBU_CURL_KEY and KUMBU_CURL_KEY_FILE as empty strings when .env leaves them out.
        var raw = RandomNumberGenerator.GetBytes(32);
        File.WriteAllText(Path("secret"), Convert.ToBase64String(raw));
        static IEnumerable<string>? Failures(CurlOptions c) =>
            new KumbuOptionsValidator().Validate(null, new KumbuOptions { Mongo = new MongoOptions { ConnectionString = "mongodb://localhost" }, Curl = c }).Failures;

        var neither = new CurlOptions { Enabled = true, Key = "", KeyFile = "", KeyPath = Path("curl.key") };
        var fileOnly = new CurlOptions { Enabled = true, Key = "", KeyFile = Path("secret"), KeyPath = Path("none.key") };
        var keyOnly = new CurlOptions { Enabled = true, Key = Convert.ToBase64String(raw), KeyFile = "", KeyPath = Path("none.key") };

        Assert.Null(Failures(neither));
        Assert.Null(Failures(fileOnly));
        Assert.Null(Failures(keyOnly));
        Assert.Equal(32, Load(neither).ForUser("u1").Length);
        Assert.True(File.Exists(Path("curl.key")));
        Assert.Equal(CurlKey.Derive(raw, "u1"), Load(fileOnly).ForUser("u1"));
        Assert.Equal(CurlKey.Derive(raw, "u1"), Load(keyOnly).ForUser("u1"));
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
    public void A_made_key_file_that_does_not_parse_fails_naming_the_path_only()
    {
        File.WriteAllText(Path("curl.key"), "SECRET-NOT-BASE64!");

        var e = Assert.Throws<InvalidOperationException>(() => Load(new CurlOptions { Enabled = true, KeyPath = Path("curl.key") }));

        Assert.Contains(Path("curl.key"), e.Message);
        Assert.DoesNotContain("SECRET", e.Message + e);
        Assert.Empty(Directory.GetFiles(dir, ".curl-*"));
    }

    [Fact]
    public void The_key_never_appears_in_the_log_or_in_messages()
    {
        var log = new CapturedLog();
        var logger = new LoggerFactory([log]).CreateLogger<CurlKey>();
        var raw = RandomNumberGenerator.GetBytes(32);
        var b64 = Convert.ToBase64String(raw);
        File.WriteAllText(Path("secret"), b64);
        var made = Path("made.key");

        _ = new CurlKey(new CurlOptions { Enabled = true, Key = b64 }, logger);
        _ = new CurlKey(new CurlOptions { Enabled = true, KeyFile = Path("secret") }, logger);
        _ = new CurlKey(new CurlOptions { Enabled = true, KeyPath = made }, logger);
        var madeB64 = File.ReadAllText(made);
        var messages = new KumbuOptionsValidator().Validate(null, new KumbuOptions
        {
            Mongo = new MongoOptions { ConnectionString = "mongodb://localhost" },
            Curl = new CurlOptions { Key = b64 + "x", KeyFile = Path("secret") },
        }).Failures!.Concat(new KumbuOptionsValidator().Validate(null, new KumbuOptions
        {
            Mongo = new MongoOptions { ConnectionString = "mongodb://localhost" },
            Curl = new CurlOptions { Key = b64 + "x" },
        }).Failures!).ToList();

        Assert.NotEmpty(log.Lines);
        Assert.NotEmpty(messages);
        foreach (var secret in new[] { b64, madeB64, Convert.ToHexStringLower(raw) })
        {
            Assert.DoesNotContain(log.Lines, l => l.Contains(secret, StringComparison.Ordinal));
            Assert.DoesNotContain(messages, m => m.Contains(secret, StringComparison.Ordinal));
        }
    }

    [Fact]
    public void Validator_wants_an_absolute_key_path_when_on()
    {
        var o = new KumbuOptions { Mongo = new MongoOptions { ConnectionString = "mongodb://localhost" }, Curl = new CurlOptions { Enabled = true, KeyPath = "curl.key" } };

        Assert.Contains(KumbuOptionsValidator.CurlKeyPathMessage, new KumbuOptionsValidator().Validate(null, o).Failures!);
        o.Curl.Enabled = false;
        Assert.True(new KumbuOptionsValidator().Validate(null, o).Succeeded);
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
