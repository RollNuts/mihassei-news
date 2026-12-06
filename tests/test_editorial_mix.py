"""Tests for editorial 3/2/2 metadata and duplicate guards."""
from __future__ import annotations

import copy
import json
import tempfile
import unittest
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from scripts import build

from scripts.editorial_mix import (
    EDITORIAL_PAYOFFS,
    EDITORIAL_TONES,
    EDITORIAL_FORMS,
    EDITORIAL_CATEGORIES,
    LANE_TARGETS,
    READER_INTERESTS,
    RECURRING_CHARACTERS,
    character_advice,
    category_advice,
    category_counts,
    form_advice,
    form_counts,
    lane_counts,
    lane_risk_advice,
    next_preferred_lane,
    reader_interest_advice,
    reader_interest_counts,
    recent_topic_review,
    payoff_advice,
    payoff_counts,
    report_day,
    tone_advice,
    tone_counts,
    validate_articles,
)

JST = timezone(timedelta(hours=9))
BASE_TIME = datetime(2026, 11, 6, 9, 30, tzinfo=JST)


def story(
    slug: str,
    lane: str,
    *,
    published: datetime = BASE_TIME,
    term: str = "流行語大賞",
    tone: str = "comic_exaggeration",
    payoff: str | None = "action",
    followup_of: str | None = None,
    reader_interest: str | None = None,
    recurring_character: str | None = None,
) -> dict:
    item = {
        "slug": slug,
        "published_at": published.isoformat(),
        "editorial_lane": lane,
        "editorial_tone": tone,
        "editorial_signature": {
            "present": f"{slug}で今も見られる効率優先の行動がある",
            "target": f"{slug}が効率を重視しすぎる",
            "action": f"{slug}が手段を目的にする",
            "outcome": f"{slug}の本来の目的が消える",
        },
        "visual_strategy": "cpu-photo",
        "scene_prompt": (
            "A candid documentary-style photo of one ordinary person using a simple "
            "everyday object in a normal Japanese room, natural light, no readable text."
        ),
        "source": {
            "url": f"https://example.com/{slug}",
        },
    }
    if payoff is not None:
        item["editorial_payoff"] = payoff
    if followup_of:
        item["followup_of"] = followup_of
    if reader_interest is not None:
        item["reader_interest"] = reader_interest
    if recurring_character is not None:
        item["recurring_character"] = recurring_character
    if tone == "plausible_future":
        item["plausibility_basis"] = {
            "present_signal": f"{slug}で現在すでに確認できる行動が増えている",
            "continuation_force": f"{slug}では効率化の圧力が今後も続く",
            "future_result": f"{slug}で5年後にはその行動が日常の標準になる",
        }
    if lane == "trend":
        item["trend_observation"] = {
            "source_kind": "google_trends",
            "term": term,
            "observed_at": (published - timedelta(hours=1)).isoformat(),
            "url": "https://trends.google.com/trending?geo=JP",
            "verification_urls": [f"https://example.com/{slug}"],
        }
    return item


def form_story(slug: str, form: str | None, *, published=None, tone="observational", category="技術") -> dict:
    """Complete offline fixtures; body review, not this helper, assigns a form."""
    published = published or datetime(2026, 11, 10, 7, 30, tzinfo=JST)
    item = story(slug, "social_life", published=published, tone=tone,
                 payoff="visible_result", reader_interest="general_society")
    item.update({
        "title": f"{slug}、新しい道具を窓口で確かめてから借りる",
        "summary": f"{slug}は、使い方を確かめてから道具を借りられる窓口を設けた。利用者は机の上で動かし、持ち帰る道具を選べる。",
        "paragraphs": [f"{slug}は、使い方を確かめてから道具を借りられるようにした。",
                       "利用者は窓口の机で道具を動かし、係員へ使い方を質問した。"],
        "fiction_at": published.replace(year=published.year + 5).isoformat(),
        "category": category, "art": "generic", "tags": ["道具"], "satire_tags": [],
        "source": {"url": f"https://example.test/{slug}",
                   "published_at": (published - timedelta(hours=1)).isoformat()},
        "reader_clarity": {"who": slug, "action": "使い方を確かめてから道具を借りられる窓口を設ける",
                           "oddity": "持ち帰る前に窓口で道具を動かして使い方を確認できる"},
        "behavior_basis": {"motive": "借りる前に道具の使い方を確認できるようにする",
                           "ordinary_alternative": "説明だけを読んで道具を借りる",
                           "why_not": "利用者が道具を実際に動かしてから選べるようにするため",
                           "evidence_quote": "使い方を確かめてから道具を借りられるようにした"},
        "editorial_signature": {"present": "道具を借りる前に使い方を質問する利用者がいる",
                                "target": f"{slug}で道具の使い方を確認する機会",
                                "action": "窓口の机で道具を試してから借りる",
                                "outcome": "利用者が係員へ使い方を質問して道具を選ぶ"},
    })
    if form is not None:
        item["editorial_form"] = form
    return item


def category_slate(categories, *, day=10):
    forms = ["policy_announcement", "product_launch"] + ["feature"] * (len(categories) - 2)
    return [form_story(f"category-{day}-{i}", forms[i], category=category,
                       published=datetime(2026, 11, day, 7 + i * 2, 30, tzinfo=JST))
            for i, category in enumerate(categories)]


class EditorialMixTests(unittest.TestCase):
    def test_two_editions_do_not_request_five_more_stories_or_daily_mix_quotas(self):
        rows = category_slate(["暮らし", "エンタメ"], day=18)
        for row in rows:
            row["editorial_form"] = "satire"
        self.assertEqual(validate_articles(rows)[0], [])
        report = report_day(rows, "2026-11-18")
        self.assertIn("published=2; tracked=2; normal_target=2; normal_remaining=0", report)
        self.assertIn("next=stop", report)
        self.assertIn("desk_next=担当面=なし", report)
        self.assertIn("quality_advice_scope=next scheduled edition", report)
        self.assertIn("no daily form quota", report)
        self.assertIn("no daily lane quota", report)
        for obsolete in ("core_remaining", "core_categories", "core slots left",
                         "prepare now", "required next", "trend=0/3", "next=trend"):
            self.assertNotIn(obsolete, report)

    def test_current_guidance_leaves_only_actual_normal_capacity(self):
        row = form_story("first", "feature", category="暮らし",
                         published=datetime(2026, 11, 18, 7, 30, tzinfo=JST))
        for rows, remaining in (([], 2), ([row], 1)):
            with self.subTest(remaining=remaining):
                report = report_day(rows, "2026-11-18")
                self.assertIn(f"normal_remaining={remaining}", report)
                self.assertIn("next=quality-first", report)
                self.assertIn("desk_next=担当面=社会", report)
                self.assertNotIn("core slots left", report)
                self.assertNotIn("core_categories", report)

    def test_guidance_switch_preserves_old_reports_and_transition_day_articles(self):
        old = category_slate(["暮らし", "エンタメ"], day=15)
        self.assertIn("core_remaining=5", report_day(old, "2026-11-15"))
        transition = category_slate(["社会", "事件", "経済", "技術", "政治"], day=16)
        before = copy.deepcopy(transition)
        self.assertEqual(validate_articles(transition)[0], [])
        report = report_day(transition, "2026-11-16")
        self.assertIn("published=5; tracked=5; normal_target=2; normal_remaining=0", report)
        self.assertIn("next=stop", report)
        self.assertNotIn("blocked", report)
        self.assertEqual(transition, before)

    def test_current_guidance_keeps_legacy_form_and_category_validation(self):
        rows = category_slate(["社会", "事件", "経済", "技術", "政治", "スポーツ"], day=18)
        for row in rows:
            row["editorial_form"] = "feature"
        self.assertTrue(any("editorial_form daily mix cannot fit" in e
                            for e in validate_articles(rows)[0]))
        rows = category_slate(["社会", "事件", "経済", "技術", "社会", "事件", "経済"], day=18)
        self.assertTrue(any("category daily mix cannot reach 5" in e
                            for e in validate_articles(rows)[0]))

    def test_category_rules_use_actual_newspaper_desks(self):
        self.assertEqual(EDITORIAL_CATEGORIES, build.CATEGORIES[1:])
        rows = category_slate(["社会", "暮らし", "経済", "エンタメ", "暮らし", "技術", "政治"])
        self.assertEqual(validate_articles(rows)[0], [])
        self.assertEqual(category_counts(rows, "2026-11-10")["暮らし"], 2)
        report = report_day(rows, "2026-11-10")
        self.assertIn("core_categories=6/5", report)
        self.assertIn("desk_next=担当面=", report)
        self.assertIn("暮らし=2/2", report)

    def test_lifestyle_maximum_blocks_third_story_in_core_and_reserve(self):
        core = category_slate(["暮らし", "暮らし", "暮らし"])
        self.assertTrue(any("暮らし exceeds daily maximum 2" in e for e in validate_articles(core)[0]))
        categories = ["社会", "暮らし", "経済", "エンタメ", "暮らし", "技術", "政治"]
        for reserves in (["暮らし"], ["事件", "暮らし"]):
            rows = category_slate(categories + reserves)
            self.assertTrue(any("暮らし exceeds daily maximum 2" in e for e in validate_articles(rows)[0]))
        self.assertEqual(validate_articles(category_slate(categories + ["事件", "スポーツ"]))[0], [])

    def test_reserve_category_cannot_repair_the_first_seven(self):
        rows = category_slate(["社会", "暮らし", "経済", "エンタメ", "暮らし", "社会", "経済", "技術"])
        # UTC spellings and reverse file order must not move the eighth story into the core.
        rows[-1]["published_at"] = datetime.fromisoformat(rows[-1]["published_at"]).astimezone(timezone.utc).isoformat()
        errors = validate_articles(rows)[0]
        self.assertTrue(any("category-10-6: category daily mix cannot reach 5" in e for e in errors))
        self.assertEqual(validate_articles(list(reversed(rows)))[0], errors)
        self.assertIn("blocked", category_advice(rows, "2026-11-10"))

    def test_category_advice_reserves_remaining_capacity_for_missing_desks(self):
        rows = category_slate(["社会", "暮らし", "経済", "暮らし", "社会"])
        self.assertEqual(validate_articles(rows)[0], [])
        advice = category_advice(rows, "2026-11-10")
        eligible = advice.split("候補面=", 1)[1].split(";", 1)[0].split("/")
        self.assertEqual(set(eligible), {"事件", "技術", "政治", "スポーツ", "エンタメ"})
        self.assertEqual(category_advice(list(reversed(rows)), "2026-11-10"), advice)
        sixth = form_story("sixth-repeated", "feature", category="経済",
                           published=datetime(2026, 11, 10, 17, 30, tzinfo=JST))
        self.assertTrue(any("category daily mix cannot reach 5" in e for e in validate_articles(rows + [sixth])[0]))
        sixth["category"] = "技術"
        self.assertEqual(validate_articles(rows + [sixth])[0], [])

    def test_category_rollout_and_daily_limit_follow_jst_dates(self):
        old = category_slate(["暮らし", "暮らし", "暮らし"], day=9)
        for row in old:
            row.pop("editorial_form")
        self.assertEqual(validate_articles(old)[0], [])
        self.assertIn("not required", category_advice(old, "2026-11-09"))
        first = category_slate(["暮らし", "暮らし"])
        next_day = form_story("jst-next-day", "feature", category="暮らし",
                              published=datetime(2026, 11, 10, 15, 0, tzinfo=timezone.utc))
        self.assertEqual(validate_articles(first + [next_day])[0], [])
        self.assertEqual(category_counts(first + [next_day], "2026-11-10")["暮らし"], 2)
        self.assertEqual(category_counts(first + [next_day], "2026-11-11")["暮らし"], 1)

    def test_unknown_categories_do_not_count_toward_breadth(self):
        for category in ("暮し", "すべて", "新カテゴリ", [], {}, None):
            row = form_story("invalid-category", "feature", category=category)
            self.assertTrue(any("category required" in e for e in validate_articles([row])[0]))
            self.assertIn("blocked", category_advice([row], "2026-11-10"))

    def test_form_rollout_is_jst_and_does_not_reclassify_old_stories(self):
        before = form_story("before-form-rollout", None,
                            published=datetime(2026, 11, 9, 14, 59, tzinfo=timezone.utc))
        self.assertEqual(validate_articles([before])[0], [])
        at_rollout = form_story("at-form-rollout", None,
                                published=datetime(2026, 11, 9, 15, 0, tzinfo=timezone.utc))
        self.assertTrue(any("editorial_form required" in e for e in validate_articles([at_rollout])[0]))
        for invalid in ("announcement", [], {}, True):
            at_rollout["editorial_form"] = invalid
            self.assertTrue(any("editorial_form required" in e for e in validate_articles([at_rollout])[0]))
        self.assertEqual(form_counts([before], "2026-11-09"), Counter())
        self.assertIn("not required", form_advice([before], "2026-11-09"))

    def test_remaining_core_stories_are_reserved_for_both_missing_forms(self):
        rows = [form_story(f"feature-{i}", "feature",
                           published=datetime(2026, 11, 10, 7 + i, 30, tzinfo=JST),
                           category=EDITORIAL_CATEGORIES[i]) for i in range(5)]
        self.assertEqual(validate_articles(rows)[0], [])
        self.assertIn("required next", form_advice(rows, "2026-11-10"))
        sixth = form_story("sixth-feature", "feature", published=datetime(2026, 11, 10, 12, 30, tzinfo=JST))
        self.assertTrue(any("sixth-feature: editorial_form daily mix cannot fit" in e
                            for e in validate_articles(rows + [sixth])[0]))
        sixth["editorial_form"] = "policy_announcement"
        self.assertEqual(validate_articles(rows + [sixth])[0], [])
        self.assertIn("product_launch needs 1", form_advice(rows + [sixth], "2026-11-10"))
        seventh = form_story("seventh-product", "product_launch", published=datetime(2026, 11, 10, 13, 30, tzinfo=JST))
        complete = rows + [sixth, seventh]
        self.assertEqual(validate_articles(complete)[0], [])
        self.assertIn("covered", form_advice(complete, "2026-11-10"))
        report = report_day(complete, "2026-11-10")
        self.assertIn("policy_announcement=1", report)
        self.assertIn("product_launch=1", report)
        self.assertIn("form_next=covered", report)

    def test_satire_maximum_includes_reserve_stories_without_limiting_other_forms(self):
        self.assertEqual(EDITORIAL_FORMS, ("satire", "policy_announcement", "product_launch", "feature"))
        forms = ["satire"] * 3 + ["policy_announcement", "product_launch", "feature", "feature"]
        rows = [form_story(f"balanced-{i}", form, published=datetime(2026, 11, 10, 7 + i, 30, tzinfo=JST),
                           category=EDITORIAL_CATEGORIES[i])
                for i, form in enumerate(forms)]
        self.assertEqual(validate_articles(rows)[0], [])
        fourth = form_story("fourth-satire", "satire", published=datetime(2026, 11, 10, 14, 30, tzinfo=JST))
        self.assertTrue(any("satire exceeds daily maximum 3" in e for e in validate_articles(rows + [fourth])[0]))
        fourth["editorial_form"] = "feature"
        ninth = form_story("ninth-feature", "feature", published=datetime(2026, 11, 10, 15, 30, tzinfo=JST))
        self.assertEqual(validate_articles(rows + [fourth, ninth])[0], [])
        ninth["editorial_form"] = "satire"
        self.assertTrue(any("satire exceeds daily maximum 3" in e for e in validate_articles(rows + [fourth, ninth])[0]))

    def test_late_announcements_cannot_hide_an_invalid_chronological_prefix(self):
        forms = ["feature"] * 6 + ["policy_announcement", "product_launch"]
        rows = [form_story(f"chronology-{i}", form, published=datetime(2026, 11, 10, 10 + i, 0, tzinfo=JST),
                           category=EDITORIAL_CATEGORIES[i])
                for i, form in enumerate(forms)]
        # These strings sort earlier than the six features, but the instants are later.
        for row in rows[6:]:
            row["published_at"] = datetime.fromisoformat(row["published_at"]).astimezone(timezone.utc).isoformat()
        errors = validate_articles(rows)[0]
        self.assertTrue(any("chronology-5: editorial_form daily mix cannot fit" in e for e in errors))
        self.assertEqual(validate_articles(list(reversed(rows)))[0], errors)
        self.assertIn("blocked", form_advice(rows, "2026-11-10"))
        self.assertIn("reserve stories cannot repair", form_advice(rows, "2026-11-10"))

    def test_form_days_reset_at_jst_midnight_and_ties_use_a_stable_order(self):
        rows = [form_story(f"day-{day}-{i}", "satire", published=datetime(2026, 11, day, 0, i, tzinfo=JST))
                for day in (10, 11) for i in range(3)]
        self.assertEqual(validate_articles(rows)[0], [])
        self.assertEqual(form_counts(rows, "2026-11-10"), Counter(satire=3))
        self.assertEqual(form_counts(rows, "2026-11-11"), Counter(satire=3))
        tied = [form_story(f"tie-{i}", form, category=EDITORIAL_CATEGORIES[i])
                for i, form in enumerate(["feature"] * 6 + ["policy_announcement", "product_launch"])]
        errors = validate_articles(tied)[0]
        self.assertTrue(any("tie-5: editorial_form daily mix cannot fit" in e for e in errors))
        self.assertEqual(validate_articles(list(reversed(tied)))[0], errors)

    def test_wildcard_future_car_counts_as_a_product_without_a_realism_gate(self):
        item = form_story("floating-family-car", "product_launch", tone="wildcard")
        item.update({
            "fiction_company": "雲間モーター",
            "title": "雲間モーター、車輪を畳んで浮かぶ家族向けの新型車を発表",
            "summary": "雲間モーターは、停車場で車輪を畳み、地面から浮かんで移動する家族向けの新型車を発表した。乗員は座ったまま離陸できる。",
            "paragraphs": ["雲間モーターは、車輪を畳んで地面から浮かぶ家族向けの新型車を発表した。",
                           "乗員が席を替えずに移動できるよう、運転席から離陸を選ぶ仕組みにした。試乗した家族は車窓から屋根を見下ろした。"],
            "editorial_signature": {"present": "家族が乗り換えずに目的地へ向かいたいという需要がある",
                                    "target": "家族が同じ座席のまま地上と空を移動する体験",
                                    "action": "車輪を畳み運転席から離陸を選ぶ新型車を発表する",
                                    "outcome": "試乗した家族が車窓から屋根を見下ろす"},
            "reader_clarity": {"who": "雲間モーター", "action": "車輪を畳んで浮かぶ家族向けの新型車を発表する",
                               "oddity": "同じ座席のまま地上走行から空の移動へ切り替えられる"},
            "behavior_basis": {"motive": "家族が乗り換えず同じ座席のまま移動できるようにする",
                               "ordinary_alternative": "車を降りて別の乗り物へ乗り換える",
                               "why_not": "荷物と家族を移す手間を省ける使い方を試すため",
                               "evidence_quote": "乗員が席を替えずに移動できるよう"},
            "scene_prompt": "Natural photo-style fictional scene of a family seated in a compact wheel-folding car hovering above an ordinary rooftop, no readable text or logos.",
        })
        self.assertNotIn("plausibility_basis", item)
        self.assertEqual(form_counts([item], "2026-11-10"), Counter(product_launch=1))
        self.assert_neutral_report_keeps_existing_gates(item)

    def assert_neutral_report_keeps_existing_gates(self, item):
        errors, _ = validate_articles([item])
        self.assertEqual(errors, [])
        ungrounded = copy.deepcopy(item)
        ungrounded["behavior_basis"]["evidence_quote"] = "本文には存在しない利用者の発言を編集側だけで補った"
        errors, _ = validate_articles([ungrounded])
        self.assertTrue(any("evidence_quote must be a verbatim excerpt" in error for error in errors))

        # Use the real publication loader without building pages or networking.
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "content").mkdir()
            article_file = root / "content/articles.json"
            article_file.write_text(json.dumps([item], ensure_ascii=False), encoding="utf-8")
            with patch.object(build, "BASE", root):
                self.assertEqual(build.load(), [item])
                bad_source = copy.deepcopy(item)
                bad_source["source"]["url"] = "http://example.test/unverified"
                article_file.write_text(json.dumps([bad_source], ensure_ascii=False), encoding="utf-8")
                with self.assertRaisesRegex(ValueError, "Source must use HTTPS"):
                    build.load()

    def test_policy_announcement_without_a_punchline_keeps_existing_gates(self):
        item = story(
            "fictional-library-policy", "social_life",
            published=datetime(2026, 11, 9, 9, 30, tzinfo=JST),
            tone="plausible_future", payoff="visible_result", reader_interest="family_home",
        )
        item.update({
            "fiction_company": "つづみ野市",
            "title": "つづみ野市、図書館の机を15分単位で予約できる制度を発表",
            "summary": "つづみ野市は図書館の机を15分単位で予約できる制度を始める。短い空き時間にも席を使えるよう、当日の空席を窓口と端末で案内する。",
            "paragraphs": [
                "つづみ野市は、図書館の机を15分単位で予約できる制度を発表した。短時間だけ使いたい人が来館前に空席を確かめられるようにする。",
                "予約は当日分だけで、窓口でも受け付ける。利用者は選んだ時間に席へ向かい、読みかけの本を机に広げた。",
            ],
            "fiction_at": "2031-11-09T09:30:00+09:00", "category": "社会",
            "art": "notice", "tags": ["図書館"], "satire_tags": [],
            "scene_prompt": "Candid natural photo of one person opening a book at a library desk, bookshelves behind them, no readable writing or logos.",
            "source": {
                "url": "https://example.test/library-reservations", "published_at": "2026-11-08T09:00:00+09:00",
                "topic": "座席予約の背景資料を表すテスト用出典。つづみ野市の制度と利用場面は創作。",
            },
            "editorial_signature": {
                "present": "現在も図書館の空席を来館後に確認する場面がある",
                "target": "図書館を短時間でも利用したい人の座席確保",
                "action": "当日の机を15分単位で予約できるようにする",
                "outcome": "利用者が選んだ時間に席へ向かい本を広げる",
            },
            "reader_clarity": {
                "who": "つづみ野市", "action": "図書館の机を15分単位で予約できる制度を始める",
                "oddity": "長時間の席確保だけでなく短い空き時間にも予約を使える",
            },
            "behavior_basis": {
                "motive": "短い空き時間にも図書館の机を利用できるようにする",
                "ordinary_alternative": "来館してから空いている机を探す",
                "why_not": "来館前に席の見通しを得たい利用者へ対応するため",
                "evidence_quote": "短時間だけ使いたい人が来館前に空席を確かめられるようにする",
            },
            "plausibility_basis": {
                "present_signal": "現在も公共施設の席を事前予約する仕組みがある",
                "continuation_force": "短時間の利用を求める人に合わせて予約単位を細かくする",
                "future_result": "机を短時間予約した利用者が来館して本を読む",
            },
        })
        self.assert_neutral_report_keeps_existing_gates(item)

    def test_product_announcement_without_a_punchline_keeps_existing_gates(self):
        item = story(
            "fictional-umbrella-case", "social_life",
            published=datetime(2026, 11, 9, 11, 30, tzinfo=JST),
            tone="plausible_future", payoff="action", reader_interest="family_home",
        )
        item.update({
            "fiction_company": "雨森道具店",
            "title": "雨森道具店、片手で傘の水を切れる持ち歩きケースを発売",
            "summary": "雨森道具店は、折りたたみ傘を差し込んで片手で水を切れるケースを発売する。外側を押すと底の受け皿へ水が集まり、室内で捨てられる。",
            "paragraphs": [
                "雨森道具店は、折りたたみ傘を差し込んで片手で水を切れるケースを発売する。荷物を持ったまま傘の水をまとめられるようにした。",
                "ケースの外側を押すと、傘に残った水が底の受け皿に集まる。試した利用者は玄関で受け皿を外して水を捨て、傘をケースに戻した。",
            ],
            "fiction_at": "2031-11-09T11:30:00+09:00", "category": "技術",
            "art": "generic", "tags": ["雨具"], "satire_tags": [],
            "scene_prompt": "Candid natural photo of one person holding a folded umbrella beside its compact case and detached water tray in a home entryway, no text or logos.",
            "source": {
                "url": "https://example.test/umbrella-care", "published_at": "2026-11-08T09:00:00+09:00",
                "topic": "雨具の手入れを扱うテスト用背景資料。雨森道具店の製品と使用場面は創作。",
            },
            "editorial_signature": {
                "present": "雨の日には濡れた傘と荷物を一緒に持ち歩く場面がある",
                "target": "荷物を持ったまま濡れた傘をしまう時の扱いやすさ",
                "action": "ケースの外側を片手で押して傘に残る水を集める",
                "outcome": "玄関で受け皿を外し水を捨てて傘をケースに戻す",
            },
            "reader_clarity": {
                "who": "雨森道具店", "action": "片手で傘の水を切れる持ち歩きケースを発売する",
                "oddity": "外側を押すと水が受け皿に集まり持ち歩いた後で捨てられる",
            },
            "behavior_basis": {
                "motive": "荷物を持ったまま傘に残った水をまとめたい",
                "ordinary_alternative": "傘を両手で畳み布で水を拭き取る",
                "why_not": "荷物で片手がふさがっている時にも傘を扱うため",
                "evidence_quote": "荷物を持ったまま傘の水をまとめられるようにした",
            },
            "plausibility_basis": {
                "present_signal": "傘に残る水を受ける持ち歩きケースは現在も使われる",
                "continuation_force": "荷物を持った状態で傘をしまう場面に合わせて形を改良する",
                "future_result": "利用者が片手でケースを押し玄関で受け皿の水を捨てる",
            },
        })
        self.assert_neutral_report_keeps_existing_gates(item)

    def test_target_is_three_two_two(self):
        self.assertEqual(
            LANE_TARGETS,
            {"trend": 3, "social_life": 2, "original_satire": 2},
        )

    def test_tones_are_orthogonal_to_topic_lanes(self):
        self.assertEqual(
            EDITORIAL_TONES,
            (
                "plausible_future",
                "comic_exaggeration",
                "observational",
                "wildcard",
            ),
        )

    def test_payoff_types_are_orthogonal_to_topic_and_tone(self):
        self.assertEqual(
            EDITORIAL_PAYOFFS,
            (
                "dialogue",
                "action",
                "visible_result",
                "ironic_success",
                "quiet_aftertaste",
                "wordplay",
            ),
        )

    def test_reader_interests_broaden_the_slate_without_gender_labels(self):
        self.assertEqual(
            READER_INTERESTS,
            (
                "work_money_tech",
                "beauty_wellness",
                "relationships_social",
                "food_travel_shopping",
                "fandom_entertainment",
                "family_home",
                "general_society",
            ),
        )
        self.assertEqual(RECURRING_CHARACTERS, ("mina", "nono", "yuu"))

    def test_reader_clarity_is_required_from_evening_rollout(self):
        published = datetime(2026, 11, 6, 21, 30, tzinfo=JST)
        item = story("clear-story", "social_life", published=published)
        item["title"] = "買い物客、エコバッグ3枚を持参してもレジ袋を購入"
        item["summary"] = "買い物客がエコバッグを3枚持っているのに、汚したくなくて使わず、有料レジ袋を買う。"
        errors, _ = validate_articles([item])
        self.assertTrue(any("reader_clarity is required" in error for error in errors))

        item["reader_clarity"] = {
            "who": "買い物客",
            "action": "エコバッグ3枚を持参したまま有料レジ袋を買う",
            "oddity": "袋を持っているのに保存を優先して、本来の用途では一枚も使わない",
        }
        errors, _ = validate_articles([item])
        self.assertFalse(any("reader_clarity" in error for error in errors))

    def test_present_reality_anchor_is_required_after_review_rollout(self):
        published = datetime(2026, 11, 6, 22, 30, tzinfo=JST)
        item = story("present-anchor", "social_life", published=published)
        item["title"] = "買い物客、ポイント確認のため店を出たあと入口へ戻る"
        item["summary"] = "買い物を早く済ませるはずが、獲得ポイントの確認に夢中になり、退店後も入口へ戻ってレシートを見直す。"
        item["reader_clarity"] = {
            "who": "買い物客",
            "action": "退店後も入口へ戻って獲得ポイントを確認する",
            "oddity": "買い物を終えるための仕組みなのに、確認作業のため店を出られない",
        }
        item["editorial_signature"].pop("present")
        errors, _ = validate_articles([item])
        self.assertTrue(any("editorial_signature.present" in error for error in errors))

        item["editorial_signature"]["present"] = "買い物後もポイントや特典を細かく確認する行動がすでにある"
        errors, _ = validate_articles([item])
        self.assertFalse(any("editorial_signature.present" in error for error in errors))

    def test_human_behavior_basis_is_required_and_grounded_in_public_text(self):
        published = datetime(2026, 11, 7, 17, 30, tzinfo=JST)
        item = story(
            "human-motive",
            "social_life",
            published=published,
            reader_interest="food_travel_shopping",
        )
        item["title"] = "店主、SNS企画の順位維持で正面入口を撮影場所に"
        item["summary"] = "写真投稿数で競う商店街企画を優先した店主が、買い物客を側面入口へ案内し、投稿数だけを伸ばした。"
        item["paragraphs"] = [
            "客に正面を開けてほしいと言われても、店主は「今動かすと順位が落ちるから、夕方までこのまま」と側面入口を指した。"
        ]
        item["reader_clarity"] = {
            "who": "店主",
            "action": "SNS企画の順位を守るため正面入口を撮影場所にした",
            "oddity": "集客の順位を上げるほど実際の買い物客が入りづらくなった",
        }

        errors, _ = validate_articles([item])
        self.assertTrue(any("behavior_basis is required" in error for error in errors))

        item["behavior_basis"] = {
            "motive": "商店街のSNS企画で上位に入り、翌月の公式特集に載りたい",
            "ordinary_alternative": "熊手を脇へ動かして正面入口を買い物客に開ける",
            "why_not": "熊手を動かすと撮影投稿が減って企画順位を落とすと考えている",
            "evidence_quote": "本文には存在しない説明だけの動機",
        }
        errors, _ = validate_articles([item])
        self.assertTrue(any("evidence_quote must be a verbatim excerpt" in error for error in errors))

        item["behavior_basis"]["evidence_quote"] = "「今動かすと順位が落ちるから、夕方までこのまま」"
        errors, _ = validate_articles([item])
        self.assertFalse(any("behavior_basis" in error for error in errors))

    def test_illustration_requires_a_concrete_reason_after_photo_first_rollout(self):
        published = datetime(2026, 11, 6, 22, 30, tzinfo=JST)
        item = story("illustration-reason", "original_satire", published=published)
        item["title"] = "家族4人、空席を守るため全員が別々のテーブルに着席"
        item["summary"] = "混雑を避けるため席を確保した結果、同じ家族なのに全員が離れて食事することになった。"
        item["reader_clarity"] = {
            "who": "家族4人",
            "action": "空席を確保するため全員が別々のテーブルに座る",
            "oddity": "一緒に食事するため来たのに、席を守るほど家族が離れていく",
        }
        item["visual_strategy"] = "illustration"
        item["scene_prompt"] = (
            "A simple editorial scene of four family members seated at separate tables "
            "inside one ordinary food court, no readable text."
        )
        errors, _ = validate_articles([item])
        self.assertTrue(any("illustration_reason required" in error for error in errors))

        item["illustration_reason"] = "complex_relationship"
        errors, _ = validate_articles([item])
        self.assertFalse(any("illustration_reason" in error for error in errors))

    def test_photo_wording_cannot_be_routed_to_illustration(self):
        published = datetime(2026, 11, 6, 22, 30, tzinfo=JST)
        item = story("visual-mismatch", "original_satire", published=published)
        item["title"] = "防犯パトロール2班、互いを見張って町内を3周"
        item["summary"] = "知らない巡回班を不審者だと思い、双方が相手を追ううちに同じ住宅街を何度も回った。"
        item["reader_clarity"] = {
            "who": "防犯パトロール2班",
            "action": "互いを不審者だと思って見張りながら住宅街を回る",
            "oddity": "地域を守る側同士が相手を怪しみ、防犯活動そのものが追跡を生む",
        }
        item["visual_strategy"] = "illustration"
        item["illustration_reason"] = "precise_count_or_absence"
        item["scene_prompt"] = (
            "Photorealistic documentary-style photo of two neighborhood patrol groups "
            "watching each other on a quiet residential street."
        )
        errors, _ = validate_articles([item])
        self.assertTrue(any("conflicts with a photo-directed" in error for error in errors))

    def test_report_surfaces_photo_first_advice_when_illustrations_dominate(self):
        articles = []
        for i in range(5):
            item = story(
                f"visual-{i}",
                "social_life",
                published=datetime(2026, 11, 6, 12 + i, 0, tzinfo=JST),
            )
            if i < 4:
                item["visual_strategy"] = "illustration"
            articles.append(item)
        rendered = report_day(articles, "2026-11-06")
        self.assertIn("illustration=4", rendered)
        self.assertIn("cpu-photo preferred", rendered)

    def test_reader_interest_is_required_from_next_day_rollout(self):
        published = datetime(2026, 11, 7, 9, 30, tzinfo=JST)
        item = story("broad-slate", "social_life", published=published)
        errors, _ = validate_articles([item])
        self.assertTrue(any("reader_interest required" in error for error in errors))

        item["reader_interest"] = "beauty_wellness"
        errors, _ = validate_articles([item])
        self.assertFalse(any("reader_interest" in error for error in errors))

    def test_repeated_interests_receive_the_same_subject_review_without_a_preferred_tag(self):
        for interest in READER_INTERESTS:
            with self.subTest(interest=interest):
                rows = [story(f"repeat-{i}", "social_life",
                              published=BASE_TIME + timedelta(hours=i),
                              reader_interest=interest) for i in range(2)]
                advice = reader_interest_advice(rows, "2026-11-06")
                self.assertIn(f"share reader_interest={interest}", advice)
                self.assertIn("actual subjects, actors, settings and developments", advice)
                self.assertIn("labels alone do not establish variety", advice)
                for other in set(READER_INTERESTS) - {interest}:
                    self.assertNotIn(other, advice)

    def test_complete_non_lifestyle_slate_does_not_trigger_a_minimum_or_directional_nudge(self):
        rows = [story(f"non-life-{i}", "social_life",
                      published=BASE_TIME + timedelta(hours=i),
                      reader_interest=("work_money_tech" if i % 2 else "general_society"))
                for i in range(7)]
        before = copy.deepcopy(rows)
        self.assertEqual(reader_interest_counts(rows, "2026-11-06")["work_money_tech"], 3)
        advice = reader_interest_advice(rows, "2026-11-06")
        errors, warnings = validate_articles(rows)
        self.assertEqual(errors, [])
        self.assertIn("no reader-interest quota", advice)
        self.assertFalse(any("life-facing" in message for message in warnings))
        self.assertEqual(rows, before)

    def test_topic_review_exposes_shared_public_copy_even_when_categories_are_diverse(self):
        rows = category_slate(["社会", "事件", "経済", "技術", "政治", "スポーツ", "エンタメ"])
        shared_summary = "利用者が店で道具を試し、友人と一緒に使った。"
        for row in rows:
            row["summary"] = shared_summary
        before = copy.deepcopy(rows)
        rendered = report_day(rows, "2026-11-10")
        self.assertIn("暮らし=0/2", rendered)
        self.assertEqual(rendered.count(shared_summary), 7)
        self.assertIn("主題・当事者・舞台・展開", rendered)
        self.assertIn("自動合否ではない", rendered)
        for row in rows:
            self.assertIn(row["title"], rendered)
        self.assertEqual(rows, before)

    def test_source_concentration_is_only_a_desk_hint_for_a_recent_majority(self):
        urls = ["https://press.test/old", "https://press.test/a", "https://WWW.PRESS.test/b",
                "https://press.test/c", "https://press.test/d", "https://other.test/",
                "https://[broken", None]
        rows = [{"published_at": BASE_TIME.replace(hour=i).isoformat(), "source": {"url": url}}
                for i, url in enumerate(urls)]
        rows.append({"published_at": "2026-11-06T15:00:00+00:00", "source": {"url": urls[0]}})
        report = report_day(rows[::-1], "2026-11-06")
        self.assertIn("出典の偏り：直近7本中4本がpress.test経由", report)
        rows[1]["source"] = None
        self.assertNotIn("出典の偏り", recent_topic_review(rows, "2026-11-06"))
        self.assertNotIn("出典の偏り", recent_topic_review(rows[:6], "2026-11-06"))

    def test_topic_review_uses_latest_seven_publication_instants_and_jst_day_cutoff(self):
        rows = [{"slug": f"entry-{i}", "title": f"headline-{i}",
                 "summary": f"summary-{i}", "category": "技術",
                 "published_at": datetime(2026, 11, 10, i, tzinfo=JST).isoformat(),
                 "fiction_at": "2031-11-10T00:00:00+09:00"}
                for i in range(9)]
        # This UTC timestamp is later than 07:00 JST despite its earlier date string.
        rows[-1]["published_at"] = "2026-11-09T23:00:00+00:00"
        rows.extend([
            {"slug": "next-day", "title": "future-headline", "published_at": "2026-11-10T15:00:00Z"},
            {"slug": "no-time", "title": "unknown-headline"},
            {"slug": "bad-time", "title": "invalid-headline", "published_at": "invalid"},
            {"slug": "naive-time", "title": "naive-headline", "published_at": "2026-11-10T09:00:00"},
        ])
        before = copy.deepcopy(rows)
        rendered = recent_topic_review(list(reversed(rows)), "2026-11-10")
        self.assertEqual(rendered, recent_topic_review(rows, "2026-11-10"))
        self.assertEqual(len(rendered.splitlines()), 8)
        for title in ("headline-0", "headline-1", "future-headline", "unknown-headline", "invalid-headline", "naive-headline"):
            self.assertNotIn(title, rendered)
        self.assertEqual([line.split("｜")[2] for line in rendered.splitlines()[1:]],
                         [f"headline-{i}" for i in range(2, 9)])
        self.assertEqual(rows, before)

    def test_topic_review_preserves_legacy_copy_and_marks_missing_copy_without_inventing_it(self):
        legacy = {"slug": "legacy", "published_at": "2026-11-01T10:00:00+09:00",
                  "title": "過去の見出し", "summary": "過去の記事の公開文。"}
        missing = {"slug": "missing", "published_at": "2026-11-02T10:00:00+09:00"}
        rendered = recent_topic_review([missing, legacy], "2026-11-03")
        self.assertIn("未分類｜過去の見出し｜過去の記事の公開文。", rendered)
        self.assertIn("見出し未記録｜summary未記録", rendered)
        self.assertIn("比較できる公開日時のある記事なし", recent_topic_review([], "2026-11-03"))

    def test_recurring_character_is_optional_but_rotated(self):
        item = story(
            "mina-episode",
            "social_life",
            reader_interest="food_travel_shopping",
            recurring_character="mina",
        )
        errors, _ = validate_articles([item])
        self.assertFalse(any("recurring_character" in error for error in errors))
        self.assertIn("standalone preferred", character_advice([item], "2026-11-06"))

        item["recurring_character"] = "unknown"
        errors, _ = validate_articles([item])
        self.assertTrue(any("recurring_character" in error for error in errors))

    def test_payoff_advice_breaks_a_two_story_run(self):
        articles = [
            story("a", "trend", payoff="dialogue"),
            story(
                "b",
                "social_life",
                payoff="dialogue",
                published=BASE_TIME + timedelta(hours=2),
            ),
        ]
        self.assertEqual(payoff_counts(articles, "2026-11-06")["dialogue"], 2)
        advice = payoff_advice(articles, "2026-11-06")
        self.assertIn("last 2 tracked stories end as dialogue", advice)
        self.assertNotIn("dialogue (last 2", advice)

    def test_missing_payoff_is_invalid_after_payoff_rollout(self):
        item = story("missing-payoff", "social_life", payoff=None)
        errors, _ = validate_articles([item])
        self.assertTrue(any("editorial_payoff required" in error for error in errors))

    def test_tone_advice_prioritizes_one_plausible_future_each_day(self):
        articles = [
            story("a", "trend", tone="comic_exaggeration"),
            story(
                "b",
                "social_life",
                tone="observational",
                published=BASE_TIME + timedelta(hours=2),
            ),
        ]
        self.assertEqual(
            tone_counts(articles, "2026-11-06")["plausible_future"],
            0,
        )
        self.assertIn(
            "plausible_future",
            tone_advice(articles, "2026-11-06"),
        )

    def test_tone_advice_prioritizes_a_second_future_for_last_core_slot(self):
        articles = [
            story("a", "trend", tone="comic_exaggeration"),
            story(
                "b", "social_life", tone="observational",
                published=BASE_TIME + timedelta(hours=2),
            ),
            story(
                "c", "original_satire", tone="plausible_future",
                published=BASE_TIME + timedelta(hours=4),
            ),
            story(
                "d", "trend", tone="comic_exaggeration",
                published=BASE_TIME + timedelta(hours=6),
            ),
            story(
                "e", "social_life", tone="observational",
                published=BASE_TIME + timedelta(hours=8),
            ),
            story(
                "f", "original_satire", tone="comic_exaggeration",
                published=BASE_TIME + timedelta(hours=10),
            ),
        ]
        advice = tone_advice(articles, "2026-11-06")
        self.assertIn("plausible_future", advice)
        self.assertIn("second distinct five-year mechanism", advice)

    def test_tone_advice_varies_tone_after_three_plausible_stories(self):
        articles = [
            story("a", "trend", tone="plausible_future"),
            story(
                "b", "social_life", tone="comic_exaggeration",
                published=BASE_TIME + timedelta(hours=2),
            ),
            story(
                "c", "original_satire", tone="plausible_future",
                published=BASE_TIME + timedelta(hours=4),
            ),
            story(
                "d", "trend", tone="observational",
                published=BASE_TIME + timedelta(hours=6),
            ),
            story(
                "e", "social_life", tone="plausible_future",
                published=BASE_TIME + timedelta(hours=8),
            ),
        ]
        advice = tone_advice(articles, "2026-11-06")
        self.assertNotIn("plausible_future (", advice)
        self.assertIn("vary the tone within future-set news", advice)

    def test_tone_advice_breaks_a_two_story_run(self):
        articles = [
            story("a", "trend", tone="plausible_future"),
            story(
                "b",
                "social_life",
                tone="comic_exaggeration",
                published=BASE_TIME + timedelta(hours=2),
            ),
            story(
                "c",
                "original_satire",
                tone="comic_exaggeration",
                published=BASE_TIME + timedelta(hours=4),
            ),
        ]
        advice = tone_advice(articles, "2026-11-06")
        self.assertIn("last 2 tracked stories are comic_exaggeration", advice)
        self.assertNotIn("comic_exaggeration (last 2", advice)

    def test_missing_tone_is_invalid_after_rollout(self):
        item = story("missing-tone", "social_life")
        item.pop("editorial_tone")
        errors, _ = validate_articles([item])
        self.assertTrue(any("editorial_tone required" in error for error in errors))

    def test_plausible_future_requires_an_explicit_causal_basis(self):
        item = story("plausible", "social_life", tone="plausible_future")
        item.pop("plausibility_basis")
        errors, _ = validate_articles([item])
        self.assertTrue(any("requires plausibility_basis" in error for error in errors))

    def test_plausible_future_rejects_a_placeholder_basis(self):
        item = story("thin", "original_satire", tone="plausible_future")
        item["plausibility_basis"]["continuation_force"] = "AI"
        errors, _ = validate_articles([item])
        self.assertTrue(any("continuation_force" in error for error in errors))

    def test_other_tones_do_not_need_plausibility_basis(self):
        item = story("comic", "social_life", tone="comic_exaggeration")
        errors, _ = validate_articles([item])
        self.assertFalse(any("plausibility_basis" in error for error in errors))

    def test_tone_run_detection_crosses_midnight(self):
        previous = story(
            "previous", "social_life", tone="plausible_future",
            published=datetime(2026, 11, 5, 23, 30, tzinfo=JST),
        )
        current = story(
            "current", "trend", tone="plausible_future",
            published=datetime(2026, 11, 6, 0, 30, tzinfo=JST),
            term="深夜の話題",
        )
        advice = tone_advice([previous, current], "2026-11-06")
        self.assertIn("last 2 tracked stories are plausible_future", advice)
        self.assertIn("across midnight", advice)

    def test_next_lane_fills_largest_remaining_deficit(self):
        self.assertEqual(next_preferred_lane(Counter()), "trend")
        self.assertEqual(
            next_preferred_lane(Counter({"trend": 1})),
            "trend",
        )
        self.assertEqual(
            next_preferred_lane(Counter({"trend": 2})),
            "social_life",
        )
        self.assertIsNone(
            next_preferred_lane(
                Counter({"trend": 3, "social_life": 2, "original_satire": 2})
            )
        )

    def test_lane_risk_warns_before_trend_can_only_fill_remaining_slots(self):
        articles = [
            story("social-a", "social_life", published=BASE_TIME),
            story("social-b", "social_life", published=BASE_TIME + timedelta(hours=2)),
            story("satire-a", "original_satire", published=BASE_TIME + timedelta(hours=4)),
            story("satire-b", "original_satire", published=BASE_TIME + timedelta(hours=6)),
        ]
        advice = lane_risk_advice(articles, "2026-11-06")
        self.assertIn("compare trend now", advice)
        self.assertIn("3 core slots left", advice)
        self.assertIn("quality may still reject it", advice)

        rendered = report_day(articles, "2026-11-06")
        self.assertIn("lane_risk=compare trend now", rendered)

    def test_lane_risk_stays_quiet_early_in_the_slate(self):
        articles = [
            story("social-a", "social_life", published=BASE_TIME),
            story("satire-a", "original_satire", published=BASE_TIME + timedelta(hours=2)),
            story("social-b", "social_life", published=BASE_TIME + timedelta(hours=4)),
        ]
        self.assertIn(
            "early slate",
            lane_risk_advice(articles, "2026-11-06"),
        )

    def test_lane_counts_only_selected_jst_day(self):
        articles = [
            story("a", "trend"),
            story("b", "social_life"),
            story(
                "old",
                "original_satire",
                published=BASE_TIME - timedelta(days=1),
            ),
        ]
        counts = lane_counts(articles, "2026-11-06")
        self.assertEqual(counts["trend"], 1)
        self.assertEqual(counts["social_life"], 1)
        self.assertEqual(counts["original_satire"], 0)

    def test_rollout_day_does_not_force_backfill_after_seven_legacy_stories(self):
        articles = [
            {
                "slug": f"legacy-{i}",
                "published_at": f"2026-11-05T{7 + i * 2:02d}:30:00+09:00",
                "source": {"url": f"https://example.com/legacy-{i}"},
            }
            for i in range(7)
        ]
        report = report_day(articles, "2026-11-05")
        self.assertIn("published=7", report)
        self.assertIn("rollout tracking partial", report)

    def test_valid_trend_metadata_passes(self):
        errors, warnings = validate_articles([story("fresh", "trend")])
        self.assertEqual(errors, [])
        self.assertEqual(warnings, [])

    def test_new_trend_requires_bridge_and_explicit_x_discovery_term(self):
        item = story(
            "new-trend",
            "trend",
            published=datetime(2026, 11, 6, 17, 30, tzinfo=JST),
            term="流行語大賞",
        )
        item["title"] = "流行語大賞、知らない人ほど受賞語の説明係に選ばれる"
        item["summary"] = "知っている人向けの表彰なのに、知らない人ほど説明を求められる逆転をニュース化する。"
        errors, _ = validate_articles([item])
        self.assertTrue(any("trend_bridge" in error for error in errors))

        item["trend_bridge"] = {
            "why_now": "流行語大賞の発表で、受賞語を知らないという反応そのものが話題になる。",
            "shared_behavior": "みんなが知っている前提の言葉ほど、知らない側に説明責任が回ってくる。",
            "satire_gap": "流行を表彰する制度なのに、受賞後ほど意味を説明する仕事が増える。",
            "x_discovery_term": "流行語大賞",
        }
        item["x_tags"] = ["流行語大賞"]
        errors, _ = validate_articles([item])
        self.assertEqual(errors, [])

    def test_trend_bridge_rejects_broad_or_unanchored_discovery_term(self):
        item = story(
            "bad-discovery",
            "trend",
            published=datetime(2026, 11, 6, 17, 30, tzinfo=JST),
            term="生成AI",
        )
        item["title"] = "生成AI会議、要約を読むための会議を新設し時間短縮"
        item["summary"] = "会議を短くするための要約導入が、要約の確認会議を増やす逆転を具体的な職場の場面として描く。"
        item["trend_bridge"] = {
            "why_now": "生成AIの業務利用が話題になり、会議や文書の要約用途も広がっている。",
            "shared_behavior": "効率化のための道具を導入すると、その運用確認が新しい仕事になりやすい。",
            "satire_gap": "時間を減らすための仕組みが、仕組みを確認する時間を増やしてしまう。",
            "x_discovery_term": "社会",
        }
        item["x_tags"] = ["生成AI"]
        errors, _ = validate_articles([item])
        self.assertTrue(any("too broad" in error for error in errors))
        self.assertTrue(any("explicitly present" in error for error in errors))

    def test_trend_discovery_term_must_be_primary_and_article_anchored(self):
        item = story(
            "anchored",
            "trend",
            published=datetime(2026, 11, 6, 17, 30, tzinfo=JST),
            term="流行語大賞",
        )
        item["title"] = "流行語を知らない人ほど受賞語の説明係に選ばれる"
        item["summary"] = "知っている前提の言葉ほど、知らない側に説明する手間が回ってくる逆転を描く。"
        item["source"]["topic"] = "2026年の流行語大賞候補発表"
        item["trend_bridge"] = {
            "why_now": "流行語大賞の候補発表があり、候補語の意味を尋ねる反応も出ている。",
            "shared_behavior": "みんなが知っている前提の言葉ほど、知らない側に説明責任が回ってくる。",
            "satire_gap": "流行を表彰するほど、その言葉の意味を説明する仕事が増えてしまう。",
            "x_discovery_term": "流行語大賞",
        }
        item["x_tags"] = ["バズ", "流行語大賞"]
        errors, _ = validate_articles([item])
        self.assertTrue(any("first explicit X discovery term" in error for error in errors))

        item["x_tags"] = ["ポイ活"]
        item["trend_bridge"]["x_discovery_term"] = "ポイ活"
        errors, _ = validate_articles([item])
        self.assertTrue(any("anchored in title" in error for error in errors))

    def test_exact_observed_trend_term_is_a_valid_discovery_anchor(self):
        item = story(
            "observed-anchor",
            "trend",
            published=datetime(2026, 11, 6, 17, 30, tzinfo=JST),
            term="流行語大賞",
        )
        item["title"] = "流行語大賞、知らない言葉ほど説明係が増える表彰式"
        item["summary"] = "候補語を知っている前提が強まるほど、意味を尋ねる人が増える逆転を描く記事。"
        item["trend_bridge"] = {
            "why_now": "流行語大賞の候補発表があり、候補語そのものへの注目が集まっている。",
            "shared_behavior": "流行していると言われると、知らないことを言い出しにくくなる。",
            "satire_gap": "流行を示す制度なのに、受賞後ほど意味を確認する人が増える。",
            "x_discovery_term": "流行語大賞",
        }
        item["x_tags"] = ["流行語大賞"]
        errors, _ = validate_articles([item])
        self.assertEqual(errors, [])

    def test_natural_trend_term_must_reach_title_or_summary(self):
        item = story(
            "metadata-only-trend",
            "trend",
            published=datetime(2026, 11, 6, 17, 30, tzinfo=JST),
            term="流行語大賞",
        )
        item["title"] = "知らない言葉ほど説明係が増える表彰式"
        item["summary"] = "候補語を知っている前提が強まるほど、意味を尋ねる人が増える逆転を描く記事。"
        item["source"]["topic"] = "流行語大賞の候補発表"
        item["trend_bridge"] = {
            "why_now": "流行語大賞の候補発表があり、候補語そのものへの注目が集まっている。",
            "shared_behavior": "流行していると言われると、知らないことを言い出しにくくなる。",
            "satire_gap": "流行を示す制度なのに、受賞後ほど意味を確認する人が増える。",
            "x_discovery_term": "流行語大賞",
        }
        item["x_tags"] = ["流行語大賞"]
        errors, _ = validate_articles([item])
        self.assertTrue(any("must appear in the title or summary" in error for error in errors))

    def test_generic_public_term_preserves_original_trend_observation(self):
        for observed, public_term, detail in (
            ("ライオンキング", "前日譚", "21時〜23時24分"),
            ("Suicaペンギン", "買い物袋", "累計27枚"),
        ):
            with self.subTest(observed=observed):
                item = story(
                    "generic-public-term", "trend", term=observed,
                    published=datetime(2026, 11, 6, 18, 30, tzinfo=JST),
                )
                item["title"] = f"{public_term}の準備だけで家族会議が長引き、本来の予定が後回しに"
                item["summary"] = (
                    f"{public_term}を楽しむ準備に家族が熱中し、{detail}を前に話し合うほど、"
                    "肝心の体験が後回しになる家族の場面を描く。"
                )
                item["source"]["topic"] = f"{observed}について、{detail}という具体的な情報が発表された。"
                item["trend_bridge"] = {
                    "why_now": "新しい発表が話題になり、家族で利用する前の準備にも注目が集まっている。",
                    "shared_behavior": "一番よい形で体験しようと、準備や相談に時間をかけすぎてしまう。",
                    "satire_gap": "楽しむための準備を入念にするほど、その体験そのものを後回しにする。",
                    "x_discovery_term": public_term,
                    "real_detail": detail,
                    "unique_hook": f"{detail}という具体的な条件が、家族の準備や相談を長引かせるきっかけになる。",
                }
                item["x_tags"] = [public_term]
                observation = copy.deepcopy(item["trend_observation"])

                errors, _ = validate_articles([item])
                self.assertEqual(errors, [])
                self.assertEqual(item["trend_observation"], observation)

                item["x_tags"] = ["新空港"]
                item["trend_bridge"]["x_discovery_term"] = "新空港"
                errors, _ = validate_articles([item])
                self.assertTrue(any("anchored in title" in error for error in errors))
                self.assertEqual(item["trend_observation"], observation)

    def test_new_articles_reject_broad_invalid_or_unpublished_x_terms(self):
        item = story(
            "x-meta",
            "social_life",
            published=datetime(2026, 11, 6, 17, 30, tzinfo=JST),
        )
        item["x_tags"] = ["社会"]
        errors, _ = validate_articles([item])
        self.assertTrue(any("generic X tag" in error for error in errors))

        item["x_tags"] = ["ポイ活", "タイパ", "推し活"]
        errors, _ = validate_articles([item])
        self.assertTrue(any("at most 2 discovery terms" in error for error in errors))

        item["x_tags"] = []
        item["x_tickers"] = ["nvda"]
        errors, _ = validate_articles([item])
        self.assertTrue(any("invalid x_tickers" in error for error in errors))

        item["x_tickers"] = ["NVDA"]
        errors, _ = validate_articles([item])
        self.assertEqual(errors, [])

    def test_natural_observed_trend_term_stays_primary_x_tag(self):
        item = story(
            "keep-trend-term",
            "trend",
            published=datetime(2026, 11, 6, 17, 30, tzinfo=JST),
            term="流行語大賞",
        )
        item["title"] = "流行語大賞の発表後、バズ狙いの解説会が町内で乱立"
        item["summary"] = "話題の言葉を知らない人向けの説明会が増え、説明する側ほど意味を調べ直す逆転を描く。"
        item["source"]["topic"] = "流行語大賞の候補発表とバズ狙いの反応"
        item["trend_bridge"] = {
            "why_now": "流行語大賞の候補発表があり、候補語そのものへの注目が集まっている。",
            "shared_behavior": "流行に乗り遅れたくないほど、知らない言葉を知っているふりしやすい。",
            "satire_gap": "流行を説明する人ほど、その言葉の意味を裏で調べ直してしまう。",
            "x_discovery_term": "バズ",
        }
        item["x_tags"] = ["バズ"]
        errors, _ = validate_articles([item])
        self.assertTrue(any("use the exact observed trend term" in error for error in errors))

    def test_stock_cashtag_can_override_a_natural_trend_phrase(self):
        item = story(
            "ticker-override",
            "trend",
            published=datetime(2026, 11, 6, 17, 30, tzinfo=JST),
            term="NVIDIA決算",
        )
        item["title"] = "NVIDIA決算後、長期投資家が1分おきにNVDAを確認"
        item["summary"] = "長期保有を宣言した投資家ほど値動きを細かく確認し、落ち着くためのルールが監視を増やす。"
        item["source"]["topic"] = "NVIDIAの決算とNVDA株価への注目"
        item["trend_bridge"] = {
            "why_now": "NVIDIA決算を受けてNVDAの値動きが注目されている。",
            "shared_behavior": "長期投資を口にするほど短期の値動きを確認したくなる人がいる。",
            "satire_gap": "長期で持つための安心材料が、短期監視の回数を増やしてしまう。",
            "x_discovery_term": "NVDA",
        }
        item["x_tickers"] = ["NVDA"]
        errors, _ = validate_articles([item])
        self.assertEqual(errors, [])

    def test_new_trend_requires_a_real_detail_and_unique_hook(self):
        item = story(
            "specificity",
            "trend",
            published=datetime(2026, 11, 6, 18, 30, tzinfo=JST),
            term="日経平均",
        )
        item["title"] = "日経平均急落、長期投資家が売却日を100年後へ変更"
        item["summary"] = "前場5.27%安を見て短期変動を忘れようとした男性が、逆に値動きを毎分記録する。"
        item["paragraphs"] = [
            "前場5.27%安となった日、男性は売却日を100年先へ変更した。",
            "通知を切ったあとも株価を毎分確認した。",
        ]
        item["source"]["topic"] = "日経平均は前場5.27%安となった。"
        item["trend_bridge"] = {
            "why_now": "日経平均が大きく下落し、短期の値動きへの注目が急に高まっている。",
            "shared_behavior": "長期で構えると言うほど、直近の数字を何度も確認したくなることがある。",
            "satire_gap": "短期変動を気にしないための長期宣言が、短期監視を増やしてしまう。",
            "x_discovery_term": "日経平均",
        }
        item["x_tags"] = ["日経平均"]
        errors, _ = validate_articles([item])
        self.assertTrue(any("real_detail" in error for error in errors))
        self.assertTrue(any("unique_hook" in error for error in errors))

        item["trend_bridge"]["real_detail"] = "前場5.27%安"
        item["trend_bridge"]["unique_hook"] = (
            "前場5.27%安という急な下落幅が、長期保有を宣言しながら短期監視へ走る動機になる。"
        )
        errors, _ = validate_articles([item])
        self.assertEqual(errors, [])

    def test_trend_real_detail_must_be_public_and_source_grounded(self):
        item = story(
            "floating-detail",
            "trend",
            published=datetime(2026, 11, 6, 18, 30, tzinfo=JST),
            term="流行語大賞",
        )
        item["title"] = "流行語大賞、知らない人ほど説明係が増える"
        item["summary"] = "候補語を知っている前提が強まるほど、意味を尋ねる人が増える逆転を描く。"
        item["paragraphs"] = ["候補語の発表後、意味を尋ねる人が増えた。"]
        item["source"]["topic"] = "流行語大賞の候補30語が発表された。"
        item["trend_bridge"] = {
            "why_now": "流行語大賞の候補発表で、候補語そのものへの注目が集まっている。",
            "shared_behavior": "流行していると言われるほど、知らないことを言い出しにくくなる。",
            "satire_gap": "流行を表彰する制度なのに、意味を説明する仕事が増えてしまう。",
            "x_discovery_term": "流行語大賞",
            "real_detail": "候補30語",
            "unique_hook": "候補30語という多さが、知らない言葉を説明する側の負担を増幅させる。",
        }
        item["x_tags"] = ["流行語大賞"]
        errors, _ = validate_articles([item])
        self.assertTrue(any("must appear in title, summary, or the first paragraph" in error for error in errors))

        item["summary"] += " 実際の候補30語を前に、説明する側も検索し直す。"
        errors, _ = validate_articles([item])
        self.assertEqual(errors, [])

    def test_secondary_trend_x_term_must_be_article_anchored(self):
        item = story(
            "secondary-tag",
            "trend",
            published=datetime(2026, 11, 6, 18, 30, tzinfo=JST),
            term="流行語大賞",
        )
        item["title"] = "流行語大賞、候補語を知らない人ほど説明係に選ばれる"
        item["summary"] = "候補30語を前に、候補語の意味を説明する側まで検索し直し、流行を示すほど説明の手間が増える逆転を描く。"
        item["paragraphs"] = ["候補30語の発表後、候補語の説明会が開かれた。"]
        item["source"]["topic"] = "流行語大賞の候補30語が発表された。"
        item["trend_bridge"] = {
            "why_now": "流行語大賞の候補発表で、候補語への注目が集まっている。",
            "shared_behavior": "流行していると言われるほど、知らないことを言い出しにくくなる。",
            "satire_gap": "流行を示すほど、意味を説明する作業が増えてしまう。",
            "x_discovery_term": "流行語大賞",
            "real_detail": "候補30語",
            "unique_hook": "候補30語という多さが、知らない言葉を説明する側の負担を増幅させる。",
        }
        item["x_tags"] = ["流行語大賞", "ポイ活"]
        errors, _ = validate_articles([item])
        self.assertTrue(any("secondary X discovery term" in error for error in errors))

        item["x_tags"] = ["流行語大賞", "候補語"]
        errors, _ = validate_articles([item])
        self.assertEqual(errors, [])

    def test_official_source_kind_requires_matching_official_host(self):
        google = story("google-host", "trend")
        google["trend_observation"]["url"] = "https://example.com/trending"
        errors, _ = validate_articles([google])
        self.assertTrue(any("trends.google.com" in error for error in errors))

        x_item = story("x-host", "trend", term="別の話題")
        x_item["trend_observation"]["source_kind"] = "x_official"
        x_item["trend_observation"]["url"] = "https://trend.example.com/x"
        errors, _ = validate_articles([x_item])
        self.assertTrue(any("x.com or twitter.com" in error for error in errors))

    def test_official_x_host_is_accepted(self):
        item = story("x-official", "trend")
        item["trend_observation"]["source_kind"] = "x_official"
        item["trend_observation"]["url"] = "https://x.com/explore/tabs/trending"
        errors, _ = validate_articles([item])
        self.assertEqual(errors, [])

    def test_public_x_aggregator_is_allowed_but_warned(self):
        item = story("x-public", "trend")
        item["trend_observation"]["source_kind"] = "x_public_aggregator"
        errors, warnings = validate_articles([item])
        self.assertEqual(errors, [])
        self.assertTrue(any("official X" in warning for warning in warnings))

    def test_trend_requires_recent_observation_and_verification(self):
        item = story("bad", "trend")
        item["trend_observation"]["observed_at"] = (
            BASE_TIME - timedelta(days=2)
        ).isoformat()
        item["trend_observation"]["verification_urls"] = []
        errors, _ = validate_articles([item])
        self.assertTrue(any("max is" in error for error in errors))
        self.assertTrue(any("verification_urls" in error for error in errors))

    def test_google_trend_observation_must_be_within_twelve_hours(self):
        recent = story("google-recent", "trend")
        recent["trend_observation"]["observed_at"] = (
            BASE_TIME - timedelta(hours=11)
        ).isoformat()
        errors, _ = validate_articles([recent])
        self.assertFalse(any("trend observation is" in error for error in errors))

        stale = story("google-stale", "trend")
        stale["trend_observation"]["observed_at"] = (
            BASE_TIME - timedelta(hours=13)
        ).isoformat()
        errors, _ = validate_articles([stale])
        self.assertTrue(any("max is 12h for google_trends" in error for error in errors))

    def test_x_trend_observation_must_be_within_six_hours(self):
        recent = story("x-recent", "trend")
        recent["trend_observation"].update({
            "source_kind": "x_official",
            "url": "https://x.com/explore/tabs/trending",
            "observed_at": (BASE_TIME - timedelta(hours=5)).isoformat(),
        })
        errors, _ = validate_articles([recent])
        self.assertFalse(any("trend observation is" in error for error in errors))

        stale = story("x-stale", "trend")
        stale["trend_observation"].update({
            "source_kind": "x_official",
            "url": "https://x.com/explore/tabs/trending",
            "observed_at": (BASE_TIME - timedelta(hours=7)).isoformat(),
        })
        errors, _ = validate_articles([stale])
        self.assertTrue(any("max is 6h for x_official" in error for error in errors))

    def test_typography_variants_do_not_bypass_trend_duplicate_guard(self):
        first = story("first", "trend", term="ＡＩ 規制")
        second = story(
            "second",
            "trend",
            term="AI・規制！",
            published=BASE_TIME + timedelta(hours=2),
        )
        errors, _ = validate_articles([first, second])
        self.assertTrue(any("duplicate trend term" in error for error in errors))

    def test_typography_variants_do_not_bypass_signature_guard(self):
        first = story("first", "social_life")
        second = story(
            "second",
            "original_satire",
            published=BASE_TIME + timedelta(hours=2),
        )
        second["editorial_signature"] = {
            "target": "Ｆｉｒｓｔ が効率を重視しすぎる！",
            "action": "first・が手段を目的にする",
            "outcome": "ｆｉｒｓｔ・の本来の目的が消える。",
        }
        errors, _ = validate_articles([first, second])
        self.assertTrue(
            any("editorial_signature duplicates" in error for error in errors)
        )

    def test_same_trend_term_is_blocked_within_seven_days(self):
        first = story("first", "trend", term="通信障害")
        second = story(
            "second",
            "trend",
            term="通信障害",
            published=BASE_TIME + timedelta(hours=2),
        )
        errors, _ = validate_articles([first, second])
        self.assertTrue(any("duplicate trend term" in error for error in errors))

    def test_followup_chain_can_reuse_trend_term(self):
        first = story("first", "trend", term="通信障害")
        second = story(
            "second",
            "trend",
            term="通信障害",
            published=BASE_TIME + timedelta(hours=2),
            followup_of="first",
        )
        third = story(
            "third",
            "trend",
            term="通信障害",
            published=BASE_TIME + timedelta(hours=4),
            followup_of="second",
        )
        errors, _ = validate_articles([first, second, third])
        self.assertFalse(any("duplicate trend term" in error for error in errors))

    def test_unrelated_followup_cannot_bypass_duplicate_trend_guard(self):
        first = story("first", "trend", term="通信障害")
        unrelated = story(
            "unrelated",
            "social_life",
            published=BASE_TIME + timedelta(hours=1),
        )
        second = story(
            "second",
            "trend",
            term="通信障害",
            published=BASE_TIME + timedelta(hours=2),
            followup_of="unrelated",
        )
        errors, _ = validate_articles([first, unrelated, second])
        self.assertTrue(any("duplicate trend term" in error for error in errors))

    def test_exact_satire_signature_reuse_is_blocked(self):
        first = story("first", "social_life")
        second = story(
            "second",
            "original_satire",
            published=BASE_TIME + timedelta(hours=2),
        )
        second["editorial_signature"] = first["editorial_signature"].copy()
        errors, _ = validate_articles([first, second])
        self.assertTrue(
            any("editorial_signature duplicates" in error for error in errors)
        )

    def test_followup_still_cannot_reuse_exact_satire_signature(self):
        first = story("first", "trend", term="通信障害")
        second = story(
            "second",
            "trend",
            term="通信障害",
            published=BASE_TIME + timedelta(hours=2),
            followup_of="first",
        )
        second["editorial_signature"] = first["editorial_signature"].copy()
        errors, _ = validate_articles([first, second])
        self.assertTrue(
            any("editorial_signature duplicates" in error for error in errors)
        )
        self.assertFalse(any("duplicate trend term" in error for error in errors))

    def test_pre_payoff_rollout_article_keeps_lane_and_tone_without_payoff(self):
        item = story(
            "pre-payoff",
            "social_life",
            payoff=None,
            published=datetime(2026, 11, 6, 8, 30, tzinfo=JST),
        )
        errors, _ = validate_articles([item])
        self.assertFalse(any("editorial_payoff required" in error for error in errors))

    def test_pre_rollout_article_is_not_retroactively_required(self):
        old = {
            "slug": "legacy",
            "published_at": "2026-11-05T19:30:00+09:00",
            "source": {"url": "https://example.com/legacy"},
        }
        self.assertEqual(validate_articles([old]), ([], []))


if __name__ == "__main__":
    unittest.main()


