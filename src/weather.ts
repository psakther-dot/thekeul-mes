// 공장 날씨 계산(2027-01-02, docs/mockup/dashboard-weather.html A). 화면은 WeatherCard.tsx, 자료는 supabase/functions/mes-weather(기상청 단기예보)
export type WxHour={d:string;h:number;t:number|null;pop:number|null;pty:number;sky:number|null;rain:number|null;snow:number|null;reh:number|null;wind:number|null};
export type Wx={place:string;at:string;old?:boolean;now:{d:string;h:number;t:number|null;reh:number|null;wind:number|null;pty:number;rain:number|null}|null;hours:WxHour[];days:Record<string,{min:number|null;max:number|null}>};
export type WxTip={level:1|2;who:'장비'|'현장'|'사람';short:string;text:string};
const max=(l:(number|null)[])=>{const a=l.filter((x):x is number=>x!=null);return a.length?Math.max(...a):null;},min=(l:(number|null)[])=>{const a=l.filter((x):x is number=>x!=null);return a.length?Math.min(...a):null;};
export const sum=(l:(number|null)[])=>Math.round(l.reduce<number>((t,x)=>t+(x||0),0)*10)/10;
// 강수형태: 1 비, 2 비/눈, 3 눈, 4 소나기, 5 빗방울, 6 빗방울·눈날림, 7 눈날림
export const isSnow=(p:number)=>[2,3,6,7].includes(p);
export const sky=(pty:number,s:number|null,h=12):[string,string]=>pty===3||pty===7?['🌨️','눈']:pty===2||pty===6?['🌨️','비·눈']:pty===4?['🌦️','소나기']:pty?['🌧️','비']:s===4?['☁️','흐림']:s===3?['⛅','구름 많음']:s===1?[h>=6&&h<19?'☀️':'🌙','맑음']:['🌡️',''];
// 체감온도(기상청 계산식): 여름(5~9월)은 습도, 겨울(10~4월)은 바람. 겨울식은 10도 이하·바람 1.3m/s 이상일 때만
export function feels(t:number|null,reh:number|null,wind:number|null,month:number){
 if(t==null)return null;
 if(month>=5&&month<=9){if(reh==null)return t;const w=t*Math.atan(.151977*Math.sqrt(reh+8.313659))+Math.atan(t+reh)-Math.atan(reh-1.67633)+.00391838*Math.pow(reh,1.5)*Math.atan(.023101*reh)-4.686035;
  return Math.round((-.2442+.55399*w+.45535*t-.0022*w*w+.00278*w*t+3)*10)/10;}
 if(wind==null||t>10||wind<1.3)return t;const v=Math.pow(wind*3.6,.16);return Math.round((13.12+.6215*t-11.37*v+.3965*v*t)*10)/10;
}
export const hourFeels=(h:Pick<WxHour,'d'|'t'|'reh'|'wind'>)=>feels(h.t,h.reh,h.wind,Number(h.d.slice(4,6)));
// 지금부터 24시간을 2시간씩 묶음(비·눈은 더하고, 확률·바람은 큰 쪽)
export function blocks(hours:WxHour[],nowKey:string,n=12){
 const l=hours.filter(h=>h.d+String(h.h).padStart(2,'0')>=nowKey).slice(0,n*2);
 return Array.from({length:Math.ceil(l.length/2)},(_,i)=>l.slice(i*2,i*2+2)).map(g=>{const wet=g.find(x=>x.pty)||g[0];return {d:g[0].d,h:g[0].h,t:g[0].t,feel:hourFeels(g[0]),pop:max(g.map(x=>x.pop)),pty:wet.pty,sky:wet.sky,rain:sum(g.map(x=>x.rain)),snow:sum(g.map(x=>x.snow)),wind:max(g.map(x=>x.wind))};});
}
export function daySum(w:Wx,d:string){
 const l=w.hours.filter(h=>h.d===d),x=w.days[d],wet=l.filter(h=>h.pty),day=l.filter(h=>h.h>=8&&h.h<=18),mid=(day.length?day:l);
 return {d,min:min([x?.min??null,...l.map(h=>h.t)]),max:max([x?.max??null,...l.map(h=>h.t)]),pop:max(l.map(h=>h.pop)),rain:sum(l.map(h=>h.rain)),snow:sum(l.map(h=>h.snow)),wind:max(l.map(h=>h.wind)),
  pty:wet.some(h=>isSnow(h.pty))?(wet.every(h=>h.pty===3||h.pty===7)?3:2):wet.length?1:0,sky:max(mid.map(h=>h.sky)),from:wet.length?wet[0].h:null,to:wet.length?wet[wet.length-1].h+1:null,
  feelMin:min(l.map(hourFeels)),feelMax:max(l.map(hourFeels)),peak:max(l.map(h=>h.rain))};
}
// 챙길 것: 기준은 화면 설명용이며 기상특보가 아니다. 폭염 33도는 "2시간마다 20분 휴식" 의무 기준(2025-07-17 시행)
export function tips(days:{name:string;s:ReturnType<typeof daySum>}[]):WxTip[]{
 const out:WxTip[]=[],add=(level:1|2,who:WxTip['who'],short:string,text:string)=>{out.push({level,who,short,text});};
 const pick=(f:(s:ReturnType<typeof daySum>)=>boolean)=>days.filter(x=>f(x.s)).map(x=>x.name).join('·');
 const wet=pick(s=>s.pty>0),heavy=pick(s=>s.rain>=30||(s.peak??0)>=15),snow=pick(s=>s.snow>=1||s.pty===3),ice=pick(s=>s.pty>0&&(s.min??9)<=0),cold=pick(s=>(s.min??9)<=-5),bitter=pick(s=>(s.min??9)<=-12);
 const wind=pick(s=>(s.wind??0)>=9),gale=pick(s=>(s.wind??0)>=14),hot=pick(s=>(s.feelMax??0)>=31),hot33=pick(s=>(s.feelMax??0)>=33),chill=pick(s=>(s.feelMin??9)<=-10);
 if(cold)add(bitter?2:1,'장비','동파',`${cold} 영하권 — 배관·콤프레샤 물 빼기, 기계는 예열하고 시작`);
 if(hot33)add(1,'장비','기계 과열',`${hot33} 더위 — 기계·전기함 과열 확인`);
 if(wet)add(heavy?2:1,'현장','자재 덮기',`${wet} 비·눈 — 밖에 둔 자재 덮거나 안으로`+(heavy?', 배수로 확인':''));
 if(wind)add(gale?2:1,'현장','강풍',`${wind} 바람 강함 — 덮개·야적 자재 묶고, 높은 곳·크레인 작업 주의`);
 if(snow)add(2,'현장','제설',`${snow} 눈 — 제설 도구·염화칼슘 준비`);
 if(ice)add(2,'사람','미끄럼',`${ice} 길 얼 수 있음 — 출퇴근·지게차 미끄럼 주의`);
 if(chill)add(1,'사람','한파',`${chill} 체감 영하 10도 아래 — 방한복, 따뜻한 쉴 곳`);
 if(hot33)add(2,'사람','폭염 휴식',`${hot33} 체감 33도 이상 — 2시간마다 20분 이상 쉬기, 물 준비`);else if(hot)add(1,'사람','더위',`${hot} 체감 31도 이상 — 물·그늘·선풍기 준비`);
 const order=['장비','현장','사람'];return out.sort((a,b)=>order.indexOf(a.who)-order.indexOf(b.who)||b.level-a.level);
}
