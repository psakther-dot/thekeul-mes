// 출고요청 자료 모양과 "나가는 날" 계산(출고관리·운영 대시보드 같이 씀)
export type DispatchRequest={id:string;created_at:string;created_by:string;method:'vehicle'|'parcel';parcel_type:string|null;address:string;unload_at:string|null;unload_type?:string|null;sender_info:string|null;recipient_info:string|null;status:string;
 cancelled_at?:string|null;cancelled_by?:string|null;confirmed_at?:string|null;confirmed_by?:string|null;dispatched_at?:string|null;dispatched_by?:string|null;rejected_at?:string|null;rejected_by?:string|null;rejection_reason?:string|null;
 // 2026-12-23 추가(20261223180000_dispatch_more). 운영 DB에 아직 없을 수 있어 모두 없어도 되는 칸
 car_no?:string;driver_name?:string;driver_phone?:string;car_type?:string;carrier?:string;tracking_no?:string;box_qty?:number|null;freight_cost?:number|null;freight_payer?:string;load_before?:{line_id:string;qty:number}[]|null;edited_at?:string|null;edit_unseen?:boolean;
 dispatch_request_items:{line_id:string;qty:number}[]};

const p2=(n:number)=>String(n).padStart(2,'0');
export const ymdOf=(t:Date)=>`${t.getFullYear()}-${p2(t.getMonth()+1)}-${p2(t.getDate())}`;
export const ymdIso=(iso?:string|null)=>{if(!iso)return '';const t=new Date(iso);return Number.isFinite(t.getTime())?ymdOf(t):'';};
export const addDays=(ymd:string,n:number)=>{const[y,m,d]=ymd.split('-').map(Number);return ymdOf(new Date(y,m-1,d+n));};
export const isOpenDispatch=(d:{status:string})=>d.status==='requested'||d.status==='confirmed';

type DayInput=Pick<DispatchRequest,'status'|'method'|'created_at'|'unload_at'|'unload_type'|'dispatched_at'>;
// 하차일이 지났는데 아직 출고완료가 안 됨 → 지난 날수(아니면 0)
export function lateDays(d:DayInput,today=ymdOf(new Date())){
 if(!isOpenDispatch(d)||d.method!=='vehicle')return 0;const u=ymdIso(d.unload_at);if(!u||u>=today)return 0;
 const[a,b]=[u,today].map(s=>{const[y,m,x]=s.split('-').map(Number);return Date.UTC(y,m-1,x);});return Math.round((b-a)/86400000);
}
// 나가는 날(2026-12-23 시안 4번): 당착=하차하는 날, 야상=하차 전날, 택배·화물=요청한 날. 이미 나간 것은 실제 출고완료한 날.
// 아직 안 나갔는데 그 날이 지났으면(하차일은 안 지남) 오늘 나가야 하는 것으로 본다.
export function goDay(d:DayInput,today=ymdOf(new Date())){
 if(d.status==='dispatched'&&d.dispatched_at)return ymdIso(d.dispatched_at);
 const u=ymdIso(d.unload_at);
 const day=d.method==='vehicle'&&u?(d.unload_type==='야상'?addDays(u,-1):u):ymdIso(d.created_at);
 return isOpenDispatch(d)&&!lateDays(d,today)&&day<today?today:day;
}
