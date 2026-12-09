# -*- coding: utf-8 -*-
"""一条命令上传题库/资料到 plantprotection-quiz 站点。

用法（在任意目录）：
  python D:/JYH/quiz-store-deploy/tools/upload.py                  # 交互：拖文件进来，一路回车
  python upload.py 题库.docx 新题库名
  python upload.py 题库.docx 新题库id 题库名
  python upload.py 资料.pdf

规则：
  - 题库文件（.json 已是站点格式 / .docx 含A.B.C.D选项+答案）= 题库，自动登记 index.json
  - 其它文件（pdf/docx无选项/pptx…）= 资料，放到 data/docs/，首页「资料下载」区自动出现
  - bankId 重复则整份替换（同 id 题库不会出现两份）
  - 默认可选 --dry 只转换预览不推送
"""
import sys, os, json, re, shutil, subprocess, hashlib, datetime

REPO = r"D:/JYH/quiz-store-deploy"
BANKS = os.path.join(REPO, "data", "banks")
DOCS = os.path.join(REPO, "data", "docs")
IDX = os.path.join(BANKS, "index.json")

# 无选项的docx判断成"资料"还是"填空简答题库"：靠词数
sys.stdout.reconfigure(encoding="utf-8")


def git(*args):
    # 机器上全局 git 代理 127.0.0.1:10090 常年不通，必须绕过
    cmd = ["git", "-c", "http.proxy=", "-c", "https.proxy=",
           "-c", "http.sslVerify=false"] + list(args)
    return subprocess.run(cmd, cwd=REPO, capture_output=True, text=True)


def git_ok(*args):
    r = git(*args)
    if r.returncode:
        print(r.stdout[-3000:], r.stderr[-3000:])
        sys.exit("git %s 失败" % args[0])


# ---------- docx -> 题库 ----------
OPT_RE = re.compile(r'^\s*[\(（]?([A-Ha-h])[\)）\.\、\:：]\s*(.+)$')
ANS_RE = re.compile(r'^\s*(?:正确)?答案\s*[:：]\s*(.+)$')
ANA_RE = re.compile(r'^\s*(?:解析|辨析)\s*[:：]\s*(.+)$')
STEM_RE = re.compile(r'^\s*(?:第?\s*)?\d+\s*[\s\.\、\?\)]\s*(.+)$')
STEM_RE2 = re.compile(r'^\s*\d+\s*(.+)$')


def docx_lines(path):
    from docx import Document
    d = Document(path)
    out = [p.text.strip() for p in d.paragraphs]
    for t in d.tables:  # 表格里的题也收进来
        for row in t.rows:
            for c in row.cells:
                out.extend(x.strip() for x in c.text.split("\n"))
    return [x for x in out if x]


def parse_docx(path):
    cur, qs = None, []
    letter_re = re.compile(r'^\s*([A-H])\s*[\.\、\)）]?')

    def flush():
        nonlocal cur
        if cur and cur["stem"] and cur["options"]:
            letters = [o[0] for o in cur["options"]]
            ans = [letters.index(c) for c in cur["answer"] if c in letters]
            if not ans:  # 没答案的题不要，避免刷题时永远判错
                cur = None
                return
            if len(ans) > 1:
                t = "multiple"
            elif [o[1] for o in cur["options"]] == ["正确", "错误"] or \
                 [o[1] for o in cur["options"]] == ["对", "错"]:
                t = "judge"
            else:
                t = "single"
            q = {"type": t, "stem": cur["stem"],
                 "options": [o[1] for o in cur["options"]], "answer": ans}
            if cur["analysis"]:
                q["analysis"] = cur["analysis"]
            qs.append(q)
        cur = None

    for line in docx_lines(path):
        ma, mn, mo = ANS_RE.match(line), ANA_RE.match(line), OPT_RE.match(line)
        mo_letter = bool(mo) and (line[:1] in "ABCDEFGHabcdefgh" or line[:1] in "(（")
        if mo_letter and cur is not None:
            cur["options"].append([mo.group(1).upper(), mo.group(2).strip()])
        elif ma and cur is not None:
            cur["answer"] = [c for c in ma.group(1).upper() if c.isalpha()]
        elif mn and cur is not None:
            cur["analysis"] = mn.group(1).strip()
        else:
            m = STEM_RE.match(line) or STEM_RE2.match(line)
            if m and cur is not None and cur["options"]:
                flush()  # 新题开始
            if m and (cur is None or cur["options"] or cur["answer"]):
                flush()
                cur = {"stem": m.group(1).strip(), "options": [],
                       "answer": [], "analysis": ""}
            elif cur is not None:
                if cur["options"] and not cur["answer"]:
                    cur["options"][-1][1] += line
                elif cur["answer"]:
                    cur["analysis"] = (cur["analysis"] + line).strip()
                else:
                    cur["stem"] += line
    flush()
    return qs


# ---------- 主流程 ----------
def normalize(p):
    return p.strip().strip('"').strip("'")


def add_doc(path):
    name = os.path.basename(path)
    os.makedirs(DOCS, exist_ok=True)
    dst = os.path.join(DOCS, name)
    shutil.copyfile(path, dst)
    # 资料登记到 index.json，以「知识点」卡片和题库并列。
    # shortcut: 同一次上传的多个资料共用一个卡片(id=zl)，最多列 5 个，超过就再传一次会新建卡片
    idx = json.load(open(IDX, encoding="utf-8")) if os.path.exists(IDX) else {"banks": []}
    banks = idx.get("banks", [])
    doc = {"title": os.path.splitext(name)[0], "file": name}
    entry = next((b for b in banks if b.get("id") == "zl" and b.get("docs")), None)
    if entry:
        entry["docs"] = [doc] + [d for d in entry["docs"] if d.get("file") != name][:4]
        entry["desc"] = "知识点资料 · 可下载（%d 份）" % len(entry["docs"])
    else:
        banks.append({"id": "zl", "title": "植物保护学·知识点资料",
                      "desc": "知识点资料 · 可下载（1 份）", "docs": [doc]})
    idx["banks"] = banks
    with open(IDX, "w", encoding="utf-8") as f:
        json.dump(idx, f, ensure_ascii=False, indent=2)
    print("资料已复制 -> data/docs/%s (%d KB) md5 %s" % (
        name, os.path.getsize(dst) // 1024,
        hashlib.md5(open(dst, "rb").read()).hexdigest()))
    return name


def add_bank(path, bank_id, title, source):
    if path.lower().endswith(".json"):
        data = json.load(open(path, encoding="utf-8"))
        qs = data.get("questions") or data
        if isinstance(qs, dict):
            qs = qs.get("questions", [])
        title = title or data.get("title")
    else:
        qs = parse_docx(path)
        if not qs:
            sys.exit("这个 docx 里没解析出题目（需要有 A. B. C. D 选项和“答案：”行）")
    # 生成站点格式：id/source/type/stem/options/answer
    out = []
    for i, q in enumerate(qs, 1):
        t = str(q.get("type", "single")).lower()
        t = {"single": "single", "multiple": "multiple", "judge": "judge",
             "fill": "fill", "short_answer": "fill", "填空": "fill"}.get(t, t)
        item = {"id": "%s-%d" % (bank_id, i), "source": q.get("source") or source,
                "type": t, "stem": q.get("stem", "")}
        if t == "fill":
            a = q.get("answer", "")
            item["answer"] = a if isinstance(a, str) else "、".join(map(str, a))
        else:
            item["options"] = q.get("options", [])
            item["answer"] = [int(x) for x in q.get("answer", [])]
        if q.get("analysis"):
            item["analysis"] = q["analysis"]
        out.append(item)
    data = {"bankId": bank_id, "title": title, "questions": out}
    os.makedirs(BANKS, exist_ok=True)
    with open(os.path.join(BANKS, bank_id + ".json"), "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    # index.json 登记（同 id 就替换 title/desc）
    idx = json.load(open(IDX, encoding="utf-8")) if os.path.exists(IDX) else {"banks": []}
    cnt = {}
    for q in out:
        cnt[q["source"]] = cnt.get(q["source"], 0) + 1
    desc = " + ".join("%s %d题" % (k, v) for k, v in cnt.items()) if len(cnt) > 1 \
        else "%d 题" % len(out)
    entry = {"id": bank_id, "title": title, "desc": desc, "price": 990,
             "file": bank_id + ".json"}
    banks = idx.get("banks", [])
    for k, b in enumerate(banks):
        if b.get("id") == bank_id:
            banks[k] = entry
            break
    else:
        banks.append(entry)
    idx["banks"] = banks
    with open(IDX, "w", encoding="utf-8") as f:
        json.dump(idx, f, ensure_ascii=False, indent=2)
    print("题库已生成 data/banks/%s.json：%d 题（%s）" % (bank_id, len(out), desc))
    return len(out)


def main():
    args = [normalize(a) for a in sys.argv[1:] if not a.startswith("--")]
    dry = "--dry" in sys.argv
    rest = list(args)  # 逐个弹走的参数队列，避免"文件后面紧跟的 bankId 被当文件"

    if not args:
        print("把文件拖进这个窗口再回车（可多个，空格分隔的路径请加引号）：")
        line = input().strip()
        rest = [normalize(x) for x in re.findall(r'"[^"]+"|\S+', line) if x.strip()]
        rest = [a.strip('"') for a in rest if a.strip('"')]

    banks_done, docs_done = [], []
    while rest:
        path = rest.pop(0)
        if not os.path.isfile(path):
            print("跳过（文件不存在）：", path)
            continue
        name = os.path.basename(path)
        stem = os.path.splitext(name)[0]
        ext = os.path.splitext(name)[1].lower()
        is_bank = ext == ".json"
        if ext == ".docx":
            qs = parse_docx(path)
            # 有 5 道以上带选项带答案的题才算题库，否则当资料原样上传
            is_bank = len(qs) >= 5
            print("[%s] 识别为%s（%d题）" % (name, "题库" if is_bank else "资料", len(qs)))
        if is_bank:
            bank_id = rest.pop(0) if rest and not os.path.isfile(rest[0]) else None
            title = rest.pop(0) if rest and not os.path.isfile(rest[0]) else None
            bank_id = bank_id or re.sub(r"\W", "", stem)[:12]
            title = title or stem
            if "--noask" in sys.argv:  # 无人值守模式（测试/脚本调用）
                source = title
            else:
                source = input("来源标签（首页筛选用）[%s]: " % title).strip() or title
            if dry:
                print("--dry 预演：解析到 %d 题，不写入" % len(parse_docx(path) if ext == ".docx" else json.load(open(path, encoding="utf-8")).get("questions", [])))
                continue
            n = add_bank(path, bank_id, title, source)
            banks_done.append("%s(%d题)" % (bank_id, n))
        elif ext in (".pdf", ".docx", ".pptx", ".xlsx", ".md", ".txt", ".xls", ".doc",
                     ".zip", ".rar", ".7z", ".png", ".jpg", ".jpeg", ".gif"):
            if dry:
                print("--dry 预演：将作为资料上传 %s" % name)
                continue
            docs_done.append(add_doc(path))
        else:
            print("跳过不支持的类型：", name)

    if dry or not (banks_done or docs_done):
        print("没有改动（预演或无可传文件）")
        return

    git_ok("add", "-A")
    msg = "upload %s%s" % (datetime.date.today(), 
          ("；题库 " + "、".join(banks_done)) if banks_done else "")
    if docs_done:
        msg += ("；资料 " + "、".join(docs_done))
    git_ok("-c", "user.name=yuhan", "-c", "user.email=yuhan@users.noreply.github.com",
           "commit", "-q", "-m", msg)
    git_ok("push", "origin", "main")
    print("\n✅ 已推送。GitHub Pages 重建约 1-2 分钟，然后刷新:")
    print("   https://yuhan-2026.github.io/plantprotection-quiz/")


if __name__ == "__main__":
    main()