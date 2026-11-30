# Run on the existing Ubuntu relay server. Read-only test API.
import json, getpass, urllib.request, urllib.parse
from pathlib import Path
base='https://thekeul-ecount.duckdns.org/ecount'
token=Path('/opt/ecount-proxy/relay-token').read_text().strip()
app=Path('/opt/ecount-proxy/app.py').read_text()
if 'https://sboapiAC.ecount.com' not in app or 'https://oapiAC.ecount.com' in app: raise SystemExit('Test host not verified; stopped')
def call(path,body,session=None):
    url=base+path+('?' + urllib.parse.urlencode({'SESSION_ID':session}) if session else '')
    req=urllib.request.Request(url,json.dumps(body).encode(),{'Content-Type':'application/json','X-Relay-Token':token})
    with urllib.request.urlopen(req,timeout=60) as r: result=json.load(r)
    if str(result.get('Status'))!='200' or result.get('Error'): raise SystemExit('API failed; stopped')
    return result
login=call('/OAPI/V2/OAPILogin',{'COM_CODE':input('Company code: '),'USER_ID':input('User ID: '),'API_CERT_KEY':getpass.getpass('Test API key: '),'ZONE':'AC','LAN_TYPE':'ko-KR'})
data=call('/OAPI/V2/InventoryBasic/GetBasicProductsList',{},login['Data']['Datas']['SESSION_ID'])['Data']
rows=data['Result']
if not isinstance(rows,list) or not rows: raise SystemExit('No products; stopped')
output=[{k:r.get(k,'') for k in ('PROD_CD','PROD_DES','SIZE_DES','UNIT')} for r in rows if r.get('PROD_CD')]
Path('/tmp/thecle-products.json').write_text(json.dumps(output,ensure_ascii=False),encoding='utf-8')
print('Exported:',len(output),'Reported total:',data.get('TotalCnt'),'Full coverage not verified')
