import React,{useEffect,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';

// 발주서 조회 팝업 "재고" 칸(2026-12-21 사용자 선택 시안 B, docs/mockup/lookup-stock.html)
// 품목관리에서 재고 사용을 켠 품목만 나온다. 작업지시 후: 이 줄이 잡아 둔 재고(재고 N) + 생산 M + 현재고,
// 작업지시 전(또는 잡아 둔 재고가 없으면): 쓸 수 있는 재고(현재고 - 잡아 둔 것) + 현재고. 재고 0·모자라면 빨간색.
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

export function StockCell({row,qty}:{row?:OrderStockRow;qty:number}){
 if(!row)return <span className="mes-stock-cell is-none">—</span>;
 const u=row.unit;
 if(row.this_qty>0){const make=Math.max(0,Number(qty||0)-row.this_qty);
  return <span className="mes-stock-cell" title={`이 품목에 재고 ${fmt(row.this_qty)} ${u}를 잡아 두었습니다. 현재고 ${fmt(row.on_hand)} ${u}`}><b className="is-ok">재고 {fmt(row.this_qty)}</b><small>생산 {fmt(make)} · 현재고 {fmt(row.on_hand)}</small></span>;}
 const avail=row.on_hand-row.reserved;
 if(row.on_hand<=0)return <span className="mes-stock-cell" title="재고 사용 품목이지만 지금 재고가 없습니다"><b className="is-out">재고 0</b><small>{row.safety_qty>0?`안전재고 ${fmt(row.safety_qty)}`:`현재고 0 ${u}`}</small></span>;
 const low=avail<=0||avail<row.safety_qty;
 return <span className="mes-stock-cell" title={`현재고 ${fmt(row.on_hand)} ${u} 중 다른 발주서가 ${fmt(row.reserved)} 잡아 둠 → 쓸 수 있는 재고 ${fmt(Math.max(0,avail))} ${u}`}><b className={low?'is-out':'is-ok'}>{fmt(Math.max(0,avail))} 가능</b><small>현재고 {fmt(row.on_hand)}{row.reserved>0?` · 예약 ${fmt(row.reserved)}`:''}</small></span>;
}
