import {useEffect,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';

// 발주서 조회 팝업 "₩ 금액 보기"(2026-12-21 사용자 선택 시안 C, docs/mockup/lookup-price.html)
// 품목별 단가·공급가액(line_prices). 단가 볼 권한(관리자·영업, DB can_read_prices)이 없으면 DB가 빈 결과를 주므로 버튼도 안 나온다.
export type LinePrice={unit_price:number;amount:number};

export function useLinePrices(db:SupabaseClient|null|undefined,lineIds:string[]){
 const key=lineIds.join(',');
 const[rows,setRows]=useState<Record<string,LinePrice>>({});
 useEffect(()=>{setRows({});if(!db||!lineIds.length)return;let live=true;
  void db.from('line_prices').select('line_id,unit_price,amount').in('line_id',lineIds).then(({data,error})=>{if(!live||error)return;
   setRows(Object.fromEntries(((data as {line_id:string;unit_price:number|null;amount:number|null}[])||[]).map(r=>[r.line_id,{unit_price:Number(r.unit_price||0),amount:Number(r.amount||0)}])));});
  return()=>{live=false;};
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[db,key]);
 return rows;
}

export const vatOf=(amount:number)=>Math.round(amount*0.1);
export const won=(n:number)=>Math.round(Number(n||0)).toLocaleString('ko-KR');
