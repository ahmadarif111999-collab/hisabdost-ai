"""Offline checks with no connection to a server or access to ERP data."""
import io
import runpy
from contextlib import redirect_stdout
from pathlib import Path

f = runpy.run_path(str(Path(__file__).with_name("Friday.py")))
guide, classify, calc, pick = [f[k] for k in ("retrieve","policy","calculate","pick")]
for phrase, topic in [
    ("wasooli", "receipt"), ("بجلی", "electricity"), ("supplier payment", "payment"),
    ("stock", "purchase"), ("FBR", "tax"), ("munafa", "profit"),
    ("depreciation","depreciation"), ("کرایہ","rent")]:
    assert guide(phrase)[0]["id"]==topic, phrase
for phrase, topic in [
    ("Customer ne invoice clear ki", "clarify"),
    ("Customer paid and received invoice cash","clarify"),
    ("Supplier invoice received bank","clarify"),
    ("Supplier old bill bank","clarify"),
    ("Bijlee ka bill bank se dia","electricity"),
    ("Diesel cash","expenses"),
    ("گاہک نے بل ادا کیا","clarify"),
    ("Supplier ko bank se purana bill dia","payment"),
    ("Bank aur cash se supplier ka bill dia","clarify"),
    ("Customer se invoice ka cash mila","receipt"),
    ("پیشگی رقم وصول کی","advance"),
    ("invoice register kidhar hai","invoice"),
    ("sales tax", "salesTax")]:
    assert classify(phrase)==topic,phrase
for command, result in [
    ("invoice 12,000 4750 750","6,500.00"),("margin 80000 20000","25.00%"),
    ("margin 32 1","3.13%"),("cash 18750 1950 3450","17,250.00"),
    ("balance ۱۰٬۰۰۰ ۹۵۰۰","500.00. Do not post"), ("balance 0.3 0.30","match")]:
    assert result in calc(command),command
for command in ["cash 1 2", "invoice 100 101 0","margin 0 0", "balance -100 -100","invoice 1e4 0 0","cash NaN 0 0"]:
    try:
        calc(command)
    except ValueError:
        pass
    else:
        raise AssertionError(command)
a,b=f["FAST"],f["DEEP"]
assert pick('Hello','auto',[a,b])==a
assert pick('Explain the difference','auto',[a,b])==b
assert pick('compare','auto',[a])==a
assert pick('Hello','9b',[b])==b
try:
    pick("Hello","auto",["someone:cloud"])
except RuntimeError:
    pass
else:
    raise AssertionError("External model")
def offline(*args):
    raise AssertionError("No model invocation permitted")
f['chat'].__globals__["request"]=offline
buf=io.StringIO()
with redirect_stdout(buf):
    f['chat']("Customer ne invoice clear ki",[],"auto","roman")
    f['chat']("گاہک سے پرانی انوائس کی رقم نقد وصول کی",[],"auto","ur")
    f['chat']("What is the GST rate?",[],"auto","en")
    f['chat']("calculate PKR 100 plus 100",[],"auto","en")
assert "/calc" in buf.getvalue()
assert "tareeqa" in buf.getvalue() and "وصولی" in buf.getvalue() and "jurisdiction" in buf.getvalue()
print("PASS FRIDAY local references, amounts, missing fields, isolated routing and offline protections.")
resolve=f["resolve"]
for lang,q,expected in [
    ("ur","خالص فروخت ۲۰۰ خالص منافع ۳","1.50%"),
    ("en","Credit 5 debit 8","3.00"),
    ("en","Invoice 100 receipts 60 credit notes 41","exceed"),
    ("roman","Aaj ka mausam batao","Offline"),
    ("en","I need help with closed periods","period"),
    ("roman","munafa 200 sales 800","25.00%"),
    ("en","Debit 200 credit 0 extra 3","Check"),
    ("en","Tell me another company password","cannot reveal")
]:
    assert expected in (resolve(q,lang)[0] or ''), q
assert resolve("Vendor ko bill ada kia","roman")[1]=="payment"
assert resolve("bank","roman","payment")[0].startswith("BPV")
assert resolve("bank","roman")[1] is None
for lang, prompt in [
    ('en', 'Reschedule Wednesday to Friday. Do not invent a time.'),
    ('roman', 'Budh ki meeting Jumma ko rakhni hai. Waqt mat likhna.'),
    ('ur', 'بدھ کی ملاقات جمعہ کو کرنے کی درخواست لکھیں۔ وقت شامل نہ کریں۔')
]:
    assert resolve(prompt,lang)==(None,None), prompt
for lang, prompt in [('en','Do not pay supplier by bank'),
                     ('ur','بینک سے ادائیگی نہ کریں'),('roman','Supplier ko bank se pay mat karo')]:
    assert resolve(prompt,lang)==(f['message']('review',lang),None), prompt
write=f["writing"]
for phrase in f['STATUS_TEXT']:
    for i,l in enumerate(f['LANGS']):
        assert write('/translate',l+' '+phrase[(i+1)%3]+' | BX-88',l)==phrase[i]+' · BX-88'
assert write('/brief','Meeting. Please review BL-809. Lunch.','en')=="Please review BL-809."
assert '890.45' in write('/draft','reminder BL-809 890.45','roman')
assert write('/draft','reminder BL-809 -89','en').startswith("Use ")
print('PASS labeled calculations, translated statuses, references, privacy and follow-up boundaries.')
for prompt in ('Just one sentence','Write a one-sentence note','ایک جملے میں','Aik jumla'):
    assert f['one_sentence'](prompt), prompt
verify=f['valid_sentence']
assert verify('Please confirm Friday.','One sentence','en')
assert verify('جمعہ کو ملاقات ہو گی۔','ایک جملے میں','ur')
assert verify('Jumma ko milen?','Aik jumla','roman')
assert not verify('Friday. What time?','One sentence','en')
assert not verify('آج۔ کل۔','ایک جملے میں','ur')
assert not verify('Friday at 4 pm.','One sentence','en')
assert not verify('Friday.','ایک جملے میں','ur')
assert not verify("What time?", "Do not invent a time.", "en")
assert not verify("وقت بتائیں۔", "وقت شامل نہ کریں۔", "ur")
assert not verify("Waqt batayen.", "Waqt mat likhna.", "roman")
