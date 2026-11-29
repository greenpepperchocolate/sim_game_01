/*
 * SimCore — 育成シミュレーションの汎用エンジン（DOM に依存しない純粋ロジック）
 *  - 条件式 : "study>=100 && aff.ren>=30" / "turn==6 && top<60" / "flag.ren_route" / "!seen.ev1"
 *  - 効果式 : "study:+18, stam:-15, money:+3000, aff.ren:+5, flag.met:1, stam:=50, end:burnout"
 *  - 文章差込: "{yui}" → 人物名, "{turn}" "{money}" "{study}" など
 * ブラウザでは window.SimCore、Node では require() で使える。
 */
(function (root) {
  "use strict";

  /* ============================== 条件式 ============================== */
  const OPS = ["&&", "||", ">=", "<=", "==", "!=", ">", "<", "!", "(", ")", "+", "-", "*", "/"];

  function tokenize(src) {
    const s = String(src);
    const out = [];
    let i = 0;
    while (i < s.length) {
      const c = s[i];
      if (/\s/.test(c)) { i++; continue; }
      if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(s[i + 1] || ""))) {
        let j = i; while (j < s.length && /[0-9.]/.test(s[j])) j++;
        out.push({ t: "num", v: parseFloat(s.slice(i, j)) }); i = j; continue;
      }
      if (/[A-Za-z_]/.test(c)) {
        let j = i; while (j < s.length && /[A-Za-z0-9_.]/.test(s[j])) j++;
        const word = s.slice(i, j);
        if (word === "and") out.push({ t: "op", v: "&&" });
        else if (word === "or") out.push({ t: "op", v: "||" });
        else if (word === "not") out.push({ t: "op", v: "!" });
        else if (word === "true") out.push({ t: "num", v: 1 });
        else if (word === "false") out.push({ t: "num", v: 0 });
        else out.push({ t: "id", v: word });
        i = j; continue;
      }
      const two = s.slice(i, i + 2);
      if (OPS.includes(two)) { out.push({ t: "op", v: two }); i += 2; continue; }
      if (c === "=") { out.push({ t: "op", v: "==" }); i++; continue; } // "=" も "==" とみなす
      if (OPS.includes(c)) { out.push({ t: "op", v: c }); i++; continue; }
      throw new Error(`条件式に使えない文字「${c}」があります: ${s}`);
    }
    return out;
  }

  // 優先順位: || < && < 比較 < +- < */ < 単項
  function parse(src) {
    const toks = tokenize(src);
    let p = 0;
    const peek = () => toks[p];
    const isOp = (...v) => peek() && peek().t === "op" && v.includes(peek().v);
    function expr() { return or(); }
    function or() { let l = and(); while (isOp("||")) { p++; l = { op: "||", l, r: and() }; } return l; }
    function and() { let l = cmp(); while (isOp("&&")) { p++; l = { op: "&&", l, r: cmp() }; } return l; }
    function cmp() {
      let l = add();
      while (isOp(">=", "<=", "==", "!=", ">", "<")) { const op = toks[p++].v; l = { op, l, r: add() }; }
      return l;
    }
    function add() { let l = mul(); while (isOp("+", "-")) { const op = toks[p++].v; l = { op, l, r: mul() }; } return l; }
    function mul() { let l = unary(); while (isOp("*", "/")) { const op = toks[p++].v; l = { op, l, r: unary() }; } return l; }
    function unary() {
      if (isOp("!")) { p++; return { op: "!", r: unary() }; }
      if (isOp("-")) { p++; return { op: "neg", r: unary() }; }
      return atom();
    }
    function atom() {
      const t = toks[p++];
      if (!t) throw new Error(`条件式が途中で終わっています: ${src}`);
      if (t.t === "num") return { num: t.v };
      if (t.t === "id") return { id: t.v };
      if (t.v === "(") {
        const e = expr();
        if (!isOp(")")) throw new Error(`カッコが閉じていません: ${src}`);
        p++; return e;
      }
      throw new Error(`条件式の「${t.v}」の位置がおかしいです: ${src}`);
    }
    const ast = expr();
    if (p < toks.length) throw new Error(`条件式の「${toks[p].v}」以降を読めません: ${src}`);
    return ast;
  }

  function evalAst(n, get) {
    if ("num" in n) return n.num;
    if ("id" in n) return get(n.id);
    switch (n.op) {
      case "!": return evalAst(n.r, get) ? 0 : 1;
      case "neg": return -evalAst(n.r, get);
      case "&&": return evalAst(n.l, get) && evalAst(n.r, get) ? 1 : 0;
      case "||": return evalAst(n.l, get) || evalAst(n.r, get) ? 1 : 0;
    }
    const a = evalAst(n.l, get), b = evalAst(n.r, get);
    switch (n.op) {
      case ">=": return a >= b ? 1 : 0;
      case "<=": return a <= b ? 1 : 0;
      case "==": return a == b ? 1 : 0; // eslint-disable-line eqeqeq
      case "!=": return a != b ? 1 : 0; // eslint-disable-line eqeqeq
      case ">": return a > b ? 1 : 0;
      case "<": return a < b ? 1 : 0;
      case "+": return a + b;
      case "-": return a - b;
      case "*": return a * b;
      case "/": return b === 0 ? 0 : a / b;
    }
    throw new Error("不明な演算子 " + n.op);
  }

  function collectIds(n, acc) {
    acc = acc || [];
    if (!n) return acc;
    if ("id" in n) acc.push(n.id);
    if (n.l) collectIds(n.l, acc);
    if (n.r) collectIds(n.r, acc);
    return acc;
  }

  const astCache = new Map();
  function compile(src) {
    const key = String(src == null ? "" : src).trim();
    if (!key) return null;
    if (!astCache.has(key)) astCache.set(key, parse(key));
    return astCache.get(key);
  }

  /* ============================== 効果式 ============================== */
  // "study:+18, stam:-15" → [{target:"study", op:"add", value:18}, ...]
  function parseEffects(src) {
    const s = String(src == null ? "" : src).trim();
    if (!s) return [];
    return s.split(/[,，、;；\n]+/).map(x => x.trim()).filter(Boolean).map(part => {
      const m = part.match(/^([A-Za-z_][A-Za-z0-9_.]*)\s*[:：]\s*(.+)$/);
      if (!m) throw new Error(`効果式「${part}」は「対象:値」の形にしてください`);
      const target = m[1];
      let raw = m[2].trim();
      if (target === "end" || target === "goto") return { target, op: "set", value: raw };
      let op = "add";
      if (raw[0] === "=") { op = "set"; raw = raw.slice(1).trim(); }
      else if (raw[0] === "*") { op = "mul"; raw = raw.slice(1).trim(); }
      const value = parseFloat(raw.replace(/^\+/, ""));
      if (!isFinite(value)) throw new Error(`効果式「${part}」の値が数字ではありません`);
      return { target, op, value };
    });
  }

  /* ============================== ユーティリティ ============================== */
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const num = (v, d) => { const n = parseFloat(v); return isFinite(n) ? n : d; };
  const truthy = v => v === true || v === 1 || /^(1|true|yes|y|はい|○|◯)$/i.test(String(v).trim());
  const splitList = v => String(v == null ? "" : v).split(/[|｜]/).map(x => x.trim()).filter(Boolean);

  /* ============================== 状態 ============================== */
  function newState(game) {
    const st = {
      turn: 1, money: game.config.start_money, over: false, ending: null,
      stats: {}, aff: {}, flags: {}, seen: {}, cmdCount: {}, unlocked: [], log: [],
      rngSeed: Math.floor(Math.random() * 1e9)
    };
    game.stats.forEach(s => { st.stats[s.id] = s.initial; });
    game.characters.forEach(c => { if (c.has_affection) st.aff[c.id] = c.initial_affection; });
    return st;
  }

  // 0〜1 の擬似乱数（セーブに seed を持つので再現できる）
  function rand(st) {
    st.rngSeed = (st.rngSeed * 1103515245 + 12345) % 2147483648;
    return st.rngSeed / 2147483648;
  }

  function topStat(game, st) {
    const g = game.stats.filter(s => s.growth);
    if (!g.length) return { id: null, value: 0 };
    return g.reduce((a, s) => (st.stats[s.id] > a.value ? { id: s.id, value: st.stats[s.id] } : a),
      { id: g[0].id, value: st.stats[g[0].id] });
  }

  function phaseOf(game, turn) {
    const b = game.config.phase_turns;
    let ph = 1;
    b.forEach(x => { if (turn > x) ph++; });
    return ph;
  }

  function makeGetter(game, st) {
    return function get(id) {
      if (id in st.stats) return st.stats[id];
      switch (id) {
        case "turn": return st.turn;
        case "slot": return (st.turn - 1) % (game.config.turns_per_week || 1) + 1;
        case "money": return st.money;
        case "top": return topStat(game, st).value;
        case "phase": return phaseOf(game, st.turn);
        case "max_turn": return game.config.max_turn;
        case "rand": return Math.floor(rand(st) * 100);
      }
      const dot = id.indexOf(".");
      if (dot > 0) {
        const ns = id.slice(0, dot), key = id.slice(dot + 1);
        if (ns === "aff") return st.aff[key] || 0;
        if (ns === "flag") return st.flags[key] || 0;
        if (ns === "seen") return st.seen[key] || 0;
        if (ns === "cmd") return st.cmdCount[key] || 0;
        if (ns === "stat") return st.stats[key] || 0;
      }
      return 0;
    };
  }

  function test(game, st, cond) {
    const ast = compile(cond);
    if (!ast) return true; // 空欄は常に成立
    return !!evalAst(ast, makeGetter(game, st));
  }

  // 効果を適用し、変化量を返す。growth パラメータの上昇にだけ揺らぎ(variance)を掛ける
  function applyEffects(game, st, effects, opt) {
    opt = opt || {};
    const deltas = {};
    const signals = {};
    const variance = opt.variance ? game.config.variance : 0;
    (effects || []).forEach(e => {
      if (e.target === "end") { signals.end = e.value; return; }
      if (e.target === "goto") { signals.goto = e.value; return; }
      const calc = (cur) => {
        if (e.op === "set") return e.value;
        if (e.op === "mul") return Math.round(cur * e.value);
        return cur + e.value;
      };
      if (e.target === "money") {
        const b = st.money; st.money = Math.max(0, calc(st.money)); deltas.money = (deltas.money || 0) + st.money - b; return;
      }
      if (e.target === "turn") { st.turn = Math.max(1, calc(st.turn)); return; }
      const dot = e.target.indexOf(".");
      const ns = dot > 0 ? e.target.slice(0, dot) : "stat";
      const key = dot > 0 ? e.target.slice(dot + 1) : e.target;
      if (ns === "stat") {
        const def = game.statMap[key]; if (!def) return;
        let v = e.value;
        if (e.op === "add" && v > 0 && def.growth && variance) v = Math.round(v * (1 - variance + rand(st) * variance * 2));
        const b = st.stats[key];
        st.stats[key] = clamp(e.op === "add" ? b + v : calc(b), def.min, def.max);
        deltas[key] = (deltas[key] || 0) + st.stats[key] - b;
      } else if (ns === "aff") {
        const c = game.charMap[key]; if (!c) return;
        const b = st.aff[key] || 0;
        st.aff[key] = clamp(calc(b), 0, c.max_affection);
        deltas["aff." + key] = (deltas["aff." + key] || 0) + st.aff[key] - b;
      } else if (ns === "flag") {
        st.flags[key] = calc(st.flags[key] || 0);
      }
    });
    return { deltas, signals };
  }

  function mergeDeltas(a, b) {
    Object.keys(b).forEach(k => { a[k] = (a[k] || 0) + b[k]; if (!a[k]) delete a[k]; });
    return a;
  }

  /* ============================== 文章差し込み ============================== */
  function fillText(game, st, text) {
    return String(text == null ? "" : text).replace(/\{([A-Za-z0-9_.]+)\}/g, (all, key) => {
      if (game.charMap[key]) return game.charMap[key].name;
      const [a, b] = key.split(".");
      if (b && game.charMap[a]) {
        const c = game.charMap[a];
        if (c[b] != null && typeof c[b] !== "object") return String(c[b]);
        const p = (c.profile || []).find(x => x.key === b);
        return p ? p.value : all;
      }
      if (!st) return all;
      if (key === "money") return formatMoney(game, st.money);
      if (key === "turn") return String(st.turn);
      if (key === "phase") return String(phaseOf(game, st.turn));
      if (key === "max_turn") return String(game.config.max_turn);
      if (key === "top_value") return String(topStat(game, st).value);
      if (key === "top") return game.statMap[topStat(game, st).id] ? game.statMap[topStat(game, st).id].name : "";
      if (key in st.stats) return String(st.stats[key]);
      if (a === "aff" && b) return String(st.aff[b] || 0);
      return all;
    });
  }

  function formatMoney(game, n) {
    const c = game.config.currency || "";
    const s = Math.round(n).toLocaleString("ja-JP");
    return game.config.currency_suffix ? s + c : c + s;
  }

  /* ============================== 進行 ============================== */
  function commandState(game, st, cmd) {
    if (!test(game, st, cmd.visible)) return { visible: false };
    if (!test(game, st, cmd.unlock)) return { visible: true, enabled: false, reason: cmd.lock_text || "未解放" };
    if (cmd.cost > 0 && st.money < cmd.cost) return { visible: true, enabled: false, reason: "所持金不足" };
    return { visible: true, enabled: true };
  }

  function pickScene(game, st, ids, counterKey) {
    const list = ids.filter(id => game.sceneMap[id]);
    if (!list.length) return null;
    const n = st.cmdCount[counterKey] || 0;
    return list[(n - 1 + list.length) % list.length];
  }

  function unlock(st, url) {
    if (url && !st.unlocked.includes(url)) st.unlocked.push(url);
  }

  // 発生条件を満たすイベントを優先度順に発火させ、キューを返す
  function collectEvents(game, st, timing) {
    const queue = [];
    const deltas = {};
    let endId = null;
    st.fired = st.fired || [];
    for (const ev of game.events) {
      if (endId) break;
      if ((ev.timing || "after") !== timing) continue;
      if (st.fired.includes(ev.id)) continue; // 同じ回の中では一度だけ（once=0 でも）
      if (ev.once && st.seen[ev.id]) continue;
      if (!test(game, st, ev.condition)) continue;
      st.fired.push(ev.id);
      st.seen[ev.id] = (st.seen[ev.id] || 0) + 1;
      const r = applyEffects(game, st, ev.effects, { variance: false });
      mergeDeltas(deltas, r.deltas);
      unlock(st, resolveMedia(game, st, ev.media_url));
      if (ev.log) st.log.unshift(`${st.turn}${game.config.turn_label}：${fillText(game, st, ev.log)}`);
      queue.push({ type: "event", id: ev.id, deltas: r.deltas });
      if (r.signals.end) endId = r.signals.end;
      if (ev.choices.length) break; // 選択肢つきイベントは選んだ後に続きを判定
    }
    return { queue, deltas, endId };
  }

  function resolveMedia(game, st, url) {
    if (!url) return "";
    return String(url).replace(/\{phase\}/g, phaseOf(game, st.turn)).replace(/\{turn\}/g, st.turn);
  }

  /* ---------- 上がり幅の計算（画面の計算式と実際の結果で同じものを使う） ---------- */
  function commandLevel(game, st, cmd) {
    const c = game.config;
    if (!c.level_every) return 1;
    return Math.min(c.level_max, 1 + Math.floor((st.cmdCount[cmd.id] || 0) / c.level_every));
  }

  // そのコマンド・パラメータに今かかる倍率（Lv と bonuses シート）
  function factorsFor(game, st, cmd, statId) {
    const out = [];
    const lv = commandLevel(game, st, cmd);
    if (lv > 1 && game.config.level_rate) out.push({ label: `Lv.${lv}`, rate: 1 + (lv - 1) * game.config.level_rate });
    (game.bonuses || []).forEach(b => {
      if (b.target.length && !b.target.includes(statId) && !b.target.includes(cmd.id)) return;
      if (test(game, st, b.condition)) out.push({ label: b.label, rate: b.rate });
    });
    return out;
  }

  const isGain = (game, e) => {
    const def = game.statMap[e.target.replace(/^stat\./, "")];
    return !!(def && def.growth && e.op === "add" && e.value > 0);
  };
  const gainValue = (base, factors) => Math.round(factors.reduce((v, f) => v * f.rate, base));

  function failRisk(game, st, cmd) {
    const ast = compile(cmd.risk);
    return ast ? clamp(Math.round(evalAst(ast, makeGetter(game, st))), 0, 100) : 0;
  }

  // 実行前の予測。乱数は使わないので、画面に何度出しても結果は変わらない
  function preview(game, st, cmd) {
    const items = [];
    cmd.effects.forEach(e => {
      if (!isGain(game, e)) return;
      const key = e.target.replace(/^stat\./, "");
      const factors = factorsFor(game, st, cmd, key);
      items.push({ key, base: e.value, factors, value: gainValue(e.value, factors) });
    });
    return { level: commandLevel(game, st, cmd), risk: items.length ? failRisk(game, st, cmd) : 0, items };
  }

  function runCommand(game, st, cmdId) {
    const cmd = game.commandMap[cmdId];
    if (!cmd) throw new Error("コマンドがありません: " + cmdId);
    const cs = commandState(game, st, cmd);
    if (!cs.enabled) throw new Error(`「${cmd.name}」は今は選べません（${cs.reason || "非表示"}）`);
    // 倍率と失敗率は、行動する前の状態で決める
    const plan = preview(game, st, cmd);
    st.fired = [];
    let outcome = "success";
    if (plan.items.length) {
      if (plan.risk > 0 && rand(st) * 100 < plan.risk) outcome = "fail";
      else if (game.config.great_rate > 0 && rand(st) < game.config.great_rate) outcome = "great";
    }
    const last = outcome === "great" ? { label: "大成功", rate: game.config.great_mult }
      : outcome === "fail" ? { label: "失敗", rate: game.config.fail_mult } : null;
    const breakdown = plan.items.map(it => {
      const factors = last ? it.factors.concat(last) : it.factors.slice();
      const v = game.config.variance;
      if (v) factors.push({ label: "ゆらぎ", rate: Math.round((1 - v + rand(st) * v * 2) * 100) / 100 });
      return { key: it.key, base: it.base, factors, value: gainValue(it.base, factors) };
    });
    const before = Object.assign({}, st.stats);
    let gi = 0;
    const effects = cmd.effects.map(e => (isGain(game, e) ? { target: e.target, op: "add", value: breakdown[gi++].value } : e));

    st.cmdCount[cmd.id] = (st.cmdCount[cmd.id] || 0) + 1;
    const deltas = {};
    if (cmd.cost) { st.money -= cmd.cost; deltas.money = -cmd.cost; }
    const applied = applyEffects(game, st, effects);
    mergeDeltas(deltas, applied.deltas);
    const after = Object.assign({}, st.stats);
    const rankUps = game.stats.filter(s => s.growth && after[s.id] > before[s.id] && rankOf(game, after[s.id], s.max) !== rankOf(game, before[s.id], s.max))
      .map(s => ({ id: s.id, from: rankOf(game, before[s.id], s.max), to: rankOf(game, after[s.id], s.max) }));
    const effTxt = Object.keys(deltas).filter(k => deltas[k]).map(k => `${labelOf(game, k)}${deltas[k] > 0 ? "+" : ""}${k === "money" ? formatMoney(game, deltas[k]) : deltas[k]}`).join("、");
    st.log.unshift(`${st.turn}${game.config.turn_label}：${cmd.name}（${effTxt || "変化なし"}）`);
    const media = resolveMedia(game, st, cmd.media_url);
    unlock(st, media);
    const queue = [];
    const sceneId = pickScene(game, st, cmd.scenes, cmd.id);
    if (sceneId) queue.push({ type: "scene", id: sceneId, media });
    // コマンドの効果に end:ID があれば、イベント判定をせずにその結末へ進む
    const evs = applied.signals.end ? { queue: [], deltas: {}, endId: applied.signals.end } : collectEvents(game, st, "after");
    const result = { outcome, breakdown, deltas: Object.assign({}, deltas), before, after, rankUps };
    return { command: cmd, media, deltas, result, queue: queue.concat(evs.queue), eventDeltas: evs.deltas, endId: evs.endId };
  }

  function choose(game, st, eventId, choiceIndex) {
    const ev = game.eventMap[eventId];
    const ch = ev && ev.choices[choiceIndex];
    if (!ch) throw new Error("選択肢がありません");
    st.flags["choice_" + eventId] = choiceIndex + 1;
    const r = applyEffects(game, st, ch.effects, { variance: false });
    if (ch.log) st.log.unshift(`${st.turn}${game.config.turn_label}：${fillText(game, st, ch.log)}`);
    const queue = [];
    if (ch.scene && game.sceneMap[ch.scene]) queue.push({ type: "scene", id: ch.scene, media: "" });
    let endId = r.signals.end || null;
    if (!endId) {
      const more = collectEvents(game, st, ev.timing || "after");
      queue.push.apply(queue, more.queue);
      mergeDeltas(r.deltas, more.deltas);
      endId = more.endId;
    }
    return { deltas: r.deltas, queue, endId };
  }

  // ターン終了。最終ターンを越えたら（または強制終了なら）エンディングを決める
  function endTurn(game, st, forcedEndId) {
    if (forcedEndId) return finish(game, st, game.endingMap[forcedEndId] || pickEnding(game, st));
    if (st.turn + 1 > game.config.max_turn) { st.turn++; return finish(game, st, pickEnding(game, st)); }
    st.turn++;
    st.fired = [];
    const start = collectEvents(game, st, "turn_start");
    if (start.endId) return Object.assign(finish(game, st, game.endingMap[start.endId]), { queue: start.queue });
    return { over: false, queue: start.queue };
  }

  function pickEnding(game, st) {
    for (const e of game.endings) {
      if (e.forced_only) continue;
      if (e.condition && test(game, st, e.condition)) return e;
    }
    return game.endings.find(e => !e.condition && !e.forced_only) || game.endings[game.endings.length - 1];
  }

  function finish(game, st, ending) {
    st.over = true;
    st.turn = Math.min(st.turn, game.config.max_turn);
    st.ending = ending ? ending.id : null;
    if (ending) unlock(st, ending.media_url);
    return { over: true, ending, queue: [] };
  }

  function labelOf(game, key) {
    if (key === "money") return game.config.money_label;
    if (key.startsWith("aff.")) { const c = game.charMap[key.slice(4)]; return c ? `${c.name}の${game.config.affection_label}` : key; }
    return game.statMap[key] ? game.statMap[key].name : key;
  }

  // 次に来る「ターン指定イベント」を探して目標として見せる（turn==N を含む条件）
  function upcomingGoals(game, st, limit) {
    const out = [];
    game.events.forEach(ev => {
      if (!ev.goal) return;
      if (ev.once && st.seen[ev.id]) return;
      const m = String(ev.condition).match(/turn\s*==?\s*(\d+)/);
      const t = m ? parseInt(m[1], 10) : null;
      if (t !== null && t < st.turn) return;
      out.push({ turn: t, text: fillText(game, st, ev.goal), id: ev.id });
    });
    out.sort((a, b) => (a.turn == null ? 1e9 : a.turn) - (b.turn == null ? 1e9 : b.turn));
    const seenTurn = {};
    return out.filter(g => { const k = g.turn + g.text; if (seenTurn[k]) return false; seenTurn[k] = 1; return true; }).slice(0, limit || 3);
  }

  function rankOf(game, value, max) {
    const ranks = game.config.ranks;
    const r = clamp(value / max, 0, 1);
    return ranks[Math.min(ranks.length - 1, Math.floor(r * ranks.length))];
  }

  // 長いセリフを「1ページ = maxLines 行 × perLine 文字（全角換算）」に分ける。句読点の後ろで切る
  function paginate(text, perLine, maxLines) {
    const width = ch => (ch.charCodeAt(0) < 0x2000 ? 0.55 : 1);
    const lines = [];
    String(text).split("\n").forEach(para => {
      let rest = Array.from(para);
      do {
        let w = 0, i = 0, cut = 0;
        while (i < rest.length && w + width(rest[i]) <= perLine) {
          w += width(rest[i]);
          if ("。！？、」』）!?, ".includes(rest[i])) cut = i + 1;
          i++;
        }
        if (i < rest.length && cut > i * 0.6) i = cut;
        lines.push(rest.slice(0, i).join(""));
        rest = rest.slice(i);
      } while (rest.length);
    });
    const pages = [];
    for (let i = 0; i < lines.length; i += maxLines) pages.push(lines.slice(i, i + maxLines).join("\n"));
    return pages.length ? pages : [""];
  }

  const SimCore = {
    preview, commandLevel, paginate,
    tokenize, parse, compile, evalAst, collectIds, parseEffects,
    newState, test, applyEffects, fillText, formatMoney, commandState,
    runCommand, choose, endTurn, pickEnding, collectEvents, resolveMedia,
    topStat, phaseOf, labelOf, upcomingGoals, rankOf,
    util: { clamp, num, truthy, splitList }
  };
  root.SimCore = SimCore;
  if (typeof module !== "undefined" && module.exports) module.exports = SimCore;
})(typeof window !== "undefined" ? window : globalThis);
