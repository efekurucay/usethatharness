"""Private weekly UTH digest. Only eligible aggregate comparisons reach the optional Codex reviewer."""
import argparse
import datetime as dt
import json
import os
from pathlib import Path
import subprocess
import tempfile

WEEK = dt.timedelta(days=7)
MODEL = "gpt-6.3-astra"
MIN_SAMPLES = 20
EXPERIMENT = {
    "input": "Aynı görevleri temiz oturumlarda tam belge ve seçili bölümlerle çalıştır. Doğruluğu koruyarak önbellek dışı girdiyi azaltmayı dene.",
    "searches": "Bilinen beceriler ve karşılığı olmayan örneklerle aramayı sına. İlk üçte isabeti artırırken yanlış eşleşmeleri kontrol et.",
}
LABELS = {"errors": "Hatalı araç sonucu", "input": "Önbellek dışı girdi / ölçüm",
          "searches": "Boş arama"}
STATES = {"accepted": "Kabul edildi", "applied": "Uygulandı", "watch": "İzle", "dismissed": "Reddedildi"}


def measures(row):
    result = {}
    for name in ("codex", "claude"):
        s = row.get(name, {})
        if not s.get("source_available") or s.get("malformed_lines"):
            continue
        if s["tool_results"]:
            result[name + "-errors"] = (s["tool_errors"], s["tool_results"])
        if s["token_samples"] and s["input_tokens"] >= s["cached_tokens"]:
            result[name + "-input"] = (s["input_tokens"] - s["cached_tokens"], s["token_samples"])
    u = row.get("uth", {})
    if u.get("complete") and u["searches"]:
        result["empty-searches"] = (u["empty_searches"], u["searches"])
    return result


def display(key, pair):
    if not pair:
        return "—"
    n, total = pair
    if key.endswith("-input"):
        return f"{n / total:,.0f} ({total} ölçüm)"
    return f"%{100*n/total:.2f} ({n}/{total})"


def experiment(key, previous, current):
    agent, kind = key.split("-")
    if kind != "errors":
        return EXPERIMENT[kind]

    def components(row):
        stats = row[agent]
        total = stats["tool_results"]
        consecutive = stats["repeated_tool_errors"]
        return (consecutive, total), (stats["tool_errors"] - consecutive, total)

    checks = (
        ("Ardışık hata payı", "Aynı araç farklı işler yapmış olabilir. Sentetik bir görevde aynı "
         "işlemi ve farklı iki işlemi karşılaştır. Yalnızca gereksiz tekrar denemeleri azalt."),
        ("Diğer hata payı", "Beklenen bir çıkış kodu hata sayılmış olabilir. Aynı araçta beklenen "
         "boş sonuç ile gerçek arızayı sına. Arıza görünür kalmalı."),
    )
    findings = []
    for (label, check), before, after in zip(checks, components(previous), components(current)):
        if after[0] * before[1] > before[0] * after[1]:
            findings.append(f"{label} {display(key, before)} → {display(key, after)}. {check}")
    return " ".join(findings)


FIELDS = {"reason": "Gerekçe", "alternative": "Alternatif açıklama",
          "experiment": "Deney", "success": "Başarı ölçütü", "rollback": "Geri alma koşulu"}


def assess(candidates, codex):
    schema = {"type": "object", "additionalProperties": False,
              "properties": {"first": {"type": "string", "enum": list(candidates)},
                             **{key: {"type": "string"} for key in FIELDS}},
              "required": ["first", *FIELDS]}
    prompt = """Review adjacent weekly coding metrics. Use only the supplied data, no tools.
Choose one metric for investigation, weighing absolute changes and sample sizes. Each pair
is [numerator, denominator]. Errors and empty searches are fractions. Input means uncached
tokens per usage record. For errors, repeated is the count of consecutive same-tool failures
within all errors. Compare repeated and remaining errors separately using all results as denominator.
Only test the rising component: contrast expected nonzero exits with actual failures for remaining
errors, or repeated identical calls with different calls to one tool for consecutive failures.
For empty searches compare known matches with intentional misses. For input compare full vs
selected context on identical tasks. Never invent a specific bug or assume a baseline. Counts cannot establish causality, cost or quality. Tasks may differ,
nonzero exits and empty searches may be expected. In Turkish give a concise reason, a plausible
alternative, the smallest synthetic paired test including a negative control, measurable success
and a rollback condition. One plain sentence per field, no markdown, links or commands.
""" + json.dumps(candidates)
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        (folder / "schema.json").write_text(json.dumps(schema))
        subprocess.run([codex, "exec", "--ignore-user-config", "--no-subagents",
                        "--disable", "apps", "--disable", "plugins", "--disable", "hooks",
                        "--disable", "shell_tool", "--disable", "unified_exec",
                        "--ephemeral", "--skip-git-repo-check", "-s", "read-only",
                        "-m", MODEL, "-c", 'model_reasoning_effort="high"',
                        "-c", "project_doc_max_bytes=0", "-c", 'web_search="disabled"',
                        "--output-schema", "schema.json", "-o", "result.json", "-"],
                       cwd=folder, input=prompt, text=True, check=True, timeout=180,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        result = json.loads((folder / "result.json").read_text())
    if not isinstance(result, dict) or set(result) != set(schema["required"]) or result["first"] not in candidates:
        raise ValueError("Unexpected weekly recommendation")
    for key in FIELDS:
        value = result[key]
        if (not isinstance(value, str) or not value.strip() or len(value) > 500
                or not value.isprintable() or any(c in value for c in "<>[]`") or "://" in value):
            raise ValueError("Invalid weekly explanation")
    return result


def feedback_lines(current, previous):
    rows = current.get("outcomes", [])
    if not rows:
        return []
    lines = ["", "## Beceri geri bildirimleri", "",
             "| Beceri · içerik | Dayanak | Faydalı | Faydasız | Belirsiz |",
             "|---|---|---:|---:|---:|"]
    groups = {}
    for row in rows:
        key = row["skill"], row["revision"], row["basis"]
        groups.setdefault(key, {})[row["result"]] = row["count"]
    prior = {(r["skill"], r["revision"]) for r in previous.get("outcomes", [])
             if r["result"] == "unhelpful"}
    repeated = set()
    for (skill, revision, basis), counts in sorted(groups.items()):
        label = "Test beyanı" if basis == "test" else "Değerlendirme"
        values = " | ".join(str(counts.get(k, 0)) for k in ("helpful", "unhelpful", "unknown"))
        lines.append(f"| `{skill}` · `{revision[:12]}` | {label} | {values} |")
        if counts.get("unhelpful") and (skill, revision) in prior:
            repeated.add((skill, revision))
    lines += ["", "Yalnızca bildirilen sonuçlar. Test beyanları bağımsız olarak doğrulanmadı."]
    for skill, revision in sorted(repeated)[:3]:
        lines.append(f"- `{skill}` · `{revision[:12]}` iki hafta üst üste faydasız bildirildi. "
                     "Kuralı değiştirmeden önce aynı sorunu küçük bir örnekte yeniden üret.")
    return lines


def report(history, end, codex=None):
    weeks = {r["end"]: r for r in history if r["end"] <= end}
    row = weeks[end]
    now = measures(row)
    before = measures(weeks.get(row["start"], {}))
    lines = [f"# UTH · {row['start']} – {end} (UTC, son gün hariç)", ""]
    for name in ("codex", "claude"):
        s = row[name]
        if not s["source_available"]:
            lines.append(f"- {name} · Kaynağa erişilemedi.")
            continue
        lines.append(f"- {name} · {s['sessions']} oturum, {s['user_turns']} kullanıcı turu, "
                     f"{s['tool_calls']} araç çağrısı, {s['repeated_tool_errors']} aynı araçta art arda hata, "
                     f"{s['compactions']} bağlam sıkıştırması.")
        if s["malformed_lines"]:
            lines.append(f"  Okunamayan satır sayısı {s['malformed_lines']}. Karşılaştırma atlandı.")
    u = row["uth"]
    if u["complete"]:
        lines.append(f"- UTH · {u['searches']} arama, {u['skill_reads']} beceri okuması "
                     f"(harness-audit {u['audit']}, performance-engineering {u['performance']}, "
                     f"development-workflow {u['workflow']}).")
    else:
        lines.append("- UTH · Tam haftalık sayaç verisi yok.")
    lines += feedback_lines(u, weeks.get(row["start"], {}).get("uth", {}))
    if u.get("preference_days"):
        lines.append(f"- İsteğe bağlı öneriler için {u['preference_days']} ayrı günde tercih bildirildi.")
    transitions = u.get("transitions", {})
    if transitions:
        lines += ["", "## Gözlenen kararlar", "",
                  "Kayıtlar eksik olabilir. Öneriler ve kontrol sinyalleri işin tamamlandığını göstermez.",
                  "", "| Kaynak | Karar nedeni | Sayı |", "|---|---|---:|"]
        for source, reasons in sorted(transitions.items()):
            for reason, count in sorted(reasons.items()):
                lines.append(f"| {source} | `{reason}` | {count} |")
    servers = u.get("mcp_servers", {})
    if servers:
        lines += ["", "## UTH üzerinden gözlenen MCP çağrıları",
                  "", "| Sunucu | Çağrı | Hata | Hata oranı |", "|---|---:|---:|---:|"]
        for name, stats in sorted(servers.items(), key=lambda item: (-item[1]["calls"], item[0])):
            calls, errors = stats["calls"], stats["errors"]
            lines.append(f"| `{name}` | {calls} | {errors} | %{100*errors/calls:.1f} |")
        lines += ["", "Yalnızca sayaç açıkken UTH üzerinden tamamlanan çağrılar dahildir."]
    lines += ["", "| Ölçüm | Önceki hafta | Bu hafta |", "|---|---:|---:|"]
    decisions = {}
    for date in sorted(weeks):
        for key, decision in weeks[date].get("decisions", {}).items():
            if key not in decisions or decisions[key][1]["date"] <= decision["date"]:
                decisions[key] = (date, decision)
    candidates = {}
    for key, pair in now.items():
        agent, kind = key.split("-")
        label = "UTH" if agent == "empty" else agent
        prior = before.get(key)
        lines.append(f"| {label} · {LABELS[kind]} | {display(key, prior)} | {display(key, pair)} |")
        if key in decisions:
            _, decision = decisions[key]
            if decision["state"] in ("accepted", "dismissed") or row["start"] <= decision["date"]:
                continue
        if not prior or min(prior[1], pair[1]) < MIN_SAMPLES:
            continue
        if pair[0] / pair[1] > prior[0] / prior[1]:
            candidates[key] = {"before": prior, "current": pair}
            if kind == "errors":
                candidates[key]["repeated"] = [r[agent]["repeated_tool_errors"]
                                               for r in (weeks[row["start"]], row)]
    if decisions:
        lines += ["", "## Karar takibi"]
        for key, (date, d) in decisions.items():
            text = f"- {key} · {STATES[d['state']]} ({d['date']})"
            if d["state"] == "applied":
                base = measures(weeks[date]).get(key)
                follow = next((weeks[k] for k in sorted(weeks)
                               if weeks[k]["start"] > d["date"] and k > date
                               and measures(weeks[k]).get(key, (0, 0))[1] >= MIN_SAMPLES), None)
                if not base or base[1] < MIN_SAMPLES:
                    text += " · Başlangıç ölçümü yetersiz."
                elif follow:
                    text += f" · {display(key, base)} → {display(key, measures(follow)[key])} ({follow['end']})"
                else:
                    text += " · Yeterli örnek içeren tam hafta bekleniyor."
            lines.append(text)
    lines += ["", "## İnceleme önerileri"]
    first = None
    if candidates and codex:
        try:
            result = assess(candidates, codex)
        except (OSError, ValueError, TypeError, subprocess.SubprocessError):
            lines.append(f"{MODEL} değerlendirmesi alınamadı. Yerel ölçüm sırası kullanıldı.")
        else:
            first = result["first"]
            lines += ["", f"### {MODEL} · {first}", ""]
            lines.extend(f"- {label} · {result[key]}" for key, label in FIELDS.items())
            lines.append("")
    if not candidates:
        lines.append("Yeni bir öneri için yeterli karşılaştırmalı sinyal yok.")
    else:
        if not codex:
            lines.append("Yerel ölçüm sırası kullanıldı.")
        for key in sorted(candidates, key=lambda k: k != first)[:3]:
            lines.append(f"- **{key}** · {experiment(key, weeks[row['start']], row)}")
    lines += ["", "Görev dağılımı değişebilir. Araç hataları beklenen çıkış kodlarını da içerebilir. "
              "Bu oranlar tek başına kaliteyi, maliyeti veya bir değişikliğin etkisini kanıtlamaz.",
              "", "Karar vermek için agent'a “UTH haftalık incelememi aç” yaz."]
    return "\n".join(lines) + "\n"


def run(args):
    def cli(*cmd):
        return json.loads(subprocess.check_output([args.uth, "--home", str(args.home),
                                                   "--json", "review", *cmd], timeout=300))
    today = dt.datetime.now(dt.timezone.utc).date()
    local = dt.datetime.now()
    due = local.date() - dt.timedelta(days=(local.weekday() + 1) % 7)
    if args.scheduled and local.date() == due and local.hour < 20:
        due -= WEEK
    end = args.end or due
    if end > today:
        raise ValueError("Week is incomplete")
    folder = args.home / "reviews"
    week_file = folder / (end.isoformat() + ".md")
    notified = folder / "notified"
    if args.scheduled and notified.is_file() and notified.read_text().strip() >= end.isoformat():
        return
    if not any(w["end"] == str(end - WEEK) for w in cli("history")):
        cli("run", "--end", str(end - WEEK))
    cli("run", "--end", str(end))
    text = report(cli("history"), str(end), args.codex)
    files = [week_file]
    if not any(p.stem > str(end) for p in folder.glob("????-??-??.md")):
        files.append(folder / "latest.md")
    for file in files:
        with tempfile.NamedTemporaryFile(mode="w", dir=folder, delete=False, encoding="utf-8") as tmp:
            tmp.write(text)
        os.replace(tmp.name, file)
    if args.scheduled:
        subprocess.run(["/usr/bin/osascript", "-e",
                        'display notification "Haftalık incelemen hazır. Terminalde uth review latest ile aç." with title "Use That Harness"'],
                       timeout=15, check=True)
        notified.write_text(str(end))
    else:
        print(text)


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("--uth", default="uth")
    parser.add_argument("--home", type=Path, default=Path(os.environ.get("UTH_HOME", "~/.local/share/usethatharness")).expanduser())
    parser.add_argument("--codex", help="Codex CLI for remote review of eligible aggregate pairs")
    parser.add_argument("--end", type=dt.date.fromisoformat)
    parser.add_argument("--scheduled", action="store_true")
    run(parser.parse_args())
