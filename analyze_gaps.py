import json
import dateutil.parser
from datetime import timedelta

last_ts = None
gaps = []

with open('task_full.log', 'r') as f:
    for line in f:
        try:
            data = json.loads(line)
            ts_str = data.get('timestamp')
            if not ts_str: continue
            
            ts = dateutil.parser.parse(ts_str)
            if last_ts:
                diff = ts - last_ts
                if diff > timedelta(minutes=1):
                    gaps.append((last_ts, ts, diff, data.get('message', ''), data.get('traceId', '')))
            last_ts = ts
        except:
            continue

for start, end, diff, msg, tid in gaps:
    print(f"Gap: {start} -> {end} | Duration: {diff} | Next Msg: {msg} | TraceId: {tid}")
