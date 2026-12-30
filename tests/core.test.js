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
  const e = Core.parseEffects("study:+18, stam:-15、trust:+3000; stam:=50, flag.a:1, end:burnout, x:*2");
  assert.deepStrictEqual(e.map(x => [x.target, x.op, x.value]), [
    ["study", "add", 18], ["stam", "add", -15], ["trust", "add", 3000], ["stam", "set", 50],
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
t("選んだ生徒のコマンドだけを実行し、共同のコマンドでも別の生徒の値を変更しない", () => {
  const students = Core.trainingStudents(sample).map(c => c.id);
  assert.deepStrictEqual(students, ["yui", "ren", "hikari", "kazuki"]);
  const cmd = {
    ...sample.commandMap.photo,
    effects: Core.parseEffects("photo:+5, design:+7, aff.ren:-5, aff.yui:-7, flag.scoped:1")
  };
  const g = { ...sample, commandMap: { ...sample.commandMap, photo: cmd } };
  const st = Core.newState(g);
  const prepared = Core.commandForStudent(g, cmd, "ren");
  assert.ok(Core.commandState(g, st, prepared).enabled);
  assert.strictEqual(Core.commandForStudent(g, sample.commandMap.design, "ren"), null);
  assert.deepStrictEqual(Core.preview(g, st, prepared).items.map(e => e.key), ["photo"]);
  const result = Core.runCommand(g, st, "photo", { studentId: "ren", deferEvents: true });
  assert.ok(st.stats.photo > 0);
  assert.strictEqual(st.stats.design, 0);
  assert.strictEqual(st.aff.ren, 80);
  assert.strictEqual(st.aff.yui, 85);
  assert.strictEqual(st.flags.scoped, 1);
  assert.deepStrictEqual(result.result.breakdown.map(e => e.key), ["photo"]);
  assert.ok(Core.test(g, st, "slot==1"));
});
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
      [command, command + "_practice", command + "_rest"]);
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
// 画面の runQueue と同じ順で、会話の効果・選択肢・イベント本体の end: を処理する
function runQ(game, st, queue, pickChoice) {
  const q = queue.slice();
  let endId = null;
  while (q.length) {
    const it = q.shift();
    if (it.type === "scene") { (game.sceneMap[it.id] || []).forEach(line => Core.applyEffects(game, st, line.effects)); continue; }
    if (it.type !== "event") continue;
    const e = game.eventMap[it.id];
    if (e.scene) (game.sceneMap[e.scene] || []).forEach(line => Core.applyEffects(game, st, line.effects));
    const opts = e.choices.map((c, i) => ({ c, i })).filter(o => Core.check(game, st, o.c.condition));
    if (opts.length) {
      const pick = pickChoice(e, opts, st);
      const cr = Core.choose(game, st, e.id, pick.i);
      q.unshift.apply(q, cr.queue);
      if (cr.endId) endId = cr.endId;
    } else if (e.choices.length) {
      const more = Core.skipChoice(game, st, e.id);
      q.unshift.apply(q, more.queue);
      if (more.endId) endId = more.endId;
    }
    const be = e.effects.find(x => x.target === "end");
    if (be) endId = be.value;
  }
  return endId;
}
function playthrough(game, pickCmd, pickChoice) {
  const st = Core.newState(game);
  // 結末会話の効果を反映してから、到達ターンに戻す（画面の showEnding と同じ）
  const done = end => {
    const scene = end.ending && end.ending.scene;
    if (scene) runQ(game, st, [{ type: "scene", id: scene }], pickChoice);
    st.turn = end.turn;
    return { st, ending: end.ending };
  };
  // 導入会話 → 第1ターンの開始イベント（画面と同じく、キューを見せてから結末を確定）
  if (game.config.intro_scene) runQ(game, st, [{ type: "scene", id: game.config.intro_scene }], pickChoice);
  const s0 = Core.startTurn(game, st);
  const e0 = runQ(game, st, s0.queue, pickChoice) || s0.endId;
  if (e0) return done(Core.endTurn(game, st, e0));
  const o0 = Core.settleTurn(game, st);
  if (o0) return done(o0);
  let guard = 0;
  while (!st.over && guard++ < 500) {
    const avail = game.commands.filter(c => Core.commandState(game, st, c).enabled);
    assert.ok(avail.length, `${st.turn}ターン目に選べるコマンドがない`);
    const cmd = pickCmd(st, avail) || avail[0];
    const r = Core.runCommand(game, st, cmd.id, { deferEvents: true });
    const rest = r.queue.slice();
    if (rest.length && rest[0].type === "scene") runQ(game, st, [rest.shift()], pickChoice);
    // 画面と同じく、コマンドの最初の会話を反映してから after のイベントを判定する
    const after = r.endId ? { queue: [], endId: r.endId } : Core.afterEvents(game, st);
    const endId = runQ(game, st, rest.concat(after.queue), pickChoice) || after.endId;
    let end = Core.endTurn(game, st, endId);
    if (end.queue && end.queue.length) {
      const e2 = runQ(game, st, end.queue, pickChoice) || end.endId; // 次のターンの開始イベント
      if (e2 && !end.over) end = Core.endTurn(game, st, e2);
    } else if (!end.over && end.endId) end = Core.endTurn(game, st, end.endId);
    if (!end.over) end = Core.settleTurn(game, st) || end;
    game.stats.forEach(s => assert.ok(st.stats[s.id] >= s.min && st.stats[s.id] <= s.max, `${s.id}=${st.stats[s.id]} が範囲外`));
    if (end.over) return done(end);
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
    // その枠の休養（能力が変わらない行動）を選び続ける
    const rest = sample.commands.find(c => c.id.endsWith("_rest") && Core.commandState(sample, st, c).enabled);
    const r = Core.runCommand(sample, st, rest.id);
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
  assert.strictEqual(Core.fillText(sample, st, "{yui}と{ren}、{ren.height}、{turn}枠目、{top}{top_value}"), "佐倉 ゆいと神崎 蓮、178cm、1枠目、蓮の写真77");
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
  assert.strictEqual(st.seen.start, 3); // 1・2・3ターン目（通しテストも画面と同じく第1ターンの開始イベントを処理する）。最終ターンの次の turn_start は起きない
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
t("1つの effects 欄に end: が2つあるデータは、行番号つきで止める", () => {
  const endings = [["id", "condition", "title", "forced_only"], ["normal", "", "おわり", 0], ["a", "", "A", 1], ["b", "", "B", 1]];
  const bad = [
    ["commands", mini({ endings, commands: [["id", "name", "effects"], ["train", "訓練", "end:a, end:b"]] })],
    ["events", mini({ endings, events: [["id", "condition", "effects"], ["e", "turn==2", "end:a, end:b"]] })],
    ["choices", mini({ endings, events: [["id", "condition"], ["e", "turn==2"]], choices: [["event_id", "label", "effects"], ["e", "はい", "end:a, end:b"]] })]
  ];
  bad.forEach(([sheet, g]) => assert.ok(g.issues.some(i => i.level === "error" && i.sheet === sheet && i.row && /end: が複数/.test(i.msg)), sheet + " " + JSON.stringify(g.issues)));
  assert.strictEqual(mini({ endings, commands: [["id", "name", "effects"], ["train", "訓練", "power:+1, end:a"]] }).ok, true);
});
t("選べる選択肢が無いイベントがあっても、残りのイベントが起きる", () => {
  const g = mini({
    events: [["id", "condition", "priority"], ["locked", "turn==1", 2], ["next", "turn==1", 1]],
    choices: [["event_id", "label", "condition"], ["locked", "はい", "flag.route"]]
  });
  const st = Core.newState(g);
  const r = Core.runCommand(g, st, "train");
  assert.deepStrictEqual(r.queue.map(x => x.id), ["locked"]);
  assert.deepStrictEqual(Core.skipChoice(g, st, "locked").queue.map(x => x.id), ["next"]);
});
t("結末は最終ターンの番号で判定し、受け皿が無いデータは止める", () => {
  const g = mini({ endings: [["id", "condition", "title"], ["last", "turn==3", "3"], ["normal", "", "おわり"]] });
  assert.strictEqual(playthrough(g, () => null, first).ending.id, "last");
  const bad = mini({ endings: [["id", "condition", "title", "forced_only"], ["good", "power>=99", "良", 0], ["early", "", "早退", 1]] });
  assert.strictEqual(bad.ok, false);
});
t("第1ターンの開始イベントと導入会話の解放を、開始時の点検に反映する", () => {
  const g = mini({
    config: [["key", "value"], ["title", "mini"], ["max_turn", 3], ["intro_scene", "intro"]],
    commands: [["id", "name", "effects", "unlock"], ["train", "訓練", "power:+1", "flag.ready && flag.hello"]],
    scenes: [["scene_id", "text", "effects"], ["intro", "開始", "flag.ready:1"]],
    events: [["id", "timing", "condition", "effects"], ["hello", "turn_start", "turn==1", "flag.hello:1"]]
  });
  assert.strictEqual(g.ok, true, JSON.stringify(g.issues));
});
t("rand を使う条件は、画面で何度評価しても変わらず乱数も進まない", () => {
  const g = mini({ commands: [["id", "name", "effects", "unlock", "risk"], ["train", "訓練", "power:+1", "", "rand"], ["luck", "運", "power:+1", "rand<50", ""]] });
  const st = Core.newState(g);
  const seed = st.rngSeed;
  const look = () => JSON.stringify([Core.commandState(g, st, g.commandMap.luck), Core.preview(g, st, g.commandMap.train)]);
  const a = look();
  for (let i = 0; i < 20; i++) assert.strictEqual(look(), a);
  assert.strictEqual(st.rngSeed, seed);
  const seen = new Set();
  for (let turn = 1; turn <= 40; turn++) { st.turn = turn; seen.add(Core.commandState(g, st, g.commandMap.luck).enabled); }
  assert.strictEqual(seen.size, 2);
});
t("紐づけ先の無い選択肢は、Excel と同じ行番号でエラーになる", () => {
  const ws = XLSX.utils.aoa_to_sheet([["event_id", "label"], [], [], ["typo", "はい"]]);
  const raw = Loader.workbookToRaw({ SheetNames: ["choices"], Sheets: { choices: ws } }, XLSX);
  const g = mini({ choices: raw.choices });
  const hit = g.issues.find(i => i.level === "error" && /typo/.test(i.msg));
  assert.ok(hit);
  assert.strictEqual(hit.row, 4);
});
t("開始イベントの会話と選択を反映して、最初のコマンドを点検する", () => {
  const base = {
    commands: [["id", "name", "effects", "unlock"], ["train", "訓練", "power:+1", "flag.ready"]],
    events: [["id", "timing", "condition", "scene", "title"], ["prep", "turn_start", "turn==1", "talk", "準備"]],
    scenes: [["scene_id", "text", "effects"], ["talk", "話", ""]]
  };
  const withScene = mini(Object.assign({}, base, { scenes: [["scene_id", "text", "effects"], ["talk", "話", "flag.ready:1"]] }));
  assert.strictEqual(withScene.ok, true, JSON.stringify(withScene.issues));
  const branch = mini(Object.assign({}, base, { choices: [["event_id", "label", "effects"], ["prep", "受ける", "flag.ready:1"], ["prep", "断る", ""]] }));
  assert.match(branch.issues.map(i => i.msg).join("\n"), /「準備」で「断る」/);
});
t("イベント本体で結末が決まったら、後のイベントは起きない", () => {
  const g = mini({
    events: [["id", "condition", "priority", "effects"], ["a", "turn==1", 2, "end:ra"], ["b", "turn==1", 1, "end:rb"]],
    choices: [["event_id", "label", "condition"], ["a", "出ない", 0]],
    endings: [["id", "condition", "title", "forced_only"], ["normal", "", "n", 0], ["ra", "", "a", 1], ["rb", "", "b", 1]]
  });
  assert.strictEqual(g.ok, true, JSON.stringify(g.issues));
  assert.strictEqual(g.eventMap.a.choices[0].condition, "0"); // 数値の 0 は空欄にならない
  assert.strictEqual(playthrough(g, () => null, first).ending.id, "ra");
});
t("同じターンの rand は、進行用の乱数が進んでも変わらない", () => {
  const st = Core.newState(sample);
  const roll = () => Array.from({ length: 8 }, (_, i) => Core.check(sample, st, "rand<50", "salt" + i)).join();
  const before = roll();
  Core.test(sample, st, "rand<50");
  assert.strictEqual(roll(), before);
});
t("条件式の予約語と同じパラメータ id はエラーになる", () => {
  const g = mini({ stats: [["id", "name", "max", "growth"], ["power", "力", 100, 1], ["turn", "回", 100, 0]] });
  assert.ok(g.issues.some(i => i.level === "error" && /予約語/.test(i.msg)));
});
t("数値の書き間違いは点検でエラーになる", () => {
  ["power>=1.5.0", "power>=1O"].forEach(c => assert.throws(() => Core.parse(c), /読めません/));
  ["power:+1O", "power:1.2.3"].forEach(e => assert.throws(() => Core.parseEffects(e), /読めません/));
  assert.deepStrictEqual(Core.parseEffects("power:+1.5, power:-2, power:*.5").map(x => x.value), [1.5, -2, 0.5]);
});
t("本体と選択肢の end: が競合したら、本体を優先して知らせる", () => {
  const g = mini({
    events: [["id", "condition", "effects"], ["a", "turn==1", "end:ra"]],
    choices: [["event_id", "label", "effects"], ["a", "別の結末", "end:rb"]],
    endings: [["id", "condition", "title", "forced_only"], ["normal", "", "n", 0], ["ra", "", "a", 1], ["rb", "", "b", 1]]
  });
  assert.ok(g.issues.some(i => i.level === "warn" && /end:rb/.test(i.msg)));
  assert.strictEqual(playthrough(g, () => null, first).ending.id, "ra");
});
t("rand の分岐がある開始点検は、毎回同じ結果になる", () => {
  const data = () => mini({
    commands: [["id", "name", "effects", "unlock"], ["train", "訓練", "power:+1", "flag.ready"]],
    events: [["id", "timing", "condition"], ["prep", "turn_start", "turn==1"]],
    choices: [["event_id", "label", "effects", "condition"], ["prep", "受ける", "flag.ready:1", ""], ["prep", "断る", "", "rand<10"]]
  });
  for (let i = 0; i < 10; i++) assert.strictEqual(data().ok, false);
});
t("コマンドの会話の効果を反映してから after を判定できる", () => {
  const g = mini({
    commands: [["id", "name", "effects", "scenes"], ["train", "訓練", "power:+1", "talk"]],
    scenes: [["scene_id", "text", "effects"], ["talk", "話", "flag.ready:1"]],
    events: [["id", "condition"], ["go", "turn==1 && flag.ready"]]
  });
  const st = Core.newState(g);
  const r = Core.runCommand(g, st, "train", { deferEvents: true });
  assert.deepStrictEqual(r.queue.map(x => x.type), ["scene"]);
  g.sceneMap.talk.forEach(l => Core.applyEffects(g, st, l.effects));
  assert.deepStrictEqual(Core.afterEvents(g, st).queue.map(x => x.id), ["go"]);
});
t("max_turn と timing の書き間違いはエラーになる", () => {
  for (const v of [3.5, 0, "abc"]) assert.strictEqual(mini({ config: [["key", "value"], ["title", "mini"], ["max_turn", v]] }).ok, false, String(v));
  const g = mini({ events: [["id", "timing", "condition"], ["a", "turn-start", "turn==2"]] });
  assert.ok(g.issues.some(i => i.level === "error" && /turn-start/.test(i.msg)));
});
t("イベントカードの見出し・本文は、そのイベントの効果を適用した時点の値で展開する", () => {
  const g = mini({
    player_points: [["id", "name", "min", "max", "initial"], ["trust", "信頼", 0, 100, 0]],
    events: [["id", "timing", "condition", "priority", "effects", "title", "text"],
      ["a", "after", "", 2, "trust:+10", "A {trust}", "信頼ポイントは{trust}になった"],
      ["b", "after", "", 1, "trust:+5", "B", "{trust}"]]
  });
  assert.strictEqual(g.ok, true, JSON.stringify(g.issues));
  const st = Core.newState(g);
  const q = Core.afterEvents(g, st).queue;
  assert.deepStrictEqual(q.map(x => [x.id, x.title, x.text]), [["a", "A 10", "信頼ポイントは10になった"], ["b", "B", "15"]]);
});
t("bonuses の target は stat.ID・cmd.ID で片方だけ指定でき、選択番号のフラグへの書き込みはエラー", () => {
  const base = {
    stats: [["id", "name", "max", "growth"], ["design", "デザイン", 100, 1], ["photo", "写真", 100, 1]],
    commands: [["id", "name", "effects"], ["design", "デザイン指導", "design:+5, photo:+5"]]
  };
  const pick = (target, sid) => { const g = mini(Object.assign({}, base, { bonuses: [["id", "label", "condition", "rate", "target"], ["b", "B", "", 2, target]] })); assert.strictEqual(g.ok, true, JSON.stringify(g.issues)); return Core.preview(g, Core.newState(g), g.commandMap.design).items.find(i => i.key === sid).value; };
  assert.strictEqual(pick("design", "photo"), 10);     // 従来どおり：コマンド design にも掛かる
  assert.strictEqual(pick("stat.design", "photo"), 5); // パラメータ design だけ
  assert.strictEqual(pick("stat.design", "design"), 10);
  assert.strictEqual(pick("cmd.design", "photo"), 10);
  const bad = mini(Object.assign({}, base, { bonuses: [["id", "label", "condition", "rate", "target"], ["b", "B", "", 2, "stat.nothing"]] }));
  assert.ok(bad.issues.some(i => i.level === "error" && /target「stat\.nothing」のパラメータがありません/.test(i.msg)));
  const ch = mini({
    events: [["id", "timing", "condition", "effects"], ["route", "after", "", ""], ["x", "after", "", "flag.choice_route:=1"]],
    choices: [["event_id", "label"], ["route", "A"], ["route", "B"]]
  });
  assert.ok(ch.issues.some(i => i.level === "error" && i.sheet === "events" && /flag\.choice_route はイベント route の選択番号を自動で記録します/.test(i.msg)), JSON.stringify(ch.issues));
  // 選択番号のフラグの書き間違いは注意。正しい名前・自分で書き込む choice_ フラグは注意なし
  const typo = mini({
    events: [["id", "timing", "condition", "effects"], ["route", "after", "", ""], ["next", "after", "flag.choice_rouet==1 || flag.choice_route==2 || flag.choice_mine==1", "flag.choice_mine:=1"]],
    choices: [["event_id", "label"], ["route", "A"], ["route", "B"]]
  });
  const tw = typo.issues.filter(i => /対応する選択肢イベントが見つかりません/.test(i.msg));
  assert.deepStrictEqual(tw.map(i => [i.level, i.sheet, /choice_rouet/.test(i.msg)]), [["warn", "events", true]], JSON.stringify(typo.issues));
});
t("statNext は効果の適用と同じ丸めと上下限（カードの上限判定にも使う）", () => {
  const pt = { player: true, min: 0, max: 0.9 }, gr = { player: false, min: 0, max: 100 };
  assert.strictEqual(Core.statNext(pt, 0.3, "mul", 3), 0.9); // 0.8999999999999999 にしない
  assert.strictEqual(Core.statNext(pt, 0.9, "add", 0.1), 0.9);
  assert.strictEqual(Core.statNext(gr, 5, "mul", 1.5), 8);  // 通常パラメータの倍率は整数に丸める
  assert.strictEqual(Core.statNext(gr, 95, "add", 10), 100);
  assert.strictEqual(Core.statNext(gr, 5, "set", -3), 0);
});
t("組み込み名の scene_id・bonuses の id は行番号つきのエラー、未登録の参照もエラーになる", () => {
  const sc = mini({ scenes: [["scene_id", "text"], ["constructor", "話"]] });
  assert.ok(sc.issues.some(i => i.level === "error" && i.sheet === "scenes" && i.row === 2 && /scene_id「constructor」は JavaScript の組み込みの名前/.test(i.msg)), JSON.stringify(sc.issues));
  const bo = mini({ bonuses: [["id", "label", "condition", "rate", "target"], ["constructor", "B", "", 1.2, ""]] });
  assert.ok(bo.issues.some(i => i.level === "error" && i.sheet === "bonuses" && i.row === 2 && /id「constructor」は JavaScript の組み込みの名前/.test(i.msg)), JSON.stringify(bo.issues));
  const bad = mini({ commands: [["id", "name", "effects", "scenes"], ["train", "訓練", "power:+1", "toString"]] });
  assert.ok(bad.issues.some(i => i.level === "error" && /toString/.test(i.msg)));
});
t("エンディング素材の {phase} は、結末の時期の番号になる", () => {
  const g = mini({
    config: [["key", "value"], ["title", "mini"], ["max_turn", 3], ["phase_turns", "2"]],
    endings: [["id", "condition", "title", "media_url"], ["normal", "", "n", "media/end_{phase}.mp4"]]
  });
  const done = playthrough(g, () => null, first);
  assert.strictEqual(Core.resolveMedia(g, done.st, done.ending.media_url), "media/end_2.mp4");
  assert.deepStrictEqual(done.st.unlocked, []); // 画面に出す前には解放しない
});
t("参照の書き間違い（余分な .）はエラーになり、max_turn は点検と実行で同じ値になる", () => {
  const people = [["id", "name"], ["ren", "蓮"]];
  const a = mini({ characters: people, commands: [["id", "name", "effects", "unlock"], ["train", "訓練", "power:+1", ""], ["x", "X", "aff.ren.typo:+1", "aff.ren.typo>=0"]] });
  assert.strictEqual(a.issues.filter(i => i.level === "error" && /aff\.ren\.typo/.test(i.msg)).length, 2, JSON.stringify(a.issues));
  assert.strictEqual(mini({ config: [["key", "value"], ["title", "mini"], ["max_turn", "1e2"]] }).config.max_turn, 100);
});
t("id が空欄の行は行番号つきのエラーになる", () => {
  const g = mini({ events: [["id", "condition", "title"], ["", "turn==1", "消える行"]] });
  assert.ok(g.issues.some(i => i.level === "error" && i.sheet === "events" && i.row === 2 && /id が空欄/.test(i.msg)));
});
t("幅の広い英字は1ページの文字数が少なくなる", () => {
  assert.ok(Core.paginate("W".repeat(90), 44, 1)[0].length <= 44);
  assert.strictEqual(Core.paginate("a".repeat(90), 44, 1)[0].length, 80);
});
t("素材はファイル名だけで書くと、シートと同じ名前のフォルダから読む", () => {
  const g = mini({
    config: [["key", "value"], ["title", "mini"], ["max_turn", 3], ["title_media", "t.mp4"], ["bgm_url", "https://example.com/a.mp3"]],
    characters: [["id", "name", "image_url", "stand_url"], ["a", "A", "face.png", "media/old.png"]],
    commands: [["id", "name", "effects", "media_url", "scenes"], ["train", "訓練", "power:+1", "run_{phase}.mp4", "s"]],
    scenes: [["scene_id", "text", "media_url", "portrait", "bg_url"], ["s", "話", "line/01.mp4", "C:\\a\\b.png", "backgrounds/classroom #1.png"]]
  });
  assert.strictEqual(g.config.title_media, "media/config/t.mp4");
  assert.strictEqual(g.config.bgm_url, "https://example.com/a.mp3");
  assert.strictEqual(g.charMap.a.image_url, "media/characters/face.png");
  assert.strictEqual(g.charMap.a.stand_url, "media/old.png");
  assert.strictEqual(g.commandMap.train.media_url, "media/commands/run_{phase}.mp4");
  assert.strictEqual(g.sceneMap.s[0].media_url, "media/scenes/line/01.mp4");
  assert.strictEqual(g.sceneMap.s[0].bg_url, "media/scenes/backgrounds/classroom %231.png");
  assert.ok(g.issues.some(i => i.level === "warn" && i.sheet === "scenes" && /ファイル名だけ/.test(i.msg)));
});
t("同梱の2つのデータは、素材がシート別のフォルダを指す", () => {
  const heart = Loader.normalize(Loader.workbookToRaw(XLSX.read(fs.readFileSync(path.join(ROOT, "data/campus-heart.xlsx"))), XLSX));
  for (const g of [sample, heart]) {
    assert.ok(g.characters.filter(c => c.image_url).every(c => c.image_url.startsWith("media/characters/")));
    assert.ok(g.commands.filter(c => c.media_url).every(c => c.media_url.startsWith("media/commands/")));
    assert.ok(g.events.filter(e => e.media_url).every(e => e.media_url.startsWith("media/events/")));
    assert.ok(g.config.default_media.startsWith("media/config/"));
  }
  assert.ok(fs.existsSync(path.join(ROOT, heart.charMap.misaki.image_url)) || !fs.existsSync(path.join(ROOT, "media/characters")));
});
t("ファイル名の # ? % は URL の記号にしない。{turn} は残り、max_turn には上限がある", () => {
  const g = mini({ commands: [["id", "name", "effects", "media_url"], ["train", "訓練", "power:+1", "場面#1?100%_{turn}.mp4"]] });
  assert.strictEqual(g.commandMap.train.media_url, "media/commands/場面%231%3F100%25_{turn}.mp4");
  const big = mini({ config: [["key", "value"], ["title", "mini"], ["max_turn", 9007199254740992]] });
  assert.strictEqual(big.ok, false);
  assert.strictEqual(big.config.max_turn, 10000);
});
t("イベントの素材は、起きた時点のファイル名がキューに入る", () => {
  const g = mini({ events: [["id", "condition", "media_url"], ["a", "turn==1", "clip_{turn}.mp4"]] });
  const st = Core.newState(g);
  const q = Core.runCommand(g, st, "train").queue;
  st.turn = 2;
  assert.strictEqual(q[0].media, "media/events/clip_1.mp4");
  assert.deepStrictEqual(st.unlocked, ["media/events/clip_1.mp4"]);
});
t("素材一覧の時期は、最終ターンまでに来るものだけ", () => {
  const g = mini({ config: [["key", "value"], ["title", "mini"], ["max_turn", 2], ["phase_turns", "2"]] });
  assert.deepStrictEqual(Core.phasesInPlay(g), [1]);
  g.config.max_turn = 3;
  assert.deepStrictEqual(Core.phasesInPlay(g), [1, 2]);
});
t("素材の種類は、URL のパスの拡張子で決める", () => {
  require("../js/media.js");
  const { kindOf } = globalThis.SimMedia;
  assert.strictEqual(kindOf("https://example.com/cover.png?preview=clip.mp4"), "image");
  assert.strictEqual(kindOf("https://example.com/a.mp4?x=b.png#t=1"), "video");
  assert.strictEqual(kindOf("https://example.com/get?file=a.mp4"), "video");
  assert.strictEqual(kindOf("media/config/bgm.mp3"), "audio");
});
t("素材チェックは実際の使い方の種類で調べ、同じ URL でも種類が違えば両方調べる", () => {
  const { checkTargets } = globalThis.SimMedia;
  const g = {
    config: { title_media: "a.mp4", default_media: "", bgm_url: "https://example.com/theme" },
    characters: [{ name: "甲", image_url: "p.png", stand_url: "a.mp4" }],
    scenes: { s: [{ portrait: "p.png", bg_url: "room.png" }] }
  };
  const list = checkTargets(g, [
    { url: "voice.mp3", kind: "SCENE", label: "s" },
    { url: "voice.mp3", kind: "ACTION", label: "c" },
    { url: "a.mp4", kind: "EVENT", label: "e" }
  ]);
  assert.deepStrictEqual(list.map(m => m.type + " " + m.url), [
    "video a.mp4", "audio https://example.com/theme", "image room.png", "image p.png", "image a.mp4", "audio voice.mp3", "unplayable voice.mp3"]);
});
t("full_video の点検は、画面の表示と同じ判定で動画だけを通す", () => {
  const check = url => mini({ events: [["id", "condition", "media_url", "full_video"], ["e", "turn==2", url, 1]] })
    .issues.some(i => i.level === "error" && /full_video/.test(i.msg));
  assert.strictEqual(check("a.mp4"), false);
  assert.strictEqual(check("https://example.com/get?file=a.mp4"), false);
  assert.strictEqual(check("https://example.com/theme.mp3?preview=a.mp4"), true);
  assert.strictEqual(check("https://example.com/cover.png?preview=a.mp4"), true);
});
t("コマンド欄と担当の見出しは config で変えられ、空欄なら turn_unit に合わせる", () => {
  const cfg = extra => mini({ config: [["key", "value"], ["title", "mini"], ["max_turn", 3]].concat(extra) }).config;
  assert.deepStrictEqual([cfg([]).command_title, cfg([]).slot_label], ["今週はどうする？", "今週の担当"]);
  assert.strictEqual(cfg([["turn_unit", "日"]]).command_title, "今日はどうする？");
  const own = cfg([["command_title", "行動を選ぶ"], ["slot_label", "指導枠"]]);
  assert.deepStrictEqual([own.command_title, own.slot_label], ["行動を選ぶ", "指導枠"]);
});
t("turn に小数を足したり代入したりするデータは、行番号つきで止める", () => {
  const bad = eff => mini({ commands: [["id", "name", "effects"], ["train", "訓練", eff]] }).issues.some(i => i.level === "error" && i.row && /整数/.test(i.msg));
  assert.strictEqual(bad("turn:+0.5"), true);
  assert.strictEqual(bad("turn:=2.5"), true);
  assert.strictEqual(bad("turn:+1"), false);
  assert.strictEqual(bad("turn:*1.5"), false);
});
t("長いセリフは欠けずにページ分割される", () => {
  const text = "あいうえお。".repeat(65);
  const pages = Core.paginate(text, 42, 3);
  assert.ok(pages.length >= 3);
  assert.strictEqual(pages.join("").replace(/\n/g, ""), text);
  assert.ok(pages.every(p => p.split("\n").length <= 3 && p.split("\n").every(l => l.length <= 42)));
});

/* ---------- 主人公のポイント（player_points シート） ---------- */
// シナリオごとに名前と数を変えられる（例: 信頼ポイント・経験値）。効果式で増やし、条件式でイベントを起こす
function withPlayerPoints(rows, edit) {
  const raw = JSON.parse(JSON.stringify(sandbox.window.SIM_SAMPLE.sheets));
  raw.player_points = [["id", "name", "short", "color", "min", "max", "initial", "description"], ["# ID"]].concat(rows);
  if (edit) edit(raw);
  return Loader.normalize(raw);
}
t("主人公のポイントは player_points シートの名前で読まれ、育成パラメータには入らない", () => {
  const g = withPlayerPoints([["trust", "信頼ポイント", "信", "#3a8", 0, 100, 2, "生徒からの信頼"], ["exp", "経験値", "経", "", 0, 9999, 0, ""]]);
  assert.strictEqual(g.issues.filter(i => i.level === "error").length, 0, JSON.stringify(g.issues));
  const pts = g.stats.filter(s => s.player);
  assert.deepStrictEqual(pts.map(s => [s.id, s.name, s.growth]), [["trust", "信頼ポイント", false], ["exp", "経験値", false]]);
  const st = Core.newState(g);
  assert.strictEqual(st.stats.trust, 2);
  st.stats.trust = 100; // 育成パラメータの最大値（top）には数えない
  assert.notStrictEqual(Core.topStat(g, st).id, "trust");
  // ポイントが無いシナリオでも動く（シートが無くても可）
  assert.strictEqual(sample.stats.filter(s => s.player).length, 0);
});
t("主人公のポイントが一定以上たまるとイベントが起きる（once=1 で1回だけ）", () => {
  const g = withPlayerPoints([["trust", "信頼ポイント", "信", "", 0, 100, 0, ""]], raw => {
    const h = raw.commands[0], ei = h.indexOf("effects");
    raw.commands.slice(2).forEach(r => { if (r[0]) r[ei] = String(r[ei] || "") + (r[ei] ? ", " : "") + "trust:+5"; });
    const eh = raw.events[0], row = eh.map(() => "");
    const set = (k, v) => { row[eh.indexOf(k)] = v; };
    set("id", "trust_up"); set("timing", "after"); set("condition", "trust>=10"); set("once", 1); set("priority", 999); set("title", "信頼が深まった"); set("text", "…");
    raw.events.push(row);
  });
  assert.strictEqual(g.issues.filter(i => i.level === "error").length, 0, JSON.stringify(g.issues.filter(i => i.level === "error")));
  const st = Core.newState(g);
  const fired = [];
  for (let turn = 1; turn <= 4; turn++) {
    const cmd = g.commands.find(c => Core.commandState(g, st, c).enabled);
    const r = Core.runCommand(g, st, cmd.id);
    if (r.queue.some(q => q.type === "event" && q.id === "trust_up")) fired.push(st.stats.trust);
    Core.endTurn(g, st, r.endId);
  }
  assert.deepStrictEqual(fired, [10]); // 2回目の行動で 10 に達した時だけ
});
t("主人公のポイントの id が stats と重なると player_points の行でエラー", () => {
  const g = withPlayerPoints([["design", "かぶり", "", "", 0, 10, 0, ""]]);
  const e = g.issues.find(i => i.level === "error" && /重複/.test(i.msg));
  assert.ok(e && e.sheet === "player_points" && e.row === 3, JSON.stringify(g.issues));
});
t("お金の仕組みは無い：money の効果・cost 列・古い設定は点検で知らせる", () => {
  const g = withPlayerPoints([], raw => {
    const h = raw.commands[0];
    raw.commands[0] = h.concat(["cost"]);
    raw.commands[2][h.indexOf("effects")] += ", money:+100";
    raw.commands[3] = raw.commands[3].slice(0, h.length).concat([120]);
    raw.config.push(["money_label", "活動費", ""]);
  });
  const msgs = g.issues.map(i => `${i.level}:${i.sheet}:${i.row}:${i.msg}`);
  assert.ok(msgs.some(m => /^error:commands:3:お金（money）/.test(m)), msgs.join("\n"));
  assert.ok(msgs.some(m => /^error:commands:4:cost 列は使えません/.test(m)), msgs.join("\n"));
  assert.ok(msgs.some(m => /^warn:config:0:money_label は使われていません/.test(m)), msgs.join("\n"));
  assert.ok(!("money" in Core.newState(sample)));
});
t("主人公のポイントの数値の書き間違い・初期値の範囲外を行番号つきで止める", () => {
  const g = withPlayerPoints([["a", "A", "", "", 0, 100, 200, ""], ["b", "B", "", "", "x", 10, 0, ""], ["c", "C", "", "", 5, 1, 3, ""]]);
  const msgs = g.issues.filter(i => i.level === "error").map(i => `${i.sheet}:${i.row}:${i.msg}`);
  assert.ok(msgs.includes("player_points:3:初期値 200 が上限 100 を超えています"), msgs.join("\n"));
  assert.ok(msgs.includes("player_points:4:min の「x」を数値として読めません（十進の数で入力してください）"), msgs.join("\n"));
  assert.ok(msgs.includes("player_points:5:最小 5 が最大 1 を超えています"), msgs.join("\n"));
});
t("廃止した cost 列は値が空でも知らせ、十進以外の数・大きすぎる枠数は点検で止まる", () => {
  const g1 = withPlayerPoints([], raw => { raw.commands[0] = raw.commands[0].concat(["cost"]); });
  assert.ok(g1.issues.some(i => i.level === "warn" && i.sheet === "commands" && /廃止された cost 列/.test(i.msg)));
  const g2 = withPlayerPoints([["trust", "信頼", "", "", 0, 100, "0x10", ""]]);
  assert.ok(g2.issues.some(i => i.level === "error" && i.sheet === "player_points" && i.row === 3 && /initial の「0x10」/.test(i.msg)), JSON.stringify(g2.issues));
  const g3 = withPlayerPoints([], raw => { raw.config.push(["turns_per_week", 4294967296, ""]); });
  assert.ok(g3.issues.some(i => i.level === "error" && /turns_per_week/.test(i.msg)));
  const g4 = withPlayerPoints([], raw => { raw.config.push(["turns_per_week", "2+1", ""]); });
  assert.ok(g4.issues.some(i => i.level === "error" && /turns_per_week に1〜\d+の整数を入力してください（入力値: 2\+1）/.test(i.msg)), JSON.stringify(g4.issues));
});
t("条件式のキーワードは id に使えず、主人公のポイントの倍率は小数を保つ", () => {
  const g = withPlayerPoints([["true", "T", "", "", 0, 100, 0, ""], ["and", "A", "", "", 0, 100, 0, ""]]);
  const bad = g.issues.filter(i => i.level === "error" && /予約語/.test(i.msg)).map(i => `${i.sheet}:${i.row}`);
  assert.deepStrictEqual(bad, ["player_points:3", "player_points:4"]);
  const ok = withPlayerPoints([["trust", "信頼", "", "", 0, 100, 2.5, ""]]);
  const st = Core.newState(ok);
  Core.applyEffects(ok, st, Core.parseEffects("trust:*1"));
  assert.strictEqual(st.stats.trust, 2.5);
  Core.applyEffects(ok, st, Core.parseEffects("trust:*3"));
  assert.strictEqual(st.stats.trust, 7.5);
  // 0.7×3 は計算誤差なく 2.1 になり、trust>=2.1 が成立する
  const g7 = withPlayerPoints([["trust", "信頼", "", "", 0, 100, 0.7, ""]]);
  const s7 = Core.newState(g7);
  Core.applyEffects(g7, s7, Core.parseEffects("trust:*3"));
  assert.strictEqual(s7.stats.trust, 2.1);
  assert.ok(Core.test(g7, s7, "trust>=2.1"));
});
t("id の形式・end/goto の予約語・主人公への好感度効果・暦の数値を点検する", () => {
  const g = withPlayerPoints([["trust-rate", "X", "", "", 0, 10, 0, ""], ["goto", "Y", "", "", 0, 10, 0, ""]], raw => {
    const h = raw.commands[0];
    raw.commands[2][h.indexOf("effects")] += ", aff.teacher:+5";
    raw.config.push(["turns_per_month", "4+4", ""]);
  });
  const msgs = g.issues.filter(i => i.level === "error").map(i => `${i.sheet}:${i.row}:${i.msg}`);
  assert.ok(msgs.some(m => /^player_points:3:id「trust-rate」は使えません/.test(m)), msgs.join("\n"));
  assert.ok(msgs.some(m => /^player_points:4:id「goto」は条件式・効果式で使う予約語/.test(m)), msgs.join("\n"));
  assert.ok(msgs.some(m => /^commands:3:効果の「aff\.teacher」は主人公の好感度です/.test(m)), msgs.join("\n"));
  assert.ok(msgs.some(m => /turns_per_month に1以上の整数を入力してください（入力値: 4\+4）/.test(m)), msgs.join("\n"));
  // config.player だけで主人公を決めても（is_player が空欄でも）好感度の対象にならない
  const g2 = withPlayerPoints([], raw => { const h = raw.characters[0], ip = h.indexOf("is_player"); raw.characters.slice(2).forEach(r => { if (ip >= 0) r[ip] = ""; }); });
  assert.strictEqual(g2.charMap.teacher.has_affection, false);
  const g3 = withPlayerPoints([], raw => { raw.config = raw.config.map(r => (r[0] === "max_turn" ? ["max_turn", "abc", ""] : r)); });
  assert.ok(!g3.issues.some(i => /NaN/.test(i.msg)), JSON.stringify(g3.issues.map(i => i.msg)));
});
t("小数の条件式・増加量は誤差を出さず、主人公の好感度の参照と id「undefined」も扱える", () => {
  const g = withPlayerPoints([["trust", "信頼", "", "", 0, 100, 0.1, ""]]);
  const st = Core.newState(g);
  const r = Core.applyEffects(g, st, Core.parseEffects("trust:+0.2"));
  assert.strictEqual(st.stats.trust, 0.3);
  assert.strictEqual(r.deltas.trust, 0.2);
  assert.ok(Core.test(g, st, "trust-0.2>=0.1"));
  const g2 = withPlayerPoints([], raw => { const h = raw.events[0]; raw.events[2][h.indexOf("condition")] = "aff.teacher>=20"; });
  assert.ok(g2.issues.some(i => i.level === "error" && i.sheet === "events" && /主人公の好感度を参照しています/.test(i.msg)), JSON.stringify(g2.issues));
  const g3 = withPlayerPoints([], raw => { raw.stats.push(["undefined", "U", "", "", 0, 10, 0, 0, ""]); });
  assert.ok(g3.statMap["undefined"], "文字列 undefined の id も読み込まれる");
  const g4 = withPlayerPoints([], raw => { raw.config.push(["turns_per_month", "4+4", ""], ["start_month", 4, ""]); });
  assert.ok(!g4.issues.some(i => /割り切れる/.test(i.msg)), "読めない値で割り切れの点検をしない");
});
t("割って掛け戻す条件式・好感度の対象外の人物・数値 0 のイベント id・結末の到達ターン", () => {
  // 途中の計算を丸めないので (trust/3)*3>=trust が成立する
  const g = withPlayerPoints([["trust", "信頼", "", "", 0, 100, 1, ""]]);
  const st = Core.newState(g);
  assert.ok(Core.test(g, st, "(trust/3)*3>=trust"));
  assert.ok(Core.test(g, st, "trust-0.2>=0.8"));
  // has_affection=0 の人物（主人公以外）の好感度は、条件式でも効果式でもエラー
  const g2 = withPlayerPoints([], raw => {
    const h = raw.characters[0];
    raw.characters.find(r => r[0] === "kazuki")[h.indexOf("has_affection")] = 0;
    raw.commands[2][raw.commands[0].indexOf("effects")] += ", aff.kazuki:+5";
    raw.events[2][raw.events[0].indexOf("condition")] = "aff.kazuki>=5";
  });
  const msgs = g2.issues.filter(i => i.level === "error").map(i => `${i.sheet}:${i.row}:${i.msg}`);
  assert.ok(msgs.some(m => /^commands:3:効果の「aff\.kazuki」の人物は好感度の対象外です/.test(m)), msgs.join("\n"));
  assert.ok(msgs.some(m => /^events:3:「aff\.kazuki」の人物は好感度の対象外です/.test(m)), msgs.join("\n"));
  // 数値セルの 0 をイベントの id と選択肢の event_id に使っても、選択肢がひもづく
  const g3 = withPlayerPoints([], raw => {
    const eh = raw.events[0], row = eh.map(() => "");
    row[eh.indexOf("id")] = 0; row[eh.indexOf("condition")] = "turn>=99"; row[eh.indexOf("title")] = "ゼロ";
    raw.events.push(row);
    raw.choices.push([0, "えらぶ", "", "", "", ""]);
  });
  assert.strictEqual(g3.eventMap["0"].choices.length, 1);
  assert.ok(!g3.issues.some(i => i.sheet === "choices"), JSON.stringify(g3.issues.filter(i => i.sheet === "choices")));
  // 結末を決めた時のターンを返す（この後の会話でターンが動いても、画面はこの値で記録する）
  const s4 = Core.newState(sample);
  s4.turn = sample.config.max_turn;
  const res = Core.endTurn(sample, s4);
  assert.ok(res.over);
  assert.strictEqual(res.turn, sample.config.max_turn);
});
t("打ち消し合った誤差のゼロでの割り算と、数値 0 の主人公・会話の ID", () => {
  const st = Core.newState(sample);
  // 分母 0.1+0.2-0.3 は誤差で微小な正数になるが、ゼロでの割り算として 0 を返す
  assert.strictEqual(Core.evalAst(Core.compile("1/(0.1+0.2-0.3)"), () => 0), 0);
  assert.ok(Core.test(sample, st, "1/(0.1+0.2-0.3)==0"));
  // config.player・scenes の scene_id と speaker に数値の 0 を使っても、ID として扱う
  const g = withPlayerPoints([], raw => {
    const h = raw.characters[0];
    const p = raw.characters.find(r => r[0] === "teacher");
    p[h.indexOf("id")] = 0; p[h.indexOf("is_player")] = "";
    raw.config = raw.config.filter(r => r[0] !== "player").concat([["player", 0, ""]]);
    const sh = raw.scenes[0], row = sh.map(() => "");
    row[sh.indexOf("scene_id")] = 0; row[sh.indexOf("speaker")] = 0; row[sh.indexOf("text")] = "ゼロの台詞";
    raw.scenes.push(row);
  });
  assert.strictEqual(g.config.player, "0");
  assert.strictEqual(g.charMap["0"].is_player, true);
  assert.strictEqual(g.charMap["0"].has_affection, false);
  assert.ok(g.sceneMap["0"], "scene_id 0 の会話がある");
  assert.strictEqual(g.sceneMap["0"][0].speaker, "0");
});
t("end: と同じ欄・続く会話の turn:+1 で到達ターンがずれず、小さな分母では割り算する", () => {
  const ending = sample.endings[0].id;
  ["end:" + ending + ", turn:+1", "turn:+1, end:" + ending].forEach(src => {
    const st = Core.newState(sample);
    st.turn = 2;
    const r = Core.applyEffects(sample, st, Core.parseEffects(src));
    const expected = st.turn - (src.startsWith("end:") ? 1 : 0); // end: を処理した時のターン
    Core.applyEffects(sample, st, Core.parseEffects("turn:+1")); // 続く会話でターンが進んでも
    const res = Core.endTurn(sample, st, r.signals.end);
    assert.ok(res.over, src);
    assert.strictEqual(res.turn, expected, src);
    assert.strictEqual(st.turn, expected, src);
    assert.ok(!("endAt" in st), "到達ターンの一時記録はセーブに残さない");
  });
  // end: が無い最終ターンの結末は、今のターン
  const s2 = Core.newState(sample);
  s2.turn = sample.config.max_turn;
  assert.strictEqual(Core.endTurn(sample, s2).turn, sample.config.max_turn);
  // 入力された小さな分母では割り算する（打ち消し誤差のゼロは 0）
  assert.strictEqual(Core.evalAst(Core.compile("1/0.0000000001"), () => 0), 10000000000);
  assert.strictEqual(Core.evalAst(Core.compile("1/(0.1+0.2-0.3)"), () => 0), 0);
});
t("本体の end: を優先する時の到達ターン・開始イベントの結末はキューの後・桁が変わった打ち消し誤差", () => {
  // 誤差の幅を持ち回るので、100万倍した打ち消し誤差もゼロでの割り算になる
  const ev0 = src => Core.evalAst(Core.compile(src), () => 0);
  assert.strictEqual(ev0("1/((0.1+0.2-0.3)*1000000)"), 0);
  assert.ok(Core.test(sample, Core.newState(sample), "1/((0.1+0.2-0.3)*1000000)==0"));
  assert.strictEqual(ev0("1/0.0000000001"), 10000000000);
  assert.strictEqual(ev0("1/(0.0000000001*3)"), 3333333333.3333335);
  assert.strictEqual(ev0("(1/3)*3"), 1);
  assert.strictEqual(ev0("-(2-3)/0.5"), 2);
  // 本体 end:a のイベントで、選択肢が turn:+1, end:b でも、結末 a と本体の時点のターン
  const [ea, eb] = [sample.endings[0].id, sample.endings[1].id];
  const g = withPlayerPoints([], raw => {
    const eh = raw.events[0], row = eh.map(() => "");
    row[eh.indexOf("id")] = "bodyend"; row[eh.indexOf("condition")] = "turn==2"; row[eh.indexOf("effects")] = "end:" + ea; row[eh.indexOf("title")] = "B";
    raw.events.push(row);
    raw.choices.push(["bodyend", "えらぶ", "", "turn:+1, end:" + eb, "", ""]);
  });
  const st = Core.newState(g);
  st.turn = 2;
  Core.applyEffects(g, st, g.eventMap.bodyend.effects);
  const cr = Core.choose(g, st, "bodyend", 0);
  assert.strictEqual(cr.endId, ea);
  const res = Core.endTurn(g, st, cr.endId);
  assert.strictEqual(res.ending.id, ea);
  assert.strictEqual(res.turn, 2);
  // 2ターン目以降の開始イベントの end: は、キューを見せる前には確定しない
  const g2 = withPlayerPoints([], raw => {
    const eh = raw.events[0], row = eh.map(() => "");
    row[eh.indexOf("id")] = "startend"; row[eh.indexOf("timing")] = "turn_start"; row[eh.indexOf("condition")] = "turn==2";
    row[eh.indexOf("effects")] = "end:" + ea + ", turn:+1"; row[eh.indexOf("title")] = "S";
    raw.events.push(row);
  });
  const s2 = Core.newState(g2);
  const r2 = Core.endTurn(g2, s2);
  assert.strictEqual(r2.over, false);
  assert.strictEqual(r2.endId, ea);
  assert.ok(r2.queue.some(q => q.id === "startend"));
  assert.strictEqual(s2.turn, 3, "キューを見せる間は効果のとおり3ターン目");
  const fin = Core.endTurn(g2, s2, r2.endId);
  assert.ok(fin.over);
  assert.strictEqual(fin.turn, 2, "到達ターンは end: を処理した2ターン目");
});
t("条件式の各項は一度だけ評価し、開始イベントの選択肢の効果は通しテストでも反映される", () => {
  // rand を含む四則演算でも、値の取得は1回（二度引くと条件が変わる）
  let calls = 0;
  const count = () => { calls++; return 0; };
  Core.evalAst(Core.compile("rand+1>50"), count);
  assert.strictEqual(calls, 1);
  // 比較と加算を入れ子にしても、評価回数は項の数のまま（指数的に増えない）
  let src = "x";
  for (let i = 0; i < 20; i++) src = `(${src}>0)+1`;
  calls = 0;
  Core.evalAst(Core.compile(src + ">0"), count);
  assert.strictEqual(calls, 1);
  // 2ターン目の開始イベントの選択肢で flag.ready が立ち、それが2ターン目のコマンドに必要
  const g = mini({
    config: [["key", "value"], ["title", "mini"], ["max_turn", 4]],
    commands: [["id", "name", "effects", "unlock"], ["train", "訓練", "power:+1", "turn==1 or flag.ready>=1"]],
    events: [["id", "timing", "condition", "once"], ["ready", "turn_start", "turn==2", 1]],
    choices: [["event_id", "label", "effects"], ["ready", "はい", "flag.ready:1"]]
  });
  const { ending, st } = playthrough(g, () => null, first);
  assert.strictEqual(ending.id, "normal");
  assert.strictEqual(st.flags.ready, 1);
  // 開始イベント本体が結末を決め、選択肢がターンとポイントを変える
  const g2 = mini({
    config: [["key", "value"], ["title", "mini"], ["max_turn", 4]],
    events: [["id", "timing", "condition", "effects"], ["boom", "turn_start", "turn==2", "end:early"]],
    choices: [["event_id", "label", "effects"], ["boom", "はい", "turn:+1, power:+5"]],
    endings: [["id", "condition", "title", "forced_only"], ["normal", "", "おわり", 0], ["early", "", "早退", 1]]
  });
  const r2 = playthrough(g2, () => null, first);
  assert.strictEqual(r2.ending.id, "early");
  assert.strictEqual(r2.st.turn, 2);
  assert.strictEqual(r2.st.stats.power, 6); // 1ターン目の訓練 +1 と選択肢の +5
});
t("通しテストも導入会話と結末会話の効果を反映し、到達ターンに戻す", () => {
  const g = mini({
    config: [["key", "value"], ["title", "mini"], ["max_turn", 3], ["intro_scene", "intro"]],
    commands: [["id", "name", "effects", "unlock"], ["train", "訓練", "power:+1", "flag.ready>=1"]],
    scenes: [["scene_id", "speaker", "text", "effects"], ["intro", "", "はじまり", "flag.ready:1"], ["outro", "", "おわり", "power:+10, turn:+1"]],
    endings: [["id", "condition", "title", "scene"], ["normal", "", "おわり", "outro"]]
  });
  assert.strictEqual(g.issues.filter(i => i.level === "error").length, 0, JSON.stringify(g.issues));
  const { ending, st } = playthrough(g, () => null, first);
  assert.strictEqual(ending.id, "normal");
  assert.strictEqual(st.stats.power, 13); // 3回の訓練 +3 と結末会話の +10
  assert.strictEqual(st.turn, 3, "結末会話の turn:+1 は到達ターンに戻す");
});
t("好感度の初期値が 0〜上限の外なら、characters の行でエラー", () => {
  const g = withPlayerPoints([], raw => {
    const h = raw.characters[0];
    const ren = raw.characters.find(r => r[0] === "ren");
    ren[h.indexOf("initial_affection")] = 120; ren[h.indexOf("max_affection")] = 100;
    raw.characters.find(r => r[0] === "yui")[h.indexOf("initial_affection")] = -5;
  });
  const msgs = g.issues.filter(i => i.level === "error" && i.sheet === "characters").map(i => i.msg);
  assert.ok(msgs.some(m => /初期好感度 120 が上限 100 を超えています/.test(m)), msgs.join(" / "));
  assert.ok(msgs.some(m => /初期好感度 -5 が 0 を下回っています/.test(m)), msgs.join(" / "));
  // 入力があるセルは、セル全体を数として読む（10+5 を 10 と読まない）。空欄は既定値
  const g2 = withPlayerPoints([], raw => {
    const h = raw.characters[0];
    raw.characters.find(r => r[0] === "ren")[h.indexOf("initial_affection")] = "10+5";
    raw.characters.find(r => r[0] === "yui")[h.indexOf("max_affection")] = "";
  });
  const m2 = g2.issues.filter(i => i.level === "error" && i.sheet === "characters").map(i => i.msg);
  assert.ok(m2.some(m => /initial_affection の「10\+5」を数値として読めません/.test(m)), m2.join(" / "));
  assert.strictEqual(g2.charMap.yui.max_affection, 100);
});
t("開始イベントの効果で最終ターンを越えたら、最終ターンの番号で通常の結末になる", () => {
  const g = mini({
    commands: [["id", "name", "effects", "visible"], ["train", "訓練", "power:+1", "turn<=3"]],
    events: [["id", "timing", "condition", "effects"], ["jump", "turn_start", "turn==3", "turn:+1"]]
  });
  assert.strictEqual(g.issues.filter(i => i.level === "error").length, 0, JSON.stringify(g.issues));
  const { ending, st } = playthrough(g, () => null, first);
  assert.strictEqual(ending.id, "normal");
  assert.strictEqual(st.turn, 3);
  assert.strictEqual(st.stats.power, 2); // 1・2ターン目の訓練だけ（3ターン目は開始イベントで最終ターンを越えた）
  // 越えていなければ何もしない
  const s2 = Core.newState(g);
  assert.strictEqual(Core.settleTurn(g, s2), null);
  // 第1ターンの開始イベントで最終ターンを越えるデータも、開始点検を通り、3ターン目として結末を選ぶ
  const g3 = mini({
    commands: [["id", "name", "effects", "visible"], ["train", "訓練", "power:+1", "turn<=3"]],
    events: [["id", "timing", "condition", "effects"], ["jump", "turn_start", "turn==1", "turn:+3"]],
    endings: [["id", "condition", "title"], ["at3", "turn==3", "3ターン目"], ["normal", "", "おわり"]]
  });
  assert.strictEqual(g3.issues.filter(i => i.level === "error").length, 0, JSON.stringify(g3.issues));
  const r3 = playthrough(g3, () => null, first);
  assert.strictEqual(r3.ending.id, "at3");
  assert.strictEqual(r3.st.turn, 3);
});
t("未設定のフラグは、継承した名前（constructor など）でも 0 として扱う", () => {
  const st = Core.newState(sample);
  assert.strictEqual(Core.test(sample, st, "flag.constructor"), false);
  assert.strictEqual(Core.test(sample, st, "flag.toString==0"), true);
  Core.applyEffects(sample, st, Core.parseEffects("flag.constructor:1"));
  assert.strictEqual(st.flags.constructor, 1);
  assert.ok(Core.test(sample, st, "flag.constructor==1"));
  // ロード後（JSON を通した状態）でも同じ
  const loaded = JSON.parse(JSON.stringify(Core.newState(sample)));
  assert.strictEqual(Core.test(sample, loaded, "flag.hasOwnProperty"), false);
});

t("__proto__・goto・文章の差し込み名と衝突する id を点検する", () => {
  const g = withPlayerPoints([["top_value", "X", "", "", 0, 10, 0, ""]], raw => {
    const h = raw.commands[0], ef = h.indexOf("effects");
    raw.commands[2][ef] += ", flag.__proto__:=1, goto:next";
    const ch = raw.characters[0];
    raw.characters[2][ch.indexOf("id")] = "turn";
  });
  const msgs = g.issues.filter(i => i.level === "error").map(i => `${i.sheet}:${i.row}:${i.msg}`);
  assert.ok(msgs.some(m => /^player_points:3:id「top_value」は条件式・効果式で使う予約語/.test(m)), msgs.join("\n"));
  assert.ok(msgs.some(m => /^commands:3:効果の「flag\.__proto__」の「__proto__」は名前に使えません/.test(m)), msgs.join("\n"));
  assert.ok(msgs.some(m => /^commands:3:この行の effects では goto を使えません/.test(m)), msgs.join("\n"));
  assert.ok(msgs.some(m => /^characters:3:id「turn」は文章の差し込み \{turn\} に使われています/.test(m)), msgs.join("\n"));
  // 差し込みも自分のキーだけを読む
  const st = Core.newState(sample);
  assert.strictEqual(Core.fillText(sample, st, "{constructor}"), "{constructor}");
});

t("差し込みを横取りする人物 id・受け皿の結末の重複を点検し、プロフィールの constructor 列を表示する", () => {
  const g = withPlayerPoints([], raw => {
    const ch = raw.characters[0];
    raw.characters[2][ch.indexOf("id")] = "aff.ren";
    // condition 列の列名を誤記すると、全行の条件が空欄になる
    raw.endings[0] = raw.endings[0].map(h => (h === "condition" ? "conditon" : h));
  });
  const msgs = g.issues.filter(i => i.level === "error").map(i => `${i.sheet}:${i.row}:${i.msg}`);
  assert.ok(msgs.some(m => /^characters:3:id「aff\.ren」は使えません/.test(m)), msgs.join("\n"));
  assert.ok(msgs.some(m => /^endings:\d+:condition が空欄の通常終了用エンディングが複数あります/.test(m)), msgs.join("\n"));
  const g2 = withPlayerPoints([], raw => {
    const ch = raw.characters[0];
    raw.characters[0] = ch.concat(["constructor"]);
    raw.characters.slice(1).forEach((r, i) => { r.push(i === 0 ? "# 担当" : "設計担当"); });
  });
  const c = g2.characters.find(x => !x.is_player);
  assert.strictEqual(Core.fillText(g2, Core.newState(g2), `{${c.id}.constructor}`), "設計担当");
});

t("aff という人物がいても {aff.人物ID} は好感度。condition 見出し・ポイントの小数桁・説明行なしのラベルを点検する", () => {
  // 説明行が無くても、constructor 列の見出しに継承した関数を出さない
  const g0 = withPlayerPoints([], raw => {
    raw.characters[0] = raw.characters[0].concat(["constructor"]);
    raw.characters.splice(1, 1); // 説明行（# の行）を消す
    raw.characters.slice(1).forEach(r => r.push("設計担当"));
  });
  const pc = g0.characters.find(x => x.profile.some(p => p.key === "constructor"));
  assert.strictEqual(pc.profile.find(p => p.key === "constructor").label, "constructor");
  // {aff.X} は、aff という id の人物がいても X の好感度
  const g1 = withPlayerPoints([]);
  const target = g1.characters.find(x => x.has_affection);
  g1.charMap.aff = { id: "aff", name: "アフ", profile: [] };
  const st = Core.newState(g1); st.aff[target.id] = 60;
  assert.strictEqual(Core.fillText(g1, st, `{aff.${target.id}}`), "60");
  // 見出しの誤記・小数7桁
  const g = withPlayerPoints([["trust", "信頼", "", "", 0, 10, 0.0000001, ""]], raw => {
    raw.endings[0] = raw.endings[0].map(h => (h === "condition" ? "conditon" : h));
    raw.commands[2][raw.commands[0].indexOf("effects")] += ", trust:+0.0000001";
  });
  const msgs = g.issues.filter(i => i.level === "error").map(i => `${i.sheet}:${i.row}:${i.msg}`);
  assert.ok(msgs.some(m => /^endings:1:condition 列が見つかりません/.test(m)), msgs.join("\n"));
  assert.ok(msgs.some(m => /^player_points:3:initial の 1e-7 は保持できません/.test(m)), msgs.join("\n"));
  assert.ok(msgs.some(m => /^commands:3:「trust」の加算値 1e-7 は保持できません/.test(m)), msgs.join("\n"));
});

t("events の condition 見出しと、重複した列名を点検する", () => {
  const g = withPlayerPoints([], raw => {
    raw.events[0] = raw.events[0].map(h => (h === "condition" ? "conditon" : h));
    raw.commands[0] = raw.commands[0].concat(["effects"]);
  });
  const msgs = g.issues.filter(i => i.level === "error").map(i => `${i.sheet}:${i.row}:${i.msg}`);
  assert.ok(msgs.some(m => /^events:1:condition 列が見つかりません/.test(m)), msgs.join("\n"));
  assert.ok(msgs.some(m => /^commands:1:effects 列が重複しています/.test(m)), msgs.join("\n"));
});

t("config・commands・choices の必須の列名と、別名のシートの重複を点検する", () => {
  const g = withPlayerPoints([], raw => {
    raw.config[0] = raw.config[0].map(h => (h === "value" ? "vlaue" : h));
    raw.commands[0] = raw.commands[0].map(h => (h === "effects" ? "effets" : h));
    raw.choices[0] = raw.choices[0].map(h => (h === "event_id" ? "eventid" : h));
    raw["イベント"] = JSON.parse(JSON.stringify(raw.events));
  });
  const msgs = g.issues.filter(i => i.level === "error").map(i => `${i.sheet}:${i.row}:${i.msg}`);
  assert.ok(msgs.some(m => /^config:1:value 列が見つかりません。設定値を書く列は/.test(m)), msgs.join("\n"));
  assert.ok(msgs.some(m => /^commands:1:effects 列が見つかりません/.test(m)), msgs.join("\n"));
  assert.ok(msgs.some(m => /^choices:1:event_id 列が見つかりません/.test(m)), msgs.join("\n"));
  assert.ok(msgs.some(m => /^events:0:events と イベント は同じ種類のシートです/.test(m)), msgs.join("\n"));
});

t("config の同じ設定の重複を点検し、ランク・ゲージは min〜max で計算する", () => {
  const g = withPlayerPoints([], raw => { raw.config.push(["max_turn", 48, ""]); });
  const msgs = g.issues.filter(i => i.level === "error").map(i => `${i.sheet}:${i.row}:${i.msg}`);
  assert.ok(msgs.some(m => /^config:\d+:設定項目 max_turn が重複しています。先に書かれた\d+行目/.test(m)), msgs.join("\n"));
  const ranks = sample.config.ranks;
  assert.strictEqual(Core.rankOf(sample, 0, 0, -10), ranks[ranks.length - 1]); // 上限 0 に到達＝最上位（0/0 にしない）
  assert.strictEqual(Core.rankOf(sample, -10, 0, -10), ranks[0]);
  assert.strictEqual(Core.ratioOf(5, 5, 5), 1); // 固定値は満タン（NaN にしない）
  assert.strictEqual(Core.ratioOf(50, 0, 100), 0.5);
});

t("小数の範囲でもランク境界ぴったりは上のランク。great_rate は 0〜1 を点検する", () => {
  const ranks = ["F", "E", "D", "C", "B", "A", "S", "SS"];
  const g = { config: { ranks } };
  assert.strictEqual(Core.rankOf(g, 0.3, 0.5, 0.1), ranks[4]); // ちょうど半分。(0.3-0.1)/(0.5-0.1) が 0.49999… になっても ranks[3] に落とさない
  // 大きな範囲では、境界の1つ手前は現ランク、境界に届いたら上のランク
  assert.strictEqual(Core.rankOf(g, 4999999999, 1e10, 0), ranks[3]);
  assert.strictEqual(Core.rankOf(g, 5000000000, 1e10, 0), ranks[4]);
  assert.strictEqual(Core.rankOf(g, 1e10, 1e10, 0), ranks[7]);
  assert.strictEqual(Core.rankOf(g, -1, 100, 0), ranks[0]);
  // 大きな最小値でも、最小値は第1ランク、+1 で第2ランク（誤差の許容で上げすぎない）
  assert.strictEqual(Core.rankOf(g, 1000000000000, 1000000000008, 1000000000000), ranks[0]);
  assert.strictEqual(Core.rankOf(g, 1000000000001, 1000000000008, 1000000000000), ranks[1]);
  // ランクの間隔が許容差より狭くても、最小値は第1ランク、境界では第2ランク
  const r16 = Array.from({ length: 16 }, (_, i) => "R" + i), g16 = { config: { ranks: r16 } };
  const lo16 = 1000000000000, hi16 = 1000000000000.01;
  assert.strictEqual(Core.rankOf(g16, lo16, hi16, lo16), "R0");
  assert.strictEqual(Core.rankOf(g16, lo16 + (hi16 - lo16) / 16, hi16, lo16), "R1");
  // 計算に使う config の数値もセル全体を数値として読む
  const badCfg = withPlayerPoints([], raw => { raw.config = raw.config.filter(r => r[0] !== "level_rate"); raw.config.push(["level_rate", "10%", ""]); });
  assert.ok(badCfg.issues.some(i => i.level === "error" && /level_rate を数値として読めません（入力値: 10%）/.test(i.msg)));
  assert.strictEqual(badCfg.config.level_rate, 0.05);
  // Lv の倍率：計算の誤差だけを消し、指定した桁は保つ
  assert.strictEqual(Core.levelRate(3, 0.1), 1.2);
  assert.strictEqual(Core.levelRate(2, 0.049999999999999), 1.049999999999999);
  assert.strictEqual(Math.round(10 * Core.levelRate(2, 0.049999999999999)), 10);
  // phase_turns は正の整数を1回ずつ（全角カンマも区切り）、variance は 0〜1
  const ph = (v, extra) => withPlayerPoints([], raw => { raw.config = raw.config.filter(r => r[0] !== "phase_turns" && r[0] !== "variance"); raw.config.push(["phase_turns", v, ""]); if (extra) raw.config.push(extra); });
  assert.deepStrictEqual(ph("64，128").config.phase_turns, [64, 128]);
  assert.ok(ph("64,64,128").issues.some(i => i.level === "error" && /phase_turns に 64 が2回あります/.test(i.msg)));
  assert.ok(ph("64,1.5").issues.some(i => i.level === "error" && /phase_turns の「1\.5」は使えません/.test(i.msg)));
  const vbad = ph("", ["variance", "15", ""]);
  assert.ok(vbad.issues.some(i => i.level === "error" && /variance には0〜1の数値/.test(i.msg)));
  assert.strictEqual(vbad.config.variance, 0.15);
  // 倍率の積の誤差で四捨五入をずらさない（100×1.025 は +103）
  assert.strictEqual(Core.gainValue(100, [{ rate: Core.levelRate(2, 0.025) }]), 103);
  assert.strictEqual(Core.gainValue(10, [{ rate: 1.04 }]), 10);
  // イベント・コマンドの id は条件式で参照できる形（- を含むと引き算になる）
  const hy = withPlayerPoints([], raw => { raw.events[2][raw.events[0].indexOf("id")] = "visit-west"; });
  assert.ok(hy.issues.some(i => i.level === "error" && i.sheet === "events" && /ID「visit-west」は条件式で参照できない文字を含みます.*visit_west/.test(i.msg)));
  // constructor という id のイベントは重複扱いにせず、once=1 でも初回に起きる。event_id が空欄の選択肢はエラー
  const ce = withPlayerPoints([], raw => {
    const h = raw.events[0]; raw.events[2][h.indexOf("id")] = "constructor";
    const ch = raw.choices[0]; raw.choices.push(ch.map(k => (k === "label" ? "空欄の選択肢" : "")));
  });
  assert.ok(!ce.issues.some(i => /id「constructor」が重複しています/.test(i.msg)), ce.issues.map(i => i.msg).join("\n"));
  assert.ok(ce.issues.some(i => i.level === "error" && i.sheet === "events" && /id「constructor」は JavaScript の組み込みの名前なので使えません/.test(i.msg)));
  assert.ok(ce.issues.some(i => i.level === "error" && i.sheet === "choices" && /event_id が空欄です/.test(i.msg)));
  // 組み込みの名前はどのシートの id でもエラー（回数・変化量・セーブ・アルバムで継承した値と取り違えない）
  const bi = withPlayerPoints([["constructor", "C", "", "", 0, 10, 0, ""]], raw => {
    raw.endings[2][raw.endings[0].indexOf("id")] = "__proto__";
    raw.commands[2][raw.commands[0].indexOf("id")] = "toString";
  });
  for (const [sh, id] of [["player_points", "constructor"], ["endings", "__proto__"], ["commands", "toString"]]) {
    assert.ok(bi.issues.some(i => i.level === "error" && i.sheet === sh && i.msg.includes(`id「${id}」は JavaScript の組み込みの名前`)), sh + ":" + id);
  }
  // 揺らぎの倍率は設定の範囲（±12.6%）の内側の小数2桁
  const gv = withPlayerPoints([], raw => { raw.config = raw.config.filter(r => r[0] !== "variance"); raw.config.push(["variance", "0.126", ""]); });
  const cmdv = gv.commands.find(c => c.effects.some(e => gv.statMap[e.target] && gv.statMap[e.target].growth && e.value > 0));
  const rates = new Set();
  for (let seed = 1; seed <= 400; seed++) {
    const s2 = Core.newState(gv); s2.rngSeed = seed * 7919;
    const res = Core.runCommand(gv, s2, cmdv.id, { deferEvents: true });
    res.result.breakdown.forEach(it => it.factors.forEach(f => { if (f.label === "ゆらぎ") rates.add(f.rate); }));
  }
  assert.ok(rates.size > 5, "ゆらぎが抽選されていない");
  rates.forEach(r => assert.ok(r >= 0.88 && r <= 1.12, String(r)));
  assert.ok(rates.has(0.88) || rates.has(1.12));
  // 暦と Lv は整数で範囲内
  for (const [k, v] of [["start_month", "4.5"], ["start_month", "13"], ["level_every", "1.5"], ["level_max", "2.5"], ["level_max", "0"]]) {
    const b = withPlayerPoints([], raw => { raw.config = raw.config.filter(r => r[0] !== k); raw.config.push([k, v, ""]); });
    assert.ok(b.issues.some(i => i.level === "error" && i.sheet === "config" && i.row > 0 && new RegExp(k + " に").test(i.msg)), k + "=" + v);
  }
  // bonuses.rate はセル全体を数値として読む（120% を 120 倍にしない）
  for (const v of ["120%", "1,2"]) {
    const bad = withPlayerPoints([], raw => { raw.bonuses = [["id", "label", "condition", "rate", "target"], ["b1", "B", "", v, ""]]; });
    assert.ok(bad.issues.some(i => i.level === "error" && i.sheet === "bonuses" && /rate に倍率を数値で入力してください/.test(i.msg)), v);
    assert.strictEqual(bad.bonuses[0].rate, 1);
  }
  // 比較を続けて書いた条件式は構文エラー（(0<=x)<10 で常に成立するため）
  assert.throws(() => Core.compile("0<=trust<10"), /比較を続けて書いています/);
  assert.doesNotThrow(() => Core.compile("0<=trust && trust<10"));
  for (const v of ["12", "-0.1", "12%"]) {
    const bad = withPlayerPoints([], raw => { raw.config.push(["great_rate", v, ""]); });
    assert.ok(bad.issues.some(i => i.level === "error" && /great_rate には0〜1の数値/.test(i.msg)), v);
  }
  const ok = withPlayerPoints([], raw => { raw.config = raw.config.filter(r => r[0] !== "great_rate"); raw.config.push(["great_rate", "0.004", ""]); });
  assert.strictEqual(ok.config.great_rate, 0.004);
  assert.ok(!ok.issues.some(i => /great_rate/.test(i.msg)));
});

console.log(`\n${passed} 件合格` + (process.exitCode ? "（不合格あり）" : ""));
