// 발주서 등록(주문서 PDF 읽기)에서 쓰는 머리 정보·품목 칸 모양.
// (이카운트 화면 복사 붙여넣기 읽기는 2026-12-13 PDF 방식만 남기며 뺐다.)

export type ImportHeader={date:string;due:string;customer:string;customerCode:string;ourContact:string;customerContact:string;purchase:string;
 warehouse:string;tax:string;currency:string;number:string;remark:string;project:string;projectCode:string;po:string;freight:string;confidential:string;address:string;special:string;slipNo:string};
export type ImportLine={code:string;name:string;spec:string;thickness:string;weight:string;unit:string;qty:string;price:string;due:string;note:string};

export const emptyHeader=():ImportHeader=>({date:'',due:'',customer:'',customerCode:'',ourContact:'',customerContact:'',purchase:'',warehouse:'',tax:'',currency:'',
 number:'',remark:'',project:'',projectCode:'',po:'',freight:'',confidential:'',address:'',special:'',slipNo:''});
export const emptyLine=():ImportLine=>({code:'',name:'',spec:'',thickness:'',weight:'',unit:'',qty:'',price:'',due:'',note:''});
