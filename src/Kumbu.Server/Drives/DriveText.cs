// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using System.Text;
using Kumbu.Core.Notes;

namespace Kumbu.Server.Drives;

/// <summary>The version of a text file a change is made from: its ETag, the hash of its bytes, and how it was written, so that
/// a change writes it back the same way. It says nothing of the text itself.</summary>
public sealed record DriveTextVersion(string ETag, byte[] Sha256, bool Bom, bool CrLf);

/// <summary>
/// A drive's text file as Kumbu² may change it (writing to drives design §4): UTF-8 of at most a note's size, its byte order
/// mark and line ends kept. Whatever wouldn't come back byte for byte (another encoding, mixed line ends) is refused, since
/// a change would then alter lines nobody touched.
/// </summary>
public static class DriveText
{
    private static readonly UTF8Encoding Strict = new(encoderShouldEmitUTF8Identifier: false, throwOnInvalidBytes: true);

    /// <summary>Markdown and Python are changed, nothing else (Chris).</summary>
    public static bool IsEditable(string path) =>
        path.EndsWith(".md", StringComparison.OrdinalIgnoreCase) || path.EndsWith(".py", StringComparison.OrdinalIgnoreCase);

    public static (string Text, DriveTextVersion Version) Read(ReadOnlySpan<byte> bytes, string etag)
    {
        if (bytes.Length > NoteWriter.MaxBytes) throw new DriveException(DriveException.NotWritable, "This file is larger than Kumbu² edits, so it stays read-only here.");
        var bom = bytes.StartsWith(Encoding.UTF8.Preamble);
        string text;
        try
        {
            text = Strict.GetString(bom ? bytes[Encoding.UTF8.Preamble.Length..] : bytes);
        }
        catch (DecoderFallbackException)
        {
            throw new DriveException(DriveException.NotWritable, "This file isn't UTF-8 text, so Kumbu² leaves it read-only.");
        }

        var crlf = text.Contains("\r\n", StringComparison.Ordinal);
        var version = new DriveTextVersion(etag, SHA256.HashData(bytes), bom, crlf);
        var lf = text.Replace("\r\n", "\n", StringComparison.Ordinal);
        if (lf.Contains('\r') || !Bytes(lf, version).AsSpan().SequenceEqual(bytes))
        {
            throw new DriveException(DriveException.NotWritable, "This file mixes different line ends, so Kumbu² leaves it read-only: a change would alter every line.");
        }

        return (lf, version);
    }

    /// <summary><paramref name="text"/> written as <paramref name="based"/> was.</summary>
    public static byte[] Bytes(string text, DriveTextVersion based)
    {
        // Not ReplaceLineEndings, which takes form feeds and U+2028 for line ends as well. A lone CR, written as it is, would
        // leave a file of mixed line ends, which nobody could change here again.
        text = text.Replace("\r\n", "\n", StringComparison.Ordinal).Replace('\r', '\n');
        if (based.CrLf) text = text.Replace("\n", "\r\n", StringComparison.Ordinal);
        byte[] bytes;
        try
        {
            bytes = Strict.GetBytes(text);
        }
        catch (EncoderFallbackException)
        {
            throw new DriveException(DriveException.BadContent, "This text holds characters that can't be written as UTF-8.");
        }

        return based.Bom ? [.. Encoding.UTF8.Preamble, .. bytes] : bytes;
    }
}
