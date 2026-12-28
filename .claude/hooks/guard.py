#!/usr/bin/env python3
"""Bash実行前の見張り番。

- 危険なコマンド、APIキーの公開 → 止める(deny)
- git commit / push に個人情報、画像、外部送信が含まれる → 本人に確認する(ask)

見つけた値そのものは表示しない。うっかりを防ぐ仕組みで、完全な防御ではない。
"""
import json
import os
import re
import shlex
import subprocess
import sys

IMAGE = re.compile(r"\.(jpe?g|png|heic|heif|webp|gif|tiff?|bmp|pdf)$", re.I)
EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}")
SAFE_EMAIL = re.compile(r"^(git@.*|no-?reply@.*|.*@users\.noreply\.github\.com|.*@example\.(com|org|net|jp))$", re.I)
PHONE = re.compile(r"(?<![\d.-])(?:0\d{1,4}-\d{1,4}-\d{3,4}|0[789]0\d{8}|\+81[- ]?\d{1,4}[- ]?\d{1,4}[- ]?\d{3,4})(?![\d.-])")
POSTAL = re.compile(r"〒\s*\d{3}-?\d{4}")
SECRET = re.compile(r"sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,}|AKIA[0-9A-Z]{16}|AIza[\w-]{35}|-----BEGIN [A-Z ]*PRIVATE KEY-----")
SEND = re.compile(r"\bfetch\s*\(|XMLHttpRequest|sendBeacon|new\s+WebSocket|new\s+EventSource|<form[^>]+action=|<script[^>]+src=[\"']?(?:https?:)?//", re.I)
OPERATORS = {";", "&&", "||", "|", "&", "(", ")", "|&"}
GIT_VALUE_OPTS = {"-C", "-c", "--git-dir", "--work-tree"}


def decide(decision, reason):
    print(json.dumps({"hookSpecificOutput": {
        "hookEventName": "PreToolUse",
        "permissionDecision": decision,
        "permissionDecisionReason": reason,
    }}, ensure_ascii=False))
    sys.exit(0)


def git(*args):
    r = subprocess.run(["git", "-c", "core.quotepath=off", *args], capture_output=True, text=True, errors="replace")
    return r.stdout if r.returncode == 0 else ""


def segments(command):
    """コマンドを ; や && で区切り、単語の並びにする。"""
    try:
        lex = shlex.shlex(command.replace("\\\n", " ").replace("\n", " ; "), posix=True, punctuation_chars=";&|()")
        lex.whitespace_split = True
        lex.commenters = ""
        tokens = list(lex)
    except ValueError:
        tokens = command.replace("\n", " ; ").split()
    seg = []
    for t in tokens + [";"]:
        if t in OPERATORS or re.fullmatch(r"[;&|()]+", t):
            while seg and re.match(r"^\w+=", seg[0]):
                seg = seg[1:]
            if seg:
                yield seg
            seg = []
        else:
            seg.append(t)


def git_sub(words):
    """git のサブコマンドと残りの引数を返す。"""
    i = 1
    while i < len(words) and words[i].startswith("-"):
        i += 2 if words[i] in GIT_VALUE_OPTS else 1
    return (words[i], words[i + 1:]) if i < len(words) else ("", [])


def short_flags(args):
    return "".join(a[1:] for a in args if re.match(r"^-[A-Za-z]+$", a))


def danger(words):
    cmd, args = os.path.basename(words[0]), words[1:]
    if cmd == "sudo":
        return "sudo(管理者権限)は使えません"
    if cmd == "rm":
        flags = short_flags(args)
        if re.search("[rR]", flags) or "--recursive" in args:
            root = os.path.realpath(os.environ.get("CLAUDE_PROJECT_DIR", "."))
            for a in args:
                if a.startswith("-"):
                    continue
                p = os.path.realpath(os.path.expanduser(os.path.expandvars(a)))
                if a in ("*", "./*") or root == p or root.startswith(p.rstrip("/") + "/") \
                        or p == os.path.expanduser("~") or p.startswith(os.path.join(root, ".git")) and p[len(root) + 5:len(root) + 6] in ("", "/"):
                    return "プロジェクト全体や履歴を消す一括削除です"
    if cmd == "git":
        sub, rest = git_sub(words)
        if sub == "push":
            if "f" in short_flags(rest) or any(a.startswith(("--force", "--mirror", "+")) for a in rest):
                return "強制push(履歴の上書き)です"
            if "--delete" in rest or "d" in short_flags(rest):
                return "リモートのブランチ削除です"
        if sub == "reset" and "--hard" in rest:
            return "未保存の変更が消える git reset --hard です"
        if sub == "clean" and ("f" in short_flags(rest) or "--force" in rest):
            return "未保存のファイルが消える git clean です"
    return None


def added(diff):
    """差分から (ファイル名, 追加された行) を取り出す。"""
    path, in_hunk = "", False
    for line in diff.splitlines():
        if line.startswith("diff --git "):
            path, in_hunk = line.rsplit(" b/", 1)[-1], False
        elif line.startswith("@@"):
            in_hunk = True
        elif in_hunk and line.startswith("+"):
            yield path, line[1:]


def scan(subs, command):
    lines, files = [("コマンド・メッセージ", command)], set()
    ranges = []
    if "commit" in subs:
        ranges.append(["diff", "HEAD"])
        for f in git("ls-files", "-z", "--others", "--exclude-standard", "--full-name", ":/").split("\0"):
            if not f:
                continue
            files.add(f)
            top = git("rev-parse", "--show-toplevel").strip()
            try:
                with open(os.path.join(top, f), encoding="utf-8", errors="replace") as fh:
                    lines += [(f, l) for l in fh.read(2_000_000).splitlines()]
            except OSError:
                pass
    if "push" in subs:
        # まだどのリモートにも無いコミットを、1つずつ見る(途中で消した内容も履歴に残るため)
        for c in git("rev-list", "HEAD", "--not", "--remotes").split():
            ranges.append(["show", "--format=", c])
            lines.append(("コミットの作者・メッセージ", git("show", "-s", "--format=%ae%n%ce%n%B", c)))
    for r in ranges:
        d = git(*r, "--no-ext-diff", "--no-color", "--unified=0")
        lines += list(added(d))
        files.update(git(*r, "--name-only", "--diff-filter=ACMR").split("\n"))

    secrets, found = set(), set()
    if "commit" in subs:
        mail = git("config", "user.email").strip()
        if mail and not SAFE_EMAIL.match(mail):
            found.add("コミットの作者メールが noreply ではありません")
    for f in files:
        if IMAGE.search(f):
            found.add(f"画像・PDF: {f}")
    for f, text in lines:
        if SECRET.search(text):
            secrets.add(f)
        if any(not SAFE_EMAIL.match(m) for m in EMAIL.findall(text)):
            found.add(f"メールアドレス: {f}")
        if PHONE.search(text):
            found.add(f"電話番号: {f}")
        if POSTAL.search(text):
            found.add(f"郵便番号: {f}")
        if f.endswith((".html", ".js", ".mjs")) and SEND.search(text):
            found.add(f"外部への送信・読み込み: {f}")
    return secrets, found


def main():
    data = json.load(sys.stdin)
    command = data.get("tool_input", {}).get("command", "")
    if data.get("cwd"):
        os.chdir(data["cwd"])
    subs = set()
    for words in segments(command):
        reason = danger(words)
        if reason:
            decide("deny", f"停止しました：{reason}。必要なら本人に実行を頼んでください。")
        if os.path.basename(words[0]) == "git":
            subs.add(git_sub(words)[0])
    subs &= {"commit", "push"}
    if not subs:
        return
    secrets, found = scan(subs, command)
    if secrets:
        decide("deny", "停止しました：APIキーや秘密鍵らしき文字があります → " + "、".join(sorted(secrets)))
    if found:
        decide("ask", "公開リポジトリに個人情報が出るおそれがあります。中身を確認してください → " + "、".join(sorted(found)))


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # 見張りが壊れたまま素通りさせない
        decide("ask", f"安全確認に失敗しました({type(e).__name__})。実行してよいか確認してください。")
