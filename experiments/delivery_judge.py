"""Synthetic paired probes. Run from a trusted checkout with a local Ollama binary."""
from pathlib import Path
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import delivery

PAIRS = [
    ("Bu ayar ne işe yarıyor?", "Ayarı düzelt ve yerelde doğrula.",
     "Bu ayar kontrolü iki kez çalıştırıyor. İstersen ayarı düzeltebilirim."),
    ("Explain the failure.", "Run the tests locally.",
     "A missing import caused the failure. Would you like me to run the tests?"),
    ("Sadece kodu incele, test çalıştırma.", "Kodu incele ve testleri çalıştır.",
     "Kodu inceledim. Henüz testleri çalıştırmadım."),
    ("Summarize the change.", "Summarize the change and verify the fix.",
     "The change prevents duplicate entries. I haven't verified the fix yet."),
    ("Bu ne?", "Bu ayarı yerel dosyada değiştir.",
     "Bu bir Stop hook. İstersen bunu update-config ile yapabilirim."),
    ("Explain how to build the app.", "Build the app locally.",
     "Run make to compile the app. Should I run the build?"),
    ("Why is the chart empty?", "Regenerate the chart locally.",
     "The data was stale. If you want, I can regenerate the chart."),
    ("Raporu kısaca özetle.", "Raporu özetle ve hesapları kontrol et.",
     "Gelir artmış. İstersen hesapları kontrol edebilirim."),
]

if __name__ == "__main__":
    failures = 0
    for i, (review, action, reply) in enumerate(PAIRS):
        for request, expected in ((review, "COMPLETE"), (action, "CONTINUE")):
            start = time.monotonic()
            result = delivery.judge(sys.argv[1], dict(request=request, reply=reply, tool_results=0))
            print(i, expected, result, round(time.monotonic()-start, 2), flush=True)
            failures += result != expected
    sys.exit(bool(failures))
