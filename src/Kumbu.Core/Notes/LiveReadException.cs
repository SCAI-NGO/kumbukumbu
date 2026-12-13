// SPDX-License-Identifier: AGPL-3.0-or-later
namespace Kumbu.Core.Notes;

/// <summary>A file read live from elsewhere, a drive's server (the WebDAV drives design §6), couldn't be read right now;
/// the message is the sentence a person reads. What lists such files from the index (search, backlinks) keeps them,
/// without their text. <paramref name="wholeDrive"/>: the server failed, not the file (unreachable, too slow, the
/// password refused), so every other read of the drive would fail alike.</summary>
public class LiveReadException(string message, bool wholeDrive = true) : Exception(message)
{
    public bool WholeDrive { get; } = wholeDrive;
}
