# SIM ENGINE — Excel で中身を差し替えられる育成シミュレーション

HTML / CSS / JavaScript だけで動く育成シミュレーションの汎用エンジン。
登場人物・パラメータ・コマンド・イベント・選択肢・会話・エンディング・素材URLはすべて **Excel（data/game.xlsx）** で決まる。
Excel を差し替えれば、まったく別のゲームになる。

## 起動

| 方法 | 手順 | Excel の読み込み |
|---|---|---|
| おすすめ | `start.bat` をダブルクリック（Python が必要） | `data/game.xlsx` を自動で読む |
| ファイルを直接開く | `index.html` をダブルクリック | 同梱サンプルで起動。管理者モードの「ゲームデータ」から Excel をドラッグ＆ドロップ |

一度読み込んだ Excel はブラウザに保存され、同じブラウザで同じゲーム（同じ URL のフォルダ）を開いた時に、次回もそのデータで起動する。同じサーバーの別のフォルダに置いた別のゲームには使われない（「標準のゲームデータに戻す」で解除し、起動時と同じく `data/game.xlsx`、読めなければ同梱サンプルを使う）。

### 管理者モード（`?admin`）
URL の最後に `?admin` を付けて開くと、設定と制作者向けの表示が出る（例: `http://localhost:8765/index.html?admin`）。

| 表示 | 通常 | `?admin` |
|---|---|---|
| タイトルの「ゲームデータ」（Excel の読み込み・点検・素材チェック・書き方） | 出ない | 出る |
| タイトル右上のデータ状態（DATA OK とファイル名） | 出ない | 出る |
| 「置くファイル」の案内、アルバムのファイル名 | 出ない | 出る |
| 使っていて起きるエラー（セーブできない、読み込めない素材、データを読めずサンプルで起動した、など） | 出る（ファイル名などは出さない） | 出る |

- 画面の表示を分けるだけで、パスワードのような認証ではない。`?admin` を知っている人は誰でも開ける。
- 読み込んだ Excel が保存されるのは、その人のブラウザだけ（同じブラウザなら `?admin` なしで開いてもそのデータで起動する）。全員の内容を変えるには、サーバーの `data/game.xlsx` を差し替える。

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
media/              動画・画像・音声を置く（config / characters / commands / events / scenes / endings に分ける）
tests/core.test.js  エンジンとデータの検証（node tests/core.test.js）
```

## Excel のシート

| シート | 1行 = | 主な列 |
|---|---|---|
| config | 設定1項目 | title, max_turn, turn_label, player, save_key, 色, title_media, bgm_url, 暦・育成の設定（下の表） |
| stats | パラメータ1つ | id, name, color, min, max, initial, growth（育成対象なら1）, character（持ち主の人物ID） |
| player_points | 主人公のポイント1つ（無くてもよい） | id, name, short, color, min, max, initial, description（下の「主人公のポイント」） |
| characters | 人物1人 | id, name, role, is_player, image_url（顔）, stand_url（立ち絵）, portrait_video（選択中の人物動画）, color, has_affection ＋ **自由な列**（年齢・身長・血液型・好き・嫌い…はそのままプロフィールに出る） |
| commands | 毎ターンの行動 | effects, unlock, lock_text, scenes（\|区切り）, media_url, risk, ui |
| events | イベント | timing, condition, once, priority, tag, title, text, media_url, full_video, effects, scene, character, style, stamp, goal, ui |
| bonuses | 上がり幅の倍率1つ（無くてもよい） | id, label, condition, rate, target |
| choices | イベントの選択肢 | event_id, label, condition, effects, scene |
| scenes | 会話1行 | scene_id（空欄=上と同じ）, speaker（人物ID or 名前 or 空欄=地の文）, text, media_url, bg_url（シーンの背景画像） |
| endings | エンディング | priority, condition（空欄=受け皿）, title, text, media_url, scene, forced_only, grade |
| 素材一覧 / 使い方 | （読み込まない） | 置くべきファイルの一覧と書き方のメモ |

選んだ選択肢は `flag.choice_<イベントID>` に番号で記録される。番号は `choices` シートで、その `event_id` の行を上から数えた番号で、条件で隠れる行も数える（1行目が隠れて2行目だけ出た時、画面では「1」、条件式では `flag.choice_route==2`）。効果式でこのフラグに書き込むと点検エラー。

各シートの1行目は列名（変えない）、2行目は `#` で始まる説明、3行目からデータ。シート名は日本語（設定・人物・イベント…）でもよい。

### 暦と育成の設定（config）
| key | 意味 | 空欄・0 の時 |
|---|---|---|
| command_title | コマンド欄の見出し | `今週はどうする？`（「週」は turn_unit） |
| slot_characters | 育成する生徒の人物ID。指定順はコマンド条件の `slot` に対応する | `yui,ren,hikari,kazuki` |
| player_tag | 主人公（player）が話す行で、セリフ枠の名前札に添える目印。主人公はプレイヤー自身の目線なので立ち絵を出さず、名前札を右側に出して区別する | `あなた` |
| start_month | 暦の開始月。「4月 第1週」の形で表示 | ターン数で表示 |
| turns_per_month | 1か月のターン数。入力する場合は1以上の整数（0 は点検エラー） | 4（空欄の時） |
| turns_per_week | 1週の枠数。週に複数回行動する場合は、1か月のターン数をこの値の倍数にする | 1（空欄の時） |
| year_label | 暦の上の見出し（例: 2年生） | turn_en を表示 |
| level_every | 同じコマンドを何回実行すると Lv が上がるか | Lv なし |
| level_rate / level_max | Lv 1つ分の増加（0.05=+5%）/ Lv の上限 | 0.05 / 5 |
| great_rate / great_mult | 大成功の確率（0〜1。0.12=12%。範囲外は点検エラー）/ 倍率 | 大成功なし / 1.5 |
| fail_mult | 失敗した時の倍率 | 0（能力が上がらない） |
| variance | 上がり幅の揺らぎ（0〜1。0.15 で ±15%。範囲外は点検エラー）。0 なら画面の計算式どおり | 0.15（空欄の時） |

### 上がり幅の計算
`基本値（effects の +n）× Lv × bonuses で条件が成立した倍率 × 大成功/失敗` を、小数9桁にそろえてから四捨五入する（100 × 1.025 は +103。倍率は小数9桁より細かい差を区別しない）。対象は育成対象（growth=1）のプラス効果だけ。
- `bonuses` の `target` はパラメータIDかコマンドID（カンマ区切り）。空欄はすべて。同じ ID がパラメータとコマンドの両方にあると両方に掛かる。片方だけにするには `stat.ID`・`cmd.ID` と書く。`label` は画面の計算式に出る。
- `commands` の `risk` は失敗率（%）の式。例 `(30-stam)*3` は体力30未満で失敗が起きる。空欄は失敗しない。
- 行動の後は結果画面（成功・大成功・失敗、数値の変化、ランクアップ）が出る。ランクは config の `ranks`。

### 画面の色調（ui 列）
`commands` と `events` の `ui` に `night` を入れると、その行動・イベントの間は暗赤色の専用画面になり、計算式を大きく表示する。空欄は通常の画面。

### 立ち絵
`stand_url` に背景が透明の縦長 PNG を指定する（置く場所は `media/characters/`）。無い場合は image_url、それも無ければ色つきの人影を表示する。
生徒を選択した時に中央で動画を再生するには、`characters` に `portrait_video` 列を追加し、`media/characters/` に置いた MP4 または WebM の名前を書く。動画は無音でループし、読み込めない場合は立ち絵を表示する。

毎ターン、生徒を選んでからコマンドを実行する。コマンドとその会話では、選んだ生徒に属する効果と共通の効果を適用する。`stats.character` に人物IDを指定すると、パラメータの持ち主を明示できる。コマンドの `slot` 条件は選んだ生徒の番号で評価する。
主人公（config の `player`）はプレイヤー自身の目線なので、立ち絵を出さない。主人公が話す行では、それまで立っている相手がそのまま残る（相手がこちらを見ている状態）。どうしても絵を出したい行だけ、`scenes` の `portrait` に画像を指定する。会話の途中の地の文（speaker が空欄）でも、相手は残る。
セリフ枠では、主人公の行は名前札が右側に出て `player_tag`（既定は「あなた」）が付き、相手の行は左上に顔アイコンが出る。

### 主人公のポイント（player_points シート）
信頼ポイント・経験値など、主人公自身が持つポイントをシナリオごとに決める。1行が1ポイントで、名前・数・初期値・上限はシナリオ（Excel）ごとに自由に変えられる。「資金」は効果式や条件式で使え、上部には表示しない。生徒などの育成パラメータ（stats）とは別物で、ランク・Lv・失敗率の対象にはならない。
- 画面上部（暦と見出しの右）に、`name` と値を常に表示する。1件も無ければ表示しない。多い時は欄の中で横にスクロールする。
- 主人公がためるのは、ここで設定したポイントだけ。お金（所持金・費用）の仕組みは無い。行動でポイントを消費するときは、効果式に `trust:-5`、解放条件（unlock）に `trust>=5` と書く。
- 効果式で増減する（`trust:+5`、`exp:+12`）。条件式で使える（`trust>=10`）。
- `events` の `condition` に `trust>=10` と書くと、ポイントがたまった時にイベントが起きる。`once` を 1 にすると1回だけ。
- `id` は stats・人物の id・予約語（turn, top など）と重ねない（重なると点検エラー）。主人公のポイントは小数6桁まで持つので、min・max・initial と効果式の値も小数6桁以内にする（7桁以上は点検エラー）。min・max・initial は数値で、最小 ≦ 初期値 ≦ 最大にする（違うと点検エラー）。
- 古い Excel に残っている `start_money` `money_label` などの設定は使われない（点検で注意が出る）。`money:` の効果と commands の `cost` 列はエラーになる。

### 条件式
`study>=100` / `turn==6 && top>=60` / `slot==2` / `aff.ren>=60 && flag.ren_route` / `seen.collapse>=3` / `cmd.work>=10` / `!flag.x`
使える名前：パラメータID・主人公のポイントID・`turn`・`top`（育成対象の最大値）・`phase`・`aff.人物ID`・`flag.名前`・`seen.イベントID`（発生回数）・`cmd.コマンドID`（実行回数）・`rand`（0〜99）
イベント・コマンドの id は半角英数字と `_` だけにする（`visit-west` は `seen.visit - west` と読まれるため点検エラー）。範囲は `0<=trust && trust<10` のように `&&` でつなぐ（`0<=trust<10` のように比較を続けて書くと点検エラー）。

`rand` は、コマンドの表示・解放・失敗率・倍率と選択肢の条件では、同じターンの間は同じ値になる（画面を操作しても変わらない）。

同じ判定回で続けて起きるイベントは、会話（scene）を見せる前にまとめて条件を調べる。そのため、会話の効果は同じ回の他のイベントの条件には反映されない。
`turn_start` のイベントは、第1ターン（導入会話の後）にも起きる。エンディングの条件の `turn` は、通常終了では最終ターンの番号（`max_turn`）。開始イベントの効果（`turn:+1` など）で最終ターンを越えた場合は、イベントを表示した後、最終ターンの番号で結末を判定する。
エンディングには、`condition` が空欄で `forced_only` が 0 の受け皿が1件必要。
条件欄の `0` は常に不成立、空欄は常に成立。`turn` `slot` `top` `phase` `max_turn` `rand` はパラメータの id に使えない。
コマンドの会話の効果は、その行動の `after` イベントの条件に反映される。
行があるシートでは、次の列名が1行目に必要（無いと点検エラー）：config の key・value、commands の effects、choices の event_id、events と endings の condition。英語名と日本語名の同じ種類のシート（events と イベント など）を両方置くと点検エラー。どのシートでも、1行目に同じ列名を2つ書くと点検エラー。通常終了用のエンディング（condition が空欄で forced_only が 0）は1件だけにする（2件以上は点検でエラー。列名 condition の誤記で全行が空欄になった時もこれで分かる）。
イベント本体の `effects` に `end:ID` があると、そのイベントの後は他のイベントを調べず、指定の結末へ進む。1つの `effects` の欄に書ける `end:` は1件まで（2件以上は点検でエラー）。

### 効果式
`study:+18, stam:-15, trust:+5, aff.ren:+5, flag.ren_route:1, stam:=50, end:burnout`
`+/-` 増減、`=` 代入、`*` 倍、`end:ID` でその場でエンディング。
`goto:` は使えない（点検でエラー）。会話はコマンドの `scenes` 列、イベント・選択肢の `scene` 列で指定する。

### 文章の差し込み
`{yui}`→名前、`{ren.height}`→人物の列、`{turn}` `{top}` `{top_value}` `{study}` `{aff.ren}`
人物の id も半角英字か `_` で始め、半角英数字と `_` だけにする（`aff.ren` のように `.` を含むと差し込みを横取りするため点検エラー）。人物の id に `turn` `phase` `max_turn` `top` `top_value` は使えない（本文に人物名が出てしまうため点検でエラー）。ポイントの id にも `top_value` は使えない。`__proto__` はどの名前にも使えない。`constructor`・`toString`・`valueOf` など JavaScript の組み込みの名前も、どのシートの id にも使えない（点検エラー）。

### 素材
**Excel にはファイル名だけを書く**。`media/` の中の、書いたシートと同じ名前のフォルダから読む。mp4/webm/mov は動画、他は画像。

| 書くシート | 列・項目 | ファイルを置く場所 |
|---|---|---|
| config | title_media / default_media / bgm_url | `media/config/` |
| characters | image_url / stand_url / portrait_video | `media/characters/` |
| commands | media_url | `media/commands/` |
| events | media_url | `media/events/` |
| scenes | media_url / bg_url / portrait | `media/scenes/` |
| endings | media_url | `media/endings/` |

`会話` のように日本語のシート名を使う場合も、置き場所は表の英語名のフォルダ（`会話` シートの素材は `media/scenes/`）。

例：`scenes` の `media_url` に `talk_01.mp4` と書くと、`media/scenes/talk_01.mp4` を読む。フォルダの中をさらに分ける場合は `intro/talk_01.mp4` のように書く。
`scenes` の同じ欄に `talk_01.mp3` と書くと、その行のセリフと一緒に音声が流れる。音を聞くにはゲーム内の「音 ON」を使う。長いセリフが複数ページに分かれても再生を続け、次の行に進むと止まる。
`media/…` で始まる指定と `https://` のURLは、書いたとおりに使う。パソコン上の場所（`C:\…`）は使えない。
`scenes` の `bg_url` に `classroom.jpg` のようなファイル名を書くと、`media/scenes/` から同じ `scene_id` の最初の指定をシーン全体に使う。画像が読み込めない場合や指定がない場合は `config.default_media` を使う。動画が指定された行は動画が優先され、次の行に動画の指定がなければ背景に戻る。`bg_url` が空欄のシーンでは、`media_url` の画像もその行の背景に使える。
イベント外の会話では、`scenes` の `media_url` に指定した動画は1回だけ再生し、最後のコマで止まる。「次へ」で行を進めたときは、次の行に指定された動画または背景が表示される。同じ動画を次の行に書くと最初から再生する。コマンドなどの背景動画は繰り返し再生する。
イベント本体やイベント会話に動画を指定すると、説明カードを挟まず、ゲームの動画枠で1回再生する。操作バーで一時停止・再開でき、専用ボタンで10秒ずつ進めたり戻したりできる。イベント本体の動画は会話の前、会話の動画は該当するセリフの前に再生する。再生中は BGM を止め、終了後に会話へ戻る。途中で進むには「動画をスキップ」ボタンを使う。読み込めない動画や映像のないファイルは、通知して先へ進む。
アルバムには、イベント本体・イベント会話・イベントの選択肢から続く会話の動画を収録する。イベント内で再生が始まると解放される。
場面の動画は次の場面に持ち越さない。会話が終わると会話の前の背景に、イベントが終わるとイベントの前の背景に、行動が終わると通常の背景（`default_media`）に戻る。
タイトル画面では背景動画の上に立ち絵を重ねる。プレイ画面でも背景動画の上に会話の立ち絵と左右の顔画像を表示する。
`{phase}` は時期の番号（config の phase_turns で区切る）、`{turn}` は素材を表示する時のターン番号に置き換わる。使えるのは **commands・events・scenes・endings の `media_url` だけ**で、config の素材・人物画像・portrait には実際のファイル名を書く。
`{turn}` を使った指定は、素材チェックには全ターン分が並び、アルバムでは1項目として数える（`max_turn` は10000まで）。
ファイルが無い時、管理者モードでは画面に「置くファイル: media/xxx.mp4」と表示される。ゲームデータ →「素材チェック」で一覧確認できる。

## 別のゲームを作る手順
1. `data/game.xlsx` をコピーして編集（または `tools/build_sample.py` を書き換えて `python tools/build_sample.py`）
2. config の `save_key` を新しい名前にする（セーブが混ざらないように）
3. 管理者モード（URL の最後に `?admin`）のゲームデータ画面で読み込み → 点検結果のエラーが 0 件になるまで直す
4. 素材チェックで「読み込めません」と出たファイルは、ファイル名と、表示された `media/` 内の置き場所と、対応形式（ブラウザで再生できる形式か）を確認する

## 操作
クリック / Space / Enter：会話・結果画面を進める（長いセリフは自動でページに分かれる）　1〜9：コマンド・選択肢　P 人物 / G ギャラリー / L 記録 / S セーブ / M 音 / Esc 閉じる
