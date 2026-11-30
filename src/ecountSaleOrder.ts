/** 이카운트 SaveSaleOrder 매뉴얼 기반의 로컬 전송 형식 검증. 네트워크 요청 없음. */
type Order={order_no:string;due_date:string|null};
type Line={item_name:string;spec:string;order_qty:number;line_no:number};
export function buildSaleOrderPreview(input:{order:Order;lines:Line[];customerCode:string;warehouseCode:string;productCodes:string[]}){
 const errors:string[]=[];
 const {order,lines,customerCode,warehouseCode,productCodes}=input;
 if(!customerCode.trim())errors.push('이카운트 거래처코드가 필요합니다');
 if(!warehouseCode.trim())errors.push('이카운트 출하창고코드가 필요합니다');
 if(!lines.length)errors.push('발주서 품목이 없습니다');
 if(lines.length>9999)errors.push('전표 품목이 순번 제한을 초과했습니다');
 if(productCodes.length!==lines.length||lines.some((_,i)=>!productCodes[i]))errors.push('품목별 이카운트 품목코드를 모두 입력하세요');
 if(lines.some(l=>!Number.isFinite(Number(l.order_qty))||Number(l.order_qty)<=0))errors.push('주문수량이 올바르지 않습니다');
 if(order.due_date&&!/^\d{4}-\d{2}-\d{2}$/.test(order.due_date))errors.push('납기일 형식이 올바르지 않습니다');
 const payload={SaleOrderList:lines.map((line,i)=>({BulkDatas:{
  UPLOAD_SER_NO:'1',CUST:customerCode.trim(),WH_CD:warehouseCode.trim(),
  PROD_CD:(productCodes[i]||'').trim(),PROD_DES:line.item_name,
  SIZE_DES:line.spec,QTY:String(line.order_qty),
  ...(order.due_date?{TIME_DATE:order.due_date.replaceAll('-','')}:{}),
 }}))};
 return {errors,payload};
}
