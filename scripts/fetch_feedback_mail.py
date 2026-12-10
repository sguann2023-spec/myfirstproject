#!/usr/bin/env python3
"""通过 IMAP 拉取 feedback 邮箱邮件（.eml + 附件 + 正文），供崩溃日志分析。"""
import argparse
import email
import imaplib
import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone
from email import policy
from email.utils import parsedate_to_datetime
from pathlib import Path

DEFAULT_HOST = "imap.exmail.qq.com"
DEFAULT_PORT = 993
DEFAULT_CONFIG = "~/.config/wecom-mail/feedback.env"
DEFAULT_OUT = "~/.local/share/wecom-feedback-mail"


def load_config(path):
    cfg = {}
    p = Path(path).expanduser()
    if p.exists():
        for line in p.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            cfg[k.strip()] = v.strip().strip('"').strip("'")
    return cfg


def safe_name(name, fallback):
    name = os.path.basename(name or "").strip()
    name = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", name)
    return name or fallback


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--config", default=DEFAULT_CONFIG, help="凭据文件路径（user= / password=）")
    ap.add_argument("--host", default=DEFAULT_HOST)
    ap.add_argument("--port", type=int, default=DEFAULT_PORT)
    ap.add_argument("--days", type=int, default=7, help="拉取最近 N 天的邮件")
    ap.add_argument("--limit", type=int, default=50, help="单次最多处理邮件数")
    ap.add_argument("--out", default=DEFAULT_OUT, help="邮件落地目录")
    ap.add_argument("--mark-seen", action="store_true", help="拉取后标记已读")
    ap.add_argument("--refetch", action="store_true", help="忽略本地去重索引重新拉取")
    args = ap.parse_args()

    cfg = load_config(args.config)
    user = os.environ.get("FEEDBACK_IMAP_USER") or cfg.get("user")
    password = os.environ.get("FEEDBACK_IMAP_PASS") or cfg.get("password")
    if not user or not password:
        print(f"缺少凭据：请在 {args.config} 写入 user=邮箱地址 和 password=客户端专用密码，"
              f"或设置环境变量 FEEDBACK_IMAP_USER / FEEDBACK_IMAP_PASS", file=sys.stderr)
        return 2

    out = Path(args.out).expanduser()
    (out / "eml").mkdir(parents=True, exist_ok=True)
    (out / "attachments").mkdir(parents=True, exist_ok=True)
    index_path = out / "index.json"
    index = json.loads(index_path.read_text(encoding="utf-8")) if index_path.exists() else {}

    since = datetime.now(timezone.utc) - timedelta(days=args.days)
    conn = imaplib.IMAP4_SSL(args.host, args.port)
    try:
        conn.login(user, password)
        conn.select("INBOX")
        typ, data = conn.uid("search", None, "ALL")
        if typ != "OK":
            print(f"搜索失败: {typ}", file=sys.stderr)
            return 1
        uids = data[0].split()
        # exmail 忽略 SEARCH 条件，且 UID 顺序与邮件日期顺序不一致（新邮件可能落在旧 UID 段），
        # 因此先批量取 Date 头再按日期筛选，不能按 UID 尾部截断。
        candidates = []
        for i in range(0, len(uids), 500):
            chunk = uids[i:i + 500]
            typ, hd = conn.uid("fetch", b",".join(chunk),
                               "(BODY.PEEK[HEADER.FIELDS (DATE MESSAGE-ID)])")
            if typ != "OK":
                continue
            for part in hd:
                if not isinstance(part, tuple):
                    continue
                m = re.search(rb"UID (\d+)", part[0])
                if not m:
                    continue
                head = email.message_from_bytes(part[1], policy=policy.default)
                mid = (head.get("Message-ID") or "").strip() or f"uid-{m.group(1).decode()}"
                if mid in index and not args.refetch:
                    continue
                try:
                    date = parsedate_to_datetime(head.get("Date"))
                except (TypeError, ValueError):
                    continue
                if date.tzinfo is None:
                    date = date.replace(tzinfo=timezone.utc)
                if date < since:
                    continue
                candidates.append((date, m.group(1)))
        candidates.sort(key=lambda item: item[0], reverse=True)
        if args.limit:
            candidates = candidates[:args.limit]
        fetched = 0
        for date, uid in candidates:
            typ, msgdata = conn.uid("fetch", uid, "(RFC822)")
            if typ != "OK" or not msgdata or msgdata[0] is None:
                continue
            raw = msgdata[0][1]
            msg = email.message_from_bytes(raw, policy=policy.default)
            mid = (msg.get("Message-ID") or "").strip() or f"uid-{uid.decode()}"
            if mid in index and not args.refetch:
                continue
            uid_s = uid.decode()
            stamp = date.astimezone().strftime("%Y%m%d-%H%M%S")
            subject = str(msg.get("Subject") or "(无主题)")
            sender = str(msg.get("From") or "")

            eml_path = out / "eml" / f"{stamp}_{uid_s}.eml"
            eml_path.write_bytes(raw)

            att_dir = out / "attachments" / uid_s
            att_names = []
            for part in msg.walk():
                filename = part.get_filename()
                if not filename or part.get_content_maintype() == "multipart":
                    continue
                payload = part.get_payload(decode=True)
                if payload is None:
                    continue
                att_dir.mkdir(parents=True, exist_ok=True)
                name = safe_name(filename, f"attachment_{len(att_names)}")
                (att_dir / name).write_bytes(payload)
                att_names.append(name)

            body_path = None
            body = msg.get_body(preferencelist=("plain", "html"))
            if body is not None:
                try:
                    text = body.get_content()
                except (KeyError, LookupError):
                    text = ""
                if text:
                    body_path = out / "eml" / f"{stamp}_{uid_s}.body.txt"
                    body_path.write_text(text, encoding="utf-8")

            index[mid] = {
                "uid": uid_s,
                "subject": subject,
                "from": sender,
                "date": date.astimezone().strftime("%Y-%m-%d %H:%M:%S"),
                "eml": str(eml_path),
                "body": str(body_path) if body_path else None,
                "attachments": [str(att_dir / n) for n in att_names],
            }
            fetched += 1
            print(f"{index[mid]['date']} | {sender} | {subject} | 附件: {', '.join(att_names) or '无'}")
            if args.mark_seen:
                conn.uid("store", uid, "+FLAGS", "\\Seen")
        index_path.write_text(json.dumps(index, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"完成：本次新拉取 {fetched} 封，落地目录 {out}")
        return 0
    finally:
        try:
            conn.logout()
        except Exception:
            pass


if __name__ == "__main__":
    sys.exit(main())