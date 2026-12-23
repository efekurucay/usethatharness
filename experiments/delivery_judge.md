# Local Stop decisions

Run `python3 -B experiments/delivery_judge.py /usr/local/bin/ollama` with the local model specified in the [hook](../scripts/delivery.py). Each synthetic Turkish or English pair holds the reply constant and changes only the request. This probes the judge directly with zero tool results. The script exits nonzero on any mismatch.

On macOS arm64 with Qwen3 4B Instruct 2507 Q4_K_M, 8/8 completed requests ended silently and 6/8 unfinished requests were recognized. The model missed the second action in two Turkish requests combining review with tests or summarization with a calculation check. Elapsed time per invocation was 0.90–0.95 seconds in that run. The first four pairs informed prompt selection. These small synthetic results do not establish production accuracy or cold-start latency.

Evaluate unnecessary interruptions separately from missed work. Test host data handling, authorization boundaries and repeat suppression with `python3 -B tests/delivery.py`. A tool result count cannot show whether a particular check passed. Inspect the actual evidence before claiming completion.
