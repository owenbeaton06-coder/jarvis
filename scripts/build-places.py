#!/usr/bin/env python3
"""Builds resources/places.tsv.gz from GeoNames (CC BY 4.0, download.geonames.org/export/dump):
CA.zip, cities5000.zip, admin1CodesASCII.txt and countryInfo.txt in the folder given as the argument.
Every Canadian settlement and township, plus world cities over 5,000 people.
Columns: name, region, country, latitude, longitude, timezone, population."""
import gzip, pathlib, sys, zipfile
src = pathlib.Path(sys.argv[1])
admin = {p[0]: p[1] for p in (l.split('\t') for l in (src/'admin1CodesASCII.txt').read_text('utf8').splitlines())}
country = {p[0]: p[4] for p in (l.split('\t') for l in (src/'countryInfo.txt').read_text('utf8').splitlines() if not l.startswith('#'))}
rows = {}
def take(zf, inner, keep):
    with zipfile.ZipFile(src/zf) as z:
        for line in z.read(inner).decode('utf8').splitlines():
            p = line.split('\t')
            if not keep(p) or not p[17]: continue
            region = admin.get(f'{p[8]}.{p[10]}', '')
            row = (p[1], region, country.get(p[8], p[8]), f'{float(p[4]):.4f}', f'{float(p[5]):.4f}', p[17], int(p[14] or 0))
            k = (p[1].lower(), region, round(float(p[4])), round(float(p[5])))
            if k not in rows or rows[k][6] < row[6]: rows[k] = row
GONE = {'PPLQ', 'PPLH', 'PPLW', 'PPLCH', 'PPLX'}
take('CA.zip', 'CA.txt', lambda p: (p[6] == 'P' and p[7] not in GONE) or p[7] == 'ADM3')
take('cities5000.zip', 'cities5000.txt', lambda p: p[8] != 'CA' and p[7] not in GONE)
out = pathlib.Path(__file__).parent.parent/'resources/places.tsv.gz'
body = '\n'.join('\t'.join(map(str, r)) for r in sorted(rows.values(), key=lambda r: -r[6]))
out.write_bytes(gzip.compress(body.encode(), 9, mtime=0))
print(len(rows), 'places', out.stat().st_size, 'bytes')
