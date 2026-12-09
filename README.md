# おきとーーーーーーく

沖縄県民向けのローカルSNSです。フロントは静的HTML/JavaScript、データとログインは Supabase、
サーバー側の補助APIは FastAPI（`back/app/`）です。

## フォルダ構成

```
index.html          … トップ（ログイン画面へ移動）
front/html/         … 画面（home / search / community / messages / profile など）
front/js/           … 画面のスクリプト（common-header.js = 全ページ共通のメニュー、supabase.js = 公開用URL・Publishable key）
front/css/          … スタイル
images/             … 画像（WebP / SVG）
supabase/setup.sql  … データベース設定（★実行するSQLはこれ1本だけ）
back/app/           … FastAPI（/api/health, /api/me, /api/geocode、保存API〈writes.py〉と静的配信）
docs/deploy-sakura-vps.md … さくらのVPSで動かす手順
back/tests/         … APIのテスト
dev_server.py       … ローカル確認用サーバー（http://127.0.0.1:5501/home）
docs/               … デザインメモ
```

## データベースの準備

1. Supabase でバックアップを取ります。
2. SQL Editor に `supabase/setup.sql` を全部貼り付けて実行します。
   - 何度実行しても安全です（既存データは消しません）。
   - 実行のたびに、対象テーブルのRLSポリシーを作り直します。
3. 以前の `back/*.sql`（security_upgrade.sql など）は統合済みなので、**今後は実行しないでください**。

## ローカルで動かす

### 画面だけ確認する（Python だけでOK）

```
python dev_server.py
```

ブラウザで http://127.0.0.1:5501/home を開きます（`/login` `/community` などの短いURLが使えます）。

### FastAPI で動かす（本番と同じ形）

```
python -m venv venv
venv\Scripts\activate          # Mac/Linux は source venv/bin/activate
pip install -r back/requirements.txt
copy back\.env.example back\.env   # 初回のみ。値を入れる
uvicorn back.app.main:app --reload --port 8000
```

http://localhost:8000/ を開くとログイン画面に移動します。`.env` や `supabase/` は配信されません。

テスト: `python -m pytest back/tests`

`file://` でHTMLを直接開くと ES Modules の制限で動きません。必ずサーバー経由で開いてください。

## 公開前に残っている作業

- 全画面を複数アカウント（一般ユーザー2人＋コミュニティ所有者）で実機確認する
- Storage の画像は公開バケットです。「自分のみ」の投稿に付けた画像もURLを知っていれば見られます
- 通報（`reports` / `post_reports`）を管理者が確認・処理する画面がまだありません
- ブロックしたユーザーの投稿をタイムラインで非表示にする処理はまだありません（DMは送れなくなります）
- `notifications` の作成ポリシー（本人が actor なら誰にでも作れる）は、
  DB側に通知作成トリガーがある可能性を考えて変更していません。アプリからは使っていません
- 安全センター（`front/html/home/safety.html`）は画面内のどこからもリンクされていません
- メニューの項目を変えるときは `front/js/common-header.js` の `SIDE_ITEMS` / `NAV_ITEMS` だけを直せば全ページに反映されます（大きさ・文字は `front/css/nav-fixed.css`）
