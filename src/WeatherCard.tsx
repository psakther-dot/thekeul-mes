import React,{useEffect,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import {addDays} from './dispatchTypes';
import {blocks,daySum,feels,sky,tips,type Wx} from './weather';
import './weatherCard.css';

// 운영 대시보드 "공장 날씨"(2027-01-02 사용자 선택 시안 A, docs/mockup/dashboard-weather.html): 장비·현장·사람 관리용. 배차·하차와는 아직 연결하지 않음(사용자: 시기상조). 평소에는 한 줄만, [자세히]로 펼침(사용자: 대시보드를 다 차지함)
// 자료: 서버 함수 mes-weather(기상청 단기예보, 20분마다 새로 받음). 계산은 weather.ts
const WHY:Record<string,string>={NO_KEY:'기상청 인증키를 아직 넣지 않았습니다. 관리자가 키를 넣으면 날씨가 나옵니다.',BAD_KEY:'기상청 인증키가 맞지 않거나 아직 승인 전입니다. 새로 신청한 키는 쓸 수 있을 때까지 시간이 걸릴 수 있습니다.',LIMIT:'오늘 받을 수 있는 횟수를 다 썼습니다. 내일 다시 나옵니다.',NO_PLACE:'공장 위치가 아직 정해지지 않았습니다.',KMA_DOWN:'기상청에서 날씨를 받지 못했습니다. 잠시 뒤 다시 시도합니다.'};
const p2=(n:number)=>String(n).padStart(2,'0'),deg=(n:number|null|undefined)=>n==null?'':`${Math.round(n)}°`,WD='일월화수목금토';
const key=(t:Date)=>`${t.getFullYear()}${p2(t.getMonth()+1)}${p2(t.getDate())}`;
// 눈만 올 때 기상청 강수량(mm)은 눈을 녹인 물 양이라 빼고 눈(cm)만 보인다. "1mm 미만" 같은 값은 절반으로 더해 "약"을 붙인다
const wet=(x:{rain:number;snow:number;pty:number},about='')=>[x.rain>0&&!(x.snow>0&&(x.pty===3||x.pty===7))&&`${x.rain<1?'1mm 미만':about+x.rain+'mm'}`,x.snow>0&&`눈 ${x.snow<1?'1cm 미만':about+x.snow+'cm'}`].filter(Boolean).join(' · ');

export default function WeatherCard({db}:{db:SupabaseClient}){
 const[w,setW]=useState<Wx|null>(null);const[err,setErr]=useState('');const[gone,setGone]=useState(false);const[open,setOpen]=useState(false);
 useEffect(()=>{let live=true;
  const load=async()=>{const {data,error}=await db.functions.invoke('mes-weather',{body:{}});if(!live)return;
   // 서버 함수를 아직 올리지 않은 곳(404)에서는 칸을 숨긴다
   if(error){setGone((error as {context?:{status?:number}}).context?.status===404);setErr('날씨를 불러오지 못했습니다. 잠시 뒤 다시 시도합니다.');return;}
   const d=data as (Wx&{error?:string})|null;if(!d||d.error||!Array.isArray(d.hours)||!d.days){setErr(WHY[d?.error||'']||'날씨를 불러오지 못했습니다. 잠시 뒤 다시 시도합니다.');return;}setErr('');setGone(false);setW(d);};
  void load();const t=setInterval(()=>void load(),20*60e3);return()=>{live=false;clearInterval(t);};},[db]);
 if(gone&&!w)return null;
 if(!w)return <div className="ib-card wx"><div className="wx-line"><h3>공장 날씨</h3><small>{err||'날씨를 불러오는 중…'}</small></div></div>;
 const t=new Date(),today=key(t),iso=`${t.getFullYear()}-${p2(t.getMonth()+1)}-${p2(t.getDate())}`,at=new Date(w.at);
 const bl=blocks(w.hours,today+p2(t.getHours())),days=['오늘','내일','모레'].map((name,i)=>{const d=addDays(iso,i);return {name,date:`${Number(d.slice(5,7))}/${Number(d.slice(8))} (${WD[new Date(d+'T00:00:00').getDay()]})`,s:daySum(w,d.replace(/-/g,''))};}).filter(x=>w.hours.some(h=>h.d===x.s.d));
 const n=w.now,temp=n?.t??bl[0]?.t??null,fl=n?feels(n.t,n.reh,n.wind,t.getMonth()+1):bl[0]?.feel??null,[icon,label]=sky(n?.pty||bl[0]?.pty||0,bl[0]?.sky??null,t.getHours()),list=tips(days);
 return <div className="ib-card wx"><div className="wx-line"><h3>{w.place} 날씨</h3><span className="wx-l-now"><i>{icon}</i><b>{deg(temp)}</b> <small>체감 {deg(fl)}</small></span>
   {days.map(({name,s})=>{const [ic,nm]=sky(s.pty,s.sky);return <span key={name} className={'wx-l-d'+(s.pty?' is-wet':'')} title={s.pty&&s.from!=null?`${s.from}시~${s.to}시 사이 ${nm}`:nm}><small>{name}</small><i>{ic}</i><b>{deg(s.min)}/{deg(s.max)}</b>{s.pty?<em>{s.from}시~ {wet(s,'약 ')||nm}</em>:null}</span>;})}
   <span className="wx-l-tips">{list.map(x=><span key={x.short} className={x.level===2?'is-2':''} title={x.text}>{x.short}</span>)}</span>
   <button type="button" className="wx-more" aria-expanded={open} onClick={()=>setOpen(!open)}>{open?'접기 ▴':'자세히 ▾'}</button></div>
  {open&&<><span className="wx-src">기상청 · {at.getMonth()+1}/{at.getDate()} {p2(at.getHours())}:{p2(at.getMinutes())} 받음{w.old||err?' · 새 날씨를 못 받아 아까 것을 보여 줌':''}</span>
  <div className="wx-top">
   <div className="wx-now"><i>{icon}</i><div><strong>{deg(temp)}</strong><b>{label}</b><small>체감 {deg(fl)}</small></div>
    <dl><dt>습도</dt><dd>{n?.reh!=null?n.reh+'%':''}</dd><dt>바람</dt><dd>{n?.wind!=null?n.wind+'m/s':''}</dd><dt>1시간 강수</dt><dd>{n?.rain!=null?n.rain+'mm':''}</dd></dl></div>
   <div className="wx-hours" role="list" aria-label="앞으로 24시간">{bl.map((b,i)=>{const [ic,nm]=sky(b.pty,b.sky,b.h);return <div key={b.d+b.h} role="listitem" className={'wx-h'+(b.pty?' is-wet':'')} title={[nm,b.pop!=null&&`비·눈 올 확률 ${b.pop}%`,wet(b),b.wind!=null&&`바람 ${b.wind}m/s`].filter(Boolean).join(' · ')}><small>{i===0||b.d!==bl[i-1].d?<u>{b.d===today?'오늘':'내일'}</u>:null}{b.h}시</small><i>{ic}</i><b>{deg(b.t)}</b><em>{b.pop??0}%</em><span>{wet(b)}</span></div>;})}</div>
  </div>
  <div className="wx-bottom">
   <div className="wx-days">{days.map(({name,date,s})=>{const [ic,nm]=sky(s.pty,s.sky);return <div key={name} className={'wx-d'+(s.pty?' is-wet':'')}><i>{ic}</i><span><b>{name}</b> <small>{date}</small><br/><small>{s.pty&&s.from!=null?`${s.from}시~${s.to}시 사이 ${nm}`:nm}</small></span><span className="wx-d-r"><b><em className="lo">{deg(s.min)}</em> / <em className="hi">{deg(s.max)}</em></b><small>{wet(s,'약 ')||`확률 ${s.pop??0}%`} · 바람 {s.wind??'-'}m/s</small></span></div>;})}</div>
   <div className="wx-tips"><h4>챙길 것</h4>{list.length?<ul>{list.map(x=><li key={x.who+x.text} className={x.level===2?'is-2':''}><b>{x.who}</b><span>{x.text}</span></li>)}</ul>:<p>모레까지 특별히 챙길 날씨가 없습니다.</p>}</div>
  </div></>}</div>;
}
