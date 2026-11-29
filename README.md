# SIM ENGINE — Excel で中身を差し替えられる育成シミュレーション

HTML / CSS / JavaScript だけで動く育成シミュレーションの汎用エンジン。
登場人物・パラメータ・コマンド・イベント・選択肢・会話・エンディング・素材URLはすべて **Excel（data/game.xlsx）** で決まる。
Excel を差し替えれば、まったく別のゲームになる。

## 起動

| 方法 | 手順 | Excel の読み込み |
|---|---|---|
| おすすめ | `start.bat` をダブルクリック（Python が必要） | `data/game.xlsx` を自動で読む |
| ファイルを直接開く | `index.html` をダブルクリック | 同梱サンプルで起動。タイトルの「ゲームデータ」から Excel をドラッグ＆ドロップ |

一度読み込んだ Excel はブラウザに保存され、次回もそのデータで起動する（「同梱サンプルに戻す」で解除）。

## フォルダ

```
index.html          画面の枠（ゲーム固有の内容は書かない）
css/style.css       デザイン（色は Excel の config で変わる）
js/core.js          エンジン：条件式・効果式・進行・エンディング判定（DOM に依存しない）
js/loader.js        Excel → ゲームデータへの変換と点検
js/media.js         動画・画像の表示、素材が無い時の代わりの絵
js/fx3d.js          Three.js の背景（漂う立体・花びら・紙吹雪）
js/app.js           画面と進行（GSAP でアニメーション）
vendor/             Three.js r149 / GSAP 3.12 / SheetJS 0.20（オフラインでも動くよう同梱）
data/game.xlsx      ゲームデータ（編集するのはこれ）
data/sample-data.js 同じ内容を埋め込んだもの（file:// 用。tools/build_sample.py が作る）
media/              動画・画像・音声を置く
tests/core.test.js  エンジンとデータの検証（node tests/core.test.js）
```

## Excel のシート

| シート | 1行 = | 主な列 |
|---|---|---|
| config | 設定1項目 | title, max_turn, turn_label, start_money, player, save_key, 色, title_media, bgm_url, 暦・育成の設定（下の表） |
| stats | パラメータ1つ | id, name, color, min, max, initial, growth（育成対象なら1） |
| characters | 人物1人 | id, name, role, is_player, image_url（顔）, stand_url（立ち絵）, color, has_affection ＋ **自由な列**（年齢・身長・血液型・好き・嫌い…はそのままプロフィールに出る） |
| commands | 毎ターンの行動 | effects, cost, unlock, lock_text, scenes（\|区切り）, media_url, risk, ui |
| events | イベント | timing, condition, once, priority, tag, title, text, media_url, effects, scene, character, style, stamp, goal, ui |
| bonuses | 上がり幅の倍率1つ（無くてもよい） | id, label, condition, rate, target |
| choices | イベントの選択肢 | event_id, label, condition, effects, scene |
| scenes | 会話1行 | scene_id（空欄=上と同じ）, speaker（人物ID or 名前 or 空欄=地の文）, text, media_url |
| endings | エンディング | priority, condition（空欄=受け皿）, title, text, media_url, scene, forced_only, grade |
| 素材一覧 / 使い方 | （読み込まない） | 置くべきファイルの一覧と書き方のメモ |

各シートの1行目は列名（変えない）、2行目は `#` で始まる説明、3行目からデータ。シート名は日本語（設定・人物・イベント…）でもよい。

### 暦と育成の設定（config）
| key | 意味 | 空欄・0 の時 |
|---|---|---|
| start_month | 暦の開始月。「4月 第1週」の形で表示 | ターン数で表示 |
| turns_per_month | 1か月のターン数 | 4 |
| turns_per_week | 1週の枠数。週に複数回行動する場合は、1か月のターン数をこの値の倍数にする | 1（空欄の時） |
| year_label | 暦の上の見出し（例: 2年生） | turn_en を表示 |
| level_every | 同じコマンドを何回実行すると Lv が上がるか | Lv なし |
| level_rate / level_max | Lv 1つ分の増加（0.05=+5%）/ Lv の上限 | 0.05 / 5 |
| great_rate / great_mult | 大成功の確率（0.12=12%）/ 倍率 | 大成功なし / 1.5 |
| fail_mult | 失敗した時の倍率 | 0（能力が上がらない） |
| variance | 上がり幅の揺らぎ。0 なら画面の計算式どおり | 0.15（空欄の時） |

### 上がり幅の計算
`基本値（effects の +n）× Lv × bonuses で条件が成立した倍率 × 大成功/失敗` を四捨五入する。対象は育成対象（growth=1）のプラス効果だけ。
- `bonuses` の `target` はパラメータIDかコマンドID（カンマ区切り）。空欄はすべて。`label` は画面の計算式に出る。
- `commands` の `risk` は失敗率（%）の式。例 `(30-stam)*3` は体力30未満で失敗が起きる。空欄は失敗しない。
- 行動の後は結果画面（成功・大成功・失敗、数値の変化、ランクアップ）が出る。ランクは config の `ranks`。

### 画面の色調（ui 列）
`commands` と `events` の `ui` に `night` を入れると、その行動・イベントの間は暗赤色の専用画面になり、計算式を大きく表示する。空欄は通常の画面。

### 立ち絵
`stand_url` に背景が透明の縦長 PNG を指定する。無い場合は image_url、それも無ければ色つきの人影を表示する。

### 条件式
`study>=100` / `turn==6 && top>=60` / `slot==2` / `aff.ren>=60 && flag.ren_route` / `seen.collapse>=3` / `cmd.work>=10` / `!flag.x`
使える名前：パラメータID・`turn`・`money`・`top`（育成対象の最大値）・`phase`・`aff.人物ID`・`flag.名前`・`seen.イベントID`（発生回数）・`cmd.コマンドID`（実行回数）・`rand`（0〜99）

### 効果式
`study:+18, stam:-15, money:+3000, aff.ren:+5, flag.ren_route:1, stam:=50, end:burnout`
`+/-` 増減、`=` 代入、`*` 倍、`end:ID` でその場でエンディング。

### 文章の差し込み
`{yui}`→名前、`{ren.height}`→人物の列、`{turn}` `{money}` `{top}` `{top_value}` `{study}` `{aff.ren}`

### 素材
`media/xxx.mp4` のような相対パスか `https://` のURL。mp4/webm/mov は動画、他は画像。
`{phase}` は時期の番号（config の phase_turns で区切る）に置き換わる。
ファイルが無い時は、画面に「置くファイル: media/xxx.mp4」と表示される。ゲームデータ →「素材チェック」で一覧確認できる。

## 別のゲームを作る手順
1. `data/game.xlsx` をコピーして編集（または `tools/build_sample.py` を書き換えて `python tools/build_sample.py`）
2. config の `save_key` を新しい名前にする（セーブが混ざらないように）
3. ゲームデータ画面で読み込み → 点検結果のエラーが 0 件になるまで直す
4. 素材チェックで未配置のファイルを `media/` に置く

## 操作
クリック / Space / Enter：会話・結果画面を進める（長いセリフは自動でページに分かれる）　1〜9：コマンド・選択肢　P 人物 / G ギャラリー / L 記録 / S セーブ / M 音 / Esc 閉じる
