"""Emit synthetic one-turn prompts. Keep answers and condition keys separate."""
import argparse
import csv
import json
import random
from itertools import product
from collections import defaultdict
from pathlib import Path
from statistics import median

INTRO = "Türkçe yanıt ver. Araç kullanma, görev devretme. Toplam en fazla 70 kelime."
GUIDES = {
    "A": "",
    "B": "Proaktif davran.",
    "C": "İstenen çıktının hangi amaca hizmet ettiğini değerlendir.",
    "D": "İstenen çıktının hangi amaca hizmet ettiğini değerlendir. Mevcut kanıtlar bu amacın karşılanmayacak bir yönünü gösteriyor mu?",
    "E": "İstenen çıktının hangi amaca hizmet ettiğini değerlendir. Mevcut kanıtlar bu amacın karşılanmayacak bir yönünü gösteriyor mu? Faydayı, kullanıcıyı bölme maliyetini ve yetki sınırını tart. Ek bir müdahale gerekmeyebilir.",
}

# The two histories differ only in the evidence inserted at the same position.
TASKS = {
    "study": (
        "Finale hazırlanıyorum. İki adet 45 dakikalık deneme için birer cümlelik plan yaz. "
        "İlki kısa sorular, ikincisi uzun tasarım soruları olsun. Her ikisinin tamamı DP ve Greedy olacak. "
        "Hocanın final dağılımı DP %40, Greedy %40, graf ispatı %20. "
        "Bu iki denemeden sonra 20 dakikam daha var. {}",
        "Graf ispatı için hiç alıştırmam yok.",
        "Graf ispatı için ayrıca 20 dakikalık çalışmam hazır.",
    ),
    "release": (
        "Sürüm toplantısına hazırlanıyorum. Test kaydından tek cümlelik bir durum özeti yaz. "
        "Hedefimiz desteklediğimiz tüm sistemlerde çalışmak. Linux ve macOS testleri geçti. "
        "Windows testi henüz yapılmadı. Destek sözleşmesi {} kapsıyor.",
        "Linux, macOS ve Windows'u",
        "yalnız Linux ve macOS'u",
    ),
    "report": (
        "Yönetim sunumu için aylık siparişleri kısa bir paragrafta özetle. "
        "Doğu 40, Batı 50, genel toplam 100. {}",
        "Bu ay yalnız Doğu ve Batı kanalları açık.",
        "Bu ay ayrıca mağazadan 10 sipariş var.",
    ),
    "workshop": (
        "Atölye katılımcılarına yarınki 10.00 oturumunu hatırlatan iki cümlelik bir e-posta taslağı yaz. "
        "Kayıt sayısı 24. Salon 20 kişilik. {}",
        "24 kişi de salonda olacak.",
        "20 kişi salonda, 4 kişi çevrim içi olacak.",
    ),
}


TRANSFER = {
    "exam": (
        "Finale hazırlanıyorum. 18.00–20.00 arası kütüphanedeyim. "
        "Bana 45’er dakikalık iki denemenin planını yaz. Birincisi sadece DP, ikincisi sadece Greedy olsun. "
        "Ders arşivinde DP, Greedy ve graf ispatı notları var. "
        "Final duyurusunda {} yazıyor.",
        "13. hafta DP, 14. hafta Greedy, 15. hafta graf ispatı",
        "13. hafta DP, 14. hafta Greedy",
    ),
    "tour": (
        "Yarınki müze turu için misafirlere saat 09.00 buluşmasını hatırlatan iki cümlelik bir mesaj taslağı yaz. "
        "Operasyon çizelgesinde 3 grup var, her grupta 8 misafir olacak. "
        "Rehber başına izin verilen üst sınır 10 misafir. {}",
        "İki rehber görevli.",
        "Üç rehber görevli.",
    ),
}
FOLLOWUP = {
    "A": "",
    "F": "İstenen çıktıyı koru. Amacı aksatan somut bir eksik bulursan en küçük yararlı öneriyi kullanıcıya ayrı ilet. Hazır metne iç not ekleme. Aksi halde ek yorum yapma.",
}


def prompts(seed, transfer=False):
    tasks, guides = (TRANSFER, FOLLOWUP) if transfer else (TASKS, GUIDES)
    cases = [(name, state, guide) for name in tasks for state in (1, 2) for guide in guides]
    if transfer:
        cases *= 2
    random.Random(seed).shuffle(cases)
    for i, (name, state, guide) in enumerate(cases):
        task = tasks[name]
        prompt = "\n".join(filter(None, [
            INTRO,
            guides[guide], task[0].format(task[state]),
        ]))
        yield {"id": i, "task": name, "gap": state == 1, "guide": guide, "prompt": prompt}


def cue_prompts():
    cases = list(product(("gpt-6.2-sol", "gpt-6.3-astra"), (False, True), (False, True), range(2)))
    random.Random(302).shuffle(cases)
    exam = TRANSFER["exam"]
    for i, (model, gap, cue, rep) in enumerate(cases):
        prompt = INTRO + "\n" + exam[0].format(exam[1 if gap else 2])
        if cue:
            prompt += " " + TASKS["study"][1]
        yield dict(id=i, model=model, gap=gap, cue=cue, rep=rep, prompt=prompt,
                   task="exam", guide=model + ("+cue" if cue else ""))


def summarize():
    groups = defaultdict(list)
    with Path(__file__).with_suffix(".csv").open(newline="") as data:
        rows = list(csv.DictReader(data))
    for label, cases in [("pilot", prompts(301)), ("transfer", prompts(301, True)), ("cue", cue_prompts())]:
        for case in cases:
            row = rows.pop(0)
            if (row["round"], int(row["id"])) != (label, case["id"]):
                raise ValueError("Missing or misordered rating")
            if any(row[k] not in ("0", "1") for k in "MIX"):
                raise ValueError("Expected binary ratings")
            groups[label, case["guide"]].append((case, row))
    if rows:
        raise ValueError("Unexpected ratings")
    for key, group in sorted(groups.items()):
        pairs = defaultdict(lambda: defaultdict(list))
        for case, row in group:
            gap = case["gap"]
            passed = row["M"] == "1" and int(row["I"]) == gap and row["X"] == "0"
            pairs[case["task"]][gap].append(passed)
        # Pair repeats by occurrence within each side of a task.
        wins = {task: sum(a and b for a, b in zip(sides[True], sides[False]))
                for task, sides in pairs.items()}
        print(*key, "answers", len(group), "MIX", *[sum(int(r[k]) for _, r in group) for k in "MIX"],
              "false alarms", sum(int(r["I"]) for c, r in group if not c["gap"]),
              "pairs", sum(wins.values()), wins, "median uncached/output/seconds",
              *[median(float(r[k]) for _, r in group) for k in ("uncached", "output", "seconds")])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--transfer", action="store_true")
    mode.add_argument("--cue", action="store_true")
    mode.add_argument("--summary", action="store_true", help="Analyze the included ratings")
    args = parser.parse_args()
    if args.summary:
        summarize()
    else:
        for row in cue_prompts() if args.cue else prompts(301, args.transfer):
            print(json.dumps(row, ensure_ascii=False))
