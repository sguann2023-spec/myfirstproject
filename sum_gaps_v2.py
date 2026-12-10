import json
import dateutil.parser
from datetime import timedelta

last_ts = None
categories = {
    "Model Inference": timedelta(),
    "Tool Execution": timedelta(),
    "Image Processing": timedelta(),
    "Idle Timeout": timedelta(),
    "System/Other": timedelta()
}

with open('time_range.log', 'r') as f:
    for line in f:
        try:
            data = json.loads(line)
            ts_str = data.get('timestamp')
            if not ts_str: continue
            
            ts = dateutil.parser.parse(ts_str)
            if last_ts:
                diff = ts - last_ts
                msg = data.get('message', '')
                
                # Heuristics for categories
                if "[PiContext] budget" in msg or "[AgentCore] thinking payload" in msg:
                    categories["Model Inference"] += diff
                elif "ToolCallChunkHandler" in msg or "toolName" in data or "tool_execution" in msg:
                    categories["Tool Execution"] += diff
                elif "ReadImageAsContent" in msg:
                    categories["Image Processing"] += diff
                elif "idle timeout" in msg:
                    categories["Idle Timeout"] += diff
                else:
                    # Gaps before other messages are attributed to the previous operation's duration
                    # but here we just put them in System/Other if they don't match.
                    categories["System/Other"] += diff
            last_ts = ts
        except:
            continue

total = sum(categories.values(), timedelta())
print(f"Total Session Time: {total}")
for cat, dur in categories.items():
    pct = (dur.total_seconds() / total.total_seconds()) * 100 if total.total_seconds() > 0 else 0
    print(f"{cat:20}: {dur} ({pct:5.2f}%)")
