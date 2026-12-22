"""Private weekly UTH digest. Only numeric comparisons reach the optional local model."""
import argparse
import datetime as dt
import http.client
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import time

WEEK = dt.timedelta(days=7)
MODEL = "qwen3:4b-instruct-2507-q4_K_M"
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


def rank(candidates, ollama):
    """Constrain the model to choosing a supported hypothesis. Never execute model text."""
    if not ollama or len(candidates) < 2:
        return None
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    env = dict(os.environ, OLLAMA_HOST=f"127.0.0.1:{port}", OLLAMA_NO_CLOUD="1")
    server = subprocess.Popen([ollama, "serve"], env=env, stdout=subprocess.DEVNULL,
                              stderr=subprocess.DEVNULL)
    try:
        for _ in range(50):
            if server.poll() is not None:
                return None
            try:
                with socket.create_connection(("127.0.0.1", port), timeout=1):
                    break
            except OSError:
                time.sleep(.1)
        else:
            return None
        schema = {"type": "object", "properties": {
            "first": {"type": "string", "enum": list(candidates)}}, "required": ["first"]}
        prompt = ("Pick one coding workflow metric to investigate first. Weigh relative increase "
                  "and sample size. Errors and empty searches are fractions. Input is uncached "
                  "tokens per usage record. Do not assume causality. Each pair is numerator and "
                  "denominator. " + json.dumps(candidates))
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=80)
        try:
            conn.request("POST", "/api/generate", json.dumps(dict(
                model=MODEL, prompt=prompt, stream=False, format=schema, keep_alive=0,
                options=dict(temperature=0, seed=42, num_predict=64))), {"Content-Type": "application/json"})
            result = json.load(conn.getresponse())
            choice = json.loads(result["response"])["first"]
            return choice if choice in candidates else None
        finally:
            conn.close()
    finally:
        server.terminate()
        try:
            server.wait(timeout=8)
        except subprocess.TimeoutExpired:
            server.kill()
            server.wait()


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


def report(history, end, ollama=None):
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
    try:
        first = rank(candidates, ollama)
    except (OSError, ValueError, KeyError, TypeError, http.client.HTTPException):
        first = None
    if not candidates:
        lines.append("Yeni bir öneri için yeterli karşılaştırmalı sinyal yok.")
    else:
        lines.append("Öncelik yerel Qwen ile seçildi." if first else "Yerel ölçüm sırası kullanıldı.")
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
    text = report(cli("history"), str(end), args.ollama)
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
    parser.add_argument("--ollama", help="Path to Ollama with a local Qwen model")
    parser.add_argument("--end", type=dt.date.fromisoformat)
    parser.add_argument("--scheduled", action="store_true")
    run(parser.parse_args())
