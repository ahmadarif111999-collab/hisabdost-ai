"""FRIDAY local text assistant. Standard library only, no shell or ERP access."""
import http.client
import json
import re
import sys
import unicodedata
from decimal import Decimal, ROUND_HALF_UP, localcontext
from pathlib import Path

FAST = 'qwen3.5:4b'
DEEP = 'qwen3.5:9b-q4_K_M'
HOST = '127.0.0.1'
PORT = 11434
SYSTEM = (
    "You are FRIDAY, a local text assistant. Answer in the user's language and script, "
    "including Urdu or Roman Urdu. Be concise. Ask for missing facts. You cannot access "
    "accounts, files or device controls. Do not claim to have acted or seen records. "
    "Never invent accounting entries, balances, rates or tax advice. Refer financial "
    "calculations to /calc and ERP transactions to the authorized HisabDost workflow."
)
HERE = Path(__file__).resolve().parent
DATA = HERE if (HERE/'accounting-library.json').is_file() else HERE.parents[1]/'apps/web/lib'
def read(name):
    return json.loads((DATA/name).read_text(encoding='utf-8'))
CARDS = read('accounting-library.json')
TERMS = read('transaction-dictionary.json')

def normalize(s):
    s = unicodedata.normalize('NFKC',s).casefold()
    s = re.sub('[\u0640\u064b-\u065f]','',s)
    s = s.translate(str.maketrans('يىك٫٬','ییک.,'))
    return ''.join(str(unicodedata.decimal(c)) if c.isdecimal() else c for c in s)

def words(s):
    return ' '+re.sub(r'[\W_]+',' ',normalize(s)).strip()+' '

def has(text, name):
    return any(words(t) in text for t in TERMS[name])

def language(s):
    if re.search(r'[\u0621-\u064a\u0671-\u06d3]',s):
        return 'ur'
    return 'roman' if has(words(s),'roman') else 'en'

def retrieve(s):
    text = words(s)
    ranked = []
    for c in CARDS:
        terms = set([c['title'],c['id'],*c['terms']])
        score = sum(len(t.split())**2 for t in terms if words(t) in text)
        if score:
            ranked.append((score,c))
    return [c for _,c in sorted(ranked,key=lambda p:-p[0])]

def policy(s):
    text = words(s)
    test = lambda key: has(text,key)
    c = test('customer')
    v = test('supplier')
    if test('tax'):
        return 'salesTax' if any(words(k) in text for k in ('sales tax','gst','سیلز ٹیکس')) else 'tax'
    if test('advance'):
        return 'advance'
    if test('invoice') and any(words(k) in text for k in ('register','list','رجسٹر','فہرست')):
        return 'invoice'
    expenses=[k for k in ('rent','fuel','electricity','internet') if test(k)]
    if expenses:
        if len(expenses)>1 or test('exception') or test('receipt') or sum(test(k) for k in ('bank','cash','wallet','credit'))>1:
            return 'clarify'
        return 'expenses' if expenses[0] in ('fuel','internet') else expenses[0]
    if (v or c or test('invoice') or test('outstanding')) and (test('receipt') or test('payment') or test('outstanding') or (v or c) and test('invoice')):
        if sum(test(k) for k in ('bank','cash','wallet'))!=1 or test('exception') or test('credit') or (v and c) or (test('receipt') and (v or test('payment'))):
            return 'clarify'
        if v and test('payment'):
            return 'payment'
        if test('receipt') or c and test('payment'):
            return 'receipt'
        return 'clarify'
    return None

FIELDS={'invoice':'total receipts credits','cash':'opening received paid',
        'margin':'net-sales net-profit','balance':'debits credits'}
def calculate(s):
    parts=normalize(s).split()
    if not parts or parts[0] not in FIELDS:
        raise ValueError("Choose /calc invoice, cash, margin or balance. Type /help for inputs.")
    kind,*values=parts
    if len(values)!=len(FIELDS[kind].split()) or any(
        not re.fullmatch(r'-?(?:[0-9]{1,12}|[0-9]{1,3}(?:,[0-9]{3}){1,3})(?:\.[0-9]{1,2})?',x) for x in values):
        raise ValueError('Expected /calc '+kind+' '+FIELDS[kind]+' in digits.')
    with localcontext() as ctx:
        ctx.prec=36
        nums=[Decimal(x.replace(',','')) for x in values]
        if any(x<0 and not (kind=='margin' and i==1) for i,x in enumerate(nums)):
            raise ValueError('Only net profit may be negative here.')
        a,b=nums[:2]
        if kind=='balance':
            return 'Totals match. Verify the source.' if a==b else f'Difference {abs(a-b):,.2f}. Do not post.'
        if kind=='margin':
            if not a:
                raise ValueError('Undefined margin with zero sales.')
            return f'Net margin {(b*100/a).quantize(Decimal("0.01"),rounding=ROUND_HALF_UP):,.2f}%'
        if kind=='cash':
            return f'Closing cash {a+b-nums[2]:,.2f}'
        if a<b+nums[2]:
            raise ValueError('Allocation exceeds invoice. Check credits.')
        return f'Open balance {a-b-nums[2]:,.2f}'

def pick(prompt,mode,available):
    detailed = len(prompt)>240 or re.search(
        r'analys|analyz|compare|explain|detailed|reason|financial|forecast|summari[sz]e|samjha|tafseel|tulna|تجزیہ|موازنہ|سمجھا|تفصیل',normalize(prompt))
    order = [DEEP,FAST] if mode=='9b' or mode=='auto' and detailed else [FAST,DEEP]
    for m in order:
        if m in available:
            return m
    raise RuntimeError('No permitted local model.')

def request(path, payload=None, on_text=None, expected=None):
    conn = http.client.HTTPConnection(HOST, PORT, timeout=180)
    try:
        body = json.dumps(payload, ensure_ascii=False).encode('utf-8') if payload is not None else None
        conn.request("POST" if payload is not None else "GET", "/api/" + path, body,
                     {"Content-Type":"application/json","Accept":"application/x-ndjson, application/json"})
        reply = conn.getresponse()
        if reply.status != 200:
            raise RuntimeError("Local Ollama request failed (HTTP %s)." % reply.status)
        if on_text is None:
            return json.loads(reply.read())
        for line in reply:
            if not line.strip():
                continue
            item = json.loads(line)
            if 'error' in item or item.get('model') != expected:
                raise RuntimeError('Unexpected local model response.')
            content = item.get('message',{}).get('content','')
            if content:
                on_text(''.join(c for c in content if c in '\n\t' or ord(c)>=32 and not 127<=ord(c)<=159))
            if item.get('done'):
                return item
        raise RuntimeError('Incomplete local response.')
    finally:
        conn.close()


def chat(prompt,history,mode,lang):
    topic=policy(prompt)
    refs=retrieve(prompt)
    if topic=='clarify':
        print({'en':'Confirm the party, payment method and original bill first.',
               'ur':'پہلے فریق، ادائیگی کا طریقہ اور اصل بل بتائیں۔',
               'roman':'Pehle party, payment ka tareeqa aur asal bill confirm karein.'}[lang])
        return
    ref=next((r for r in CARDS if r['id']==topic),refs[0] if refs else None)
    if ref:
        print('[Local reference · '+ref['title']+']\n'+ref[lang]+'\n'+ref['source'])
        if topic or ref['id'] in ('tax','salesTax','receipt','payment','journal','rent','advance') or re.search(r'\d',prompt):
            if re.search(r'\d',prompt):
                print('For exact figures use /calc. Type /help for the inputs.')
            return
    if re.search(r'\d',prompt) and re.search(
            r'\b(pkr|rupees?|balance|profit|debit|credit|sales?|cash|margin|expense|munafa|baqi|kharcha|raqam|calculate)\b|رقم|باقی|منافع|حساب|روپے',normalize(prompt)):
        print('For exact figures use /calc. Type /help for the inputs.')
        return
    installed={m['name'] for m in request('tags')['models']}
    model=pick(prompt,mode,installed)
    source=SYSTEM+' Reply in '+{'ur':'Urdu script','roman':'Roman Urdu in Latin letters','en':'English'}[lang]+'.'
    if ref:
        source+=' Explain this reference without changing the treatment or adding amounts. '+ref[lang]
    old=[] if ref else history[-4:]
    while old and sum(len(r['content']) for r in old)+len(prompt)>1350:
        old=old[2:]
    user={'role':'user','content':prompt}
    received=[]
    print('['+model+'] ',end='',flush=True)
    def emit(piece):
        received.append(piece)
        print(piece,end='',flush=True)
    result=request('chat',dict(model=model,think=False,stream=True,keep_alive='3m',
        messages=[dict(role='system',content=source),*old,user],
        options=dict(num_ctx=2048,num_predict=240,temperature=0.1)),emit,model)
    print()
    if result.get('done_reason')!='stop':
        print('Incomplete answer. Ask a shorter question.')
    elif not ref:
        history[:]=old+[user,dict(role='assistant',content=''.join(received))]

def help_text():
    print('FRIDAY  |  Local text  |  English · اردو · Roman Urdu')
    print('/mode auto|4b|9b    /lang auto|en|ur|roman    /guide topic    /clear    /quit')
    for op,fields in FIELDS.items():
        print('/calc '+op+' '+fields)
    print('Keep company records in HisabDost. FRIDAY cannot post or control this device.')

def main():
    help_text()
    history=[]
    mode=lang='auto'
    while True:
        try:
            q=input('\nYou > ').strip()
        except (EOFError,KeyboardInterrupt):
            return
        if not q:
            continue
        if len(q)>1200:
            print('Keep input under 1,200 characters.')
            continue
        cmd,_,arg=q.partition(' ')
        cmd=cmd.lower()
        if cmd in ('/quit','/exit'):
            return
        if cmd=='/clear':
            history.clear()
            print('Conversation cleared.')
            continue
        if cmd=='/mode' and arg in ('auto','4b','9b'):
            mode=arg
            print('Preferred model',arg)
            continue
        if cmd=='/lang' and arg in ('auto','en','ur','roman'):
            lang=arg
            print('Language',arg)
            continue
        script=language(arg if cmd=='/guide' else q) if lang=='auto' else lang
        if cmd=='/guide':
            rows=retrieve(arg) if arg else CARDS
            if not arg:
                print(' · '.join(r['title'] for r in rows))
            elif not rows:
                print('No matching local reference.')
            else:
                for r in rows[:2]:
                    print(r['title'],'·',r['source'],'\n'+r[script])
            continue
        if cmd=='/calc':
            try:
                print(calculate(arg))
            except ValueError as exc:
                print(exc)
            continue
        if cmd.startswith('/'):
            help_text()
            continue
        try:
            chat(q,history,mode,script)
        except (OSError,RuntimeError,ValueError,KeyError,http.client.HTTPException):
            print('Start Ollama locally and check the model. The offline guide and calculators remain available.')
        except KeyboardInterrupt:
            print('Cancelled.')

if __name__=='__main__':
    main()
