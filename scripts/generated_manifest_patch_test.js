"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const test = require("node:test");
const patch = require("./generated_manifest_patch.js");
const slug = "new-photo", imageSource = '{ "seed": 18446744073709551615, "note": "brace } and \\\" quote" }';
const input = manifestSource => ({ manifestSource, slug, imageSource });

test("preserves existing source, nested 64-bit seeds, whitespace and the raw new record", () => {
  const old = '{\r\n "version":1, "images": {"old-photo":{"seed":937335361030604073,'
    + '"previous_generation":{"seed":8233372666452194521},"note":"} \\\" images"}\r\n },'
    + ' "rejected":{"old-trial":{"trial_seed":4016510582796096107}}, "extra":[{},[1]]\r\n}\n';
  const result = patch.appendImage(input(old));
  const inserted = ',\n    "new-photo": ' + imageSource + '\n  ';
  assert.equal(result.replace(inserted, ""), old, "every pre-existing character survives unchanged");
  assert.ok(result.includes(imageSource), "new record's numeric literals also remain verbatim");
  const decoded = JSON.parse(result);
  assert.deepEqual(Object.keys(decoded.images), ["old-photo", slug]);
  assert.deepEqual(decoded.rejected, JSON.parse(old).rejected);
});

test("locates the top-level images member despite strings, nested decoys and escaped keys", () => {
  const old = '{"rejected":{"images":{"x":1}},"version":1,"note":"images } [ {",'
    + '"ima\\u0067es": { },"later":{"images":[]}}';
  const result = patch.appendImage(input(old));
  assert.deepEqual(Object.keys(JSON.parse(result).images), [slug]);
  assert.ok(result.includes('"ima\\u0067es": { '));
  assert.ok(result.endsWith('},"later":{"images":[]}}'));
  assert.equal(result.replace('\n    "new-photo": ' + imageSource + '\n  ', ""), old);
});

test("actual current manifest keeps all existing literal bytes when appending a fixture", () => {
  const source = fs.readFileSync(path.join(__dirname, "../assets/generated/manifest.json"), "utf8");
  const result = patch.appendImage(input(source));
  assert.equal(result.replace(',\n    "new-photo": ' + imageSource + '\n  ', ""), source);
  const before = JSON.parse(source), after = JSON.parse(result);
  delete after.images[slug];
  assert.deepEqual(after, before);
});

test("refuses replacement and decoded duplicate member names", () => {
  assert.throws(() => patch.appendImage(input('{"version":1,"images":{"new-photo":{}},"rejected":{}}')), /already exists/);
  for (const source of [
    '{"version":1,"images":{},"ima\\u0067es":{},"rejected":{}}',
    '{"version":1,"images":{"x":{},"\\u0078":{}},"rejected":{}}',
    '{"version":1,"images":{},"rejected":{"x":{"seed":1,"seed":2}}}'
  ]) assert.throws(() => patch.appendImage(input(source)), /Duplicate/);
  assert.throws(() => patch.appendImage({ ...input('{"version":1,"images":{},"rejected":{}}'),
    imageSource: '{"sha256":"first","sha256":"second"}' }), /Duplicate/);
});

test("fails closed on malformed JSON, schema, slug and non-object records", () => {
  for (const source of [null, "", '{"version":1,}', '[]', '{}',
    '{"version":2,"images":{},"rejected":{}}',
    '{"version":1,"images":[],"rejected":{}}',
    '{"version":1,"images":{},"rejected":[]}'])
    assert.throws(() => patch.appendImage(input(source)));
  const valid = '{"version":1,"images":{},"rejected":{}}';
  for (const record of [null, "", "[]", '"text"', "null", "1", "{bad}"])
    assert.throws(() => patch.appendImage({ ...input(valid), imageSource: record }));
  for (const badSlug of ["", "../photo", "a_b", "A", "x\n", null])
    assert.throws(() => patch.appendImage({ ...input(valid), slug: badSlug }), /slug/);
});

test("loads in plain V8 without CommonJS or Node globals and never mutates its inputs", () => {
  const source = fs.readFileSync(path.join(__dirname, "generated_manifest_patch.js"), "utf8");
  const pure = new Function(source + "\nreturn GeneratedManifestPatch;")();
  const args = Object.freeze(input('{"version":1,"images":{},"rejected":{}}'));
  assert.equal(pure.appendImage(args), patch.appendImage(args));
  assert.deepEqual(Object.keys(pure), ["appendImage", "appendReview"]);
});

test("review append preserves old and new literal integers and refuses replacement or duplicate members", () => {
  const reviewsSource = '{"version":1,"reviews":{"old":{"counter":937335361030604073}},"extra":8233372666452194521}\n';
  const reviewSource = '{"decision":"accepted","observation":18446744073709551615}';
  const args = {reviewsSource, slug, reviewSource};
  const result = patch.appendReview(args);
  assert.equal(result.replace(',\n    "new-photo": ' + reviewSource + '\n  ', ""), reviewsSource);
  assert.throws(() => patch.appendReview({...args, slug: "old"}), /already exists/);
  assert.throws(() => patch.appendReview({...args, reviewSource: '{"decision":"accepted","decision":"rejected"}'}), /Duplicate/);
  assert.throws(() => patch.appendReview({...args, reviewsSource: '{"version":1,"reviews":{},"reviews":{}}'}), /Duplicate/);
  for (const reviewsSource of ['[]', '{}', '{"version":2,"reviews":{}}', '{"version":1,"reviews":[]}'])
    assert.throws(() => patch.appendReview({...args, reviewsSource}));
});

test("a recovery and a concurrent new photo merge both real ledgers without rewriting their bytes", t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "news-ledger-merge-"));
  t.after(() => fs.rmSync(tmp, {recursive: true, force: true}));
  const files = ["fresh", "base", "recovered"].map(name => path.join(tmp, name));
  for (const [name, insert] of [
    ["../assets/generated/manifest.json", (source, slug, atStart) => patch.appendImage({manifestSource: source, slug, imageSource, atStart})],
    ["../content/visual_reviews.json", (source, slug, atStart) => patch.appendReview({reviewsSource: source, slug, reviewSource: imageSource, atStart})]
  ]) {
    const original = fs.readFileSync(path.join(__dirname, name), "utf8");
    const fresh = insert(original, "fixture-new-article", false);
    const recovered = insert(original, "fixture-recovered-photo", true);
    assert.equal(recovered.replace('\n    "fixture-recovered-photo": ' + imageSource + ",", ""), original);
    [fresh, original, recovered].forEach((value, i) => fs.writeFileSync(files[i], value));
    execFileSync("git", ["merge-file", ...files]);
    assert.equal(fs.readFileSync(files[0], "utf8"), insert(fresh, "fixture-recovered-photo", true));
  }
});
