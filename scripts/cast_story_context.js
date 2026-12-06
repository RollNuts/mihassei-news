/* Small, read-only creator input from immutable catalog/story JSON.
 * Load with new Function(source + '\nreturn CastStoryContext;')().
 * This selects recorded metadata; it never verifies JPEG bytes or approves a post.
 */
var CastStoryContext = (function () {
  "use strict";
  const SHA = /^[0-9a-f]{64}$/, GIT = /^[0-9a-f]{40}$/, SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  const CUT = /^(?:0[1-9]|10)$/, JST = 9 * 60 * 60 * 1000;
  const REPOSITORY = "RollNuts/mihassei-news", WEEKLY_PATH = "docs/DAILY_EDITORIAL_BRIEF.md";
  const CATALOG_PATH = "content/photo_issues.json";
  const WEEKLY_ANCHOR = "weekly-stock-handoff", WEEKLY_REF = WEEKLY_PATH + "#" + WEEKLY_ANCHOR;
  const PERSONA = ["occupation", "casting_specialty", "first_person", "personality", "voice", "likes", "weakness"];

  function object(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }
  function text(value, limit, label) {
    if (typeof value !== "string" || !value.trim() || value.length > limit)
      throw Error("Invalid " + label);
    return value;
  }
  function stamp(value) {
    const m = typeof value === "string" && value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?(Z|[+-](\d{2}):(\d{2}))$/);
    if (!m) throw Error("A valid timezone-aware timestamp is required");
    const y = Number(m[1]), month = Number(m[2]), day = Number(m[3]);
    const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (y < 1 || month < 1 || month > 12 || day < 1 || day > days[month - 1]
        || Number(m[4]) > 23 || Number(m[5]) > 59 || Number(m[6]) > 59
        || (m[7] !== "Z" && (Number(m[8]) > 23 || Number(m[9]) > 59)))
      throw Error("Invalid calendar timestamp");
    const ms = Date.parse(value);
    if (!Number.isFinite(ms)) throw Error("Invalid timestamp");
    return ms;
  }
  function jstDay(ms) { return new Date(ms + JST).toISOString().slice(0, 10); }
  function compare(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  function character(model) {
    const input = model.character, result = {};
    if (!object(input)) throw Error("Missing creator character");
    for (const key of PERSONA) {
      const value = input[key];
      if (key === "likes" || key === "personality" && Array.isArray(value)) {
        if (!Array.isArray(value) || !value.length || value.length > 20)
          throw Error("Invalid creator " + key);
        result[key] = value.map(item => text(item, 1000, "creator " + key));
      } else result[key] = text(value, 1500, "creator " + key);
    }
    return result;
  }

  function indexStories(stories, modelId, clock) {
    if (!object(stories) || stories.schema_version !== 1 || !Array.isArray(stories.stories)
        || !SLUG.test(modelId || "")) throw Error("Invalid creator context inputs");
    const day = jstDay(clock), records = [], ids = new Set(), todayIds = [];
    let futureToday = 0;
    for (const story of stories.stories) {
      if (!object(story)) throw Error("Invalid story record");
      if (story.model_id !== modelId) continue;
      const time = stamp(story.published_at);
      const id = text(story.id, 100, "creator story ID");
      if (!SLUG.test(id) || ids.has(id)) throw Error("Invalid or duplicate creator story ID");
      ids.add(id);
      if (time <= clock) records.push({ story, time });
      if (jstDay(time) !== day) continue;
      if (time <= clock) todayIds.push(id);
      else futureToday++;
    }
    return { records, daily: { jst_day: day, weekly_stock_status: "not_checked", today_has_record: todayIds.length + futureToday > 0,
      today_story_ids: todayIds.sort(), future_today_record_count: futureToday } };
  }

  function build({ catalog, stories, modelId, now } = {}) {
    const clock = stamp(now);
    return creatorContext(catalog, indexStories(stories, modelId, clock), modelId, now, clock);
  }

  function photoLocation({ issue_slug, cut_id, image_sha256 }) {
    if (typeof issue_slug !== "string" || !SLUG.test(issue_slug)
        || typeof cut_id !== "string" || !CUT.test(cut_id)
        || typeof image_sha256 !== "string" || !SHA.test(image_sha256))
      throw Error("Invalid creator photo reference");
    return {
      path: "assets/generated/photo-issue-" + issue_slug + "-" + cut_id + ".jpg",
      url: "/photo/weekly/" + issue_slug + "/" + cut_id + ".jpg?v=" + image_sha256.slice(0, 12)
    };
  }

  function creatorModel(catalog, modelId) {
    const matches = catalog.models.filter(model => object(model) && model.id === modelId);
    const model = matches[0];
    if (matches.length !== 1 || model.fictional !== true || !Number.isInteger(model.age)
        || model.age < 20 || model.age > 99) throw Error("Unknown fictional adult creator");
    return model;
  }

  function creatorContext(catalog, index, modelId, now, clock) {
    if (!object(catalog) || catalog.schema_version !== 1 || !Array.isArray(catalog.models)
        || !Array.isArray(catalog.issues)) throw Error("Invalid creator context inputs");
    const model = creatorModel(catalog, modelId);
    const persona = { id: modelId, name: text(model.name, 100, "creator name"),
      age: model.age, fictional: true, character: character(model) };

    const candidates = [], bindings = new Map(), issueIds = new Set();
    for (const issue of catalog.issues) {
      if (!object(issue) || issue.model_id !== modelId || issue.state !== "published") continue;
      const published = stamp(issue.published_at);
      if (published > clock) continue;
      if (!SLUG.test(issue.slug || "") || issueIds.has(issue.slug))
        throw Error("Invalid or duplicate creator issue");
      issueIds.add(issue.slug);
      const snapshot = issue.model_snapshot;
      if (!SHA.test(issue.issue_sha256 || "") || snapshot?.id !== modelId
          || snapshot.fictional !== true || !Number.isInteger(snapshot.age) || snapshot.age < 20 || snapshot.age > 99
          || !SHA.test(snapshot.master?.sha256 || "") || !Array.isArray(issue.shots) || !object(issue.images)
          || issue.generation_holds !== undefined && (!object(issue.generation_holds) || Object.keys(issue.generation_holds).length)) continue;
      const setting = issue.setting;
      if (!object(setting) || !Number.isInteger(setting.year) || setting.year < 2031
          || !Number.isInteger(setting.month) || setting.month < 1 || setting.month > 12) continue;
      const cuts = new Set();
      for (const shot of issue.shots) {
        if (!object(shot) || !CUT.test(shot.id || "") || cuts.has(shot.id))
          throw Error("Invalid or duplicate creator cut");
        cuts.add(shot.id);
        const image = issue.images[shot.id], review = image?.review;
        if (!object(image) || !object(review) || review.decision !== "accepted"
            || !SHA.test(image.sha256 || "") || review.issue_sha256 !== issue.issue_sha256
            || review.image_sha256 !== image.sha256 || review.cut_id !== shot.id
            || review.master_sha256 !== snapshot.master.sha256) continue;
        const source = { issue_slug: issue.slug, cut_id: shot.id, image_sha256: image.sha256 };
        const location = photoLocation(source);
        if (image.path !== location.path) continue;
        const reviewed = stamp(review.reviewed_at);
        if (reviewed > published || reviewed > clock) continue;
        const photo = { ...source, issue_sha256: issue.issue_sha256, ...location,
          alt: text(shot.alt, 300, "creator photo alt"),
          setting: { year: setting.year, month: setting.month } };
        candidates.push({ photo, published });
        bindings.set(issue.slug + "/" + shot.id + "/" + image.sha256, photo);
      }
    }

    const own = [], used = new Map();
    let excludedStoryCount = 0;
    for (const { story, time } of index.records) {
      const source = story.source;
      const photo = object(source) && bindings.get(source.issue_slug + "/" + source.cut_id + "/" + source.image_sha256);
      if (!photo || story.setting?.year !== photo.setting.year || story.setting?.month !== photo.setting.month) {
        excludedStoryCount++;
        continue;
      }
      const body = text(story.text, 180, "creator story text");
      used.set(source.image_sha256, Math.max(used.get(source.image_sha256) ?? -Infinity, time));
      own.push({ time, story: { id: story.id, published_at: story.published_at, text: body,
        source: { issue_slug: source.issue_slug, cut_id: source.cut_id, image_sha256: source.image_sha256 } } });
    }
    own.sort((a, b) => b.time - a.time || compare(a.story.id, b.story.id));
    candidates.sort((a, b) => {
      const aUsed = used.get(a.photo.image_sha256), bUsed = used.get(b.photo.image_sha256);
      if (aUsed !== bUsed) {
        if (aUsed === undefined) return -1;
        if (bUsed === undefined) return 1;
        return aUsed - bUsed;
      }
      return b.published - a.published || compare(a.photo.issue_slug, b.photo.issue_slug)
        || compare(a.photo.cut_id, b.photo.cut_id);
    });
    const distinct = [], hashes = new Set();
    for (const { photo } of candidates) if (!hashes.has(photo.image_sha256)) {
      hashes.add(photo.image_sha256);
      distinct.push(photo);
    }
    return { schema_version: 1, verification: "metadata_only", image_bytes_verified: false,
      open_prs: "unknown", as_of: now, ...index.daily, model: persona,
      recent_stories: own.slice(0, 3).map(row => row.story),
      excluded_story_record_count: excludedStoryCount, photo_candidate_count: distinct.length,
      photos: distinct.slice(0, 5) };
  }
  function filePayload(reply, path) {
    let data = reply;
    for (let depth = 0; depth < 4; depth++) {
      if (!object(data) || data.isError || data.error || data.error_code || data.truncated || data.content_truncated)
        throw Error("GitHub fetch_file failed: " + path);
      if (data.structuredContent !== undefined) { data = data.structuredContent; continue; }
      if (data.result !== undefined) { data = data.result; continue; }
      if (data.encoding !== "utf-8" || typeof data.content !== "string" || !GIT.test(data.sha || "")
          || data.path !== undefined && data.path !== path)
        throw Error("Expected a complete UTF-8 GitHub file and blob SHA: " + path);
      return data;
    }
    throw Error("Unrecognized GitHub fetch_file response: " + path);
  }
  async function fileAt(fetchFile, ref, path) {
    let reply;
    try { reply = await fetchFile({ repository_full_name: REPOSITORY, path, ref, encoding: "utf-8" }); }
    catch (_) { throw Error("GitHub fetch_file failed: " + path); }
    return filePayload(reply, path);
  }
  async function readWeeklyHandoff({ fetchFile, ref, modelName, modelId } = {},
      getCatalog = async () => JSON.parse((await fileAt(fetchFile, ref, CATALOG_PATH)).content)) {
    const byId = modelId !== undefined;
    const validOwner = byId ? typeof modelId === "string" && SLUG.test(modelId) && modelName === undefined
      : typeof modelName === "string" && !!modelName.trim() && modelName === modelName.trim()
        && modelName.length <= 100 && !/[\r\n*]/.test(modelName);
    if (typeof fetchFile !== "function" || typeof ref !== "string" || ref.length !== 40 || !GIT.test(ref)
        || !validOwner)
      throw Error("Provide fetchFile, a full immutable commit SHA, and one creator ID or exact display name");
    const source = { repository: REPOSITORY, ref, weekly_handoff: WEEKLY_REF };
    const result = { ...(byId ? { model_id: modelId } : { model_name: modelName }), weekly_stock_status: "not_checked", source };
    let file;
    try { file = await fileAt(fetchFile, ref, WEEKLY_PATH); }
    catch (_) { return { ...result, status: "unverified", reason: "weekly_file_unavailable" }; }
    source.blob_sha = file.sha;
    const lines = file.content.split(/\r?\n/);
    const marker = '<a id="' + WEEKLY_ANCHOR + '"></a>';
    let i = lines.indexOf(marker);
    if (i < 0 || i !== lines.lastIndexOf(marker))
      return { ...result, status: "unverified", reason: "weekly_section_unverified" };
    i++;
    while (i < lines.length && !lines[i].trim()) i++;
    const issue = /^- \*\*第[1-9][0-9]*号\*\*\s+—\s+\S/;
    if (!issue.test(lines[i]) || !lines[i + 1]?.startsWith("- "))
      return { ...result, status: "unverified", reason: "weekly_section_unverified" };
    let handoff, matchedName, legacyName = modelName;
    const ownerCounts = new Map();
    for (i++; i < lines.length && lines[i].startsWith("- "); i++) {
      const row = /^- \*\*([^*]+)\*\*\s+—\s+(.+)$/.exec(lines[i]);
      if (!row || issue.test(lines[i])) return { ...result, status: "unverified", reason: "weekly_section_unverified" };
      const profile = /^\[([^\[\]]+)\]\(https:\/\/veripsa\.com\/photo\/models\/([a-z0-9]+(?:-[a-z0-9]+)*)\/\)(?:の繰越)?$/.exec(row[1]);
      if (!profile && /[\[\]():/]/.test(row[1]))
        return { ...result, status: "unverified", reason: "weekly_creator_unverified" };
      if (!profile && legacyName === undefined) {
        try {
          const catalog = await getCatalog();
          legacyName = text(creatorModel(catalog, modelId).name, 100, "creator name");
          if (catalog.models.filter(model => model?.name === legacyName).length !== 1)
            throw Error("Ambiguous creator name");
        } catch (_) { return { ...result, status: "unverified", reason: "weekly_creator_unverified" }; }
      }
      const ownerName = profile ? profile[1] : row[1].replace(/の繰越$/, "");
      ownerCounts.set(ownerName, (ownerCounts.get(ownerName) || 0) + 1);
      const matchesOwner = byId && profile ? profile[2] === modelId : ownerName === legacyName;
      if (!matchesOwner) continue;
      if (handoff !== undefined) return { ...result, status: "unverified", reason: "duplicate_model_handoff" };
      matchedName = ownerName;
      handoff = row[2].trim();
      if (!handoff || handoff.length > 1500)
        return { ...result, status: "unverified", reason: "invalid_model_handoff" };
    }
    if (ownerCounts.get(matchedName) > 1) return { ...result, status: "unverified", reason: "duplicate_model_handoff" };
    return handoff === undefined ? { ...result, status: "not_listed" } : { ...result, status: "found", handoff };
  }
  // Inspect only the creator's explicitly pinned recovery packet. Keep file
  // handles private to the current producer cell. No reuse or generation grant.
  async function originalQueue(weekly, modelId, fetchFile, getCatalog, keepOriginals) {
    const links = [...(weekly.handoff || "").matchAll(/https:\/\/github\.com\/RollNuts\/mihassei-news\/blob\/([a-f0-9]{40})\/(maintenance\/photo-issue-plans\/[a-z0-9-]+\/)(library-receipts\.json|source-inventory-unreceived-\d{8}\.json)\)/g)];
    if (!links.length) return;
    const [, commit, dir, file] = links[0];
    const base = { commit, path: dir + file, may_generate: false, image_bytes_verified: false };
    const check = ok => { if (!ok) throw Error("Invalid original handoff"); };
    try {
      check(links.length === 1);
      const load = async (name, sha = commit) => JSON.parse((await fileAt(fetchFile, sha, dir + name)).content);
      const [data, catalog] = await Promise.all([load(file), getCatalog()]);
      check(Array.isArray(data.items) && data.items.length > 0 && data.items.length <= 30 &&
        catalog.models.filter(model => model.id === modelId).length === 1 && Array.isArray(catalog.issues));
      const used = new Set();
      for (const issue of catalog.issues) {
        if (issue.state === "published") check(object(issue.images) && Object.keys(issue.images).length === issue.shots.length);
        for (const entry of Object.values(issue.images || {})) {
          for (const sha of [entry.source_sha256, entry.source_png_sha256]) if (sha) used.add(sha);
        }
      }
      const files = [], seen = new Set();
      function add(row, name, ref) {
        check(typeof row.source_sha256 === "string" && SHA.test(row.source_sha256) && !seen.has(row.source_sha256) && typeof name === "string" &&
          /^[^/\\\x00-\x1f]+\.png$/i.test(name) && [row.source_bytes, row.width, row.height].every(n => Number.isSafeInteger(n) && n > 0));
        seen.add(row.source_sha256);
        if (!used.has(row.source_sha256)) files.push({ file_name:name, source_sha256:row.source_sha256,
          bytes:row.source_bytes, width:row.width, height:row.height, ...ref });
      }
      const library = file === "library-receipts.json";
      if (library) {
        const issue = dir.split("/")[2];
        check(data.issue === issue && typeof data.source_inventory_commit === "string" && GIT.test(data.source_inventory_commit) &&
          data.source_inventory_path === dir + "original-inventory.json" && data.count === data.items.length);
        const [qa, inventory] = await Promise.all([load("source-original-qa.json"), load("original-inventory.json",data.source_inventory_commit)]);
        check(qa.model_id === modelId && inventory.model_id === modelId && qa.issue === issue && inventory.issue === issue &&
          typeof data.source_chat_url === "string" && /^https:\/\/chatgpt\.com\/c\/[a-f0-9-]{36}$/.test(data.source_chat_url) &&
          qa.source_inventory.commit === data.source_inventory_commit && qa.source_inventory.path === data.source_inventory_path &&
          qa.source_inventory.source_chat_url === data.source_chat_url && data.source_chat_url === inventory.source_chat_url);
        for (const row of qa.items.filter(item => item.editorial_status === "usable_reserve")) {
          const ordinal = row.source_ordinal;
          const [receipts, sources] = [data,inventory].map(input => input.items.filter(item => item.source_ordinal === ordinal));
          check(Number.isSafeInteger(ordinal) && ordinal > 0 && receipts.length === 1 && sources.length === 1);
          const r = receipts[0], s = sources[0];
          check(row.original_individually_displayed_and_seen === true && r.status === "succeeded" && r.source_format === "PNG" &&
            r.source_chat_url === data.source_chat_url && r.source_sha256 === row.source_sha256 && r.source_sha256 === s.sha256 &&
            r.source_bytes === s.bytes && r.height === s.height && r.width === s.width &&
            r.source_filename === s.filename && r.source_filename === row.filename &&
            r.source_observed_file_id === s.observed_file_id && row.observed_file_id === s.observed_file_id &&
            /^file_[a-z0-9_-]+$/i.test(r.file_id) && /^libfile_[a-z0-9_-]+$/i.test(r.library_file_id));
          add(r,r.file_name,{file_id:r.file_id,library_file_id:r.library_file_id,source_ordinal:ordinal});
        }
      } else {
        check(data.kind === "source_inventory_unreceived" && data.model_id === modelId);
        for (const row of data.items) {
          check(row.model_id === modelId);
          add(row,row.filename,{source_ordinal:row.source_ordinal ?? null});
        }
      }
      // A completed, unsuccessful lookup is historical evidence. Retain the
      // hashes for new exports without queueing the same lookup every day.
      const exhausted = !library && data.current_local_originals_accessible === 0 &&
        data.library_exact_file_name_matches === 0 && data.github_originals_uploaded === 0 &&
        data.items.every(row => row.status === "sources_observed_not_received" &&
          !row.library_file_id && !row.observed_file_id);
      const next = !files.length ? "no_unused_reference" : library ? "materialize_verified_reference" :
        exhausted ? "match_new_exports_only" : "look_up_original_names";
      if (keepOriginals) await keepOriginals({model_id:modelId, commit, path:base.path, files});
      return {...base, status:"references_only", count:files.length, next};
    } catch (_) { return {...base, status:"unverified", next:"recheck_original_handoff"}; }
  }
  // An editor adds this pin only after reading the original and JPEG bytes.
  // The daily producer needs just the pinned metadata and current publication hashes.
  async function savedReserve(weekly, modelId, supply, fetchFile, getCatalog) {
    const label = "原本・JPEG照合済み";
    if (!weekly.handoff?.includes(label)) return;
    const unknown = {status:"unverified", may_generate:false};
    const check = ok => { if (!ok) throw Error("Invalid reserve evidence"); };
    try {
      const pins = [...weekly.handoff.matchAll(/\[原本・JPEG照合済み\]\(https:\/\/github\.com\/RollNuts\/mihassei-news\/blob\/([a-f0-9]{40})\/maintenance\/photo-issue-plans\/([a-z0-9-]+)\/handoff\.json\)/g)];
      check(pins.length === 1);
      const [,commit,issue] = pins[0], dir = "maintenance/photo-issue-plans/" + issue + "/";
      check(SLUG.test(issue) && supply?.candidate_heads?.[issue] === commit);
      const [file,catalog] = await Promise.all([fileAt(fetchFile,commit,dir+"handoff.json"),getCatalog()]);
      const data = JSON.parse(file.content), used = new Set(), seen = new Set(), cuts = [];
      check(data.model_id === modelId && catalog.issues.some(i => i.slug === issue && i.model_id === modelId && i.state === "published"));
      for (const i of catalog.issues) {
        if (i.state === "published") check(i.shots.length === Object.keys(i.images).length);
        for (const img of Object.values(i.images || {})) {
          check(SHA.test(img.sha256) && SHA.test(img.source_sha256));
          used.add(img.source_sha256); used.add(img.sha256);
          if (img.source_png_sha256) used.add(img.source_png_sha256);
        }
      }
      function add(id,src,jpeg) {
        check(typeof id === "string" && /^(?:0[1-9]|[12]\d|30)$/.test(id) && !seen.has(id));
        seen.add(id);
        check(src.path === dir+"originals/"+id+".png" && jpeg.path === dir+"jpeg/"+id+".jpg");
        for (const hash of [src.sha256,jpeg.sha256]) {
          check(SHA.test(hash) && !seen.has(hash));
          seen.add(hash);
        }
        if (!used.has(src.sha256) && !used.has(jpeg.sha256)) cuts.push(id);
      }
      if (data.editorial_review) {
        const review = data.editorial_review;
        check(data.issue === issue && review.model_id === modelId && review.face_and_body_reference_checked === true &&
          review.reviewed_jpeg_count === data.candidates.length && Array.isArray(review.reserve));
        for (const id of review.reserve) {
          const rows = data.candidates.filter(r => r.candidate_number === id);
          check(rows.length === 1 && rows[0].issue === issue && rows[0].model_id === modelId &&
            !review.selected.some(s => s.candidate_number === id));
          add(id,rows[0].source,rows[0].jpeg);
        }
      } else {
        const post = data.post_publication_stock;
        check(data.issue_candidate === issue && post.published_issue === issue && Array.isArray(post.usable_original_ordinals) &&
          post.known_usable_unpublished_count === post.usable_original_ordinals.length);
        for (const n of post.usable_original_ordinals) {
          const rows = data.sources.filter(r => r.ordinal === n), reviews = post.stock_review.decisions.filter(r => r.ordinal === n);
          check(Number.isInteger(n) && rows.length === 1 && reviews.length === 1 && reviews[0].decision === "usable_unpublished_stock" &&
            !post.near_duplicate_hold_ordinals.includes(n) && !post.pending_review_ordinals.includes(n));
          const r = rows[0];
          check(r.raw_sha256 === reviews[0].raw_sha256 && r.jpeg_sha256 === reviews[0].jpeg_sha256);
          add(String(n).padStart(2,"0"),{path:r.raw_github_path,sha256:r.raw_sha256},{path:r.jpeg_github_path,sha256:r.jpeg_sha256});
        }
      }
      return {status:"reviewed_subset",issue,commit,cuts,needed_for_six:Math.max(0,6-cuts.length),
        needed_for_ten:Math.max(0,10-cuts.length),may_generate:false};
    } catch (_) { return unknown; }
  }
  async function read({ fetchFile, fetchRepository, inspectWeekly, keepOriginals, ref, modelId, now, skipIfRecorded = false, compactPhotos = false } = {}) {
    const clock = stamp(now);
    if (typeof fetchFile !== "function" || !GIT.test(ref || "") || !SLUG.test(modelId || "")
        || typeof skipIfRecorded !== "boolean" || typeof compactPhotos !== "boolean")
      throw Error("Provide fetchFile, a full immutable commit SHA, and a creator ID");
    const storyPath = "content/photo_stories/" + modelId + ".json";
    const historyPath = "content/photo_stories.json";
    const source = { repository: REPOSITORY, ref, story_path: storyPath, weekly_handoff: WEEKLY_REF, blob_shas: {} };
    async function load(path) {
      const file = await fileAt(fetchFile, ref, path);
      source.blob_shas[path] = file.sha;
      return JSON.parse(file.content);
    }
    let catalogRequest;
    const getCatalog = () => catalogRequest ??= load(CATALOG_PATH);
    const [catalog, history, stream, weekly, supply] = await Promise.all([
      skipIfRecorded ? undefined : getCatalog(), load(historyPath), load(storyPath),
      readWeeklyHandoff({ fetchFile, ref, modelId }, getCatalog),
      inspectWeekly && Promise.resolve().then(() => inspectWeekly({ modelId, now, fetchRepository, fetchFile }))
        .catch(() => ({ status: "unverified", may_generate: false, next: "recheck_weekly_ledger" }))
    ]);
    if (weekly.source.blob_sha) source.blob_shas[WEEKLY_PATH] = weekly.source.blob_sha;
    const weeklyHandoff = { status: weekly.status };
    const originals = await originalQueue(weekly, modelId, fetchFile, getCatalog, keepOriginals);
    if (originals) weeklyHandoff.originals = originals;
    const reserve = await savedReserve(weekly,modelId,supply,fetchFile,getCatalog);
    if (reserve) weeklyHandoff.reserve = reserve;
    if (supply) {
      // Give the producer one next operation even on days with a published story.
      let next = supply.next;
      if (next !== "recheck_weekly_ledger" && next !== "recover_reserved_original") {
        if (weekly.status === "unverified" || originals?.status === "unverified" || reserve?.status === "unverified") next = "recheck_original_handoff";
        else if (["materialize_verified_reference","look_up_original_names"].includes(originals?.next)) next = originals.next;
        else if (reserve?.cuts.length >= 6) next = "send_selection_to_editor";
        else if (next === "check_originals_and_transport") next = "check_stock_then_probe_if_low";
      }
      weeklyHandoff.supply = {...supply, producer_next:next};
    }
    if (weekly.handoff) weeklyHandoff.handoff = weekly.handoff;
    if (weekly.reason) weeklyHandoff.reason = weekly.reason;
    for (const doc of [history, stream]) {
      if (!object(doc) || doc.schema_version !== 1 || !Array.isArray(doc.stories))
        throw Error("Invalid creator story catalog");
    }
    if (stream.stories.some(row => !object(row) || row.model_id !== modelId))
      throw Error("Creator story file contains another model");
    const stories = { schema_version: 1, stories: history.stories.concat(stream.stories) };
    const index = indexStories(stories, modelId, clock);
    if (skipIfRecorded && index.daily.today_has_record) {
      return { schema_version: 1, verification: "story_records_only", image_bytes_verified: false,
        open_prs: "unknown", as_of: now, model_id: modelId, ...index.daily, weekly_handoff: weeklyHandoff, source };
    }
    if (supply && !index.daily.today_has_record) {
      weeklyHandoff.pr_note = "近況PR本文の承認欄の外に週刊の確認結果を1行。生成器・原本読取の不足、または実際の確認工程と結果のみ。未確認は未確認。原本ID・パス・生エラーは書かない。近況は止めない。";
    }
    const result = creatorContext(catalog ?? await getCatalog(), index, modelId, now, clock);
    if (compactPhotos) {
      result.photos = result.photos.map(({ issue_slug, cut_id, image_sha256, alt, setting }) =>
        ({ issue_slug, cut_id, image_sha256, alt, setting }));
    }
    return { ...result, weekly_handoff: weeklyHandoff, source };
  }
  return Object.freeze({ build, read, readWeeklyHandoff, photoLocation });
})();
if (typeof module !== "undefined" && module.exports) module.exports = CastStoryContext;
