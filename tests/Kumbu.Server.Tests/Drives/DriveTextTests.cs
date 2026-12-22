// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using Kumbu.Server.Drives;

namespace Kumbu.Server.Tests.Drives;

/// <summary>A drive's text goes back as it came (writing to drives design §4, "Text").</summary>
public sealed class DriveTextTests
{
    [Theory]
    [InlineData(""), InlineData("a"), InlineData("a\nb\n"), InlineData("a\r\nb\r\n"), InlineData("\uFEFFa\r\nb"), InlineData("\uFEFF"), InlineData("x\u2028y\f\u0085z\n")]
    public void Text_comes_back_byte_for_byte(string file)
    {
        var bytes = new UTF8Encoding(false).GetBytes(file);

        var (text, version) = DriveText.Read(bytes, "e");

        Assert.DoesNotContain('\r', text);
        Assert.DoesNotContain('\uFEFF', text);
        Assert.Equal(bytes, DriveText.Bytes(text, version));
    }

    [Fact]
    public void A_change_is_written_as_the_file_was()
    {
        var (text, version) = DriveText.Read("\uFEFFa\r\nb\r\n"u8, "e");

        Assert.Equal("\uFEFFa\r\nnew\r\nb\r\n"u8.ToArray(), DriveText.Bytes(text.Replace("a\n", "a\nnew\n"), version));
        Assert.Equal("\uFEFFa\r\nb\r\n"u8.ToArray(), DriveText.Bytes("a\r\nb\n", version));
    }

    [Theory]
    [InlineData("a\r\nb\n"), InlineData("a\rb"), InlineData("a\nb\r\nc")]
    public void Mixed_line_ends_are_read_only(string file) =>
        Assert.Equal(DriveException.NotWritable, Assert.Throws<DriveException>(() => DriveText.Read(Encoding.UTF8.GetBytes(file), "e")).Code);

    [Fact]
    public void What_is_no_utf8_is_read_only()
    {
        Assert.Equal(DriveException.NotWritable, Assert.Throws<DriveException>(() => DriveText.Read(Encoding.Latin1.GetBytes("Grüße"), "e")).Code);
        Assert.Equal(DriveException.NotWritable, Assert.Throws<DriveException>(() => DriveText.Read([.. Encoding.Unicode.Preamble, .. Encoding.Unicode.GetBytes("a")], "e")).Code);
        Assert.Equal(DriveException.NotWritable, Assert.Throws<DriveException>(() => DriveText.Read(new byte[1_048_577], "e")).Code);
    }
}
