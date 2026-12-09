"""サーバー側のチェック（沖縄県内の座標・登録できるメールアドレス）。

フロントの front/js/okinawa-area.js・front/js/email-policy.js、
データベースの supabase/okinawa_only.sql・supabase/email_domain_check.sql と同じ内容です。
変えるときは全部そろえてください。
"""

ALLOWED_EMAIL_DOMAINS = frozenset({
    # 学校
    "kbc.stu.ac.jp", "kbcgroup.ac.jp",
    # Google
    "gmail.com", "googlemail.com",
    # Yahoo!
    "yahoo.co.jp", "ymail.ne.jp",
    # Apple
    "icloud.com", "me.com", "mac.com",
    # Microsoft
    "outlook.com", "outlook.jp", "hotmail.com", "hotmail.co.jp", "live.jp",
    # 携帯会社
    "docomo.ne.jp", "au.com", "ezweb.ne.jp", "softbank.ne.jp", "i.softbank.jp",
    "ymobile.ne.jp", "rakumail.jp",
})


def email_domain(email: str) -> str:
    value = (email or "").strip().lower()
    return value.rsplit("@", 1)[1] if "@" in value[1:] else ""


def is_allowed_email(email: str) -> bool:
    return email_domain(email) in ALLOWED_EMAIL_DOMAINS


def is_okinawa(latitude: float, longitude: float) -> bool:
    """北緯24.0〜27.2°・東経122.9〜131.4°。辺戸岬より東で北緯26.95°より北（奄美群島＝鹿児島県）は除く。"""
    if not (24.0 <= latitude <= 27.2 and 122.9 <= longitude <= 131.4):
        return False
    return not (longitude >= 128.33 and latitude > 26.95)
