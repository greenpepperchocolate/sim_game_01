/*
 * SimCore — 育成シミュレーションの汎用エンジン（DOM に依存しない純粋ロジック）
 *  - 条件式 : "study>=100 && aff.ren>=30" / "turn==6 && top<60" / "flag.ren_route" / "!seen.ev1"
 *  - 効果式 : "study:+18, stam:-15, trust:+5, aff.ren:+5, flag.met:1, stam:=50, end:burnout"
 *  - 文章差込: "{yui}" → 人物名, "{turn}" "{study}" など
 * ブラウザでは window.SimCore、Node では require() で使える。
 */
(function (root) {
  "use strict";

  /* ============================== 条件式 ============================== */
  const OPS = ["&&", "||", ">=", "<=", "==", "!=", ">", "<", "!", "(", ")", "+", "-", "*", "/"];

  const NUMBER = /^(\d+(\.\d*)?|\.\d+)$/;

  function tokenize(src) {
    const s = String(src);
    const out = [];
    let i = 0;
    while (i < s.length) {
      const c = s[i];
      if (/\s/.test(c)) { i++; continue; }
      if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(s[i + 1] || ""))) {
        let j = i; while (j < s.length && /[0-9.]/.test(s[j])) j++;
        const word = s.slice(i, j);
        if (!NUMBER.test(word) || /[A-Za-z_]/.test(s[j] || "")) throw new Error(`条件式の数値「${s.slice(i).match(/^[A-Za-z0-9_.]+/)[0]}」を読めません: ${s}`);
        out.push({ t: "num", v: Number(word) }); i = j; continue;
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
      if (isOp(">=", "<=", "==", "!=", ">", "<")) { const op = toks[p++].v; l = { op, l, r: add() }; }
      if (isOp(">=", "<=", "==", "!=", ">", "<")) throw new Error(`条件式「${src}」は比較を続けて書いています。範囲を指定する場合は、0<=trust && trust<10 のように比較を && でつないでください`);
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
      case "+": case "-": case "*": case "/": return arith(n, get)[0];
    }
    const a = evalAst(n.l, get), b = evalAst(n.r, get);
    // 小数の計算誤差（0.3-0.2=0.0999…、(1/3)*3）で比較がずれないよう、途中の計算は丸めず、比較する時に小数9桁にそろえる
    const x = fix(a), y = fix(b);
    switch (n.op) {
      case ">=": return x >= y ? 1 : 0;
      case "<=": return x <= y ? 1 : 0;
      case "==": return x == y ? 1 : 0; // eslint-disable-line eqeqeq
      case "!=": return x != y ? 1 : 0; // eslint-disable-line eqeqeq
      case ">": return x > y ? 1 : 0;
      case "<": return x < y ? 1 : 0;
    }
    throw new Error("不明な演算子 " + n.op);
  }

  function fix(v) { return Math.round(v * 1e9) / 1e9; }

  // 状態の辞書（stats・aff・flags・seen・cmdCount）は普通のオブジェクトなので、自分のキーだけを読む。
  // flag.constructor のような名前で、継承した関数を値として拾わないようにする（未設定は 0）
  const own = (o, k) => (o && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);

  // 四則演算を [値, 誤差の上限] で計算する。分母が誤差の幅に収まる（0.1+0.2-0.3 や、それを100万倍した値）なら
  // ゼロでの割り算として 0 を返し、入力された小さな分母（0.0000000001）は割る
  const EPS = Number.EPSILON;
  function arith(n, get) {
    if ("num" in n) return [n.num, Math.abs(n.num) * EPS];
    if (n.op === "neg") { const r = arith(n.r, get); return [-r[0], r[1]]; }
    if (!["+", "-", "*", "/"].includes(n.op)) { const v = evalAst(n, get); return [v, Math.abs(v) * EPS]; }
    const [a, ea] = arith(n.l, get), [b, eb] = arith(n.r, get);
    let v, e;
    if (n.op === "+") { v = a + b; e = ea + eb; }
    else if (n.op === "-") { v = a - b; e = ea + eb; }
    else if (n.op === "*") { v = a * b; e = Math.abs(a) * eb + Math.abs(b) * ea + ea * eb; }
    else {
      if (Math.abs(b) <= eb || b === 0) return [0, 0];
      v = a / b; e = (ea + Math.abs(v) * eb) / Math.abs(b);
    }
    return [v, e + Math.abs(v) * EPS];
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
      const text = raw.replace(/^\+/, "");
      if (!/^-?(\d+(\.\d*)?|\.\d+)$/.test(text)) throw new Error(`効果式「${part}」の値「${raw}」を数値として読めません`);
      const value = Number(text);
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
      turn: 1, over: false, ending: null,
      stats: {}, aff: {}, flags: {}, seen: {}, cmdCount: {}, unlocked: [], eventVideos: [], log: [],
      rngSeed: Math.floor(Math.random() * 1e9)
    };
    st.peekSeed = st.rngSeed;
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

  /** 第1ターンから最終ターンまでに現れる時期の番号（重複なし） */
  function phasesInPlay(game) {
    const set = new Set();
    for (let t = 1; t <= game.config.max_turn; t++) set.add(phaseOf(game, t));
    return Array.from(set);
  }

  // 表示や予測で使う rand。乱数は進めず、同じターンの同じ式は何度評価しても同じ値になる
  function peekRand(st, salt) {
    let h = 2166136261;
    const s = `${st.peekSeed === undefined ? st.rngSeed : st.peekSeed}|${st.turn}|${salt}`;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    return (h >>> 0) % 100;
  }

  // salt を渡すと読み取り専用（rand で状態を変えない）
  function makeGetter(game, st, salt, studentSlot) {
    return function get(id) {
      if (own(st.stats, id) !== undefined) return st.stats[id];
      switch (id) {
        case "turn": return st.turn;
        case "slot": return studentSlot ?? ((st.turn - 1) % (game.config.turns_per_week || 1) + 1);
        case "top": return topStat(game, st).value;
        case "phase": return phaseOf(game, st.turn);
        case "max_turn": return game.config.max_turn;
        case "rand": return salt === undefined ? Math.floor(rand(st) * 100) : peekRand(st, salt);
      }
      const dot = id.indexOf(".");
      if (dot > 0) {
        const ns = id.slice(0, dot), key = id.slice(dot + 1);
        if (ns === "aff") return own(st.aff, key) || 0;
        if (ns === "flag") return own(st.flags, key) || 0;
        if (ns === "seen") return own(st.seen, key) || 0;
        if (ns === "cmd") return own(st.cmdCount, key) || 0;
        if (ns === "stat") return own(st.stats, key) || 0;
      }
      return 0;
    };
  }

  function test(game, st, cond) {
    const ast = compile(cond);
    if (!ast) return true; // 空欄は常に成立
    return !!evalAst(ast, makeGetter(game, st));
  }

  // test と同じだが状態を変えない（画面の表示・コマンドの解放・倍率に使う）
  function check(game, st, cond, salt, studentSlot) {
    const ast = compile(cond);
    return !ast || !!evalAst(ast, makeGetter(game, st, salt === undefined ? cond : salt, studentSlot));
  }

  // 効果を適用し、変化量を返す。growth パラメータの上昇にだけ揺らぎ(variance)を掛ける
  function applyEffects(game, st, effects, opt) {
    opt = opt || {};
    const deltas = {};
    const signals = {};
    const variance = opt.variance ? game.config.variance : 0;
    (effects || []).forEach(e => {
      // 到達ターンは end: を処理した時点の値（同じ欄の後ろにある turn:+1 や、続く会話の効果でずらさない）
      if (e.target === "end") { signals.end = e.value; st.endAt = st.turn; return; }
      if (e.target === "goto") { signals.goto = e.value; return; }
      const calc = (cur) => {
        if (e.op === "set") return e.value;
        if (e.op === "mul") return Math.round(cur * e.value);
        return cur + e.value;
      };
      if (e.target === "turn") { st.turn = Math.max(1, calc(st.turn)); return; }
      const dot = e.target.indexOf(".");
      const ns = dot > 0 ? e.target.slice(0, dot) : "stat";
      const key = dot > 0 ? e.target.slice(dot + 1) : e.target;
      if (ns === "stat") {
        const def = game.statMap[key]; if (!def) return;
        let v = e.value;
        if (e.op === "add" && v > 0 && def.growth && variance) v = Math.round(v * (1 - variance + rand(st) * variance * 2));
        const b = st.stats[key];
        st.stats[key] = statNext(def, b, e.op, e.op === "add" ? v : e.value);
        const dv = (deltas[key] || 0) + st.stats[key] - b;
        deltas[key] = def.player ? Math.round(dv * 1e6) / 1e6 : dv; // 日記に 0.19999… と出さない
      } else if (ns === "aff") {
        const c = game.charMap[key]; if (!c) return;
        const b = own(st.aff, key) || 0;
        st.aff[key] = clamp(calc(b), 0, c.max_affection);
        deltas["aff." + key] = (deltas["aff." + key] || 0) + st.aff[key] - b;
      } else if (ns === "flag") {
        st.flags[key] = calc(own(st.flags, key) || 0);
      }
    });
    return { deltas, signals };
  }

  // パラメータ1つに効果を1つ当てた後の値（丸めと上下限）。効果の適用と、行動カードの「上限」の判定で同じ計算を使う
  // 主人公のポイントは小数も保ち（倍率で丸めない）、計算誤差（0.7×3=2.0999…）で条件がずれないよう小数6桁にそろえる
  function statNext(def, b, op, value) {
    const next = op === "set" ? value : op === "mul" ? (def.player ? b * value : Math.round(b * value)) : b + value;
    return clamp(def.player ? Math.round(next * 1e6) / 1e6 : next, def.min, def.max);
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
      if (st && a === "aff" && b && game.charMap[b]) return String(own(st.aff, b) || 0);
      if (b && game.charMap[a]) {
        const c = game.charMap[a];
        const v = own(c, b); // 継承した名前（constructor など）は拾わず、自由列のプロフィールを探す
        if (v != null && typeof v !== "object") return String(v);
        const p = (c.profile || []).find(x => x.key === b);
        return p ? p.value : all;
      }
      if (!st) return all;
      if (key === "turn") return String(st.turn);
      if (key === "phase") return String(phaseOf(game, st.turn));
      if (key === "max_turn") return String(game.config.max_turn);
      if (key === "top_value") return String(topStat(game, st).value);
      if (key === "top") return game.statMap[topStat(game, st).id] ? game.statMap[topStat(game, st).id].name : "";
      if (own(st.stats, key) !== undefined) return String(st.stats[key]);
      if (a === "aff" && b) return String(own(st.aff, b) || 0);
      return all;
    });
  }

  /* ============================== 進行 ============================== */
  function statOwner(game, stat) {
    if (!stat || stat.player) return "";
    if (stat.character) return stat.character;
    // 旧データの「人物名の項目名」も、持ち主を一意に決められる場合は使う。
    const label = stat.name.split("の", 1)[0];
    const matches = game.characters.filter(c => {
      if (c.id === game.config.player) return false;
      const givenName = c.name.trim().split(/\s+/).at(-1);
      return stat.name.startsWith(c.name + "の") || stat.name.startsWith(givenName + "の") ||
        (label.length >= 2 && stat.name.startsWith(label + "の") && c.name.endsWith(label));
    });
    if (matches.length) return matches.length === 1 ? matches[0].id : "";
    const ids = game.characters.filter(c => c.id !== game.config.player &&
      (stat.id.startsWith(c.id + "_") || stat.id.endsWith("_" + c.id)));
    return ids.length === 1 ? ids[0].id : "";
  }

  function trainingStudents(game) {
    const cast = game.characters.filter(c => c.id !== game.config.player);
    const slots = (game.config.slot_characters || []).filter(id => id !== game.config.player);
    if (slots.length) return [...new Set(slots)].map(id => own(game.charMap, id)).filter(Boolean);
    const owners = new Set(game.stats.filter(stat => stat.growth).map(stat => statOwner(game, stat)).filter(Boolean));
    const students = cast.filter(c => owners.has(c.id));
    return students.length ? students : cast;
  }

  function effectOwner(game, effect) {
    return effect.target.startsWith("aff.") ? effect.target.slice(4)
      : statOwner(game, own(game.statMap, effect.target.replace(/^stat\./, "")));
  }

  function effectsForStudent(game, effects, studentId) {
    if (!studentId) return effects;
    return effects.filter(effect => {
      const owner = effectOwner(game, effect);
      return !owner || owner === studentId;
    });
  }

  function commandForStudent(game, cmd, studentId) {
    if (!cmd || !studentId) return cmd;
    const owners = cmd.effects.map(e => effectOwner(game, e));
    if (owners.some(Boolean) && !owners.includes(studentId)) return null;
    const index = trainingStudents(game).findIndex(c => c.id === studentId);
    if (index < 0) return null;
    const slots = game.config.slot_characters || [];
    const slotIndex = slots.indexOf(studentId);
    const studentSlot = (slotIndex < 0 ? index : slotIndex) + 1;
    return { ...cmd, studentSlot, effects: cmd.effects.filter((e, i) => !owners[i] || owners[i] === studentId) };
  }

  function commandState(game, st, cmd) {
    if (!cmd || !check(game, st, cmd.visible, cmd.id + ":visible", cmd.studentSlot)) return { visible: false };
    if (!check(game, st, cmd.unlock, cmd.id + ":unlock", cmd.studentSlot)) return { visible: true, enabled: false, reason: cmd.lock_text || "未解放" };
    return { visible: true, enabled: true };
  }

  function pickScene(game, st, ids, counterKey) {
    const list = ids.filter(id => game.sceneMap[id]);
    if (!list.length) return null;
    const n = own(st.cmdCount, counterKey) || 0;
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
      if (ev.once && own(st.seen, ev.id)) continue;
      if (!test(game, st, ev.condition)) continue;
      st.fired.push(ev.id);
      st.seen[ev.id] = (own(st.seen, ev.id) || 0) + 1;
      const r = applyEffects(game, st, ev.effects, { variance: false });
      mergeDeltas(deltas, r.deltas);
      const media = resolveMedia(game, st, ev.media_url);
      if (!ev.full_video) unlock(st, media);
      if (ev.log) st.log.unshift(`${st.turn}${game.config.turn_label}：${fillText(game, st, ev.log)}`);
      // 見出しと本文は、このイベントの効果を適用した直後の値で展開する（同じ回の後のイベントの効果を混ぜない）
      queue.push({ type: "event", id: ev.id, deltas: r.deltas, media, title: fillText(game, st, ev.title), text: fillText(game, st, ev.text) });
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
    return Math.min(c.level_max, 1 + Math.floor((own(st.cmdCount, cmd.id) || 0) / c.level_every));
  }

  // Lv の倍率 1 + (Lv-1)×level_rate。level_rate の小数の桁までで丸め、計算の誤差（1+2×0.1=1.2000000000000002）だけを消す。
  // Excel で指定した桁（0.049999999999999）は丸めない。計算と表示の両方にこの値を使う
  function levelRate(lv, r) {
    const v = 1 + (lv - 1) * r;
    const m = String(r).match(/^-?\d*\.?(\d*)$/);
    if (!m) return v; // 1e-7 のような指数表記は、そのまま
    const p = Math.pow(10, Math.min(15, m[1].length));
    return Math.round(v * p) / p;
  }

  // そのコマンド・パラメータに今かかる倍率（Lv と bonuses シート）
  function factorsFor(game, st, cmd, statId) {
    const out = [];
    const lv = commandLevel(game, st, cmd);
    if (lv > 1 && game.config.level_rate) out.push({ label: `Lv.${lv}`, rate: levelRate(lv, game.config.level_rate) });
    (game.bonuses || []).forEach(b => {
      // target は パラメータID・コマンドID のどちらか。stat.ID・cmd.ID で片方だけを指定できる
      if (b.target.length && !b.target.some(t => t === statId || t === cmd.id || t === "stat." + statId || t === "cmd." + cmd.id)) return;
      if (check(game, st, b.condition, "bonus:" + b.id + b.condition, cmd.studentSlot)) out.push({ label: b.label, rate: b.rate });
    });
    return out;
  }

  const isGain = (game, e) => {
    const def = game.statMap[e.target.replace(/^stat\./, "")];
    return !!(def && def.growth && e.op === "add" && e.value > 0);
  };
  // 倍率の積の誤差（100×1.025=102.49999999999999）で四捨五入がずれないよう、条件式の比較と同じく小数9桁にそろえてから丸める
  const gainValue = (base, factors) => Math.round(fix(factors.reduce((v, f) => v * f.rate, base)));

  function failRisk(game, st, cmd) {
    const ast = compile(cmd.risk);
    return ast ? clamp(Math.round(fix(evalAst(ast, makeGetter(game, st, cmd.id + ":risk", cmd.studentSlot)))), 0, 100) : 0;
  }

  // 実行前の予測。乱数は使わないので、画面に何度出しても結果は変わらない
  function preview(game, st, cmd) {
    const items = [];
    cmd.effects.forEach((e, idx) => {
      if (!isGain(game, e)) return;
      const key = e.target.replace(/^stat\./, "");
      const factors = factorsFor(game, st, cmd, key);
      // idx: 効果式の中の位置（画面で、大きな数値に使った効果を特定するため）
      items.push({ key, base: e.value, factors, value: gainValue(e.value, factors), idx });
    });
    return { level: commandLevel(game, st, cmd), risk: items.length ? failRisk(game, st, cmd) : 0, items };
  }

  // opt.deferEvents: after の判定をここで行わない。呼ぶ側がコマンドの会話を流した後に afterEvents を呼ぶ
  function runCommand(game, st, cmdId, opt) {
    const original = game.commandMap[cmdId];
    if (!original) throw new Error("コマンドがありません: " + cmdId);
    const cmd = commandForStudent(game, original, opt?.studentId);
    if (!cmd) throw new Error(`「${original.name}」はこの生徒には使えません`);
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
      // 倍率は小数2桁（画面の式と同じ値）。丸めで設定の範囲（±v）の外に出ないよう、範囲の内側の2桁に収める
      if (v) factors.push({ label: "ゆらぎ", rate: clamp(Math.round((1 - v + rand(st) * v * 2) * 100) / 100, Math.ceil(fix((1 - v) * 100)) / 100, Math.floor(fix((1 + v) * 100)) / 100) });
      return { key: it.key, base: it.base, factors, value: gainValue(it.base, factors) };
    });
    const before = Object.assign({}, st.stats);
    let gi = 0;
    const effects = cmd.effects.map(e => (isGain(game, e) ? { target: e.target, op: "add", value: breakdown[gi++].value } : e));

    st.cmdCount[cmd.id] = (own(st.cmdCount, cmd.id) || 0) + 1;
    const deltas = {};
    const applied = applyEffects(game, st, effects);
    mergeDeltas(deltas, applied.deltas);
    const after = Object.assign({}, st.stats);
    const rankUps = game.stats.filter(s => s.growth && after[s.id] > before[s.id] && rankOf(game, after[s.id], s.max, s.min) !== rankOf(game, before[s.id], s.max, s.min))
      .map(s => ({ id: s.id, from: rankOf(game, before[s.id], s.max, s.min), to: rankOf(game, after[s.id], s.max, s.min) }));
    const effTxt = Object.keys(deltas).filter(k => deltas[k]).map(k => `${labelOf(game, k)}${deltas[k] > 0 ? "+" : ""}${deltas[k]}`).join("、");
    st.log.unshift(`${st.turn}${game.config.turn_label}：${cmd.name}（${effTxt || "変化なし"}）`);
    const media = resolveMedia(game, st, cmd.media_url);
    unlock(st, media);
    const queue = [];
    const sceneId = pickScene(game, st, cmd.scenes, cmd.id);
    if (sceneId) queue.push({ type: "scene", id: sceneId, media });
    // コマンドの効果に end:ID があれば、イベント判定をせずにその結末へ進む
    const evs = applied.signals.end ? { queue: [], deltas: {}, endId: applied.signals.end }
      : opt && opt.deferEvents ? { queue: [], deltas: {}, endId: null } : afterEvents(game, st);
    const result = { outcome, breakdown, deltas: Object.assign({}, deltas), before, after, rankUps };
    return { command: cmd, media, deltas, result, queue: queue.concat(evs.queue), eventDeltas: evs.deltas, endId: evs.endId };
  }

  // 選択肢つきイベントで、条件に合う選択肢が1つも無かった時に、残りのイベントを判定する
  function skipChoice(game, st, eventId) {
    const ev = game.eventMap[eventId];
    const endId = bodyEnd(ev);
    if (endId) return { queue: [], deltas: {}, endId };
    return collectEvents(game, st, (ev && ev.timing) || "after");
  }

  // イベント本体の end:ID（無ければ null）
  function bodyEnd(ev) {
    const e = ev && ev.effects.find(x => x.target === "end");
    return e ? e.value : null;
  }

  // ターン開始時のイベントを判定する（ゲーム開始の第1ターンと、ターンが進んだ時）
  function startTurn(game, st) {
    st.fired = [];
    st.peekSeed = st.rngSeed;
    return collectEvents(game, st, "turn_start");
  }

  function afterEvents(game, st) {
    return collectEvents(game, st, "after");
  }

  function choose(game, st, eventId, choiceIndex) {
    const ev = game.eventMap[eventId];
    const ch = ev && ev.choices[choiceIndex];
    if (!ch) throw new Error("選択肢がありません");
    st.flags["choice_" + eventId] = choiceIndex + 1;
    const keepAt = st.endAt;
    const r = applyEffects(game, st, ch.effects, { variance: false });
    if (bodyEnd(ev)) st.endAt = keepAt; // 結末は本体の end: なので、到達ターンも本体の時点のまま
    if (ch.log) st.log.unshift(`${st.turn}${game.config.turn_label}：${fillText(game, st, ch.log)}`);
    const queue = [];
    if (ch.scene && game.sceneMap[ch.scene]) queue.push({ type: "scene", id: ch.scene, media: "" });
    let endId = bodyEnd(ev) || r.signals.end || null;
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
    if (st.turn + 1 > game.config.max_turn) { st.turn = Math.min(st.turn, game.config.max_turn); return finish(game, st, pickEnding(game, st)); }
    st.turn++;
    const start = startTurn(game, st);
    // 開始イベントの end: は、そのキューを見せ終えてから endTurn(game, st, endId) で確定する
    if (start.endId) return { over: false, queue: start.queue, endId: start.endId };
    return { over: false, queue: start.queue };
  }

  // 開始イベントの効果（turn:+1 など）で最終ターンを越えた時、そのキューを見せ終えてから呼ぶ。
  // 最終ターンの番号にそろえて通常の結末を決める（越えていなければ null）
  function settleTurn(game, st) {
    if (st.over || st.turn <= game.config.max_turn) return null;
    st.turn = game.config.max_turn;
    return finish(game, st, pickEnding(game, st));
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
    // end: で決まった結末は、end: を処理した時のターン。最終ターンを越えて決まった結末は今のターン
    const at = Number.isInteger(st.endAt) ? st.endAt : st.turn;
    delete st.endAt;
    st.turn = Math.max(1, Math.min(at, game.config.max_turn));
    st.ending = ending ? ending.id : null;
    // 到達ターン。この後に再生するイベント・結末の会話でターンが動いても、クリア記録と {turn} はこの値で扱う
    return { over: true, ending, queue: [], turn: st.turn };
  }

  function labelOf(game, key) {
    if (key.startsWith("aff.")) { const c = game.charMap[key.slice(4)]; return c ? `${c.name}の${game.config.affection_label}` : key; }
    return game.statMap[key] ? game.statMap[key].name : key;
  }

  // 次に来る「ターン指定イベント」を探して目標として見せる（turn==N を含む条件）
  function upcomingGoals(game, st, limit) {
    const out = [];
    game.events.forEach(ev => {
      if (!ev.goal) return;
      if (ev.once && own(st.seen, ev.id)) return;
      const m = String(ev.condition).match(/turn\s*==?\s*(\d+)/);
      const t = m ? parseInt(m[1], 10) : null;
      if (t !== null && t < st.turn) return;
      out.push({ turn: t, text: fillText(game, st, ev.goal), id: ev.id });
    });
    out.sort((a, b) => (a.turn == null ? 1e9 : a.turn) - (b.turn == null ? 1e9 : b.turn));
    const seenTurn = {};
    return out.filter(g => { const k = g.turn + g.text; if (seenTurn[k]) return false; seenTurn[k] = 1; return true; }).slice(0, limit || 3);
  }

  // 最小〜最大のどこにいるか（0〜1）。最小=最大の固定値は満タンとして扱う（0/0 で NaN にしない）
  function ratioOf(value, min, max) {
    const lo = Number(min) || 0;
    return max > lo ? clamp((value - lo) / (max - lo), 0, 1) : 1;
  }

  function rankOf(game, value, max, min) {
    const ranks = game.config.ranks;
    const lo = Number(min) || 0, n = ranks.length;
    if (!(max > lo)) return ranks[n - 1]; // 固定値は満タン
    if (value <= lo) return ranks[0];
    const step = (max - lo) / n;
    // 各ランクの下限（境界の値）と直接くらべる。境界の計算で生じる丸め誤差（数単位の最小桁）だけを許し、境界の手前の値は上げない
    for (let k = n - 1; k > 0; k--) {
      const b = lo + (max - lo) * k / n;
      if (value >= b - Math.min(Math.max(Math.abs(b), Math.abs(lo), Math.abs(max)) * Number.EPSILON * 4, step / 4)) return ranks[k]; // 許容差はランクの間隔をまたがない
    }
    return ranks[0];
  }

  // 長いセリフを「1ページ = maxLines 行 × perLine 文字（全角換算）」に分ける。句読点の後ろで切る
  function paginate(text, perLine, maxLines) {
    const width = ch => (ch.charCodeAt(0) >= 0x2000 || "MWmw@%".includes(ch) ? 1 : /[A-Z]/.test(ch) ? 0.75 : 0.55);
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
    tokenize, parse, compile, evalAst, collectIds, parseEffects, settleTurn,
    newState, test, applyEffects, fillText, commandState, statOwner, trainingStudents, commandForStudent, effectsForStudent,
    runCommand, afterEvents, choose, skipChoice, startTurn, check, endTurn, pickEnding, collectEvents, resolveMedia,
    topStat, phaseOf, phasesInPlay, labelOf, upcomingGoals, rankOf, ratioOf, levelRate, gainValue, statNext,
    util: { clamp, num, truthy, splitList }
  };
  root.SimCore = SimCore;
  if (typeof module !== "undefined" && module.exports) module.exports = SimCore;
})(typeof window !== "undefined" ? window : globalThis);
