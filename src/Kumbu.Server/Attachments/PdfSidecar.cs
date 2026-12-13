// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using Kumbu.Core.Attachments;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Attachments;

/// <summary>
/// The PDF sidecar (<c>pdf/</c>): the only place untrusted PDFs are parsed and untrusted images decoded, outside the
/// process that holds vault keys. <see cref="PdfSidecar"/> speaks to it over HTTP; tests replace it.
/// </summary>
public interface IPdfSidecar
{
    /// <summary>Whether a sidecar is configured at all; without one every call is <see cref="SidecarException.Unavailable"/>.</summary>
    bool Configured => true;

    /// <summary>The analysis of at most <paramref name="maxPages"/> pages, with each page's text.</summary>
    Task<SidecarAnalysis> AnalyseAsync(ReadOnlyMemory<byte> pdf, int maxPages, CancellationToken ct);

    /// <summary>Page <paramref name="page"/> (1-based) rendered to fit <paramref name="target"/>, optionally a region in displayed points, turned <paramref name="rotate"/> degrees clockwise (0, 90, 180 or 270).</summary>
    Task<Picture> RenderPageAsync(ReadOnlyMemory<byte> pdf, int page, StepLimits target, Crop? crop, int rotate, CancellationToken ct);

    /// <summary>The image scaled down to fit <paramref name="target"/>, optionally cropped in its (oriented) pixels, turned <paramref name="rotate"/> degrees clockwise (0, 90, 180 or 270); <paramref name="frame"/> (1-based) picks a frame of a GIF.</summary>
    Task<Picture> RenderImageAsync(ReadOnlyMemory<byte> image, StepLimits target, Crop? crop, int rotate, int? frame, CancellationToken ct);

    /// <summary>An SVG drawn to fit <paramref name="target"/>, enlarged as well as reduced; <paramref name="size"/> is its stored size
    /// (none: drawn as if square), which a crop counts in, turned <paramref name="rotate"/> degrees clockwise.</summary>
    Task<Picture> RenderSvgAsync(ReadOnlyMemory<byte> svg, (int Width, int Height)? size, StepLimits target, Crop? crop, int rotate, CancellationToken ct);

    /// <summary>The text of <paramref name="pages"/> (ascending, distinct, at most 50) with the boxes of its items.</summary>
    Task<IReadOnlyList<PageTextBoxes>> TextBoxesAsync(ReadOnlyMemory<byte> pdf, IReadOnlyList<int> pages, CancellationToken ct);

    /// <summary>The images page <paramref name="page"/> (1-based) paints, with their boxes, sizes and hashes.</summary>
    Task<PdfPageImages> ListImagesAsync(ReadOnlyMemory<byte> pdf, int page, CancellationToken ct);

    /// <summary>Image <paramref name="n"/> of page <paramref name="page"/> to store: turned as painted, within 8 megapixels, 16,384 px on the long edge and 15 MB.</summary>
    Task<Picture> ExtractImageAsync(ReadOnlyMemory<byte> pdf, int page, int n, CancellationToken ct);

    /// <summary>A region of page <paramref name="page"/> in displayed points to store, at 300 dpi within 8 megapixels and 16,384 px on the long edge, PNG or (<paramref name="jpeg"/>) JPEG, turned <paramref name="rotate"/> degrees clockwise.</summary>
    Task<Picture> RenderRegionAsync(ReadOnlyMemory<byte> pdf, int page, Crop crop, int rotate, bool jpeg, CancellationToken ct);
}

/// <summary>An analysis as the sidecar answers it: the measurements, and the text of each analysed page (index 0 = page 1).</summary>
public sealed record SidecarAnalysis(PdfAnalysis Analysis, IReadOnlyList<string> PageTexts);

/// <summary>
/// A request the sidecar refused or couldn't answer. <see cref="Code"/> is the sidecar's (<c>not_pdf</c>,
/// <c>encrypted</c>, <c>no_such_page</c>, <c>bad_crop</c>, <c>busy</c>, <c>failed</c>, …), or <see cref="Unavailable"/>
/// (no URL configured, no connection, a gateway's error), <see cref="Aborted"/> or <see cref="Timeout"/>.
/// </summary>
public sealed class SidecarException(string code, string message) : Exception(message)
{
    public const string Unavailable = "unavailable";

    /// <summary>
    /// The connection broke after the whole file was sent: most likely the sidecar went down on this file (out of
    /// memory, say, which restarts it). Not transient, so a file that keeps doing it is given up after a few tries.
    /// </summary>
    public const string Aborted = "aborted";

    public const string Timeout = "timeout";
    public const string Busy = "busy";
    public const string Encrypted = "encrypted";
    public const string Failed = "failed";

    public string Code { get; } = code;

    /// <summary>Not the file's fault: the same request may succeed later.</summary>
    public bool Transient => Code is Unavailable or Busy;
}

/// <summary>
/// <see cref="IPdfSidecar"/> over HTTP (plan: Decisions, sidecar API). What comes back is checked before anything
/// uses it: an analysis is bounded in size and must add up (pages 1…N, coverages 0…1, finite numbers); an image must be
/// the PNG or JPEG it says it is, of the size it says, within the step. Logs no content, no file names: outcomes only.
/// </summary>
public sealed class PdfSidecar(HttpClient http, IOptions<KumbuOptions> options, ILogger<PdfSidecar> log) : IPdfSidecar
{
    public const string UnavailableMessage = "PDF rendering is unavailable right now";

    /// <summary>The largest analysis answer read: 2,000 pages of text and measurements stay far below it.</summary>
    internal const int MaxAnalysisBytes = 64 * 1024 * 1024;

    /// <summary>The largest image read: a page that doesn't fit its byte target even at the lowest quality is sent as it is.</summary>
    internal const int MaxImageBytes = 16 * 1024 * 1024;

    /// <summary>The largest text-boxes answer read: 50 pages of 20,000 items stay below it.</summary>
    internal const int MaxTextBoxBytes = 16 * 1024 * 1024;

    /// <summary>The largest image list of a page read: 10,000 images stay below it at about 400 bytes each (an entry with its hash takes at least about 160).</summary>
    internal const int MaxImageListBytes = 4 * 1024 * 1024;

    /// <summary>The most images a page's list may hold.</summary>
    internal const int MaxImagesOfPage = 10_000;

    /// <summary>What an image or a region to store may be: the sidecar's limits for them, and an attachment's bytes.</summary>
    internal static readonly StepLimits Stored = new(ImageHeader.MaxSide, 8_000_000, (int)AttachmentFormat.MaxBytes);

    private const int MaxErrorBytes = 64 * 1024;
    private const int MaxMetadataChars = 1000;

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    /// <summary>The sidecar's codes with the status each comes with (plan: Decisions, sidecar API).</summary>
    private static readonly Dictionary<string, HttpStatusCode> Codes = new()
    {
        ["bad_request"] = HttpStatusCode.BadRequest,
        ["not_pdf"] = HttpStatusCode.BadRequest,
        ["not_image"] = HttpStatusCode.BadRequest,
        ["too_large"] = HttpStatusCode.RequestEntityTooLarge,
        ["no_such_page"] = HttpStatusCode.UnprocessableEntity,
        ["bad_crop"] = HttpStatusCode.UnprocessableEntity,
        ["no_such_frame"] = HttpStatusCode.UnprocessableEntity,
        ["no_such_image"] = HttpStatusCode.UnprocessableEntity,
        [SidecarException.Encrypted] = HttpStatusCode.UnprocessableEntity,
        [SidecarException.Busy] = HttpStatusCode.ServiceUnavailable,
        [SidecarException.Timeout] = HttpStatusCode.GatewayTimeout,
        [SidecarException.Failed] = HttpStatusCode.InternalServerError,
    };

    private PdfOptions Pdf => options.Value.Pdf;

    public bool Configured => Pdf.Url != "";

    /// <summary>The sidecar's longest analysis (20 minutes), with a margin for its queue and the transfer.</summary>
    internal TimeSpan AnalysisTimeout => TimeSpan.FromMinutes(20) + TimeSpan.FromSeconds(Pdf.AnalysisSeconds + 35);

    internal TimeSpan RenderTimeout => TimeSpan.FromSeconds(Pdf.RenderSeconds + 5);

    /// <summary>The sidecar's limit for an extraction, whose timer starts when a job leaves the queue (<c>pdf/src/server.ts</c>).</summary>
    internal const int ExtractSeconds = 30;

    /// <summary>The jobs the sidecar's one extraction worker lets wait (<c>pdf/src/server.ts</c>); a job beyond them is refused as busy.</summary>
    internal const int ExtractQueue = 2;

    /// <summary>An extraction behind a full queue, then its own, with a margin for the transfer.</summary>
    internal static TimeSpan ExtractTimeout => TimeSpan.FromSeconds(ExtractSeconds * (1 + ExtractQueue) + 5);

    public async Task<SidecarAnalysis> AnalyseAsync(ReadOnlyMemory<byte> pdf, int maxPages, CancellationToken ct)
    {
        var body = await SendAsync("analyse", $"maxPages={maxPages.ToString(CultureInfo.InvariantCulture)}", pdf, "application/pdf", AnalysisTimeout, ct,
            async (response, token) => await ReadAsync(response.Content, MaxAnalysisBytes, token) ?? throw Invalid("The analysis is larger than 64 MiB"));
        return ParseAnalysis(body, maxPages);
    }

    public Task<Picture> RenderPageAsync(ReadOnlyMemory<byte> pdf, int page, StepLimits target, Crop? crop, int rotate, CancellationToken ct) =>
        SendAsync("render/page", $"page={page.ToString(CultureInfo.InvariantCulture)}&{Query(target, crop, rotate)}", pdf, "application/pdf", RenderTimeout, ct,
            (response, token) => PictureAsync(response, target, rotate, null, "X-Kumbu-Page-Width", "X-Kumbu-Page-Height", token));

    public Task<Picture> RenderImageAsync(ReadOnlyMemory<byte> image, StepLimits target, Crop? crop, int rotate, int? frame, CancellationToken ct) =>
        SendAsync("render/image", Query(target, crop, rotate, frame), image, "application/octet-stream", RenderTimeout, ct,
            (response, token) => PictureAsync(response, target, rotate, frame, "X-Kumbu-Original-Width", "X-Kumbu-Original-Height", token));

    public Task<Picture> RenderSvgAsync(ReadOnlyMemory<byte> svg, (int Width, int Height)? size, StepLimits target, Crop? crop, int rotate, CancellationToken ct) =>
        SendAsync("render/svg", Query(target, crop, rotate) + (size is var (w, h) ? string.Create(CultureInfo.InvariantCulture, $"&width={w}&height={h}") : ""), svg, "image/svg+xml", RenderTimeout, ct,
            (response, token) => PictureAsync(response, target, rotate, null, "X-Kumbu-Original-Width", "X-Kumbu-Original-Height", token));

    public async Task<IReadOnlyList<PageTextBoxes>> TextBoxesAsync(ReadOnlyMemory<byte> pdf, IReadOnlyList<int> pages, CancellationToken ct)
    {
        // The caller's contract (the shell checks what a person typed): a mistake here is the server's own.
        if (pages.Count is < 1 or > 50 || pages[0] < 1 || pages.Zip(pages.Skip(1), (a, b) => b <= a).Any(bad => bad))
        {
            throw new ArgumentException("Pages must be 1 to 50 numbers, from 1, strictly ascending", nameof(pages));
        }

        var body = await SendAsync("text-boxes", "pages=" + string.Join(',', pages.Select(p => p.ToString(CultureInfo.InvariantCulture))), pdf, "application/pdf", RenderTimeout, ct,
            async (response, token) => await ReadAsync(response.Content, MaxTextBoxBytes, token) ?? throw Invalid("The text boxes are larger than 16 MiB"));
        return ParseTextBoxes(body, pages);
    }

    public async Task<PdfPageImages> ListImagesAsync(ReadOnlyMemory<byte> pdf, int page, CancellationToken ct)
    {
        var body = await SendAsync("images/list", $"page={page.ToString(CultureInfo.InvariantCulture)}", pdf, "application/pdf", ExtractTimeout, ct,
            async (response, token) => await ReadAsync(response.Content, MaxImageListBytes, token) ?? throw Invalid("The image list is larger than 4 MiB"));
        return ParseImages(body, page);
    }

    public Task<Picture> ExtractImageAsync(ReadOnlyMemory<byte> pdf, int page, int n, CancellationToken ct) =>
        SendAsync("images/image", string.Create(CultureInfo.InvariantCulture, $"page={page}&n={n}"), pdf, "application/pdf", ExtractTimeout, ct,
            (response, token) => PictureAsync(response, Stored, 0, null, "X-Kumbu-Original-Width", "X-Kumbu-Original-Height", token, maxBytes: Stored.Bytes));

    public Task<Picture> RenderRegionAsync(ReadOnlyMemory<byte> pdf, int page, Crop crop, int rotate, bool jpeg, CancellationToken ct) =>
        SendAsync("images/region", string.Create(CultureInfo.InvariantCulture, $"page={page}&crop={crop}&format={(jpeg ? "jpeg" : "png")}") + (rotate == 0 ? "" : string.Create(CultureInfo.InvariantCulture, $"&rotate={rotate}")),
            pdf, "application/pdf", ExtractTimeout, ct,
            (response, token) => PictureAsync(response, Stored, rotate, null, "X-Kumbu-Page-Width", "X-Kumbu-Page-Height", token, jpeg ? "image/jpeg" : "image/png", Stored.Bytes));

    private static string Query(StepLimits target, Crop? crop, int rotate, int? frame = null) =>
        string.Create(CultureInfo.InvariantCulture, $"longEdge={target.LongEdge}&pixels={target.Pixels}&bytes={target.Bytes}")
        + (crop is null ? "" : "&crop=" + crop)
        + (rotate == 0 ? "" : string.Create(CultureInfo.InvariantCulture, $"&rotate={rotate}"))
        + (frame is null ? "" : string.Create(CultureInfo.InvariantCulture, $"&frame={frame}"));

    /// <summary>
    /// One request with its own time limit. A time-out of this client, a refused connection or a failed name lookup,
    /// and a gateway's error without the sidecar's JSON, say what they are; the caller's cancellation stays a cancellation.
    /// </summary>
    private async Task<T> SendAsync<T>(
        string route, string query, ReadOnlyMemory<byte> body, string mediaType, TimeSpan limit, CancellationToken ct, Func<HttpResponseMessage, CancellationToken, Task<T>> read)
    {
        if (Pdf.Url == "") throw new SidecarException(SidecarException.Unavailable, UnavailableMessage);
        var baseUrl = Pdf.Url.EndsWith('/') ? Pdf.Url : Pdf.Url + "/";
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(limit);
        using var content = new SentContent(body) { Headers = { ContentType = new MediaTypeHeaderValue(mediaType) } };
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(new Uri(baseUrl), $"{route}?{query}"))
            {
                Content = content,
            };
            using var response = await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
            // The client follows no redirects (Program.cs); one that comes back is not an answer to trust.
            if ((int)response.StatusCode is >= 300 and < 400) throw Invalid("The PDF sidecar answered with a redirect");
            if (!response.IsSuccessStatusCode) throw await ErrorAsync(response, timeout.Token);
            return await read(response, timeout.Token);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            log.LogWarning("The PDF sidecar did not answer within {Seconds} s", (int)limit.TotalSeconds);
            throw new SidecarException(SidecarException.Timeout, "The PDF sidecar did not answer in time");
        }
        // A refused connection or a failed lookup is the sidecar being away, even when a first attempt on a pooled
        // connection had sent the file before the handler retried on a new one.
        catch (Exception e) when (content.Sent && e is IOException or HttpRequestException
                                  { HttpRequestError: not (HttpRequestError.ConnectionError or HttpRequestError.NameResolutionError) })
        {
            log.LogWarning("The PDF sidecar's connection broke after the file was sent ({Error})", (e as HttpRequestException)?.HttpRequestError.ToString() ?? "IO");
            throw new SidecarException(SidecarException.Aborted, "The PDF sidecar stopped while working on the file");
        }
        catch (HttpRequestException e)
        {
            log.LogWarning("The PDF sidecar can't be reached ({Error})", e.HttpRequestError);
            throw new SidecarException(SidecarException.Unavailable, UnavailableMessage);
        }
        catch (IOException)
        {
            log.LogWarning("The PDF sidecar's connection broke before the file was sent");
            throw new SidecarException(SidecarException.Unavailable, UnavailableMessage);
        }
    }

    private static async Task<SidecarException> ErrorAsync(HttpResponseMessage response, CancellationToken ct)
    {
        string? code = null, message = null;
        try
        {
            if (await ReadAsync(response.Content, MaxErrorBytes, ct) is { } bytes)
            {
                using var doc = JsonDocument.Parse(bytes);
                if (doc.RootElement.ValueKind == JsonValueKind.Object
                    && doc.RootElement.TryGetProperty("code", out var c) && c.ValueKind == JsonValueKind.String
                    && doc.RootElement.TryGetProperty("error", out var m) && m.ValueKind == JsonValueKind.String)
                {
                    (code, message) = (c.GetString(), m.GetString());
                }
            }
        }
        catch (JsonException)
        {
            // Not the sidecar's answer (a gateway's page, say): decided by the status below.
        }

        if (response.StatusCode == HttpStatusCode.GatewayTimeout) return new SidecarException(SidecarException.Timeout, message ?? "The PDF sidecar did not answer in time");
        if (code is null) return new SidecarException(SidecarException.Unavailable, UnavailableMessage);
        // The sidecar's JSON with a code it doesn't give with this status: not an answer to trust as that code.
        return Codes.TryGetValue(code, out var status) && status == response.StatusCode
            ? new SidecarException(code, message!)
            : new SidecarException(SidecarException.Failed, "The PDF sidecar's answer doesn't add up");
    }

    /// <summary>The body, or null if it is longer than <paramref name="max"/>; reading stops there.</summary>
    private static async Task<byte[]?> ReadAsync(HttpContent content, int max, CancellationToken ct)
    {
        if (content.Headers.ContentLength > max) return null;
        await using var stream = await content.ReadAsStreamAsync(ct);
        using var buffer = new MemoryStream();
        var piece = new byte[81920];
        int n;
        while ((n = await stream.ReadAsync(piece, ct)) > 0)
        {
            if (buffer.Length + n > max) return null;
            buffer.Write(piece, 0, n);
        }

        return buffer.ToArray();
    }

    /// <summary>An image answer checked against <paramref name="target"/>; <paramref name="asked"/>, a media type it must be.</summary>
    private static async Task<Picture> PictureAsync(
        HttpResponseMessage response, StepLimits target, int rotate, int? frame, string originalWidth, string originalHeight, CancellationToken ct,
        string? asked = null, int maxBytes = MaxImageBytes)
    {
        var mediaType = response.Content.Headers.ContentType?.MediaType;
        if (mediaType is not ("image/png" or "image/jpeg")) throw Invalid("The answer is not a PNG or JPEG image");
        if (asked is not null && mediaType != asked) throw Invalid("The image is not in the format asked for");
        var data = await ReadAsync(response.Content, maxBytes, ct) ?? throw Invalid($"The image is larger than {maxBytes / 1024 / 1024} MiB");
        var png = data.AsSpan().StartsWith(new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A });
        var jpeg = data.AsSpan().StartsWith(new byte[] { 0xFF, 0xD8, 0xFF });
        if (mediaType == "image/png" ? !png : !jpeg) throw Invalid("The image's bytes are not what its type says");

        // An older sidecar ignores a parameter it doesn't know and answers the picture unturned: absent counts as 0.
        var turned = response.Headers.TryGetValues("X-Kumbu-Rotate", out var echo) ? echo.FirstOrDefault() : null;
        if ((turned ?? "0") != rotate.ToString(CultureInfo.InvariantCulture)) throw Invalid("The image isn't turned as asked");

        // The same for the frame: none asked, none answered.
        var shown = response.Headers.TryGetValues("X-Kumbu-Frame", out var frameEcho) ? frameEcho.FirstOrDefault() : null;
        if (shown != frame?.ToString(CultureInfo.InvariantCulture)) throw Invalid("The image isn't the frame asked for");
        int? frames = null;
        if (response.Headers.TryGetValues("X-Kumbu-Frames", out var counted))
        {
            if (!int.TryParse(counted.FirstOrDefault(), NumberStyles.None, CultureInfo.InvariantCulture, out var count) || count <= 0) throw Invalid("The answer has no valid X-Kumbu-Frames");
            frames = count;
        }

        if (frame > frames) throw Invalid("The frame asked for lies past the frames of the image");

        var width = Whole(response, "X-Kumbu-Width");
        var height = Whole(response, "X-Kumbu-Height");
        if (ImageHeader.Read(data, out _) is not var (w, h) || w != width || h != height)
        {
            throw Invalid("The image's header doesn't match the size it was given");
        }

        // The sidecar rounds the scaled size; a pixel over is rounding, more is not the step asked for.
        if (Math.Max(w, h) > target.LongEdge + 1) throw Invalid("The image is larger than the size step");
        // Likewise its pixel budget, give or take a row and a column of rounding.
        if ((long)w * h > target.Pixels + w + h) throw Invalid("The image has more pixels than the size step");
        var transparent = response.Headers.TryGetValues("X-Kumbu-Transparent", out var values) && values.Contains("1");
        return new Picture(data, mediaType, w, h, Size(response, originalWidth), Size(response, originalHeight), transparent, frames);
    }

    private static int Whole(HttpResponseMessage response, string header) =>
        response.Headers.TryGetValues(header, out var values) && int.TryParse(values.FirstOrDefault(), NumberStyles.None, CultureInfo.InvariantCulture, out var v) && v > 0
            ? v
            : throw Invalid($"The answer has no valid {header}");

    private static double Size(HttpResponseMessage response, string header) =>
        response.Headers.TryGetValues(header, out var values)
        && double.TryParse(values.FirstOrDefault(), NumberStyles.Float, CultureInfo.InvariantCulture, out var v) && double.IsFinite(v) && v > 0
            ? v
            : throw Invalid($"The answer has no valid {header}");

    private static SidecarException Invalid(string why) => new(SidecarException.Failed, why);

    /// <summary>The request body, which says once it has been written out whole.</summary>
    private sealed class SentContent(ReadOnlyMemory<byte> body) : HttpContent
    {
        public bool Sent { get; private set; }

        protected override async Task SerializeToStreamAsync(Stream stream, TransportContext? context, CancellationToken cancellationToken)
        {
            Sent = false;
            await stream.WriteAsync(body, cancellationToken);
            await stream.FlushAsync(cancellationToken);
            Sent = true;
        }

        protected override Task SerializeToStreamAsync(Stream stream, TransportContext? context) => SerializeToStreamAsync(stream, context, CancellationToken.None);

        protected override bool TryComputeLength(out long length)
        {
            length = body.Length;
            return true;
        }
    }

    private sealed record AnalysisJson(string? Analyser, int PageCount, int AnalysedPages, string? Title, string? Author, List<PageJson>? Pages);

    private sealed record PageJson(
        int N, double Width, double Height, int Rotation, int Chars, string? Text, string? Type,
        double TextCoverage, double ImageCoverage, double VectorCoverage, int Images, List<RegionJson>? Regions);

    private sealed record RegionJson(string? Kind, double X, double Y, double W, double H);

    /// <summary>The sidecar's JSON (<c>pdf/src/analyse.ts</c>), checked to add up; <see cref="SidecarException.Failed"/> if it doesn't.</summary>
    internal static SidecarAnalysis ParseAnalysis(byte[] body, int maxPages)
    {
        AnalysisJson a;
        try
        {
            a = JsonSerializer.Deserialize<AnalysisJson>(body, Json) ?? throw Invalid("The analysis is empty");
        }
        catch (JsonException)
        {
            throw Invalid("The analysis is not valid JSON");
        }

        if (a.Analyser is not { Length: > 0 and <= 100 } || a.Pages is null || a.PageCount < 1
            || a.AnalysedPages != Math.Min(a.PageCount, maxPages) || a.Pages.Count != a.AnalysedPages)
        {
            throw Invalid("The analysis doesn't add up");
        }

        var pages = new List<PdfPage>(a.Pages.Count);
        var texts = new List<string>(a.Pages.Count);
        for (var i = 0; i < a.Pages.Count; i++)
        {
            var p = a.Pages[i];
            if (p is null || p.N != i + 1 || p.Text is null || p.Regions is null || p.Chars < 0 || p.Images < 0
                || p.Rotation is not (0 or 90 or 180 or 270) || !Point(p.Width) || !Point(p.Height)
                || !Share(p.TextCoverage) || !Share(p.ImageCoverage) || !Share(p.VectorCoverage))
            {
                throw Invalid($"Page {i + 1} of the analysis doesn't add up");
            }

            var type = p.Type switch
            {
                "text" => PageType.Text,
                "mixed" => PageType.Mixed,
                "image" => PageType.Image,
                _ => throw Invalid($"Page {i + 1} of the analysis has no known type"),
            };
            var regions = new List<PdfRegion>(p.Regions.Count);
            foreach (var r in p.Regions)
            {
                if (r is null || r.Kind is not ("image" or "drawing") || !Point(r.X) || !Point(r.Y) || !Point(r.W) || !Point(r.H))
                {
                    throw Invalid($"A region on page {i + 1} of the analysis doesn't add up");
                }

                regions.Add(new PdfRegion(r.Kind, r.X, r.Y, r.W, r.H));
            }

            pages.Add(new PdfPage(p.N, p.Width, p.Height, p.Rotation, type, p.Chars, p.TextCoverage, p.ImageCoverage, p.VectorCoverage, p.Images, regions));
            texts.Add(p.Text);
        }

        return new SidecarAnalysis(new PdfAnalysis(a.Analyser, a.PageCount, a.AnalysedPages, Metadata(a.Title), Metadata(a.Author), pages), texts);

        static bool Point(double v) => double.IsFinite(v) && v >= 0;
        static bool Share(double v) => double.IsFinite(v) && v is >= 0 and <= 1;
        static string? Metadata(string? v) => v is null ? null : v.Length > MaxMetadataChars ? v[..MaxMetadataChars] : v;
    }

    private sealed record TextBoxesJson(List<TextBoxPageJson>? Pages);

    private sealed record TextBoxPageJson(int N, double Width, double Height, string? Text, List<TextBoxJson>? Items);

    private sealed record TextBoxJson(int? At, int? End, double? X, double? Y, double? W, double? H);

    /// <summary>The sidecar's JSON for <c>/text-boxes</c>, checked to be the pages asked, with offsets inside the text and ascending.</summary>
    internal static IReadOnlyList<PageTextBoxes> ParseTextBoxes(byte[] body, IReadOnlyList<int> pages)
    {
        TextBoxesJson a;
        try
        {
            a = JsonSerializer.Deserialize<TextBoxesJson>(body, Json) ?? throw Invalid("The text boxes are empty");
        }
        catch (JsonException)
        {
            throw Invalid("The text boxes are not valid JSON");
        }

        if (a.Pages is null || a.Pages.Count != pages.Count) throw Invalid("The text boxes don't add up");
        var result = new List<PageTextBoxes>(pages.Count);
        for (var i = 0; i < pages.Count; i++)
        {
            var p = a.Pages[i];
            if (p is null || p.N != pages[i] || p.Text is null || p.Items is null || !Point(p.Width) || !Point(p.Height))
            {
                throw Invalid($"Page {pages[i]} of the text boxes doesn't add up");
            }

            var items = new List<TextBox>(p.Items.Count);
            var previousEnd = 0;
            foreach (var t in p.Items)
            {
                if (t is not { At: { } at, End: { } end, X: { } x, Y: { } y, W: { } w, H: { } h } || at < previousEnd || end < at || end > p.Text.Length || !Point(x) || !Point(y) || !Point(w) || !Point(h))
                {
                    throw Invalid($"A box on page {pages[i]} of the text boxes doesn't add up");
                }

                items.Add(new TextBox(at, end, x, y, w, h));
                previousEnd = end;
            }

            result.Add(new PageTextBoxes(p.N, p.Width, p.Height, p.Text, items));
        }

        return result;
    }

    private sealed record PageImagesJson(int Page, int PageCount, double Width, double Height, int Over, List<ImageInfoJson?>? Images);

    private sealed record ImageInfoJson(int N, int Width, int Height, double? X, double? Y, double? W, double? H, bool? Small, string? Hash, bool? Failed);

    /// <summary>
    /// The sidecar's JSON for <c>/images/list</c>, checked to be the page asked, its images numbered 1, 2, … with a
    /// size, a box on the page and a hash; an image that couldn't be decoded has no hash (and may have no size).
    /// </summary>
    internal static PdfPageImages ParseImages(byte[] body, int page)
    {
        PageImagesJson a;
        try
        {
            a = JsonSerializer.Deserialize<PageImagesJson>(body, Json) ?? throw Invalid("The image list is empty");
        }
        catch (JsonException)
        {
            throw Invalid("The image list is not valid JSON");
        }

        if (a.Page != page || a.PageCount < page || a.Over < 0 || !Point(a.Width) || !Point(a.Height) || a.Images is null || a.Images.Count > MaxImagesOfPage)
        {
            throw Invalid("The image list doesn't add up");
        }

        var images = new List<PdfImageInfo>(a.Images.Count);
        for (var i = 0; i < a.Images.Count; i++)
        {
            if (a.Images[i] is not { X: { } x, Y: { } y, W: { } w, H: { } h, Small: { } small, Failed: { } failed } m
                || m.N != i + 1 || !Point(x) || !Point(y) || !Point(w) || !Point(h) || x + w > a.Width + 0.1 || y + h > a.Height + 0.1
                || (failed ? m.Hash is not null || m.Width < 0 || m.Height < 0 : !Sha256(m.Hash) || m.Width <= 0 || m.Height <= 0))
            {
                throw Invalid($"Image {i + 1} of the image list doesn't add up");
            }

            images.Add(new PdfImageInfo(m.N, m.Width, m.Height, x, y, w, h, small, m.Hash, failed));
        }

        return new PdfPageImages(a.Page, a.PageCount, a.Width, a.Height, a.Over, images);

        static bool Sha256(string? hash) => hash is { Length: 64 } && hash.All(char.IsAsciiHexDigitLower);
    }

    private static bool Point(double v) => double.IsFinite(v) && v >= 0;
}
