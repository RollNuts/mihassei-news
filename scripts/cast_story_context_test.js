"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const context = require("./cast_story_context.js");

const BRIEF = "docs/DAILY_EDITORIAL_BRIEF.md", WEEKLY = BRIEF + "#weekly-stock-handoff";
const NOW = "2026-11-18T09:10:00+09:00";
const SHA = n => n.toString(16).padStart(64, "0");
const persona = { occupation: "取材担当", casting_specialty: "体験取材", first_person: "私",
  personality: "マイペース", voice: "短く柔らかく", likes: ["水辺"], weakness: "寄り道する" };
function fixture() {
  const id = "nagino-saya", slug = "november-saya-test";
  const issue = { slug, model_id: id, issue_sha256: SHA(100), state: "published",
    published_at: "2026-11-17T12:00:00+09:00", setting: { year: 2031, month: 11 },
    model_snapshot: { id, age: 27, fictional: true, master: { sha256: SHA(99) } }, shots: [], images: {} };
  for (let n = 1; n <= 10; n++) {
    const cut = String(n).padStart(2, "0");
    issue.shots.push({ id: cut, alt: "水辺で立ち止まる本人。" });
    issue.images[cut] = { path: "assets/generated/photo-issue-" + slug + "-" + cut + ".jpg",
      sha256: SHA(n), review: { decision: "accepted", issue_sha256: issue.issue_sha256,
        image_sha256: SHA(n), master_sha256: SHA(99), cut_id: cut, reviewed_at: "2026-11-17T11:00:00+09:00" } };
  }
  const catalog = { schema_version: 1,
    models: [{ id, name: "凪野さや", age: 27, fictional: true, character: structuredClone(persona),
      body_profile: { private_numbers: "must not be copied" }, appearance: "not needed for a daily post" }], issues: [issue] };
  return { catalog, stories: { schema_version: 1, stories: [] }, modelId: id, now: NOW };
}
function story(input, n, date, cut = "01") {
  const issue = input.catalog.issues[0];
  return { id: input.modelId + "-post-" + n, model_id: input.modelId, published_at: date,
    setting: { year: 2031, month: 11 }, text: "寄り道のメモ、その" + n + "。",
    source: { issue_slug: issue.slug, cut_id: cut, image_sha256: issue.images[cut].sha256 } };
}

test("CommonJS and a plain V8 new Function load the same pure helper", () => {
  const input = fixture(), before = JSON.stringify(input);
  const source = fs.readFileSync(path.join(__dirname, "cast_story_context.js"), "utf8");
  const plain = new Function(source + "\nreturn CastStoryContext;")();
  const report = context.build(input);
  assert.deepEqual(plain.build(input), report);
  assert.equal(JSON.stringify(input), before);
  assert.equal(report.verification, "metadata_only");
  assert.equal(report.image_bytes_verified, false);
  assert.equal(report.open_prs, "unknown");
  assert.equal(JSON.stringify(report).includes("private_numbers"), false);
  assert.equal(JSON.stringify(report).includes("appearance"), false);
});

test("returns only three current own posts and actual JST-day duplicate IDs", () => {
  const input = fixture();
  input.stories.stories = [story(input, 1, "2026-11-17T13:00:00+09:00"),
    story(input, 2, "2026-11-17T15:30:00Z", "02"),
    story(input, 3, "2026-11-18T07:16:59.000001+09:00", "03"),
    story(input, 4, "2026-11-18T08:00:00+09:00", "04")];
  const report = context.build(input);
  assert.equal(report.jst_day, "2026-11-18");
  assert.equal(report.today_has_record, true);
  assert.deepEqual(report.today_story_ids, input.stories.stories.slice(1).map(row => row.id));
  assert.deepEqual(report.recent_stories.map(row => row.id), input.stories.stories.slice(1).reverse().map(row => row.id));
  assert.equal(report.photos.length, 5);
  assert.equal(report.photos[0].cut_id, "05", "unused photographs come before recently posted ones");
  assert.deepEqual(context.build(input), report, "selection is deterministic");
});

test("unpublished/future or another person's photos never appear", () => {
  const input = fixture(), own = input.catalog.issues[0];
  const foreign = structuredClone(own), future = structuredClone(own), draft = structuredClone(own);
  foreign.slug = "foreign-issue"; foreign.model_id = "shioba-rio";
  future.slug = "future-issue"; future.published_at = "2026-11-19T00:00:00Z";
  draft.slug = "draft-issue"; draft.state = "draft";
  input.catalog.issues.push(foreign, future, draft);
  const report = context.build(input);
  assert.equal(report.photo_candidate_count, 10);
  assert(report.photos.every(row => row.issue_slug === own.slug));
  own.model_snapshot.id = "shioba-rio";
  assert.equal(context.build(input).photos.length, 0);
});

test("future posts disclose no text/ref but block a second record for the same JST day", () => {
  const input = fixture();
  input.stories.stories.push(story(input, 1, "2026-11-18T20:00:00+09:00"));
  const report = context.build(input);
  assert.equal(report.today_has_record, true);
  assert.equal(report.future_today_record_count, 1);
  assert.deepEqual(report.today_story_ids, []);
  assert.deepEqual(report.recent_stories, []);
});

test("stale review bindings and noncanonical source paths cannot become photo choices", () => {
  const input = fixture(), images = input.catalog.issues[0].images;
  images["01"].review.image_sha256 = SHA(88);
  images["02"].review.issue_sha256 = SHA(89);
  images["03"].review.cut_id = "04";
  images["04"].path = "assets/generated/someone-else.jpg";
  images["05"].review.decision = "rejected";
  images["06"].review.reviewed_at = "2026-11-18T10:00:00+09:00";
  images["07"].review.master_sha256 = SHA(800);
  assert.deepEqual(context.build(input).photos.map(row => row.cut_id), ["08", "09", "10"]);
});

test("stale source text/ref is omitted while its day's recorded duplicate remains visible", () => {
  const input = fixture(), old = story(input, 1, "2026-11-18T07:30:00+09:00");
  old.source.image_sha256 = SHA(500);
  input.stories.stories.push(old);
  const report = context.build(input);
  assert.deepEqual(report.recent_stories, []);
  assert.equal(report.excluded_story_record_count, 1);
  assert.deepEqual(report.today_story_ids, [old.id]);
});

test("unknown/nonadult creators and duplicate identities fail closed", () => {
  const input = fixture();
  assert.throws(() => context.build({ ...input, modelId: "unknown" }), /Unknown/);
  input.catalog.models[0].age = 19;
  assert.throws(() => context.build(input), /adult/);
  input.catalog.models[0].age = 27;
  input.catalog.models.push(structuredClone(input.catalog.models[0]));
  assert.throws(() => context.build(input), /adult/);
});

test("timestamps reject missing timezone, nonexistent calendar dates and invalid offsets", () => {
  for (const now of [undefined, "2026-11-18T09:00:00", "2026-02-30T00:00:00Z",
    "2026-11-18T24:00:00Z", "2026-11-18T00:00:00+25:00", "2026-11-18T00:00:00+09:70"])
    assert.throws(() => context.build({ ...fixture(), now }), /timestamp/);
  const input = fixture();
  input.catalog.issues[0].published_at = "invalid";
  assert.throws(() => context.build(input), /timestamp/);
  const next = fixture();
  next.stories.stories.push(story(next, 1, "2026-02-30T12:00:00Z"));
  assert.throws(() => context.build(next), /timestamp/);
  const badReview = fixture();
  badReview.catalog.issues[0].images["01"].review.reviewed_at = "not-a-date";
  assert.throws(() => context.build(badReview), /timestamp/);
});

test("same source bytes are offered once, and all accepted photo references stay exact", () => {
  const input = fixture(), issue = input.catalog.issues[0], photos = context.build(input).photos;
  const second = structuredClone(issue);
  second.slug = "another-saya-issue";
  for (const cut of Object.keys(second.images))
    second.images[cut].path = "assets/generated/photo-issue-" + second.slug + "-" + cut + ".jpg";
  input.catalog.issues.push(second);
  assert.equal(context.build(input).photo_candidate_count, 10);
  for (const photo of photos) {
    assert.equal(photo.path, issue.images[photo.cut_id].path);
    assert.equal(photo.image_sha256, issue.images[photo.cut_id].sha256);
    assert.equal(photo.issue_sha256, issue.issue_sha256);
    assert.equal(photo.alt, issue.shots.find(row => row.id === photo.cut_id).alt);
    assert.equal(photo.url, "/photo/weekly/" + issue.slug + "/" + photo.cut_id + ".jpg?v=" + photo.image_sha256.slice(0, 12));
  }
});

test("malformed schemas, duplicate cuts and duplicate own story IDs fail closed", () => {
  const input = fixture();
  assert.throws(() => context.build({ ...input, stories: [] }), /inputs/);
  input.catalog.issues[0].shots.push(input.catalog.issues[0].shots[0]);
  assert.throws(() => context.build(input), /cut/);
  const next = fixture(), post = story(next, 1, "2026-11-18T07:30:00+09:00");
  next.stories.stories.push(post, structuredClone(post));
  assert.throws(() => context.build(next), /story ID/);
});

test("real catalogs produce only each adult's small whitelisted context", () => {
  const root = path.join(__dirname, ".."), catalog = JSON.parse(fs.readFileSync(path.join(root, "content/photo_issues.json"), "utf8"));
  const stories = JSON.parse(fs.readFileSync(path.join(root, "content/photo_stories.json"), "utf8"));
  for (const model of catalog.models) {
    const report = context.build({ catalog, stories, modelId: model.id, now: NOW });
    assert.equal(report.model.id, model.id);
    assert.equal(report.photos.length, 5);
    assert(report.recent_stories.length <= 3);
    for (const photo of report.photos) {
      const issue = catalog.issues.find(row => row.slug === photo.issue_slug);
      assert.equal(issue.model_id, model.id);
      assert.equal(issue.images[photo.cut_id].sha256, photo.image_sha256);
    }
  }
});

const REF = "e1ba82ef867f547039c766e20ed8c2c6c50e21d1";
const handoffHeading = '<a id="weekly-stock-handoff"></a>\n\n- **第3号** — 掲載順';
const sayaHandoff = "- **[凪野さや](https://veripsa.com/photo/models/nagino-saya/)** — 原本07の受渡し。";
function reader(input, wrap = value => value) {
  const storyPath = "content/photo_stories/" + input.modelId + ".json";
  const calls = [], blobs = { [BRIEF]: "d".repeat(40), [storyPath]: "c".repeat(40), "content/photo_issues.json": "a".repeat(40), "content/photo_stories.json": "b".repeat(40) };
  return { calls, blobs, fetchFile: async args => {
    calls.push(args);
    if (args.path === BRIEF) {
      const content = input.brief ?? [handoffHeading, sayaHandoff].join("\n");
      return wrap({ content, encoding: "utf-8", path: BRIEF, sha: blobs[BRIEF] });
    }
    return wrap({ content: JSON.stringify(args.path === storyPath ? (input.stream || { schema_version: 1, stories: [] }) :
      args.path.endsWith("photo_issues.json") ? input.catalog : input.stories),
      encoding: "utf-8", sha: blobs[args.path], display_title: path.basename(args.path) });
  } };
}

test("read fetches only fixed story, catalog and weekly sources at one immutable ref", async () => {
  const input = fixture();
  for (const wrap of [value => value, value => ({ result: value }),
    value => ({ content: [{ type: "text", text: "Action completed." }], structuredContent: value, isError: false })]) {
    const transport = reader(input, wrap);
    const result = await context.read({ fetchFile: transport.fetchFile, ref: REF, modelId: input.modelId, now: NOW });
    assert.deepEqual(result.source, { repository: "RollNuts/mihassei-news", ref: REF, story_path: "content/photo_stories/" + input.modelId + ".json", weekly_handoff: WEEKLY, blob_shas: transport.blobs });
    assert.deepEqual(result.photos, context.build(input).photos);
    assert.equal(transport.calls.length, 4);
    assert(transport.calls.every(args => args.repository_full_name === "RollNuts/mihassei-news"
      && args.ref === REF && args.encoding === "utf-8" && Object.keys(args).length === 4));
    assert.deepEqual(transport.calls.map(args => args.path), ["content/photo_issues.json", "content/photo_stories.json", result.source.story_path, BRIEF]);
  }
});

test("current creator's own stream participates in the daily duplicate check", async () => {
  const input = fixture(), post = story(input, 1, NOW);
  input.stream = { schema_version: 1, stories: [post] };
  const read = () => context.read({ fetchFile: reader(input).fetchFile, ref: REF, modelId: input.modelId, now: NOW });
  const report = await read();
  assert.deepEqual(report.today_story_ids, [post.id]);
  post.model_id = "wrong-creator";
  await assert.rejects(read(), /another model/);
});

test("read fails closed for provider errors, unsupported encodings and incomplete metadata", async () => {
  const input = fixture();
  for (const wrap of [value => ({ isError: true, structuredContent: value }),
    value => ({ error_code: "PERMISSION_DENIED", result: value }),
    value => ({ result: { isError: true, structuredContent: value } }),
    value => ({ ...value, encoding: "base64" }), value => ({ ...value, encoding: "unknown" }),
    value => ({ ...value, sha: "missing" }), value => ({ ...value, path: "another-file.json" }),
    value => ({ ...value, content: "{broken" })]) {
    const transport = reader(input, wrap);
    await assert.rejects(context.read({ fetchFile: transport.fetchFile, ref: REF, modelId: input.modelId, now: NOW }));
    assert.equal(transport.calls.length, 4);
  }
  await assert.rejects(context.read({ fetchFile: async () => { throw Error("unavailable"); },
    ref: REF, modelId: input.modelId, now: NOW }), /fetch_file failed/);
});

test("read rejects a moving ref or invalid clock before contacting GitHub", async () => {
  const input = fixture(), transport = reader(input);
  await assert.rejects(context.read({ fetchFile: transport.fetchFile, ref: "main", modelId: input.modelId, now: NOW }), /immutable/);
  await assert.rejects(context.read({ fetchFile: transport.fetchFile, ref: REF, modelId: input.modelId, now: "2026-02-30T00:00:00Z" }), /timestamp/);
  assert.equal(transport.calls.length, 0);
});

test("read works in a plain new Function runtime without Node imports", async () => {
  const input = fixture(), transport = reader(input);
  const plain = new Function(fs.readFileSync(path.join(__dirname, "cast_story_context.js"), "utf8") + "\nreturn CastStoryContext;")();
  const report = await plain.read({ fetchFile: transport.fetchFile, ref: REF, modelId: input.modelId, now: NOW });
  assert.equal(report.model.id, input.modelId);
  assert.equal(report.source.ref, REF);
});

test("daily creator reads both story streams, omits the catalog on a recorded JST day", async () => {
  const input = fixture();
  const past = story(input, 1, "2026-11-17T15:01:00Z");
  const future = story(input, 2, "2026-11-18T12:00:00+09:00");
  input.stream = { schema_version: 1, stories: [future] };
  input.stories.stories = [past];
  const args = { ref: REF, modelId: input.modelId, now: NOW, skipIfRecorded: true };
  const transport = reader(input);
  const result = await context.read({ ...args, fetchFile: transport.fetchFile });
  assert.equal(result.verification, "story_records_only");
  assert.deepEqual(result.weekly_handoff, { status: "found", handoff: "原本07の受渡し。" });
  assert.equal(result.weekly_stock_status, "not_checked");
  assert.equal(result.source.weekly_handoff, WEEKLY);
  assert.equal(result.source.ref, REF);
  assert.equal(result.today_has_record, true);
  assert.deepEqual(result.today_story_ids, [past.id]);
  assert.equal(result.future_today_record_count, 1);
  assert.equal(result.open_prs, "unknown");
  assert.equal(result.image_bytes_verified, false);
  assert.equal(Object.hasOwn(result, "photos"), false);
  assert.deepEqual(transport.calls.map(call => call.path), ["content/photo_stories.json", result.source.story_path, BRIEF]);
  assert.deepEqual(Object.keys(result.source.blob_shas).sort(), transport.calls.map(call => call.path).sort());
  const compactReader = reader(input);
  assert.deepEqual(await context.read({ ...args, fetchFile: compactReader.fetchFile, compactPhotos: true }), result);
  assert.deepEqual(compactReader.calls, transport.calls);

  input.stories.stories = [];
  const futureOnly = await context.read({ ...args, fetchFile: reader(input).fetchFile });
  assert.equal(futureOnly.verification, "story_records_only");
  assert.deepEqual(futureOnly.today_story_ids, []);
  input.stories.stories = [future];
  await assert.rejects(context.read({ ...args, fetchFile: reader(input).fetchFile }), /story ID/);
  input.stories.stories = [];
  await assert.rejects(context.read({ ...args, fetchFile: reader(input, file => ({ ...file, truncated: true })).fetchFile }));
});

test("on a new JST day daily mode returns the same full input without rereading any blob", async () => {
  const input = fixture(), args = { ref: REF, modelId: input.modelId, now: NOW };
  input.stories.stories.push(story(input, 1, "2026-11-17T14:59:59Z"));
  const transport = reader(input);
  const full = await context.read({ ...args, fetchFile: reader(input).fetchFile });
  const daily = await context.read({ ...args, fetchFile: transport.fetchFile, skipIfRecorded: true });
  assert.deepEqual(daily, full);
  assert.equal(daily.today_has_record, false);
  assert.equal(daily.weekly_stock_status, "not_checked");
  assert.deepEqual(daily.weekly_handoff, { status: "found", handoff: "原本07の受渡し。" });
  assert.equal(transport.calls.length, 4);
  assert.equal(new Set(transport.calls.map(call => call.path)).size, 4);
  assert(transport.calls.every(call => call.ref === REF));
});

test("compact candidates keep the same order and recover the selected location without another read", async () => {
  const input = fixture(), args = { ref: REF, modelId: input.modelId, now: NOW, skipIfRecorded: true };
  input.stories.stories.push(story(input, 1, "2026-11-17T13:00:00Z", "03"));
  const [first, second] = [reader(input), reader(input)];
  const full = await context.read({ ...args, fetchFile: first.fetchFile });
  const compact = await context.read({ ...args, fetchFile: second.fetchFile, compactPhotos: true });
  const photos = full.photos.map(({ issue_slug, cut_id, image_sha256, alt, setting }) =>
    ({ issue_slug, cut_id, image_sha256, alt, setting }));
  assert.deepEqual(compact, { ...full, photos });
  for (const [i, photo] of compact.photos.entries()) {
    assert.deepEqual(context.photoLocation(photo), { path: full.photos[i].path, url: full.photos[i].url });
  }
  assert.deepEqual(second.calls, first.calls);
  const photo = compact.photos[0];
  assert.throws(() => context.photoLocation({ ...photo, issue_slug: "../another" }), /photo reference/);
  assert.throws(() => context.photoLocation({ ...photo, cut_id: "00" }), /photo reference/);
  assert.throws(() => context.photoLocation({ ...photo, image_sha256: "missing" }), /photo reference/);
});

test("weekly handoffs read one fixed brief and return only the matching bold person's bullet", async () => {
  const content = [
    "- **月城れな** — earlier unrelated note",
    '<a id="weekly-stock-handoff"></a>', "",
    "- **第3号** — 月城れな and 汐羽りお in the issue summary",
    "- **月城れな** — 本人の[写真引継ぎ](photo-plan)を確認。",
    "- **桐谷すみれ** — 月城れなの名前が出ても選ばない。",
    "- **汐羽りおの繰越** — 次号用の候補を使う。", "",
    "- **月城れな** — 後段の通常引継ぎ " + "x".repeat(2048),
    "- **凪野さや** — 後段でのみ登場。"
  ].join("\r\n");
  for (const [modelName, handoff] of [
    ["月城れな", "本人の[写真引継ぎ](photo-plan)を確認。"], ["汐羽りお", "次号用の候補を使う。"], ["凪野さや", undefined]
  ]) {
    let calls = 0;
    const result = await context.readWeeklyHandoff({ ref: REF, modelName, fetchFile: async args => {
      calls++;
      assert.deepEqual(args, { repository_full_name: "RollNuts/mihassei-news", ref: REF, path: BRIEF, encoding: "utf-8" });
      return { structuredContent: { result: { path: BRIEF, encoding: "utf-8", sha: "a".repeat(40), content } } };
    } });
    assert.equal(calls, 1);
    assert.equal(result.handoff, handoff);
    assert.equal(result.status, handoff ? "found" : "not_listed");
    assert.equal(result.weekly_stock_status, "not_checked");
    assert.equal(result.source.weekly_handoff, WEEKLY);
    assert.equal(result.source.blob_sha, "a".repeat(40));
    assert.equal(result.source.ref, REF);
    assert(!JSON.stringify(result).includes("通常引継ぎ"));
  }
});

test("unreadable, unrecognized and ambiguous weekly handoffs never imply empty stock", async () => {
  const anchor = '<a id="weekly-stock-handoff"></a>', heading = "- **第3号** — 掲載順", row = "- **汐羽りお** — 写真の受取";
  const file = content => ({ path: BRIEF, encoding: "utf-8", sha: "a".repeat(40), content });
  for (const [reply, reason] of [
    [{ isError: true }, "weekly_file_unavailable"], [{ ...file(row), truncated: true }, "weekly_file_unavailable"],
    [file(row), "weekly_section_unverified"], [file([anchor, anchor, heading, row].join("\n")), "weekly_section_unverified"],
    [file([anchor, row].join("\n")), "weekly_section_unverified"], [file([anchor, heading, ""].join("\n")), "weekly_section_unverified"],
    [file([anchor, heading, row, "- **汐羽りおの繰越** — 同じ本人"].join("\n")), "duplicate_model_handoff"],
    [file([anchor, heading, row + "x".repeat(1500)].join("\n")), "invalid_model_handoff"]
  ]) {
    const result = await context.readWeeklyHandoff({ ref: REF, modelName: "汐羽りお", fetchFile: async () => reply });
    assert.equal(result.status, "unverified");
    assert.equal(result.reason, reason);
    assert.equal(result.weekly_stock_status, "not_checked");
    assert.equal(result.handoff, undefined);
  }
  await assert.rejects(context.readWeeklyHandoff({ ref: "main", modelName: "汐羽りお", fetchFile: () => assert.fail() }), /immutable/);
});

test("daily handoffs use only this profile ID and a weekly failure leaves the story usable", async () => {
  const input = fixture(), args = { ref: REF, modelId: input.modelId, now: NOW, skipIfRecorded: true };
  const other = "- **[汐羽りお](https://veripsa.com/photo/models/shioba-rio/)の繰越** — 凪野さやと別件。";
  for (const [rows, expected] of [
    [[other], { status: "not_listed" }],
    [[sayaHandoff, other], { status: "found", handoff: "原本07の受渡し。" }],
    [[sayaHandoff, sayaHandoff], { status: "unverified", reason: "duplicate_model_handoff" }],
    [["- **凪野さや** — 引継ぎ。"], { status: "found", handoff: "引継ぎ。" }],
    [[sayaHandoff, "- **凪野さやの繰越** — 同じ本人。"], { status: "unverified", reason: "duplicate_model_handoff" }],
    [[sayaHandoff, sayaHandoff.replace("nagino-saya", "shioba-rio")], { status: "unverified", reason: "duplicate_model_handoff" }],
    [[sayaHandoff.replace("veripsa.com", "invalid.example")], { status: "unverified", reason: "weekly_creator_unverified" }]
  ]) {
    input.brief = [handoffHeading, ...rows].join("\n");
    for (const stories of [[], [story(input, 1, NOW)]]) {
      input.stories.stories = stories;
      const report = await context.read({ ...args, fetchFile: reader(input).fetchFile });
      assert.deepEqual(report.weekly_handoff, expected);
      assert.equal(report.today_has_record, stories.length > 0);
      assert.equal(report.weekly_stock_status, "not_checked");
    }
  }
  const transport = reader(input, file => file.path === BRIEF ? { isError: true } : file);
  const unavailable = await context.read({ ...args, fetchFile: transport.fetchFile });
  assert.deepEqual(unavailable.weekly_handoff, { status: "unverified", reason: "weekly_file_unavailable" });
  assert.equal(unavailable.source.blob_shas[BRIEF], undefined);
  assert.equal(unavailable.today_has_record, true);
});

test("display names and profile IDs find the same carryover in linked handoffs", async () => {
  const input = fixture();
  input.brief = [handoffHeading, "- **[汐羽りお](https://veripsa.com/photo/models/shioba-rio/)の繰越** — 次号用に06を確認。"].join("\n");
  for (const owner of [{ modelName: "汐羽りお" }, { modelId: "shioba-rio" }]) {
    const report = await context.readWeeklyHandoff({ ...owner, ref: REF, fetchFile: reader(input).fetchFile });
    assert.equal(report.status, "found");
    assert.equal(report.handoff, "次号用に06を確認。");
  }
});

test("weekly profile links assign each real handoff to its named creator", async () => {
  const root = path.join(__dirname, "..");
  const catalog = JSON.parse(fs.readFileSync(path.join(root, "content/photo_issues.json"), "utf8"));
  const content = fs.readFileSync(path.join(root, BRIEF), "utf8");
  const fetchFile = async ({ path }) => ({ path, content: path === BRIEF ? content : JSON.stringify(catalog),
    encoding: "utf-8", sha: REF });
  for (const { id, name } of catalog.models) {
    const byId = await context.readWeeklyHandoff({ fetchFile, ref: REF, modelId: id });
    const byName = await context.readWeeklyHandoff({ fetchFile, ref: REF, modelName: name });
    assert.notEqual(byId.status, "unverified", id);
    assert.equal(byId.status, byName.status, name);
    assert.equal(byId.handoff, byName.handoff, name);
  }
});


test("mixed legacy and linked weekly assignments share the catalog read on both daily paths", async () => {
  const input = fixture(), args = { ref: REF, modelId: input.modelId, now: NOW, skipIfRecorded: true };
  input.brief = [handoffHeading, "- **汐羽りおの繰越** — 他の本人。", sayaHandoff].join("\n");
  for (const stories of [[], [story(input, 1, NOW)]]) {
    input.stories.stories = stories;
    const transport = reader(input);
    const report = await context.read({ ...args, fetchFile: transport.fetchFile });
    assert.deepEqual(report.weekly_handoff, { status: "found", handoff: "原本07の受渡し。" });
    assert.equal(transport.calls.filter(row => row.path === "content/photo_issues.json").length, 1);
    assert.equal(report.today_has_record, stories.length > 0);
  }
  const unavailable = reader(input, file => file.display_title === "photo_issues.json" ? { isError: true } : file);
  const result = await context.read({ ...args, fetchFile: unavailable.fetchFile });
  assert.equal(result.today_has_record, true);
  assert.deepEqual(result.weekly_handoff, { status: "unverified", reason: "weekly_creator_unverified" });
});

test("daily story already recorded still checks weekly supply and isolates a broken ledger", async () => {
  const input = fixture();
  input.stories.stories.push(story(input,1,"2026-11-17T15:01:00Z"));
  const opts = {ref:REF,modelId:input.modelId,now:NOW,skipIfRecorded:true,fetchFile:reader(input).fetchFile,
    fetchRepository:async()=>({result:{content:"[]"}}),inspectWeekly:require("./photo_generation_quota.js").inspect};
  const result = await context.read(opts);
  assert.equal(result.today_has_record,true);
  assert.equal(result.weekly_handoff.supply.status,"ledger_not_seen");
  assert.equal(result.weekly_handoff.supply.may_generate,false);
  const failed = await context.read({...opts,inspectWeekly:()=>{throw Error("offline");}});
  assert.equal(failed.today_has_record,true);
  assert.equal(failed.weekly_handoff.supply.next,"recheck_weekly_ledger");
});

function recoveryWorld(library) {
  const input = fixture(), ledger = reader(input);
  const commit = "9".repeat(40), inventory = "8".repeat(40), issue = "november-saya-test";
  const dir = "maintenance/photo-issue-plans/" + issue + "/";
  const file = library ? "library-receipts.json" : "source-inventory-unreceived-20261201.json";
  const link = "https://github.com/RollNuts/mihassei-news/blob/" + commit + "/" + dir + file;
  input.brief = handoffHeading + "\n" + sayaHandoff + "[原本](" + link + ")";
  input.stories.stories.push(story(input,1,"2026-11-17T15:01:00Z"));
  input.catalog.issues[0].images["01"].source_sha256 = SHA(301);
  const chat = "https://chatgpt.com/c/6af86796-53b4-83ee-98e4-6e5509d8ced6";
  const rows = [1,2,3].map(i => ({model_id:input.modelId,source_sha256:SHA(300+i),source_ordinal:i,
    source_bytes:4000,width:1024,height:1536,filename:i+".png",source_filename:i+".png",file_name:i+".png",
    file_id:"file_"+i,library_file_id:"libfile_"+i,status:"succeeded",source_format:"PNG",source_chat_url:chat,
    source_observed_file_id:"file_origin"+i}));
  const owner = {issue,model_id:input.modelId,source_chat_url:chat};
  const records = {
    [file]:{...owner,source_inventory_commit:inventory,source_inventory_path:dir+"original-inventory.json",
      count:3,items:rows,kind:"source_inventory_unreceived"},
    "original-inventory.json":{...owner,items:rows.map(r=>({source_ordinal:r.source_ordinal,sha256:r.source_sha256,
      bytes:r.source_bytes,width:r.width,height:r.height,filename:r.filename,observed_file_id:r.source_observed_file_id}))},
    "source-original-qa.json":{...owner,source_inventory:{commit:inventory,path:dir+"original-inventory.json",source_chat_url:chat},
      items:rows.map(r=>({...r,observed_file_id:r.source_observed_file_id,original_individually_displayed_and_seen:true,
        editorial_status:r.source_ordinal===3?"hold":"usable_reserve"}))}
  };
  const kept = [];
  const run = inspectWeekly => context.read({inspectWeekly,ref:REF,modelId:input.modelId,now:NOW,skipIfRecorded:true,keepOriginals:p=>kept.push(p),
    fetchFile:args=>{
      if (!args.path.startsWith(dir)) return ledger.fetchFile(args);
      const name=args.path.slice(dir.length);
      assert.equal(args.ref,name==="original-inventory.json"?inventory:commit);
      return {encoding:"utf-8",content:JSON.stringify(records[name]),sha:commit,path:args.path};
    }});
  return {run,rows,kept,records,input};
}
test("daily recovery joins immutable Library receipts and reviews, omitting holds, published cuts and private IDs",async()=>{
  const w=recoveryWorld(true), result=await w.run(), originals=result.weekly_handoff.originals;
  assert.equal(result.today_has_record,true);
  assert.equal(originals.next,"materialize_verified_reference");
  assert.equal(originals.count,1);
  assert.equal(originals.image_bytes_verified,false);
  assert.equal(originals.may_generate,false);
  assert.equal(w.kept[0].files[0].file_id,"file_2");
  assert(!JSON.stringify(result).includes("file_2"));
});
test("unreceived inventory gives name hints without making up an ordinal or a Library ID",async()=>{
  const w=recoveryWorld(false);
  w.rows[1].source_ordinal=null;
  const result=await w.run();
  assert.equal(result.weekly_handoff.originals.next,"look_up_original_names");
  assert.equal(result.weekly_handoff.originals.count,2);
  assert.equal(w.kept[0].files[0].source_ordinal,null);
  assert(!("file_id" in w.kept[0].files[0]));
});
test("changed receipt or ambiguous inventory never grants access or breaks story reads",async()=>{
  for(const mutate of [w=>w.rows[1].source_sha256=SHA(78),w=>w.records["source-original-qa.json"].model_id="other",
    w=>w.rows[1].source_ordinal=1,w=>w.rows[1].file_name="../bad.png",w=>w.rows[1].width++,
    w=>w.rows[1].source_chat_url="other",w=>w.input.brief+=w.input.brief.split("[原本]")[1]]) {
    const w=recoveryWorld(true);mutate(w);
    const result=await w.run();
    assert.equal(result.today_has_record,true);
    assert.equal(result.weekly_handoff.originals.status,"unverified");
    assert.deepEqual(w.kept,[]);
  }
});

test("old name-only misses retain hashes without looping or superseding pending work",async()=>{
  const w=recoveryWorld(false), record=w.records["source-inventory-unreceived-20261201.json"];
  Object.assign(record,{current_local_originals_accessible:0,library_exact_file_name_matches:0,github_originals_uploaded:0});
  w.rows.forEach(row=>Object.assign(row,{status:"sources_observed_not_received",observed_file_id:null,library_file_id:null}));
  const read=async next=>(await w.run(()=>({next,may_generate:false}))).weekly_handoff;
  const handoff=await read("check_originals_and_transport");
  assert.equal(handoff.originals.next,"match_new_exports_only");
  assert.equal(handoff.supply.producer_next,"check_stock_then_probe_if_low");
  assert.equal(handoff.supply.may_generate,false);
  assert.equal(w.kept[0].files.length,2);
  for(const next of ["recover_reserved_original","recheck_weekly_ledger","existing_originals_only"])
    assert.equal((await read(next)).supply.producer_next,next);
  record.library_exact_file_name_matches=1;
  assert.equal((await read("check_originals_and_transport")).supply.producer_next,"look_up_original_names");
  assert.equal((await read("recover_reserved_original")).supply.producer_next,"recover_reserved_original");
});

function savedWorld() {
  const input=fixture(), ledger=reader(input), issue=input.catalog.issues[0].slug, commit="b".repeat(40);
  const dir="maintenance/photo-issue-plans/"+issue+"/", path=dir+"handoff.json";
  input.brief=handoffHeading+"\n"+sayaHandoff+"[原本・JPEG照合済み](https://github.com/RollNuts/mihassei-news/blob/"+commit+"/"+path+")";
  input.stories.stories.push(story(input,1,"2026-11-17T15:01:00Z"));
  const published=Object.values(input.catalog.issues[0].images);
  published.forEach((img,i)=>img.source_sha256=SHA(300+i));
  const candidates=Array.from({length:6},(_,i)=>{
    const id="0"+(i+1);
    return {issue,model_id:input.modelId,candidate_number:id,source:{path:dir+"originals/"+id+".png",sha256:SHA(400+i)},
      jpeg:{path:dir+"jpeg/"+id+".jpg",sha256:SHA(500+i)}};
  });
  const data={issue,model_id:input.modelId,candidates,editorial_review:{model_id:input.modelId,
    reviewed_jpeg_count:6,face_and_body_reference_checked:true,selected:[],reserve:candidates.map(r=>r.candidate_number)}};
  const supply={candidate_heads:{[issue]:commit},next:"check_originals_and_transport",may_generate:false};
  const run=async()=>(await context.read({modelId:input.modelId,ref:REF,now:NOW,skipIfRecorded:true,inspectWeekly:()=>supply,
    fetchFile:a=>a.path===path&&a.ref===commit?{encoding:"utf-8",content:JSON.stringify(data),sha:commit,path}:ledger.fetchFile(a)})).weekly_handoff;
  return {data,run,supply,published,issue};
}
test("pinned reserves subtract both original and JPEG matches even after today's story",async()=>{
  const w=savedWorld();
  assert.equal((await w.run()).supply.producer_next,"send_selection_to_editor");
  w.published[0].source_sha256=SHA(400);
  w.published[1].sha256=SHA(501);
  const {reserve,supply}=await w.run();
  assert.deepEqual(reserve.cuts,["03","04","05","06"]);
  assert.equal(reserve.needed_for_six,2);
  assert.equal(reserve.needed_for_ten,6);
  assert.equal(reserve.may_generate,false);
  assert.equal(supply.producer_next,"check_stock_then_probe_if_low");
});
test("changed pin, producer, paths or review cannot silently become a stock count",async()=>{
  for (const mutate of [w=>w.supply.candidate_heads[w.issue]="c".repeat(40),w=>w.data.model_id="other",
    w=>w.data.candidates[0].source.path="other.png",w=>w.data.editorial_review.reserve.push("01"),
    w=>w.data.editorial_review.selected.push({candidate_number:"05"}),w=>w.data.candidates[2].source.sha256=SHA(400)]) {
    const w=savedWorld();mutate(w);
    const {reserve,supply}=await w.run();
    assert.equal(reserve.status,"unverified");
    assert.equal(reserve.needed_for_six,undefined);
    assert.equal(supply.producer_next,"recheck_original_handoff");
  }
});
test("only explicit stock decisions matching both hashes and no hold remain eligible",async()=>{
  const {data,issue,run,supply}=savedWorld();
  delete data.editorial_review;
  const {source,jpeg}=data.candidates[5];
  data.issue_candidate=issue;
  data.sources=[{ordinal:6,raw_sha256:source.sha256,jpeg_sha256:jpeg.sha256,raw_github_path:source.path,jpeg_github_path:jpeg.path}];
  const decision={ordinal:6,raw_sha256:source.sha256,jpeg_sha256:jpeg.sha256,decision:"usable_unpublished_stock"};
  data.post_publication_stock={published_issue:issue,usable_original_ordinals:[6],known_usable_unpublished_count:1,
    near_duplicate_hold_ordinals:[1,5],pending_review_ordinals:[],stock_review:{decisions:[decision]}};
  assert.deepEqual((await run()).reserve.cuts,["06"]);
  data.post_publication_stock.near_duplicate_hold_ordinals.push(6);
  assert.equal((await run()).reserve.status,"unverified");
  data.post_publication_stock.near_duplicate_hold_ordinals.pop();
  decision.jpeg_sha256=SHA(87);
  supply.next="recover_reserved_original";
  assert.equal((await run()).reserve.status,"unverified");
  assert.equal((await run()).supply.producer_next,"recover_reserved_original");
});

test("only a new story gets the weekly PR note, even when the ledger is unavailable", async () => {
  const input = fixture(), ledger = reader(input);
  const opts = {ref:REF,modelId:input.modelId,now:NOW,fetchFile:ledger.fetchFile,
    inspectWeekly:()=>{throw Error("private provider detail");}};
  const report = await context.read(opts);
  assert.match(report.weekly_handoff.pr_note,/近況PR/);
  assert.equal(report.weekly_handoff.supply.may_generate,false);
  assert.ok(report.photos.length > 0);
  assert.ok(!JSON.stringify(report).includes("private provider detail"));
  input.stories.stories.push(story(input,1,"2026-11-17T15:01:00Z"));
  for (const skipIfRecorded of [true,false])
    assert.equal((await context.read({...opts,skipIfRecorded})).weekly_handoff.pr_note,undefined);
});
