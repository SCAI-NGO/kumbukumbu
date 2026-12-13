// SPDX-License-Identifier: AGPL-3.0-or-later
namespace Kumbu.Core.Notes;

/// <summary>A file read live from elsewhere, a drive's server (the WebDAV drives design §6), couldn't be read right now;
/// the message is the sentence a person reads. What lists such files from the index (search, backlinks) keeps them,
/// without their text.</summary>
public class LiveReadException(string message) : Exception(message);
