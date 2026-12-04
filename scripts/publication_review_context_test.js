"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const test = require("node:test");
const context = require("./publication_review_context.js");
const GIT = n => n.toString(16).padStart(40, "0");
const REF = GIT(1), BASE = GIT(2), REPO = "RollNuts/mihassei-news";
const ARTICLES = "content/articles.json", MARKET = "content/market_bulletins.json";
const clone = value => structuredClone(value);
function news(slug, extra = {}) {
  return { slug, title: "駅前で荷物を受け取る人", summary: "2031年、架空の駅で荷物を受け取った。",
    paragraphs: ["2031年、創作の駅には台車が来た。2031年、係員が箱を渡した。", "受け取った人は箱を持ち帰った。"],
    source: { topic: "SOURCE_SECRET", url: "https://secret.invalid" },
    reader_clarity: { rationale: "AUTHOR_RATIONALE_SECRET" }, ...extra };
}
function market(slug = "2026-11-19-noon") {
  return { slug, title: "日米市場で材料を見比べる", summary: "市場の値動きと材料を比較する。",
    lead: "LEAD_PUBLIC", day: "2026-11-19", published_at: "2026-11-19T12:40:00+09:00",
    slot: "noon", coverage: "investor",
    sections: [{ heading: "HEADING_PUBLIC", paragraphs: ["SECTION_PUBLIC"] }],
    figures: [{ id: "comparison", kind: "composition", title: "FIGURE_PUBLIC", note: "NOTE_PUBLIC",
      unit: "円", observed_at: "2026-11-19T12:00:00+09:00", source_url: "SOURCE_SECRET",
      values: [{ label: "VALUE_PUBLIC", value: 8, state: "実績" }, { label: "比較", value: 2, state: "予想" }],
      total: 10, total_label: "TOTAL_PUBLIC" }],
    conditions: [{ name: "CONDITION_PUBLIC", signal: "追い風", meaning: "MEANING_PUBLIC",
      observed_at: "2026-11-19T12:00:00+09:00", source_url: "SOURCE_SECRET" }],
    picks: [{ name: "PICK_PUBLIC", code: "1234", exchange: "東証", direction: "上昇",
      context: "CONTEXT_PUBLIC", adjustment_note: "ADJUSTMENT_PUBLIC",
      observed_at: "2026-11-19T12:00:00+09:00", previous_close: 10, close: 12,
      currency: "JPY", price_kind: "intraday", market_date: "2026-11-19", previous_market_date: "2026-11-18",
      session_close_at: "2026-11-19T15:30:00+09:00", session_source_url: "SOURCE_SECRET", source_url: "SOURCE_SECRET" }],
    sources: [{ title: "SOURCE_SECRET" }], editorial: { rationale: "AUTHOR_RATIONALE_SECRET" } };
}
function marker(head, extra = {}) {
  return "<!-- publication-finalize\n" + JSON.stringify({ version: 1, kind: "news",
    approved_head: head, authorized_by: "RollNuts", author_run: "chatgpt:author-12345",
    reviewer_run: "chatgpt:reviewer-12345", first_read: "passed", merge_after_ci: true,
    article_sha256: { "new-story": "a".repeat(64) }, ...extra }) + "\n-->";
}
function world() {
  const w = { prs: [], documents: new Map(), files: new Map(), checks: new Map(), runs: new Map(), jobs: new Map(), calls: [], fileCalls: [],
    hook: null, wrap: value => value };
  w.put = (ref, file, value) => w.documents.set(ref + ":" + file, clone(value));
  w.add = (number, file = ARTICLES, added = [news("new-story")]) => {
    const head = GIT(100 + number);
    const pr = { number, state: "open", draft: true, body: "PR_BODY_SECRET", title: "PR_TITLE_SECRET",
      head: { sha: head, repo: { full_name: REPO } }, base: { sha: REF, ref: "main", repo: { full_name: REPO } },
      changed_files: 1, mergeable: true, mergeable_state: "clean" };
    const before = file === ARTICLES ? [news("old-story")] : [];
    w.prs.push(pr);
    w.files.set(number, [{ filename: file, status: "modified" }]);
    w.put(BASE, file, before);
    w.put(REF, file, file === ARTICLES ? [...before, news("main-only-story")] : before);
    w.put(head, file, [...before, ...added]);
    w.checks.set(head, [{ id: number, name: "test", head_sha: head, status: "completed", conclusion: "success" }]);
    const run = { id: number * 1000, path: ".github/workflows/check.yml", event: "pull_request",
      head_sha: head, head_repository: { full_name: REPO }, run_attempt: 1,
      status: "completed", conclusion: "success",
      pull_requests: [{ number, head: { sha: head }, base: { ref: "main", sha: REF } }] };
    w.runs.set(head, [run]);
    w.jobs.set(run.id, [{ id: number * 1000 + 1, name: "test", run_id: run.id, run_attempt: 1,
      head_sha: head, status: "completed", conclusion: "success" }]);
    return pr;
  };
  w.fetchRepository = async args => {
    assert.deepEqual(Object.keys(args), ["url"]);
    const url = new URL(args.url);
    assert.equal(url.origin, "https://api.github.com");
    const route = url.pathname.replace("/repos/" + REPO, "");
    assert(url.pathname.startsWith("/repos/" + REPO + "/"));
    const page = Number(url.searchParams.get("page") || 1);
    w.calls.push({ route, page, search: url.search });
    if (w.hook) {
      const replacement = await w.hook({ route, page, url });
      if (replacement !== undefined) return replacement;
    }
    let value;
    if (route === "/git/ref/heads/main") value = { object: { sha: REF } };
    else if (route === "/pulls") {
      assert.equal(url.searchParams.get("state"), "open");
      assert.equal(url.searchParams.get("base"), "main");
      value = w.prs.slice((page - 1) * 100, page * 100);
    } else if (/^\/pulls\/\d+$/.test(route)) value = w.prs.find(pr => pr.number === Number(route.split("/")[2]));
    else if (/^\/pulls\/\d+\/files$/.test(route)) value = w.files.get(Number(route.split("/")[2])).slice((page - 1) * 100, page * 100);
    else if (route.startsWith("/compare/")) value = { merge_base_commit: { sha: BASE }, files: "not a complete file inventory" };
    else if (route === "/actions/runs") {
      const rows = w.runs.get(url.searchParams.get("head_sha")) || [];
      assert.equal(url.searchParams.get("event"), "pull_request");
      value = { total_count: rows.length, workflow_runs: rows.slice((page - 1) * 100, page * 100) };
    } else if (/^\/actions\/runs\/\d+$/.test(route)) {
      value = [...w.runs.values()].flat().find(run => run.id === Number(route.split("/")[3]));
    } else if (/^\/actions\/runs\/\d+\/jobs$/.test(route)) {
      assert.equal(url.searchParams.get("filter"), "latest");
      const rows = w.jobs.get(Number(route.split("/")[3]));
      value = { total_count: rows.length, jobs: rows.slice((page - 1) * 100, page * 100) };
    }
    else if (route.endsWith("/check-runs")) {
      const rows = w.checks.get(route.split("/")[2]);
      value = { total_count: rows.length, check_runs: rows.slice((page - 1) * 100, page * 100) };
    } else throw Error("Unexpected GET " + route);
    return w.wrap(clone(value));
  };
  w.fetchFile = async args => {
    assert.deepEqual(Object.keys(args).sort(), ["encoding", "path", "ref", "repository_full_name"]);
    assert.equal(args.repository_full_name, REPO); assert.equal(args.encoding, "utf-8");
    assert.match(args.ref, /^[0-9a-f]{40}$/);
    w.fileCalls.push(args);
    const doc = w.documents.get(args.ref + ":" + args.path);
    if (doc === undefined) throw Error("Missing fixed file");
    const content = JSON.stringify(doc);
    const sha = crypto.createHash("sha1").update("blob " + Buffer.byteLength(content) + "\0" + content).digest("hex");
    return { isError: false, structuredContent: { encoding: "utf-8", content, sha, path: args.path } };
  };
  w.read = (extra = {}, api = context) => api.read({ fetchFile: w.fetchFile,
    fetchRepository: w.fetchRepository, ref: REF, ...extra });
  return w;
}

test("plain V8 and CommonJS produce a blinded, fixed-head input without mutating source", async () => {
  const w = world(), pr = w.add(10), before = JSON.stringify([...w.documents]);
  const plain = new Function(fs.readFileSync(path.join(__dirname, "publication_review_context.js"), "utf8")
    + "\nreturn PublicationReviewContext;")();
  w.wrap = value => ({ content: [{ type: "text", text: "Action completed." }],
    structuredContent: { content: JSON.stringify(value) }, isError: false });
  const report = await w.read(), second = await w.read({}, plain);
  assert.deepEqual(report, second);
  assert.equal(JSON.stringify([...w.documents]), before);
  assert.equal(report.selected_count, 1);
  const selected = report.selected[0];
  assert.equal(selected.head, pr.head.sha); assert.equal(selected.merge_base, BASE);
  assert.match(selected.blob_sha, /^[0-9a-f]{40}$/);
  assert.equal(selected.reader.summary, "駅で荷物を受け取った。");
  assert.deepEqual(selected.reader.paragraphs, ["駅には台車が来た。係員が箱を渡した。", "受け取った人は箱を持ち帰った。"]);
  for (const secret of ["PR_BODY_SECRET", "PR_TITLE_SECRET", "SOURCE_SECRET", "AUTHOR_RATIONALE_SECRET"])
    assert.equal(JSON.stringify(report).includes(secret), false, secret);
  assert.equal(report.review_completed, false); assert.equal(report.publication_authorized, false);
  assert.equal(report.open_prs, "complete"); assert.equal(report.empty, false);
});

test("uses merge-base rather than current main and skips text already present on main", async () => {
  const w = world(), pr = w.add(10);
  const report = await w.read();
  assert.deepEqual(report.selected.map(row => row.slug), ["new-story"], "main-only addition is not a PR deletion");
  w.put(REF, ARTICLES, [...w.documents.get(REF + ":" + ARTICLES), news("new-story")]);
  const already = await w.read();
  assert.equal(already.selected_count, 0); assert.equal(already.empty, false);
  assert.deepEqual(already.already_on_main.map(row => row.slug), ["new-story"]);
  assert.equal(already.already_on_main[0].head, pr.head.sha);
});

test("limits articles, not PRs, and retains every deferred slug/head/blob without body", async () => {
  const w = world(), pr = w.add(10, ARTICLES, [1, 2, 3, 4, 5].map(n => news("story-" + n)));
  const report = await w.read();
  assert.equal(report.total, 5); assert.equal(report.selected_count, 3); assert.equal(report.pending_count, 2);
  assert.deepEqual(report.pending.map(row => row.slug), ["story-4", "story-5"]);
  assert(report.pending.every(row => row.head === pr.head.sha && row.blob_sha && !Object.hasOwn(row, "reader")));
  await assert.rejects(w.read({ limit: 4 }), /limit/);
});

test("market lead, sections, figures, conditions and picks are complete while sources stay hidden", async () => {
  const w = world(); w.add(10, MARKET, [market()]);
  const report = await w.read(), reader = report.selected[0].reader;
  for (const field of ["LEAD_PUBLIC", "HEADING_PUBLIC", "SECTION_PUBLIC", "FIGURE_PUBLIC", "NOTE_PUBLIC",
    "VALUE_PUBLIC", "TOTAL_PUBLIC", "CONDITION_PUBLIC", "MEANING_PUBLIC", "PICK_PUBLIC",
    "CONTEXT_PUBLIC", "ADJUSTMENT_PUBLIC"]) assert(JSON.stringify(reader).includes(field), field);
  assert.equal(reader.figures[0].total, 10);
  assert.equal(reader.picks[0].previous_market_date, "2026-11-18");
  assert.equal(reader.picks[0].session_close_at, "2026-11-19T15:30:00+09:00");
  assert.equal(JSON.stringify(report).includes("SECRET"), false);
  for (const edit of [
    row => row.lead += " changed",
    row => row.sections[0].paragraphs.push("changed"),
    row => row.figures[0].values[0].value++,
    row => row.conditions[0].meaning += " changed",
    row => row.picks[0].context += " changed",
  ]) {
    const next = world(), old = market(), changed = clone(old); edit(changed);
    const pr = next.add(10, MARKET, [changed]);
    next.put(BASE, MARKET, [old]); next.put(REF, MARKET, [old]); next.put(pr.head.sha, MARKET, [changed]);
    assert.equal((await next.read()).selected_count, 1);
  }
});

test("real main bulletin schema is accepted including legacy and investor stock examples", async () => {
  const reports = JSON.parse(fs.readFileSync(path.join(__dirname, "../content/market_bulletins.json"), "utf8"));
  const w = world(); w.add(10, MARKET, reports);
  const report = await w.read();
  assert.equal(report.total, reports.length);
  assert.equal(report.selected_count + report.pending_count, reports.length);
});

test("current ready handoff distinguishes active CI from an open PR awaiting finalizer verification", async () => {
  for (const status of ["completed", "in_progress"]) {
    const w = world(), pr = w.add(10, MARKET, [market()]);
    pr.draft = false; pr.body = marker(pr.head.sha, { kind: "market", article_sha256: {} });
    w.files.get(10).push({ filename: "content/market_outlooks.json", status: "modified" }); pr.changed_files++;
    w.runs.get(pr.head.sha)[0].status = status;
    w.runs.get(pr.head.sha)[0].conclusion = status === "completed" ? "success" : null;
    const report = await w.read();
    assert.equal(report.selected_count, 0);
    if (status === "in_progress") {
      assert.deepEqual(report.attention, []); assert.equal(report.machine_pending.length, 1);
      assert.equal(report.machine_pending[0].state, "ci_pending");
      assert.equal(report.machine_pending[0].verification, "self_reported_handoff_only");
      assert.equal(report.machine_pending[0].ci_run_id, 10000);
    } else {
      assert.equal(report.machine_pending.length, 0); assert.equal(report.attention.length, 1);
      assert.equal(report.attention[0].reason, "publication_unverified");
      assert.equal(report.attention[0].ci_run_id, 10000);
      assert.match(report.attention[0].next_operation, /If it is active, leave it running/);
      assert.match(report.attention[0].next_operation, /Do not repeat first read, create another PR, or rerun blindly/);
    }
    assert.equal(report.empty, false); assert.equal(report.publication_authorized, false);
  }
});

test("stale, duplicate, same-author and structurally invalid markers cannot hide first-read work", async () => {
  const cases = [
    head => marker(GIT(999)),
    head => marker(head) + marker(head),
    head => marker(head, { author_run: "chatgpt:same-12345", reviewer_run: "chatgpt:same-12345" }),
    head => marker(head, { article_sha256: null }),
    head => marker(head, { article_sha256: {} }),
    head => marker(head, { extra: true }),
    head => marker(head, { authorized_by: "not a login" }),
    head => marker(head, { authorized_by: 123 }),
    head => marker(head, { approved_head: [head] }),
    head => marker(head, { author_run: "chatgpt:author-12345\n" }),
    head => marker(head, { article_sha256: { "new-story": "a".repeat(64) + "\n" } }),
    head => "<!-- publication-finalize\n{}\n-->",
  ];
  for (const body of cases) {
    const w = world(), pr = w.add(10); pr.draft = false; pr.body = body(pr.head.sha);
    const report = await w.read();
    assert.equal(report.selected_count, 1); assert.equal(report.machine_pending.length, 0);
    assert(report.attention.some(row => /^handoff_(invalid|stale)$/.test(row.reason)));
  }
});

test("failed, absent, skipped or unknown workflow runs and merge conflicts remain explicit unresolved work", async () => {
  for (const state of ["failure", "cancelled", "missing", "skipped", "conflict", "unknown"]) {
    const w = world(), pr = w.add(10); pr.draft = false; pr.body = marker(pr.head.sha);
    if (state === "missing") w.runs.set(pr.head.sha, []);
    else if (state === "conflict") { pr.mergeable = false; pr.mergeable_state = "dirty"; }
    else if (state === "unknown") { pr.mergeable = null; pr.mergeable_state = "unknown"; }
    else w.runs.get(pr.head.sha)[0].conclusion = state;
    const report = await w.read();
    assert.equal(report.machine_pending.length, 0); assert(report.attention.length);
    assert.equal(report.empty, false);
  }
});

test("unhandled market and article-image work needs attention, unrelated code/photo/story work does not", async () => {
  for (const [file, expected] of [
    ["content/market_outlooks.json", "market_inputs_require_existing_review"],
    ["assets/generated/example.jpg", "image_only_requires_existing_review"],
    ["scripts/build.py", null], ["content/photo_issues.json", null], ["content/photo_stories/nagino-saya.json", null],
  ]) {
    const w = world(), pr = w.add(10); w.files.set(10, [{ filename: file, status: "modified" }]);
    const report = await w.read();
    assert.equal(report.selected_count, 0); assert.equal(report.empty, false);
    if (expected) assert.equal(report.attention[0].reason, expected);
    else { assert.deepEqual(report.attention, []); assert.equal(report.outside_scope[0].pr, pr.number); }
  }
});

test("existing ordinary editorial handoffs reach attention without exposing the prose or requesting CI", async () => {
  const brief = "docs/DAILY_EDITORIAL_BRIEF.md", ideas = "docs/EDITORIAL_IDEAS.md";
  for (const [heading, files, draft] of [
    ["通常統合の既存引継ぎ", [brief, ideas], false],
    ["安全な通常統合／既存引継ぎ", [brief, ideas, "content/broadcasts.json", ARTICLES], true],
  ]) {
    const w = world(), pr = w.add(10, ARTICLES, []);
    pr.body = "## " + heading + "\nPR_BODY_SECRET";
    pr.draft = draft;
    w.files.set(10, files.map(filename => ({ filename, status: "modified" }))); pr.changed_files = files.length;
    w.add(11); // The other PR still needs a blinded first read.
    const result = await w.read();
    assert.deepEqual(result.selected, []);
    assert.equal(result.empty, false);
    assert.deepEqual(result.uninspected_prs, [{ ref: REF, pr: 11, head: w.prs[1].head.sha }]);
    const next = await w.read({ target: result.uninspected_prs[0] });
    assert.deepEqual(next.selected.map(target => target.pr), [11]);
    assert.deepEqual(result.attention.map(({ pr, head, draft, reason }) => ({ pr, head, draft, reason })),
      [{ pr: 10, head: pr.head.sha, draft, reason: "ordinary_editorial_handoff" }]);
    assert.equal(result.publication_authorized, false);
    assert(!JSON.stringify(result).includes("PR_BODY_SECRET"));
    assert(!w.calls.some(call => call.route.startsWith("/actions/")));
  }
});

test("mixed editorial, market and creator PRs fit independent cold reviewer cells", async () => {
  for (const approved of [false, true]) {
    const w = world(), desk = w.add(1091, ARTICLES, []);
    desk.body = "## 通常統合の既存引継ぎ\nPRIVATE_HANDOFF";
    const files = ["docs/EDITORIAL_IDEAS.md","docs/DAILY_EDITORIAL_BRIEF.md","content/broadcasts.json", ARTICLES];
    w.files.set(1091, files.map(filename => ({filename, status:"modified"}))); desk.changed_files = files.length;
    const bulletin = w.add(1107, MARKET, [market()]);
    if (approved) {
      bulletin.body = marker(bulletin.head.sha, {kind:"market", article_sha256:{}});
      bulletin.draft = false;
    }
    const cast = w.add(1108);
    w.files.set(1108, [{ filename:"content/photo_stories/shioba-rio.json", status:"modified" }]);
    async function cell(options) {
      const before = w.calls.length + w.fileCalls.length;
      const result = await w.read(options);
      assert.ok(2 + w.calls.length + w.fileCalls.length - before <= 16, "main, helper import and GitHub callbacks");
      assert(!JSON.stringify(result).includes("PRIVATE_HANDOFF"));
      return result;
    }
    const first = await cell({});
    assert.deepEqual(first.attention.map(r => r.reason), ["ordinary_editorial_handoff"]);
    assert.deepEqual(first.uninspected_prs.map(r => r.pr), [1107, 1108]);
    assert.equal(first.empty, false);
    const next = await cell({target:first.uninspected_prs[0]});
    assert.equal(next.open_prs, "target_only");
    assert.equal(next.open_pr_count, null);
    if (approved) assert.deepEqual(next.attention.map(r => r.reason), ["publication_unverified"]);
    else {
      assert.deepEqual(next.selected.map(r => r.slug), ["2026-11-19-noon"]);
      const full = await cell({target:first.uninspected_prs[0], limit:0});
      assert.equal(full.selected.length, 0); assert.equal(full.pending.length, 1);
      assert.equal(Object.hasOwn(full.pending[0], "reader"), false);
    }
    const last = await cell({target:first.uninspected_prs[1]});
    assert.deepEqual(last.outside_scope.map(r => r.pr), [cast.number]);
    assert.equal(last.empty, false);
    await assert.rejects(w.read({target:{...first.uninspected_prs[0],head:GIT(998)}}), /target changed/);
    await assert.rejects(w.read({target:{...first.uninspected_prs[0],ref:GIT(998)}}), /Invalid fixed PR/);
  }
});

test("a heavily paginated PR reports an incomplete scan and keeps every later fixed-head target", async () => {
  const w = world(), large = w.add(10), next = w.add(11);
  const files = Array.from({length:900}, (_, n) => ({filename:"docs/reports/" + n, status:"modified"}));
  files[0].filename = ARTICLES;
  w.files.set(10,files); large.changed_files = files.length;
  const report = await w.read();
  assert.ok(w.calls.length + w.fileCalls.length + 2 <= 16);
  assert.deepEqual(report.attention.map(row => row.reason), ["pr_scan_incomplete"]);
  assert.equal(report.open_prs, "uninspected_prs_remaining");
  assert.equal(report.empty, false);
  assert.deepEqual(report.uninspected_prs, [{ref:REF, pr:next.number, head:next.head.sha}]);
});

test("ordinary handoff discovery requires its scope and heading, and never skips changed reader text", async () => {
  for (const state of ["missing_heading", "negated_heading", "unrelated_file", "renamed_file", "changed_reader", "finalizer_claim"]) {
    const w = world(), pr = w.add(10);
    const files = [{ filename: "docs/EDITORIAL_IDEAS.md", status: "modified" }];
    pr.body = state === "missing_heading" ? "通常統合の既存引継ぎ" : "## 通常統合の既存引継ぎ";
    if (state === "negated_heading") pr.body += "はありません";
    if (state === "unrelated_file") files.push({ filename: "scripts/build.py", status: "modified" });
    if (state === "renamed_file") Object.assign(files[0], { previous_filename: "other.md", status: "renamed" });
    if (state === "changed_reader") files.push({ filename: ARTICLES, status: "modified" });
    if (state === "finalizer_claim") pr.body += "\n" + marker(pr.head.sha);
    w.files.set(10, files); pr.changed_files = files.length;
    const result = await w.read();
    assert(!result.attention.some(row => row.reason === "ordinary_editorial_handoff"), state);
    assert.equal(result.selected_count, state === "changed_reader" ? 1 : 0);
  }
});

test("an approved creator story carries its exact finalizer title without reading actions or joining first read", async () => {
  for (const state of ["approved", "draft", "stale", "wrong_kind", "mixed_paths"]) {
    const w = world(), pr = w.add(972);
    pr.draft = state === "draft";
    pr.body = marker(state === "stale" ? BASE : pr.head.sha, {
      kind: state === "wrong_kind" ? "market" : "cast_story", article_sha256: undefined,
      reviewer_run: "chatgpt:author-12345" });
    const files = [{ filename: "content/photo_stories/shioba-rio.json", status: "modified" }];
    if (state === "mixed_paths") files.push({ filename: "scripts/build.py", status: "modified" });
    w.files.set(972, files); pr.changed_files = files.length;
    const report = await w.read();
    assert.equal(report.outside_scope[0].finalizer_title_prefix,
      state === "approved" ? "Publication head " + pr.head.sha : undefined);
    assert.equal(report.selected_count, 0); assert.deepEqual(report.attention, []);
    assert(!w.calls.some(call => call.route.startsWith("/actions/")));
  }
});

test("ready current-head image-only and outlook-only handoffs retain finalizer attention without duplicate first read", async () => {
  for (const file of ["assets/generated/example.jpg", "content/market_outlooks.json"]) {
    const w = world(), pr = w.add(10);
    w.files.set(10, [{ filename: file, status: "modified" }]);
    pr.draft = false; pr.body = marker(pr.head.sha);
    const report = await w.read();
    assert.equal(report.selected_count, 0); assert.equal(report.attention[0].reason, "publication_unverified");
    assert.equal(report.machine_pending.length, 0);
    assert.equal(w.fileCalls.length, 0, "no duplicate approved-image or article retrieval");
  }
});

test("a successful check named test cannot replace the exact required CI workflow", async () => {
  const w = world(), pr = w.add(10);
  pr.draft = false; pr.body = marker(pr.head.sha);
  w.runs.get(pr.head.sha)[0].path = ".github/workflows/unrelated.yml";
  const report = await w.read();
  assert.equal(w.checks.get(pr.head.sha)[0].conclusion, "success");
  assert.equal(report.machine_pending.length, 0);
  assert.equal(report.attention[0].reason, "ci_unverified");
  assert.equal(report.selected_count, 0, "an existing claimed review needs gate recovery, not another first read");
  assert.equal(w.calls.some(call => call.route.endsWith("/check-runs")), false);
});

test("workflow, repository, PR/head/base and job attempt must all identify the same current CI", async () => {
  for (const fault of ["workflow", "event", "head", "repository", "pr", "pr_head", "base", "attempt",
    "job_run", "job_head", "job_attempt", "job_status", "job_skipped", "duplicate_test"]) {
    const w = world(), pr = w.add(10);
    pr.draft = false; pr.body = marker(pr.head.sha);
    const original = clone(w.runs.get(pr.head.sha)[0]), detail = clone(original);
    if (fault === "workflow") detail.path = ".github/workflows/other.yml";
    if (fault === "event") detail.event = "push";
    if (fault === "head") detail.head_sha = GIT(999);
    if (fault === "repository") detail.head_repository.full_name = "someone/else";
    if (fault === "pr") detail.pull_requests[0].number = 999;
    if (fault === "pr_head") detail.pull_requests[0].head.sha = GIT(999);
    if (fault === "base") detail.pull_requests[0].base.ref = "other";
    if (fault === "attempt") detail.run_attempt = 0;
    const job = w.jobs.get(original.id)[0];
    if (fault === "job_run") job.run_id++;
    if (fault === "job_head") job.head_sha = GIT(999);
    if (fault === "job_attempt") job.run_attempt++;
    if (fault === "job_status") job.status = "in_progress";
    if (fault === "job_skipped") job.conclusion = "skipped";
    if (fault === "duplicate_test") w.jobs.get(original.id).push({ ...job, id: job.id + 1 });
    w.hook = ({ route }) => route === "/actions/runs/" + original.id ? detail : undefined;
    const report = await w.read();
    assert.equal(report.attention[0].reason, "ci_unverified", fault);
    assert.equal(report.machine_pending.length, 0, fault);
  }
});

test("latest current-head CI supersedes an older success and cancelled work remains visible", async () => {
  const w = world(), pr = w.add(10);
  pr.draft = false; pr.body = marker(pr.head.sha);
  const latest = { ...clone(w.runs.get(pr.head.sha)[0]), id: 10002, status: "queued", conclusion: null };
  w.runs.get(pr.head.sha).push(latest);
  let report = await w.read();
  assert.equal(report.machine_pending[0].ci_run_id, 10002);
  assert.equal(report.machine_pending[0].state, "ci_pending");
  latest.status = "completed"; latest.conclusion = "cancelled";
  report = await w.read();
  assert.equal(report.machine_pending.length, 0);
  assert.equal(report.attention[0].reason, "ci_failed");
  assert.equal(report.attention[0].ci_run_id, 10002);
});

function publicationNotice(ci, pr, kind, id) {
  return { ...ci, id, display_title: "Publication notice " + ci.head_sha + " (PR #" + pr.number + ") " + kind };
}

test("PR metadata notices cannot supersede a real validation or stand in for a missing one", async () => {
  const w = world(), pr = w.add(10);
  pr.draft = false; pr.body = marker(pr.head.sha);
  const runs = w.runs.get(pr.head.sha), ci = runs[0];
  for (const kind of ["publish", "photo", "verify", "skip"]) {
    runs.push(publicationNotice(ci, pr, kind, ci.id + runs.length));
  }
  const result = await w.read();
  assert.equal(result.attention[0].ci_run_id, ci.id);
  assert.equal(result.attention[0].reason, "publication_unverified");
  runs.shift();
  assert.equal((await w.read()).attention[0].reason, "ci_unverified");

  const v = validationWorld(), real = v.runs.get(101);
  const notice = publicationNotice(real, v.pr, "publish", 104);
  v.ciInventory.push(notice);
  assert.equal((await v.readValidation({ ci_run_id: undefined })).evidence.ci.run_id, real.id);
  assert.equal((await v.readValidation({ ci_run_id: notice.id })).reason, "newer_or_unrelated_ci_run");
  v.ciInventory = [notice];
  assert.equal((await v.readValidation({ ci_run_id: undefined })).reason, "ci_run_not_observed");
  v.ciInventory = [real, { ...notice, display_title: notice.display_title + " other" }];
  assert.equal((await v.readValidation()).reason, "newer_or_unrelated_ci_run");
});

test("empty is only reported after successful complete inventories at the fixed main", async () => {
  const w = world(), report = await w.read({ photoReport: { checkout_sha: REF, photo_followup: [] } });
  assert.equal(report.empty, true); assert.equal(report.open_pr_count, 0);
  assert.equal(w.calls.filter(c => c.route === "/pulls").length, 2);
  assert.equal(w.fileCalls.length, 0);
});

test("failed or truncated second PR page and a listing at the page bound fail instead of returning zero", async () => {
  for (const failure of ["throw", "truncated", "cap"]) {
    const w = world(), template = w.add(1);
    w.hook = ({ route, page }) => {
      if (route !== "/pulls") return;
      if (page === 2 && failure === "throw") throw Error("network disconnected");
      if (page === 2 && failure === "truncated") return { truncated: true, structuredContent: [] };
      return Array.from({ length: 100 }, (_, i) => ({ ...clone(template), number: (page - 1) * 100 + i + 1 }));
    };
    await assert.rejects(w.read(), /failed|incomplete|page limit/i);
    assert.equal(w.fileCalls.length, 0);
  }
});

test("a second PR file page failure and mismatched detail count are not empty diffs", async () => {
  const w = world(), pr = w.add(10);
  w.files.set(10, Array.from({ length: 101 }, (_, n) => ({ filename: "docs/file-" + n + ".md", status: "modified" })));
  pr.changed_files = 101;
  w.hook = ({ route, page }) => { if (route === "/pulls/10/files" && page === 2) throw Error("unavailable"); };
  await assert.rejects(w.read(), /GET failed/);
  const count = world(); count.add(10).changed_files = 2;
  await assert.rejects(count.read(), /Incomplete PR/);
});

test("unavailable file, duplicate records, unknown schema, body deletion and renames stop explicitly", async () => {
  for (const fault of ["missing", "schema", "duplicate", "deletion", "rename", "body"]) {
    const w = world(), pr = w.add(10), key = pr.head.sha + ":" + ARTICLES;
    if (fault === "missing") w.documents.delete(key);
    if (fault === "schema") w.documents.set(key, { articles: [] });
    if (fault === "duplicate") w.documents.set(key, [news("same"), news("same")]);
    if (fault === "deletion") w.documents.set(key, [news("new-story")]);
    if (fault === "rename") w.files.set(10, [{ filename: ARTICLES, status: "renamed", previous_filename: "content/old.json" }]);
    if (fault === "body") w.documents.set(key, [news("old-story"), news("new-story", { paragraphs: null })]);
    await assert.rejects(w.read(), /failed|schema|duplicate|deletion|renamed|paragraphs/i);
  }
});

test("provider error wrappers, incomplete run job inventory and changed head/main cannot become normal results", async () => {
  for (const fault of ["provider", "jobs", "head", "main"]) {
    const w = world(), pr = w.add(10);
    if (fault === "jobs") { pr.draft = false; pr.body = marker(pr.head.sha); }
    let mainReads = 0, inventories = 0;
    w.hook = ({ route }) => {
      if (fault === "provider" && route === "/pulls") return { isError: true, structuredContent: [] };
      if (fault === "jobs" && route.endsWith("/jobs")) return { total_count: 2, jobs: w.jobs.get(10000) };
      if (fault === "head" && route === "/pulls" && ++inventories === 2)
        return [{ ...clone(pr), head: { ...pr.head, sha: GIT(999) } }];
      if (fault === "main" && route === "/git/ref/heads/main" && ++mainReads === 2)
        return { object: { sha: GIT(999) } };
    };
    await assert.rejects(w.read(), /Failed|Incomplete|changed/);
  }
});

// Synthetic records follow the full REST shapes observed on PR #914. In
// particular, merged CI loses pull_requests and only REST jobs retain attempts.
function handoffWorld({ merged = true } = {}) {
  const head = GIT(14), merge = GIT(15), branch = "market/test-close", number = 14;
  const w = { calls: [], logCalls: [], hook: null, wrap: value => value, runs: new Map(), jobs: new Map(), logs: new Map() };
  w.pr = { number, head: { sha: head, ref: branch, repo: { full_name: REPO } },
    base: { sha: BASE, ref: "main", repo: { full_name: REPO } }, draft: false,
    merged, state: merged ? "closed" : "open", merge_commit_sha: merge,
    body: "AUTHOR_BODY_SECRET\n" + marker(head, { kind: "market", article_sha256: {} }) };
  w.commit = { sha: merge, parents: [{ sha: BASE }, { sha: head }] };
  w.ancestry = { status: "ahead", merge_base_commit: { sha: merge } };
  w.finalizerAncestry = { status: "ahead", merge_base_commit: { sha: BASE } };
  w.main = REF;
  const makeStep = (name, start, end) => ({ name, status: "completed", conclusion: "success",
    started_at: "2026-11-20T00:" + start + "Z", completed_at: "2026-11-20T00:" + end + "Z" });
  function add(id, name, workflow, event, sha, ref, steps) {
    const run = { id, path: workflow, event, head_sha: sha, head_branch: ref, run_attempt: 1,
      repository: { full_name: REPO }, head_repository: { full_name: REPO },
      status: "completed", conclusion: "success", updated_at: "2026-11-20T00:08:00Z", pull_requests: [] };
    const job = { id: id + 1000, name, run_id: id, run_attempt: 1, head_sha: sha,
      head_branch: ref, status: "completed", conclusion: "success", steps };
    w.runs.set(id, run); w.jobs.set(id, [job]); return run;
  }
  const ci = add(101, "test", ".github/workflows/check.yml", "pull_request", head, branch, []);
  if (!merged) ci.pull_requests = [{ number, head: { sha: head }, base: { ref: "main", sha: BASE } }];
  add(102, "finalize", ".github/workflows/verify-public-photos.yml", "pull_request_target", head, branch,
    [makeStep("Finalize only the exact explicitly approved publication head", "03:00", "03:59")]);
  add(103, "check", ".github/workflows/verify-public-photos.yml", "workflow_dispatch", merge, "main", [
    makeStep("Bind verification to a full main revision before selecting its files", "04:00", "04:04"),
    makeStep("Wait for the public revision or a proven docs-only ancestor", "04:05", "04:59"),
    makeStep("Verify the published revision and live stories without generating traffic", "05:00", "05:59"),
    makeStep("Verify that Twitterbot can fetch each first-party image card", "06:00", "06:59")]);
  w.ciInventory = [ci];
  w.logs.set(1102, "2026-11-20T00:03:20.0000001Z "
    + JSON.stringify({ status: "verification_dispatched", merge_sha: merge }) + "\n");
  w.logs.set(1103, "2026-11-20T00:04:20.0000001Z Public site confirmed serving requested commit: " + merge
    + "\n2026-11-20T00:05:20.0000001Z Public revision verified: live=" + merge + " expected=" + merge
    + "\n2026-11-20T00:06:20.0000001Z Verified 8 first-party share images with Twitterbot UA.\nLOG_SECRET\n");
  w.fetchRepository = async args => {
    assert.deepEqual(Object.keys(args), ["url"], "GET reader only, no writes or dispatch");
    const url = new URL(args.url), prefix = "/repos/" + REPO;
    assert.equal(url.origin, "https://api.github.com"); assert(url.pathname.startsWith(prefix + "/"));
    const route = url.pathname.slice(prefix.length);
    w.calls.push(route);
    let response;
    if (w.hook) response = await w.hook({ route, url, count: w.calls.filter(value => value === route).length });
    if (response === undefined) {
      if (route === "/git/ref/heads/main") response = { object: { sha: w.main } };
      else if (route === "/pulls/14") response = w.pr;
      else if (route === "/git/commits/" + merge) response = w.commit;
      else if (route === "/compare/" + merge + "..." + REF) response = w.ancestry;
      else if (route === "/compare/" + BASE + "..." + REF) response = w.finalizerAncestry;
      else if (route === "/actions/runs") {
        assert.equal(url.searchParams.get("event"), "pull_request");
        assert.equal(url.searchParams.get("head_sha"), head);
        assert.equal(url.searchParams.get("per_page"), "100");
        response = { total_count: w.ciInventory.length, workflow_runs: w.ciInventory };
      } else if (/^\/actions\/runs\/\d+\/jobs$/.test(route)) {
        assert.equal(url.searchParams.get("filter"), "latest");
        assert.equal(url.searchParams.get("per_page"), "100");
        const jobs = w.jobs.get(Number(route.split("/")[3])); response = { total_count: jobs.length, jobs };
      } else if (/^\/actions\/runs\/\d+$/.test(route)) response = w.runs.get(Number(route.split("/")[3]));
      else throw Error("Unexpected request " + route);
    }
    return w.wrap(clone(response));
  };
  w.fetchJobLogs = async args => {
    assert.deepEqual(Object.keys(args).sort(), ["job_id", "repo_full_name"]);
    assert.equal(args.repo_full_name, REPO); w.logCalls.push(args.job_id);
    return { content: w.logs.get(args.job_id) };
  };
  w.read = (extra = {}, api = context) => api.readHandoffStatus({ fetchRepository: w.fetchRepository,
    fetchJobLogs: w.fetchJobLogs, ref: REF, pr: number, head, ci_run_id: 101,
    finalizer_run_id: 102, verification_run_id: 103, ...extra });
  return w;
}

function trustedMainFinalizer(w, event = "workflow_run") {
  Object.assign(w.runs.get(102), { event, head_sha: BASE, head_branch: "main" });
  Object.assign(w.jobs.get(102)[0], { head_sha: BASE, head_branch: "main" });
  w.finalizerOutcome = { status: "verification_dispatched", merge_sha: w.pr.merge_commit_sha,
    pr: w.pr.number, head: w.pr.head.sha, ci_run_id: 101, ci_run_attempt: w.runs.get(101).run_attempt };
  w.setFinalizerOutcome = value => w.logs.set(1102, "2026-11-20T00:03:20.0000001Z " + JSON.stringify(value) + "\n");
  w.setFinalizerOutcome(w.finalizerOutcome);
  return w;
}

function stoppedPublication(kind) {
  const w = trustedMainFinalizer(handoffWorld({ merged: false }));
  w.pr.body = marker(w.pr.head.sha, kind === "cast_story"
    ? { kind, reviewer_run: "chatgpt:author-12345", article_sha256: undefined }
    : { kind, article_sha256: kind === "news" ? { "new-story": "a".repeat(64) } : {} });
  const ci = w.runs.get(101), finalizer = w.runs.get(102), job = w.jobs.get(102)[0];
  ci.created_at = "2026-11-20T00:00:00Z";
  finalizer.display_title = "Publication head " + w.pr.head.sha + " (CI 101/1)";
  finalizer.conclusion = job.conclusion = job.steps[0].conclusion = "failure";
  const outcome = { status: "unverified", stage: "latest_main", kind, pr: w.pr.number,
    expected_head: w.pr.head.sha, current_head: w.pr.head.sha, ci_run_id: ci.id, ci_run_attempt: ci.run_attempt,
    tested_main: BASE, current_main: REF };
  w.setFinalizerOutcome(outcome);
  w.hook = ({ route, url }) => {
    if (route === "/actions/runs" && url.searchParams.get("event") === "workflow_run") {
      assert.equal(url.searchParams.get("status"), "failure");
      assert.equal(url.searchParams.get("branch"), "main");
      assert.equal(url.searchParams.get("created"), ">=" + ci.created_at);
      return { total_count: 2, workflow_runs: [{ ...finalizer, id: 109, display_title: "Another PR" }, finalizer] };
    }
  };
  return { w, outcome };
}

test("the #972 workflow_run failure identifies the same open story and tested main without a supplied finalizer ID", async () => {
  const { w } = stoppedPublication("cast_story");
  const workflow = fs.readFileSync(path.join(__dirname, "../.github/workflows/verify-public-photos.yml"), "utf8");
  assert(workflow.includes("format('Publication head {0} (CI {1}/{2})', github.event.workflow_run.head_sha, github.event.workflow_run.id, github.event.workflow_run.run_attempt)"));
  const result = await w.read({ finalizer_run_id: undefined, verification_run_id: undefined });
  assert.equal(result.status, "attention"); assert.equal(result.stage, "latest_main");
  assert.equal(result.reason, "latest_main_requires_fresh_ci"); assert.equal(result.publication_authorized, false);
  assert.equal(result.review_completed, false); assert.equal(result.photo_adoption, "not_assessed");
  assert.equal(result.evidence.finalizer.run_id, 102); assert.equal(result.evidence.finalizer.tested_main, BASE);
  assert.equal(result.evidence.finalizer.current_main, REF); assert.deepEqual(w.logCalls, [1102]);
  assert(!w.calls.includes("/actions/runs/103")); assert(!w.calls.includes("/actions/runs/109"));
});

test("a title, unbound failure, active finalizer or a changed story never establish the recovery diagnosis", async () => {
  for (const patch of [{ pr: 99 }, { current_head: BASE }, { expected_head: BASE }, { ci_run_id: 103 },
    { ci_run_attempt: 2 }, { tested_main: REF }, { current_main: BASE }, { stage: "preflight" }, { kind: "news" }]) {
    const { w, outcome } = stoppedPublication("cast_story"); w.setFinalizerOutcome({ ...outcome, ...patch });
    const result = await w.read();
    assert.equal(result.reason, "story_failure_binding_unverified"); assert.equal(result.next_operation, undefined);
  }
  const active = stoppedPublication("cast_story").w;
  Object.assign(active.runs.get(102), { status: "in_progress", conclusion: null });
  assert.equal((await active.read()).reason, "story_finalizer_failure_unconfirmed"); assert.deepEqual(active.logCalls, []);
  const titleOnly = stoppedPublication("cast_story").w;
  titleOnly.setFinalizerOutcome({ status: "unverified", error: "Main runtime changed since CI; fresh CI is required" });
  assert.equal((await titleOnly.read()).reason, "story_failure_binding_unverified");
  const later = stoppedPublication("cast_story").w;
  later.runs.get(102).display_title = "Publication head " + later.pr.head.sha + " (CI 101/2)";
  assert.equal((await later.read({ finalizer_run_id: undefined })).reason, "story_finalizer_unverified");
  const changed = stoppedPublication("cast_story").w;
  changed.hook = ({ route, count }) => route === "/pulls/14" && count === 2
    ? { ...changed.pr, body: "" } : undefined;
  assert.equal((await changed.read()).reason, "pr_changed_during_snapshot");
  const incomplete = stoppedPublication("cast_story").w;
  incomplete.hook = ({ route, url }) => route === "/actions/runs" && url.searchParams.get("event") === "workflow_run"
    ? { total_count: 101, workflow_runs: [incomplete.runs.get(102)] } : undefined;
  assert.equal((await incomplete.read({ finalizer_run_id: undefined })).reason, "story_finalizer_inventory_incomplete");
});

test("an approved open article reports its latest-main stop with an explicit or discovered finalizer", async () => {
  for (const kind of ["news", "market"]) {
    for (const finalizerId of [102, undefined]) {
      const { w } = stoppedPublication(kind);
      if (finalizerId !== undefined) {
        // Editing the approval after CI uses pull_request_target, outside the workflow_run discovery query.
        Object.assign(w.runs.get(102), { event: "pull_request_target", head_sha: w.pr.head.sha, head_branch: w.pr.head.ref });
        Object.assign(w.jobs.get(102)[0], { head_sha: w.pr.head.sha, head_branch: w.pr.head.ref });
      }
      const result = await w.read({ finalizer_run_id: finalizerId, verification_run_id: undefined });
      assert.equal(result.status, "attention"); assert.equal(result.stage, "latest_main");
      assert.equal(result.reason, "latest_main_requires_fresh_ci");
      assert.equal(result.evidence.finalizer.tested_main, BASE); assert.equal(result.evidence.finalizer.current_main, REF);
      assert.equal(result.evidence.finalizer.run_id, 102); assert.equal(result.publication_authorized, false);
      assert.equal(result.review_completed, false); assert.equal(result.photo_adoption, "not_assessed");
      assert.deepEqual(w.logCalls, [1102]); assert(!w.calls.includes("/actions/runs/103"));
    }
  }
});

test("an article failure requires its own kind, head and attempt in the failed step", async () => {
  for (const kind of ["news", "market"]) {
    for (const patch of [{ kind: kind === "news" ? "market" : "news" }, { expected_head: BASE },
      { current_head: BASE }, { ci_run_attempt: 2 }, { stage: "premerge" }]) {
      const { w, outcome } = stoppedPublication(kind);
      w.setFinalizerOutcome({ ...outcome, ...patch });
      const result = await w.read();
      assert.equal(result.reason, "publication_failure_binding_unverified");
      assert.equal(result.next_operation, undefined);
      assert.equal(result.evidence.finalizer.tested_main, undefined);
      assert.equal(result.evidence.finalizer.current_main, undefined);
    }
  }
});

test("a closed or merged article and an unbound historical failure have no recovery instruction", async () => {
  for (const merged of [false, true]) {
    const { w } = stoppedPublication("news");
    Object.assign(w.pr, { state: "closed", merged });
    const result = await w.read();
    assert.equal(result.status, "attention"); assert.notEqual(result.reason, "latest_main_requires_fresh_ci");
    assert.equal(result.next_operation, undefined); assert.deepEqual(w.logCalls, []);
  }
  const { w } = stoppedPublication("news");
  w.setFinalizerOutcome({ status: "unverified", error: "Main runtime changed since CI; fresh CI is required" });
  const result = await w.read();
  assert.equal(result.reason, "publication_failure_binding_unverified");
  assert.equal(result.next_operation, undefined); assert.equal(result.evidence.finalizer.tested_main, undefined);
});

test("trusted-main finalization binds news and market delivery to its actual PR, head and CI attempt", async () => {
  // PR #905's successful workflow_run finalizer has main metadata, while its
  // CI identifies the news branch. Only the new result adds their exact binding.
  for (const event of ["workflow_run", "pull_request_target"]) {
    for (const kind of ["news", "market"]) {
      const w = trustedMainFinalizer(handoffWorld(), event);
      w.pr.body = marker(w.pr.head.sha, { kind, article_sha256: kind === "news" ? { "new-story": "a".repeat(64) } : {} });
      const result = await w.read();
      assert.equal(result.status, "verified", event + " " + kind + ": " + result.reason);
      assert.equal(result.merge_sha, w.pr.merge_commit_sha);
      assert.equal(result.photo_adoption, "not_assessed");
      assert.equal(result.publication_authorized, false); assert.equal(result.review_completed, false);
      assert.deepEqual(w.logCalls, [1102, 1103]); assert(w.calls.length <= 22);
      assert.equal(w.calls.filter(route => route === "/compare/" + BASE + "..." + REF).length, 1);
    }
  }
});

// The hosted reviewer only receives the fixed PR/head. Its CI, finalizer and
// dispatched live check are separate runs, and other workflows share these times.
function discoveredDelivery(kind) {
  const w = trustedMainFinalizer(handoffWorld());
  w.pr.body = marker(w.pr.head.sha, ["cast_story", "photo_issue"].includes(kind)
    ? { kind, reviewer_run: "chatgpt:author-12345", article_sha256: undefined }
    : { kind, article_sha256: kind === "news" ? { "new-story": "a".repeat(64) } : {} });
  w.pr.merged_at = "2026-11-20T00:03:18Z";
  const [ci, finalizer, live] = [101, 102, 103].map(id => w.runs.get(id));
  ci.created_at = "2026-11-20T00:00:00Z";
  Object.assign(finalizer, { display_title: "Publication head " + w.pr.head.sha + " (CI 101/1)",
    created_at: "2026-11-20T00:02:59Z", run_started_at: "2026-11-20T00:03:00Z" });
  Object.assign(live, { display_title: "Manual public verification", created_at: "2026-11-20T00:03:19Z" });
  w.inventory = {
    finalizer: { total_count: 3, workflow_runs: [finalizer, { ...finalizer, id: 303, display_title: "Another PR" },
      { ...finalizer, id: 306, path: ".github/workflows/unrelated.yml" }] },
    live: { total_count: 2, workflow_runs: [live, { ...live, id: 304, event: "push" }] }
  };
  w.hook = ({ route, url }) => {
    if (route !== "/actions/runs" || url.searchParams.get("event") === "pull_request") return;
    const params = url.searchParams;
    assert.equal(params.get("per_page"), "100");
    if (params.has("created")) {
      assert.equal(params.get("created"), ci.created_at + ".." + w.pr.merged_at);
      return w.inventory.finalizer;
    }
    assert.equal(params.get("branch"), "main");
    assert.equal(params.get("head_sha"), w.pr.merge_commit_sha);
    return w.inventory.live;
  };
  w.discover = () => w.read({ ci_run_id: undefined, finalizer_run_id: undefined, verification_run_id: undefined });
  return w;
}

test("merged news, market, cast and weekly photo delivery are recoverable from the PR and head without run IDs", async () => {
  for (const kind of ["news", "market", "cast_story", "photo_issue"]) {
    const w = discoveredDelivery(kind);
    if (kind === "photo_issue") w.runs.get(103).display_title = "Verify live article delivery and SEO"; // #997 predates the custom run name.
    const result = await w.discover();
    assert.equal(result.status, "verified", kind + ": " + result.reason);
    assert.equal(result.live_sha, w.pr.merge_commit_sha);
    assert.deepEqual(w.logCalls, [1102, 1103]);
    assert(w.calls.length <= 22, "bounded GitHub GET inventory");
    assert.equal(result.review_completed, false); assert.equal(result.publication_authorized, false);
    assert.equal(result.photo_adoption, "not_assessed");
  }
});

test("a late approval's trusted workflow_run binds both successful and blocked handoffs to the original CI", async () => {
  for (const { w, outcome } of [{ w: discoveredDelivery("market") }, stoppedPublication("market")]) {
    const merged = w.pr.merged;
    const finalizer = w.runs.get(102);
    finalizer.display_title = "Publication head " + w.pr.head.sha + " (PR #" + w.pr.number + ")";
    w.ciInventory.push(publicationNotice(w.runs.get(101), w.pr, "publish", 104));
    const read = () => w.read({ ci_run_id: undefined, finalizer_run_id: undefined, verification_run_id: undefined });
    const result = await read();
    assert.equal(result.evidence.ci.run_id, 101);
    assert.equal(result.evidence.finalizer.run_id, 102);
    if (merged) assert.equal(result.status, "verified");
    else assert.equal(result.reason, "latest_main_requires_fresh_ci");
    w.setFinalizerOutcome({ ...(outcome || w.finalizerOutcome), ci_run_id: 104 });
    assert.equal((await read()).reason, merged ? "finalizer_handoff_binding_unverified" : "publication_failure_binding_unverified");
    finalizer.display_title = "Publication head " + w.pr.head.sha + " (PR #99)";
    assert.equal((await read()).reason, merged ? "finalizer_run_not_unique" : "publication_finalizer_unverified");
  }
});

test("discovery requires a complete unambiguous inventory and exact PR/merge evidence", async () => {
  for (const stage of ["finalizer", "live"]) {
    for (const fault of ["incomplete", "ambiguous", "wrongWorkflow", "unrelated"]) {
      const w = discoveredDelivery("market"), listing = w.inventory[stage];
      const candidate = listing.workflow_runs[0];
      if (fault === "incomplete") listing.total_count++;
      if (fault === "wrongWorkflow") candidate.path = ".github/workflows/check.yml";
      if (fault === "ambiguous") {
        listing.workflow_runs.push({ ...candidate, id: 305 });
        listing.total_count++;
      }
      if (fault === "unrelated" && stage === "finalizer") w.setFinalizerOutcome({ ...w.finalizerOutcome, pr: 999 });
      if (fault === "unrelated" && stage === "live") candidate.head_sha = GIT(99);
      const result = await w.discover();
      assert.equal(result.status, "attention", stage + " " + fault);
      assert.equal(result.stage, stage); assert.equal(result.live_sha, undefined);
    }
  }
  for (const timing of [{ run_started_at: "2026-11-20T00:03:19Z" }, { updated_at: "2026-11-20T00:03:17Z" }]) {
    const w = discoveredDelivery("news");
    Object.assign(w.runs.get(102), timing);
    assert.equal((await w.discover()).status, "attention");
    assert.deepEqual(w.logCalls, []);
  }
});

test("trusted-main finalization never borrows legacy, partial, unrelated or older-attempt success", async () => {
  for (const field of ["pr", "head", "ci_run_id", "ci_run_attempt"]) {
    for (const remove of [false, true]) {
      const w = trustedMainFinalizer(handoffWorld()), outcome = { ...w.finalizerOutcome };
      if (remove) delete outcome[field];
      else outcome[field] = field === "head" ? GIT(99) : 999;
      w.setFinalizerOutcome(outcome);
      assert.equal((await w.read()).reason, "finalizer_handoff_binding_unverified", field);
      assert.deepEqual(w.logCalls, [1102]);
    }
  }
  const legacy = trustedMainFinalizer(handoffWorld());
  legacy.setFinalizerOutcome({ status: "verification_dispatched", merge_sha: legacy.pr.merge_commit_sha });
  assert.equal((await legacy.read()).reason, "finalizer_handoff_binding_unverified");
  const target = trustedMainFinalizer(handoffWorld(), "pull_request_target");
  Object.assign(target.runs.get(102), { head_sha: target.pr.head.sha, head_branch: target.pr.head.ref });
  Object.assign(target.jobs.get(102)[0], { head_sha: target.pr.head.sha, head_branch: target.pr.head.ref });
  target.setFinalizerOutcome({ ...target.finalizerOutcome, ci_run_attempt: 999 });
  assert.equal((await target.read()).reason, "finalizer_handoff_binding_unverified");
});

test("an active main finalizer cannot be assigned to this PR before bound completion evidence", async () => {
  const w = trustedMainFinalizer(handoffWorld({ merged: false }));
  w.runs.get(102).status = w.jobs.get(102)[0].status = "in_progress";
  w.runs.get(102).conclusion = w.jobs.get(102)[0].conclusion = null;
  const result = await w.read();
  assert.equal(result.status, "attention"); assert.equal(result.reason, "finalizer_handoff_not_yet_bound");
  assert.equal(result.stage, "finalizer"); assert.deepEqual(w.logCalls, []);
});

test("trusted-main finalizer code must belong to the fixed main history", async () => {
  for (const ancestry of [{ status: "diverged", merge_base_commit: { sha: BASE } },
    { status: "ahead", merge_base_commit: { sha: GIT(99) } }, {}]) {
    const w = trustedMainFinalizer(handoffWorld()); w.finalizerAncestry = ancestry;
    assert.equal((await w.read()).reason, "finalizer_not_on_fixed_main");
    assert.deepEqual(w.logCalls, [1102]);
  }
  const unavailable = trustedMainFinalizer(handoffWorld());
  unavailable.hook = ({ route }) => { if (route === "/compare/" + BASE + "..." + REF) throw Error("unavailable"); };
  assert.equal((await unavailable.read()).reason, "github_get_failed");
});

test("handoff status proves merged delivery once with real job shapes, not photo adoption", async () => {
  const w = handoffWorld(), before = JSON.stringify([w.pr, [...w.runs], [...w.jobs]]);
  const photos = { ...w.jobs.get(103)[0], id: 1203, name: "Photograph completion", conclusion: "failure", steps: [] };
  w.jobs.get(103).push(photos);
  w.wrap = value => ({ structuredContent: { content: JSON.stringify(value) } });
  const result = await w.read();
  assert.equal(result.status, "verified"); assert.equal(result.stage, "delivery");
  assert.equal(result.expected_sha, w.pr.merge_commit_sha); assert.equal(result.live_sha, result.expected_sha);
  assert.equal(result.verified_at, "2026-11-20T00:06:20.0000001Z");
  assert.equal(result.photo_adoption, "not_assessed"); assert.equal(result.photograph_completion_check, undefined);
  assert.equal(result.publication_authorized, false); assert.equal(result.review_completed, false);
  assert.deepEqual(w.logCalls, [1102, 1103]); assert(w.calls.length <= 22);
  assert(Object.values(result.evidence).every(value => value.run_attempt === 1 && value.url.includes("/job/")));
  assert(!JSON.stringify(result).includes("SECRET")); assert(JSON.stringify(result).length < 2500);
  w.jobs.get(103).pop(); assert.equal(JSON.stringify([w.pr, [...w.runs], [...w.jobs]]), before);
  const plain = new Function(fs.readFileSync(path.join(__dirname, "publication_review_context.js"), "utf8")
    + "\nreturn PublicationReviewContext;")();
  assert.equal((await handoffWorld().read({}, plain)).status, "verified");
});

test("known active CI, finalizer and live jobs return pending without waiting or reading active logs", async () => {
  for (const [id, expected, logCount] of [[101, "ci_pending", 0], [102, "finalizer_pending", 0], [103, "verification_pending", 1]]) {
    const w = handoffWorld({ merged: id === 103 }), run = w.runs.get(id), selected = w.jobs.get(id)[0];
    run.status = selected.status = "in_progress"; run.conclusion = selected.conclusion = null;
    const result = await w.read(id === 101 ? { finalizer_run_id: undefined, verification_run_id: undefined } : {});
    assert.equal(result.status, expected); assert.equal(w.logCalls.length, logCount);
    assert.equal(result.stage, id === 101 ? "ci" : id === 102 ? "finalizer" : "live");
    assert.equal(w.calls.filter(path => path === "/actions/runs/" + id).length, 2, "one snapshot plus stability check, no polling");
  }
});

test("invalid run IDs, unarmed/draft PRs and a normal code merge stay explicit attention", async () => {
  for (const [extra, reason] of [[{ ci_run_id: 0 }, "invalid_status_input"],
    [{ finalizer_run_id: 0 }, "finalizer_run_id_required"], [{ verification_run_id: 0 }, "verification_run_id_required"]]) {
    const result = await handoffWorld().read(extra); assert.equal(result.status, "attention"); assert.equal(result.reason, reason);
  }
  for (const edit of [w => { w.pr.body = "Code-only merge with no opt-in"; },
    w => { w.pr.draft = true; }, w => { w.pr.head.sha = GIT(999); },
    w => { w.pr.base.repo.full_name = "other/repo"; }]) {
    const w = handoffWorld(); edit(w); assert.equal((await w.read()).status, "attention"); assert.equal(w.logCalls.length, 0);
  }
});

test("an open PR's provisional merge SHA, wrong merge parent or non-main commit cannot prove publication", async () => {
  for (const edit of [w => { w.pr.merged = false; w.pr.state = "open";
    w.runs.get(101).pull_requests = [{ number: 14, head: w.pr.head, base: w.pr.base }]; },
  w => { w.commit.parents[1].sha = GIT(99); }, w => { w.commit.parents.pop(); },
  w => { w.ancestry.status = "diverged"; }, w => { w.ancestry.merge_base_commit.sha = GIT(99); }]) {
    const w = handoffWorld(); edit(w); assert.equal((await w.read()).status, "attention");
  }
});

test("latest exact-head CI and all run job attempts remain mandatory", async () => {
  const newer = handoffWorld(); newer.ciInventory.push({ ...clone(newer.runs.get(101)), id: 104, conclusion: "failure" });
  assert.equal((await newer.read()).reason, "newer_or_unrelated_ci_run");
  const listingAttempt = handoffWorld(); listingAttempt.ciInventory = [{ ...listingAttempt.runs.get(101), run_attempt: 2 }];
  assert.equal((await listingAttempt.read()).reason, "ci_attempt_unbound");
  for (const id of [101, 102, 103]) {
    for (const field of ["run_attempt", "run_id", "head_sha", "head_branch"]) {
      const w = handoffWorld(); w.jobs.get(id)[0][field] = field.startsWith("head_") ? "unrelated" : 999;
      assert.equal((await w.read()).status, "attention", id + " " + field);
    }
  }
});

test("wrong workflow, event, repository, PR link, branch or head cannot replace the known run", async () => {
  for (const id of [101, 102, 103]) {
    for (const edit of [run => { run.path = ".github/workflows/unrelated.yml"; },
      run => { run.event = "schedule"; }, run => { run.repository.full_name = "other/repo"; },
      run => { run.head_repository.full_name = "other/repo"; }, run => { run.head_branch = "other-branch"; },
      run => { run.head_sha = GIT(999); }]) {
      const w = handoffWorld(); edit(w.runs.get(id)); assert.equal((await w.read()).status, "attention");
    }
  }
  const w = handoffWorld(); w.runs.get(101).pull_requests = [{ number: 15, head: w.pr.head, base: w.pr.base }];
  assert.equal((await w.read()).reason, "ci_pr_binding_unverified");
  const dispatch = trustedMainFinalizer(handoffWorld(), "workflow_dispatch");
  assert.equal((await dispatch.read()).reason, "finalizer_run_unbound", "manual finalization is outside this reader's supported events");
});

test("successful finalizer jobs returning not_armed, pending, unrelated merge or duplicate outcomes are not publication", async () => {
  for (const outcome of [{ status: "not_armed", pr: 14 }, { status: "ci_pending", pr: 14 },
    { status: "unverified_pr" }, { status: "verification_dispatched", merge_sha: GIT(999) }]) {
    const w = handoffWorld(); w.logs.set(1102, "2026-11-20T00:03:20Z " + JSON.stringify(outcome));
    assert.equal((await w.read()).status, "attention"); assert.deepEqual(w.logCalls, [1102]);
  }
  const w = handoffWorld(); w.logs.set(1102, w.logs.get(1102).repeat(2));
  assert.equal((await w.read()).reason, "finalizer_result_unverified");
});

test("green runs cannot hide skipped, failed, duplicate or missing actual jobs", async () => {
  for (const id of [101, 102, 103]) {
    for (const edit of [jobs => { jobs[0].conclusion = "skipped"; }, jobs => { jobs[0].conclusion = "failure"; },
      jobs => { jobs.push({ ...jobs[0], id: 9999 }); }, jobs => { jobs.length = 0; }]) {
      const w = handoffWorld(); edit(w.jobs.get(id)); assert.equal((await w.read()).status, "attention");
    }
  }
});

test("the public revision line does not bypass later live failures or missing required steps", async () => {
  for (const index of [0, 1, 2, 3]) {
    for (const conclusion of ["skipped", "failure"]) {
      const w = handoffWorld(); w.jobs.get(103)[0].steps[index].conclusion = conclusion;
      assert.equal((await w.read()).reason, "required_step_not_successful");
    }
  }
  const failed = handoffWorld(); failed.jobs.get(103)[0].conclusion = "failure";
  assert.equal((await failed.read()).reason, "live_not_successful");
});

test("live proof must use the exact merged revision in the actual step and attempt", async () => {
  for (const edit of [text => text.replace(/expected=[a-f0-9]+/, "expected=" + GIT(999)),
    text => text.replace(/live=[a-f0-9]+/, "live=" + GIT(999)),
    text => text.replace("Public revision verified:", "echo Public revision verified:"),
    text => text.replace("00:05:20.0000001Z", "00:03:20.0000001Z"),
    text => text.replace("2026-11-20T00:05", "2026-11-19T00:05"),
    text => text.replace(/(Public revision verified:[^\n]+)/, "$1 (docs-only difference; public files unchanged)"),
    text => text.replace(/Verified 8[^\n]+\n/, ""), text => text + text]) {
    const w = handoffWorld(); w.logs.set(1103, edit(w.logs.get(1103)));
    assert.equal((await w.read()).reason, "exact_live_revision_or_cards_unverified");
  }
});

test("fetch errors, truncated wrappers, oversized logs and incomplete inventories are never zero or verified", async () => {
  for (const response of [{ isError: true, structuredContent: {} }, { truncated: true },
    { content: "a".repeat(1024 * 1024 + 1) }, { content: "" }]) {
    const w = handoffWorld(); w.fetchJobLogs = async () => response;
    assert.equal((await w.read({ fetchJobLogs: w.fetchJobLogs })).status, "attention");
  }
  for (const route of ["/actions/runs", "/actions/runs/101/jobs"]) {
    const w = handoffWorld(); w.hook = ({ route: actual }) => actual === route
      ? route.endsWith("jobs") ? { total_count: 2, jobs: w.jobs.get(101) } : { total_count: 101, workflow_runs: w.ciInventory }
      : undefined;
    assert.equal((await w.read()).status, "attention");
    assert.equal(w.calls.filter(value => value === route).length, 1, "no extra pagination or retry");
  }
  const w = handoffWorld(); w.hook = ({ route }) => { if (route === "/actions/runs/101") throw Error("NETWORK_SECRET"); };
  const result = await w.read(); assert.equal(result.reason, "github_get_failed");
  assert.equal(result.operation, "/actions/runs/101"); assert(!JSON.stringify(result).includes("NETWORK_SECRET"));
});

test("changed PR, main, latest CI or run attempt during the snapshot keeps the result unverified", async () => {
  for (const mutation of ["pr", "main", "ci", "attempt"]) {
    const w = handoffWorld(); w.hook = ({ route, count }) => {
      if (mutation === "pr" && route === "/pulls/14" && count === 2)
        return { ...w.pr, head: { ...w.pr.head, sha: GIT(999) } };
      if (mutation === "main" && route === "/git/ref/heads/main" && count === 2) return { object: { sha: GIT(999) } };
      if (mutation === "ci" && route === "/actions/runs" && count === 2)
        return { total_count: 1, workflow_runs: [{ ...w.runs.get(101), id: 999 }] };
      if (mutation === "attempt" && route === "/actions/runs/103" && count === 2)
        return { ...w.runs.get(103), run_attempt: 2 };
    };
    const result = await w.read(); assert.equal(result.status, "attention", mutation); assert.equal(result.stage, "snapshot");
  }
});

function validationWorld() {
  const w = handoffWorld({ merged: false });
  w.pr.draft = true;
  w.pr.body = "AUTHOR_BODY_SECRET: local checkout unavailable; independent review still needed";
  w.jobs.get(101)[0].steps = [
    "Validate article fields, editorial lanes and exact duplicate guards",
    "Run Python checks with a fresh full site build",
  ].map((name, index) => ({ name, status: "completed", conclusion: "success",
    started_at: "2026-11-20T00:0" + index + ":00Z", completed_at: "2026-11-20T00:0" + index + ":59Z" }));
  w.readValidation = (extra = {}, api = context) => api.readValidationStatus({
    fetchRepository: w.fetchRepository, ref: REF, pr: 14, head: GIT(14), ci_run_id: 101, ...extra });
  return w;
}

// Representative lines from the CI for the two editions on #1088. The raw job
// log contains ANSI-colored commands and a skipped count for unrelated suites.
function editorialEvidenceWorld() {
  const w = validationWorld(), [article, python] = w.jobs.get(101)[0].steps;
  Object.assign(article, { started_at: "2026-11-28T10:34:59Z", completed_at: "2026-11-28T10:35:00Z" });
  Object.assign(python, { started_at: "2026-11-28T10:35:02Z", completed_at: "2026-11-28T10:42:38Z" });
  const cases = ["all_existing_reader_copy_can_omit_disclaimer_without_source_edits", "cleanup_is_narrow_and_idempotent",
    "internal_notes_are_not_evidence_but_source_uncertainty_is", "media_contract_stays_tied_to_original_canonical_source",
    "real_xr_experience_and_source_dates_survive_display_cleanup", "rendered_stories_and_shares_do_not_expose_legacy_qualifiers",
    "stage_year_cleanup_preserves_meaningful_dates"];
  const lines = [
    '10:34:59.5548718Z ##[group]Run python3 -c "from scripts.build import load; load()"',
    '10:34:59.5549254Z \x1b[36;1mpython3 -c "from scripts.build import load; load()"\x1b[0m',
    "10:34:59.5550615Z \x1b[36;1mpython3 scripts/editorial_mix.py --check\x1b[0m",
    "10:35:00.0231359Z 2026-11-28: published=2; tracked=2; normal_target=2; normal_remaining=0; quality_advice_scope=next scheduled edition; trend=0, social_life=2, original_satire=0",
    "10:35:02.1067974Z Python test scope: full discovery",
    ...cases.map(name => "10:36:20.1638211Z test_" + name + " (test_editorial_reader_copy.EditorialReaderCopyTests.test_" + name + ") ... ok"),
    "10:42:38.7945510Z Ran 1558 tests in 455.741s",
    "10:42:38.7945740Z OK (skipped=4)",
  ];
  w.logs.set(1101, lines.map(line => "2026-11-28T" + line).join("\n"));
  w.readEditorial = () => w.readValidation({ editorial_day: "2026-11-28", fetchJobLogs: w.fetchJobLogs });
  return w;
}

test("requested editorial checks bind the actual day and reader tests to the exact successful CI job", async () => {
  const w = editorialEvidenceWorld(), ordinary = await w.readValidation({ fetchJobLogs: w.fetchJobLogs });
  assert.equal(ordinary.status, "ci_verified"); assert.equal(ordinary.evidence.ci.editorial_checks, undefined);
  assert.deepEqual(w.logCalls, []);
  const result = await w.readEditorial();
  assert.equal(result.status, "ci_verified", result.reason);
  assert.deepEqual(result.evidence.ci.editorial_checks, {
    day_jst: "2026-11-28", published: 2, tracked: 2, article_load: true, reader_copy_tests: 7,
  });
  assert.deepEqual(w.logCalls, [1101]);
  assert.equal(result.review_completed, false); assert.equal(result.publication_authorized, false);
  assert(!JSON.stringify(result).includes("EDITORIAL_LOG_SECRET"));
});

test("requested editorial evidence cannot be borrowed from a different day, step or unsuccessful suite", async () => {
  for (const change of [
    log => log.replaceAll("from scripts.build import load; load()", "from scripts.build import load"),
    log => log.replace("editorial_mix.py --check", "editorial_mix.py"),
    log => log.replace("2026-11-28: published=", "2026-11-27: published="),
    log => log.replace("10:35:00.0231359Z", "10:35:12.0231359Z"),
    log => log.replaceAll("10:36:20.1638211Z", "10:45:00.1638211Z"),
    log => log.replaceAll("test_editorial_reader_copy.EditorialReaderCopyTests", "test_other.EditorialReaderCopyTests"),
    log => log.replace("... ok", "... FAIL"),
    log => log.replace("Ran 1558 tests in", "Unrecognized: 1558 tests in"),
    log => log.replace("OK (skipped=4)", "FAILED (failures=1)"),
  ]) {
    const w = editorialEvidenceWorld();
    w.logs.set(1101, change(w.logs.get(1101)) + "\n2026-11-28T10:42:38.9000000Z EDITORIAL_LOG_SECRET");
    const result = await w.readEditorial();
    assert.equal(result.status, "attention", String(change)); assert.equal(result.evidence.ci?.editorial_checks, undefined);
    assert(!JSON.stringify(result).includes("EDITORIAL_LOG_SECRET"));
  }
});

test("unapproved drafts can reuse exact-head CI evidence after first read without author text or approval", async () => {
  const w = validationWorld(), before = JSON.stringify([w.pr, [...w.runs], [...w.jobs]]);
  w.wrap = value => ({ structuredContent: { content: JSON.stringify(value) } });
  const result = await w.readValidation();
  assert.equal(result.status, "ci_verified"); assert.equal(result.stage, "ci");
  assert.equal(result.verification, "ci_validation_only");
  assert.equal(result.publication_authorized, false); assert.equal(result.review_completed, false);
  assert.equal(result.photo_adoption, "not_assessed"); assert.equal(result.release_readiness, "not_assessed");
  assert.equal(result.evidence.ci.run_id, 101); assert.equal(result.evidence.ci.run_attempt, 1);
  assert.equal(result.evidence.ci.job_id, 1101); assert.equal(result.evidence.ci.base_sha, BASE);
  assert.deepEqual(result.evidence.ci.validated_steps.map(step => step.name), w.jobs.get(101)[0].steps.map(step => step.name));
  assert(result.evidence.ci.validated_steps.every(step => step.status === "completed" && step.conclusion === "success"));
  assert.deepEqual(Object.keys(result.evidence), ["ci"]);
  assert.equal(result.merge_sha, undefined); assert.equal(result.live_sha, undefined);
  assert(!JSON.stringify(result).includes("SECRET")); assert(JSON.stringify(result).length < 2000);
  assert.equal(w.calls.length, 9); assert.deepEqual(w.logCalls, []);
  assert(!w.calls.some(route => /\/actions\/runs\/(102|103)|\/git\/commits|\/compare\//.test(route)));
  assert.equal(JSON.stringify([w.pr, [...w.runs], [...w.jobs]]), before);
  const plain = new Function(fs.readFileSync(path.join(__dirname, "publication_review_context.js"), "utf8")
    + "\nreturn PublicationReviewContext;")();
  assert.equal((await validationWorld().readValidation({}, plain)).status, "ci_verified");
  assert.equal((await validationWorld().read()).reason, "pr_head_or_state_unbound", "handoff checks still refuse drafts");
  const unarmed = validationWorld(); unarmed.pr.draft = false;
  assert.equal((await unarmed.read()).reason, "current_head_handoff_required", "validation never arms publication");
  assert.equal((await unarmed.readValidation()).status, "ci_verified");
});

test("ordinary handoff discovery binds CI without separately looking up a run", async () => {
  for (const base of [BASE, REF]) {
    const w = validationWorld();
    w.pr.draft = false;
    w.pr.body = "## 通常統合の既存引継ぎ";
    w.runs.get(101).pull_requests[0].base.sha = base;
    w.ciInventory.push({ ...w.runs.get(101), id: 202, head_branch: "another-pr-with-the-same-commit" });
    const result = await w.readValidation({ ci_run_id: undefined });
    assert.equal(result.status, "ci_verified");
    assert.equal(result.evidence.ci.run_id, 101);
    assert.equal(result.evidence.ci.base_matches_main, base === REF);
    assert.equal(result.publication_authorized, false);
    assert.equal(w.calls.length, 9);
  }
  const absent = validationWorld();
  absent.ciInventory = [];
  const missing = await absent.readValidation({ ci_run_id: undefined });
  assert.equal(missing.status, "attention");
  assert.equal(missing.reason, "ci_run_not_observed");

  const racing = validationWorld();
  racing.hook = ({ route, count }) => {
    if (route === "/actions/runs" && count === 2)
      return { total_count: 1, workflow_runs: [{ ...racing.runs.get(101), id: 102 }] };
  };
  const changed = await racing.readValidation({ ci_run_id: undefined });
  assert.equal(changed.status, "attention");
  assert.equal(changed.reason, "ci_changed_during_snapshot");
});

test("validation distinguishes queued CI and known failed runs without polling, logs or finalization", async () => {
  for (const status of ["queued", "in_progress", "waiting"]) {
    const w = validationWorld(); Object.assign(w.runs.get(101), { status, conclusion: null });
    w.jobs.set(101, []);
    const result = await w.readValidation();
    assert.equal(result.status, "ci_pending"); assert.equal(result.stage, "ci");
    assert.equal(result.evidence.ci.validated_steps, undefined);
    assert.equal(w.calls.filter(route => route === "/actions/runs/101").length, 2);
    assert(!w.calls.some(route => route.endsWith("/jobs"))); assert.deepEqual(w.logCalls, []);
  }
  for (const conclusion of ["failure", "cancelled", "timed_out", "action_required", "startup_failure", "stale"]) {
    const w = validationWorld(); w.runs.get(101).conclusion = conclusion; w.jobs.set(101, []);
    const result = await w.readValidation();
    assert.equal(result.status, "ci_failed"); assert.equal(result.evidence.ci.conclusion, conclusion);
    assert.equal(result.evidence.ci.validated_steps, undefined); assert.deepEqual(w.logCalls, []);
  }
  const failedJob = validationWorld(); failedJob.jobs.get(101)[0].conclusion = "failure";
  assert.equal((await failedJob.readValidation()).status, "ci_failed");
});

test("validation never treats unknown, skipped or partial CI steps as completed validation", async () => {
  for (const edit of [
    w => { w.runs.get(101).status = "unknown"; },
    ...[null, "skipped", "neutral"].map(conclusion => w => { w.runs.get(101).conclusion = conclusion; }),
    w => { w.jobs.get(101)[0].conclusion = "skipped"; },
    w => { w.jobs.set(101, []); },
    w => { w.jobs.get(101).push({ ...w.jobs.get(101)[0], id: 999 }); },
    w => { w.jobs.get(101)[0].steps = []; },
    w => { w.jobs.get(101)[0].steps.push({ ...w.jobs.get(101)[0].steps[0] }); },
    ...["skipped", "failure", null].flatMap(conclusion => [0, 1].map(index =>
      w => { w.jobs.get(101)[0].steps[index].conclusion = conclusion; })),
    w => { w.jobs.get(101)[0].steps[1].completed_at = "2026-11-19T00:00:00Z"; },
  ]) {
    const w = validationWorld(); edit(w);
    const result = await w.readValidation(); assert.equal(result.status, "attention", result.reason);
    assert.equal(result.publication_authorized, false); assert.deepEqual(w.logCalls, []);
  }
});

test("validation requires the latest attempt and exact open PR, workflow, branch, repository and head", async () => {
  for (const edit of [
    w => { w.pr.state = "closed"; w.pr.merged = true; },
    w => { w.pr.head.sha = GIT(99); },
    w => { w.pr.base.repo.full_name = "other/repo"; },
    w => { w.pr.head.repo.full_name = "other/repo"; },
    w => { w.ciInventory.push({ ...clone(w.runs.get(101)), id: 104 }); },
    w => { w.ciInventory = [{ ...w.runs.get(101), run_attempt: 2 }]; },
    w => { w.runs.get(101).pull_requests = []; },
    w => { w.runs.get(101).pull_requests[0].number = 99; },
    w => { w.runs.get(101).path = ".github/workflows/other.yml"; },
    w => { w.runs.get(101).event = "push"; },
    w => { w.runs.get(101).repository.full_name = "other/repo"; },
    w => { w.runs.get(101).head_repository.full_name = "other/repo"; },
    w => { w.runs.get(101).head_sha = GIT(99); },
    w => { w.runs.get(101).head_branch = "other-branch"; },
    ...["run_attempt", "run_id", "head_sha", "head_branch"].map(field => w => {
      w.jobs.get(101)[0][field] = field.startsWith("head_") ? "unrelated" : 999;
    }),
  ]) {
    const w = validationWorld(); edit(w);
    assert.equal((await w.readValidation()).status, "attention"); assert.deepEqual(w.logCalls, []);
  }
  assert.equal((await validationWorld().readValidation({ ci_run_id: 0 })).reason, "invalid_status_input");
});

test("validation keeps retrieval failures and changing snapshots explicit instead of reusing stale success", async () => {
  for (const mutation of ["pr", "main", "ci", "attempt", "provider", "jobs", "network"]) {
    const w = validationWorld(); w.hook = ({ route, count }) => {
      if (mutation === "pr" && route === "/pulls/14" && count === 2) return { ...w.pr, body: "changed" };
      if (mutation === "main" && route === "/git/ref/heads/main" && count === 2) return { object: { sha: GIT(99) } };
      if (mutation === "ci" && route === "/actions/runs" && count === 2)
        return { total_count: 1, workflow_runs: [{ ...w.runs.get(101), id: 999 }] };
      if (mutation === "attempt" && route === "/actions/runs/101" && count === 2)
        return { ...w.runs.get(101), run_attempt: 2 };
      if (mutation === "provider" && route === "/actions/runs") return { isError: true, content: "SECRET" };
      if (mutation === "jobs" && route === "/actions/runs/101/jobs") return { total_count: 2, jobs: w.jobs.get(101) };
      if (mutation === "network" && route === "/actions/runs/101") throw Error("NETWORK_SECRET");
    };
    const result = await w.readValidation();
    assert.equal(result.status, "attention", mutation); assert(!JSON.stringify(result).includes("SECRET"));
    assert.deepEqual(w.logCalls, []); assert(w.calls.length <= 9);
  }
});

test("ordinary empty first-read inventory finds only explicit merged photograph handoffs", async () => {
  const sha = i => String(i).repeat(64);
  const rows = ["morning", "old-claim", "evening", "rejected"].map((slug, i) => ({
    slug, article_sha256: sha(i + 1), status: i === 3 ? "rejected" : "missing" }));
  const report = { checkout_sha: REF, photo_followup: rows };
  const prs = [0, 2].map(i => ({ number: 101 + i, state: "closed", merged: true, author_association: "OWNER",
    head: { sha: GIT(i + 10), repo: { full_name: REPO } }, base: { ref: "main", repo: { full_name: REPO } },
    body: "<!-- photo-recovery:1032 -->\nSECRETS_FROM_ORIGINAL_PR\n" +
      marker(GIT(i + 10), { article_sha256: { [rows[i].slug]: rows[i].article_sha256 } }) }));
  const queries = [], open = [];
  let changedPath = "assets/generated/morning.jpg";
  const fetchRepository = async ({ url }) => {
    const u = new URL(url), route = u.pathname.replace("/repos/" + REPO, "");
    if (route === "/git/ref/heads/main") return { object: { sha: REF } };
    if (route === "/pulls") return open;
    if (route === "/compare/" + REF + "..." + GIT(20)) return ownerComparison(changedPath);
    if (route.endsWith("/check-runs")) return { check_runs: [{ name: "Photograph completion", head_sha: REF,
      app: { slug: "github-actions" }, status: "completed", conclusion: "failure", output: { text: JSON.stringify(report) } }] };
    if (route === "/search/issues") {
      const query = u.searchParams.get("q"); queries.push(query);
      const found = prs.filter(pr => query.includes(rows[pr.number - 101].article_sha256));
      return { total_count: found.length, incomplete_results: false, items: found.map(({ number }) => ({ number })) };
    }
    const pr = prs.find(row => route === "/pulls/" + row.number);
    if (pr) return pr;
    throw Error("Unexpected photo lookup " + route);
  };
  const normal = await context.read({ fetchRepository, fetchFile: () => assert.fail("No article needed"), ref: REF });
  assert.equal(normal.open_prs_empty, true); assert.equal(normal.empty, false); assert.deepEqual(normal.attention, []);
  assert.equal(normal.photo_recovery.status, "checked");
  assert.deepEqual(normal.photo_recovery.selected.map(row => row.pr), [101, 103]);
  assert.equal(normal.photo_recovery.may_generate, false);
  assert(!JSON.stringify(normal).includes("SECRETS_FROM_ORIGINAL_PR"));
  assert.equal(queries.length, 3); assert(!queries.some(q => q.includes(rows[3].article_sha256)));
  open.push({ number: 1040, state: "open", draft: false, body: "another work in progress",
    head: { sha: GIT(20), repo: { full_name: REPO } }, base: { sha: REF, ref: "main", repo: { full_name: REPO } } });
  const options = { fetchRepository, ref: REF, report };
  let busy = await context.readPhotoHandoffs(options);
  assert.deepEqual(busy.selected.map(row => row.slug), ["evening"]);
  assert.deepEqual(busy.attention, [{ ...rows[1], reason: "source_pr_not_found" }, { slug: "morning", pr: 1040, reason: "open_owner" }]);
  changedPath = "content/articles.json";
  const fetchFile = async ({ ref, path }) => ({ path, sha: GIT(25), encoding: "utf-8",
    content: JSON.stringify([{ slug: "morning", title: "no change" }, { slug: "evening", title: ref }]) });
  busy = await context.readPhotoHandoffs({ ...options, fetchFile });
  assert.deepEqual(busy.selected.map(row => row.slug), ["morning"]);
  assert.equal((await context.readPhotoHandoffs(options)).status, "unverified");
  changedPath = "docs/EDITORIAL_LOOP.md";
  assert.equal((await context.readPhotoHandoffs(options)).selected.length, 2);
  let inventoryReads = 0;
  const moved = await context.readPhotoHandoffs({ ...options, fetchRepository: args => {
    if (new URL(args.url).pathname.endsWith("/pulls") && ++inventoryReads === 1) return [];
    return fetchRepository(args);
  } });
  assert.equal(moved.status, "unverified"); assert.match(moved.reason, /owners changed/);
  open.length = 0;
  prs[0].body = prs[0].body.replace("<!-- photo-recovery:1032 -->", "");
  prs[1].body = prs[1].body.replace(rows[2].article_sha256, sha(9));
  const gaps = await context.read({ fetchRepository, fetchFile: () => assert.fail("No article needed"), ref: REF });
  assert.equal(gaps.empty, false); assert.equal(gaps.open_pr_count, 0);
  assert.equal(gaps.photo_recovery.may_generate, false); assert.equal(gaps.photo_recovery.next_offset, null);
  assert.deepEqual(gaps.photo_recovery.selected, []);
  assert.deepEqual(gaps.photo_recovery.attention, [
    { ...rows[0], pr: 101, reason: "source_recovery_marker_missing" }, { ...rows[1], reason: "source_pr_not_found" },
    { ...rows[2], pr: 103, reason: "source_article_sha_mismatch" }]);
  const noSource = await context.read({ fetchRepository, fetchFile: () => assert.fail("No article needed"), ref: REF,
    photoReport: { checkout_sha: REF, photo_followup: [rows[1], rows[3]] } });
  assert.equal(noSource.empty, false); assert.equal(noSource.photo_recovery.next_offset, null);
  assert.deepEqual(noSource.photo_recovery.selected, []);
  assert.deepEqual(noSource.photo_recovery.attention, [{ ...rows[1], reason: "source_pr_not_found" }]);
  const pending = { ...rows[0], status: "pending" };
  prs[0].body = "<!-- photo-recovery -->\n" + prs[0].body;
  prs[0].head.sha = GIT(66);
  const inspectPending = () => context.readPhotoHandoffs({ fetchRepository, ref: REF,
    report: { checkout_sha: REF, photo_followup: [pending] } });
  assert.deepEqual((await inspectPending()).attention, [{ ...pending, pr: 101, reason: "source_approval_not_current" }]);
  prs[0].merged = false;
  assert.deepEqual((await inspectPending()).attention, [{ ...pending, pr: 101, reason: "source_pr_mismatch" }]);
  assert.equal((await context.readPhotoHandoffs({ fetchRepository, ref: GIT(9), report })).status, "unverified");
  assert.equal((await context.readPhotoHandoffs({ fetchRepository: () => { throw Error("offline"); }, ref: REF })).status, "unverified");
});

function ownerComparison(path, base = BASE) {
  return { base_commit: { sha: REF }, merge_base_commit: { sha: base }, files: [{ filename: path, status: "modified" }] };
}

function docsAdvance() {
  const side = GIT(3), head = GIT(4), path = "docs/VISUAL_OPERATIONS.md";
  const rows = ["morning", "evening", "weekend", "reserve"].map((slug, i) =>
    ({ slug, article_sha256: (i + 1).toString().repeat(64), status: "missing" }));
  const check = { name: "Photograph completion", head_sha: BASE, status: "completed", conclusion: "failure",
    app: { slug: "github-actions" }, output: { text: JSON.stringify({ checkout_sha: BASE, photo_followup: rows }) } };
  const fixture = {
    missing: { total_count: 0, check_runs: [] }, checked: { total_count: 1, check_runs: [check] },
    diff: { status: "ahead", ahead_by: 2, behind_by: 0, total_commits: 2, base_commit: { sha: BASE },
      merge_base_commit: { sha: BASE }, commits: [{ sha: side }, { sha: REF, parents: [{ sha: BASE }, { sha: side }] }],
      files: [{ filename: path, status: "added" }] },
    intermediate: { sha: side, files: [{ filename: path, status: "added" }] },
    open: [], main: REF, rows, calls: [],
    fetchFile() { throw Error("Unexpected blob lookup"); },
    async fetchRepository({ url }) {
      const u = new URL(url), route = u.pathname.replace("/repos/" + REPO, "");
      fixture.calls.push(route);
      if (route === "/git/ref/heads/main") return { object: { sha: fixture.main } };
      if (route === "/pulls") return fixture.open;
      if (route === "/compare/" + REF + "..." + GIT(8)) return ownerComparison("assets/generated/morning.jpg");
      if (route === "/commits/" + REF + "/check-runs") return fixture.missing;
      if (route === "/commits/" + BASE + "/check-runs") return fixture.checked;
      if (route === "/compare/" + REF + "~1..." + REF) return fixture.diff;
      if (route === "/commits/" + side) return fixture.intermediate;
      if (route === "/search/issues") {
        const i = rows.findIndex(r => u.searchParams.get("q").includes(r.article_sha256));
        assert(i >= 0);
        return { total_count: 1, incomplete_results: false, items: [{ number: 101 + i }] };
      }
      const i = rows.findIndex((_, n) => route === "/pulls/" + (101 + n));
      if (i >= 0) return { number: 101 + i, state: "closed", merged: true, author_association: "OWNER",
        head: { sha: head, repo: { full_name: REPO } }, base: { ref: "main", repo: { full_name: REPO } },
        body: "<!-- photo-recovery -->\n" + marker(head, { article_sha256: { [rows[i].slug]: rows[i].article_sha256 } }) };
      throw Error("Unexpected docs advance lookup: " + route);
    }
  };
  return fixture;
}

test("an explicit recovery slug checks only the named follow-up with the usual source and open-owner guards", async () => {
  const w = docsAdvance(), target = w.rows.at(-1);
  const report = { checkout_sha: REF, photo_followup: w.rows };
  const opts = { ...w, ref: REF, report, slug: target.slug };
  const found = await context.readPhotoHandoffs(opts);
  assert.equal(found.status, "checked"); assert.equal(found.scoped_slug, target.slug); assert.equal(found.next_offset, null);
  assert.deepEqual(found.selected.map(row => [row.pr, row.article_sha256]), [[104, target.article_sha256]]);
  assert.equal(w.calls.filter(path => path === "/search/issues").length, 1);
  assert.equal(found.may_generate, false);
  w.open.push({ number: 1040, state: "open", draft: true, body: "slug: " + target.slug,
    head: { sha: GIT(8), repo: { full_name: REPO } }, base: { sha: REF, ref: "main", repo: { full_name: REPO } } });
  const owned = await context.readPhotoHandoffs(opts);
  assert.deepEqual(owned.selected, []); assert.deepEqual(owned.attention, [{ slug: target.slug, reason: "open_owner", pr: 1040 }]);
  for (const invalid of [{ slug: "unknown" }, { slug: "../invalid" }, { offset: 1 },
    { report: { ...report, checkout_sha: BASE } },
    { report: { ...report, photo_followup: [{ ...target, status: "rejected" }] } }]) {
    const result = await context.readPhotoHandoffs({ ...opts, ...invalid });
    assert.equal(result.status, "unverified"); assert.equal(result.may_generate, false); assert.equal(result.selected, undefined);
  }
});

test("later editions quoting a held photograph do not mask its original approval", async () => {
  const w = docsAdvance(), [target, other] = w.rows;
  const hit = (number, row) => ({ number, body: "<!-- photo-recovery -->\n" + target.article_sha256 + "\n"
    + marker(GIT(4), { article_sha256: { [row.slug]: row.article_sha256 } }) });
  const original = hit(101, target), quote = hit(1093, other);
  async function lookup(items) {
    w.calls.length = 0;
    return context.readPhotoHandoffs({ ref: REF, report: { checkout_sha: REF, photo_followup: [target] },
      fetchRepository: args => args.url.startsWith("https://api.github.com/search/issues?") ?
        { incomplete_results: false, total_count: items.length, items: items.slice(0, 8) } : w.fetchRepository(args) });
  }
  const found = await lookup([quote, original, hit(1099, other)]);
  assert.deepEqual(found.selected.map(row => row.pr), [101]);
  assert.equal(found.may_generate, false);
  assert.deepEqual(w.calls.filter(p => /^\/pulls\/\d+$/.test(p)), ["/pulls/101"]);
  for (const second of [hit(102, target), { number: 102 }, { number: 102, body: "broken marker" }]) {
    const ambiguous = await lookup([original, second]);
    assert.deepEqual(ambiguous.selected, []); assert.equal(ambiguous.attention[0].reason, "ambiguous_source_pr");
  }
  assert.equal((await lookup([quote, hit(1099, other)])).attention[0].reason, "source_pr_not_found");
  assert.equal((await lookup([original, ...Array.from({ length: 8 }, (_, i) => hit(200 + i, other))]))
    .attention[0].reason, "ambiguous_source_pr");
});

test("missing photo rows expose only validated original checkpoint pointers without extra GitHub reads", async () => {
  const w = docsAdvance(), row = w.rows[0], id = "a".repeat(64);
  const source = { version: 2, kind: "native_reservation_steps", phase: "claim_final", identity: id,
    plan: { repository: REPO, slug: row.slug, articleSha256: row.article_sha256, identity: id,
      prompt: "PRIVATE ORIGINAL PROMPT", branch: "native-image-candidate/morning/" + row.article_sha256.slice(0,16) + "-123456789abc" },
    claim: { kind: "native_image_generation_claim", status: "reserved_generation_unconfirmed",
      branch: "native-image-generation-claim/" + id, commit_sha: GIT(4), receipt_sha256: "c".repeat(64),
      receipt_path: "maintenance/native-image-generation-claims/" + id + ".json" } };
  const fixture = extra => "\n```json\n" + JSON.stringify(extra) + "\n```\n";
  async function lookup(extra, entry = row) {
    w.calls.length = 0;
    const result = await context.readPhotoHandoffs({ ref: REF, report: { checkout_sha: REF, photo_followup: [entry] },
      fetchRepository: async args => {
        const value = await w.fetchRepository(args);
        return value.number ? { ...value, updated_at: "2026-11-28T01:00:00Z", body: value.body + extra } : value;
      } });
    assert.equal(result.status, "checked"); assert.equal(result.selected[0].pr, 101);
    assert.equal(result.may_generate, false);
    return result.selected[0].original_lookup;
  }
  await lookup("");
  const baseline = [...w.calls];
  const expected = { candidate_branch: source.plan.branch, claim_branch: source.claim.branch, claim_commit: GIT(4),
    next_operation: "check_existing_candidate_ref", source_pr_updated_at: "2026-11-28T01:00:00Z" };
  assert.deepEqual(await lookup(fixture(source)), expected);
  assert.deepEqual(w.calls, baseline);
  assert.deepEqual(await lookup(fixture({checkpoint:{ ...source, phase:"preflight_commit" }})
    + fixture({plan:source.plan, checkpoint:source})), expected);
  assert.equal(await lookup(fixture(source), { ...row, status: "pending" }), undefined);
  assert.equal(await lookup("claim_final reserved_generation_unconfirmed " + source.claim.branch), undefined);
  assert.equal(await lookup(fixture({...source,plan:{...source.plan,articleSha256:"e".repeat(64)}})), undefined);
  assert.equal(await lookup(fixture({plan:{...source.plan,identity:"f".repeat(64)}, checkpoint:source})), undefined);
  assert.equal(await lookup(fixture({...source,plan:{...source.plan,branch:source.plan.branch+"-ready-"+id}})), undefined);
  assert.equal(await lookup(fixture(source)+fixture({...source,claim:{...source.claim,commit_sha:GIT(13)}})), undefined);
  assert.equal(await lookup(fixture(source)+fixture({...source,phase:"capture",identity:"d".repeat(64),
    plan:{...source.plan,identity:"d".repeat(64)}})), undefined);
});

function readyPhotoWorld() {
  const w = docsAdvance(), target = w.rows[3], directory = "maintenance/native-image-candidates/" + target.slug;
  const branch = "native-image-candidate/" + target.slug + "/" + target.article_sha256.slice(0, 16) + "-123456789abc";
  w.report = { checkout_sha: REF, photo_followup: w.rows };
  w.record = { plan: { repository: REPO, slug: target.slug, articleSha256: target.article_sha256,
    directory, branch, identity: "9".repeat(64), prompt: "PRIVATE ORIGINAL PROMPT" },
    candidate: { branch, jpeg_path: directory + "/candidate.jpg", commit_sha: GIT(17), jpeg_sha256: "a".repeat(64),
      source_sha256: "b".repeat(64), receipt_sha256: "c".repeat(64) },
    review: { decision: "accepted", article_sha256: target.article_sha256, image_sha256: "a".repeat(64),
      reviewed_at: "2026-11-29T11:14:36.781Z", note: "PRIVATE REVIEW NOTE" } };
  const fetch = w.fetchRepository;
  w.update = () => {};
  w.formatBody = text => text;
  function body() {
    return w.formatBody("<!-- photo-recovery -->\n" + marker(GIT(4), { article_sha256: { [target.slug]: target.article_sha256 } })
      + "\n<!-- reviewed-photo-ready -->\n<details><summary>元planと候補</summary>\n\n```json\n"
      + JSON.stringify(w.record) + "\n```\n</details>");
  }
  w.fetchRepository = async args => {
    const url = new URL(args.url);
    if (url.searchParams.get("q")?.includes("reviewed-photo-ready")) {
      w.calls.push("ready search");
      return { incomplete_results: false, total_count: 1,
        items: [{ number: 104, author_association: "OWNER", body: body() }] };
    }
    const reply = await fetch(args);
    if (url.pathname.endsWith("/pulls/104")) {
      w.update();
      return { ...reply, body: body() };
    }
    return reply;
  };
  return w;
}

test("pending JPEGs precede missing originals across pages without changing the pinned inventory", async () => {
  const w = docsAdvance();
  w.rows[1].status = w.rows[3].status = "pending";
  const report = { checkout_sha: REF, photo_followup: w.rows };
  const before = clone(report);
  const opts = { ...w, ref: REF, report };
  const page = await context.readPhotoHandoffs(opts);
  assert.deepEqual(page.selected.map(row => row.pr), [102, 104, 101]);
  assert.equal(page.next_offset, 3);
  assert.equal(page.may_generate, false);
  assert(w.calls.length <= 14);
  const next = await context.readPhotoHandoffs({ ...opts, offset: page.next_offset });
  assert.deepEqual(next.selected.map(row => row.pr), [103]);
  assert.equal(next.next_offset, null);
  assert.deepEqual(report, before);
});

test("a reviewed photo still takes priority over an unreviewed JPEG", async () => {
  const w = readyPhotoWorld();
  w.rows[2].status = "pending";
  const opts = { ...w, ref: REF, report: w.report };
  const page = await context.readPhotoHandoffs(opts);
  assert.deepEqual(page.selected.map(row => row.pr), [104]);
  const next = await context.readPhotoHandoffs({ ...opts, ...page.resume_inventory });
  assert.deepEqual(next.selected.map(row => row.pr), [103, 101, 102]);
});

test("ordinary reviewer prioritizes a marked fourth photograph and resumes the legacy queue within 14 reads", async () => {
  const w = readyPhotoWorld(), opts = { ...w, ref: REF, photoReport: w.report };
  const result = await context.read(opts), page = result.photo_recovery;
  assert.equal(result.empty, false); assert.equal(result.publication_authorized, false);
  assert.equal(page.scoped_slug, "reserve"); assert.equal(page.may_generate, false);
  assert.deepEqual(page.selected.map(row => row.pr), [104]);
  assert.deepEqual(page.selected[0].ready_candidate, {
    candidate_commit: GIT(17), image_sha256: "a".repeat(64), next_operation: "VerifiedPhotoPR.openVerifiedPhotoPR" });
  assert(!JSON.stringify(result).includes("PRIVATE")); assert.deepEqual(page.resume_inventory, { batchSize: 3 });
  assert.equal(page.next_offset, null); assert.equal(w.calls.filter(x => x === "ready search").length, 1);
  assert(w.calls.length <= 14);
  w.calls.length = 0;
  const rest = await context.readPhotoHandoffs({ ...opts, report: w.report, ...page.resume_inventory });
  assert.deepEqual(rest.selected.map(r => r.pr), [101, 102, 103]);
  assert.equal(rest.next_offset, 3); assert(!w.calls.includes("ready search"));
});

test("a trailing ready marker can select the sole candidate among unrelated JSON blocks", async () => {
  const w = readyPhotoWorld();
  const marker = "<!-- reviewed-photo-ready -->";
  const packet = value => "\n```json\n" + JSON.stringify(value) + "\n```\n";
  w.formatBody = source => packet({checks: ["ci"]}) + source.replace(marker, "") + packet({city: "札幌"}) + marker;
  const args = { ...w, ref: REF, report: w.report, slug: "reserve" };
  assert.equal((await context.readPhotoHandoffs(args)).selected[0].ready_candidate.candidate_commit, GIT(17));
  const previous = w.formatBody;
  w.formatBody = source => previous(source) + "\n" + packet({ ...w.record, candidate: { ...w.record.candidate, commit_sha: GIT(22) } });
  assert.equal((await context.readPhotoHandoffs(args)).selected[0].ready_candidate, undefined);
});

test("reviewed pointer requires matching current evidence and respects an open owner", async () => {
  for (const mutate of [
    r => { r.plan.articleSha256 = "e".repeat(64); }, r => { r.plan.repository = "other/repo"; },
    r => { r.candidate.branch += "-ready"; }, r => { r.candidate.commit_sha = "main"; },
    r => { r.candidate.jpeg_path = "assets/other.jpg"; }, r => { r.review.decision = "hold"; },
    r => { r.review.article_sha256 = "e".repeat(64); }, r => { r.review.image_sha256 = "b".repeat(64); },
    r => { r.review.note = ""; }, r => { r.review.reviewed_at = "yesterday"; }
  ]) {
    const w = readyPhotoWorld(); mutate(w.record);
    const result = await context.readPhotoHandoffs({ ...w, ref: REF, report: w.report, slug: "reserve" });
    assert.equal(result.status, "checked"); assert.equal(result.selected[0].ready_candidate, undefined);
    assert(!w.calls.includes("ready search"));
  }
  const w = readyPhotoWorld();
  w.update = () => { w.record.candidate.commit_sha = GIT(22); };
  const moved = await context.readPhotoHandoffs({ ...w, ref: REF, report: w.report });
  assert.deepEqual(moved.selected, []); assert.equal(moved.attention[0].reason, "ready_candidate_changed");
  w.open.push({ number: 1040, state: "open", draft: true, body: "slug: reserve",
    head: { sha: GIT(8), repo: { full_name: REPO } }, base: { sha: REF, ref: "main", repo: { full_name: REPO } } });
  const owned = await context.readPhotoHandoffs({ ...w, ref: REF, report: w.report });
  assert.deepEqual(owned.selected, []);
  assert.deepEqual(owned.attention, [{ slug: "reserve", reason: "open_owner", pr: 1040 }]);
  const empty = await context.readPhotoHandoffs({ ...w, ref: REF,
    report: { checkout_sha: REF, photo_followup: [{ ...w.rows[3], status: "rejected" }] } });
  assert.deepEqual(empty.selected, []); assert.equal(empty.may_generate, false);
});
const guidanceDay = "2026-11-27";
const guidanceText = guidanceDay + ": published=1; tracked=1; desk_next=スポーツ; next=quality-first"
  + "\n題材比較（指定JST日までの直近7本・公開順）：見出し・summary"
  + "\n- 11/26 20:09｜スポーツ｜四方の客席へ踊る｜選手が向き合う方向を変えた。";
function guidanceCheck(w, ref) {
  const check = w.checked.check_runs[0];
  check.head_sha = ref;
  check.output.text = JSON.stringify({ checkout_sha: ref, editorial_guidance: { [guidanceDay]: guidanceText,
    "2026-11-28": "OTHER_DAY" }, photo_followup: ["PHOTO_DATA"] });
  if (ref === REF) w.missing = w.checked;
  return check;
}
test("editor can read just the pinned day's guidance in one GET even when photographs are outstanding", async () => {
  const w = docsAdvance();
  guidanceCheck(w, REF);
  assert.deepEqual(await context.readEditorialGuidance({ ...w, ref: REF, day: guidanceDay }),
    { status: "verified", ref: REF, check_sha: REF, day: guidanceDay, report: guidanceText });
  assert.deepEqual(w.calls, ["/commits/" + REF + "/check-runs"]);
});

test("editorial guidance carries a proven docs advance, with a final main check", async () => {
  const w = docsAdvance(), read = () => context.readEditorialGuidance({ ...w, ref: REF, day: guidanceDay });
  guidanceCheck(w, BASE);
  assert.deepEqual(await read(), { status: "verified", ref: REF, check_sha: BASE, day: guidanceDay, report: guidanceText });
  assert.equal(w.calls.length, 5);
  w.main = BASE;
  assert.deepEqual(await read(), { status: "unavailable" });
  w.main = REF;
  w.intermediate.files[0].filename = "content/articles.json";
  assert.deepEqual(await read(), { status: "unavailable" });
});

function dailySnapshotAdvance() {
  const w = docsAdvance();
  Object.assign(w.diff, { ahead_by: 1, total_commits: 1, commits: [{ sha: REF, parents: [{ sha: BASE }] }],
    files: [{ filename: "analytics/daily/2026-11-26.json", status: "added" }] });
  const check = w.checked.check_runs[0];
  check.output.text = JSON.stringify({ ...JSON.parse(check.output.text), editorial_guidance: { [guidanceDay]: guidanceText } });
  return w;
}

test("daily readership snapshot preserves the pinned writing input and paginated photograph handoffs", async () => {
  const w = dailySnapshotAdvance(), opts = { ...w, ref: REF };
  assert.deepEqual(await context.readEditorialGuidance({ ...opts, day: guidanceDay }),
    { status: "verified", ref: REF, check_sha: BASE, day: guidanceDay, report: guidanceText });
  assert.equal(w.calls.length, 4);
  w.calls.length = 0;
  const reviewer = await context.read(opts), page = reviewer.photo_recovery;
  assert.equal(reviewer.empty, false);
  assert.deepEqual([page.status, page.check_sha, page.may_generate], ["checked", BASE, false]);
  assert(page.next_offset > 0 && w.calls.length <= 14);
  w.calls.length = 0;
  const next = await context.readPhotoHandoffs({ ...opts, offset: page.next_offset });
  assert.deepEqual([...page.selected, ...next.selected].map(row => row.pr), [101, 102, 103, 104]);
  assert.equal(next.next_offset, null);
  assert(w.calls.length <= 14);
});

test("daily snapshot pages the default photo lookup within budget when several other PRs are open", async () => {
  const w = dailySnapshotAdvance();
  for (const number of [1040, 1063, 1064]) w.open.push({ number, state: "open", draft: false, body: "",
    head: { sha: GIT(number), repo: { full_name: REPO } }, base: { sha: REF, ref: "main", repo: { full_name: REPO } } });
  const opts = { ref: REF, fetchRepository: async arg => {
    if (w.open.some(pr => arg.url.includes("/compare/" + REF + "..." + pr.head.sha + "?"))) {
      w.calls.push(arg.url);
      return ownerComparison("docs/GUIDE.md");
    }
    return w.fetchRepository(arg);
  } };
  const first = await context.readPhotoHandoffs(opts);
  assert.equal(first.status, "checked"); assert.equal(first.next_offset, 2);
  assert.equal(first.may_generate, false); assert(w.calls.length <= 14);
  w.calls.length = 0;
  const next = await context.readPhotoHandoffs({ ...opts, offset: first.next_offset });
  assert.equal(next.status, "checked"); assert.equal(next.next_offset, null);
  assert.deepEqual([...first.selected, ...next.selected].map(row => row.pr), [101, 102, 103, 104]);
  assert(w.calls.length <= 14);
});

test("current photo inventory paginates with a shared article edit and another open PR", async () => {
  const w = docsAdvance(), check = w.checked.check_runs[0];
  check.head_sha = REF;
  check.output.text = JSON.stringify({ checkout_sha: REF, photo_followup: w.rows });
  w.missing = w.checked;
  for (const number of [1037, 1079]) w.open.push({ number, state: "open", draft: false, body: "",
    head: { sha: GIT(number), repo: { full_name: REPO } }, base: { sha: REF, ref: "main", repo: { full_name: REPO } } });
  const opts = { ref: REF, fetchRepository: async arg => {
    const route = new URL(arg.url).pathname.replace("/repos/" + REPO, "");
    if (route.startsWith("/compare/")) {
      w.calls.push(route);
      return ownerComparison(route.endsWith(GIT(1037)) ? "content/articles.json" : "docs/OPERATIONS.md");
    }
    return w.fetchRepository(arg);
  }, fetchFile: async ({ path, ref }) => {
    w.calls.push(path);
    return { path, sha: GIT(25), encoding: "utf-8", content: JSON.stringify([{ slug: "evening", title: ref }]) };
  } };
  const first = await context.readPhotoHandoffs(opts);
  assert.equal(first.status, "checked"); assert.equal(first.next_offset, 3);
  assert.deepEqual(first.selected.map(row => row.pr), [101, 103]);
  assert.deepEqual(first.attention, [{ slug: "evening", reason: "open_owner", pr: 1037 }]);
  assert.equal(first.may_generate, false); assert(w.calls.length <= 14);
  w.calls.length = 0;
  const next = await context.readPhotoHandoffs({ ...opts, offset: first.next_offset });
  assert.equal(next.status, "checked"); assert.equal(next.next_offset, null);
  assert.deepEqual(next.selected.map(row => row.pr), [104]);
  assert.equal(next.may_generate, false); assert(w.calls.length <= 14);
});

test("a readership snapshot and two open article PRs fit a single photo handoff within 14 reads", async () => {
  const w = dailySnapshotAdvance(), ledger = "content/articles.json";
  for (const number of [1091, 1093]) w.open.push({ number, state: "open", draft: true, body: "",
    head: { sha: GIT(number), repo: { full_name: REPO } }, base: { sha: REF, ref: "main", repo: { full_name: REPO } } });
  let editTarget = false, damage = () => {};
  const opts = { ref: REF, batchSize: 1, fetchRepository: args => {
    const owner = w.open.find(pr => args.url.endsWith("/compare/" + REF + "..." + pr.head.sha + "?per_page=1"));
    if (!owner) return w.fetchRepository(args);
    w.calls.push(args.url);
    const diff = ownerComparison(ledger, owner.number === 1091 ? BASE : REF);
    damage(diff);
    return diff;
  }, fetchFile: ({ path, ref }) => {
    assert.equal(path, ledger); w.calls.push(ref);
    const title = editTarget && ref === w.open[1].head.sha ? "in review" : "unchanged";
    return { path, sha: GIT(25), encoding: "utf-8", content: JSON.stringify([{ slug: "morning", title }]) };
  } };
  const first = await context.readPhotoHandoffs(opts);
  assert.equal(first.status, "checked"); assert.equal(first.next_offset, 1);
  assert.deepEqual(first.selected.map(row => row.pr), [101]);
  assert.deepEqual(first.attention, []); assert.equal(first.may_generate, false);
  assert.equal(w.calls.length, 14);
  w.calls.length = 0; editTarget = true;
  const owned = await context.readPhotoHandoffs(opts);
  assert.deepEqual(owned.selected, []);
  assert.deepEqual(owned.attention, [{ slug: "morning", reason: "open_owner", pr: 1093 }]);
  assert.equal(w.calls.length, 14);
  for (damage of [diff => { diff.base_commit.sha = BASE; }, diff => { delete diff.merge_base_commit; },
    diff => { diff.files = Array(100).fill(diff.files[0]); }, diff => { diff.files[0].status = "renamed"; }]) {
    w.calls.length = 0;
    const invalid = await context.readPhotoHandoffs(opts);
    assert.equal(invalid.status, "unverified"); assert.equal(invalid.may_generate, false);
    assert.equal(invalid.selected, undefined); assert(w.calls.length <= 14);
  }
});

test("snapshot carry rejects edits, mixed or unproven changes and a changed main", async () => {
  for (const change of [
    w => { w.diff.files[0].status = "modified"; },
    w => { w.diff.files[0].status = "removed"; },
    w => { w.diff.files[0].previous_filename = "content/articles.json"; },
    w => { w.diff.files[0].filename = "analytics/daily/2026-02-30.json"; },
    w => { w.diff.files[0].filename = "analytics/daily/archive/2026-11-26.json"; },
    w => { w.diff.files.push({ filename: "content/articles.json", status: "modified" }); },
    w => { w.diff.files.push({ filename: "analytics/daily/2026-11-25.json", status: "added" }); },
    w => { w.diff.commits[0].parents.push({ sha: GIT(3) }); },
    w => { w.diff.total_commits++; },
    w => { w.main = BASE; }
  ]) {
    const w = dailySnapshotAdvance(); change(w);
    assert.deepEqual(await context.readEditorialGuidance({ ...w, ref: REF, day: guidanceDay }), { status: "unavailable" });
    const photos = await context.readPhotoHandoffs({ ...w, ref: REF, batchSize: 1 });
    assert.equal(photos.status, "unverified", change.toString());
    assert.equal(photos.may_generate, false);
  }
});

test("invalid dates, untrusted checks and incomplete daily outputs cannot supply editorial guidance", async () => {
  const w = docsAdvance(), check = guidanceCheck(w, REF);
  const read = (day = guidanceDay, ref = REF) => context.readEditorialGuidance({ ...w, ref, day });
  for (const day of ["2026-02-30", "2026-2-03", "2026-11-27\n"]) assert.equal((await read(day)).status, "unavailable");
  assert.equal((await read(guidanceDay, "main")).status, "unavailable");
  assert.equal(w.calls.length, 0);
  assert.deepEqual(await read("2026-11-29"), { status: "unavailable" });
  for (const mutate of [
    c => { c.app = { slug: "untrusted" }; }, c => { c.status = "in_progress"; }, c => { c.head_sha = BASE; },
    c => { c.output.text = JSON.stringify({ checkout_sha: BASE, editorial_guidance: { [guidanceDay]: guidanceText } }); },
    c => { c.output.text = JSON.stringify({ checkout_sha: REF, photo_followup: [] }); },
    ...[guidanceText.replace(guidanceDay, "2026-11-28"), guidanceDay + ": published=0",
      guidanceText.replace("desk_next=", "desk="), guidanceText.split("\n").slice(0, 2).join("\n")].map(incomplete =>
      c => { c.output.text = JSON.stringify({ checkout_sha: REF, editorial_guidance: { [guidanceDay]: incomplete } }); })
  ]) {
    const broken = clone(check); mutate(broken); w.missing.check_runs = [broken];
    assert.deepEqual(await read(), { status: "unavailable" });
  }
  w.fetchRepository = () => { throw Error("offline"); };
  assert.deepEqual(await read(), { status: "unavailable" });
});

test("normal reviewer carries explicit photo handoffs across a proven docs merge within the callback budget", async () => {
  const w = docsAdvance(), opts = { ...w, ref: REF };
  const first = await context.read(opts);
  assert.equal(first.empty, false);
  const page = first.photo_recovery;
  assert.equal(page.status, "checked");
  assert.equal(page.check_sha, BASE);
  assert.equal(page.may_generate, false);
  assert(page.selected.length > 0 && page.next_offset > 0);
  assert(w.calls.length <= 14);
  w.calls.length = 0;
  const next = await context.readPhotoHandoffs({ ...opts, offset: page.next_offset });
  assert.equal(next.status, "checked");
  assert(w.calls.length <= 14);
  assert.deepEqual([...page.selected, ...next.selected].map(row => row.pr), [101, 102, 103, 104]);
  assert.equal(next.next_offset, null);
  w.open.push({ number: 1040, state: "open", draft: false, body: null,
    head: { sha: GIT(8), repo: { full_name: REPO } }, base: { sha: REF, ref: "main", repo: { full_name: REPO } } });
  const owner = await context.readPhotoHandoffs({ ...opts, batchSize: 1 });
  assert.deepEqual(owner.selected, []);
  assert.deepEqual(owner.attention, [{ slug: "morning", pr: 1040, reason: "open_owner" }]);
});

test("docs fallback rejects changed then reverted content, incomplete diffs, stale checks and moved main", async () => {
  for (const damage of [
    w => { w.diff.status = "diverged"; },
    w => { w.diff.merge_base_commit.sha = GIT(9); },
    w => { w.diff.commits.at(-1).parents[0].sha = GIT(9); },
    w => { w.diff.total_commits++; },
    w => { w.diff.files = Array(300).fill(w.diff.files[0]); },
    w => { w.intermediate.files = Array(100).fill(w.diff.files[0]); },
    w => { w.diff.files[0].filename = "content/articles.json"; },
    w => { w.diff.files[0] = { filename: "docs/article.md", status: "renamed", previous_filename: "content/articles.json" }; },
    // The net diff is docs-only but the branch wrote an article and the merge reverted it.
    w => { w.intermediate.files[0].filename = "content/articles.json"; },
    w => { w.intermediate.truncated = true; },
    w => { w.intermediate = { error: "offline" }; },
    w => { w.checked.check_runs[0].head_sha = GIT(9); },
    w => { w.checked.check_runs[0].app.slug = "other-app"; },
    w => { w.checked.check_runs[0].output.text = JSON.stringify({ checkout_sha: REF, photo_followup: [] }); },
    w => { w.missing = { check_runs: [] }; },
    w => { w.main = BASE; }
  ]) {
    const w = docsAdvance(); damage(w);
    const result = await context.readPhotoHandoffs({ ...w, ref: REF, batchSize: 1 });
    assert.equal(result.status, "unverified", damage.toString());
    assert.equal(result.may_generate, false);
    assert.equal(result.selected, undefined);
    assert(w.calls.length <= 14);
  }
  const w = docsAdvance();
  w.missing = { total_count: 1, check_runs: [{ name: "Photograph completion", head_sha: REF, status: "in_progress" }] };
  assert.equal((await context.readPhotoHandoffs({ ...w, ref: REF })).status, "unverified");
  assert.equal(w.calls.length, 1);
});

test("checks each main advance, including a reverted earlier change, and stops reading at the callback limit", async () => {
  const w = docsAdvance(), seen = [];
  let forbidden = false, longChain = false;
  const fetchRepository = async ({ url }) => {
    const route = new URL(url).pathname.replace("/repos/" + REPO, "");
    seen.push(route);
    const rev = route.match(/^\/commits\/([a-f0-9]{40})\/check-runs$/)?.[1];
    if (rev === REF || rev === GIT(9) || (rev && longChain)) return w.missing;
    const cmp = route.match(/^\/compare\/([a-f0-9]{40})~1\.\.\.\1$/)?.[1];
    if (cmp) {
      const base = cmp === REF ? GIT(9) : longChain ? GIT(parseInt(cmp, 16) + 1) : BASE;
      return { ...w.diff, ahead_by: 1, total_commits: 1, base_commit: { sha: base }, merge_base_commit: { sha: base },
        commits: [{ sha: cmp, parents: [{ sha: base }] }],
        files: [{ filename: forbidden && cmp === GIT(9) ? "content/articles.json" : "docs/GUIDE.md", status: "modified" }] };
    }
    return w.fetchRepository({ url });
  };
  const opts = { ...w, ref: REF, batchSize: 1, fetchRepository };
  assert.equal((await context.readPhotoHandoffs(opts)).check_sha, BASE);
  forbidden = true;
  assert.equal((await context.readPhotoHandoffs(opts)).status, "unverified");
  forbidden = false; longChain = true; seen.length = 0;
  const normal = await context.read(opts);
  assert.equal(normal.photo_recovery.status, "lookup_required");
  assert.equal(normal.empty, false);
  assert(seen.length <= 14);
  seen.length = 0;
  assert.equal((await context.readPhotoHandoffs(opts)).status, "unverified");
  assert.equal(seen.length, 14);
});
