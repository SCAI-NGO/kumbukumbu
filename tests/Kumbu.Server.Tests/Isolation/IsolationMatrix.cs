// SPDX-License-Identifier: AGPL-3.0-or-later
namespace Kumbu.Server.Tests.Isolation;

/// <summary>What a row of the <see cref="IsolationMatrix"/> says of its route, command or tool.</summary>
internal enum Reach
{
    /// <summary>It names something of another account, which answers exactly as something that doesn't exist.</summary>
    Theirs,

    /// <summary>It answers about the caller's own account, and holds nothing of another's.</summary>
    Own,

    /// <summary>Only an admin's: it is refused.</summary>
    Admin,

    /// <summary>It names no account's things, or what it takes is itself the right to them; the row says which test covers it.</summary>
    Elsewhere,

    /// <summary>It answers everyone the same.</summary>
    Everyones,
}

/// <summary>One request (or command line, or tool call) of a row, with <c>$name</c> for a thing of Ada's
/// (<see cref="IsolationWorld.Theirs"/>), <c>$mine</c>, <c>$own</c>, <c>$linking</c> and <c>$myConnection</c> for the caller's own
/// (<see cref="Asker"/>), <c>$ticket</c> for a fresh export ticket of the caller's and <c>$skillCode</c> for the code of the skill
/// Ada shares by link.</summary>
/// <param name="Answers">The status another account gets where it isn't one of a refusal; its row says why.</param>
/// <param name="As">What it reaches, where that isn't what the rest of its row does.</param>
/// <param name="Blind">Why Ada's own answer to it proves nothing either.</param>
internal sealed record Probe(string Text, string? Body = null, IReadOnlyDictionary<string, string>? Headers = null, int? Answers = null, Reach? As = null, string? Blind = null);

/// <summary>A row: its probes, or why there are none. <see cref="Blind"/>: why Ada's own answers to them don't
/// prove that the row looks at something. <see cref="Names"/>: why a former member is told Ada's or her vault's name there.
/// <see cref="Differs"/>: why something of hers is told from something that doesn't exist.</summary>
internal sealed record Row(Reach Reach, IReadOnlyList<Probe> Probes, string? Why = null, string? Blind = null, string? Names = null, string? Differs = null, int Turn = 0)
{
    public Row Also(string text, string? body = null, IReadOnlyDictionary<string, string>? headers = null, int? answers = null, string? blind = null) => this with { Probes = [.. Probes, new Probe(text, body, headers, answers, Blind: blind)] };

    /// <summary>The caller's own vault in the route and the id of something in Ada's: an id alone finds nothing.</summary>
    public Row Crossed(string text, string? body = null) => Also("vault=$mine&" + text, body, blind: "of another vault than the route's, so it is none for Ada either");

    /// <summary>With an id that only a former member has, of what she had on the vault: nothing of it is left.</summary>
    public Row Lost(string text, string? body = null) => this with { Probes = [.. Probes, new Probe(text, body, As: Reach.Theirs, Blind: "a former member's: Ada has no such thing")] };

    /// <summary>The same as <see cref="Named(string[])"/> with one status, which its row's reason explains.</summary>
    public Row Named(int answers, string why, params string[] texts) => this with { Probes = [.. Probes, .. texts.Select(t => new Probe(t, Answers: answers, As: Reach.Theirs))], Why = why };

    /// <summary>With something of Ada's named, in a row about the caller's own account.</summary>
    public Row Named(params string[] texts) => this with { Probes = [.. Probes, .. texts.Select(t => new Probe(t, As: Reach.Theirs))] };

    /// <summary>The caller's own vault in the route and a path of Ada's in it: refused as a path of another vault than the
    /// route's, whichever that is.</summary>
    public Row Misplaced(string text = "", string? body = null) => Also(("vault=$mine&" + text).TrimEnd('&'), body, answers: 400, blind: "a path of another vault than the route's, for Ada too");

    /// <summary>Every probe so far is answered with this status, for the reason given.</summary>
    public Row Answering(int status, string why) => this with { Probes = [.. Probes.Select(p => p with { Answers = status })], Why = why };

    public Row Unproven(string why) => this with { Blind = why };

    public Row Naming(string why) => this with { Names = why };

    public Row Telling(string why) => this with { Differs = why };

    /// <summary>Asked after the others, as it takes away what they need.</summary>
    public Row Late(int turn = 1) => this with { Turn = turn };
}

/// <summary>
/// The isolation matrix (the 1.1.0 security audit's second focus): every route, shell command and MCP tool of the server, with
/// what it answers to an account that shares nothing with the one whose things it names, and to a former member of its vault.
/// <see cref="IsolationMatrixTests"/> asks all of it, and fails for a route, command or tool that has no row here.
/// </summary>
internal static class IsolationMatrix
{
    private static Row Theirs(string text = "", string? body = null, IReadOnlyDictionary<string, string>? headers = null) => new(Reach.Theirs, [new Probe(text, body, headers)]);

    private static Row Own(string text = "", string? body = null) => new(Reach.Own, [new Probe(text, body)]);

    private static Row Elsewhere(string why) => new(Reach.Elsewhere, [], why);

    private static Row Everyones(string why = "holds nothing of any account") => new(Reach.Everyones, [], why);

    /// <summary>The turn of what is asked when nothing else is left to ask.</summary>
    public const int Last = 5;

    private static readonly Row Admin = Admins("{}");

    /// <summary>With a body its handler reads before it asks who sent it.</summary>
    private static Row Admins(string body) => new(Reach.Admin, [new Probe("", body)]);

    private const string NoSuchVault = "refused as a name of no vault of the caller's";

    private const string Secret = "what it is given is the right itself: a code, link, token or password nobody else has; ";

    private const string Preference = "the caller's own setting, named by no id; its answer has none of the words Ada's has";

    private static Dictionary<string, string> Headers(params (string Name, string Value)[] headers) => headers.ToDictionary(h => h.Name, h => h.Value);

    private const string Within = "WebDAV copies and moves within a vault only, for Ada too";

    private const string Destination = "https://localhost/dav/";

    /// <summary>By route: a <see cref="Reach.Theirs"/> or <see cref="Reach.Own"/> probe's text is its URL, or only what differs
    /// from the route's template with <c>$vault</c>, <c>$note</c> and the row's id filled in: a query (<c>?…</c>), or
    /// <c>{part}=value</c> for a part of the template.</summary>
    public static readonly IReadOnlyDictionary<string, Row> Routes = new Dictionary<string, Row>
    {
        // Notes and files, by path.
        ["GET /api/notes/{vault}/{**path}"] = Theirs().Also("?version=$noteVersion").Crossed("path=$own&?version=$noteVersion"),
        ["PUT /api/notes/{vault}/{**path}"] = Theirs(body: """{"content":"x","version":"$noteVersion"}""").Also("path=Briefe/neu.md", """{"content":"x"}"""),
        ["DELETE /api/notes/{vault}/{**path}"] = Theirs("path=$spare1").Late(),
        ["GET /api/files/{vault}/{**path}"] = Theirs("path=$file").Also("path=$pdf&?version=$pdfVersion"),
        ["PUT /api/files/{vault}/{**path}"] = Theirs("path=Briefe/neu.png", "bytes").Also("path=$file&?version=$fileVersion", "bytes"),
        ["DELETE /api/files/{vault}/{**path}"] = Theirs("path=$file&?version=$fileVersion").Late(),
        ["GET /api/version/{vault}/{**path}"] = Theirs().Also("path=$file"),
        ["GET /api/history/{vault}/{**path}"] = Theirs().Also("path=$file"),
        ["GET /api/blame/{vault}/{**path}"] = Theirs(),
        ["GET /api/links/{vault}/{**path}"] = Theirs(),
        ["GET /api/backlinks/{vault}/{**path}"] = Theirs().Also("path=$file"),
        ["GET /api/mentions/{vault}/{**path}"] = Theirs(),
        ["GET /api/moved/{vault}/{**path}"] = Theirs().Answering(200, "nothing is known of where it went, as of any path without a note"),
        ["GET /api/similar/{vault}/{**path}"] = Theirs(),
        ["POST /api/restore/{vault}/{**path}"] = Theirs("path=$trashed", """{"version":"$trashedVersion"}""").Also("", "{}").Crossed("path=$own", """{"version":"$noteVersion"}"""),
        ["POST /api/upload/{vault}/{**folder}"] = Theirs("folder=Briefe", """{"files":[{"path":"neu.md","content":"x"}],"onConflict":"replace"}"""),
        ["POST /api/move"] = Theirs(body: """{"from":"/$vault/$spare2","to":"/$mine/a.md"}""").Also("", """{"from":"/$vault/$note","to":"/$vault/a.md"}""").Also("", """{"from":"/$mine/$crate2","to":"/$vault/b.md"}""")
            .Also("", """{"from":"/$drive/$driveFile","to":"/$mine/a.md"}""").Late(),
        ["POST /api/copy"] = Theirs(body: """{"from":"/$vault/$note","to":"/$mine/a.md"}""").Also("", """{"from":"/$mine/$own","to":"/$vault/c.md"}""").Also("", """{"from":"/$drive/$driveFile","to":"/$mine/d.md"}"""),
        ["POST /api/folders/trash"] = Theirs(body: """{"path":"/$vault/$folder/"}""").Late(),
        ["PUT /api/protection"] = Theirs(body: """{"path":"/$vault/$note","readOnly":true}"""),

        // A vault, by its name.
        ["GET /api/vaults"] = Own(),
        ["POST /api/vaults"] = Own(body: """{"name":"Neubau"}""").Unproven("an empty vault of the caller's"),
        ["GET /api/vaults/{vault}/tree"] = Theirs().Also("vault=$drive"),
        ["GET /api/vaults/{vault}/archive"] = Theirs(),
        ["GET /api/vaults/{vault}/access"] = Theirs(),
        ["GET /api/vaults/{vault}/activity"] = Theirs().Also("?key=$key"),
        ["GET /api/vaults/{vault}/versions"] = Theirs(),
        ["GET /api/vaults/{vault}/trash"] = Theirs(),
        ["POST /api/vaults/{vault}/trash/purge"] = Theirs(body: """{"entries":[{"path":"/$vault/$trashed","version":"$trashedVersion"}]}""").Misplaced("", """{"entries":[{"path":"/$vault/$trashed","version":"$trashedVersion"}]}""").Late(),
        ["GET /api/vaults/{vault}/checkpoints"] = Theirs(),
        ["POST /api/vaults/{vault}/checkpoints"] = Theirs(body: """{"name":"Zweite"}"""),
        ["GET /api/vaults/{vault}/checkpoints/{name}/export"] = Theirs("name=$checkpoint&?ticket=$ticket"),
        ["GET /api/vaults/{vault}/checkpoints/{name}/files/{**path}"] = Theirs("name=$checkpoint&path=$file"),
        ["GET /api/vaults/{vault}/checkpoints/{name}/notes/{**path}"] = Theirs("name=$checkpoint"),
        ["GET /api/vaults/{vault}/checkpoints/{name}/tree"] = Theirs("name=$checkpoint"),
        ["POST /api/vaults/{vault}/checkpoints/{name}/preview"] = Theirs("name=$checkpoint", "{}"),
        ["POST /api/vaults/{vault}/checkpoints/{name}/restore"] = Theirs("name=$checkpoint", """{"plan":"p"}"""),
        ["DELETE /api/vaults/{vault}/checkpoints/{name}"] = Theirs("name=$checkpoint").Late(),
        ["POST /api/vaults/{vault}/changesets/{id}/preview"] = Theirs("id=$changeset", "{}").Crossed("id=$changeset", "{}"),
        ["POST /api/vaults/{vault}/changesets/{id}/revert"] = Theirs("id=$changeset", """{"plan":"p"}""").Crossed("id=$changeset", """{"plan":"p"}"""),
        ["GET /api/vaults/{vault}/board/"] = Theirs().Also("?checkpoint=$checkpoint"),
        ["POST /api/vaults/{vault}/board/"] = Theirs(body: "{}"),
        ["POST /api/vaults/{vault}/board/cards"] = Theirs(body: """{"title":"Karte","column":"Backlog"}"""),
        ["POST /api/vaults/{vault}/board/move"] = Theirs(body: """{"card":"$card","column":"Done"}"""),
        ["POST /api/vaults/{vault}/board/update"] = Theirs(body: """{"card":"$card","due":"2037-04-01"}"""),
        ["POST /api/vaults/{vault}/board/rename-column"] = Theirs(body: """{"from":"Backlog","to":"Lager"}"""),
        ["GET /api/vaults/{vault}/calendar/"] = Theirs("?month=2037-03"),
        ["GET /api/vaults/{vault}/calendar/entry"] = Theirs("?path=/$vault/$note").Misplaced("?path=/$vault/$note"),
        ["GET /api/vaults/{vault}/calendar/view"] = Theirs(),
        ["PUT /api/vaults/{vault}/calendar/view"] = Theirs(body: """{"view":"week","grid":true}"""),
        ["POST /api/vaults/{vault}/calendar/set"] = Theirs(body: """{"path":"/$vault/$note","when":"2037-05-05"}""").Misplaced("", """{"path":"/$vault/$note","when":"2037-05-05"}"""),
        ["POST /api/vaults/{vault}/calendar/move"] = Theirs(body: """{"path":"/$vault/$note","when":"2037-05-06"}""").Misplaced("", """{"path":"/$vault/$note","when":"2037-05-06"}"""),
        ["POST /api/vaults/{vault}/calendar/close"] = Theirs(body: """{"path":"/$vault/$note"}""").Misplaced("", """{"path":"/$vault/$note"}"""),
        ["POST /api/vaults/{vault}/calendar/reopen"] = Theirs(body: """{"path":"/$vault/$note"}""").Misplaced("", """{"path":"/$vault/$note"}"""),
        ["POST /api/vaults/{vault}/calendar/today"] = Theirs(body: "{}"),
        ["POST /api/vaults/{vault}/calendar/this-week"] = Theirs(body: "{}"),
        ["POST /api/vaults/{vault}/calendar/later"] = Theirs(body: """{"path":"/$vault/$note","part":"when","step":"day"}""").Misplaced("", """{"path":"/$vault/$note","part":"when","step":"day"}"""),
        ["POST /api/vaults/{vault}/calendar/entries"] = Theirs(body: """{"day":"2037-05-05","title":"Termin"}"""),
        ["POST /api/vaults/{vault}/calendar/unset"] = Theirs(body: """{"path":"/$vault/$note"}""").Misplaced("", """{"path":"/$vault/$note"}""").Late(),
        ["GET /api/vaults/{vault}/fetches"] = Theirs(),
        ["GET /api/vaults/{vault}/flag"] = Theirs("?path=/$vault/$note").Misplaced("?path=/$vault/$note"),
        ["POST /api/vaults/{vault}/flag"] = Theirs(body: """{"path":"/$vault/$note","flag":"red"}""").Misplaced("", """{"path":"/$vault/$note","flag":"red"}"""),
        ["GET /api/vaults/{vault}/handoff/"] = Theirs("?path=/$vault/$note2").Misplaced("?path=/$vault/$note2"),
        ["POST /api/vaults/{vault}/handoff/"] = Theirs(body: """{"path":"/$vault/$note","task":"Tu es"}""").Misplaced("", """{"path":"/$vault/$note","task":"Tu es"}"""),
        ["POST /api/vaults/{vault}/handoff/remove"] = Theirs(body: """{"path":"/$vault/$note2"}""").Misplaced("", """{"path":"/$vault/$note2"}"""),
        ["GET /api/vaults/{vault}/properties/"] = Theirs(),
        ["GET /api/vaults/{vault}/properties/semantic"] = Theirs(),
        ["PUT /api/vaults/{vault}/properties/semantic"] = Theirs(body: """{"properties":["mood"]}"""),
        ["PUT /api/vaults/{vault}/properties/{name}/type"] = Theirs("name=mood", """{"type":"text"}"""),
        ["GET /api/vaults/{vault}/queries"] = Theirs(),
        ["POST /api/vaults/{vault}/query"] = Theirs(body: """{"path":"$query"}""").Misplaced("", """{"path":"/$vault/$query"}"""),
        ["POST /api/vaults/{vault}/similar/link"] = Theirs(body: """{"path":"/$vault/$note","target":"/$vault/$note2"}""").Misplaced("", """{"path":"/$mine/$own","target":"/$vault/$note"}"""),
        ["POST /api/vaults/{vault}/similar/not-related"] = Theirs(body: """{"path":"/$vault/$note","other":"/$vault/$note2"}""").Misplaced("", """{"path":"/$mine/$own","other":"/$vault/$note"}"""),
        ["POST /api/vaults/{vault}/tasks/tick"] = Theirs(body: """{"path":"/$vault/$note","line":9,"text":"- [ ] Quittenmus kochen","status":"x"}""").Misplaced("", """{"path":"/$vault/$note","line":9,"text":"- [ ] Quittenmus kochen","status":"x"}"""),
        ["GET /api/vaults/{vault}/export"] = Theirs("?ticket=$ticket"),
        ["GET /api/files/{vault}/zip"] = Theirs("?path=$file&ticket=$ticket"),
        ["POST /api/files/{vault}/zip"] = Theirs(body: "form:path=$file&ticket=$ticket"),
        ["GET /api/vaults/{vault}/mentions"] = Theirs(),
        ["PUT /api/vaults/{vault}/name"] = Theirs(body: """{"name":"$vault"}""").Also("", """{"name":"Umbenannt"}""", blind: "what is asked after it needs the name").Late(3),
        ["PUT /api/vaults/{vault}/embeddings"] = Theirs(body: """{"provider":"internal"}"""),
        ["PUT /api/vaults/{vault}/not-for-ai"] = Theirs(body: """{"notForAi":true}""").Late(),
        ["POST /api/vaults/{vault}/rekey"] = Theirs(body: """{"password":"$password"}""").Late(3),
        ["POST /api/vaults/{vault}/delete"] = Theirs(body: """{"confirm":"$vault","password":"$password"}""").Late(4),
        ["GET /api/citations/{vault}"] = Theirs("?key=knuth1984"),

        // What spans every vault of the caller's, or keeps an answer.
        ["GET /api/search"] = Own("?q=Quittenmus").Also("?q=Quittenmus&mode=exact").Also("?q=Quittenmus&mode=meaning").Also("?q=Geheimrat").Named("?q=Quittenmus&tag=$tag", "?q=Quittenmus&path=/$vault"),
        ["GET /api/search/earlier"] = Own("?q=Mirabellengeist").Named("?q=Mirabellengeist&path=/$vault"),
        ["GET /api/changes"] = Own("?since=2026-01-01T00:00:00Z"),
        ["GET /api/recent"] = Own().Also("?words=Quittenmus"),
        ["GET /api/callouts"] = Own(),
        ["GET /api/tasks"] = Own().Named("?vault=$vault"),
        ["GET /api/tags/"] = Own().Named("?path=/$vault"),
        ["GET /api/tags/notes"] = Theirs("?tag=$tag").Also("?tag=$tag&path=/$vault"),
        ["POST /api/tags/rename/preview"] = Theirs(body: """{"path":"/$vault","from":"erbstueck","to":"erbe"}"""),
        ["POST /api/tags/rename"] = Theirs(body: """{"path":"/$vault","from":"erbstueck","to":"erbe","plan":"p"}"""),
        ["POST /api/replace/preview"] = Theirs(body: """{"path":"/$vault","find":"Quittenmus","replace":"x","regex":false,"ignoreCase":false,"word":false}"""),
        ["POST /api/replace"] = Theirs(body: """{"path":"/$vault","find":"Quittenmus","replace":"x","regex":false,"ignoreCase":false,"word":false,"plan":"p","notes":["/$vault/$note"]}"""),
        ["GET /api/graph/"] = Own().Named("?vault=$vault").Named(200, "an empty graph, as of any folder or tag without a note", "?path=/$vault/Briefe", "?tag=$tag"),
        ["GET /api/graph/local"] = Theirs("?path=/$vault/$note"),
        ["GET /api/graph/node"] = Theirs("?path=/$vault/$note"),
        ["GET /api/graph/paths"] = Theirs("?from=/$vault/$note&to=/$vault/$note2"),
        ["GET /api/graph/similarity"] = Theirs("?path=/$vault/$note"),
        ["GET /api/calendar/whats-on"] = Own(),
        ["GET /api/write-activity"] = Own().Named("?vault=$vault"),
        ["GET /api/vault-events"] = Own().Naming("she is told that Ada ended her membership"),
        ["GET /api/jobs/"] = Own(),
        ["GET /api/jobs/{kind}/{vault}/files"] = Theirs("kind=semantic-search").Also("kind=drive&vault=$drive"),
        ["POST /api/jobs/semantic-search/{vault}/retry"] = Theirs(body: "{}"),
        ["GET /api/watches/"] = Own(),
        ["PUT /api/watches/{vault}/{**path}"] = Theirs(body: """{"kind":"note"}""").Also("path=Briefe", """{"kind":"folder"}"""),
        ["DELETE /api/watches/{vault}/{**path}"] = Theirs("?kind=note"),
        ["POST /api/watches/seen/{vault}/{**path}"] = Theirs(),
        ["GET /api/export"] = Own("?vault=$mine&ticket=$ticket").Unproven("a ZIP file, of the vaults the caller names").Named("?vault=$vault&ticket=$ticket", "?vault=$mine&vault=$vault&ticket=$ticket"),
        ["POST /api/export/ticket"] = Own(body: """{"password":"$password"}""").Unproven("a random ticket of the caller's"),
        ["GET /api/embeddings"] = Own().Unproven("the server's providers and the caller's key: no words"),
        ["POST /api/console/"] = Theirs(body: """{"call":"cd","path":"/$vault/Briefe"}""").Answering(200, "says in words that there is no such directory; its commands are asked by the table below as well"),

        // Sharing.
        ["POST /api/vaults/{vault}/invitations"] = Theirs(body: """{"label":"Frida","role":"read","password":"$password","confirm":true}"""),
        ["GET /api/vaults/{vault}/memberships/{id}"] = Theirs("id=$membership").Crossed("id=$membership"),
        ["POST /api/vaults/{vault}/memberships/{id}/confirm"] = Theirs("id=$invitation", "{}").Crossed("id=$invitation", "{}"),
        ["POST /api/vaults/{vault}/memberships/{id}/decline"] = Theirs("id=$invitation", "{}").Crossed("id=$invitation", "{}"),
        ["DELETE /api/vaults/{vault}/memberships/{id}"] = Theirs("id=$invitation").Crossed("id=$invitation").Late(),
        ["PUT /api/vaults/{vault}/memberships/{id}/role"] = Theirs("id=$membership", """{"role":"read"}""").Crossed("id=$membership", """{"role":"read"}"""),
        ["POST /api/vaults/{vault}/memberships/{id}/revoke"] = Theirs("id=$membership", "{}").Crossed("id=$membership", "{}").Late(),
        ["PUT /api/memberships/{id}/alias"] = Theirs("id=$ownMembership", """{"alias":"Streuobst"}""").Also("id=$membership", """{"alias":"Streuobst"}""", blind: "Dora's, not Ada's").Lost("id=$former", """{"alias":"Streuobst"}"""),
        ["POST /api/memberships/{id}/provider-seen"] = Theirs("id=$ownMembership", """{"provider":"internal"}""").Lost("id=$former", """{"provider":"internal"}"""),
        ["POST /api/memberships/{id}/leave"] = Theirs("id=$ownMembership", "{}").Also("id=$membership", "{}", blind: "Dora's, not Ada's").Lost("id=$former", "{}").Late(),
        ["GET /api/member-notices"] = Own(),
        ["DELETE /api/member-notices/{id}"] = Theirs("id=$notice"),
        ["GET /api/vaults/{vault}/agent-trust"] = Theirs(),
        ["PUT /api/vaults/{vault}/agent-trust"] = Theirs(body: """{"trusted":true}"""),
        ["PUT /api/vaults/{vault}/agent-trust/trustable"] = Theirs(body: """{"trustable":true}"""),
        ["POST /api/vault-invitations/peek"] = Elsewhere(Secret + "InvitationApiTests"),
        ["POST /api/vault-invitations/accept"] = Elsewhere(Secret + "InvitationApiTests"),

        // Proposals.
        ["GET /api/proposals"] = Own(),
        ["GET /api/proposals/count"] = Own().Unproven("a number"),
        ["GET /api/proposals/{id}"] = Theirs("id=$proposal").Lost("id=$usedProposal"),
        ["GET /api/proposals/{id}/file"] = Theirs("id=$proposal").Unproven("only a proposed upload has a file: DriveProposalsTests"),
        ["POST /api/proposals/{id}/approve"] = Theirs("id=$proposal", """{"revision":1,"seen":[]}""").Lost("id=$usedProposal", """{"revision":1,"seen":[]}"""),
        ["POST /api/proposals/{id}/reject"] = Theirs("id=$proposal", "{}").Lost("id=$usedProposal", "{}").Late(),

        // Publishing.
        ["GET /api/publications"] = Own(),
        ["GET /api/vaults/{vault}/publications"] = Theirs(),
        ["GET /api/publications/{vault}/{**path}"] = Theirs(),
        ["GET /api/publication-previews/{vault}/{**path}"] = Theirs("?depth=1"),
        ["POST /api/publications/{vault}/{**path}"] = Theirs("path=$note2", "{}"),
        ["PUT /api/publications/{vault}/{**path}"] = Theirs(body: "{}"),
        ["PATCH /api/publications/{vault}/{**path}"] = Theirs(body: """{"auto":false}"""),
        ["PUT /api/publication-expiry/{vault}/{**path}"] = Theirs(body: """{"expiresAt":"2037-01-01T00:00:00Z"}"""),
        ["PUT /api/publication-password/{vault}/{**path}"] = Theirs(body: """{"readerPassword":"ein langes Wort"}"""),
        ["PUT /api/unpublishable/{vault}/{**path}"] = Theirs("path=$note2", "{}"),
        ["DELETE /api/unpublishable/{vault}/{**path}"] = Theirs("path=$note2"),
        ["DELETE /api/publications/{vault}/{**path}"] = Theirs(),
        ["GET /api/s/"] = Elsewhere(Secret + "ReaderApiTests"),
        ["POST /api/s/"] = Elsewhere(Secret + "ReaderApiTests"),
        ["GET /api/s/files/{index}"] = Elsewhere(Secret + "ReaderApiTests"),
        ["POST /api/s/ai-links"] = Elsewhere(Secret + "AiLinkApiTests"),
        ["GET /s"] = Everyones("the reader's page, the same for every link"),
        ["HEAD /s"] = Everyones("the reader's page, the same for every link"),
        ["GET /s/t/{token}"] = Elsewhere(Secret + "AiLinkApiTests"),
        ["HEAD /s/t/{token}"] = Elsewhere(Secret + "AiLinkApiTests"),
        ["GET /s/t/{token}/files/{index}"] = Elsewhere(Secret + "AiLinkApiTests"),
        ["HEAD /s/t/{token}/files/{index}"] = Elsewhere(Secret + "AiLinkApiTests"),
        ["* /s/t/{**path}"] = Everyones("answers 404"),

        // Skills.
        ["GET /api/skills/"] = Own(),
        ["GET /api/skills/find"] = Own("?q=Kellerassel").Named("?q=Kellerassel&as=$key", "?q=Kellerassel&as=$connection"),
        ["GET /api/skills/shared"] = Own(),
        ["GET /api/skills/zip"] = Theirs("?path=/$skill&ticket=$ticket"),
        ["POST /api/skills/copy"] = Theirs(body: """{"from":"/$skill","to":"$mine"}""").Also("", """{"from":"system:create-skill","to":"$vault"}"""),
        ["POST /api/skills/move"] = Theirs(body: """{"from":"/$skill","to":"$mine"}""").Late(),
        ["POST /api/skills/shared"] = Theirs(body: """{"path":"/$skill"}"""),
        ["POST /api/skills/shared/{id}/update"] = Theirs("id=$sharedSkill", "{}"),
        ["DELETE /api/skills/shared/{id}"] = Theirs("id=$sharedSkill").Late(),
        ["POST /api/skills/updates/check"] = Elsewhere("asks GitHub about the caller's own installed skills; it takes no id: SkillUpdateCheckTests"),
        ["GET /api/skills/updates/review"] = Theirs("?path=/$skill"),
        ["POST /api/skills/updates/take"] = Theirs(body: """{"path":"/$skill","hash":"$hash"}"""),
        ["POST /api/skills/updates/skip"] = Theirs(body: """{"path":"/$skill","hash":"$hash"}"""),
        ["POST /api/skills/add"] = Theirs(body: """{"code":"$skillCode","vault":"$vault"}"""),
        ["POST /api/skills/add/preview"] = Elsewhere(Secret + "AddSkillTests"),
        ["POST /api/skills/install"] = Elsewhere("reads a public repository into a vault the caller names, by the same way as POST /api/skills/add: MarketplaceApiTests"),
        ["GET /api/skills/marketplaces"] = Own().Unproven("the caller's own list of public repositories"),
        ["GET /api/skills/marketplaces/{owner}/{repo}"] = Everyones("a public repository"),
        ["GET /api/skills/marketplaces/{owner}/{repo}/skill"] = Everyones("a public repository"),
        ["POST /api/skills/marketplaces"] = Elsewhere("the caller's own list of public repositories: MarketplaceApiTests"),
        ["DELETE /api/skills/marketplaces/{owner}/{repo}"] = Elsewhere("the caller's own list of public repositories: MarketplaceApiTests"),
        ["GET /api/k/"] = Elsewhere(Secret + "SkillPageApiTests"),
        ["POST /api/k/"] = Elsewhere(Secret + "SkillPageApiTests"),
        ["GET /api/k/zip"] = Elsewhere(Secret + "SkillPageApiTests"),
        ["GET /k"] = Everyones("the skill page, the same for every link"),
        ["HEAD /k"] = Everyones("the skill page, the same for every link"),

        // Drives.
        ["POST /api/drives/connect"] = Elsewhere("tries the address and password the caller typed: DrivesApiTests"),
        ["GET /api/drives/browse"] = Theirs("?connection=$driveConnection").Also("?vault=$drive"),
        ["GET /api/drives/count"] = Theirs("?connection=$driveConnection&folder=/Notes").Also("?vault=$drive&folder=/Notes"),
        ["POST /api/drives"] = Theirs(body: """{"connection":"$driveConnection","name":"Fremd","picks":["/Notes"]}""").Late(),
        ["GET /api/drives/{vault}/settings"] = Theirs("vault=$drive"),
        ["PUT /api/drives/{vault}/picks"] = Theirs("vault=$drive", """{"picks":["/Notes"]}"""),
        ["PUT /api/drives/{vault}/password"] = Theirs("vault=$drive", """{"password":"typed-password-0001"}"""),
        ["PUT /api/drives/{vault}/writing"] = Theirs("vault=$drive", """{"allow":false}""").Late(),
        ["GET /api/drives/{vault}/text/{**path}"] = Theirs("vault=$drive&path=$driveFile"),
        ["GET /api/drives/{vault}/state/{**path}"] = Theirs("vault=$drive&path=$driveFile"),
        ["PUT /api/drives/{vault}/text/{**path}"] = Theirs("vault=$drive&path=$driveFile", """{"text":"x","version":{"eTag":"\"1\"","sha256":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=","bom":false,"crLf":false}}"""),
        ["PUT /api/drives/{vault}/files/{**path}"] = Theirs("vault=$drive&path=Notes/neu.jpg", "bytes"),
        ["DELETE /api/drives/{vault}/files/{**path}"] = Theirs("vault=$drive&path=$drivePhoto&?etag=%221%22"),
        ["POST /api/drives/nextcloud"] = Elsewhere("starts a sign-in at the address the caller typed: NextcloudLoginTests"),
        ["POST /api/drives/nextcloud/{flow}/poll"] = Theirs("flow=$driveFlow", "{}"),
        ["DELETE /api/drives/nextcloud/{flow}"] = Theirs("flow=$driveFlow"),
        ["POST /api/drives/{vault}/nextcloud"] = Theirs("vault=$drive", "{}"),
        ["GET /api/account/drives"] = Own().Unproven("whether this server has drives"),
        ["GET /api/account/drive-versions"] = Own(),
        ["GET /api/account/drive-versions/export"] = Theirs("?ticket=$ticket&vault=$drive"),
        ["GET /api/account/drive-versions/{id}/content"] = Theirs("id=$driveVersion"),
        ["POST /api/account/drive-versions/{id}/restore"] = Theirs("id=$driveVersion", """{"etag":null}"""),
        ["DELETE /api/account/drive-versions/{id}"] = Theirs("id=$driveVersion"),
        ["DELETE /api/account/drive-versions"] = Own().Unproven("takes away the caller's own; Ada's stay, as the documents compared at the end show"),
        ["PUT /api/account/drive-versions/days"] = Own(body: """{"days":60}""").Unproven(Preference),
        ["GET /api/account/drive-writes"] = Own(),
        ["GET /api/account/drive-writes/export"] = Own(),

        // AI actions.
        ["GET /api/ai/"] = Own().Unproven(Preference),
        ["PUT /api/ai/settings"] = Own(body: "{}").Unproven(Preference),
        ["PUT /api/ai/keys/{provider}"] = Own("provider=anthropic", """{"key":"sk-ant-test-key-0099"}""").Unproven(Preference),
        ["DELETE /api/ai/keys/{provider}"] = Own("provider=anthropic").Unproven("takes away the caller's own key"),
        ["GET /api/ai/vaults/{vault}"] = Theirs(),
        ["PUT /api/ai/vaults/{vault}"] = Theirs(body: """{"adult":true}"""),
        ["GET /api/ai/glossary"] = Theirs("?vault=$vault"),
        ["GET /api/ai/prompts"] = Own().Also("?vault=$vault"),
        ["GET /api/ai/prompts/acceptance"] = Theirs("?path=/$vault/$prompt").Answering(400, "its folder is Prompts/ of no vault of the caller's"),
        ["POST /api/ai/prompts/accept"] = Theirs(body: """{"path":"/$vault/$prompt","text":"Berberitzenlikoer.\n"}""").Answering(400, "its folder is Prompts/ of no vault of the caller's"),
        ["GET /api/ai/links"] = Theirs("?vault=$vault&path=$note&version=$noteVersion").Also("?vault=$mine&path=$note&version=$noteVersion", blind: "of another vault than the one it names, for Ada too"),
        ["POST /api/ai/run"] = Theirs(body: """{"vault":"$vault","path":"$note","version":"$noteVersion","action":"summary","level":"quick"}""")
            .Also("", """{"vault":"$mine","path":"$linking","version":"$linkingVersion","action":"summary","level":"quick","links":[{"path":"/$vault/$note","version":"$noteVersion"}]}""", answers: 400, blind: "linked notes are of the note's own vault, for Ada too")
            .Also("", """{"vault":"$mine","path":"$own","version":"$ownVersion","action":"prompt","level":"quick","prompt":{"path":"/$vault/$prompt"}}""", answers: 400),
        ["POST /api/ai/describe"] = Theirs(body: """{"vault":"$vault","path":"$file","version":"$fileVersion","level":"quick","language":"en"}"""),
        ["POST /api/ai/documents"] = Theirs(body: """{"vault":"$vault","path":"$pdf","version":"$pdfVersion","first":1,"last":2,"level":"quick"}"""),
        ["GET /api/ai/documents/{id}"] = Theirs("id=$document").Lost("id=$usedDocument"),
        ["POST /api/ai/documents/{id}/resume"] = Theirs("id=$document", "{}").Lost("id=$usedDocument", "{}"),
        ["POST /api/ai/documents/{id}/accept"] = Theirs("id=$document", """{"form":"note","folder":"/$mine"}""").Lost("id=$usedDocument", """{"form":"note","folder":"/$mine"}"""),
        ["DELETE /api/ai/documents/{id}"] = Theirs("id=$document"),

        // Sources: Wikipedia and Zotero.
        ["GET /api/wikipedia/search"] = Theirs("?q=Quitte&folder=/$vault/Quellen").Answering(400, "its folder is of no vault of the caller's"),
        ["GET /api/wikipedia/meanings"] = Theirs("?lang=de&title=Quitte&folder=/$vault/Quellen").Answering(400, "its folder is of no vault of the caller's"),
        ["POST /api/wikipedia/articles"] = Theirs(body: """{"inputs":["Quitte"],"folder":"/$vault/Briefe"}""").Answering(400, "its folder is of no vault of the caller's"),
        ["POST /api/wikipedia/update"] = Theirs(body: """{"path":"/$vault/$article"}""").Also("", """{"folder":"/$vault/Quellen"}""", answers: 400),
        ["POST /api/wikipedia/main"] = Theirs(body: """{"path":"/$vault/$article","language":"de"}"""),
        ["GET /api/wikipedia/state"] = Theirs("?path=/$vault/$article"),
        ["GET /api/wikipedia/text"] = Theirs("?path=/$vault/$article&lang=de"),
        ["GET /api/account/wikipedia"] = Own().Unproven(Preference),
        ["PUT /api/account/wikipedia"] = Own(body: """{"languages":["de"]}""").Unproven(Preference),
        ["GET /api/account/zotero"] = Own().Unproven(Preference),
        ["PUT /api/account/zotero"] = Elsewhere("asks Zotero about the key the caller typed: ZoteroApiTests"),
        ["DELETE /api/account/zotero"] = Own().Unproven("takes away the caller's own connection"),
        ["GET /api/zotero/search"] = Theirs("?q=Obst&folder=/$vault/Quellen").Answering(400, "its folder is of no vault of the caller's"),
        ["GET /api/zotero/collections"] = Elsewhere("the caller's own Zotero library, by her own key: ZoteroApiTests"),
        ["POST /api/zotero/items"] = Theirs(body: """{"inputs":["ADAITEM1"],"folder":"/$vault/Briefe"}""").Answering(400, "its folder is of no vault of the caller's"),
        ["POST /api/zotero/update"] = Theirs(body: """{"path":"/$vault/$item"}""").Also("", """{"folder":"/$vault/Quellen"}""", answers: 400),
        ["DELETE /api/zotero/items/blocks"] = Theirs("?path=/$vault/$item&library=users/101&key=ADAITEM1").Late(),
        ["GET /api/zotero/state"] = Theirs("?path=/$vault/$item"),
        ["GET /api/zotero/private"] = Theirs("?vault=$vault"),

        // Fetching.
        ["GET /api/account/fetch-sites"] = Own(),
        ["POST /api/account/fetch-sites"] = Own(body: """{"hosts":["bob.example.org"]}""").Unproven("a new site of the caller's"),
        ["PUT /api/account/fetch-sites/any-host"] = Elsewhere("the caller's own switch, off in this server: FetchSitesTests"),
        ["PUT /api/account/fetch-sites/{id}"] = Theirs("id=$fetchSite", """{"hosts":["evil.example.org"]}"""),
        ["DELETE /api/account/fetch-sites/{id}"] = Theirs("id=$fetchSite"),
        ["GET /api/account/fetch-sources"] = Theirs("?path=/$vault/$source"),
        ["POST /api/account/fetch-sources/confirm"] = Theirs(body: """{"path":"/$vault/$source","version":"$noteVersion"}"""),
        ["POST /api/account/fetch-sources/fetch"] = Theirs(body: """{"path":"/$vault/$source","version":"$noteVersion"}"""),
        ["GET /api/account/fetch-sources/list"] = Theirs("?vault=$vault").Answering(200, "no source, as in any vault she doesn't have"),
        ["GET /api/account/filters"] = Theirs("?vault=$vault").Answering(200, "the server's own filters, and none of a vault she doesn't have"),
        ["GET /api/account/fetches"] = Own().Unproven("nothing was fetched here; FetchLogTests"),

        // Ways in: keys, connections, shares, browsers, sessions.
        ["GET /api/keys"] = Own(),
        ["POST /api/keys"] = Theirs(body: """{"name":"k","vaults":{"$vault":"read"}}""").Also("", """{"name":"k","vaults":{"$drive":"read"}}""").Also("", """{"name":"k","vaults":{"$mine":"read"},"publish":["$vault"]}""").Answering(400, NoSuchVault),
        ["PUT /api/keys/{id}/instructions"] = Theirs("id=$key", """{"mode":"hint"}"""),
        ["PUT /api/keys/{id}/fetch"] = Theirs("id=$key", """{"mayFetch":false}"""),
        ["DELETE /api/keys/{id}"] = Theirs("id=$key"),
        ["DELETE /api/key"] = Elsewhere("the key it is sent with, which ends itself: ApiKeyTests"),
        ["GET /api/connections/"] = Own(),
        ["POST /api/connections/"] = Theirs(body: """{"name":"c","vaults":{"$vault":"read"}}""").Answering(400, NoSuchVault),
        ["PUT /api/connections/{id}/vaults"] = Theirs("id=$connection", """{"vaults":{"$mine":"read"}}""").Also("id=$myConnection", """{"vaults":{"$mine":"write","$vault":"read"}}""", answers: 400),
        ["PUT /api/connections/{id}/instructions"] = Theirs("id=$connection", """{"mode":"hint"}"""),
        ["PUT /api/connections/{id}/fetch"] = Theirs("id=$connection", """{"mayFetch":false}"""),
        ["DELETE /api/connections/{id}"] = Theirs("id=$connection").Late(),
        ["GET /api/oauth/requests/{id}"] = Theirs("id=$consent").Telling("the consent page tells a person signed in to another account to change it; the id is 128 random bits, only in the owner's browser: AuthorizeTests"),
        ["POST /api/oauth/requests/{id}/decision"] = Theirs("id=$consent", """{"allow":true}""").Also("id=$consent", """{"allow":false}""", blind: "answered above").Telling("the consent page tells a person signed in to another account to change it; the id is 128 random bits, only in the owner's browser: AuthorizeTests"),
        ["GET /api/dav-shares"] = Own().Naming("the share says which vaults it lost, by their ids"),
        ["POST /api/dav-shares"] = Theirs(body: """{"label":"d","vaults":{"$vault":"read"}}""").Answering(400, NoSuchVault),
        ["DELETE /api/dav-shares/{id}"] = Theirs("id=$davShare"),
        ["GET /api/account/mirror-slots/"] = Own(),
        ["POST /api/account/mirror-slots/"] = Own(body: """{"label":"Browser"}""").Unproven("a new slot of the caller's, with her vaults: a member's case is MirrorSlotsTests"),
        ["POST /api/account/mirror-slots/contact"] = Elsewhere(Secret + "MirrorSlotsTests"),
        ["PUT /api/account/mirror-slots/{id}/label"] = Theirs("id=$mirrorSlot", """{"label":"x"}"""),
        ["POST /api/account/mirror-slots/{id}/remove"] = Theirs("id=$mirrorSlot", "{}"),
        ["DELETE /api/account/mirror-slots/{id}"] = Theirs("id=$mirrorSlot2"),
        ["GET /api/account/credentials"] = Own().Unproven("the days of the caller's own password and recovery key"),
        ["GET /api/sessions"] = Own(),
        ["POST /api/sessions/{id}/end"] = Theirs("id=$session", "{}"),
        ["POST /api/sessions/end-others"] = Own(body: "{}").Unproven("ends the caller's own; Ada's stay, as the documents compared at the end show"),
        ["POST /api/vaults/{vault}/pairing"] = Theirs(body: "{}"),
        ["POST /api/pairing/redeem"] = Elsewhere(Secret + "PairingTests"),
        ["POST /api/ws-ticket"] = Own().Unproven("a random ticket; the vaults it opens are the caller's: HiddenVaultTests, SyncSocketTests"),
        ["GET /api/ws"] = Elsewhere(Secret + "SyncSocketTests"),
        ["PUT /api/agent-upload/{token}"] = Theirs("token=$usedUpload", "bytes").Telling("the URL her own agent was given says that its vault is gone").Unproven("a former member's: Ada has no such thing"),

        // The account itself: named by its session alone.
        ["GET /api/session"] = Own().Unproven("the caller's own name and settings: Ada's name is no mark here"),
        ["POST /api/session"] = Elsewhere(Secret + "SessionTests"),
        ["DELETE /api/session"] = Elsewhere("ends the session it is sent with: SessionTests"),
        ["POST /api/session/confirm"] = Own(body: """{"password":"$password"}""").Unproven("the caller's own password"),
        ["POST /api/join"] = Elsewhere(Secret + "InvitationTests"),
        ["POST /api/invitations/peek"] = Elsewhere(Secret + "InvitationTests"),
        ["POST /api/recover"] = Elsewhere(Secret + "AccountApiTests"),
        ["POST /api/recovery-key"] = Own(body: """{"currentPassword":"$password"}""").Unproven("the caller's own new recovery key"),
        ["POST /api/password"] = Elsewhere("the caller's own password, by the old one: AccountApiTests"),
        ["POST /api/account/delete"] = Own(body: """{"confirm":"$me","password":"$password"}""").Unproven("deletes the caller's own account; Ada's things stay, as the documents compared at the end show").Late(5),
        ["POST /api/account/reencrypt"] = Own(body: """{"password":"$password"}""").Unproven("the caller's own keys").Late(3),
        ["GET /api/account/storage"] = Own(),
        ["GET /api/account/preferences"] = Own().Unproven(Preference),
        ["PUT /api/account/preferences"] = Own(body: """{"askPasswordForDownloads":true}""").Unproven(Preference).Late(),
        ["GET /api/account/settings"] = Own().Unproven(Preference),
        ["PATCH /api/account/settings"] = Own(body: "{}").Unproven(Preference),
        ["GET /api/account/calendar"] = Own().Unproven(Preference),
        ["PUT /api/account/calendar"] = Own(body: """{"zone":"Europe/Vienna"}""").Unproven(Preference),
        ["GET /api/account/favourites"] = Own(),
        ["PUT /api/account/favourites"] = Theirs(body: """{"favourites":[{"kind":"note","vault":"$vault","path":"$note"}],"version":"x"}""").Answering(400, NoSuchVault),
        ["GET /api/account/vault-icons"] = Own(),
        ["PUT /api/account/vault-icons/{vault}"] = Theirs(body: """{"icon":"🍏"}""").Answering(400, NoSuchVault),
        ["DELETE /api/account/skills-notice"] = Own().Unproven(Preference),
        ["GET /api/account/two-factor"] = Own().Unproven(Preference),
        ["POST /api/account/two-factor/setup"] = Own(body: "{}").Unproven("a random secret for the caller"),
        ["POST /api/account/two-factor"] = Elsewhere("the caller's own second factor: TwoFactorTests"),
        ["POST /api/account/two-factor/delete"] = Elsewhere("the caller's own second factor: TwoFactorTests"),
        ["POST /api/account/two-factor/recovery-codes"] = Elsewhere("the caller's own second factor: TwoFactorTests"),
        ["GET /api/account/embeddings-key"] = Own().Unproven(Preference),
        ["PUT /api/account/embeddings-key"] = Elsewhere("the caller's own key, tried at the provider: ByokApiTests"),
        ["DELETE /api/account/embeddings-key"] = Own().Unproven("takes away the caller's own key"),
        ["PUT /api/account/discreet/vaults/{vault}"] = Theirs(body: """{"discreet":true}"""),
        ["PUT /api/account/discreet/open-note"] = Theirs(body: """{"vault":"$vault","path":"$note"}""").Answering(204, "keeps nothing of a vault the session doesn't open: LateSaveTests").Unproven("says nothing to anyone"),
        ["POST /api/account/discreet/hide"] = Own(body: "{}").Unproven("the caller's own session"),
        ["POST /api/account/discreet/reveal"] = Elsewhere("the caller's own session, by her PIN: RevealTests"),
        ["POST /api/account/discreet/pin"] = Elsewhere("the caller's own PIN: DiscreetApiTests"),
        ["GET /api/voice/"] = Own().Unproven(Preference),
        ["GET /api/voice/voices"] = Elsewhere("the provider's voices, by the caller's own key or the server's: VoiceApiTests"),
        ["POST /api/voice/sample"] = Elsewhere("the provider's voices, by the caller's own key or the server's: VoiceApiTests"),
        ["POST /api/voice/speech"] = Elsewhere("speaks the text the caller sends: VoiceApiTests"),
        ["POST /api/voice/token"] = Elsewhere("a token for the caller's own dictation: VoiceApiTests"),
        ["PUT /api/voice/key"] = Elsewhere("the caller's own key, tried at the provider: VoiceApiTests"),
        ["DELETE /api/voice/key"] = Own().Unproven("takes away the caller's own key"),

        // The admin's: for a person who is none, whatever they name.
        ["GET /api/admin/access-requests/"] = Admin,
        ["GET /api/admin/deletions"] = Admin,
        ["GET /api/admin/invitations"] = Admin,
        ["GET /api/admin/providers/"] = Admin,
        ["GET /api/admin/providers/users/{id}"] = Admin,
        ["GET /api/admin/server"] = Admin,
        ["GET /api/admin/users"] = Admin,
        ["GET /api/admin/voice/"] = Admin,
        ["DELETE /api/admin/invitations/{id}"] = Admin,
        ["DELETE /api/admin/providers/connections/{id}"] = Admin,
        ["DELETE /api/admin/providers/connections/{id}/key"] = Admin,
        ["DELETE /api/admin/providers/connections/{id}/rows/{cap}/key"] = Admin,
        ["PATCH /api/admin/providers/connections/{id}"] = Admin,
        ["PATCH /api/admin/users/{id}"] = Admins("""{"active":true}"""),
        ["POST /api/admin/access-requests/decline-all"] = Admin,
        ["POST /api/admin/access-requests/{id}/decline"] = Admin,
        ["POST /api/admin/access-requests/{id}/invite"] = Admin,
        ["POST /api/admin/deletions/repeat"] = Admins("""{"password":"$password"}"""),
        ["POST /api/admin/invitations"] = Admins("""{"role":"user","password":"$password"}"""),
        ["POST /api/admin/providers/connections"] = Admins("""{"type":"anthropic","label":"x"}"""),
        ["POST /api/admin/users/{id}/delete"] = Admins("""{"confirm":"$username","password":"$password"}"""),
        ["POST /api/admin/users/{id}/two-factor/delete"] = Admin,
        ["PUT /api/admin/providers/capabilities/{cap}"] = Admin,
        ["PUT /api/admin/providers/capabilities/{cap}/voice"] = Admin,
        ["PUT /api/admin/providers/connections/{id}/key"] = Admins("""{"key":"sk-ant-test-key-0099"}"""),
        ["PUT /api/admin/providers/connections/{id}/rows/{cap}/key"] = Admins("""{"key":"sk-ant-test-key-0099"}"""),
        ["PUT /api/admin/providers/users/{id}"] = Admin,
        ["PUT /api/admin/voice/users/{id}"] = Admins("""{"characters":"default","minutes":"default"}"""),

        // WebDAV, as the caller's own share.
        ["OPTIONS /dav/{**path}"] = Elsewhere("the methods, the same for every path: DavAuthTests"),
        ["PROPFIND /dav/{**path}"] = Theirs("", headers: Headers(("Depth", "1"))).Also("/dav/$drive", headers: Headers(("Depth", "1")), blind: "WebDAV has no drives, not for Ada either"),
        ["GET /dav/{**path}"] = Theirs(),
        ["HEAD /dav/{**path}"] = Theirs(),
        ["PUT /dav/{**path}"] = Theirs(body: "bytes").Also("/dav/$vault/neu.md", "bytes"),
        ["MKCOL /dav/{**path}"] = Theirs("/dav/$vault/Neu"),
        ["LOCK /dav/{**path}"] = Theirs(body: """<?xml version="1.0"?><D:lockinfo xmlns:D="DAV:"><D:lockscope><D:exclusive/></D:lockscope><D:locktype><D:write/></D:locktype></D:lockinfo>""", headers: Headers(("Depth", "0"))),
        ["UNLOCK /dav/{**path}"] = Theirs(headers: Headers(("Lock-Token", "<opaquelocktoken:00000000-0000-0000-0000-000000000000>"))).Unproven("a lock's token is random, and given to whom took it: DavLockTests"),
        ["PROPPATCH /dav/{**path}"] = Theirs(body: """<?xml version="1.0"?><D:propertyupdate xmlns:D="DAV:"><D:set><D:prop><D:displayname>x</D:displayname></D:prop></D:set></D:propertyupdate>"""),
        ["COPY /dav/{**path}"] = Theirs(headers: Headers(("Destination", Destination + "$mine/c.md"))).Also("/dav/$mine/$own", headers: Headers(("Destination", Destination + "$vault/c.md")), answers: 502, blind: Within),
        ["MOVE /dav/{**path}"] = Theirs("/dav/$vault/$spare7", headers: Headers(("Destination", Destination + "$mine/d.md"))).Also("/dav/$mine/$crate3", headers: Headers(("Destination", Destination + "$vault/d.md")), answers: 502, blind: Within).Late(),
        ["DELETE /dav/{**path}"] = Theirs("/dav/$vault/$spare6").Late(2),
        ["* /dav/{**path}"] = Everyones("answers 405 to any other method"),
        ["OPTIONS /"] = Everyones(),
        ["PROPFIND /"] = Everyones("points WebDAV clients to /dav"),

        // MCP: by its tools and commands, below.
        ["POST /mcp/"] = Own(body: """{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"raw","version":"0"}}}"""),
        ["POST /mcp/c/{id}/"] = Theirs("id=$connection", """{"jsonrpc":"2.0","id":1,"method":"tools/list"}""").Telling("a connection asks an app with another's token to sign in, as OAuth has it; its id is random and opens nothing: ConnectionApiTests"),
        ["* /mcp/{**path}"] = Everyones("answers 405 to any other method"),

        // For everyone, or by a secret of its own.
        ["* /api/{**path}"] = Everyones("answers 404"),
        ["* /assets/{**path}"] = Everyones("the web app's files"),
        ["GET /.well-known/oauth-authorization-server"] = Everyones(),
        ["GET /.well-known/oauth-protected-resource/mcp/c/{id}"] = Elsewhere("answers the same for every id, one that exists or not: DiscoveryTests"),
        ["GET /oauth/authorize"] = Elsewhere("only starts what POST /api/oauth/requests/{id}/decision decides: AuthorizeTests"),
        ["POST /oauth/register"] = Everyones("registers an app"),
        ["POST /oauth/token"] = Elsewhere(Secret + "TokenTests"),
        ["POST /oauth/revoke"] = Elsewhere(Secret + "RefreshTests"),
        ["GET /api/access-requests/"] = Everyones("whether requests are open"),
        ["POST /api/access-requests/"] = Elsewhere("a stranger's own request to the admin: AccessRequestTests"),
        ["POST /api/access-requests/challenge"] = Everyones(),
        ["GET /api/legal"] = Everyones(),
        ["GET /api/openapi.json"] = Everyones(),
        ["GET /api/version"] = Everyones(),
        ["GET /healthz"] = Everyones(),
        ["GET {**path}"] = Everyones("the web app's page"),
        ["HEAD {**path}"] = Everyones("the web app's page"),
    };

    /// <summary>By command of the shell: each probe is a command line, as the caller's API key.</summary>
    public static readonly IReadOnlyDictionary<string, Row> Commands = new Dictionary<string, Row>
    {
        ["ls"] = Own("ls /").Also("ls -l /").Also("ls -a /").Named("ls /$vault", "ls /$vault/Briefe", "ls /$drive"),
        ["ai"] = Own("ai providers").Unproven("the server's providers and the caller's own keys"),
        ["agent-task"] = Theirs("agent-task get $task").Also("agent-task done $task").Also("agent-task create /$vault/$note"),
        ["archive"] = Theirs("archive /$vault/$spare3").Late(),
        ["backlinks"] = Theirs("backlinks /$vault/$note").Also("backlinks --unlinked /$vault/$note"),
        ["blame"] = Theirs("blame /$vault/$note"),
        ["board"] = Theirs("board /$vault"),
        ["calendar"] = Own("calendar notifications").Named("calendar /$vault --month 2037-03", "calendar notifications /$vault", "calendar set /$vault/$note --when 2037-06-06", "calendar move /$vault/$note 2037-06-07", "calendar close /$vault/$note", "calendar reopen /$vault/$note", "calendar unset /$vault/$note"),
        ["callouts"] = Own("callouts").Named("callouts /$vault"),
        ["cat"] = Theirs("cat /$vault/$note").Also("cat --version $noteVersion /$vault/$note").Also("cat --version $noteVersion /$mine/$own", blind: "a version of another note, for Ada too").Also("cat /$mine/$own /$vault/$note").Also("cat /$drive/$driveFile"),
        ["cp"] = Theirs("cp /$vault/$note /$mine/e.md").Also("cp /$mine/$own /$vault/e.md"),
        ["csv"] = Theirs("csv /$vault/$table"),
        ["curl"] = Theirs("curl inspect /$vault/$source").Also("curl /$vault/$source").Also("curl ls /$vault").Also("curl log /$vault").Also("curl log --source /$vault/$source").Also("curl /$vault/$source -o /$mine/x.csv").Also("curl https://ada.example.org/preise.csv --filter /$vault/$filter"),
        ["df"] = Own("df").Named("df /$vault"),
        ["diff"] = Theirs("diff /$vault/$note").Also("diff --checkpoint $checkpoint /$vault/$note").Also("diff /$mine/$own /$vault/$note"),
        ["du"] = Own("du /").Also("du").Named("du /$vault"),
        ["external"] = Theirs("external update /$vault/$article").Also("external search Quitte --to /$vault").Also("external languages", blind: "the caller's own languages").Also("external add Quitte --to /$vault").Also("external unjoin /$vault/$item").Also("external main /$vault/$article de"),
        ["filter"] = Own("filter ls").Named("filter ls /$vault", "filter inspect /$vault/$filter", "filter run /$vault/$filter /$mine/$own", "filter run spikes /$vault/$table", "filter run spikes /$mine/Kisten.csv -o /$vault/x.csv"),
        ["graph"] = Own("graph --hubs").Also("graph --orphans").Also("graph --unresolved").Named("graph /$vault/$note", "graph --path /$vault/$note /$vault/$note2", "graph --hubs /$vault"),
        ["handoff"] = Own("handoff ls").Named("handoff ls /$vault", "handoff done /$vault/$note2"),
        ["head"] = Theirs("head /$vault/$note"),
        ["help"] = Everyones(),
        ["history"] = Own("history /").Named("history /$vault", "history /$vault/$note", "history /$drive"),
        ["html"] = Theirs("html /$vault/$markup body"),
        ["img"] = Theirs("img /$vault/$file"),
        ["jobs"] = Own("jobs").Unproven("names a vault only while something runs or failed: JobsApiTests").Named("jobs /$vault"),
        ["links"] = Theirs("links /$vault/$note").Also("links /$mine/$linking", blind: "the caller's own note, with links to Ada's"),
        ["lscp"] = Own("lscp").Also("lscp /").Named("lscp /$vault"),
        ["mkcp"] = Theirs("mkcp /$vault Neu"),
        ["mkdir"] = Theirs("mkdir /$vault/Neu"),
        ["mv"] = Theirs("mv /$vault/$spare4 /$mine/f.md").Also("mv /$mine/$crate1 /$vault/f.md").Late(),
        ["outline"] = Theirs("outline /$vault/$note"),
        ["pdf"] = Theirs("pdf info /$vault/$pdf").Also("pdf /$vault/$pdf"),
        ["pdfimages"] = Theirs("pdfimages --list /$vault/$pdf").Also("pdfimages /$vault/$pdf /$mine/Bilder/"),
        ["publish"] = Own("publish ls").Named("publish ls /$vault", "publish add /$vault/$note2", "publish add --dry-run /$vault/$note2", "publish update /$vault/$note", "publish auto /$vault/$note on", "publish expires /$vault/$note never", "publish rm /$vault/$note"),
        ["query"] = Own("query ls").Also("query properties").Named("query ls /$vault", "query inspect /$vault/$query", "query check /$vault/$query", "query execute /$vault/$query", "query properties /$vault", "query properties set mood text /$vault"),
        ["restore"] = Theirs("restore /$vault/$trashed").Also("restore --checkpoint $checkpoint /$vault").Also("restore --checkpoint $checkpoint --plan p /$vault"),
        ["rg"] = Own("rg Quittenmus").Also("rg Quittenmus /").Named("rg --tag $tag . /", "rg Quittenmus /$vault", "rg . /$drive"),
        ["rm"] = Theirs("rm /$vault/$spare5").Also("rm /$drive/$drivePhoto").Late(2),
        ["rmcp"] = Theirs("rmcp /$vault $checkpoint2").Late(),
        ["semsearch"] = Own("semsearch Quittenmus").Also("semsearch --words Quittenmus").Also("semsearch --meaning Geheimrat").Named("semsearch --tag $tag Quittenmus", "semsearch Quittenmus /$vault", "semsearch --outside /$vault Hobel"),
        ["similar"] = Theirs("similar /$vault/$note").Also("similar /$mine/$own /$vault").Also("similar --between /$mine/$own /$vault/$note"),
        ["skills"] = Own("skills ls").Also("skills find Kellerassel").Named("skills ls /$vault", "skills cat /$skill", "skills cat /$skill/SKILL.md", "skills copy create-skill /$vault", "skills check /$skill"),
        ["sort"] = Theirs("sort /$vault/$note"),
        ["tags"] = Own("tags").Also("tags /").Named("tags $tag", "tags /$vault"),
        ["tail"] = Theirs("tail /$vault/$note"),
        ["tasks"] = Own("tasks").Named("tasks /$vault"),
        ["tour"] = Own("tour").Unproven("the caller's vaults by name, and only in passing"),
        ["trash"] = Own("trash").Named("trash /$vault"),
        ["uname"] = Everyones(),
        ["untrusted"] = Own("untrusted ls").Named("untrusted rm $proposal2"),
        ["wc"] = Theirs("wc /$vault/$note"),
        ["xml"] = Theirs("xml /$vault/$markup"),
    };

    /// <summary>By MCP tool: each probe is its arguments, as JSON.</summary>
    public static readonly IReadOnlyDictionary<string, Row> Tools = new Dictionary<string, Row>
    {
        ["sh"] = Everyones("runs the commands of the table above"),
        ["write"] = Theirs("""{"path":"/$vault/$note","content":"x","version":"$noteVersion"}""").Also("""{"path":"/$vault/neu.md","content":"x"}""").Also("""{"path":"/$drive/$driveFile","content":"x"}"""),
        ["edit"] = Theirs("""{"path":"/$vault/$note","version":"$noteVersion","new_text":"x"}""").Also("""{"path":"/$drive/$driveFile","version":"$noteVersion","new_text":"x"}"""),
        ["replace"] = Theirs("""{"path":"/$vault","old_text":"Quittenmus","new_text":"x"}""").Also("""{"path":"/$vault","old_text":"Quittenmus","new_text":"x","plan":"p"}"""),
        ["upload"] = Theirs("""{"path":"/$vault/neu.png"}""").Also("""{"path":"/$vault/$file","version":"$fileVersion"}"""),
        ["board"] = Theirs("""{"vault":"$vault","action":"add","title":"Karte","column":"Backlog"}""").Also("""{"vault":"$vault","action":"move","card":"$card","column":"Done"}""").Also("""{"vault":"$vault","action":"update","card":"$card","due":"2037-04-01"}""")
            .Also("""{"vault":"$vault","action":"create"}""").Also("""{"vault":"$vault","action":"rename_column","from":"Backlog","to":"Lager"}"""),
    };
}
