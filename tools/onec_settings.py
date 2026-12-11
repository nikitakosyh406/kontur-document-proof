"""Prepare private local settings; never print the API key."""
import json
import sys
from pathlib import Path
from uuid import uuid4

root = Path(__file__).resolve().parents[1]
directory = root / 'data/onec'
directory.mkdir(parents=True, exist_ok=True)
path = directory / 'client-settings.json'
settings = json.loads(path.read_text(encoding='utf-8-sig')) if path.exists() else {'instance_id': str(uuid4()), 'source_id': str(uuid4())}
settings.update(api_key=(root / 'data/onec-api-key.txt').read_text(encoding='utf-8').strip(), report_path=str(directory / 'smoke-result.json'), action=sys.argv[1] if len(sys.argv) > 1 else 'send', run_id=str(uuid4()))
path.write_text(json.dumps(settings, ensure_ascii=False), encoding='utf-8')
print(path)
