(() => {
'use strict';
const OFFERS=[{"productCode": "personal_deep", "name": "개인 심화분석", "couponCode": "DEC2026-PERSONAL", "listAmountKrw": 29000, "finalAmountKrw": 9900, "discountType": "fixed", "discountValue": 19100}, {"productCode": "couple_love_deep", "name": "부부·연인 관계 심화분석", "couponCode": "DEC2026-COUPLE", "listAmountKrw": 59000, "finalAmountKrw": 23600, "discountType": "percent", "discountValue": 60}, {"productCode": "parent_child_deep", "name": "부모·자녀 관계 심화분석", "couponCode": "DEC2026-PARENT-CHILD", "listAmountKrw": 39000, "finalAmountKrw": 15600, "discountType": "percent", "discountValue": 60}], PDFS={"personal_deep": "/sample-reports/husimcolor-personal-deep-sample.pdf", "couple_love_deep": "/sample-reports/husimcolor-couple-love-sample.pdf", "parent_child_deep": "/sample-reports/husimcolor-parent-child-sample.pdf"}, STATIC=new Set(["/apple-touch-icon.png", "/favicon-16x16.png", "/favicon-32x32.png", "/favicon.ico", "/favicon.png", "/husimcolor-home-symbol.png", "/pwa-icon-192.png", "/pwa-icon-512.png", "/pwa-icon-maskable-512.png", "/site.webmanifest", "/_sitemap.html", "/+not-found.html", "/admin-test-access.html", "/admin.html", "/business-info.html", "/commerce-checkout.html", "/couple-card-result.html", "/couple-card-select.html", "/couple-color-result.html", "/couple-info.html", "/couple-result.html", "/couple-select.html", "/couple-start.html", "/december-coupons.html", "/index.html", "/my-page.html", "/payment.html", "/premium-color-select.html", "/premium-info.html", "/premium-select.html", "/profile.html", "/relationship-invite-start.html", "/relationship-invite.html", "/relationship-mode.html", "/relationship-setup.html", "/result.html", "/reviews.html", "/sample-report.html", "/select.html", "/premium-result.html", "/review-login.html", "/review-reports.html", "/blocked.html", "/vercel.json", "/pdfjs/LICENSE", "/pdfjs/pdf.mjs", "/pdfjs/pdf.worker.min.mjs", "/pdfjs/sample-report-canvas-viewer.html", "/sample-reports/husimcolor-couple-love-sample.pdf", "/sample-reports/husimcolor-parent-child-sample.pdf", "/sample-reports/husimcolor-personal-deep-sample.pdf", "/_expo/.routes.json", "/(tabs)/admin-test-access.html", "/(tabs)/admin.html", "/(tabs)/couple-card-result.html", "/(tabs)/couple-card-select.html", "/(tabs)/couple-color-result.html", "/(tabs)/couple-info.html", "/(tabs)/couple-result.html", "/(tabs)/business-info.html", "/(tabs)/couple-select.html", "/(tabs)/commerce-checkout.html", "/(tabs)/couple-start.html", "/(tabs)/december-coupons.html", "/(tabs)/index.html", "/(tabs)/my-page.html", "/(tabs)/payment.html", "/(tabs)/premium-color-select.html", "/(tabs)/premium-info.html", "/(tabs)/premium-result.html", "/(tabs)/premium-select.html", "/(tabs)/profile.html", "/(tabs)/relationship-invite-start.html", "/(tabs)/relationship-invite.html", "/(tabs)/relationship-mode.html", "/(tabs)/relationship-setup.html", "/(tabs)/result.html", "/(tabs)/reviews.html", "/(tabs)/sample-report.html", "/(tabs)/select.html", "/dev/theme-lab.html", "/oauth/callback.html", "/review-pdfs/husimcolor_ko_personal_deep_synthetic_20261201.pdf", "/review-pdfs/husimcolor_ko_couple_love_deep_synthetic_20261201.pdf", "/review-pdfs/husimcolor_ko_parent_child_deep_synthetic_20261201.pdf", "/sample-report-pages/couple_love_deep/page-001.jpg", "/sample-report-pages/couple_love_deep/page-002.jpg", "/sample-report-pages/couple_love_deep/page-003.jpg", "/sample-report-pages/couple_love_deep/page-004.jpg", "/sample-report-pages/couple_love_deep/page-005.jpg", "/sample-report-pages/couple_love_deep/page-006.jpg", "/sample-report-pages/couple_love_deep/page-007.jpg", "/sample-report-pages/couple_love_deep/page-008.jpg", "/sample-report-pages/couple_love_deep/page-009.jpg", "/sample-report-pages/couple_love_deep/page-010.jpg", "/sample-report-pages/couple_love_deep/page-011.jpg", "/sample-report-pages/couple_love_deep/page-012.jpg", "/sample-report-pages/couple_love_deep/page-013.jpg", "/sample-report-pages/couple_love_deep/page-014.jpg", "/sample-report-pages/couple_love_deep/page-015.jpg", "/sample-report-pages/couple_love_deep/page-016.jpg", "/sample-report-pages/couple_love_deep/page-017.jpg", "/sample-report-pages/couple_love_deep/page-018.jpg", "/sample-report-pages/parent_child_deep/page-001.jpg", "/sample-report-pages/parent_child_deep/page-002.jpg", "/sample-report-pages/parent_child_deep/page-003.jpg", "/sample-report-pages/parent_child_deep/page-004.jpg", "/sample-report-pages/parent_child_deep/page-005.jpg", "/sample-report-pages/parent_child_deep/page-006.jpg", "/sample-report-pages/parent_child_deep/page-007.jpg", "/sample-report-pages/parent_child_deep/page-008.jpg", "/sample-report-pages/parent_child_deep/page-009.jpg", "/sample-report-pages/parent_child_deep/page-010.jpg", "/sample-report-pages/parent_child_deep/page-011.jpg", "/sample-report-pages/parent_child_deep/page-012.jpg", "/sample-report-pages/parent_child_deep/page-013.jpg", "/sample-report-pages/parent_child_deep/page-014.jpg", "/sample-report-pages/parent_child_deep/page-015.jpg", "/sample-report-pages/parent_child_deep/page-016.jpg", "/sample-report-pages/parent_child_deep/page-017.jpg", "/sample-report-pages/personal_deep/page-001.jpg", "/sample-report-pages/personal_deep/page-002.jpg", "/sample-report-pages/personal_deep/page-003.jpg", "/sample-report-pages/personal_deep/page-004.jpg", "/sample-report-pages/personal_deep/page-005.jpg", "/sample-report-pages/personal_deep/page-006.jpg", "/sample-report-pages/personal_deep/page-007.jpg", "/sample-report-pages/personal_deep/page-008.jpg", "/sample-report-pages/personal_deep/page-009.jpg", "/sample-report-pages/personal_deep/page-010.jpg", "/sample-report-pages/personal_deep/page-011.jpg", "/sample-report-pages/personal_deep/page-012.jpg", "/_expo/static/css/web-a5b01c0102b6cdc7d366a1d1f8d34bc9.css", "/_expo/static/js/web/entry-a348c6f88da66a114fdfa7930dee7612.js", "/assets/_husimcolor-december/node_modules/@react-navigation/elements/lib/module/assets/close-icon.808e1b1b9b53114ec2838071a7e6daa7@4x.png", "/assets/_husimcolor-december/node_modules/@react-navigation/elements/lib/module/assets/search-icon.286d67d3f74808a60a78d3ebf1a5fb57.png", "/assets/_husimcolor-december/node_modules/@react-navigation/elements/lib/module/assets/back-icon-mask.0a328cd9c1afd0afe8e3b1ec5165b1b4.png", "/assets/_husimcolor-december/node_modules/@react-navigation/elements/lib/module/assets/back-icon.35ba0eaec5a4f5ed12ca16fabeae451d.png", "/assets/_husimcolor-december/node_modules/@react-navigation/elements/lib/module/assets/clear-icon.c94f6478e7ae0cdd9f15de1fcb9e5e55.png", "/assets/_husimcolor-december/node_modules/@react-navigation/elements/lib/module/assets/clear-icon.c94f6478e7ae0cdd9f15de1fcb9e5e55@2x.png", "/assets/_husimcolor-december/node_modules/@react-navigation/elements/lib/module/assets/clear-icon.c94f6478e7ae0cdd9f15de1fcb9e5e55@3x.png", "/assets/_husimcolor-december/node_modules/@react-navigation/elements/lib/module/assets/clear-icon.c94f6478e7ae0cdd9f15de1fcb9e5e55@4x.png", "/assets/_husimcolor-december/node_modules/@react-navigation/elements/lib/module/assets/close-icon.808e1b1b9b53114ec2838071a7e6daa7.png", "/assets/_husimcolor-december/node_modules/@react-navigation/elements/lib/module/assets/close-icon.808e1b1b9b53114ec2838071a7e6daa7@2x.png", "/assets/_husimcolor-december/node_modules/@react-navigation/elements/lib/module/assets/close-icon.808e1b1b9b53114ec2838071a7e6daa7@3x.png", "/assets/_husimcolor-december/node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons/Fonts/MaterialIcons.4e85bc9ebe07e0340c9c4fc2f6c38908.ttf", "/assets/_husimcolor-december/node_modules/expo-router/assets/arrow_down.017bc6ba3fc25503e5eb5e53826d48a8.png", "/assets/_husimcolor-december/node_modules/expo-router/assets/error.d1ea1496f9057eb392d5bbf3732a61b7.png", "/assets/_husimcolor-december/node_modules/expo-router/assets/file.19eeb73b9593a38f8e9f418337fc7d10.png", "/assets/_husimcolor-december/node_modules/expo-router/assets/forward.d8b800c443b8972542883e0b9de2bdc6.png", "/assets/_husimcolor-december/node_modules/expo-router/assets/pkg.ab19f4cbc543357183a20571f68380a3.png", "/assets/_husimcolor-december/node_modules/expo-router/assets/sitemap.412dd9275b6b48ad28f5e3d81bb1f626.png", "/assets/_husimcolor-december/node_modules/expo-router/assets/unmatched.20e71bdf79e3a97bf55fd9e164041578.png", "/assets/assets/images/qr_30000.73dfca2b91beeab2100dd05868b09b42.jpg", "/assets/assets/images/qr_60000.91806c27edef89c56088bd0439a7335b.jpg", "/assets/assets/videos/personal-deep-analysis-introduction-ko.8aa1960e3ae12f5ac270484e4d43b218.mp4", "/assets/assets/videos/relationship-how-to-use-ko.6ee239e0750b38b0d87730da3532713a.mp4", "/assets/assets/images/video-posters/personal-deep-analysis-introduction-ko.4e87afe890c329a37271a51d36fad634.jpg", "/assets/assets/images/video-posters/relationship-how-to-use-ko.9b59329f7b8647e3b55d75753a433ab6.jpg", "/review-bootstrap.js"]);
const nativeFetch=window.fetch.bind(window), sessionKey='husim-review-session', couponKey='husim-review-auto-grants';
const audit=window.__reviewAudit={calls:[],blocked:[],mode:'static-review-no-backend'};
const localGet=k=>{try{return sessionStorage.getItem(k)}catch{return null}}, localSet=(k,v)=>{try{sessionStorage.setItem(k,v)}catch{}}, clear=()=>{try{sessionStorage.removeItem(sessionKey);sessionStorage.removeItem(couponKey)}catch{}};
const user=()=>localGet(sessionKey)==='virtual';
const grants=()=>{try{return JSON.parse(localGet(couponKey)||'[]')}catch{return []}}, issue=code=>localSet(couponKey,JSON.stringify([...new Set([...grants(),code])])), offerState=o=>localGet('husim-review-state-'+o.productCode)|| (grants().includes(o.productCode)?'issued':'available');
const active=()=>Date.now()>=Date.parse('2026-11-30T15:00:00.000Z')&&Date.now()<Date.parse('2026-12-31T15:00:00.000Z');
const status=()=>({active:active(),serverNow:new Date().toISOString(),startsAt:'2026-11-30T15:00:00.000Z',endsAt:'2026-12-31T15:00:00.000Z',offers:OFFERS.map(o=>({...o,state:!active()?'expired':user()?offerState(o):'available'}))});
const result=(data,dates=[])=>({result:{data:{json:data,...(dates.length?{meta:{values:Object.fromEntries(dates.map(k=>[k,['Date']])),v:1}}:{})}}});
const error=(path,message,code='FORBIDDEN')=>({error:{json:{message,code:-32600,data:{code,httpStatus:403,path}}}});
function respond(name,input={}){
 audit.calls.push({procedure:name});
 if(name==='auth.me')return result(user()?{id:990026,openId:'qa-synthetic-december-990026',name:'브라우저 가상회원 (실제 인증 아님)',email:'december-qa@example.invalid',loginMethod:'static-review-virtual',role:'user',lastSignedIn:new Date().toISOString()}:null);
 if(name==='auth.logout'){clear();return result({success:true})}
 if(name==='auth.kakaoStatus')return result({enabled:false});
 if(name==='commerce.checkout.testMode')return result({localSimulatorEnabled:false,tossTestEnabled:false,tossLiveEnabled:false,tossCardReviewEnabled:false,paidAnalysisPublicEnabled:true});
 if(name==='commerce.coupons.decemberStatus')return result(status(),['serverNow','startsAt','endsAt']);
 if(name==='commerce.coupons.claimDecember'){
  if(!user())return error(name,'가상 로그인 필요 · 실제 OAuth 아님','UNAUTHORIZED');
  if(!active())return error(name,'COUPON_NOT_IN_VALID_PERIOD');
  OFFERS.forEach(o=>issue(o.productCode));return result(status(),['serverNow','startsAt','endsAt']);
 }
 if(name==='commerce.coupons.autoDecember'){
  if(!user())return error(name,'가상 로그인 필요 · 실제 OAuth 아님','UNAUTHORIZED');
  const offer=OFFERS.find(o=>o.productCode===input.productCode);
  if(!offer)return error(name,'COUPON_PRODUCT_NOT_ELIGIBLE');
  if(!active())return result({state:'inactive',quote:null});
  const state=offerState(offer);if(['used','reserved'].includes(state))return result({state,quote:null});
  issue(offer.productCode);
  return result({state:'applied',quote:{couponId:990000+OFFERS.indexOf(offer),code:offer.couponCode,discountType:offer.discountType,discountValue:offer.discountValue,discountAmountKrw:offer.listAmountKrw-offer.finalAmountKrw,finalAmountKrw:offer.finalAmountKrw}});
 }
 if(name==='commerce.coupons.preview'){
  const offer=OFFERS.find(o=>o.productCode===input.productCode&&o.couponCode===String(input.couponCode||'').trim().toUpperCase());
  if(!offer||!active()||!user()||!grants().includes(offer.productCode))return error(name,'COUPON_NOT_ELIGIBLE');
  return result({couponId:990000+OFFERS.indexOf(offer),code:offer.couponCode,discountType:offer.discountType,discountValue:offer.discountValue,discountAmountKrw:offer.listAmountKrw-offer.finalAmountKrw,finalAmountKrw:offer.finalAmountKrw});
 }
 if(name==='visitors.log'||name==='conversionFunnel.track')return result({success:true,localOnly:true});
 audit.blocked.push({channel:'trpc',procedure:name});
 return error(name,'정적 화면 검수: 미검증 API 차단 · DB/OAuth/Toss/메일 미연결 · 실제 주문/승인/이용권 없음');
}
function blocked(channel,url){audit.blocked.push({channel,url:String(url)});return new TypeError('정적 검수 환경: 외부·미검증 요청 차단')}
function urlOf(v){return new URL(v instanceof Request?v.url:String(v),location.href)}
window.fetch=async function(input,init={}){
 const u=urlOf(input), method=String(init.method||(input instanceof Request?input.method:'GET')).toUpperCase();
 if(u.origin!==location.origin)throw blocked('fetch',u.href);
 if(u.pathname.startsWith('/api/trpc/')){
  if(!['GET','POST'].includes(method))throw blocked('fetch-method',u.href);
  let raw={};try{raw=JSON.parse(method==='POST'?(init.body||(input instanceof Request?await input.clone().text():'{}')):(u.searchParams.get('input')||'{}'))}catch{}
  const names=decodeURIComponent(u.pathname.split('/api/trpc/')[1]).split(','), batch=u.searchParams.has('batch');
  const values=names.map((n,i)=>respond(n,((batch?raw[String(i)]:raw)||{}).json||{}));
  return new Response(JSON.stringify(batch?values:values[0]),{status:200,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
 }
 if(u.pathname==='/api/public-sample-report'&&['GET','HEAD'].includes(method)){
  const local=PDFS[u.searchParams.get('product')];if(local)return nativeFetch(local,{method,credentials:'same-origin'});
 }
 if(!['GET','HEAD'].includes(method)||u.pathname.startsWith('/api/')||!STATIC.has(decodeURIComponent(u.pathname)))throw blocked('fetch',u.href);
 return nativeFetch(input,init);
};
// The app uses fetch. XHR, beacon and streaming transports have no permitted backend here.
const xp=XMLHttpRequest.prototype;xp.open=function(method,url){throw blocked('xhr',url)};
try{navigator.sendBeacon=(url)=>{blocked('beacon',url);return false}}catch{}
window.WebSocket=class{constructor(url){throw blocked('WebSocket',url)}};
window.EventSource=class{constructor(url){throw blocked('EventSource',url)}};
if(navigator.serviceWorker){navigator.serviceWorker.register=async()=>{throw blocked('serviceWorker','register')}};
const allowedReturn=new Set(['/','/december-coupons','/couple-start','/review-reports.html',...OFFERS.flatMap(o=>['/commerce-checkout?product='+o.productCode,'/commerce-checkout?product='+o.productCode+'&testLifecycle=toss-test-lifecycle'])]);
function safeTarget(href){
 const u=new URL(href,location.href);
 if(u.origin!==location.origin||!['http:','https:'].includes(u.protocol))return null;
 if(u.pathname==='/api/public-sample-report')return PDFS[u.searchParams.get('product')]||null;
 if(u.pathname==='/api/auth/kakao/login')return '/review-login.html?returnTo='+encodeURIComponent(allowedReturn.has(u.searchParams.get('returnTo'))?u.searchParams.get('returnTo'):'/');
 if(u.pathname.startsWith('/api/'))return null;
 return u.href;
}
function notify(){const x=document.getElementById('review-message');if(x){x.textContent='외부 이동·미검증 API 차단. 실제 개인정보를 입력하지 마세요.';x.hidden=false}}
window.open=function(url){const safe=safeTarget(url);if(!safe){blocked('window.open',url);notify();return null}location.href=safe;return null};
document.addEventListener('click',e=>{const a=e.target.closest?.('a[href]');if(!a)return;const safe=safeTarget(a.href);if(!safe){e.preventDefault();e.stopImmediatePropagation();blocked('anchor',a.href);notify()}else if(safe!==a.href){a.href=safe}},true);
document.addEventListener('submit',e=>{e.preventDefault();e.stopImmediatePropagation();notify()},true);
HTMLFormElement.prototype.submit=function(){blocked('form',this.action);notify()};
HTMLFormElement.prototype.requestSubmit=HTMLFormElement.prototype.submit;
function rewriteDownloads(){document.querySelectorAll('a[href*="/api/public-sample-report"]').forEach(a=>{const safe=safeTarget(a.href);if(safe)a.href=safe})}
function mount(){
 const css=document.createElement('style');css.textContent=`#review-top{position:fixed;left:0;right:0;top:0;z-index:2147483647;background:#fff4d6;color:#49361b;border-bottom:1px solid #bd9756;font:11px/1.5 system-ui,sans-serif;padding:5px 9px;box-sizing:border-box}#review-top button,#review-top a{font:11px/1.5 system-ui,sans-serif;color:#30543a;background:#fff;padding:2px 5px;border:1px solid #a59779;border-radius:4px;margin:2px;text-decoration:none;display:inline-block}#review-top strong{font-size:11px}#review-toolbar{display:flex;flex-wrap:wrap}#review-top [hidden]{display:none!important}#review-message{color:#8b2500}#review-checkout{font-weight:700;color:#9b2617}body{box-sizing:border-box!important}html{scroll-padding-top:var(--review-height,110px)}`;document.head.appendChild(css);
 const el=document.createElement('aside');el.id='review-top';el.setAttribute('aria-label','정적 화면 검수 고지');
 el.innerHTML='<div><strong>화면 검수용</strong><button id="review-fold" aria-expanded="true">고지 접기</button></div><div id="review-details">화면 검수용·가상 로그인/쿠폰·DB/OAuth/Toss/메일 미연결·실제주문/승인없음<br>실제 개인정보 입력 금지 · 고정 가상 이메일만 사용</div><nav id="review-toolbar"><a href="/">홈</a><a href="/review-login.html">가상로그인</a><a href="/review-reports.html">검증PDF목록</a><button id="review-reset">검수초기화</button></nav><div id="review-checkout" hidden>토스 미연결 · 실제 결제 불가</div><div id="review-message" hidden></div>';
 document.body.prepend(el);
 if(window!==window.top){el.querySelector('#review-toolbar').hidden=true;el.querySelector('#review-details').hidden=true;el.querySelector('#review-fold').hidden=true}
 function resize(){const h=Math.ceil(el.getBoundingClientRect().height);document.documentElement.style.setProperty('--review-height',h+'px');document.body.style.paddingTop=h+'px';document.body.style.height='100dvh';const root=document.getElementById('root');if(root){root.style.setProperty('height',`calc(100dvh - ${h}px)`,'important');root.style.setProperty('min-height','0','important');} }
 el.querySelector('#review-fold').onclick=()=>{const d=el.querySelector('#review-details');d.hidden=!d.hidden;el.querySelector('#review-fold').textContent=d.hidden?'고지 펼치기':'고지 접기';el.querySelector('#review-fold').setAttribute('aria-expanded',String(!d.hidden));resize()};
 el.querySelector('#review-reset').onclick=()=>{clear();location.href='/'};
 const login=document.getElementById('review-login-confirm');if(login)login.onclick=()=>{localSet(sessionKey,'virtual');const r=new URLSearchParams(location.search).get('returnTo');location.href=allowedReturn.has(r)?r:'/'};
 new ResizeObserver(resize).observe(el);window.addEventListener('resize',resize);resize();
 function update(){const checkout=location.pathname.includes('commerce-checkout');el.querySelector('#review-checkout').hidden=!checkout;rewriteDownloads();}
 new MutationObserver(update).observe(document.getElementById('root')||document.body,{childList:true,subtree:true});
 for(const kind of ['pushState','replaceState']){const old=history[kind].bind(history);history[kind]=function(...a){const v=old(...a);update();return v}}
 window.addEventListener('popstate',update);update();
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
})();
