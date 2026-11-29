/* node tests/core.test.js  — エンジンとデータの検証 */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const Core = require("../js/core.js");
const Loader = require("../js/loader.js");
const XLSX = require("../vendor/xlsx.full.min.js");

const ROOT = path.join(__dirname, "..");
let passed = 0;
function t(name, fn) {
  try { fn(); passed++; console.log("  ok  " + name); }
  catch (e) { console.error("  NG  " + name + "\n      " + e.message); process.exitCode = 1; }
}

/* ---------- 条件式 ---------- */
const fakeGame = { stats: [], config: { phase_turns: [16, 32], max_turn: 48 } };
const ev = (src, vars) => Core.evalAst(Core.parse(src), id => (id in vars ? vars[id] : 0));
t("比較と論理演算", () => {
  assert.strictEqual(ev("a>=10 && b<5", { a: 10, b: 4 }), 1);
  assert.strictEqual(ev("a>=10 && b<5", { a: 9, b: 4 }), 0);
  assert.strictEqual(ev("a==1 || b==1", { a: 0, b: 1 }), 1);
  assert.strictEqual(ev("!(a>3)", { a: 2 }), 1);
  assert.strictEqual(ev("a + b * 2 >= 10", { a: 4, b: 3 }), 1);
  assert.strictEqual(ev("a = 3", { a: 3 }), 1); // = は == として扱う
  assert.strictEqual(ev("aff.ren>=60 and flag.x", { "aff.ren": 60, "flag.x": 1 }), 1);
});
t("壊れた条件式はエラーになる", () => {
  assert.throws(() => Core.parse("a >= "));
  assert.throws(() => Core.parse("(a>1"));
  assert.throws(() => Core.parse("a > 1 )"));
  assert.throws(() => Core.parse("a $ 1"));
});
t("効果式", () => {
  const e = Core.parseEffects("study:+18, stam:-15、money:+3000; stam:=50, flag.a:1, end:burnout, x:*2");
  assert.deepStrictEqual(e.map(x => [x.target, x.op, x.value]), [
    ["study", "add", 18], ["stam", "add", -15], ["money", "add", 3000], ["stam", "set", 50],
    ["flag.a", "add", 1], ["end", "set", "burnout"], ["x", "mul", 2]]);
  assert.throws(() => Core.parseEffects("study 18"));
  assert.throws(() => Core.parseEffects("study:abc"));
});

/* ---------- データ ---------- */
const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(ROOT, "data/sample-data.js"), "utf8"), sandbox);
const sample = Loader.normalize(sandbox.window.SIM_SAMPLE.sheets);
t("同梱サンプルにエラーがない", () => {
  const errs = sample.issues.filter(i => i.level === "error");
  assert.strictEqual(errs.length, 0, JSON.stringify(errs, null, 1));
});
const fromXlsx = Loader.normalize(Loader.workbookToRaw(XLSX.read(fs.readFileSync(path.join(ROOT, "data/game.xlsx"))), XLSX));
t("Excel から読んだ結果が同梱サンプルと一致する", () => {
  const strip = g => JSON.stringify({ b: g.bonuses, c: g.config, s: g.stats, ch: g.characters, cm: g.commands, e: g.events, en: g.endings, sc: g.scenes });
  assert.strictEqual(strip(fromXlsx), strip(sample));
});
t("人物の追加列がプロフィールとして読まれる", () => {
  const ren = sample.charMap.ren;
  const p = Object.fromEntries(ren.profile.map(x => [x.label, x.value]));
  assert.strictEqual(p["身長"], "178cm");
  assert.strictEqual(p["血液型"], "O型");
  assert.strictEqual(p["嫌いなもの"], "人混み、甘すぎるもの");
  assert.strictEqual(sample.config.player, "teacher");
  assert.strictEqual(sample.charMap.teacher.is_player, true);
  assert.strictEqual(sample.charMap.teacher.has_affection, false);
  const students = sample.characters.filter(c => !c.is_player);
  assert.deepStrictEqual(students.map(c => c.id), ["yui", "ren", "hikari", "kazuki"]);
  assert.ok(students.every(c => c.has_affection && c.role.includes("同じ高校の1年生")));
  const skills = [["design", "yui"], ["photo", "ren"], ["dance", "hikari"], ["research", "kazuki"]];
  for (const [index, [command, student]] of skills.entries()) {
    const st = Core.newState(sample);
    st.turn = index + 1;
    assert.deepStrictEqual(sample.commands.filter(c => Core.commandState(sample, st, c).visible).map(c => c.id),
      [command, command + "_practice", command + "_rest", "work"]);
    const result = Core.runCommand(sample, st, command).result;
    assert.ok(result.after[command] > result.before[command]);
    assert.deepStrictEqual(sample.stats.filter(s => s.growth && result.after[s.id] !== result.before[s.id]).map(s => s.id), [command]);
    assert.deepStrictEqual(Object.keys(st.aff).filter(id => st.aff[id] < sample.charMap[id].initial_affection), [student]);
  }
});

t("参照切れを見つける", () => {
  const raw = JSON.parse(JSON.stringify(sandbox.window.SIM_SAMPLE.sheets));
  raw.commands[2][5] = "studyy:+18, aff.nobody:+1";   // 存在しないパラメータと人物
  raw.events[2][2] = "turn==6 && unknown>=1";          // 存在しない変数
  raw.events[2][9] = "end:no_such_ending";
  const g = Loader.normalize(raw);
  const msgs = g.issues.filter(i => i.level === "error").map(i => i.msg).join("\n");
  assert.match(msgs, /studyy/); assert.match(msgs, /aff\.nobody/); assert.match(msgs, /unknown/); assert.match(msgs, /no_such_ending/);
  assert.strictEqual(g.ok, false);
});
t("日本語のシート名でも読める", () => {
  const raw = sandbox.window.SIM_SAMPLE.sheets;
  const jp = { 設定: raw.config, パラメータ: raw.stats, 人物: raw.characters, コマンド: raw.commands, イベント: raw.events, 選択肢: raw.choices, 会話: raw.scenes, エンディング: raw.endings };
  const g = Loader.normalize(jp);
  assert.strictEqual(g.ok, true);
  assert.strictEqual(g.commands.length, sample.commands.length);
});

/* ---------- 進行ルール ---------- */
function playthrough(game, pickCmd, pickChoice) {
  const st = Core.newState(game);
  let guard = 0;
  while (!st.over && guard++ < 500) {
    const avail = game.commands.filter(c => Core.commandState(game, st, c).enabled);
    assert.ok(avail.length, `${st.turn}ターン目に選べるコマンドがない`);
    const cmd = pickCmd(st, avail) || avail[0];
    const r = Core.runCommand(game, st, cmd.id);
    let endId = r.endId;
    let q = r.queue.slice();
    while (q.length && !endId) {
      const it = q.shift();
      if (it.type === "event") {
        const e = game.eventMap[it.id];
        const opts = e.choices.map((c, i) => ({ c, i })).filter(o => Core.test(game, st, o.c.condition));
        if (opts.length) {
          const pick = pickChoice(e, opts, st);
          const cr = Core.choose(game, st, e.id, pick.i);
          endId = cr.endId; q = cr.queue.concat(q);
        }
      }
    }
    const end = Core.endTurn(game, st, endId);
    game.stats.forEach(s => assert.ok(st.stats[s.id] >= s.min && st.stats[s.id] <= s.max, `${s.id}=${st.stats[s.id]} が範囲外`));
    assert.ok(st.money >= 0, "所持金がマイナス");
    if (end.over) return { st, ending: end.ending };
  }
  throw new Error("終わらない");
}
const first = (e, opts) => opts[0];
const studentSkills = ["design", "photo", "dance", "research"];

t("4月から3月まで1人48枠ずつ進み、4人全員が育った場合だけクリアする", () => {
  assert.strictEqual(sample.config.start_month, 4);
  assert.strictEqual(sample.config.turns_per_week, 4);
  assert.strictEqual(sample.config.turns_per_month, 16);
  assert.strictEqual(sample.config.max_turn, 192);
  const people = ["yui", "ren", "hikari", "kazuki"];
  const pick = neglectOthers => (st, available) => {
    const slot = (st.turn - 1) % people.length;
    const skill = studentSkills[slot];
    const rest = st.aff[people[slot]] < 32 || (neglectOthers && slot !== 0);
    return available.find(c => c.id === skill + (rest ? "_rest" : ""));
  };
  for (let i = 0; i < 20; i++) {
    const all = playthrough(sample, pick(false), first);
    assert.strictEqual(all.st.turn, 192);
    assert.strictEqual(all.ending.id, "clear");
    assert.ok(studentSkills.every(id => all.st.stats[id] >= 140));
    for (const [index, person] of people.entries()) {
      const skill = studentSkills[index];
      assert.strictEqual((all.st.cmdCount[skill] || 0) + (all.st.cmdCount[skill + "_rest"] || 0), 48);
      assert.strictEqual(Object.keys(all.st.seen).filter(id => id.startsWith("lesson_" + person + "_")).length, 12);
    }
    const one = playthrough(sample, pick(true), first);
    assert.strictEqual(one.st.turn, 192);
    assert.strictEqual(one.ending.id, "incomplete");
  }
  for (const id of studentSkills) {
    const st = Core.newState(sample);
    st.turn = 192;
    studentSkills.forEach(skill => { st.stats[skill] = skill === id ? 139 : 140; });
    assert.strictEqual(Core.endTurn(sample, st).ending.id, "incomplete");
  }
  const st = Core.newState(sample);
  st.turn = 192;
  studentSkills.forEach(id => { st.stats[id] = 140; });
  assert.strictEqual(Core.endTurn(sample, st).ending.id, "clear");
});

t("ランダムプレイ 500 回で例外が起きない", () => {
  const dist = {};
  for (let i = 0; i < 500; i++) {
    const { ending } = playthrough(sample, (st, av) => av[Math.floor(Math.random() * av.length)], (e, o) => o[Math.floor(Math.random() * o.length)]);
    dist[ending.id] = (dist[ending.id] || 0) + 1;
  }
  console.log("      分布:", JSON.stringify(dist));
});
t("節目判定は合格・不合格のどちらか一方だけ起きる", () => {
  const st = Core.newState(sample);
  for (let w = 1; w <= 24; w++) {
    const r = Core.runCommand(sample, st, "work");
    if (w === 24) {
      const ids = r.queue.filter(q => q.type === "event").map(q => q.id);
      const j = ids.filter(id => id.startsWith("judge6"));
      assert.strictEqual(j.length, 1, ids.join(","));
    }
    Core.endTurn(sample, st);
  }
});
t("文章の差し込み", () => {
  const st = Core.newState(sample);
  st.stats.photo = 77;
  assert.strictEqual(Core.fillText(sample, st, "{yui}と{ren}、{ren.height}、{turn}枠目、{top}{top_value}、{money}"), "佐倉 ゆいと神崎 蓮、178cm、1枠目、蓮の写真77、¥5,000");
  assert.strictEqual(Core.resolveMedia(sample, Object.assign(st, { turn: 65 }), "media/cmd_photo_{phase}.mp4"), "media/cmd_photo_2.mp4");
});

/* ---------- 倍率と結果 ---------- */
t("画面の予測と実際の結果が同じ計算になる", () => {
  for (let i = 0; i < 200; i++) {
    const st = Core.newState(sample);
    st.rngSeed = i * 7919;
    const cmd = sample.commandMap.design;
    const plan = Core.preview(sample, st, cmd);
    assert.deepStrictEqual(plan.items[0].factors.map(f => f.label), ["余力十分"]);
    const r = Core.runCommand(sample, st, "design");
    const want = r.result.outcome === "great" ? Math.round(5 * 1.2 * 1.5) : plan.items[0].value;
    assert.strictEqual(r.result.breakdown[0].value, want);
    assert.strictEqual(r.result.after.design - r.result.before.design, want);
  }
});
t("体力が少ないと失敗があり、ランクアップを返す", () => {
  const seen = {};
  for (let i = 0; i < 300; i++) {
    const st = Core.newState(sample);
    st.rngSeed = i * 104729; st.aff.yui = 5; st.stats.design = 49;
    const r = Core.runCommand(sample, st, "design");
    seen[r.result.outcome] = 1;
    if (r.result.outcome !== "fail") assert.deepStrictEqual(r.result.rankUps.map(x => x.id), ["design"]);
  }
  assert.ok(seen.fail && seen.success);
});

/* ---------- 別のゲームを作った時に止まらないこと ---------- */
const mini = over => Loader.normalize(Object.assign({
  config: [["key", "value"], ["title", "mini"], ["max_turn", 3]],
  stats: [["id", "name", "max", "growth"], ["power", "力", 100, 1]],
  commands: [["id", "name", "effects", "unlock"], ["train", "訓練", "power:+1", ""]],
  endings: [["id", "condition", "title"], ["normal", "", "おわり"]]
}, over));
t("once=0 の選択肢イベントでも、同じ回で繰り返さずターンが進む", () => {
  const g = mini({
    events: [["id", "timing", "condition", "once"], ["loop", "after", "power>=0", 0], ["start", "turn_start", "turn>=1", 0]],
    choices: [["event_id", "label"], ["loop", "はい"], ["start", "はい"]]
  });
  assert.strictEqual(g.ok, true, JSON.stringify(g.issues));
  const { st } = playthrough(g, () => null, first);
  assert.strictEqual(st.seen.loop, 3);
  assert.strictEqual(st.seen.start, 2); // 最終ターンの次の turn_start は起きない
});
t("コマンドの end: が効く", () => {
  const g = mini({
    commands: [["id", "name", "effects"], ["quit", "やめる", "end:early"]],
    endings: [["id", "condition", "title", "forced_only"], ["normal", "", "おわり", 0], ["early", "", "早退", 1]]
  });
  const { ending, st } = playthrough(g, () => null, first);
  assert.strictEqual(ending.id, "early");
  assert.strictEqual(st.turn, 1);
});
t("遊べないデータは点検で止まる", () => {
  const msg = g => g.issues.filter(i => i.level === "error").map(i => i.msg).join("\n");
  assert.match(msg(mini({ commands: [["id", "name", "effects", "unlock"], ["train", "訓練", "power:+1", "power>=50"]] })), /開始時に選べるコマンド/);
  assert.match(msg(mini({ endings: [["id", "condition", "title"]] })), /エンディングが1つもありません/);
});
t("長いセリフは欠けずにページ分割される", () => {
  const text = "あいうえお。".repeat(65);
  const pages = Core.paginate(text, 42, 3);
  assert.ok(pages.length >= 3);
  assert.strictEqual(pages.join("").replace(/\n/g, ""), text);
  assert.ok(pages.every(p => p.split("\n").length <= 3 && p.split("\n").every(l => l.length <= 42)));
});

console.log(`\n${passed} 件合格` + (process.exitCode ? "（不合格あり）" : ""));
