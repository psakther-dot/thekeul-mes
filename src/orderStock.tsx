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

// 2026-12-21 사용자 요청("가능은 왜 있냐, 재고에 수량이랑 단위만"): 현재고 수량·단위만 크게. 재고 0이면 빨간색.
// 이 발주서가 작업지시 때 재고를 잡아 두었으면 밑에 작게 "N 사용". 자세한 내용(예약·쓸 수 있는 양)은 마우스를 올리면.
export function StockCell({row}:{row?:OrderStockRow;qty?:number}){
 if(!row)return <span className="mes-stock-cell is-none">—</span>;
 const u=row.unit,avail=Math.max(0,row.on_hand-row.reserved);
 const tip=`현재고 ${fmt(row.on_hand)} ${u}`+(row.reserved>0?` · 발주서들이 잡아 둔 양 ${fmt(row.reserved)} · 쓸 수 있는 양 ${fmt(avail)}`:'')+(row.safety_qty>0?` · 안전재고 ${fmt(row.safety_qty)}`:'');
 // 2026-12-21 사용자 선택 시안 C(docs/mockup/stock-label.html): 재고 있으면 초록 "재고있음" + 밑에 작게 현재고(· N 사용). 재고 0은 "눈만 아프다"고 해서 빈칸.
 if(row.on_hand<=0&&row.this_qty<=0)return <span className="mes-stock-cell is-empty" title={tip}/>;
 return <span className="mes-stock-cell" title={tip}><b className="mes-stock-tag">재고있음</b><small>{fmt(row.on_hand)} {u}{row.this_qty>0?` · ${fmt(row.this_qty)} 사용`:''}</small></span>;
}
