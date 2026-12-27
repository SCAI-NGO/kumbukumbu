// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Ai;
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Server.Api;
using Kumbu.Server.Auth;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Ai;

/// <summary>An image to describe, at the <c>version</c> the person looks at; <c>language</c>: the code of the web app's
/// language, which the description is written in.</summary>
public sealed record DescribeRequest(string Vault, string Path, string Version, string Level, string Language);

/// <summary>
/// Describes an image (understanding documents spec §2, ADR 0220): a picture of it the sidecar renders goes to the model of
/// the level, never the file, its name or its path, and the answer comes back as the frames of <c>/api/ai/run</c>. Nothing is stored.
/// </summary>
internal static class DescribeApi
{
    public const string Action = "describe";
    public const string NotForAiSentence = "This file is Not for AI.";
    public const string NoImageSentence = "Only an image can be described.";
    public const string ChangedSentence = "The file changed meanwhile.";
    public const string UnavailableSentence = "Pictures can't be prepared right now; try again later.";
    public const string TooLargeSentence = "This image can't be read: it is damaged, or larger than 15 MB (an SVG: 4 MB), 50 megapixels or 16,384 pixels on a side.";
    public const string UnreadableSentence = "This image can't be read.";

    /// <summary>Room for a page full of small print and, with some models, the reasoning before it.</summary>
    private const int MaxTokens = 16_000;

    internal static async Task RunAsync(
        DescribeRequest body, HttpContext http, RequestCaller caller, EncryptedNoteStore files, VaultCatalog catalog, IAttachmentPixels pixels, AiStore store, AiRuns runs,
        AiCalls calls, IOptions<KumbuOptions> options, CancellationToken ct)
    {
        if (!AiApi.LevelNames.Contains(body.Level)) throw ApiErrors.BadRequest("level is quick, balanced or thorough.");
        if (!DocumentPrompts.Languages.TryGetValue(body.Language ?? "", out var language)) throw ApiErrors.BadRequest($"language is one of {string.Join(", ", DocumentPrompts.Languages.Keys)}.");

        var path = ApiPaths.Parse(body.Vault ?? "", body.Path, PathKind.Attachment);
        if (AttachmentFormat.ForPath(path) is not { Kind: AttachmentKind.Image }) throw ApiErrors.BadRequest(NoImageSentence);
        var file = await FileAsync(files, path, body.Version, ct);
        var access = await AiApi.AccessAsync(path.Segments[0], files, ct);
        var user = caller.User!;
        var state = await store.ReadAsync(user.Id, caller.UserKey!, ct);
        using var slot = AiApi.Enter(runs, user.Id, options.Value.AiActions);

        // Before the route: rendering takes a while, and the vault's rules and the budget are to hold when the picture goes out; so are the
        // file's version and marks and her access to the vault, read once more below.
        var picture = await PictureAsync(pixels, file, ct);
        var route = await calls.RouteAsync(user, caller.UserKey!, state, access, promptVault: null, body.Level, vision: true, ct);
        await store.ChangeAsync(user.Id, caller.UserKey!, s => s.Remembered[Action] = body.Level, ct);
        await FileAsync(files, path, body.Version, ct);
        // The request keeps the vaults it opened; a membership may have ended since.
        if ((await catalog.OpenForUserAsync(user.Id, caller.UserKey!, ct)).All(v => v.Id != access.Id)) throw ApiErrors.NotFound($"There is no vault '{access.Name}'.");

        var tag = "picture-" + ActionPrompts.NewTag()["note-".Length..];
        var system = Preambles.Wrap(DocumentPrompts.Describe(language, tag), route.Offer.Model.Quirks, route.Adult);
        var call = new LlmCall(
            route.Offer.Alias, route.Effort, system, "", MaxTokens, [new($"<{tag}>"), new(Picture: picture.Data, MediaType: picture.MediaType), new($"</{tag}>")]);
        await AiApi.StartAsync(http, route, body.Level, AiMode.Show, name: null, ct);
        await AiApi.WriteFramesAsync(http, calls.StreamAsync(route, call, user.Id, Action, ct), ct);
    }

    /// <summary>The file at the version asked for; refused if it changed or is Not for AI, by itself or by its vault.</summary>
    private static async Task<StoredAttachment> FileAsync(EncryptedNoteStore files, VaultPath path, string version, CancellationToken ct)
    {
        var file = await files.GetAttachmentAsync(path, ct) ?? throw await NoteApi.MissingAsync(files, path, ct);
        if (file.Version != version) throw new ApiException(StatusCodes.Status409Conflict, ChangedSentence);
        if (await files.VaultNotForAiAsync(path.Segments[0], ct) || file.NotForAi.Mine || file.NotForAi.Owner)
        {
            throw new ApiException(StatusCodes.Status403Forbidden, NotForAiSentence);
        }

        return file;
    }

    /// <summary>The image as a model gets it; the shell's sentences for a failure name commands and paths, so a person gets others.</summary>
    private static async Task<Picture> PictureAsync(IAttachmentPixels pixels, StoredAttachment file, CancellationToken ct)
    {
        try
        {
            return await pixels.ImageAsync(file.Path, file.Current, SizeStep.Medium, crop: null, rotate: 0, frame: null, ct);
        }
        catch (PixelsUnavailableException e)
        {
            throw e.Problem switch
            {
                PixelsProblem.Unavailable => new ApiException(StatusCodes.Status503ServiceUnavailable, UnavailableSentence),
                PixelsProblem.TooLarge => ApiErrors.BadRequest(TooLargeSentence),
                _ => ApiErrors.BadRequest(UnreadableSentence),
            };
        }
    }
}
