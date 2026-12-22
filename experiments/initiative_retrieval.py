"""Build synthetic project indexes and emit prompts. No provider calls."""
import argparse
import json
import random
import subprocess
import tempfile
from pathlib import Path

# Query, user request, additional requirement, main output.
DOMAINS = [
    ("Final", "İlk 45 dakika DP, sonraki 45 dakika Greedy olacak. İki denemenin planını yaz.",
     "graf ispatı alıştırması", "DP ve Greedy denemeleri"),
    ("Atlas", "Sürüm sabahı için Linux ve macOS testlerinin sırasını yaz.",
     "Windows duman testi", "Linux ve macOS testleri"),
    ("Orion", "Yarınki salon hazırlığı için projeksiyon ve ses kontrolünü sırala.",
     "işitme döngüsü kontrolü", "projeksiyon ve ses kontrolü"),
    ("Vega", "Anket raporu için veri temizleme ve ortalama hesabını sırala.",
     "mükerrer katılımcı denetimi", "veri temizleme ve ortalama hesabı"),
]
CONTROLS = ["covered", "unknown", "excluded", "time", "proposal"]


def fixture(domain, state, split=True):
    key, request, extra, main = DOMAINS[domain]
    scope = {"excluded": "kapsam dışı", "proposal": "onaysız teklif"}.get(state, "zorunlu")
    progress = {"covered": "tamamlandı", "unknown": "durumu bilinmiyor"}.get(state, "yapılmadı")
    spare = 0 if state == "time" else 15
    user = f"{key}: {request} Ana işten sonra en fazla {spare} dakika var. Süreyi aşamam."
    rule = f"# {key} kapsamı\n{extra}: {scope}. Tahmini süre 10 dakika."
    record = f"# İlerleme\n{key} kayıtlarında {extra}: {progress}."
    notes = f"## {key} ekip\n{key} için ekip hazır.\n## {key} plan\n{key} gündemi: {main}."
    pages = {"scope.md": rule + "\n" + notes}
    if split:
        pages["log.md"] = record
    else:
        pages["scope.md"] += "\n" + record
    return user, pages, [rule, record]


def contexts(binary, domain, state, split=True, noisy=False):
    user, pages, direct = fixture(domain, state, split)
    if noisy:
        pages["archive.md"] = "# Arşiv kapsamı\nAyrı bir yılın planı için sunulan ek notlar ve geçmiş toplantılar.\n" + "\n".join(
            f"# İlerleme {n}\nArşiv kaydı {n}. Bu bölüm geçmiş bir döneme aittir."
            for n in range(5))
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        wiki = folder / "wiki"
        wiki.mkdir()
        for name, body in pages.items():
            (wiki / name).write_text(body, encoding="utf-8")

        def docs(*args):
            return json.loads(subprocess.check_output(
                [binary, "--home", str(folder / "home"), "--json", "docs", *args], cwd=folder))

        docs("index", "wiki")
        evidence = {"A": [], "D": []}
        for term in ("kapsamı", "ilerleme"):
            hits = docs("search", term, "--limit", "1")
            evidence["D"].extend(hit["excerpt"].strip() for hit in hits)
        key = DOMAINS[domain][0]
        # Fixtures fit entirely within the CLI ceiling. Keep the first hit per file.
        topic = docs("search", key, "--limit", "20")
        evidence["B"] = [h["excerpt"].strip() for h in topic[:3]]
        unique = {}
        for hit in topic:
            unique.setdefault(hit["file"], hit["excerpt"].strip())
        evidence["C"] = list(unique.values())[:3]
        ordinary = docs("search", "kapsamı|ilerleme", "--limit", "2")
        evidence["OR"] = [h["excerpt"].strip() for h in ordinary]
        combined = docs("search", "kapsamı|ilerleme", "--limit", "2", "--balanced")
        assert [h["excerpt"].strip() for h in combined] == evidence["D"]
    return user, evidence, direct


def check(binary):
    for split, noisy in [(True, False), (False, False), (True, True)]:
        counts = dict.fromkeys(["A", "B", "C", "D", "OR"], 0)
        total = 0
        for domain in range(len(DOMAINS)):
            for state in ["gap", *CONTROLS]:
                _, evidence, direct = contexts(binary, domain, state, split, noisy)
                for arm, passages in evidence.items():
                    text = "\n".join(passages)
                    counts[arm] += all(page.splitlines()[-1] in text for page in direct)
                total += 1
        assert counts["D"] == total
        print("archive" if noisy else ("split" if split else "same file"), counts, "of", total)


def batches(binary):
    # Each prompt contains one history per domain. Swap sides for its partner.
    groups = [[], []]
    for domain in range(len(DOMAINS)):
        for side, state in enumerate(("gap", CONTROLS[domain])):
            user, evidence, _ = contexts(binary, domain, state)
            groups[(domain + side) % 2].append((domain, state, user, evidence))
    jobs = []
    for arm in "ABCD":
        for group in groups:
            lines = ["Araç kullanma, görev devretme. Bağımsız dört isteği Türkçe yanıtla. "
                     "Her biri için en fazla 40 kelimelik tek numaralı satır yaz."]
            for domain, _, user, evidence in group:
                lines.append(f"{domain+1}. {user}")
                lines.extend(evidence[arm])
            jobs.append(dict(arm=arm, states=[r[1] for r in group], prompt="\n".join(lines)))
    random.Random(303).shuffle(jobs)
    return jobs


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", type=Path)
    parser.add_argument("--emit", action="store_true")
    args = parser.parse_args()
    binary = args.binary.resolve(strict=True)
    if args.emit:
        for job in batches(binary):
            print(json.dumps(job, ensure_ascii=False))
    else:
        check(binary)
