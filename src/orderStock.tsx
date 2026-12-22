import React,{useEffect,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';

// 발주서 조회 팝업 "재고" 칸(2026-12-21 사용자 선택 시안 B, docs/mockup/lookup-stock.html)
// 품목관리에서 재고 사용을 켠 품목만 나온다. 현재고 수량·단위(재고 0이면 빨간색), 이 발주서가 잡아 둔 재고가 있으면 밑에 "N 사용".
// DB: supabase/migrations/20261221120000_order_stock_view.sql (get_mes_order_stock)
export type OrderStockRow={line_no:number;item_id:string;unit:string;on_hand:number;reserved:number;this_qty:number;safety_qty:number};

export function useOrderStock(db:SupabaseClient|null|undefined,orderId:string|null|undefined,refreshKey?:unknown){
 const[rows,setRows]=useState<Record<number,OrderStockRow>>({});
 useEffect(()=>{setRows({});if(!db||!orderId)return;let live=true;
  void db.rpc('get_mes_order_stock',{p_order_id:orderId}).then(({data,error})=>{if(!live||error)return;
   setRows(Object.fromEntries(((data as OrderStockRow[])||[]).map(r=>[Number(r.line_no),{...r,on_hand:Number(r.on_hand),reserved:Number(r.reserved),this_qty:Number(r.this_qty),safety_qty:Number(r.safety_qty)}])));});
  return()=>{live=false;};},[db,orderId,refreshKey]);
 return rows;
}

const fmt=(n:number)=>Number(n||0).toLocaleString('ko-KR',{maximumFractionDigits:3});

// 2026-12-22 사용자 선택 시안 A(docs/mockup/stock-shortage.html): 같은 재고 품목이 발주서 여러 줄에 있으면 번호가 빠른 줄부터 재고를 나눠 쓴다.
// 쓸 수 있는 재고 = 현재고 − 잡아 둔 양 전체(다른 발주서 + 이 발주서). 이 줄이 이미 잡아 둔 줄(this_qty>0)은 그만큼 채워진 것으로 본다(나머지는 생산).
// qtys: 줄 번호 → 발주 수량(재고 단위와 같은 단위, 같은 품목 = 단위까지 같음)
export type StockShare={have:number;need:number};
export function shareStock(rows:Record<number,OrderStockRow>,qtys:Record<number,number>):Record<number,StockShare>{
 const out:Record<number,StockShare>={};const pool=new Map<string,number>();
 for(const n of Object.keys(rows).map(Number).sort((a,b)=>a-b)){const r=rows[n];
  if(r.this_qty>0){out[n]={have:r.this_qty,need:r.this_qty};continue;}
  if(!pool.has(r.item_id))pool.set(r.item_id,Math.max(0,r.on_hand-r.reserved));
  const need=Math.max(0,Number(qtys[n])||0),left=pool.get(r.item_id)!,have=Math.min(left,need);
  pool.set(r.item_id,left-have);out[n]={have,need};}
 return out;
}
// 인쇄용 글자(재고있음 / 일부 부족 / 재고부족)
export const shareLabel=(s?:StockShare)=>!s?'':s.have>=s.need?'재고있음':s.have>0?'일부 부족':'재고부족';

// 2026-12-21 사용자 요청("가능은 왜 있냐, 재고에 수량이랑 단위만"): 현재고 수량·단위만 크게. 재고 0이면 빨간색.
// 이 발주서가 작업지시 때 재고를 잡아 두었으면 밑에 작게 "N 사용". 자세한 내용(예약·쓸 수 있는 양)은 마우스를 올리면.
export function StockCell({row,share}:{row?:OrderStockRow;qty?:number;share?:StockShare}){
 if(!row)return <span className="mes-stock-cell is-none">—</span>;
 const u=row.unit,avail=Math.max(0,row.on_hand-row.reserved);
 const tip=`현재고 ${fmt(row.on_hand)} ${u}`+(row.reserved>0?` · 발주서들이 잡아 둔 양 ${fmt(row.reserved)} · 쓸 수 있는 양 ${fmt(avail)}`:'')+(row.safety_qty>0?` · 안전재고 ${fmt(row.safety_qty)}`:'');
 // 2026-12-21 사용자 선택 시안 C(docs/mockup/stock-label.html): 재고 있으면 초록 "재고있음" + 밑에 작게 현재고(· N 사용). 재고 0은 "눈만 아프다"고 해서 빈칸.
 // 2026-12-22 시안 A: 나눠 쓴 결과로 모자라면 주황 "일부 부족"(N 중 M만 있음) / 빨강 "재고부족"(N 모자람). 재고 사용 품목인데 0이어도 "재고부족"
 if(share&&share.have<share.need)return <span className="mes-stock-cell" title={tip}>{share.have>0?<b className="mes-stock-tag is-lack">일부 부족</b>:<b className="mes-stock-tag is-short">재고부족</b>}<small>{share.have>0?`${fmt(share.need)} 중 ${fmt(share.have)}만 있음`:`${fmt(share.need)} ${u} 모자람`}</small></span>;
 if(!share&&row.on_hand<=0&&row.this_qty<=0)return <span className="mes-stock-cell is-empty" title={tip}/>;
 return <span className="mes-stock-cell" title={tip}><b className="mes-stock-tag">재고있음</b><small>{fmt(row.on_hand)} {u}{row.this_qty>0?` · ${fmt(row.this_qty)} 사용`:''}</small></span>;
}
