# さくらのVPSで沖トーク（FastAPI）を動かす手順

ゴール：`https://自分のドメイン/` を開くと沖トークのログイン画面が出て、保存は FastAPI 経由になる状態。

```
ブラウザ ──https──▶ nginx（443番）──▶ FastAPI（uvicorn・127.0.0.1:8000）──▶ Supabase
                                         └ 画面のファイル（front/ images/）もここから配信
ブラウザ ──────────────────────────────────────────────▶ Google Maps（地図の表示）
```

- **nginx**：外からの通信を受ける窓口。HTTPS（鍵マーク）もここで担当
- **FastAPI**：沖縄県内チェック・メールのドメインチェックをしてから Supabase に保存
- **HTTPS は必須**です。http のままだと、ブラウザが現在地（GPS）を取らせてくれません

以下、OS は **Ubuntu 24.04**、ログインユーザーは **ubuntu** の例です。
`example.com` は自分のドメインに読み替えてください。

---

## 0. 事前準備（ブラウザでやること）

### さくらのコントロールパネル：パケットフィルター
さくらのVPSは、コントロールパネルの「パケットフィルター」で許可したポートしか外から届きません。最初は SSH（22番）しか許可されていないことがあります。

- 「Web（80/443）」を追加して保存

### お名前.com：DNS
- ドメインの DNS 設定で **Aレコード** を追加：ホスト名は空欄（と `www`）、値は **VPS の IPアドレス**
- 反映まで数分〜数時間かかることがあります。`ping example.com` で VPS の IP が返れば OK

---

## 1. サーバーにログインして、必要なソフトを入れる

```bash
ssh ubuntu@VPSのIPアドレス

sudo apt update && sudo apt upgrade -y
sudo apt install -y python3-venv python3-pip nginx git
```

## 2. 沖トークのファイルを置く

**GitHub を使っている場合**
```bash
cd ~
git clone https://github.com/自分のアカウント/okito-talk.git
```

**zip を手元から送る場合**（手元のパソコンで実行）
```bash
scp okito-talk_fixed5.zip ubuntu@VPSのIPアドレス:~/
```
（サーバーで）
```bash
sudo apt install -y unzip
cd ~ && unzip okito-talk_fixed5.zip
```

→ `/home/ubuntu/okito-talk` ができていれば OK。

## 3. Python の環境を作る

```bash
cd ~/okito-talk
python3 -m venv .venv
.venv/bin/pip install -r back/requirements.txt
```

## 4. 設定ファイル（.env）を作る

```bash
cp back/.env.example back/.env
nano back/.env
```

中身（Supabase の「Project Settings → API」の値）：
```
SUPABASE_URL=https://xxxxxxxx.supabase.co
SUPABASE_KEY=sb_publishable_xxxxxxxx      ← フロントと同じ公開用キー（service_role は入れない）
GOOGLE_GEOCODING_KEY=                     ← 場所検索をGoogleにしたいときだけ（サーバー用キー）
CORS_ORIGINS=                             ← 同じドメインで配信するので空でOK
```

保存したら、ほかの人に読まれないようにします。
```bash
chmod 600 back/.env
```

## 5. まず手で動かしてみる

```bash
.venv/bin/uvicorn back.app.main:app --host 127.0.0.1 --port 8000
```
別のターミナルで SSH して確認：
```bash
curl http://127.0.0.1:8000/api/health
# {"status":"ok","auth_configured":true,...} と出れば成功
```
確認できたら、最初のターミナルで `Ctrl + C` で止めます。

## 6. 自動で起動するようにする（systemd）

```bash
sudo cp deploy/okito-talk.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now okito-talk
sudo systemctl status okito-talk     # active (running) ならOK（q で抜ける）
```
ユーザー名やフォルダが違うときは、`/etc/systemd/system/okito-talk.service` の `User` と各パスを直してください。

## 7. nginx の設定

```bash
sudo cp deploy/nginx-okito-talk.conf /etc/nginx/sites-available/okito-talk
sudo nano /etc/nginx/sites-available/okito-talk     # example.com を自分のドメインに
sudo ln -s /etc/nginx/sites-available/okito-talk /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t                  # "syntax is ok" と出ればOK
sudo systemctl reload nginx
```
→ `http://example.com/` でログイン画面が出れば、ここまで成功。

## 8. HTTPS にする（無料の証明書）

```bash
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d example.com -d www.example.com
```
メールアドレスを聞かれたら入力し、規約に同意します。
→ `https://example.com/` で鍵マークが付けば完成。証明書は自動で更新されます。

### ファイアウォール（ufw）を使っている場合だけ
```bash
sudo ufw allow OpenSSH
sudo ufw allow 'Nginx Full'
```
（**OpenSSH を先に許可**しないと、SSH で入れなくなります）

---

## 9. 外部サービス側の設定（ドメインが決まったら必ず）

### Supabase
- Authentication → URL Configuration
  - **Site URL**：`https://example.com/login`
  - **Redirect URLs**：`https://example.com/**` を追加
  - これを直さないと、確認メールのリンクを押したとき localhost に飛びます
- SQL Editor で、まだなら次の2つを実行
  - `supabase/okinawa_only.sql`
  - `supabase/email_domain_check.sql`

### Google Cloud（Maps のキー）
- 認証情報 → ブラウザ用キー → 「ウェブサイトの制限」に追加
  - `https://example.com/*`
  - `https://www.example.com/*`
- サーバー用キー（GOOGLE_GEOCODING_KEY）を使う場合は、「IPアドレスの制限」に VPS の IP を入れる

---

## 更新するとき（新しいファイルを置いたあと）

```bash
cd ~/okito-talk
git pull                                   # zip の場合は上書きで展開（back/.env は消さない）
.venv/bin/pip install -r back/requirements.txt
sudo systemctl restart okito-talk
```
画面（HTML・JS）だけの変更なら再起動は不要ですが、ブラウザのキャッシュが残ることがあるので、確認するときは `Ctrl + F5`。

## 困ったとき

| 症状 | 見るところ |
|---|---|
| 画面が開かない | `sudo systemctl status okito-talk` と `sudo journalctl -u okito-talk -n 50` |
| 502 Bad Gateway | FastAPI が止まっている → 上と同じ。`.env` の書き間違いが多い |
| ドメインで開けない | DNS の反映待ち／パケットフィルターで 80・443 を許可したか |
| 現在地が取れない | https になっているか |
| 地図が出ない | Google のキーの「ウェブサイトの制限」にドメインを入れたか |
| nginx のエラー | `sudo tail -n 50 /var/log/nginx/error.log` |
