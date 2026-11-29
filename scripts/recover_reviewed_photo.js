/* Finish the existing reviewer's accepted photo handoff through its ordinary
 * GitHub connector. No generation, visual decision, merge or deploy here. */
var ReviewedPhotoRecovery = (function () {
  "use strict";
  const repository = "RollNuts/mihassei-news";
  const base = "https://api.github.com/repos/" + repository;
  const GIT = /^[0-9a-f]{40}$/, SHA = /^[0-9a-f]{64}$/, SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  const RUN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{7,199}$/, LOGIN = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/;
  function matches(pattern, value) { return typeof value === "string" && pattern.test(value); }
  function check(condition, message) { if (!condition) throw Error(message); }
  function unpack(reply) {
    const value = reply?.structuredContent ?? reply;
    check(value && !reply.isError && !value.error && !value.error_code && !reply.truncated
      && !value.truncated && !value.content_truncated && !reply.content_truncated, "Incomplete GitHub response");
    return value;
  }
  function claim(body) {
    const blocks = [...(body || "").matchAll(/^<!-- publication-finalize\s*\n([\s\S]*?)\n-->\r?$/gm)];
    check(blocks.length === 1, "Expected one publication-finalize approval");
    return JSON.parse(blocks[0][1]);
  }
  function acceptedHandoff(source, number) {
    const body = source?.body;
    check(source?.number === number && source.state === "closed" && source.merged === true
      && source.base?.repo?.full_name === repository && source.base.ref === "main"
      && source.head?.repo?.full_name === repository && GIT.test(source.head.sha)
      && ["OWNER", "MEMBER", "COLLABORATOR"].includes(source.author_association)
      && typeof body === "string" && body.split(/\r?\n/).includes("<!-- reviewed-photo-ready -->")
      && /^<!-- photo-recovery(?::[1-9][0-9]*)? -->\r?$/m.test(body),
      "Expected a merged same-repository photo handoff");
    const approval = claim(body);
    check(approval?.version === 1 && approval.kind === "news" && approval.approved_head === source.head.sha
      && approval.first_read === "passed" && approval.merge_after_ci === true && matches(LOGIN, approval.authorized_by)
      && matches(RUN, approval.author_run) && matches(RUN, approval.reviewer_run) && approval.author_run !== approval.reviewer_run,
      "Source approval does not match the article head");
    const records = [];
    for (const block of body.matchAll(/^```json[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*\r?$/gm)) {
      const value = JSON.parse(block[1]);
      if (value?.review || value?.candidate?.commit_sha && value.plan) records.push(value);
    }
    check(records.length === 1, "Expected one stored original candidate and its visual decision");
    const {plan, candidate, review} = records[0];
    check(plan?.repository === repository && matches(SLUG, plan.slug) && SHA.test(plan.articleSha256)
      && approval.article_sha256?.[plan.slug] === plan.articleSha256
      && candidate?.branch === plan.branch && candidate.jpeg_path === plan.directory + "/candidate.jpg"
      && GIT.test(candidate.commit_sha) && [candidate.receipt_sha256, candidate.source_sha256, candidate.jpeg_sha256].every(s => SHA.test(s))
      && review?.decision === "accepted" && review.article_sha256 === plan.articleSha256 && review.image_sha256 === candidate.jpeg_sha256,
      "Source handoff does not bind the accepted candidate to this article");
    return {plan, candidate, review, approval};
  }
  function sourceMarker(sourcePr, candidateCommit) {
    return "<!-- recovered-photo-source:" + sourcePr + ":" + candidateCommit + " -->";
  }
  function bodyFor({plan, candidate, approval, sourcePr, commit, login}) {
    const marker = sourceMarker(sourcePr, candidate.commit_sha);
    const consent = {version: 1, kind: "news", approved_head: commit, authorized_by: login,
      author_run: approval.author_run, reviewer_run: approval.reviewer_run, first_read: "passed", merge_after_ci: true,
      article_sha256: {[plan.slug]: plan.articleSha256}};
    return [marker, "slug: " + plan.slug, "", "元PR #" + sourcePr + " の採用済み写真を掲載します。",
      "候補 " + candidate.commit_sha + " / JPEG SHA-256 " + candidate.jpeg_sha256, "",
      "<!-- publication-finalize", JSON.stringify(consent, null, 2), "-->"].join("\n");
  }
  async function run({github, stager, readPhotoHandoffs, sourcePr, report}, branchOnly) {
    check(Number.isSafeInteger(sourcePr) && sourcePr > 0, "Expected the source PR number");
    async function get(path) {
      const nonce = Date.now().toString(36) + Math.random().toString(36).slice(2);
      const value = unpack(await github.fetch({url: base + path + (path.includes("?") ? "&" : "?") + "read_nonce=" + nonce}));
      return typeof value.content === "string" ? JSON.parse(value.content) : value;
    }
    const source = await get("/pulls/" + sourcePr);
    const {plan, candidate, review, approval} = acceptedHandoff(source, sourcePr);
    const branch = "photo-recovery/" + plan.slug + "-" + plan.articleSha256.slice(0, 12);
    const marker = sourceMarker(sourcePr, candidate.commit_sha);
    const auth = branchOnly ? await github.verify_source_approval(source) : unpack(await github.get_user_login({}));
    const login = auth?.login;
    check(matches(LOGIN, login) && (!branchOnly || SHA.test(auth.proof)), "Missing authenticated reviewer or source-body attribution");
    const evidence = branchOnly ? {source_pr: sourcePr, source_head: source.head.sha, slug: plan.slug,
      article_sha256: plan.articleSha256, candidate_commit: candidate.commit_sha, candidate_sha256: candidate.jpeg_sha256,
      proof: auth.proof} : {};
    for (const writer of new Set([login, approval.authorized_by, source.user?.login])) {
      check(matches(LOGIN, writer), "Unidentified source or reviewer");
      const access = unpack(await github.get_repo_collaborator_permission({repository_full_name: repository, username: writer}));
      check(["admin", "maintain", "write"].includes(access.permission), "Source or reviewer lacks repository write permission");
    }
    async function findPull() {
      const rows = await get("/pulls?state=all&head=" + encodeURIComponent("RollNuts:" + branch) + "&base=main&per_page=2");
      check(Array.isArray(rows) && rows.length <= 1, "Recovery PR ownership is ambiguous");
      if (!rows.length) return null;
      const pr = rows[0], consent = claim(pr.body);
      check(pr.head?.ref === branch && GIT.test(pr.head.sha) && pr.head.repo?.full_name === repository
        && pr.base?.ref === "main" && pr.base.repo?.full_name === repository && Number.isSafeInteger(pr.number)
        && pr.number > 0 && pr.body.split(/\r?\n/).includes(marker) && pr.user?.login === consent.authorized_by
        && consent.approved_head === pr.head.sha && consent.first_read === "passed" && consent.kind === "news"
        && consent.version === 1 && consent.merge_after_ci === true && consent.author_run === approval.author_run
        && consent.reviewer_run === approval.reviewer_run
        && consent.article_sha256?.[plan.slug] === plan.articleSha256, "Recovery PR has a different owner, approval or head");
      // list-pulls omits 'merged'; use its real merged_at, including after ref deletion.
      check(pr.state === "open" || pr.state === "closed" && pr.merged_at, "Recovery PR was closed without merging");
      return {status: pr.state === "open" ? "open" : "merged", pr: pr.number, head: pr.head.sha, branch};
    }
    const previous = await findPull();
    if (previous) return {...evidence, ...previous};
    async function head() {
      const refs = await get("/git/matching-refs/heads/" + branch);
      check(Array.isArray(refs) && (refs.length === 0 || refs.length === 1 && refs[0].ref === "refs/heads/" + branch
        && refs[0].object?.type === "commit" && GIT.test(refs[0].object.sha)), "Ambiguous recovery branch");
      return refs.length ? refs[0].object.sha : null;
    }
    const main = (await stager.cloudStatus()).main_commit_sha;
    check(GIT.test(main), "Unverified current main");
    const existing = await head();
    let parent = main, saved;
    if (existing) {
      saved = await get("/git/commits/" + existing);
      check(saved.sha === existing && saved.parents?.length === 1 && GIT.test(saved.parents[0].sha)
        && GIT.test(saved.tree?.sha), "Recovery commit must have one known parent and tree");
      parent = saved.parents[0].sha;
      if (parent !== main) {
        const diff = await get("/compare/" + parent + "..." + main + "?per_page=1");
        check(diff.status === "ahead" && diff.merge_base_commit?.sha === parent && diff.base_commit?.sha === parent,
          "Recovery parent is outside current main history");
      }
    }
    const prepared = await stager.preparePublication({plan, candidateCommitSha: candidate.commit_sha,
      originPullRequestNumber: sourcePr, expectedHeadSha: parent, articleSha256: plan.articleSha256,
      reviewSource: JSON.stringify(review), ...(existing && {existingRecoveryHeadSha: existing, recoveryMainSha: main})});
    const c = prepared.candidate;
    check(prepared.status === "prepared_not_published" && prepared.branch === branch && prepared.expectedHeadSha === parent
      && c.commitSha === candidate.commit_sha && c.sourcePngSha256 === candidate.source_sha256
      && c.jpegSha256 === candidate.jpeg_sha256 && c.receiptSha256 === candidate.receipt_sha256
      && Number.isSafeInteger(c.jpegBytes) && c.jpegBytes > 0 && c.jpegBytes <= 700 * 1024,
      "Immutable candidate or prepared recovery differs from the reviewed handoff");
    const owner = await readPhotoHandoffs({fetchRepository: github.fetch, fetchFile: github.fetch_file, ref: main, slug: plan.slug,
      ...(report !== undefined && {report})});
    check(owner.status === "checked" && owner.selected.length === 1 && owner.selected[0].pr === sourcePr
      && owner.selected[0].article_sha256 === plan.articleSha256 && owner.selected[0].slug === plan.slug
      && owner.selected[0].head === source.head.sha, "Current article is missing, changed, or already has a recovery owner");
    async function guard() {
      const state = await stager.cloudStatus();
      check(state.state === "active" && state.main_commit_sha === main && Number.isSafeInteger(state.jpeg_bytes)
        && Number.isSafeInteger(state.jpeg_cap_bytes) && state.jpeg_bytes + c.jpegBytes <= state.jpeg_cap_bytes,
        "Stop, main revision or storage guard changed");
    }
    async function write(name, args) {
      await guard();
      return unpack(await github[name]({repository_full_name: repository, ...args}));
    }
    function objectSha(value, type) {
      const ids = [value.sha, value[type + "_sha"], value[type]?.sha].filter(id => id !== undefined);
      check(ids.length && ids.every(id => GIT.test(id) && id === ids[0]), "Invalid " + type + " response");
      return ids[0];
    }
    async function checkSource() {
      const live = await get("/pulls/" + sourcePr);
      check(live.body === source.body && live.head?.sha === source.head.sha && live.merged === true,
        "Source handoff changed during recovery");
      if (branchOnly) {
        const fresh = await github.verify_source_approval(live);
        check(fresh.login === login && fresh.proof === auth.proof, "Source-body editor or contents changed");
      }
    }
    const tree = objectSha(await write("create_tree", {base_tree_sha: prepared.baseTreeSha, tree_elements: prepared.files}), "tree");
    let commit = existing;
    if (existing) {
      check(saved.tree.sha === tree, "Existing recovery branch content differs from the exact three-file tree");
    } else {
      commit = objectSha(await write("create_commit", {tree_sha: tree, parent_sha: parent, message: "Publish reviewed photograph for " + plan.slug}), "commit");
      const actual = await get("/git/commits/" + commit);
      check(actual.sha === commit && actual.tree?.sha === tree && actual.parents?.length === 1 && actual.parents[0].sha === parent,
        "Created commit does not contain the prepared tree and single main parent");
      await checkSource();
      try { await write("create_branch", {branch_name: branch, sha: commit}); }
      catch (error) { if (await head() !== commit) throw error; }
    }
    check(await head() === commit, "Recovery branch moved before opening its PR");
    await checkSource();
    if (branchOnly) {
      await guard();
      return {...evidence, status: "branch_ready", head: commit, branch, base_sha: parent, jpeg_bytes: c.jpegBytes};
    }
    const body = bodyFor({plan, candidate, approval, sourcePr, commit, login});
    try {
      await write("create_pull_request", {head: branch, base: "main", title: "採用写真を掲載 " + plan.slug, body});
    } catch (error) {
      const recovered = await findPull();
      if (recovered?.head === commit) return recovered;
      throw error;
    }
    const opened = await findPull();
    check(opened?.head === commit, "Opened PR could not be verified at the prepared head");
    return opened;
  }
  return {publish: options => run(options, false), prepareBranch: options => run(options, true)};
})();
if (typeof module !== "undefined" && module.exports) module.exports = ReviewedPhotoRecovery;
