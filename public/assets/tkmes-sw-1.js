// TK MES 서비스 워커. 아무것도 저장(캐시)하지 않는다: 주문·단가·로그인 정보와 화면 파일 모두 서버에서 바로 받는다.
// 하는 일은 하나: 인터넷이 끊긴 채 앱을 열었을 때 안내 화면을 보여 준다. 고칠 때는 파일 이름 번호를 올린다(src/pwa.ts 참고).
const OFFLINE = '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>TK MES</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#f3f5f8;color:#1d2433;font:16px/1.6 system-ui,sans-serif;text-align:center"><div style="padding:24px"><div style="font:900 44px Arial;color:#c81e1e">TK</div><h1 style="font-size:20px">인터넷이 끊겼습니다</h1><p>와이파이나 데이터를 확인한 뒤 다시 열어 주세요.</p><button onclick="location.reload()" style="border:0;border-radius:99px;background:#1d4ed8;color:#fff;font:700 16px system-ui;padding:12px 26px">다시 열기</button></div><script>addEventListener("online",()=>location.reload())</script></body></html>';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => new Response(OFFLINE, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })));
});
