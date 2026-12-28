// 출고요청 자료 모양과 "나가는 날" 계산(출고관리·운영 대시보드 같이 씀)
// 출고방식. 직납·분체사업부 입고는 2026-12-29 사용자 요청(20261229180000_dispatch_methods): 배차처럼 주소·날짜·차량이 있고 도착 구분은 없음, 시간은 안 정해도 됨(00:00)
export type DispatchMethod='vehicle'|'deliver'|'powder'|'parcel';
export const CARRY_METHODS:[DispatchMethod,string][]=[['vehicle','배차출고'],['deliver','직납'],['powder','분체사업부 입고']];
export const PARCEL_TYPES=['현불택배','착불택배','현불화물','착불화물'];
export const POWDER_PLACE='분체사업부';
export const isCarry=(m:string)=>CARRY_METHODS.some(x=>x[0]===m);
export const methodName=(d:{method:string;parcel_type?:string|null})=>CARRY_METHODS.find(x=>x[0]===d.method)?.[1]||d.parcel_type||'택배·화물';
export const methodClass=(d:{method:string;parcel_type?:string|null})=>isCarry(d.method)?'is-'+d.method:/화물/.test(d.parcel_type||'')?'is-freight':'is-parcel';
// 날짜 칸 이름: 하차 / 납품 / 입고
export const dayWord=(m:string)=>m==='deliver'?'납품':m==='powder'?'입고':'하차';
export const hasTime=(d:{method:string;unload_at?:string|null})=>{if(!d.unload_at)return false;const t=new Date(d.unload_at);return d.method==='vehicle'||t.getHours()>0||t.getMinutes()>0;};
export type DispatchRequest={id:string;created_at:string;created_by:string;method:DispatchMethod;parcel_type:string|null;address:string;unload_at:string|null;unload_type?:string|null;sender_info:string|null;recipient_info:string|null;status:string;
 cancelled_at?:string|null;cancelled_by?:string|null;confirmed_at?:string|null;confirmed_by?:string|null;dispatched_at?:string|null;dispatched_by?:string|null;rejected_at?:string|null;rejected_by?:string|null;rejection_reason?:string|null;
 // 2026-12-23 추가(20261223180000_dispatch_more). 운영 DB에 아직 없을 수 있어 모두 없어도 되는 칸
 car_no?:string;driver_name?:string;driver_phone?:string;car_type?:string;carrier?:string;tracking_no?:string;box_qty?:number|null;freight_cost?:number|null;freight_payer?:string;load_before?:{line_id:string;qty:number}[]|null;edited_at?:string|null;edit_unseen?:boolean;direct?:boolean;direct_info_at?:string|null;
 dispatch_request_items:{line_id:string;qty:number}[]};

// 출고요청 없이 바로 출고완료해서 출고방식·주소를 아직 안 넣은 기록 → "확인 필요"(2026-12-29)
export const needsInfo=(d:Pick<DispatchRequest,'direct'|'direct_info_at'>)=>!!d.direct&&!d.direct_info_at;

const p2=(n:number)=>String(n).padStart(2,'0');
export const ymdOf=(t:Date)=>`${t.getFullYear()}-${p2(t.getMonth()+1)}-${p2(t.getDate())}`;
export const ymdIso=(iso?:string|null)=>{if(!iso)return '';const t=new Date(iso);return Number.isFinite(t.getTime())?ymdOf(t):'';};
export const addDays=(ymd:string,n:number)=>{const[y,m,d]=ymd.split('-').map(Number);return ymdOf(new Date(y,m-1,d+n));};
export const isOpenDispatch=(d:{status:string})=>d.status==='requested'||d.status==='confirmed';

type DayInput=Pick<DispatchRequest,'status'|'method'|'created_at'|'unload_at'|'unload_type'|'dispatched_at'>;
// 하차일이 지났는데 아직 출고완료가 안 됨 → 지난 날수(아니면 0)
export function lateDays(d:DayInput,today=ymdOf(new Date())){
 if(!isOpenDispatch(d)||!isCarry(d.method))return 0;const u=ymdIso(d.unload_at);if(!u||u>=today)return 0;
 const[a,b]=[u,today].map(s=>{const[y,m,x]=s.split('-').map(Number);return Date.UTC(y,m-1,x);});return Math.round((b-a)/86400000);
}
// 나가는 날(2026-12-23 시안 4번): 당착=하차하는 날, 야상=하차 전날, 직납·분체사업부 입고=그 날, 택배·화물=요청한 날. 이미 나간 것은 실제 출고완료한 날.
// 아직 안 나갔는데 그 날이 지났으면(하차일은 안 지남) 오늘 나가야 하는 것으로 본다.
export function goDay(d:DayInput,today=ymdOf(new Date())){
 if(d.status==='dispatched'&&d.dispatched_at)return ymdIso(d.dispatched_at);
 const u=ymdIso(d.unload_at);
 const day=isCarry(d.method)&&u?(d.unload_type==='야상'?addDays(u,-1):u):ymdIso(d.created_at);
 return isOpenDispatch(d)&&!lateDays(d,today)&&day<today?today:day;
}
