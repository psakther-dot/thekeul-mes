// 터치 기기(태블릿) 오동작 방지. PC(마우스)에서는 아무것도 하지 않는다.
// - 길게 누르기 메뉴(복사·공유·이미지 저장 등) 막기: 입력칸은 허용
// - 그림·링크를 끌어서 다른 곳에 놓는 동작, 글자 선택 시작 막기
// (두 손가락 확대는 글씨가 작을 때 필요할 수 있어 막지 않는다. 두 번 탭 확대는 style.css에서 막음)
const isTouchDevice=()=>window.matchMedia('(hover:none) and (pointer:coarse)').matches;
const editable=(target:EventTarget|null)=>target instanceof Element&&!!target.closest('input,textarea,select,[contenteditable=true]');

export function installTouchGuard(){
 if(typeof window==='undefined')return;
 document.addEventListener('contextmenu',e=>{if(isTouchDevice()&&!editable(e.target))e.preventDefault();});
 document.addEventListener('dragstart',e=>{if(isTouchDevice()&&!editable(e.target))e.preventDefault();});
 document.addEventListener('selectstart',e=>{if(isTouchDevice()&&!editable(e.target))e.preventDefault();});
}
