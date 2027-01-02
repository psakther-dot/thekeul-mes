// 앱 안 [QR 찍기](2027-01-03 시안 order-qr.html 4B). 카메라 그림은 이 폰 안에서만 읽고 어디로도 보내지 않는다.
import React,{useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {useBackLayer} from './backNav';
import {isIos} from './pwa';
import {openTarget} from './push';
import {onQrScan,qrRead} from './qr';

export default function QrScan(){
 const[open,setOpen]=useState(false);useEffect(()=>onQrScan(()=>setOpen(true)),[]);
 return open?createPortal(<Scanner onClose={()=>setOpen(false)}/>,document.body):null;
}
function Scanner({onClose}:{onClose:()=>void}){
 const video=useRef<HTMLVideoElement>(null),close=useRef(onClose);close.current=onClose;
 const[err,setErr]=useState(''),[hint,setHint]=useState(''),[on,setOn]=useState(false);
 useBackLayer(true,onClose);
 useEffect(()=>{const k=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.stopImmediatePropagation();close.current();}};window.addEventListener('keydown',k,true);return()=>window.removeEventListener('keydown',k,true);},[]);
 useEffect(()=>{
  let live=true,timer=0,stream:MediaStream|null=null;
  void (async()=>{
   if(!window.isSecureContext||!navigator.mediaDevices?.getUserMedia){setErr('이 주소나 브라우저에서는 카메라를 쓸 수 없습니다. 폰의 기본 카메라로 찍어 주세요.');return;}
   try{
    const load=import('jsqr');load.catch(()=>{});
    const s=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:'environment',width:{ideal:1280},height:{ideal:720}}});
    if(!live){s.getTracks().forEach(t=>t.stop());return;}
    stream=s;const v=video.current!;v.srcObject=s;await v.play();const read=(await load).default;if(!live)return;setOn(true);
    const cv=document.createElement('canvas'),cx=cv.getContext('2d',{willReadFrequently:true})!;
    const tick=()=>{
     if(!live)return;
     const w=v.videoWidth,h=v.videoHeight;
     if(w&&h&&v.readyState>=2){
      // 화면 가운데 네모만 읽는다
      const side=Math.min(w,h),n=Math.min(720,side);cv.width=cv.height=n;cx.drawImage(v,(w-side)/2,(h-side)/2,side,side,0,0,n,n);
      const got=read(cx.getImageData(0,0,n,n).data,n,n,{inversionAttempts:'dontInvert'});
      if(got?.data){const t=qrRead(got.data);if(t){navigator.vibrate?.(60);close.current();openTarget(t);return;}setHint('TK MES의 작업지시서·발주서 QR이 아닙니다.');}
     }
     timer=window.setTimeout(tick,150);
    };
    tick();
   }catch(e){
    const name=(e as Error)?.name;if(!live)return;
    setErr(name==='NotAllowedError'?(isIos?'카메라가 막혀 있습니다. 아이폰 설정 → 앱 → Safari → 카메라에서 허용한 뒤 다시 눌러 주세요.':'카메라가 막혀 있습니다. 폰 설정 → 앱 → TK MES(또는 쓰는 브라우저) → 권한 → 카메라를 허용한 뒤 다시 눌러 주세요.')
     :name==='NotFoundError'||name==='OverconstrainedError'?'카메라를 찾지 못했습니다.':name==='NotReadableError'?'다른 앱이 카메라를 쓰고 있습니다. 그 앱을 닫고 다시 눌러 주세요.':'카메라를 켜지 못했습니다. 닫았다가 다시 눌러 주세요.');
   }
  })();
  return()=>{live=false;clearTimeout(timer);stream?.getTracks().forEach(t=>t.stop());};
 },[]);
 return <div className="qs" role="dialog" aria-modal="true" aria-label="QR 찍기">
  {!err&&<video ref={video} muted playsInline autoPlay/>}
  {err?<p className="qs-err" role="alert">{err}</p>:<><div className="qs-fr"/><p role="status">{hint||(on?'종이의 QR을 네모 안에 맞추세요':'카메라를 켜는 중…')}</p></>}
  <button type="button" onClick={onClose}>닫기</button>
 </div>;
}
