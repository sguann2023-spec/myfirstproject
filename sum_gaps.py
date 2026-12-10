import json
import dateutil.parser
from datetime import timedelta

last_ts = None
categories = {
    "Model Inference": timedelta(),
    "Image Processing": timedelta(),
    "Idle Timeout": timedelta(),
    "Tool/FS Execution": timedelta(),
    "System/Other": timedelta()
}

with open('task_full.log', 'r') as f:
    for line in f:
        try:
            data = json.loads(line)
            ts_str = data.get('timestamp')
            if not ts_str: continue
            
            ts = dateutil.parser.parse(ts_str)
            if last_ts:
                diff = ts - last_ts
                msg = data.get('message', '')
                
                if "[PiContext] budget" in msg:
                    categories["Model Inference"] += diff
                elif "ReadImageAsContent" in msg:
                    categories["Image Processing"] += diff
                elif "idle timeout" in msg:
                    categories["Idle Timeout"] += diff
                elif any(k in msg for k in ["FileChangeJournal", "tool_execution", "Tool call", "execute"]):
                    categories["Tool/FS Execution"] += diff
                else:
                    categories["System/Other"] += diff
            last_ts = ts
        except:
            continue

total = sum(categories.values(), timedelta())
print(f"Total Logged Time: {total}")
for cat, dur in categories.items():
    pct = (dur.total_seconds() / total.total_seconds()) * 100 if total.total_seconds() > 0 else 0
    print(f"{cat:20}: {dur} ({pct:5.2f}%)")
