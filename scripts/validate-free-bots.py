from pathlib import Path
import hashlib
import re
import xml.etree.ElementTree as ET

root = Path(__file__).resolve().parents[1]
asset_dir = root / 'public' / 'free-bots'
files = sorted(asset_dir.glob('*.xml'))
if len(files) != 96:
    raise SystemExit(f'Expected 96 bundled manual XML bots; found {len(files)}')

seen = set()
for path in files:
    raw = path.read_text(encoding='utf-8-sig')
    try:
        document = ET.fromstring(raw)
    except ET.ParseError as exc:
        raise SystemExit(f'{path.name}: malformed XML: {exc}')
    if document.tag.rsplit('}', 1)[-1] != 'xml':
        raise SystemExit(f'{path.name}: root element must be <xml>')
    if not any(element.tag.rsplit('}', 1)[-1] == 'block' for element in document.iter()):
        raise SystemExit(f'{path.name}: no Blockly blocks found')
    if re.search(r'dollar\s*printer(?:\.com)?', raw, re.IGNORECASE):
        raise SystemExit(f'{path.name}: forbidden third-party bot branding detected')
    if re.search(r'\b\d{8,}:[A-Za-z0-9_-]{25,}\b|\bsk-[A-Za-z0-9]{20,}\b', raw):
        raise SystemExit(f'{path.name}: possible embedded API credential detected')
    digest = hashlib.sha256(raw.encode('utf-8')).hexdigest()
    if digest in seen:
        raise SystemExit(f'{path.name}: duplicate XML content')
    seen.add(digest)

for path in (root / 'src/pages/free-bots/index.tsx', root / 'src/pages/free-bots/bot-manifest.ts'):
    if re.search(r'dollar\s*printer(?:\.com)?', path.read_text(encoding='utf-8'), re.IGNORECASE):
        raise SystemExit(f'{path.relative_to(root)}: forbidden third-party bot branding detected')

notices = (root / 'THIRD_PARTY_NOTICES.md').read_text(encoding='utf-8')
for required in ('Copyright (c) 2025 Alan Victor', 'Copyright (c) 2022 Reny kipkoech', 'MIT License'):
    if required not in notices:
        raise SystemExit(f'Third-party notices missing: {required}')

print(f'Validated {len(files)} distinct, well-formed Blockly XML assets, clean bot branding and third-party notices.')
