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


LANGS = ('en','ur','roman')
RULES = read('guide-rules.json')
LINK_WORDS = set(RULES['calcWords'].split('|'))

def message(code, language):
    return RULES['messages'][code][LANGS.index(language)]

def contains(text, choices):
    return any(' '+s+' ' in text for s in choices.split('|'))

def scaled(m):
    unit=m[2]
    factor = 1000 if unit in ('ہزار','hazar','hazaar','thousand') else 10000000 if unit in ('کروڑ','crore') else 100000
    return str(int(Decimal(m[1])*factor))

def figures(q, lang):
    s=normalize(q)
    if not re.search('[0-9]',s):
        return
    s=re.sub(r'(?<![\w.,+-])([0-9]{1,8}(?:\.[0-9]{1,2})?)\s+(hazar|hazaar|thousand|ہزار|lakh|lac|لاکھ|crore|کروڑ)\b',scaled,s)
    s=re.sub(r'[،؛;:؟?]|[,.](?=\s|$)',' ',s)
    s=' '.join(s.split())
    for kind,labels in RULES['figures'].items():
        remaining,values=s,[]
        for names in labels:
            alternatives='|'.join(map(re.escape, sorted(names.split('|'),key=len,reverse=True)))
            pat=r'(?<!\S)(?:'+alternatives+r')\s+(-?[0-9][\d,]*(?:\.\d+)?)(?=\s|$)'
            matches=re.findall(pat,remaining)
            if len(matches)!=1:
                break
            remaining=re.sub(pat,' ',remaining)
            values.extend(matches)
        if len(labels)!=len(values):
            continue
        if kind=='invoice' and re.search(r'\bless (?:allocated receipts|receipts|credits|credit notes)\b',s):
            remaining=re.sub(r'\bless\b',' ',remaining,count=1)
        if kind=='cash':
            if re.search(r'\bplus (?:receipts|cash received|received)\b',s):
                remaining=re.sub(r'\bplus\b',' ',remaining,count=1)
            if re.search(r'\bminus (?:payments|cash paid|paid)\b',s):
                remaining=re.sub(r'\bminus\b',' ',remaining,count=1)
        if set(remaining.split())-LINK_WORDS or 'or' in remaining.split():
            return message('invalid',lang)
        try:
            result=calculate(' '.join([kind]+values))
        except ValueError as exc:
            code='zero' if 'zero' in str(exc) else 'excess' if 'exceeds' in str(exc) else 'invalid'
            return message(code,lang)
        value=re.search(r'-?[\d,]+\.\d{2}%?',result)
        if not value:
            return message('same',lang)
        return message(kind,lang)+'  '+value[0]+(' · '+message('stop',lang) if kind=='balance' else '')

def resolve(q,lang,pending=None):
    """Returns text and one scoped follow-up, with no raw conversation in storage."""
    s=words(q)
    test=lambda name:has(s,name)
    hit=lambda name:contains(s,RULES[name])
    def warn(code):
        return message(code,lang),None
    def card(name,via=None):
        c=next(c for c in CARDS if c['id']==name)
        code=(('C' if via=='cash' else 'B')+('RV' if name=='receipt' else 'PV')+' · ') if via else ''
        return code+c[lang]+'\n'+c['source'],None
    if hit('risk'):
        return warn('restricted')
    if hit('current'):
        return warn('offline')
    # General writing constraints (e.g. "do not invent a time") are not reversals.
    # Keep global safety checks above and action requests on the review path.
    if not pending and not hit('otherAction') and (test('exception') or hit('negative')):
        financial = (any(test(k) for k in TERMS if k not in ('exception','roman'))
                     or hit('askBalance') or contains(s,'voucher|ledger|accounting|account|payment|pay|money|pkr|rupees|deposit|retainer|prepay|margin|finance|expense|entries|transaction|واوچر|رقم|روپے|کھاتہ|raqam|kharcha|hisaab')
                     or any(contains(s,v) for group in ('reference','corrected','cardTerms')
                            for v in RULES[group].values()))
        if not financial:
            return None,None
    if not re.search(r'\d',q) and not hit('otherAction') and not any(test(k) for k in ('bank','cash','wallet','credit','receipt','payment')):
        corrected=[k for k,v in RULES['corrected'].items() if contains(s,v)]
        if len(corrected)==1:
            return card(corrected[0])
        if len(corrected)>1:
            return warn('review')
    if hit('otherAction') or contains(s,'do not|not yet|nahi|nhi|نہیں|نہ|cancelled|refunded|refund|reversal|منسوخ|واپس'):
        return warn('review')
    methods=[k for k in ('cash','bank','credit','wallet') if test(k)]
    method=methods[0] if len(methods)==1 and methods[0] in ('bank','cash') else None
    if pending and method and s.strip() in ('bank','cash','naqad','nakad','naqd','نقد','بینک','کیش','bank transfer','bank se','cash se'):
        return card(pending,method)
    value=figures(q,lang)
    if value:
        return value,None
    isnum=bool(re.search(r'\d',q))
    if not isnum and hit('request'):
        for topic,terms in RULES['reference'].items():
            if contains(s,terms):
                return card(topic)
    if isnum and contains(s,'invoice|bill|انوائس|بل') and contains(s,'credit|credit notes|credit note|credits|کریڈٹ|کریڈٹ نوٹ'):
        return warn('invalid')
    if test('tax'):
        return card('salesTax' if contains(s,RULES['cardTerms']['salesTax']) else 'tax')
    if test('invoice') and hit('register'):
        return card('invoice')
    if hit('askBalance') and not isnum:
        return card('journal')
    if test('profit'):
        return warn('invalid') if isnum else card('profit')
    if test('advance') or contains(s,'customer deposit|prepay|retainer|security deposit|deposit received'):
        return card('advance')
    vendor,customer,received,paid=[test(k) for k in ('supplier','customer','receipt','payment')]
    if len(methods)>1:
        return warn('conflict')
    if (vendor and (customer or received)) or test('exception') or hit('negative'):
        return warn('review')
    if (vendor or customer or test('invoice') or test('outstanding')) and (paid or received) and not any(test(k) for k in ('rent','electricity','fuel','internet')):
        if (paid and received) or hit('part') or test('credit') or test('wallet'):
            return warn('review')
        if vendor and paid:
            side='payment'
        elif received or customer and paid and contains(s,'customer paid|buyer paid|client paid|customer settled|customer ne|گاہک نے|خریدار نے'):
            side='receipt'
        else:
            return warn('ambiguous')
        if not method:
            return message('method',lang),side
        return card(side,method)
    for topic,terms in RULES['cardTerms'].items():
        if contains(s,terms):
            return card(topic)
    if isnum and contains(s,'invoice|debits|debit|credits|credit|margin|ڈیبٹ|کریڈٹ|انوائس'):
        return warn('invalid')
    if paid or received:
        if not any(test(k) for k in ('rent','electricity','fuel','internet')):
            return warn('ambiguous')
    if hit('request'):
        refs=retrieve(q)
        if refs:
            return card(refs[0]['id'])
    return None,None

STATUS_TEXT=[
 ('Invoice paid','انوائس ادا ہو گئی','Invoice ada ho gayi'),
 ('Payment pending','ادائیگی باقی ہے','Payment baqi hai'),
 ('Invoice received','انوائس موصول ہوئی','Invoice mil gayi'),
 ('Payment received','رقم وصول ہو گئی','Raqam wasool ho gayi'),
 ('Invoice overdue','انوائس کی تاریخ گزر گئی','Invoice ki tareekh guzar gayi'),
 ('Awaiting approval','منظوری کا انتظار ہے','Manzoori ka intizar hai'),
 ('Order confirmed','آرڈر کی تصدیق ہو گئی','Order confirm ho gaya'),
 ('Payment cancelled','ادائیگی منسوخ ہو گئی','Payment mansookh ho gayi'),
 ('Balance due','واجب الادا رقم','Baqi raqam'),
 ('Receipt issued','رسید جاری ہو گئی','Raseed jaari ho gayi'),
 ('Goods delivered','سامان پہنچا دیا گیا','Samaan pohancha diya gaya')
]

def writing(command,arg,lang):
    """Closed text tools preserve supplied references. They never send anything."""
    if command=='/translate':
        target,_,text=arg.partition(' ')
        source,_,ref=text.partition('|')
        if target in LANGS and (not ref or re.fullmatch(r'[\w ./#-]{1,65}',ref)):
            for phrase in STATUS_TEXT:
                if words(source).strip() and words(source) in [words(p) for p in phrase]:
                    return phrase[LANGS.index(target)]+(' · '+ref.strip() if ref.strip() else '')
        return 'Use /translate en|ur|roman followed by a phrase from /phrases and an optional | reference.'
    if command=='/brief':
        lines=[x.strip() for x in re.split(r'(?<=[!?۔؟])\s*|(?<=\.)\s+',arg) if x.strip()]
        if not lines:
            return 'Supply the text to summarize.'
        # Return source sentences verbatim so references and amounts stay unchanged.
        ranked=sorted(range(len(lines)),key=lambda i:(
            -int(bool(re.search(r'\b(please|urgent|due|deadline|confirm|check|pay|review|karein|karo|zaroori)\b|چیک|ضروری|براہ کرم|تصدیق|کریں',lines[i],re.I))),
            -int(bool(re.search(r'\d',lines[i]))),i))
        selected=sorted(ranked[:max(1,min(3,len(lines)//3))])
        return ' '.join(lines[i] for i in selected)
    if command=='/draft':
        bits=arg.split()
        if len(bits)!=3 or bits[0]!='reminder' or not re.fullmatch(r'[\w./#-]{1,48}',bits[1]) or not re.fullmatch(r'[0-9]{1,12}(?:\.[0-9]{1,2})?',normalize(bits[2])) or Decimal(normalize(bits[2]))<=0:
            return 'Use /draft reminder reference positive-amount'
        _,ref,amount=bits
        return {'en':f'Please review {ref} for PKR {amount} and confirm the payment status. Thank you.',
                'ur':f'براہ کرم {ref} کی رقم {amount} روپے اور ادائیگی کی صورت حال کی تصدیق کریں۔ شکریہ۔',
                'roman':f'Meherbani kar ke {ref} ki raqam PKR {amount} aur payment ki surat-e-haal confirm karein. Shukriya.'}[lang]


def pick(prompt,mode,available):
    detailed = len(prompt)>240 or re.search(
        r'analys|analyz|compare|explain|detailed|reason|financial|forecast|summari[sz]e|samjha|tafseel|tulna|تجزیہ|موازنہ|سمجھا|تفصیل',normalize(prompt))
    if re.search(r'\b(ledger|journal|revenue|receivable|payable|reconcile|munaafa|farokht|tijarat|accounting)\b|کھات|کاروبار|حساب',normalize(prompt)):
        detailed=True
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


def one_sentence(prompt):
    return contains(words(prompt),'one sentence|single sentence|one line|one short sentence|ایک جملے|ایک جملہ|ایک سطر|ایک لائن|aik jumla|ek jumla|aik jumle|ek jumle|aik line|ek line')

def valid_sentence(text,prompt,lang):
    # Validate the visible constraint before printing or storing the response.
    text=text.strip()
    if not text or '\n' in text or len(text)>450:
        return False
    if len(re.split(r'[.!?؟۔]+\s*',re.sub(r'(?<=\d)[.](?=\d)','',text).rstrip('.!?؟۔')))>1:
        return False
    if lang=='ur' and not re.search('[ا-ے]',text):
        return False
    if lang!='ur' and (not re.search('[a-zA-Z]',text) or re.search('[ا-ے]',text)):
        return False
    if contains(words(prompt),'do not invent a time|omit the time|no time|without mentioning time|waqt mat|وقت شامل نہ') and (
            contains(words(text),'time|timing|am pm|o clock|noon|morning|evening|waqt|baje|وقت|بجے')
            or re.search(r'\d\s*(?::\s*\d|[ap]m\b)',normalize(text))):
        return False
    digits=lambda value:re.findall(r'\d+',normalize(value))
    return all(n in digits(prompt) for n in digits(text))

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
    short=not ref and one_sentence(prompt)
    model=pick(prompt,'9b' if short and mode=='auto' else mode,installed)
    source=SYSTEM+' Reply in '+{'ur':'Urdu script','roman':'Roman Urdu in Latin letters','en':'English'}[lang]+'.'
    if short:
        style={
            'en':'Use brief, natural English, ideally under 18 words. Give the request directly. Example: Could you please share the report?',
            'roman':'Roman Urdu, Latin letters only. Misal: Narmi se report maango. Jawab: Kya aap meherbani kar ke report bhej sakte hain?',
            'ur':'صرف اردو میں لکھیں۔ مثال کے طور پر اگر صارف کہے کہ نرمی سے رپورٹ مانگیں تو جواب لکھیں: کیا آپ براہ کرم رپورٹ بھیج سکتے ہیں؟'
        }[lang]
        source=('Act as a copywriter. Return exactly ONE finished sentence ready to use. '
                'For a note or request, speak directly to the recipient in the voice of the sender. '
                'Keep the supplied facts. Silently omit unknown details. Never refer to missing information or ask for more details. '
                'No preamble, labels or commentary. No access to devices, accounts or current data. '
                'Never invent financial data or claim an action was taken. '+style)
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
        if not short:
            print(piece,end='',flush=True)
    result=request('chat',dict(model=model,think=False,stream=True,keep_alive='3m',
        messages=[dict(role='system',content=source),*old,user],
        options=dict(num_ctx=2048,num_predict=240,temperature=0.1)),emit,model)
    if short:
        text=''.join(received).strip()
        if result.get('done_reason')!='stop' or not valid_sentence(text,prompt,lang):
            print({'en':'I could not verify the sentence. Please rephrase.',
                   'ur':'جملے کی تصدیق نہیں ہو سکی۔ براہ کرم سوال دوبارہ لکھیں۔',
                   'roman':'Jumlay ki tasdeeq nahi ho saki. Dobara likhein.'}[lang])
            return
        print(text,end='')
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
    print('/brief text    /draft reminder INV-42 850    /phrases    /translate ur Payment pending | INV-42')
    print('Keep company records in HisabDost. FRIDAY cannot post or control this device.')

def main():
    help_text()
    history=[]
    mode=lang='auto'
    pending=None
    while True:
        try:
            q=input('\nYou > ').strip()
        except (EOFError,KeyboardInterrupt):
            return
        if not q:
            continue
        if len(q)>1200:
            pending=None
            print('Keep input under 1,200 characters.')
            continue
        if any(ord(ch)<32 or 127<=ord(ch)<160 for ch in q):
            pending=None
            print('Remove control characters and try again.')
            continue
        cmd,_,arg=q.partition(' ')
        cmd=cmd.lower()
        previous,pending=pending,None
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
        if cmd=='/phrases':
            for phrase in STATUS_TEXT:
                print('  ·  '.join(phrase))
            continue
        if cmd in ('/translate','/brief','/draft'):
            print(writing(cmd,arg,script))
            continue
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
            if previous and words(q).strip() in ('cash','bank','naqad','نقد','بینک','کیش'):
                script=previous[1]
            answer,side=resolve(q,script,previous[0] if previous else None)
            if answer:
                print(answer)
                if side:
                    pending=(side,script)
                continue
            chat(q,history,mode,script)
        except (OSError,RuntimeError,ValueError,KeyError,http.client.HTTPException):
            print('Start Ollama locally and check the model. The offline guide and calculators remain available.')
        except KeyboardInterrupt:
            print('Cancelled.')

if __name__=='__main__':
    main()
