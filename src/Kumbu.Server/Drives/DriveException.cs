// SPDX-License-Identifier: AGPL-3.0-or-later
namespace Kumbu.Server.Drives;

/// <summary>A drive's server gave no usable answer. <see cref="Code"/> says why, for the app and the agents; the message is
/// the sentence a person reads (the WebDAV drives design §3.2), and holds no credential and nothing of a file.</summary>
public sealed class DriveException(string code, string message)
    : Kumbu.Core.Notes.LiveReadException(message, wholeDrive: code is not (Gone or TooLarge) && !IsWrites(code), why: WhyOf(code))
{
    public const string Unreachable = "unreachable";
    public const string Timeout = "timeout";
    public const string Unauthorised = "unauthorised";
    public const string NotWebDav = "not-webdav";
    public const string Redirect = "redirect";
    public const string PrivateAddress = "private-address";
    public const string Certificate = "certificate";
    public const string TooLarge = "too-large";
    public const string Gone = "gone";
    public const string ForeignOrigin = "foreign-origin";
    public const string NotNextcloud = "not-nextcloud";

    /// <summary>The file isn't the one a write was meant for any more.</summary>
    public const string Changed = "changed";

    /// <summary>The server doesn't tell enough of this file to change it safely: no strong ETag, or no size.</summary>
    public const string NotWritable = "not-writable";

    /// <summary>A new file's name is taken; or can't be one; or its folder is gone or not picked.</summary>
    public const string Exists = "exists", BadName = "bad-name", NoFolder = "no-folder";

    public const string BadContent = "bad-content";

    /// <summary>The server refused a write: someone has the file open, it isn't hers to change, the server is full.</summary>
    public const string Locked = "locked", Forbidden = "forbidden", ServerFull = "server-full";

    /// <summary>Writing is off (the admin's switch, the drive's), or the server failed the check of its conditions.</summary>
    public const string WritingOff = "writing-off", CheckFailed = "check-failed";

    /// <summary>The server answered a write with something else, or not at all, and the file is as it was so far.</summary>
    public const string NotWritten = "not-written";

    /// <summary>A write was sent, and nothing tells whether it was made.</summary>
    public const string Unknown = "unknown";

    /// <summary>A copy of the file couldn't be kept, so it was left alone.</summary>
    public const string NotKept = "not-kept";

    private static bool IsWrites(string code) => code is Changed or NotWritable or Exists or BadName or NoFolder or BadContent or Locked or Forbidden or ServerFull
        or WritingOff or CheckFailed or NotWritten or Unknown or NotKept;

    public string Code { get; } = code;

    /// <summary>A file too large or gone fails alone, and says so; the rest are the drive's failures, "can't be reached".</summary>
    private static string? WhyOf(string code) => code switch
    {
        Unauthorised => "the server refused the password",
        TooLarge => "the file is too large to read here",
        Gone => "the file is no longer on the server",
        _ => null,
    };
}
