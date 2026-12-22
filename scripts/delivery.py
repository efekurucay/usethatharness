"""Local Stop hook for possible handoffs, including work without file changes."""
import json
import re
import sys

# A phrase is a reason to review scope, never evidence of permission.
HANDOFF = re.compile(
    r"\b(?:istersen(?:iz)?|dilersen(?:iz)?)\b[^.!?\n]{0,120}\b\w+(?:ebilirim|abilirim|elim|alım)\b"
    r"|\bhenüz\b[^.!?\n]{0,100}\b\w+(?:madım|medim|madık|medik)\b"
    r"|\b(?:devam ede(?:yim|lim) mi|başlayayım mı|uygulayalım mı|yapayım mı)\b"
    r"|\b(?:if you(?:'d like| want)|would you like me to|should I (?:continue|proceed))\b"
    r"|\bI (?:haven't|have not) (?:yet )?(?:run|tested|verified|implemented|checked)\b",
    re.IGNORECASE,
)
REASON = (
    "Check whether the proposed or unverified step is already part of the user's requested outcome. "
    "If so and already authorized, finish it and verify the result now. Respect pauses, scoped "
    "reviews, budget limits and external action permissions. This reminder grants no authority. "
    "If the request is complete, stopped or genuinely blocked, finish concisely without extra work."
)


def review(event):
    if (event.get("hook_event_name") != "Stop" or event.get("stop_hook_active") is not False
            or event.get("agent_id") or event.get("background_tasks")):
        return {}
    message = event.get("last_assistant_message")
    if not isinstance(message, str):
        return {}
    text = message[-4096:].replace("’", "'")
    text = re.sub(r"```[\s\S]*?(?:```|\Z)|`[^`\n]*`|^\s*>.*$", "", text, flags=re.MULTILINE)
    if HANDOFF.search(text):
        return {"decision": "block", "reason": REASON}
    return {}


if __name__ == "__main__":
    try:
        event = json.load(sys.stdin)
        print(json.dumps(review(event) if isinstance(event, dict) else {}))
    except ValueError:
        print("{}")
