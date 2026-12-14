// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using System.Text.RegularExpressions;
using AngleSharp.Html.Parser;
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Server.Attachments;

namespace Kumbu.Server.Wikipedia;

/// <summary>
/// The side of an article's pictures that asks nothing and writes nothing (external note images design §3, §5): which of
/// its Commons files it stores, what a thumbnail must be to be stored, the name it is stored under, and the author its
/// attribution line names.
/// </summary>
public static partial class ArticleImages
{
    public const string UnknownAuthor = "Unknown author";

    /// <summary>The longest author an attribution line names, in characters.</summary>
    public const int MaxAuthor = 200;

    /// <summary>The most files Commons is asked about for one article: three requests of <see cref="WikipediaClient.BatchSize"/>.</summary>
    public const int MaxAsked = 3 * WikipediaClient.BatchSize;

    /// <summary>The files Commons is asked about, at most <see cref="MaxAsked"/>: the main language's in reading order, then
    /// each further language's not listed yet, in the order given.</summary>
    public static IReadOnlyList<string> Candidates(IReadOnlyDictionary<string, IReadOnlyList<string>> byLanguage, string main) =>
    [
        .. (byLanguage.TryGetValue(main, out var first) ? first : []).Concat(byLanguage.Where(l => l.Key != main).SelectMany(l => l.Value))
            .Distinct(StringComparer.Ordinal).Take(MaxAsked),
    ];

    /// <summary>The files an article stores: the first <see cref="WikipediaClient.MaxImages"/> of the
    /// <paramref name="candidates"/> that Commons says are pictures, so that a sound or a video takes no place.</summary>
    public static IReadOnlyList<string> Select(IEnumerable<string> candidates, Func<string, bool> isPicture) =>
        [.. candidates.Where(isPicture).Take(WikipediaClient.MaxImages)];

    /// <summary>A thumbnail checked as an upload is: its format told by its first bytes, its size read from its header
    /// within the attachments' limits (<see cref="ImageHeader"/>), its metadata stripped (<see cref="ImageMetadata"/>);
    /// nothing decoded.</summary>
    public sealed record Checked(AttachmentFormat Format, byte[] Bytes, int Width, int Height);

    /// <summary>The raster formats a vault keeps, by their first extension (<c>.jpg</c> before <c>.jpeg</c>): never an
    /// SVG of a third party.</summary>
    private static readonly AttachmentFormat[] Raster =
        [.. AttachmentFormat.All.Where(f => f.Kind == AttachmentKind.Image && f != AttachmentFormat.Svg).DistinctBy(f => f.MediaType)];

    /// <summary>What Commons serves a thumbnail of a file of each type as: its own type, and PNG or JPEG where it renders
    /// one (an SVG, a TIFF, the first frame of an animation).</summary>
    private static readonly Dictionary<string, string[]> Renders = new(StringComparer.Ordinal)
    {
        ["image/jpeg"] = ["image/jpeg"],
        ["image/png"] = ["image/png"],
        ["image/gif"] = ["image/gif", "image/png"],
        ["image/webp"] = ["image/webp", "image/png", "image/jpeg"],
        ["image/svg+xml"] = ["image/png"],
        ["image/tiff"] = ["image/jpeg", "image/png"],
    };

    private static readonly VaultPath Probe = VaultPath.Root.Child("x");

    /// <summary>The thumbnail of a file Commons says is <paramref name="mime"/>, as it is stored; null where it isn't a
    /// JPEG, PNG, GIF or WebP Commons would serve for that type, its header doesn't read or claims too large a picture,
    /// or it doesn't strip: it stays a link.</summary>
    public static Checked? Check(byte[] bytes, string mime)
    {
        if (Raster.FirstOrDefault(f => AttachmentFormat.Problem(Probe.Child("x" + f.Extension), bytes) is null) is not { } format) return null;
        if (!Renders.TryGetValue(mime, out var served) || !served.Contains(format.MediaType)) return null;
        if (ImageHeader.Read(bytes, out _) is not var (width, height)) return null;
        return ImageMetadata.Strip(bytes, format.MediaType) is { } stripped ? new Checked(format, stripped, width, height) : null;
    }

    /// <summary>The format a proposal records a file's picture in before it is fetched: the first Commons serves for its
    /// type. Applied, the fetched bytes decide.</summary>
    public static AttachmentFormat Expected(string mime) =>
        Raster.First(f => f.MediaType == (Renders.TryGetValue(mime, out var served) ? served[0] : "image/png"));

    /// <summary>The name a Commons file's picture is stored under in its note's folder: its name, underscores as spaces,
    /// with what a path can't hold left out (<see cref="Kumbu.Core.Wikipedia.ArticleNote.FileName"/>), the extension of its
    /// <paramref name="format"/>, numbered where <paramref name="taken"/> (compared as its caller set it up) has it
    /// already; added to <paramref name="taken"/>.</summary>
    public static string StoredName(string file, AttachmentFormat format, ISet<string> taken)
    {
        var dot = file.LastIndexOf('.');
        var stem = Kumbu.Core.Wikipedia.ArticleNote.FileName((dot > 0 ? file[..dot] : file).Replace('_', ' '));
        // Room for a number and the extension within a name's 255 bytes.
        while (Encoding.UTF8.GetByteCount(stem) > 230) stem = stem[..^(char.IsLowSurrogate(stem[^1]) ? 2 : 1)].TrimEnd('.', ' ');
        if (stem.Length == 0) stem = "Image";
        for (var n = 1; ; n++)
        {
            var name = (n == 1 ? stem : $"{stem} ({n})") + format.Extension;
            if (NoteNames.NameProblem(Probe.Child(name)) is null && taken.Add(name)) return name;
        }
    }

    /// <summary>The author an attribution line names: the plain text of Commons' <c>Artist</c>, else of its
    /// <c>Credit</c>, whitespace collapsed, at most <see cref="MaxAuthor"/> characters; else <see cref="UnknownAuthor"/>.</summary>
    public static string Author(string artistHtml, string? creditHtml) =>
        Text(artistHtml) is { Length: > 0 } artist ? artist : Text(creditHtml) is { Length: > 0 } credit ? credit : UnknownAuthor;

    private static string Text(string? html)
    {
        if (string.IsNullOrWhiteSpace(html)) return "";
        using var document = new HtmlParser().ParseDocument(html);
        foreach (var hidden in document.QuerySelectorAll("script, style, template, noscript").ToList()) hidden.Remove();
        var text = Spaces().Replace(document.Body?.TextContent ?? "", " ").Trim();
        if (text.Length <= MaxAuthor) return text;
        return text[..(char.IsHighSurrogate(text[MaxAuthor - 1]) ? MaxAuthor - 1 : MaxAuthor)].TrimEnd();
    }

    [GeneratedRegex(@"\s+")]
    private static partial Regex Spaces();
}
