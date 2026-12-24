"""아카이브 앱 자동 테스트 — 실제로 문제가 났던 쇼핑몰 모양들을 다시 확인해요.

실행: python tests/run_tests.py   (playwright 필요: pip install playwright && python -m playwright install chromium)
쇼핑몰에 실제로 접속하지 않아요. 페이지 모양을 본뜬 가짜 페이지(window.__testPages)로만 확인해요.
"""
import json, os, pathlib, re, shutil, subprocess, sys, tempfile
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
INDEX = "file://" + str(ROOT / "www" / "index.html")
fails, passes = [], 0
# 시험에는 지어낸 이름과 .test 주소만 써요. '앱이 읽지 않는 큰 쇼핑몰'은 여기에 적지 않고 앱의 목록에서 뽑아요
REAL = (ROOT / "www" / "real.js").read_text(encoding="utf-8")
BIG = re.search(r"const NOFETCH=/\(\^\|\\\.\)\((.*?)\)\$/i", REAL).group(1).replace("\\.", ".").split("|")
SHORTS = re.search(r"const SHORT=/\(\^\|\\\.\)\((.*?)\)\$/i", REAL).group(1).replace("\\.", ".").split("|")
BIGNAME = json.loads(re.search(r"const NOFETCH_NAME=(\{.*?\})", REAL, re.S).group(1))


def big(js):
    """@BIG1@ → 큰 쇼핑몰 목록의 1번 주소 · @NAME1@ → 그 이름"""
    return re.sub(r"@(BIG|NAME)(\d+)@", lambda m: BIG[int(m[2])] if m[1] == "BIG" else BIGNAME[BIG[int(m[2])]], js)


# ---------- 가짜 폰 (tests/fake_phone.js): 가짜 쇼핑몰 · 가짜 구글 드라이브 · 진짜 인터넷은 전부 막음 ----------
PX = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
OPEN = "User-agent: *\nAllow: /"
RULE = "<html><body><h1>이용약관</h1>" + "".join(f"<h3>제{i}조</h3><p>회원과 회사의 권리와 의무, 서비스 이용 조건을 정합니다.</p>" for i in range(1, 12)) + "</body></html>"
BANNED = RULE.replace("</body>", "<p>회원은 크롤러, 로봇 등 자동화된 수단으로 정보를 수집할 수 없습니다.</p></body>")


def phone(b, errs, google=False, setup="", cx=None):
    pg = (cx or b).new_page()
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.route("**/*", lambda r: r.continue_() if r.request.url.startswith(("file:", "data:", "blob:")) else r.abort())
    pg.add_init_script(path=str(ROOT / "tests" / "fake_phone.js"))
    login = "localStorage.setItem('archive-google',JSON.stringify({on:true,email:'t@example.com',name:'t',token:'T',at:Date.now(),auto:true,last:'',lastHash:'',need:false}));" if google else ""
    pg.add_init_script("try{for(const k of ['chartnorm1','charttried1','photofix1','shoefix1'])localStorage.setItem('archive-'+k,'1');" + login + setup + "}catch(e){}")
    pg.goto(INDEX); pg.wait_for_function("window.__archLoaded===true", timeout=20000)
    pg.evaluate("""()=>{const o=document.getElementById('ob');if(o)o.hidden=true;window.nap=ms=>new Promise(r=>setTimeout(r,ms));
      /* 드라이브의 옷 목록 파일 · 동기화(처음 연결하는 동안이면 다시) · 다른 기기가 목록을 고쳐 올린 것처럼 */
      window.BOX=()=>Object.values(window.__drive.files).find(f=>f.name==='archive-backup.json');
      window.SYNC=async()=>{for(let i=0;i<3;i++){try{await window.archiveGoogle.upload();return ''}catch(e){window.__why=e.message;await nap(150)}}return window.__why};
      window.PC=fn=>{const f=BOX(),j=JSON.parse(f.content);fn(j,(id,ch)=>{const x=j.items.find(x=>x.id===id),t=Date.now();Object.assign(x,ch);x.upd=t;x.fu={...(x.fu||{})};for(const k in ch)x.fu[k]=t});f.content=JSON.stringify(j);f.modifiedTime=new Date(Date.now()+9000).toISOString()};
      /* 규칙대로 읽히는지: '읽음' 또는 못 읽은 이유 */
      window.READ=async u=>{try{await window.archiveGetText(u);return '읽음'}catch(e){return e.message||String(e)}};
      window.HITS=u=>window.__net.filter(x=>x.url===u).length}""")
    return pg


def check(name, got, want):
    global passes
    if got == want:
        passes += 1
        print(f"  ✓ {name}")
    else:
        fails.append(name)
        print(f"  ✗ {name}\n      기대: {json.dumps(want, ensure_ascii=False)}\n      실제: {json.dumps(got, ensure_ascii=False)}")


def words(rows):
    return [dict(t=t, x=x, y=y, w=w, h=h) for t, x, y, w, h in rows]


# ---------- 가짜 쇼핑몰 페이지 ----------
LONG = "뒷목 중심 ~ 소매 끝까지의 기장 (레글런 숄더 디테일로 인함)"
def tea_block(sz, a, b, c):
    return f'<div class="sz">{sz}</div><table><tr><td>가슴 단면</td><td>{a}</td></tr><tr><td>총장</td><td>{b}</td></tr><tr><td>{LONG}</td><td>{c}</td></tr></table>'

PD_NONE = '<p>검색결과가 없습니다</p><ul><li><a href="/product/mto-레귤러-카라-드레스-셔츠-블루/91/category/67/display/1/"><span class="name">MTO) 레귤러 카라 드레스 셔츠 (블루)</span></a></li></ul>'
PD_KUBAN = '<ul>' + ''.join(f'<li><a href="/product/x/{n}/category/65/display/1/"><span class="name">{t}</span></a></li>' for n, t in [(292, "쿠반 오픈카라 린넨 셔츠 (그레이)"), (291, "쿠반 오픈카라 린넨 셔츠 (네이비)"), (246, "[Restock] 쿠반 옥스포드 오버 셔츠 (그레이 S.P)")]) + '</ul>'
PAGES = {
    "https://fakemanual-official.test/": '<html><head><title>FAKEMANUAL OFFICIAL</title><meta property="og:site_name" content="FAKEMANUAL"></head><body>shop cart</body></html>',
    "https://www.fakesewing.test/": '<html><head><title>FAKE SEWING LAB</title></head><body>x</body></html>',
    "https://fakefit.test/": '<html><head><title>전혀 다른 회사</title></head><body>x</body></html>',
    "https://sm.test/robots.txt": "User-agent: *\nDisallow: /cart\nSitemap: https://sm.test/sitemap.xml\n",
    "https://sm.test/sitemap.xml": '<?xml version="1.0"?><sitemapindex><sitemap><loc>https://sm.test/sitemap_pages.xml</loc></sitemap><sitemap><loc>https://sm.test/sitemap_products_1.xml</loc></sitemap></sitemapindex>',
    "https://sm.test/sitemap_pages.xml": '<urlset><url><loc>https://sm.test/about</loc></url></urlset>',
    "https://sm.test/sitemap_products_1.xml": '<urlset><url><loc>https://sm.test/goods/view?no=11</loc><image:image><image:title>T1 0.1 TST Boots Black</image:title></image:image></url><url><loc>https://sm.test/products/round-silver-bracelet</loc></url><url><loc>https://sm.test/products/wool-coat-brown</loc></url></urlset>',
    "https://sm.test/product/search.html?keyword=round%20silver%20bracelet": None,
    "https://sm.test/product/search.html?keyword=TST%20Boots": None,
    "https://sm.test/search/suggest.json?q=round%20silver%20bracelet&resources[type]=product&resources[limit]=6": None,
    "https://sm.test/search/suggest.json?q=TST%20Boots&resources[type]=product&resources[limit]=6": None,
    "https://iw.test/mto-soldout": '<html><head><title>[SOLDOUT] T47 Cargo Pants : FAKE FIELD</title></head><body><script>var imweb=1</script><h1>T47 Cargo Pants</h1><span class="real_price">326,000 KRW</span><p>*** 해당 제품은 주문 제작으로 판매됩니다.</p><p>*** 제품 발송 예정일은 주문일 기준 7 영업일 이내 입니다.</p><div class="buy_btn_wrap"><button class="buy">품절</button></div>' + "x" * 300 + '</body></html>',
    "https://iw.test/no-mto": '<html><head><title>Shirt</title></head><body><script>var imweb=1</script><h1>Shirt</h1><span class="real_price">99,000원</span><p>이 상품은 주문 제작 불가 상품입니다.</p><button>장바구니</button>' + "x" * 300 + '</body></html>',
    "https://iw.test/shop_all/?idx=113": '<html><head><title>Test Field T47 Cargo Pants (Denim) : FAKE FIELD</title><meta property="og:title" content="Test Field T47 Cargo Pants (Denim) : FAKE FIELD"><meta property="og:image" content="https://iw.test/a.jpg"></head><body><script>var imweb=1</script><h1>Test Field T47 Cargo Pants (Denim)</h1><div class="pay_detail"><span class="real_price">326,000 KRW</span></div><button>장바구니</button>' + "x" * 300 + '</body></html>',
    "https://os.test/products/777-plain-toe": '<html><head><title>#Burgundy (TS-1000) – Sample Bootmaker Online Shop</title><meta property="og:title" content="#Burgundy (TS-1000)"><meta property="og:site_name" content="Sample Bootmaker Online Shop"><meta property="og:price:amount" content="866"><script src="https://cdn.shopify.com/s/x.js"></script><script>Shopify.currency = {"active":"JPY","rate":"1.0"};</script></head><body>' + "x" * 300 + '</body></html>',
    "https://os.test/products/777-plain-toe.js": json.dumps({"title": "777 plain toe Leather #Burgundy (TS-1000)", "vendor": "Sample Bootmaker Online Shop", "price": 10450000, "images": [], "variants": [{"title": "Burgundy / US6.5 (24.5)", "option1": "Burgundy", "option2": "US6.5 (24.5)", "price": 10450000, "available": True}, {"title": "Burgundy / US7.0 (25.0)", "option1": "Burgundy", "option2": "US7.0 (25.0)", "price": 10450000, "available": False}]}),
    "https://t.test/bag": '<html><head><script type="application/ld+json">{"@type":"Product","name":"T01 SLING BAG","offers":[{"@type":"Offer","name":"T01 SAMPLE DAILY GEAR SLING BAG - PALE GREEN","price":"89000","priceCurrency":"KRW","availability":"https://schema.org/InStock"},{"@type":"Offer","name":"T01 SAMPLE DAILY GEAR SLING BAG - BLACK","price":"89000","priceCurrency":"KRW","availability":"https://schema.org/OutOfStock"}]}</script></head><body>' + "x" * 300 + '</body></html>',
    "https://wd.test/product/search.html?keyword=" + __import__("urllib.parse").parse.quote("TS BRAIDED LEATHER BELT", safe=""): PD_NONE,
    "https://wd.test/product/search.html?keyword=" + __import__("urllib.parse").parse.quote("TS", safe=""): "<p>검색결과가 없습니다</p>",
    "https://wd.test/product/search.html?keyword=" + __import__("urllib.parse").parse.quote("BRAIDED", safe=""): '<ul><li><a href="/product/ts-braided-leather-belt-dark-brown/1280/category/93/display/1/"><span class="name">TS BRAIDED LEATHER BELT (DARK BROWN)</span></a></li></ul>',
    "https://pd.test/product/search.html?keyword=" + __import__("urllib.parse").parse.quote("쿠반 오픈카라 린넨", safe=""): PD_NONE,
    "https://pd.test/product/search.html?keyword=" + __import__("urllib.parse").parse.quote("쿠반", safe=""): PD_KUBAN,
    # 사이즈마다 표가 따로
    "https://t.test/persize": "<html><body><h3>사이즈 정보</h3>" + tea_block(5, 59, 71, 87) + tea_block(6, 61, 73, 89) + "</body></html>",
    # '[ 42 ]' 괄호 사이즈
    "https://t.test/bracket": '<html><body><p>Size (단위 : cm)</p><table><tr><td>Tag size</td><td>[ 42 ]</td><td>[ 44 ]</td><td>[ 46 ]</td></tr><tr><td>어깨</td><td>47</td><td>48.5</td><td>50</td></tr><tr><td>가슴</td><td>60</td><td>63</td><td>66</td></tr><tr><td>총장</td><td>68</td><td>69</td><td>70</td></tr></table></body></html>',
    # 일반 가로형
    "https://t.test/horiz": "<html><body><table><tr><td>cm</td><td>S</td><td>M</td></tr><tr><td>가슴</td><td>55</td><td>57</td></tr></table></body></html>",
    # 식스샵: 옵션 '(품절)' 글자 + 표 안의 S·M은 재고가 아님
    "https://t.test/sixshop": '<html><body><table><tr><td>사이즈Size</td><td>가슴단면</td></tr><tr><td>S</td><td>63</td></tr><tr><td>M</td><td>65</td></tr></table><div class="productOption"><ul><li><span>S (품절)</span></li><li><span>M</span></li><li><span>L</span></li><li><span>XL (품절)</span></li></ul></div></body></html>',
    # 페이지 전체를 감싼 칸 이름에 related가 섞임 + 진짜 관련 상품 칸 + 품절을 속성으로 표시
    "https://t.test/wrap": "<html><head><meta property='og:title' content='시험 울 코트'></head><body><div class='body relatedProductsUse'><h1>시험 울 코트</h1><ul><li data-soldout='true'><span>S</span></li><li data-soldout='false'><span>M</span></li></ul><div class='relatedProducts'><h3>다른 바지</h3><ul><li><span>28 (품절)</span></li><li><span>30</span></li><li><span>32</span></li></ul></div></div>" + "x" * 300 + "</body></html>",
    # 쇼피파이: 'US 8 1/2 (26.5cm)' + '환불 불가' 옵션
    "https://t.test/products/boots-a": '<html><body><div class="shopify-section"></div></body></html>',
    "https://t.test/products/boots-a.js": json.dumps({"title": "V", "vendor": "FAKESHOES", "price": 109539800, "images": [], "variants": [
        {"option1": "Black", "option2": "US 8 (26cm)", "option3": "환불 불가", "available": True},
        {"option1": "Black", "option2": "US 8 1/2 (26.5cm)", "option3": "환불 불가", "available": False},
        {"option1": "Black", "option2": "US 9 (27cm)", "option3": "환불 불가", "available": True}]}),
    # 쇼피파이 색상 × 사이즈
    "https://t.test/products/chino": '<html><body><div class="shopify-section"></div></body></html>',
    "https://t.test/products/chino.js": json.dumps({"title": "CHINO", "vendor": "X", "price": 2000000, "images": [], "variants": [
        {"option1": "Khaki", "option2": "30", "available": True}, {"option1": "Khaki", "option2": "32", "available": False},
        {"option1": "Olive", "option2": "30", "available": False}, {"option1": "Olive", "option2": "32", "available": True}]}),
    # 카페24 색상-사이즈 옵션
    "https://t.test/cafe24": '''<html><head><meta property="og:title" content="WORK JACKET"><meta property="product:price:amount" content="289000"></head><body><script>var option_stock_data = '{\\"P1\\":{\\"option_value_orginal\\":\\"BLACK-M\\",\\"stock_number\\":0,\\"use_stock\\":true,\\"is_selling\\":\\"T\\"},\\"P2\\":{\\"option_value_orginal\\":\\"BLACK-L\\",\\"stock_number\\":2,\\"use_stock\\":true,\\"is_selling\\":\\"T\\"},\\"P3\\":{\\"option_value_orginal\\":\\"NAVY-M\\",\\"stock_number\\":3,\\"use_stock\\":true,\\"is_selling\\":\\"T\\"},\\"P4\\":{\\"option_value_orginal\\":\\"NAVY-L\\",\\"stock_number\\":0,\\"use_stock\\":true,\\"is_selling\\":\\"T\\"}}';</script></body></html>''',
    # 카페24 옵션에 안내 문구가 섞임
    "https://t.test/notice": "<html><body><script>var option_stock_data = '" + json.dumps({"P1": {"option_value_orginal": "8-가죽제품 교환/환불 불가", "stock_number": 2, "use_stock": True, "is_selling": "T"}, "P2": {"option_value_orginal": "8 1/2-가죽제품 교환/환불 불가", "stock_number": 0, "use_stock": True, "is_selling": "T"}}, ensure_ascii=False).replace('"', '\\"') + "';</script></body></html>",
    # 주문 제작 문구
    "https://t.test/mto": '<html><head><meta property="og:title" content="T1_0.1 TST (Black)"></head><body><p>모든 제품은 주문과 동시에 제작이 되며 현재 주문시 약 18주정도 소요됩니다</p></body></html>',
    # 페이지 안 상품 데이터
    "https://t.test/nm": '<html><head><script type="application/ld+json">{"@type":"Product","name":"SAMPLE TRACK JACKET - BLACK","offers":{"@type":"Offer","price":"115","priceCurrency":"USD","availability":"https://schema.org/InStock"}}</script></head><body>' + "x" * 300 + '</body></html>',
    "https://t.test/script": '<html><body><script>window.__DATA__={"options":[{"name":"240","soldOut":true},{"name":"245","soldOut":false},{"name":"250","soldOut":false}],"d":"' + "x" * 300 + '"}</script></body></html>',
}


def settings_tests(b, errs):
    """설정 화면: 눌러서 바꾸면 실제로 작동하고, 껐다 켜도 그대로인지"""
    cx = b.new_context(accept_downloads=True); pg = phone(b, errs, cx=cx)
    pg.evaluate("""async()=>{const d=today(),t=new Date(d+'T00:00:00');t.setDate(0);const last=t.getFullYear()+'-'+String(t.getMonth()+1).padStart(2,'0')+'-15';
      localStorage.setItem('archive-fx',JSON.stringify({at:Date.now(),date:d,r:{KRW:1,JPY:0.1,USD:0.001}}));ITEMS.length=0;
      ITEMS.push({id:'a1',kind:'arc',c:'top',name:'이번 달 셔츠',price:'₩100,000',date:d},{id:'a2',kind:'arc',c:'top',name:'이번 달 니트',price:'¥5,000',date:d},
       {id:'a3',kind:'arc',c:'top',name:'지난달 옷',price:'₩70,000',date:last},{id:'a4',kind:'arc',c:'top',name:'날짜 없는 옷',price:'₩30,000',date:''},{id:'w1',kind:'wish',c:'top',name:'위시 옷',price:'₩900,000',date:d,priority:1});
      await archivePersist();renderPins();setPanel(true)}""")
    press = lambda k: pg.evaluate("k=>document.querySelector('#settings [data-opt=\"'+k+'\"]').click()", k)
    pin = lambda i: pg.evaluate("i=>document.querySelector('#masonry .pin[data-id=\"'+i+'\"] .tx>span').textContent", i)
    bud = lambda: pg.evaluate("[document.getElementById('budgetText').textContent,document.getElementById('budgetBar').style.width]")
    stat = lambda: pg.evaluate("(()=>{ST.ym=null;ST.view='month';renderStats();return document.querySelector('#stBody .hero2 .num').textContent})()")
    check("이번 달 예산: 이번 달에 산 옷만 더하고(지난달 · 날짜 없는 옷 · 위시 빼고) 통계와 같음", [bud(), stat()], [["이번 달 ₩150,000 / ₩300,000 · 50%", "50%"], "₩150,000"])
    on = [pin("a2"), pg.evaluate("ITEMS.find(x=>x.id==='a2').price")]
    press("krw")
    check("원화로 바꿔 보기: 켜면 원화 · 끄면 원래 통화 · 저장된 가격은 그대로", [on, pin("a2"), bud()[0], stat()], [["≈₩50,000", "¥5,000"], "¥5,000", "이번 달 ₩100,000 / ₩300,000 · 33%", "₩100,000"])
    press("hidePrice")
    hid = pg.evaluate("""()=>{openDetail('a1');renderStats();const t=['#masonry','#dtBody','#stBody','#budgetText','#budgetVal'].map(q=>document.querySelector(q).innerHTML).join(' ');
      $('srInput').value='셔츠';renderSearch();const r=/[₩¥]\\s*\\d/.test(t+$('srBody').innerHTML);closeDetail();return r}""")
    check("가격 숨기기: 목록 · 상세 · 통계 · 검색 · 예산에 금액이 안 보임", [hid, pin("a1")], [False, "•••"])
    press("autoplay"); press("budLeft"); press("recents"); pg.evaluate("document.querySelector('#basisSeg [data-b=paid]').click()")
    pg.wait_for_timeout(300)
    calls = pg.evaluate("window.__recents")
    pg.reload(); pg.wait_for_function("window.__archLoaded===true", timeout=20000)
    check("껐다 켜도 설정이 그대로", pg.evaluate("[...document.querySelectorAll('#settings [data-opt]')].map(x=>x.dataset.opt+':'+x.getAttribute('aria-checked')).concat(document.querySelector('#basisSeg [aria-pressed=true]').textContent)"),
          ["krw:false", "budAlert:true", "budLeft:true", "autoplay:false", "hidePrice:true", "recents:false", "bkLock:false", "결제가"])
    check("최근 앱 화면 가리기: 폰에 켬 · 끔을 알려주고 다시 켤 때도 고른 대로", [calls, pg.evaluate("window.__recents")], [[True, False], [False]])
    press("hidePrice")
    slide = pg.evaluate("async()=>{const a=idx;await new Promise(r=>setTimeout(r,6600));const off=idx===a;setOpt('autoplay',true);await new Promise(r=>setTimeout(r,6600));return [off,idx!==a]}")
    check("사진 자동 넘김: 끄면 멈추고 켜면 넘어감", slide, [True, True])
    left = pg.evaluate("""()=>{const o=document.getElementById('ob');if(o)o.hidden=true;openRec();const arc=$('budLeft').hidden;setKind('wish');const a=$('budLeft').textContent;$('fPrice').value='250,000';renderBudLeft();const b=$('budLeft').textContent;setOpt('budLeft',false);renderBudLeft();const c=$('budLeft').hidden;closeRec();return [arc,a,b,c]}""")
    check("위시 담을 때 남은 예산", left, [True, "이번 달 남은 예산 ₩200,000", "이번 달 남은 예산 ₩200,000 · 이 옷을 사면 ₩50,000 넘어요", True])
    warn = pg.evaluate("""()=>{const seen=()=>{const n=document.getElementById('notif'),r=n?n.textContent:'';if(n)n.remove();return r.includes('예산을 넘었어요')};const add=(id,p)=>{ITEMS.push({id,kind:'arc',c:'top',name:id,price:p,date:today()});renderPins();return seen()};
      const r=[add('b1','₩10,000'),add('b2','₩250,000'),add('b3','₩1,000')];ITEMS.splice(ITEMS.findIndex(x=>x.id==='b2'),1);renderPins();setOpt('budAlert',false);r.push(add('b4','₩250,000'));setOpt('budAlert',true);r.push(seen());return r}""")
    check("예산 알림: 넘을 때 한 번만 · 꺼 두면 안 뜨고 · 켜면 뜸", warn, [False, True, False, False, True])
    basis = pg.evaluate("""async()=>{const H=(n,x)=>'<html><head><meta property="og:title" content="'+n+'"><meta property="product:price:amount" content="80000"><meta property="product:price:currency" content="KRW"></head><body>'+x+'</body></html>';
      const S=window.__shop;S['https://ba.test/robots.txt']='User-agent: *\\nAllow: /';S['https://ba.test/p/1']=H('시험 셔츠','<div class="price"><span class="consumer">100,000원</span></div><ul class="relate_list"><li><span class="consumer">555,000원</span></li></ul>');S['https://ba.test/p/2']=H('시험 니트','<ul class="relate_list"><li><span class="consumer">555,000원</span></li></ul>');
      S['https://ba.test/p/3']=H('시험 바지','<meta property="product:sale_price:amount" content="60000">');
      const fill=async b=>{setOpt('basis',b);openRec();$('fLink').value='https://ba.test/p/'+(b==='list'?1:3);await window.__archiveRealFetch();const v=$('fPrice').value;closeRec();return v};const filled=[await fill('list'),await fill('paid')];
      const L=async u=>{const P=await window.archiveReadProduct(u);return [P.price,P.list]};const r=[await L('https://ba.test/p/1'),await L('https://ba.test/p/2')];
      const save=n=>{openRec();const l=$('priceLbl').textContent;$('fName').value=n;document.querySelector('#cats button[data-c=top]').click();$('fPrice').value='10,000';$('recSave').click();const it=ITEMS[0];openDetail(it.id);const s=document.querySelector('.dprice small').textContent;closeDetail();return [l,it.priceBasis,s]};
      r.push(save('결제가 옷'));setOpt('basis','list');r.push(save('정가 옷'));openDetail('a1');r.push(document.querySelector('.dprice small').textContent);closeDetail();setOpt('basis','paid');openDetail('w1');document.querySelector('#dtBody [data-pk=arc]').click();r.push(ITEMS.find(x=>x.id==='w1').priceBasis,filled);closeDetail();return r}""")
    check("가격 기록 기준: 새 옷에 정가/결제가로 적히고 예전 옷은 그대로 · 할인 전 가격은 그 상품 것만 읽음", basis,
          [[80000, 100000], [80000, None], ["가격 (결제가)", "paid", "결제가"], ["가격 (정가)", "list", "정가"], "정가", "paid", ["100,000", "60,000"]])
    cx.close()

    # 백업 파일 암호: 진짜 파일을 만들어서 다시 불러와요 (PC 브라우저처럼)
    def pc():
        c = b.new_context(accept_downloads=True); g = c.new_page(); g.on("pageerror", lambda e: errs.append(str(e))); g.on("dialog", lambda d: d.dismiss())
        g.route("**/*", lambda r: r.continue_() if r.request.url.startswith(("file:", "data:", "blob:")) else r.abort())
        g.goto(INDEX); g.wait_for_function("window.__archLoaded===true", timeout=20000); g.evaluate("()=>{const o=document.getElementById('ob');if(o)o.hidden=true}"); return c, g

    def save_file(g):
        with g.expect_download() as d: g.evaluate("window.archiveExport()")
        return pathlib.Path(d.value.path()).read_text(encoding="utf-8")

    def ask(g, *pw):
        g.wait_for_selector("#pwBox"); [g.locator("#pwBox input").nth(i).fill(x) for i, x in enumerate(pw)]; g.click("#pwBox .go")

    def load_file(g, body):
        with g.expect_file_chooser() as f: g.evaluate("()=>{window.archiveImport()}")
        f.value.set_files({"name": "b.json", "mimeType": "application/json", "buffer": body.encode()})
    has = "ITEMS.some(x=>x.id==='bk1'&&x.name==='비밀 코트')"
    c1, g1 = pc()
    g1.evaluate("async()=>{ITEMS.length=0;ITEMS.push({id:'bk1',kind:'arc',c:'outer',name:'비밀 코트',price:'₩1,000',date:'2026-01-01'});await archivePersist();setPanel(true)}")
    lockb = "document.querySelector('#settings [data-opt=bkLock]')"
    plain = save_file(g1)
    g1.evaluate(lockb + ".click()"); g1.click("#pwBox .pwact button"); cancel = g1.evaluate("opts.bkLock")
    g1.evaluate(lockb + ".click()"); ask(g1, "short", "short"); short = g1.text_content("#pwBox .pwerr"); ask(g1, "시험용암호-1234", "시험용암호-9999"); differ = g1.text_content("#pwBox .pwerr")
    ask(g1, "시험용암호-1234", "시험용암호-1234"); g1.wait_for_selector("#pwBox", state="detached"); g1.reload(); g1.wait_for_function("window.__archLoaded===true")
    locked = save_file(g1)
    kept = g1.evaluate("async()=>JSON.stringify(Object.entries(localStorage)).includes('시험용암호')")
    check("백업 암호: 정해야 켜지고 · 껐다 켜도 켜져 있고 · 파일에 내용이 안 보이고 · 암호 글자는 저장 안 함",
          ["비밀 코트" in plain, cancel, short, differ, g1.evaluate(lockb + ".getAttribute('aria-checked')"), "비밀 코트" in locked, json.loads(locked).get("items"), kept],
          [True, False, "8자 이상으로 정해 주세요", "두 암호가 서로 달라요", "true", False, None, False])
    c2, g2 = pc()
    load_file(g2, locked); ask(g2, "틀린암호-0000"); g2.wait_for_function("document.querySelector('#pwBox .pwerr').textContent.includes('달라')||document.querySelector('#pwBox .pwerr').textContent.includes('다르')"); wrong = g2.evaluate(has)
    ask(g2, "시험용암호-1234"); g2.wait_for_function(has, timeout=15000)
    c3, g3 = pc(); load_file(g3, plain); g3.wait_for_function(has, timeout=15000)
    check("백업 암호: 다른 기기에서 틀린 암호로는 안 열리고 맞는 암호로 열림 · 안 잠근 예전 파일도 그대로 열림", [wrong, g2.evaluate(has), g3.evaluate(has)], [False, True, True])
    g1.evaluate("()=>new Promise(r=>{const q=indexedDB.open('archive');q.onsuccess=()=>{const t=q.result.transaction('meta','readwrite');t.objectStore('meta').delete('bkkey');t.oncomplete=()=>{q.result.close();r()}}})")
    made = []; g1.on("download", lambda d: made.append(1)); g1.evaluate("window.archiveExport()"); g1.wait_for_timeout(400)
    check("백업 암호: 잠그지 못하면 안 잠긴 파일을 만들지 않음", [made, "잠그지 못해서" in g1.text_content("#toast")], [[], True])
    for c in (c1, c2, c3): c.close()


def run():
    with sync_playwright() as p:
        b = p.chromium.launch()
        errs = []

        # ---- 1) 쇼핑몰 페이지 읽기 ----
        pg = b.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.add_init_script("window.__testPages=" + json.dumps(PAGES) + ";")
        pg.goto(INDEX); pg.wait_for_timeout(1200)
        rd = lambda u, expr: pg.evaluate("([u,e])=>window.archiveReadProduct(u).then(P=>(new Function('P','return '+e))(P))", [u, expr])

        check("아임웹: '326,000 KRW' 가격", rd("https://iw.test/shop_all/?idx=113", "[P.price,P.currency]"), [326000, "KRW"])
        check("주문 제작인데 품절 → 주문 마감", rd("https://iw.test/mto-soldout", "[!!P.mto,!!P.closed]"), [True, True])
        check("'주문 제작 불가' 문구는 주문 제작 아님", rd("https://iw.test/no-mto", "!!P.mto"), False)
        smr = pg.evaluate("""async()=>{const a=await window.archiveOfficial.searchShop('https://sm.test','round silver bracelet');const b=await window.archiveOfficial.searchShop('https://sm.test','TST Boots');return [a[0]&&a[0].url,b[0]&&b[0].url]}""")
        check("사이트맵으로 상품 찾기 (검색이 안 되는 쇼핑몰)", smr, ["https://sm.test/products/round-silver-bracelet", "https://sm.test/goods/view?no=11"])
        sd = pg.evaluate("""async()=>{const S=window.archiveSeed;localStorage.removeItem('archive-seedok');const keepSeed=window.BRAND_SEED;
          window.BRAND_SEED=[['가짜매뉴얼','FAKEMANUAL','https://fakemanual-official.test',['가짜메뉴얼','FAKE MANUAL']],['가짜필드','FAKE FIELD','https://www.fakesewing.test',['FAKE SEWING LAB']],['가짜핏','FAKEFIT','https://fakefit.test',[]],['콩','KONGG','https://kongg.test',[]],['콩나','KONGNA','https://kongna.test',[]]];
          const a=S.seedBrandIn('가짜메뉴얼 EMBROIDERED SAMPLE TRACK TOP - BLACK ₩98,300');const b=S.seedBrandIn('NOBODY KNOWS SILVER');const c=S.seedBrandIn('땅콩 케어 콩나물 메주콩');const d2=S.seedBrandIn('콩 부츠 2025');
          const o=await S.seedOfficial({ko:'가짜매뉴얼'});const inBR=BR.brands.some(r=>r.name==='가짜매뉴얼'||(r.aka||[]).includes('FAKEMANUAL'));
          const ig=await S.seedOfficial({ko:'가짜필드'});const bad=await S.seedOfficial({ko:'가짜핏'});window.BRAND_SEED=keepSeed;return [a&&a.en,b,o,inBR,ig,bad,c,d2&&d2.en]}""")
        check("브랜드 목록: 캡처 글자에서 브랜드 찾기 · 공식몰 첫 화면 확인 후 기억 · 안 맞으면 안 씀", sd, ["FAKEMANUAL", None, "https://fakemanual-official.test", True, "https://www.fakesewing.test", "", None, None])
        print("사이즈표")
        check("사이즈마다 따로 있는 표 합치기", rd("https://t.test/persize", "P.chart"),
              {"cols": ["5", "6"], "rows": [["총장", "71", "73"], ["가슴단면", "59", "61"], ["화장", "87", "89"]]})
        check("괄호 사이즈", rd("https://t.test/bracket", "P.chart"),
              {"cols": ["42", "44", "46"], "rows": [["총장", "68", "69", "70"], ["어깨", "47", "48.5", "50"], ["가슴", "60", "63", "66"]]})
        check("가로형 표", rd("https://t.test/horiz", "P.chart"), {"cols": ["S", "M"], "rows": [["가슴", "55", "57"]]})

        print("재고")
        check("식스샵: (품절) 글자, 표 안 S·M 제외", rd("https://t.test/sixshop", "P.stock"), {"S": "out", "M": "in", "L": "in", "XL": "out"})
        check("관련 상품 칸은 빼고, 이 상품을 감싼 칸은 빼지 않음 · 품절 속성", rd("https://t.test/wrap", "P.stock"), {"S": "out", "M": "in"})
        check("쇼피파이: US 8 1/2 (26.5cm) → 265mm, 환불 불가 제외", rd("https://t.test/products/boots-a", "P.stock"), {"260": "in", "265": "out", "270": "in"})
        check("카페24: 옵션 안내 문구 빼기", [rd("https://t.test/notice", "P.stock"), rd("https://t.test/notice", "P.stockBy||null")], [{"8": "in", "8.5": "out"}, None])
        check("쇼피파이 색상별", rd("https://t.test/products/chino", "P.stockBy"), {"Khaki": {"30": "in", "32": "out"}, "Olive": {"30": "out", "32": "in"}})
        check("카페24 색상별", rd("https://t.test/cafe24", "P.stockBy"), {"BLACK": {"M": "out", "L": "in"}, "NAVY": {"M": "in", "L": "out"}})
        check("색상 골라 재고 보기", rd("https://t.test/cafe24", "archiveStockFor(P,'navy')"), {"M": "in", "L": "out"})
        check("페이지 안 상품 데이터", rd("https://t.test/script", "P.stock"), {"240": "out", "245": "in", "250": "in"})
        check("주문 제작 감지", rd("https://t.test/mto", "[!!P.mto,!!P.closed]"), [True, False])

        print("신발 사이즈")
        A = "window.archiveChart"
        check("mm 옵션 → 나라별 표", pg.evaluate(f"{A}.shoeChart(['250','260'],true).rows.map(r=>r[0]+':'+r.slice(1).join('/'))"),
              ["발 길이(mm):250/260", "JP(cm):25/26", "US:7/8", "UK:6/7", "EU:40/41"])
        check("나라별 대응표 'US 8 : 260'", pg.evaluate(f"(()=>{{const P={A}.sizePairsFrom('SIZE(cm) 8 : 260 8 1/2 : 265');return {A}.shoeChart(['8','8.5'],true,P).cols}})()"), ["260", "265"])
        check("옷 사이즈를 신발로 착각 안 함", pg.evaluate(f"{A}.shoeChart(['36','38','40'],false)"), None)
        check("반 사이즈 · cm 표기", pg.evaluate(f"['US 8 1/2','US 8 1/2 (26.5cm)','US 6(24CM)','M','Medium (42)'].map({A}.sizeKey)"), ["8.5", "265", "240", "M", "42"])
        cats = pg.evaluate("""(()=>{const out=[];for(const n of ['SAMPLE TWEED PLEATS BALMACAAN COAT','데님 자켓','와이드 데님 팬츠','그래픽 반팔 티셔츠','테스트 엔지니어 부츠','울 비니']){openRec();$('fName').value=n;autoCat();out.push(recCat+'/'+recSub)}return out})()""")
        cand = pg.evaluate("""(()=>{BR.brands.push({id:'bt1',name:'테스트브랜드',aka:['TESTBRAND'],links:[{label:'공식몰',url:'https://testbrand.test/',auto:true,ev:'사이트 이름: TESTBRAND'}],shops:[]});saveBR();
          const it={brand:'테스트브랜드'},s={url:'https://testbrand.test/p/1'};const before=window.archiveIsOfficial(it,s);
          BR.tab='brand';openBR();const card=document.querySelector('.brcard[data-id="bt1"]');const shown=!!(card&&card.querySelector('[data-brlok]'))&&!!$('needBar');
          card.querySelector('[data-brlok]').click();const after=window.archiveIsOfficial(it,s);BR.brands=BR.brands.filter(x=>x.id!=='bt1');saveBR();return [before,shown,after]})()""")
        check("자동으로 찾은 주소는 '후보' → ✓ 눌러야 공식몰", cand, [False, True, True])
        rep = pg.evaluate(big("""(()=>{openRec();recSellers=[{url:'https://www.@BIG1@/search/goods?keyword=x',shop:'@NAME1@ (검색)',price:'',star:false}];addSeller('https://www.@BIG1@/products/123');return recSellers.map(s=>s.shop+'|'+s.url)})()"""))
        check("큰 쇼핑몰 (검색) 링크 → 진짜 상품 링크로 바꿔 끼우기", rep, [big("@NAME1@|https://www.@BIG1@/products/123")])
        pd = pg.evaluate("""async()=>{const L=await window.archiveOfficial.searchShop('https://pd.test','쿠반 오픈카라 린넨');const nm='[세미오버] 쿠반 오픈카라 린넨 셔츠 (네이비)';
          let best=null;for(const c of L){const sc=window.archiveOfficial.simName(nm,c.name);if(sc>=0.45&&(!best||sc>best.sc))best={...c,sc}}return best&&best.url}""")
        check("여러 단어로 못 찾는 몰: 핵심 단어로 다시 찾기", pd, "https://pd.test/product/x/291/category/65/display/1/")
        fx = pg.evaluate("""(()=>{const r={KRW:1,USD:0.0007,JPY:0.1};return [window.archiveFx.conv(115,'USD','KRW',r),window.archiveFx.conv(150000,'KRW','JPY',r),window.archiveFx.conv(150000,'KRW','USD',r)]})()""")
        check("화폐 바꾸면 금액 환산", fx, [164300, 15000, 105])
        po = pg.evaluate("""(()=>{const keep=ITEMS.slice();ITEMS.length=0;
          [['a2','outer',2],['s1','shoes',1],['o1','outer',1],['b1','bottom',1]].forEach(([id,c,p])=>ITEMS.push({id,kind:'wish',c,priority:p,name:id,sellers:[]}));
          try{localStorage.setItem('archive-prio-dir','asc')}catch(e){}renderPins();const r=[...document.querySelectorAll('#masonry .pin[data-id]')].map(x=>x.dataset.id);
          ITEMS.length=0;keep.forEach(x=>ITEMS.push(x));renderPins();return r})()""")
        check("같은 순위끼리는 카테고리 순서 (아우터 → 하의 → 신발)", po, ["o1", "b1", "s1", "a2"])
        off = pg.evaluate(big("""(()=>{BR.brands.push({id:'nmt',name:'가짜매뉴얼',aka:['FAKEMANUAL'],links:[{label:'공식몰',url:'https://fakemanual-official.test/'}],shops:[]});
          const it={brand:'가짜매뉴얼'};const r=[window.archiveIsOfficial(it,{shop:'fakemanual',url:'https://shop.example.com/p/1'}),window.archiveIsOfficial(it,{shop:'x',url:'https://en.fakemanual-official.test/p/1'}),window.archiveIsOfficial(it,{shop:'@NAME1@',url:'https://www.@BIG1@/products/1'})];
          BR.brands=BR.brands.filter(x=>x.id!=='nmt');return r})()"""))
        check("공식몰 알아보기: 영어 이름 · 하위 주소 ", off, [True, True, False])
        nmfix = pg.evaluate("""async()=>{const it={id:'nmx',brand:'가짜매뉴얼',name:'FAKEMANUAL 가짜매뉴얼 0 21만',kind:'wish',sellers:[{shop:'fakemanual',url:'https://t.test/nm'}]};await window.archiveRefresh(it,true);return it.name}""")
        check("잘못 들어간 이름 'FAKEMANUAL 가짜매뉴얼 0 21만' → 상품 이름", nmfix, "SAMPLE TRACK JACKET - BLACK")
        wd = pg.evaluate("""async()=>{const L=await window.archiveOfficial.searchShop('https://wd.test','TS BRAIDED LEATHER BELT');return L.map(x=>x.url).filter(u=>u.includes('1280')).length}""")
        check("영어 상품 이름: 짧은 단어(TS) 건너뛰고 다음 단어로 찾기", wd, 1)
        lg = pg.evaluate("""async()=>{localStorage.setItem('archive-devlog','[]');await window.archiveChartForItem({id:'lg',name:'테스트 자켓',kind:'wish',c:'outer',sellers:[{shop:'x',url:'https://t.test/nm'}]},[]);
          const L=JSON.parse(localStorage.getItem('archive-devlog')||'[]');const f=L.find(x=>x.k==='fail');return f?[f.url,f.msg.startsWith('사이즈표 못 가져옴')]:null}""")
        check("사이즈표 못 가져오면 문제 보내기에 링크와 함께 남기기", lg, ["https://t.test/nm", True])
        check("SMALL · MEDIUM · X-LARGE → S · M · XL", pg.evaluate(f"['SMALL','Medium','X-LARGE','XXLARGE'].map({A}.sizeKey)"), ["S", "M", "XL", "XXL"])
        check("사이즈 앞뒤 보이지 않는 제어 문자(백스페이스 · 폭 없는 공백) 무시", pg.evaluate(f"['\\bM','L\\u200b','\\uFEFFXL','\\u0007 S'].map({A}.sizeKey)"), ["M", "L", "XL", "S"])
        check("옵션이 상품 이름(가방)이면 사이즈 대신 전체 재고", rd("https://t.test/bag", "[!!P.stock,P.whole]"), [False, "in"])
        dd = pg.evaluate("""(()=>{localStorage.removeItem('archive-issuelog');localStorage.setItem('archive-report-at','0');const t=Date.now();localStorage.setItem('archive-devlog',JSON.stringify([
          {t:t-3,k:'fail',host:'a.com',url:'https://a.com/1',msg:'사이즈표 못 가져옴 · 자켓'},{t:t-2,k:'fail',host:'a.com',url:'https://a.com/1',msg:'사이즈표 못 가져옴 · 자켓'},
          {t:t-1,k:'warn',host:'b.com',msg:'사이즈 이름이 이상해요: SMALL'},{t:t,k:'ok',host:'c.com',msg:'정상'}]));
          const E=window.archiveIssues.issueEntries();localStorage.setItem('archive-report-at',String(t));const E2=window.archiveIssues.issueEntries();
          return [E.length,E.find(x=>x.host==='a.com').count,E2.length]})()""")
        check("문제 보내기: 같은 문제는 한 줄로 합치고, 보낸 뒤엔 다시 안 나옴", dd, [2, 2, 0])
        net = pg.evaluate("""(()=>{localStorage.removeItem('archive-issuelog');localStorage.setItem('archive-devlog','[]');localStorage.setItem('archive-report-at','0');window.archiveIssues.devLog({k:'fail',host:'a.com',msg:'Unable to resolve host "a.com": No address'});return window.archiveIssues.issueEntries().length})()""")
        check("인터넷 끊김은 문제함에 안 넣기", net, 0)
        phn = pg.evaluate("""async()=>{const it={id:'phx',kind:'wish',name:'링크로 담음 · iw.test',sellers:[{shop:'iw.test',url:'https://iw.test/shop_all/?idx=113'}]};await window.archiveRefresh(it,true);return [it.name.startsWith('링크로 담음'),it.price]}""")
        check("'링크로 담음' 이름은 재고 확인 때 진짜 이름으로 · 가격도", phn, [False, "₩326,000"])
        half = pg.evaluate("""async()=>{const it={id:'hf',kind:'wish',c:'top',catGuess:true,fillPending:true,name:'링크로 담음 · iw.test',sellers:[{shop:'',url:'https://iw.test/shop_all/?idx=113'}]};await window.archiveRefresh(it,true);
          return [/^링크로/.test(it.name),!!it.photo,it.price,it.fillPending,!!it.catGuess,it.c]}""")
        check("지금 확인: 반쯤 채워진 옷(이름 · 사진 · 가격 · 카테고리 · 채울 것) 한 번에", half, [False, True, "₩326,000", False, False, "bottom"])
        stale = pg.evaluate("""async()=>{const it={id:'st',name:'T01 SLING BAG',kind:'wish',sellers:[{shop:'bagshop',url:'https://t.test/bag',stock:{'T01 SAMPLE DAILY GEAR SLING BAG - PALE GREEN':'in'}}]};await window.archiveRefresh(it,true);return [!!it.sellers[0].stock,it.sellers[0].whole]}""")
        check("예전에 저장된 이상한 재고 칸 정리", stale, [False, "in"])
        arc = pg.evaluate("""(()=>{const h=pinHTML({id:'ar',kind:'arc',c:'outer',name:'코트',size:'M',sellers:[{shop:'x',url:'https://x.test/1',stock:{S:'in',M:'out',L:'in'}}]});const w=pinHTML({id:'wi',kind:'wish',c:'outer',name:'코트',size:'M',sellers:[{shop:'x',url:'https://x.test/1',stock:{S:'in',M:'out',L:'in'}}]});return [h.includes('pst'),w.includes('pst')]})()""")
        check("아카이브(산 옷) 카드는 사이즈 · 재고 없이, 위시는 그대로", arc, [False, True])
        check("엔화 쇼핑몰(쇼피파이): 전체 이름 · 브랜드 꼬리 떼기 · ¥104,500", rd("https://os.test/products/777-plain-toe", "[P.name,P.brand,P.price,P.currency]"), ["777 plain toe Leather #Burgundy (TS-1000)", "Sample Bootmaker", 104500, "JPY"])
        osfix = pg.evaluate("""async()=>{const it={id:'osx',kind:'arc',brand:'Sample Bootmaker Online Shop',name:'#Burgundy (TS-1000)',price:'₩866',sellers:[{shop:'Sample',url:'https://os.test/products/777-plain-toe'}]};await window.archiveRefresh(it,true);return [it.name,it.brand,it.price]}""")
        check("잘못 저장된 엔화 기록 바로잡기", osfix, ["777 plain toe Leather #Burgundy (TS-1000)", "Sample Bootmaker", "¥104,500"])
        ph = pg.evaluate("""()=>{const keep=ITEMS.slice();ITEMS.length=0;ITEMS.push({id:'m1',kind:'arc',c:'outer',name:'A',photo:'data:image/png;base64,AAA',upd:1},{id:'m2',kind:'arc',c:'outer',name:'B',photo:'',upd:5});
          window.archiveSync.mergeRemote({app:'archive',items:[{id:'m1',kind:'arc',c:'outer',name:'A2',upd:9},{id:'m2',kind:'arc',c:'outer',name:'B',photo:'idb:k2',upd:5}],dels:{}});
          const r=[ITEMS.find(x=>x.id==='m1').photo.slice(0,10),ITEMS.find(x=>x.id==='m1').name,ITEMS.find(x=>x.id==='m2').photo,pinHTML(ITEMS.find(x=>x.id==='m2')).includes('src="idb:')];ITEMS.length=0;keep.forEach(x=>ITEMS.push(x));return r}""")
        check("사진 동기화: 사진 없는 기록이 덮어도 사진 유지 · 빠진 사진 번호 채우기 · 번호는 그림으로 안 그림", ph, ["data:image", "A2", "idb:k2", False])
        fm = pg.evaluate("""()=>{const keep=ITEMS.slice();ITEMS.length=0;
          ITEMS.push({id:'f1',kind:'wish',c:'top',name:'셔츠',memo:'폰 메모',price:'₩1,000',upd:200,fu:{memo:200}});
          window.archiveSync.mergeRemote({app:'archive',items:[{id:'f1',kind:'wish',c:'top',name:'셔츠',memo:'옛 메모',price:'₩2,000',upd:300,fu:{price:300}}],dels:{}});
          const x=ITEMS.find(i=>i.id==='f1');const r=[x.memo,x.price,x.upd];
          ITEMS.length=0;ITEMS.push({id:'f3',kind:'wish',c:'top',name:'셔츠',memo:'폰 메모',price:'₩1,000',upd:400,fu:{memo:400}});
          window.archiveSync.mergeRemote({app:'archive',items:[{id:'f3',kind:'wish',c:'top',name:'셔츠',price:'₩2,000',upd:300,fu:{price:300}}],dels:{}});
          {const y=ITEMS.find(i=>i.id==='f3');r.push(y.memo+'/'+y.price)}
          ITEMS.length=0;ITEMS.push({id:'f2',kind:'wish',c:'top',name:'old',upd:100});
          window.archiveSync.mergeRemote({app:'archive',items:[{id:'f2',kind:'wish',c:'top',name:'new',upd:150}],dels:{}});r.push(ITEMS.find(i=>i.id==='f2').name);
          ITEMS.length=0;keep.forEach(i=>ITEMS.push(i));return r}""")
        check("동기화 칸별 합치기: 폰 메모 + PC 가격 둘 다 살아남음 · 칸 시각 없으면 예전처럼", fm, ["폰 메모", "₩2,000", 300, "폰 메모/₩2,000", "new"])
        # 저장 공간이 꽉 차서 저장이 실패하면, 다음 저장 때 그 옷 · 사진을 다시 저장해야 해요
        sv = pg.evaluate("""async()=>{for(let i=0;i<40&&!window.__archLoaded;i++)await new Promise(r=>setTimeout(r,100));
          const wait=ms=>new Promise(r=>setTimeout(r,ms));const drain=async()=>{for(let i=0;i<3;i++){await window.archivePersist();await wait(150)}};await drain();
          const it={id:'qx1',kind:'wish',c:'top',name:'저장 실패 시험',photo:'data:image/png;base64,QUOTA1'};ITEMS.push(it);
          const P=IDBObjectStore.prototype,put=P.put;P.put=function(){const r=put.apply(this,arguments);try{this.transaction.abort()}catch(e){}return r};
          await drain();P.put=put;await drain();
          const d=await new Promise((ok,no)=>{const q=indexedDB.open('archive');q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error)});
          const get=(st,k)=>new Promise(ok=>{const g=d.transaction(st).objectStore(st).get(k);g.onsuccess=()=>ok(g.result);g.onerror=()=>ok(null)});
          const row=await get('items','qx1');const ph=row&&row.photo&&row.photo.startsWith('idb:')?await get('photos',row.photo.slice(4)):null;d.close();
          ITEMS.splice(ITEMS.indexOf(it),1);await window.archivePersist();return [!!row,ph==='data:image/png;base64,QUOTA1']}""")
        check("저장 실패(저장 공간 꽉 참) 뒤 다음 저장 때 옷 · 사진을 다시 저장", sv, [True, True])
        src = (ROOT/"www"/"real.js").read_text(encoding="utf-8")
        js = pg.evaluate("""()=>{const f=window.archiveJsStr;window.__pwn=0;const a=f('{\\\\"S\\\\":\\\\"\\\\uD488\\\\uC808\\\\"}');const b=f("x\\\\');window.__pwn=1;//");return [JSON.parse(a).S,b,window.__pwn]}""")
        check("쇼핑몰 페이지 속 글자는 코드로 실행하지 않고 글자로만 풀기", [js, "new Function" in src], [["품절", "x');window.__pwn=1;//", 0], False])
        ih = (ROOT/"www"/"index.html").read_text(encoding="utf-8")
        check("색상 값은 안전 처리해서 화면에 넣기", ["${it.color}" in ih, "${escH(it.color)}" in ih], [False, True])
        check("동기화: 받은 뒤 다른 기기가 그새 올렸으면 한 번 더 받아 합친 뒤 올림", "f2.modifiedTime!==f.modifiedTime" in src, True)
        check("드라이브 사진 정리는 이번 실행에서 동기화가 성공한 뒤에만",
              ["!syncOkRun)return 0" in src, "setTimeout(()=>{cleanupDrivePhotos().catch(()=>{})},90000)" not in src], [True, True])
        cut = pg.evaluate("""async()=>{const mk=(noisy)=>{const c=document.createElement('canvas');c.width=300;c.height=400;const x=c.getContext('2d');x.fillStyle='#f2f2f0';x.fillRect(0,0,300,400);
            if(noisy)for(let i=0;i<4000;i++){x.fillStyle=`hsl(${Math.random()*360},60%,50%)`;x.fillRect(Math.random()*300,Math.random()*400,6,6)}
            x.fillStyle='#3a2f25';x.fillRect(80,90,140,220);return c.toDataURL()};
          const load=u=>new Promise(ok=>{const i=new Image();i.onload=()=>ok(i);i.src=u});
          const a=window.archiveCutout.cutoutFrom(await load(mk(false)));const b=window.archiveCutout.cutoutFrom(await load(mk(true)));
          let corner=-1,center=-1,w=0,h=0;if(a){const i=await load(a);w=i.naturalWidth;h=i.naturalHeight;const c=document.createElement('canvas');c.width=w;c.height=h;const x=c.getContext('2d');x.drawImage(i,0,0);corner=x.getImageData(0,0,1,1).data[3];center=x.getImageData(w>>1,h>>1,1,1).data[3]}
          return [!!a,corner,center,w<300&&h<400,b]}""")
        check("옷만 보기: 단색 배경은 지우고(가장자리 투명 · 옷은 그대로 · 잘라냄), 고르지 않은 배경은 그대로", cut, [True, 0, 255, True, None])
        fur = pg.evaluate("""async()=>{const c=document.createElement('canvas');c.width=400;c.height=500;const x=c.getContext('2d');x.fillStyle='rgb(250,250,250)';x.fillRect(0,0,400,500);
          x.fillStyle='rgb(160,90,40)';x.fillRect(100,150,200,300);const im=x.getImageData(0,0,400,500);let s=7;const rnd=()=>{s=(s*16807)%2147483647;return s/2147483647};
          for(let y=90;y<170;y++)for(let X=90;X<310;X++){const v=236+rnd()*19;const k=(y*400+X)*4;im.data[k]=v;im.data[k+1]=v-4;im.data[k+2]=v-12}x.putImageData(im,0,0);
          const load=u=>new Promise(ok=>{const i=new Image();i.onload=()=>ok(i);i.src=u});const out=window.archiveCutout.cutoutFrom(await load(c.toDataURL()));if(!out)return 'fallback';
          const i=await load(out);const k=document.createElement('canvas');k.width=i.naturalWidth;k.height=i.naturalHeight;const kx=k.getContext('2d');kx.drawImage(i,0,0);const d=kx.getImageData(0,0,k.width,k.height).data;let op=0;for(let q=3;q<d.length;q+=4)if(d[q]>0)op++;return op>70000}""")
        check("옷만 보기: 흰 털 · 흰 원단(결 있음)은 배경으로 안 지움", fur, True)
        cream = pg.evaluate("""async()=>{const c=document.createElement('canvas');c.width=400;c.height=500;const x=c.getContext('2d');const g=x.createLinearGradient(0,0,0,500);g.addColorStop(0,'rgb(246,246,246)');g.addColorStop(1,'rgb(212,212,212)');x.fillStyle=g;x.fillRect(0,0,400,500);
          x.fillStyle='rgb(150,95,55)';x.fillRect(100,150,200,300);const cg=x.createLinearGradient(0,60,0,160);cg.addColorStop(0,'rgb(240,228,206)');cg.addColorStop(1,'rgb(214,198,170)');x.fillStyle=cg;x.fillRect(90,60,220,100);
          const load=u=>new Promise(ok=>{const i=new Image();i.onload=()=>ok(i);i.src=u});const out=window.archiveCutout.cutoutFrom(await load(c.toDataURL()));if(!out)return 'fallback';
          const i=await load(out);const k=document.createElement('canvas');k.width=i.naturalWidth;k.height=i.naturalHeight;const kx=k.getContext('2d');kx.drawImage(i,0,0);const d=kx.getImageData(0,0,k.width,k.height).data;let op=0;for(let q=3;q<d.length;q+=4)if(d[q]>0)op++;return op>=79000}""")
        check("옷만 보기: 그라데이션 배경 위 크림색(따뜻한 밝은색) 부분은 배경으로 안 먹음", cream, True)
        gd = pg.evaluate("""()=>{const doc=new DOMParser().parseFromString('<select name="optionSnoInput"><option value="">= 옵션 : 가격 =</option><option value="4518||0||||5^|^46(S)">46(S)</option><option value="4519||0||||0^|^48(M)">48(M)</option><option value="4520||0||||^|^50(L)">50(L) [품절]</option><option value="4521||0||||2^|^52(XL)">52(XL)</option></select>','text/html');
          return [window.archiveGodoStock(doc),window.archiveSlicePick(23500,1000).length,window.archiveSlicePick(23500,1000).slice(-1)[0]>20000,window.archiveSlicePick(3000,1000).length]}""")
        check("고도몰 옵션 칸 재고 · 아주 긴 이미지는 맨 아래 조각까지", gd, [{"46(S)": "in", "48(M)": "out", "50(L)": "out", "52(XL)": "in"}, 12, True, 3])
        c24 = pg.evaluate("""async()=>{window.__testPages=window.__testPages||{};window.__testPages['https://c24.example/product/detail.html?product_no=1']='<html><head><meta property="og:title" content="셔츠"><meta property="og:image" content="https://c24.example/web/product/big/a.jpg"></head><body><div class="xans-product-image"><img src="//c24.example/web/product/big/a.jpg"></div><div class="xans-element- xans-product xans-product-addimage"><ul><li><img src="//c24.example/web/product/extra/small/b.jpg"></li><li><img src="//c24.example/web/product/extra/small/c.jpg"></li></ul></div><div class="xans-product-detail"><p>소재 면 100%</p></div><div class="cs_info exchange">수제화 중 개별 주문제작상품의 경우에는 교환 및 반품이 불가능 합니다.</div></body></html>';
          const P=await window.archiveReadProduct('https://c24.example/product/detail.html?product_no=1');return [P.images.length,P.images.some(u=>u.includes('/extra/big/b.jpg')),!!P.mto]}""")
        check("카페24 추가 사진까지 · 교환/반품 안내의 '주문제작'은 무시", c24, [3, True, False])
        c24b = pg.evaluate("""async()=>{window.__testPages['https://c24b.example/product/detail.html?product_no=2']='<html><head><meta property="og:title" content="재킷"><meta property="og:image" content="https://c24b.example/web/product/big/a1.jpg"></head><body><div class="xans-product-addimage"><ul><li><img src="//c24b.example/web/product/small/z9.jpg"></li><li><img src="//c24b.example/web/product/extra/small/b2.jpg"></li></ul></div></body></html>';
          const P=await window.archiveReadProduct('https://c24b.example/product/detail.html?product_no=2');return [P.images.length,P.images.some(u=>u.includes('z9')),P.images.some(u=>u.includes('/extra/big/b2.jpg'))]}""")
        check("카페24 대표 사진의 작은 사진은 큰 사진 주소로 바꾸지 않음(깨진 사진 방지)", c24b, [2, False, True])
        lg = pg.evaluate("""async()=>{const legend='<p>A 어깨 / B 가슴 둘레 / C 밑단 / D 소매 길이 / E 총장</p>';
          window.__testPages['https://lg.example/product/p/1/']='<html><head><meta property="og:title" content="코트"></head><body><h3>사이즈 가이드</h3><table><tr><td>SIZE</td><td>A</td><td>B</td><td>C</td><td>D</td><td>E</td></tr><tr><td>L</td><td>51</td><td>118</td><td>128</td><td>62</td><td>96</td></tr><tr><td>XL</td><td>52.5</td><td>122</td><td>132</td><td>63</td><td>97</td></tr></table>'+legend+'</body></html>';
          window.__testPages['https://lg.example/product/p/2/']='<html><head><meta property="og:title" content="코트2"></head><body><ul><li><ul><li>SIZE</li><li>A</li><li>B</li><li>C</li><li>D</li><li>E</li></ul></li><li><ul><li>L</li><li>51</li><li>118</li><li>128</li><li>62</li><li>96</li></ul></li><li><ul><li>XL</li><li>52.5</li><li>122</li><li>132</li><li>63</li><li>97</li></ul></li></ul>'+legend+'</body></html>';
          const P=await window.archiveReadProduct('https://lg.example/product/p/1/');const c=P.chart||{cols:[],rows:[]};const ar=c.rows.find(r=>r[0]==='어깨')||[];
          const sm=window.archiveLetterLegend(new DOMParser().parseFromString('<p>S M L 사이즈 / A 어깨</p>','text/html'));
          return [c.cols.join(','),ar.slice(1).join(','),c.rows.length>=4,sm]}""")
        check("글자 기호 표(A·B·C…) + 기호 안내 → 치수 이름으로 읽기 · 안내가 짧으면 안 바꿈", lg, ["L,XL", "51,52.5", True, None])
        lg2 = pg.evaluate("""async()=>{const rows=[['A','51','52.5'],['B','118','122'],['C','128','132'],['D','62','63'],['E','45','46.2'],['F','32','33'],['G','96','97']];
          window.__testPages['https://lg.example/product/p/3/']='<html><head><meta property="og:title" content="코트3"></head><body><div style="display:none"><table><tr><td><b>SIZE</b></td><td><b>L</b></td><td><b>XL</b></td></tr>'+rows.map(r=>'<tr>'+r.map(x=>'<td>'+x+'</td>').join('')+'</tr>').join('')+'</table><p>A 어깨 / B 가슴 둘레 / C 밑단 / D 소매 길이 / E 소매 통 / F 소매 부리 / G 총장</p></div></body></html>';
          const P=await window.archiveReadProduct('https://lg.example/product/p/3/');const c=P.chart||{cols:[],rows:[]};
          return [c.cols.join(','),(c.rows.find(r=>/부리/.test(r[0]))||[]).slice(1).join(','),c.rows.some(r=>/^[A-G]$/.test(r[0]))]}""")
        check("줄 이름이 기호인 표(F 포함) · 위 칸의 사이즈 L은 그대로", lg2, ["L,XL", "32,33", False])
        ul = pg.evaluate("""async()=>{const legend='<p>A 어깨 / B 가슴 둘레 / C 밑단 / D 소매 길이 / E 소매 통 / F 소매 부리 / G 총장</p>';
          const R=[['SIZE','A','B','C','D','E','F','G'],['L','51','118','128','62','45','32','96'],['XL','52.5','122','132','63','46.2','33','97']];
          const U=r=>'<ul class="t">'+r.map(x=>'<li>'+x+'</li>').join('')+'</ul>';const pg=b=>'<html><head><meta property="og:title" content="코트"></head><body>'+b+'</body></html>';
          const T=window.__testPages,H='https://ul.example/product/p/';
          T[H+'1/']=pg('<div>'+R.map(U).join('')+'</div>'+legend);
          T[H+'2/']=pg('<ul>'+R.map(r=>'<li>'+U(r)+'</li>').join('')+'</ul>'+legend);
          T[H+'3/']=pg('<div>'+[['사이즈','S','M'],['총장','70','72'],['가슴 단면','55cm','57cm']].map(U).join('')+'</div>');
          T[H+'4/']=pg('<div>'+[['총장','가슴','어깨'],['S','M','L'],['1','2','3']].map(U).join('')+'</div><div>'+[['홈','신상','가슴 넓은 옷'],['S','10','20']].map(r=>U(r).replace(/<li>(.*?)<\\/li>/g,'<li><a href="#">$1</a></li>')).join('')+'</div><div>'+[['번호','조회','추천'],['1','20','3'],['2','31','5']].map(U).join('')+'</div>');
          const out=[];for(const i of [1,2,3,4]){const c=(await window.archiveReadProduct(H+i+'/')).chart;out.push(c?c.cols.join(',')+' | '+c.rows.map(r=>r.join(' ')).join(' / '):null)}return out}""")
        coat = "L,XL | 총장 96 97 / 어깨 51 52.5 / 가슴 118 122 / 소매 62 63 / 밑단 128 132 / 소매 통 45 46.2 / 소매 부리 32 33"
        check("목록(ul)으로 만든 사이즈표 · 싸인 목록 · 세로 목록 읽기 · 메뉴와 게시판 목록은 표로 안 봄", ul, [coat, coat, "S,M | 총장 70 72 / 가슴단면 55 57", None])
        fx = pg.evaluate("""()=>{const F=window.archiveFixSizeTok;const doc=new DOMParser().parseFromString('<ul><li data-option-name="46(S)" data-params="4518||0||||5^|^46(S)">46(S)</li><li data-option-name="48(M)" data-params="4519||0||||0^|^48(M)">48(M)</li></ul>','text/html');
          return [F('46(5)'),F('50(l)'),F('52(Xl)'),F('48(M)'),F('30(1)'),F('2024(5)x'),window.archiveGodoStock(doc)]}""")
        check("OCR 사이즈 글자 바로잡기 · 고도몰 모바일 옵션 재고", fx, ["46(S)", "50(L)", "52(XL)", "48(M)", "30(L)", "2024(5)x", {"46(S)": "in", "48(M)": "out"}])
        pl = pg.evaluate("""async()=>{const L=window.archiveLegacyCharset;
          const a=[L('text/html','<html><head><meta http-equiv="Content-Type" content="text/html; charset=EUC-KR">'),L('text/html; charset=utf-8','<meta charset="euc-kr">'),L('','<meta charset="Shift_JIS">'),L('text/html','<meta charset="utf-8">')];
          const bytes=new Uint8Array([0xC4,0xDA,0xC6,0xAE]);const dec=new TextDecoder('euc-kr').decode(bytes);
          window.__testPages=window.__testPages||{};
          window.__testPages['https://iw.example/71/?idx=1']='<html><head><script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"플리스 팬츠","image":["https://cdn.iw.example/a.png","https://cdn.iw.example/b.png"],"brand":{"@type":"Brand","name":"TESTBRAND"},"offers":{"@type":"Offer","price":199000,"priceCurrency":"USD","availability":"http://schema.org/InStock"}}</script></head><body></body></html>';
          const P=await window.archiveReadProduct('https://iw.example/71/?idx=1');
          window.__testPages['https://ms.example/shop/shopdetail.html?branduid=1']='<html><head><script type="application/ld+json">{"@type":"Product","name":"무스탕","image":["https://ms.example/a.gif"],"offers":{"@type":"Offer","priceCurrency":"KRW","price":299000,"availability":"https://schema.org/InStock"}}</script></head><body><select name="optionlist[]"><option value="">옵션 선택</option><option value="0">블랙F</option><option value="1">블랙L</option></select><div class="related"><select name="optionlist0[]"><option value="0">S</option><option value="1">M [품절]</option><option value="2">L</option></select></div></body></html>';
          const Q=await window.archiveReadProduct('https://ms.example/shop/shopdetail.html?branduid=1');
          return [a,dec,P.currency,P.price,P.images.length,P.whole,Q.name,!!(Q.stock&&Q.stock['M']),Q.whole]}""")
        check("쇼핑몰 프로그램 점검: EUC-KR · Shift_JIS 알아보기 · 원화에 USD 붙은 가격 · 관련 상품 옵션 무시", pl,
              [["euc-kr", "", "shift_jis", ""], "코트", "KRW", 199000, 2, "in", "무스탕", False, "in"])
        pc = b.new_page(); pc.goto(INDEX); pc.wait_for_timeout(900)
        ct2 = pc.evaluate("""()=>{localStorage.removeItem('archive-cut');const a=cutOn();const s=document.getElementById('swCut');const b=s&&s.getAttribute('aria-checked');s.click();const c=cutOn();s.click();return [a,b,c,cutOn()]}""")
        pc.close()
        check("배경 지우기: 기본은 꺼짐 · 설정에서 켜고 끌 수 있음", ct2, [False, "false", True, False])
        nc = pg.evaluate("""()=>{const N=window.archiveNormChart;
          const a=N({cols:['M','S','L'],rows:[['Chest (cm)','56cm','54 cm','58'],['Length','72','70','74'],['Sleeve','x','61','63']]},'top');
          const b=N({cols:['30','32'],rows:[['総丈','100','101'],['ウエスト','79','84'],['股上','26','27'],['わたり幅','35.3','36.5']]},'bottom');
          const c=N({cols:['S','M'],rows:[['Chest (inch)','20','21']]},'top');
          const lines=window.archiveOcrLines(['Size Guide','- Coat - Length Sleeve Length (화장) Chest Waist','46(5) 75.5cm 79.4cm 106.7cm 101.6cm','48(M) 77.5cm 83.8am 111.7cm 106.7mi','50(l) 79.5cm 85.7cm 116.8cm 111.7cm','52(Xl) 81.5cm 87.6cm 122cm 116.8cm']);
          return [a,b,c,N(lines,'outer')]}""")
        check("사이즈표 통일: 한국어 항목 · 순서 · cm 숫자 · 작은 사이즈부터 · 인치→cm · 줄 읽기", nc, [
          {"cols": ["S", "M", "L"], "rows": [["총장", "70", "72", "74"], ["가슴", "54", "56", "58"], ["소매", "61", "", "63"]]},
          {"cols": ["30", "32"], "rows": [["허리", "79", "84"], ["허벅지", "35.3", "36.5"], ["밑위", "26", "27"], ["총장", "100", "101"]]},
          {"cols": ["S", "M"], "rows": [["가슴", "50.8", "53.3"]]},
          {"cols": ["46(S)", "48(M)", "50(L)", "52(XL)"], "rows": [["총장", "75.5", "77.5", "79.5", "81.5"], ["가슴", "106.7", "111.7", "116.8", "122"], ["화장", "79.4", "83.8", "85.7", "87.6"], ["허리", "101.6", "106.7", "111.7", "116.8"]]}])
        nz = {}
        for kind in ["white", "gray"]:
            nz[kind] = pg.evaluate("""async(kind)=>{const c=document.createElement('canvas');c.width=500;c.height=500;const x=c.getContext('2d');
              const im=x.createImageData(500,500);let s=11;const rnd=()=>{s=(s*16807)%2147483647;return s/2147483647};
              for(let y=0;y<500;y++)for(let X=0;X<500;X++){const k=(y*500+X)*4;let v=kind==='gray'?(222-y*0.05-Math.abs(X-250)*0.03):248;v+=(rnd()-0.5)*12;im.data[k]=v;im.data[k+1]=v;im.data[k+2]=v-2;im.data[k+3]=255}
              x.putImageData(im,0,0);x.fillStyle='rgb(30,30,32)';x.beginPath();x.ellipse(250,300,170,90,0,0,Math.PI*2);x.fill();
              const load=u=>new Promise(ok=>{const i=new Image();i.onload=()=>ok(i);i.src=u});return !!window.archiveCutout.cutoutFrom(await load(c.toDataURL()))}""", kind)
        check("옷만 보기: 잡티 있는 흰 배경 · 그라데이션 회색 배경도 지움", [nz["white"], nz["gray"]], [True, True])
        check("이름으로 카테고리 자동 선택", cats, ["outer/coat", "outer/jacket", "bottom/denim", "top/tee", "shoes/boots", "acc/hat"])
        check("'1size(예약발송)'", pg.evaluate(f"['1size(12월10일 예약발송)','2사이즈','SIZE 3'].map({A}.sizeKey)"), ["1", "2", "3"])
        txt = "<p>사이즈<br>-1사이즈 : 허리 37.5cm / 밑위 33.5cm / 허벅지 33cm / 밑단 29cm / 총장<br>107cm<br>-2사이즈 : 허리 39.5cm / 밑위 34cm / 허벅지 34cm / 밑단 30cm / 총장<br>108cm</p><p>모델 정보<br>-Height 178cm / Bust 86cm / Waist 66cm / 2사이즈</p>"
        inch = "<table><tr><th>사이즈</th><th>총장</th><th>허리</th><th>허벅지</th><th>밑위</th><th>밑단</th></tr><tr><td>S (30Inch)</td><td>99</td><td>39</td><td>30</td><td>30.5</td><td>20</td></tr><tr><td>M (32Inch)</td><td>100</td><td>41</td><td>31</td><td>31.5</td><td>21</td></tr><tr><td>L (34Inch)</td><td>101</td><td>43</td><td>32</td><td>32.5</td><td>22</td></tr></table>"
        check("사이즈 칸에 '(30Inch)'가 붙은 표 ", pg.evaluate("(h=>{const d=new DOMParser().parseFromString(h,'text/html');const c=" + A + ".findChart(d);return c&&[c.cols,c.rows[0].join(':')]})", inch),
              [["S", "M", "L"], "총장:99:100:101"])
        g1 = "<table><tr><td>구분</td><td>[ 1 ]사이즈</td><td>[ 2 ]사이즈</td></tr><tr><td>총장(cm)</td><td>70</td><td>72</td></tr><tr><td>가슴 단면</td><td>58cm</td><td>60cm</td></tr></table>"
        g2 = "<table><tr><th>SIZE</th><th>어깨</th><th>가슴</th><th>총장</th></tr><tr><td>Free(남녀공용)</td><td>52</td><td>64</td><td>74</td></tr></table>"
        g3 = "<table><tr><th>cm</th><th>허리</th><th>밑위</th></tr><tr><td>28 인치</td><td>38</td><td>30</td></tr><tr><td>30 인치</td><td>40</td><td>31</td></tr></table>"
        gen = pg.evaluate("(hs=>hs.map(h=>{const c=" + A + ".findChart(new DOMParser().parseFromString(h,'text/html'));return c&&c.cols.join('/')+'|'+c.rows[0].join(':')}))", [g1, g2, g3])
        check("처음 보는 표 모양도 읽기 (괄호 · 사이즈 · 인치 글자)", gen, ["1/2|총장:70:72", "FREE|어깨:52|64".replace("|64", ""), "28/30|허리:38:40"])
        belt = "<table><tr><th>DETAIL</th><td>-소재: 소가죽<br>-치수: UNISEX FREE (109X3cm)<br>-제조국: 대한민국</td></tr></table>"
        check("사이즈 하나뿐인 벨트 '치수: FREE (109X3cm)'", pg.evaluate("(h=>{const c=" + A + ".findChart(new DOMParser().parseFromString(h,'text/html'));return c&&[c.cols,c.rows.map(r=>r.join(':'))]})", belt),
              [["FREE"], ["길이:109", "폭:3"]])
        check("글로 쓴 사이즈표", pg.evaluate("(h=>{const d=new DOMParser().parseFromString(h,'text/html');const c=" + A + ".findChart(d);return c&&[c.cols,c.rows.map(r=>r.join(':'))]})", txt),
              [["1", "2"], ["허리:37.5:39.5", "밑위:33.5:34", "허벅지:33:34", "밑단:29:30", "총장:107:108"]])

        print("앱 알아보기 · 접속 안 함")
        check("캡처한 앱 알아보기 (목록의 모든 앱 · 앱에만 있는 말 · 가격은 앱 이름 아님)", pg.evaluate("(()=>{const S=window.archiveShot;return [S.apps().filter(([id,n])=>S.detect(n+' 오늘의 상품')!==id),!!S.detect('나의 할인가 197,210원'),!!S.detect('즉시 구매가'),S.detect('가격 14,910원')]})()"),
              [[], True, True, None])
        check("robots.txt: 이 앱(ArchiveApp)만 막은 규칙도 지킴", pg.evaluate("[__robotsOk('User-agent: ArchiveApp\\nDisallow: /','/product/1'),__robotsOk('User-agent: Googlebot\\nDisallow: /','/product/1')]"), [False, True])
        check("robots.txt 규칙", pg.evaluate("[__robotsOk('User-agent: *\\nDisallow: /member/','/product/1'),__robotsOk('User-agent: *\\nDisallow: /','/p'),__robotsOk('User-agent: *\\nDisallow: /\\nAllow: /product/','/product/a')]"), [True, False, True])
        check("큰 플랫폼 링크는 접속 안 함 (목록 전체 · 하위 주소도)", pg.evaluate("L=>Promise.all(L.map(u=>window.archiveReadProduct(u).then(()=>'읽음',e=>e.noFetch?'막음':'오류'))).then(r=>[r.length>80,[...new Set(r)]])", [f"https://{s}{d}/products/1" for d in BIG for s in ("www.", "sub.store.")]), [True, ["막음"]])

        print("목록 카드")
        check("재고 있는 사이즈 전부 보여주기", pg.evaluate("""()=>{ITEMS.push({id:'c1',kind:'wish',c:'top',name:'S',sellers:[{url:'https://x/1',shop:'x',stock:{S:'out',M:'in',L:'in'}}]},
            {id:'c2',kind:'wish',c:'shoes',name:'B',sellers:[{url:'https://x/2',shop:'x',mto:true}]});renderPins();
            return [...document.querySelectorAll('.pst')].map(e=>e.textContent)}"""), ["재고 M · L", "✂ 주문 제작 가능"])
        check("내 사이즈 기준 위아래 한 칸", pg.evaluate("""()=>{ITEMS.length=0;ITEMS.push({id:'w1',kind:'wish',c:'shoes',name:'B',size:'270',sellers:[{url:'https://x/9',shop:'x',stock:{'250':'in','260':'in','265':'out','270':'in','275':'out','280':'in'}}]});renderPins();
            return [...document.querySelectorAll('.pst .w')].map(e=>e.textContent)}"""), ["265 품절", "270 ✓", "275 품절"])
        check("공식몰 재고 우선", pg.evaluate("""()=>{ITEMS.length=0;ITEMS.push({id:'j1',kind:'wish',c:'shoes',brand:'FAKESHOES',name:'V',size:'270',sellers:[{url:'https://fakeshoes.test/p',shop:'FAKESHOES',stock:{'270':'in','275':'out'}},{url:'https://other.test/p',shop:'other',stock:{'280':'in'}}]});renderPins();
            return [...document.querySelectorAll('.pst')].map(e=>e.textContent)}"""), ["270 ✓275 품절"])
        pg.close()

        # ---- 2) 캡처 읽기 (폰 글자 읽기를 흉내) ----
        print("캡처")
        tea_words = words([("사이즈", 365, 670, 140, 50), ("정보", 510, 670, 90, 50), ("5", 90, 845, 20, 36), ("가슴", 205, 955, 55, 34), ("단면", 265, 955, 65, 34), ("59", 680, 955, 38, 34),
                           ("총장", 240, 1065, 58, 34), ("71", 680, 1065, 38, 34), ("6", 90, 1380, 20, 36), ("가슴", 205, 1490, 55, 34), ("단면", 265, 1490, 65, 34), ("61", 680, 1490, 38, 34),
                           ("총장", 240, 1600, 58, 34), ("73", 680, 1600, 38, 34)])
        pg = b.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.add_init_script("window.__W=" + json.dumps(tea_words) + ";window.Capacitor={isNativePlatform:()=>true,Plugins:{ArchiveOcr:{read:async()=>({words:window.__W,text:window.__W.map(w=>w.t).join(' ')})}}};")
        pg.goto(INDEX); pg.wait_for_timeout(1200)
        check("사이즈표 캡처로 열린 옷 채우기", pg.evaluate("""async()=>{ITEMS.push({id:'tt',kind:'wish',c:'outer',name:'A',sellers:[]});openDetail('tt');
            await window.archiveShot.from('data:image/jpeg;base64,AAAA');return ITEMS.find(x=>x.id==='tt').chart}"""),
              {"cols": ["5", "6"], "rows": [["총장", "71", "73"], ["가슴단면", "59", "61"]]})
        # 기호 표 캡처: 줄 이름이 A~G 기호 + 아래 기호 설명 → 치수 이름 · 캡처 사진도 그 옷에 저장
        lw = [("SIZE", 60, 720, 60, 30), ("L", 350, 720, 20, 30), ("XL", 635, 720, 30, 30)]
        for i, (k, a, b2) in enumerate([("A", "51", "52.5"), ("B", "118", "122"), ("C", "128", "132"), ("D", "62", "63"), ("E", "45", "46.2"), ("F", "32", "33"), ("G", "96", "97")]):
            y = 790 + i * 66
            lw += [(k, 60, y, 18, 30), (a, 350, y, 40, 30), (b2, 635, y, 50, 30)]
        lw += [("A", 55, 1295, 18, 30), ("어깨", 80, 1295, 55, 30), ("/", 140, 1295, 8, 30), ("B", 155, 1295, 18, 30), ("가슴", 180, 1295, 50, 30), ("둘레", 235, 1295, 50, 30), ("/", 290, 1295, 8, 30),
               ("C", 305, 1295, 18, 30), ("밑단", 330, 1295, 50, 30), ("/", 385, 1295, 8, 30), ("D", 400, 1295, 18, 30), ("소매", 425, 1295, 50, 30), ("길이", 480, 1295, 50, 30), ("/", 535, 1295, 8, 30),
               ("E", 550, 1295, 18, 30), ("소매", 575, 1295, 50, 30), ("통", 630, 1295, 25, 30), ("/", 660, 1295, 8, 30), ("F", 675, 1295, 18, 30), ("소매", 700, 1295, 50, 30), ("부리", 755, 1295, 50, 30), ("/", 810, 1295, 8, 30),
               ("G", 55, 1340, 18, 30), ("총장", 80, 1340, 55, 30)]
        lgs = pg.evaluate("""async(W)=>{window.__W=W;ITEMS.push({id:'lgh',kind:'wish',c:'outer',name:'H',sellers:[],chartTried:true});openDetail('lgh');const hid=!document.getElementById('dtChartShot');
            ITEMS.push({id:'lgs',kind:'wish',c:'outer',name:'B',sellers:[],chartTried:true,chartFail:true});openDetail('lgs');
            const btn=hid&&!!document.getElementById('dtChartShot')&&!!document.getElementById('dtChartFile');
            await window.archiveShot.from('data:image/jpeg;base64,AAAA');const it=ITEMS.find(x=>x.id==='lgs');const c=it.chart||{cols:[],rows:[]};
            const g=n=>(c.rows.find(r=>r[0]===n)||[]).slice(1).join(',');
            return [btn,c.cols.join(','),g('어깨'),g('총장'),c.rows.some(r=>/^[A-G]$/.test(r[0])),c.rows.some(r=>/부리/.test(r[0])),!!it.chartImg]}""", words(lw))
        check("기호 표 캡처 → 치수 이름(F 포함)으로 · 캡처 사진도 저장 · 캡처 버튼은 자동 찾기가 실패한 뒤에만", lgs, [True, "L,XL", "51,52.5", "96,97", False, True, True])
        shr = pg.evaluate("""async(W)=>{window.__W=W;const w=ms=>new Promise(r=>setTimeout(r,ms));
            const none=await window.archiveChartShared('data:image/jpeg;base64,AAAA');
            ITEMS.push({id:'shr',kind:'wish',c:'outer',name:'S',sellers:[{shop:'o',url:'https://off.example/p/1',star:true}],chartTried:true});const n=ITEMS.length;
            localStorage.setItem('archive-chartwait',JSON.stringify({id:'shr',until:Date.now()+60000}));
            const ok=await window.archiveChartShared('data:image/jpeg;base64,AAAA');await w(100);const it=ITEMS.find(x=>x.id==='shr');
            localStorage.setItem('archive-chartwait',JSON.stringify({id:'shr',until:Date.now()-1}));const late=await window.archiveChartShared('data:image/jpeg;base64,AAAA');
            return [none,ok,ITEMS.length===n,!!(it.chart&&it.chart.rows.some(r=>r[0]==='어깨')),!!it.chartImg,localStorage.getItem('archive-chartwait')===null||late===false,late]}""", words(lw))
        check("공식몰 캡처 공유 → 기다리던 옷에 사이즈표와 캡처 사진(새 옷은 안 만듦) · 기다림 없거나 15분 지나면 원래대로", shr, [False, True, True, True, True, True, False])
        tall = json.load(open(os.path.join(os.path.dirname(__file__), "shot_tall_page.json"), encoding="utf-8"))
        tl = pg.evaluate("""async(W)=>{window.__W=W;ITEMS.push({id:'tall',kind:'wish',c:'outer',name:'T',sellers:[]});openDetail('tall');
            await window.archiveShot.from('data:image/jpeg;base64,AAAA');const c=ITEMS.find(x=>x.id==='tall').chart||{cols:[],rows:[]};
            return [c.cols.join(','),c.rows.length,(c.rows.find(r=>r[0]==='소매 부리')||[]).slice(1).join(','),(c.rows.find(r=>r[0]==='총장')||[]).slice(1).join(',')]}""", [dict(t=t, x=x, y=y, w=w, h=h) for t, x, y, w, h in tall])
        check("긴 화면 캡처(위에 버튼 · 메뉴가 많고 표가 아래) · 줄바꿈된 기호 설명도 읽기", tl, ["L,XL", 7, "32,33", "96,97"])
        lgc = pg.evaluate("""()=>{const L=window.archiveLegendChart,t='A 어깨 / B 가슴 / C 소매 / D 총장';
            const tr=L({cols:['A','B','C','D'],rows:[['S','40','50','60','70'],['M','41','52','61','72']]},t);
            const sm=L({cols:['A','B'],rows:[['S','1','2'],['M','3','4'],['L','5','6']]},'S 어깨 / M 가슴');
            const fr=L({cols:['F'],rows:[['A','40'],['B','50'],['F','9']]},'A 어깨 / B 가슴 / C 소매 / D 총장 / E 밑단 / F 소매 부리');
            return [tr.cols.join(','),tr.rows.map(r=>r[0]).join(','),JSON.stringify(sm.rows.map(r=>r[0])),fr.rows.map(r=>r[0]).join(','),fr.cols.join(',')]}""")
        check("기호 안내: 위 칸 기호 표는 돌려서 읽기 · 진짜 S·M·L 사이즈는 안 바꿈 · 줄 이름 F는 바꿈", lgc, ["S,M", "어깨,가슴,소매,총장", '["S","M","L"]', "어깨,가슴,소매 부리", "F"])
        dum = pg.evaluate("""async()=>{const w=ms=>new Promise(r=>setTimeout(r,ms));const tx=()=>[...document.querySelectorAll('.toast')].map(t=>t.textContent).join('|');
            try{addNotifRow()}catch(e){};const push=!!document.getElementById('alPush');
            openRec();await w(150);$('addLink').value='';$('addLinkBtn').click();await w(100);const t1=tx();document.getElementById('rec').classList.remove('on');
            openBR();await w(150);$('brNewName').value='';document.getElementById('brAdd').click();await w(100);const t2=tx();document.getElementById('brandsPanel').classList.remove('on');
            return [push,/판매처 링크를 먼저/.test(t1),/이름을 먼저/.test(t2)]}""")
        check("PC 홈페이지엔 폰 알림 줄 없음 · 빈칸 ＋추가는 안내", dum, [False, True, True])
        prod = words([("신발", 200, 142, 70, 40), ("모의리스", 148, 1085, 125, 40), ("[가나x모의리스]", 44, 1382, 300, 46), ("SAMPLE", 358, 1382, 130, 46), ("(BLACK)", 500, 1382, 200, 46),
                      ("304,000원", 42, 1775, 160, 30), ("15%", 42, 1828, 92, 46), ("258,400원", 148, 1828, 230, 46), ("197,210원", 76, 1960, 205, 42), ("나의", 292, 1965, 50, 30), ("할인가", 345, 1965, 100, 30)])
        r = pg.evaluate("w=>{const o=window.archiveShot.read(w,968,2376);return [o.brand,o.title,o.price]}", prod)
        check("상품 캡처: 브랜드 · 이름 · 가격", r, ["모의리스", "[가나x모의리스] SAMPLE (BLACK)", 258400])
        nm = words([("FAKEMANUAL", 54, 1500, 160, 40), ("가짜매뉴얼", 230, 1500, 130, 40), ("0", 380, 1500, 20, 40), ("21만", 820, 1500, 70, 40),
                    ("아우터", 44, 1600, 80, 30), (">", 130, 1600, 14, 30), ("트랙", 150, 1600, 60, 30), ("자켓", 215, 1600, 60, 30), ("(가짜매뉴얼)", 280, 1600, 140, 30),
                    ("SAMPLE", 44, 1680, 120, 40), ("TRACK", 174, 1680, 110, 40), ("JACKET", 294, 1680, 130, 40), ("-", 434, 1680, 14, 40), ("BLACK", 458, 1680, 110, 40)])
        r = pg.evaluate("w=>{const o=window.archiveShot.read(w,968,2376);return [o.brand,o.title]}", nm)
        check("브랜드 줄(좋아요 21만)을 상품 이름으로 착각 안 함", r, ["가짜매뉴얼", "SAMPLE TRACK JACKET - BLACK"])
        begin = words([("TESTA", 54, 1458, 40, 14), ("2.0.2", 96, 1458, 26, 14), ("테스타202", 148, 1448, 128, 40), ("ⓘ", 286, 1450, 30, 34), ("6.9만", 832, 1450, 78, 34),
                       ("2026년", 106, 1592, 90, 34), ("10월", 200, 1592, 60, 34), ("1주차", 270, 1592, 70, 34), ("코튼", 350, 1592, 60, 34), ("팬츠", 415, 1592, 60, 34), ("3위", 480, 1592, 40, 34),
                       ("바지", 44, 1672, 58, 34), (">", 115, 1674, 14, 30), ("코튼", 145, 1672, 60, 34), ("팬츠", 210, 1672, 60, 34), ("(테스타202)", 280, 1672, 140, 34),
                       ("가상", 44, 1745, 80, 46), ("워크", 134, 1745, 80, 46), ("와이드", 224, 1745, 80, 46), ("팬츠", 314, 1745, 80, 46), ("[카키", 404, 1745, 110, 46), ("올리브]", 524, 1745, 140, 46)])
        r = pg.evaluate("w=>{const o=window.archiveShot.read(w,968,2376);return [o.brand,o.title,(o.ens||[])[0]]}", begin)
        check("숫자 붙은 브랜드 로고 'TESTA 2.0.2' → testa202", r, ["테스타202", "가상 워크 와이드 팬츠 [카키 올리브]", "TESTA202"])
        pg.close()

        # ---- PC 버전: 복사한 링크 '위시' 누르면 뒤에서 채우고 저장까지 ----
        pg = b.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.add_init_script("window.__testPages=" + json.dumps(PAGES) + ";window.__done=[];window.archiveDesktop={onQuickAdd:cb=>{window.__qa=cb},quickDone:r=>window.__done.push(r),openExternal:()=>{},version:async()=>'t'};")
        pg.goto(INDEX); pg.wait_for_timeout(1200)
        qa = pg.evaluate("""async()=>{window.__qa({type:'url',url:'https://t.test/nm',kind:'wish',prio:2});for(let i=0;i<60&&!window.__done.length;i++)await new Promise(r=>setTimeout(r,500));
          const it=ITEMS.find(x=>(x.sellers||[]).some(s=>s.url==='https://t.test/nm'));return [window.__done[0]&&window.__done[0].ok,it&&it.name,it&&it.kind,it&&String(it.priority)]}""")
        check("PC: 링크 복사 → 위시 2순위로 바로 담기", qa, [True, "SAMPLE TRACK JACKET - BLACK", "wish", "2"])
        pg.close()

        # ---- 판매처 사진 다시 고르기: 저장된 링크에서 다시 읽어 고르고, 안 고르면 원래 사진 ----
        import base64
        PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")
        pg = b.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.route("https://img.test/**", lambda r: r.fulfill(status=200, content_type="image/png", body=PNG))
        rp_pages = {"https://rp.test/p": '<html><head><title>T</title><meta property="og:image" content="https://img.test/1.png"><meta name="twitter:image" content="https://img.test/2.png"></head><body>' + "x" * 300 + '</body></html>'}
        pg.add_init_script("window.__testPages=" + json.dumps(rp_pages) + ";window.Capacitor={isNativePlatform:()=>true,Plugins:{}};")
        pg.goto(INDEX); pg.wait_for_timeout(1200)
        rp = pg.evaluate("""async()=>{const o=document.getElementById('ob');if(o)o.hidden=true;
          ITEMS.push({id:'rp1',kind:'wish',c:'top',name:'테스트 셔츠',photo:'data:image/png;base64,ORIG',photos:[],sellers:[{shop:'rp',url:'https://rp.test/p'}]});openDetail('rp1');
          const btn=document.getElementById('dtRepick');if(!btn)return 'no button';btn.click();
          for(let i=0;i<40&&recCands.length<2;i++)await new Promise(r=>setTimeout(r,150));
          const n=recCands.length;document.querySelector('[data-pc="1"]').click();const picked=recPhotoUrl===recCands[1];
          document.querySelector('[data-pc="1"]').click();const back=recPhotoUrl===''&&$('photo').querySelector('img').src.includes('ORIG');
          return [n,picked,back]}""")
        check("판매처 사진 다시 고르기: 2장 읽기 · 고르면 대표 · 다 빼면 원래 사진", rp, [2, True, True])
        pg.close()

        # ---- PC 홈페이지: 붙여넣은 링크 → 저장하고 '폰이 채울 것' 표시 ----
        pg = b.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.add_init_script("window.ARCHIVE_WEB=true;")
        pg.goto(INDEX); pg.wait_for_timeout(1200)
        web = pg.evaluate("""async()=>{document.dispatchEvent(Object.assign(new Event('paste',{bubbles:true}),{clipboardData:{items:[],getData:()=>'https://shop.example.com/product/123'}}));
          await new Promise(r=>setTimeout(r,200));const bar=document.getElementById('pasteBar');const shown=!bar.hidden;
          bar.querySelector('[data-pp="1"]').click();bar.querySelector('[data-pb="wish"]').click();
          for(let i=0;i<40;i++){await new Promise(r=>setTimeout(r,300));const it=ITEMS.find(x=>(x.sellers||[]).some(s=>s.url==='https://shop.example.com/product/123'));if(it&&it.fillPending)return [shown,it.name,it.kind,String(it.priority),it.fillPending]}
          const it=ITEMS.find(x=>(x.sellers||[]).some(s=>s.url==='https://shop.example.com/product/123'));return [shown,it&&it.name,it&&it.kind,it&&String(it.priority),it&&it.fillPending]}""")
        check("PC 홈페이지: 링크 붙여넣기 → 위시 1순위로 저장 · 폰이 채울 표시", web, [True, "링크로 담음 · shop.example.com", "wish", "1", True])
        pg.close()

        # ---- 큰 플랫폼 안의 스토어: 큰 플랫폼이라 안 읽고, 주소의 스토어 이름을 브랜드 힌트로 ----
        pg = b.new_page()
        pg.goto(INDEX); pg.wait_for_timeout(800)
        kk = pg.evaluate(big("""()=>[window.archiveNoFetch('https://store.@BIG0@/some-store/products/1'),openRec()||1]"""))
        check("큰 플랫폼 안의 작은 스토어도 직접 안 읽음", kk[0], True)
        pg.close()

        # ---- 옷마다 원래 사진 / 배경 지운 사진 ----
        pg = b.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto(INDEX); pg.wait_for_timeout(1000)
        tg = pg.evaluate("""async()=>{localStorage.setItem('archive-cut','on');const o=document.getElementById('ob');if(o)o.hidden=true;
          ITEMS.push({id:'ct1',kind:'wish',c:'top',name:'x',photo:'data:image/png;base64,AAA',cut:'data:image/png;base64,CUT'});renderPins();
          const has=()=>!!document.querySelector('.pin[data-id="ct1"] .cutph');const a=has();openDetail('ct1');$('dtCutTog').click();await new Promise(r=>setTimeout(r,200));
          const b=has();const n=!!ITEMS.find(x=>x.id==='ct1').noCut;return [a,b,n]}""")
        check("옷마다 원래 사진으로 보기 버튼", tg, [True, False, True])
        pg.close()

        # ---- 상세 사진 넘기기 (버튼 · 키보드) ----
        pg = b.new_page(viewport={"width":1200,"height":900})
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.add_init_script('window.ARCHIVE_WEB=true;document.addEventListener("DOMContentLoaded",()=>document.documentElement.classList.add("pcmode"));')
        pg.goto(INDEX); pg.wait_for_timeout(1000)
        gn = pg.evaluate("""async()=>{const o=document.getElementById('ob');if(o)o.hidden=true;const px='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
          ITEMS.push({id:'gn1',kind:'wish',c:'top',name:'x',photo:px,photos:[px,px]});openDetail('gn1');await new Promise(r=>setTimeout(r,300));
          const vis=getComputedStyle(document.querySelector('.dnext')).display!=='none';document.querySelector('.dnext').click();await new Promise(r=>setTimeout(r,700));const a=$('dCount').textContent;
          document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'}));await new Promise(r=>setTimeout(r,700));const b=$('dCount').textContent;
          document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft'}));await new Promise(r=>setTimeout(r,700));return [vis,a,b,$('dCount').textContent]}""")
        check("PC 상세 사진 넘기기: 버튼 보임 · › · → · ←", gn, [True, "2 / 3", "3 / 3", "2 / 3"])
        pg.close()

        # ---- 주문 내역 캡처 읽기 (개인 정보 줄은 안 읽음) ----
        pg = b.new_page()
        pg.goto(INDEX); pg.wait_for_timeout(800)
        od = pg.evaluate("""()=>{const R=window.archiveOrder.read;
          const a=R(['주문 상세','주문번호 2024010100000001','주문일시 2024.11.25 14:02','받는 분 홍길순','서울시 어딘가 123','010-0000-0000','배송 완료','Sample Brand Wool Jacket','옵션 : Brandy Cream / 46','1개','상품 금액 2,380,000원','최종 결제 금액 2,350,000원']);
          const b=R(['ORDER DETAILS','주문일자 2023-03-07','주문번호 20230307-0000123','결제정보','결제금액 98,300원','EMBROIDERED TRACK TOP','BLACK / M','수령인 홍길동']);
          const c=R(['상품 상세','₩98,000','사이즈 선택']);
          return [a&&[a.date,a.no,a.paid,a.size,a.color,a.title],b&&[b.date,b.no,b.paid,b.size,b.title],c,JSON.stringify(a).includes('홍길순')||JSON.stringify(a).includes('0000-0000')]}""")
        rc = pg.evaluate("""async()=>{const o=document.getElementById('ob');if(o)o.hidden=true;openRec();setKind('arc');$('fName').value='주문 테스트';document.querySelector('#cats button').click();
          window.__receipt='data:image/png;base64,RCPT';$('recSave').click();await new Promise(r=>setTimeout(r,300));const it=ITEMS.find(x=>x.name==='주문 테스트');it.noCut=true;
          openDetail(it.id);const shown=!!document.querySelector('.rcpt img');document.querySelector('#dtEdit').click();await new Promise(r=>setTimeout(r,200));$('fMemo').value='메모';$('recSave').click();await new Promise(r=>setTimeout(r,300));
          const it2=ITEMS.find(x=>x.name==='주문 테스트');return [it2.receipt,it2.noCut,it2.memo,shown]}""")
        check("주문 캡처 보관 · 수정해도 캡처 · 화면에 없는 칸 유지", rc, ["data:image/png;base64,RCPT", True, "메모", True])
        check("주문 내역 캡처: 주문일 · 주문번호 · 결제 금액 · 사이즈 · 색 · 이름 (개인 정보 안 읽음)", od,
              [["2024-11-25", "2024010100000001", 2350000, "46", "Brandy Cream", "Sample Brand Wool Jacket"], ["2023-03-07", "20230307-0000123", 98300, "M", "EMBROIDERED TRACK TOP"], None, False])
        pg.close()

        # ---- 기록 화면: 사진 · 캡처로 담기 ----
        import base64 as _b64, tempfile as _tf
        _png = _tf.NamedTemporaryFile(suffix=".png", delete=False); _png.write(_b64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")); _png.close()
        pg = b.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto(INDEX); pg.wait_for_timeout(1000)
        pg.evaluate("()=>{const o=document.getElementById('ob');if(o)o.hidden=true;openRec()}")
        pg.set_input_files("#shotFile", _png.name); pg.wait_for_timeout(800)
        sp = pg.evaluate("()=>[!!document.getElementById('shotPick'),$('photo').classList.contains('has'),$('fetchStatus').textContent.includes('사진을 넣었어요')]")
        check("기록 화면: 사진 · 캡처로 담기 버튼 → 사진 들어감", sp, [True, True, True])
        pg.close()

        pg = b.new_page()
        pg.goto(INDEX); pg.wait_for_timeout(800)
        sl = pg.evaluate("""()=>[window.archiveSizeless({'T01 SAMPLE DAILY GEAR SLING BAG - PALE GREEN':'in','T02 SAMPLE SLING - BLACK':'out'}),window.archiveSizeless({'S':'in','M':'out'}),window.archiveSizeless({'T01 SAMPLE DAILY GEAR SLING BAG - PALE GREEN':'out'})]""")
        check("가방처럼 사이즈 없는 상품: 상품 이름 재고 → 전체 재고", sl, ["in", None, "out"])
        pg.close()

        # ---- 이번 묶음: 섞인 상품 이름 재고 · 줄글 사이즈표 · 구매 화면 · 짧은 링크 · 문제 점 ----
        pg = b.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto(INDEX); pg.wait_for_timeout(900)
        dk = pg.evaluate("""()=>[window.archiveDropNameKeys({'S':'in','T01 SAMPLE DAILY GEAR SLING BAG - PALE L':'out'}),window.archiveDropNameKeys({'S':'in','M':'out'}),
          window.archiveSizeless({'T01 SAMPLE DAILY GEAR SLING BAG - PALE L':'in','T02 SAMPLE SLING BAG - BLACK M':'out'})]""")
        check("상품 이름 옵션이 사이즈와 섞여도 사이즈만 · 이름 끝 'L'은 사이즈로 안 봄", dk, [{"S": "in"}, None, "in"])
        jp = pg.evaluate("""()=>window.archiveSizeLines(['サイズ詳細','30(S) ウエスト79cm 股上26cm わたり幅35.3cm 股下80cm','32(M) ウエスト84cm 股上27cm わたり幅36.5cm 股下81cm','34(L) ウエスト89cm 股上28cm わたり幅37.8cm 股下82cm'].join('\\n'))""")
        check("줄글 사이즈표(일본어): 한 줄에 사이즈 하나 · 한국어 항목", jp,
              {"cols": ["30(S)", "32(M)", "34(L)"], "rows": [["허리", "79", "84", "89"], ["밑위", "26", "27", "28"], ["허벅지", "35.3", "36.5", "37.8"], ["인심", "80", "81", "82"]]})
        ko = pg.evaluate("""()=>window.archiveSizeLines(['SIZE','SMALL 허리 39 / 기장 103 / 밑위 31 / 허벅지 33 / 밑단 23','MEDIUM 허리 41 / 기장 105 / 밑위 32 / 허벅지 34 / 밑단 24','배송은 3일 걸려요'].join('\\n'))""")
        check("줄글 사이즈표(한국어): SMALL · MEDIUM → S · M", ko,
              {"cols": ["S", "M"], "rows": [["허리", "39", "41"], ["기장", "103", "105"], ["밑위", "31", "32"], ["허벅지", "33", "34"], ["밑단", "23", "24"]]})
        nope = pg.evaluate("""()=>window.archiveSizeLines(['2024 신상 30% 할인','1 배송 3일','S 사이즈 품절'].join('\\n'))""")
        check("줄글 사이즈표: 아무 글자나 표로 안 봄", nope, None)
        by = pg.evaluate("""()=>{const o=window.archiveOrder.read(['테스트 봄버 ₩880,000','Size:L','수량: 1']);const o2=window.archiveOrder.read(['테스트 봄버','₩880,000','Size:L 수량: 1']);return [o&&[o.title,o.paid,o.size],o2&&[o2.title,o2.paid,o2.size]]}""")
        check("구매 화면 캡처(주문 글자 없이 사이즈 · 수량 · 가격) → 산 옷", by, [["테스트 봄버", 880000, "L"], ["테스트 봄버", 880000, "L"]])
        sh = pg.evaluate(big("""async()=>{window.__testPages={'https://share.google/abc':{location:'https://shop.example.com/product/1'},'https://share.google/big':{location:'https://store.@BIG0@/x/products/1'},
            'https://share.google/srch':{location:'https://www.google.com/search?q=hello'}};
          const a=await window.archiveResolve('https://share.google/abc');const c=await window.archiveResolve('https://share.google/big');const d=await window.archiveResolve('https://share.google/srch');
          let blocked=false;try{await window.archiveOfficial.searchShop?0:0;delete window.__testPages;await (async()=>{throw 0})()}catch(e){}
          return [a,c,d]}"""))
        check("공유 링크: 주소 이동만 따라가고 큰 플랫폼 · 검색 화면은 내용 안 읽음", sh,
              ["https://shop.example.com/product/1", big("https://store.@BIG0@/x/products/1"), "https://share.google/srch"])
        g2 = pg.evaluate("""async()=>{window.__testPages={'https://share.google/g1':{location:'https://www.google.com/share.google?q=g1'}};const r=await window.archiveResolve('https://share.google/g1');
          const it={id:'sf1',name:'x',sellers:[{url:'https://www.google.com/share.google?q=g1'}]};const h=window.archiveShortFixHTML(it);
          window.archivePause.pauseHost('www.slow.example',60000);let paused='';try{await window.archiveGetText('https://slow.example/p')}catch(e){paused=!!e.paused}
          return [r,h.includes('브라우저로 열기'),window.archiveProblems(it).some(x=>x.includes('공유 링크')),paused]}""")
        check("구글 화면으로 가는 공유 링크: 읽지 않고 '브라우저로 열기' 안내 · 429 쉬는 쇼핑몰은 안 읽음", g2, ["https://share.google/g1", True, True, True])
        hs = pg.evaluate("""async()=>{window.__testPages={'https://plain.example/goods/view?no=1':'<html>ok</html>'};let t='';try{t=await window.archiveGetText('http://plain.example/goods/view?no=1')}catch(e){t='ERR '+e.message}return t}""")
        check("http:// 주소는 https://로 읽음 (폰은 암호화 안 된 접속을 막아요)", hs, "<html>ok</html>")
        ct = pg.evaluate("""async()=>{const C=window.archiveChartForItem;const bag={id:'b1',c:'acc',s:'bag',name:'가방',sellers:[{url:'https://x.example/p'}]};const w=[];const r=await C(bag,w);
          return [r,w.join('|').includes('사이즈 없는 종류')]}""")
        check("가방 · 액세서리는 사이즈표를 찾지 않음", ct, [None, True])
        ho = pg.evaluate("""()=>{localStorage.removeItem('archive-httponly');const H=window.archiveHttpOnly;const a=H.toHttps('http://m.shop.example/goods/1');
          const b=H.httpBounce('https://m.shop.example/goods/1',{status:302,headers:{Location:'http://m.shop.example/goods/1'}});const c=H.toHttps('http://m.shop.example/goods/2');
          const d=H.httpBounce('https://x.example/1',{status:302,headers:{Location:'http://other.example/1'}});const e=H.toHttps('http://y.example/1');return [a,b,c,d,e]}""")
        check("https를 안 받는 쇼핑몰: 돌려보내면 기억하고 http로 · 다른 곳으로 보내면 안 따라감", ho,
              ["https://m.shop.example/goods/1", "http://m.shop.example/goods/1", "http://m.shop.example/goods/2", "", "https://y.example/1"])
        cf = pg.evaluate("""()=>{localStorage.removeItem('archive-httponly');const H=window.archiveHttpOnly;
          const a=H.certFallback('https://shop2.example/g/1',new Error('Hostname shop2.example not verified: certificate: sha1/xx DN: CN=host.example'));
          const b=H.toHttps('http://shop2.example/g/2');const c=H.certFallback('https://shop3.example/1',new Error('timeout'));return [a,b,c]}""")
        check("인증서 주소가 다른 쇼핑몰: http로 기억 · 다른 오류는 그대로", cf, ["http://shop2.example/g/1", "http://shop2.example/g/2", ""])
        ft = pg.evaluate("""()=>{localStorage.removeItem('archive-filltry');const F=window.archiveFillTry;const it={id:'ft1',fillPending:true};const r=[];
          for(let k=0;k<3;k++){r.push(F.fillDue(it));const g=F.fillFailed(it,new Error('x'));r.push(g);const o=JSON.parse(localStorage.getItem('archive-filltry')||'{}');if(o.ft1){o.ft1.next=0;localStorage.setItem('archive-filltry',JSON.stringify(o))}}
          r.push(it.fillPending,!!it.fillFail,window.archiveProblems({...it,sellers:[]}).some(x=>x.includes('못 채웠')));F.fillOk(it);r.push(!!it.fillFail);return r}""")
        check("PC 담은 옷 채우기: 3번 실패하면 멈추고 주황 점 · 다시 되면 지움", ft, [True, False, True, False, True, True, False, True, True, False])
        sh2 = pg.evaluate(big("""async()=>{const it={id:'sc1',c:'outer',name:'울 더플 코트',size:'270',sellers:[{url:'https://www.@BIG1@/products/1'}]};const r=await window.archiveChartForItem(it,[]);
          const s={id:'sc2',c:'shoes',name:'더비 슈즈',size:'270',sellers:[{url:'https://www.@BIG1@/products/2'}]};const r2=await window.archiveChartForItem(s,[]);return [r,!!(r2&&r2.gen)]}"""))
        check("옷(아우터)에는 신발 환산표 안 넣음 · 신발은 그대로", sh2, [None, True])
        vw = pg.evaluate("""async()=>{const o=document.getElementById('ob');if(o)o.hidden=true;ITEMS.push({id:'vw1',kind:'wish',name:'위시 셔츠',c:(CATS[0]||{}).id,t:Date.now(),upd:Date.now()},{id:'vw2',kind:'arc',name:'산 셔츠',c:(CATS[0]||{}).id,t:Date.now(),upd:Date.now()});
          renderPins();document.querySelector('.drawer .mi[data-kind="arc"][data-c="all"]').click();buildTree();renderPins();await new Promise(r=>setTimeout(r,50));
          const vis=id=>{const p=document.querySelector('.pin[data-id="'+id+'"]');return !!p&&!p.hidden};return [vis('vw2'),vis('vw1'),!!document.querySelector('.drawer .mi.on[data-kind="arc"]')]}""")
        check("메뉴를 새로 그려도 아카이브만 · 위시가 섞이지 않음", vw, [True, False, True])
        zm = pg.evaluate("""()=>{window.archiveZoom.open(['data:image/gif;base64,R0lGODlhAQABAAAAACw=','data:image/gif;base64,R0lGODlhAQABAAAAACw='],1);const b=document.getElementById('zoomBox');
          const r=[b.classList.contains('on'),b.querySelector('.zcount').textContent];document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'}));r.push(b.querySelector('.zcount').textContent);
          document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));r.push(b.classList.contains('on'));return r}""")
        check("사진 크게 보기: 열기 · 넘기기 · Esc로 닫기", zm, [True, "2 / 2", "1 / 2", False])
        il = pg.evaluate("""()=>{localStorage.removeItem('archive-issuelog');localStorage.setItem('archive-report-at','0');const D=window.archiveIssues.devLog;
          D({k:'fail',host:'a.example',url:'https://a.example/p/1',msg:'사이즈표 못 가져옴 · 셔츠'});
          for(let i=0;i<200;i++)D({k:'ok',host:'b.example',url:'https://b.example/p/'+i,msg:'ok'});
          D({k:'fail',host:'a.example',url:'https://a.example/p/1',msg:'사이즈표 못 가져옴 · 셔츠'});
          const E=window.archiveIssues.issueEntries().filter(x=>x.host==='a.example');return [E.length,E[0]&&E[0].count]}""")
        check("문제 기록은 '잘 읽었음' 기록 200개에 밀려 지워지지 않음 · 같은 문제는 횟수로", il, [1, 2])
        nb = pg.evaluate("""()=>[window.archiveNameBlank('fakeofficial.com'),window.archiveNameBlank('링크로 담음'),window.archiveNameBlank('테스트 봄버'),window.archiveNameBlank('A.B.C. 셔츠')]""")
        check("쇼핑몰 주소로 저장된 이름은 빈 이름", nb, [True, True, False, False])
        pr = pg.evaluate("""()=>{const P=window.archiveProblems;const ok={id:'p1',name:'셔츠',price:'₩1',photo:'x',sellers:[{url:'https://a.com/p',stock:{'S':'in'}}]};
          const bad={id:'p2',name:'a.com',price:'',photo:'x',offMiss:true,sellers:[{url:'https://a.com/p',stock:{'T01 SAMPLE SLING BAG - GREEN':'in'}}]};
          const odd={id:'p3',name:'셔츠',price:'₩1',photo:'x',oddAt:1,oddVer:String(window.ARCHIVE_VERSION||''),sellers:[]};const old={...odd,oddVer:'0.0.1'};
          return [P(ok).length,P(bad).length,P(odd).length,P(old).length]}""")
        check("문제 점: 이유 개수(정상 0 · 여러 문제 · 문제함 보낸 옷 · 업데이트 뒤엔 사라짐)", pr, [0, 4, 1, 0])
        dot = pg.evaluate("""async()=>{const o=document.getElementById('ob');if(o)o.hidden=true;ITEMS.push({id:'dot1',kind:'wish',name:'shop.com',brand:'',c:(CATS[0]||{}).id,price:'',photo:'',sellers:[{url:'https://shop.com/p/1'}],t:Date.now(),upd:Date.now()});renderPins();await new Promise(r=>setTimeout(r,200));
          const d=document.querySelector('.pin[data-id="dot1"] .probdot');const cs=d&&getComputedStyle(d);return [!!d,cs&&cs.backgroundColor,!!document.querySelector('.pin:not([data-id="dot1"]) .probdot')]}""")
        check("카드 오른쪽 위 주황 점 #f97316 (문제 있는 옷만)", dot, [True, "rgb(249, 115, 22)", False])
        pg.close()

        # ---- PC에서 캡처로 담은 옷: 저장 때 '폰이 공식몰 찾기' 표시 ----
        pg = b.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.add_init_script("window.ARCHIVE_WEB=true;")
        pg.goto(INDEX); pg.wait_for_timeout(1000)
        fo = pg.evaluate("""async()=>{const o=document.getElementById('ob');if(o)o.hidden=true;openRec();setKind('wish');$('fName').value='캡처 셔츠';document.querySelector('#cats button').click();
          const px='data:image/png;base64,SHOT';recCands=[px];recSel=[0];applyPick();window.__shotPhoto=recPhotoUrl;window.__findOff={ko:'브랜드',en:'',ens:[],name:'캡처 셔츠'};
          $('recSave').click();await new Promise(r=>setTimeout(r,300));const it=ITEMS.find(x=>x.name==='캡처 셔츠');renderPins();
          return [!!it.findOff,!!it.photoIsShot,!!document.querySelector('.pin[data-id="'+it.id+'"] .pendchip')]}""")
        check("PC 캡처 저장: 폰이 공식몰 찾을 표시 · 캡처 사진 표시 · 카드 안내", fo, [True, True, True])
        pg.close()

        # ---- MORE → 패치노트 ----
        pg = b.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto(INDEX); pg.wait_for_timeout(800)
        # 배포 직후엔 실제 파일의 'next'가 비어 있어요 → 예정 항목 하나를 넣은 사본으로 확인
        pnj = json.loads((ROOT/"www"/"patchnotes.json").read_text(encoding="utf-8"))
        pnj["next"] = ["시험용 예정 항목"]
        pn = pg.evaluate("""()=>{const N=JSON.parse(%s);const h=notesHTML(N);return [!!document.getElementById('openNotes'),h.includes('다음 업데이트 예정'),h.includes('v0.1.161'),(h.match(/<li>/g)||[]).length>10]}""" % json.dumps(json.dumps(pnj, ensure_ascii=False)))
        check("MORE 패치노트: 메뉴 · 예정 · 버전별 목록", pn, [True, True, True, True])
        pg.close()

        # ---- PC에서 담은 옷 채우기: 사진 여러 장 · 사이즈표까지 (폰에서 넣을 때와 같은 방식) ----
        pg = b.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.route("https://img.test/**", lambda r: r.fulfill(status=200, content_type="image/png", body=PNG))
        fp_pages = {"https://fp.test/p": '<html><head><title>Work Jacket</title><meta property="og:title" content="Work Jacket"><meta property="og:image" content="https://img.test/1.png"><script type="application/ld+json">{"@type":"Product","name":"Work Jacket","image":["https://img.test/1.png","https://img.test/4.png","https://img.test/5.png"],"offers":{"price":"129000","priceCurrency":"KRW"}}</script></head><body><div class="detail"><img src="https://img.test/2.png"><img src="https://img.test/3.png"></div><span class="price">129,000원</span><table><tr><td>cm</td><td>S</td><td>M</td></tr><tr><td>가슴</td><td>55</td><td>57</td></tr><tr><td>총장</td><td>70</td><td>72</td></tr></table>' + "x" * 300 + '</body></html>'}
        pg.add_init_script("window.__testPages=" + json.dumps(fp_pages) + ";window.Capacitor={isNativePlatform:()=>true,Plugins:{}};")
        pg.goto(INDEX); pg.wait_for_timeout(1200)
        fpr = pg.evaluate("""async()=>{ITEMS.push({id:'fp1',kind:'wish',c:'outer',name:'링크로 담음 · fp.test',fillPending:true,sellers:[{shop:'fp.test',url:'https://fp.test/p'}]});
          await window.archiveFillPending();const it=ITEMS.find(x=>x.id==='fp1');return [it.name,String(it.photo).startsWith('data:'),(it.photos||[]).length>=1,!!(it.chart&&it.chart.rows&&it.chart.rows.length),it.fillPending]}""")
        check("PC에서 담은 옷 채우기: 이름 · 사진 여러 장 · 사이즈표", fpr, ["Work Jacket", True, True, True, False])
        pg.close()

        # ---- 보안: javascript: 같은 주소는 링크로 안 만들어요 ----
        pg = b.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto(INDEX); pg.wait_for_timeout(1000)
        sh = pg.evaluate("""()=>{const o=document.getElementById('ob');if(o)o.hidden=true;
          ITEMS.push({id:'sx1',kind:'wish',c:'top',name:'x',sellers:[{shop:'a',url:'javascript:alert(1)'},{shop:'b',url:'https://ok.test/p'}]});openDetail('sx1');
          return [...document.querySelectorAll('#dtBody .srow2 a')].map(a=>a.getAttribute('href'))}""")
        check("보안: javascript: 링크는 # 으로 · https는 그대로", sorted(sh), sorted(["#", "https://ok.test/p"]))
        pg.close()

        # ---- 개발자 설정: 문제함 보기 (드라이브 읽기는 가짜로) ----
        pg = b.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.add_init_script("window.ARCHIVE_DEV=true;")
        pg.goto(INDEX); pg.wait_for_timeout(1200)
        ib = pg.evaluate("""async()=>{const o=document.getElementById('ob');if(o)o.hidden=true;
          window.loadIssueBoxTest={issues:[{key:'a',kind:'fail',host:'shop.test',msg:'사이즈표 못 가져옴',url:'https://shop.test/p',count:3,last:Date.now(),ver:'0.1.1',status:'open'},{key:'b',kind:'warn',host:'x.test',msg:'고친 것',count:1,last:Date.now(),status:'fixed',why:'고쳤어요'}],updated:new Date().toISOString()};
          await renderDev();$('ibLoad').click();await new Promise(r=>setTimeout(r,300));
          const t1=$('ibOut').textContent;document.querySelector('#ibChips [data-v="fixed"]').click();await new Promise(r=>setTimeout(r,200));const t2=$('ibOut').textContent;
          return [t1.includes('사이즈표 못 가져옴')&&t1.includes('×3')&&!t1.includes('고친 것'), t2.includes('고친 것')&&t2.includes('고쳤어요')]}""")
        check("개발자 설정: 문제함 열기 · 고칠/고친 문제 나눠 보기", ib, [True, True])
        pg.close()

        # ---- PC 홈페이지: 기록 화면 '가져오기'는 시안 예시 사진 없이 링크만 담기 ----
        pg = b.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.add_init_script("window.ARCHIVE_WEB=true;")
        pg.goto(INDEX); pg.wait_for_timeout(1200)
        wf = pg.evaluate("""async()=>{const o=document.getElementById('ob');if(o)o.hidden=true;openRec();$('fLink').value='https://www.fakesewing.test/shop_all/?idx=113';$('fetchBtn').click();
          await new Promise(r=>setTimeout(r,1500));return [$('pgal').hidden,$('fetchStatus').textContent.includes('시안'),$('fName').value.startsWith('링크로 담음'),window.__fillPending]}""")
        check("PC 홈페이지: 가져오기 → 가짜 예시 사진 없이 링크만 · 폰이 채울 표시", wf, [True, False, True, "https://www.fakesewing.test/shop_all/?idx=113"])
        pg.close()

        # ---- PC 홈페이지: 브라우저 뒤로가기는 앱 안에서 한 단계 뒤로, 첫 화면에서도 나가지 않음 ----
        pg = b.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.add_init_script("window.ARCHIVE_WEB=true;")
        pg.goto(INDEX); pg.wait_for_timeout(1200)
        pg.evaluate("()=>{const o=document.getElementById('ob');if(o)o.hidden=true;openRec()}"); pg.wait_for_timeout(200)
        pg.go_back(); pg.wait_for_timeout(500)
        r1 = pg.evaluate("()=>[rec.classList.contains('on'),location.href.startsWith('file:')]")
        pg.go_back(); pg.wait_for_timeout(500); pg.go_back(); pg.wait_for_timeout(500)
        r2 = pg.evaluate("()=>[!!document.getElementById('masonry'),location.href.includes('index.html')]")
        check("PC: 뒤로가기 → 기록 창만 닫히고 홈페이지는 그대로", [r1, r2], [[False, True], [True, True]])
        pg.close()

        # ---- 기록 지키기: 가짜 드라이브로 저장 · 동기화 (예전에 기록이 사라지던 일들) ----
        print("기록 지키기")
        pg = phone(b, errs, google=True)
        r = pg.evaluate("""async()=>{ITEMS.length=0;for(let i=0;i<300;i++)ITEMS.push({id:'t'+i,kind:'wish',c:'top',name:'시험 옷 '+i,brand:'시험',size:'270',memo:'메모 글자 '.repeat(8),price:'₩100,000',upd:Date.now()-9e6,fu:{size:Date.now()-9e6},sellers:[{url:'https://s.test/goods/'+i,shop:'s',price:'₩100,000'}]});
          await SYNC();let miss=0;for(let k=0;k<10;k++){const it=ITEMS[(k*37+5)%300];it.size=it.size==='270'?'280':'270';const want=it.size;await SYNC();if(JSON.parse(BOX().content).items.find(x=>x.id===it.id).size!==want)miss++}
          const u=window.__drive.uploads;await SYNC();await SYNC();return [miss,window.__drive.uploads-u]}""")
        check("같은 글자 수로 고친 것도 드라이브에 올라감 · 바뀐 게 없으면 다시 올리지 않음", r, [0, 0])
        r = pg.evaluate("""async()=>{ITEMS.length=0;ITEMS.push({id:'a1',kind:'wish',c:'top',name:'폰 옷',upd:Date.now()});await SYNC();const D=window.__drive;ITEMS.push({id:'phone1',kind:'wish',c:'top',name:'폰에서 담음',upd:Date.now()});
          D.onList=()=>PC(j=>j.items.push({id:'pc1',kind:'wish',c:'top',name:'PC에서 담음',upd:Date.now()}));await SYNC();const ids=JSON.parse(BOX().content).items.map(x=>x.id);
          return [ids.includes('pc1'),ids.includes('phone1'),ITEMS.some(x=>x.id==='pc1')]}""")
        check("폰과 PC가 동시에 동기화해도 둘 다 남음", r, [True, True, True])
        r = pg.evaluate("""async()=>{const f=BOX();f.content='{"app":"archive","v":3,"items":[{"id":"pc9","name":"PC 옷",';f.modifiedTime=new Date(Date.now()+9000).toISOString();const c=f.content,m=await SYNC();return [f.content===c,/다 받지 못했어요/.test(m)]}""")
        check("목록을 받다가 끊기면 드라이브 목록을 덮어쓰지 않음", r, [True, True])
        r = pg.evaluate("""async()=>{const f=BOX(),D=window.__drive,c='{"app":"archive","v":3,"items":[{"id":"pc9","kind":"wish","c":"top","name":"PC 옷","upd":'+Date.now()+'}]}';f.content=c;f.modifiedTime=new Date(Date.now()+9000).toISOString();D.blank=true;let m='';try{await window.archiveGoogle.upload()}catch(e){m=e.message}const kept=f.content===c;D.blank=false;
          await SYNC();const got=ITEMS.some(x=>x.id==='pc9');await SYNC();f.content='';f.modifiedTime=new Date(Date.now()+19000).toISOString();await SYNC();return [kept,/다 받지 못했어요/.test(m),got,f.content.includes('pc9')]}""")
        check("목록이 빈 채로 받아지면 덮어쓰지 않고 다음에 이어서 받음 · 정말 빈 목록이면 내 기록을 올림", r, [True, True, True, True])
        pg.close()

        pg = phone(b, errs, google=True)
        r = pg.evaluate("""async P=>{ITEMS.push({id:'m1',kind:'wish',c:'top',name:'시험 옷',photo:P+'A',photos:[P+'B'],memo:'',upd:Date.now()-9e6,fu:{name:Date.now()-9e6}});await SYNC();const it=()=>ITEMS.find(x=>x.id==='m1');const old=BOX().content;
          it().photos=[P+'B',P+'C'];await SYNC();await nap(60);BOX().content=old;PC((j,set)=>set('m1',{memo:'PC 메모'}));await SYNC();return [it().photos.length,it().memo]}""", PX)
        check("폰에서 사진을 더한 뒤 PC가 메모를 고쳐도 사진과 메모가 둘 다 남음", r, [2, "PC 메모"])
        r = pg.evaluate("""async P=>{const D=window.__drive,H=window.Capacitor.registerPlugin('CapacitorHttp'),rq=H.request;let cut=true;H.request=async o=>{if(cut&&o.method==='PATCH'&&/text\\/plain/.test(JSON.stringify(o.headers))){cut=false;throw new Error('끊김')}return rq(o)};
          ITEMS.push({id:'u1',kind:'wish',c:'top',name:'사진 옷',photo:P+'U',upd:Date.now()});try{await window.archiveGoogle.upload()}catch(e){}await SYNC();await SYNC();H.request=rq;return [cut,Object.values(D.files).filter(f=>f.name.startsWith('p_')&&!f.content).length]}""", PX)
        check("사진을 올리다 끊겨도 다음 동기화 때 다시 올림 (빈 사진이 남지 않음)", r, [False, 0])
        r = pg.evaluate("""async()=>{BR.brands.push({id:'b1',name:'가짜브랜드',links:[{label:'공식몰',url:'https://a.test/'}],shops:[]},{id:'b2',name:'남길브랜드',links:[{label:'공식몰',url:'https://c.test/'},{label:'틀린 링크',url:'https://wrong.test/'}],shops:[]});saveBR();await SYNC();
          BR.tab='brand';openBR();const d=document.querySelector('.brcard[data-id="b1"]');d.querySelector('[data-del]').click();d.querySelector('[data-del]').click();document.querySelector('.brcard[data-id="b2"] [data-brldel="1"]').click();
          BOX().modifiedTime=new Date(Date.now()+9000).toISOString();await SYNC();await SYNC();const on=n=>BR.brands.some(x=>x.name===n),up=()=>JSON.parse(BOX().content).brands.brands.map(x=>x.name+x.links.length).join();const a=[on('가짜브랜드'),up()];
          BR.brands.push({id:'b3',name:'가짜브랜드',links:[],shops:[]});saveBR();await SYNC();await SYNC();document.getElementById('brandsPanel').classList.remove('on');return [...a,on('가짜브랜드'),up()]}""")
        check("지운 브랜드 · 링크는 동기화해도 되살아나지 않고, 다시 넣으면 남음", r, [False, "남길브랜드1", True, "남길브랜드1,가짜브랜드0"])
        r = pg.evaluate("""async()=>{ITEMS.push({id:'e1',kind:'wish',c:'top',s:'',name:'폰 이름',size:'M',price:'₩100,000',memo:'',sellers:[],upd:Date.now()-9e6});await SYNC();const it=()=>ITEMS.find(x=>x.id==='e1');
          openDetail('e1');document.querySelector('#dtEdit').click();await nap(100);PC((j,set)=>set('e1',{size:'L',memo:'PC 메모'}));await SYNC();$('fName').value='폰에서 바꾼 이름';$('recSave').click();await nap(200);const a=[it().name,it().size,it().memo];
          await SYNC();document.querySelector('#dtEdit').click();await nap(100);PC(j=>{j.items=j.items.filter(x=>x.id!=='e1');j.dels={...(j.dels||{}),e1:Date.now()}});await SYNC();const gone=!it();$('fMemo').value='적던 메모';$('recSave').click();await nap(200);await SYNC();return [a,gone,it()&&it().memo]}""")
        check("고치는 중에 다른 기기에서 바꾼 칸은 지키고, 그새 지워졌어도 적은 것이 저장됨", r, [["폰에서 바꾼 이름", "L", "PC 메모"], True, "적던 메모"])
        pg.close()

        pg = phone(b, errs, google=True)
        pg.on("dialog", lambda d: d.dismiss())
        pg.evaluate("""async()=>{ITEMS.push({id:'del1',kind:'wish',c:'top',name:'되살릴 옷',upd:Date.now()-9e6});await SYNC();ITEMS.splice(ITEMS.findIndex(x=>x.id==='del1'),1);renderPins();await nap(700);await SYNC()}""")
        with pg.expect_file_chooser() as fc:
            pg.evaluate("()=>window.archiveImport()")
        fc.value.set_files({"name": "backup.json", "mimeType": "application/json", "buffer": json.dumps({"app": "archive", "v": 1, "items": [{"id": "del1", "kind": "wish", "c": "top", "name": "되살릴 옷", "upd": 1700000000000}]}).encode()})
        pg.wait_for_function("ITEMS.some(x=>x.id==='del1')"); pg.wait_for_timeout(300)
        r = pg.evaluate("""async()=>{BOX().modifiedTime=new Date(Date.now()+9000).toISOString();await SYNC();return ITEMS.some(x=>x.id==='del1')}""")
        check("지운 옷을 백업에서 되살리면 동기화 뒤에도 남음", r, True)
        r = pg.evaluate("""async()=>{const b=[...document.querySelectorAll('button')].find(x=>x.id==='sendIssues'),box=()=>window.__drive.files.ib.content,send=async c=>{window.__put('ib','아카이브 문제함.json',c);b.click();for(let i=0;i<40&&box()===c;i++)await nap(100);return box()};
          const log=()=>window.archiveIssues.devLog({k:'fail',host:'a.test',url:'https://a.test/1',msg:'새 문제'});const cut='{"app":"archive-issues","v":1,"issues":[{"key":"user|a|b","kind":"user","msg":"내가 적은 문제","count":1,"first":1,"last":1,"status":"op';
          log();const a=await send(cut);log();const ok=await send(JSON.stringify({app:'archive-issues',v:1,issues:[{key:'user|a|b',kind:'user',msg:'내가 적은 문제',count:1,first:1,last:1,status:'open'}]}));return [a===cut,ok.includes('내가 적은 문제')&&ok.includes('새 문제')]}""")
        check("문제함을 다 받지 못했으면 덮어쓰지 않음 · 다 받으면 예전 문제에 더함", r, [True, True])
        pg.close()

        keep = b.new_context()  # 앱을 껐다 켜도 저장소가 남게
        pg = phone(b, errs, cx=keep)
        pg.evaluate("""async P=>{ITEMS.length=0;for(let i=0;i<5;i++)ITEMS.push({id:'k'+i,kind:'arc',c:'top',name:'옷'+i,upd:Date.now(),photo:P+i});renderPins();await nap(900)}""", PX)
        pg.close()
        pg = keep.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.add_init_script("""{const g=IDBObjectStore.prototype.get;let n=0;IDBObjectStore.prototype.get=function(k){if(this.name==='photos'&&(++n===3||n===4||n===5))throw new DOMException('시험용 읽기 실패','UnknownError');return g.apply(this,arguments)}}""")
        pg.goto(INDEX); pg.wait_for_timeout(2500)
        r = pg.evaluate("""async()=>{const n=ITEMS.length;renderPins();window.dispatchEvent(new Event('pagehide'));await new Promise(r=>setTimeout(r,800));const d=await new Promise((o,x)=>{const r=indexedDB.open('archive');r.onsuccess=()=>o(r.result);r.onerror=x}),c=s=>new Promise(o=>{const r=d.transaction(s).objectStore(s).count();r.onsuccess=()=>o(r.result)});return [n,await c('items'),await c('photos')]}""")
        check("앱을 켤 때 사진 하나를 못 읽어도 옷 · 사진이 모두 남음", r, [5, 5, 5])
        pg.close()

        # ---- 쇼핑몰 규칙: robots.txt · 약관 · 쉬는 시간 · 사진 · 짧은 링크 ----
        print("쇼핑몰 규칙")
        pg = phone(b, errs)
        r = pg.evaluate("""()=>{const A=window.archiveRules,ok=(t,...p)=>p.map(x=>A.robotsOk(A.parseRobots(t),x));const multi='\\uFEFFUser-agent: *\\nUser-agent: OtherBot\\nDisallow: /goods/\\nAllow: /goods/ok\\n\\nUser-agent: BadBot\\nDisallow: /';
          return [ok(multi,'/goods/1','/goods/ok1','/shop/1'),ok('User-agent: ArchiveApp\\nDisallow: /','/p'),ok('User-agent: OtherBot\\nDisallow: /','/p'),ok('User-agent: *\\nDisallow: /*.php$\\nDisallow: /*?sort=','/a/b.php','/a/b.php?x=1','/list?sort=1'),ok('User-agent: *\\nDisallow: /상품/','/%EC%83%81%ED%92%88/1'),A.parseRobots('User-agent: *\\nCrawl-delay: 30').delay]}""")
        check("robots.txt: 이어진 묶음 · 이 앱 이름 · 모양(* $) · 한글 주소 · 천천히 오라는 시간(최대 10초)", r, [[False, True, True], [False], [True], [False, True, False], [False], 10])
        r = pg.evaluate("""async([OPEN,RULE,BAN])=>{const s=window.__shop,G='<html>상품</html>',home=p=>"<a href='"+p+"'>이용약관</a>";let n=0;
          s['https://r1.test/robots.txt']='User-agent: *\\nDisallow: /goods/';s['https://r1.test/goods/1']=G;
          s['https://r2.test/robots.txt']=()=>++n===1?'DOWN':'User-agent: *\\nDisallow: /goods/';s['https://r2.test/goods/1']=G;
          s['https://r3.test/robots.txt']=503;s['https://r3.test/goods/1']=G;
          s['https://r4.test/robots.txt']=OPEN;s['https://r4.test/']=home('/rule');s['https://r4.test/rule']=RULE;s['https://r4.test/goods/1']=429;
          s['https://r5.test/robots.txt']=OPEN;s['https://r5.test/']=home('/rule');s['https://r5.test/rule']=RULE;s['https://r5.test/goods/1']=G;s['https://r5.test/go']={status:200,url:'https://r1.test/goods/1',data:G,headers:{'content-type':'text/html'}};
          const a=await Promise.all(['r1','r2','r3','r4','r5'].map(h=>READ('https://'+h+'.test/goods/1')));const again=await READ('https://r4.test/goods/1'),go=await READ('https://r5.test/go');
          const no=/robots/.test.bind(/robots/);return [no(a[0]),no(a[1]),no(a[2]),HITS('https://r1.test/goods/1')+HITS('https://r2.test/goods/1')+HITS('https://r3.test/goods/1'),/쉬어/.test(a[3])&&/쉬어/.test(again),HITS('https://r4.test/goods/1'),a[4],no(go)]}""", [OPEN, RULE, BANNED])
        check("robots.txt가 막았거나 확인하지 못하면 상품 페이지에 접속하지 않음 · 429면 쉼 · 막힌 곳으로 넘어가면 버림", r, [True, True, True, 0, True, 1, "읽음", True])
        r = pg.evaluate("""async([OPEN,RULE,BAN])=>{const s=window.__shop,P=['/member/agreement.html','/policies/terms-of-service','/service/agreement.php','/shop/agreement.html','/customer/rule-page'];const T=window.archiveRules.termsOf;
          P.forEach((p,i)=>{const h='https://t'+i+'.test';s[h+'/robots.txt']=OPEN;s[h+'/']=i===4?"<a href='"+p+"'>이용약관</a>":'<html>첫 화면</html>';s[h+p]=BAN;s[h+'/goods/1']='<html>상품</html>'});
          const MENU='<html><body><div>'+'신상 베스트 상품 '.repeat(60)+'</div><p>페이지를 찾을 수 없습니다</p><div>이용약관</div></body></html>',KEEP=RULE.replace('</h1>','</h1><p>로봇이 아닙니다 확인을 거칩니다. 이메일 무단수집을 거부합니다.</p>');
          s['https://t5.test/robots.txt']=OPEN;s['https://t5.test/']="<a href='/x/rule'>이용약관</a>";s['https://t5.test/x/rule']=KEEP;
          s['https://t6.test/robots.txt']=OPEN;s['https://t6.test/']=MENU;for(const p of P)s['https://t6.test'+p]=MENU;
          const got=await Promise.all([0,1,2,3,4,5,6].map(i=>T('https://t'+i+'.test').then(t=>t.result)));const rd=await Promise.all([0,1,2,3,4].map(i=>READ('https://t'+i+'.test/goods/1')));
          const st=JSON.parse(localStorage.getItem('archive-shops'));return [got,rd.every(x=>/약관/.test(x)),[0,1,2,3,4].reduce((a,i)=>a+HITS('https://t'+i+'.test/goods/1'),0),Object.keys(st.terms).length>=7]}""", [OPEN, RULE, BANNED])
        check("약관에 자동 수집 금지가 있으면 접속하지 않음 (약관 주소 5가지 · 여러 곳을 동시에) · 비슷한 말이나 메뉴 글자에는 안 속음", r, [["ban"] * 5 + ["clear", "unknown"], True, 0, True])
        r = pg.evaluate("""async()=>{const put=(o,t)=>{const st=JSON.parse(localStorage.getItem('archive-shops'));st.terms[o]=t;localStorage.setItem('archive-shops',JSON.stringify(st))};put('https://www.w1.test',{result:'ban',at:Date.now()});window.__shop['https://w1.test/goods/1']='<html>상품</html>';const a=await READ('https://w1.test/goods/1');
          window.__shop['https://w2.test/robots.txt']='';window.__shop['https://w2.test/']='<html></html>';put('https://w2.test',{result:'ban',snip:'로봇',at:1,old:true});const t=await window.archiveRules.termsOf('https://w2.test');return [/약관/.test(a),t.result]}""")
        check("www 주소에서 금지면 www 없는 주소도 금지 · 이번에 약관을 못 찾아도 금지를 풀지 않음", r, [True, "ban"])
        r = pg.evaluate("""async()=>{const h='https://t0.test/',n=HITS(h);window.BRAND_SEED=[['가짜','gajja',h,[]]];const a=await READ(h),o=await window.archiveSeed.seedOfficial({ko:'가짜',en:'gajja'});return [/약관/.test(a),o,n,HITS(h)-n]}""")
        check("금지로 아는 쇼핑몰은 공식몰을 찾을 때도 첫 화면을 다시 열지 않음", r, [True, "https://t0.test", 1, 0])
        pg.close()

        pg = phone(b, errs)
        r = pg.evaluate(big("""async([OPEN,RULE])=>{const s=window.__shop,B='https://img.@BIG1@/x.jpg',I=window.archiveRules.getImageBlob,get=async u=>{try{await I(u);return true}catch(e){return false}};s['https://i1.test/robots.txt']='User-agent: *\\nDisallow: /secret/';s['https://i2.test/robots.txt']='User-agent: *\\nDisallow: /';
          const a=await get('https://i1.test/1.jpg'),b=await get('https://i1.test/secret/1.jpg'),c=await get('https://i2.test/1.jpg'),d=await get(B);return [a,b,c,d,HITS('https://i1.test/secret/1.jpg')+HITS('https://i2.test/1.jpg')+HITS(B)]}"""), [OPEN, RULE])
        check("사진도 같은 규칙: 사진 서버의 robots.txt가 막은 사진 · 큰 플랫폼 사진은 받지 않음", r, [True, False, False, False, 0])
        r = pg.evaluate(big("""async([SH])=>{const s=window.__shop,B='https://www.@BIG1@/p/1';s['https://'+SH+'/a']={status:302,headers:{Location:B},data:''};s['https://'+SH+'/b']={status:302,headers:{location:'https://shop.test/p/2'},data:''};s[B]='<html>비밀</html>';
          const a=await window.archiveResolve('https://'+SH+'/a'),c=await window.archiveResolve('https://'+SH+'/b');return [a===B,c,HITS(B),HITS('https://shop.test/p/2')]}"""), [SHORTS[4]])
        check("짧은 링크는 넘어가는 주소만 보고 그 페이지에는 접속하지 않음", r, [True, "https://shop.test/p/2", 0, 0])
        r = pg.evaluate(big("""()=>{const now=Date.now();localStorage.setItem('archive-shops',JSON.stringify({ok:['https://a.test'],off:[],terms:{'https://a.test':{result:'clear',at:now},'https://b.test':{result:'ban',at:now}},robots:{'https://a.test':{dis:['/no/'],allow:[],at:now}}}));
          ITEMS.length=0;ITEMS.push({id:'w1',kind:'wish',c:'top',name:'알림 옷',alert:{price:true,target:100000},sellers:['https://a.test/1','https://a.test/no/1','https://b.test/1','https://c.test/1','https://www.@BIG1@/1'].map(url=>({url,shop:'s',price:'$150'}))});
          const w=window.archiveWatch.list();return [w[0].sellers.map(x=>x.url),w[0].sellers[0].target<100&&w[0].sellers[0].target>50]}"""))
        check("꺼져 있을 때 도는 알림에는 약관을 확인한 쇼핑몰만 넘김 · 목표 가격은 판매처의 통화로", r, [["https://a.test/1"], True])
        pg.close()

        # 폰이 혼자 도는 재고 확인(native/ShopRules.java): 자바가 있는 곳(GitHub 등)에서만
        jc = shutil.which("javac")
        if jc:
            out = tempfile.mkdtemp()
            subprocess.run([jc, "-nowarn", "-encoding", "UTF-8", "-d", out, str(ROOT / "native" / "ShopRules.java"), str(ROOT / "tests" / "ShopRulesTest.java")], check=True, capture_output=True)
            jr = subprocess.run([str(pathlib.Path(jc).with_name("java" + pathlib.Path(jc).suffix)), "-cp", out, "com.archive.myclothes.ShopRulesTest"], capture_output=True, timeout=120)
            shutil.rmtree(out, ignore_errors=True)
            got = dict(x.split("=", 1) for x in jr.stdout.decode("utf-8").splitlines() if "=" in x)
            no, off = "Blocked:robots.txt가 막은 주소", "Blocked:robots.txt를 확인하지 못함"
            check("폰이 혼자 확인할 때도 같은 규칙 (자바)", got, {"묶음": "false,true,true", "앱이름": "false,true", "모양": "false,true,false", "한글": "false,false,/a%2Fb상", "보통": "one,two", "간격": "true", "막힘": no, "막힌 곳으로 넘어감": no,
                  "같은 곳으로 넘어감": "two", "다른 곳으로 넘어감": "Blocked:다른 쇼핑몰로 넘어가는 주소", "옛 문자셋": "true", "비밀 주소 접속": "false", "다른 쇼핑몰 접속": "false", "robots 읽은 횟수": "1", "robots 없음(404)": "page", "robots 서버 오류": off + " / " + off,
                  "그때 상품 접속": "false", "429": "Blocked:쇼핑몰이 쉬어 달래요 / Blocked:쉬는 중인 쇼핑몰", "429 접속 횟수": "1", "쉬는 시간": "true", "연결 안 됨": off, "가격 숫자": "115.5,1380000.0,0.0,500.0", "가격 내림": "true,false,false,false,true"})
        else:
            print("  - 폰이 혼자 확인할 때의 규칙(자바): 이 컴퓨터에 자바가 없어 건너뜀")

        # ---- 캡처 저장: 표를 못 읽어도 사진은 남기고, 긴 캡처는 나눠 읽기 ----
        pg = b.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.add_init_script("""window.__calls=0;window.Capacitor={isNativePlatform:()=>true,Plugins:{ArchiveOcr:{read:async o=>{if(window.__W)return {words:window.__W,text:window.__W.map(w=>w.t).join(' ')};
          const im=new Image();await new Promise(ok=>{im.onload=ok;im.src=o.data});const c=document.createElement('canvas');c.width=im.naturalWidth;c.height=im.naturalHeight;const x=c.getContext('2d');x.drawImage(im,0,0);window.__calls++;
          const px=x.getImageData(150,0,1,c.height).data,words=[];let s=-1;for(let y=0;y<=c.height;y++){const on=y<c.height&&px[y*4]<128;if(on&&s<0)s=y;if(!on&&s>=0){words.push({t:'bar',x:100,y:s,w:100,h:y-s});s=-1}}return {words,text:words.map(w=>w.t).join(' '),w:c.width,h:c.height}}}}};""")
        pg.goto(INDEX); pg.wait_for_timeout(1000)
        r = pg.evaluate("""async()=>{const at=[300,2380,2500,2560,5000,7300,8900],c=document.createElement('canvas');c.width=1080;c.height=9000;const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,1080,9000);x.fillStyle='#000';for(const y of at)x.fillRect(100,y,100,40);const d=c.toDataURL('image/jpeg',0.9);
          const o=await window.archiveShot.ocr(d),k=new Image();await new Promise(async ok=>{k.onload=ok;k.src=await window.archiveShot.keep(d)});return [o.words.length,o.words.every((w,i)=>Math.abs(w.y-at[i])<6),window.__calls>1,k.naturalWidth,k.naturalHeight]}""")
        check("아주 긴 캡처: 나눠 읽어도 글자 자리가 맞고, 작은 글자가 보이는 크기로 저장", r, [7, True, True, 1080, 9000])
        W = lambda *a: words([(t, x, y, 60, 34) for t, x, y in a])
        table = W(("SIZE", 60, 720), ("M", 350, 720), ("L", 635, 720), ("어깨", 60, 790), ("51", 350, 790), ("52", 635, 790), ("총장", 60, 860), ("96", 350, 860), ("97", 635, 860))
        broken = W(("어깨", 60, 300), ("총장", 60, 700), ("안내", 60, 900))
        goods = words([("Long", 60, 900, 80, 40), ("Sleeve", 150, 900, 100, 40), ("Tee", 260, 900, 60, 40), ("59,000원", 60, 980, 140, 40)])
        r = pg.evaluate("""async([C,B,G])=>{const w=ms=>new Promise(r=>setTimeout(r,ms)),J='data:image/jpeg;base64,AAAA',it=i=>ITEMS.find(x=>x.id===i),S=window.archiveShot,end=(d,s)=>String(d||'').endsWith(s),out=[];const o=document.getElementById('ob');if(o)o.hidden=true;
          ITEMS.push({id:'a1',kind:'wish',c:'outer',name:'A',photo:'data:image/png;base64,PROD',sellers:[]});openDetail('a1');window.__W=B;await S.from(J+'1');out.push(end(it('a1').chartImg,'AAAA1')&&!it('a1').chart&&end(it('a1').photo,'PROD'));
          await S.from(J+'2');out.push(end(it('a1').chartImg,'AAAA1'));window.__W=G;await S.from(J+'3');await w(200);out.push(rec.classList.contains('on')&&$('fPrice').value==='59,000'&&end(it('a1').chartImg,'AAAA1'));closeRec();
          ITEMS.push({id:'a2',kind:'wish',c:'outer',name:'B',sellers:[{shop:'o',url:'https://off.test/p/1'}],chartFail:true});localStorage.setItem('archive-chartwait',JSON.stringify({id:'a2',until:Date.now()+60000}));
          window.__W=B;await window.archiveChartShared(J+'4');out.push(end(it('a2').chartImg,'AAAA4')&&!!localStorage.getItem('archive-chartwait'));window.__W=C;await window.archiveChartShared(J+'6');out.push([end(it('a2').chartImg,'AAAA6'),it('a2').chart.cols.join(),!!it('a2').chartFail]);return out}""", [table, broken, goods])
        check("사이즈표 캡처: 못 읽어도 사진 저장 · 이미 있는 사진은 안 바꿈 · 상품 캡처는 새 기록 · 다시 공유하면 표까지", r, [True, True, True, True, [True, "M,L", False]])
        pg.close()

        # ---- 가격 · 통화, 화면 안전 ----
        print("가격 · 화면 안전")
        pg = phone(b, errs, setup="localStorage.setItem('archive-prefs',JSON.stringify({curs:['KR','EU']}));")
        r = pg.evaluate("""async()=>{const out=[$('cur').textContent];for(const p of ['€120','£89.90','CNY 500','$115.50','₩1,380,000']){ITEMS.length=0;ITEMS.push({id:'p1',kind:'wish',c:'top',s:'',name:'옷',price:p,sellers:[],upd:1});openDetail('p1');document.querySelector('#dtEdit').click();await nap(60);$('fMemo').value='메모';$('recSave').click();await nap(60);out.push(ITEMS[0].price===p&&ITEMS[0].memo==='메모')}
          openRec();out.push(nowCur());$('fPrice').value='100,000';const eu=[...$('cur').children].find(x=>x.textContent==='€');eu.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));eu.click();await nap(400);out.push(priceNum($('fPrice').value)>20&&priceNum($('fPrice').value)<200);closeRec();
          out.push([priceDrop('$120','$115.50'),priceDrop('$115.50','$120'),priceDrop('₩150,000','$99'),priceDrop('₩150,000','₩140,000',100000),priceDrop('₩150,000','₩99,000',100000)]);return out}""")
        check("다른 통화 가격도 수정 · 저장됨 · 고른 통화는 다시 켜도 남음 · 값이 내려갔는지는 같은 통화끼리만", r, ["₩€", True, True, True, True, True, "₩", True, [True, False, False, False, True]])
        r = pg.evaluate("""async()=>{const X='x"><img src=x onerror=window.__pwn=1>';ITEMS.length=0;ITEMS.push({id:X,kind:'wish',c:'top',s:X,name:'이상한 번호',date:X,price:'₩1',sellers:[{shop:'s',url:'javascript:window.__pwn=2',price:'₩1'}],care:[{id:X,t:X,d:X,memo:X}],upd:1});BR.brands.push({id:X,name:'b',links:[{label:X,url:'https://a.test/'}],shops:[]});CATS.push({id:X,k:X,name:'이상한 칸',subs:[]});
          renderPins();updateCounts();openDetail(X);await nap(100);const seen=!!document.querySelector('#dtEdit');BR.tab='brand';openBR();await nap(100);if(typeof renderDrawer==='function')renderDrawer();const op=[];window.open=u=>{op.push(u);return null};document.querySelectorAll('a[href^="javascript"]').forEach(a=>op.push(a.href));await nap(300);
          const f=new DataTransfer();f.items.add(new File(['x'],'a.png',{type:'image/png'}));const d=new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:f});document.body.dispatchEvent(d);return [seen,window.__pwn||0,op.length,d.defaultPrevented]}""")
        check("기록 속 이상한 글자를 화면 코드로 실행하지 않음 · 웹 주소가 아닌 링크는 안 엶 · 사진을 잘못 떨어뜨려도 앱이 안 닫힘", r, [True, 0, 0, True])
        pg.close()

        print("기타 화면")
        pg = b.new_page()
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto(INDEX); pg.wait_for_timeout(1200)
        check("순위 기본 1~3 + 칸 늘리기", pg.evaluate("""()=>{openRec();setKind('wish');const a=[...document.querySelectorAll('#fPrio [data-p]')].map(b=>b.dataset.p).join('');
            document.querySelector('#fPrio [data-p-add]').click();const c=[...document.querySelectorAll('#fPrio [data-p]')].map(b=>b.dataset.p).join('');localStorage.removeItem('archive-prio-max');return [a,c]}"""), ["123", "1234"])
        pg.evaluate("document.getElementById('gdAgain').click()"); pg.wait_for_timeout(300)
        check("가이드 7쪽", pg.evaluate("document.querySelectorAll('#gd .gdp').length"), 7)
        pg.close()

        # 글꼴 서버가 대답하지 않아도 앱이 바로 켜지고 · 옷이 많아도 목록이 빨리 그려지게
        pg = b.new_page(); held = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.route("https://fonts.googleapis.com/**", lambda r: held.append(r))
        pg.goto(INDEX, wait_until="commit")
        try:
            pg.wait_for_function("window.__archLoaded===true", timeout=15000); ready = True
        except Exception:
            ready = False
        FONT_CSS = "[...document.querySelectorAll('link[rel=stylesheet][href^=http]')].map(x=>x.media)"
        late = pg.evaluate(FONT_CSS); asked = len(held)
        for r in held: r.fulfill(status=200, content_type="text/css", body="/* 늦게 온 글꼴 */")
        pg.wait_for_function("window.__archLoaded===true", timeout=15000); pg.wait_for_timeout(300)
        check("글꼴이 안 와도 앱이 먼저 켜지고, 글꼴은 도착하면 적용", [ready, asked, late, pg.evaluate(FONT_CSS)], [True, 1, ["print"], ["all"]])
        sh = pg.evaluate("""async()=>{const keep=ITEMS.slice();ITEMS.length=0;const pic=(c,t)=>{const k=document.createElement('canvas');k.width=40;k.height=50;const g=k.getContext('2d');g.fillStyle=c;g.fillRect(0,0,40,50);return k.toDataURL(t,.9)};
          const src=id=>document.querySelector('#masonry .pin[data-id="'+id+'"] img').getAttribute('src');const open=u=>new Promise(r=>{const i=new Image();i.onload=()=>r(i.naturalWidth);i.onerror=()=>r(0);i.src=u});
          const A=pic('#ff7fb2','image/png'),B=pic('#3c5582','image/jpeg');ITEMS.push({id:'sh1',kind:'arc',c:'top',name:'사진 옷',photo:A},{id:'sh2',kind:'arc',c:'top',name:'주소 옷',photo:'https://x.test/a.jpg'});
          renderPins();const a1=src('sh1'),w1=await open(a1);renderPins();const same=src('sh1')===a1;const kept=ITEMS[0].photo===A;
          ITEMS[0].photo=B;renderPins();const a2=src('sh1');const r=[a1.slice(0,5),w1,same,kept,a2!==a1,await open(a2),await open(a1),src('sh2')];
          const big=pinHTML({id:'big',kind:'arc',c:'top',name:'큰 사진 옷',photo:'data:image/png;base64,'+'A'.repeat(400000)}).length<3000;ITEMS.length=0;renderPins();r.push(big,typeof shortMap==='object'?shortMap.size:-1);
          keep.forEach(x=>ITEMS.push(x));renderPins();return r}""")
        check("목록에는 짧은 사진 주소만: 사진은 그대로 보이고 · 저장된 사진은 안 바뀌고 · 바꾼 사진의 옛 주소는 치움", sh, ["blob:", 40, True, True, True, 40, 0, "https://x.test/a.jpg", True, 0])
        pg.close()

        settings_tests(b, errs)
        check("화면 스크립트 오류 없음", errs, [])
        b.close()


if __name__ == "__main__":
    run()
    print(f"\n통과 {passes} · 실패 {len(fails)}")
    if fails:
        print("실패한 테스트: " + ", ".join(fails))
        sys.exit(1)
