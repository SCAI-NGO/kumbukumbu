// SPDX-License-Identifier: AGPL-3.0-or-later
namespace Kumbu.Server.Drives;

/// <summary>A drive's server gave no usable answer. <see cref="Code"/> says why, for the app and the agents; the message is
/// the sentence a person reads (the WebDAV drives design §3.2), and holds no credential and nothing of a file.</summary>
public sealed class DriveException(string code, string message)
    : Kumbu.Core.Notes.LiveReadException(message, wholeDrive: code is not (Gone or TooLarge), why: code == Unauthorised ? "the server refused the password" : null)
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

    public string Code { get; } = code;
}
